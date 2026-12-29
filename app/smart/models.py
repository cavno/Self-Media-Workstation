"""新增功能的数据表。随 init_db() 一起建，不改动上游的表。"""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlmodel import Field, SQLModel


class InboxComment(SQLModel, table=True):
    """从账号自己的评论页同步来的一条评论，连同归类、预判和回复。"""
    id: Optional[int] = Field(default=None, primary_key=True)
    platform: str = Field(default="douyin", index=True)
    account_id: int = Field(index=True)
    work_title: str = Field(default="", index=True)
    text: str = ""
    nickname: str = ""                # 只存本机，用来在页面上重新找到这条，不交给 AI
    mark: str = Field(default="", index=True)
    above: str = ""                   # 上文：主评论和先前的对话
    time_text: str = ""               # 页面上写的时间，例如“3小时前”
    # new 待归类 | review 待看 | manual 待定 | skip 不用回 | filled 已填入 | done 已回复或不回
    status: str = Field(default="new", index=True)
    outcome: str = ""                 # done 的结果：sent 已发出 | elsewhere 在别处回过 | rule 自动评论规则回过 | ignored 不回
    items_json: str = "[]"
    keywords_json: str = "[]"
    aim: str = ""
    aim_why: str = ""
    aim_by: str = ""                  # AI | 人
    reply: str = ""
    persona: str = "service"          # service | content | staff
    cites_json: str = "[]"
    gaps_json: str = "[]"
    notes_json: str = "[]"
    engine: str = ""
    error: str = ""
    sent_text: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow, index=True)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
    filled_at: Optional[datetime] = None
    done_at: Optional[datetime] = None


class StudioProject(SQLModel, table=True):
    """一条要剪辑、配字幕或配音的视频。原视频不改动。"""
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = ""
    source_path: str = ""
    owned: bool = True                # 上传来的副本，删除项目时一起删；本机原文件不删
    duration: float = 0.0
    width: int = 0
    height: int = 0
    has_audio: bool = True
    terms: str = ""                   # 专有名词，转写和断句时用
    lines_json: str = "[]"            # [{id, s 起, e 止, o 识别原文, t 改后, c 每个字的时间, cut 剪掉, ok 听过, alt, tips}]，时间为毫秒
    clips_json: str = "[]"            # AI 建议的片段 [{first, last, seconds, title, why, risk}]
    outputs_json: str = "[]"
    status: str = Field(default="ready", index=True)   # ready | busy
    error: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow, index=True)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
