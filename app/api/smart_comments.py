"""评论管理和 AI 引擎的接口。"""
from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlmodel import select

from app.db import get_session
from app.models import DouyinAccount
from app.smart import agy, ai, inbox, replies, sync

router = APIRouter(prefix="/api/smart")


class _Errors:
    """业务错误直接把原因给人看。"""
    def __enter__(self):
        return self

    def __exit__(self, kind, e, tb):
        if isinstance(e, (inbox.InboxError, sync.SyncError, ai.AiError, agy.AgyError)):
            raise HTTPException(409, str(e)) from e
        return False


class TitleIn(BaseModel):
    title: str = Field(max_length=200)


class IdsIn(BaseModel):
    ids: list[int] = Field(default_factory=list, max_length=200)


class EditIn(BaseModel):
    reply: str | None = Field(default=None, max_length=1000)
    staff: bool | None = None
    aim: str | None = None
    aim_why: str | None = Field(default=None, max_length=120)


class ApproveIn(BaseModel):
    over: bool = False


class FinishIn(BaseModel):
    outcome: str


@router.get("/engine")
async def get_engine():
    return {"config": ai.get_config(), "channels": ai.channels(), "label": ai.label()}


@router.put("/engine")
async def put_engine(body: ai.EngineConfig):
    return {"config": ai.save_config(body), "label": ai.label()}


@router.get("/engine/agy")
async def agy_status():
    r = await agy.status()
    if r["ok"]:
        try:
            r["models"] = await agy.models()
        except agy.AgyError as e:
            r["models"], r["error"] = [], str(e)
    return r


@router.post("/engine/test")
async def test_engine():
    with _Errors():
        r = ai.parse(await ai.ask('只输出 JSON：{"ok":true}'))
        return {"ok": isinstance(r, dict) and r.get("ok") is True, "label": ai.label()}


@router.get("/accounts")
async def accounts():
    with get_session() as s:
        rows = s.exec(select(DouyinAccount).where(DouyinAccount.platform.in_(list(sync.COMMENT_PAGE)))).all()
        return {"accounts": [{"id": a.id, "platform": a.platform, "name": a.alias or a.nickname or f"账号 {a.id}", "status": a.status} for a in rows], "aims": replies.AIM}


@router.get("/comments/{account_id}")
async def state(account_id: int):
    with _Errors():
        inbox.account(account_id)
        return inbox.state(account_id)


@router.post("/comments/{account_id}/open")
async def open_window(account_id: int):
    with _Errors():
        a = inbox._ready(account_id)
        return await sync.open_window(account_id, a.platform)


@router.post("/comments/{account_id}/sync")
async def pull(account_id: int, auto: bool = False):
    with _Errors():
        r = await inbox.pull(account_id)
        r["started"] = auto and r["added"] > 0 and inbox.start(account_id)
        return r


@router.put("/comments/{account_id}/title")
async def title(account_id: int, body: TitleIn):
    inbox.set_title(account_id, body.title)
    return {"ok": True}


@router.post("/comments/{account_id}/draft")
async def draft(account_id: int, body: IdsIn):
    with _Errors():
        return {"started": inbox.start(account_id, body.ids or None)}


@router.get("/comments/{account_id}/outline")
async def outline(account_id: int):
    with _Errors():
        return {"text": await sync.outline(account_id, inbox._ready(account_id).platform)}


@router.delete("/comments/{account_id}/done")
async def purge(account_id: int):
    return {"deleted": inbox.purge(account_id)}


@router.patch("/comment/{cid}")
async def edit(cid: int, body: EditIn):
    with _Errors():
        return inbox.edit(cid, **body.model_dump())


@router.post("/comment/{cid}/fill")
async def fill(cid: int, body: ApproveIn):
    with _Errors():
        return await inbox.approve(cid, body.over)


@router.post("/comment/{cid}/finish")
async def finish(cid: int, body: FinishIn):
    with _Errors():
        inbox.finish(cid, body.outcome)
        return {"ok": True}


@router.get("/profile/{account_id}")
async def get_profile(account_id: int):
    return {"profile": inbox.profile(account_id), "corpus": inbox.corpus_list(account_id)}


@router.put("/profile/{account_id}")
async def put_profile(account_id: int, body: replies.Profile):
    with _Errors():
        inbox.account(account_id)
        return {"profile": inbox.save_profile(account_id, body)}


@router.post("/profile/{account_id}/corpus")
async def add_corpus(account_id: int, file: UploadFile = File(...)):
    with _Errors():
        inbox.account(account_id)
        path = inbox.corpus_path(account_id, file.filename or "")
        data = await file.read(5_000_001)
        if len(data) > 5_000_000:
            raise inbox.InboxError("一份素材不能超过 5 MB")
        for enc in ("utf-8-sig", "gb18030"):
            try:
                text = data.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise inbox.InboxError("读不懂这个文件的文字编码")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return {"corpus": inbox.corpus_list(account_id)}


@router.delete("/profile/{account_id}/corpus/{name}")
async def del_corpus(account_id: int, name: str):
    with _Errors():
        inbox.corpus_path(account_id, name).unlink(missing_ok=True)
        return {"corpus": inbox.corpus_list(account_id)}
