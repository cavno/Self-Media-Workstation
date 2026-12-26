"""新增两页的测试。评论页是仿写的，AI 是假的；转写和配音的模型很大，这里不测。"""
import json
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.runtime_tools import find_ffmpeg  # noqa: E402
from app.smart import studio  # noqa: E402


def line(i, s, e, t, **kw):
    n = len(t)
    return {"id": f"L{i}", "s": s, "e": e, "o": t, "t": t, "c": [round(s + (e - s) * k / n) for k in range(n)], "cut": False, "ok": False, "alt": [], "tips": [], **kw}


LINES = [line(1, 1000, 3000, "第一句话，说完了。"), line(2, 3200, 5000, "第二句话不要。", cut=True), line(3, 7000, 9000, "第三句话还在。")]


@pytest.fixture(scope="module")
def web(tmp_path_factory):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    here = tmp_path_factory.mktemp("serve")
    with open(here / "log.txt", "wb") as log:
        p = subprocess.Popen([sys.executable, str(ROOT / "tests" / "serve.py"), str(here), str(port)], stdout=log, stderr=log)
        c = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=60, trust_env=False)
        for _ in range(120):
            try:
                c.get("/api/studio")
                break
            except httpx.TransportError:
                assert p.poll() is None, (here / "log.txt").read_text(errors="replace")
                time.sleep(0.5)
        c.here = here
        yield c
        c.close()
        p.terminate()
        p.wait(20)


@pytest.fixture(scope="module")
def account(web):
    i = web.post("/__test/account").json()["id"]
    assert web.post(f"/api/smart/comments/{i}/open").status_code == 409      # 没确认同意，不能用
    web.put(f"/api/smart/profile/{i}", json={"consent": True, "creator": "主理人"}).raise_for_status()
    return i


def wait(web, path, ready):
    for _ in range(100):
        d = web.get(path).json()
        if ready(d):
            return d
        time.sleep(0.2)
    raise AssertionError(d)


@pytest.mark.parametrize("page", ["nested", "flat", "bottom", "rich", "shadow"])
def test_comments(web, account, page):
    base = f"/api/smart/comments/{account}"
    web.post(f"/__test/page/{page}")
    web.post(base + "/open").raise_for_status()
    assert web.post(base + "/sync?auto=true").json()["added"] == 5
    d = wait(web, base, lambda d: not d["working"])
    mine = {c["text"]: c for c in d["comments"] if c["text"].startswith(page)}
    ask, unsure, other = mine[f"{page}：人有没有自由？"], mine[f"{page}：没有吧"], mine[f"{page}：那这个空间有多大？"]
    assert ask["status"] == "review" and ask["aim_name"] == "想弄明白" and ask["reply"].startswith("【AI")
    assert unsure["status"] == "manual" and unsure["reply"] == ""
    assert web.post(f"/api/smart/comment/{ask['id']}/fill", json={}).json()["ok"]
    assert web.get("/__test/sent").json() == []                              # 填好以后不会自己发
    web.post("/__test/send")
    assert web.get("/__test/sent").json() == [[ask["text"], ask["reply"]]]
    d = wait(web, base, lambda d: web.post(base + "/sync").json() and any(c["id"] == ask["id"] for c in web.get(base).json()["done"]))
    assert web.post(base + "/sync").json()["added"] == 0
    left = {c["id"] for c in web.get(base).json()["comments"]}
    assert {unsure["id"], other["id"]} <= left                               # 同一串里别人的评论不能跟着划掉


def test_engine(web):
    assert [m["id"] for m in web.get("/api/smart/engine/agy").json()["models"]] == ["gemini-4-hydrogen-low", "gemini-4-hydrogen-high"]
    assert web.post("/api/smart/engine/test").json() == {"ok": True, "label": "Agy"}


def test_plan():
    keep, spans = studio.plan(LINES, studio.Render(), 10.0, 25.0)
    assert [x["id"] for x in keep] == ["L1", "L3"]
    assert spans[0][0] == 0 and spans[-1][1] == 10                           # 整条不改停顿时，头尾照原样
    assert spans[0][1] <= 3.2 and spans[1][0] >= 5.0                         # 剪掉的那句一点不留
    assert studio.moved(7000, spans) == round((spans[0][1] + 7 - spans[1][0]) * 1000)
    keep, spans = studio.plan(LINES, studio.Render(first="L3", last="L3"), 10.0, 25.0)
    assert len(spans) == 1 and spans[0][0] >= 6.5
    with pytest.raises(studio.Problem):
        studio.plan(LINES, studio.Render(first="L2", last="L2"), 10.0, 25.0)


def test_captions():
    x = line(1, 0, 8000, "康德说 good will 是唯一无条件的善，别的东西都要看用它的人是怎么想的。")
    cues = studio.line_cues(x, 14, ["good will"], 0, 8000)
    assert len(cues) > 1 and all(studio._wide(t) <= 14 for *_, t in cues) and any("good will" in t for *_, t in cues)
    assert all(a[1] <= b[0] for a, b in zip(cues, cues[1:])) and cues[-1][1] == 8000
    x["t"] = "康德说的 good will 是唯一无条件的善。"
    ts = studio.char_times(x)
    assert len(ts) == len(x["t"]) + 1 and ts == sorted(ts)
    assert "｛" in studio.ass([[0, 1000, r"{\an8}"]], 1920, 1080, "", 1000)


def test_render(web):
    """真的剪一次：竖屏、剪掉一句、带字幕，检查大小和长度。"""
    src = web.here / "源.mp4"
    subprocess.run([find_ffmpeg(), "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=10", "-f", "lavfi", "-i", "sine=d=10", "-shortest", str(src)], check=True)
    i = web.post("/api/studio/local", json={"path": str(src)}).json()["id"]
    import sqlite3
    with sqlite3.connect(web.here / "data" / "test.db") as db:
        db.execute("update studioproject set lines_json=? where id=?", (json.dumps(LINES), i))
    web.post(f"/api/studio/{i}/render", json={"title": "成片", "shape": "crop"}).raise_for_status()
    d = wait(web, f"/api/studio/{i}", lambda d: not d["job"])
    assert not d["error"] and len(d["outputs"]) == 1
    o = d["outputs"][0]
    out = web.here / "out.mp4"
    out.write_bytes(web.get(f"/api/studio/{i}/out/{o['id']}.mp4").content)
    info, want = studio.probe(out), sum(b - a for a, b in studio.plan(LINES, studio.Render(), 10.0, 25.0)[1])
    assert (info["width"], info["height"]) == (1080, 1920) and abs(info["duration"] - want) < 0.1
    assert "第三句话还在" in web.get(f"/api/studio/{i}/out/{o['id']}.srt").text
    web.post(f"/api/studio/{i}/typos").raise_for_status()
    d = wait(web, f"/api/studio/{i}", lambda d: not d["job"])
    assert [len(x["tips"]) for x in d["lines"]] == [1, 0, 0]                 # 原文里找不到的“错字”不收
    web.post(f"/api/studio/{i}/clips", json={}).raise_for_status()
    wait(web, f"/api/studio/{i}", lambda d: not d["job"])
    web.delete(f"/api/studio/{i}").raise_for_status()
    assert src.is_file()                                                     # 本机原文件不能删
