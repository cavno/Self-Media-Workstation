"""视频处理程序的核心：转写、对齐两个模型的结果、给视频加字幕。没有界面，命令行和窗口共用。

视频只在本机处理，不上传。联网只用来下载语音模型。
"""
import argparse, difflib, hashlib, json, os, re, shutil, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path

VERSION = "1"
RATE = 16000
PAD, GAP = int(RATE * 0.25), int(RATE * 1.2)  # 段落前后余量、合并的最大停顿
ROOM = 512 - 45  # Fun-ASR-Nano 一次最多处理的量，减去固定提示词。声音每秒约占 17，写出的文字每秒约占 7，专有名词也占用
HERE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
EXE = ".exe" if os.name == "nt" else ""
NOWIN = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
PUNCT = set("，。！？、；：,.!?;:“”\"‘’（）()《》〈〉【】[]…—-·~ \u3000\n")
STOP, PAUSE = set("。！？!?；;…"), set("，,、：:")


class Stop(Exception):
    """用户点了停止。"""


class Problem(Exception):
    """可以直接给用户看的错误。"""


def home():
    base = os.environ.get("WB_MEDIA_HOME") or os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~/.local/share"), "wb-media")
    p = Path(base)
    p.mkdir(parents=True, exist_ok=True)
    return p


def tool(name):
    """优先用程序自带的 ffmpeg，没有再用系统里的。"""
    for p in (HERE / "ffmpeg" / (name + EXE), HERE / (name + EXE)):
        if p.exists():
            return str(p)
    found = shutil.which(name)
    if not found:
        raise Problem(f"找不到 {name}，请重新解压完整的程序文件夹")
    return found


# ---------- 模型 ----------
def model_list():
    return json.loads((HERE / "models.json").read_text(encoding="utf-8"))["files"]


def missing_models():
    root = home() / "models"
    return [f for f in model_list() if not (root / f["path"]).exists() or (root / f["path"]).stat().st_size != f["size"]]


def fetch_models(progress=lambda done, total, note: None, stopped=lambda: False):
    """下载缺少的模型。中断后再次运行会接着下。每个文件核对 sha256 后才启用。"""
    todo = missing_models()
    total, before = sum(f["size"] for f in todo), 0
    for f in todo:
        dst = home() / "models" / f["path"]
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
                    req = urllib.request.Request(url, headers={"User-Agent": "wb-media/" + VERSION, **({"Range": f"bytes={have}-"} if have else {})})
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


# ---------- 视频 ----------
def run(cmd, **k):
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, **NOWIN, **k)


def probe(video):
    r = run([tool("ffprobe"), "-v", "error", "-show_streams", "-show_format", "-of", "json", str(video)])
    if r.returncode:
        raise Problem("打不开这个视频文件，可能已损坏或格式不支持")
    d = json.loads(r.stdout.decode("utf-8", "replace"))
    v = next((s for s in d["streams"] if s["codec_type"] == "video" and not s.get("disposition", {}).get("attached_pic")), None)
    a = next((s for s in d["streams"] if s["codec_type"] == "audio"), None)
    out = {"dur": float(d["format"].get("duration") or 0), "audio": bool(a), "w": 0, "h": 0, "hdr": False, "web": False}
    if v:
        rot = next((x["rotation"] for x in v.get("side_data_list", []) if "rotation" in x), 0)
        w, h = v["width"], v["height"]
        sar = v.get("sample_aspect_ratio") or "1:1"
        n, m = (int(x) for x in sar.split(":")) if re.fullmatch(r"\d+:\d+", sar) else (1, 1)
        if n and m and n != m:
            w = round(w * n / m)
        if int(rot) % 180:
            w, h = h, w
        out.update(w=w, h=h, web=v["codec_name"] in ("h264", "vp8", "vp9", "av1") and v.get("pix_fmt") in ("yuv420p", "yuvj420p") and any(x in d["format"]["format_name"] for x in ("mp4", "webm")), hdr=v.get("color_transfer") in ("arib-std-b67", "smpte2084"))
    return out


def fingerprint(path):
    """大小加首尾各 1 MB 的校验码，用来确认网页和程序打开的是同一个视频。"""
    size = os.path.getsize(path)
    h = hashlib.sha256(str(size).encode())
    with open(path, "rb") as f:
        h.update(f.read(1 << 20))
        if size > 1 << 20:
            f.seek(max(1 << 20, size - (1 << 20)))
            h.update(f.read(1 << 20))
    return h.hexdigest()[:32]


def preview(video, info, progress, stopped):
    """手机录像常用浏览器放不了的格式。另存一份低清预览，只用来在网页里校对。"""
    out = Path(video).with_name(Path(video).stem + "_预览.mp4")
    if info["web"] or not info["w"] or out.exists():
        return None
    encode(["-i", str(Path(video).resolve()), "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=-2:'min(720,ih)',format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-g", "60", "-c:a", "aac", "-b:a", "96k"], out, info["dur"], progress, stopped, "正在生成预览")
    return out


def encode(args, out, dur, progress, stopped, note, cwd=None):
    """运行 ffmpeg，写完整后才改成正式文件名。"""
    total, part = dur or 1, Path(str(out) + ".part")
    cmd = [tool("ffmpeg"), "-y", "-v", "error", "-nostats", "-progress", "pipe:1", *args, "-movflags", "+faststart", "-map_metadata", "-1", "-f", "mp4", str(part.resolve())]
    with tempfile.TemporaryFile() as err:
        p = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=err, **NOWIN)
        try:
            for ln in p.stdout:
                if stopped():
                    raise Stop()
                if m := re.match(rb"out_time_us=(\d+)", ln):
                    progress(min(int(m[1]) / 1e6, total), total, note)
            code = p.wait()
        except BaseException:
            p.kill()
            p.wait()
            part.unlink(missing_ok=True)
            raise
        finally:
            p.stdout.close()
        if code:
            part.unlink(missing_ok=True)
            err.seek(0)
            msg = err.read().decode("utf-8", "replace").strip().splitlines()
            raise Problem("生成视频失败：" + (msg[-1] if msg else "未知原因") + "。请确认磁盘空间足够")
    os.replace(part, out)


# ---------- 转写 ----------
def load_models(hotwords="", threads=0):
    import sherpa_onnx as s
    m, n = home() / "models", threads or max(1, min(8, (os.cpu_count() or 4) - 1))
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


def transcribe(video, out=None, hotwords="", progress=lambda done, total, note: None, stopped=lambda: False, models=None):
    import numpy as np
    video = Path(video)
    info = probe(video)
    if not info["audio"]:
        raise Problem("这个视频没有声音，无法转写")
    progress(0, 1, "正在载入语音模型")
    hotwords, sec = pick_words(hotwords)
    most = RATE * sec
    para, nano, vad = models or load_models(hotwords)
    vad.reset()
    lines, win, pend = [], 512, []
    p = subprocess.Popen([tool("ffmpeg"), "-v", "error", "-i", str(video), "-map", "0:a:0", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **NOWIN)
    dur, read = info["dur"] or 1, 0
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
    doc = {"kind": "wb-transcript", "ver": 1, "app": VERSION, "at": int(time.time() * 1000),
           "media": {"name": video.name, "size": video.stat().st_size, "mark": fingerprint(video), "dur": round((info["dur"] or read / RATE) * 1000), "w": info["w"], "h": info["h"]}, "lines": lines}
    out = Path(out) if out else video.with_name(video.stem + "_文稿.json")
    preview(video, info, progress, stopped)
    save_text(out, json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
    progress(1, 1, "转写完成")
    return out, doc


def save_text(path, text):
    tmp = Path(str(path) + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


# ---------- 加字幕 ----------
def read_captions(path):
    try:
        d = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except Exception:
        raise Problem("读不懂这个字幕文件，请选择从工作台导出的字幕包")
    if not isinstance(d, dict) or d.get("kind") != "wb-captions" or not d.get("cues"):
        raise Problem("这不是工作台导出的字幕包。转写得到的文稿要先在工作台校对、确认，再导出字幕包")
    last = 0
    for c in d["cues"]:
        if not (isinstance(c, list) and len(c) == 3 and 0 <= c[0] < c[1] and c[0] >= last - 1 and str(c[2]).strip()):
            raise Problem("字幕包内容有误，请在工作台重新导出")
        last = c[1]
    return d


def stamp(ms, sep=","):
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}{sep}{ms % 1000:03d}"


def srt(cues):
    return "\n".join(f"{i}\n{stamp(s)} --> {stamp(e)}\n{t}\n" for i, (s, e, t) in enumerate(cues, 1))


def ass(cues, w, h):
    tall = h > w
    size = round(w * 60 / 1080) if tall else round(h * 0.056)
    side, low = round(w * 0.1), round(h * 380 / 1920) if tall else round(h * 0.06)

    def at(ms):
        cs = round(ms / 10)
        return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"

    def safe(t):  # 花括号和反斜杠在字幕格式里有特殊含义，换成全角
        return str(t).replace("\\", "＼").replace("{", "｛").replace("}", "｝").replace("\r", "").replace("\n", "\\N")
    return (f"[Script Info]\nScriptType: v4.00+\nPlayResX: {w}\nPlayResY: {h}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\n"
            "Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\n"
            f"Style: D,Noto Sans SC,{size},&H00FFFFFF,&H00202020,&H00000000,1,1,{max(1.5, size / 15):.1f},0,2,{side},{side},{low}\n\n[Events]\nFormat: Layer, Start, End, Style, Text\n"
            + "".join(f"Dialogue: 0,{at(s)},{at(e)},D,{safe(t)}\n" for s, e, t in cues))


def free_name(p):
    p, n = Path(p), 2
    q = p
    while q.exists() or q.with_suffix(".srt").exists():
        q = p.with_name(f"{p.stem}_{n}{p.suffix}")
        n += 1
    return q


def burn(video, captions, out=None, progress=lambda done, total, note: None, stopped=lambda: False, any_video=False):
    """生成带字幕的 MP4 和同名 SRT。原视频不改动，也不覆盖已有文件。"""
    video, d = Path(video), read_captions(captions)
    info = probe(video)
    if not info["w"]:
        raise Problem("这个文件没有画面")
    if not any_video and d.get("media", {}).get("mark") != fingerprint(video):
        raise Problem(f"这个视频和字幕包对不上。字幕包对应的是“{d.get('media', {}).get('name', '')}”")
    if not (fonts := HERE / "fonts").exists():
        raise Problem("找不到字幕字体，请重新解压完整的程序文件夹")
    out = free_name(out or video.with_name(video.stem + "_字幕.mp4"))
    w, h = info["w"] // 2 * 2, info["h"] // 2 * 2
    with tempfile.TemporaryDirectory() as tmp:
        # ffmpeg 滤镜里的 Windows 路径很难转义，所以在临时文件夹里用相对路径
        shutil.copytree(fonts, Path(tmp) / "fonts")
        (Path(tmp) / "c.ass").write_text(ass(d["cues"], w, h), encoding="utf-8")
        tone = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv," if info["hdr"] else ""
        vf = f"{tone}scale={w}:{h},setsar=1,format=yuv420p,ass=c.ass:fontsdir=fonts"
        encode(["-i", str(video.resolve()), "-map", "0:v:0", "-map", "0:a:0?", "-vf", vf, "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-c:a", "aac", "-b:a", "192k"], out, info["dur"], progress, stopped, "正在生成带字幕的视频", tmp)
    save_text(out.with_suffix(".srt"), srt(d["cues"]))
    progress(1, 1, "视频已生成")
    return out


def main(argv=None):
    a = argparse.ArgumentParser(description="视频处理程序：转写和加字幕")
    sub = a.add_subparsers(dest="cmd", required=True)
    sub.add_parser("models", help="下载语音模型")
    t = sub.add_parser("transcribe", help="把视频转成文稿")
    t.add_argument("video"), t.add_argument("-o", "--out"), t.add_argument("--words", default="", help="专有名词，用逗号隔开")
    b = sub.add_parser("burn", help="给视频加字幕")
    b.add_argument("video"), b.add_argument("captions"), b.add_argument("-o", "--out")
    for f in (sys.stdout, sys.stderr):
        if f:
            f.reconfigure(encoding="utf-8", errors="replace")
    o = a.parse_args(argv)
    seen = [0.0]

    def show(done, total, note):
        if time.time() - seen[0] > 2 or done >= total:
            seen[0] = time.time()
            print(f"{note} {done / total:.0%}", flush=True)
    try:
        if o.cmd in ("models", "transcribe"):
            fetch_models(show)
        if o.cmd == "transcribe":
            print(transcribe(o.video, o.out, o.words, show)[0])
        if o.cmd == "burn":
            print(burn(o.video, o.captions, o.out, show))
    except Problem as e:
        print("错误：" + str(e), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
