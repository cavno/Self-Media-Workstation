// 练习页：几条虚构的评论，读入、点“回复”和“发送”的过程和评论页差不多，但什么也不会发出去。
(function () {
  'use strict';
  const DATA = [
    ['小溪', '3小时前', '这一期是谁讲的？讲得真清楚。'],
    ['山中客', '5小时前', '自由难道不是想做什么就做什么吗？', [['阿树', '4小时前', '我觉得不是，人总有做不到的事。'], ['山中客', '3小时前', '那这个空间到底有多大？']]],
    ['木子', '昨天 20:15', '深圳 S1 场在哪、几点开始？'],
    ['过路人', '昨天 18:02', '这个例子推不出你的结论吧。'],
    ['青石', '昨天 12:40', '别让机器人答，我要找真人退款。'],
    ['小满', '昨天 09:26', '那个绝绝子，懂的都懂'],
    ['云上', '2天前', 'S1 还是 99 元吗？'],
    ['大树', '2天前', '👍👍👍'],
    ['阿宁', '3天前', '讲得真好，已经转给朋友了。', [['示例主理人', '3天前', '谢谢你帮忙转发。', null, true]]],
  ];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let open = null;
  function item([name, time, text, kids, own], top) {
    const it = el('div', 'item'), who = el('div', 'who'), ops = el('div', 'ops'), reply = el('span', '', '回复');
    who.append(el('span', 'name', name), ...(own ? [el('span', 'own', '作者')] : []), el('span', '', time)); ops.append(el('span', '', '赞'), reply, el('span', '', '举报')); it.append(who, el('div', 'text', text), ops);
    const box = el('div', 'kids'); if (!top) it.append(box); (kids || []).forEach(k => box.append(item(k, box)));
    reply.addEventListener('click', () => { if (open) { const same = open.previousElementSibling === ops; open.remove(); open = null; if (same) return; } open = editor(name, t => (top || box).append(item(['示例主理人', '刚刚', t, null, true], top || box))); ops.after(open); open.querySelector('[contenteditable]').focus(); });
    return it;
  }
  function editor(name, done) {
    const e = el('div', 'editor'), input = el('div'), bar = el('div', 'bar'), n = el('span', '', '0/100'), no = el('button', '', '取消'), send = el('button', 'send', '发送');
    input.contentEditable = 'true'; input.dataset.tip = '回复 ' + name; send.disabled = true; bar.append(n, no, send); e.append(input, bar);
    input.addEventListener('input', () => { const t = input.innerText.trim(); n.textContent = t.length + '/100'; send.disabled = !t; });
    no.addEventListener('click', () => { e.remove(); open = null; });
    send.addEventListener('click', () => { const t = input.innerText.trim(); e.remove(); open = null; done(t); });
    return e;
  }
  DATA.forEach(d => document.getElementById('list').append(item(d)));
})();
