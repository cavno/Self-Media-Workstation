"""放在服务器上用时的门：没登录什么都看不到，也不能操作。

本机使用时不启用（没有设 WORKBENCH_REMOTE）。启用后在最外层拦住所有请求，包括 WebSocket；
登录过、并且来自同一个网址的，才交给里面的程序。里面仍按“只在本机用”来检查，不用改动。
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import secrets
import sys
import threading
import time
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from starlette.datastructures import Headers
from starlette.responses import HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse

COOKIE = "__Host-workbench"
DAYS = 30
TRIES, LOCK = 5, 900            # 同一个来源连错 5 次，锁 15 分钟
ALL_TRIES = 50                  # 不分来源，15 分钟内最多试这么多次，防止换着地址猜
SCRYPT = {"n": 2 ** 15, "r": 8, "p": 1, "maxmem": 64 * 1024 * 1024}
_lock = threading.Lock()
_fails: dict[str, list[float]] = {}


def enabled() -> bool:
    return os.environ.get("WORKBENCH_REMOTE") == "1"


def _file() -> Path:
    from app import runtime
    return Path(runtime.cfg.db_path).resolve().parent / "smart" / "access.json"


def _load() -> dict:
    try:
        return json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save(d: dict) -> None:
    f = _file()
    f.parent.mkdir(parents=True, exist_ok=True)
    part = f.with_suffix(".part")
    with open(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as h:
        json.dump(d, h)
    os.replace(part, f)


def _digest(password: str, salt: str) -> str:
    return hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), **SCRYPT).hex()


def set_password(password: str) -> None:
    """换密码时，所有已登录的设备一起退出。"""
    if len(password) < 10:
        raise ValueError("密码至少 10 位")
    salt = secrets.token_hex(16)
    with _lock:
        _save({"salt": salt, "hash": _digest(password, salt), "sessions": {}})


def _right(password: str) -> bool:
    d = _load()
    return bool(d.get("hash")) and hmac.compare_digest(_digest(password[:200], d["salt"]), d["hash"])


def _key(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _start() -> str:
    token, now = secrets.token_urlsafe(32), time.time()
    with _lock:
        d = _load()
        d["sessions"] = {k: t for k, t in d.get("sessions", {}).items() if t > now} | {_key(token): now + DAYS * 86400}
        _save(d)
    return token


def _end(token: str) -> None:
    with _lock:
        d = _load()
        if d.get("sessions", {}).pop(_key(token), None):
            _save(d)


def _known(token: str) -> bool:
    return bool(token) and _load().get("sessions", {}).get(_key(token), 0) > time.time()


def _recent(who: str) -> list[float]:
    _fails[who] = [t for t in _fails.get(who, []) if t > time.time() - LOCK]
    if not _fails[who]:
        return _fails.pop(who)
    return _fails[who]


def _locked(who: str) -> bool:
    return len(_recent(who)) >= TRIES or len(_recent("*")) >= ALL_TRIES


def _cookie(headers: Headers) -> str:
    try:
        c = SimpleCookie(headers.get("cookie", "")).get(COOKIE)
        return c.value if c else ""
    except Exception:
        return ""


def _same(headers: Headers) -> bool:
    """浏览器说明的来源要和正在访问的网址一致。只认加密的网址。"""
    o = urlsplit(headers.get("origin", ""))
    return o.scheme == "https" and bool(o.netloc) and o.netloc.lower() == headers.get("host", "").lower()


PAGE = """<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>登录工作台</title><style>
:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:light-dark(#f5f5f7,#090b10);color:light-dark(#1d1d1f,#f2f3f7);font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",system-ui,sans-serif}
form{width:100%;max-width:360px;display:grid;gap:14px;padding:28px;border-radius:22px;background:light-dark(#fff,#151922);box-shadow:0 8px 40px rgba(0,0,0,.08)}h1{margin:0;font-size:21px;letter-spacing:-.02em}label{font-size:13px}
input,button{width:100%;min-height:46px;font:inherit;font-size:16px;border-radius:12px;border:1px solid light-dark(#d2d2d7,#343a48);padding:0 14px;background:light-dark(#f5f5f7,#0d1017);color:inherit}button{border:0;background:#d81e46;color:#fff;font-weight:600;cursor:pointer}:focus-visible{outline:3px solid #d81e4666;outline-offset:1px}p{margin:0;color:light-dark(#b3261e,#ff8a80);font-size:13.5px}
</style></head><body><form method="post" action="/login"><h1>登录工作台</h1>__SAY__<label for="p">密码</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus><button>登录</button></form></body></html>"""
SAFE = {"cache-control": "no-store", "x-frame-options": "DENY", "x-content-type-options": "nosniff", "referrer-policy": "same-origin",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}


def _page(say: str = "", code: int = 200) -> HTMLResponse:
    return HTMLResponse(PAGE.replace("__SAY__", f'<p role="alert">{say}</p>' if say else ""), code, SAFE)


async def _login(scope, receive, headers: Headers, who: str):
    if scope["method"] != "POST":
        return _page("" if _load().get("hash") else "还没有设密码，请在服务器上运行 workbench password")
    if not _same(headers):
        return _page("请从登录页提交", 403)
    if _locked(who):
        return _page("错的次数太多，请 15 分钟后再试", 429)
    body = b""
    while True:
        m = await receive()
        if m["type"] != "http.request":
            return _page("没有收到密码", 400)
        body += m.get("body", b"")
        if len(body) > 4096:
            return _page("没有收到密码", 413)
        if not m.get("more_body"):
            break
    # 先记一次失败再核对，同时发来很多次也不能绕过次数限制
    now = time.time()
    for k in (who, "*"):
        _fails.setdefault(k, []).append(now)
    password = (parse_qs(body.decode("utf-8", "replace"), keep_blank_values=True).get("password") or [""])[0]
    if not await asyncio.to_thread(_right, password):
        return _page("密码不对", 401)
    _fails.pop(who, None)
    r = RedirectResponse("/", 303, {"cache-control": "no-store"})
    r.set_cookie(COOKIE, await asyncio.to_thread(_start), max_age=DAYS * 86400, path="/", secure=True, httponly=True, samesite="lax")
    return r


class RemoteAccessMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if not enabled() or scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        headers, path = Headers(scope=scope), scope.get("path", "")
        web = scope["type"] == "websocket"
        if web:
            if not (_same(headers) and _known(_cookie(headers))):
                await receive()
                return await send({"type": "websocket.close", "code": 4401})
        elif path == "/health":
            return await PlainTextResponse("ok")(scope, receive, send)
        elif path == "/login" and scope["method"] == "GET" and _known(_cookie(headers)):
            return await RedirectResponse("/", 303, SAFE)(scope, receive, send)
        elif path == "/login":
            # 只有 nginx 能连到这里，X-Real-IP 由它写入，外面传来的会被它盖掉
            who = headers.get("x-real-ip") or "本机"
            return await (await _login(scope, receive, headers, who))(scope, receive, send)
        elif not _known(_cookie(headers)):
            r = RedirectResponse("/login", 303, SAFE) if scope["method"] == "GET" and "text/html" in headers.get("accept", "") else JSONResponse({"detail": "登录已过期，请刷新页面重新登录"}, 401, SAFE)
            return await r(scope, receive, send)
        elif "origin" in headers and not _same(headers) or headers.get("sec-fetch-site", "") in ("cross-site", "same-site") and path != "/":
            return await JSONResponse({"detail": "请从工作台的页面发起请求"}, 403, SAFE)(scope, receive, send)
        elif path == "/logout" and scope["method"] == "POST":
            await asyncio.to_thread(_end, _cookie(headers))
            r = JSONResponse({"ok": True}, headers=SAFE)
            r.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="lax")
            return await r(scope, receive, send)
        # 里面的程序只认本机：核对过以后，换成本机的样子交给它
        drop = (b"host", b"origin", b"cookie", b"x-forwarded-for", b"x-forwarded-proto", b"x-real-ip")
        inner = {**scope, "client": ("127.0.0.1", 0), "scheme": "ws" if web else "http",
                 "headers": [(b"host", b"127.0.0.1"), *[h for h in scope["headers"] if h[0] not in drop]]}
        await self.app(inner, receive, send)


if __name__ == "__main__":      # 由 workbench password 调用，密码从标准输入读，不留在命令记录里
    try:
        set_password(sys.stdin.readline().rstrip("\r\n"))
    except ValueError as e:
        sys.exit(str(e))
