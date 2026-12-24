"""用打包好的程序真的走一遍：开窗口、下载模型、转写、加字幕。python e2e.py <程序文件夹>。会下载约 1.3 GB。

目录名故意带中文和空格，因为 Windows 用户名和文件夹常常这样。"""
import json, os, subprocess, sys, tempfile, urllib.request
from pathlib import Path

here = Path(sys.argv[1]).resolve()
exe = ".exe" if os.name == "nt" else ""
tmp = Path(tempfile.mkdtemp()) / "测试 目录"
tmp.mkdir()
env = {**os.environ, "WB_MEDIA_HOME": os.environ.get("WB_MEDIA_HOME") or str(tmp / "模型 家")}
SAMPLE = "https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-2023-09-14/resolve/main/test_wavs/0.wav"


def go(*a):
    print("运行", *a, flush=True)
    subprocess.run([str(x) for x in a], check=True, env=env, timeout=1500)


go(here / ("视频处理程序" + exe), "--smoke")
cli, ff = here / ("wb-media" + exe), here / "_internal/ffmpeg" / ("ffmpeg" + exe)
wav, v = tmp / "a.wav", tmp / "录像 1.mov"
urllib.request.urlretrieve(SAMPLE, wav)
go(ff, "-v", "error", "-f", "lavfi", "-i", "color=navy:s=720x1280:r=25", "-i", wav, "-shortest", "-c:v", "libx265", "-c:a", "aac", v)
go(cli, "transcribe", v)
doc = json.loads((tmp / "录像 1_文稿.json").read_text(encoding="utf-8"))
print([x["t"] for x in doc["lines"]])
assert doc["lines"] and (tmp / "录像 1_预览.mp4").exists()
pack = tmp / "包.json"
pack.write_text(json.dumps({"kind": "wb-captions", "media": doc["media"], "cues": [[x["s"], x["e"], x["t"][:14]] for x in doc["lines"]]}), encoding="utf-8")
go(cli, "burn", v, pack)
out = tmp / "录像 1_字幕.mp4"
assert out.stat().st_size > 10000 and out.with_suffix(".srt").exists()
print("全部通过")
