"""视频处理程序的窗口。Windows 上双击运行。带参数时按命令行方式工作。"""
import os, queue, sys, threading, traceback
from pathlib import Path
import wbmedia as W


def window(smoke=False):
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk
    if os.name == "nt":
        try:
            import ctypes
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            pass
    root = tk.Tk()
    root.title("视频处理程序")
    k = max(1, root.winfo_fpixels("1i") / 96)
    root.geometry(f"{int(620 * k)}x{int(500 * k)}")
    root.minsize(int(520 * k), int(460 * k))
    font = ("Microsoft YaHei UI", 11) if os.name == "nt" else ("Noto Sans CJK SC", 11)
    ttk.Style().configure(".", font=font)
    ttk.Style().configure("H.TLabel", font=(font[0], 13, "bold"))
    box = ttk.Frame(root, padding=int(18 * k))
    box.pack(fill="both", expand=True)
    q, stop, busy, last = queue.Queue(), threading.Event(), [False], [None]
    wrap = int(560 * k)

    ttk.Label(box, text="第一步：转写录像", style="H.TLabel").pack(anchor="w")
    ttk.Label(box, text="选择录像，得到“文稿”文件，再到工作台的“视频”页导入、校对。录像不会上传。", wraplength=wrap).pack(anchor="w", pady=(2, 6))
    ttk.Label(box, text="专有名词，用逗号隔开（选填）。最多约 25 个，重要的写在前面").pack(anchor="w")
    words = tk.Text(box, height=3, font=font, wrap="word")
    words.pack(fill="x", pady=(2, 8))
    memo = W.home() / "words.txt"
    if memo.exists():
        words.insert("1.0", memo.read_text("utf-8"))
    b1 = ttk.Button(box, text="选择录像并转写")
    b1.pack(anchor="w")
    ttk.Separator(box).pack(fill="x", pady=int(16 * k))
    ttk.Label(box, text="第二步：给录像加字幕", style="H.TLabel").pack(anchor="w")
    ttk.Label(box, text="选择工作台导出的“字幕包”，再选原录像，生成带字幕的新视频和 SRT 文件。原录像不会改动。", wraplength=wrap).pack(anchor="w", pady=(2, 6))
    b2 = ttk.Button(box, text="选择字幕包和录像")
    b2.pack(anchor="w")
    ttk.Separator(box).pack(fill="x", pady=int(16 * k))
    note = tk.StringVar(value="准备好了" if not W.missing_models() else "第一次转写前会下载约 1.3 GB 的语音模型，只需下载一次")
    ttk.Label(box, textvariable=note, wraplength=wrap).pack(anchor="w")
    bar = ttk.Progressbar(box, maximum=1000)
    bar.pack(fill="x", pady=6)
    row = ttk.Frame(box)
    row.pack(anchor="w")
    b3, b4 = ttk.Button(row, text="停止", state="disabled"), ttk.Button(row, text="打开所在文件夹", state="disabled")
    b3.pack(side="left"), b4.pack(side="left", padx=8)

    def start(job):
        busy[0] = True
        stop.clear()
        for b in (b1, b2):
            b["state"] = "disabled"
        b3["state"] = "normal"

        def go():
            try:
                q.put(("done", job(lambda d, t, n: q.put(("p", d / t if t else 0, n)))))
            except W.Stop:
                q.put(("stopped",))
            except W.Problem as e:
                q.put(("bad", str(e)))
            except Exception:
                log = W.home() / "error.txt"
                log.write_text(traceback.format_exc(), "utf-8")
                q.put(("bad", f"出错了，没有完成。详细记录在 {log}"))
        threading.Thread(target=go, daemon=True).start()

    def poll():
        try:
            while True:
                m = q.get_nowait()
                if m[0] == "p":
                    bar["value"] = m[1] * 1000
                    note.set(f"{m[2]} {m[1]:.0%}")
                    continue
                busy[0] = False
                for b in (b1, b2):
                    b["state"] = "normal"
                b3["state"] = "disabled"
                if m[0] == "done":
                    last[0] = m[1]
                    b4["state"] = "normal"
                    note.set(f"完成，已保存：{m[1]}")
                else:
                    bar["value"] = 0
                    note.set("已停止" if m[0] == "stopped" else m[1])
                    if m[0] == "bad":
                        messagebox.showerror("没有完成", m[1])
        except queue.Empty:
            pass
        root.after(150, poll)

    kinds = [("视频或录音", "*.mp4 *.mov *.mkv *.avi *.m4v *.wmv *.flv *.ts *.webm *.mp3 *.m4a *.wav"), ("所有文件", "*.*")]

    def do_transcribe():
        v = filedialog.askopenfilename(title="选择录像", filetypes=kinds)
        if not v:
            return
        text = words.get("1.0", "end").strip()
        memo.write_text(text, "utf-8")
        hot = ",".join(x.strip() for x in text.replace("，", ",").replace("、", ",").replace("\n", ",").split(",") if x.strip())
        out = W.free_name(Path(v).with_name(Path(v).stem + "_文稿.json"))

        def job(p):
            W.fetch_models(p, stop.is_set)
            return W.transcribe(v, out, hot, p, stop.is_set)[0]
        start(job)

    def do_burn():
        c = filedialog.askopenfilename(title="选择工作台导出的字幕包", filetypes=[("字幕包", "*.json"), ("所有文件", "*.*")])
        if not c:
            return
        try:
            name = W.read_captions(c).get("media", {}).get("name", "")
        except W.Problem as e:
            messagebox.showerror("没有完成", str(e))
            return
        same = Path(c).with_name(Path(name).name) if name else None
        v = str(same) if same and same.exists() else filedialog.askopenfilename(title=f"选择原录像：{name}", filetypes=kinds)
        if v:
            start(lambda p: W.burn(v, c, None, p, stop.is_set))

    def show():
        p = Path(last[0]).resolve()
        if os.name == "nt":
            import subprocess
            subprocess.Popen(f'explorer /select,"{p}"')

    def leave():
        if not busy[0] or messagebox.askyesno("还没有完成", "正在处理，确定要退出吗？"):
            stop.set()
            root.destroy()
    b1["command"], b2["command"], b3["command"], b4["command"] = do_transcribe, do_burn, stop.set, show
    root.protocol("WM_DELETE_WINDOW", leave)
    poll()
    if smoke:
        root.after(1500, root.destroy)
    root.mainloop()


if __name__ == "__main__":
    if sys.argv[1:] == ["--smoke"]:
        window(True)
    elif len(sys.argv) > 1:
        sys.exit(W.main())
    else:
        window()
