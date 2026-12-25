// 给浏览器扩展用的接口。操作人在平台评论页点了哪一条的“回复”，扩展就把那一条交进来，
// 拟答、检查、审核、转人工和登记都走工作台原有的规则，结果交回侧栏显示和填写。
// 只认同一个窗口里的消息，也就是扩展放进本网页的 bridge.js；外层网页和别的网站发不进来。
(function (root) {
  'use strict';
  const C = root.Core, AI = root.AI, Demo = root.Demo, PLATFORM = '抖音';
  const fail = (m, code) => { const e = new Error(m); if (code) e.code = code; throw e; };
  function create(U) {
    const { S, h, btn, acts, put, list, byId, me, now, can, ctx, proj, audit, enter, render, enqueue, explain, refused, lab, roleN, srcOf, seedKb } = U;
    const demo = () => S.env === 'demo', day = t => C.fmt(t, true);
    // 每个账号第一次用扩展前，要记下“账号注册人知道并同意”。演示项目不涉及真实账号。
    const consents = () => (list('settings').find(x => x.id === 'ext') || {}).ok || [];
    const agreed = acc => demo() || consents().some(x => x.acc === acc);
    const must = id => byId(id) || fail('这条评论已经不在工作台里');
    const loose = c => C.unsettled(c).filter(i => !C.taskFor(c, i.id));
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
      return Object.assign({ ok: true, user: me().name, ai: !!S.sample, accs: accs.map(acc => ({ acc, agreed: agreed(acc), paused: proj().paused.includes(acc), today: sentToday(acc), works: works(acc) })) }, base);
    }

    // 侧栏里的一张卡：这条评论走到哪一步，下一步能做什么
    function card(c) {
      const id = c.id, a = C.acct(c), d = C.currentDraft(c), w = AI.writable(c).length, done = [...c.drafts].reverse().find(x => x.ext.status === '已核验');
      const tasks = C.openTasks(c).map(t => ({ why: t.reason, role: roleN(t.role), urgent: t.urgent }));
      const stage = c.purged || c.gone ? 'done' : c.state !== '正常' ? 'source' : S.busy[id] ? 'busy'
        : c.items.some(i => i.flags.includes('crisis') && !C.END.includes(i.status)) ? 'crisis'
        : d ? (['待核验', '结果不明'].includes(d.ext.status) ? 'check' : d.state === '批准' ? 'ready' : 'review')
        : done && !w ? 'sent' : C.status(c) === '办结' ? 'done' : S.errs[id] ? 'error'
        : !w && c.items.some(i => i.status === '待判断' && i.suggest === 'noreply') ? 'noreply' : !w && tasks.length ? 'human' : 'idle';
      return {
        id, stage, title: c.workTitle, text: c.text, above: c.above || '', busy: S.busy[id] || '', err: S.errs[id] || '', tasks,
        note: stage === 'done' ? (c.items.find(i => i.final) || {}).final || '' : c.why || '', posted: done ? done.ext.posted : '',
        draft: d ? { n: d.n, text: d.text, label: lab(d.persona), state: d.state, why: d.why, failed: d.ext.status === '失败', notes: d.notes, checks: checks(c, d, d.text), cites: d.cites.map(x => { const s = srcOf(x); return { where: s ? s.loc : x.id + ' 资料不存在', quote: x.quote }; }) } : null,
        can: { ai: !!S.sample && can('analyze', a), edit: can('edit', a), review: can('review', a), copy: can('copy', a), ext: can('ext', a), drop: canDrop(c) },
      };
    }
    const checks = (c, d, text) => C.check(Object.assign({}, d, { text }), c, C.checkEnv(d, c, ctx())).map(x => ({ block: x.block, msg: x.msg }));
    // 读错了可以整条删掉：只限自己刚读入、还没批准过、也没人接手的
    const canDrop = c => !!me() && c.seenBy === me().id && can('import', C.acct(c)) && c.drafts.every(d => d.state !== '批准' && d.ext.status === '未执行') && c.tasks.every(t => t.status === 'open' && !t.owner);
    const now1 = (c, n) => { const d = C.currentDraft(c); if (!d || d.n !== n) fail('回复有了更新的一版，请看新的'); return d; };
    const edited = (d, text) => ['saveDraft', { text, persona: d.persona, cover: d.cover, cites: d.cites, notes: d.notes }];
    const clean = t => String(t || '').replace(/\s+/g, ' ').trim();

    const ops = {
      hello, view: ({ ids }) => ids.slice(0, 80).map(id => { const c = byId(id); return c && C.visible([c], ctx()).length ? card(c) : { id, stage: 'lost' }; }),
      use({ env }) { enter(env); render(); },
      async agree({ acc }) {
        C.need(ctx(), 'import', acc); const by = me().name, at = now(), env = S.env;
        put(env, 'settings', await S.store.mutate(env, 'settings', 'ext', null, cur => { cur = cur || { id: 'ext', ok: [] }; if (!cur.ok.some(x => x.acc === acc)) cur.ok.push({ acc, by, at }); return cur; }));
        await audit(`确认 ${acc} 的账号注册人知道并同意使用浏览器扩展`);
      },
      // 只查有没有录入过，不保存
      find({ acc, title, text }) { try { const r = C.addOne({ acc, title, text }, list('comments'), ctx()); return r.same ? card(byId(r.same)) : null; } catch (e) { return null; } },
      // 读入一条并开始拟答。同一作品下已有同样文字的，先给出那一条，由人判断是不是另一个人写的。
      async add({ acc, title, text, above, again }) {
        const env = S.env, r = C.addOne({ acc, title, text, above, again }, list('comments'), ctx());
        if (!agreed(acc)) fail('先确认账号注册人知道并同意使用扩展', 'agree');
        if (r.same) return { same: true, card: card(byId(r.same)) };
        if (demo() && !list('kb').length) await seedKb();
        const c = await S.store.mutate(env, 'comments', r.c.id, 0, () => r.c); put(env, 'comments', c);
        if (S.sample && can('analyze', acc)) enqueue([c.id]);
        return { card: card(byId(c.id)) };
      },
      check: ({ id, n, text }) => { const c = must(id); return checks(c, now1(c, n), clean(text)); },
      redo({ id }) { const c = must(id); C.need(ctx(), 'analyze', C.acct(c)); if (!S.sample) fail('工作台现在打不开 Claude，可以自己写'); enqueue([id]); },
      // AI 建议不回复，人觉得要回
      async want({ id }) { const c = must(id); await acts(id, c.items.filter(i => i.status === '待判断').map(i => ['editItem', { id: i.id, status: '待拟答' }])); ops.redo({ id }); },
      async write({ id, text }) {
        const c = must(id), t = clean(text).replace(/^【[^】]*】/, ''); if (!t) fail('先写回复');
        const steps = c.items.length ? c.items.filter(i => i.status === '待判断').map(i => ['editItem', { id: i.id, status: '待拟答' }]) : [['addItem', { q: c.text.slice(0, 200), intent: 'B', persona: 'service' }]];
        delete S.errs[id];
        return card(await acts(id, [...steps, ['saveDraft', x => {
          const w = AI.writable(x), persona = new Set(w.map(i => i.persona)).size === 1 ? w[0].persona : 'service';
          return { text: `【${lab(persona)}】${t}`, persona, cover: w.map(i => i.id), cites: [] };
        }]]));
      },
      async save({ id, n, text }) { const d = now1(must(id), n); return card(await acts(id, [edited(d, clean(text))])); },
      // 批准后把最终文字交给扩展去填。改过的先存成新版本，几步一起保存。
      async approve({ id, n, text }) {
        const c = must(id), d = now1(c, n), t = clean(text);
        if (d.state === '批准') { C.apply('copied', c, { n }, ctx()); return { n, text: d.text, card: card(c) }; }
        const steps = t !== d.text || d.state === '退回' ? [edited(d, t)] : [];
        c.items.filter(i => i.status === '待判断' && i.suggest === 'noreply').forEach(i => steps.push(['settle', { id: i.id, as: '无需答', reason: 'AI 建议不用回复，审核时同意' }]));
        steps.push(['approve', x => { const y = C.currentDraft(x), left = loose(x).map(i => i.id); return { n: y.n, cover: y.cover.filter(i => left.includes(i)) }; }]);
        const r = await acts(id, steps), y = C.currentDraft(r); return { n: y.n, text: y.text, card: card(r) };
      },
      async filled({ id, n, copy }) { await acts(id, [['copied', { n, fill: !copy }]]); },
      async back({ id, n }) { return card(await acts(id, [['sendBack', { n, reason: '在评论页撤回，准备修改' }]])); },
      // 人已经在平台上点了发送，并且在评论下面看到了这条回复
      async sent({ id, n, posted }) { const time = now(); return card(await acts(id, [['report', { n, status: '待核验', posted: clean(posted) }], ['verify', { n, place: true, content: true, time }]])); },
      async skip({ id }) {
        const c = must(id), why = { as: '无需答', reason: '在评论页决定不回复' }, left = loose(c);
        if (c.items.length && !left.length) fail('剩下的问题已经转给真人，在工作台里处理');
        return card(await acts(id, c.items.length ? left.map(i => ['settle', { id: i.id, ...why }]) : [['addItem', { q: c.text.slice(0, 200), intent: 'A', persona: 'service' }], ['settle', x => ({ id: x.items[0].id, ...why })]]));
      },
      async drop({ id }) {
        const c = must(id), env = S.env; if (!canDrop(c)) fail('这一条已经有人处理，不能直接删除');
        S.queue = S.queue.filter(x => x.id !== id); await S.store.remove(env, 'comments', id);
        S.data[env].comments = S.data[env].comments.filter(x => x.id !== id); if (S.open === id) S.open = null;
        await audit('删除一条读错的评论'); render();
      },
      open({ id }) { S.view = 'inbox'; if (id && byId(id)) S.open = id; render(); },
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
    const box = () => `<section><h2>浏览器扩展</h2><p>在${PLATFORM}评论页旁边打开侧栏，点某条评论的“回复”，这里拟答，看过后填进回复框，再由人点${PLATFORM}的“发送”。扩展只读点到的那一条，点楼中楼时连同它上面的对话，不会自己发送。用的时候，这个网页要在同一个浏览器里开着。</p>
      ${demo() ? '<p class="small">演示项目配扩展自带的练习页使用，不涉及真实账号。</p>' : `<p class="small">${PLATFORM}的用户协议不允许用工具接入，账号有被限制的可能。先用小号试，账号注册人同意后再用到正式账号。</p>
      ${consents().map(x => `<p class="row"><b>${h(x.acc)}</b><span class="small">${h(x.by)}于 ${C.fmt(x.at)} 确认账号注册人知道并同意</span>${can('import', x.acc) || S.owner ? btn('extoff', '撤销', { acc: x.acc }, 'link') : ''}</p>`).join('') || '<p class="small">还没有账号确认使用。第一次用时，侧栏会要求确认。</p>'}`}</section>`;
    const actions = {
      async extoff({ acc }) {
        if (!S.owner) C.need(ctx(), 'import', acc); const env = S.env;
        put(env, 'settings', await S.store.mutate(env, 'settings', 'ext', null, cur => cur ? Object.assign(cur, { ok: cur.ok.filter(x => x.acc !== acc) }) : undefined));
        await S.store.audit(env, now(), me() ? me().name : '网页所有者', `撤销 ${acc} 使用浏览器扩展的确认`);
      },
    };
    return { box, actions, tick, ready, ops };
  }
  root.Quick = { create };
})(window);
