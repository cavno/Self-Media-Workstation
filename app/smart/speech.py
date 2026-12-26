"""本机的语音模型：把视频转成带时间的文稿，把文字读成声音。都不上传。

联网只用来下载模型，下载后核对校验码。转写用两个模型对照：一个文字准，一个带每个字的时间；写法不一致的地方留给人听。
"""
from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
import subprocess
import tarfile
import threading
import time
import urllib.request
from pathlib import Path

from app import runtime
from app.runtime_tools import find_ffmpeg

RATE = 16000
PAD, GAP = int(RATE * 0.25), int(RATE * 1.2)  # 段落前后余量、合并的最大停顿
ROOM = 512 - 45  # Fun-ASR-Nano 一次最多处理的量，减去固定提示词。声音每秒约占 17，写出的文字每秒约占 7，专有名词也占用
HERE = Path(__file__).parent / "res"
NOWIN = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
PUNCT = set("，。！？、；：,.!?;:“”\"‘’（）()《》〈〉【】[]…—-·~ \u3000\n")
STOP, PAUSE = set("。！？!?；;…"), set("，,、：:")
# 配音用的声音。编号是模型里的说话人
VOICES = {3: "女声一", 10: "女声二", 20: "女声三", 45: "女声四", 58: "男声一", 90: "男声二", 102: "男声三"}
TTS_DIR = "kokoro-int8-multi-lang-v1_1"
_tts = None
_tts_lock = threading.Lock()


class Stop(Exception):
    """用户点了停止。"""


class Problem(Exception):
    """可以直接给用户看的错误。"""


def ffmpeg() -> str:
    exe = find_ffmpeg()
    if not exe:
        raise Problem("找不到 FFmpeg，请重新安装依赖")
    return exe


def model_root() -> Path:
    p = Path(runtime.cfg.db_path).resolve().parent / "smart" / "models"
    p.mkdir(parents=True, exist_ok=True)
    return p


# ---------- 模型 ----------
def _wanted(kind: str) -> list[dict]:
    return json.loads((HERE / "models.json").read_text(encoding="utf-8"))["files" if kind == "asr" else "tts"]


def missing(kind: str) -> list[dict]:
    root = model_root()
    if kind == "tts":
        return [] if (root / TTS_DIR / ".ok").exists() else _wanted(kind)
    return [f for f in _wanted(kind) if not (root / f["path"]).exists() or (root / f["path"]).stat().st_size != f["size"]]


def status() -> dict:
    return {k: {"ready": not (m := missing(k)), "mb": round(sum(f["size"] for f in m) / 1e6)} for k in ("asr", "tts")}


def fetch(kind, progress=lambda done, total, note: None, stopped=lambda: False):
    """下载缺少的模型。中断后再次运行会接着下。每个文件核对 sha256 后才启用。"""
    todo = missing(kind)
    total, before = sum(f["size"] for f in todo), 0
    for f in todo:
        dst = model_root() / f["path"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        part = dst.with_name(dst.name + ".part")
        why = ""
        for url in f["urls"] * 2:
            try:
                have = part.stat().st_size if part.exists() else 0
                if have > f["size"]:
                    part.unlink()
                    have = 0
                if have < f["size"]:
                    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", **({"Range": f"bytes={have}-"} if have else {})})
                    with urllib.request.urlopen(req, timeout=30) as r:
                        resume = have and r.status == 206
                        have = have if resume else 0
                        with open(part, "ab" if resume else "wb") as w:
                            while True:
                                if stopped():
                                    raise Stop()
                                b = r.read(1 << 18)
                                if not b:
                                    break
                                w.write(b)
                                have += len(b)
                                progress(before + have, total, "正在下载语音模型")
                h = hashlib.sha256()
                with open(part, "rb") as r:
                    while b := r.read(1 << 20):
                        h.update(b)
                if h.hexdigest() == f["sha256"]:
                    os.replace(part, dst)
                    break
                if part.stat().st_size >= f["size"]:
                    part.unlink()
                why = "文件不完整"
            except Stop:
                raise
            except Exception as e:  # 换下一个地址
                why = str(e)
        else:
            raise Problem(f"语音模型没有下载成功（{f['path']}：{why}）。请检查网络后重试，已下载的部分会保留。")
        before += f["size"]
        if kind == "tts":
            progress(1, 1, "正在解压配音模型")
            with tarfile.open(dst) as t:
                t.extractall(model_root(), filter="data")
            (model_root() / TTS_DIR / ".ok").touch()
            dst.unlink()


# ---------- 转写 ----------
def load_models(hotwords="", threads=0):
    import sherpa_onnx as s
    m, n = model_root(), threads or max(1, min(8, (os.cpu_count() or 4) - 1))
    para = s.OfflineRecognizer.from_paraformer(str(m / "paraformer/model.int8.onnx"), str(m / "paraformer/tokens.txt"), num_threads=n)
    nano = s.OfflineRecognizer.from_funasr_nano(str(m / "nano/encoder_adaptor.int8.onnx"), str(m / "nano/llm.int8.onnx"), str(m / "nano/embedding.int8.onnx"), str(m / "nano/Qwen3-0.6B"), num_threads=n, hotwords=hotwords)
    c = s.VadModelConfig()
    c.silero_vad.model = str(m / "vad/silero_vad.onnx")
    c.silero_vad.min_silence_duration = 0.4
    c.silero_vad.min_speech_duration = 0.2
    c.silero_vad.max_speech_duration = 20
    c.sample_rate = RATE
    return para, nano, s.VoiceActivityDetector(c, buffer_size_in_seconds=60)


def word_cost(t):
    return len(re.findall(r"[^\x00-\x7f]", t)) + 2 * len(re.findall(r"[\x21-\x2b\x2d-\x7e]+", t)) + 1


def pick_words(hotwords):
    """专有名词太多会挤掉声音的位置，按顺序只取放得下的。返回 (采用的词, 一段最长几秒)。"""
    out, used = [], 0
    for w in dict.fromkeys(x.strip() for x in re.split(r"[,，、;；\n]", hotwords) if x.strip()):
        if used + word_cost(w) <= 120:
            out.append(w)
            used += word_cost(w)
    return ",".join(out), min(18, int((ROOM - used) / 24))


def cut(x, most):
    """把过长的一段在最安静的地方切开，返回 [(起, 止)]。"""
    import numpy as np
    out, a = [], 0
    while len(x) - a > most:
        lo, step = a + most * 2 // 3, RATE // 10
        n = (a + most - lo) // step
        quiet = np.abs(x[lo:lo + n * step]).reshape(n, step).mean(axis=1)
        b = lo + int(quiet.argmin()) * step + step // 2
        out.append((a, b))
        a = b
    return out + [(a, len(x))]


def hear(rec, x):
    st = rec.create_stream()
    st.accept_waveform(RATE, x)
    rec.decode_stream(st)
    return st.result


def para_chars(tokens, times):
    """把模型的词片拆成单个字符，每个字符带开始时间（秒）。"""
    out = []
    for t, s in zip(tokens, times):
        out += [(ch, s) for ch in t.replace("@@", "") if ch not in PUNCT]
    return out


def align(text, chars, start, end):
    """text 是采用的文字，chars 是另一个模型的 [(字, 秒)]。
    返回每个字的时间和不一致的地方 [[起, 长度, 另一个模型的写法]]，位置按 text 计。"""
    idx = [i for i, ch in enumerate(text) if ch not in PUNCT]
    a, b = [text[i].lower() for i in idx], [c.lower() for c, _ in chars]
    t, diff = [None] * len(text), []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal" or (op == "replace" and i2 - i1 == j2 - j1):
            for k in range(i2 - i1):
                t[idx[i1 + k]] = chars[j1 + k][1]
        if op != "equal":
            p = idx[i1] if i1 < len(idx) else len(text)
            q = idx[i2 - 1] + 1 if i2 > i1 else p
            diff.append([p, q - p, "".join(c for c, _ in chars[j1:j2])])
    # 没对上的字按前后时间均匀补上，并保证时间不倒退
    known = [(-1, start)] + [(i, x) for i, x in enumerate(t) if x is not None] + [(len(text), end)]
    for (i, x), (j, y) in zip(known, known[1:]):
        for k in range(i + 1, j):
            t[k] = x + (max(y, x) - x) * (k - i) / (j - i)
    last = start
    for k in range(len(t)):
        last = t[k] = min(end, max(last, t[k]))
    return t, diff


def sentences(text, limit=36):
    """按句末标点分句，过长的在逗号处再分。返回 [(起, 止)]。"""
    out, s = [], 0
    for i, ch in enumerate(text):
        if (ch in STOP and (i + 1 == len(text) or text[i + 1] not in STOP | set("”’\"）)"))) or (ch in "”’" and i and text[i - 1] in STOP) or (ch in PAUSE and i - s >= limit * 0.6):
            out.append((s, i + 1))
            s = i + 1
    if s < len(text):
        out.append((s, len(text)))
    return [(a, b) for a, b in out if any(c not in PUNCT for c in text[a:b])]


def merge(nano_text, para_tokens, para_times, start, end):
    """合并一段的两份结果，返回若干句。"""
    chars = [(c, start + t) for c, t in para_chars(para_tokens, para_times)]
    text = nano_text.strip()
    n, p = sum(c not in PUNCT for c in text), len(chars)
    if not n and not p:
        return []
    bad = False
    if p and not (0.5 <= n / p <= 1.8):  # 大模型偶尔会漏写或重复，字数差太多就改用另一份
        text, bad = "".join(c for c, _ in chars), True
    elif not p:
        bad = True
    t, diff = align(text, chars, start, end)
    out = []
    parts = sentences(text)
    for k, (a, b) in enumerate(parts):
        while text[a] in PUNCT and text[a] not in "“‘《（(\"":
            a += 1
        # 一句的结束：最后一个字之后留一点余量，不越过下一句的开头
        last = max(i for i in range(a, b) if text[i] not in PUNCT)
        nxt = t[parts[k + 1][0]] if k + 1 < len(parts) else end
        e = min(nxt, t[last] + 0.45) if k + 1 < len(parts) else end
        out.append({"s": round(t[a] * 1000), "e": max(round(t[a] * 1000) + 200, round(e * 1000)), "t": text[a:b],
                    "c": [round(x * 1000) for x in t[a:b]], "x": [[p0 - a, ln, alt] for p0, ln, alt in diff if a <= p0 < b or (p0 == b == len(text))], **({"bad": 1} if bad else {})})
    return out


def transcribe(video, dur, hotwords="", progress=lambda done, total, note: None, stopped=lambda: False, models=None):
    import numpy as np
    video = Path(video)
    progress(0, 1, "正在载入语音模型")
    hotwords, sec = pick_words(hotwords)
    most = RATE * sec
    para, nano, vad = models or load_models(hotwords)
    vad.reset()
    lines, win, pend = [], 512, []
    p = subprocess.Popen([ffmpeg(), "-v", "error", "-i", str(video), "-map", "0:a:0", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **NOWIN)
    dur, read = dur or 1, 0
    # 静音检测只用来找断点。相邻的话合成一段再识别，前后留余量，免得切断句子和吃掉字尾。
    buf, base, group = np.zeros(0, dtype=np.float32), 0, None

    def flush(edge):
        nonlocal buf, base, group
        if not group:
            return
        if stopped():
            raise Stop()
        buf = np.concatenate([buf, *pend])
        pend.clear()
        a, b = max(base, group[0] - PAD), min(group[1] + PAD, edge)
        x = buf[a - base:b - base].copy()
        for i, j in cut(x, most + 2 * PAD):
            r = hear(para, x[i:j])
            lines.extend(merge(hear(nano, x[i:j]).text, r.tokens, r.timestamps, (a + i) / RATE, (a + j) / RATE))
        progress(min(b / RATE, dur), dur, "正在转写")
        buf, base, group = buf[group[1] - base:], group[1], None

    def drain(edge, last=False):
        nonlocal group
        while not vad.empty():
            a = vad.front.start
            b = a + len(vad.front.samples)
            vad.pop()
            if group and (a - group[1] > GAP or b - group[0] > most):
                flush(a)
            group = [group[0] if group else a, b]
        if group and (last or edge - group[1] > GAP + RATE and not vad.is_speech_detected()):
            flush(edge)
    try:
        while b := p.stdout.read(win * 4):
            if stopped():
                raise Stop()
            x = np.frombuffer(b[: len(b) // 4 * 4], dtype=np.float32)
            if len(pend) * win > RATE * 5:
                buf = np.concatenate([buf, *pend])
                pend.clear()
            pend.append(x)
            read += len(x)
            vad.accept_waveform(x if len(x) == win else np.pad(x, (0, win - len(x))))
            if not vad.empty() or group:
                drain(read)
            elif len(buf) > RATE * 120:  # 长时间没人说话，丢掉旧的声音
                base += len(buf) - RATE * 60
                buf = buf[-RATE * 60:]
        vad.flush()
        drain(read, True)
    finally:
        p.kill()
        p.stdout.close()
        p.wait()
    if not lines:
        raise Problem("没有听到说话的声音")
    return lines


# ---------- 配音 ----------
def _voice():
    global _tts
    with _tts_lock:
        if _tts is None:
            if missing("tts"):
                raise Problem("还没有下载配音模型")
            import sherpa_onnx as s
            d = model_root() / TTS_DIR
            _tts = s.OfflineTts(s.OfflineTtsConfig(
                model=s.OfflineTtsModelConfig(
                    kokoro=s.OfflineTtsKokoroModelConfig(model=str(d / "model.int8.onnx"), voices=str(d / "voices.bin"), tokens=str(d / "tokens.txt"),
                                                         lexicon=f"{d / 'lexicon-us-en.txt'},{d / 'lexicon-zh.txt'}"),
                    num_threads=max(1, min(8, (os.cpu_count() or 4) - 1))),
                rule_fsts=",".join(str(d / f"{x}-zh.fst") for x in ("phone", "date", "number")), max_num_sentences=1))
        return _tts


def speak(text: str, voice: int, speed: float = 1.0):
    """返回 (一维 float32 声音, 采样率)。首尾的静音去掉，时间好对。"""
    import numpy as np
    m = _voice()
    with _tts_lock:
        a = m.generate(text, sid=voice, speed=speed)
    x = np.asarray(a.samples, dtype=np.float32)
    loud = np.flatnonzero(np.abs(x) > 0.01)
    if not len(loud):
        return x[:0], a.sample_rate
    pad = a.sample_rate // 25
    return x[max(0, loud[0] - pad):loud[-1] + pad], a.sample_rate
