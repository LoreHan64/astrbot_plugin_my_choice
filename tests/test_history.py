import asyncio
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from request_history import Request, RequestHistory, history_values
from test_receipt import Plugin


class HistoryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = RequestHistory(Path(tmp.name) / "requests.db")
        self.store.initialize(90)
        self.scope = ("qq", "123")
        self.req = Request(self.scope, "", "u_abc", "hi", "auto_reject", int(time.time()), "u_abc")

    def add(self, **kwargs):
        return self.store.begin(replace(self.req, **kwargs), 5, 90)

    def test_identity_link(self):
        self.add()
        self.assertEqual(self.add(qq="888", comment="again")[1], 1)
        self.assertEqual(self.add(qq="888", uid="", flag="123")[1], 2)
        self.assertEqual(len(self.store.query(self.scope, "u_abc")), 3)
        self.assertEqual(self.add(qq="999", comment="conflict")[1], 0)
        self.assertEqual(len(self.store.query(self.scope, "u_abc")), 3)

    def test_unknown_and_isolation(self):
        self.add()
        for scope in [("qq", "321"), ("other", "123")]:
            self.assertFalse(self.store.query(scope, record_id=1))
            self.assertEqual(self.add(scope=scope)[1], 0)
        for flag in ["1", "2"]:
            self.assertEqual(self.add(uid="", flag=flag)[1], 0)

    def test_concurrent_and_reload(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            entries = list(pool.map(lambda _: self.add(), range(12)))
        self.assertEqual(entries.count(None), 11)
        self.store = RequestHistory(self.store.path)
        self.store.initialize(90)
        self.assertIsNone(self.add())
        self.assertEqual(self.add(timestamp=self.req.timestamp + 1)[1], 1)

    def test_limit_and_cleanup(self):
        for i in range(8):
            self.add(timestamp=self.req.timestamp - 100 * 86400 + i)
        self.store.initialize(0)
        _, count, rows = self.add()
        self.assertEqual((count, len(rows)), (8, 5))
        self.store.next_cleanup = 0
        self.store.initialize(90)
        self.assertEqual(len(self.store.query(self.scope)), 1)

    def test_execution_failure(self):
        rid = self.add()[0]
        self.store.finish(rid, True, "同意理由", False)
        self.store.confirm_qq(self.scope, "12345", "u_abc")
        rows = self.store.query(self.scope, "12345")
        self.assertIn("执行失败", history_values(1, rows)["last_result"])
        self.assertNotIn("同意理由", str(history_values(1, rows, False)))


class PluginTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.p = Plugin.__new__(Plugin)
        self.p.profiles = {}
        self.p._store = RequestHistory(Path(tmp.name) / "requests.db")
        self.p._store.initialize(90)
        self.p._init_lock = asyncio.Lock()
        self.p._recent = {}
        self.p.config = {"handling_mode": "llm_chat", "llm_prompt": "{comment}",
                         "forward_settings": {"enable_forward": True, "forward_target_umo": "admin",
                                              "forward_template": "{request_count}|{last_reason}"}}
        self.p._get_system_prompt = AsyncMock(return_value="")
        self.llm = AsyncMock(return_value=SimpleNamespace(
            completion_text='{"decision":"REJECT","reason":"不认识"}'))
        self.p.context = SimpleNamespace(llm_generate=self.llm, send_message=AsyncMock(),
                                         get_current_chat_provider_id=AsyncMock(return_value="model"))
        self.api = AsyncMock()
        self.event = SimpleNamespace(get_platform_id=lambda: "qq", get_self_id=lambda: "123",
                                     bot=SimpleNamespace(api=SimpleNamespace(call_action=self.api)),
                                     unified_msg_origin="qq:FriendMessage:0", send=AsyncMock(),
                                     get_platform_name=lambda: "aiocqhttp", is_private_chat=lambda: True)

    async def handle(self, comment, **kwargs):
        await self.p._handle_friend_request(self.event, {"flag": "u_example", "user_id": 0,
                                             "time": int(time.time()), "comment": comment, **kwargs})

    async def test_account_rules_and_receipt_isolation(self):
        self.p.profiles[("qq", "123")] = {
            "handling_mode": "auto_accept", "request_history": {"enabled": False},
            "list_commands": {"enable_list_commands": False},
        }
        await self.handle("独立", user_id=333)
        self.assertTrue(self.api.await_args.kwargs["approve"])
        self.llm.assert_not_awaited()
        self.p.context.send_message.assert_not_awaited()
        self.assertFalse(self.p._store.query(("qq", "123")))
        self.assertFalse(self.p._list_config(self.event)["enable_list_commands"])
        self.event.get_platform_id = lambda: "other"
        await self.handle("默认", user_id=333)
        self.assertFalse(self.api.await_args.kwargs["approve"])
        self.llm.assert_awaited_once()
        self.p.context.send_message.assert_awaited_once()
        self.assertEqual(len(self.p._store.query(("other", "123"))), 1)

    async def test_retention_per_account(self):
        for account in ("123", "456", "789"):
            req = Request(("qq", account), "333", "", "", "auto_reject",
                          int(time.time()) - 100 * 86400, "flag")
            self.p._store.begin(req, 5, 0)
        self.p.profiles[("qq", "456")] = {"request_history": {"retention_days": 0}}
        self.p.profiles[("qq", "789")] = {"request_history": {"enabled": False}}
        self.p._store.next_cleanup = 0
        self.p._store.initialize(self.p._retention)
        for account in ("123", "456", "789"):
            self.assertEqual(len(self.p._store.query(("qq", account))), int(account != "123"))

    async def test_history_and_receipt(self):
        await self.handle("留言{history}")
        first = self.llm.await_args.kwargs
        self.assertEqual(first["prompt"], "留言{history}")
        await self.handle("再次")
        second = self.llm.await_args.kwargs
        self.assertNotEqual(first["session_id"], second["session_id"])
        self.assertIn("留言{history}", second["prompt"])
        self.assertIn("不认识", second["prompt"])
        self.assertEqual(self.p.context.send_message.await_args.args[1][0], "2|不认识")
        self.p.config["request_history"] = {"inject_history": False}
        await self.handle("第三次")
        self.assertEqual(self.llm.await_args.kwargs["prompt"], "第三次")

    async def test_command_scope(self):
        await self.handle("测试留言")
        await self.p.cmd_request_history(self.event, "u_example")
        self.assertIn("第 1 次", self.event.send.await_args.args[0][0])
        await self.p.cmd_request_detail(self.event, "1")
        self.assertIn("测试留言", self.event.send.await_args.args[0][0])
        self.event.is_private_chat = lambda: False
        await self.p.cmd_request_detail(self.event, "1")
        self.assertNotIn("测试留言", self.event.send.await_args.args[0][0])

    async def test_duplicate(self):
        stamp = int(time.time())
        await asyncio.gather(*(self.handle("同一事件", time=stamp) for _ in range(5)))
        self.api.assert_awaited_once()
        self.llm.assert_awaited_once()

    async def test_no_timestamp(self):
        await self.handle("同一事件", time=None)
        await self.handle("同一事件", time=None)
        self.api.assert_awaited_once()
        self.p._recent.clear()
        await self.handle("同一事件", time=None)
        self.assertEqual(self.api.await_count, 2)

    async def test_degraded(self):
        with patch.object(self.p._store, "begin", side_effect=OSError("offline")):
            await self.handle("hello")
        self.api.assert_awaited_once()
        self.assertFalse(self.p._store.query(("qq", "123")))

    async def test_failures(self):
        self.llm.side_effect = RuntimeError("model unavailable")
        self.api.side_effect = RuntimeError("not found")
        await self.handle("hello")
        row = self.p._store.query(("qq", "123"))[0]
        self.assertEqual((row["status"], row["decision"]), ("FAILED", "REJECT"))
        self.assertIn("请求模型失败", row["reason"])

    async def test_known_qq_no_extra_calls(self):
        self.p.config["handling_mode"] = "auto_accept"
        await self.handle("hello", user_id=98765)
        self.api.assert_awaited_once()
        self.assertEqual(self.p._store.query(("qq", "123"), "u_example")[0]["user_id"], "98765")

    async def test_receipt_backfills_history(self):
        await self.handle("首次")
        self.p.config["handling_mode"] = "auto_accept"
        self.api.side_effect = [[], None, [{"user_id": 99123, "uid": "u_example"}]]
        with patch("asyncio.sleep", new_callable=AsyncMock):
            await self.handle("再次")
        rows = self.p._store.query(("qq", "123"), "99123")
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["status"], "SUCCESS")

    async def test_custom_template(self):
        await self.handle("先前留言")
        self.p.config["request_history"] = {"include_reason": False}
        self.p.config["llm_prompt"] = "{request_count}|{history_count}|{history}|{last_reason}"
        await self.handle("再次")
        prompt = self.llm.await_args.kwargs["prompt"]
        self.assertTrue(prompt.startswith("2|1|"))
        self.assertEqual(prompt.count("先前留言"), 1)
        self.assertNotIn("不认识", prompt)

    async def test_invalid_retention_disables_cleanup(self):
        for invalid in (None, "invalid"):
            self.p.config["request_history"] = {"retention_days": invalid}
            self.assertEqual(self.p._days(), 0)

    async def test_broken_profiles_do_not_apply_global_rules(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "account_settings.json"
            path.write_text("{", encoding="utf-8")
            tools = self.p._ensure_store.__globals__["StarTools"]
            with patch.object(tools, "get_data_dir", return_value=path.parent):
                with self.assertRaises(RuntimeError):
                    await self.p.initialize()
            self.assertEqual(path.read_text(), "{")

    async def test_initialize_data_directory(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        directory = Path(tmp.name)
        self.p._store = None
        tools = self.p._ensure_store.__globals__["StarTools"]
        with patch.object(tools, "get_data_dir", return_value=directory) as lookup:
            await self.p.initialize()
            await self.handle("首次")
            lookup.assert_called_once_with("astrbot_plugin_my_choice")
        self.assertTrue((directory / "requests.db").exists())
        self.assertEqual(len(self.p._store.query(("qq", "123"))), 1)
