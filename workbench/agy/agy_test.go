package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

// 测试时，用测试程序自己冒充 agy：复制一份改名，放到 PATH 最前面
func TestMain(m *testing.M) {
	if os.Getenv("WB_FAKE_AGY") != "" {
		fake(os.Args[1:])
		return
	}
	os.Exit(m.Run())
}

func fake(args []string) {
	has := func(f string) string {
		if i := slices.Index(args, f); i >= 0 && i+1 < len(args) {
			return args[i+1]
		}
		return ""
	}
	fail := func(code int, s string) { fmt.Fprintln(os.Stderr, s); os.Exit(code) }
	switch {
	case slices.Contains(args, "--version"):
		fmt.Println("1.6.4")
	case slices.Contains(args, "--help"):
		fmt.Fprintln(os.Stderr, "Usage of agy.exe:\n  --input-format   Input format\n  --output-format  Output format\n  --disable-slash-commands  x\n  --agent          Agent\n  --log-file       Log\n  --model          Model")
		if os.Getenv("WB_FAKE_AGY") != "old" {
			fmt.Fprintln(os.Stderr, "  --settings       Settings for this session only")
		}
	case args[0] == "login":
		if os.Getenv("WB_FAKE_AGY") == "out" {
			fail(1, "Error: not signed in; run 'agy.exe login' to sign in")
		}
	case args[0] == "models":
		fmt.Fprintln(os.Stderr, "Fetching available models...")
		fmt.Println("gemini-helium-low      Gemini Helium (Low)\ngemini-helium-xhigh    Gemini Helium (xHigh)\n\nclaude-opus-5-5  Claude Opus 5.5 (thinking)")
	default:
		var in struct{ Message struct{ Content string } }
		if err := json.NewDecoder(os.Stdin).Decode(&in); err != nil {
			fail(1, "bad input")
		}
		fmt.Println(`{"event":"init","init":{"agent":"` + has("--agent") + `"}}`)
		say := func(r map[string]any) {
			b, _ := json.Marshal(map[string]any{"event": "result", "result": r})
			fmt.Println(string(b))
			io.Copy(io.Discard, os.Stdin) // 真的 agy 也要等输入关掉才退出
		}
		// 没答上来，过一会儿再试
		again := func(n int, why string) {
			f, _ := os.Create(has("--log-file"))
			for i := range n {
				fmt.Fprintf(f, "I1225 21:46:27.412703     607 machine_generate.go:599] Run: attempt %d failed (%s), retrying in 4s\n", i+1, why)
				fmt.Println(`{"event":"step_update","step_update":{"state":"DONE","step_type":"error_message"}}`)
				time.Sleep(50 * time.Millisecond)
			}
		}
		p := in.Message.Content
		switch { // 几种报错都照抄官方 1.6.4 版的
		case strings.Contains(p, "没额度"):
			fmt.Fprintln(os.Stderr, "error: You have exhausted your quota on this model.\nAGY_ERROR: {\"short_error\":\"agent executor error: generating and executing: Error 429, Message: You have exhausted your capacity on this model. Your quota will reset after 3h22m10s., Status: RESOURCE_EXHAUSTED\"}")
			say(map[string]any{"status": "ERROR", "error": "You have exhausted your quota on this model."})
			os.Exit(3)
		case strings.Contains(p, "连不上"):
			again(3, `doRequest: error sending request: Post "https://x/v1beta": dial tcp 127.0.0.1:60638: connectex: No connection could be made because the target machine actively refused it.`)
			time.Sleep(time.Minute)
		case strings.Contains(p, "很忙"):
			again(8, "Error 503, Message: The model is overloaded. Please try again later., Status: UNAVAILABLE, Details: []")
			say(map[string]any{"status": "ERROR", "error": "agent executor error: generating and executing: Error 503, Message: The model is overloaded. Please try again later., Status: UNAVAILABLE, Details: []"})
			os.Exit(3)
		case strings.Contains(p, "忙过又好了"):
			again(4, "Error 503, Message: The model is overloaded. Please try again later., Status: UNAVAILABLE, Details: []")
			say(map[string]any{"status": "SUCCESS", "response": "好了"})
		case strings.Contains(p, "半路要登录"):
			fmt.Fprintln(os.Stderr, "Authentication required. Please visit the URL to log in:")
			time.Sleep(time.Minute)
		case strings.Contains(p, "很久"): // 再启动一个孩子，看会不会一起停
			c := exec.Command(os.Args[0], "孩子")
			c.Stdin = strings.NewReader(`{"message":{"content":"孩子"}}`)
			c.Start()
			c.Wait()
		case p == "孩子":
			f := os.Getenv("WB_BEAT")
			for i := range 300 {
				os.WriteFile(f, []byte(fmt.Sprint(i)), 0o600)
				time.Sleep(100 * time.Millisecond)
			}
		default:
			s, _ := os.ReadFile(has("--settings"))
			a, _ := os.ReadFile(filepath.Join(".agents", "agents", has("--agent")+".md"))
			l, _ := os.ReadDir(".")
			r, _ := json.Marshal(map[string]any{"settings": json.RawMessage(s), "agent": string(a), "files": len(l), "model": has("--model"), "proxy": os.Getenv("HTTPS_PROXY"), "size": len(p)})
			say(map[string]any{"status": "SUCCESS", "response": string(r)})
		}
	}
}

func useFake(t *testing.T, kind string) {
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(self)
	if err != nil {
		t.Fatal(err)
	}
	dir, name := t.TempDir(), "agy"
	if runtime.GOOS == "windows" {
		name = "agy.exe"
	}
	if err := os.WriteFile(filepath.Join(dir, name), b, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("WB_FAKE_AGY", kind)
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:9")
}

// 冒充浏览器：按规定的格式收发
type browser struct {
	t   *testing.T
	in  *io.PipeWriter
	out *io.PipeReader
	end chan struct{}
}

func open(t *testing.T) *browser {
	ir, iw := io.Pipe()
	or, ow := io.Pipe()
	b := &browser{t, iw, or, make(chan struct{})}
	go func() { serve(ir, ow, newAgy()); ow.Close(); close(b.end) }()
	t.Cleanup(func() { iw.Close(); <-b.end })
	return b
}

func (b *browser) send(id, op string, a any) {
	m, _ := json.Marshal(map[string]any{"id": id, "op": op, "a": a})
	b.in.Write(append(binary.NativeEndian.AppendUint32(nil, uint32(len(m))), m...))
}

type answer struct {
	ID        string
	OK        bool
	R         map[string]any
	Code, Why string
}

func (b *browser) get() answer {
	var n uint32
	if err := binary.Read(b.out, binary.NativeEndian, &n); err != nil {
		b.t.Fatal("没有回应：", err)
	}
	m := make([]byte, n)
	io.ReadFull(b.out, m)
	var a answer
	if err := json.Unmarshal(m, &a); err != nil {
		b.t.Fatal(err)
	}
	return a
}

func (b *browser) call(op string, a any) answer { b.send("1", op, a); return b.get() }

func task(p string) map[string]any {
	return map[string]any{"prompt": p, "model": ""}
}

func TestHello(t *testing.T) {
	useFake(t, "ok")
	b := open(t)
	if r := b.call("hello", nil); !r.OK || r.R["ver"] != "1.6.4" || r.R["login"] != true || r.R["miss"] != nil {
		t.Fatalf("%+v", r)
	}
	r := b.call("models", nil)
	if s := fmt.Sprint(r.R["list"]); s != "[[gemini-helium-low Gemini Helium (Low)] [gemini-helium-xhigh Gemini Helium (xHigh)] [claude-opus-5-5 Claude Opus 5.5 (thinking)]]" {
		t.Fatal(s)
	}
	if r := b.call("什么", nil); r.OK || r.Code != "old" {
		t.Fatalf("%+v", r)
	}
}

func TestMissing(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	t.Setenv("LOCALAPPDATA", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	if r := open(t).call("hello", nil); r.Code != "noagy" {
		t.Fatalf("%+v", r)
	}
}

func TestNotSignedIn(t *testing.T) {
	useFake(t, "out")
	b := open(t)
	if r := b.call("hello", nil); !r.OK || r.R["login"] != false {
		t.Fatalf("%+v", r)
	}
	if r := b.call("run", task("你好")); r.Code != "login" {
		t.Fatalf("没登录时不能交任务：%+v", r)
	}
}

// 管不住工具的旧版本，不能用
func TestOld(t *testing.T) {
	useFake(t, "old")
	b := open(t)
	if r := b.call("hello", nil); fmt.Sprint(r.R["miss"]) != "[--settings]" {
		t.Fatalf("%+v", r)
	}
	if r := b.call("run", task("你好")); r.Code != "old" {
		t.Fatalf("%+v", r)
	}
}

func TestRun(t *testing.T) {
	useFake(t, "ok")
	b := open(t)
	long := strings.Repeat("长评论", 100000)
	a := task(long)
	a["model"] = "gemini-helium-low"
	r := b.call("run", a)
	var d map[string]any
	json.Unmarshal([]byte(fmt.Sprint(r.R["text"])), &d)
	if !r.OK || d["files"] != 1.0 || d["model"] != "gemini-helium-low" || d["size"] != float64(len(long)) || d["proxy"] != "http://127.0.0.1:9" {
		t.Fatalf("%+v", r)
	}
	s := d["settings"].(map[string]any)
	deny := fmt.Sprint(s["permissions"].(map[string]any)["deny"])
	for _, k := range []string{"command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(*)"} {
		if !strings.Contains(deny, k) {
			t.Fatal("没有禁用 " + k)
		}
	}
	if s["useG1Credits"] != false {
		t.Fatal("可能动用付费点数")
	}
	if x := fmt.Sprint(d["agent"]); !strings.Contains(x, "excludeDefaultComponents: true") || !strings.Contains(x, "tools: []") {
		t.Fatal("没有去掉工具：" + x)
	}
	for p, want := range map[string]string{"没额度": "quota 约 3 小时 22 分钟后恢复", "半路要登录": "login ", "连不上": "network ", "很忙": "busy ", "": "failed 没有内容"} {
		at := time.Now()
		if r := b.call("run", task(p)); r.OK || r.Code+" "+r.Why != want || time.Since(at) > 20*time.Second {
			t.Fatalf("%s %+v", p, r)
		}
	}
	if r := b.call("run", task("忙过又好了")); r.R["text"] != "好了" {
		t.Fatalf("%+v", r)
	}
	a["model"] = "--dangerously-skip-permissions"
	if r := b.call("run", a); r.Code != "model" {
		t.Fatalf("模型名不能当成参数：%+v", r)
	}
	if n, _ := filepath.Glob(filepath.Join(os.TempDir(), "wb-agy-*")); len(n) > 0 {
		t.Fatal("临时文件没有删掉：", n)
	}
}

// 浏览器断开后，agy 和它启动的程序都要停
func TestStop(t *testing.T) {
	useFake(t, "ok")
	beat := filepath.Join(t.TempDir(), "beat")
	t.Setenv("WB_BEAT", beat)
	b := open(t)
	b.send("1", "run", task("很久"))
	for i := 0; !isFile(beat); i++ {
		if i > 100 {
			t.Fatal("没有启动")
		}
		time.Sleep(100 * time.Millisecond)
	}
	go io.Copy(io.Discard, b.out)
	b.in.Close()
	select {
	case <-b.end:
	case <-time.After(10 * time.Second):
		t.Fatal("没有停下")
	}
	time.Sleep(300 * time.Millisecond)
	x, _ := os.ReadFile(beat)
	time.Sleep(500 * time.Millisecond)
	if y, _ := os.ReadFile(beat); !bytes.Equal(x, y) {
		t.Fatal("孩子还在运行")
	}
}

func TestExplain(t *testing.T) {
	for s, code := range map[string]string{
		"authentication failed or timed out":                                    "login",
		"HTTP 429 RESOURCE_EXHAUSTED":                                           "quota",
		"unknown model \"x\"":                                                   "model",
		"Error 404, Message: models/x is not found for API version v1beta":      "model",
		"dial tcp: lookup x: no such host":                                      "network",
		"There was a network issue connecting to the server, please try again.": "network",
		"Error 503, Message: The model is overloaded. Please try again later., Status: UNAVAILABLE, Details: []":                                  "busy",
		"Eligibility check failed: Your current account is not eligible for Antigravity, because it is not currently available in your location.": "region",
		"FAILED_PRECONDITION (code 400): User location is not supported for the API use.":                                                         "region",
		"": "failed", "something else": "failed",
	} {
		if f := explain(s); f.code != code {
			t.Errorf("%q 归成了 %s", s, f.code)
		}
	}
	for s, want := range map[string]string{
		"will reset after 3h22m10s.": "约 3 小时 22 分钟后恢复", "Resets in 2h0m5s": "约 2 小时后恢复", "reset after 12m3s,": "约 12 分钟后恢复", "resets in 41.5s.": "不到 1 分钟后恢复", "reset after a while": "", "": "",
	} {
		if got := resets(s); got != want {
			t.Errorf("%q 写成了“%s”", s, got)
		}
	}
}

// 扩展的编号要和 manifest.json 里的 key 对得上，否则浏览器不让连
func TestExtensionID(t *testing.T) {
	b, err := os.ReadFile("../ext/manifest.json")
	if err != nil {
		t.Skip(err)
	}
	var m struct{ Key string }
	json.Unmarshal(b, &m)
	if got := extensionID(m.Key); got != extension {
		t.Fatalf("manifest 里的是 %s，安装程序里的是 %s", got, extension)
	}
}

func extensionID(key string) string {
	der, _ := base64.StdEncoding.DecodeString(key)
	sum := sha256.Sum256(der)
	return strings.Map(func(r rune) rune {
		if r <= '9' {
			return r - '0' + 'a'
		}
		return r - 'a' + 'k'
	}, hex.EncodeToString(sum[:16]))
}
