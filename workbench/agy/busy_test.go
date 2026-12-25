package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

// 试验：没额度、服务忙、连不上时，官方的 agy 多久才报错，中间有没有能早点看出来的记号
func TestRealBusy(t *testing.T) {
	if os.Getenv("AGY_REAL") == "" {
		t.Skip("没有装官方的 agy")
	}
	day := `{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaMetric":"generativelanguage.googleapis.com/generate_content_free_tier_requests","quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaDimensions":{"location":"global","model":"gemini-4-neon"},"quotaValue":"20"}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"7200s"}]}}`
	out := `{"error":{"code":429,"message":"You have exhausted your capacity on this model. Your quota will reset after 3h22m10s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"QUOTA_EXHAUSTED","domain":"cloudcode-pa.googleapis.com","metadata":{"model":"gemini-4-neon","quotaResetDelay":"3h22m10s","quotaResetTimeStamp":"2026-12-26T03:00:00Z"}},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"12130s"}]}}`
	for _, x := range []struct {
		name string
		code int
		body string
	}{
		{"429 没有细节", 429, `{"error":{"code":429,"message":"You exceeded your current quota.","status":"RESOURCE_EXHAUSTED"}}`},
		{"429 当天的额度", 429, day},
		{"429 账号的额度", 429, out},
		{"503 服务忙", 503, `{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}`},
		{"连不上", 0, ""},
	} {
		t.Run(x.name, func(t *testing.T) {
			t.Parallel()
			at := time.Now()
			var mu sync.Mutex
			var said []string
			say := func(f string, a ...any) {
				mu.Lock()
				defer mu.Unlock()
				said = append(said, fmt.Sprintf("%6.1f ", time.Since(at).Seconds())+fmt.Sprintf(f, a...))
			}
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				b, _ := io.ReadAll(r.Body)
				say("请求 %s %d 字节", r.URL.Path, len(b))
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(x.code)
				io.WriteString(w, x.body)
			}))
			defer srv.Close()
			if x.code == 0 {
				srv.Close()
			}
			h, top := t.TempDir(), t.TempDir()
			work, conf, log := filepath.Join(top, "work"), filepath.Join(top, "settings.json"), filepath.Join(top, "agy.log")
			os.MkdirAll(filepath.Join(h, ".gemini", "antigravity-cli"), 0o700)
			os.WriteFile(filepath.Join(h, ".gemini", "antigravity-cli", "settings.json"), []byte(`{"modelProvider":"gemini"}`), 0o600)
			os.MkdirAll(filepath.Join(work, ".agents", "agents"), 0o700)
			os.WriteFile(filepath.Join(work, ".agents", "agents", writer+".md"), []byte(agent), 0o600)
			b, _ := json.Marshal(settings(work))
			os.WriteFile(conf, b, 0o600)
			c := exec.CommandContext(context.Background(), find(), "--input-format", "stream-json", "--output-format", "stream-json", "--settings", conf, "--agent", writer, "--log-file", log)
			c.Dir, c.Env = work, append(os.Environ(), "USERPROFILE="+h, "HOME="+h, "GEMINI_API_KEY=test", "GOOGLE_GEMINI_BASE_URL="+srv.URL)
			in, _ := c.StdinPipe()
			o, _ := c.StdoutPipe()
			e, _ := c.StderrPipe()
			p, err := start(c)
			if err != nil {
				t.Fatal(err)
			}
			stop := time.AfterFunc(4*time.Minute, func() { say("等不下去了，停掉"); p.kill() })
			defer stop.Stop()
			io.WriteString(in, `{"event":"user","message":{"content":"只回答：你好"}}`+"\n")
			var g sync.WaitGroup
			for n, f := range map[string]io.Reader{"输出": o, "报错": e} {
				g.Go(func() {
					s := bufio.NewScanner(f)
					s.Buffer(nil, 1<<20)
					for s.Scan() {
						say("%s %s", n, clip(s.Text(), 700))
						if strings.Contains(s.Text(), `"event":"result"`) {
							in.Close()
						}
					}
				})
			}
			g.Wait()
			p.wait()
			say("退出 %d", c.ProcessState.ExitCode())
			l, _ := os.ReadFile(log)
			n := 0
			for s := range strings.Lines(string(l)) {
				if regexp.MustCompile(`(?i)429|503|retry|quota|exhaust|unavailable|refused|backoff|attempt`).MatchString(s) && n < 30 {
					n++
					said = append(said, "  日志 "+clip(strings.TrimSpace(s), 500))
				}
			}
			t.Logf("%s：日志共 %d 字节\n%s", x.name, len(l), strings.Join(said, "\n"))
		})
	}
}
