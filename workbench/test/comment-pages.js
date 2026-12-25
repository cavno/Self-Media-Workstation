// 几种仿写的评论页，给扩展的测试用。版式、回复框的位置和输入方式各不相同，都不是抖音的真实网页。
// data-for、data-send 只给测试找按钮用，扩展不看。
const base = (kind, css, script) => `<!DOCTYPE html><meta charset="utf-8"><title>评论管理</title><link rel="icon" href="data:,"><style>body{margin:20px;font:15px/1.6 sans-serif}[data-for],[data-send],.op{cursor:pointer}.k{margin-left:44px}[contenteditable],textarea{display:block;width:90%;min-height:40px;border:1px solid #888;white-space:pre-wrap}${css}</style>
<h1>评论管理</h1><div class="picked"><span>第八期 自由与选择</span><button>选择作品</button></div><div id="list"></div><script>
const K = ${JSON.stringify(kind)} + '：', me = { n: '主理人', x: '' }, list = document.getElementById('list'), sent = window.__sent = [];
const data = [{ n: '张三', x: K + '人有没有自由？', kids: [{ n: '李四', x: K + '没有吧' }, { n: '王五', x: K + '那这个空间有多大？' }] }, { n: '孙七', x: K + '认不出的', odd: true }, { n: '赵六', x: K + '讲得真好' }, { n: '周八', x: K + '讲得真好', k: K + '另一个人' }, { n: '吴九', x: K + '回过的', kids: [{ n: '主理人', x: '谢谢', own: true }] }];
const key = o => o.k || o.x, own = o => o.own ? '<span>作者</span>' : ''; // 两个人写了同样的字，测试用 k 分开
const show = o => o.odd ? '<svg width="200" height="22"><text y="16">' + o.x + '</text></svg>' : o.x; // 扩展读不到图形里的字，人还能选中
let open = null; const flatAll = () => data.flatMap(d => [d, ...(d.kids || [])]), main = o => data.find(d => d === o || (d.kids || []).includes(o));
const post = text => { sent.push([key(open), text]); const t = main(open); (t.kids = t.kids || []).push({ n: '主理人', x: text }); open = null; draw(); };
document.addEventListener('click', e => { const f = e.composedPath()[0].closest('[data-for]'); if (f) { open = flatAll().find(o => key(o) === f.dataset.for); draw(); after(); } });
let after = () => {};
${script}
draw(); window.__ready = true;</script>`;

module.exports = {
  // 逐条嵌套，样式名带乱码后缀；每次操作整个列表重画；普通的可编辑框
  nested: () => base('nested', '', `
    const item = (o, k) => '<div class="container-sXK"><div class="avatar-r"><img></div><div class="content-t"><div class="info-e"><div class="username-aLg">' + o.n + '</div>' + own(o) + '<div class="time-NRt">3小时前</div><span>广东</span></div><div class="comment-content-text-Jv">' + (k ? '回复 <a href="/user/2">@张三</a>：' : '') + show(o) + '</div><div class="operations-WF"><div class="item-M3 op"><svg width="10" height="10"></svg>2</div><div class="item-M3" data-for="' + key(o) + '"><svg width="10" height="10"></svg><span>回复</span></div><div class="item-M3 op">删除</div></div>' + (open === o ? '<div class="reply-c"><div class="input-d24" contenteditable="true"></div><span>0/100</span><button data-send>发送</button></div>' : '') + (o.kids ? '<div class="k">' + o.kids.map(x => item(x, 1)).join('') + '</div>' : '') + '</div></div>';
    const draw = () => { list.innerHTML = data.map(o => item(o)).join(''); const s = list.querySelector('[data-send]'); if (s) s.onclick = () => post(list.querySelector('[contenteditable]').innerText.trim()); };`),
  // 全部打平，没有逐条的容器；受控的文本框，只认 input 事件；提交按钮也叫“回复”
  flat: () => base('flat', '', `
    let val = '';
    const row = (o, k) => '<div class="a ' + k + '">' + o.n + own(o) + '</div><div class="b ' + k + '">' + show(o) + '</div><div class="c ' + k + '"><i>12-24 10:20</i> <i>IP属地：四川</i> <span class="op">赞</span> <span class="op">设为精选</span> <span class="op" data-for="' + key(o) + '">回复</span></div>' + (open === o ? '<div class="d ' + k + '"><textarea></textarea><span class="op">取消</span> <span class="op" data-send>回复</span></div>' : '');
    const draw = () => { val = ''; list.innerHTML = data.map(o => row(o, '') + (o.kids || []).map(x => row(x, 'k')).join('')).join(''); const t = list.querySelector('textarea'); if (t) { t.oninput = () => { val = t.value; }; setInterval(() => { if (t.value !== val) t.value = val; }, 20); list.querySelector('[data-send]').onclick = () => post(val.trim()); } };`),
  // 昵称和正文同行，楼中楼写成“甲 回复 乙”；全页只有一个回复框，固定在底部，自动得到光标，并且先写好“回复 @某人：”
  bottom: () => base('bottom', '#bar{position:fixed;bottom:0;left:0;right:0;background:#eee;padding:8px}', `
    document.body.insertAdjacentHTML('beforeend', '<div id="bar" hidden><div contenteditable="true" id="ed"></div><button data-send>发送</button></div>'); const bar = document.getElementById('bar'), ed = document.getElementById('ed');
    const row = (o, p) => '<li' + (p ? ' class="k"' : '') + '>' + (p ? '<div><b class="nick">' + o.n + '</b> ' + own(o) + ' 回复 <b class="nick">' + p.n + '</b></div><div>' + o.x + '</div>' : '<div><a href="/user/1">' + o.n + '</a><span>' + (o.odd ? '' : '：') + show(o) + '</span></div>') + '<div><i>昨天 12:30</i> <button class="op" data-for="' + key(o) + '">回复</button></div></li>' + (o.kids || []).map(x => row(x, o)).join('');
    const draw = () => { list.innerHTML = '<ul>' + data.map(o => row(o)).join('') + '</ul>'; bar.hidden = !open; ed.textContent = open ? '回复 @' + open.n + '：' : ''; };
    after = () => setTimeout(() => { ed.focus(); const s = getSelection(); s.selectAllChildren(ed); s.collapseToEnd(); }, 100);
    bar.querySelector('button').onclick = () => post(ed.innerText.replace(/^回复 @[^：]+：/, '').trim());`),
  // 没有样式名；编辑器自己接管输入，直接改网页文字会被它撤回；正文分几层
  rich: () => base('rich', '', `
    let model = '';
    const row = (o, k) => '<article class="' + k + '"><header>' + o.n + own(o) + '</header><section><p><span>' + show(o) + '</span></p></section><footer><time>2030-04-01 08:10</time> <span class="op">12</span> <span class="op" data-for="' + key(o) + '">回复</span></footer>' + (open === o ? '<div><div contenteditable="true" id="ed"><p><br></p></div><span class="op" data-send>发送</span></div>' : '') + '</article>' + (o.kids || []).map(x => row(x, 'k')).join('');
    const draw = () => { model = ''; list.innerHTML = data.map(o => row(o, '')).join(''); const ed = document.getElementById('ed'); if (!ed) return;
      const paint = () => { mo.disconnect(); ed.innerHTML = '<p><span data-x></span></p>'; ed.querySelector('span').textContent = model || '\\ufeff'; const s = getSelection(); if (document.activeElement === ed) { s.selectAllChildren(ed); s.collapseToEnd(); } mo.observe(ed, { childList: true, characterData: true, subtree: true }); }, mo = new MutationObserver(paint);
      ed.addEventListener('beforeinput', e => { e.preventDefault(); if (e.inputType !== 'insertText') return; const all = model && getSelection().toString().replace(/\\ufeff/g, '').length >= model.length; model = all ? e.data : model + e.data; setTimeout(paint, 30); }); paint();
      list.querySelector('[data-send]').onclick = () => post(model.trim()); };`),
  // 整个列表放在“影子”结构里，每条正文又各有一层
  shadow: () => base('shadow', '', `
    const root = list.attachShadow({ mode: 'open' }), css = '<style>' + document.querySelector('style').textContent + '</style>';
    const row = (o, k) => '<div class="' + k + '"><b>' + o.n + '</b> ' + own(o) + '<i>3小时前</i><x-text data-x="' + o.x + '"' + (o.odd ? ' data-odd' : '') + '></x-text><div><span class="op">赞</span> <span class="op" data-for="' + key(o) + '">回复</span></div>' + (open === o ? '<div><div contenteditable="true"></div><span class="op" data-send>发送</span></div>' : '') + '</div>' + (o.kids || []).map(x => row(x, 'k')).join('');
    const draw = () => { root.innerHTML = css + data.map(o => row(o, '')).join(''); root.querySelectorAll('x-text').forEach(e => { e.attachShadow({ mode: 'open' }).innerHTML = '<style>:host{display:block}</style><p>' + show({ x: e.dataset.x, odd: 'odd' in e.dataset }) + '</p>'; });
      const s = root.querySelector('[data-send]'); if (s) s.onclick = () => post(root.querySelector('[contenteditable]').innerText.trim()); };`),
};
