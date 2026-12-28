"""在 Windows 上试真的账号窗口：start.cmd 已经启动，网址指到本机的仿写评论页，不碰真的平台。只给测试机用，会改系统的 hosts 和根证书。"""
import datetime
import ipaddress
import json
import os
import ssl
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

if os.environ.get("GITHUB_ACTIONS") != "true":
    sys.exit("只在 GitHub 的测试机上运行")
ROOT, tmp = Path(__file__).resolve().parents[1], Path(os.environ["RUNNER_TEMP"])
sys.path.insert(0, str(ROOT))
HOSTS = ["creator.douyin.com", "www.douyin.com"]


def cert(name, key, issuer, signer, ext):
    now = datetime.datetime.now(datetime.timezone.utc)
    b = x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])).issuer_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, issuer)]))
    b = b.public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=2))
    for e, critical in ext:
        b = b.add_extension(e, critical)
    return b.sign(signer, hashes.SHA256()).public_bytes(serialization.Encoding.PEM)


ca, leaf = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
(tmp / "ca.crt").write_bytes(cert("workbench test", ca, "workbench test", ca, [(x509.BasicConstraints(True, None), True)]))
(tmp / "leaf.pem").write_bytes(cert(HOSTS[0], leaf, "workbench test", ca, [(x509.SubjectAlternativeName([*map(x509.DNSName, HOSTS), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), False)])
                               + leaf.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
subprocess.run(["certutil", "-addstore", "-f", "Root", str(tmp / "ca.crt")], check=True, stdout=subprocess.DEVNULL)
with open(r"C:\Windows\System32\drivers\etc\hosts", "a", encoding="ascii") as f:
    f.write("\n127.0.0.1 " + " ".join(HOSTS) + "\n")
html = (ROOT / "tests" / "pages" / "nested.html").read_bytes()


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("content-type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(html)

    def log_message(self, *a):
        pass


web = ThreadingHTTPServer(("127.0.0.1", 443), Page)
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain(tmp / "leaf.pem")
web.socket = tls.wrap_socket(web.socket, server_side=True)
threading.Thread(target=web.serve_forever, daemon=True).start()

os.chdir(ROOT)
from app.db import get_session, init_db  # noqa: E402
from app import runtime  # noqa: E402
from app.models import DouyinAccount  # noqa: E402

init_db(runtime.cfg.db_path)
with get_session() as s:
    a = DouyinAccount(platform="douyin", nickname="主理人", alias="演示账号", status="active", identity_mode="native")
    s.add(a)
    s.commit()
    i = a.id
c = httpx.Client(base_url="http://127.0.0.1:8000", timeout=120, trust_env=False)


def call(method, path, **kw):
    r = c.request(method, path, **kw)
    print(method, path, r.status_code, r.text[:300], flush=True)
    r.raise_for_status()
    return r.json()


call("PUT", f"/api/smart/profile/{i}", json={"consent": True, "creator": "主理人"})
call("POST", f"/api/smart/comments/{i}/open")
call("POST", f"/api/smart/comments/{i}/sync")
rows = call("GET", f"/api/smart/comments/{i}")["comments"]
assert len(rows) >= 4, rows
one = rows[0]
call("PATCH", f"/api/smart/comment/{one['id']}", json={"reply": "谢谢，写得真好。"})
call("POST", f"/api/smart/comment/{one['id']}/fill", json={})
print("::notice::账号窗口：打开、同步、填入都成功，读到", json.dumps([r["text"][:12] for r in rows], ensure_ascii=False))
