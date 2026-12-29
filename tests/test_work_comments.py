"""“单账号精细管理”里抓抖音作品评论：直连、失败后改用浏览器、只用浏览器，三种方式都要能走完。"""
import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import db  # noqa: E402
from app.engine import work_sync  # noqa: E402
from app.models import DouyinAccount  # noqa: E402

RAW = [{"cid": "c1", "text": "讲得真好", "create_time": 1, "user": {"nickname": "甲"}}, {"cid": "c2", "text": "同问", "reply_id": "c1", "create_time": 2, "user": {"nickname": "乙"}}]


@pytest.fixture
def sync(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "_engine", None)
    db.init_db(str(tmp_path / "test.db"))
    with db.get_session() as s:
        a = DouyinAccount(platform="douyin", nickname="主理人", status="active", identity_mode="native",
                          storage_state=json.dumps({"cookies": [{"name": "sessionid", "value": "x", "domain": ".douyin.com"}]}))
        s.add(a)
        s.commit()
        i = a.id

    def go(mode, api_error=""):
        class Client:
            last_error = api_error

            def __init__(self, *a, **kw):
                pass

            def session_scope(self):
                return self

            async def __aenter__(self):
                return self

            async def __aexit__(self, *a):
                return False

            async def fetch_all_comments(self, item):
                return [] if api_error else RAW

        async def by_browser(*a, **kw):
            return RAW, ""
        monkeypatch.setattr(work_sync, "DouyinClient", Client)
        monkeypatch.setattr(work_sync, "fetch_comments", by_browser)
        engine = work_sync.WorkSyncMixin()
        engine.cfg = SimpleNamespace(engine=SimpleNamespace(douyin_read_mode=mode, request_timeout_seconds=5, comment_max_scrolls=1, block_media_resources=True))
        engine.browser = SimpleNamespace(identity_for=lambda a: None)
        engine._proxy_bad = lambda a: False
        engine._direct_request_ua = lambda a: "UA"
        return asyncio.run(engine._sync_work_comments_locked(i, "douyin", "v1", ""))
    return go


@pytest.mark.parametrize("mode, api_error, source", [("api", "", "api"), ("hybrid", "", "api"), ("hybrid", "http_500", "browser_fallback"), ("browser", "", "browser")])
def test_douyin(sync, mode, api_error, source):
    r = sync(mode, api_error)
    assert r["ok"] and not r["error"] and (r["fetched"], r["added"], r["source"]) == (2, 2, source)
    assert sync(mode, api_error)["added"] == 0                              # 再抓一次，不重复收


def test_douyin_api_only_failure(sync):
    r = sync("api", "http_500")
    assert not r["ok"] and "http_500" in r["error"]
