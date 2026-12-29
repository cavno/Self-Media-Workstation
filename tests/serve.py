"""给测试用的服务：真的 CreatorHub，加上一个仿写的评论页窗口和假的 agy。用法：serve.py <空文件夹> <端口>"""
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT, here = Path(__file__).resolve().parents[1], Path(sys.argv[1]).resolve()
sys.path.insert(0, str(ROOT))
config = here / "config.yaml"
if not config.exists():
    config.write_text(f"storage:\n  db_path: {json.dumps(str(here / 'data' / 'test.db'))}\n", encoding="utf-8")
os.environ["CREATORHUB_CONFIG_PATH"] = str(config)
os.chdir(here)

import uvicorn  # noqa: E402

from app import runtime  # noqa: E402
from app.db import get_session  # noqa: E402
from app.main import app  # noqa: E402
from app.models import CommentRule, CommentTask, DouyinAccount  # noqa: E402
from app.smart import agy, sync  # noqa: E402

FAKE = here / ("agy.cmd" if os.name == "nt" else "agy")
# 路径经环境变量交给 cmd：cmd 按系统代码页读 .cmd 文件，直接写进去的中文路径会变成乱码
os.environ.update(FAKE_PYTHON=sys.executable, FAKE_SCRIPT=str(ROOT / "tests" / "fake_agy.py"))
FAKE.write_text('@"%FAKE_PYTHON%" "%FAKE_SCRIPT%" %*\n' if os.name == "nt" else '#!/bin/sh\nexec "$FAKE_PYTHON" "$FAKE_SCRIPT" "$@"\n', encoding="utf-8")
FAKE.chmod(0o755)
agy._find = lambda: str(FAKE)
state = {"page": "nested", "tab": None}


async def open_window(account_id: int, platform: str) -> dict:
    """代替指纹浏览器：同样的网址，内容换成仿写的页面，不联网。"""
    from patchright.async_api import async_playwright
    if not state.get("browser"):
        state["pw"] = await async_playwright().start()
        exe = "/opt/pw-browsers/chromium"
        state["browser"] = await state["pw"].chromium.launch(executable_path=exe if Path(exe).exists() else None)
    context = await state["browser"].new_context()
    html = (ROOT / "tests" / "pages" / f"{state['page']}.html").read_text(encoding="utf-8")
    await context.route("**/*", lambda r: r.fulfill(body=html, content_type="text/html", headers={"content-security-policy": "script-src 'unsafe-inline'"}))
    state["tab"] = await context.new_page()
    await state["tab"].goto(sync.comment_page(platform))
    runtime.open_browsers[account_id] = SimpleNamespace(context=context, active=True, page=state["tab"], close=context.close)
    return {"ok": True}


sync.open_window = open_window


@app.post("/__test/account")
async def account():
    with get_session() as s:
        a = DouyinAccount(platform="douyin", nickname="主理人", alias="演示账号", status="active")
        s.add(a)
        s.commit()
        return {"id": a.id}


@app.post("/__test/page/{name}")
async def page(name: str):
    state["page"] = name
    runtime.open_browsers.clear()
    return {}


@app.post("/__test/send")
async def send():
    """扮演人：在窗口里点“发送”。"""
    await state["tab"].locator("[data-send]").click()
    return {}


@app.get("/__test/sent")
async def sent():
    return await state["tab"].evaluate("window.__sent", isolated_context=False)


@app.post("/__test/rule/{account_id}")
async def rule(account_id: int):
    with get_session() as s:
        r = CommentRule(platform="douyin", account_id=account_id, mode="auto_reply", target_kind="self", enabled=False, templates='["谢谢"]')
        s.add(r)
        s.commit()
        return {"id": r.id}


@app.post("/__test/task/{account_id}/{rule_id}")
async def task(account_id: int, rule_id: int, body: dict):
    with get_session() as s:
        t = CommentTask(account_id=account_id, rule_id=rule_id, aweme_id="1", target_comment_id=body["nick"], target_nick=body["nick"],
                        target_text=body["text"], content="规则拟的回复", status=body["status"])
        s.add(t)
        s.commit()
        return {"id": t.id}


@app.post("/__test/run/{rule_id}")
async def run_rule(rule_id: int, rows: list[list[str]]):
    """试跑一次规则。评论由测试给出，不去平台上读。"""
    async def found(*_):
        return [{"aweme_id": "2", "target_comment_id": n, "target_nick": n, "source_text": x} for n, x in rows], ""
    runtime.engine._discover_targets = found
    runtime.engine.risk.preflight = lambda *_: SimpleNamespace(allowed=True, reason="", signal="", next_allowed_at=None)      # 连着试跑，不等间隔
    return await runtime.engine.preview_comment_rule(rule_id)


@app.post("/__test/send-task/{task_id}")
async def send_task(task_id: int):
    r = await runtime.engine._execute_comment_task_locked(task_id)
    with get_session() as s:
        return {"status": s.get(CommentTask, task_id).status, "ok": r["ok"]}


app.router.routes.insert(0, app.router.routes.pop())
for _ in range(7):
    app.router.routes.insert(0, app.router.routes.pop(-1)) if app.router.routes[-1].path.startswith("/__test") else None
uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[2]), log_level="warning")
