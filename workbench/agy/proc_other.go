//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
)

type proc struct{ c *exec.Cmd }

func start(c *exec.Cmd) (*proc, error) {
	p := &proc{c}
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	c.Cancel, c.WaitDelay = func() error { p.kill(); return nil }, 5*time.Second
	return p, c.Start()
}

func (p *proc) wait() error { return p.c.Wait() }
func (p *proc) kill()       { syscall.Kill(-p.c.Process.Pid, syscall.SIGKILL) } // 连同它启动的程序

func systemProxy() string { return "" }

func home() string {
	d, _ := os.UserHomeDir()
	d = filepath.Join(d, ".workbench-agy")
	os.MkdirAll(d, 0o700)
	return d
}

func setup([]string) { fmt.Println("安装程序只支持 Windows") }
