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
	"runtime"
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
	bin := filepath.Dir(find())
	h := t.TempDir()
	t.Setenv("USERPROFILE", h)
	t.Setenv("HOME", h)
	t.Setenv("GEMINI_API_KEY", "test")
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	conf := filepath.Join(h, ".gemini", "antigravity-cli")
	os.MkdirAll(conf, 0o700)

	raw := func(args ...string) { // 直接看官方程序输出的每一行
		c := exec.Command(find(), args...)
		c.Dir = t.TempDir()
		c.Stdin = strings.NewReader(`{"event":"user","message":{"content":"只回答：香蕉"}}` + "\n")
		b, err := c.CombinedOutput()
		t.Logf("== %v\n%v\n%s", args, err, clip(string(b), 6000))
	}
	hit := ""
	for _, form := range []string{"gemini-api://http://HOST/v1beta/models/fake", "gemini-api://HOST/v1beta/models/fake", "gemini-api://HOST/models/fake", "gemini-api://http://HOST/models/fake"} {
		for _, label := range []string{"Fake", ""} {
			m := &gemini{t: t, dir: t.TempDir()}
			srv := httptest.NewServer(m)
			m.url = srv.URL
			name := strings.Replace(form, "HOST", strings.TrimPrefix(srv.URL, "http://"), 1)
			one := map[string]any{"modelName": name}
			if label != "" {
				one["label"] = label
			}
			s, _ := json.Marshal(map[string]any{"modelProvider": "gemini", "customModelsConfig": map[string]any{"customModels": []any{one}}})
			os.WriteFile(filepath.Join(conf, "settings.json"), s, 0o600)
			for _, model := range []string{"Fake", "fake", name} {
				g := newAgy()
				r, err := g.run(context.Background(), "只回答：香蕉", nil, model)
				t.Logf("%s | %s | %s → %v %v，请求 %d 次 %v", form, label, model, r, err, len(m.paths), m.paths)
				if len(m.paths) > 0 && hit == "" {
					hit = form + " | " + label + " | " + model
					raw("--input-format", "stream-json", "--output-format", "stream-json", "--model", model)
					raw("conversations", "list")
				}
			}
			srv.Close()
		}
	}
	t.Log("能用的写法：", hit)
	if hit == "" {
		raw("--input-format", "stream-json", "--output-format", "stream-json")
	}
	l, _ := os.ReadDir(filepath.Join(conf, "conversations"))
	for i, x := range l {
		if i < 2 {
			raw("conversations", "clean", "--yes", strings.TrimSuffix(x.Name(), ".db"))
		}
	}
	filepath.WalkDir(filepath.Join(h, ".gemini"), func(p string, d os.DirEntry, err error) error {
		if err == nil && strings.Contains(p, "builtin") && d.IsDir() {
			return filepath.SkipDir
		}
		t.Log(strings.TrimPrefix(p, h))
		return nil
	})
	_ = runtime.GOOS
}
