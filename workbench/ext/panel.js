// 侧栏。一头连着评论页，一头连着工作台网页，在中间传话和显示。自己不存评论，也不调用 AI。
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const h = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const HOME = 'https://creator.douyin.com/', PAGE = { douyin: '抖音评论页', practice: '练习页' };
  // 每一步叫什么、归在哪一组
  const STAGE = {
    ready: ['待发送', 'warn', 'todo'], review: ['待看', '', 'todo'], error: ['没写成', 'hot', 'todo'], idle: ['待拟答', '', 'todo'], check: ['待核验', 'warn', 'todo'], source: ['来源待核', 'warn', 'todo'],
    crisis: ['紧急', 'hot', 'hand'], human: ['待定', 'warn', 'hand'], noreply: ['不用回', '', 'skip'], sent: ['已发出', 'ok', 'done'], done: ['已处理', 'ok', 'done'], busy: ['处理中', '', 'busy'], lost: ['已移除', '', ''],
  };
  const TABS = { todo: '待看', hand: '待定', skip: '不用回', done: '已完成' }, ORDER = Object.keys(STAGE);
  // 只记账号和作品标题，按项目分开。评论每次都向工作台要
  let mem = {}; try { mem = JSON.parse(localStorage.getItem('panel')) || {}; } catch (e) { /* 读不到就从头来 */ }
  const keep = () => localStorage.setItem('panel', JSON.stringify(mem));
  const P = { wb: null, page: null, win: 0, hi: null, env: '', read: null, same: null, cur: '', cards: {}, board: [], tab: 'todo', keys: {}, edits: {}, whole: {}, chk: {}, notes: {}, next: {}, pace: { k: '', at: 0 }, doing: '', titleOk: true, sure: '', heads: [], report: null, naming: false, aim: null };
  const mine = () => { const k = 'p:' + P.env; return mem[k] || (mem[k] = { acc: '', title: '' }); };
  const title = () => mine().title.replace(/\s+/g, ' ').trim();
  const acc = () => { const l = (P.hi && P.hi.accs) || []; return l.find(x => x.acc === mine().acc) || l.find(x => !x.paused) || l[0]; };
  const ready = () => { const a = P.hi && P.hi.ok && acc(); return !!a && a.agreed && !a.paused; };
  const bare = t => String(t || '').replace(/^【[^】]*】/, '');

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
    if (P.page) P.page.p.disconnect(); P.page = l; P.keys = {}; P.read = P.report = null; P.heads = []; sync();
  }
  chrome.tabs.onActivated.addListener(i => { if (i.windowId === P.win) toPage(i.tabId); });
  chrome.runtime.onMessage.addListener((m, s) => {
    if (!s.tab) return; if (m.here === 'wb' && !P.wb) dial(s.tab.id, 'wb').then(useWb);
    if (m.here === 'page' && s.tab.windowId === P.win && (s.tab.active || !P.page)) toPage(s.tab.id);
  });

  // ---- 取最新状态 ----
  let syncing = false, more = false, pollT = 0, drawn = '';
  const snap = () => JSON.stringify([P.hi, P.cards[P.cur], P.board, P.heads, !!P.wb, P.page && P.page.tabId]);
  async function sync() {
    if (syncing) { more = true; return; } syncing = true;
    try { do { more = false; await pull(); if (more) await new Promise(r => setTimeout(r, 150)); } while (more); } finally { syncing = false; }
  }
  async function pull() {
    clearTimeout(pollT);
    const hi = P.wb ? await ask('hello', { site: P.page ? P.page.hi : '' }, 5000).catch(() => ({ wait: true, why: '工作台还没有回应' })) : null;
    if (hi && hi.env != null && hi.env !== P.env) { P.env = hi.env; P.cards = {}; P.board = []; P.cur = ''; P.read = P.same = P.report = null; P.notes = {}; P.next = {}; P.naming = false; P.aim = null; }
    P.hi = hi;
    if (hi && hi.ok) {
      P.board = title() ? await ask('board', { acc: acc().acc, title: title() }).catch(() => P.board) : [];
      if (P.cur) for (const c of await ask('view', { ids: [P.cur] }).catch(() => [])) put(c);
      if (P.page && (!title() || !P.titleOk || P.naming)) P.heads = (await page('heads').catch(() => ({ list: [] }))).list || [];
    }
    const busy = !!hi && hi.doing > 0, k = busy ? [hi.doing, hi.sorting, hi.writing].join() : ''; if (k !== P.pace.k) P.pace = { k, at: Date.now() };
    if ((hi && (hi.wait || hi.aiWait)) || busy) pollT = setTimeout(sync, busy ? 5000 : 1500);
    if (busy || snap() !== drawn) render();
  }
  function put(c) { P.cards[c.id] = c; const i = P.board.findIndex(r => r.id === c.id); if (i >= 0 && P.board[i].stage !== c.stage) P.board[i] = Object.assign({}, P.board[i], { stage: c.stage }); }
  function show(c, key) { put(c); P.cur = c.id; if (key) P.keys[c.id] = key; const g = STAGE[c.stage][2]; if (TABS[g]) P.tab = g; }
  // 一组里的评论，要先办的在前，同一类的排在一起
  const main = r => ['待定', '询问产品与服务', '询问主理人', '讨论内容', '肯定鼓励'].find(k => r.kinds.includes(k)) || '还没归类';
  function rows(tab) {
    const l = P.board.filter(r => STAGE[r.stage][2] === tab), kinds = [...new Set(l.map(main))], at = r => ORDER.indexOf(r.stage);
    return tab === 'done' ? l : l.map((r, i) => [r, i]).sort(([a, i], [b, j]) => (at(a) !== at(b) && (at(a) === 0 || at(b) === 0 || at(a) > 1 || at(b) > 1) ? at(a) - at(b) : kinds.indexOf(main(a)) - kinds.indexOf(main(b)) || i - j)).map(([r]) => r);
  }
  // 这一条办完以后，接着看同一组里的下一条。待定的填入以后会换到别的组，所以填入前先记下
  function after(id) { const l = rows(P.tab).map(r => r.id), i = l.indexOf(id); return i < 0 ? '' : l[i + 1] || l[i - 1] || ''; }
  const setNext = id => { P.next[id] = still(P.next[id]) || { id: after(id), tab: P.tab }; };
  const still = k => k && P.board.some(r => r.id === k.id && STAGE[r.stage][2] === k.tab) ? k : null;
  const upNext = id => still(P.next[id]) || { id: after(id), tab: P.tab };
  async function go(id, tab) { P.cur = id; P.read = P.same = null; if (tab) P.tab = tab; if (id) for (const c of await ask('view', { ids: [id] })) put(c); }

  // ---- 评论页传来的事 ----
  async function onClick(c) {
    P.read = c; P.same = null; P.cur = ''; P.titleOk = true;
    Object.keys(P.notes).forEach(k => { if (P.notes[k].k === 'ok') delete P.notes[k]; }); // 换了一条，上一条的回复框多半已经收起
    render(); scrollTo(0, 0);
    if (c.none || !title()) { sync(); return; }
    await onPage().catch(() => { P.titleOk = true; });
    const f = ready() && P.read === c ? await ask('find', { acc: acc().acc, title: title(), text: c.text, mark: c.mark }).catch(() => null) : null;
    if (P.read !== c) return; // 已经点了别的
    if (f) { show(f, c.key); P.same = f.mark && f.mark === c.mark ? null : { id: f.id, r: c }; P.read = null; } else if (mem.auto && ready() && c.sure && P.titleOk) return run('send');
    render();
  }
  async function onSent({ key, text }) {
    const id = Object.keys(P.keys).find(i => P.keys[i] === key); if (!id) return;
    if (!P.cards[id]) await ask('view', { ids: [id] }).then(l => l.forEach(put), () => {}); const c = P.cards[id]; if (!c || c.stage !== 'ready') return;
    const next = upNext(id);
    try {
      put(await ask('sent', { id, n: c.draft.n, posted: text })); delete P.notes[id]; delete P.next[id];
      if (P.cur === id && next.id) { await go(next.id, next.tab); say('评论下面已经看到这条回复，登记为已发出。这是下一条'); } else say('评论下面已经看到这条回复，登记为已发出');
    } catch (e) { note(id, 'warn', '评论下面已经看到这条回复，但没有登记上：' + e.message); }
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
    if (!P.wb) return need('先打开工作台', '归类、拟答、审核和记录都在工作台里。在这个浏览器里打开工作台网页，并一直开着。已经打开的，刷新那个网页一次。', b('wb', '打开工作台', 'go'));
    if (!hi || hi.wait) return need(hi ? hi.why : '正在连接工作台', '');
    if (!hi.ok) return need(hi.why, '', (hi.use || []).map(u => b('use', `切换到“${u.name}”`, 'go', u.id)).join('') + b('wb', '去工作台'));
    const a = acc();
    if (!P.page) return need('再打开抖音的评论页', '登录抖音创作者中心，在“互动管理”里打开评论页。已经打开的，切到那个标签页。刚装好扩展时，要先刷新一次。', b('douyin', '打开抖音创作者中心', 'go') + b('practice', '先用练习页试')) + (title() ? list() : '');
    if (a.paused || !a.agreed) return head(hi, a) + (a.paused ? box('hot', `${a.acc} 已暂停，恢复后才能继续。`) : consent(a));
    return head(hi, a) + work(a) + engine(hi) + reader() + progress(hi) + current() + list() + foot();
  }
  const head = (hi, a) => `<section class="set"><div class="row"><b class="grow">${h(hi.project)}</b><span class="small">今天已回复 ${a.today} 条</span>${b('wb', '去工作台', 'link')}</div>
      ${hi.accs.length > 1 ? `<label>账号<select id="acc">${hi.accs.map(x => `<option${x === a ? ' selected' : ''}>${h(x.acc)}</option>`).join('')}</select></label>` : `<p class="small">账号：${h(a.acc)}</p>`}</section>`;
  // 评论属于哪个作品。写好以后收成一行
  function work(a) {
    const t = title(), off = !!t && !P.titleOk, guess = P.heads.filter(x => x !== t).slice(0, 4);
    if (t && !P.naming && !off) return `<div class="row work"><p class="grow">作品：<b>${h(t)}</b></p>${b('naming', '换一个', 'link')}</div>`;
    return `<section class="work">${off ? box('warn', '页面上没看到下面这个标题，是不是换了作品？') : ''}<div><label for="title">作品标题，AI 靠它找对应的内容</label><input id="title" list="works" value="${h(mine().title)}" placeholder="正在看哪个作品的评论"><datalist id="works">${[...new Set([...a.works, ...P.heads])].map(w => `<option value="${h(w)}">`).join('')}</datalist></div>
      ${guess.length ? `<div class="guess"><p class="small">页面上像标题的文字，点一下就填上：</p>${guess.map(x => b('guess', x, '', x)).join('')}</div>` : ''}
      <div class="row">${t ? b('named', off ? '标题没错' : '好了', 'go') : ''}${b('title', '用页面上选中的文字', 'link')}</div></section>`;
  }
  const consent = a => `<section class="now"><h2>第一次在这个账号上使用</h2><p>抖音的用户协议不允许用工具接入，社区公约不允许用脚本批量收集信息。这个扩展只在你点的时候读页面上已经显示的评论，也不会自己发送，但账号仍有被限制的可能。</p><p>${h(a.acc)} 的注册人要知道并且同意，建议先用小号试。</p><div class="row">${b('agree', '账号注册人知道并同意', 'go')}</div></section>`;
  const engine = hi => hi.ai ? '' : hi.aiWait ? box('', '正在连接这台电脑上的 Agy…') : box('warn', `AI 现在用不了：${hi.aiWhy}。评论照样可以读入，由人来回。`, `<div class="row">${b('aicheck', '重新检查')}${b('config', '去工作台设置')}</div>`);
  function reader() {
    const r = P.report, n = P.doing === 'scan', x = [];
    if (r) {
      x.push(r.total ? `页面上还没回过的评论有 ${r.total} 条，新读入 ${r.added} 条${r.same ? `，${r.same} 条以前读过` : ''}。` : '页面上没有读到还没回过的评论。往下翻，让评论显示出来，再点一次。');
      if (r.more) x.push('还没读完，再点一次接着读。'); if (r.done + r.own) x.push(`主理人回过的和自己写的 ${r.done + r.own} 条，没有读。`); if (r.cut) x.push(`${r.cut} 条没有完全展开，先点“展开”，再读一次。`);
      if (r.unsure) x.push(`${r.unsure} 条没认准，点它的“回复”可以单独读。`); if (r.bad) x.push(`${r.bad} 条不能录入。`); if (r.lost) x.push(`${r.lost} 条没有保存上，再点一次。`);
    }
    return `<section class="reader">${b('scan', n ? '正在读入' : '读入页面上的评论', 'go', '', !title())}${r ? `<p class="small">${x.map(h).join('')}</p>` : `<p class="small">${title() ? `只读${PAGE[P.page.hi]}上已经显示的，要更多就先往下翻。也可以只点某一条的“回复”。` : '先填作品标题。'}</p>`}</section>`;
  }
  // 好一阵没有进展，说一声在等什么
  const slow = hi => Date.now() - P.pace.at < 90000 ? '' : `<p class="small">等得有点久。${hi.aiName === 'Agy' ? '谷歌那边忙的时候，Agy 会自己重试，最多等 5 分钟。' : '去工作台看看，是不是在等你允许使用 AI。'}</p>`;
  const progress = hi => hi.doing ? `<div class="row small busy"><p class="grow">AI ${[hi.sorting && `正在归类 ${hi.sorting} 条`, hi.writing && `正在写回复 ${hi.writing} 条`, hi.doing - hi.sorting - hi.writing && `还有 ${hi.doing - hi.sorting - hi.writing} 条排队`].filter(Boolean).join('，')}</p>${b('halt', '停下', 'link')}</div>${slow(hi)}` : '';
  function current() {
    const r = P.read, c = P.cards[P.cur];
    if (r) return r.none ? `<section class="now">${box('warn', '点到了“回复”，但没认出评论文字。在页面上选中这条评论的文字，再点下面的按钮。', b('bysel', '用选中的文字'))}</section>` : reading(r);
    return c ? card(c) : '';
  }
  const over = (t, r) => t ? `<div class="small pre">上文：\n${h(t)}${r ? ' ' + b('noabove', '不带上文', 'link') : ''}</div>` : '';
  const reading = r => `<section class="now">${over(r.above, true)}<div><label for="read">读到的评论，有错可以直接改</label><textarea id="read">${h(r.text)}</textarea></div>
    ${r.cut ? box('warn', '这条评论没有完全展开。先在页面上点“展开”，再点一次“回复”。') : r.sure ? '' : box('warn', '不确定读到的是不是评论，请对照页面看一眼。')}
    <div class="row">${b('send', P.doing === 'send' ? '正在交给工作台' : P.hi.ai ? '让 AI 拟答' : '读入，自己写', 'go', '', !title())}${b('bysel', '改用选中的文字')}</div>
    <label class="ck"><input type="checkbox" id="auto"${mem.auto ? ' checked' : ''}><span>以后点“回复”就直接拟答</span></label></section>`;

  // AI 对这个人的预判：想得到什么，可能为什么这样说。猜错了可以改
  function hunch(c) {
    const g = c.aim, e = P.aim && P.aim.id === c.id ? P.aim : null; if (!g) return '';
    if (!e) return `<div class="aim"><div class="row"><span class="small">${g.by ? `预判意图（${h(g.by)}改过）` : 'AI 预判意图'}</span><b>${h(g.label)}</b>${c.can.edit && P.hi.aims ? b('aim', '改', 'link', c.id) : ''}</div>${g.why ? `<p class="small">动机：${h(g.why)}</p>` : ''}</div>`;
    return `<div class="aim"><label>意图，对方想得到什么<select id="aim-k">${P.hi.aims.map(([k, t]) => `<option value="${h(k)}"${k === e.k ? ' selected' : ''}>${h(t)}</option>`).join('')}</select></label><label>动机，可能为什么这样说（选填）<input id="aim-why" maxlength="120" value="${h(e.why)}"></label><div class="row">${b('aimok', '保存', 'go', c.id)}${b('aimno', '取消', '', c.id)}</div></div>`;
  }
  const handText = c => P.edits[c.id] != null ? P.edits[c.id] : c.stage === 'human' && c.draft ? bare(c.draft.text) : '';
  function card(c) {
    if (c.stage === 'lost') return `<section class="now"><p>这条已经不在工作台里。</p><div class="row">${b('close', '收起')}</div></section>`;
    const id = c.id, d = c.draft, s = c.stage, n = P.notes[id], wb = t => b('wb', t || '去工作台处理', '', id), o = c.can, filling = ['fill', 'fillover', 'fillhere', 'fillleave'].includes(P.doing);
    const tasks = c.tasks.length ? `<p class="small">另有一部分要由人来回：${c.tasks.map(t => `${h(t.why)}（交给${h(t.role)}）`).join('；')}</p>` : '';
    // 真人写的回复。有审核权限的，写好直接填；没有的，保存后送审
    const hand = () => { const v = handText(c), l = P.chk[id] || []; return `<div><label for="hand">你来写，开头会自动加上【${h(c.staff)}】</label><textarea id="hand" data-id="${h(id)}">${h(v)}</textarea></div><ul class="chk" id="chk">${v.trim() && l.length ? checks(l) : ''}</ul>`; };
    const handOk = () => handText(c).trim() && !(P.chk[id] || []).some(y => y.block), own = P.edits[id] != null && ['error', 'idle', 'noreply'].includes(s);
    let x = '', next = '';
    if (own) x = `${hand()}<div class="row">${b('fill', filling ? '正在填入' : o.review ? '填入回复框' : '保存，送去审核', 'go', id, !handOk())}${b('nowrite', '取消', '', id)}</div>`;
    else if (s === 'busy') x = `<p>AI ${h(c.busy)}…</p>`;
    else if (s === 'review') {
      const k = id + ':' + d.n, v = P.edits[k] != null ? P.edits[k] : d.text, l = P.chk[k] || d.checks, dirty = v !== d.text;
      x = `${c.err ? box('warn', `没有重新写成，下面还是原来的。${c.err}`) : ''}${d.state === '退回' && d.why ? `<p class="small">退回原因：${h(d.why)}</p>` : ''}<div><label for="draft">${h(d.label)}的回复，第 ${d.n} 版，<span id="len">${v.length}</span> 字</label><textarea id="draft" data-id="${h(id)}" data-n="${d.n}"${o.edit ? '' : ' readonly'}>${h(v)}</textarea></div>
        <ul class="chk" id="chk">${checks(l)}</ul>${tasks}${c.tasks.length && o.hand && o.review ? `<label class="ck"><input type="checkbox" id="whole" data-id="${h(id)}"${P.whole[id] ? ' checked' : ''}><span>上面的回复已经把这部分也答了</span></label>` : ''}${d.notes.length ? `<p class="small">AI 的提醒：${d.notes.map(h).join('；')}</p>` : ''}
        ${d.cites.length ? `<details id="src"><summary>依据 ${d.cites.length} 处</summary>${d.cites.map(y => `<p class="small">${h(y.where)}${y.quote ? `：“${h(y.quote)}”` : ''}</p>`).join('')}</details>` : ''}
        ${o.review ? `<div class="row">${b('fill', filling ? '正在填入' : '批准并填入', 'go', id, l.some(y => y.block))}${o.ai ? b('redo', '重新拟答', '', id) : ''}${b('skip', '不用回', '', id)}</div>`
          : `<div class="row">${dirty ? b('save', '保存，送去审核', 'go', id) : ''}${o.ai ? b('redo', '重新拟答', '', id) : ''}</div>${dirty ? '' : '<p class="small">你没有审核权限。等审核的人在工作台批准后，回到这里填入。</p>'}`}`;
    } else if (s === 'ready') {
      const done = n && n.k === 'ok';
      x = `<p class="reply">${h(d.text)}</p>${d.failed ? '<p class="small">上次登记为没有发出去，可以再发。</p>' : ''}${tasks}`;
      next = `<div class="row">${b('fill', filling ? '正在填入' : done ? '再填一次' : '填入回复框', done ? '' : 'go', id, !o.copy)}${b('sent', '已发出', '', id, !o.ext)}${b('copy', '复制', '', id, !o.copy)}</div>${o.review ? `<div class="row">${b('back', '改一下', 'link', id)}</div>` : ''}`;
    } else if (s === 'sent') x = `<p class="reply">${h(c.posted)}</p>${tasks}`;
    else if (s === 'crisis') x = box('hot', '这条评论涉及紧迫危机，不用 AI 回复。请马上交给有权限的真人处理。', wb('去工作台'));
    else if (s === 'human') {
      const who = c.tasks.map(t => t.owner).filter(Boolean);
      x = `<p>${c.unsure ? 'AI 归纳不了这条，请你来回。' : '这条要由人来回。'}</p><p class="small">原因：${h(c.tasks.map(t => t.why).join('；'))}</p>`
        + (o.hand ? `${hand()}<div class="row">${b('fill', filling ? '正在填入' : o.review ? '填入回复框' : '保存，送去审核', 'go', id, !handOk())}${b('skip', '不用回', '', id, !o.review)}</div>` : `<p class="small">${who.length ? `已经由${h(who.join('、'))}认领。` : '你没有处理这一条的权限，请经办的人来回。'}</p><div class="row">${wb()}</div>`);
    } else if (s === 'noreply') x = `<p>AI 建议不用回复。</p><div class="row">${b('skip', '不用回', 'go', id, !o.review)}${o.ai ? b('want', '还是要回', '', id) : ''}${b('own', '自己写', '', id, !o.edit)}</div>`;
    else if (s === 'error') x = `${box('warn', c.err)}<div class="row">${o.ai ? b('redo', '重试', 'go', id) : ''}${b('own', '自己写', '', id, !o.edit)}</div>`;
    else if (s === 'idle') x = `<p>还没有回复。</p><div class="row">${o.ai ? b('redo', '让 AI 拟答', 'go', id) : ''}${b('own', '自己写', o.ai ? '' : 'go', id, !o.edit)}</div>`;
    else if (s === 'check') x = `<p>已经登记过发布结果，还没核验。</p><div class="row">${wb('去工作台核验')}</div>`;
    else if (s === 'source') x = `<p>这条以前录入过，来源还没核对：${h(c.note)}</p><div class="row">${wb()}</div>`;
    else x = `<p>已经处理完。${h(c.note)}</p>`;
    const tip = n ? box(n.k, n.t, n.acts.map(([a, t]) => b(a, t, '', id)).join('')) : '', nx = after(id);
    return `<section class="now" id="now"><div class="row">${mark(s)}${(c.kinds || []).filter(k => k !== STAGE[s][0]).map(k => `<span class="tag">${h(k)}</span>`).join('')}<span class="grow"></span>${nx && nx !== id ? b('show', '下一条', 'link', nx) : ''}${b('close', '收起', 'link')}</div>${c.title && c.title !== title() ? `<p class="small">作品：${h(c.title)}</p>` : ''}${over(c.above)}<p class="orig">${h(c.text)}</p>${hunch(c)}
      ${P.same && P.same.id === id ? box('', '这个作品下已经有同样文字的评论，就是下面这条。如果是另一个人写的，另算一条。', b('again', '另算一条')) : ''}
      ${x}${tip}${next}${o && o.drop && s !== 'busy' ? `<div class="row">${b('drop', '读错了，删掉这条', 'link', id)}</div>` : ''}</section>`;
  }
  // 这个作品的评论，按要做的事分四组，组里按 AI 归的类排
  function list() {
    if (!P.board.length) return '';
    const n = t => P.board.filter(r => STAGE[r.stage][2] === t).length, l = rows(P.tab), left = l.filter(r => ['error', 'idle'].includes(r.stage)), why = left.find(r => r.why); let kind = '';
    const top = P.tab === 'skip' && l.length ? `<div class="row">${b('skipall', `看过了，这 ${l.length} 条都不用回`)}</div>` : P.tab === 'todo' && left.length && P.hi.ai ? box('', `${left.length} 条还没有 AI 的回复${why ? `：${why.why}` : '。'}`, `<div class="row">${b('redoall', `让 AI 处理这 ${left.length} 条`)}${why ? b('config', 'AI 设置', 'link') : ''}</div>`) : '';
    const none = { todo: P.hi.doing ? 'AI 正在处理，写好的会出现在这里。' : '没有等着看的回复。', hand: '没有待定的评论。AI 归纳不了的、要由人决定的会放在这里。', skip: '没有建议不回复的评论。', done: '还没有处理完的评论。' };
    return `<section class="list"><div class="tabs" role="group" aria-label="分组">${Object.entries(TABS).map(([k, t]) => `<button type="button" data-a="tab" data-id="${k}" aria-pressed="${P.tab === k}"${k === 'hand' && n(k) ? ' class="warn"' : ''}>${t} ${n(k)}</button>`).join('')}</div>${top}
      ${l.map(r => { const k = main(r), t = P.tab !== 'done' && k !== kind ? `<h3>${h(k)}</h3>` : ''; kind = k; return `${t}<button type="button" class="one" data-a="show" data-id="${h(r.id)}"${r.id === P.cur && !P.read ? ' aria-current="true"' : ''}><span class="t">${['review', 'human', 'noreply', 'done'].includes(r.stage) ? '' : mark(r.stage) + ' '}${h(r.text)}</span>${r.aim || r.why || r.reply ? `<span class="s">${r.aim ? `<b>${h(r.aim)}</b> ` : ''}${h(r.why || r.reply)}</span>` : ''}</button>`; }).join('') || `<p class="small">${none[P.tab]}</p>`}</section>`;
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
  const reveal = () => { const e = $('#now'); if (e) scrollTo(0, Math.max(0, e.getBoundingClientRect().top + scrollY - 12)); };

  // ---- 操作 ----
  const textOf = c => { const k = c.id + ':' + c.draft.n; return P.edits[k] != null ? P.edits[k] : c.draft.text; };
  const picked = async what => { const t = (await page('pick')).text.trim(); if (!t) throw new Error(`先在页面上选中${what}，再点这个按钮`); return t; };
  const setTitle = t => { mine().title = t.replace(/\s+/g, ' ').slice(0, 200); keep(); P.titleOk = true; P.naming = false; P.report = null; P.cur = ''; };
  // 标题还在不在页面上。换了作品却没改标题，评论会记到别的作品下面。人说过“标题没错”的，等页面上的标题变了再问
  const looks = async () => title() + '\n' + ((await page('heads')).list || []).join('\n');
  async function onPage() { P.titleOk = !!(await page('has', { text: title() })).yes || (!!P.sure && P.sure === await looks()); return P.titleOk; }
  async function scan() {
    if (!title()) throw new Error('先填作品标题'); if (!await onPage()) { await sync(); throw new Error('先确认作品标题，再读入'); }
    const a = acc().acc, sum = { total: 0, added: 0, same: 0, bad: 0, lost: 0, done: 0, own: 0, cut: 0, unsure: 0, more: false }; let from = 0;
    do {
      const r = await page('scan', { who: a.split('/').slice(1).join('/'), from }); Object.assign(sum, { total: r.total, done: r.done, own: r.own, cut: r.cut, unsure: r.unsure, more: r.next > 0 }); if (!r.rows.length) break;
      const x = await ask('addMany', { acc: a, title: title(), rows: r.rows }, 120000); for (const k of ['added', 'same', 'bad', 'lost']) sum[k] += x[k];
      for (const [id, key] of Object.entries(x.keys)) P.keys[id] = key; from = r.next;
    } while (from && !sum.added); // 前面的都读过，就接着往后
    P.report = sum; P.read = P.same = null; if (sum.added) P.tab = 'todo'; await sync();
  }
  async function send(again) {
    const r = again ? P.same.r : P.read; if (!r) return;
    const x = await ask('add', { acc: acc().acc, title: title(), text: r.text, above: r.above, time: r.time, mark: r.mark, again: !!again });
    show(x.card, r.key); P.same = x.same ? { id: x.card.id, r } : null; P.read = null;
  }
  async function fill(id, o = {}) {
    const c = P.cards[id], byHand = c.stage === 'human' || P.edits[id] != null, next = after(id); setNext(id);
    const r = byHand ? await ask('answer', { id, text: handText(c) }) : await ask('approve', { id, n: c.draft.n, text: textOf(c), whole: !!P.whole[id] });
    delete P.edits[id]; delete P.edits[id + ':' + r.n]; delete P.chk[id]; delete P.notes[id]; delete P.whole[id]; put(r.card);
    if (byHand && !r.pass) { say('已保存，等有审核权限的人批准'); if (next) await go(next); return; }
    P.tab = 'todo'; render();
    if (!r.card.can.copy) { note(id, 'warn', '已批准。你没有复制和填入的权限，请经办的人来发。'); return; }
    let f; try { chrome.tabs.update(P.page.tabId, { active: true }).catch(() => {}); f = await page('fill', Object.assign({ key: P.keys[id], want: { text: c.text, mark: c.mark }, text: r.text }, o)); } catch (e) { note(id, 'warn', '已批准，还没填入：' + e.message); return; }
    if (f.key) P.keys[id] = f.key;
    if (f.ok) { note(id, 'ok', '已填入回复框。看一遍，再点页面上的“发送”。' + (f.follow ? '发出后这里会自动登记。' : '发出后点下面的“已发出”登记。')); ask('filled', { id, n: r.n }).catch(() => {}); return; }
    if (f.other) return note(id, 'warn', `页面上另一个回复框里，还有没发出去的字：“${f.other}”。打开这一条，那些字可能会丢。`, [['fillleave', '仍然打开这一条']]);
    if (f.has) return note(id, 'warn', `回复框里已经有字：“${f.has}”。没有改动它。`, [['fillover', '换成这一版']]);
    if (f.cut) return note(id, 'warn', `回复框只放得下 ${f.cut} 个字，后面的被截掉了。点“改一下”缩短，再填一次。`);
    // 填不进去时，总有手动粘贴这条路
    const copied = await navigator.clipboard.writeText(r.text).then(() => true, () => false);
    if (f.need === 'paste') return note(id, 'warn', '这个回复框不接受自动填入。' + (copied ? '文字已经复制，请点进回复框，清空后粘贴。' : '请点“复制”，再点进回复框，清空后粘贴。'));
    const how = { show: '页面上没看到这条评论。翻到它显示出来，再点“填入回复框”。', spot: '先在页面上点一下回复框，让光标停在里面，再点下面的按钮。' }[f.need] || '没能打开这条评论的回复框。在页面上点它的“回复”，等回复框打开，再点“填入回复框”。';
    note(id, 'warn', how + (copied ? '文字也已经复制，可以自己粘贴。' : ''), [['fillhere', '填到光标所在的框里']]);
  }
  async function sent(id, sure) {
    const c = P.cards[id], next = upNext(id), s = P.page && P.keys[id] ? await page('state', { key: P.keys[id] }).catch(() => ({})) : {};
    if (s.box && !sure) { note(id, 'warn', '回复框里还有字，看起来还没点“发送”。', [['sentsure', '确实已经发出']]); return; }
    put(await ask('sent', { id, n: c.draft.n, posted: s.last || c.draft.text })); delete P.notes[id]; delete P.next[id]; if (next.id) await go(next.id, next.tab); say('已登记为发出');
  }
  const step = (op, more) => async id => { const c = P.cards[id], r = await ask(op, Object.assign({ id, n: c.draft ? c.draft.n : 0 }, more ? more(c) : {})); delete P.notes[id]; if (r && r.id) put(r); await sync(); };
  const ids = f => rows(P.tab).filter(f || (() => true)).map(r => r.id);
  const A = {
    async wb(id) {
      if (!P.wb) { chrome.tabs.create({ url: WORKBENCH }); return; }
      if (P.hi && P.hi.ok) await ask('open', { id }); const t = await chrome.tabs.update(P.wb.tabId, { active: true }); await chrome.windows.update(t.windowId, { focused: true });
    },
    async config() { await ask('open', { view: 'config' }); const t = await chrome.tabs.update(P.wb.tabId, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); },
    douyin: () => chrome.tabs.create({ url: HOME }), practice: () => chrome.tabs.create({ url: chrome.runtime.getURL('practice.html') }),
    async use(id) { await ask('use', { env: id }); await sync(); }, async agree() { await ask('agree', { acc: acc().acc }); await sync(); }, async aicheck() { await ask('aicheck', {}, 120000); await sync(); }, async halt() { await ask('halt'); await sync(); },
    async title() { setTitle(await picked('作品标题')); const r = P.read; await (r && r.key ? onClick(r) : sync()); }, async guess(t) { setTitle(t); const r = P.read; await (r && r.key ? onClick(r) : sync()); },
    async naming() { P.naming = true; await sync(); render(); const e = $('#title'); if (e) { e.focus(); e.select(); } }, async named() { if (!P.titleOk) P.sure = await looks(); P.naming = false; P.titleOk = true; await sync(); },
    scan: () => scan(), async bysel() { const t = await picked('评论文字'), r = P.read || {}; P.read = { key: r.key || '', text: t.slice(0, 1000), above: r.above || '', sure: true }; P.cur = ''; P.same = null; },
    noabove() { P.read.above = ''; }, send: () => send(), again: () => send(true),
    fill: id => fill(id), fillover: id => fill(id, { over: true }), fillhere: id => fill(id, { here: true }), fillleave: id => fill(id, { leave: true }), sent: id => sent(id), sentsure: id => sent(id, true),
    async copy(id) { const c = P.cards[id]; await navigator.clipboard.writeText(c.draft.text); await ask('filled', { id, n: c.draft.n, copy: true }); say('已复制。发出后点“已发出”登记'); },
    save: step('save', c => ({ text: textOf(c) })), back: step('back'), want: step('want'), redo: step('redo'),
    async skip(id) { const next = after(id); put(await ask('skip', { id })); delete P.notes[id]; delete P.edits[id]; if (next) await go(next); await sync(); say('登记为不用回'); },
    async skipall() { const r = await ask('skipAll', { ids: ids() }, 120000); P.cur = ''; await sync(); say(`${r.n} 条登记为不用回`); }, async redoall() { await ask('again', { ids: ids(r => ['error', 'idle'].includes(r.stage)) }); await sync(); },
    own(id) { P.edits[id] = P.edits[id] || ''; }, nowrite(id) { delete P.edits[id]; },
    aim(id) { const g = P.cards[id].aim; P.aim = { id, k: g.k, why: g.why }; }, aimno() { P.aim = null; },
    async aimok(id) { const c = await ask('aim', P.aim); put(c); P.aim = null; await sync(); if (c.stage === 'review' && c.can.ai) note(id, '', '预判改好了。点“重新拟答”，会按新的预判来写。'); else say('预判改好了'); },
    async drop(id) { const next = after(id); await ask('drop', { id }); delete P.cards[id]; await go(next); await sync(); say('已从工作台删除这一条'); },
    tab(t) { P.tab = t; }, async show(id) { await go(id); render(); reveal(); }, close() { P.cur = ''; P.read = P.same = null; }, async outline() { await navigator.clipboard.writeText((await page('outline')).text); say('已复制页面结构'); },
  };
  async function run(a, id) {
    if (P.doing) return; P.doing = a; render();
    try { await A[a](id); } catch (e) { say(e.message, true); } finally { P.doing = ''; render(); }
  }
  document.addEventListener('click', e => { const x = e.target.closest('[data-a]'); if (x && !x.disabled) run(x.dataset.a, x.dataset.id); });
  let typeT;
  function onInput(e) {
    const t = e.target; if (composing) return;
    if (t.id === 'read') P.read.text = t.value; else if (P.aim && t.id === 'aim-k') P.aim.k = t.value; else if (P.aim && t.id === 'aim-why') P.aim.why = t.value;
    else if (t.id === 'title') { mine().title = t.value; keep(); P.titleOk = P.naming = true; P.report = null; P.cur = ''; clearTimeout(typeT); typeT = setTimeout(sync, 300); }
    else if (t.id === 'auto') { mem.auto = t.checked; keep(); } else if (t.id === 'whole') P.whole[t.dataset.id] = t.checked;
    else if (t.id === 'hand') {
      const id = t.dataset.id, v = t.value, had = !!handText(P.cards[id]).trim(); P.edits[id] = v; clearTimeout(typeT); if (had !== !!v.trim()) { delete P.chk[id]; render(); }
      typeT = setTimeout(async () => { const l = await ask('trial', { id, text: v }).catch(() => null); if (l && P.edits[id] === v) { P.chk[id] = l; render(); } }, 350);
    } else if (t.id === 'draft') {
      const id = t.dataset.id, n = +t.dataset.n, k = id + ':' + n, v = t.value; P.edits[k] = v; $('#len').textContent = v.length; clearTimeout(typeT);
      typeT = setTimeout(async () => { const l = await ask('check', { id, n, text: v }).catch(() => null); if (l && P.edits[k] === v) { P.chk[k] = l; render(); } }, 350);
    }
  }
  document.addEventListener('input', onInput);
  document.addEventListener('change', e => { if (e.target.id === 'acc') { mine().acc = e.target.value; keep(); P.cur = ''; P.report = null; sync(); render(); } if (e.target.id === 'title' && title() && P.naming) { P.naming = false; sync(); } });
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', e => { composing = false; onInput(e); if (pend) { pend = false; render(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ['draft', 'hand'].includes(e.target.id)) { const x = $('[data-a=fill]'); if (x) x.click(); } });
  window.addEventListener('focus', () => { findWb(); if (!P.page) toActive(); sync(); });

  (async () => {
    render(); P.win = (await chrome.windows.getCurrent()).id;
    await toActive(); await findWb(); render();
  })();
})();
