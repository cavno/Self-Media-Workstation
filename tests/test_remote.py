"""放在服务器上用时的登录门：没登录、来自别处的请求都进不来。"""
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, Request, WebSocket
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import remote_access as gate, runtime  # noqa: E402

SITE, PASSWORD = "https://203.0.113.7", "correct-horse-9"


@pytest.fixture
def site(tmp_path, monkeypatch):
    monkeypatch.setenv("WORKBENCH_REMOTE", "1")
    monkeypatch.setattr(runtime, "cfg", SimpleNamespace(db_path=str(tmp_path / "test.db")))
    gate._fails.clear()
    inner = FastAPI()

    @inner.api_route("/api/who", methods=["GET", "POST"])
    async def who(r: Request):
        return {"host": r.headers["host"], "client": r.client.host, "names": sorted(r.headers)}

    @inner.websocket("/ws")
    async def ws(w: WebSocket):
        await w.accept()
        await w.send_text("进来了")
        await w.close()
    gate.set_password(PASSWORD)
    with TestClient(gate.RemoteAccessMiddleware(inner), base_url=SITE, follow_redirects=False) as c:
        yield c


def login(c, password=PASSWORD, origin=SITE, ip="198.51.100.1"):
    return c.post("/login", data={"password": password}, headers={"origin": origin, "x-real-ip": ip})


def test_locked_out_until_login(site):
    assert site.get("/api/who").status_code == 401
    r = site.get("/", headers={"accept": "text/html"})
    assert (r.status_code, r.headers["location"]) == (303, "/login")
    assert site.get("/health").text == "ok"
    with pytest.raises(WebSocketDisconnect):
        with site.websocket_connect("/ws", headers={"origin": SITE}):
            pass
    r = login(site)
    assert r.status_code == 303
    kept = r.headers["set-cookie"].lower()
    assert all(k in kept for k in ("__host-workbench=", "secure", "httponly", "samesite=lax", "path=/")) and "domain" not in kept
    d = site.get("/api/who").json()
    assert (d["host"], d["client"]) == ("127.0.0.1", "127.0.0.1")
    assert "cookie" not in d["names"] and "x-real-ip" not in d["names"]


def test_other_sites_refused(site):
    assert login(site, origin="https://evil.example").status_code == 403
    login(site)
    assert site.post("/api/who", headers={"origin": SITE}).status_code == 200
    for h in ({"origin": "https://evil.example"}, {"origin": "http://203.0.113.7"}, {"origin": "null"}, {"sec-fetch-site": "cross-site"}):
        assert site.post("/api/who", headers=h).status_code == 403, h
    for origin, ok in ((SITE, True), ("https://evil.example", False), (None, False)):
        try:
            with site.websocket_connect("wss://203.0.113.7/ws", headers={"origin": origin} if origin else {}) as w:
                assert w.receive_text() == "进来了" and ok
        except WebSocketDisconnect:
            assert not ok


def test_guessing_is_limited(site):
    assert [login(site, "wrong-password").status_code for _ in range(5)] == [401] * 5
    assert login(site).status_code == 429                                   # 密码对了也要等
    assert login(site, ip="198.51.100.2").status_code == 303                # 别的来源不受影响
    gate._fails.clear()
    codes = [login(site, "wrong-password", ip=f"198.51.100.{i // 4}").status_code for i in range(gate.ALL_TRIES + 1)]
    assert codes[-1] == 429 and set(codes[:-1]) == {401}


def test_logout_and_new_password(site):
    login(site)
    assert site.post("/logout", headers={"origin": SITE}).status_code == 200
    assert site.get("/api/who").status_code == 401
    login(site)
    assert site.get("/api/who").status_code == 200
    gate.set_password("another-pass-1")
    assert site.get("/api/who").status_code == 401
    with pytest.raises(ValueError):
        gate.set_password("short")


def test_password_is_not_stored(site):
    f = gate._file()
    assert PASSWORD not in f.read_text(encoding="utf-8")
    if os.name != "nt":
        assert f.stat().st_mode & 0o77 == 0


def test_off_on_own_computer(monkeypatch):
    monkeypatch.delenv("WORKBENCH_REMOTE", raising=False)
    app = FastAPI()
    app.get("/")(lambda: "ok")
    with TestClient(gate.RemoteAccessMiddleware(app)) as c:
        assert c.get("/").json() == "ok"
