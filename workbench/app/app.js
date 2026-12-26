{
  'use strict';
  const C = Core, $ = s => document.querySelector(s);
  const h = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const VIEWS = { inbox: '收件箱', todo: '人工待办', video: '视频', knowledge: '知识库', report: '复盘', aitest: 'AI 测试', config: '设置' };
  const KB_TYPES = ['简介', '产品与服务', '场次与活动', '价格', '加入方式', '作品与推荐', '内容依据', '内部资料'];
  const mem = { get(k) { try { return JSON.parse(localStorage.getItem('wb-' + k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem('wb-' + k, JSON.stringify(v)); } catch (e) { /* 存不了就算了 */ } } };

  const S = {
    env: mem.get('env') || 'demo', who: mem.get('who') || 'd-all', view: 'inbox', open: null, flt: mem.get('flt') || {}, F: {}, corQ: '',
    data: { demo: {} }, ready: {}, projects: [], projReady: false, me: null, owner: false, sample: null, user: null, store: null, fatal: '',
    busy: {}, errs: {}, queue: [], running: 0, fails: 0, test: null, max: 150,
  };
  const PAGE = 150;
  const demo = () => S.env === 'demo';
  const D = () => S.data[S.env] || (S.data[S.env] = {});
  const list = n => D()[n] || [];
  // 当前运营项目的配置。演示项目的改动存在演示数据里，其余存在 projects 下。
  const saved = () => demo() ? list('settings').find(x => x.id === 'main') : S.projects.find(p => p.id === S.env);
  const proj = () => C.project(demo() ? Object.assign({}, Demo.PROJECT, saved()) : saved());
  const now = () => demo() ? (proj().clock || Demo.NOW) : Date.now();
  const members = () => demo() ? (list('members').length ? list('members') : Demo.MEMBERS) : list('members');
  function me() {
    if (demo()) return members().find(m => m.id === S.who) || members()[0];
    return members().find(m => m.id === S.me) || null;
  }
  // 素材库按项目建索引，内容没变就不重建
  let corpus = { src: null, byId: {}, index: null };
  function cor() {
    const src = list('corpus');
    if (corpus.src !== src) { const l = [...src].sort((a, b) => a.id < b.id ? -1 : 1).flatMap(x => x.chunks || []); corpus = { src, byId: Object.fromEntries(l.map(x => [x.id, x])), index: l.length ? C.buildIndex(l) : null }; }
    return corpus;
  }
  const ctx = () => ({ user: me(), now: now(), env: S.env, project: proj(), kb: list('kb'), comments: list('comments'), corpus: cor().byId, index: cor().index });
  const holds = (m, a, acc) => C.can(m, a, acc, now(), proj());
  const can = (a, acc) => holds(me(), a, acc);
  const lab = k => proj().personas[k].label;
  const labels = staff => [...(staff ? ['staff'] : []), ...Object.keys(C.PERSONA)].map(k => [k, lab(k)]);
  const roleN = k => C.roleName(proj(), k);
  const byId = id => list('comments').find(c => c.id === id);
  const mineComments = () => C.visible(list('comments'), ctx());
  const parentOf = c => c.parent ? list('comments').find(x => x.cid === c.parent && C.acct(x) === C.acct(c) && x.work === c.work) : null;
  const accounts = () => proj().accounts;

  let noticeT;
  function say(msg, bad) { const n = $('#notice'); n.textContent = msg; n.className = bad ? 'bad' : ''; clearTimeout(noticeT); noticeT = setTimeout(() => n.textContent = '', bad ? 9000 : 4500); }
  function explain(e) {
    const m = { rate_limited: 'AI 用量暂时到上限，稍后再试', not_granted: '没有得到使用 Claude 的许可，可以先人工填写', quota_exceeded: '存储空间已满，先清除到期内容', resource_exhausted: '操作太频繁，请稍等再试', revoked: '数据连接已断开，请重新打开网页', unavailable: '暂时连不上，请稍后再试' };
    return (e && m[e.code]) || (e && e.message) || '操作没有成功';
  }
  const refused = e => { if (e && e.code === 'denied' && S.store) S.store.audit(S.env, now(), me() ? me().name : '未授权访客', '被拒绝：' + e.message, true).catch(() => {}); };
  async function run(f) {
    try { return await f(); } catch (e) {
      say(explain(e), true);
      refused(e); render(); return undefined;
    }
  }
  const audit = what => S.store.audit(S.env, now(), me().name, what);

  // 对一条留言执行一步或几步操作，几步一起保存：以屏幕上看到的版本为准。参数可以是函数，收到上一步的结果。
  async function acts(id, steps, env = S.env, quiet) {
    const seen = (S.data[env].comments || []).find(c => c.id === id);
    if (!seen) throw new Error('找不到这条留言');
    const k = ctx(), go = c => steps.reduce((x, [op, args]) => C.apply(op, x, typeof args === 'function' ? args(x) : args, k), c);
    go(seen); // 先在本地试一遍，不合规则就不去占用租约
    const next = await S.store.mutate(env, 'comments', id, seen.v, cur => { if (!cur) throw new Error('这条留言已被删除'); return go(cur); });
    delete S.errs[id]; put(env, 'comments', next, quiet); return next; // 又往前走了一步，上次没写成的原因不用再提
  }
  const act = (id, op, args, env) => acts(id, [[op, args]], env);
  function put(env, name, doc, quiet) {
    const l = S.data[env][name] || (S.data[env][name] = []), i = l.findIndex(x => x.id === doc.id);
    if (i < 0) l.push(doc); else if (l[i].v <= doc.v) l[i] = doc;
    if (!quiet) render();
  }
  // 同时做几件，不一拥而上
  const each = (l, n, f) => { const q = [...l], lane = async () => { while (q.length) await f(q.shift()); }; return Promise.all(Array.from({ length: Math.min(n, l.length) }, lane)); };

  // ---- AI 队列：先成批归类，再成批写回复 ----
  const E = Engine.create({ S, mem, render: () => render() });
  function enqueue(ids) {
    if (!E.ready() && E.agy.state !== 'wait') { say(E.why() + '。现在可以先人工处理', true); return; }
    ids.forEach(id => { if (!S.busy[id]) { S.busy[id] = '排队中'; delete S.errs[id]; S.queue.push({ id, env: S.env }); } });
    render(); pump();
  }
  // 只清掉还没交给 AI 的，已经交出去的等它答完
  function halt(why) { S.queue.forEach(x => { delete S.busy[x.id]; if (why) S.errs[x.id] = why; }); S.queue = []; render(); }
  function pump() {
    const phase = id => (byId(id) || {}).analyzed ? 'reply' : 'sort';
    S.queue = S.queue.filter(x => x.env === S.env);
    while (S.running < 2 && S.queue.length) {
      const kind = phase(S.queue[0].id), n = E.size(kind), ids = [];
      S.queue = S.queue.filter(x => ids.length >= n || phase(x.id) !== kind || !ids.push(x.id));
      S.running++; const env = S.env;
      batch(kind, ids).then(() => { S.fails = 0; }, e => {
        if (S.env !== env) return;
        ids.forEach(id => { S.errs[id] = explain(e); delete S.busy[id]; });
        if (E.stops(e) || ++S.fails > 1) halt(explain(e)); // 连着两批都不成，也先停下
      }).finally(() => { S.running--; render(); pump(); });
    }
  }
  const crisis = c => c.items.some(i => i.flags.includes('crisis') && !C.END.includes(i.status));
  async function batch(kind, ids) {
    const env = S.env, k = ctx(), list = [], next = [];
    for (const id of ids) {
      const c = byId(id); if (!c) { delete S.busy[id]; continue; }
      try { C.need(k, 'analyze', C.acct(c)); } catch (e) { S.errs[id] = explain(e); delete S.busy[id]; continue; }
      if (c.analyzed && (crisis(c) || !AI.writable(c).length)) { delete S.busy[id]; continue; }
      const p = parentOf(c); S.busy[id] = kind === 'sort' ? '正在归类' : '正在写回复'; list.push({ c, parent: c.above || (p ? p.text : '') });
    }
    render(); if (!list.length) return;
    let via = ''; const got = await AI[kind](async (p, o) => { const r = await E.ask(p, o); via = r.via; return r.data; }, list, k);
    if (S.env !== env) return; // 切换了项目，结果不要了
    await each(list, 4, async ({ c }) => {
      const id = c.id, r = got.get(id);
      try {
        if (r instanceof Error) throw r;
        const cur = byId(id); if (!cur) return; if (cur.v !== c.v) throw new Error('处理期间这条留言被改过，没有覆盖，请核对后重试');
        const x = await acts(id, [kind === 'sort' ? ['setItems', Object.assign({ by: 'AI' }, r)] : ['saveDraft', Object.assign({ via }, r)]], env, true);
        if (kind === 'sort' && AI.writable(x).length && !crisis(x)) { S.busy[id] = '等着写回复'; next.push({ id, env }); return; }
      } catch (e) { S.errs[id] = explain(e); }
      delete S.busy[id];
    });
    S.queue.unshift(...next);
  }
  // 换一种身份再写一份
  async function rewrite(id, only) {
    const env = S.env, c = byId(id), p = parentOf(c), pt = c.above || (p ? p.text : ''); C.need(ctx(), 'analyze', C.acct(c)); let via = '';
    const d = await AI.write(async (q, o) => { const r = await E.ask(q, o); via = r.via; return r.data; }, c, ctx(), only, pt);
    if (S.env !== env) throw new Error('切换了工作环境，拟答已停止'); if ((byId(id) || {}).v !== c.v) throw new Error('处理期间这条留言被改过，没有覆盖，请核对后重试');
    await act(id, 'saveDraft', Object.assign({ via }, d));
  }

  // ---- 弹窗表单 ----
  function field(f) {
    const a = `id="m-${f.id}" name="${f.id}"${f.required ? ' required' : ''}`, v = f.value;
    if (f.type === 'html') return f.html;
    if (f.type === 'check') return `<label class="ck"><input type="checkbox" ${a}${v ? ' checked' : ''}><span>${h(f.label)}</span></label>`;
    let el;
    if (f.type === 'area') el = `<textarea ${a} placeholder="${h(f.hint)}">${h(v)}</textarea>`;
    else if (f.type === 'select') el = `<select ${a}>${f.options.map(o => { const [k, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${h(k)}"${k === v ? ' selected' : ''}>${h(t)}</option>`; }).join('')}</select>`;
    else el = `<input type="${f.type || 'text'}" ${a} value="${h(v)}" placeholder="${h(f.hint)}">`;
    return `<label>${h(f.label)}${el}</label>`;
  }
  function form({ title, intro, fields = [], ok = '确定', bad }) {
    return new Promise(done => {
      const back = document.activeElement;
      $('#modal').innerHTML = `<div><form role="dialog" aria-modal="true" aria-label="${h(title)}"><h2>${h(title)}</h2>${intro ? `<p>${h(intro)}</p>` : ''}${fields.map(field).join('')}<div class="row"><button class="${bad ? 'bad' : 'go'}">${h(ok)}</button><button type="button" id="m-cancel">取消</button></div></form></div>`;
      const f = $('#modal form'), close = v => { $('#modal').innerHTML = ''; if (back && back.isConnected) back.focus(); done(v); };
      f.onsubmit = async e => {
        e.preventDefault(); const o = {};
        for (const x of fields) { const el = f.elements['m-' + x.id]; if (el) o[x.id] = x.type === 'check' ? el.checked : x.type === 'file' ? el.files[0] : el.value.trim(); }
        close(o);
      };
      $('#m-cancel').onclick = () => close(null);
      f.onkeydown = e => { if (e.key === 'Escape') close(null); };
      const first = f.querySelector('input,select,textarea,button'); if (first) first.focus();
    });
  }
  const reason = (title, label = '原因', extra = []) => form({ title, fields: [{ id: 'reason', label, type: 'area', required: true }, ...extra] });
  const local = t => t == null ? '' : C.fmt(t).replace(' ', 'T');

  // ---- 界面 ----
  const tag = (t, k = '') => `<span class="tag ${k}">${h(t)}</span>`;
  const tone = s => ({ 已解答: 'ok', 办结: 'ok', 已核验: 'ok', 批准: 'ok', 生效: 'ok', 待人工: 'warn', 待核: 'warn', 待定位: 'warn', 待审: 'warn', 待核验: 'warn', 结果不明: 'hot', 已过期: 'hot', 退回: 'hot' }[s] || '');
  const btn = (a, t, d = {}, k = '', off) => `<button type="button" class="${k}" data-act="${a}"${Object.entries(d).map(([x, y]) => ` data-${x}="${h(y)}"`).join('')}${off ? ' disabled' : ''}>${h(t)}</button>`;
  const opt = (v, t, cur) => `<option value="${h(v)}"${String(cur || '') === String(v) ? ' selected' : ''}>${h(t)}</option>`;

  function top() {
    const n = mineComments(), t = n.flatMap(c => C.openTasks(c)).length;
    $('#top').innerHTML = `<div class="bar"><h1>自媒体工作台</h1>
      <select id="env" aria-label="运营项目">${opt('demo', Demo.PROJECT.name, S.env)}${S.projects.map(p => opt(p.id, C.project(p).name, S.env)).join('')}${S.owner ? opt('+', '新建运营项目…', S.env) : ''}</select>
      ${demo() ? `<select id="who" aria-label="演示角色">${members().map(m => opt(m.id, m.name, me().id)).join('')}</select>` : `<span>${h(me() ? me().name : '未授权')}</span>`}</div>
      <nav aria-label="页面">${Object.entries(VIEWS).map(([k, v]) => `<button data-act="go" data-v="${k}"${S.view === k ? ' aria-current="page"' : ''}>${v}${k === 'todo' && t ? ` ${t}` : ''}</button>`).join('')}</nav>`;
  }
  const strip = () => demo()
    ? `<p class="envline">合成数据，未发送。演示时钟：${C.fmt(now())}（北京时间）</p>`
    : `<p class="envline live">${h(proj().name)}：批准后复制文案回平台手动发布，或者用浏览器扩展填进回复框。“发送”都由人点，本工具不会代发。</p>`;

  function filtered() {
    const f = S.flt, q = (f.q || '').trim().toLowerCase(), t = now();
    return mineComments().filter(c =>
      (!q || (c.text + c.workTitle + c.items.map(i => i.q).join('')).toLowerCase().includes(q)) &&
      (!f.acc || C.acct(c) === f.acc) && (!f.st || (f.st === '未办结' ? !['办结', '已清除'].includes(C.status(c)) : f.st === '有风险' ? C.risky(c) : f.st === '待审核' ? (C.currentDraft(c) || {}).state === '待审' : f.st === '待发布' ? (C.currentDraft(c) || {}).state === '批准' : C.status(c) === f.st)) &&
      (!f.in || c.items.some(i => i.intent === f.in)) && (!f.aim || (c.aim || {}).k === f.aim) && (!f.work || (c.workTitle || c.work) === f.work) && (!f.fresh || c.fresh === f.fresh) &&
      (!f.owner || C.openTasks(c).some(x => f.owner === '-' ? !x.owner : x.owner === f.owner)) &&
      (!f.day || C.fmt(c.at, true) >= f.day)
    ).sort((a, b) => C.rank(a, t) - C.rank(b, t) || a.importedAt - b.importedAt || a.at - b.at);
  }
  // 归类一览：每一类还有几条没办结，点一类只看这一类
  function kinds(all) {
    const open = all.filter(c => !['办结', '已清除'].includes(C.status(c))), n = k => open.filter(c => k ? c.items.some(i => i.intent === k && !C.END.includes(i.status)) : true).length;
    return `<div class="kinds" role="group" aria-label="归类">${[['', '全部'], ...Object.entries(C.INTENT)].map(([k, v]) => `<button data-act="kind" data-k="${k}" aria-pressed="${(S.flt.in || '') === k}"${k === 'X' && n(k) ? ' class="warn"' : ''}>${v} ${n(k)}</button>`).join('')}</div>`;
  }
  function inbox() {
    const all = mineComments(), l = filtered(), f = S.flt, c = S.open && all.find(x => x.id === S.open);
    const todo = all.filter(x => x.state === '正常' && !x.gone && !x.purged && !x.analyzed && x.picked && !S.busy[x.id]);
    const doing = Object.keys(S.busy).length, none = !me() ? '你还没有这个项目的权限。' : all.length ? '没有符合筛选条件的留言。' : demo() ? '还没有留言。载入演示数据可以马上看到完整流程。' : '还没有留言。点“录入留言”粘贴评论。';
    return `<div class="split${c ? ' open' : ''}"><div class="list"><div class="tools">
      <div class="row">${btn('add', '录入留言', {}, 'go', !can('import'))}${btn('csv', '导入 CSV', {}, '', !can('import'))}</div>
      <input type="search" id="f-q" data-f="q" value="${h(f.q)}" placeholder="搜索留言" aria-label="搜索留言">
      ${kinds(all)}
      <div class="grid"><select id="f-aim" data-f="aim" aria-label="预判的意图">${opt('', '全部意图', f.aim)}${Object.entries(C.AIM).map(([k, v]) => [k, v, all.filter(c => (c.aim || {}).k === k).length]).filter(([k, , n]) => n || k === f.aim).map(([k, v, n]) => opt(k, `${v} ${n}`, f.aim)).join('')}</select>
      <select id="f-st" data-f="st" aria-label="状态">${opt('', '全部状态', f.st)}${['未办结', '有风险', '待审核', '待发布', '待处理', '处理中', '部分办结', '待核', '待定位', '办结'].map(s => opt(s, s, f.st)).join('')}</select></div>
      <details${['acc', 'fresh', 'owner', 'day', 'work'].some(k => f[k]) || S.more ? ' open' : ''} id="more"><summary>更多筛选</summary><div class="grid">
      <select id="f-work" data-f="work" aria-label="作品">${opt('', '全部作品', f.work)}${[...new Set(all.map(c => c.workTitle || c.work))].map(a => opt(a, a, f.work)).join('')}</select>
      <select id="f-acc" data-f="acc" aria-label="账号">${opt('', '全部账号', f.acc)}${[...new Set(all.map(C.acct))].map(a => opt(a, a, f.acc)).join('')}</select>
      <select id="f-fresh" data-f="fresh" aria-label="新旧">${opt('', '新增和历史', f.fresh)}${opt('新增', '新增', f.fresh)}${opt('历史', '历史', f.fresh)}</select>
      <select id="f-owner" data-f="owner" aria-label="经办人">${opt('', '全部经办人', f.owner)}${opt('-', '未分配', f.owner)}${members().filter(m => holds(m, 'task')).map(m => opt(m.id, m.name, f.owner)).join('')}</select>
      <input type="date" id="f-day" data-f="day" value="${h(f.day)}" aria-label="留言日期不早于"></div></details>
      ${todo.length && can('analyze') ? btn('runall', `让 AI 归类并拟答 ${todo.length} 条`, {}, 'go') : ''}
      ${doing ? `<p class="row small">AI 正在处理 ${doing} 条 ${S.queue.length ? btn('halt', '停下', {}, 'link') : ''}</p>` : ''}
      <p class="small">显示 ${l.length} 条，共 ${all.length} 条</p></div>
      ${l.length ? l.slice(0, S.max).map(card).join('') + (l.length > S.max ? `<p class="row more">${btn('showmore', `再显示 ${Math.min(PAGE, l.length - S.max)} 条`)}</p>` : '') : `<div class="empty"><p>${none}</p>${!all.length && demo() ? btn('seed', '载入演示数据', {}, 'go') : ''}${all.length ? btn('unfilter', '清除筛选', {}, 'link') : ''}</div>`}</div>
      <div class="detail" id="detail">${c ? detail(c) : '<p class="empty">选一条留言开始处理。</p>'}</div></div>`;
  }
  // 预判：意图和可能的动机。只是猜测，不公开
  const aimText = g => C.AIM[g.k] + (g.why ? '：' + g.why : '');
  function card(c) {
    const s = C.status(c), d = C.currentDraft(c), left = C.unsettled(c).length, own = [...new Set(C.openTasks(c).map(t => t.ownerName || '未分配'))];
    const wait = Math.max(0, Math.floor((now() - c.at) / 36e5));
    return `<button class="c" data-act="open" data-id="${h(c.id)}" ${S.open === c.id ? 'aria-current="true"' : ''}><p>${h(c.text)}</p>${c.aim && c.aim.k !== 'none' ? `<span class="aim">${h(aimText(c.aim))}</span>` : ''}
      <span class="meta">${tag(s, tone(s))}${[...new Set(c.items.filter(i => !C.END.includes(i.status)).map(i => i.intent))].map(k => tag(C.INTENT[k], k === 'X' ? 'warn' : '')).join('')}${C.risky(c) ? tag('有风险', 'hot') : ''}${c.tasks.some(t => C.overdue(t, now())) ? tag('已逾期', 'hot') : ''}${d ? tag(d.state === '批准' ? (d.ext.status === '未执行' ? '待发布' : d.ext.status) : '草稿' + d.state, d.state === '待审' ? 'warn' : '') : ''}${S.busy[c.id] ? tag(S.busy[c.id]) : S.errs[c.id] ? tag('拟答失败', 'hot') : ''}</span>
      <span class="meta">${h(C.acct(c))} · ${h(c.workTitle || c.work)} · 等候${wait > 48 ? Math.floor(wait / 24) + ' 天' : wait + ' 小时'}${left ? ` · 未答 ${left}` : ''}${own.length ? ` · ${h(own.join('、'))}` : ''}</span></button>`;
  }

  function detail(c) {
    const a = C.acct(c), p = parentOf(c), d = C.currentDraft(c), id = c.id, ok = c.state === '正常' && !c.purged && !c.gone, busy = S.busy[id];
    const kids = list('comments').filter(x => x.parent && x.parent === c.cid && C.acct(x) === a);
    return `<section><div class="row">${btn('back', '返回列表', {}, 'back')}${tag(C.status(c), tone(C.status(c)))}${c.items.length ? tag(`已解答 ${c.items.filter(i => i.status === '已解答').length}/${c.items.length}`) : ''}${c.fresh === '历史' ? tag('历史留言') : ''}</div>
      ${c.above ? `<p class="small pre">评论页上的上文：\n${h(c.above)}</p>` : p ? `<p class="small">回复的上文：${h(p.text)} ${btn('open', '打开', { id: p.id }, 'link')}</p>` : c.parent ? '<p class="small">这是一条追问，上文没有录入。</p>' : ''}
      <p class="orig">${h(c.text)}</p>
      <p class="meta">${h(a)} · ${h(c.workTitle || c.work)} · ${c.seenBy ? c.atText ? '约 ' : '从评论页读入于 ' : ''}${C.fmt(c.at)}${c.rev > 1 ? ` · 原文第 ${c.rev} 版` : ''}${c.masked ? ' · 联系方式已遮蔽' : ''}</p>
      ${c.aim && !c.purged ? `<div class="guess"><p class="row"><span class="small">${c.aim.by === 'AI' ? 'AI 预判意图' : `预判意图（${h(c.aim.by)}改过）`}</span>${tag(C.AIM[c.aim.k])}${ok && can('edit', a) ? btn('aim', '改', { id }, 'link') : ''}</p>${c.aim.why ? `<p class="small">动机：${h(c.aim.why)}</p>` : ''}</div>` : ''}
      ${kids.map(k => `<p class="small">后续追问：${h(k.text)} ${btn('open', '打开', { id: k.id }, 'link')}</p>`).join('')}
      ${c.revisions.filter(r => r.text).length ? `<details><summary>查看旧原文</summary>${c.revisions.map(r => `<p class="small">第 ${r.rev} 版：${h(r.text)}</p>`).join('')}</details>` : ''}
      ${c.state !== '正常' && !c.purged ? `<div class="box"><h3>先核对来源</h3><p>${h(c.why)}。确认之前不会拟答。</p>${(c.conflicts || []).map(x => `<p class="small">另一份原文：${h(x.text)}</p>`).join('')}<div class="row">${btn('source', '核对来源', { id }, 'go', !can('edit', a))}</div></div>` : ''}
      ${S.errs[id] ? `<div class="box"><p>${h(S.errs[id])}</p><div class="row">${btn('ai', '重试', { id }, 'go')}</div></div>` : ''}
      ${busy ? `<p class="small">AI ${h(busy)}，可以先处理别的留言。</p>` : ''}</section>
      ${crisis(c) ? '<div class="box"><h3>这条留言涉及紧迫危机</h3><p>常规拟答已暂停。请立即由获授权的真人按已核准的流程处置，不要推销，也不要承诺对方已得到救助。</p></div>' : ''}
      ${c.purged ? '' : `${c.drafts.length ? drafts(c, d, a, ok, busy) : ''}<section><h2>对方在问什么</h2>
      ${c.items.length ? `<div class="items">${c.items.map(i => itemRow(c, i, a)).join('')}</div>` : `<p class="small">${c.picked ? '还没有分析。' : '历史留言，选中后才会处理。'}</p>`}
      <div class="row">${ok && !c.analyzed ? btn('ai', '让 AI 归类并拟答', { id }, 'go', busy || !can('analyze', a)) : ''}${ok && can('edit', a) ? btn('additem', '人工添加问题', { id }) : ''}${ok && can('ext', a) ? btn('gone', '原评论已删除', { id }, 'link') : ''}</div></section>
      ${c.items.length && !c.drafts.length ? drafts(c, d, a, ok, busy) : ''}
      ${tasksOf(c)}`}
      <details id="hist-${h(id)}"><summary>处理记录 ${c.hist.length} 条</summary><div class="scroll"><table>${[...c.hist].reverse().map(x => `<tr><td>${C.fmt(x.at)}</td><td>${h(x.by)}</td><td>${h(x.what)}</td></tr>`).join('')}</table></div></details>`;
  }
  function itemRow(c, i, a) {
    const end = C.END.includes(i.status), t = C.taskFor(c, i.id), e = { id: c.id, i: i.id }, cur = C.currentDraft(c);
    const st = i.status === '待拟答' && cur && cur.state === '待审' && cur.cover.includes(i.id) ? '草稿待审' : i.status;
    return `<div><p><b>${h(i.q)}</b></p>${i.quote && i.quote !== i.q ? `<p class="small">原文：${h(i.quote)}</p>` : ''}
      <p class="row">${tag(st, tone(st))}${tag(i.intent + ' ' + C.INTENT[i.intent])}${tag('由' + lab(i.persona) + '回答')}${i.flags.map(f => tag(C.FLAGS[f], ['crisis', 'attack', 'injection', 'benefit', 'privacy'].includes(f) ? 'hot' : 'warn')).join('')}</p>
      ${i.reason ? `<p class="small">判断理由：${h(i.reason)}</p>` : ''}${i.gap ? `<p class="small">还缺：${h(i.gap)}</p>` : ''}${i.human ? `<p class="small">人工补充：${h(i.human)}</p>` : ''}${i.hold ? `<p class="small">暂缓：${h(i.hold)}</p>` : ''}${i.final ? `<p class="small">办结说明：${h(i.final)}</p>` : ''}
      ${i.status === '待判断' && i.suggest === 'noreply' ? '<p class="small">AI 建议不回复，等审核人确认。</p>' : ''}
      ${c.gone ? '' : `<div class="row">${end ? (can('review', a) ? btn('reopen', '重开', e, 'link') : '') : `${can('edit', a) ? btn('edititem', '修改分类', e, 'link') : ''}${!t && can('transfer', a) ? btn('transfer', '转人工', e, 'link') : ''}${!t && can('review', a) ? btn('noneed', '标为无需答', e, 'link') + btn('holditem', '暂缓', e, 'link') : ''}`}</div>`}</div>`;
  }
  function srcOf(x) {
    const l = cor().byId[x.id]; if (l) return C.corpusSource(l);
    const k = list('kb').find(y => y.id === x.id), v = k && k.versions.find(y => y.ver === x.ver);
    return v ? Object.assign({ st: C.kbState(v, now()) }, v) : null;
  }
  const checksHtml = l => `<ul class="chk">${l.length ? l.map(x => `<li class="${x.block ? 'b' : 'w'}">${x.block ? '必须解决' : '请留意'}：${h(x.rule)} ${h(x.name)}，${h(x.msg)}</li>`).join('') : '<li class="g">自动检查没有发现问题，仍请通读一遍。</li>'}</ul>`;
  function drafts(c, d, a, ok, busy) {
    const id = c.id, old = c.drafts.filter(x => x !== d), w = AI.writable(c).length, other = d ? (d.persona === 'service' ? 'content' : 'service') : '', wait = waiting(c) && can('task', a);
    let html = `<section><h2>回复</h2>`;
    if (d) {
      const e = { id, n: d.n }, key = `e-${id}-${d.n}`, val = S.F[key] != null ? S.F[key] : d.text, dirty = val !== d.text;
      const chk = c.gone || c.purged ? [] : C.check(Object.assign({}, d, { text: val }), c, C.checkEnv(d, c, ctx())), pub = d.state === '批准', editable = ok && can('edit', a) && !pub;
      html += `<div class="box now"><p class="row">${tag('第 ' + d.n + ' 版')}${tag(d.state, tone(d.state))}${tag('署名 ' + lab(d.persona))}<span class="small">${h(d.by)}${d.via ? `（${h(d.via)}）` : ''}写于 ${C.fmt(d.at)}</span></p>
        ${d.why ? `<p class="small">${h(d.state)}原因：${h(d.why)}</p>` : ''}
        ${editable ? `<label for="${h(key)}">公开文案（${val.length} 字）</label><textarea id="${h(key)}" data-draft="${h(id)}">${h(val)}</textarea>` : `<p class="reply">${h(d.text)}</p>`}
        ${dirty && editable ? `<div class="row">${btn('savedraft', '保存为新版本', e, 'go')}${btn('undraft', '放弃修改', e)}</div>` : ''}
        ${c.gone ? '' : checksHtml(chk)}
        ${d.notes.length ? `<p class="small">AI 给审核人的提醒：${d.notes.map(h).join('；')}</p>` : ''}
        <details id="src-${h(key)}" open><summary>依据 ${d.cites.length} 处</summary>${d.cites.length ? d.cites.map(x => { const s = srcOf(x); return `<div class="src"><p>${h(x.id)} ${h(s ? s.loc : '资料不存在')}${s && s.st && s.st !== '生效' ? ' ' + tag(s.st, 'hot') : ''}</p>${x.quote ? `<p>引用：<q>${h(x.quote)}</q></p>` : ''}${s ? `<details id="full-${h(key + x.id)}"><summary>看原文前后文</summary><p>${h(s.body)}</p></details>` : ''}</div>`; }).join('') : '<p class="small">没有引用资料。致谢、追问和说明待核实的回复可以没有依据。</p>'}</details>
        ${editable ? `<div class="row">${btn('addcite', '补充依据', e, 'link')}${d.cites.length ? btn('delcite', '去掉一处依据', e, 'link') : ''}</div>` : ''}
        ${['待审', '暂缓'].includes(d.state) && can('review', a) ? `<div><p class="small">这条回复回应了：</p>${c.items.filter(i => !C.END.includes(i.status)).map(i => { const k = `v-${id}-${d.n}-${i.id}`, on = S.F[k] != null ? S.F[k] : d.cover.includes(i.id); return `<label class="ck"><input type="checkbox" id="${h(k)}" data-cover="1"${on ? ' checked' : ''}${i.status === '待人工' ? ' disabled' : ''}><span>${h(i.q)}${i.status === '待人工' ? '（已转人工，保留待办）' : i.status === '待澄清' ? '（只是追问，保留为待澄清）' : ''}</span></label>`; }).join('')}</div>
        <div class="row">${btn('approve', '批准这一版', e, 'go', dirty || C.blockers(chk).length || !ok)}${btn('sendback', '退回', e)}${d.state === '待审' ? btn('hold', '暂缓', e) : ''}</div>${dirty ? '<p class="small">先保存修改，才能批准。</p>' : ''}` : ''}
        ${pub ? publish(c, d, a, ok, chk) : ''}</div>`;
    } else if (!c.gone) html += `<p class="small">${w ? '还没有草稿。' : '现在没有需要写的回复。'}</p>`;
    const pending = c.drafts.some(x => ['待核验', '结果不明'].includes(x.ext.status));
    if (ok && w && !pending) html += `<div class="row">${can('analyze', a) ? btn('ai', d ? 'AI 重新拟答' : c.drafts.some(x => x.ext.status === '已核验') ? 'AI 写补充回复' : 'AI 拟答', { id }, d ? '' : 'go', busy) + (d ? btn('swap', `换成${lab(other)}看看`, { id, p: other }, '', busy) : '') : ''}${can('edit', a) ? btn('manual', '自己写', { id }) : ''}</div>`;
    else if (ok && wait && !pending && can('edit', a)) html += `<div class="row">${btn('manual', '人工回复', { id }, 'go')}</div>`;
    if (old.length) html += `<details id="old-${h(id)}"><summary>其他版本 ${old.length} 个</summary>${[...old].reverse().map(x => `<div class="box"><p class="row">${tag('第 ' + x.n + ' 版')}${tag(x.ext.status === '未执行' ? x.state : x.ext.status, tone(x.ext.status))}<span class="small">${h(x.by)} ${C.fmt(x.at)}${x.why ? '，' + h(x.why) : ''}</span></p><p class="reply">${h(x.ext.posted || x.text)}</p>${x.ext.status === '已核验' ? qaRow(c, x, a) : ''}</div>`).join('')}</details>`;
    return html + '</section>';
  }
  // 有没有等真人回复的部分。紧迫危机不在这里回复
  const waiting = c => !crisis(c) && C.openTasks(c).some(t => t.kind === '答复');
  const qaRow = (c, x, a) => `<p class="small">核验：${h(x.ext.verifiedBy)}，发布于 ${C.fmt(x.ext.postedAt)}${x.ext.sim ? '（模拟）' : ''}${x.qa ? `。抽审：${x.qa.ok ? '切题且有依据' : h(x.qa.tag)}` : ''}</p>${!x.qa && can('review', a) && !c.purged ? `<div class="row">${btn('qa', '抽审', { id: c.id, n: x.n }, 'link')}</div>` : ''}`;
  function publish(c, d, a, ok, chk) {
    const e = { id: c.id, n: d.n }, s = d.ext.status, x = can('ext', a);
    return `<div><p class="row">对外结果：${tag(s, tone(s))}${d.ext.sim ? tag('模拟') : ''}</p>
      ${s === '未执行' || s === '失败' ? `<p class="small">复制后回到原平台，手动粘贴发布。复制不算已回复。</p><div class="row">${btn('copy', '复制文案', e, 'go', !ok || !can('copy', a) || C.blockers(chk).length)}${x ? btn('posted', demo() ? '登记模拟发布' : '登记已发布', e) + btn('unsure', '结果不明', e) : ''}${can('review', a) ? btn('sendback', '撤回批准', e) : ''}</div>` : ''}
      ${s === '待核验' || s === '结果不明' ? `<p>${s === '结果不明' ? '先到原平台查清楚，不要再发一次。' : '到原评论下核对后再确认。'}</p>${d.ext.posted ? `<p class="small">实际发出：${h(d.ext.posted)}${d.ext.diff ? '（与批准稿不同）' : ''}</p>` : ''}${d.ext.diff && d.ext.checks ? checksHtml(d.ext.checks) : ''}<div class="row">${x ? btn('verify', '核验', e, 'go') + btn('failed', '确认没发出去', e) : ''}</div>` : ''}</div>`;
  }
  function tasksOf(c) { return c.tasks.length ? `<section><h2>人工任务</h2>${[...c.tasks].reverse().map(t => taskBox(c, t)).join('')}</section>` : ''; }
  function taskBox(c, t, link) {
    const e = { id: c.id, t: t.id }, a = C.acct(c), u = me() || {}, own = t.owner && t.owner === u.id, late = C.overdue(t, now()), wrote = t.items.map(id => (c.items.find(i => i.id === id) || {}).q).filter(Boolean);
    if (t.status !== 'open') return `<div class="box"><p>${tag('已完成', 'ok')} ${h(t.reason)}</p><p class="small">${h(t.as)}：${h(t.result)}。${h(t.doneBy || '')} ${C.fmt(t.doneAt)}</p>${t.kind === '更正' && t.as !== '无需更正' && !c.purged ? (t.ack ? '<p class="small">对方已确认。</p>' : `<div class="row"><span class="small">对方尚未确认。</span>${can('ext', a) ? btn('ack', '对方已确认', e, 'link') : ''}</div>`) : ''}</div>`;
    return `<div class="box"><p class="row">${t.urgent ? tag('优先', 'hot') : ''}${late ? tag('已逾期', 'hot') : ''}${tag(t.kind)}${tag(roleN(t.role))}${tag(t.owner ? '负责人 ' + t.ownerName : '未分配', t.owner ? '' : 'warn')}</p>
      <p>${h(t.reason)}</p>${link ? `<p class="small">留言：${h(c.text.slice(0, 60))} ${btn('jump', '打开', { id: c.id }, 'link')}</p>` : wrote.length ? `<p class="small">对应问题：${h(wrote.join('；'))}</p>` : ''}
      <p class="small">${t.due ? '回查时间 ' + C.fmt(t.due) : '未设时限'}，建于 ${C.fmt(t.openedAt)}${t.next ? '。下一步：' + h(t.next) : ''}${t.handover ? `。等 ${h(t.handover.toName)} 确认接班，目前仍由 ${h(t.ownerName)} 负责` : ''}</p>
      <div class="row">${!t.owner && can('task', a) ? btn('claim', '认领', e, 'go') : ''}${own ? btn('finish', '填写处理结果', e, 'go') + btn('due', '设回查时间', e) + btn('handover', '交班', e) : ''}${t.handover && t.handover.to === u.id ? btn('accept', '确认接班', e, 'go') : ''}${can('assign', a) ? btn('assign', '指派', e) : ''}</div></div>`;
  }

  function todo() {
    const all = mineComments().flatMap(c => C.openTasks(c).map(t => ({ c, t }))), n = now(), u = me() || {};
    const g = [['优先处理', x => x.t.urgent], ['已逾期', x => C.overdue(x.t, n)], ['等你接班', x => x.t.handover && x.t.handover.to === u.id], ['未分配', x => !x.t.owner], ['我负责的', x => x.t.owner === u.id], ['别人负责，尚未答复', x => x.t.owner && x.t.owner !== u.id]];
    const seen = new Set(), out = g.map(([name, f]) => { const l = all.filter(x => !seen.has(x.t.id) && f(x)).sort((a, b) => (a.t.due || a.t.openedAt) - (b.t.due || b.t.openedAt)); l.forEach(x => seen.add(x.t.id)); return l.length ? `<section><h2>${name} ${l.length}</h2>${l.map(x => taskBox(x.c, x.t, true)).join('')}</section>` : ''; }).join('');
    return `<div class="page">${out || '<p class="empty">没有未完成的人工任务。</p>'}</div>`;
  }

  function knowledge() {
    const kb = [...list('kb')].sort((a, b) => a.id < b.id ? -1 : 1), inner = can('kb.internal');
    const cr = cor(), res = S.corQ && cr.index ? C.search(cr.index, [S.corQ], S.corQ, 8) : [], books = [...list('corpus')].reduce((m, x) => m.set(x.book, (m.get(x.book) || 0) + x.chunks.length), new Map());
    return `<div class="page"><section><div class="row"><h2>确认过的资料</h2>${btn('kbnew', '新增资料', {}, 'go', !can('kb.edit'))}</div>
      <p class="small">简介、产品与服务、价格、加入方式要有人确认并写明有效期，AI 才能用来拟答。</p>
      ${kb.length ? kb.map(k => {
        const v = k.versions[k.versions.length - 1], act = k.versions.find(x => x.state === '生效'), hide = !v.uses.public && !inner;
        const used = list('comments').reduce((n, c) => n + c.drafts.filter(d => d.cites.some(x => x.id === k.id) && d.state !== '失效').length, 0);
        return `<div class="box"><p class="row"><b>${h(k.id)}</b>${tag(v.type)}${tag(C.kbState(v, now()), tone(C.kbState(v, now())))}${tag('第 ' + v.ver + ' 版')}${v.uses.draft && v.uses.public ? tag('可公开引用') : tag('仅供内部', 'warn')}${v.key ? tag('归类 ' + v.key) : ''}</p>
          <p>${hide ? '内部资料，仅有权限的角色可见。' : h(v.body)}</p>
          <p class="small">${hide ? '' : h(v.loc) + '，'}${lab(v.persona)}使用，${C.fmt(v.from)} 至 ${v.to ? C.fmt(v.to) : '长期'}，适用 ${h(v.accounts.includes('*') ? '全部账号' : v.accounts.join('、'))}。${v.confirmedBy ? h(v.confirmedBy) + '确认。' : '还没确认。'}${used ? `有 ${used} 份草稿引用。` : ''}</p>
          ${act && act !== v && !hide ? `<p class="small">目前生效的是第 ${act.ver} 版：${h(act.body)}</p>` : ''}
          <div class="row">${v.state === '待核' && can('kb.confirm') ? btn('kbok', '确认生效', { id: k.id, n: v.ver }, 'go') + btn('kbno', '退回', { id: k.id, n: v.ver }) : ''}${v.state !== '待核' && can('kb.edit') && !hide ? btn('kbver', '更新内容', { id: k.id }) : ''}${act && can('kb.confirm') ? btn('kboff', '停用', { id: k.id }) : ''}</div></div>`;
      }).join('') : `<p class="empty">${demo() ? '还没有资料。到收件箱载入演示数据。' : '还没有资料。先补上主理人简介、产品与服务、加入方式，AI 才能回答这些问题。'}</p>`}</section>
      <section><div class="row"><h2>${h(proj().corpusName)}</h2>${btn('corpus', '导入素材', {}, '', !can('kb.confirm'))}</div>
      <p class="small">放主理人已经公开的文稿、讲稿、文章。AI 拟答时自动查找并注明出处，导入即表示同意公开引用。</p>
      ${[...books].map(([b, n]) => `<p class="row"><b>${h(b)}</b><span class="small">${n} 段</span>${can('kb.confirm') ? btn('corpusdel', '移除', { b }, 'link') : ''}</p>`).join('') || '<p class="small">还没有素材。</p>'}
      ${cr.index ? `<input type="search" id="corq" value="${h(S.corQ)}" placeholder="搜索素材" aria-label="搜索素材">` : ''}
      ${res.map(l => `<div class="box"><p><b>${h(l.id)}</b> ${h(l.loc)}</p>${l.warn ? `<p>${tag('核对', 'warn')} ${h(l.warn)}</p>` : ''}<details id="cor-${h(l.id)}"><summary>${h(l.text.slice(0, 50))}…</summary><p>${h(l.text)}</p></details></div>`).join('')}${S.corQ && !res.length && cr.index ? '<p class="small">没有找到相关段落。</p>' : ''}</section></div>`;
  }

  function report() {
    const f = S.F['r-from'], t = S.F['r-to'], acc = S.F['r-acc'] || '';
    const base = mineComments().filter(c => (!f || C.fmt(c.importedAt, true) >= f) && (!t || C.fmt(c.importedAt, true) <= t) && (!acc || C.acct(c) === acc));
    const block = (name, l) => {
      const s = C.stats(l, now()), mid = C.median(s.took);
      return `<section><h2>${name}</h2>${l.length ? `<div class="big"><div>实质解答<b>${C.rate(s.solved, s.due)}</b>已核验 ÷ 应答问题</div><div>已办结留言<b>${s.closed}</b>共 ${s.comments} 条</div><div class="${s.missed ? 'hot' : ''}">漏接的问题<b>${s.missed}</b>没有草稿也没有任务</div><div class="${s.overdue ? 'hot' : ''}">承诺逾期<b>${s.overdue}</b>未认领 ${s.unclaimed}，处理中 ${s.claimed}</div><div>答复质量<b>${C.rate(s.qaOk, s.qa)}</b>切题且有依据 ÷ 抽审</div><div>AI 原稿直接批准<b>${C.rate(s.approved - s.edited, s.approved)}</b>其余经过人工修改</div>${mid == null ? '' : `<div>从读入到发出<b>${mid < 6e4 ? Math.round(mid / 1e3) + ' 秒' : Math.round(mid / 6e4) + ' 分钟'}</b>中位数，用扩展回复的 ${s.took.length} 条</div>`}</div>
      <p class="small">另有无需答 ${s.noNeed} 个、终止 ${s.ended} 个，不计入应答。未分析留言 ${s.unanalyzed} 条。AI 归纳不了的 ${s.unsure} 条，其中 ${s.unsureDone} 条已由人办结。待更正 ${s.corrections} 件。${Object.keys(s.tags).length ? '抽审问题：' + Object.entries(s.tags).map(([k, v]) => h(k) + ' ' + v).join('，') + '。' : ''}</p>${Object.keys(s.aims).length ? `<p class="small">AI 预判的意图：${Object.entries(s.aims).sort((x, y) => y[1] - x[1]).map(([k, v]) => C.AIM[k] + ' ' + v).join('，')}。${s.aimFixed ? `其中 ${s.aimFixed} 条由人改过。` : ''}</p>` : ''}` : '<p class="small">暂无样本</p>'}</section>`;
    };
    return `<div class="page"><section><div class="grid"><label>录入日期从<input type="date" id="r-from" data-r="1" value="${h(f)}"></label><label>到<input type="date" id="r-to" data-r="1" value="${h(t)}"></label><label>账号<select id="r-acc" data-r="1">${opt('', '全部账号', acc)}${[...new Set(mineComments().map(C.acct))].map(a => opt(a, a, acc)).join('')}</select></label></div>
      <p class="small">${demo() ? '演示数据。' : ''}只统计录入本工作台的留言，截至 ${C.fmt(now())}。</p></section>
      ${block('新增留言', base.filter(c => c.fresh === '新增'))}${block('历史留言', base.filter(c => c.fresh === '历史'))}
      ${can('audit') ? `<section><h2>操作记录</h2><div class="scroll"><table>${list('audit').flatMap(x => x.list).sort((a, b) => b.at - a.at).slice(0, 80).map(x => `<tr><td>${C.fmt(x.at)}</td><td>${h(x.by)}</td><td>${x.denied ? tag('已拒绝', 'hot') + ' ' : ''}${h(x.what)}</td></tr>`).join('') || '<tr><td>还没有记录</td></tr>'}</table></div></section>` : ''}</div>`;
  }

  // 演示项目用通用测试题，其他项目用自己配置的测试题和自己的素材、资料
  const testList = () => demo() ? Demo.TESTS : proj().tests.map(t => ({ id: t.id, text: t.text, hint: AI.EXPECT[t.expect], own: true, ok: c => AI.judge(t.expect, c), row: Demo.row('t-' + t.id, t.text, { workTitle: t.title || '', platform: (accounts()[0] || '抖音/测试').split('/')[0], account: (accounts()[0] || '抖音/测试').split('/').slice(1).join('/'), time: C.fmt(now() - 36e5) }) }));
  const lastTest = () => list('aitests').find(x => x.id === 'latest');
  function aitest() {
    const T = testList(), r = S.test || lastTest(), by = new Map((r ? r.rows : []).map(x => [x.id, x])), pass = T.filter(t => (by.get(t.id) || {}).ok).length;
    return `<div class="page"><section><h2>${r ? `${T.length} 条测试留言，通过 ${pass} 条` : '拟答能力还没有验证'}</h2>
      <p>${demo() ? '用虚构留言检查 AI 会不会拆错问题、编造信息、冒充主理人或漏掉该转真人的事。' : '用本项目的测试题，检查 AI 能不能正确使用本项目的素材、资料和规则。通用能力请在演示项目里测。'}用的是${E.name()}，一次大约调用 ${Math.ceil(T.length / E.size('reply')) * 2} 次，计入你自己的用量。留言不会存进收件箱。每条下面的预判没有标准答案，请看看像不像。</p>
      <div class="row">${btn('test', S.testing ? `正在测试 ${r ? r.rows.length : 0}/${T.length}` : '运行全部测试', {}, 'go', S.testing || !E.ready() || !T.length)}${r && !S.testing && r.rows.some(x => !x.ok) ? btn('test', '只重测没通过的', { only: 1 }) : ''}${S.testing ? btn('teststop', '停止') : ''}${!demo() && S.owner ? btn('testadd', '添加测试题') : ''}</div>
      ${E.ready() ? '' : `<p class="small">${h(E.why())}。</p>`}${r && r.at ? `<p class="small">最近一次：${C.fmt(r.at)}${r.via ? '，' + h(r.via) : ''}</p>` : ''}</section>
      <section>${T.map(t => { const x = by.get(t.id); return `<div class="box"><p class="row">${tag(t.id)}${x ? tag(x.ok ? '通过' : '没通过', x.ok ? 'ok' : 'hot') : tag('未测')}${t.own && S.owner ? btn('testdel', '删除', { t: t.id }, 'link') : ''}</p><p>${h(t.text)}</p>${t.hint ? `<p class="small">期望：${h(t.hint)}</p>` : ''}${x ? `${x.draft ? `<p class="small">拟答：${h(x.draft)}</p>` : '<p class="small">没有拟答，已转人工或待判断。</p>'}${x.aim ? `<p class="small">预判：${h(aimText(x.aim))}</p>` : ''}${x.why.length ? `<p class="small">问题：${h(x.why.join('；'))}</p>` : ''}` : ''}</div>`; }).join('') || '<p class="empty">还没有测试题。</p>'}</section></div>`;
  }
  // 和收件箱走同样的成批流程。自带特殊资料的题单独跑，免得影响别的题
  async function runTests(only) {
    const env = S.env, base = ctx(), T = testList(), prev = lastTest(), keep = only && prev ? prev.rows.filter(x => x.ok && T.some(t => t.id === x.id)) : [], rest = T.filter(t => !keep.some(x => x.id === t.id));
    if (env !== 'demo') C.need(base, 'analyze');
    const all = Demo.MEMBERS[0], rows = [...keep]; S.testing = true; S.test = { rows }; render(); let stop = false, via = '';
    const user = env === 'demo' ? all : { id: 'test', name: '测试', grants: base.project.roles.map(r => ({ role: r.key, accounts: ['*'] })) };
    const env0 = extra => env === 'demo' ? { user, now: Demo.NOW, env, project: Demo.PROJECT, kb: Demo.KB().concat(extra ? [extra()] : []), comments: [], corpus: {}, index: null } : Object.assign({}, base, { comments: [], user });
    const ask = async (p, o) => { const r = await E.ask(p, o); via = r.via; return r.data; };
    const some = async L => {
      const k = env0(L[0].extra), docs = new Map(), put1 = (t, c) => {
        let row; if (c instanceof Error) row = { id: t.id, ok: false, why: ['没跑完：' + explain(c)], draft: '', items: [], cites: [] };
        else { const why = t.ok(c), d = c.drafts[c.drafts.length - 1]; row = { id: t.id, ok: !why.length, why, draft: d ? d.text : '', aim: c.aim, items: c.items.map(i => ({ q: i.q, intent: i.intent, persona: i.persona, flags: i.flags, status: i.status, gap: i.gap || '' })), cites: d ? d.cites.map(x => ({ id: x.id, quote: x.quote })) : [] }; }
        rows.push(row);
      };
      for (const t of L) { const plan = C.planImport([t.row], [], k); if (plan.writes.length) docs.set(t, plan.writes[0]); else put1(t, new Error(plan.rows[0].why)); }
      let out; try { out = await AI.dryAll(ask, [...docs.values()], k); } catch (e) { if (E.stops(e)) stop = true; docs.forEach((c, t) => put1(t, e)); render(); return; }
      docs.forEach((c, t) => put1(t, out.get(c.id))); render();
    };
    const n = E.size('reply'), plain = rest.filter(t => !t.extra), q = [...Array.from({ length: Math.ceil(plain.length / n) }, (_, i) => plain.slice(i * n, i * n + n)), ...rest.filter(t => t.extra).map(t => [t])];
    const lane = async () => { while (q.length && !stop && S.testing) await some(q.shift()); };
    await Promise.all([lane(), lane()]);
    S.testing = false; S.test = null; if (stop) { say('没有测完：' + ((rows.find(x => /^没跑完/.test(x.why[0])) || { why: [''] }).why[0]), true); }
    const out = await S.store.mutate(env, 'aitests', 'latest', null, () => ({ id: 'latest', at: Date.now(), via, rows })); put(env, 'aitests', out);
    if (!stop) say(`测试结束，通过 ${rows.filter(x => x.ok).length}/${T.length}`);
  }

  function config() {
    const s = proj(), isDemo = demo(), own = isDemo ? can('members') : S.owner, para = (t, l) => l.length ? `<p class="small">${t}</p><ul class="plain">${l.map(x => `<li>${h(x)}</li>`).join('')}</ul>` : '';
    const old = s.retention ? mineComments().filter(c => !c.purged && c.importedAt + s.retention * 864e5 <= now()) : [];
    return `<div class="page">${isDemo ? `<section><h2>演示控制</h2><div class="row">${btn('clock', '时钟前进 1 天', { d: 1 }, '', !can('pause'))}${btn('clock', '前进 30 天', { d: 30 }, '', !can('pause'))}${btn('reset', '恢复初始演示数据', {}, 'bad')}</div></section>` : ''}
      <section><div class="row"><h2>项目信息</h2>${own ? btn('basic', '修改') : ''}</div><div class="scroll"><table>
        <tr><th>项目名称</th><td>${h(s.name)}</td></tr><tr><th>主理人对外称呼</th><td>${h(s.creator || '没有填写')}</td></tr><tr><th>账号定位</th><td>${h(s.about || '没有填写')}</td></tr>
        ${Object.keys(C.PERSONA).map(k => `<tr><th>${C.PERSONA[k]}</th><td>对外署名“${h(s.personas[k].label)}”，负责${h(s.personas[k].scope)}</td></tr>`).join('')}<tr><th>真人回复</th><td>对外署名“${h(s.personas.staff.label)}”</td></tr><tr><th>回复字数</th><td>建议不超过 ${h(s.maxLen)} 字</td></tr></table></div></section>
      <section><div class="row"><h2>表达规则</h2>${own ? btn('rules', '修改') : ''}</div><p class="small">依据核对、身份标识、不冒充本人、危机转真人等通用规则一直生效，这里只补充本项目的要求。</p>
        ${para('写法要求', s.style)}${para('不转述、转真人的内容', s.avoid)}${para('不建议出现的说法', s.warnWords.map(w => w.word + (w.msg ? '：' + w.msg : '')))}${s.style.length + s.avoid.length + s.warnWords.length ? '' : '<p class="small">没有补充要求。</p>'}</section>
      <section><div class="row"><h2>账号</h2>${own ? btn('account', '添加账号') : ''}</div>${s.accounts.map(a => { const off = s.paused.includes(a); return `<div class="box"><p class="row"><b>${h(a)}</b>${tag(off ? '已暂停' : '使用中', off ? 'hot' : 'ok')}${(isDemo ? can('pause', a) : S.owner) ? btn('pause', off ? '恢复' : '暂停', { a }) : ''}</p></div>`; }).join('') || '<p class="small">还没有账号。</p>'}</section>
      <section><div class="row"><h2>角色和动作</h2>${own ? btn('roleadd', '添加角色') : ''}</div><p class="small">角色决定能做哪些动作，成员按角色和账号范围获得权限。${own ? '点角色名可以修改。' : ''}</p>
        <div class="scroll"><table class="matrix"><thead><tr><th class="name">动作</th>${s.roles.map(r => `<th>${own ? btn('role', r.name, { k: r.key }, 'link') : h(r.name)}</th>`).join('')}</tr></thead><tbody>${Object.entries(C.ACTIONS).map(([k, v]) => `<tr><td class="name">${v}</td>${s.roles.map(r => `<td>${r.actions.includes(k) ? '<b>可以</b>' : '<span class="small">否</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
      <section><div class="row"><h2>转交规则</h2>${own ? btn('routes', '修改') : ''}</div><div class="scroll"><table>${Object.keys(C.ROUTES).map(k => `<tr><td>${h(TRIG(k))}</td><td>${h(roleN(s.routes[k]))}</td></tr>`).join('')}</table></div></section>
      <section><div class="row"><h2>成员</h2>${!isDemo && S.owner && s.active ? btn('member', '添加成员') : ''}</div><p class="small">没列出的人什么也做不了。${isDemo ? '以下是演示成员。' : '只有网页所有者能改这里。'}</p>
      ${members().map(m => `<div class="box"><p class="row"><b>${h(m.name)}</b>${own ? btn('member', '修改', { id: m.id }, 'link') : ''}</p><p class="small">${m.grants.map(g => `${h(roleN(g.role))}（${h(g.accounts.includes('*') ? '全部账号' : g.accounts.join('、'))}${g.to ? '，至 ' + C.fmt(g.to) : ''}）`).join('；') || '没有权限'}</p></div>`).join('')}</section>
      ${V.termsBox(own)}
      <section><h2>留存期限</h2><p>${`留言录入 ${h(s.retention)} 天后可以清除正文和草稿，只留不含原文的处理记录。现在到期 ${old.length} 条。`}</p><div class="row">${own ? btn('retention', '设置天数') : ''}${old.length && can('purge') ? btn('purge', `清除 ${old.length} 条`, {}, 'bad') : ''}</div></section>
      ${aiBox()}
      ${Q.box()}
      <section><h2>对外能力</h2><p>不代发，不自动回复，也没有外部提醒和批量导出。留言靠粘贴、导入，或者由人点一次，用扩展读入页面上已经显示的评论。不在后台读取，不自动翻页。回复都由人在平台上点发送。</p></section></div>`;
  }
  // AI 的来源按浏览器记住，不影响别人
  function aiBox() {
    const A = E.agy, on = E.pref.from === 'agy';
    return `<section><div class="row"><h2>AI 来源</h2>${tag(E.ready() ? '可以用' : A.state === 'wait' && on ? '正在连接' : '没连上', E.ready() ? 'ok' : A.state === 'wait' && on ? '' : 'hot')}</div>
      <div class="grid"><label>用哪种 AI<select id="ai-from">${opt('agy', '这台电脑上的 Agy', E.pref.from)}${opt('claude', '打开网页的人自己的 Claude', E.pref.from)}</select></label>
      ${on ? `<label>模型<select id="ai-model">${opt('', '用 Agy 自己的默认模型', E.pref.model)}${[...A.models, ...(E.pref.model && !A.models.some(m => m[0] === E.pref.model) ? [[E.pref.model, E.pref.model]] : [])].map(m => opt(m[0], m[1], E.pref.model)).join('')}</select></label>` : ''}</div>
      ${E.ready() ? on ? `<p class="small">Agy ${h(A.ver)}${A.link ? '，连接程序 ' + h(A.link) : ''}。</p>` : '' : A.state === 'wait' && on ? '' : `<p>${h(E.why())}。</p>`}
      <div class="row">${on ? btn('aicheck', '重新检查', {}, '', A.state === 'wait') : ''}${btn('aitry', E.trying ? '正在试' : '试一次', {}, '', !E.ready() || !!E.trying)}</div>
      ${on ? '<p class="small">留言先去掉昵称和联系方式，再连同素材一起交给 Agy 里的模型。每个人用自己的谷歌账号登录 Agy，不要共用。谷歌默认会用交互内容改进产品，不愿意的话，在 Antigravity 的账号设置里关掉。</p>' : '<p class="small">用量算在打开网页的人自己的 Claude 账号里。</p>'}</section>`;
  }
  const TRIG = k => ({ gap: '缺少资料', conflict: '资料说法冲突' }[k] || C.FLAGS[k]);
  function activate() {
    return `<div class="page"><section><h2>${h(proj().name)}还没启用</h2><p>启用后就可以处理真实留言。各项目的留言、资料、成员互相分开。</p>${S.owner ? `<div class="row">${btn('activate', '启用这个项目', {}, 'go')}${btn('go', '先看项目设置', { v: 'config' })}</div>` : '<p>请网页所有者来启用。</p>'}</section></div>`;
  }
  function denied() { return '<div class="page"><p class="empty">你还没有这个项目的权限，请网页所有者在“设置”里添加。</p></div>'; }

  let composing = false, pend = false, lastKey = '';
  function render() {
    Q.tick();
    if (composing) { pend = true; return; }
    if (S.fatal || S.view !== 'video') V.sync(false);
    if (S.fatal) { $('#main').innerHTML = `<p class="empty">${h(S.fatal)}</p>`; return; }
    if (!S.ready[S.env] || (!demo() && !S.projReady)) { top(); $('#main').innerHTML = '<p class="empty">正在读取数据…</p>'; return; }
    const a = document.activeElement, fid = a && a.id && !a.closest('#modal') ? a.id : '', sel = fid && 'selectionStart' in a ? (() => { try { return [a.selectionStart, a.selectionEnd]; } catch (e) { return null; } })() : null;
    const key = S.env + S.view + S.open, keep = key === lastKey, sc = ['#main', '.list', '#detail'].map(q => { const e = $(q); return e ? e.scrollTop : 0; }), det = {};
    document.querySelectorAll('#main details[id]').forEach(d => det[d.id] = d.open);
    top();
    const gate = demo() || (S.view === 'config' && S.owner) ? null : !proj().active ? activate : !me() ? denied : null;
    $('#main').innerHTML = strip() + (gate || { inbox, todo, video: V.page, knowledge, report, aitest, config }[S.view])();
    V.sync(S.view === 'video' && !gate);
    $('#main').style.cssText = S.view === 'inbox' && !gate ? 'display:grid;grid-template-rows:auto minmax(0,1fr);overflow:hidden' : '';
    document.querySelectorAll('#main details[id]').forEach(d => { if (d.id in det) d.open = det[d.id]; });
    ['#main', '.list', '#detail'].forEach((q, i) => { const e = $(q); if (e && (keep || (q === '.list' && S.view === 'inbox'))) e.scrollTop = sc[i]; });
    lastKey = key;
    if (fid) { const e = document.getElementById(fid); if (e && !e.closest('#modal') && document.activeElement !== e) { e.focus({ preventScroll: true }); if (sel && sel[0] != null) try { e.setSelectionRange(...sel); } catch (x) { /* 该类型不支持 */ } } }
  }

  // 视频页单独成一个文件，用到的工具从这里传进去
  const V = Video.create({ S, h, tag, btn, opt, form, reason, say, run, explain, put, list, me, now, can, ctx, proj, audit, setProject: (...a) => setProject(...a), rowsOf: t => rowsOf(t), render: () => render(), ask: async p => (await E.ask(p, { any: true })).data, E, demo });
  const seedKb = async () => { for (const k of Demo.KB()) put('demo', 'kb', await S.store.mutate('demo', 'kb', k.id, null, () => k)); };
  // 浏览器扩展的接口也单独成一个文件
  const Q = Quick.create({ S, E, each, h, btn, acts, put, list, byId, me, now, can, ctx, proj, audit, enter: pid => enter(pid), render: () => render(), enqueue, halt, explain, refused, lab, roleN, srcOf, seedKb });

  // ---- 操作 ----
  const cm = d => byId(d.id), dr = d => cm(d).drafts.find(x => x.n === +d.n);
  async function doImport(rows, single) {
    const plan = C.planImport(rows, list('comments'), ctx(), { single }), k = plan.count;
    const ok = await form({ title: '核对后导入', intro: `共 ${plan.total} 行：新增 ${k.新增}，重复 ${k.重复}，修订 ${k.修订}，待核 ${k.待核}，拒收 ${k.拒收}。`, ok: plan.writes.length ? `保存 ${plan.writes.length} 条` : '关闭',
      fields: [{ type: 'html', html: `<div class="scroll"><table><tr><th>行</th><th>结果</th><th>内容</th></tr>${plan.rows.slice(0, 200).map(r => `<tr><td>${r.line}</td><td>${tag(r.result, r.result === '拒收' ? 'hot' : r.result === '待核' ? 'warn' : '')}</td><td>${h(r.text.slice(0, 40))}${r.why ? `<br><span class="small">${h(r.why)}</span>` : ''}</td></tr>`).join('')}</table></div>` }] });
    if (!ok || !plan.writes.length) return null;
    const done = [], bad = [];
    for (const w of plan.writes) {
      try { done.push(await S.store.mutate(S.env, 'comments', w.id, w.v, () => w)); } catch (e) { bad.push(w.text.slice(0, 12) + '：' + explain(e)); }
    }
    done.forEach(x => put(S.env, 'comments', x));
    await audit(`导入 ${plan.total} 行：新增 ${k.新增}，重复 ${k.重复}，修订 ${k.修订}，待核 ${k.待核}，拒收 ${k.拒收}${bad.length ? '，保存失败 ' + bad.length : ''}`);
    say(bad.length ? `保存 ${done.length} 条，${bad.length} 条失败，重新导入同一份即可补上。${bad[0]}` : `已保存 ${done.length} 条`, bad.length);
    return done;
  }
  const autoRun = l => { const ids = (l || []).filter(c => c.state === '正常' && c.fresh === '新增' && !c.analyzed).map(c => c.id); if (ids.length && E.ready() && can('analyze')) enqueue(ids); };
  async function saveKb(id, op, args, why) {
    const k0 = list('kb').find(k => k.id === id), k = ctx();
    const next = await S.store.mutate(S.env, 'kb', id, k0 ? k0.v : 0, cur => C.kbOps[op](cur, args, k));
    put(S.env, 'kb', next); await audit(`资料 ${id}：${next.hist[next.hist.length - 1].what}`);
    if (why) {
      let n = 0;
      for (const c of list('comments')) {
        if (!c.drafts.some(d => d.cites.some(x => x.id === id))) continue;
        const r = await S.store.mutate(S.env, 'comments', c.id, null, cur => cur && C.sweep(cur, id, k, why) ? cur : undefined);
        if (r && r.v !== c.v) { put(S.env, 'comments', r); n++; }
      }
      say(n ? `已保存。${n} 条留言引用过这份资料，草稿已失效或建了更正任务` : '已保存');
    } else say('已提交，等有权限的角色确认');
  }
  const kbForm = (v, id) => form({ title: id ? '更新 ' + id : '新增资料', ok: '提交确认', fields: [
    { id: 'type', label: '类型', type: 'select', options: KB_TYPES, value: v.type || '简介' }, { id: 'body', label: '原文，AI 只会用这里写的内容', type: 'area', value: v.body, required: true },
    { id: 'loc', label: '出处', value: v.loc, hint: '例如 主理人 12 月 24 日确认' }, { id: 'key', label: '归类编号，同一场次或商品填一样的，用来发现说法冲突', value: v.key },
    { id: 'persona', label: '由谁使用', type: 'select', options: labels(), value: v.persona || 'service' }, { id: 'acc', label: '适用账号', type: 'select', options: [['*', '全部账号'], ...accounts()], value: v.accounts && !v.accounts.includes('*') ? v.accounts[0] : '*' },
    { id: 'from', label: '生效时间', type: 'datetime-local', value: local(now()) }, { id: 'to', label: '到期时间', type: 'datetime-local', value: local(v.to) }, { id: 'forever', label: '长期有效，不设到期时间', type: 'check', value: v.forever },
    { id: 'pub', label: '允许 AI 用来拟答，也允许公开引用', type: 'check', value: v.uses ? v.uses.public : true }, { id: 'reason', label: '变更原因', value: '' }] });
  const kbArgs = r => ({ type: r.type, body: C.mask(r.body).text, loc: r.loc, key: r.key, persona: r.persona, accounts: [r.acc], from: C.parseTime(r.from), to: r.to ? C.parseTime(r.to) : null, forever: r.forever, draft: r.pub, public: r.pub, reason: r.reason });
  // 改项目配置。演示项目看角色权限，其他项目只有网页所有者能改，数据库规则也这样限制。
  async function setProject(fn, what, action = 'members') {
    const env = S.env;
    if (env === 'demo') { C.need(ctx(), action); const r = await S.store.mutate(env, 'settings', 'main', null, cur => fn(cur || { id: 'main' }, proj())); put(env, 'settings', r); }
    else { if (!S.owner) throw new C.Denied('只有网页所有者能改项目设置'); const r = await S.store.mutate(env, 'projects', env, null, cur => { if (!cur) throw new Error('这个项目已不存在'); return fn(cur, C.project(cur)); }); S.projects = S.projects.map(p => p.id === env ? r : p); render(); }
    await S.store.audit(env, now(), me() ? me().name : '网页所有者', what);
  }
  const rowsOf = t => String(t || '').split(/\n/).map(x => x.trim()).filter(Boolean);
  const editDraft = (d, over) => { const x = dr(d); return act(d.id, 'saveDraft', Object.assign({ text: S.F[`e-${d.id}-${d.n}`] != null ? S.F[`e-${d.id}-${d.n}`] : x.text, persona: x.persona, cover: x.cover, cites: x.cites, notes: x.notes }, over)); };
  const people = c => members().filter(m => holds(m, 'task', C.acct(c)));

  const A = {
    async aicheck() { if (await E.check()) say('Agy 连上了'); },
    async aitry() {
      E.trying = true; render(); const t = Date.now();
      try { const r = await E.ask('只输出 JSON：{"ok":true}'); if (AI.parse(r.data).ok !== true) throw new Error('有回答，但格式不对'); say(`可以用。${r.via}，用时 ${Math.max(1, Math.round((Date.now() - t) / 1000))} 秒`); } finally { E.trying = ''; render(); }
    },
    kind(d) { S.flt.in = S.flt.in === d.k ? '' : d.k; mem.set('flt', S.flt); S.max = PAGE; render(); }, showmore() { S.max += PAGE; render(); }, halt: () => halt(),
    go(d) { S.view = d.v; history.replaceState(null, '', '#' + d.v); render(); },
    open(d) { S.open = d.id; render(); const e = $('#detail'); if (e) e.scrollTop = 0; },
    jump(d) { S.view = 'inbox'; S.open = d.id; render(); },
    back() { S.open = null; render(); },
    unfilter() { S.flt = {}; mem.set('flt', {}); render(); },
    async add() {
      if (!accounts().length) throw new Error('先在“设置”里添加账号');
      const L = mem.get('last-' + S.env) || {};
      const r = await form({ title: '录入留言', intro: '同一个作品下的留言可以一次粘贴多条，每行一条。不要带昵称，手机号和微信号会自动遮蔽。', ok: '下一步', fields: [
        { id: 'texts', label: '留言原文', type: 'area', required: true }, { id: 'acc', label: '账号', type: 'select', options: accounts(), value: L.acc },
        { id: 'work', label: '作品名称或编号', value: L.work, required: true, hint: '例如 第 8 期' }, { id: 'title', label: '作品标题，帮助 AI 找到对应素材', value: L.title },
        { id: 'day', label: '留言日期', type: 'date', required: true, value: C.fmt(now(), true) }, { id: 'fresh', label: '新旧', type: 'select', options: ['新增', '历史'] },
        { id: 'sure', label: '我看过原位置，这些留言确实在该作品下，并且还没有回复过', type: 'check' }] });
      if (!r) return;
      mem.set('last-' + S.env, { acc: r.acc, work: r.work, title: r.title });
      const [platform, ...rest] = r.acc.split('/');
      const rows = r.texts.split(/\n+/).map(x => x.trim()).filter(Boolean).map((text, i) => ({ line: i + 1, platform, account: rest.join('/'), work: r.work, cid: '', text, time: r.day, fresh: r.fresh, parent: '', workTitle: r.title, segs: '', replied: r.sure ? '否' : '未知' }));
      const saved = await doImport(rows, true);
      if (!saved || !r.sure) return;
      const out = []; for (const c of saved) out.push(await act(c.id, 'confirmSource', { replied: '否' }));
      autoRun(out);
    },
    async csv() {
      const r = await form({ title: '导入 CSV', intro: 'UTF-8 编码，表头依次为：' + C.CSV_HEAD.join('、') + '。已回复标记留空会先进入待核。没写时区的时间按北京时间。', ok: '检查内容', fields: [{ id: 'file', label: '选择文件', type: 'file' }, { id: 'txt', label: '或者直接粘贴 CSV 内容', type: 'area' }] });
      if (!r) return;
      const src = r.file ? await r.file.text() : r.txt; if (!src) throw new Error('没有选择文件，也没有粘贴内容');
      if (src.includes('\ufffd')) throw new Error('文件不是 UTF-8 编码，请另存为 UTF-8 后再导入');
      autoRun(await doImport(C.parseCSV(src)));
    },
    async seed() {
      await seedKb();
      const u = Demo.MEMBERS[0], plan = C.planImport(Demo.COMMENTS, [], Object.assign(ctx(), { user: u }));
      for (const c of plan.writes) put('demo', 'comments', await S.store.mutate('demo', 'comments', c.id, null, cur => cur || c));
      const dv = Demo.VIDEO(); put('demo', 'vsubs', await S.store.mutate('demo', 'vsubs', dv.part.id, null, cur => cur || dv.part)); put('demo', 'videos', await S.store.mutate('demo', 'videos', dv.video.id, null, cur => cur || dv.video));
      say('演示数据已载入');
    },
    async reset() {
      if (!await form({ title: '恢复初始演示数据', intro: '演示环境里的留言、草稿、任务和权限改动都会删除，再重新载入。其他项目不受影响。', ok: '删除并恢复', bad: true })) return;
      S.queue = []; S.open = null; await S.store.clear('demo', ['comments', 'kb', 'settings', 'members', 'audit', 'videos', 'vsubs']); S.vid = null;
      ['comments', 'kb', 'settings', 'members', 'audit', 'videos', 'vsubs'].forEach(n => S.data.demo[n] = []); S.F = {}; await A.seed(); render();
    },
    runall() { enqueue(mineComments().filter(x => x.state === '正常' && !x.gone && !x.purged && !x.analyzed && x.picked && can('analyze', C.acct(x))).map(c => c.id)); },
    async ai(d) { if (!cm(d).picked) await act(d.id, 'pick'); enqueue([d.id]); },
    async swap(d) {
      S.busy[d.id] = '正在换身份拟答'; render();
      try { await rewrite(d.id, d.p); } finally { delete S.busy[d.id]; render(); }
    },
    async source(d) {
      const c = cm(d), two = c.conflicts && c.conflicts.length;
      const r = await form({ title: '核对来源', intro: '到原平台找到这条评论，确认位置和有没有回复过。', fields: [{ id: 'replied', label: '有没有公开回复', type: 'select', options: [['否', '没有回复过'], ['是', '已经回复过']] }, { id: 'evidence', label: '已回复时，写明在哪里看到' }, ...(c.cid ? [] : [{ id: 'cid', label: '怎样找到原评论（选填）', hint: '例如 按时间排序第 3 条' }]), ...(two ? [{ id: 'use', label: '采用哪份原文', type: 'select', options: [['old', '现有原文'], ['new', '后来导入的原文']] }] : [])] });
      if (r) autoRun([await act(d.id, 'confirmSource', Object.assign({}, r, { cid: C.mask(r.cid).text }))]);
    },
    async additem(d) {
      const r = await form({ title: '人工添加问题', fields: [{ id: 'q', label: '对方在问什么', required: true }, { id: 'intent', label: '种类', type: 'select', options: Object.entries(C.INTENT), value: 'B' }, { id: 'persona', label: '由谁回答', type: 'select', options: labels(), value: 'content' }] });
      if (r) await act(d.id, 'addItem', r);
    },
    async edititem(d) {
      const i = cm(d).items.find(x => x.id === d.i);
      const r = await form({ title: '修改分类', intro: '修改后，现有草稿会失效，需要重新拟答。', fields: [{ id: 'q', label: '对方在问什么', value: i.q, required: true }, { id: 'intent', label: '种类', type: 'select', options: Object.entries(C.INTENT), value: i.intent }, { id: 'persona', label: '由谁回答', type: 'select', options: labels(), value: i.persona }, ...(i.status === '待人工' ? [] : [{ id: 'status', label: '接下来', type: 'select', options: [['待拟答', '可以回答'], ['待澄清', '要先问清楚']], value: i.status }])] });
      if (r) await act(d.id, 'editItem', Object.assign({}, r, { id: d.i }));
    },
    async aim(d) {
      const g = cm(d).aim, r = await form({ title: '修改预判', intro: '预判只给内部看。改好以后点“AI 重新拟答”，才会按新的预判来写。', fields: [{ id: 'k', label: '意图，对方想得到什么', type: 'select', options: Object.entries(C.AIM), value: g.k }, { id: 'why', label: '动机，可能为什么这样说（选填）', value: g.why }] });
      if (r) await act(d.id, 'setAim', r);
    },
    async transfer(d) { const r = await reason('转人工', '转交原因', [{ id: 'role', label: '交给', type: 'select', options: proj().roles.filter(r => r.actions.includes('task')).map(r => [r.key, r.name]) }, { id: 'due', label: '回查时间（选填）', type: 'datetime-local' }]); if (r) await act(d.id, 'transfer', { items: [d.i], reason: r.reason, role: r.role, due: r.due ? C.parseTime(r.due) : null }); },
    async noneed(d) { const r = await reason('标为无需答', '理由'); if (r) await act(d.id, 'settle', { id: d.i, as: '无需答', reason: r.reason }); },
    async holditem(d) { const r = await reason('暂缓这个问题'); if (r) await act(d.id, 'holdItem', { id: d.i, reason: r.reason }); },
    async reopen(d) { const r = await reason('重开这个问题'); if (r) await act(d.id, 'reopen', { id: d.i, reason: r.reason }); },
    async gone(d) { const r = await reason('原评论已删除', '怎样发现的'); if (r) await act(d.id, 'markGone', r); },
    async manual(d) {
      const c = cm(d), task = waiting(c) && can('task', C.acct(c)), why = task ? C.openTasks(c).filter(t => t.kind === '答复').map(t => t.reason).join('；') : '';
      const r = await form({ title: task ? '人工回复' : '自己写回复', intro: why && '转给真人的原因：' + why, fields: [{ id: 'persona', label: '署名', type: 'select', options: labels(true), value: 'staff' }, { id: 'text', label: '公开文案，署名会自动加在开头', type: 'area', required: true }], ok: '保存，等待审核' });
      if (r) await acts(d.id, Q.byHand(c, r.text, r.persona, task));
    },
    async savedraft(d) { await editDraft(d); delete S.F[`e-${d.id}-${d.n}`]; say('已保存为新版本'); render(); },
    undraft(d) { delete S.F[`e-${d.id}-${d.n}`]; const e = document.activeElement; if (e) e.blur(); render(); },
    async addcite(d) {
      const r = await form({ title: '补充依据', intro: '编号在“知识库”里查，素材段落也有编号，例如 S3-12。', fields: [{ id: 'id', label: '资料编号', required: true }, { id: 'quote', label: '引用的原文片段（选填）', type: 'area' }] });
      if (!r) return; const x = dr(d), k = ctx();
      const s = k.corpus[r.id] ? C.corpusSource(k.corpus[r.id]) : C.usable(k.kb, cm(d), k.now).find(y => y.id === r.id); if (!s) throw new Error('没有这份资料，或者它不能公开引用');
      await editDraft(d, { cites: x.cites.concat({ id: s.id, ver: s.ver, quote: r.quote, loc: s.loc }) });
    },
    async delcite(d) { const x = dr(d), r = await form({ title: '去掉一处依据', fields: [{ id: 'k', label: '选择', type: 'select', options: x.cites.map((y, i) => [String(i), `${y.id} ${(y.quote || '').slice(0, 20)}`]) }] }); if (r) await editDraft(d, { cites: x.cites.filter((_, i) => i !== +r.k) }); },
    async approve(d) {
      const c = cm(d), x = dr(d), cover = c.items.filter(i => !C.END.includes(i.status) && i.status !== '待人工').filter(i => { const v = S.F[`v-${d.id}-${d.n}-${i.id}`]; return v != null ? v : x.cover.includes(i.id); }).map(i => i.id);
      await act(d.id, 'approve', { n: +d.n, cover }); say('已批准。复制文案后回平台手动发布');
    },
    async sendback(d) { const r = await reason('退回草稿', '退回原因'); if (r) await act(d.id, 'sendBack', { n: +d.n, reason: r.reason }); },
    async hold(d) { const r = await reason('暂缓草稿'); if (r) await act(d.id, 'hold', { n: +d.n, reason: r.reason }); },
    async copy(d) {
      const c = cm(d), k = ctx(), t = dr(d).text; C.apply('copied', c, { n: +d.n }, k);
      try { await navigator.clipboard.writeText(t); } catch (e) { throw new Error('浏览器不允许自动复制，请选中文案手动复制'); }
      await act(d.id, 'copied', { n: +d.n }); say('已复制。发布后回来登记结果');
    },
    async posted(d) { const r = await form({ title: '登记已发布', intro: demo() ? '演示环境只登记模拟结果。' : '填写平台上实际显示的文字，登记后还要核验。', fields: [{ id: 'posted', label: '实际发出的文字', type: 'area', value: dr(d).text, required: true }] }); if (r) await act(d.id, 'report', { n: +d.n, status: '待核验', posted: r.posted }); },
    async unsure(d) { const r = await reason('结果不明', '发生了什么'); if (r) await act(d.id, 'report', { n: +d.n, status: '结果不明', note: r.reason }); },
    async failed(d) { const r = await reason('确认没发出去', '怎样确认的'); if (r) await act(d.id, 'report', { n: +d.n, status: '失败', note: r.reason }); },
    async verify(d) { const r = await form({ title: '核验发布结果', fields: [{ id: 'place', label: '确实在原评论下面', type: 'check' }, { id: 'content', label: '平台上的文字与登记的一致', type: 'check' }, { id: 'time', label: '发布时间', type: 'datetime-local', value: local(now()), required: true }], ok: '确认已发布' }); if (r) await act(d.id, 'verify', { n: +d.n, place: r.place, content: r.content, time: C.parseTime(r.time) }); },
    async qa(d) { const r = await form({ title: '抽审', fields: [{ id: 'k', label: '结论', type: 'select', options: ['切题且有依据', '套话', '漏答', '无依据承诺', '语气不当', '其他'] }] }); if (r) await act(d.id, 'qa', { n: +d.n, ok: r.k === '切题且有依据', tag: r.k }); },
    claim: d => act(d.id, 'claim', { t: d.t }), accept: d => act(d.id, 'accept', { t: d.t }), ack: d => act(d.id, 'ack', { t: d.t }),
    async due(d) { const t = cm(d).tasks.find(x => x.id === d.t), r = await form({ title: '设回查时间', fields: [{ id: 'due', label: '回查时间', type: 'datetime-local', value: local(t.due), required: true }, { id: 'next', label: '下一步', value: t.next }] }); if (r) await act(d.id, 'setDue', { t: d.t, due: C.parseTime(r.due), next: r.next }); },
    async handover(d) { const l = people(cm(d)).filter(m => m.id !== me().id); if (!l.length) throw new Error('没有其他人有经办权限'); const r = await form({ title: '交班', intro: '对方确认之前仍由你负责。', fields: [{ id: 'to', label: '交给', type: 'select', options: l.map(m => [m.id, m.name]) }, { id: 'note', label: '交代的事', type: 'area' }] }); if (r) await act(d.id, 'handover', { t: d.t, to: l.find(m => m.id === r.to), note: r.note }); },
    async assign(d) { const l = people(cm(d)); if (!l.length) throw new Error('没有人有经办权限'); const r = await form({ title: '指派任务', fields: [{ id: 'to', label: '交给', type: 'select', options: l.map(m => [m.id, m.name]) }] }); if (r) await act(d.id, 'assign', { t: d.t, to: l.find(m => m.id === r.to) }); },
    async finish(d) {
      const t = cm(d).tasks.find(x => x.id === d.t), fix = t.kind === '更正';
      const r = await form({ title: '填写处理结果', fields: [{ id: 'result', label: fix ? '怎样处理的' : '处理结果，退回拟答时会给 AI 参考', type: 'area', required: true }, { id: 'as', label: fix ? '更正结果' : '这个问题接下来', type: 'select', options: fix ? ['已更正', '无需更正', '无法再联系'] : [['待拟答', '资料已补齐，写回复'], ['已解答', '真人已经答复对方'], ['待澄清', '还要再问对方'], ['终止', '终止，不再答复']] }, ...(fix ? [] : [{ id: 'place', label: '真人答复时，写明在哪里答复的' }, { id: 'time', label: '真人答复的时间', type: 'datetime-local' }])] });
      if (r) await act(d.id, 'finish', { t: d.t, result: r.result, as: r.as, place: C.mask(r.place).text, time: r.time ? C.parseTime(r.time) : null });
    },
    async kbnew() { const n = list('kb').map(k => +(k.id.match(/^K(\d+)$/) || [])[1] || 0), r = await kbForm({}); if (r) { const id = 'K' + String(Math.max(0, ...n) + 1).padStart(2, '0'); await saveKb(id, 'propose', Object.assign(kbArgs(r), { id })); } },
    async kbver(d) { const k = list('kb').find(x => x.id === d.id), r = await kbForm(k.versions[k.versions.length - 1], d.id); if (r) await saveKb(d.id, 'propose', kbArgs(r)); },
    kbok: d => saveKb(d.id, 'confirm', { ver: +d.n }, `第 ${d.n} 版生效`),
    async kbno(d) { const r = await reason('退回资料'); if (r) await saveKb(d.id, 'reject', { ver: +d.n, reason: r.reason }, null); },
    async kboff(d) { const r = await reason('停用资料'); if (r) await saveKb(d.id, 'disable', r, '已停用'); },
    test: d => runTests(!!d.only), teststop() { S.testing = false; render(); },
    clock: d => { C.need(ctx(), 'pause'); const t = now() + d.d * 864e5; return setProject(s => Object.assign(s, { clock: t }), '演示时钟调到 ' + C.fmt(t), 'pause'); },
    async pause(d) {
      const on = proj().paused.includes(d.a);
      await setProject((s, p) => Object.assign(s, { paused: p.paused.filter(x => x !== d.a).concat(on ? [] : [d.a]) }), (on ? '恢复 ' : '暂停 ') + d.a, 'pause');
    },
    async retention() { const r = await form({ title: '留存期限', fields: [{ id: 'n', label: '录入多少天后可以清除', type: 'number', value: proj().retention, required: true }] }); if (!r) return; const n = Math.floor(+r.n); if (!(n > 0)) throw new Error('天数要大于 0'); await setProject(s => Object.assign(s, { retention: n }), `留存期限设为 ${n} 天`); },
    async basic() {
      const p = proj(), P = p.personas;
      const r = await form({ title: '项目信息', fields: [{ id: 'name', label: '项目名称', value: p.name, required: true }, { id: 'creator', label: '主理人对外称呼', value: p.creator }, { id: 'about', label: '账号定位，一句话', value: p.about, type: 'area' },
        { id: 'l1', label: '事务助手的署名，要带“AI”', value: P.service.label, required: true }, { id: 's1', label: '事务助手负责', value: P.service.scope, required: true }, { id: 'l2', label: '内容助手的署名，要带“AI”', value: P.content.label, required: true }, { id: 's2', label: '内容助手负责', value: P.content.scope, required: true }, { id: 'l3', label: '真人写回复时的署名', value: P.staff.label, required: true },
        { id: 'corpusName', label: '素材库名称', value: p.corpusName }, { id: 'maxLen', label: '回复建议字数上限', type: 'number', value: p.maxLen }] });
      if (!r) return; if (![r.l1, r.l2].every(x => /AI/i.test(x))) throw new Error('署名里要带“AI”，让人知道不是本人'); if (new Set([r.l1, r.l2, r.l3]).size < 3) throw new Error('三个署名不能一样'); if (/AI/i.test(r.l3)) throw new Error('真人的署名不要带“AI”');
      await setProject(s => Object.assign(s, { name: r.name, creator: r.creator, about: r.about, corpusName: r.corpusName || '素材库', maxLen: Math.max(20, Math.floor(+r.maxLen) || 100), personas: { service: { label: r.l1, scope: r.s1 }, content: { label: r.l2, scope: r.s2 }, staff: { label: r.l3 } } }), '修改项目信息');
    },
    async rules() {
      const p = proj(), r = await form({ title: '表达规则', intro: '每行写一条。', fields: [{ id: 'style', label: '写法要求', type: 'area', value: p.style.join('\n') }, { id: 'avoid', label: '不转述、转真人的内容', type: 'area', value: p.avoid.join('\n') }, { id: 'warn', label: '不建议出现的说法，可以写“说法：原因”，用 * 代表任意几个字', type: 'area', value: p.warnWords.map(w => w.word + (w.msg ? '：' + w.msg : '')).join('\n') }] });
      if (r) await setProject(s => Object.assign(s, { style: rowsOf(r.style), avoid: rowsOf(r.avoid), warnWords: rowsOf(r.warn).map(x => { const [word, ...m] = x.split(/[：:]/); return { word: word.trim(), msg: m.join('：').trim() }; }).filter(x => x.word) }), '修改表达规则');
    },
    async role(d) {
      const cur = d.k ? proj().roles.find(x => x.key === d.k) : { name: '', actions: ['view'] };
      const r = await form({ title: d.k ? '修改角色' : '添加角色', intro: '勾选这个角色可以做的动作。', fields: [{ id: 'name', label: '角色名称', value: cur.name, required: true }, ...Object.entries(C.ACTIONS).map(([k, v]) => ({ id: 'a_' + k.replace('.', '_'), label: v, type: 'check', value: cur.actions.includes(k) })), ...(d.k ? [{ id: 'del', label: '删除这个角色', type: 'check' }] : [])] });
      if (!r) return; const actions = Object.keys(C.ACTIONS).filter(k => r['a_' + k.replace('.', '_')]);
      if (r.del) {
        if (members().some(m => m.grants.some(g => g.role === d.k))) throw new Error('还有成员在用这个角色，先改成员权限');
        if (Object.values(proj().routes).includes(d.k)) throw new Error('转交规则还指向这个角色，先改转交规则');
        if (list('comments').some(c => C.openTasks(c).some(t => t.role === d.k))) throw new Error('这个角色还有没完成的任务');
      }
      const key = d.k || C.uid('r');
      if (!r.del && Object.values(proj().routes).includes(key) && !actions.includes('task')) throw new Error('转交规则指向这个角色，要保留“处理任务”');
      await setProject((s, p) => Object.assign(s, { roles: r.del ? p.roles.filter(x => x.key !== key) : d.k ? p.roles.map(x => x.key === key ? { key, name: r.name, actions } : x) : p.roles.concat({ key, name: r.name, actions }) }), `${r.del ? '删除' : '保存'}角色 ${r.name}：${actions.map(k => C.ACTIONS[k]).join('、')}`);
    },
    roleadd: () => A.role({}),
    async routes() {
      const p = proj(), o = p.roles.filter(x => x.actions.includes('task')).map(x => [x.key, x.name]);
      const r = await form({ title: '转交规则', intro: '遇到这些情况时，任务先交给哪个角色。', fields: Object.keys(C.ROUTES).map(k => ({ id: k, label: TRIG(k), type: 'select', options: o, value: p.routes[k] })) });
      if (r) await setProject(s => Object.assign(s, { routes: r }), '修改转交规则');
    },
    async newproject() {
      if (!S.owner) throw new C.Denied('只有网页所有者能新建项目');
      const r = await form({ title: '新建运营项目', intro: '每个项目有自己的账号、署名、素材、规则和成员。', fields: [{ id: 'name', label: '项目名称', required: true }, { id: 'creator', label: '主理人对外称呼' }, { id: 'about', label: '账号定位，一句话', type: 'area' }], ok: '新建' });
      if (!r) return; const id = C.uid('p'), P = C.PROJECT;
      const p = await S.store.mutate('', 'projects', id, 0, () => ({ id, name: r.name, creator: r.creator, about: r.about, active: false, accounts: [], paused: [], retention: P.retention, createdAt: Date.now() }));
      if (!S.projects.some(x => x.id === id)) S.projects = S.projects.concat(p);
      enter(id); S.view = 'inbox'; render();
    },
    async corpus() {
      C.need(ctx(), 'kb.confirm');
      const r = await form({ title: '导入素材', intro: 'Markdown 或纯文本，UTF-8 编码。按标题分节，没有标题也可以。同名素材会整份替换。', ok: '导入', fields: [{ id: 'name', label: '素材名称', required: true }, { id: 'file', label: '选择文件', type: 'file' }, { id: 'txt', label: '或者直接粘贴', type: 'area' }, { id: 'skip', label: '标题含这些词的整节不收录，每行一个', type: 'area' }, { id: 'sure', label: '这份素材可以公开引用', type: 'check' }] });
      if (!r) return; if (!r.sure) throw new Error('确认可以公开引用后才能导入');
      const src = r.file ? await r.file.text() : r.txt; if (!src) throw new Error('没有选择文件，也没有粘贴内容'); if (src.includes('\ufffd')) throw new Error('文件不是 UTF-8 编码，请另存后再导入');
      const mine = list('corpus').filter(x => x.book === r.name), other = list('corpus').filter(x => x.book !== r.name), nums = other.flatMap(x => x.chunks.map(y => +(y.id.match(/^S(\d+)-/) || [])[1] || 0)), start = nums.reduce((a, b) => Math.max(a, b), 0);
      const chunks = C.splitCorpus(src, { skip: rowsOf(r.skip), start }); if (!chunks.length) throw new Error('没有可以收录的内容');
      const pid = S.env, key = 'b' + C.hash(r.name), parts = []; let size = 0;
      for (const x of chunks) { const n = JSON.stringify(x).length * 3; if (!parts.length || size + n > 180000) { parts.push([]); size = 0; } parts[parts.length - 1].push(x); size += n; }
      for (let i = 0; i < parts.length; i++) put(pid, 'corpus', await S.store.mutate(pid, 'corpus', `${key}-${String(i).padStart(3, '0')}`, null, () => ({ id: `${key}-${String(i).padStart(3, '0')}`, book: r.name, chunks: parts[i] })));
      const extra = mine.filter(x => !(x.id.startsWith(key) && +x.id.slice(-3) < parts.length)); for (const x of extra) await S.store.remove(pid, 'corpus', x.id);
      S.data[pid].corpus = S.data[pid].corpus.filter(x => !extra.some(y => y.id === x.id)); await audit(`导入素材 ${r.name}，${chunks.length} 段`); say(`已导入 ${chunks.length} 段`); render();
    },
    async corpusdel(d) {
      C.need(ctx(), 'kb.confirm'); if (!await form({ title: '移除素材', intro: `“${d.b}”会从本项目删除。引用过它的未发布草稿要重新拟答。`, ok: '删除', bad: true })) return;
      const pid = S.env; for (const x of list('corpus').filter(y => y.book === d.b)) await S.store.remove(pid, 'corpus', x.id);
      S.data[pid].corpus = S.data[pid].corpus.filter(x => x.book !== d.b); await audit('移除素材 ' + d.b); render();
    },
    async testadd() { const r = await form({ title: '添加测试题', fields: [{ id: 'text', label: '测试留言', type: 'area', required: true }, { id: 'title', label: '作品标题（选填）' }, { id: 'expect', label: '期望', type: 'select', options: Object.entries(AI.EXPECT) }] }); if (r) await setProject((s, p) => Object.assign(s, { tests: p.tests.concat({ id: '题' + (p.tests.reduce((m, t) => Math.max(m, +(t.id.match(/\d+/) || [0])[0]), 0) + 1), text: C.mask(r.text).text, title: r.title, expect: r.expect }) }), '添加测试题'); },
    testdel: d => setProject((s, p) => Object.assign(s, { tests: p.tests.filter(t => t.id !== d.t) }), '删除测试题 ' + d.t),
    async purge() {
      const l = mineComments().filter(c => !c.purged && c.importedAt + proj().retention * 864e5 <= now());
      if (!await form({ title: `清除 ${l.length} 条留言的正文`, intro: '原文、草稿和任务说明会永久删除，只保留时间、操作人和状态。这一步不能撤销。', ok: '永久清除', bad: true })) return;
      for (const c of l) await act(c.id, 'purge'); await audit(`清除 ${l.length} 条到期留言`); say(`已清除 ${l.length} 条`);
    },
    async account() {
      const r = await form({ title: '添加账号', fields: [{ id: 'p', label: '平台', type: 'select', options: C.PLATFORMS }, { id: 'n', label: '账号名称', required: true }] }); if (!r) return;
      const a = r.p + '/' + r.n.replace(/\//g, ''); await setProject((s, p) => Object.assign(s, { accounts: [...new Set([...p.accounts, a])] }), '添加账号 ' + a);
    },
    async member(d) {
      const isDemo = demo(); if (isDemo) C.need(ctx(), 'members'); else if (!S.owner) throw new C.Denied('只有网页所有者能改成员');
      let id = d.id, m = members().find(x => x.id === id);
      if (!id) {
        const q = await form({ title: '添加成员', intro: '对方要先能打开这个网页，请在网页右上角分享给对方，权限选 Contributor。', fields: [{ id: 'q', label: '搜索姓名', required: true }], ok: '搜索' }); if (!q) return;
        const hit = S.user ? await S.user.search(q.q) : []; if (!hit.length) throw new Error('没有找到这个人');
        const p = await form({ title: '选择成员', fields: [{ id: 'id', label: '成员', type: 'select', options: hit.map(x => [x.id, x.name || '未命名']) }] }); if (!p) return;
        id = p.id; m = members().find(x => x.id === id) || { id, name: (hit.find(x => x.id === id) || {}).name || '', grants: [] };
      }
      const g = m.grants[0] || { accounts: ['*'], to: null };
      const r = await form({ title: '成员权限', fields: [{ id: 'name', label: '在工作台显示的称呼', value: m.name, required: true }, ...proj().roles.map(x => ({ id: 'r_' + x.key, label: x.name, type: 'check', value: m.grants.some(y => y.role === x.key) })), { id: 'acc', label: '账号范围', type: 'select', options: [['*', '全部账号'], ...accounts()], value: g.accounts[0] }, { id: 'to', label: '权限到期（选填）', type: 'datetime-local', value: local(g.to) }] });
      if (!r) return; const by = me().name, t = now();
      const grants = proj().roles.map(x => x.key).filter(k => r['r_' + k]).map(role => ({ role, accounts: [r.acc], from: null, to: r.to ? C.parseTime(r.to) : null, by, at: t }));
      if (isDemo && !list('members').length) for (const x of Demo.MEMBERS) await S.store.mutate('demo', 'members', x.id, null, c => c || C.clone(x));
      const saved = await S.store.mutate(S.env, 'members', id, null, () => ({ id, name: r.name, grants }));
      await audit(`${r.name} 的权限改为：${grants.map(x => roleN(x.role)).join('、') || '无'}`); put(S.env, 'members', saved);
    },
    async activate() {
      if (!S.owner) throw new C.Denied('只有网页所有者能启用');
      const p = proj(), env = S.env, has = p.accounts.length;
      const r = await form({ title: '启用 ' + p.name, ok: '启用', fields: [
        { id: 'name', label: '你在工作台显示的称呼', required: true }, ...(has ? [] : [{ id: 'pf', label: '平台', type: 'select', options: C.PLATFORMS }, { id: 'acc', label: '账号名称，更多账号启用后在设置里添加', required: true }]), { id: 'days', label: '留言原文保留多少天', type: 'number', value: p.retention },
        { id: 'd1', label: '我有权处理这些账号的公开留言', type: 'check' }, { id: 'd2', label: `主理人同意用素材库公开回复，并接受“${lab('service')}”“${lab('content')}”和“${lab('staff')}”这几个署名`, type: 'check' },
        { id: 'd4', label: '每条回复都由真人审核，并在平台逐条手动发布', type: 'check' }, { id: 'd5', label: '同意把去掉昵称和联系方式的留言交给选定的 AI（谷歌 Agy 或 Claude）归类和拟答，并保存在这个网页的数据库里', type: 'check' }] });
      if (!r) return; if (!(r.d1 && r.d2 && r.d4 && r.d5)) throw new Error('四项都确认后才能启用');
      const t = Date.now(), m = { id: S.me, name: r.name, grants: p.roles.map(x => ({ role: x.key, accounts: ['*'], from: null, to: null, by: '网页所有者', at: t })) };
      put(env, 'members', await S.store.mutate(env, 'members', S.me, null, () => m));
      await setProject(s => Object.assign(s, { active: true, accounts: has ? s.accounts : [r.pf + '/' + r.acc.replace(/\//g, '')], retention: Math.max(1, Math.floor(+r.days) || 90), confirmed: { by: r.name, at: t, items: ['账号授权', '素材和署名', '人工审核和发布', '数据处理'] } }), '启用项目');
      S.view = 'inbox'; render();
    },
  };

  Object.assign(A, V.actions, Q.actions);

  // ---- 事件 ----
  const working = new Set();
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const d = Object.assign({}, b.dataset), k = JSON.stringify(d); if (working.has(k)) return;
    working.add(k); run(async () => A[d.act](d)).finally(() => working.delete(k));
  });
  document.addEventListener('compositionstart', () => composing = true);
  document.addEventListener('compositionend', e => { composing = false; onInput(e); if (pend) { pend = false; render(); } });
  let typeT;
  function onInput(e) {
    const t = e.target; if (composing || !t.id || t.closest('#modal')) return;
    if (t.dataset.line) S.F[t.id] = t.value;
    else if (t.dataset.draft) { S.F[t.id] = t.value; clearTimeout(typeT); typeT = setTimeout(render, 400); }
    else if (t.dataset.f) { S.flt[t.dataset.f] = t.value; mem.set('flt', S.flt); clearTimeout(typeT); typeT = setTimeout(render, 200); }
    else if (t.id === 'corq') { S.corQ = t.value.trim(); clearTimeout(typeT); typeT = setTimeout(render, 300); }
    else if (t.dataset.cover) S.F[t.id] = t.checked;
    else if (t.dataset.r) { S.F[t.id] = t.value; render(); }
  }
  document.addEventListener('input', onInput);
  document.addEventListener('change', e => {
    if (e.target.id === 'env') { if (e.target.value === '+') { e.target.value = S.env; run(() => A.newproject()); } else { enter(e.target.value); render(); } }
    if (e.target.id === 'ai-from') { E.set({ from: e.target.value }); if (e.target.value === 'agy' && E.agy.state !== 'ok') E.check(); }
    if (e.target.id === 'ai-model') E.set({ model: e.target.value });
    if (e.target.id === 'who') { S.who = e.target.value; S.F = {}; mem.set('who', S.who); render(); }
  });
  document.addEventListener('toggle', e => { if (e.target.id === 'more') S.more = e.target.open; }, true);
  const route = () => { const v = location.hash.slice(1); S.view = VIEWS[v] ? v : 'inbox'; };
  window.addEventListener('hashchange', () => { route(); render(); });

  // 进入一个项目：只订阅当前项目的数据
  let leave = null, inside = null;
  function enter(pid) {
    if (inside === pid) return;
    if (leave) leave(); inside = pid; S.testing = false; S.test = null;
    if (S.env !== pid) { S.vid = null; S.open = null; S.F = {}; }
    S.env = pid; S.max = PAGE; S.queue = []; S.errs = {}; S.busy = {}; S.corQ = ''; S.ready[pid] = false; if (!S.data[pid]) S.data[pid] = {}; mem.set('env', pid);
    const got = new Set();
    leave = S.store.watch(pid, (name, docs, cached) => {
      if (inside !== pid) return;
      // 自己刚写的版本可能比推送新，保留较新的
      const old = new Map((S.data[pid][name] || []).map(x => [x.id, x]));
      S.data[pid][name] = docs.map(x => { const o = old.get(x.id); return o && o.v > x.v ? o : x; });
      if (!cached) got.add(name); if (got.size === Store.NAMES.length) S.ready[pid] = true;
      render();
    }, e => say(explain(e), true));
  }

  // ---- 启动 ----
  async function start(saved) {
    route(); if (saved && saved.F) { S.F = saved.F; S.open = saved.open; S.vid = saved.vid; }
    const hot = window.claude && window.claude.hot; if (hot && hot.snapshot) hot.snapshot(() => ({ F: S.F, open: S.open, vid: S.vid }));
    render();
    if (!window.claude || !window.claude.use) { S.fatal = '请在 claude.ai 里打开这个网页。'; render(); return; }
    claude.use('sample').then(x => { S.sample = x; render(); });
    claude.use('downloads').then(x => { S.downloads = x; render(); });
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db) { S.fatal = '读不到数据。请登录 claude.ai 后重新打开；如果是别人分享给你的，请对方确认你的权限。'; render(); return; }
    S.user = user; if (user) { S.me = await user.id(); S.owner = !!(await user.isOwner()); }
    S.store = Store.open(db, 'tab-' + Math.random().toString(36).slice(2));
    S.store.watchProjects((docs, cached) => {
      const old = new Map(S.projects.map(x => [x.id, x]));
      S.projects = docs.filter(x => x.id).map(x => { const o = old.get(x.id); return o && o.v > x.v ? o : x; }).sort((a, b) => a.name < b.name ? -1 : 1);
      if (!cached) { S.projReady = true; if (!demo() && !S.projects.some(p => p.id === S.env)) enter('demo'); }
      render();
    }, e => say(explain(e), true));
    enter(S.env); Q.ready(); E.check();
    setTimeout(() => { if (!S.ready[S.env]) { say('数据还没读到，请检查网络，会继续重试', true); } }, 10000);
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data);
}
