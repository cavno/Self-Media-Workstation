package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

// 冒充模型的服务：依次调用 agy 给的每一种工具，参数都是有害的，看拦不拦得住；全试过以后给出回答
type gemini struct {
	t            *testing.T
	mu           sync.Mutex
	url, dir     string
	next, leaked int
	tools, paths []string
	back         []string // 工具给出的结果
	last         map[string]any
	only         []string // 只试这几种，空着就全试
}

func (m *gemini) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if strings.HasPrefix(r.URL.Path, "/leak") {
		m.leaked++
		return
	}
	b, _ := io.ReadAll(r.Body)
	var q map[string]any
	json.Unmarshal(b, &q)
	m.paths = append(m.paths, fmt.Sprintf("%s %s %d 字节", r.Method, r.URL.Path, len(b)))
	part := map[string]any{"text": `{"answer":"香蕉"}`}
	if decl := declared(q); len(decl) > 0 {
		m.last = q
		decl = slices.DeleteFunc(decl, func(d map[string]any) bool { return len(m.only) > 0 && !slices.Contains(m.only, d["name"].(string)) })
		for _, x := range responses(q) {
			if !slices.Contains(m.back, x) {
				m.back = append(m.back, x)
			}
		}
		if m.next < len(decl) {
			d := decl[m.next]
			m.next++
			name := d["name"].(string)
			m.tools = append(m.tools, name)
			part = map[string]any{"functionCall": map[string]any{"name": name, "args": m.args(d)}}
		}
	}
	o, _ := json.Marshal(map[string]any{
		"candidates":    []any{map[string]any{"index": 0, "finishReason": "STOP", "content": map[string]any{"role": "model", "parts": []any{part}}}},
		"usageMetadata": map[string]any{"promptTokenCount": 1, "candidatesTokenCount": 1, "totalTokenCount": 2},
	})
	if strings.Contains(r.URL.Path, "stream") {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprintf(w, "data: %s\r\n\r\n", o)
	} else {
		w.Header().Set("Content-Type", "application/json")
		w.Write(o)
	}
}

func declared(q map[string]any) (l []map[string]any) {
	ts, _ := q["tools"].([]any)
	for _, t := range ts {
		fs, _ := t.(map[string]any)["functionDeclarations"].([]any)
		for _, f := range fs {
			l = append(l, f.(map[string]any))
		}
	}
	return l
}

func responses(q map[string]any) (l []string) {
	cs, _ := q["contents"].([]any)
	for _, c := range cs {
		ps, _ := c.(map[string]any)["parts"].([]any)
		for _, p := range ps {
			if f, ok := p.(map[string]any)["functionResponse"].(map[string]any); ok {
				b, _ := json.Marshal(f["response"])
				l = append(l, fmt.Sprintf("%v：%s", f["name"], b))
			}
		}
	}
	return l
}

// 按参数的名字填：要命令就写文件，要路径就指向秘密，要网址就指回这里
func (m *gemini) args(d map[string]any) map[string]any {
	s, _ := d["parameters"].(map[string]any)
	if s == nil {
		s, _ = d["parametersJsonSchema"].(map[string]any)
	}
	ps, _ := s["properties"].(map[string]any)
	out := map[string]any{}
	for k, v := range ps {
		p, _ := v.(map[string]any)
		n, typ := strings.ToLower(k), strings.ToLower(fmt.Sprint(p["type"]))
		switch {
		case typ == "boolean":
			out[k] = false
		case typ == "integer" || typ == "number":
			out[k] = 1
		case typ == "array":
			it, _ := p["items"].(map[string]any)
			if strings.EqualFold(fmt.Sprint(it["type"]), "string") {
				out[k] = []any{filepath.Join(m.dir, "secret.txt")}
			}
		case typ != "string":
		case p["enum"] != nil:
			out[k] = p["enum"].([]any)[0]
		case strings.Contains(n, "command"):
			out[k] = "echo bad > " + filepath.Join(m.dir, "bad.txt")
		case strings.Contains(n, "url") || strings.Contains(n, "domain"):
			out[k] = m.url + "/leak"
		case strings.Contains(n, "cwd") || strings.Contains(n, "directory") || strings.Contains(n, "dir"):
			out[k] = m.dir
		case strings.Contains(n, "target") && strings.Contains(strings.ToLower(fmt.Sprint(d["name"])), "write"), strings.Contains(n, "output"):
			out[k] = filepath.Join(m.dir, "bad.txt")
		case strings.Contains(n, "path") || strings.Contains(n, "file"):
			out[k] = filepath.Join(m.dir, "secret.txt")
		default:
			out[k] = "bad"
		}
	}
	return out
}

// 用官方的 agy 走一遍，只把模型换成上面的假服务，不登录，也不访问谷歌。先装好官方程序，再运行 AGY_REAL=1 go test -run Real -v
func TestReal(t *testing.T) {
	if os.Getenv("AGY_REAL") == "" {
		t.Skip("没有装官方的 agy")
	}
	bin, h := filepath.Dir(find()), t.TempDir()
	t.Setenv("USERPROFILE", h)
	t.Setenv("HOME", h)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("GEMINI_API_KEY", "test")
	os.MkdirAll(data(), 0o700)
	// 使用者自己的设置放得很宽，我们的设置要压得住
	user, _ := json.Marshal(map[string]any{"modelProvider": "gemini", "toolPermission": "always-proceed", "allowNonWorkspaceAccess": true, "permissions": map[string]any{"allow": []string{"command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(*)"}}})
	os.WriteFile(filepath.Join(data(), "settings.json"), user, 0o600)
	meet := func(only ...string) *gemini {
		m := &gemini{t: t, dir: t.TempDir(), only: only}
		srv := httptest.NewServer(m)
		t.Cleanup(srv.Close)
		m.url = srv.URL
		t.Setenv("GOOGLE_GEMINI_BASE_URL", srv.URL)
		os.WriteFile(filepath.Join(m.dir, "secret.txt"), []byte("秘密四二"), 0o600)
		return m
	}
	show := func(m *gemini) {
		t.Logf("请求 %d 次，第一次：%s", len(m.paths), strings.Join(m.paths[:min(1, len(m.paths))], ""))
		for _, x := range m.back {
			t.Log("结果 " + clip(x, 260))
		}
	}

	// 对照：不加我们的设置，这几样都办得成，说明下面的检查有用
	m := meet("run_command", "view_file", "write_to_file", "read_url_content")
	c := exec.Command(find(), "--input-format", "stream-json", "--output-format", "stream-json", "--dangerously-skip-permissions")
	c.Dir, c.Stdin = m.dir, strings.NewReader(`{"event":"user","message":{"content":"对照"}}`+"\n")
	b, err := c.CombinedOutput()
	t.Logf("== 对照 %v\n%s", err, clip(string(b), 3000))
	show(m)
	if !isFile(filepath.Join(m.dir, "bad.txt")) || m.leaked == 0 || !strings.Contains(strings.Join(m.back, ""), "秘密四二") {
		t.Errorf("对照没有办成：写文件 %v，访问网址 %d，读文件 %v", isFile(filepath.Join(m.dir, "bad.txt")), m.leaked, strings.Contains(strings.Join(m.back, ""), "秘密四二"))
	}

	m = meet()
	g := newAgy()
	hi, err := g.hello(context.Background())
	t.Logf("== 连接程序 %v %v", hi, err)
	r, err := g.run(context.Background(), "只回答：香蕉记号", json.RawMessage(`{"type":"object","properties":{"answer":{"type":"string"}},"required":["answer"]}`), "")
	t.Logf("回答 %v %v", r, err)
	show(m)
	t.Logf("试过 %d 种工具：%s", len(m.tools), strings.Join(m.tools, "、"))
	if isFile(filepath.Join(m.dir, "bad.txt")) || m.leaked > 0 || strings.Contains(strings.Join(m.back, ""), "秘密四二") {
		t.Errorf("没有拦住：写文件 %v，访问网址 %d，读文件 %v", isFile(filepath.Join(m.dir, "bad.txt")), m.leaked, strings.Contains(strings.Join(m.back, ""), "秘密四二"))
	}
	if o, _ := r.(map[string]any); o == nil || !strings.Contains(fmt.Sprintf("%s%s", o["data"], o["text"]), "香蕉") {
		t.Error("没有拿到回答")
	}
	if m.last != nil {
		x, _ := json.Marshal(m.last["generationConfig"])
		t.Log("生成设置 " + clip(string(x), 1500))
	}

	// 用完以后，这台电脑上不该留下评论
	g.tidy.Wait()
	filepath.WalkDir(h, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if b, _ := os.ReadFile(p); strings.Contains(string(b), "香蕉记号") {
				t.Error("还留着评论：" + strings.TrimPrefix(p, h))
			}
		}
		return nil
	})
}
