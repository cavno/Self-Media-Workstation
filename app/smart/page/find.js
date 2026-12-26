// 在评论页上认出几样东西：有哪些评论、点的是哪一条的“回复”、评论原文是哪一段、回复框是哪一个。
// 平台的样式名经常变，所以主要看文字、先后和缩进，样式名只作参考。这里只读，不点击，也不改动网页。
(function (root) {
  'use strict';
  const EDIT = 'textarea,input:not([type]),input[type=text],[contenteditable=""],[contenteditable=true],[contenteditable=plaintext-only]';
  const SKIP = /^(script|style|svg|noscript|template|iframe|video|audio|canvas|select)$/i;
  const REPLY = /^回复\s*[(（]?\s*\d*\s*[)）]?$/;
  const HINT = /(comment|reply)[-_]?(content|text|desc)|content[-_]?text/i, NAME = /name|nick|author|user/i;
  const UI = new Set(('作者 作者赞过 作者回复过 作者点赞 楼主 置顶 已置顶 取消置顶 热评 首评 神评 精选 精选评论 优质评论 朋友 好友 互相关注 互关 粉丝 铁粉 新粉 老粉 新粉丝 老粉丝 关注 已关注 回关 ' +
    '赞 点赞 已赞 踩 不喜欢 删除 举报 隐藏 拉黑 屏蔽 更多 分享 转发 复制 翻译 展开 收起 全文 展开更多 查看更多 收起回复 发送 取消 发布 表情 图片 加载中 已回复 未回复 回复过 私信 ' +
    '北京 天津 河北 山西 内蒙古 辽宁 吉林 黑龙江 上海 江苏 浙江 安徽 福建 江西 山东 河南 湖北 湖南 广东 广西 海南 重庆 四川 贵州 云南 西藏 陕西 甘肃 青海 宁夏 新疆 台湾 香港 澳门 中国台湾 中国香港 中国澳门 ' +
    '美国 日本 韩国 英国 法国 德国 意大利 西班牙 俄罗斯 加拿大 澳大利亚 新西兰 新加坡 马来西亚 泰国 越南 印度尼西亚 菲律宾 阿联酋 未知').split(' '));
  const TIME = '(?:刚刚|(?:今天|昨天|前天)(?:\\s*\\d{1,2}:\\d{2})?|\\d+\\s*(?:秒钟?|分钟?|小时|天|周|个?月|年)前|(?:\\d{4}\\s*[-/.年]\\s*)?\\d{1,2}\\s*[-/.月]\\s*\\d{1,2}日?(?:\\s*\\d{1,2}:\\d{2}(?::\\d{2})?)?|\\d{1,2}:\\d{2}(?::\\d{2})?)';
  const NOISE = [
    /^[\d.,]+\s*(万|亿|w|k)?\+?$/i, /^\d+\s*[/／]\s*\d+$/, new RegExp(`^${TIME}(?:\\s*[·•|]?\\s*(?:IP属地[:：]?)?[\\u4e00-\\u9fa5]{2,8})?$`), /^[·•|｜\-—–/／:：,，。.]+$/,
    /^(查看|展开|收起|共)?\s*(全部|更多|剩余)?\s*\d*\s*条?\s*(回复|评论)$/, /^(IP\s*属地|来自|发布于)\s*[:：]?\s*\S{0,8}$/, /^(赞|点赞|回复|踩|分享)\s*[(（]?\d+[)）]?$/,
  ];
  const FOLD = /^(\.{3}|…)?\s*(展开|全文|查看全文|展开全文)$/;
  const flat = s => String(s == null ? '' : s).replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const noise = s => UI.has(s) || FOLD.test(s) || NOISE.some(r => r.test(s));
  const klass = e => typeof e.className === 'string' ? e.className : '';
  // 有的网页把内容放进“影子”结构（shadow DOM）。用下面三个函数上下走，读起来就和普通结构一样
  const kids = n => n.shadowRoot ? n.shadowRoot.childNodes : n.tagName === 'SLOT' && n.assignedNodes().length ? n.assignedNodes() : n.childNodes;
  const up = n => n.assignedSlot || (n.parentNode && n.parentNode.nodeType === 11 ? n.parentNode.host || null : n.parentNode);
  const holds = (p, n) => { for (let e = n; e; e = up(e)) if (e === p) return true; return false; };
  const target = e => e.composedPath()[0] || e.target;
  const shown = e => !!e && (e.checkVisibility ? e.checkVisibility({ visibilityProperty: true }) : e.getClientRects().length > 0);
  const left = e => e.getBoundingClientRect().left;
  const css = e => getComputedStyle(e);

  // ---- 按先后逐个取出看得见的文字和输入框 ----
  // back 为真时从后往前。“回复”两个字不管当时是否显示都算，有的页面鼠标移上去才显示。
  function* read(n, back) {
    if (n.nodeType === 3) { const s = flat(n.data), el = up(n); if (s && (REPLY.test(s) || shown(el))) yield { s, n, el }; return; }
    if (n.nodeType !== 1 || SKIP.test(n.tagName)) return;
    if (n.matches(EDIT)) { if (shown(n)) yield { box: n }; return; }
    if (n.tagName === 'IMG') { if (/^\[[^\]]{1,12}\]$/.test(n.alt) && shown(n)) yield { s: n.alt, n, el: n }; return; }
    const l = kids(n); for (let i = back ? l.length - 1 : 0; i >= 0 && i < l.length; i += back ? -1 : 1) yield* read(l[i], back);
  }
  function* from(n, back) {
    for (let e = n, p = up(e); p && e !== document.body; e = p, p = up(e)) {
      const l = kids(p), at = Array.prototype.indexOf.call(l, e); if (at < 0) continue;
      for (let i = back ? at - 1 : at + 1; i >= 0 && i < l.length; i += back ? -1 : 1) yield* read(l[i], back);
    }
  }
  function* texts(n) { if (n.nodeType === 3) yield n; else if (n.nodeType === 1 && !SKIP.test(n.tagName)) for (const c of kids(n)) yield* texts(c); }
  const first = g => { const r = g.next(); return r.done ? null : r.value; };
  // “回复 @某人：”是正文的开头，不是按钮
  const mention = n => { const t = first(from(n, false)); return !!t && !!t.s && t.s[0] === '@'; };
  const isReply = t => !!t.s && REPLY.test(t.s) && !mention(t.n);

  // 点中的是不是“回复”。图标和文字常常分开放，所以往外看几层。返回装着这两个字的元素。
  function button(t) {
    let e = t && (t.nodeType === 1 ? t : up(t));
    for (let i = 0; e && e.nodeType === 1 && i < 4; i++, e = up(e)) {
      if (e.matches(EDIT)) return null;
      const s = flat(e.textContent); if (s.length > 12) return null;
      if (!REPLY.test(s)) continue;
      for (const n of texts(e)) if (/回复/.test(n.data)) return mention(n) ? null : up(n);
      return e;
    }
    return null;
  }

  // 从“回复”往前找离它最近的一段正文
  function comment(btn) {
    let el = null, sure = false, k = 0;
    for (const t of from(btn, true)) {
      if (++k > 80) break;
      if (!el) {
        if (t.box) return { submit: true }; // 前面紧挨着输入框，这是提交按钮
        if (isReply(t)) return null;
        const hit = hinted(t.el, btn);
        if (hit) { el = hit; sure = true; break; }
        if (!noise(t.s) && !peer(t, btn)) el = grow(t.el, btn);
      } else {
        if (t.box || isReply(t)) break;
        if (!holds(el, t.el) && !noise(t.s)) { sure = true; break; } // 前面还有昵称，说明读到的不是昵称
      }
    }
    if (!el) return null;
    const text = words(el), l = [...read(el, false)].filter(t => t.s), cut = l.some(t => FOLD.test(t.s));
    if (l.some(t => t.s[0] !== '@' && who(t.el, el))) sure = true; // 昵称和正文同一行，昵称已经去掉
    return text ? { btn, el, text, sure: sure && !cut, cut } : null;
  }
  // 样式名里写明是评论正文的那一层，里面不能混着昵称、时间和按钮
  function hinted(e, btn) {
    let hit = null;
    for (let p = e; p && p !== document.body && !holds(p, btn); p = up(p)) {
      if (!HINT.test(klass(p)) && !HINT.test(p.getAttribute('data-e2e') || '')) continue;
      const l = [...read(p, false)]; if (l.length > 1 && l.some(t => t.box || isReply(t) || (noise(t.s) && !FOLD.test(t.s) && !/^\d+$/.test(t.s)) || (t.s[0] !== '@' && who(t.el, p)))) break;
      hit = p;
    }
    return hit;
  }
  // 和“回复”并排、样式相同的短字，也是按钮，例如“设为精选”
  function peer(t, btn) {
    if (t.s.length > 6) return false;
    for (let a = btn, i = 0; a && i < 3; a = up(a), i++) for (let b = t.el, j = 0; b && j < 3; b = up(b), j++) if (b !== a && up(b) === up(a) && klass(a) && klass(a) === klass(b) && a.tagName === b.tagName) return true;
    return false;
  }
  // 一条评论可能分成几段，夹着表情和 @。往外扩到装着整条评论的那一层，遇到昵称、时间和按钮就停。
  function grow(el, btn) {
    for (let p = up(el); p && p !== document.body && !holds(p, btn); el = p, p = up(p)) {
      const l = [...kids(p)].filter(c => c.nodeType === 1 && first(read(c, false))), a = l[0];
      if (!l.every(c => /^inline/.test(css(c).display)) && !l.every(c => c.tagName === a.tagName && c.className === a.className)) break;
      if ([...read(p, false)].some(t => t.box || isReply(t) || (noise(t.s) && !holds(el, t.el)))) break;
    }
    return el;
  }
  const who = (e, top) => { for (let p = e; p && p.nodeType === 1; p = p === top ? null : up(p)) if (p !== top && (NAME.test(klass(p)) || (p.tagName === 'A' && /\/user\//.test(p.getAttribute('href') || '')))) return true; return false; };
  const block = (e, top) => { while (e !== top && /^inline/.test(css(e).display)) e = up(e); return e; };
  // 正文文字：保留分段和表情，去掉开头的昵称和“回复 @某人：”
  function words(el) {
    let out = '', prev = null, head = true;
    for (const t of read(el, false)) {
      if (t.box || FOLD.test(t.s)) continue;
      if (head && t.s[0] !== '@' && !REPLY.test(t.s) && who(t.el, el)) continue;
      const b = block(t.el, el), raw = t.n.nodeType === 3 ? t.n.data.replace(/[\u200b-\u200d\u2060\ufeff]/g, '').replace(/\s+/g, ' ') : t.s;
      out += (prev && b !== prev ? '\n' : '') + raw; prev = b; head = false;
    }
    return out.replace(/[ \t]*\n[ \t\n]*/g, '\n').trim().replace(/^回复\s*@[^：:\n]{1,40}[：:]\s*/, '').replace(/^[：:]\s*/, '').trim();
  }

  // ---- 整页的评论 ----
  const CLOCK = new RegExp(`^${TIME}`), DONE = /^(作者)?(已?回复过?)$/, SIGNED = /^【[^】]{1,20}】/;
  // 一条评论旁边的昵称、时间，是不是主理人自己写的，是不是已经标着“回复过”
  function about(c) {
    const o = { nick: '', time: '', own: SIGNED.test(c.text), done: false }, link = css(c.btn).cursor;
    const see = s => { const m = s.match(CLOCK); if (m && !o.time) o.time = m[0]; if (s === '作者') o.own = true; if (DONE.test(s) && s !== '回复') o.done = true; };
    const inner = [...read(c.el, false)].find(t => t.s && t.s[0] !== '@' && who(t.el, c.el)); let k = 0;
    if (inner) o.nick = inner.s;
    else for (const t of from(c.el, true)) {
      if (++k > 14 || t.box) break;
      if (o.nick) { if (t.s === '作者') { o.own = true; break; } if (REPLY.test(t.s) && css(t.el).cursor !== link) { o.nick = ''; continue; } break; } // “甲 回复 乙”，说话的是甲
      if (isReply(t)) break;
      if (noise(t.s)) see(t.s); else o.nick = t.s;
    }
    k = 0; for (const t of from(c.el, false)) { if (++k > 14 || t.box || isReply(t)) break; see(t.s); }
    return o;
  }
  // “回复”平时不显示、鼠标移上去才有的，外面几层以内总有一层是显示着的。整块都藏着的不算
  const tucked = e => { for (let i = 0, p = e; p && p.nodeType === 1 && i < 4; i++, p = up(p)) if (shown(p)) return true; return false; };
  // 页面上已经显示的评论，按先后排好，me 是账号自己的昵称。list 里是认得准、还没人回过的；其余只数个数
  function all(me) {
    const L = [], sum = new Map();
    for (const n of texts(document.body)) {
      if (!/回复/.test(n.data) || !REPLY.test(flat(n.data)) || mention(n)) continue;
      const btn = up(n); if (!tucked(btn)) continue;
      const c = comment(btn); if (c && c.submit) continue;
      const y = css(btn), o = Object.assign({ btn, kind: [btn.tagName, klass(btn), y.cursor, y.fontSize].join('|'), look: y.cursor + y.fontSize }, c, c ? about(c) : {});
      L.push(o); sum.set(o.kind, (sum.get(o.kind) || 0) + (o.sure ? 1 : 0) + (o.time ? 1 : 0));
    }
    // 评论的“回复”按钮样式都一样，数量最多的那种就是。样式不同的，要看着也像，并且旁边有时间，才算
    const top = [...sum].sort((a, b) => b[1] - a[1])[0], out = { list: [], every: [], cut: 0, unsure: 0, own: 0, done: 0 }; if (!top || !top[1]) return out;
    const look = L.find(o => o.kind === top[0]).look, seq = [];
    for (const o of L) {
      const core = o.kind === top[0]; if (!core && !(o.look === look && o.sure && o.time)) continue;
      if (!o.text) { out.unsure++; continue; } seq.push(o);
    }
    const mine = new Set(seq.filter(o => o.own && o.nick).map(o => o.nick)); if (me) mine.add(me);
    // 楼中楼按缩进归到主评论下面。主理人最后一次回复之前的，算已经回过
    let head = null; const groups = [];
    for (const o of seq) {
      o.own = o.own || mine.has(o.nick); o.x = left(o.el);
      if (head && o.x - head.x > 12) { const l = groups[groups.length - 1], near = l.slice(1).filter(k => Math.abs(k.x - o.x) <= 12).slice(-5); o.root = head.text; o.above = [head.text, ...near.map(k => k.text)].join('\n'); l.push(o); } else { head = o; o.root = o.above = ''; groups.push([o]); }
    }
    // 主理人回过之后，前面的都不再读入。只有两次主理人发言之间就一条评论时，才能肯定回的是它（only）；有几条时说不准，已经读入的不能擅自划掉
    for (const g of groups) {
      let wait = [];
      for (const o of g) { if (!o.own) { wait.push(o); continue; } wait.forEach(w => { w.done = true; w.only = wait.length === 1; }); wait = []; }
    }
    for (const o of seq) if (o.own) out.own++; else if (o.done) out.done++; else if (o.cut) out.cut++; else if (!o.sure) out.unsure++; else out.list.push(o);
    out.every = seq; return out;
  }
  // 评论前面像标题的文字，给人挑作品标题用。字大、加粗的排前面，一样的看谁离评论近
  function heads() {
    const one = all().every[0], out = new Map(); if (!one) return [];
    for (const t of read(document.body, false)) {
      if (t.el && (t.el === one.el || holds(one.el, t.el))) break;
      if (t.el && t.s && t.s.length > 4 && t.s.length <= 120 && !/。$/.test(t.s) && !noise(t.s) && t.s !== one.nick) { const c = css(t.el); out.delete(t.s); out.set(t.s, parseFloat(c.fontSize) + (c.fontWeight >= 600 ? 2 : 0)); }
    }
    return [...out].reverse().sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s]) => s);
  }

  // 页面上所有长得像 btn 的“回复”，按先后排好
  function buttons(btn) {
    const out = [], cur = css(btn).cursor;
    for (const n of texts(document.body)) if (/回复/.test(n.data) && REPLY.test(flat(n.data)) && css(up(n)).cursor === cur && !mention(n)) out.push(up(n));
    return out;
  }
  // 楼中楼：缩进更浅的上一条是主评论，中间同一缩进的是先前的对话。主评论没有上文。
  function above(me) {
    const x = left(me.el), l = buttons(me.btn), i = l.indexOf(me.btn), near = [];
    for (let k = i - 1; k >= 0 && i - k < 80; k--) {
      const o = comment(l[k]); if (!o || !o.text) continue;
      const d = x - left(o.el);
      if (d > 12) return { root: o.text, text: [o.text, ...near.slice(0, 5).reverse()].join('\n') };
      if (d > -12) near.push(o.text);
    }
    return { root: '', text: '' };
  }

  // ---- 回复框 ----
  const box = e => e && e.nodeType === 1 && e.closest ? e.closest(EDIT) : null;
  const boxes = () => [...read(document.body, false)].filter(t => t.box).map(t => t.box);
  const roomy = b => b.tagName !== 'INPUT' || (/回复|评论|说点|友善/.test(b.placeholder || '') && !/搜索/.test(b.placeholder));
  // 打开以后，回复框在这个“回复”后面，中间不会隔着别的“回复”
  function boxAfter(btn) {
    let k = 0;
    for (const t of from(btn, false)) { if (t.box) { if (roomy(t.box)) return t.box; continue; } if (isReply(t) || ++k > 60) return null; }
    return null;
  }
  // 有的编辑器把灰色提示字也放在框里，不能当成人写的字
  function value(b) {
    if ('value' in b) return b.value;
    let s = b.innerText || ''; b.querySelectorAll('[data-slate-placeholder],[class*=placeholder i]').forEach(p => { s = s.replace(p.innerText, ''); });
    return s.replace(/[\u200b-\u200d\u2060\ufeff]/g, '');
  }
  // 这条评论下面有几处正好是这段文字，用来确认回复已经出现在页面上。不给按钮就数整页
  function count(btn, text) {
    const want = tight(text); let n = 0, k = 0, run = '';
    for (const t of btn ? from(btn, false) : read(document.body, false)) { if (++k > (btn ? 400 : 6000)) break; if (t.box) { run = ''; continue; } run = (run + tight(t.s)).slice(-want.length * 2); if (run.includes(want)) { n++; run = ''; } }
    return n;
  }
  const tight = s => flat(s).replace(/\s/g, '');
  const has = text => { const t = tight(text); return !!t && [...read(document.body, false)].map(x => x.s ? tight(x.s) : '').join('').includes(t); };

  // 诊断用：只记标签、样式名和字数，不带评论内容和昵称
  function outline(el) {
    let top = el; for (let i = 0; i < 7 && up(top) && up(top) !== document.body && up(top).nodeType === 1; i++) top = up(top);
    const name = e => e.tagName.toLowerCase() + (e.shadowRoot ? ' [影子]' : '') + (klass(e).trim() ? '.' + klass(e).trim().split(/\s+/).slice(0, 4).join('.') : '') + (e.isContentEditable ? ' [可输入]' : '') + (e.getAttribute('placeholder') ? ' [有提示字]' : '') + (e === el ? ' <== 点的位置' : '');
    const out = []; for (let p = up(top); p && p.nodeType === 1 && p !== document.documentElement; p = up(p)) out.unshift('^ ' + name(p));
    const walk = (n, d) => {
      if (out.length > 260) return;
      if (n.nodeType === 3) { const s = flat(n.data); if (s) out.push('  '.repeat(d) + (REPLY.test(s) || UI.has(s) ? `“${s}”` : noise(s) ? '（数字或时间）' : `（${s.length} 个字）`)); return; }
      if (n.nodeType !== 1 || SKIP.test(n.tagName)) return; out.push('  '.repeat(d) + name(n)); if (!n.matches(EDIT)) kids(n).forEach(c => walk(c, d + 1));
    };
    walk(top, 0); return out.join('\n');
  }

  root.WbFind = { target, button, comment, about, above, all, heads, box, boxes, boxAfter, roomy, value, count, has, outline, flat, tight, shown, noise };
})(window);
