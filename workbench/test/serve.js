// 本机起一个网页，接上假数据库和假 AI，供网页测试使用。默认用假的 Claude，网址带 ?agy 时按默认设置走 Agy
const http = require('http'), fs = require('fs'), path = require('path');
const app = path.join(__dirname, '../app');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const boot = `;(()=>{const db=Mock.makeDb();window.__db=db;const o=new URLSearchParams(location.search);
if(!o.has('agy')&&!localStorage.getItem('wb-ai'))localStorage.setItem('wb-ai','{"from":"claude"}');
window.claude={use:async n=>({db,sample:(p)=>Mock.sample(p),user:{id:async()=>'u1',isOwner:async()=>!o.has('guest'),search:async()=>[{id:'u2',name:'小王'}]},downloads:{save:async f=>{(window.__files=window.__files||[]).push(f);return {status:'saved'}}}})[n]||null}})();`;
module.exports = () => {
  const srv = http.createServer((q, r) => {
    const f = decodeURIComponent(q.url.split('?')[0]); if (f === '/mock.js') { r.setHeader('content-type', 'text/javascript'); return r.end(fs.readFileSync(path.join(__dirname, 'mock.js')) + boot); }
    const p = path.join(app, f === '/' ? 'index.html' : f); if (!fs.existsSync(p)) { r.statusCode = 404; return r.end(); }
    r.setHeader('content-type', types[path.extname(p)] + ';charset=utf-8'); let b = fs.readFileSync(p); if (p.endsWith('index.html')) b = b.toString().replace('<script src="core.js">', '<script src="mock.js"></script><script src="core.js">'); r.end(b);
  }).listen(0); return { srv, url: `http://localhost:${srv.address().port}/` };
};
