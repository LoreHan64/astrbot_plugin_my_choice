"""Dashboard integration with mock AstrBot APIs and an isolated SQLite store."""
import asyncio
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from request_history import Request, RequestHistory
from web_api import PLUGIN, PanelError, WebAPI, load_profiles


class Config(dict):
    def save_config(self, values):
        self.update(values)


class PanelTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = RequestHistory(Path(folder.name) / "test.db")
        self.store.initialize(0)
        self.scope = ("onebot", "100")
        self.call = AsyncMock()
        client = SimpleNamespace(_wsr_api_clients={"100": object(), "200": object()},
                                 api=SimpleNamespace(call_action=self.call))
        qq = SimpleNamespace(bot=client, meta=lambda: SimpleNamespace(id="onebot", name="aiocqhttp"))
        other = SimpleNamespace(meta=lambda: SimpleNamespace(id="web", name="webchat"))
        self.routes = []
        self.context = SimpleNamespace(
            platform_manager=SimpleNamespace(platform_insts=[qq, other]),
            get_all_providers=lambda: [SimpleNamespace(provider_config={"id": "model", "key": "secret"})],
            persona_manager=SimpleNamespace(personas_v3=[{"name": "persona", "prompt": "secret"}]),
            registered_web_apis=self.routes,
            register_web_api=lambda *args: self.routes.append(args),
        )
        self.plugin = SimpleNamespace(
            config=Config(), context=self.context,
            profiles={}, profile_path=Path(folder.name) / "account_settings.json",
            _settings=lambda scope=None: self.plugin.profiles.get(scope, self.plugin.config).get("request_history", {}),
            _ensure_store=AsyncMock(return_value=self.store),
        )
        self.api = WebAPI(self.plugin)
        self.req = SimpleNamespace(
            query={"platform_id": "onebot", "self_id": "100"},
            username="dashboard", plugin_name=PLUGIN,
        )

    def add(self, scope, qq, reason):
        req = Request(scope, qq, "", "申请", "llm_chat", 0, "hidden_flag")
        rid = self.store.begin(req, 5, 0)[0]
        if reason:
            self.store.finish(rid, reason != "拒绝", reason, reason != "失败")

    async def test_history_stats_pagination_and_isolation(self):
        for i, reason in enumerate(("同意", "拒绝", "失败", "")):
            self.add(self.scope, str(1000 + i), reason)
        self.add(("other", "100"), "1000", "同意")
        self.add(("onebot", "200"), "1000", "同意")
        self.req.query.update(page="2", limit="2")
        result = await self.api.history(self.req)
        self.assertEqual([r["user_id"] for r in result["items"]], ["1001", "1000"])
        self.assertNotIn("event_key", result["items"][0])
        self.assertEqual((result["total"], result["approved"], result["rejected"], result["failed"]),
                         (4, 1, 1, 1))
        self.req.query.update(page="1", status="APPROVE")
        result = await self.api.history(self.req)
        self.assertEqual(result["total"], 1)
        self.req.query.update(status="", q="1002")
        result = await self.api.history(self.req)
        self.assertEqual(result["items"][0]["status"], "FAILED")
        self.req.query.update(limit="0")
        with self.assertRaises(PanelError):
            await self.api.history(self.req)

    async def test_offline_scope_and_history_disabled(self):
        self.add(("old", "100"), "111", "拒绝")
        bots = (await self.api.bots(self.req))["bots"]
        self.assertEqual([b["online"] for b in bots], [True, True, False])
        self.req.query.update(platform_id="old", kind="friends")
        with self.assertRaises(PanelError):
            await self.api.contacts(self.req)
        self.call.assert_not_awaited()
        self.plugin.config["request_history"] = {"enabled": False}
        self.assertEqual(len((await self.api.bots(self.req))["bots"]), 2)
        self.assertFalse((await self.api.history(self.req))["enabled"])

    async def test_exact_identity_and_record_search(self):
        self.add(self.scope, "123", "同意")
        self.add(self.scope, "1234", "123 是另一位申请人")
        for query, expected in [("123", ["123"]), ("#2", ["1234"]),
                                ("另一位", ["1234"]), ("%", [])]:
            self.req.query["q"] = query
            result = await self.api.history(self.req)
            self.assertEqual([row["user_id"] for row in result["items"]], expected)

    async def test_contacts_filter_and_select_bot(self):
        self.req.query["kind"] = "friends"
        self.call.return_value = {"data": [{"user_id": 12, "nickname": "A", "private": "hidden"}]}
        data = await self.api.contacts(self.req)
        self.assertEqual(data["items"], [{"user_id": "12", "nickname": "A", "remark": None}])
        self.call.assert_awaited_once_with("get_friend_list", self_id="100")
        self.req.query.update(kind="groups", self_id="200")
        self.call.return_value = [{"group_id": 23, "group_name": "test", "member_count": 4}]
        self.assertEqual((await self.api.contacts(self.req))["items"][0]["group_id"], "23")
        self.call.assert_awaited_with("get_group_list", self_id="200")
        self.call.side_effect = asyncio.TimeoutError
        with self.assertRaises(PanelError):
            await self.api.contacts(self.req)

    async def test_settings_saves_and_conflicts(self):
        self.req.query = {}
        initial = await self.api.settings(self.req)
        self.assertNotIn("secret", str(initial))
        self.assertEqual(initial["providers"], ["model"])
        self.assertEqual(initial["personas"], ["persona"])
        initial["config"]["handling_mode"] = "auto_accept"
        self.req.json = AsyncMock(return_value=initial)
        saved = await self.api.save_settings(self.req)
        self.assertEqual(self.plugin.config["handling_mode"], "auto_accept")
        self.assertNotEqual(initial["revision"], saved["revision"])
        with self.assertRaises(PanelError) as error:
            await self.api.save_settings(self.req)
        self.assertEqual(error.exception.code, 409)

    async def test_account_copy_restart_and_reset(self):
        first = await self.api.settings(self.req)
        self.assertFalse(first["independent"])
        first["config"]["handling_mode"] = "auto_reject"
        first["config"]["request_history"]["enabled"] = False
        self.req.json = AsyncMock(return_value=first)
        saved = await self.api.save_settings(self.req)
        self.assertTrue(saved["independent"])
        self.assertFalse((await self.api.history(self.req))["enabled"])
        self.assertEqual(self.plugin.config, {})
        self.req.query["self_id"] = "200"
        self.assertTrue((await self.api.history(self.req))["enabled"])
        second = await self.api.settings(self.req)
        second["config"] = saved["config"]
        self.req.json.return_value = second
        copied = await self.api.save_settings(self.req)
        self.plugin.profiles = load_profiles(self.plugin.profile_path)
        self.assertEqual((await self.api.settings(self.req))["config"], saved["config"])
        self.plugin.config["handling_mode"] = "auto_accept"
        self.req.json.return_value = dict(copied, reset=True)
        reset = await self.api.save_settings(self.req)
        self.assertFalse(reset["independent"])
        self.assertEqual(reset["config"]["handling_mode"], "auto_accept")
        self.assertEqual(load_profiles(self.plugin.profile_path), {self.scope: saved["config"]})

    async def test_account_conflicts_and_failed_write(self):
        original = await self.api.settings(self.req)
        self.req.json = AsyncMock(return_value=dict(original, self_id="200"))
        with self.assertRaises(PanelError) as error:
            await self.api.save_settings(self.req)
        self.assertEqual(error.exception.code, 409)
        self.req.json.return_value = original
        with patch("web_api._write_profiles", side_effect=OSError), self.assertRaises(OSError):
            await self.api.save_settings(self.req)
        self.assertFalse(self.plugin.profiles)
        self.plugin.config["handling_mode"] = "auto_reject"
        with self.assertRaises(PanelError):
            await self.api.save_settings(self.req)
        self.req.query["self_id"] = "999"
        with self.assertRaises(PanelError):
            await self.api.settings(self.req)

    async def test_offline_profile_without_history(self):
        self.plugin.config["request_history"] = {"enabled": False}
        self.plugin.profiles[("old", "100")] = {"handling_mode": "auto_reject"}
        self.assertEqual(len((await self.api.bots(self.req))["bots"]), 3)
        self.req.query["platform_id"] = "old"
        self.assertTrue((await self.api.settings(self.req))["independent"])
        self.assertTrue((await self.api.history(self.req))["enabled"])

    async def test_validation_and_rollback(self):
        self.req.query = {}
        initial = await self.api.settings(self.req)
        self.req.json = AsyncMock(return_value=initial)
        for invalid in (0, True, "5", 21):
            initial["config"]["request_history"]["history_limit"] = invalid
            with self.assertRaises(PanelError):
                await self.api.save_settings(self.req)
        initial["config"]["request_history"]["history_limit"] = 2
        initial["config"]["forward_settings"]["enable_forward"] = True
        with self.assertRaises(PanelError):
            await self.api.save_settings(self.req)
        initial["config"]["forward_settings"]["forward_target_umo"] = "onebot:FriendMessage:200"

        async def failed(values):
            self.plugin.config.update(values)
            raise OSError

        self.plugin.config.save_config_async = failed
        with self.assertRaises(OSError):
            await self.api.save_settings(self.req)
        self.assertEqual(self.plugin.config, {})

    async def test_nested_config_survives_failed_write(self):
        self.req.query = {}
        config = self.plugin.config
        config["request_history"] = {"retention_days": 7}
        payload = await self.api.settings(self.req)
        payload["config"]["request_history"]["retention_days"] = 12
        self.req.json = AsyncMock(return_value=payload)

        async def failed(values):
            config["request_history"].update(values["request_history"])
            raise OSError

        config.save_config_async = failed
        with self.assertRaises(OSError):
            await self.api.save_settings(self.req)
        self.assertEqual(config["request_history"], {"retention_days": 7})

    async def test_missing_persona_name(self):
        self.context.persona_manager.personas_v3.extend([{}, None])
        self.assertEqual((await self.api.settings(self.req))["personas"], ["persona"])

    async def test_adapter_and_provider_variants(self):
        platform = self.context.platform_manager.platform_insts[0]
        client = platform.bot
        del platform.bot
        self.assertEqual(self.api._online(), {})
        platform.get_client = lambda: client
        self.assertIs(self.api._online()[self.scope], client)
        self.context.get_all_providers = lambda: [None, {}, {"provider_config": {"id": "ok"}}]
        self.context.persona_manager.personas_v3 = [SimpleNamespace(name="test")]
        result = await self.api.settings(self.req)
        self.assertEqual(result["providers"], ["ok"])
        self.assertEqual(result["personas"], ["test"])

    async def test_registered_routes_require_login_and_unload(self):
        web = SimpleNamespace(request=self.req, json_response=lambda data: data,
                              error_response=lambda message, status_code: status_code)
        with patch.dict(sys.modules, {"astrbot.api.web": None}):
            with self.assertLogs("web_api", "WARNING") as logs:
                self.api.register()
            self.assertIn("4.26.0", logs.output[0])
            self.assertFalse(self.routes)
        with patch.dict(sys.modules, {"astrbot.api.web": web}):
            self.api.register()
        self.assertEqual(len(self.routes), 5)
        handler = next(r[1] for r in self.routes if r[0] == f"/{PLUGIN}/bots")
        self.req.username = ""
        self.assertEqual(await handler(), 403)
        self.req.username = "dashboard"
        self.assertIn("bots", await handler())
        self.routes.append(("/other", object(), ["GET"], "test"))
        self.api.unregister()
        self.assertEqual(len(self.routes), 1)
