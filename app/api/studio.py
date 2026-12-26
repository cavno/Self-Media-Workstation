"""视频剪辑、字幕和配音的接口。"""
from __future__ import annotations

import io
import uuid
import wave
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlmodel import select

from app import runtime
from app.db import get_session
from app.progress_hub import run_in_io_pool, run_in_media_pool
from app.smart import speech, studio
from app.smart.models import StudioProject
from app.smart.speech import Problem

router = APIRouter(prefix="/api/studio")


class _Errors:
    def __enter__(self):
        return self

    def __exit__(self, kind, e, tb):
        if isinstance(e, Problem):
            raise HTTPException(409, str(e)) from e
        return False


class PathIn(BaseModel):
    path: str = Field(min_length=1, max_length=1000)


class LinesIn(BaseModel):
    changes: list[dict[str, Any]] = Field(max_length=5000)


class MetaIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    terms: str | None = Field(default=None, max_length=1000)


class ClipsIn(BaseModel):
    low: int = Field(default=30, ge=5, le=600)
    high: int = Field(default=90, ge=10, le=1200)


class VoiceIn(BaseModel):
    voice: int
    speed: float = Field(default=1.0, ge=0.7, le=1.5)
    text: str = Field(default="你好，这是配音的试听。", max_length=100)


@router.get("")
async def index():
    with get_session() as s:
        rows = s.exec(select(StudioProject).order_by(StudioProject.id.desc())).all()
        return {"projects": [studio.view(p, False) for p in rows], "models": speech.status(), "voices": [{"id": k, "name": v} for k, v in speech.VOICES.items()]}


@router.post("/upload")
async def upload(file: UploadFile = File(...)):
    name = Path(file.filename or "视频").name
    if Path(name).suffix.lower() not in studio.VIDEO:
        raise HTTPException(409, "只支持 " + "、".join(sorted(studio.VIDEO)))
    folder = studio.root(0).parent / "source"
    folder.mkdir(parents=True, exist_ok=True)
    dst = folder / (uuid.uuid4().hex + Path(name).suffix.lower())
    try:
        with open(dst, "wb") as f:
            while chunk := await file.read(1 << 20):
                await run_in_io_pool(f.write, chunk)
        with _Errors():
            return {"id": await run_in_io_pool(studio.create, dst, Path(name).stem, True)}
    except BaseException:
        dst.unlink(missing_ok=True)
        raise


@router.post("/local")
async def local(body: PathIn):
    """直接用本机的文件，不复制。"""
    path = Path(body.path.strip().strip('"'))
    with _Errors():
        if not path.is_absolute() or not path.is_file():
            raise Problem("找不到这个文件，请填完整的路径")
        return {"id": await run_in_io_pool(studio.create, path, path.stem, False)}


@router.post("/voice")
async def voice(body: VoiceIn):
    with _Errors():
        if body.voice not in speech.VOICES:
            raise Problem("没有这种声音")
        if speech.missing("tts"):
            raise Problem("第一次试听要先下载配音模型")
        x, rate = await run_in_media_pool(speech.speak, body.text, body.voice, body.speed)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes((x.clip(-1, 1) * 32767).astype("<i2").tobytes())
        return Response(buf.getvalue(), media_type="audio/wav")


@router.get("/{pid}")
async def one(pid: int):
    with _Errors():
        return studio.view(studio.get(pid))


@router.patch("/{pid}")
async def meta(pid: int, body: MetaIn):
    with _Errors():
        studio.get(pid)
        studio.update(pid, **body.model_dump(exclude_none=True))
        return studio.view(studio.get(pid))


@router.delete("/{pid}")
async def remove(pid: int):
    with _Errors():
        studio.remove(pid)
        return {"ok": True}


@router.get("/{pid}/video")
async def video(pid: int):
    with _Errors():
        p = Path(studio.get(pid).source_path)
        if not p.is_file():
            raise Problem("找不到原视频，可能被移动或删除了")
        return FileResponse(p)


@router.post("/{pid}/transcribe")
async def transcribe(pid: int):
    with _Errors():
        studio.transcribe(pid)
        return {"ok": True}


@router.put("/{pid}/lines")
async def lines(pid: int, body: LinesIn):
    with _Errors():
        studio.edit_lines(pid, body.changes)
        return {"ok": True}


@router.post("/{pid}/typos")
async def typos(pid: int):
    with _Errors():
        studio.find_typos(pid)
        return {"ok": True}


@router.post("/{pid}/clips")
async def clips(pid: int, body: ClipsIn):
    with _Errors():
        studio.find_clips(pid, body.low, max(body.low, body.high))
        return {"ok": True}


@router.post("/{pid}/render")
async def render(pid: int, body: studio.Render):
    with _Errors():
        studio.make(pid, body)
        return {"ok": True}


@router.post("/{pid}/voice-model")
async def voice_model(pid: int):
    """先把配音模型下载好，才能试听。"""
    with _Errors():
        studio.get(pid)
        studio.begin(pid, "正在下载配音模型", lambda tell, stopped: speech.fetch("tts", tell, stopped))
        return {"ok": True}


@router.post("/{pid}/stop")
async def stop(pid: int):
    studio.stop(pid)
    return {"ok": True}


@router.get("/{pid}/out/{oid}.{kind}")
async def out(pid: int, oid: str, kind: str, download: bool = False):
    with _Errors():
        o = studio.output(pid, oid)
        path = Path(o["path"]) if kind == "mp4" else Path(o["path"]).with_suffix(".srt")
        if kind not in ("mp4", "srt") or not path.is_file():
            raise Problem("找不到这个文件")
        return FileResponse(path, filename=f"{o['title']}.{kind}" if download else None)

