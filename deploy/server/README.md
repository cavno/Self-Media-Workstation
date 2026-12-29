# 放到云服务器上，用网页打开

装好以后，自己的电脑上不用装任何东西：浏览器打开网址，输入密码，就能用。扫码登录、点“发送”都在网页里的“账号窗口”完成。

## 一、租服务器

| 项目 | 选什么 |
|---|---|
| 系统 | **Ubuntu 24.04**，64 位 x86（不要选 ARM，也不要选带宝塔等面板的镜像） |
| 配置 | 只回评论：2 核 4 GB。还要剪视频、配音：4 核 8 GB |
| 硬盘 | 60 GB 以上 |
| 地区 | 选账号平时登录的省份或附近，减少异地登录验证 |
| 防火墙 | 放行 TCP 80 和 443，两个都要开 |

先按月租，用着合适再按年买。

**地区和 AI 引擎有关**：Agy 不支持中国内地，放在内地的服务器上用不了。内地服务器请在“系统设置”里填一家内地 AI 服务的接口，再到“评论回复”页面底部的“AI 引擎”里选它。要用 Agy，服务器和 Google 账号都要在它[支持的地区](https://antigravity.google/docs/faq)。

## 二、安装

在云服务商的控制台点“登录”，会在网页里打开一个命令窗口。

**第 1 步**：整段粘贴，回车。它会显示一行以 `ssh-ed25519` 开头的公钥。

```bash
sudo -i
```

```bash
apt-get update -q && apt-get install -yq git openssh-client
mkdir -p -m 700 ~/.ssh
[ -f ~/.ssh/workbench ] || ssh-keygen -q -t ed25519 -N '' -C workbench-server -f ~/.ssh/workbench
echo '[ssh.github.com]:443 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > ~/.ssh/workbench_hosts
cat ~/.ssh/workbench.pub
```

**第 2 步**：把那一行公钥复制到 [添加部署密钥](https://github.com/cavno/Self-Media-Workstation/settings/keys/new) 的“Key”里，标题随便填，**不要**勾“Allow write access”，点“Add key”。这样这台服务器只能读这一个仓库。

**第 3 步**：整段粘贴，回车。大约 5 到 15 分钟，中途会让你设一个登录密码（至少 10 位，输入时屏幕上不显示）。

```bash
export GIT_SSH_COMMAND='ssh -i ~/.ssh/workbench -o IdentitiesOnly=yes -o UserKnownHostsFile=~/.ssh/workbench_hosts'
git clone -c core.sshCommand="$GIT_SSH_COMMAND" ssh://git@ssh.github.com:443/cavno/Self-Media-Workstation.git /opt/workbench && bash /opt/workbench/deploy/server/install.sh
```

最后会显示网址，形如 `https://203.0.113.10`。

中途断开或出错，重新运行 `bash /opt/workbench/deploy/server/install.sh` 即可，不会重复安装，也不会丢数据。

## 三、第一次使用

1. 打开网址，输入密码。
2. 在“账号矩阵”添加账号。需要扫码或验证时，“账号窗口”会自动弹出来，用手机扫里面的二维码。右上角也可以随时打开它。
3. 在“自动评论”的“评论回复”里打开账号窗口，同步、拟好回复，填进去以后自己在窗口里点“发送”。
4. 窗口里打中文：在上方的输入框打好，点一下窗口里要写字的地方，再点“放进窗口”。

第一次登录时，平台可能因为换了地方要求短信验证，这是正常的。先用一个小号试几天。

## 四、平时管理

在服务器上运行，前面都要加 `sudo`：

| 命令 | 作用 |
|---|---|
| `workbench update` | 更新到仓库的最新版本 |
| `workbench password` | 改密码，所有设备重新登录 |
| `workbench restart` | 重启，窗口卡住时用 |
| `workbench backup` | 备份，文件放在 `/root`，里面有登录信息，不要外传 |
| `workbench cert` | 重新申请加密证书 |
| `workbench log`、`workbench status` | 看日志、看状态 |

证书自动续期。浏览器提示“不安全”，多半是 80 端口没有放行，放行后运行 `workbench cert`。

**改用域名**：先把域名解析到服务器，再运行 `bash /opt/workbench/deploy/server/install.sh 你的域名`。服务器在内地时，域名要先备案。

**在支持的地区装 Agy**：按[官方说明](https://antigravity.google/docs/cli/install)安装，要用工作台的系统用户来装和登录。先运行下面这条切换过去，再执行官方的安装命令和 `agy login --no-browser`，打开它显示的网址登录，把代码粘回来：

```bash
sudo -u workbench -H bash -c 'cd ~ && export PATH=$HOME/.local/bin:$PATH && exec bash'
```

## 安全

- 没登录时，除登录页外什么都打不开。同一来源连错 5 次，锁 15 分钟。
- 密码等于所有账号的钥匙，不要和别处共用，也不要发给别人。
- 只对外开放 80 和 443。程序和虚拟屏幕只在服务器内部通信。
- 账号的登录信息存在 `/var/lib/workbench`。退租前先备份，再到云控制台销毁硬盘。
