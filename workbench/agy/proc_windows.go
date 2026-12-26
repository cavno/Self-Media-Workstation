package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// agy 和它启动的程序放进同一个“作业”，要停就一起停。连接程序意外退出时，系统也会把它们停掉
type proc struct {
	c      *exec.Cmd
	mu     sync.Mutex
	job    windows.Handle
	killed bool
}

func (p *proc) limit(flags uint32) {
	i := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{BasicLimitInformation: windows.JOBOBJECT_BASIC_LIMIT_INFORMATION{LimitFlags: flags}}
	windows.SetInformationJobObject(p.job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&i)), uint32(unsafe.Sizeof(i)))
}

func start(c *exec.Cmd) (*proc, error) {
	p := &proc{c: c}
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	c.Cancel, c.WaitDelay = func() error { p.kill(); return nil }, 5*time.Second
	var err error
	if p.job, err = windows.CreateJobObject(nil, nil); err != nil {
		return nil, err
	}
	p.limit(windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)
	if err := c.Start(); err != nil {
		windows.CloseHandle(p.job)
		return nil, err
	}
	if h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(c.Process.Pid)); err == nil {
		windows.AssignProcessToJobObject(p.job, h)
		windows.CloseHandle(h)
	}
	return p, nil
}

func (p *proc) kill() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.killed = true
	if p.job != 0 {
		windows.TerminateJobObject(p.job, 1)
	}
	p.c.Process.Kill()
}

func (p *proc) wait() error {
	err := p.c.Wait()
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.killed {
		p.limit(0) // 自己正常退出的，可能正在后台更新，不去打断
	}
	windows.CloseHandle(p.job)
	p.job = 0
	return err
}

// Windows“设置”里的代理，例如 127.0.0.1:7890，或者 http=…;https=…
func systemProxy() string {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Internet Settings`, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer k.Close()
	if on, _, err := k.GetIntegerValue("ProxyEnable"); err != nil || on == 0 {
		return ""
	}
	s, _, _ := k.GetStringValue("ProxyServer")
	return proxyURL(s)
}

func home() string {
	d := filepath.Join(os.Getenv("LOCALAPPDATA"), "WorkbenchAgy")
	os.MkdirAll(d, 0o700)
	return d
}

func proxyURL(s string) string {
	if strings.Contains(s, "=") {
		m := map[string]string{}
		for part := range strings.SplitSeq(s, ";") {
			if k, v, ok := strings.Cut(strings.TrimSpace(part), "="); ok {
				m[strings.ToLower(k)] = v
			}
		}
		s = m["https"]
		if s == "" {
			s = m["http"]
		}
	}
	if s = strings.TrimSpace(s); s != "" && !strings.Contains(s, "://") {
		s = "http://" + s
	}
	return s
}
