package main

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows/registry"
)

// 真的装一遍、用一遍、再卸掉，会改这台电脑的登记，所以只在测试机上运行：AGY_SETUP=1 go test -run Setup -v
func TestSetup(t *testing.T) {
	if os.Getenv("AGY_SETUP") == "" {
		t.Skip("会改登记，平时不跑")
	}
	from := filepath.Join(t.TempDir(), "下载 解压")
	exe := filepath.Join(from, "安装.exe")
	os.MkdirAll(filepath.Join(from, "扩展"), 0o700)
	os.WriteFile(filepath.Join(from, "扩展", "manifest.json"), []byte("{}"), 0o600)
	if b, err := exec.Command("go", "build", "-o", exe, ".").CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, b)
	}
	run := func(args ...string) {
		t.Helper()
		b, err := exec.Command(exe, args...).CombinedOutput()
		t.Logf("%v\n%s", args, b)
		if err != nil {
			t.Fatal(err)
		}
	}
	run("--quiet")
	var m struct {
		Name, Path, Type string
		AllowedOrigins   []string `json:"allowed_origins"`
	}
	for _, x := range browsers {
		k, err := registry.OpenKey(registry.CURRENT_USER, place(x), registry.QUERY_VALUE)
		if err != nil {
			t.Fatal(x, err)
		}
		file, _, err := k.GetStringValue("")
		k.Close()
		b, err2 := os.ReadFile(file)
		if err != nil || err2 != nil || json.Unmarshal(b, &m) != nil || m.Name != hostName || m.Type != "stdio" || len(m.AllowedOrigins) != 1 {
			t.Fatalf("%s 的登记不对：%s %v %v %s", x, file, err, err2, b)
		}
	}
	if !isFile(m.Path) || !isFile(filepath.Join(home(), "extension", "manifest.json")) {
		t.Fatal("文件没有放好")
	}

	// 照浏览器的方式启动，问一声，再一边开着一边重装
	c := exec.Command(m.Path, m.AllowedOrigins[0], "--parent-window=0")
	in, _ := c.StdinPipe()
	out, _ := c.StdoutPipe()
	if err := c.Start(); err != nil {
		t.Fatal(err)
	}
	ask := func(s string) string {
		in.Write(append(binary.NativeEndian.AppendUint32(nil, uint32(len(s))), s...))
		var n uint32
		if err := binary.Read(out, binary.NativeEndian, &n); err != nil {
			t.Fatal(err)
		}
		b := make([]byte, n)
		io.ReadFull(out, b)
		return string(b)
	}
	t.Log(ask(`{"id":"a1","op":"hello","a":{}}`))
	run("--quiet")
	t.Log(ask(`{"id":"a2","op":"hello","a":{}}`))
	in.Close()
	if err := c.Wait(); err != nil {
		t.Error("浏览器断开后没有正常退出：", err)
	}

	run("uninstall", "--quiet")
	if _, err := registry.OpenKey(registry.CURRENT_USER, place(browsers[0]), registry.QUERY_VALUE); err != registry.ErrNotExist {
		t.Error("登记没有清掉：", err)
	}
	l, _ := os.ReadDir(home())
	for _, f := range l {
		t.Error("还留着文件：", f.Name())
	}
}
