# PyInstaller 打包配置。ffmpeg/ 里要先放好 ffmpeg.exe 和 ffprobe.exe，见 .github/workflows/media-windows.yml
# 出两个程序，共用一个文件夹：双击用的窗口版，和命令行版
from PyInstaller.utils.hooks import collect_dynamic_libs

a = Analysis(["app.py"], binaries=collect_dynamic_libs("sherpa_onnx"),
             datas=[("models.json", "."), ("fonts", "fonts"), ("ffmpeg", "ffmpeg")], hiddenimports=["sherpa_onnx"])
pyz = PYZ(a.pure)
win = EXE(pyz, a.scripts, exclude_binaries=True, name="视频处理程序", console=False)
cli = EXE(pyz, a.scripts, exclude_binaries=True, name="wb-media", console=True)
COLLECT(win, cli, a.binaries, a.datas, name="视频处理程序")
