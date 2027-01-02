"""My Choice Dashboard endpoints. Import web helpers only on supported hosts."""
import asyncio
import hashlib
import json
import logging
import re
from copy import deepcopy
from datetime import datetime
from functools import lru_cache, wraps
from pathlib import Path
from tempfile import NamedTemporaryFile

PLUGIN = "astrbot_plugin_my_choice"
_LOG = logging.getLogger(__name__)


class PanelError(Exception):
    def __init__(self, message, code=400):
        super().__init__(message)
        self.code = code


@lru_cache(maxsize=1)
def _schema():
    # A missing settings file must not prevent the core plugin from importing.
    return json.loads(Path(__file__).with_name("_conf_schema.json").read_text(encoding="utf-8-sig"))


def _config(values, schema=None, validate=False):
    """Only expose schema fields. Require complete, typed data for writes."""
    if schema is None:
        schema = _schema()
    if not isinstance(values, dict) or (validate and values.keys() != schema.keys()):
        raise PanelError("配置项不完整或已变更，请刷新页面")
    result = {}
    for key, field in schema.items():
        if field["type"] == "object":
            value = _config(values.get(key, {}), field["items"], validate)
        else:
            value = values.get(key, field["default"])
            if validate:
                kind = type(field["default"])
                slider = field.get("slider", {})
                if (type(value) is not kind
                        or ("options" in field and value not in field["options"])
                        or (kind is int and not slider.get("min", 0) <= value <= slider.get("max", 2147483647))
                        or (kind is str and len(value) > 65536)):
                    raise PanelError(f"请检查「{field['description']}」的值")
        result[key] = value
    return result


def load_profiles(path):
    try:
        records = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    profiles = {}
    if not isinstance(records, list):
        raise ValueError("账号配置格式无效")
    for row in records:
        scope = row["platform_id"], row["self_id"]
        if not all(isinstance(v, str) and v for v in scope) or scope in profiles:
            raise ValueError("账号标识无效或重复")
        profiles[scope] = _config(row["config"], validate=True)
    return profiles


def _write_profiles(path, profiles):
    records = [dict(platform_id=p, self_id=s, config=config)
               for (p, s), config in profiles.items()]
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        tmp = Path(temp.name)
        try:
            temp.write(json.dumps(records, ensure_ascii=False, indent=2).encode())
            temp.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def _revision(config):
    return hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()


def _known_bots(store):
    with store.connection() as db:
        return set(map(tuple, db.execute(
            "SELECT DISTINCT platform_id,self_id FROM requests WHERE request_type='friend'"
        )))


def _history(store, scope, query):
    try:
        limit = int(query.get("limit", 20))
        page = int(query.get("page", 1))
    except (ValueError, TypeError):
        raise PanelError("分页参数无效") from None
    if not (1 <= page <= 2**31 and 1 <= limit <= 100):
        raise PanelError("分页参数超出范围")

    where = " FROM requests WHERE platform_id=? AND self_id=? AND request_type='friend'"
    args = [*scope]
    status = query.get("status", "")
    today = int(datetime.now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    with store.connection() as db:
        db.execute("BEGIN")
        stats = db.execute("""
            SELECT COUNT(CASE WHEN request_time>=? THEN 1 END) AS today,
                COUNT(CASE WHEN status='SUCCESS' AND decision='APPROVE' THEN 1 END) AS approved,
                COUNT(CASE WHEN status='SUCCESS' AND decision='REJECT' THEN 1 END) AS rejected,
                COUNT(CASE WHEN status='FAILED' THEN 1 END) AS failed
        """ + where, (today, *scope)).fetchone()
        if status in ("APPROVE", "REJECT"):
            where += " AND status='SUCCESS' AND decision=?"
            args.append(status)
        elif status in ("FAILED", "PROCESSING"):
            where += " AND status=?"
            args.append(status)
        elif status:
            raise PanelError("未知申请状态")
        q = query.get("q", "").strip()
        if re.fullmatch(r"#[0-9]+", q):
            where += " AND id=CAST(? AS INTEGER)"
            args.append(q[1:])
        elif q.isdecimal() or q.startswith("u_"):
            where += " AND (user_id=? OR user_uid=?)"
            args.extend((q, q))
        elif q:
            where += " AND (instr(comment, ?) OR instr(reason, ?))"
            args.extend((q, q))
        total = db.execute("SELECT count(*)" + where, args).fetchone()[0]
        rows = db.execute("""
            SELECT id,user_id,user_uid,comment,request_time,handling_mode,
                   decision,reason,status,processed_at,ordinal
        """ + where + " ORDER BY id DESC LIMIT ? OFFSET ?", (*args, limit, (page-1)*limit))
        return dict(stats, enabled=True, total=total, items=[dict(row) for row in rows])


class WebAPI:
    def __init__(self, plugin):
        self.plugin = plugin
        self.context = plugin.context
        self._handlers = []
        self._lock = asyncio.Lock()

    def register(self):
        try:
            from astrbot.api.web import error_response, json_response, request
        except ImportError as exc:
            _LOG.warning("社交管理面板需 AstrBot 4.26.0+，Web API 不可用，已跳过面板注册。好友审批仍可使用。%s", exc)
            return

        def endpoint(callback):
            @wraps(callback)
            async def handle():
                if not request.username or request.plugin_name != PLUGIN:
                    return error_response("请使用 AstrBot 管理面板登录", status_code=403)
                try:
                    payload = await callback(request)
                    return json_response(payload)
                except PanelError as exc:
                    return error_response(str(exc), status_code=exc.code)
                except Exception:
                    _LOG.exception("My Choice 面板请求失败")
                    return error_response("操作失败，请查看 AstrBot 日志", status_code=500)
            return handle

        routes = (
            ("bots", "GET", self.bots, "账号"),
            ("contacts", "GET", self.contacts, "联系人"),
            ("history", "GET", self.history, "申请历史"),
            ("settings", "GET", self.settings, "插件配置"),
            ("settings", "POST", self.save_settings, "保存插件配置"),
        )
        try:
            for path, method, callback, title in routes:
                handler = endpoint(callback)
                self._handlers.append(handler)
                self.context.register_web_api(f"/{PLUGIN}/{path}", handler, [method], title)
        except Exception:
            self.unregister()
            _LOG.exception("面板注册失败，好友申请处理仍可用")

    def unregister(self):
        routes = getattr(self.context, "registered_web_apis", None)
        if isinstance(routes, list):
            routes[:] = [route for route in routes if not (
                isinstance(route, (tuple, list)) and len(route) >= 2 and route[1] in self._handlers
            )]
        self._handlers.clear()

    def _online(self):
        bots = {}
        for platform in self.context.platform_manager.platform_insts:
            meta = platform.meta()
            if meta.name != "aiocqhttp":
                continue
            # aiocqhttp exposes the connected reverse WebSocket API clients by self_id.
            get_client = getattr(platform, "get_client", None)
            client = get_client() if callable(get_client) else getattr(platform, "bot", None)
            accounts = getattr(client, "_wsr_api_clients", {})
            if isinstance(accounts, dict):
                for account in list(accounts):
                    bots[str(meta.id), str(account)] = client
        return bots

    async def _store(self, scope):
        if not self.plugin._settings(scope).get("enabled", True):
            return None
        store = await self.plugin._ensure_store()
        if store is None:
            raise PanelError("申请记录数据库不可用", 503)
        return store

    async def bots(self, request):
        online = self._online()
        known = set()
        if self.plugin._settings().get("enabled", True):
            store = await self.plugin._ensure_store()
            if store:
                known = await asyncio.to_thread(_known_bots, store)
        return {"bots": [
            {"platform_id": p, "self_id": s, "online": (p, s) in online}
            for p, s in sorted(known | online.keys() | self.plugin.profiles.keys(), key=lambda k: (k not in online, k))
        ]}

    @staticmethod
    def _scope(query):
        scope = query.get("platform_id"), query.get("self_id")
        if not all(scope):
            raise PanelError("请指定平台和 Bot 账号")
        return scope

    async def history(self, request):
        scope = self._scope(request.query)
        store = await self._store(scope)
        if not store:
            return dict(enabled=False, items=[], total=0, today=0, approved=0, rejected=0, failed=0)
        return await asyncio.to_thread(_history, store, scope, request.query)

    async def contacts(self, request):
        query = request.query
        scope = self._scope(query)
        client = self._online().get(scope)
        if client is None:
            raise PanelError("该账号已离线，请刷新账号列表", 409)
        kind = query.get("kind")
        if kind == "friends":
            action, fields = "get_friend_list", ("user_id", "nickname", "remark")
        elif kind == "groups":
            action = "get_group_list"
            fields = ("group_id", "group_name", "member_count", "max_member_count", "group_remark")
        else:
            raise PanelError("未知联系人类型")
        api = getattr(client, "api", None)
        call = api.call_action if hasattr(api, "call_action") else client.call_action
        try:
            rows = await asyncio.wait_for(call(action, self_id=scope[1]), timeout=15)
        except asyncio.TimeoutError:
            raise PanelError("OneBot 获取列表超时", 504) from None
        except Exception:
            raise PanelError("OneBot 获取列表失败，请检查协议端连接", 502) from None
        if isinstance(rows, dict):
            rows = rows.get("data")
        if not isinstance(rows, list):
            raise PanelError("OneBot 返回的列表格式异常", 502)
        items = []
        for row in rows:
            if isinstance(row, dict) and row.get(fields[0]) is not None:
                item = {k: row.get(k) for k in fields}
                item[fields[0]] = str(item[fields[0]])
                items.append(item)
        return {"items": items}

    async def _target(self, params):
        if "platform_id" not in params and "self_id" not in params:
            return None
        scope = self._scope(params)
        if not all(isinstance(v, str) for v in scope):
            raise PanelError("账号格式无效")
        if scope not in self.plugin.profiles and scope not in self._online():
            bots = (await self.bots(None))["bots"]
            if not any(self._scope(bot) == scope for bot in bots):
                raise PanelError("账号不可用，请刷新后重试", 404)
        return scope

    def _snapshot(self, scope):
        independent = scope in self.plugin.profiles
        values = _config(self.plugin.profiles.get(scope, self.plugin.config))
        return dict(config=values, independent=independent,
                    revision=_revision([scope, independent, values]))

    async def settings(self, request):
        return self._response(await self._target(request.query))

    def _response(self, scope):

        def field(item, key):
            return item.get(key) if isinstance(item, dict) else getattr(item, key, None)

        providers = []
        for provider in self.context.get_all_providers() or ():
            provider_id = field(field(provider, "provider_config"), "id")
            if isinstance(provider_id, str) and provider_id:
                providers.append(provider_id)
        personas = []
        manager = getattr(self.context, "persona_manager", None)
        for persona in getattr(manager, "personas_v3", ()) or ():
            name = field(persona, "name")
            if isinstance(name, str) and name:
                personas.append(name)
        target = dict(platform_id=scope[0], self_id=scope[1]) if scope else {}
        return dict(**target, **self._snapshot(scope), schema=_schema(),
                    providers=providers, personas=personas)

    async def save_settings(self, request):
        payload = await request.json()
        if not isinstance(payload, dict):
            raise PanelError("配置格式无效")
        scope = await self._target(payload)
        reset = payload.get("reset") is True
        if reset and not scope:
            raise PanelError("请选择要恢复默认设置的账号")
        if not reset:
            values = self._validate(payload)
        async with self._lock:
            if payload.get("revision") != self._snapshot(scope)["revision"]:
                raise PanelError("配置已被更新，请重新读取后重试", 409)
            if scope:
                profiles = self.plugin.profiles.copy()
                if reset:
                    profiles.pop(scope, None)
                else:
                    profiles[scope] = values
                await asyncio.to_thread(_write_profiles, self.plugin.profile_path, profiles)
                self.plugin.profiles = profiles
            else:
                await self._save_defaults(values)
            return self._response(scope)

    @staticmethod
    def _validate(payload):
        values = _config(payload.get("config"), validate=True)
        if values["handling_mode"] == "llm_chat" and not values["llm_prompt"].strip():
            raise PanelError("请填写好友审批提示词")
        forwarding = values["forward_settings"]
        if forwarding["enable_forward"] and not re.fullmatch(
            r"[^:\s]+:[^:\s]+:\S+", forwarding["forward_target_umo"]
        ):
            raise PanelError("请填写完整的转发对象 UMO")
        return values

    async def _save_defaults(self, values):
        config = self.plugin.config
        before = deepcopy(dict(config))
        try:
            save = getattr(config, "save_config_async", None)
            if callable(save):
                # AstrBot returns False if a newer snapshot was committed.
                if await save(values) is False:
                    raise PanelError("配置已被更新，请刷新后重试", 409)
            else:
                await asyncio.to_thread(config.save_config, values)
        except PanelError:
            raise
        except Exception:
            if _config(config) == values:
                config.clear()
                config.update(before)
            raise
