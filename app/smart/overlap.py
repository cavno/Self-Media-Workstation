"""“评论回复”和自动评论规则互相核对，同一条评论不回两次。

两边拿到的评论来源不同：规则从平台接口取，有评论编号；“评论回复”从窗口页面上读，没有编号。
所以按“谁说了什么”来对：文字相同、昵称不冲突；很短的话（例如“支持”）还要看是不是同一条作品。
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any, Iterable, NamedTuple

from sqlmodel import select

from app.models import CommentTask
from app.smart.models import InboxComment
from app.smart.replies import _norm

SHORT = 10
BY_PERSON = ("filled", "done")               # 人已经处理完，或者填好了正等人点“发送”
WAITING = ("draft", "pending", "doing", "uncertain")


class _Entry(NamedTuple):
    nick: str
    title: str
    row: Any


def _key(text: str) -> str:
    return (_norm(text) or str(text).strip())[:120]     # 规则那边的原文只存前 200 个字


class Index:
    def __init__(self, entries: Iterable[tuple[str, str, str, Any]]):
        self._by: dict[str, list[_Entry]] = defaultdict(list)
        for nick, text, title, row in entries:
            if key := _key(text):
                self._by[key].append(_Entry(_norm(nick), _norm(title), row))

    def find(self, nick: str, text: str, title: str) -> Any | None:
        key = _key(text)
        nick, title = _norm(nick), _norm(title)
        for e in self._by.get(key, ()):
            if nick and e.nick and nick != e.nick:
                continue
            if len(key) < SHORT:
                if not (nick and e.nick):
                    continue
                a, b = title[:12], e.title[:12]
                if a and b and a not in e.title and b not in title:
                    continue
            return e.row
        return None


def person_index(s, account_id: int, statuses: tuple[str, ...]) -> Index:
    """“评论回复”里的评论。"""
    rows = s.exec(select(InboxComment).where(InboxComment.account_id == account_id, InboxComment.status.in_(statuses))).all()
    return Index((c.nickname, c.text, c.work_title, c) for c in rows)


def rule_index(s, account_id: int, statuses: tuple[str, ...]) -> Index:
    """规则生成的回复任务。直接评论作品的不算。"""
    rows = s.exec(select(CommentTask).where(CommentTask.account_id == account_id, CommentTask.target_comment_id != "",
                                            CommentTask.status.in_(statuses)).order_by(CommentTask.id.desc())).all()
    return Index((t.target_nick, t.target_text, t.work_desc, t) for t in rows)
