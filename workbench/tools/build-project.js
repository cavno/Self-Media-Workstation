// 把一个运营项目的配置和素材转成数据库文档。
// 用法：node workbench/tools/build-project.js workbench/projects/<项目> <输出目录>
const fs = require('fs'), path = require('path'), C = require('../app/core.js');
const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.error('用法：build-project.js <项目目录> <输出目录>'); process.exit(1); }
const p = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')), k = p.corpus; delete p.corpus;
fs.mkdirSync(out, { recursive: true });
const write = (f, o) => fs.writeFileSync(path.join(out, f), JSON.stringify(o));
write('project.json', p); console.log(`projects/${p.id}  project.json`);
if (k) {
  const chunks = C.splitCorpus(fs.readFileSync(path.join(dir, k.file), 'utf8'), k), key = 'b' + C.hash(k.book), parts = []; let size = 0;
  for (const x of chunks) { const n = Buffer.byteLength(JSON.stringify(x)); if (!parts.length || size + n > 180000) { parts.push([]); size = 0; } parts[parts.length - 1].push(x); size += n; }
  parts.forEach((x, i) => { const id = `${key}-${String(i).padStart(3, '0')}`; write(`corpus-${i}.json`, { id, v: 1, book: k.book, chunks: x }); console.log(`work/${p.id}/corpus/${id}  corpus-${i}.json  ${x.length} 段`); });
}
