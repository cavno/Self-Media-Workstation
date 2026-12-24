// 把讲稿切成可检索的片段，写到 app/lectures.json。
// 用法：node workbench/tools/build-lectures.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const src = fs.readdirSync(root).find(f => f.endsWith('合并版.md'));
const MAX = 1100;
// 整节不收录：讲稿里标为未发布
const SKIP = /献祭的形式与意义/;
// 讲稿里可能的口误，拟答前提醒
const NOTES = [
  [/德蕾莎/, '讲稿把“我与你”归给德蕾莎修女，通常认为出自马丁·布伯，不要转述这一处。'],
  [/三个公设|三大公设/, '三个公设主要在《实践理性批判》里论证，与讲稿的出处说法不同，不要转述出处。'],
  [/1818/, '叔本华与黑格尔同台授课通常认为是 1820 年，不要转述 1818 年。'],
  [/色拉叙马霍斯|卡利克勒/, '“法律是弱者给强者的枷锁”一般认为是卡利克勒斯的观点，不要归给色拉叙马霍斯。'],
];
const out = [];
let lec = 0, lecTitle = '', h3 = '', h4 = '', buf = [], n = 0;
function flush() {
  const paras = buf.map(s => s.trim()).filter(s => s && !/^\*\*.*\*\*$/.test(s) && !/^(-{3,}|!\[)/.test(s));
  buf = [];
  if (!lec || !h3 || SKIP.test(h3) || /未发布/.test(h3 + h4)) return;
  let cur = '';
  const push = () => {
    if (cur.length < 30) { cur = ''; return; }
    n++;
    const o = { id: `L${lec}-${String(n).padStart(2, '0')}`, lecture: lec, title: h3, part: h4, text: cur };
    const w = NOTES.filter(([re]) => re.test(cur)).map(x => x[1]);
    if (w.length) o.warn = w.join('');
    out.push(o); cur = '';
  };
  for (const p of paras) {
    const pieces = p.length > MAX ? p.match(new RegExp(`[\\s\\S]{1,${MAX}}(?:[。？！；]|$)|[\\s\\S]{1,${MAX}}`, 'g')) : [p];
    for (const s of pieces) {
      if (cur && cur.length + s.length > MAX) push();
      cur += (cur ? '\n' : '') + s;
    }
  }
  if (cur) push();
}
for (const line of fs.readFileSync(path.join(root, src), 'utf8').split(/\r?\n/)) {
  let m;
  if ((m = line.match(/^## (.+)/))) {
    flush(); const k = m[1].match(/十讲(\d\d)——(.+)/);
    lec = k ? +k[1] : 0; lecTitle = k ? k[2] : ''; h3 = ''; h4 = ''; n = 0;
  } else if ((m = line.match(/^### (.+)/))) { flush(); h3 = m[1].trim(); h4 = ''; }
  else if ((m = line.match(/^#### (.+)/))) { flush(); h4 = m[1].replace(/[（）()]/g, '').trim(); }
  else buf.push(line);
}
flush();
fs.writeFileSync(path.join(__dirname, '..', 'app', 'lectures.json'), '[\n' + out.map(o => JSON.stringify(o)).join(',\n') + '\n]\n');
const by = {}; out.forEach(o => by[o.lecture] = (by[o.lecture] || 0) + 1);
console.log(out.length, '段', by, '最长', Math.max(...out.map(o => o.text.length)));
