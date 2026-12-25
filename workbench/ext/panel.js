// 侧栏。一头连着评论页，一头连着工作台网页，在中间传话和显示。自己不存评论，也不调用 AI。
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const h = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const HOME = 'https://creator.douyin.com/', PAGE = { douyin: '抖音评论页', practice: '练习页' };
  const STAGE = {
    busy: ['拟答中', ''], review: ['待看', 'warn'], ready: ['待发送', 'warn'], check: ['待核验', 'warn'], sent: ['已发出', 'ok'], human: ['转真人', 'warn'], crisis: ['紧急', 'hot'],
    noreply: ['建议不回复', ''], error: ['没写成', 'hot'], idle: ['待拟答', ''], source: ['来源待核', 'warn'], done: ['已处理', 'ok'], lost: ['已移除', ''],
  };
  // 只记账号、作品标题和评论编号，按项目分开。评论内容每次都向工作台要。
  let mem = {}; try { mem = JSON.parse(localStorage.getItem('panel')) || {}; } catch (e) { /* 读不到就从头来 */ }
  const keep = () => localStorage.setItem('panel', JSON.stringify(mem));
  const P = { wb: null, page: null, win: 0, hi: null, env: '', read: null, same: null, cur: '', cards: {}, keys: {}, edits: {}, chk: {}, notes: {}, since: {}, doing: '', titleOk: true };
  const mine = () => { const k = 'p:' + P.env; return mem[k] || (mem[k] = { acc: '', title: '', ids: [] }); };
  const acc = () => { const l = (P.hi && P.hi.accs) || []; return l.find(x => x.acc === mine().acc) || l.find(x => !x.paused) || l[0]; };
  const ready = () => { const a = P.hi && P.hi.ok && acc(); return !!a && a.agreed && !a.paused; };

  // ---- 连接 ----
  const waits = new Map(), tag = Math.random().toString(36).slice(2, 8); let seq = 0;
  // 连上某个标签页里的脚本，听到它的招呼才算连上
  function dial(tabId, name) {
    return new Promise(done => {
      const p = chrome.tabs.connect(tabId, { name }), link = { p, tabId, hi: '' }, t = setTimeout(() => { if (!link.hi) { p.disconnect(); done(null); } }, 1500);
      p.onMessage.addListener(m => {
        if (m.hi) { if (!link.hi) { link.hi = m.hi; clearTimeout(t); done(link); } } else if (waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); }
        else if (link === P.wb && (m.tick || m.ready)) sync(); else if (link === P.page && m.click) onClick(m.click); else if (link === P.page && m.sent) onSent(m.sent);
      });
      p.onDisconnect.addListener(() => { void chrome.runtime.lastError; clearTimeout(t); if (!link.hi) done(null); else if (link === P.wb) { P.wb = null; sync(); } else if (link === P.page) { P.page = null; P.keys = {}; sync(); } });
    });
  }
  const call = (link, m, ms) => new Promise((yes, no) => {
    const id = tag + (++seq), t = setTimeout(() => { waits.delete(id); no(new Error('对方没有回应，刷新网页再试')); }, ms); waits.set(id, r => { clearTimeout(t); yes(r); });
    try { link.p.postMessage(Object.assign({ id }, m)); } catch (e) { waits.delete(id); clearTimeout(t); no(new Error('连接断开了，刷新网页再试')); }
  });
  async function ask(op, a, ms = 40000) {
    if (!P.wb) throw new Error('没有连上工作台');
    const r = await call(P.wb, { op, a, env: ['hello', 'use'].includes(op) ? '' : P.env }, ms); if (r.ok) return r.r;
    if (r.code === 'env') sync(); throw new Error(r.why);
  }
  async function page(op, a) {
    if (!P.page) throw new Error('没有连上评论页，切到那个标签页再试');
    const r = (await call(P.page, { op, a }, 25000)).r || {}; if (r.err) throw new Error(r.err); return r;
  }
  function useWb(link) { if (!link) return; if (P.wb) { link.p.disconnect(); return; } P.wb = link; chrome.tabs.update(link.tabId, { autoDiscardable: false }).catch(() => {}); sync(); } // 免得浏览器为省内存关掉工作台
  let finding = false;
  async function findWb() {
    if (P.wb || finding) return; finding = true;
    try { (await Promise.all((await chrome.tabs.query({})).map(t => dial(t.id, 'wb')))).forEach(useWb); } finally { finding = false; }
  }
  const toActive = async () => { const [t] = await chrome.tabs.query({ active: true, windowId: P.win }); if (t) await toPage(t.id); };
  async function toPage(tabId) {
    if (P.page && P.page.tabId === tabId) return;
    const l = await dial(tabId, 'page'); if (!l) return; // 别的网页，保持原来的连接
    if (P.page) P.page.p.disconnect(); P.page = l; P.keys = {}; P.read = null; sync();
  }
  chrome.tabs.onActivated.addListener(i => { if (i.windowId === P.win) toPage(i.tabId); });
  chrome.runtime.onMessage.addListener((m, s) => {
    if (!s.tab) return; if (m.here === 'wb' && !P.wb) dial(s.tab.id, 'wb').then(useWb);
    if (m.here === 'page' && s.tab.windowId === P.win && (s.tab.active || !P.page)) toPage(s.tab.id);
  });

  // ---- 取最新状态 ----
  let syncing = false, more = false, pollT = 0, drawn = '';
  const snap = () => JSON.stringify([P.hi, P.cards, !!P.wb, P.page && P.page.tabId]);
  async function sync() {
    if (syncing) { more = true; return; } syncing = true;
    try { do { more = false; await pull(); } while (more); } finally { syncing = false; }
  }
  async function pull() {
    clearTimeout(pollT);
    const hi = P.wb ? await ask('hello', { site: P.page ? P.page.hi : '' }, 5000).catch(() => ({ wait: true, why: '工作台还没有回应' })) : null;
    if (hi && hi.env != null && hi.env !== P.env) { P.env = hi.env; P.cards = {}; P.cur = ''; P.read = P.same = null; P.notes = {}; }
    P.hi = hi;
    if (hi && hi.ok && mine().ids.length) for (const c of await ask('view', { ids: mine().ids }).catch(() => [])) put(c);
    const busy = Object.values(P.cards).some(c => c.stage === 'busy');
    if ((hi && hi.wait) || busy) pollT = setTimeout(sync, busy ? 5000 : 1500);
    if (busy || snap() !== drawn) render();
  }
  function put(c) { P.cards[c.id] = c; if (c.stage !== 'busy') delete P.since[c.id]; else if (!P.since[c.id]) P.since[c.id] = Date.now(); }
  function show(c, key) {
    put(c); P.cur = c.id; if (key) P.keys[c.id] = key;
    mine().ids = [c.id, ...mine().ids.filter(x => x !== c.id)].slice(0, 40); keep();
  }

  // ---- 评论页传来的事 ----
  async function onClick(c) {
    P.read = c; P.same = null; P.cur = ''; P.titleOk = true;
    Object.keys(P.notes).forEach(k => { if (P.notes[k].k === 'ok') delete P.notes[k]; }); // 换了一条，上一条的回复框多半已经收起
    render(); scrollTo(0, 0);
    const title = mine().title; if (c.none || !title) return;
    P.titleOk = !!(await page('has', { text: title }).catch(() => ({ yes: true }))).yes;
    const f = ready() && P.read === c ? await ask('find', { acc: acc().acc, title, text: c.text }).catch(() => null) : null;
    if (P.read !== c) return; // 已经点了别的
    if (f) { show(f, c.key); P.same = { id: f.id, r: c }; P.read = null; } else if (mem.auto && ready() && c.sure && P.titleOk) return run('send');
    render();
  }
  async function onSent({ key, text }) {
    const id = Object.keys(P.keys).find(i => P.keys[i] === key), c = P.cards[id]; if (!c || c.stage !== 'ready') return;
    try { put(await ask('sent', { id, n: c.draft.n, posted: text })); delete P.notes[id]; say('评论下面已经看到这条回复，登记为已发出'); } catch (e) { note(id, 'warn', '评论下面已经看到这条回复，但没有登记上：' + e.message); }
    render();
  }

  // ---- 界面 ----
  let sayT; function say(m, bad) { const n = $('#say'); n.textContent = m; n.className = bad ? 'bad' : ''; clearTimeout(sayT); sayT = setTimeout(() => n.textContent = '', bad ? 9000 : 4500); }
  const note = (id, k, t, acts) => { P.notes[id] = { k, t, acts: acts || [] }; };
  const b = (a, t, k = '', id = '', off) => `<button type="button" class="${k}" data-a="${a}" data-id="${h(id)}"${off || (P.doing && k !== 'link') ? ' disabled' : ''}>${h(t)}</button>`;
  const box = (k, t, more = '') => `<div class="note ${k}"><p>${h(t)}</p>${more}</div>`;
  const mark = s => `<span class="tag ${STAGE[s][1]}">${STAGE[s][0]}</span>`;
  const need = (t, p, btns = '') => `<section class="now"><h2>${h(t)}</h2>${p ? `<p>${h(p)}</p>` : ''}${btns ? `<div class="row">${btns}</div>` : ''}</section>`;
  const checks = l => l.length ? l.map(x => `<li class="${x.block ? 'b' : 'w'}">${x.block ? '必须改' : '请留意'}：${h(x.msg)}</li>`).join('') : '<li class="g">自动检查没有发现问题，仍请通读一遍。</li>';

  function body() {
    const hi = P.hi;
    if (!P.wb) return need('先打开工作台', '拟答、审核和记录都在工作台里。在这个浏览器里打开工作台网页，并一直开着。已经打开的，刷新那个网页一次。', b('wb', '打开工作台', 'go'));
    if (!hi || hi.wait) return need(hi ? hi.why : '正在连接工作台', '');
    if (!P.page) return need('再打开抖音的评论页', '进入抖音创作者中心，在“互动管理”里打开评论页。已经打开的，切到那个标签页。刚装好扩展时，要先刷新一次。', b('douyin', '打开抖音创作者中心', 'go') + b('practice', '先用练习页试')) + list();
    if (!hi.ok) return need(hi.why, '', (hi.use || []).map(u => b('use', `切换到“${u.name}”`, 'go', u.id)).join('') + b('wb', '去工作台'));
    const a = acc();
    return set(hi, a) + (a.paused ? box('hot', `${a.acc} 已暂停，恢复后才能继续。`) : a.agreed ? current(a) : consent(a)) + list() + foot();
  }
  function set(hi, a) {
    const m = mine();
    return `<section class="set"><div class="row"><b class="grow">${h(hi.project)}</b><span class="small">今天已回复 ${a.today} 条</span>${b('wb', '去工作台', 'link')}</div>
      ${hi.accs.length > 1 ? `<label>账号<select id="acc">${hi.accs.map(x => `<option${x === a ? ' selected' : ''}>${h(x.acc)}</option>`).join('')}</select></label>` : `<p class="small">账号：${h(a.acc)}</p>`}
      <div><label for="title">作品标题</label><input id="title" list="works" value="${h(m.title)}" placeholder="正在看哪个作品的评论"><datalist id="works">${a.works.map(w => `<option value="${h(w)}">`).join('')}</datalist></div>
      <div class="row">${b('title', '用页面上选中的文字', 'link')}</div>${m.title && !P.titleOk ? box('warn', '页面上没看到这个标题，是不是换了作品？') : ''}</section>`;
  }
  const consent = a => `<section class="now"><h2>第一次在这个账号上使用</h2><p>抖音的用户协议不允许用工具接入，账号有被限制的可能。${h(a.acc)} 的注册人要知道并且同意，建议先用小号试。</p><div class="row">${b('agree', '账号注册人知道并同意', 'go')}</div></section>`;
  function current() {
    const r = P.read, c = P.cards[P.cur];
    if (r) return r.none ? box('warn', '点到了“回复”，但没认出评论文字。在页面上选中这条评论的文字，再点下面的按钮。', b('bysel', '用选中的文字')) : reading(r);
    return c ? card(c) : box('', `在${PAGE[P.page.hi]}上点某条评论的“回复”，这里会显示那条评论。`);
  }
  const over = (t, r) => t ? `<div class="small pre">上文：\n${h(t)}${r ? ' ' + b('noabove', '不带上文', 'link') : ''}</div>` : '';
  const reading = r => `<section class="now">${over(r.above, true)}<div><label for="read">读到的评论，有错可以直接改</label><textarea id="read">${h(r.text)}</textarea></div>
    ${r.cut ? box('warn', '这条评论没有完全展开。先在页面上点“展开”，再点一次“回复”。') : r.sure ? '' : box('warn', '不确定读到的是不是评论，请对照页面看一眼。')}
    <div class="row">${b('send', P.doing === 'send' ? '正在交给工作台' : P.hi.ai ? '让 AI 拟答' : '读入，自己写', 'go', '', !mine().title.trim())}${b('bysel', '改用选中的文字')}</div>
    <p class="small">${mine().title.trim() ? `按作品“${h(mine().title.trim())}”拟答。评论来自别的作品时，先改上面的标题。` : '先填作品标题，AI 靠它找对应的内容。'}</p><label class="ck"><input type="checkbox" id="auto"${mem.auto ? ' checked' : ''}><span>以后点“回复”就直接拟答</span></label></section>`;

  function card(c) {
    const id = c.id, d = c.draft, s = c.stage, n = P.notes[id], wb = t => b('wb', t || '去工作台处理', '', id), o = c.can;
    const tasks = c.tasks.length ? `<p class="small">${s === 'human' ? '' : '另有一部分转给真人：'}${c.tasks.map(t => `${h(t.why)}（交给${h(t.role)}）`).join('；')}</p>` : '';
    const own = P.edits[id] != null, write = `<div><label for="own">自己写，开头的身份标识会自动加上</label><textarea id="own" data-id="${h(id)}">${h(P.edits[id])}</textarea></div><div class="row">${b('write', '保存', 'go', id)}${b('nowrite', '取消', '', id)}</div>`;
    let x = '', next = '';
    if (own && ['error', 'idle', 'noreply'].includes(s)) x = write;
    else if (s === 'busy') x = `<p>AI ${h(c.busy)}…</p>${Date.now() - (P.since[id] || Date.now()) > 25000 ? box('warn', '等得有点久。去工作台看看，是不是在等你允许使用 Claude。', wb('去工作台')) : ''}`;
    else if (s === 'review') {
      const k = id + ':' + d.n, v = P.edits[k] != null ? P.edits[k] : d.text, l = P.chk[k] || d.checks, dirty = v !== d.text;
      x = `${d.state === '退回' && d.why ? `<p class="small">退回原因：${h(d.why)}</p>` : ''}<div><label for="draft">${h(d.label)}的回复，第 ${d.n} 版，<span id="len">${v.length}</span> 字</label><textarea id="draft" data-id="${h(id)}" data-n="${d.n}"${o.edit ? '' : ' readonly'}>${h(v)}</textarea></div>
        <ul class="chk" id="chk">${checks(l)}</ul>${tasks}${d.notes.length ? `<p class="small">AI 的提醒：${d.notes.map(h).join('；')}</p>` : ''}
        ${d.cites.length ? `<details id="src"><summary>依据 ${d.cites.length} 处</summary>${d.cites.map(y => `<p class="small">${h(y.where)}${y.quote ? `：“${h(y.quote)}”` : ''}</p>`).join('')}</details>` : ''}
        ${o.review ? `<div class="row">${b('fill', P.doing === 'fill' ? '正在填入' : '批准并填入', 'go', id, l.some(y => y.block))}${o.ai ? b('redo', '重新拟答', '', id) : ''}${b('skip', '不回复', '', id)}</div>`
          : `<div class="row">${dirty ? b('save', '保存，送去审核', 'go', id) : ''}${o.ai ? b('redo', '重新拟答', '', id) : ''}</div>${dirty ? '' : '<p class="small">你没有审核权限。等审核的人在工作台批准后，回到这里填入。</p>'}`}`;
    } else if (s === 'ready') {
      const done = n && n.k === 'ok';
      x = `<p class="reply">${h(d.text)}</p>${d.failed ? '<p class="small">上次登记为没有发出去，可以再发。</p>' : ''}${tasks}`;
      next = `<div class="row">${b('fill', P.doing === 'fill' ? '正在填入' : done ? '再填一次' : '填入回复框', done ? '' : 'go', id, !o.copy)}${b('sent', '已发出', '', id, !o.ext)}${b('copy', '复制', '', id, !o.copy)}</div>${o.review ? `<div class="row">${b('back', '改一下', 'link', id)}</div>` : ''}`;
    } else if (s === 'sent') x = `<p class="reply">${h(c.posted)}</p>${tasks}`;
    else if (s === 'crisis') x = box('hot', '这条评论涉及紧迫危机，不用 AI 回复。请马上交给有权限的真人处理。', wb('去工作台'));
    else if (s === 'human') x = `<p>这条要真人处理，没有拟答。</p>${tasks}<div class="row">${wb()}</div>`;
    else if (s === 'noreply') x = `<p>AI 建议不用回复。</p><div class="row">${b('skip', '不回复', 'go', id, !o.review)}${o.ai ? b('want', '还是要回复', '', id) : ''}${b('own', '自己写', '', id, !o.edit)}</div>`;
    else if (s === 'error') x = `${box('warn', c.err)}<div class="row">${o.ai ? b('redo', '重试', 'go', id) : ''}${b('own', '自己写', '', id, !o.edit)}</div>`;
    else if (s === 'idle') x = `<p>还没有回复。${o.ai ? '' : '工作台现在打不开 Claude，可以自己写。'}</p><div class="row">${o.ai ? b('redo', '让 AI 拟答', 'go', id) : ''}${b('own', '自己写', o.ai ? '' : 'go', id, !o.edit)}</div>`;
    else if (s === 'check') x = `<p>已经登记过发布结果，还没核验。</p><div class="row">${wb('去工作台核验')}</div>`;
    else if (s === 'source') x = `<p>这条以前录入过，来源还没核对：${h(c.note)}</p><div class="row">${wb()}</div>`;
    else if (s === 'done') x = `<p>已经处理完。${h(c.note)}</p>`;
    else x = '<p>这条已经不在工作台里。</p>';
    const tip = n ? box(n.k, n.t, n.acts.map(([a, t]) => b(a, t, '', id)).join('')) : '';
    return `<section class="now"><div class="row">${mark(s)}${c.title ? `<span class="small">作品：${h(c.title)}</span>` : ''}</div>${over(c.above)}<p class="orig">${h(c.text)}</p>
      ${P.same && P.same.id === id ? box('', '这个作品下已经有同样文字的评论，就是下面这条。如果是另一个人写的，另算一条。', b('again', '另算一条')) : ''}
      ${x}${tip}${next}${o && o.drop && s !== 'busy' ? `<div class="row">${b('drop', '读错了，删掉这条', 'link', id)}</div>` : ''}</section>`;
  }
  function list() {
    const l = mine().ids.map(id => P.cards[id]).filter(c => c && c.stage !== 'lost' && (P.read || c.id !== P.cur)); if (!l.length) return '';
    return `<section class="list"><p class="small">最近的评论</p>${l.map(c => `<button type="button" data-a="show" data-id="${h(c.id)}">${mark(c.stage)}<span>${h(c.text)}</span></button>`).join('')}</section>`;
  }
  const foot = () => `<section class="foot"><details id="help"><summary>认不出评论时</summary><p class="small">在页面上选中评论文字，再点下面的按钮，也能拟答。</p>${b('bysel', '用选中的文字')}
    <p class="small">如果一直认不出，先在页面上点一次那个“回复”，再复制页面结构，发给维护扩展的人。里面只有标签、样式名和字数，没有评论和昵称。</p>${b('outline', '复制页面结构')}</details></section>`;

  let composing = false, pend = false;
  function render() {
    if (composing) { pend = true; return; } drawn = snap();
    const a = document.activeElement, id = a && a.id, sel = id && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null, open = [...document.querySelectorAll('details[id]')].filter(d => d.open).map(d => d.id), y = scrollY;
    $('#app').innerHTML = body();
    open.forEach(k => { const d = document.getElementById(k); if (d) d.open = true; });
    const e = id && document.getElementById(id); if (e) { e.focus({ preventScroll: true }); if (sel) e.setSelectionRange(...sel); } scrollTo(0, y);
  }

  // ---- 操作 ----
  const textOf = c => { const k = c.id + ':' + c.draft.n; return P.edits[k] != null ? P.edits[k] : c.draft.text; };
  const picked = async what => { const t = (await page('pick')).text.trim(); if (!t) throw new Error(`先在页面上选中${what}，再点这个按钮`); return t; };
  async function send(again) {
    const r = again ? P.same.r : P.read, m = mine(); if (!r) return;
    const x = await ask('add', { acc: acc().acc, title: m.title.trim(), text: r.text, above: r.above, again: !!again });
    show(x.card, r.key); P.same = x.same ? { id: x.card.id, r } : null; P.read = null;
  }
  async function fill(id, o) {
    const c = P.cards[id], r = await ask('approve', { id, n: c.draft.n, text: textOf(c) }); delete P.edits[id + ':' + c.draft.n]; delete P.notes[id]; put(r.card); render();
    if (!r.card.can.copy) { note(id, 'warn', '已批准。你没有复制和填入的权限，请经办的人来发。'); return; }
    let f; try { f = await page('fill', Object.assign({ key: P.keys[id], text: r.text }, o)); } catch (e) { note(id, 'warn', '已批准，还没填入：' + e.message); return; }
    if (f.ok) { note(id, 'ok', '已填入回复框。看一遍，再点页面上的“发送”。' + (f.follow ? '发出后这里会自动登记。' : '发出后点下面的“已发出”登记。')); ask('filled', { id, n: r.n }).catch(() => {}); return; }
    if (f.has) return note(id, 'warn', `回复框里已经有字：“${f.has}”。没有改动它。`, [['fillover', '换成这一版']]);
    if (f.cut) return note(id, 'warn', `回复框只放得下 ${f.cut} 个字，后面的被截掉了。点“改一下”缩短，再填一次。`);
    // 填不进去时，总有手动粘贴这条路
    const copied = await navigator.clipboard.writeText(r.text).then(() => true, () => false);
    if (f.need === 'paste') note(id, 'warn', '这个回复框不接受自动填入。' + (copied ? '文字已经复制，请点进回复框，清空后粘贴。' : '请点“复制”，再点进回复框，清空后粘贴。'));
    else note(id, 'warn', (f.need === 'spot' ? '先在页面上点一下回复框，让光标停在里面，再点下面的按钮。' : '没找到这条评论的回复框。在页面上再点一次它的“回复”，等回复框打开，再点“填入回复框”。') + (copied ? '文字也已经复制，可以自己粘贴。' : ''), [['fillhere', '填到光标所在的框里']]);
  }
  async function sent(id, sure) {
    const c = P.cards[id], s = P.page && P.keys[id] ? await page('state', { key: P.keys[id] }).catch(() => ({})) : {};
    if (s.box && !sure) { note(id, 'warn', '回复框里还有字，看起来还没点“发送”。', [['sentsure', '确实已经发出']]); return; }
    put(await ask('sent', { id, n: c.draft.n, posted: s.last || c.draft.text })); delete P.notes[id]; say('已登记为发出');
  }
  const step = (op, more) => async id => { const c = P.cards[id], r = await ask(op, Object.assign({ id, n: c.draft ? c.draft.n : 0 }, more ? more(c) : {})); delete P.notes[id]; if (r && r.id) put(r); await sync(); };
  const A = {
    async wb(id) {
      if (!P.wb) { chrome.tabs.create({ url: WORKBENCH }); return; }
      if (P.hi && P.hi.ok) await ask('open', { id }); const t = await chrome.tabs.update(P.wb.tabId, { active: true }); await chrome.windows.update(t.windowId, { focused: true });
    },
    douyin: () => chrome.tabs.create({ url: HOME }), practice: () => chrome.tabs.create({ url: chrome.runtime.getURL('practice.html') }),
    async use(id) { await ask('use', { env: id }); await sync(); }, async agree() { await ask('agree', { acc: acc().acc }); await sync(); },
    async title() { mine().title = (await picked('作品标题')).replace(/\s+/g, ' ').slice(0, 200); keep(); P.titleOk = true; const r = P.read; if (r && r.key) await onClick(r); },
    async bysel() { const t = await picked('评论文字'), r = P.read || {}; P.read = { key: r.key || '', text: t.slice(0, 1000), above: r.above || '', sure: true }; P.cur = ''; P.same = null; },
    noabove() { P.read.above = ''; }, send: () => send(), again: () => send(true),
    fill: id => fill(id), fillover: id => fill(id, { over: true }), fillhere: id => fill(id, { here: true }), sent: id => sent(id), sentsure: id => sent(id, true),
    async copy(id) { const c = P.cards[id]; await navigator.clipboard.writeText(c.draft.text); await ask('filled', { id, n: c.draft.n, copy: true }); say('已复制。发出后点“已发出”登记'); },
    save: step('save', c => ({ text: textOf(c) })), back: step('back'), skip: step('skip'), want: step('want'), redo: step('redo'), async write(id) { await step('write', () => ({ text: P.edits[id] }))(id); delete P.edits[id]; },
    own(id) { P.edits[id] = P.edits[id] || ''; }, nowrite(id) { delete P.edits[id]; },
    async drop(id) { await ask('drop', { id }); mine().ids = mine().ids.filter(x => x !== id); keep(); delete P.cards[id]; P.cur = ''; say('已从工作台删除这一条'); },
    show(id) { P.cur = id; P.read = P.same = null; }, async outline() { await navigator.clipboard.writeText((await page('outline')).text); say('已复制页面结构'); },
  };
  async function run(a, id) {
    if (P.doing) return; P.doing = a; render();
    try { await A[a](id); } catch (e) { say(e.message, true); } finally { P.doing = ''; render(); }
  }
  document.addEventListener('click', e => { const x = e.target.closest('[data-a]'); if (x && !x.disabled) run(x.dataset.a, x.dataset.id); });
  let typeT;
  function onInput(e) {
    const t = e.target; if (composing) return;
    if (t.id === 'read') P.read.text = t.value; else if (t.id === 'own') P.edits[t.dataset.id] = t.value;
    else if (t.id === 'title') { mine().title = t.value; keep(); P.titleOk = true; clearTimeout(typeT); typeT = setTimeout(render, 300); }
    else if (t.id === 'auto') { mem.auto = t.checked; keep(); }
    else if (t.id === 'draft') {
      const id = t.dataset.id, n = +t.dataset.n, k = id + ':' + n, v = t.value; P.edits[k] = v; $('#len').textContent = v.length; clearTimeout(typeT);
      typeT = setTimeout(async () => { const l = await ask('check', { id, n, text: v }).catch(() => null); if (l && P.edits[k] === v) { P.chk[k] = l; render(); } }, 350);
    }
  }
  document.addEventListener('input', onInput);
  document.addEventListener('change', e => { if (e.target.id === 'acc') { mine().acc = e.target.value; keep(); render(); } });
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', e => { composing = false; onInput(e); if (pend) { pend = false; render(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'draft') { const x = $('[data-a=fill]'); if (x) x.click(); } });
  window.addEventListener('focus', () => { findWb(); if (!P.page) toActive(); sync(); });

  (async () => {
    render(); P.win = (await chrome.windows.getCurrent()).id;
    await toActive(); await findWb(); render();
  })();
})();
