// 打包浏览器扩展。安装包只认一个工作台网页，所以要给出那个网页的链接。
// 用法：node workbench/tools/build-ext.js https://claude.ai/artifact/<编号> <输出.zip 或输出目录>
// 输出 zip 时是给人用的 Windows 安装包，连同安装程序和说明，要先装 Go。输出目录时只有扩展。
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');
const dir = path.join(__dirname, '../ext'), ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
// 链接里的编号有长短两种写法，网页内容都放在以长编号开头的网址下
function slugOf(url) {
  const id = new URL(url).pathname.split('/').pop(); if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return id;
  let n = 0n; for (const c of id) { const i = ABC.indexOf(c); if (i < 0) throw new Error('链接不对：' + url); n = n * 58n + BigInt(i); }
  const x = n.toString(16).padStart(32, '0'); if (x.length !== 32) throw new Error('链接不对：' + url);
  return [x.slice(0, 8), x.slice(8, 12), x.slice(12, 16), x.slice(16, 20), x.slice(20)].join('-');
}
const frameOf = url => `https://${slugOf(url)}.frame.claudeusercontent.com`;
function files(url) {
  const out = {}; for (const f of fs.readdirSync(dir)) out[f] = fs.readFileSync(path.join(dir, f));
  const m = JSON.parse(out['manifest.json']); m.content_scripts.find(x => x.js.includes('bridge.js')).matches = [frameOf(url) + '/*'];
  out['manifest.json'] = Buffer.from(JSON.stringify(m, null, 2)); out['config.js'] = Buffer.from(out['config.js'].toString().replace("''", JSON.stringify(url)));
  return out;
}
function zip(list) {
  const parts = [], tail = []; let at = 0;
  for (const [name, data] of Object.entries(list)) {
    const n = Buffer.from(name), body = zlib.deflateRawSync(data), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(zlib.crc32(data), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(h, n, body); tail.push(c, n); at += 30 + n.length + body.length;
  }
  const dirs = Buffer.concat(tail), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(tail.length / 2, 8); end.writeUInt16LE(tail.length / 2, 10); end.writeUInt32LE(dirs.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dirs, end]);
}
function installer() {
  const cwd = path.join(__dirname, '../agy'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-setup-')), exe = path.join(tmp, 'setup.exe');
  try { execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', exe, '.'], { cwd, env: Object.assign({}, process.env, { GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' }) }); return fs.readFileSync(exe); } finally { fs.rmSync(tmp, { recursive: true }); }
}
function build(url, out) {
  const l = files(url);
  if (/\.zip$/.test(out)) {
    const read = fs.readFileSync(path.join(__dirname, '../agy/先看这里.txt'), 'utf8'), all = { '先看这里.txt': Buffer.from('\ufeff' + read.replace(/\r?\n/g, '\r\n')), '安装.exe': installer() };
    for (const [f, d] of Object.entries(l)) all['扩展/' + f] = d; fs.writeFileSync(out, zip(all)); return;
  }
  fs.mkdirSync(out, { recursive: true }); for (const [f, d] of Object.entries(l)) fs.writeFileSync(path.join(out, f), d);
}
module.exports = { build, slugOf, frameOf };
if (require.main === module) {
  const [url, out] = process.argv.slice(2); if (!url || !out) { console.error('用法：build-ext.js <工作台链接> <输出.zip 或输出目录>'); process.exit(1); }
  build(url, out); console.log(`${out}，只连 ${frameOf(url)}`);
}
