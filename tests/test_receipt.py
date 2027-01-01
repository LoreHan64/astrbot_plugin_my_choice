"""使用模拟的 AstrBot 和 OneBot 测试好友申请回执。"""
import importlib.util
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch


def load_plugin():
    api = MagicMock()
    event = MagicMock(MessageChain=list)
    star = MagicMock(Star=object)
    for decorator in (star.register, event.filter.command, event.filter.permission_type,
                      event.filter.event_message_type):
        decorator.return_value = lambda obj: obj
    modules = {
        "astrbot": MagicMock(), "astrbot.api": api, "astrbot.api.star": star,
        "astrbot.api.event": event, "astrbot.api.message_components": MagicMock(Plain=str),
    }
    path = Path(__file__).resolve().parents[1] / "main.py"
    modules["receipt_plugin"] = SimpleNamespace(__spec__=None, __path__=[str(path.parent)])
    spec = importlib.util.spec_from_file_location("receipt_plugin.main", path)
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, modules):
        spec.loader.exec_module(module)
    return module.FriendRequestHandlerPlugin


Plugin = load_plugin()


class ReceiptTest(unittest.IsolatedAsyncioTestCase):
    async def handle(self, replies, flag="u_abc-123", user_id=0, approve=True, forward=True):
        plugin = Plugin.__new__(Plugin)
        plugin.context = SimpleNamespace(send_message=AsyncMock())
        plugin.profiles = {}
        plugin.config = {
            "request_history": {"enabled": False},
            "handling_mode": "auto_accept" if approve else "auto_reject",
            "forward_settings": {"enable_forward": forward, "forward_target_umo": "admin"},
        }
        call = AsyncMock(side_effect=replies)
        event = SimpleNamespace(bot=SimpleNamespace(api=SimpleNamespace(call_action=call)),
                                get_platform_id=lambda: "qq", get_self_id=lambda: "10001")
        with patch("asyncio.sleep", new_callable=AsyncMock):
            await plugin._handle_friend_request(event, {"flag": flag, "user_id": user_id})
        actions = [c.args[0] for c in call.await_args_list]
        self.assertEqual(len(actions), len(replies))
        self.assertEqual(actions.count("set_friend_add_request"), 1)
        for c in call.await_args_list:
            self.assertEqual(c.kwargs["self_id"], "10001")
            if c.args[0] == "set_friend_add_request":
                self.assertEqual(c.kwargs["flag"], flag)
                self.assertEqual(c.kwargs["approve"], approve)
        if not forward:
            plugin.context.send_message.assert_not_awaited()
            return
        plugin.context.send_message.assert_awaited_once()
        return plugin.context.send_message.await_args.args[1][0]

    async def test_delayed_list(self):
        old = [{"user_id": 11111}]
        new = old + [{"user_id": 22222}]
        msg = await self.handle([old, None, old, {"data": new},
                                 {"data": {"uid": "u_abc-123", "user_id": 22222}}])
        self.assertIn("22222", msg)

    async def test_concurrent_additions(self):
        rows = [{"user_id": 33333, "uid": "u_other"}, {"user_id": 22222, "uid": "u_abc-123"}]
        msg = await self.handle([[], None, rows])
        self.assertIn("22222", msg)
        self.assertNotIn("33333", msg)

    async def test_mismatch(self):
        rows = [{"user_id": 33333}]
        profile = {"user_id": 33333, "uid": "u_other"}
        msg = await self.handle([[], None, rows, profile, rows, profile])
        self.assertNotIn("33333", msg)
        self.assertIn("UID u_abc-123", msg)

    async def test_lookup_failure(self):
        for replies in ([TimeoutError(), None], [[], None, TimeoutError()]):
            msg = await self.handle(replies)
            self.assertIn("UID u_abc-123", msg)
            self.assertIn("自动同意", msg)

    async def test_approval_failure(self):
        self.assertIn("处理失败", await self.handle([[], RuntimeError("failed")]))

    async def test_no_lookup(self):
        self.assertIn("12345", await self.handle([None], user_id=12345))
        self.assertIn("未知QQ号", await self.handle([None], flag="1700000000"))
        self.assertIn("UID u_abc-123", await self.handle([None], approve=False))
        await self.handle([None], forward=False)
