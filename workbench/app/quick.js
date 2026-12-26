// 给浏览器扩展用的接口。操作人点一次“读入”，扩展把评论页上已经显示的评论交进来，也可以只交点了“回复”的那一条。
// 归类、拟答、检查、审核、转人工和登记都走工作台原有的规则，结果交回侧栏显示和填写。
// 只认同一个窗口里的消息，也就是扩展放进本网页的 bridge.js；外层网页和别的网站发不进来。
(function (root) {
  'use strict';
  const C = root.Core, AI = root.AI, Demo = root.Demo, PLATFORM = '抖音';
  const fail = (m, code) => { const e = new Error(m); if (code) e.code = code; throw e; };
  function create(U) {
    const { S, E, each, h, btn, acts, put, list, byId, me, now, can, ctx, proj, audit, enter, render, enqueue, halt, explain, refused, lab, roleN, srcOf, seedKb } = U;
    const demo = () => S.env === 'demo', day = t => C.fmt(t, true);
    // 每个账号第一次用扩展前，要记下“账号注册人知道并同意”。演示项目不涉及真实账号。
    const consents = () => (list('settings').find(x => x.id === 'ext') || {}).ok || [];
    const agreed = acc => demo() || consents().some(x => x.acc === acc);
    const must = id => byId(id) || fail('这条评论已经不在工作台里');
    const loose = c => C.unsettled(c).filter(i => !C.taskFor(c, i.id));
    const crisis = c => c.items.some(i => i.flags.includes('crisis') && !C.END.includes(i.status));
    // 有没有转给真人、还没了结的部分
    const waiting = c => !crisis(c) && C.openTasks(c).some(t => t.kind === '答复');
    const sentToday = acc => list('comments').filter(c => C.acct(c) === acc && c.drafts.some(d => d.ext.status === '已核验' && day(d.ext.postedAt) === day(now()))).length;
    const works = acc => [...new Set([...list('comments')].filter(c => C.acct(c) === acc && c.workTitle).sort((a, b) => b.importedAt - a.importedAt).map(c => c.workTitle))].slice(0, 8);

    // 工作台现在能不能接这个页面的评论。练习页只配演示项目，真实评论只进正式项目。
    function hello({ site } = {}) {
      const base = { env: S.env, project: S.store ? proj().name : '', demo: demo() }, no = (why, more) => Object.assign({ ok: false, why }, base, more);
      if (S.fatal) return no(S.fatal);
      if (!S.store || !S.ready[S.env] || !S.projReady) return no('工作台正在读取数据', { wait: true });
      const live = S.projects.filter(p => p.active).map(p => ({ id: p.id, name: C.project(p).name }));
      if (site === 'practice' && !demo()) return no('练习页里的评论是虚构的，要切到演示项目', { use: [{ id: 'demo', name: Demo.PROJECT.name }] });
      if (site === 'douyin' && demo()) return no(live.length ? '工作台现在是演示项目，真实评论要放进正式项目' : '还没有启用的正式项目。先在工作台右上角选一个项目，填好账号并启用', { use: live });
      if (!demo() && !proj().active) return no('这个项目还没启用，先到工作台启用', { use: live });
      if (!me()) return no('你还没有这个项目的权限，请网页所有者添加', { use: live });
      const accs = proj().accounts.filter(a => a.startsWith(PLATFORM + '/') && can('import', a));
      if (!accs.length) return no(`这个项目里没有你能录入的${PLATFORM}账号，先到工作台“设置”里添加账号或权限`, { use: live });
      const doing = Object.values(S.busy);
      return Object.assign({ ok: true, user: me().name, ai: E.ready(), aims: Object.entries(C.AIM), aiName: E.name(), aiWhy: E.ready() ? '' : E.why(), aiWait: E.pref.from === 'agy' && E.agy.state === 'wait', doing: doing.length, sorting: doing.filter(x => x === '正在归类').length, writing: doing.filter(x => x === '正在写回复').length,
        accs: accs.map(acc => ({ acc, agreed: agreed(acc), paused: proj().paused.includes(acc), today: sentToday(acc), works: works(acc) })) }, base);
    }

    // 一条评论走到哪一步
    function stageOf(c) {
      const d = C.currentDraft(c), w = AI.writable(c).filter(i => i.status !== '待澄清').length; // 问过对方、在等补充的，不算没回
      if (c.purged || c.gone) return 'done'; if (c.state !== '正常') return 'source'; if (S.busy[c.id]) return 'busy'; if (crisis(c)) return 'crisis';
      if (d) {
        if (['待核验', '结果不明'].includes(d.ext.status)) return 'check'; if (d.state === '批准') return 'ready';
        return d.by === 'AI' && !d.cover.length && waiting(c) ? 'human' : 'review'; // AI 一项也没答上，只写了“待核实”的，同样要人来回
      }
      if (c.drafts.some(x => x.ext.status === '已核验') && !w) return 'sent'; if (C.status(c) === '办结') return 'done'; if (S.errs[c.id]) return 'error';
      if (!w && waiting(c)) return 'human'; if (!w && c.items.some(i => i.status === '待判断' && i.suggest === 'noreply')) return 'noreply';
      return 'idle';
    }
    const kinds = c => [...new Set(c.items.map(i => i.intent))].map(k => C.INTENT[k]);
    const tasksOf = c => C.openTasks(c).map(t => ({ why: t.reason, role: roleN(t.role), urgent: t.urgent, owner: t.owner && t.owner !== (me() || {}).id ? t.ownerName : '' }));
    const bare = t => String(t || '').replace(/^【[^】]*】/, '');

    // 一个作品下的评论清单，每条只给一行要用的内容。办完的只留最近 40 条
    function board({ acc, title }) {
      let done = 0; const mine = C.visible(list('comments'), ctx()).filter(c => C.acct(c) === acc && c.workTitle === title && !c.purged).sort((a, b) => b.importedAt - a.importedAt || (a.ord || 0) - (b.ord || 0));
      return mine.map(c => ({ c, stage: stageOf(c) })).filter(x => !['sent', 'done'].includes(x.stage) || ++done <= 40).slice(0, 400).map(({ c, stage }) => {
        const d = C.currentDraft(c), sent = [...c.drafts].reverse().find(x => x.ext.status === '已核验');
        return { id: c.id, stage, kinds: kinds(c), aim: c.aim && c.aim.k !== 'none' ? C.AIM[c.aim.k] : '', text: c.text.slice(0, 90), reply: bare(d ? d.text : sent ? sent.ext.posted : '').slice(0, 70), why: (stage === 'error' ? S.errs[c.id] : stage === 'busy' ? S.busy[c.id] : stage === 'human' ? tasksOf(c).map(t => t.why).join('；') : '').slice(0, 80) };
      });
    }

    // 侧栏里的一张卡：这条评论走到哪一步，下一步能做什么
    function card(c) {
      const id = c.id, a = C.acct(c), d = C.currentDraft(c), stage = stageOf(c), done = [...c.drafts].reverse().find(x => x.ext.status === '已核验'), tasks = tasksOf(c), free = tasks.every(t => !t.owner);
      return {
        id, stage, kinds: kinds(c), aim: c.aim ? { k: c.aim.k, label: C.AIM[c.aim.k], why: c.aim.why, by: c.aim.by === 'AI' ? '' : c.aim.by } : null, title: c.workTitle, text: c.text, above: c.above || '', mark: c.mark || '', time: c.atText || '', busy: S.busy[id] || '', err: S.errs[id] || '', tasks, staff: lab('staff'),
        note: stage === 'done' ? (c.items.find(i => i.final) || {}).final || '' : c.why || '', posted: done ? done.ext.posted : '', unsure: c.items.some(i => i.flags.includes('unsure')),
        draft: d ? { n: d.n, text: d.text, label: lab(d.persona), state: d.state, why: d.why, via: d.via || '', failed: d.ext.status === '失败', notes: d.notes, checks: checks(c, d, d.text), cites: d.cites.map(x => { const s = srcOf(x); return { where: s ? s.loc : x.id + ' 资料不存在', quote: x.quote }; }) } : null,
        can: { ai: E.ready() && can('analyze', a), edit: can('edit', a), hand: can('edit', a) && (!waiting(c) || (can('task', a) && free)), review: can('review', a), copy: can('copy', a), ext: can('ext', a), drop: canDrop(c) },
      };
    }
    const checks = (c, d, text) => C.check(Object.assign({}, d, { text }), c, C.checkEnv(d, c, ctx())).map(x => ({ block: x.block, msg: x.msg }));
    // 读错了可以整条删掉：只限自己刚读入、还没批准过、也没人接手的
    const canDrop = c => !!me() && c.seenBy === me().id && can('import', C.acct(c)) && c.drafts.every(d => d.state !== '批准' && d.ext.status === '未执行') && c.tasks.every(t => t.status === 'open' && !t.owner);
    const now1 = (c, n) => { const d = C.currentDraft(c); if (!d || d.n !== n) fail('回复有了更新的一版，请看新的'); return d; };
    const edited = (d, text) => ['saveDraft', { text, persona: d.persona, cover: d.cover, cites: d.cites, notes: d.notes }];
    const clean = t => String(t || '').replace(/\s+/g, ' ').trim();
    // 真人写一条回复要走的几步。task 为真时，连同转给真人的部分一起接下
    function byHand(c, text, persona, task) {
      const t = bare(clean(text)); if (!t) fail('先写回复');
      return [
        ...(task ? [['take', { as: '待拟答', result: '真人写回复：' + t }]] : []), ...c.items.filter(i => i.status === '待判断').map(i => ['editItem', { id: i.id, status: '待拟答' }]),
        ...(c.items.length ? [] : [['addItem', { q: c.text.slice(0, 200), intent: 'B', persona: 'service' }]]),
        ['saveDraft', x => ({ text: `【${lab(persona)}】${t}`, persona, cover: AI.writable(x).map(i => i.id), cites: [] })],
      ];
    }
    const passing = () => ['approve', x => { const y = C.currentDraft(x), left = loose(x).map(i => i.id); return { n: y.n, cover: y.cover.filter(i => left.includes(i)) }; }];
    const ask = ids => { if ((E.ready() || E.agy.state === 'wait') && ids.length) enqueue(ids); };

    function skipping(c) {
      const why = '在评论页决定不回复', left = loose(c);
      if (!c.items.length) return [['addItem', { q: c.text.slice(0, 200), intent: 'A', persona: 'service' }], ['settle', x => ({ id: x.items[0].id, as: '无需答', reason: why })]];
      const steps = [...(waiting(c) ? [['take', { as: '终止', result: why }]] : []), ...left.map(i => ['settle', { id: i.id, as: '无需答', reason: why }])];
      return steps.length ? steps : fail('这条没有等着处理的部分');
    }

    const ops = {
      hello, board, view: ({ ids }) => ids.slice(0, 20).map(id => { const c = byId(id); return c && C.visible([c], ctx()).length ? card(c) : { id, stage: 'lost' }; }),
      use({ env }) { enter(env); render(); }, aicheck: () => E.check(), halt: () => halt(),
      async agree({ acc }) {
        C.need(ctx(), 'import', acc); const by = me().name, at = now(), env = S.env;
        put(env, 'settings', await S.store.mutate(env, 'settings', 'ext', null, cur => { cur = cur || { id: 'ext', ok: [] }; if (!cur.ok.some(x => x.acc === acc)) cur.ok.push({ acc, by, at }); return cur; }));
        await audit(`确认 ${acc} 的账号注册人知道并同意使用浏览器扩展`);
      },
      // 只查有没有录入过，不保存
      find({ acc, title, text, mark }) { try { const r = C.addOne({ acc, title, text, mark }, list('comments'), ctx()); return r.same ? card(byId(r.same)) : null; } catch (e) { return null; } },
      // 读入点了“回复”的那一条。同一作品下已有同样文字的，先给出那一条，由人判断是不是另一个人写的。
      async add({ acc, title, text, above, time, mark, again }) {
        const env = S.env, r = C.addOne({ acc, title, text, above, time, mark, again }, list('comments'), ctx());
        if (!agreed(acc)) fail('先确认账号注册人知道并同意使用扩展', 'agree');
        if (r.same) return { same: true, card: card(byId(r.same)) };
        if (demo() && !list('kb').length) await seedKb();
        const c = await S.store.mutate(env, 'comments', r.c.id, 0, () => r.c); put(env, 'comments', c);
        if (can('analyze', acc)) ask([c.id]);
        return { card: card(byId(c.id)) };
      },
      // 读入页面上已经显示的那些，随后成批归类和拟答。读过的不重复保存
      async addMany({ acc, title, rows }) {
        const env = S.env, r = C.addMany({ acc, title, list: rows }, list('comments'), ctx()), keys = {}, saved = []; let lost = 0;
        if (!agreed(acc)) fail('先确认账号注册人知道并同意使用扩展', 'agree');
        if (demo() && !list('kb').length) await seedKb();
        r.added.forEach((x, i) => { x.c.ord = i; }); r.same.forEach(x => { keys[x.id] = x.key; });
        await each(r.added, 5, async x => { try { put(env, 'comments', await S.store.create(env, 'comments', x.c.id, x.c), true); keys[x.c.id] = x.key; saved.push(x.c); tick(); } catch (e) { lost++; } });
        render(); if (saved.length) await audit(`从评论页读入 ${saved.length} 条评论，作品“${r.added[0].c.workTitle}”`);
        if (can('analyze', acc)) ask(saved.sort((a, b) => a.ord - b.ord).map(c => c.id));
        return { added: saved.length, same: r.same.length, bad: r.bad.length, lost, keys };
      },
      check: ({ id, n, text }) => { const c = must(id); return checks(c, now1(c, n), clean(text)); },
      // 真人写的回复，边写边检查
      trial: ({ id, text }) => { const t = bare(clean(text)); return t ? checks(must(id), { persona: 'staff', cites: [], cover: [] }, `【${lab('staff')}】${t}`) : []; },
      // 人觉得预判不对，改一下。重新拟答时按改过的写
      async aim({ id, k, why }) { return card(await acts(id, [['setAim', { k, why: clean(why) }]])); },
      redo({ id }) { const c = must(id); C.need(ctx(), 'analyze', C.acct(c)); if (!E.ready()) fail(E.why() + '。现在可以自己写'); enqueue([id]); },
      // 没写成的，连不上时停下的，一起重来
      again({ ids }) { const l = ids.map(must).filter(c => can('analyze', C.acct(c)) && ['error', 'idle'].includes(stageOf(c))); if (!E.ready()) fail(E.why()); enqueue(l.map(c => c.id)); },
      // AI 建议不回复，人觉得要回
      async want({ id }) { const c = must(id); await acts(id, c.items.filter(i => i.status === '待判断').map(i => ['editItem', { id: i.id, status: '待拟答' }])); ops.redo({ id }); },
      // 真人写的回复：接下转给真人的部分，存成草稿。写的人有审核权限的，同时批准，交给扩展去填
      async answer({ id, text }) {
        const c = must(id), pass = can('review', C.acct(c)); S.queue = S.queue.filter(x => x.id !== id);
        const r = await acts(id, [...byHand(c, text, 'staff', waiting(c)), ...(pass ? [passing()] : [])]), y = C.currentDraft(r); return { n: y.n, text: y.text, pass, card: card(r) };
      },
      async save({ id, n, text }) { const d = now1(must(id), n); return card(await acts(id, [edited(d, clean(text))])); },
      // 批准后把最终文字交给扩展去填。改过的先存成新版本，几步一起保存。
      // whole：转给真人的部分，这条回复里也一起答了
      async approve({ id, n, text, whole }) {
        const c = must(id), d = now1(c, n), t = clean(text);
        if (d.state === '批准') { C.apply('copied', c, { n }, ctx()); return { n, text: d.text, card: card(c) }; }
        const all = whole && waiting(c), steps = all ? [['take', { as: '待拟答', result: '真人在回复里一起答了：' + bare(t) }], ['saveDraft', x => Object.assign({}, edited(d, t)[1], { cover: AI.writable(x).map(i => i.id) })]] : t !== d.text || d.state === '退回' ? [edited(d, t)] : [];
        c.items.filter(i => i.status === '待判断' && i.suggest === 'noreply').forEach(i => steps.push(['settle', { id: i.id, as: '无需答', reason: 'AI 建议不用回复，审核时同意' }]));
        steps.push(passing());
        const r = await acts(id, steps), y = C.currentDraft(r); return { n: y.n, text: y.text, card: card(r) };
      },
      async filled({ id, n, copy }) { await acts(id, [['copied', { n, fill: !copy }]]); },
      async back({ id, n }) { return card(await acts(id, [['sendBack', { n, reason: '在评论页撤回，准备修改' }]])); },
      // 人已经在平台上点了发送，并且在评论下面看到了这条回复
      async sent({ id, n, posted }) { const time = now(); return card(await acts(id, [['report', { n, status: '待核验', posted: clean(posted) }], ['verify', { n, place: true, content: true, time }]])); },
      async skip({ id }) { return card(await acts(id, skipping(must(id)))); },
      // AI 建议不用回的，看过以后一起确认
      async skipAll({ ids }) {
        const l = ids.map(must).filter(c => stageOf(c) === 'noreply'); let n = 0, bad = ''; await each(l, 4, async c => { try { await acts(c.id, skipping(c), S.env, true); n++; } catch (e) { bad = explain(e); } });
        render(); if (bad) fail(`确认了 ${n} 条，其余没有保存：${bad}`); return { n };
      },
      async drop({ id }) {
        const c = must(id), env = S.env; if (!canDrop(c)) fail('这一条已经有人处理，不能直接删除');
        S.queue = S.queue.filter(x => x.id !== id); await S.store.remove(env, 'comments', id);
        S.data[env].comments = S.data[env].comments.filter(x => x.id !== id); if (S.open === id) S.open = null;
        await audit('删除一条读错的评论'); render();
      },
      open({ id, view }) { S.view = view === 'config' ? 'config' : 'inbox'; if (id && byId(id)) S.open = id; render(); },
    };

    // ---- 收发 ----
    let linked = false, due = false;
    const send = m => window.postMessage(Object.assign({ wbx: 1, to: 'ext' }, m), '/');
    window.addEventListener('message', async e => {
      const d = e.data; if (e.source !== window || !d || d.wbx !== 1 || d.to !== 'app') return;
      linked = true;
      try {
        if (!Object.prototype.hasOwnProperty.call(ops, d.op)) fail('扩展和工作台的版本对不上，请更新扩展');
        if (d.env && d.env !== S.env) fail('工作台切到了别的项目', 'env');
        send({ id: d.id, ok: true, r: await ops[d.op](d.a || {}) });
      } catch (x) { refused(x); send({ id: d.id, ok: false, why: explain(x), code: (x && x.code) || '' }); }
    });
    // 数据有变化就提醒侧栏来取，短时间内只提醒一次
    function tick() { if (!linked || due) return; due = true; setTimeout(() => { due = false; send({ tick: 1 }); }, 60); }
    const ready = () => send({ ready: 1 });

    // ---- 设置页 ----
    const box = () => `<section><h2>浏览器扩展</h2><p>在${PLATFORM}评论页旁边打开侧栏，点“读入页面上的评论”，AI 归类、预判对方的意图并写好回复，归纳不了的标为待定，由人来写。看过后点“填入”，扩展打开那条评论的回复框并填好，再由人点${PLATFORM}的“发送”。</p>
      <p class="small">只在人点的时候读，只读页面上已经显示的，不翻页，不在后台读，也不会自己发送。用的时候，这个网页要在同一个浏览器里开着。</p>
      ${demo() ? '<p class="small">演示项目配扩展自带的练习页使用，不涉及真实账号。</p>' : `<p class="small">${PLATFORM}的用户协议不允许用工具接入，公约不允许用脚本批量收集信息，账号有被限制的可能。先用小号试，账号注册人同意后再用到正式账号。</p>
      ${consents().map(x => `<p class="row"><b>${h(x.acc)}</b><span class="small">${h(x.by)}于 ${C.fmt(x.at)} 确认账号注册人知道并同意</span>${can('import', x.acc) || S.owner ? btn('extoff', '撤销', { acc: x.acc }, 'link') : ''}</p>`).join('') || '<p class="small">还没有账号确认使用。第一次用时，侧栏会要求确认。</p>'}`}</section>`;
    const actions = {
      async extoff({ acc }) {
        if (!S.owner) C.need(ctx(), 'import', acc); const env = S.env;
        put(env, 'settings', await S.store.mutate(env, 'settings', 'ext', null, cur => cur ? Object.assign(cur, { ok: cur.ok.filter(x => x.acc !== acc) }) : undefined));
        await S.store.audit(env, now(), me() ? me().name : '网页所有者', `撤销 ${acc} 使用浏览器扩展的确认`);
      },
    };
    return { box, actions, tick, ready, ops, byHand };
  }
  root.Quick = { create };
})(window);
