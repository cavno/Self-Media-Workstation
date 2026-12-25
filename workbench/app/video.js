// “视频”页：登记素材、对着本机录像逐句校对、确认并导出字幕。规则在 captions.js。
(function (root) {
  'use strict';
  const C = root.Core, K = root.Captions, PAGE = 40;
  function create(U) {
    const { S, h, tag, btn, opt, form, reason, say, run, put, list, me, now, can, ctx, proj, audit, render } = U;
    const $ = s => document.querySelector(s), videos = () => [...list('videos')].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
    const vid = id => list('videos').find(v => v.id === (id || S.vid)), lines = v => v && v.sub ? K.linesOf(list('vsubs'), v.id).slice(0, v.sub.n) : [];
    const st = { page: 0, only: '', shape: '', line: '', url: '', file: null, until: null, ai: null };
    const clock = ms => { const s = Math.floor(ms / 1000); return `${s >= 3600 ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    const tone = s => ({ 可用: 'ok', 已确认: 'ok', 停用: 'hot', 待确认: 'warn', 待校对: 'warn' }[s] || '');
    const shapeOf = v => st.shape || (v.sub.media.h > v.sub.media.w ? 'tall' : 'wide');

    // ---- 页面 ----
    function page() {
      if (!can('v.view')) return '<div class="page"><p class="empty">你没有查看视频素材的权限。</p></div>';
      const v = vid(); return v ? one(v) : all();
    }
    function all() {
      const l = videos();
      return `<div class="page"><section><div class="row"><h2>视频素材</h2>${can('v.add') ? btn('vadd', '登记素材', {}, 'go') : ''}</div>
        <p class="small">先登记素材并确认用途，再用电脑上的“视频处理程序”转写，把得到的文稿导入这里校对。录像一直留在自己的电脑上。</p></section>
        ${l.map(v => { const L = lines(v), ok = L.filter(K.settled).length; return `<div class="box"><p class="row"><b>${h(v.name)}</b>${tag(v.state === '待确认' ? '用途待确认' : v.state, tone(v.state))}${v.sub ? tag('字幕稿' + v.sub.state, tone(v.sub.state)) : ''}</p>
          <p class="meta"><span>${h(v.source)}</span><span>拍摄于 ${h(v.day)}</span>${v.sub ? `<span>已校对 ${ok}/${v.sub.n} 句</span>` : '<span>还没有文稿</span>'}</p><div class="row">${btn('vopen', '打开', { id: v.id })}</div></div>`; }).join('') || '<p class="empty">还没有素材。</p>'}</div>`;
    }
    function one(v) {
      const L = lines(v), sub = v.sub, ok = L.filter(K.settled).length, edit = sub && sub.state === '待校对' && v.state === '可用' && can('v.edit');
      const canUse = v.state === '可用' && v.rights.uses.includes('transcribe');
      return `<div class="page"><section><div class="row">${btn('vback', '返回素材列表')}</div><div class="row"><h2>${h(v.name)}</h2>${tag(v.state === '待确认' ? '用途待确认' : v.state, tone(v.state))}${sub ? tag(`字幕稿第 ${sub.ver} 版 ${sub.state}`, tone(sub.state)) : ''}</div>
        <p class="meta"><span>来源：${h(v.source)}</span><span>拍摄于 ${h(v.day)}</span>${v.place ? `<span>存放在 ${h(v.place)}</span>` : ''}${v.rights ? `<span>允许：${v.rights.uses.map(k => K.USES[k]).join('、')}（${h(v.rights.by)}确认）</span>` : ''}</p>
        <div class="row">${can('v.rights') ? btn('vrights', v.state === '可用' ? '修改用途' : '确认用途', { id: v.id }, v.state === '待确认' ? 'go' : '') + (v.state !== '停用' ? btn('vstop', '停用', { id: v.id }, 'bad') : '') : ''}${canUse && can('v.edit') && !(sub && sub.state === '已确认') ? btn('vimport', sub ? '换一份文稿' : '导入文稿', { id: v.id }, sub ? '' : 'go') : ''}</div>
        ${v.state === '待确认' ? '<p class="small">确认用途后才能导入文稿。</p>' : ''}${canUse && !sub ? '<p class="small">用“视频处理程序”转写录像，会得到名字以“_文稿.json”结尾的文件，在这里导入。</p>' : ''}</section>
        ${sub ? proof(v, L, ok, edit) : ''}
        <details id="vhist"><summary>处理记录</summary><ul class="plain">${[...(v.hist || [])].reverse().map(x => `<li>${C.fmt(x.at)} ${h(x.by)}：${h(x.what)}</li>`).join('') || '<li>没有记录</li>'}</ul></details></div>`;
    }
    const shown = L => L.filter(l => st.only === 'left' ? !K.settled(l) : st.only === 'mark' ? K.marked(l) : true);
    function proof(v, L, ok, edit) {
      const F = shown(L), pages = Math.max(1, Math.ceil(F.length / PAGE)); st.page = Math.min(st.page, pages - 1);
      const done = v.sub.state === '已确认', left = v.sub.n - ok, P = F.slice(st.page * PAGE, st.page * PAGE + PAGE);
      const nav = pages > 1 ? `<div class="row">${btn('vpage', '上一页', { p: st.page - 1 }, '', !st.page)}<span>第 ${st.page + 1} 页，共 ${pages} 页</span>${btn('vpage', '下一页', { p: st.page + 1 }, '', st.page + 1 >= pages)}</div>` : '';
      return `<section><h2>校对字幕</h2><progress max="${v.sub.n}" value="${ok}" aria-label="校对进度"></progress><p>已校对 ${ok} 句，还剩 ${left} 句。${L.length < v.sub.n ? '正在读取其余句子…' : ''}</p>
        ${edit ? `<p class="small">点时间听原声，改好后按回车，就会标为已校对并跳到下一句。需要指定断开的位置时，在文字里加一条竖线 |。没有标记的句子也可能有错，每句都要听。</p>` : ''}
        <div class="row"><select id="vonly" aria-label="显示哪些句子" style="width:auto">${opt('', `全部 ${L.length} 句`, st.only)}${opt('left', `没校对的 ${L.filter(l => !K.settled(l)).length} 句`, st.only)}${opt('mark', `有标记的 ${L.filter(K.marked).length} 句`, st.only)}</select>
        ${edit ? btn('vai', st.ai ? `AI 正在检查 ${st.ai}` : '让 AI 检查错字', { id: v.id }, '', !!st.ai || !U.E.any()) : ''}</div>
        ${nav}<div class="items">${P.map(l => row(l, edit)).join('') || '<p class="empty">这里没有句子。</p>'}</div>${nav}</section>
        ${done ? out(v, L) : `<section><h2>确认字幕稿</h2>${left ? `<p>全部校对完才能确认，还剩 ${left} 句。</p>` : '<p>每一句都校对过了。确认后字幕稿会锁定，才能导出。</p>'}<div class="row">${can('v.confirm') ? btn('vconfirm', '确认字幕稿', { id: v.id }, 'go', !!left || L.length < v.sub.n || v.state !== '可用') : '<p class="small">由有“确认字幕稿”权限的角色来确认。</p>'}</div></section>`}`;
    }
    function row(l, edit) {
      const f = S.F['vl-' + l.id], val = f != null ? f : l.t;
      const alt = l.x.filter(([, n, a]) => n || a).map(([p, n, a]) => { const b = l.o.slice(Math.max(0, p - 3), p), c = l.o.slice(p + n, p + n + 3); return `…${h(b)}<mark>${h(a || '（没有这几个字）')}</mark>${h(c)}…`; });
      return `<div class="ln${st.line === l.id ? ' now' : ''}${l.off ? ' off' : ''}" id="r-${l.id}"><div class="side">${btn('vplay', clock(l.s), { l: l.id })}${l.ok ? tag('已校对', 'ok') : ''}${l.off ? tag('不上字幕') : ''}</div>
        <div>${edit ? `<textarea rows="1" id="vl-${l.id}" data-line="${l.id}" aria-label="${clock(l.s)} 的字幕">${h(val)}</textarea>` : `<p>${h(l.t)}</p>`}
        ${l.bad ? '<p class="small">两个模型的结果相差很大，请仔细听。</p>' : alt.length && l.t === l.o ? `<p class="small alt">另一个模型听成：${alt.join('；')}</p>` : ''}
        ${edit ? (l.sug || []).map((s, i) => `<p class="row">AI 建议把“${h(s.from)}”改成“${h(s.to)}”${s.why ? `，${h(s.why)}` : ''} ${btn('vsug', '采用', { l: l.id, i, y: 1 })}${btn('vsug', '不改', { l: l.id, i, y: '' })}</p>`).join('') : ''}
        ${edit ? `<div class="row">${btn('vok', l.ok && f == null ? '取消已校对' : '校对好了', { l: l.id, y: l.ok && f == null ? '' : 1 })}${btn('voff', l.off ? '恢复字幕' : '不上字幕', { l: l.id }, 'link')}</div>` : ''}</div></div>`;
    }
    function out(v, L) {
      let q = [], err = ''; try { q = K.cues(L, shapeOf(v), proj().terms); } catch (e) { err = e.message; }
      const fast = q.filter(K.fast).length;
      return `<section><h2>导出字幕</h2><p>${h(v.sub.okBy)}在 ${C.fmt(v.sub.okAt)} 确认了第 ${v.sub.ver} 版。</p>
        <label>画面方向<select id="vshape">${Object.entries(K.SHAPES).map(([k, s]) => opt(k, `${s.name}，每行最多 ${s.max} 字`, shapeOf(v))).join('')}</select></label>
        ${err ? `<p class="tag hot">${h(err)}</p>` : `<p>共 ${q.length} 条字幕。${fast ? `有 ${fast} 条说得很快，每秒超过 9 字，观众可能来不及看。` : ''}</p><details id="vcues"><summary>预览断句</summary><div class="scroll"><table>${q.slice(0, 300).map(c => `<tr><td class="t">${clock(c[0])}</td><td>${h(c[2])}${K.fast(c) ? ' ' + tag('偏快', 'warn') : ''}</td></tr>`).join('')}</table></div>${q.length > 300 ? `<p class="small">这里只显示前 300 条。</p>` : ''}</details>
        <div class="row">${btn('vexport', '导出字幕包', { id: v.id, k: 'json' }, 'go')}${btn('vexport', '导出 SRT', { id: v.id, k: 'srt' })}${can('v.edit') ? btn('vreopen', '重新打开修改', { id: v.id }) : ''}</div><p class="small">字幕包交给“视频处理程序”，用来生成带字幕的视频。SRT 可以导入剪映。</p>`}</section>`;
    }
    const termsBox = own => `<section><div class="row"><h2>专有名词</h2>${own ? btn('vterms', '修改') : ''}${proj().terms.length ? btn('vcopy', '复制') : ''}</div><p class="small">人名、书名、术语。校对字幕时给 AI 参考，断句时不会拆开；转写前把它们粘贴到“视频处理程序”里，识别会更准。</p><p>${h(proj().terms.join('、')) || '还没有填写。'}</p></section>`;

    // ---- 录像播放 ----
    // 播放器放在会重画的区域外面，这样保存一句不会打断播放
    const el = () => $('#vid'), note = t => { $('#vnote').textContent = t; };
    function sync(on) {
      const v = on && can('v.view') ? vid() : null, show = !!(v && v.sub); $('#player').hidden = !show;
      if (!show) { if (!el().paused) el().pause(); return; }
      if (st.of !== S.env + v.id) { st.of = S.env + v.id; st.file = null; el().pause(); el().removeAttribute('src'); el().load(); $('#vfile').value = ''; if (st.url) URL.revokeObjectURL(st.url); st.url = ''; note(`请选择：${v.sub.media.name}`); }
    }
    async function mark(f) { // 与处理程序的算法一致：大小加首尾各 1 MB
      const M = 1 << 20, bits = [new TextEncoder().encode(String(f.size)), new Uint8Array(await f.slice(0, M).arrayBuffer())];
      if (f.size > M) bits.push(new Uint8Array(await f.slice(Math.max(M, f.size - M)).arrayBuffer()));
      const all = new Uint8Array(bits.reduce((n, b) => n + b.length, 0)); let p = 0; for (const b of bits) { all.set(b, p); p += b.length; }
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
    }
    async function pick(f) {
      if (!f) return; const v = vid(); if (st.url) URL.revokeObjectURL(st.url); st.url = URL.createObjectURL(f); st.file = f.name; st.until = null; el().src = st.url; note('正在核对录像…');
      const same = await mark(f) === v.sub.media.mark; if (st.file !== f.name) return;
      const near = await new Promise(r => { const e = el(); if (e.readyState) r(Math.abs(e.duration * 1000 - v.sub.media.dur) < 1500); else { e.addEventListener('loadedmetadata', () => r(Math.abs(e.duration * 1000 - v.sub.media.dur) < 1500), { once: true }); e.addEventListener('error', () => r(null), { once: true }); } });
      if (near === null) note('浏览器放不了这种格式。处理程序会在录像旁边生成一份“_预览.mp4”，请选那一份。');
      else note(same ? '录像与文稿一致。' : near ? '文件不同，但时长与文稿一致，可以用来校对。' : '这个录像与文稿对不上，请重新选择。');
    }
    function play(l) {
      st.line = l.id; document.querySelectorAll('.ln.now').forEach(x => x.classList.remove('now')); const r = $('#r-' + l.id); if (r) r.classList.add('now');
      if (!st.url) { note('先打开本机录像，才能听原声。'); return; }
      el().currentTime = Math.max(0, l.s / 1000 - .1); st.until = l.e / 1000 + .15; el().play().catch(() => note('没有播放成功，请再点一次。'));
    }
    el().addEventListener('timeupdate', () => { if (st.until != null && el().currentTime >= st.until) { el().pause(); st.until = null; } });
    el().addEventListener('seeking', () => { if (st.until != null && Math.abs(el().currentTime - st.until) > 60) st.until = null; });
    $('#vfile').addEventListener('change', e => run(() => pick(e.target.files[0])));
    document.addEventListener('change', e => { if (e.target.id === 'vonly') { st.only = e.target.value; st.page = 0; render(); } if (e.target.id === 'vshape') { st.shape = e.target.value; render(); } });
    document.addEventListener('keydown', e => {
      const id = e.target.dataset && e.target.dataset.line; if (!id || e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault(); if (!e.repeat) run(() => finish(id));
    });

    // ---- 操作 ----
    async function act(id, op, args) {
      const seen = vid(id), k = ctx(), env = S.env; K.apply(op, seen, args, k);
      const n = await S.store.mutate(env, 'videos', id, seen ? seen.v : 0, cur => K.apply(op, cur, args, k));
      put(env, 'videos', n); await audit(`视频“${n.name}”：${n.hist[n.hist.length - 1].what}`); return n;
    }
    // 改一句。同一份里别的句子可能正由别人改，所以只比对这一句
    async function change(id, args) {
      const v = vid(), l = lines(v).find(x => x.id === id), k = ctx(), env = S.env, seen = JSON.stringify([l.t, !!l.off]);
      const n = await S.store.mutate(env, 'vsubs', l.part, null, cur => {
        if (!cur) throw new Error('字幕稿已被替换，请刷新'); const now = cur.lines.find(x => x.id === id);
        if (!now || JSON.stringify([now.t, !!now.off]) !== seen) throw new Error('这一句刚被别人改过，已换成最新内容，请核对');
        return K.editLine(vid(v.id), cur, id, args, k);
      });
      put(env, 'vsubs', n);
    }
    async function finish(id) {
      const F = shown(lines(vid())), i = F.findIndex(l => l.id === id), next = F[i + 1], f = S.F['vl-' + id];
      await change(id, Object.assign(f != null ? { t: f } : {}, { ok: true })); if (S.F['vl-' + id] === f) delete S.F['vl-' + id];
      if (next) { const at = shown(lines(vid())).findIndex(l => l.id === next.id); st.page = Math.floor(at / PAGE); st.line = next.id; }
      render(); const e = next && $('#vl-' + next.id); if (e) { e.focus(); e.scrollIntoView({ block: 'center' }); if (st.url) play(next); }
    }
    async function save(name, text) {
      if (S.downloads) { try { const z = /\.srt$/.test(name); await S.downloads.save({ filename: z ? name.replace(/srt$/, 'zip') : name, data: z ? K.zip(name, text) : text }); say(z ? '已导出，解压后就是 SRT 文件' : '已导出 ' + name); return true; } catch (e) { if (e && e.code === 'declined') return false; if (e && e.code === 'rate_limited') throw new Error('刚才的下载还没处理完，稍等再试'); } }
      return !!await form({ title: '复制保存', intro: `这里不能直接下载。请全选复制，用记事本保存为“${name}”，编码选 UTF-8。`, ok: '完成', fields: [{ id: 't', label: '内容', type: 'area', value: text }] });
    }
    const actions = {
      vopen(d) { S.vid = d.id; Object.assign(st, { page: 0, only: '', shape: '', line: '' }); render(); $('#main').scrollTop = 0; },
      vback() { S.vid = null; render(); },
      vpage(d) { st.page = +d.p; render(); const e = $('.ln'); if (e) e.scrollIntoView({ block: 'center' }); },
      async vadd() {
        C.need(ctx(), 'v.add');
        const r = await form({ title: '登记素材', fields: [{ id: 'name', label: '名称', required: true, hint: '例如 第 8 期 完整录像' }, { id: 'source', label: '来源，谁拍的、从哪里来', required: true }, { id: 'day', label: '拍摄日期', type: 'date', required: true }, { id: 'place', label: '录像存放在哪里（选填）', hint: '例如 办公室电脑 D 盘 录像文件夹' }], ok: '登记' });
        if (!r) return; const id = C.uid('v'); await act(id, 'register', Object.assign(r, { id })); S.vid = id; render(); say('已登记，等有权限的角色确认用途');
      },
      async vrights(d) {
        const v = vid(d.id), u = v.rights ? v.rights.uses : []; C.need(ctx(), 'v.rights');
        const r = await form({ title: '确认素材用途', intro: '只勾选拍摄方和讲者都同意的用途。没有勾选的，工作台不允许做。', fields: [...Object.entries(K.USES).map(([k, t]) => ({ id: k, label: t, type: 'check', value: u.includes(k) })), { id: 'note', label: '依据（选填）', value: v.rights ? v.rights.note : '', hint: '例如 讲者 12 月 24 日同意' }] });
        if (r) await act(d.id, 'rights', r);
      },
      async vstop(d) { const r = await reason('停用素材'); if (r) await act(d.id, 'disable', r); },
      async vimport(d) {
        const v = vid(d.id); C.need(ctx(), 'v.edit'); K.allow(v, 'transcribe');
        const r = await form({ title: v.sub ? '换一份文稿' : '导入文稿', intro: v.sub ? '现在的校对内容会全部丢掉，换成新的文稿。' : '选择处理程序生成的“_文稿.json”文件。', bad: !!v.sub, ok: v.sub ? '丢掉并替换' : '导入', fields: [{ id: 'file', label: '文稿文件', type: 'file', required: true }] });
        if (!r) return; if (!r.file) throw new Error('没有选择文件');
        const p = K.parsePack(await r.file.text()), parts = K.split(v.id, p.lines), env = S.env, old = list('vsubs').filter(x => x.vid === v.id);
        K.apply('attach', v, { media: p.media, n: p.lines.length, parts: parts.length }, ctx());
        for (const x of parts) put(env, 'vsubs', await S.store.mutate(env, 'vsubs', x.id, null, () => x));
        await act(v.id, 'attach', { media: p.media, n: p.lines.length, parts: parts.length });
        for (const x of old.filter(o => !parts.some(y => y.id === o.id))) { await S.store.remove(env, 'vsubs', x.id); S.data[env].vsubs = S.data[env].vsubs.filter(y => y.id !== x.id); }
        Object.keys(S.F).filter(k => k.startsWith('vl-')).forEach(k => delete S.F[k]); st.of = ''; st.page = 0; render(); say(`已导入 ${p.lines.length} 句。在播放器里打开录像，就可以开始校对`);
      },
      vplay(d) { play(lines(vid()).find(l => l.id === d.l)); },
      vok: d => d.y ? finish(d.l) : change(d.l, { ok: false }),
      voff: d => { const l = lines(vid()).find(x => x.id === d.l); return change(d.l, l.off ? { off: false } : { off: true, ok: true }); },
      async vsug(d) {
        const l = lines(vid()).find(x => x.id === d.l), s = l.sug[+d.i], rest = l.sug.filter((_, i) => i !== +d.i), f = S.F['vl-' + d.l], cur = f != null ? f : l.t;
        if (!d.y) return change(d.l, { sug: rest }); if (!cur.includes(s.from)) throw new Error('这句话已经改过，找不到要替换的字');
        const t = cur.replace(s.from, () => s.to); await change(d.l, { t, sug: rest.filter(x => t.includes(x.from)) }); delete S.F['vl-' + d.l]; render();
      },
      async vai(d) {
        const v = vid(d.id), env = S.env, P = proj(), L = lines(v).filter(l => !K.settled(l) && !l.off); C.need(ctx(), 'v.edit'); K.allow(v, 'transcribe');
        if (!L.length) throw new Error('没有待校对的句子');
        if (!await form({ title: '让 AI 检查错字', intro: `会把 ${L.length} 句文字交给 ${U.E.any()}，大约调用 ${Math.ceil(L.length / 40)} 次，用量算在你的账号里。AI 只提建议，要不要改由你决定。`, ok: '开始检查' })) return;
        let n = 0;
        try {
          for (let i = 0; i < L.length; i += 40) {
            st.ai = `${Math.min(i + 40, L.length)}/${L.length}`; render();
            const B = L.slice(i, i + 40), got = K.fixes(AI.parse(await U.ask(K.prompt(P, P.terms) + '\n\n数据：\n' + JSON.stringify({ lines: B.map(K.ask) }))), B);
            if (S.env !== env || S.vid !== v.id) throw new Error('离开了这份字幕稿，AI 检查已停止');
            for (const id of Object.keys(got)) { const x = lines(vid()).find(y => y.id === id); if (x && x.t === B.find(y => y.id === id).t && !x.ok) { await change(id, { sug: got[id] }); n += got[id].length; } }
          }
        } finally { st.ai = null; render(); }
        say(n ? `AI 提了 ${n} 处建议，在“有标记的”句子里查看` : 'AI 没有发现错字，仍然要逐句听');
      },
      async vconfirm(d) {
        const v = vid(d.id); C.need(ctx(), 'v.confirm'); if (Object.keys(S.F).some(k => k.startsWith('vl-') && lines(v).some(l => 'vl-' + l.id === k && l.t !== S.F[k]))) throw new Error('还有没保存的修改，先按回车保存');
        const r = await form({ title: '确认字幕稿', intro: `共 ${v.sub.n} 句，其中 ${lines(v).filter(l => l.off).length} 句不上字幕。确认后锁定。`, ok: '确认', fields: [{ id: 'heard', label: '已对照原声，字幕如实反映讲者说的话', type: 'check' }] });
        if (r) { await act(d.id, 'confirm', { heard: r.heard, lines: lines(vid(d.id)) }); say('字幕稿已确认，可以导出'); }
      },
      async vreopen(d) { const r = await reason('重新打开字幕稿', '为什么要改'); if (r) await act(d.id, 'reopen', r); },
      async vexport(d) {
        const v = vid(d.id), L = lines(v); K.exportable(v, L, ctx()); const q = K.cues(L, shapeOf(v), proj().terms), base = v.sub.media.name.replace(/\.[^.]+$/, '');
        const text = d.k === 'srt' ? K.srt(q) : K.pack(v, q, ctx()), name = d.k === 'srt' ? base + '.srt' : base + '_字幕包.json';
        if (await save(name, text)) await audit(`视频“${v.name}”：导出第 ${v.sub.ver} 版字幕`);
      },
      async vterms() { const r = await form({ title: '专有名词', intro: '每行一个。', fields: [{ id: 't', label: '人名、书名、术语', type: 'area', value: proj().terms.join('\n') }] }); if (r) await U.setProject(s => Object.assign(s, { terms: [...new Set(U.rowsOf(r.t).flatMap(x => x.split(/[、，,]/)).map(x => x.trim()).filter(x => x && x.length <= 30))].slice(0, 300) }), '修改专有名词'); },
      async vcopy() { try { await navigator.clipboard.writeText(proj().terms.join('，')); say('已复制'); } catch (e) { throw new Error('浏览器不允许自动复制，请手动选中复制'); } },
    };
    return { page, sync, actions, termsBox };
  }
  root.Video = { create };
})(window);
