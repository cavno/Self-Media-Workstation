// 放进抖音评论页和练习页。侧栏开着时才监听，关掉就停，也忘掉读过的内容。
// 只看操作人自己点的“回复”，把批准过的文字放进回复框。不点任何按钮，不发网络请求。
(function () {
  'use strict';
  const F = window.WbFind, site = location.protocol === 'chrome-extension:' ? 'practice' : 'douyin';
  const AT = /^(回复\s*)?@[^\s@:：【]{1,30}(\s*[:：]\s*|\s+|$)/; // 有的回复框一打开就写着“回复 @某人：”
  const ports = new Set(), seen = new Map(), wrote = new WeakMap(), wait = ms => new Promise(r => setTimeout(r, ms));
  let n = 0, cur = null, spot = null, tap = null, timer = 0;
  const send = m => ports.forEach(p => { try { p.postMessage(m); } catch (e) { ports.delete(p); } });

  function onClick(e) {
    if (!e.isTrusted) return;
    tap = F.target(e); const btn = F.button(tap); if (!btn) return;
    const c = F.comment(btn); if (c && c.submit) return;
    // 没认出文字的也记下来，人选中文字以后，仍知道该填进哪个框
    cur = { key: 'k' + (++n), btn, text: c ? c.text : '', at: Date.now(), box: null }; seen.set(cur.key, cur); if (seen.size > 200) seen.delete(seen.keys().next().value);
    send({ click: c ? { key: cur.key, text: c.text, above: F.above(c), sure: c.sure, cut: c.cut } : { key: cur.key, none: true } });
  }
  // 记住光标最近停在哪个输入框。刚点完“回复”就自动得到光标的，多半是这条评论的回复框。
  function onFocus(e) {
    const b = F.box(F.target(e)); if (!b) return; spot = b;
    if (cur && !cur.box && Date.now() - cur.at < 1500 && F.roomy(b)) cur.box = b;
  }
  const live = b => !!b && b.isConnected && F.shown(b);
  // 网页重画以后按文字重新找到这一条，找不到就不填。没认出文字的，只能认原来那个按钮
  function locate(o) { if (!o.text) return true; const c = F.again(o.text, o.btn); if (c) o.btn = c.btn; return !!c; }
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
  async function fill({ key, text, over, here }) {
    const o = seen.get(key); let b = null;
    if (here) { b = live(spot) ? spot : null; if (!b) return { need: 'spot' }; }
    else { b = o && locate(o) ? boxOf(o) : null; if (!b) return { need: 'click' }; }
    const r = await put(b, text, over); if (!r.ok) return r;
    b.scrollIntoView({ block: 'nearest' }); if (!o) return r;
    o.fill = { box: b, last: '', base: 0, hits: 0, since: Date.now(), at: Date.now() }; note(o); if (!timer) timer = setInterval(follow, 800);
    return { ok: true, follow: true };
  }

  // ---- 填入以后，看这条回复有没有出现在评论下面 ----
  const typed = o => live(o.fill.box) && !taken(o, o.fill.box) ? F.flat(F.value(o.fill.box)).replace(AT, '') : '';
  const times = (o, t) => F.count(o.text ? o.btn : null, t); // 没认出文字的，数整页
  function note(o) { const v = typed(o); if (v && v !== o.fill.last) { o.fill.last = v; o.fill.base = times(o, v); } return v; }
  // 人在回复框里又改了字，登记时按最后的样子
  const onInput = e => { const b = F.box(F.target(e)); if (b) seen.forEach(o => { if (o.fill && !o.fill.done && o.fill.box === b) note(o); }); };
  const landed = o => locate(o) && !!o.fill.last && times(o, o.fill.last) > o.fill.base;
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
    fill, pick: () => ({ text: String(getSelection()).slice(0, 2000) }), has: ({ text }) => ({ yes: F.has(text) }),
    state({ key }) { const o = seen.get(key); return o && o.fill ? { box: note(o), last: o.fill.last, landed: landed(o) } : {}; },
    outline: () => ({ text: F.outline(tap && tap.isConnected ? (tap.nodeType === 1 ? tap : tap.parentElement) : document.body.firstElementChild) }),
  };
  const EV = [['click', onClick], ['focusin', onFocus], ['input', onInput]];
  function on() { EV.forEach(([k, f]) => document.addEventListener(k, f, true)); }
  function off() { EV.forEach(([k, f]) => document.removeEventListener(k, f, true)); clearInterval(timer); timer = 0; seen.clear(); cur = spot = tap = null; }
  chrome.runtime.onConnect.addListener(p => {
    if (p.name !== 'page') return;
    if (!ports.size) on(); ports.add(p);
    p.onDisconnect.addListener(() => { ports.delete(p); if (!ports.size) off(); });
    p.onMessage.addListener(async m => { let r; try { r = await ops[m.op](m.a || {}); } catch (e) { r = { err: String((e && e.message) || e) }; } try { p.postMessage({ id: m.id, r }); } catch (e) { /* 侧栏已经关掉 */ } });
    p.postMessage({ hi: site });
  });
  chrome.runtime.sendMessage({ here: 'page' }).catch(() => {});
})();
