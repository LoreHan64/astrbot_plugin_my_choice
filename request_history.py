"""同步 SQLite 操作由插件在工作线程执行，每次使用独立连接。"""
import hashlib
import json
import sqlite3
import time
from contextlib import contextmanager, closing
from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class Request:
    scope: tuple[str, str]
    qq: str
    uid: str
    comment: str
    mode: str
    timestamp: int
    flag: str

    @property
    def key(self):
        parts = [*self.scope, "friend", self.timestamp, self.flag, self.comment]
        if not self.flag:
            parts.extend([self.qq, self.uid])
        return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def display_time(timestamp):
    return datetime.fromtimestamp(timestamp).strftime("%Y-%m-%d %H:%M:%S")


def result(row):
    decision = {"APPROVE": "同意", "REJECT": "拒绝"}.get(row["decision"], "未决定")
    if row["status"] == "SUCCESS":
        return decision
    if row["status"] == "FAILED":
        return f"执行失败（决定为{decision}）"
    return "处理中或未完成"


def history_values(count=0, rows=(), include_reason=True):
    lines = []
    for row in rows:
        line = {"时间": display_time(row["request_time"]), "留言": row["comment"][:300],
                "结果": result(row)}
        if include_reason:
            line["理由"] = row["reason"][:300]
        lines.append(json.dumps(line, ensure_ascii=False))
    return {
        "request_count": count + 1, "history_count": count,
        "history": "\n".join(lines),
        "last_result": result(rows[0]) if rows else "无",
        "last_reason": rows[0]["reason"][:300] if rows and include_reason else "",
        "last_time": display_time(rows[0]["request_time"]) if rows else "无",
    }


_SCOPE = "platform_id=? AND self_id=? AND request_type='friend'"


class RequestHistory:
    def __init__(self, path):
        self.path = path
        self.next_cleanup = 0

    @contextmanager
    def connection(self):
        with closing(sqlite3.connect(self.path, timeout=2)) as db, db:
            db.row_factory = sqlite3.Row
            yield db

    def initialize(self, days):
        with self.connection() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS requests (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    platform_id TEXT NOT NULL, self_id TEXT NOT NULL,
                    request_type TEXT NOT NULL DEFAULT 'friend', group_id TEXT,
                    user_id TEXT NOT NULL, user_uid TEXT NOT NULL,
                    comment TEXT NOT NULL, request_time INTEGER NOT NULL,
                    handling_mode TEXT NOT NULL, decision TEXT,
                    reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'PROCESSING',
                    processed_at INTEGER, event_key TEXT UNIQUE, ordinal INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS by_qq ON requests(platform_id,self_id,user_id,id);
                CREATE INDEX IF NOT EXISTS by_uid ON requests(platform_id,self_id,user_uid,id);
                CREATE INDEX IF NOT EXISTS by_time ON requests(request_time);
            """)
            self._cleanup(db, days)

    def _cleanup(self, db, days):
        now = int(time.time())
        if days and now >= self.next_cleanup:
            scopes = db.execute("SELECT DISTINCT platform_id,self_id FROM requests WHERE request_type='friend'").fetchall()
            for platform, account in scopes:
                scope = (platform, account)
                keep = days(scope) if callable(days) else days
                if keep:
                    db.execute(f"DELETE FROM requests WHERE {_SCOPE} AND request_time < ?",
                               (*scope, now - keep * 86400))
            self.next_cleanup = now + 86400

    @staticmethod
    def _link(db, scope, qq, uid):
        """回填确认的关联。发生冲突时只使用数字 QQ，避免串联其他用户。"""
        if not (qq and uid):
            return uid
        conflict = db.execute(f"""
            SELECT 1 FROM requests WHERE {_SCOPE} AND
            ((user_id=? AND user_uid NOT IN ('',?)) OR
             (user_uid=? AND user_id NOT IN ('',?))) LIMIT 1
        """, (*scope, qq, uid, uid, qq)).fetchone()
        if conflict:
            return ""
        db.execute(f"""UPDATE requests SET user_id=?, user_uid=? WHERE {_SCOPE}
                    AND ((user_id=? AND user_uid='') OR (user_uid=? AND user_id=''))""",
                   (qq, uid, *scope, qq, uid))
        return uid

    def begin(self, req, limit, days):
        # SnowLuma 会重用 UID。缺少事件时间时仅由上层短期去重。
        key = req.key if req.timestamp and req.flag else None
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            self._cleanup(db, days)
            if key and db.execute("SELECT 1 FROM requests WHERE event_key=?", (key,)).fetchone():
                return None
            qq, uid = req.qq, req.uid
            count, rows = 0, []
            if qq or uid:
                field = "user_id" if qq else "user_uid"
                where = f" FROM requests WHERE {_SCOPE} AND {field}=?"
                args = (*req.scope, qq or uid)
                if not (qq and uid):
                    pair = db.execute("SELECT user_id,user_uid" + where +
                                      " AND user_id!='' AND user_uid!='' LIMIT 1", args).fetchone()
                    if pair:
                        qq, uid = pair
                uid = self._link(db, req.scope, qq, uid)
                count = db.execute("SELECT count(*)" + where, args).fetchone()[0]
                rows = db.execute("SELECT *" + where + " ORDER BY id DESC LIMIT ?",
                                  (*args, limit)).fetchall()
            cursor = db.execute("""
                INSERT INTO requests(platform_id,self_id,user_id,user_uid,comment,
                    request_time,handling_mode,event_key,ordinal) VALUES (?,?,?,?,?,?,?,?,?)
            """, (*req.scope, qq, uid, req.comment, req.timestamp or int(time.time()),
                  req.mode, key, count + 1))
            return cursor.lastrowid, count, rows

    def finish(self, record_id, approve, reason, success):
        with self.connection() as db:
            db.execute("""UPDATE requests SET decision=?, reason=?, status=?, processed_at=?
                       WHERE id=?""", ("APPROVE" if approve else "REJECT", str(reason),
                                       "SUCCESS" if success else "FAILED", int(time.time()), record_id))

    def confirm_qq(self, scope, qq, uid):
        with self.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            self._link(db, scope, qq, uid)

    def query(self, scope, identity="", record_id=None):
        sql = f"SELECT * FROM requests WHERE {_SCOPE}"
        args = list(scope)
        if record_id is not None:
            sql += " AND id=?"
            args.append(record_id)
        elif identity:
            sql += " AND (user_id=? OR user_uid=?)"
            args.extend([identity, identity])
        with self.connection() as db:
            return db.execute(sql + " ORDER BY id DESC LIMIT 20", args).fetchall()
