"""在网页里显示服务器上的账号窗口。只在放到服务器上用时启用，登录由 remote_access 把关。"""
from __future__ import annotations

import asyncio
import logging
import os

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.remote_access import enabled

router = APIRouter()
log = logging.getLogger("creatorhub.smart")


@router.websocket("/desk/ws")
async def screen(ws: WebSocket):
    """把网页和服务器的虚拟屏幕接起来，只搬运数据。"""
    path = os.environ.get("WORKBENCH_SCREEN", "")
    if not enabled() or not path:
        return await ws.close(4404)
    await ws.accept()
    try:
        reader, writer = await asyncio.open_unix_connection(path)
    except OSError as e:
        log.warning("连不上虚拟屏幕：%s", e)
        return await ws.close(4503)

    async def up():
        while True:
            writer.write(await ws.receive_bytes())
            await writer.drain()

    async def down():
        while data := await reader.read(65536):
            await ws.send_bytes(data)
    jobs = [asyncio.create_task(up()), asyncio.create_task(down())]
    try:
        await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for j in jobs:
            j.cancel()
        for r in await asyncio.gather(*jobs, return_exceptions=True):
            if isinstance(r, Exception) and not isinstance(r, (WebSocketDisconnect, OSError, RuntimeError, KeyError)):
                log.warning("虚拟屏幕中断：%r", r)
        writer.close()
        try:
            await ws.close()
        except RuntimeError:      # 网页那头已经关了
            pass
