"""评论管理：同步、归类拟答、审核、填入。"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime
from pathlib import Path

from sqlmodel import select

from app import runtime
from app.db import get_session
from app.models import DouyinAccount
from app.settings import get_setting, set_setting
from app.smart import ai, overlap, replies, sync
from app.smart.models import InboxComment

log = logging.getLogger("creatorhub.smart")
BATCH = 10
OPEN = ("new", "review", "manual", "skip", "filled")
_titles: dict[int, str] = {}               # 账号正在看的作品标题
_working: dict[int, asyncio.Task] = {}     # 账号正在跑的归类和拟答
_failed: dict[int, str] = {}
_guard: dict[int, asyncio.Lock] = {}


class InboxError(Exception):
    pass


# ---------- 设定和素材 ----------
def profile(account_id: int) -> replies.Profile:
    try:
        return replies.Profile.model_validate_json(get_setting(f"smart.profile.{account_id}") or "{}")
    except ValueError:
        return replies.Profile()


def save_profile(account_id: int, p: replies.Profile) -> replies.Profile:
    set_setting(f"smart.profile.{account_id}", p.model_dump_json())
    return p


def corpus_dir(account_id: int) -> Path:
    return Path(runtime.cfg.db_path).resolve().parent / "smart" / "corpus" / str(account_id)


def corpus_list(account_id: int) -> list[dict]:
    d = corpus_dir(account_id)
    return [{"name": f.name, "chars": len(f.read_text(encoding="utf-8"))} for f in sorted(d.glob("*")) if f.suffix in (".txt", ".md")] if d.exists() else []


def corpus_path(account_id: int, name: str) -> Path:
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", Path(name).name).strip(". ")
    if Path(name).suffix.lower() not in (".txt", ".md") or not Path(name).stem:
        raise InboxError("素材只收 .txt 和 .md 文件")
    return corpus_dir(account_id) / (Path(name).stem[:80] + Path(name).suffix.lower())


def _corpus(account_id: int) -> list[dict]:
    d = corpus_dir(account_id)
    return [c for f in sorted(d.glob("*")) if f.suffix in (".txt", ".md") for c in replies.split_corpus(f.stem, f.read_text(encoding="utf-8"))] if d.exists() else []


def account(account_id: int) -> DouyinAccount:
    with get_session() as s:
        a = s.get(DouyinAccount, account_id)
        if a is None:
            raise InboxError("账号不存在")
        if a.platform not in sync.COMMENT_PAGE:
            raise InboxError("这个平台的评论管理还没有做")
        s.expunge(a)
        return a


def _ready(account_id: int) -> DouyinAccount:
    a = account(account_id)
    if not profile(account_id).consent:
        raise InboxError("先在“回复设定”里确认账号注册人知道并同意")
    return a


# ---------- 展示 ----------
def view(c: InboxComment, p: replies.Profile | None = None) -> dict:
    d = c.model_dump(exclude={"items_json", "keywords_json", "cites_json", "gaps_json", "notes_json", "mark"})
    for k in ("created_at", "updated_at", "filled_at", "done_at"):
        d[k] = d[k].isoformat() + "Z" if d[k] else None
    items = json.loads(c.items_json)
    d.update(items=[{**i, "kind": replies.INTENT[i["intent"]], "human": replies.human_reason(i)} for i in items],
             aim_name=replies.AIM.get(c.aim, ""), cites=json.loads(c.cites_json), gaps=json.loads(c.gaps_json), notes=json.loads(c.notes_json),
             checks=_check(c, p or profile(c.account_id)) if c.reply else [])
    return d


def _rule(index: overlap.Index, c: InboxComment) -> dict | None:
    """自动评论规则也给这条拟了回复、还没发完的，提醒人一声。"""
    t = index.find(c.nickname, c.text, c.work_title)
    return {"status": t.status, "content": t.content} if t else None


def _check(c: InboxComment, p: replies.Profile) -> list[dict]:
    return replies.check(c.reply, c.persona, p, comment=c.text, above=c.above, title=c.work_title, cites=json.loads(c.cites_json), items=json.loads(c.items_json))


def state(account_id: int) -> dict:
    p = profile(account_id)
    with get_session() as s:
        rows = s.exec(select(InboxComment).where(InboxComment.account_id == account_id).order_by(InboxComment.id.desc()).limit(500)).all()
        waiting = overlap.rule_index(s, account_id, overlap.WAITING)
        open_rows = [{**view(c, p), "rule": _rule(waiting, c)} for c in reversed(rows) if c.status in OPEN]
        done = [view(c, p) for c in rows if c.status == "done"][:100]
    task = _working.get(account_id)
    return {"window": sync.is_open(account_id), "title": _titles.get(account_id, ""), "working": bool(task and not task.done()),
            "error": _failed.get(account_id, ""), "consent": p.consent, "comments": open_rows, "done": done, "engine": ai.label()}


# ---------- 同步 ----------
def _touch(c: InboxComment, **kw) -> None:
    for k, v in kw.items():
        setattr(c, k, v)
    c.updated_at = datetime.utcnow()


def _done(c: InboxComment, outcome: str, text: str = "") -> None:
    _touch(c, status="done", outcome=outcome, sent_text=text, done_at=datetime.utcnow(), error="")


async def pull(account_id: int) -> dict:
    """把窗口里已经显示的评论收进来。只在本机读页面，不产生网络请求。"""
    a = _ready(account_id)
    async with _guard.setdefault(account_id, asyncio.Lock()):
        got = await sync.read(account_id, a.platform, a.nickname or "")
        titles = list(dict.fromkeys(got["titles"]))
        # 换了作品，原来的标题就不在页面上了，重新认一个
        cur = _titles.get(account_id, "")
        if got["rows"] and (not cur or not await sync.has_text(account_id, a.platform, cur)):
            cur = _titles[account_id] = titles[0] if titles else ""
        added = 0
        with get_session() as s:
            known = {c.mark: c for c in s.exec(select(InboxComment).where(InboxComment.account_id == account_id)).all()}
            for r in got["rows"]:
                if r["mark"] in known or not r["text"] or len(r["text"]) > 1000:
                    continue
                c = known[r["mark"]] = InboxComment(platform=a.platform, account_id=account_id, work_title=cur[:200], text=r["text"], nickname=r["nick"][:80],
                                                    mark=r["mark"], above=(r["above"] or "")[:1000], time_text=(r["time"] or "")[:30])
                s.add(c)
                added += 1
            sent = overlap.rule_index(s, account_id, ("done",))
            for c in known.values():
                if c.status in OPEN and c.status != "filled" and (t := sent.find(c.nickname, c.text, c.work_title)):
                    _done(c, "rule", t.content)
            for x in got["sent"]:
                c = known.get(x["mark"])
                if c and c.status == "filled":
                    _done(c, "sent", x["text"])
            for m in got["replied"]:
                c = known.get(m)
                if c and c.status in OPEN:
                    # 填入以后页面上出现了主理人的回复，就是发出去了；没填过的，是在别处回的
                    _done(c, "sent" if c.status == "filled" else "elsewhere", c.reply if c.status == "filled" else "")
            s.commit()
        return {"added": added, "titles": titles[:8], "title": cur, "seen": len(got["rows"]), "unsure": got["unsure"] + got["cut"]}


def set_title(account_id: int, title: str) -> None:
    """认错了作品标题时由人改，还没归类的一起改过来。"""
    old, title = _titles.get(account_id, ""), title.strip()[:200]
    _titles[account_id] = title
    with get_session() as s:
        for c in s.exec(select(InboxComment).where(InboxComment.account_id == account_id, InboxComment.work_title == old, InboxComment.status != "done")).all():
            _touch(c, work_title=title)
        s.commit()


# ---------- 归类和拟答 ----------
def start(account_id: int, ids: list[int] | None = None) -> bool:
    """ids 为空时处理所有待归类的；给了 ids 就重做这几条。"""
    task = _working.get(account_id)
    if task and not task.done():
        return False
    _ready(account_id)
    _failed.pop(account_id, None)
    _working[account_id] = asyncio.get_running_loop().create_task(_work(account_id, ids))
    return True


async def _work(account_id: int, ids: list[int] | None) -> None:
    try:
        with get_session() as s:
            q = select(InboxComment.id).where(InboxComment.account_id == account_id)
            q = q.where(InboxComment.id.in_(ids), InboxComment.status != "done") if ids else q.where(InboxComment.status == "new", InboxComment.error == "")
            todo = list(s.exec(q.order_by(InboxComment.id)).all())
        for i in range(0, len(todo), BATCH):
            await _batch(account_id, todo[i:i + BATCH])
    except ai.AiError as e:
        _failed[account_id] = str(e)
    except Exception:
        log.exception("归类和拟答失败（账号 %s）", account_id)
        _failed[account_id] = "归类和拟答中断了，请重试；一直不行就看日志"


async def _batch(account_id: int, ids: list[int]) -> None:
    p, now = profile(account_id), datetime.now()
    with get_session() as s:
        rows = {c.id: c for c in s.exec(select(InboxComment).where(InboxComment.id.in_(ids))).all()}
        jobs = [{"id": c.id, "platform": c.platform, "title": c.work_title, "text": c.text, "above": c.above,
                 "time": f"页面上写的是“{c.time_text}”，读入于 {c.created_at:%Y-%m-%d %H:%M} UTC" if c.time_text else "没有读取",
                 "aim_by": c.aim_by, "aim": c.aim, "aim_why": c.aim_why} for c in (rows[i] for i in ids if i in rows)]
    # 人改过预判的，归类重做，预判照人改的
    fixed = {j["id"]: (j["aim"], j["aim_why"]) for j in jobs if j["aim_by"] == "人"}
    sorted_ = await replies.sort(ai.ask, jobs, p)
    ready = []
    for j in jobs:
        r = sorted_[j["id"]]
        if isinstance(r, Exception):
            _save(j["id"], error=str(r))
            continue
        if j["id"] in fixed:
            r["aim"], r["aim_why"] = fixed[j["id"]]
        j.update(r)
        todo = replies.writable(r["items"])
        human = any(map(replies.human_reason, r["items"]))
        _save(j["id"], items_json=json.dumps(r["items"], ensure_ascii=False), keywords_json=json.dumps(r["keywords"], ensure_ascii=False), aim=r["aim"],
              aim_why=r["aim_why"], aim_by=j["aim_by"] or "AI", reply="", cites_json="[]", gaps_json="[]", notes_json="[]", engine=ai.label(), error="",
              status="new" if todo else "manual" if human else "skip", persona="staff" if human and not todo else "service")
        if todo:
            ready.append(j)
    written = await replies.write(ai.ask, ready, p, _corpus(account_id), f"{now:%Y-%m-%d %H:%M}")
    for j in ready:
        r = written[j["id"]]
        if isinstance(r, Exception):
            _save(j["id"], error=str(r))
            continue
        human = r["gaps"] or any(map(replies.human_reason, j["items"]))
        _save(j["id"], reply=r["text"], persona=r["persona"], cites_json=json.dumps(r["cites"], ensure_ascii=False), gaps_json=json.dumps(r["gaps"], ensure_ascii=False),
              notes_json=json.dumps(r["notes"], ensure_ascii=False), status="manual" if human else "review", error="")


def _save(cid: int, **kw) -> None:
    with get_session() as s:
        c = s.get(InboxComment, cid)
        if c and c.status not in ("done", "filled"):     # AI 在写的时候，人已经处理掉了
            _touch(c, **kw)
            s.commit()


# ---------- 人的操作 ----------
def edit(cid: int, *, reply: str | None = None, staff: bool | None = None, aim: str | None = None, aim_why: str | None = None) -> dict:
    with get_session() as s:
        c = _get(s, cid)
        p = profile(c.account_id)
        if staff is not None:
            c.persona = "staff" if staff else ("content" if [i["persona"] for i in json.loads(c.items_json)] == ["content"] else "service")
        if reply is not None:
            c.reply = reply.strip()[:1000]
        if (staff is not None or reply is not None) and c.reply:
            c.reply = f"【{p.label(c.persona)}】" + re.sub(r"^【[^】]*】", "", c.reply).strip()
            if c.status in ("new", "skip"):
                c.status = "manual"
        if aim is not None:
            if aim not in replies.AIM:
                raise InboxError("请选择意图")
            c.aim, c.aim_by = aim, "人"
        if aim_why is not None:
            c.aim_why = aim_why.strip()[:120]
        _touch(c)
        s.commit()
        s.refresh(c)
        return view(c, p)


def _get(s, cid: int) -> InboxComment:
    c = s.get(InboxComment, cid)
    if c is None:
        raise InboxError("这条评论不存在")
    if c.status == "done":
        raise InboxError("这条已经处理完了")
    return c


NEED = {
    "show": "窗口里现在看不到这条评论。请在窗口里翻到它，再点一次",
    "click": "没能打开这条的回复框。请在窗口里点它的“回复”，再点一次",
    "paste": "这个回复框填不进去。请点“复制”，自己粘贴",
}


async def approve(cid: int, over: bool = False) -> dict:
    """人看过并批准以后，填进窗口里的回复框。发送由人点。"""
    with get_session() as s:
        c = _get(s, cid)
        s.expunge(c)
    a = _ready(c.account_id)
    if not c.reply:
        raise InboxError("还没有写回复")
    if stop := [x["msg"] for x in _check(c, profile(c.account_id)) if x["block"]]:
        raise InboxError("改好才能填入：" + "；".join(stop))
    with get_session() as s:
        if overlap.rule_index(s, c.account_id, ("doing", "uncertain")).find(c.nickname, c.text, c.work_title):
            raise InboxError("自动评论规则正在回这条，或者发出后没有确认结果。请先到“任务与审核”里看一下")
    async with _guard.setdefault(c.account_id, asyncio.Lock()):
        r = await sync.fill(c.account_id, a.platform, text=c.text, mark=c.mark, reply=c.reply, over=over)
    if not r.get("ok"):
        if r.get("has") or r.get("other"):
            return {"ok": False, "ask": f"回复框里已经有字：“{(r.get('has') or r['other'])[:60]}”。" + ("要换掉吗？" if r.get("has") else "请先处理它。"), "over": bool(r.get("has"))}
        raise InboxError(f"平台有字数上限，只填进了前 {r['cut']} 个字，请改短" if r.get("cut") else NEED.get(r.get("need", ""), NEED["show"]))
    with get_session() as s:
        row = _get(s, cid)
        _touch(row, status="filled", filled_at=datetime.utcnow())
        s.commit()
    return {"ok": True}


def finish(cid: int, outcome: str) -> None:
    with get_session() as s:
        c = _get(s, cid)
        if outcome == "back":
            _touch(c, status="review" if c.reply else "manual")
        elif outcome in ("sent", "ignored"):
            _done(c, outcome, c.reply if outcome == "sent" else "")
        else:
            raise InboxError("不认识的操作")
        s.commit()


def purge(account_id: int) -> int:
    """清掉这个账号已处理完的评论。"""
    with get_session() as s:
        rows = s.exec(select(InboxComment).where(InboxComment.account_id == account_id, InboxComment.status == "done")).all()
        for c in rows:
            s.delete(c)
        s.commit()
        return len(rows)
