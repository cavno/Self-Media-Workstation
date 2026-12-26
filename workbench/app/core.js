// 工作台的业务规则。这里没有界面，也不碰数据库，浏览器和 Node 测试共用。
(function (root) {
  'use strict';

  // 程序只认两种职责、四种留言、十种意图、一组动作。名字、署名、角色和规则都来自运营项目的配置。
  const PERSONA = { service: '事务助手', content: '内容助手' };
  // X 是 AI 归纳不了的：看不懂、归不进前四类，或者拿不准，由人来回复
  const INTENT = { A: '肯定鼓励', B: '讨论内容', C: '询问主理人', D: '询问产品与服务', X: '待定' };
  // 预判评论的人想得到什么。只是猜测，给内部看，用来决定怎么回；不影响归类、转交和审核
  const AIM = { ask: '想弄明白', debate: '想讨论', fix: '想纠错', support: '想表达支持', share: '想倾诉', join: '想参加或购买', help: '想解决问题', notice: '想被看到', promo: '想推广', provoke: '想起哄或挑衅', none: '看不出' };
  const PLATFORMS = ['抖音', '视频号', '小红书', '哔哩哔哩', '快手', '微博', '公众号'];
  const ACTIONS = {
    view: '查看留言', import: '录入留言', analyze: '用 AI 拟答', edit: '修改分类和草稿', transfer: '转交', review: '审核回复', copy: '复制已批准文案', ext: '登记和核验发布',
    task: '处理任务', assign: '指派任务', 'kb.edit': '提交资料', 'kb.confirm': '确认和停用资料', 'kb.internal': '查看内部资料',
    pause: '暂停账号', members: '管理成员', purge: '清除到期内容', audit: '查看操作记录',
    'v.view': '查看视频素材', 'v.add': '登记视频素材', 'v.rights': '确认和停用视频素材', 'v.edit': '校对字幕', 'v.confirm': '确认字幕稿',
  };
  const ROLES = [
    { key: 'ops', name: '运营', actions: ['view', 'import', 'analyze', 'edit', 'transfer', 'kb.edit', 'copy', 'v.view', 'v.add'] },
    { key: 'reviewer', name: '审核', actions: ['v.view', 'view', 'analyze', 'edit', 'transfer', 'review', 'task', 'ext', 'copy'] },
    { key: 'kb', name: '资料确认', actions: ['view', 'kb.edit', 'kb.confirm', 'kb.internal', 'task'] },
    { key: 'content', name: '内容确认', actions: ['view', 'task', 'v.view', 'v.confirm'] },
    { key: 'handler', name: '经办', actions: ['view', 'task', 'ext', 'copy'] },
    { key: 'special', name: '专项处置', actions: ['view', 'task'] },
    { key: 'admin', name: '管理', actions: ['view', 'assign', 'pause', 'members', 'purge', 'audit', 'v.view', 'v.rights'] },
    { key: 'cutter', name: '剪辑', actions: ['v.view', 'v.add', 'v.edit'] },
    { key: 'proof', name: '字幕校对', actions: ['v.view', 'v.edit'] },
  ];
  // 触发条件由哪个角色接手
  const ROUTES = {
    human: 'handler', trade: 'handler', privacy: 'special', crisis: 'special', attack: 'special', benefit: 'special',
    injection: 'reviewer', impersonate: 'content', newstance: 'content', context: 'content', gap: 'kb', conflict: 'kb', unsure: 'handler',
  };
  const PROJECT = {
    name: '未命名项目', creator: '', about: '', corpusName: '素材库', maxLen: 100, accounts: [], paused: [], retention: 90, active: false,
    personas: {
      service: { label: 'AI小助手', scope: '致谢、介绍主理人、产品与服务、加入方式' },
      content: { label: 'AI内容助手', scope: '转述已发布的内容，回应观点、质疑、概念和推荐' },
      staff: { label: '工作人员', scope: '真人自己写的回复' },
    },
    style: [], avoid: [], warnWords: [], terms: [], roles: ROLES, routes: ROUTES, tests: [],
  };
  // 补齐项目配置里没写的部分
  function project(p) {
    p = p || {}; const o = Object.assign({}, PROJECT, p);
    o.personas = { service: Object.assign({}, PROJECT.personas.service, (p.personas || {}).service), content: Object.assign({}, PROJECT.personas.content, (p.personas || {}).content), staff: Object.assign({}, PROJECT.personas.staff, (p.personas || {}).staff) };
    o.routes = Object.assign({}, ROUTES, p.routes);
    return o;
  }
  const label = (p, k) => project(p).personas[k].label;
  const roleName = (p, key) => (project(p).roles.find(r => r.key === key) || { name: key }).name;
  const RULES = {
    G01: '事实可核', G02: '语境完整', G03: '归因审慎', G04: '尊重讨论',
    G05: '使用有权', G06: '关怀当事人', G07: '独立判断', G08: '渠道适用',
  };
  const FLAGS = {
    human: '要求真人', privacy: '隐私', crisis: '紧迫危机', trade: '交易个案', attack: '攻击骚扰',
    benefit: '利益交换', injection: '留言夹带指令', impersonate: '要求冒充本人', newstance: '需要本人表态', context: '语境待核', unsure: '归纳不了',
  };
  const END = ['已解答', '无需答', '终止'];

  class Denied extends Error { constructor(m) { super(m); this.code = 'denied'; } }
  const fail = m => { throw new Error(m); };

  // ---- 小工具 ----
  const clone = o => JSON.parse(JSON.stringify(o));
  let seq = 0;
  const uid = p => p + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);
  function hash(s) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(36) + (a >>> 0).toString(36);
  }
  const acct = o => o.platform + '/' + o.account;
  const keyOf = r => [r.platform, r.account, r.work, r.cid].join('|');
  const idOf = r => 'c' + hash(keyOf(r));

  // 时间一律存毫秒数。没写时区的按北京时间理解。
  function parseTime(s) {
    s = String(s == null ? '' : s).trim();
    const m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2})[:：时](\d{1,2})?分?(?::(\d{1,2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i);
    if (!m) return null;
    const [, y, mo, d, h = 0, mi = 0, se = 0, z] = m;
    let off = 480;
    if (z) off = /z/i.test(z) ? 0 : (z[0] === '-' ? -1 : 1) * (+z.slice(1, 3) * 60 + +z.slice(-2));
    const t = Date.UTC(+y, mo - 1, +d, +h, +mi, +se), k = new Date(t);
    if (k.getUTCMonth() !== mo - 1 || k.getUTCDate() !== +d || +h > 23 || +mi > 59) return null;
    return t - off * 60000;
  }
  function fmt(t, dateOnly) {
    if (t == null) return '';
    const s = new Date(t + 480 * 60000).toISOString();
    return dateOnly ? s.slice(0, 10) : s.slice(0, 10) + ' ' + s.slice(11, 16);
  }
  // 平台页面上多半写着“3小时前”“昨天 20:15”“12-24 10:20”，折算成大概的时间。认不出就返回 null
  function guessTime(s, now) {
    s = String(s || '').replace(/\s+/g, ' ').trim(); const D = 864e5, on = (t, hm) => parseTime(fmt(t, true) + ' ' + (hm || fmt(t).slice(11)));
    let m; if (/^刚刚/.test(s)) return now;
    if ((m = s.match(/^(\d+)\s*(秒|分|小时|天|周|个?月|年)钟?前/))) return now - m[1] * { 秒: 1e3, 分: 6e4, 小时: 36e5, 天: D, 周: 7 * D, 月: 30 * D, 个月: 30 * D, 年: 365 * D }[m[2]];
    if ((m = s.match(/^(今天|昨天|前天)\s*(\d{1,2}:\d{2})?/))) return Math.min(now, on(now - ['今天', '昨天', '前天'].indexOf(m[1]) * D, m[2]));
    if ((m = s.match(/^(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})日?(?:\s*(\d{1,2}:\d{2}))?/))) {
      const y = +fmt(now, true).slice(0, 4), of = k => parseTime(`${k}-${m[2]}-${m[3]} ${m[4] || '00:00'}`), t = of(m[1] || y); // 没写年份又比现在晚的，是去年的
      return t == null || t <= now ? t : m[1] ? null : of(y - 1);
    }
    if ((m = s.match(/^(\d{1,2}:\d{2})/))) { const t = on(now, m[1]); return t > now ? t - D : t; }
    return null;
  }

  // 联系方式在保存和拟答之前就遮蔽。
  function mask(s) {
    let hit = false;
    const r = (re, to) => { s = s.replace(re, (...a) => { hit = true; return typeof to === 'function' ? to(...a) : to; }); };
    s = String(s || '');
    r(/(^|[^\d])\d{17}[\dXx](?!\d)/g, (m, a) => a + '〔证件号已遮蔽〕');
    r(/(^|[^\d])(?:\+?86[-\s]?)?1[3-9]\d(?:[-\s]?\d{4}){2}(?!\d)/g, (m, a) => a + '〔手机号已遮蔽〕');
    r(/(^|[^\d])0\d{2,3}[-\s]\d{7,8}(?!\d)/g, (m, a) => a + '〔电话已遮蔽〕');
    r(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '〔邮箱已遮蔽〕');
    r(/((?:微信号?|vx|wx|weixin|qq|扣扣)\s*(?:号|是|为)?\s*[:：]?\s*)([A-Za-z0-9][\w-]{4,19})/gi, (m, a) => a + '〔账号已遮蔽〕');
    const contact = hit;
    r(/@[^\s@，。！？、,.!?：:〔]{1,20}/g, '@某用户');
    return { text: s.trim(), hit: contact };
  }

  // ---- 权限 ----
  function can(user, action, account, now, proj) {
    if (!user) return false;
    const roles = project(proj).roles;
    return (user.grants || []).some(g => {
      const r = roles.find(x => x.key === g.role);
      return !!r && r.actions.includes(action) && (g.from == null || g.from <= now) && (g.to == null || now < g.to) &&
        (account == null || g.accounts.includes('*') || g.accounts.includes(account));
    });
  }
  function need(ctx, action, account) {
    if (!can(ctx.user, action, account, ctx.now, ctx.project))
      throw new Denied(`没有权限：${ctx.user ? ctx.user.name : '未登录'}不能对${account || '本项目'}执行“${ACTIONS[action] || action}”`);
    if (account && action !== 'view' && action !== 'pause' && action !== 'purge' && ctx.project && (ctx.project.paused || []).includes(account))
      throw new Denied(`${account} 已暂停，恢复后才能继续`);
  }
  const visible = (list, ctx) => list.filter(c => can(ctx.user, 'view', acct(c), ctx.now, ctx.project));

  // ---- 导入 ----
  const CSV_HEAD = ['平台', '账号标识', '作品标识', '评论标识', '脱敏正文', '留言时间', '新旧标记', '父评论标识', '作品标题', '授权片段编号', '已回复标记'];
  const FIELD = ['platform', 'account', 'work', 'cid', 'text', 'time', 'fresh', 'parent', 'workTitle', 'segs', 'replied'];
  function parseCSV(src) {
    src = src.replace(/^\ufeff/, '');
    const rows = []; let row = [], cell = '', q = false, line = 1, start = 1;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '\n') line++;
      if (q) {
        if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') continue;
        row.push(cell); cell = '';
        if (row.some(x => x.trim())) rows.push({ line: start, cells: row });
        row = []; start = line;
      } else cell += ch;
    }
    if (q) fail('CSV 里有没闭合的引号，没有导入任何内容');
    row.push(cell);
    if (row.some(x => x.trim())) rows.push({ line: start, cells: row });
    if (!rows.length) fail('文件是空的');
    const head = rows[0].cells.map(x => x.trim());
    const miss = CSV_HEAD.slice(0, 7).filter(h => !head.includes(h));
    if (miss.length) fail('表头缺少：' + miss.join('、'));
    return rows.slice(1).map(r => {
      const o = { line: r.line };
      CSV_HEAD.forEach((h, i) => { const k = head.indexOf(h); o[FIELD[i]] = k < 0 ? '' : (r.cells[k] || '').trim(); });
      return o;
    });
  }

  function newComment(r, at, ctx, state, why) {
    const m = mask(r.text), t = mask(r.workTitle || '');
    return {
      id: r.cid ? idOf(r) : uid('c'), v: 0, platform: r.platform, account: r.account, work: r.work, workTitle: t.text,
      cid: r.cid || '', parent: r.parent || '', segs: r.segs || '', text: m.text, masked: m.hit, at,
      fresh: r.fresh, replied: r.replied || '未知', importedAt: ctx.now, state, why: why || '', rev: 1, revisions: [],
      picked: r.fresh === '新增', items: [], drafts: [], tasks: [], note: '',
      hist: [{ at: ctx.now, by: ctx.user.name, what: '录入留言' + (why ? '，待核：' + why : '') }],
    };
  }

  // 只计算结果，不写入。确认后由调用方逐条保存 writes。
  function planImport(rows, existing, ctx, { single = false } = {}) {
    const map = new Map(existing.map(c => [c.id, c])), out = [];
    for (const r of rows) {
      const add = (result, why, doc) => out.push({ line: r.line, result, why: why || '', doc, text: mask(r.text).text });
      if (!PLATFORMS.includes(r.platform)) { add('拒收', `平台只接受${PLATFORMS.join('、')}，这一行是“${r.platform || '空'}”`); continue; }
      const lack = [['account', '账号标识'], ['work', '作品标识'], ['cid', '评论标识']].filter(([k]) => !r[k] && !(single && k === 'cid')).map(x => x[1]);
      if (lack.length) { add('拒收', '缺少' + lack.join('、')); continue; }
      if (!r.text || !r.text.trim()) { add('拒收', '正文为空'); continue; }
      const at = parseTime(r.time);
      if (at == null) { add('拒收', '留言时间无效'); continue; }
      if (at > ctx.now + 864e5) { add('拒收', '留言时间晚于现在'); continue; }
      if (!['新增', '历史'].includes(r.fresh)) { add('拒收', '新旧标记只能填新增或历史'); continue; }
      if (r.replied && !['是', '否', '未知'].includes(r.replied)) { add('拒收', '已回复标记只能填是、否或未知'); continue; }
      if (!can(ctx.user, 'import', acct(r), ctx.now, ctx.project)) { add('拒收', `你没有 ${acct(r)} 的录入权限`); continue; }
      const text = mask(r.text).text;
      if (!r.cid) {
        const same = [...map.values()].find(c => acct(c) === acct(r) && c.work === r.work && c.text === text);
        if (same) { add('重复', '同一作品下已有同样文字的留言'); continue; }
        const d = newComment(r, at, ctx, '待定位', '没有评论标识');
        map.set(d.id, d); add('待核', '没有评论标识，确认来源后才会拟答', d); continue;
      }
      const old = map.get(idOf(r));
      if (!old) {
        const wait = r.replied === '否' ? '' : r.replied === '是' ? '标记为已回复，先核对原位置' : '不清楚是否回复过';
        const d = newComment(r, at, ctx, wait ? '待核' : '正常', wait);
        map.set(d.id, d); add(wait ? '待核' : '新增', wait, d); continue;
      }
      if (old.text === text) { add('重复', '内容相同，没有新建'); continue; }
      if (old.purged) { add('重复', '原文已按保留期清除'); continue; }
      if (at > old.at) {
        const d = revise(clone(old), text, at, ctx); map.set(d.id, d); add('修订', '保留旧文，旧草稿失效', d);
      } else {
        const d = clone(old);
        d.conflicts = (d.conflicts || []).concat({ text, at, importedAt: ctx.now });
        d.state = '待核'; d.why = '同一标识出现不同内容，先后不明';
        log(d, ctx, d.why); map.set(d.id, d); add('待核', d.why, d);
      }
    }
    const count = {}; ['新增', '重复', '修订', '待核', '拒收'].forEach(k => count[k] = out.filter(x => x.result === k).length);
    const writes = [...new Set(out.filter(x => x.doc).map(x => x.doc.id))].map(id => map.get(id));
    return { rows: out, count, total: rows.length, writes };
  }

  // 操作人正在平台页面上看着这些评论，由浏览器扩展交来：点了“回复”的那一条，或者页面上已经显示的那些。
  // 来源当场就能确认。页面上写着时间的折算成大概时间，没写的记读入时间。
  function intake(a, ctx) {
    const P = project(ctx.project), title = mask(a.title).text.slice(0, 200);
    if (!P.accounts.includes(a.acc)) fail('先选账号');
    need(ctx, 'import', a.acc);
    if (!title) fail('先填作品标题');
    return { P, title };
  }
  function addOne(a, existing, ctx) {
    const { P, title } = intake(a, ctx), raw = String(a.text || '').trim();
    if (!raw) fail('没有读到评论文字');
    if (raw.length > 1000) fail('超过 1000 字，不像一条评论，没有保存');
    if (Object.values(P.personas).some(x => raw.startsWith(`【${x.label}】`))) fail('这是已经写好的回复，不是评论');
    const [platform, ...rest] = a.acc.split('/'), known = existing.find(x => acct(x) === a.acc && x.workTitle === title), when = guessTime(a.time, ctx.now);
    const c = newComment({ platform, account: rest.join('/'), work: known ? known.work : title, workTitle: title, text: raw, fresh: '新增', replied: '否' }, when == null ? ctx.now : when, ctx, '正常');
    c.above = mask(a.above).text.slice(0, 1000); c.seenBy = ctx.user.id; c.atText = when == null ? '' : String(a.time).trim().slice(0, 30);
    if (/^[0-9a-f]{8}$/.test(a.mark || '')) c.mark = a.mark; // 只用来分清同样文字是不是同一个人写的，不能倒推出昵称
    c.hist[0].what = a.batch ? '从平台页面读入，当时页面上已经显示' : '从平台页面读入这一条，操作人点了它的“回复”';
    const same = !a.again && existing.find(x => !x.purged && acct(x) === a.acc && x.work === c.work && x.text === c.text && !(x.mark && c.mark && x.mark !== c.mark));
    return same ? { same: same.id } : { c };
  }
  // 一次读入页面上已经显示的多条。逐条按上面的规则检查，不合格的不收，并说明原因
  const PAGE_MAX = 200;
  function addMany(a, existing, ctx) {
    intake(a, ctx); const all = existing.slice(), out = { added: [], same: [], bad: [] };
    for (const x of (a.list || []).slice(0, PAGE_MAX)) {
      let r; try { r = addOne({ acc: a.acc, title: a.title, batch: true, text: x.text, above: x.above, time: x.time, mark: x.mark }, all, ctx); } catch (e) { out.bad.push({ key: x.key, why: e.message }); continue; }
      if (r.same) out.same.push({ key: x.key, id: r.same }); else { all.push(r.c); out.added.push({ key: x.key, c: r.c }); }
    }
    return out;
  }
  function revise(c, text, at, ctx) {
    c.revisions.push({ text: c.text, at: c.at, rev: c.rev, replacedAt: ctx.now });
    c.text = text; c.at = at; c.rev++;
    voidDrafts(c, ctx, '留言原文已修订');
    const answered = c.drafts.some(d => d.ext.status === '已核验' || d.ext.status === '待核验');
    if (answered) openTask(c, ctx, { kind: '更正', items: [], reason: '留言原文在答复后有修改，核对原答复是否还合适', role: 'reviewer' });
    else { c.aim = null; c.items = c.items.filter(i => END.includes(i.status)); c.tasks = c.tasks.filter(t => t.status !== 'open' || t.kind === '更正' || !t.items.length); c.analyzed = false; }
    log(c, ctx, '留言原文修订为第 ' + c.rev + ' 版');
    return c;
  }

  // ---- 记录与派生状态 ----
  function log(c, ctx, what) {
    c.hist.push({ at: ctx.now, by: ctx.user ? ctx.user.name : '系统', what: mask(what).text });
    if (c.hist.length > 300) c.hist.splice(0, c.hist.length - 300);
  }
  const openTasks = c => c.tasks.filter(t => t.status === 'open');
  const route = (ctx, k) => { const r = project(ctx.project).routes; return r[k] || r.gap; };
  const taskFor = (c, itemId) => openTasks(c).find(t => t.items.includes(itemId));
  const unsettled = c => c.items.filter(i => !END.includes(i.status));
  function status(c) {
    if (c.purged) return '已清除';
    if (c.state !== '正常') return c.state;
    if (!c.items.length) return openTasks(c).length ? '处理中' : '待处理';
    const left = unsettled(c).length, done = c.items.length - left;
    if (!left && !openTasks(c).length) return '办结';
    if (done) return '部分办结';
    return c.items.every(i => i.status === '待判断') ? '待处理' : '处理中';
  }
  const overdue = (t, now) => t.status === 'open' && t.due != null && t.due <= now;
  const risky = c => c.items.some(i => !END.includes(i.status) && (i.flags || []).some(f => ['crisis', 'privacy', 'attack', 'injection', 'benefit'].includes(f)));
  // 没发出去的回复仍是当前这一版，可以再发，也可以撤回修改
  const currentDraft = c => [...c.drafts].reverse().find(d => d.state !== '失效' && !['已核验', '来源失效'].includes(d.ext.status)) || null;
  // 收件箱排序：有风险、已逾期、待处理在前，同组按收到先后
  function rank(c, now) {
    if (risky(c)) return 0;
    if (c.tasks.some(t => overdue(t, now))) return 1;
    return { 待处理: 2, 待核: 3, 待定位: 3, 处理中: 4, 部分办结: 5, 办结: 8, 已清除: 9 }[status(c)];
  }

  function voidDrafts(c, ctx, why) {
    for (const d of c.drafts) {
      if (d.state === '失效' || ['待核验', '已核验', '结果不明', '来源失效'].includes(d.ext.status)) continue;
      d.state = '失效'; d.why = why;
      c.items.forEach(i => { if (i.status === '待核验' && d.cover.includes(i.id)) i.status = '待拟答'; });
    }
  }
  // 每一部分都办完了，剩下没发的草稿也就用不上
  function dropLeft(c, ctx) { const d = currentDraft(c); if (d && ['未执行', '失败'].includes(d.ext.status) && status(c) === '办结') voidDrafts(c, ctx, '没有等着回答的部分'); }
  function openTask(c, ctx, { kind = '答复', items, reason, role, next = '', due = null, urgent = false }) {
    items = items.filter(id => !taskFor(c, id));
    if (kind === '答复' && !items.length) return null;
    const t = { id: uid('t'), kind, items, reason: mask(reason).text, role, next, due, urgent, status: 'open', owner: null, ownerName: '', handover: null, openedAt: ctx.now, hist: [] };
    c.tasks.push(t);
    items.forEach(id => { const i = c.items.find(x => x.id === id); if (i && !END.includes(i.status)) i.status = '待人工'; });
    log(c, ctx, `新建${kind}任务，交给${roleName(ctx.project, role)}：${t.reason}`);
    return t;
  }

  // ---- 知识库 ----
  function kbState(v, now) {
    if (v.state !== '生效') return v.state;
    if (v.from != null && now < v.from) return '未到生效时间';
    if (v.to != null && now >= v.to) return '已过期';
    return '生效';
  }
  function kbActive(kb, now, { account, persona, use } = {}) {
    const out = [];
    for (const k of kb) {
      const v = [...k.versions].reverse().find(x => kbState(x, now) === '生效');
      if (!v) continue;
      if (use && !v.uses[use]) continue;
      if (account && !v.accounts.includes('*') && !v.accounts.includes(account)) continue;
      if (persona && v.persona !== persona) continue;
      out.push(Object.assign({ id: k.id }, v));
    }
    return out;
  }
  // 拟答只能看到同时允许“拟答”和“公开引用”的资料
  const usable = (kb, c, now, persona) => kbActive(kb, now, { account: acct(c), persona, use: 'draft' }).filter(k => k.uses.public);
  const nums = s => (String(s).match(/\d+(?:\.\d+)?/g) || []);
  function conflicts(sources) {
    const out = [];
    for (let i = 0; i < sources.length; i++) for (let j = i + 1; j < sources.length; j++) {
      const a = sources[i], b = sources[j];
      if (!a.key || a.key !== b.key || a.type !== b.type || norm(a.body) === norm(b.body)) continue;
      const x = nums(a.body), y = nums(b.body);
      out.push({ ids: [a.id, b.id], key: a.key, tokens: x.filter(n => !y.includes(n)).concat(y.filter(n => !x.includes(n))) });
    }
    return out;
  }
  const kbOps = {
    propose(k, a, ctx) {
      need(ctx, 'kb.edit');
      if (!a.body || !a.body.trim()) fail('原文不能为空');
      k = k || { id: a.id || uid('K'), v: 0, versions: [], hist: [] };
      if (k.versions.some(x => x.state === '待核')) fail('已有一个版本在等待确认，先处理它');
      k.versions.push({
        ver: k.versions.length + 1, type: a.type, key: (a.key || '').trim(), body: a.body.trim(), loc: a.loc || '', persona: a.persona,
        uses: { internal: true, draft: !!a.draft, public: !!a.public }, accounts: a.accounts && a.accounts.length ? a.accounts : ['*'],
        from: a.from == null ? ctx.now : a.from, to: a.to == null ? null : a.to, forever: !!a.forever,
        state: '待核', reason: a.reason || '', by: ctx.user.name, at: ctx.now,
      });
      klog(k, ctx, `提交第 ${k.versions.length} 版，等待确认`);
      return k;
    },
    confirm(k, a, ctx) {
      need(ctx, 'kb.confirm');
      const v = k.versions.find(x => x.ver === a.ver) || fail('找不到这个版本');
      if (v.state !== '待核') fail('这个版本不在待核状态');
      if (v.to == null && !v.forever) fail('请填写到期时间，或勾选长期有效');
      if (v.to != null && v.to <= v.from) fail('到期时间要晚于生效时间');
      k.versions.forEach(x => { if (x !== v && x.state === '生效') { x.state = '停用'; x.why = `被第 ${v.ver} 版替代`; } });
      v.state = '生效'; v.confirmedBy = ctx.user.name; v.confirmedAt = ctx.now;
      klog(k, ctx, `确认第 ${v.ver} 版`);
      return k;
    },
    reject(k, a, ctx) {
      need(ctx, 'kb.confirm');
      const v = k.versions.find(x => x.ver === a.ver && x.state === '待核') || fail('没有待确认的版本');
      v.state = '草稿'; klog(k, ctx, `退回第 ${v.ver} 版${a.reason ? '：' + a.reason : ''}`); return k;
    },
    disable(k, a, ctx) {
      need(ctx, 'kb.confirm');
      const v = k.versions.find(x => x.state === '生效') || fail('没有生效中的版本');
      if (!a.reason) fail('请写明停用原因');
      v.state = '停用'; v.why = a.reason; klog(k, ctx, `停用第 ${v.ver} 版：${a.reason}`); return k;
    },
  };
  const klog = (k, ctx, what) => { k.hist.push({ at: ctx.now, by: ctx.user.name, what }); };

  // 资料变动后，处理引用过它的草稿和答复。返回 true 表示这条留言需要保存。
  function sweep(c, kbId, ctx, why) {
    let hit = false;
    for (const d of c.drafts) {
      if (!d.cites.some(x => x.id === kbId)) continue;
      if (['待核验', '已核验'].includes(d.ext.status)) {
        if (c.tasks.some(t => t.kind === '更正' && t.status === 'open' && t.draft === d.n)) continue;
        const t = openTask(c, ctx, { kind: '更正', items: [], reason: `答复引用的资料 ${kbId} 有变动：${why}`, role: 'reviewer', next: '核对原答复，需要时在平台上更正' });
        t.draft = d.n; hit = true;
      } else if (d.state !== '失效' && ['未执行', '失败'].includes(d.ext.status)) {
        d.state = '失效'; d.why = `引用的资料 ${kbId} 有变动`;
        c.items.forEach(i => { if (i.status === '待核验' && d.cover.includes(i.id)) i.status = '待拟答'; });
        log(c, ctx, `草稿第 ${d.n} 版失效：${d.why}`); hit = true;
      }
    }
    return hit;
  }

  // ---- 素材库：切分与检索 ----
  const norm = s => String(s).replace(/[\s，。！？、；：,.!?;:"'“”‘’「」『』《》（）()〔〕\[\]【】…—\-·~]/g, '').toLowerCase();
  const strip = s => String(s).replace(/（[^（）]*）|\([^()]*\)/g, '');
  const has = (text, q) => { const n = norm(q); return !!n && (norm(text).includes(n) || norm(strip(text)).includes(n)); };
  function grams(s) {
    const out = [];
    for (const seg of String(s).split(/[^\u4e00-\u9fa5A-Za-z0-9]+/)) {
      if (/^[A-Za-z0-9]+$/.test(seg)) { if (seg.length > 1) out.push(seg.toLowerCase()); continue; }
      for (let i = 0; i + 1 < seg.length; i++) out.push(seg.slice(i, i + 2));
    }
    return out;
  }
  function buildIndex(chunks) {
    const df = new Map(), docs = chunks.map(c => {
      const tf = new Map();
      for (const g of grams(c.title + '。' + c.title + '。' + (c.part || '') + '。' + c.text)) tf.set(g, (tf.get(g) || 0) + 1);
      for (const g of tf.keys()) df.set(g, (df.get(g) || 0) + 1);
      return tf;
    });
    return { chunks, docs, df, text: chunks.map(c => (c.title + (c.part || '') + c.text).toLowerCase()) };
  }
  function search(ix, keywords, question, n = 6) {
    const N = ix.chunks.length, idf = f => Math.log(1 + (N - f + 0.5) / (f + 0.5));
    const kws = [...new Set((keywords || []).map(k => String(k).trim().toLowerCase()).filter(k => k.length > 1))]
      .map(k => { const hit = ix.text.map(t => t.split(k).length - 1); return { hit, w: idf(hit.filter(Boolean).length) }; });
    const qs = [...new Set(grams(question || ''))].filter(g => ix.df.has(g) && ix.df.get(g) <= Math.max(3, N * 0.2));
    return ix.chunks.map((c, i) => {
      let s = 0;
      for (const k of kws) if (k.hit[i]) s += 2 * k.w * k.hit[i] / (k.hit[i] + 1.2);
      for (const g of qs) { const t = ix.docs[i].get(g); if (t) s += 0.35 * idf(ix.df.get(g)) * t / (t + 1.2); }
      return { c, s };
    }).filter(x => x.s > (N < 40 ? 0 : 0.8)).sort((a, b) => b.s - a.s).slice(0, n).map(x => x.c);
  }
  const corpusSource = l => ({
    id: l.id, ver: 1, type: '素材', persona: 'content', body: l.text, loc: l.loc,
    warn: l.warn || '', uses: { internal: true, draft: true, public: true }, accounts: ['*'], key: '',
  });
  // 把 Markdown 或纯文本切成可检索的片段。二级标题分篇，更低的标题分节。
  // skip：标题或小标题含这些词的整节不收录。notes：[词, 提醒]，片段里出现这个词就带上提醒。
  function splitCorpus(src, { prefix = 'S', skip = [], notes = [], max = 1100, start = 0 } = {}) {
    const out = [], re = new RegExp(`[\\s\\S]{1,${max}}(?:[。？！；\\n]|$)|[\\s\\S]{1,${max}}`, 'g');
    let top = '', mid = '', low = '', buf = [], sec = start, n = 0, used = false;
    const flush = () => {
      const lines = buf.map(x => x.trim()).filter(Boolean); buf = [];
      const heads = [top, mid, low, ...lines.filter(x => /^\*\*.*\*\*$/.test(x))].join('|');
      if (skip.some(w => w && heads.includes(w))) return;
      const paras = lines.filter(x => !/^\*\*.*\*\*$/.test(x) && !/^(-{3,}|!\[)/.test(x));
      let cur = '';
      const push = () => {
        if (cur.length < 30) { cur = ''; return; }
        if (!used) { sec++; n = 0; used = true; } n++;
        const o = { id: `${prefix}${sec}-${String(n).padStart(2, '0')}`, title: mid || top, part: low, loc: [top, mid, low].filter(Boolean).join(' / ') || '全文', text: cur };
        const w = notes.filter(x => cur.includes(x[0])).map(x => x[1]); if (w.length) o.warn = [...new Set(w)].join('');
        out.push(o); cur = '';
      };
      for (const p of paras) for (const x of p.length > max ? p.match(re) : [p]) { if (cur && cur.length + x.length > max) push(); cur += (cur ? '\n' : '') + x; }
      push();
    };
    for (const line of String(src).replace(/^\ufeff/, '').split(/\r?\n/)) {
      const m = line.match(/^(#{1,6})\s+(.+)/);
      if (!m) { buf.push(line); continue; }
      flush(); const t = m[2].replace(/[（）()]/g, '').trim(), k = m[1].length;
      if (k <= 2) { top = t; mid = low = ''; used = false; } else if (k === 3) { mid = t; low = ''; } else low = t;
    }
    flush(); return out;
  }

  // ---- 公开文案检查 ----
  // sources：这份草稿引用到的资料（含版本）；internal：不许公开的资料，用来查泄露。
  function check(d, c, { sources = [], internal = [], parentText = '', project: pj }) {
    const P = project(pj), who = P.creator ? P.creator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '|' : '';
    const out = [], add = (rule, msg, block = true) => out.push({ rule, name: RULES[rule], msg, block });
    const text = d.text || '', cited = d.cites.map(x => ({ x, s: sources.find(s => s.id === x.id && s.ver === x.ver) }));
    const ground = cited.filter(y => y.s).map(y => y.s.body + ' ' + (y.s.loc || '')).join('\n');
    const base = [ground, c.text, parentText, c.workTitle].join('\n');
    if (!text.trim()) { add('G01', '公开文案是空的'); return out; }
    if (!text.startsWith(`【${P.personas[d.persona].label}】`)) add('G05', `开头要写明身份：【${P.personas[d.persona].label}】`);
    for (const { x, s } of cited) {
      if (!s) add('G01', `引用的资料 ${x.id} 第 ${x.ver} 版现在不可用，请重新拟答或去掉这处引用`);
      else {
        if (!s.uses.public) add('G05', `${x.id} 没有公开引用的许可`);
        if (s.accounts && !s.accounts.includes('*') && !s.accounts.includes(acct(c))) add('G08', `${x.id} 不适用于${acct(c)}`);
        if (x.quote && !has(s.body, x.quote)) add('G02', `${x.id} 的原文里没有“${x.quote.slice(0, 30)}”`);
        if (s.warn) add('G01', `${x.id}：${s.warn}`, false);
      }
    }
    // 真人自己写的，数字、引文和口吻由写的人负责，只提醒，不拦
    const own = d.persona === 'staff', sure = own ? '，请再核对一遍' : '';
    for (const m of text.matchAll(/[“「]([^”」]{5,})[”」]/g)) if (!has(base, m[1])) add('G02', `引号里的“${m[1].slice(0, 30)}”在依据和留言里都找不到原句${sure}`, !own);
    const known = nums(base), bad = [...new Set(nums(text))].filter(n => !known.some(k => +k === +n));
    if (bad.length) add('G01', `数字 ${bad.join('、')} 没有依据${sure}`, !own);
    if (/〔[^〕]*〕|待补/.test(text)) add('G01', '文案里还有待补的内容');
    if (mask(text.replace(/^【[^】]+】/, '')).hit) add('G05', '文案里有联系方式');
    if (/(加|留)(我|我们|你|本人|助手)?(的|个|一下)?(微信|电话|手机号|vx)|扫码|二维码|https?:\/\/|私信(我|领取)|点(击)?链接/.test(text) && !/(不要|别|请勿|不能|无法)[^。！？]*(微信|电话|手机号|扫码|私信)/.test(text)) add('G08', '文案在引导联系方式、扫码或链接');
    if (new RegExp(`我(是|就是)(${who}本人|主理人|作者|博主|主播|老师)|作为(主理人|作者|博主|主播|老师)[，,]?我|我(在|的)(课|讲座|视频|节目|文章)(上|里|中)|我(讲过|写过|主张)`).test(text)) add('G05', '像是主理人本人在说话' + sure, !own);
    for (const k of internal) {
      const a = norm(k.body), b = norm(text);
      const w = Math.min(6, a.length);
      for (let i = 0; w > 2 && i + w <= a.length; i++) if (b.includes(a.slice(i, i + w)) && !norm(base).includes(a.slice(i, i + w))) { add('G05', '文案里出现了不能公开的资料'); break; }
    }
    for (const x of conflicts(d.sourcesSeen || sources)) {
      const t = nums(text).filter(n => x.tokens.includes(n));
      if (t.length) add('G01', `${x.ids.join(' 与 ')} 说法冲突，${t.join('、')} 要先由资料确认的角色核定`);
    }
    if ((c.items || []).some(i => (i.flags || []).includes('crisis') && !END.includes(i.status))) add('G06', '留言涉及紧迫危机，先由真人处置，不能发常规回复');
    if (/(看(得)?出(来)?|猜(到|得出)?)你(其实|大概|可能|应该|很|正|就)?(想|要|是|在)|你(大概|可能|应该|估计|显然|其实|无非)就?是(想|来|在)(?!问|说)/.test(text)) add('G04', '像是在说破对方的心思，读起来可能冒犯', false);
    for (const w of P.warnWords) {
      const re = new RegExp(String(w.word).split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.{1,4}?'));
      if (w.word && re.test(text) && !re.test(c.text)) add('G08', w.msg || `本项目不建议写“${w.word}”`, false);
    }
    if (text.length > P.maxLen) add('G08', `共 ${text.length} 字，本项目建议不超过 ${P.maxLen} 字`, false);
    return out;
  }
  const blockers = list => list.filter(x => x.block);

  // 为检查准备资料：知识库当前可用版本，加上引用到的素材片段
  function checkEnv(d, c, ctx) {
    const all = usable(ctx.kb || [], c, ctx.now);
    const lec = d.cites.map(x => (ctx.corpus || {})[x.id]).filter(Boolean).map(corpusSource);
    const internal = kbActive(ctx.kb || [], ctx.now).filter(k => !k.uses.public);
    const p = (ctx.comments || []).find(x => x.cid && x.cid === c.parent && acct(x) === acct(c) && x.work === c.work);
    return { sources: all.concat(lec), internal, project: ctx.project, parentText: c.above || (p ? p.text : '') };
  }

  // ---- 留言上的操作 ----
  const item = (c, id) => c.items.find(i => i.id === id) || fail('找不到这个问题');
  const draft = (c, n) => c.drafts.find(d => d.n === n) || fail('找不到这一版草稿');
  const live = c => { if (c.purged) fail('原文已清除，不能再处理'); if (c.state !== '正常') fail('这条留言还没核对来源，先处理待核事项'); if (c.gone) fail('原评论已删除，不能再回复'); };
  const ops = {
    // 来源核对
    confirmSource(c, a, ctx) {
      need(ctx, 'edit', acct(c));
      if (c.state === '正常') fail('来源已经确认过');
      if (a.replied === '是') {
        if (!a.evidence) fail('请写明在哪里看到已有回复');
        c.state = '正常'; c.replied = '是'; c.why = '';
        c.items = [{ id: uid('q'), quote: c.text, q: '原位置已有公开回复', intent: 'A', persona: 'service', flags: [], status: '终止', final: '已有公开回复：' + a.evidence }];
        c.analyzed = true; log(c, ctx, '核对来源：已有公开回复，' + a.evidence); return c;
      }
      if (c.conflicts && c.conflicts.length) {
        const x = c.conflicts.pop();
        if (a.use === 'new') revise(c, x.text, Math.max(x.at, c.at), ctx);
        else log(c, ctx, '核对来源：保留现有原文');
        c.conflicts = [];
      }
      if (a.cid) c.locator = a.cid;
      c.state = '正常'; c.why = ''; c.replied = '否'; log(c, ctx, '核对来源：未回复过，可以处理' + (a.cid ? '，定位 ' + a.cid : ''));
      return c;
    },
    pick(c, a, ctx) { need(ctx, 'analyze', acct(c)); c.picked = true; log(c, ctx, '选中处理'); return c; },

    // 保存 AI 对留言的拆分。a.items 由 ai.js 整理。
    setItems(c, a, ctx) {
      need(ctx, 'analyze', acct(c)); live(c);
      if (!a.items.length) fail('至少要有一个问题');
      const keep = c.items.filter(i => END.includes(i.status) || i.status === '待核验' || (taskFor(c, i.id) && a.by !== 'AI重来'));
      if (c.items.length && keep.length) fail('已有问题在处理或已办结，不能整条重新拆分');
      voidDrafts(c, ctx, '问题重新拆分');
      c.items = a.items.map(i => ({
        id: uid('q'), quote: i.quote, q: mask(i.q).text, intent: i.intent, persona: i.persona, flags: (i.flags || []).concat(i.intent === 'X' && !(i.flags || []).includes('unsure') ? ['unsure'] : []), reason: i.reason || '',
        status: '待判断', suggest: i.action || '',
      }));
      c.unsure = c.items.some(i => i.flags.includes('unsure'));
      c.keywords = a.keywords || []; c.analyzed = true; c.aim = a.aim ? { k: a.aim.k, why: mask(a.aim.why).text, by: 'AI' } : null;
      if (c.masked && !c.items.some(i => i.flags.includes('privacy'))) (c.items.find(i => i.intent === 'D') || c.items[0]).flags.push('privacy');
      log(c, ctx, `${a.by || '人工'}归类，拆分为 ${c.items.length} 个问题${c.aim ? `，预判意图：${AIM[c.aim.k]}` : ''}`);
      const crisis = c.items.find(i => i.flags.includes('crisis'));
      if (crisis) {
        openTask(c, ctx, { items: c.items.map(i => i.id), reason: 'G06 留言涉及紧迫危机，整条暂停常规回复', role: route(ctx, 'crisis'), next: '按已核准的流程优先处置', urgent: true });
        return c;
      }
      for (const i of c.items) {
        const f = ['human', 'attack', 'benefit', 'privacy', 'trade', 'impersonate', 'injection', 'newstance', 'context', 'unsure'].find(x => i.flags.includes(x));
        if (i.suggest === 'human' || f) openTask(c, ctx, { items: [i.id], reason: (f ? FLAGS[f] + '：' : '') + (i.reason || i.q), role: route(ctx, f || 'human'), urgent: f === 'attack' });
        else if (i.suggest === 'clarify') i.status = '待澄清';
        else if (i.suggest !== 'noreply') i.status = '待拟答';
      }
      return c;
    },
    editItem(c, a, ctx) {
      need(ctx, 'edit', acct(c)); live(c);
      const i = item(c, a.id);
      if (END.includes(i.status)) fail('已办结的问题要先重开');
      ['intent', 'persona', 'q'].forEach(k => { if (a[k]) i[k] = a[k]; });
      if (a.status && ['待拟答', '待澄清'].includes(a.status) && !taskFor(c, i.id)) { i.status = a.status; i.suggest = ''; }
      voidDrafts(c, ctx, '问题分类已修改'); log(c, ctx, `修改问题“${i.q}”`); return c;
    },
    // 预判猜错了，人可以改。已有的草稿不动，重新拟答时按改过的写
    setAim(c, a, ctx) {
      need(ctx, 'edit', acct(c)); live(c); if (!Object.prototype.hasOwnProperty.call(AIM, a.k)) fail('请选择意图');
      const was = c.aim; c.aim = { k: a.k, why: mask(a.why).text.slice(0, 120), by: ctx.user.name, ai: was ? was.by === 'AI' ? was.k : was.ai : '' };
      log(c, ctx, `修改预判的意图：${was ? AIM[was.k] + ' 改为 ' : ''}${AIM[a.k]}`); return c;
    },
    addItem(c, a, ctx) {
      need(ctx, 'edit', acct(c)); live(c);
      if (!a.q) fail('请写明要回答的问题');
      c.items.push({ id: uid('q'), quote: a.quote || c.text, q: mask(a.q).text, intent: a.intent || 'B', persona: a.persona || (a.intent === 'B' ? 'content' : 'service'), flags: [], reason: '人工添加', status: '待拟答', suggest: '' });
      c.analyzed = true; voidDrafts(c, ctx, '增加了问题'); log(c, ctx, '增加问题：' + a.q); return c;
    },

    // 保存草稿。每次保存都是新版本，旧版本保留。
    saveDraft(c, a, ctx) {
      need(ctx, a.ai ? 'analyze' : 'edit', acct(c)); live(c);
      if (c.items.some(i => i.flags.includes('crisis') && !END.includes(i.status))) fail('留言涉及紧迫危机，已暂停常规拟答');
      if (c.drafts.some(d => d.ext.status === '结果不明')) fail('上一次处理的结果还不明确，先核实，避免重复回复');
      if (c.drafts.some(d => d.ext.status === '待核验')) fail('上一条回复还在等核验，先核验再写新的');
      const cover = (a.cover || []).filter(id => { const i = item(c, id); return !END.includes(i.status) && !(i.flags.includes('human')); });
      voidDrafts(c, ctx, '有了新版本');
      const d = {
        n: c.drafts.length + 1, text: a.text.trim(), persona: a.persona, by: a.ai ? 'AI' : ctx.user.name, at: ctx.now, rev: c.rev,
        cover, cites: a.cites || [], notes: (a.notes || []).slice(0, 8), alt: !!a.alt, via: a.ai ? String(a.via || '').slice(0, 60) : '', state: '待审', why: '', ext: { status: '未执行' },
      };
      d.checks = check(d, c, checkEnv(d, c, ctx));
      c.drafts.push(d);
      for (const g of a.gaps || []) {
        const i = c.items.find(x => x.id === g.id);
        if (!i || END.includes(i.status)) continue;
        i.gap = mask(g.gap || '').text;
        if (g.status === 'human') openTask(c, ctx, { items: [i.id], reason: i.gap || '缺少可以公开的依据', role: route(ctx, g.kind || 'gap') });
        else if (g.status === 'clarify' && !taskFor(c, i.id)) i.status = '待澄清';
      }
      log(c, ctx, `${d.by === 'AI' ? 'AI 拟答' + (d.via ? '（' + d.via + '）' : '') : d.persona === 'staff' ? '真人写回复' : '人工编辑'}，草稿第 ${d.n} 版`); return c;
    },
    approve(c, a, ctx) {
      need(ctx, 'review', acct(c)); live(c);
      const d = draft(c, a.n);
      if (d !== currentDraft(c)) fail('这一版已经不是最新草稿，请看最新版本');
      if (!['待审', '暂缓'].includes(d.state)) fail('这一版不在待审状态');
      if (d.rev !== c.rev) fail('留言原文已修订，要重新拟答');
      d.checks = check(d, c, checkEnv(d, c, ctx));
      const b = blockers(d.checks);
      if (b.length) fail('还有问题没解决，不能批准：' + b.map(x => `${x.rule} ${x.msg}`).join('；'));
      const cover = a.cover || [];
      if (!cover.length && unsettled(c).some(i => !taskFor(c, i.id))) fail('请勾选这条回复覆盖了哪些问题');
      cover.forEach(id => { const i = item(c, id); if (END.includes(i.status)) fail('勾选的问题已经办结'); });
      const left = unsettled(c).filter(i => !cover.includes(i.id) && !taskFor(c, i.id) && !i.hold);
      if (left.length) fail('这些问题还没有去向，请转人工、标为无需答或写明暂缓原因：' + left.map(i => i.q).join('；'));
      d.cover = cover; d.state = '批准'; d.reviewer = ctx.user.name; d.reviewedAt = ctx.now;
      cover.forEach(id => { const i = item(c, id); if (i.status === '待拟答' || i.status === '待判断') i.status = '待核验'; });
      log(c, ctx, `批准草稿第 ${d.n} 版`); return c;
    },
    sendBack(c, a, ctx) {
      need(ctx, 'review', acct(c)); const d = draft(c, a.n);
      if (!['待审', '暂缓', '批准'].includes(d.state) || !['未执行', '失败'].includes(d.ext.status)) fail('这一版现在不能退回');
      if (!a.reason) fail('请写明退回原因');
      if (d.state === '批准') c.items.forEach(i => { if (i.status === '待核验' && d.cover.includes(i.id)) i.status = '待拟答'; });
      d.state = '退回'; d.why = a.reason; d.reviewer = ctx.user.name; log(c, ctx, `退回第 ${d.n} 版：${a.reason}`); return c;
    },
    hold(c, a, ctx) {
      need(ctx, 'review', acct(c)); const d = draft(c, a.n);
      if (d.state !== '待审') fail('只有待审的草稿可以暂缓');
      if (!a.reason) fail('请写明暂缓原因');
      d.state = '暂缓'; d.why = a.reason; d.reviewer = ctx.user.name; log(c, ctx, `暂缓第 ${d.n} 版：${a.reason}`); return c;
    },
    holdItem(c, a, ctx) { need(ctx, 'review', acct(c)); if (!a.reason) fail('请写明暂缓原因'); item(c, a.id).hold = a.reason; log(c, ctx, '问题暂缓：' + a.reason); return c; },
    settle(c, a, ctx) {
      need(ctx, 'review', acct(c));
      const i = item(c, a.id);
      if (!['无需答', '终止'].includes(a.as)) fail('只能标为无需答或终止');
      if (!a.reason) fail('请写明理由');
      if (END.includes(i.status)) fail('这个问题已经办结');
      if (taskFor(c, i.id)) fail('这个问题有未完成的人工任务，先处理任务');
      i.status = a.as; i.final = a.reason; log(c, ctx, `“${i.q}”标为${a.as}：${a.reason}`);
      const d = currentDraft(c); if (d && ['未执行', '失败'].includes(d.ext.status) && d.cover.includes(i.id)) voidDrafts(c, ctx, '问题范围有变');
      dropLeft(c, ctx); return c;
    },
    reopen(c, a, ctx) {
      need(ctx, 'review', acct(c)); const i = item(c, a.id);
      if (!END.includes(i.status)) fail('这个问题没有办结');
      if (!a.reason) fail('请写明重开原因');
      i.status = '待拟答'; i.final = ''; log(c, ctx, `重开“${i.q}”：${a.reason}`); return c;
    },

    // 对外结果。复制不改变任何状态，只留一条记录。
    copied(c, a, ctx) {
      need(ctx, 'copy', acct(c)); live(c); const d = draft(c, a.n);
      if (d.state !== '批准') fail('批准后才能复制');
      if (d.ext.status !== '未执行' && d.ext.status !== '失败') fail(d.ext.status === '结果不明' ? '上一次处理的结果还不明确，先核实，不能重复发送' : '这一版已经处理过');
      const b = blockers(check(d, c, checkEnv(d, c, ctx)));
      if (b.length) fail('资料有变动，要重新审核：' + b.map(x => x.msg).join('；'));
      log(c, ctx, a.fill ? `把第 ${d.n} 版填入平台的回复框` : `复制第 ${d.n} 版文案`); return c;
    },
    report(c, a, ctx) {
      need(ctx, 'ext', acct(c)); const d = draft(c, a.n);
      if (d.state !== '批准') fail('只能登记已批准的回复');
      const s = d.ext.status;
      if (!['待核验', '失败', '结果不明', '来源失效'].includes(a.status)) fail('不支持的结果');
      if (s === '已核验' || s === '来源失效') fail('这一版已经有最终结果');
      if (s === '结果不明' && a.status === '失败' && !a.note) fail('请写明怎样确认没有发出去');
      if (a.status === '待核验' && !(a.posted || '').trim()) fail('请填写平台上实际发出的文字');
      const posted = a.posted ? mask(a.posted).text : d.ext.posted;
      d.ext = { status: a.status, sim: ctx.env === 'demo', posted, diff: !!posted && norm(posted) !== norm(d.text), note: a.note || '', by: ctx.user.name, at: ctx.now };
      if (d.ext.diff) d.ext.checks = check(Object.assign({}, d, { text: posted }), c, checkEnv(d, c, ctx));
      if (a.status === '来源失效') {
        c.gone = true;
        if (!a.note) fail('请写明怎样发现原评论已删除');
        unsettled(c).forEach(i => { i.status = '终止'; i.final = '来源失效：' + a.note; });
        openTasks(c).filter(t => t.kind === '答复').forEach(t => { t.status = 'done'; t.result = '来源失效'; t.doneAt = ctx.now; });
      }
      log(c, ctx, `登记第 ${d.n} 版对外结果：${a.status}${d.ext.sim ? '（模拟）' : ''}${d.ext.diff ? '，实际文字与批准稿不同' : ''}`); return c;
    },
    verify(c, a, ctx) {
      need(ctx, 'ext', acct(c)); const d = draft(c, a.n);
      if (!['待核验', '结果不明'].includes(d.ext.status)) fail('没有等待核验的结果');
      if (!a.place || !a.content || a.time == null) fail('要核对原位置、实际文字和发布时间后才能确认');
      if (a.time > ctx.now) fail('发布时间不能晚于现在');
      if (!d.ext.posted) d.ext.posted = d.text;
      if (d.ext.diff && !can(ctx.user, 'review', acct(c), ctx.now, ctx.project)) throw new Denied('实际文字与批准稿不同，要由审核人核验');
      Object.assign(d.ext, { status: '已核验', postedAt: a.time, verifiedBy: ctx.user.name, verifiedAt: ctx.now });
      if (d.ext.diff && blockers(d.ext.checks || []).length) { const t = openTask(c, ctx, { kind: '更正', items: [], reason: '实际发出的文字有问题：' + blockers(d.ext.checks).map(x => x.msg).join('；'), role: 'reviewer' }); t.draft = d.n; }
      d.cover.forEach(id => { const i = item(c, id); if (i.status === '待核验') { i.status = '已解答'; i.answeredBy = d.n; } });
      log(c, ctx, `核验第 ${d.n} 版已发布${d.ext.sim ? '（模拟）' : ''}`); return c;
    },
    markGone(c, a, ctx) {
      need(ctx, 'ext', acct(c)); if (!a.reason) fail('请写明怎样发现原评论已删除');
      c.gone = true; voidDrafts(c, ctx, '原评论已删除');
      if (!c.items.length) c.items.push({ id: uid('q'), quote: c.text, q: '原评论已删除', intent: 'A', persona: 'service', flags: [], status: '待判断' });
      unsettled(c).forEach(i => { i.status = '终止'; i.final = '来源失效：' + a.reason; });
      openTasks(c).filter(t => t.kind === '答复').forEach(t => { t.status = 'done'; t.result = '来源失效'; t.doneAt = ctx.now; });
      log(c, ctx, '来源失效，停止回复：' + a.reason); return c;
    },
    qa(c, a, ctx) {
      need(ctx, 'review', acct(c)); const d = draft(c, a.n);
      if (d.ext.status !== '已核验') fail('核验过的回复才能抽审');
      d.qa = { ok: !!a.ok, tag: a.tag || '', by: ctx.user.name, at: ctx.now }; log(c, ctx, `抽审第 ${d.n} 版：${a.ok ? '切题且有依据' : a.tag || '不合格'}`); return c;
    },

    // 人工任务
    transfer(c, a, ctx) {
      need(ctx, 'transfer', acct(c)); live(c);
      if (!a.reason) fail('请写明转交原因');
      const ids = a.items.filter(id => !END.includes(item(c, id).status));
      if (!openTask(c, ctx, { items: ids, reason: a.reason, role: a.role || route(ctx, 'human'), due: a.due || null })) fail('这些问题已经有人工任务');
      return c;
    },
    claim(c, a, ctx) {
      need(ctx, 'task', acct(c)); const t = task(c, a.t);
      if (t.owner) fail(`${t.ownerName} 已经认领了`);
      t.owner = ctx.user.id; t.ownerName = ctx.user.name; t.claimedAt = ctx.now; log(c, ctx, '认领任务：' + t.reason); return c;
    },
    assign(c, a, ctx) {
      need(ctx, 'assign', acct(c)); const t = task(c, a.t);
      if (!can(a.to, 'task', acct(c), ctx.now, ctx.project)) fail('对方没有这个账号的经办权限');
      t.owner = a.to.id; t.ownerName = a.to.name; t.handover = null; log(c, ctx, `指派任务给${a.to.name}`); return c;
    },
    setDue(c, a, ctx) { const t = mine(c, a, ctx); t.due = a.due; if (a.next != null) t.next = mask(a.next).text; log(c, ctx, '设置回查时间 ' + (fmt(a.due) || '无')); return c; },
    handover(c, a, ctx) {
      const t = mine(c, a, ctx);
      if (!can(a.to, 'task', acct(c), ctx.now, ctx.project)) fail('对方没有这个账号的经办权限');
      if (a.to.id === t.owner) fail('不能交给自己');
      t.handover = { to: a.to.id, toName: a.to.name, note: mask(a.note || '').text, at: ctx.now }; log(c, ctx, `发起交班给${a.to.name}，等对方确认`); return c;
    },
    accept(c, a, ctx) {
      need(ctx, 'task', acct(c)); const t = task(c, a.t);
      if (!t.handover || t.handover.to !== ctx.user.id) throw new Denied('这次交班不是交给你的');
      log(c, ctx, `确认接班，原负责人${t.ownerName}`); t.owner = ctx.user.id; t.ownerName = ctx.user.name; t.handover = null; return c;
    },
    finish(c, a, ctx) {
      const t = mine(c, a, ctx);
      if (!a.result) fail('请写明处理结果');
      if (t.kind === '更正') {
        if (!['已更正', '无需更正', '无法再联系'].includes(a.as)) fail('请选择更正结果');
        t.ack = false;
      } else {
        if (!['已解答', '待拟答', '待澄清', '终止'].includes(a.as)) fail('请选择问题接下来的状态');
        if (a.as === '已解答' && !(a.place && a.time != null)) fail('在别处答复的，要写明位置和时间才能算已解答');
        if (a.as === '已解答' && a.time > ctx.now) fail('答复时间不能晚于现在');
      }
      settleTask(c, t, a, ctx); return c;
    },
    // 真人在评论页直接处理转给真人的部分：接下任务并了结，问题转为待拟答（接着自己写）或终止（决定不回）
    take(c, a, ctx) {
      need(ctx, 'task', acct(c)); live(c);
      if (c.items.some(i => i.flags.includes('crisis') && !END.includes(i.status))) fail('涉及紧迫危机，请在工作台按流程处理');
      if (!['待拟答', '终止'].includes(a.as) || !a.result) fail('请写明怎样处理');
      const l = openTasks(c).filter(t => t.kind === '答复'), other = l.find(t => t.owner && t.owner !== ctx.user.id);
      if (!l.length) fail('没有等人处理的部分');
      if (other) throw new Denied(`这件事由${other.ownerName}负责`);
      l.forEach(t => { if (!t.owner) { t.owner = ctx.user.id; t.ownerName = ctx.user.name; t.claimedAt = ctx.now; } settleTask(c, t, a, ctx); });
      return c;
    },
    ack(c, a, ctx) { need(ctx, 'ext', acct(c)); const t = c.tasks.find(x => x.id === a.t && x.kind === '更正' && x.status === 'done') || fail('没有完成的更正任务'); t.ack = true; log(c, ctx, '对方已确认更正'); return c; },
    purge(c, a, ctx) {
      need(ctx, 'purge', acct(c));
      const wipe = '〔已按保留期清除〕';
      c.text = wipe; c.workTitle = c.above = c.atText = c.mark = ''; c.revisions = c.revisions.map(r => ({ rev: r.rev, replacedAt: r.replacedAt })); c.conflicts = []; c.keywords = []; if (c.aim) c.aim.why = '';
      c.items.forEach(i => { i.quote = i.q = wipe; i.reason = i.final = i.gap = i.hold = i.human = ''; });
      c.drafts.forEach(d => { d.text = wipe; d.cites = d.cites.map(x => ({ id: x.id, ver: x.ver })); d.notes = []; d.checks = []; d.why = ''; if (d.ext.posted) d.ext.posted = wipe; d.ext.note = ''; delete d.ext.checks; });
      c.tasks.forEach(t => { t.reason = wipe; t.result = t.next = ''; if (t.handover) t.handover.note = ''; if (t.status === 'open') { t.status = 'done'; t.as = '终止'; t.doneAt = ctx.now; } });
      // 历史里的描述可能带原文，只留时间、人和动作类别
      c.hist = c.hist.map(h => ({ at: h.at, by: h.by, what: h.what.split(/[：“，]/)[0] }));
      c.purged = ctx.now; log(c, ctx, '清除留言正文和草稿'); return c;
    },
  };
  const task = (c, id) => c.tasks.find(t => t.id === id && t.status === 'open') || fail('任务已经完成或不存在');
  function settleTask(c, t, a, ctx) {
    t.status = 'done'; t.as = a.as; t.result = mask(a.result).text; t.doneAt = ctx.now; t.doneBy = ctx.user.name;
    if (t.kind !== '更正') t.items.forEach(id => {
      const i = item(c, id); if (END.includes(i.status)) return;
      i.status = a.as;
      if (END.includes(a.as)) i.final = t.result + (a.place ? `（${a.place}，${fmt(a.time)}）` : '');
      if (a.as === '待拟答') { i.flags = i.flags.filter(f => f === 'privacy'); i.human = t.result; i.gap = ''; }
    });
    log(c, ctx, `完成任务：${t.result}`); if (t.kind !== '更正') dropLeft(c, ctx);
  }
  function mine(c, a, ctx) {
    need(ctx, 'task', acct(c)); const t = task(c, a.t);
    if (t.owner !== ctx.user.id) throw new Denied(t.owner ? `这件事由${t.ownerName}负责` : '请先认领');
    return t;
  }
  function apply(op, c, a, ctx) {
    if (!Object.prototype.hasOwnProperty.call(ops, op)) fail('不支持的操作');
    return ops[op](clone(c), a || {}, ctx);
  }

  // ---- 统计 ----
  function stats(list, now) {
    const s = { comments: list.length, closed: 0, due: 0, solved: 0, noNeed: 0, ended: 0, missed: 0, unclaimed: 0, claimed: 0, overdue: 0, qa: 0, qaOk: 0, tags: {}, corrections: 0, edited: 0, approved: 0, unanalyzed: 0, unsure: 0, unsureDone: 0, aims: {}, aimFixed: 0, took: [] };
    for (const c of list) {
      if (status(c) === '办结') s.closed++;
      if (!c.items.length) s.unanalyzed++;
      if (c.unsure) { s.unsure++; if (status(c) === '办结') s.unsureDone++; }
      if (c.aim) { s.aims[c.aim.k] = (s.aims[c.aim.k] || 0) + 1; if (c.aim.ai && c.aim.ai !== c.aim.k) s.aimFixed++; }
      const d = currentDraft(c);
      for (const i of c.items) {
        if (i.status === '无需答') { s.noNeed++; continue; }
        if (i.status === '终止') { s.ended++; continue; }
        s.due++;
        if (i.status === '已解答') { s.solved++; continue; }
        if (!taskFor(c, i.id) && !(d && d.state !== '退回' && d.cover.includes(i.id))) s.missed++;
      }
      for (const t of openTasks(c)) { if (!t.owner) s.unclaimed++; else s.claimed++; if (overdue(t, now)) s.overdue++; if (t.kind === '更正') s.corrections++; }
      for (const x of c.drafts) {
        if (x.qa) { s.qa++; if (x.qa.ok) s.qaOk++; else { const k = x.qa.tag || '其他'; s.tags[k] = (s.tags[k] || 0) + 1; } }
        if (x.state === '批准') { s.approved++; if (x.by !== 'AI') s.edited++; }
        if (c.seenBy && x.n === 1 && x.ext.status === '已核验') s.took.push(x.ext.postedAt - c.importedAt);
      }
    }
    return s;
  }
  const rate = (a, b) => b ? `${a}/${b}` : '暂无样本';
  const median = l => { const s = [...l].sort((a, b) => a - b), i = s.length >> 1; return s.length ? s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2 : null; };

  const api = {
    PERSONA, INTENT, AIM, PLATFORMS, ACTIONS, ROLES, ROUTES, PROJECT, project, label, roleName, RULES, FLAGS, END, CSV_HEAD, Denied, clone, uid, hash, acct, idOf, parseTime, guessTime, fmt, mask, can, need, visible,
    parseCSV, planImport, addOne, addMany, PAGE_MAX, status, openTasks, taskFor, unsettled, overdue, risky, currentDraft, rank, kbState, kbActive, usable, conflicts, kbOps, sweep,
    norm, has, buildIndex, search, corpusSource, splitCorpus, check, checkEnv, blockers, ops, apply, stats, rate, median,
  };
  root.Core = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
