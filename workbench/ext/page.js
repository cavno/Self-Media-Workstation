// 放进抖音评论页和练习页。侧栏开着时才监听，关掉就停，也忘掉读过的内容。
// 操作人点“读入”时，读页面上已经显示的评论；点“填入”时，打开那条评论的回复框，放进批准过的文字。
// 不翻页，不点“发送”，不发网络请求。昵称只在这里用来分清是谁，不交出去。
(function () {
  'use strict';
  const F = window.WbFind, site = location.protocol === 'chrome-extension:' ? 'practice' : 'douyin';
  const AT = /^(回复\s*)?@[^\s@:：【]{1,30}(\s*[:：]\s*|\s+|$)/; // 有的回复框一打开就写着“回复 @某人：”
  const ports = new Set(), seen = new Map(), wrote = new WeakMap(), wait = ms => new Promise(r => setTimeout(r, ms));
  const MAX = 200; // 一次最多交出去几条
  let n = 0, cur = null, spot = null, tap = null, timer = 0, me = '';
  const send = m => ports.forEach(p => { try { p.postMessage(m); } catch (e) { ports.delete(p); } });

  // ---- 记住读过的评论 ----
  // 昵称、原文和主评论合起来算一个八位的标记，同样文字的两个人就分得开
  function mark(c) { let x = 0x811c9dc5; for (const k of [c.nick, c.text, c.root].join('\n')) { x ^= k.codePointAt(0); x = Math.imul(x, 0x01000193) >>> 0; } return x.toString(16).padStart(8, '0'); }
  function keep(c) {
    const m = mark(c); let o = [...seen.values()].find(x => x.mark === m && x.text === c.text);
    if (!o) {
      o = { key: 'k' + (++n), at: 0, box: null }; seen.set(o.key, o);
      if (seen.size > 1500) for (const [k, x] of seen) if (!x.fill && x !== o) { seen.delete(k); break; }
    }
    return Object.assign(o, { btn: c.btn, el: c.el, text: c.text, nick: c.nick, root: c.root, mark: m });
  }

  function onClick(e) {
    if (!e.isTrusted) return;
    tap = F.target(e); const btn = F.button(tap); if (!btn) return;
    let c = F.comment(btn); if (c && c.submit) return;
    if (c) { const a = F.about(c), up = F.above(c); c = Object.assign(c, { nick: a.nick, time: a.time, root: up.root, above: up.text }); }
    // 没认出文字的也记下来，人选中文字以后，仍知道该填进哪个框
    cur = c ? keep(c) : { key: 'k' + (++n), btn, text: '' }; seen.set(cur.key, cur); cur.at = Date.now(); cur.box = null;
    send({ click: c ? { key: cur.key, text: c.text, above: c.above, time: c.time, mark: cur.mark, sure: c.sure, cut: c.cut } : { key: cur.key, none: true } });
  }
  // 记住光标最近停在哪个输入框。刚点完“回复”就自动得到光标的，多半是这条评论的回复框。
  function onFocus(e) {
    const b = F.box(F.target(e)); if (!b) return; spot = b;
    if (cur && !cur.box && Date.now() - cur.at < 1500 && F.roomy(b)) cur.box = b;
  }
  const live = b => !!b && b.isConnected && F.shown(b);
  // 网页重画以后重新找到这一条，找不到就不填。同样文字的另一个人也可能在页面上，所以昵称也要对得上。没认出文字的，只能认原来那个按钮，或者点它以后打开的回复框
  function locate(o) {
    if (!o.text) return o.btn.isConnected || (o === cur && live(o.box));
    if (o.btn.isConnected) { const c = F.comment(o.btn); if (c && c.text === o.text) { o.el = c.el; return true; } }
    const l = F.all(me).every.filter(c => c.text === o.text), same = l.filter(c => mark(c) === o.mark), c = one(same) || one(l.filter(c => c.nick === o.nick));
    if (c) { o.btn = c.btn; o.el = c.el; } return !!c;
  }
  const one = l => l.length === 1 ? l[0] : null;
  // 侧栏重开过，或者网页刷新过，就按原文和标记再认一次。没有标记的，页面上只有一条同样文字时才算
  function recall({ text, mark: m }) { const l = F.all(me).every.filter(c => c.text === text), c = one(m ? l.filter(x => mark(x) === m) : l); return c && keep(c); }
  // 全页共用一个回复框的，框属于刚点过“回复”的那一条，不能给别的评论用
  const taken = (o, b) => !!cur && cur !== o && cur.box === b;
  function boxOf(o) {
    const b = o.btn.isConnected ? F.boxAfter(o.btn) : null; if (b && !taken(o, b)) return b;
    return o === cur && live(o.box) ? o.box : null;
  }

  // ---- 填入 ----
  function pick(b, end) {
    b.focus();
    // 人点的是侧栏，网页这时没有焦点，有的编辑器因此不理会选中的范围，要告诉它一声
    if (!document.hasFocus()) { b.dispatchEvent(new FocusEvent('focus')); b.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true })); }
    if ('value' in b) b.setSelectionRange(end ? b.value.length : 0, b.value.length);
    else if (!end) document.execCommand('selectAll');
    else { const s = getSelection(); s.selectAllChildren(b); s.collapseToEnd(); }
  }
  // 这些编辑器自己管着框里的内容，绕过它们直接写，会让整个网页出错
  const managed = b => b.matches('[data-slate-editor],[data-lexical-editor],.ProseMirror,.ql-editor') || !!b.querySelector('[data-offset-key],[data-contents]');
  const ways = [
    // 编辑器都认得“粘贴”和“输入”，先按这两种方式给。普通的框不处理它们，再直接写
    (b, t) => { const d = new DataTransfer(); d.setData('text/plain', t); return !b.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true, composed: true })); },
    (b, t) => !b.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: t, bubbles: true, cancelable: true, composed: true })),
    (b, t) => !managed(b) && document.execCommand('insertText', false, t),
  ];
  async function put(b, text, over) {
    const t = F.flat(text), old = F.flat(F.value(b)), at = old.match(AT), rest = at ? old.slice(at[0].length) : old;
    const right = () => F.tight(F.value(b).replace(AT, '')) === F.tight(t);
    if (right()) return { ok: true };
    // 回复框里有别人写的字，不覆盖
    if (rest && !over && wrote.get(b) !== F.tight(rest)) return { has: rest.slice(0, 200) };
    const end = !!at && !rest, full = at && rest ? at[0] + t : t; // 换掉人写的字时，留住开头的“回复 @某人：”
    for (const way of ways) {
      pick(b, end); await wait(120);
      if (!way(b, full)) continue;
      for (let i = 0; i < 8; i++) { await wait(60); if (right()) { await wait(150); break; } }
      if (right()) { wrote.set(b, F.tight(t)); return { ok: true }; }
    }
    const v = F.tight(F.value(b).replace(AT, '')); // 有字数上限的，只留下前面一截
    return v && F.tight(t).startsWith(v) ? { cut: v.length } : { need: 'paste' };
  }
  // 光标现在停在哪个输入框，连同影子结构里的
  const active = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return F.box(a); };
  const looks = b => b ? [b.getAttribute('placeholder'), b.dataset.placeholder, F.flat(F.value(b))].join('|') : '';
  // 替人点开这一条的“回复”，等输入框出现。人点的是“填入”，这里只打开输入框，不发送
  async function open(o) {
    const was = active(), look = looks(was); cur = o; o.at = Date.now(); o.box = null;
    (o.el || o.btn).scrollIntoView({ block: 'center' }); await wait(200); if (!locate(o)) return null; o.btn.click();
    for (let i = 0; i < 30; i++) {
      await wait(100); if (!locate(o)) continue;
      let b = o.btn.isConnected ? F.boxAfter(o.btn) : null; if (!b && live(o.box)) b = o.box;
      if (!b) { const a = active(); if (a && F.roomy(a) && F.shown(a) && (a !== was || looks(a) !== look)) b = o.box = a; }
      if (b) { await wait(200); return live(b) ? b : boxOf(o); } // 编辑器刚出来时还在准备，稍等一下
    }
    return null;
  }
  // 别的回复框里，人写了还没发出去的字。打开另一条时，网页多半会把它清掉
  const unsent = () => { for (const b of F.boxes()) { const v = F.roomy(b) ? F.flat(F.value(b)).replace(AT, '') : ''; if (v && wrote.get(b) !== F.tight(v)) return v; } return ''; };
  async function fill({ key, want, text, over, here, leave }) {
    let o = seen.get(key), b = null;
    if (here) { b = live(spot) ? spot : null; if (!b) return { need: 'spot' }; }
    else {
      if (!o || !locate(o)) o = want ? recall(want) : null; if (!o) return { need: 'show' };
      b = boxOf(o);
      if (!b) { const v = leave ? '' : unsent(); if (v) return { other: v.slice(0, 60), key: o.key }; b = await open(o); }
      if (!b) return { need: 'click', key: o.key };
    }
    const r = await put(b, text, over), k = o ? { key: o.key } : {}; if (!r.ok) return Object.assign(r, k);
    b.scrollIntoView({ block: 'nearest' }); if (!o) return r;
    o.fill = { box: b, last: '', base: 0, hits: 0, since: Date.now(), at: Date.now() }; note(o); if (!timer) timer = setInterval(follow, 800);
    return Object.assign({ ok: true, follow: true }, k);
  }

  // ---- 填入以后，看这条回复有没有出现在评论下面 ----
  const typed = o => live(o.fill.box) && !taken(o, o.fill.box) ? F.flat(F.value(o.fill.box)).replace(AT, '') : '';
  const times = (o, t) => F.count(o.text ? o.btn : null, t); // 没认出文字的，数整页
  function note(o) { const v = typed(o); if (v && v !== o.fill.last) { o.fill.last = v; o.fill.base = times(o, v); } return v; }
  // 人在回复框里又改了字，登记时按最后的样子
  const onInput = e => { const b = F.box(F.target(e)); if (b) seen.forEach(o => { if (o.fill && !o.fill.done && o.fill.box === b) note(o); }); };
  const landed = o => (!o.text || locate(o)) && !!o.fill.last && times(o, o.fill.last) > o.fill.base;
  function follow() {
    const now = Date.now(), list = [...seen.values()].filter(o => o.fill && !o.fill.done).sort((a, b) => b.fill.since - a.fill.since), texts = new Set();
    for (const o of list) {
      const f = o.fill, dup = texts.has(f.last); texts.add(f.last);
      if (note(o)) { f.at = now; f.hits = 0; continue; } // 还在回复框里
      if (now - f.at > 2e4) { f.done = true; continue; } // 框空了二十秒还没看到，多半是取消了，留给人登记
      if (dup && !f.hits) { if (locate(o)) f.base = times(o, f.last); continue; } // 几条用了同样的回复，新出现的算最近填的那一条
      if (!landed(o)) { f.hits = 0; continue; }
      if (++f.hits >= 3) { f.done = true; send({ sent: { key: o.key, text: f.last } }); } // 连续看到两秒多才算，平台拒收时会很快撤掉
    }
    if (list.every(o => o.fill.done)) { clearInterval(timer); timer = 0; }
  }

  const ops = {
    // 读入页面上已经显示的评论。from 是从第几条开始，多的分几次交
    scan({ who, from = 0 }) {
      me = who || ''; const r = F.all(me), l = r.list;
      return { total: l.length, next: l.length > from + MAX ? from + MAX : 0, rows: l.slice(from, from + MAX).map(c => ({ key: keep(c).key, text: c.text, above: c.above, time: c.time, mark: mark(c) })), cut: r.cut, unsure: r.unsure, done: r.done, own: r.own };
    },
    heads: () => ({ list: F.heads() }),
    fill, pick: () => ({ text: String(getSelection()).slice(0, 2000) }), has: ({ text }) => ({ yes: F.has(text) }),
    state({ key }) { const o = seen.get(key); return o && o.fill ? { box: note(o), last: o.fill.last, landed: landed(o) } : {}; },
    outline: () => ({ text: F.outline(tap && tap.isConnected ? (tap.nodeType === 1 ? tap : tap.parentElement) : document.body.firstElementChild) }),
  };
  const EV = [['click', onClick], ['focusin', onFocus], ['input', onInput]];
  function on() { EV.forEach(([k, f]) => document.addEventListener(k, f, true)); }
  function off() { EV.forEach(([k, f]) => document.removeEventListener(k, f, true)); clearInterval(timer); timer = 0; seen.clear(); cur = spot = tap = null; me = ''; }
  chrome.runtime.onConnect.addListener(p => {
    if (p.name !== 'page') return;
    if (!ports.size) on(); ports.add(p);
    p.onDisconnect.addListener(() => { ports.delete(p); if (!ports.size) off(); });
    p.onMessage.addListener(async m => { let r; try { r = await ops[m.op](m.a || {}); } catch (e) { r = { err: String((e && e.message) || e) }; } try { p.postMessage({ id: m.id, r }); } catch (e) { /* 侧栏已经关掉 */ } });
    p.postMessage({ hi: site });
  });
  chrome.runtime.sendMessage({ here: 'page' }).catch(() => {});
})();
