"""在账号自己的浏览器窗口里读评论、填回复。

窗口由 CreatorHub 用这个账号的独立环境（指纹浏览器）打开，人在里面翻看评论；
这里只读页面上已经显示的评论，不翻页，不另外请求平台接口，也不点“发送”。
"""
from __future__ import annotations

import logging
from functools import lru_cache
from pathlib import Path
from typing import Any

from app import runtime
from app.api.account_browser import _platform_url_allowed, open_account_browser
from app.services.login_sessions import _lease_is_alive

log = logging.getLogger("creatorhub.smart")
COMMENT_PAGE = {
    "douyin": "https://creator.douyin.com/creator-micro/interaction/comment",
    "shipinhao": "https://channels.weixin.qq.com/platform/interaction/comment",
    "kuaishou": "https://cp.kuaishou.com/article/comment",
    "bilibili": "https://member.bilibili.com/platform/comment/article",
    "xhs": "https://www.xiaohongshu.com/",      # 没有集中的评论页，要人打开自己的笔记
}


class SyncError(Exception):
    pass


@lru_cache(1)
def _script() -> str:
    d = Path(__file__).parent / "page"
    return "\n".join((d / f).read_text(encoding="utf-8") for f in ("find.js", "page.js"))


def comment_page(platform: str) -> str:
    if platform == "douyin":
        return runtime.cfg.engine.creator_comment_url or COMMENT_PAGE["douyin"]
    return COMMENT_PAGE[platform]


async def open_window(account_id: int, platform: str) -> dict:
    return await open_account_browser(account_id, url=comment_page(platform))


def is_open(account_id: int) -> bool:
    lease = runtime.open_browsers.get(account_id)
    return lease is not None and _lease_is_alive(lease)


async def _frames(account_id: int, platform: str) -> list:
    """窗口里正在看的那一页，连同页内的框架。有的平台把评论放在框架里。"""
    if not is_open(account_id):
        raise SyncError("账号窗口没有打开")
    pages = [p for p in runtime.open_browsers[account_id].context.pages if not p.is_closed() and _platform_url_allowed(platform, p.url)]
    if not pages:
        raise SyncError("窗口里没有这个平台的页面，请回到评论页")
    seen = []
    for p in reversed(pages):
        try:
            if await p.evaluate("document.visibilityState") == "visible":
                seen.append(p)
        except Exception:       # 正在跳转
            continue
    page = (seen or [pages[-1]])[0]
    return [page, *[f for f in page.frames if f != page.main_frame and not f.is_detached()]]


async def _call(target: Any, op: str, arg: dict) -> dict:
    # 每次都带上脚本，页面刷新以后也能用；已经有了的，脚本自己会跳过
    # 直接写进要执行的函数里，不用 eval，免得被页面的内容安全策略拦下
    return await target.evaluate("async ([op, arg]) => { if (!window.WbPage) {\n" + _script() + "\n} return await window.WbPage[op](arg); }", [op, arg]) or {}


async def read(account_id: int, platform: str, me: str) -> dict:
    """页面上已经显示、主理人还没回过的评论。"""
    out: dict[str, Any] = {"rows": [], "titles": [], "sent": [], "replied": [], "unsure": 0, "cut": 0}
    fail = ""
    for t in await _frames(account_id, platform):
        try:
            start = 0
            while True:
                r = await _call(t, "scan", {"who": me, "from": start})
                out["rows"] += r.get("rows") or []
                start = r.get("next") or 0
                if not start:
                    break
            out["unsure"] += r.get("unsure") or 0
            out["cut"] += r.get("cut") or 0
            out["titles"] += (await _call(t, "heads", {})).get("list") or []
            out["sent"] += (await _call(t, "sent", {})).get("list") or []
            out["replied"] += (await _call(t, "replied", {"who": me})).get("marks") or []
        except Exception as e:
            if not fail:
                fail = str(e).splitlines()[0][:200]
    if fail and not out["rows"]:
        log.info("读取评论页失败（账号 %s）：%s", account_id, fail)
        raise SyncError("页面还在加载，稍等一下再同步" if "context" in fail.lower() or "navigat" in fail.lower() else f"没能读取页面：{fail}")
    return out


async def has_text(account_id: int, platform: str, text: str) -> bool:
    for t in await _frames(account_id, platform):
        try:
            if (await _call(t, "has", {"text": text})).get("yes"):
                return True
        except Exception:
            continue
    return False


async def fill(account_id: int, platform: str, *, text: str, mark: str, reply: str, over: bool = False) -> dict:
    """打开这条评论的回复框并填好。发送由人在窗口里点。"""
    frames = await _frames(account_id, platform)
    r: dict = {"need": "show"}
    for t in frames:
        try:
            r = await _call(t, "fill", {"key": "", "want": {"text": text, "mark": mark}, "text": reply, "over": over})
        except Exception as e:
            log.info("填入失败（账号 %s）：%s", account_id, str(e).splitlines()[0][:200])
            r = {"need": "show"}
        if r.get("need") != "show":
            break
    if r.get("ok") or r.get("need") not in ("show",):
        await frames[0].bring_to_front()
    return r


async def outline(account_id: int, platform: str) -> str:
    """认不出评论时给维护的人看的页面结构，只有标签、样式名和字数。"""
    return "\n\n".join([(await _call(t, "outline", {})).get("text") or "" for t in await _frames(account_id, platform)])
