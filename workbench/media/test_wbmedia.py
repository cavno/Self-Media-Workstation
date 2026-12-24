"""python -m unittest test_wbmedia -v。需要 ffmpeg，不需要语音模型。"""
import functools, hashlib, http.server, json, os, subprocess, tempfile, threading, unittest
from pathlib import Path
from unittest import mock
import wbmedia as W


def ff(*a):
    subprocess.run([W.tool("ffmpeg"), "-y", "-v", "error", *map(str, a)], check=True)


def clip(p, size="320x240", dur=2, *more):
    ff("-f", "lavfi", "-i", f"color=black:s={size}:r=10:d={dur}", "-f", "lavfi", "-i", f"sine=d={dur}", *more, p)
    return p


class Text(unittest.TestCase):
    def test_align(self):
        t, d = W.align("你好，世界。", [("你", 1), ("号", 1.2), ("世", 2), ("界", 2.2)], 0.5, 3)
        self.assertEqual([t[0], t[1], t[3], t[4]], [1, 1.2, 2, 2.2])
        self.assertEqual(d, [[1, 1, "号"]])
        self.assertEqual(t, sorted(t))

    def test_align_gap(self):
        t, d = W.align("甲乙丙丁", [("甲", 0), ("丁", 3)], 0, 4)
        self.assertEqual([round(x, 2) for x in t], [0, 1, 2, 3])
        self.assertEqual(d, [[1, 2, ""]])
        self.assertEqual(W.align("甲乙", [], 1, 2)[0], sorted(W.align("甲乙", [], 1, 2)[0]))

    def test_sentences(self):
        s = "他说：“好。”然后走了！真的吗？"
        self.assertEqual([s[a:b] for a, b in W.sentences(s)], ["他说：“好。”", "然后走了！", "真的吗？"])
        self.assertEqual(W.sentences("。。"), [])
        long = "一" * 30 + "，" + "二" * 30
        self.assertEqual(len(W.sentences(long)), 2)

    def test_merge(self):
        r = W.merge("早上好。吃了吗？", list("早上好吃了吗"), [0, .2, .4, 2, 2.2, 2.4], 10, 13)
        self.assertEqual([x["t"] for x in r], ["早上好。", "吃了吗？"])
        self.assertEqual([r[0]["s"], r[1]["s"]], [10000, 12000])
        self.assertTrue(all(len(x["c"]) == len(x["t"]) and x["s"] < x["e"] for x in r))
        self.assertLessEqual(r[0]["e"], r[1]["s"])

    def test_merge_bad_model(self):  # 一个模型重复输出时改用另一个，并标记出来
        r = W.merge("好" * 50, list("今天很好"), [0, .2, .4, .6], 0, 1)
        self.assertEqual(("今天很好", 1), (r[0]["t"], r[0]["bad"]))
        self.assertEqual(W.merge("", [], [], 0, 1), [])

    def test_words_and_length(self):  # 模型一次能处理的总量有限，词多了声音就要切短
        self.assertEqual(W.pick_words(""), ("", 18))
        w, sec = W.pick_words("good will，绝对精神、绝对精神\n" + ",".join(f"第{i}个很长的专有名词" for i in range(50)))
        self.assertTrue(w.startswith("good will,绝对精神,第0个") and "第40个" not in w)
        self.assertTrue(12 <= sec < 18)

    def test_cut(self):  # 过长的一段在安静处切开，不丢声音
        import numpy as np
        x = np.ones(W.RATE * 30, dtype=np.float32)
        x[int(W.RATE * 9.5):W.RATE * 10] = 0
        c = W.cut(x, W.RATE * 12)
        self.assertTrue(9.5 <= c[0][1] / W.RATE <= 10)
        self.assertEqual([c[0][0], c[-1][1]], [0, len(x)])
        self.assertTrue(all(a[1] == b[0] for a, b in zip(c, c[1:])) and all(b - a <= W.RATE * 12 for a, b in c))

    def test_srt_ass(self):
        self.assertEqual(W.srt([[1000, 3723004, "字"]]), "1\n00:00:01,000 --> 01:02:03,004\n字\n")
        a = W.ass([[0, 1500, "{\\b1}字"]], 1080, 1920)
        self.assertIn("0:00:00.00,0:00:01.50,D,｛＼b1｝字", a)


class Video(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.d = Path(t.name) / "中文 目录, it's [1]"
        self.d.mkdir()

    def pack(self, v, cues, name="包.json"):
        p = self.d / name
        p.write_text(json.dumps({"kind": "wb-captions", "media": {"name": v.name, "mark": W.fingerprint(v)}, "cues": cues}), encoding="utf-8")
        return p

    def bright(self, v, at):  # 画面下半部分有多少亮点，用来判断有没有字幕
        r = subprocess.run([W.tool("ffmpeg"), "-v", "error", "-ss", str(at), "-i", str(v), "-frames:v", "1", "-vf", "crop=iw:ih/2:0:ih/2", "-pix_fmt", "gray", "-f", "rawvideo", "-"], capture_output=True, check=True)
        return sum(x > 200 for x in r.stdout)

    def test_burn(self):
        for size in ("321x241", "240x426"):  # 奇数尺寸和竖屏
            v = clip(self.d / f"录像 {size}.mkv", size, 2, "-c:v", "ffv1")
            before = v.read_bytes()
            out = W.burn(v, self.pack(v, [[1000, 1900, "字幕测试"]]))
            self.assertEqual(before, v.read_bytes())
            self.assertGreater(self.bright(out, 1.4), 40)
            self.assertEqual(self.bright(out, 0.4), 0)
            self.assertTrue(out.with_suffix(".srt").exists())
            i = W.probe(out)
            self.assertTrue(i["web"] and i["audio"] and abs(i["dur"] - 2) < 0.3)
            self.assertEqual(W.burn(v, self.pack(v, [[0, 900, "二"]])).name, f"录像 {size}_字幕_2.mp4")
            self.assertEqual([], list(self.d.glob("*.part")))

    def test_rotated(self):
        a, b = clip(self.d / "a.mp4", "320x240"), self.d / "b.mp4"
        ff("-display_rotation", "90", "-i", a, "-c", "copy", b)
        self.assertEqual((240, 320), (W.probe(b)["w"], W.probe(b)["h"]))
        out = W.probe(W.burn(b, self.pack(b, [[0, 900, "字"]])))
        self.assertEqual((240, 320), (out["w"], out["h"]))

    def test_refuse(self):
        v, other = clip(self.d / "a.mp4"), clip(self.d / "b.mp4", "160x120")
        with self.assertRaisesRegex(W.Problem, "对不上"):
            W.burn(other, self.pack(v, [[0, 900, "字"]]))
        for cues in ([], [[900, 100, "字"]], [[0, 900, " "]], [[0, 900, "字"], [100, 1000, "字"]]):
            with self.assertRaises(W.Problem):
                W.read_captions(self.pack(v, cues))
        bad = self.d / "坏.mp4"
        bad.write_bytes(b"x" * 100)
        with self.assertRaisesRegex(W.Problem, "打不开"):
            W.probe(bad)
        mute = self.d / "无声.mp4"
        ff("-i", v, "-an", "-c", "copy", mute)
        with self.assertRaisesRegex(W.Problem, "没有声音"):
            W.transcribe(mute)

    def test_stop(self):
        v = clip(self.d / "a.mp4")
        with self.assertRaises(W.Stop):
            W.burn(v, self.pack(v, [[0, 900, "字"]]), stopped=lambda: True)
        self.assertEqual([], [p for p in self.d.iterdir() if "字幕" in p.name])

    def test_preview(self):
        v = clip(self.d / "a.mkv", "640x480", 2, "-c:v", "ffv1")
        p = W.preview(v, W.probe(v), lambda *a: None, lambda: False)
        self.assertTrue(W.probe(p)["web"])
        self.assertIsNone(W.preview(p, W.probe(p), None, None))


class Download(unittest.TestCase):
    def test_resume_and_check(self):
        with tempfile.TemporaryDirectory() as t:
            good, root = os.urandom(300000), Path(t) / "srv"
            root.mkdir()
            (root / "ok").write_bytes(good), (root / "bad").write_bytes(b"x" * 300000)

            class Quiet(http.server.SimpleHTTPRequestHandler):
                def log_message(self, *a):
                    pass
            srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            u = f"http://127.0.0.1:{srv.server_port}/"
            f = {"path": "m/x.bin", "size": len(good), "sha256": hashlib.sha256(good).hexdigest(), "urls": [u + "none", u + "bad", u + "ok"]}
            with mock.patch.dict(os.environ, {"WB_MEDIA_HOME": str(Path(t) / "家"), "NO_PROXY": "127.0.0.1"}), mock.patch.object(W, "model_list", lambda: [f]):
                part = W.home() / "models/m/x.bin.part"
                part.parent.mkdir(parents=True)
                part.write_bytes(good[:1000])  # 上次下了一半
                W.fetch_models()
                self.assertEqual(good, (W.home() / "models/m/x.bin").read_bytes())
                self.assertEqual([], W.missing_models())
                f["path"], f["urls"] = "m/y.bin", [u + "bad"]
                with self.assertRaisesRegex(W.Problem, "没有下载成功"):
                    W.fetch_models()
                self.assertFalse((W.home() / "models/m/y.bin").exists())
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
