#!/usr/bin/env bash
# 把工作台装到一台云服务器上，装好后用浏览器打开网址使用。可以重复运行，数据不会丢。
# 用法：sudo bash deploy/server/install.sh [域名]    不写域名就用服务器的公网 IP
set -Eeuo pipefail
trap 'echo; echo "安装停在第 $LINENO 行：$BASH_COMMAND"; echo "把上面最后十几行发给维护的人。修好后重新运行这条命令即可，不会重复安装。" >&2' ERR

CODE=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
DATA=/var/lib/workbench
CONF=/etc/workbench
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { echo "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "请用 sudo 运行"
[ "$(uname -m)" = x86_64 ] || die "只支持 x86_64 的服务器"
. /etc/os-release
case "$ID-$VERSION_ID" in ubuntu-24.04 | debian-12 | debian-13) ;; *) die "请把服务器系统换成 Ubuntu 24.04，现在是 $PRETTY_NAME" ;; esac
[ "$(df --output=avail -BG "$CODE" | tail -1 | tr -dc 0-9)" -ge 12 ] || die "硬盘空间不够，至少要剩 12 GB"
case "$CODE" in /root/* | /home/*) die "请把代码放到 /opt/workbench 再安装" ;; esac

mkdir -p "$CONF"
[ -f "$CONF/env" ] && . "$CONF/env"
ADDRESS=${1:-${ADDRESS:-}}
if [ -z "$ADDRESS" ]; then
  for u in http://metadata.tencentyun.com/latest/meta-data/public-ipv4 http://100.100.100.200/latest/meta-data/eipv4 https://api.ipify.org https://4.ipw.cn; do
    ADDRESS=$(curl -fsS -4 -m 4 "$u" 2>/dev/null || true)
    [[ $ADDRESS =~ ^[0-9]+(\.[0-9]+){3}$ ]] && break
    ADDRESS=
  done
fi
[[ $ADDRESS =~ ^[A-Za-z0-9.-]+$ ]] || die "查不到这台服务器的公网 IP，请在命令后面写上，例如：sudo bash $0 203.0.113.10"

# 内地连不上国外的下载站，换成内地镜像
if [ -z "${MIRROR:-}" ]; then
  if curl -fsS -m 6 -o /dev/null https://www.google.com/generate_204 2>/dev/null; then MIRROR=no; else MIRROR=yes; fi
fi
if [ "$MIRROR" = yes ]; then
  export PIP_INDEX_URL=https://mirrors.cloud.tencent.com/pypi/simple npm_config_registry=https://registry.npmmirror.com
fi

say "1/6 安装系统组件"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq --no-install-recommends ca-certificates curl git openssl locales tzdata python3 python3-venv unzip nodejs npm nginx \
  tigervnc-standalone-server openbox x11-xserver-utils fonts-noto-cjk fonts-noto-color-emoji
sed -i 's/^# *zh_CN.UTF-8/zh_CN.UTF-8/' /etc/locale.gen
locale-gen >/dev/null
id workbench >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin workbench
install -d -o workbench -g workbench -m 700 "$DATA" "$DATA/tmp"
# 内存小的机器加 4 GB 交换空间，转写和配音时不会被系统杀掉
if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 7000 ] && [ -z "$(swapon --show --noheadings)" ] && [ ! -e /swapfile ]; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab || { rm -f /swapfile; echo "没能加交换空间，继续安装"; }
fi

say "2/6 安装程序的依赖"
[ -x "$CODE/.venv/bin/python" ] || python3 -m venv "$CODE/.venv"
"$CODE/.venv/bin/python" -m pip install -q --upgrade pip
"$CODE/.venv/bin/python" -m pip install -q -r "$CODE/requirements.txt"
(cd "$CODE" && npm ci --omit=dev --no-audit --no-fund --silent)

say "3/6 安装浏览器"
export PLAYWRIGHT_BROWSERS_PATH=/opt/workbench-browsers
"$CODE/.venv/bin/python" -m patchright install-deps chromium
# 三个地方放的是同一个官方版本，前面的下不动就换下一个
chrome_from() {
  local base=$1 dir url tmp
  tmp=$(mktemp -d)
  "$CODE/.venv/bin/python" -m patchright install --dry-run chromium | awk '/Install location:/{d=$3} /Download url:.*\/builds\/cft\//{print d, $3}' | while read -r dir url; do
    [ -f "$dir/INSTALLATION_COMPLETE" ] && continue
    curl -fsSL --retry 3 --speed-limit 50000 --speed-time 30 -o "$tmp/b.zip" "$base/${url#*/builds/cft/}" || exit 1
    rm -rf "$dir" && mkdir -p "$dir" && python3 -I -m zipfile -t "$tmp/b.zip" >/dev/null && unzip -q "$tmp/b.zip" -d "$dir" && touch "$dir/INSTALLATION_COMPLETE" || exit 1
  done
  local r=$?; rm -rf "$tmp"; return $r
}
if [ "$MIRROR" = yes ]; then sources="https://cdn.npmmirror.com/binaries/chrome-for-testing https://storage.googleapis.com/chrome-for-testing-public"; else sources="https://storage.googleapis.com/chrome-for-testing-public"; fi
got=
for u in $sources; do if chrome_from "$u"; then got=1; break; fi; done
[ "$got" ] || "$CODE/.venv/bin/python" -m patchright install chromium
chmod -R a+rX /opt/workbench-browsers
# Ubuntu 默认不让普通程序使用浏览器沙箱需要的功能，只给这个浏览器放开
if [ -f /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] && command -v apparmor_parser >/dev/null; then
  cat > /etc/apparmor.d/workbench-chromium <<'P'
abi <abi/4.0>,
include <tunables/global>
profile workbench-chromium /opt/workbench-browsers/chromium-*/chrome-linux{,64}/chrome flags=(unconfined) {
  userns,
}
P
  apparmor_parser -r /etc/apparmor.d/workbench-chromium || echo "没能设置浏览器沙箱规则，继续安装"
fi

say "4/6 设置登录密码"
[ -f "$DATA/config.yaml" ] || install -o workbench -g workbench -m 600 "$CODE/config.example.yaml" "$DATA/config.yaml"
cat > "$CONF/env" <<E2
ADDRESS=$ADDRESS
MIRROR=$MIRROR
CODE=$CODE
E2
cat > "$CONF/app.env" <<E2
HOME=$DATA
LANG=zh_CN.UTF-8
LANGUAGE=zh_CN
TZ=Asia/Shanghai
TMPDIR=$DATA/tmp
DISPLAY=:1
PYTHONPATH=$CODE
PYTHONDONTWRITEBYTECODE=1
PATH=$DATA/.local/bin:/usr/local/bin:/usr/bin:/bin
PLAYWRIGHT_BROWSERS_PATH=/opt/workbench-browsers
CREATORHUB_CONFIG_PATH=$DATA/config.yaml
CREATORHUB_CHROMIUM_SANDBOX=1
WORKBENCH_REMOTE=1
WORKBENCH_SCREEN=/run/workbench/screen.sock
E2
install -m 755 "$CODE/deploy/server/workbench" /usr/local/bin/workbench
[ -f "$DATA/data/smart/access.json" ] || workbench password

say "5/6 启动"
cat > /etc/systemd/system/workbench-screen.service <<E2
[Unit]
Description=Workbench virtual screen
[Service]
User=workbench
WorkingDirectory=$DATA
EnvironmentFile=$CONF/app.env
RuntimeDirectory=workbench
RuntimeDirectoryMode=0700
ExecStart=/usr/bin/Xvnc :1 -geometry 1440x900 -depth 24 -rfbport -1 -rfbunixpath /run/workbench/screen.sock -rfbunixmode 0600 -SecurityTypes None -AlwaysShared -nolisten tcp
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
E2
cat > /etc/systemd/system/workbench-windows.service <<E2
[Unit]
Description=Workbench window manager
BindsTo=workbench-screen.service
After=workbench-screen.service
[Service]
User=workbench
WorkingDirectory=$DATA
EnvironmentFile=$CONF/app.env
ExecStartPre=/bin/sh -c 'for i in 1 2 3 4 5 6 7 8 9 10; do [ -S /tmp/.X11-unix/X1 ] && exit 0; sleep 0.5; done; exit 1'
ExecStart=/usr/bin/openbox --config-file $CODE/deploy/server/openbox.xml
Restart=always
RestartSec=2
[Install]
WantedBy=workbench-screen.service
E2
cat > /etc/systemd/system/workbench.service <<E2
[Unit]
Description=Workbench
Wants=network-online.target workbench-screen.service
After=network-online.target workbench-screen.service workbench-windows.service
[Service]
User=workbench
WorkingDirectory=$DATA
EnvironmentFile=$CONF/app.env
ExecStart=$CODE/.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-proxy-headers --timeout-graceful-shutdown 10
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=$DATA /tmp
ProtectKernelTunables=yes
ProtectKernelModules=yes
[Install]
WantedBy=multi-user.target
E2
cat > /etc/systemd/system/workbench-cert.service <<E2
[Unit]
Description=Workbench certificate
[Service]
Type=oneshot
ExecStart=/usr/local/bin/workbench cert
E2
cat > /etc/systemd/system/workbench-cert.timer <<E2
[Unit]
Description=Workbench certificate renewal
[Timer]
OnBootSec=10min
OnUnitActiveSec=12h
RandomizedDelaySec=30min
[Install]
WantedBy=timers.target
E2
install -d -m 755 /var/www/workbench "$CONF/tls"
if [ ! -s "$CONF/tls/key.pem" ]; then      # 先用自己签的，保证能启动，随后换成正式证书
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 -subj "/CN=workbench" -keyout "$CONF/tls/key.pem" -out "$CONF/tls/cert.pem" 2>/dev/null
  chmod 600 "$CONF/tls/key.pem"
fi
install -m 644 "$CODE/deploy/server/nginx.conf" /etc/nginx/conf.d/workbench.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t -q
systemctl daemon-reload
systemctl enable -q workbench-screen workbench-windows workbench nginx workbench-cert.timer
systemctl restart workbench-screen
systemctl restart workbench-windows workbench nginx
systemctl start workbench-cert.timer
for _ in $(seq 60); do curl -fsS -m 2 -o /dev/null http://127.0.0.1:8000/health 2>/dev/null && ok=1 && break; sleep 1; done
[ "${ok:-}" ] || { journalctl -u workbench -n 30 --no-pager; die "程序没有启动起来"; }

say "6/6 申请加密证书（Let's Encrypt，申请即表示同意它的服务条款）"
[ -x /opt/workbench-certbot/bin/certbot ] || { python3 -m venv /opt/workbench-certbot && /opt/workbench-certbot/bin/pip install -q "certbot>=5.4"; }
workbench cert || true

say "装好了。用浏览器打开：https://$ADDRESS"
[ -L "$CONF/tls/cert.pem" ] || echo "正式证书还没有申请下来，浏览器会提示不安全。请先确认云服务器的防火墙放行了 80 和 443 端口，再运行：sudo workbench cert"
