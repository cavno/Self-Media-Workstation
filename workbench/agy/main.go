// 连接程序：浏览器扩展经过它调用这台电脑上的 agy（Antigravity 的命令行工具）。
// 浏览器启动它时收发消息；人双击运行时安装。只转交文字，不碰 agy 的登录信息。
package main

import (
	"os"
	"strings"
)

const (
	version  = "1.0.0"
	hostName = "workbench.agy"
	// 扩展的编号由 manifest.json 里的 key 算出来，换电脑也不变
	extension = "dlohbinpeobcceiohjmhbaafklipepam"
)

func main() {
	if len(os.Args) > 1 && strings.HasPrefix(os.Args[1], "chrome-extension://") {
		serve(os.Stdin, os.Stdout, newAgy())
		return
	}
	setup(os.Args[1:])
}
