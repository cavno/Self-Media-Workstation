package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows/registry"
)

// 这几种浏览器各看各的位置
var browsers = []string{`Software\Google\Chrome`, `Software\Microsoft\Edge`, `Software\Chromium`, `Software\Google\Chrome for Testing`}

func place(b string) string { return b + `\NativeMessagingHosts\` + hostName }

// 双击运行：把连接程序和扩展放到固定的位置，登记给浏览器，再检查 agy。--quiet 给测试用，不等人按键
func setup(args []string) {
	quiet, gone := false, false
	for _, a := range args {
		quiet, gone = quiet || a == "--quiet", gone || a == "uninstall"
	}
	in, code := bufio.NewReader(os.Stdin), 0
	fmt.Println("评论回复扩展：安装程序 " + version)
	fmt.Println()
	if !quiet && !gone && isFile(filepath.Join(home(), "agy-link.exe")) {
		fmt.Print("已经装过。按回车重新安装，输入 u 再按回车卸载：")
		s, _ := in.ReadString('\n')
		gone = strings.EqualFold(strings.TrimSpace(s), "u")
	}
	var err error
	if gone {
		err = uninstall()
	} else {
		err = install(quiet)
	}
	if err != nil {
		fmt.Println("没有完成：" + err.Error())
		code = 1
	}
	if !quiet {
		fmt.Print("\n按回车键关闭这个窗口。")
		in.ReadString('\n')
	}
	os.Exit(code)
}

func install(quiet bool) error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	dir := home()
	exe, ext := filepath.Join(dir, "agy-link.exe"), filepath.Join(dir, "extension")
	if !strings.EqualFold(self, exe) {
		if err := replace(self, exe); err != nil {
			return fmt.Errorf("放不进连接程序，先关掉浏览器再试（%w）", err)
		}
	}
	b, _ := json.MarshalIndent(map[string]any{"name": hostName, "description": "把评论回复扩展的请求转给这台电脑上的 agy", "path": exe, "type": "stdio", "allowed_origins": []string{"chrome-extension://" + extension + "/"}}, "", "  ")
	file := filepath.Join(dir, hostName+".json")
	if err := os.WriteFile(file, b, 0o600); err != nil {
		return err
	}
	for _, x := range browsers {
		k, _, err := registry.CreateKey(registry.CURRENT_USER, place(x), registry.SET_VALUE)
		if err != nil {
			return err
		}
		err = k.SetStringValue("", file)
		k.Close()
		if err != nil {
			return err
		}
	}
	fmt.Println("[好了] 连接程序：" + exe)

	from := filepath.Join(filepath.Dir(self), "扩展")
	if isFile(filepath.Join(from, "manifest.json")) {
		if err := copyExtension(from, ext); err != nil {
			return fmt.Errorf("放不进扩展文件（%w）", err)
		}
	}
	has := isFile(filepath.Join(ext, "manifest.json"))
	if has {
		fmt.Println("[好了] 扩展文件：" + ext)
	} else {
		fmt.Println("[注意] 旁边没有“扩展”文件夹。请把压缩包整个解压出来，再运行里面的安装程序。")
	}

	g := newAgy()
	h, err := g.hello(context.Background())
	if f := (*fault)(nil); errors.As(err, &f) && f.code == "noagy" {
		fmt.Println("[还差] 这台电脑上没有找到 Agy。打开 PowerShell，运行下面这一行（Antigravity 官方的安装命令）：")
		fmt.Println("       irm https://antigravity.google/cli/install.ps1 | iex")
	} else if err != nil {
		fmt.Println("[注意] 检查 Agy 时出错：" + err.Error())
	} else if m := h.(map[string]any); len(m["miss"].([]string)) > 0 {
		fmt.Printf("[还差] Agy %v 版本太旧。打开终端，运行：agy update\n", m["ver"])
	} else if m["login"] == false {
		fmt.Printf("[还差] Agy %v 还没有登录。打开终端，运行：agy login\n", m["ver"])
	} else {
		fmt.Printf("[好了] Agy %v\n", m["ver"])
	}
	if !has || quiet {
		return nil
	}

	fmt.Println()
	fmt.Println("还要在浏览器里做三步：")
	fmt.Println("  1. 在 Chrome 的地址栏输入 chrome://extensions 并回车（Edge 是 edge://extensions）。")
	fmt.Println("  2. 打开“开发者模式”。")
	fmt.Println("  3. 点“加载已解压的扩展程序”，在“文件夹”一栏粘贴下面的路径，再点“选择文件夹”。")
	fmt.Println("     " + ext)
	fmt.Println("以前加载过的，在那个页面上点扩展的刷新按钮就行。")
	c := exec.Command("powershell", "-NoProfile", "-Command", "Set-Clipboard -Value $env:WB_PATH")
	c.Env = append(os.Environ(), "WB_PATH="+ext)
	if c.Run() == nil {
		fmt.Println("路径已经复制好，可以直接粘贴。")
	}
	return nil
}

// 正在运行的程序不能覆盖，但可以改名，所以先挪开旧的
func replace(from, to string) error {
	b, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	old := fmt.Sprintf("%s.%d.old", to, time.Now().Unix())
	if isFile(to) {
		if err := os.Rename(to, old); err != nil {
			return err
		}
	}
	err = os.WriteFile(to, b, 0o700)
	sweep(to)
	return err
}

// 以前挪开的旧程序，不再运行的就删掉
func sweep(exe string) {
	l, _ := filepath.Glob(exe + ".*.old")
	for _, f := range l {
		os.Remove(f)
	}
}

func copyExtension(from, to string) error {
	if err := os.RemoveAll(to); err != nil {
		return err
	}
	return os.CopyFS(to, os.DirFS(from))
}

func uninstall() error {
	for _, x := range browsers {
		if err := registry.DeleteKey(registry.CURRENT_USER, place(x)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	os.RemoveAll(filepath.Join(home(), "extension"))
	os.Remove(filepath.Join(home(), hostName+".json"))
	os.Remove(filepath.Join(home(), "log.txt"))
	exe := filepath.Join(home(), "agy-link.exe")
	if err := os.Remove(exe); err != nil && !errors.Is(err, fs.ErrNotExist) { // 浏览器还在用它
		os.Rename(exe, exe+".0.old")
	}
	sweep(exe)
	os.Remove(home()) // 空了才删得掉
	fmt.Println("[好了] 已经卸载。浏览器里的扩展请在扩展程序页面上移除。Agy 没有动。")
	return nil
}
