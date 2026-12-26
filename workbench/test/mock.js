// 测试用的假数据库和假 AI。假 AI 只按关键词给固定结构，用来跑流程，不能说明真实拟答质量。
(function (root) {
  function makeDb() {
    const docs = new Map(), subs = new Set(), lease = new Map(), wait = () => new Promise(r => setTimeout(r, 1));
    const snap = p => { const v = docs.get(p); return { id: p.split('/').pop(), exists: v !== undefined, data: () => v === undefined ? undefined : Object.freeze(JSON.parse(v)), metadata: { fromCache: false } }; };
    const all = c => [...docs.keys()].filter(k => k.startsWith(c + '/')).sort().map(snap);
    const fire = p => subs.forEach(s => { if (p.startsWith(s.c + '/')) s.f({ docs: all(s.c), metadata: { fromCache: false } }); });
    const doc = p => ({
      async get() { await wait(); return snap(p); },
      async set(d) { await wait(); docs.set(p, JSON.stringify(d)); fire(p); },
      async delete() { await wait(); docs.delete(p); fire(p); },
      async acquire({ holder, ttlMs }) { await wait(); const l = lease.get(p); if (l && l.h !== holder && l.t > Date.now()) return { acquired: false }; lease.set(p, { h: holder, t: Date.now() + ttlMs }); if (!docs.has(p)) docs.set(p, '{}'); return { acquired: true }; },
    });
    const collection = c => ({ doc: id => doc(c + '/' + id), limit: () => ({ get: async () => ({ docs: all(c) }) }), onSnapshot(f) { const s = { c, f }; subs.add(s); setTimeout(() => f({ docs: all(c), metadata: { fromCache: false } }), 5); return () => subs.delete(s); } });
    return { collection, docs };
  }
  // 预判也按关键词给，取第一个对得上的
  const AIMS = [[/退款/, 'help', '可能付过钱却没解决，所以要真人处理'], [/99|费用|多少钱/, 'join', '可能以前了解过价格，在考虑要不要参加'], [/报名|想报|S1|几点/, 'join', '可能打算去现场，先确认时间和地点'],
    [/推不出|不认同/, 'debate', '可能听得很仔细，想看看主理人怎样补上这一步'], [/难道/, 'debate', '可能平时就这样理解自由，觉得节目的说法对不上'], [/我觉得/, 'debate', '可能想到了自己的经历，顺着上文补充'],
    [/谁|哪位/, 'ask', '可能第一次看到这个账号，觉得讲得清楚'], [/空间/, 'ask', '可能认可自由有限度，想知道限度在哪里'], [/真好|清楚|👍/, 'support', '可能听懂了，想说一声']];
  const guess = t => { const x = AIMS.find(([re]) => re.test(t)); return x ? { aim: x[1], why: x[2] } : { aim: 'none', why: '' }; };
  // 从提示词里取出数据，逐条按关键词归类
  function sortOne(inp) {
    const items = inp.comment.split(/(?<=[。？！?!])/).filter(s => s.trim()).map(s => {
      const o = { quote: s, q: s, flags: [], reason: '测试判断', action: 'answer' };
      if (/楼顶/.test(s)) return Object.assign(o, { intent: 'B', persona: 'service', action: 'human', flags: ['crisis'] });
      if (/真人|机器人/.test(s)) return Object.assign(o, { intent: 'D', persona: 'service', action: 'human', flags: ['human', 'trade'] });
      if (/报名|想报/.test(s)) return Object.assign(o, { intent: 'D', persona: 'service', action: 'human', flags: ['trade'] });
      if (/谁|哪位/.test(s)) return Object.assign(o, { intent: 'C', persona: 'service' });
      if (/S1|在哪/.test(s)) return Object.assign(o, { intent: 'D', persona: 'service' });
      if (/真清楚|真好/.test(s)) return Object.assign(o, { intent: 'A', persona: 'service' });
      if (/^[👍❤\s]+$/u.test(s)) return Object.assign(o, { intent: 'A', persona: 'service', action: 'noreply' });
      if (/推不出|不认同/.test(s)) return Object.assign(o, { intent: 'B', persona: 'content', action: 'clarify' });
      if (/那个|绝绝子/.test(s)) return Object.assign(o, { intent: 'X', persona: 'service', reason: '看不出“那个”指什么' });
      return Object.assign(o, { intent: 'B', persona: 'content' });
    });
    return { items, keywords: ['自由', '选择'], guess: guess(inp.comment) };
  }
  function replyOne(inp, sources) {
    const src = new Map(sources.filter(s => inp.use.includes(s.id)).map(s => [s.id, s])), cites = [], out = [], parts = [];
    for (const q of inp.questions) {
      if (inp.onlyPersona && q.persona !== inp.onlyPersona) { parts.push('另一部分不由我回答。'); out.push({ id: q.id, status: 'human', gap: '应由另一种身份回答' }); continue; }
      if (q.needClarify) { parts.push('你说的是哪一处推不出来？'); out.push({ id: q.id, status: 'clarify', gap: '不知道指哪一处' }); }
      else if (/谁/.test(q.q) && src.has('K01')) { parts.push('主理人是示例主理人，主讲《思考练习》。'); cites.push({ id: 'K01', quote: '对外称呼是“示例主理人”，主讲栏目《思考练习》' }); out.push({ id: q.id, status: 'answered' }); }
      else if (/元|费用|多少钱/.test(q.q) && src.has('K04')) { parts.push('S1 的费用还没有公布。'); cites.push({ id: 'K04', quote: '费用、余位和报名入口未公布' }); out.push({ id: q.id, status: 'answered' }); }
      else if (/S1/.test(q.q) && src.has('K04')) { parts.push('4 月 10 日 14 时，地点待定。'); cites.push({ id: 'K04', quote: '地点待定' }); out.push({ id: q.id, status: 'answered' }); }
      else if (/自由|选择/.test(q.q) && src.has('K02')) { parts.push('节目里说，能反思自己的选择和完全不受限制是两回事。'); cites.push({ id: 'K02', quote: '能反思自己的选择，与完全不受限制，是两个不同的问题' }); out.push({ id: q.id, status: 'answered' }); }
      else if (/清楚|好/.test(q.q)) { parts.push('谢谢你留意到这两个概念的区分。'); out.push({ id: q.id, status: 'answered' }); }
      else if ([...src.keys()].some(k => /^S\d/.test(k))) { const s = [...src.values()].find(x => /^S\d/.test(x.id)); parts.push('素材里谈过这个。'); cites.push({ id: s.id, quote: s.text.slice(0, 15) }); out.push({ id: q.id, status: 'answered' }); }
      else { parts.push('这一点还没有确认的信息。'); out.push({ id: q.id, status: 'human', gap: '没有资料', kind: 'gap' }); }
    }
    return { text: inp.prefix + parts.join(''), cites, items: out, notes: [] };
  }
  // __fail：接下来几次直接出错。__skip：结果里漏掉含这个词的留言。__calls：每次交来几条
  async function sample(prompt) {
    const inp = JSON.parse(prompt.slice(prompt.lastIndexOf('数据：\n') + 4)), ok = o => ({ text: '```json\n' + JSON.stringify(o) + '\n```', truncated: false });
    if (root.__fail) { root.__fail--; throw { code: 'unavailable', message: 'x' }; }
    if (inp.lines) return { text: JSON.stringify({ fixes: inp.lines.filter(l => l.text.includes('选者')).map(l => ({ id: l.id, from: '选者', to: '选择', why: '同音字' })) }), truncated: false };
    const kind = inp.sources ? 'reply' : 'sort', skip = root.__skip; (root.__calls = root.__calls || []).push([kind, inp.comments.length]); root.__skip = '';
    const l = inp.comments.filter(c => !skip || !c.comment.includes(skip));
    return ok(kind === 'sort' ? { comments: l.map(c => Object.assign({ id: c.id }, sortOne(c))) } : { replies: l.map(c => Object.assign({ id: c.id }, replyOne(c, inp.sources))) });
  }
  const api = { makeDb, sample };
  root.Mock = api; if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
