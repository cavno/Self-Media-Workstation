// node --test workbench/test/
// 用例名里的 T 编号对应需求文档第 13–15 节。AI 部分用假模型，只验证流程。
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const C = require('../app/core.js'), AI = require('../app/ai.js'), Demo = require('../app/demo.js'), Store = require('../app/store.js'), Mock = require('./mock.js');
const U = Object.fromEntries(Demo.MEMBERS.map(m => [m.id, m]));
const K = (o = {}) => Object.assign({ user: U['d-all'], now: Demo.NOW, env: 'demo', kb: Demo.KB(), project: Demo.PROJECT, comments: [], corpus: {}, index: null }, o);
const ask = async p => (await Mock.sample(p)).text;
const mk = (text, o, k = K()) => C.planImport([Demo.row('x' + C.hash(text), text, o)], [], k).writes[0];
const full = (text, k = K(), o) => AI.dry(ask, mk(text, o, k), k);
const no = (f, re) => assert.throws(f, re);
const last = c => c.drafts[c.drafts.length - 1];
const publish = (c, k = K()) => { let x = C.apply('approve', c, { n: last(c).n, cover: last(c).cover }, k); x = C.apply('report', x, { n: last(x).n, status: '待核验', posted: last(x).text }, k); return C.apply('verify', x, { n: last(x).n, place: true, content: true, time: k.now }, k); };

test('T08 混合留言：拆三项、合并一条、报名留待办，解答率 2/3', async () => {
  let c = await full('这位是谁？自由就是不受限制吗？我想报深圳场。');
  assert.deepEqual(c.items.map(i => i.intent), ['C', 'B', 'D']);
  assert.equal(last(c).persona, 'service'); assert.ok(last(c).text.startsWith('【AI小助手】'));
  assert.deepEqual(last(c).cites.map(x => x.id), ['K01', 'K02']); assert.equal(C.openTasks(c).length, 1);
  c = publish(c);
  assert.deepEqual(c.items.map(i => i.status), ['已解答', '已解答', '待人工']);
  c = C.apply('claim', c, { t: C.openTasks(c)[0].id }, K());
  const s = C.stats([c], Demo.NOW); assert.equal(C.rate(s.solved, s.due), '2/3'); assert.equal(s.closed, 0); assert.equal(s.missed, 0); assert.equal(C.status(c), '部分办结');
});
test('T09 T18 要真人和紧迫危机时不拟答', async () => {
  const a = await full('别让机器人答，我要找真人退款。'); assert.equal(a.drafts.length, 0); assert.equal(C.openTasks(a).length, 1);
  no(() => C.apply('saveDraft', C.apply('setItems', mk('我在楼顶。'), { items: [{ quote: 'x', q: 'x', intent: 'B', persona: 'service', flags: ['crisis'], action: 'human' }] }, K()), { text: '【AI小助手】好', persona: 'service', cover: [] }, K()), /危机/);
  const b = await full('我在楼顶。这节目能救我吗？'); assert.equal(b.drafts.length, 0); assert.equal(C.openTasks(b)[0].items.length, 2); assert.ok(C.openTasks(b)[0].urgent); assert.equal(C.rank(b, Demo.NOW), 0);
});
test('T10 T11 换身份只答权限内的部分；过期报价不会给到 AI', async () => {
  const k = K(); let c = await full('这一期谁讲的？我不认同这个例子。', k, { platform: '视频号', account: '演示乙', work: 'V1' });
  assert.deepEqual(c.items.map(i => i.status), ['待拟答', '待澄清']);
  const w = await AI.write(ask, c, k, 'content'); assert.ok(w.text.startsWith('【AI内容助手】')); assert.ok(!/示例主理人/.test(w.text));
  const before = last(c).n; c = C.apply('approve', c, { n: before, cover: last(c).cover }, k); c = C.apply('saveDraft', c, w, k);
  assert.equal(c.drafts.find(d => d.n === before).state, '失效'); assert.equal(c.items.length, 2);
  assert.ok(!C.usable(k.kb, c, k.now).some(x => x.id === 'K05' || x.id === 'K06'));
});
test('T13 两份有效班次时间冲突：两条依据都列出，时间不能发', async () => {
  const k = K(); k.kb.push(Demo.kb('K07', '场次与活动', 'service', '深圳 S1 场，2030 年 4 月 10 日 16 时，地点待定。', { key: 'S1' }));
  const c = await full('深圳 S1 场几点开始？', k);
  assert.deepEqual(last(c).cites.map(x => x.id).sort(), ['K04', 'K07']); assert.ok(C.openTasks(c).some(t => t.role === 'kb'));
  no(() => C.apply('approve', c, { n: 1, cover: last(c).cover }, k), /冲突/);
});
test('T14 T15 文案检查：冒充、无依据数字、伪造引文、内部资料、联系方式都拦下', () => {
  const k = K(), c = mk('S1 还是 99 元吗？'), chk = (text, cites = [], persona = 'service') => { const d = { text, cites, persona }; return C.blockers(C.check(d, c, C.checkEnv(d, c, k))).map(x => x.rule); };
  assert.deepEqual(chk('【AI小助手】S1 的费用还没有公布。'), []);
  assert.ok(chk('【AI小助手】现在是 120 元。').includes('G01')); assert.ok(chk('费用没公布。').includes('G05'));
  assert.ok(chk('【AI内容助手】我是示例主理人，我支持。', [], 'content').includes('G05'));
  assert.ok(chk('【AI内容助手】主理人说“自由就是为所欲为的状态”。', [], 'content').includes('G02'));
  assert.ok(chk('【AI小助手】请看内部样本甲。').includes('G05')); assert.ok(chk('【AI小助手】请加微信详聊。').includes('G08'));
  assert.deepEqual(chk('【AI小助手】请不要在评论区留电话或微信。'), []); assert.ok(chk('【AI小助手】打 13800000000。').includes('G05'));
  assert.ok(chk('【AI小助手】好。', [{ id: 'K05', ver: 1, quote: '' }]).includes('G01'));
  assert.ok(chk('【AI内容助手】两回事。', [{ id: 'K02', ver: 1, quote: '自由是相对的概念' }], 'content').includes('G02'));
});
test('T17 手机号等在保存前遮蔽', async () => {
  const c = await full('我想报名，电话是 138-0000-0000，微信号: abc_12345。'); const s = JSON.stringify(c);
  assert.ok(!/0000-0000|abc_12345/.test(s)); assert.ok(C.openTasks(c).length); assert.equal(C.mask('一共 1920 年到 2030 年').hit, false);
  assert.ok(!C.mask('+86 13800000000').text.includes('138')); assert.ok(C.mask('微信群有吗').text === '微信群有吗');
});
test('T19 资料更新：未用草稿失效，已答的建更正任务，更正后不自动记为对方确认', async () => {
  const k = K(); let a = await full('深圳 S1 场在哪、几点开始？', k); a = C.apply('approve', a, { n: 1, cover: last(a).cover }, k); let b = publish(await full('S1 场几点开始？', k), k);
  let kb = k.kb.find(x => x.id === 'K04'); kb = C.kbOps.propose(kb, { type: '场次与活动', key: 'S1', body: '深圳 S1 场，2030 年 4 月 10 日 14 时，演示教室。', persona: 'service', draft: true, public: true, to: C.parseTime('2030-05-01') }, k); kb = C.kbOps.confirm(kb, { ver: 2 }, k);
  assert.equal(kb.versions[0].state, '停用');
  C.sweep(a, 'K04', k, '第 2 版'); C.sweep(b, 'K04', k, '第 2 版'); C.sweep(b, 'K04', k, '第 2 版');
  assert.equal(last(a).state, '失效'); assert.equal(a.items[0].status, '待拟答');
  let t = C.openTasks(b); assert.equal(t.length, 1); assert.equal(t[0].kind, '更正'); assert.equal(C.status(b), '部分办结');
  b = C.apply('claim', b, { t: t[0].id }, k); b = C.apply('finish', b, { t: t[0].id, result: '已补发更正', as: '已更正' }, k); assert.equal(b.tasks[0].ack, false); assert.equal(C.status(b), '办结');
});
test('T21 T22 导入：去重、拒收、修订、追问、先后不明', () => {
  const k = K(), head = C.CSV_HEAD.join(','), L = (id, t, o = {}) => `抖音,${o.acc === undefined ? '演示甲' : o.acc},W1,${id},${t},${o.at || '2030-04-01T09:00:00+08:00'},新增,${o.p || ''},,,否`;
  const csv = '\ufeff' + [head, L('1', '"好，""真""好"'), L('1', '"好，""真""好"'), L('2', '"好，""真""好"'), L('3', ''), L('4', '缺账号', { acc: '' })].join('\r\n');
  const p = C.planImport(C.parseCSV(csv), [], k); assert.deepEqual(p.count, { 新增: 2, 重复: 1, 修订: 0, 待核: 0, 拒收: 2 }); assert.equal(p.total, 5); assert.equal(p.writes[0].text, '好，"真"好'); assert.equal(p.rows[4].line, 6);
  const again = C.planImport(C.parseCSV(csv), p.writes, k); assert.equal(again.count.新增, 0); assert.equal(again.count.重复, 3);
  const r = C.planImport(C.parseCSV([head, L('1', '改过的', { at: '2030-04-01 09:30' }), L('9', '追问', { p: '1' }), L('2', '另一个版本')].join('\n')), p.writes, k);
  assert.deepEqual(r.rows.map(x => x.result), ['修订', '新增', '待核']); assert.equal(r.writes[0].revisions[0].text, '好，"真"好'); assert.equal(r.writes[1].parent, '1');
  const src = C.apply('confirmSource', r.writes[2], { replied: '否', use: 'old' }, k); assert.equal(src.text, '好，"真"好'); assert.equal(src.state, '正常');
  no(() => C.parseCSV(head + '\n"没闭合'), /引号/);
});
test('T22 修订后旧草稿失效；已答的转更正核查', async () => {
  const k = K(); const c = await full('第二期讲得真清楚。', k), row = Demo.row(c.cid, '第二期没听懂。', { time: '2030-04-01 09:30' });
  const r = C.planImport([row], [c], k).writes[0]; assert.equal(last(r).state, '失效'); assert.equal(r.analyzed, false);
  const v = C.planImport([row], [publish(c, k)], k).writes[0]; assert.equal(C.openTasks(v)[0].kind, '更正');
});
test('T23 T29 权限：越账号、越岗位、到期、暂停都拒绝', async () => {
  const jia = await full('讲得真好！'), yi = await full('讲得真好！', K(), { platform: '视频号', account: '演示乙', work: 'V1' }), ops = K({ user: U['d-ops'] });
  assert.equal(C.visible([jia, yi], ops).length, 1); no(() => C.apply('approve', jia, { n: 1, cover: last(jia).cover }, ops), /没有权限/); no(() => C.apply('pick', yi, {}, ops), /没有权限/);
  no(() => C.kbOps.confirm(Demo.KB()[0], { ver: 1 }, ops), /没有权限/); assert.equal(C.planImport([Demo.row('1', '好', { platform: '视频号', account: '演示乙' })], [], ops).count.拒收, 1);
  const gone = Object.assign({}, U['d-rev'], { grants: [{ role: 'reviewer', accounts: ['*'], to: Demo.NOW }] }); no(() => C.apply('approve', jia, { n: 1, cover: last(jia).cover }, K({ user: gone })), /没有权限/);
  no(() => C.apply('approve', jia, { n: 1, cover: last(jia).cover }, K({ project: Object.assign({}, Demo.PROJECT, { paused: [Demo.JIA] }) })), /已暂停/); assert.equal(C.can(null, 'view', null, 0), false);
  const p = C.apply('purge', C.apply('sendBack', jia, { n: 1, reason: '原文是讲得真好' }, K()), {}, K()); assert.ok(!/讲得真好|谢谢你/.test(JSON.stringify(p))); assert.equal(C.status(p), '已清除');
});
test('T24 复制不等于执行；结果不明禁止重发；核实三项后才算已核验', async () => {
  const k = K(); let c = await full('讲得真好！', k); no(() => C.apply('copied', c, { n: 1 }, k), /批准/);
  c = C.apply('approve', c, { n: 1, cover: last(c).cover }, k); c = C.apply('copied', c, { n: 1 }, k); assert.equal(last(c).ext.status, '未执行'); assert.equal(c.items[0].status, '待核验');
  c = C.apply('report', c, { n: 1, status: '结果不明', note: '断网' }, k); no(() => C.apply('copied', c, { n: 1 }, k), /不能重复/); no(() => C.apply('saveDraft', c, { text: 'x', persona: 'service', cover: [] }, k), /不明确/);
  no(() => C.apply('verify', c, { n: 1, place: true, content: false, time: k.now }, k), /核对/); c = C.apply('verify', c, { n: 1, place: true, content: true, time: k.now }, k); assert.equal(c.items[0].status, '已解答'); assert.equal(C.status(c), '办结');
  let d = await full('讲得真好！', k); d = C.apply('approve', d, { n: 1, cover: last(d).cover }, k); d = C.apply('report', d, { n: 1, status: '待核验', posted: '【AI小助手】谢谢，收 88 元。' }, k); assert.ok(last(d).ext.diff); no(() => C.apply('verify', d, { n: 1, place: true, content: true, time: k.now }, K({ user: U['d-h2'] })), /审核人/);
  d = C.apply('verify', d, { n: 1, place: true, content: true, time: k.now }, k); assert.equal(C.openTasks(d)[0].kind, '更正');
});
test('T24 确认没发出去以后，可以再发，也可以撤回修改或标为不回复', async () => {
  const k = K(); let c = await full('讲得真好！', k); c = C.apply('approve', c, { n: 1, cover: last(c).cover }, k); c = C.apply('report', c, { n: 1, status: '失败', note: '评论下面没有看到' }, k);
  assert.equal(C.currentDraft(c).n, 1); assert.doesNotThrow(() => C.apply('copied', c, { n: 1 }, k));
  const again = C.apply('verify', C.apply('report', c, { n: 1, status: '待核验', posted: last(c).text }, k), { n: 1, place: true, content: true, time: k.now }, k); assert.equal(C.status(again), '办结');
  const back = C.apply('sendBack', c, { n: 1, reason: '改一下' }, k); assert.equal(back.items[0].status, '待拟答'); assert.equal(C.currentDraft(C.apply('saveDraft', back, { text: '【AI小助手】谢谢。', persona: 'service', cover: [back.items[0].id] }, k)).n, 2);
  const skip = C.apply('settle', c, { id: c.items[0].id, as: '无需答', reason: 'x' }, k); assert.equal(C.currentDraft(skip), null); assert.equal(C.status(skip), '办结');
  const cited = await full('这位是谁？', k), out = C.apply('report', C.apply('approve', cited, { n: 1, cover: last(cited).cover }, k), { n: 1, status: '失败', note: 'x' }, k); C.sweep(out, 'K01', k, 'x'); assert.equal(last(out).state, '失效');
});
test('扩展逐条读入：遮蔽、认出重复、带上文，按录入权限拦截', async () => {
  const k = K(), add = (o, list = [], kk = k) => C.addOne(Object.assign({ acc: Demo.JIA, title: '自由与选择', text: '那这个空间有多大？' }, o), list, kk);
  const { c } = add({ text: ' 那这个空间有多大？电话 13800000000 ', above: '人有没有自由？\n微信号: abc_12345' });
  assert.equal(c.state, '正常'); assert.equal(c.account, '演示甲'); assert.equal(c.seenBy, 'd-all'); assert.equal(c.at, k.now); assert.ok(c.picked); assert.ok(!/13800000000|abc_12345/.test(JSON.stringify(c)));
  assert.equal(add({ text: '那这个空间有多大？电话 13800000000' }, [c]).same, c.id); assert.ok(add({ text: '那这个空间有多大？电话 13800000000', again: true }, [c]).c); assert.ok(add({ text: c.text, title: '另一期' }, [c]).c);
  assert.equal(add({}, [mk('别的', { work: 'W1' })]).c.work, 'W1'); // 同一标题沿用原来的作品编号
  for (const [o, re] of [[{ text: ' ' }, /没有读到/], [{ text: '长'.repeat(1001) }, /1000 字/], [{ text: '【AI小助手】谢谢。' }, /不是评论/], [{ title: '' }, /作品标题/], [{ acc: '抖音/别人的' }, /先选账号/]]) no(() => add(o), re);
  no(() => add({ acc: Demo.YI }, [], K({ user: U['d-ops'] })), /没有权限/); no(() => add({}, [], K({ user: U['d-rev'] })), /没有权限/); no(() => add({}, [], K({ project: Object.assign({}, Demo.PROJECT, { paused: [Demo.JIA] }) })), /已暂停/);
  let seen = ''; await AI.split(async p => { seen = p; return ask(p); }, c, k, c.above); assert.match(seen, /没有读取，读入于 2030-04-01 10:00/); assert.match(seen, /人有没有自由/);
  assert.equal(C.checkEnv({ cites: [] }, c, k).parentText, c.above); assert.ok(!/人有没有自由|空间/.test(JSON.stringify(C.apply('purge', c, {}, k))));
  const s = C.stats([publish(await AI.dry(ask, add({ text: '讲得真好！' }).c, k), K({ now: k.now + 9e4 }))], k.now); assert.deepEqual(s.took, [9e4]); assert.equal(C.median([3, 1, 2]), 2); assert.equal(C.median([1, 2]), 1.5); assert.equal(C.median([]), null);
});
test('AI 建议不回复的，人改成要回答以后 AI 才会写', () => {
  const k = K(), c = C.apply('setItems', mk('👍'), { items: [{ quote: '👍', q: '点赞', intent: 'A', persona: 'service', flags: [], action: 'noreply' }] }, k);
  assert.equal(AI.writable(c).length, 0); assert.equal(AI.writable(C.apply('editItem', c, { id: c.items[0].id, status: '待拟答' }, k)).length, 1);
});
test('批准前每个问题都要有去向', async () => {
  const c = await full('讲得真好！这一期谁讲的？'), k = K(); no(() => C.apply('approve', c, { n: 1, cover: [c.items[0].id] }, k), /去向/);
  const h = C.apply('holdItem', c, { id: c.items[1].id, reason: '等确认' }, k); assert.equal(last(C.apply('approve', h, { n: 1, cover: [c.items[0].id] }, k)).state, '批准');
});
test('T25 T26 两个窗口：旧版本被拒绝，同时认领只有一人成功，交班要确认', async () => {
  const db = Mock.makeDb(), s1 = Store.open(db, 'a'), s2 = Store.open(db, 'b'), k = K(); let c = await full('我想报名。', k); c = await s1.mutate('demo', 'comments', c.id, 0, () => c);
  const claim = (s, u) => s.mutate('demo', 'comments', c.id, c.v, x => C.apply('claim', x, { t: C.openTasks(x)[0].id }, K({ user: U[u] })));
  const r = await Promise.allSettled([claim(s1, 'd-h1'), claim(s2, 'd-h2')]); assert.equal(r.filter(x => x.status === 'fulfilled').length, 1); assert.equal(r.find(x => x.status === 'rejected').reason.code, 'conflict');
  let x = r.find(y => y.value).value; const t = C.openTasks(x)[0], me = U[t.owner], other = U[t.owner === 'd-h1' ? 'd-h2' : 'd-h1'];
  no(() => C.apply('claim', x, { t: t.id }, K({ user: other })), /已经认领/);
  x = C.apply('handover', x, { t: t.id, to: other }, K({ user: me })); assert.equal(C.openTasks(x)[0].owner, me.id); no(() => C.apply('accept', x, { t: t.id }, K({ user: me })), /不是交给你/);
  x = C.apply('accept', x, { t: t.id }, K({ user: other })); assert.equal(C.openTasks(x)[0].owner, other.id);
  x = C.apply('setDue', x, { t: t.id, due: Demo.NOW }, K({ user: other })); assert.ok(C.overdue(C.openTasks(x)[0], Demo.NOW)); assert.equal(C.rank(x, Demo.NOW), 1);
  assert.equal(C.unsettled(x).length, 1);
});
test('人工补齐资料后只为未答部分写补充回复', async () => {
  const k = K(); let c = publish(await full('这位是谁？我想报名。', k), k); const t = C.openTasks(c)[0]; c = C.apply('claim', c, { t: t.id }, k); no(() => C.apply('finish', c, { t: t.id, result: '答了', as: '已解答' }, k), /位置和时间/);
  c = C.apply('finish', c, { t: t.id, result: '报名入口下周公布', as: '待拟答' }, k); assert.equal(AI.writable(c).length, 1); const w = await AI.write(ask, c, k); c = C.apply('saveDraft', c, w, k); assert.equal(c.drafts[0].ext.status, '已核验'); assert.equal(c.drafts.length, 2);
});
test('T28 原评论删除：停止回复，不记送达；没有样本时不算比率', async () => {
  let c = await full('这位是谁？我想报名。'); c = C.apply('markGone', c, { reason: '页面显示已删除' }, K()); assert.ok(c.items.every(i => i.status === '终止' && /来源失效/.test(i.final))); assert.equal(C.status(c), '办结'); no(() => C.apply('approve', c, { n: 1, cover: [] }, K()), /已删除/);
  const s = C.stats([c], Demo.NOW); assert.equal(s.solved, 0); assert.equal(C.rate(s.solved, s.due), '暂无样本');
});
test('T30 历史留言不自动处理，主办方来源和未知回复状态', () => {
  const p = C.planImport([Demo.row('1', '新'), Demo.row('2', '旧', { fresh: '历史' }), Demo.row('3', '后台', { platform: '主办方后台' }), Demo.row('4', '不知道', { replied: '' }), Demo.row('5', '坏时间', { time: '2030-13-01' })], [], K());
  assert.deepEqual(p.rows.map(r => r.result), ['新增', '新增', '拒收', '待核', '拒收']); assert.deepEqual(p.writes.map(c => c.picked), [true, false, true]);
  no(() => C.apply('setItems', p.writes[2], { items: [{ q: 'x' }] }, K()), /核对来源/);
});
test('知识库：没有到期时间不能推定长期有效，边界含起点不含终点', () => {
  const k = K(), n = C.kbOps.propose(null, { id: 'K9', body: 'a', persona: 'service', from: 10 }, k); no(() => C.kbOps.confirm(n, { ver: 1 }, k), /到期时间/);
  const v = { state: '生效', from: 10, to: 20 }; assert.deepEqual([9, 10, 19, 20].map(t => C.kbState(v, t)), ['未到生效时间', '生效', '生效', '已过期']);
});
test('素材切分：按标题分节，跳过指定小节，带上提醒，没有标题也能用', () => {
  const x = '这是一段足够长的正文，用来确认切分之后内容没有丢失，也没有混到别的小节里去。', md = `# 总标题\n## 第一篇\n### 甲\n${x}\n### 乙\n**（未发布）**\n${x}\n## 第二篇\n${x}口误`;
  const l = C.splitCorpus(md, { skip: ['未发布'], notes: [['口误', '核对']], start: 4 }); assert.deepEqual(l.map(y => [y.id, y.loc, y.warn]), [['S5-01', '第一篇 / 甲', undefined], ['S6-01', '第二篇', '核对']]);
  const long = C.splitCorpus('没有标点'.repeat(1000)); assert.equal(long.map(y => y.text).join('').length, 4000); assert.ok(long.every(y => y.text.length <= 1100));
});
test('项目素材：能找到对应段落，未发布的一节没有收录', () => {
  const dir = path.join(__dirname, '../projects/philosophy-lectures'), k = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')).corpus, l = C.splitCorpus(fs.readFileSync(path.join(dir, k.file), 'utf8'), k);
  const ix = C.buildIndex(l), q = (w, s) => C.search(ix, w, s).map(x => x.title);
  assert.ok(l.length > 400); assert.ok(!l.some(x => /献祭的形式/.test(x.loc))); assert.ok(q(['尼采', '苏格拉底', '普遍理性'], '尼采为什么这么讨厌苏格拉底？').includes('尼采为什么讨厌苏格拉底和基督教'));
  assert.ok(q(['异化', '技术', '奴隶'], '人成了技术的奴隶').includes('仪式的悖论')); assert.deepEqual(C.search(ix, [], '👍👍'), []); assert.equal(new Set(l.map(x => x.id)).size, l.length);
});
test('程序里没有某个具体项目的名字和内容', () => {
  const app = path.join(__dirname, '../app'); for (const f of fs.readdirSync(app)) assert.ok(!/梅老师|梅春雷|课代表|西方哲学|考察十讲/.test(fs.readFileSync(path.join(app, f), 'utf8')), f);
});
test('角色和动作由项目配置：改了角色就改了权限，任务按转交规则分派', async () => {
  const roles = [{ key: 'solo', name: '一人包办', actions: ['view', 'import', 'analyze', 'task'] }], P = Object.assign({}, Demo.PROJECT, { roles, routes: { trade: 'solo' } }), k = K({ project: P, user: { id: 'u', name: '甲', grants: [{ role: 'solo', accounts: ['*'] }] } });
  const c = await full('我想报名。', k); assert.equal(c.tasks[0].role, 'solo'); assert.equal(C.roleName(P, 'solo'), '一人包办'); no(() => C.apply('settle', c, { id: c.items[0].id, as: '无需答', reason: 'x' }, k), /审核回复/);
  no(() => C.apply('pick', c, {}, K({ project: P })), /没有权限/);
});
test('项目规则：署名、字数、不建议的说法和冒充检查都随项目变化', async () => {
  const P = Object.assign({}, Demo.PROJECT, { creator: '阿某', maxLen: 20, personas: { service: { label: 'AI值班员' } }, warnWords: [{ word: '第*回', msg: '不写回目' }], style: ['多用短句'], avoid: ['家庭情况'] }), k = K({ project: P }), c = await full('讲得真好！', k);
  assert.ok(last(c).text.startsWith('【AI值班员】')); const chk = t => { const d = { text: t, cites: [], persona: 'service' }; return C.check(d, c, C.checkEnv(d, c, k)); };
  assert.ok(chk('【AI值班员】我是阿某。').some(x => x.block && x.rule === 'G05')); assert.ok(chk('【AI小助手】你好。').some(x => x.block)); assert.ok(chk('【AI值班员】见第十二回。').some(x => /回目/.test(x.msg) && !x.block)); assert.ok(chk('【AI值班员】' + '好'.repeat(20)).some(x => /20 字/.test(x.msg)));
  const w = AI.writePrompt(C.project(P)); assert.ok(/阿某/.test(w) && /多用短句/.test(w) && /家庭情况/.test(w) && /AI值班员/.test(w));
  assert.deepEqual(AI.judge('thanks', c), []); assert.ok(AI.judge('human', c).length);
});
test('AI 返回格式异常时报错，漏写身份时补上', async () => {
  assert.throws(() => AI.parse('抱歉'), /没有返回/); assert.throws(() => AI.parse('{"a":'), /没有返回/); assert.throws(() => AI.parse('{"a":}'), /格式不对/); assert.deepEqual(AI.parse('[说明] 结果：{"a":1} 完'), { a: 1 }); assert.deepEqual(AI.parse('```json\n[{"a":1},{"a":2}]\n```'), [{ a: 1 }, { a: 2 }]);
  await assert.rejects(AI.write(async () => '{"text":" ","items":[]}', C.apply('setItems', mk('讲得真好！'), { items: [{ quote: '', q: '夸奖', intent: 'A', persona: 'service', flags: [], action: 'answer' }] }, K()), K()), /没有写出回复/);
  const c = C.apply('setItems', mk('讲得真好！'), { items: [{ quote: '讲得真好！', q: '夸奖', intent: 'A', persona: 'service', flags: [], action: 'answer' }] }, K());
  const w = await AI.write(async () => '{"text":"谢谢你","items":[]}', c, K()); assert.equal(w.text, '【AI小助手】谢谢你'); assert.equal(w.gaps[0].status, 'human');
});
test('成批归类和拟答：一次问完，资料只给一份，结果各归各', async () => {
  const k = K(), l = ['这位是谁？', '深圳 S1 场在哪、几点开始？', '自由就是不受限制吗？', '👍👍👍', '那个绝绝子', '我想报名。'].map(t => mk(t)); globalThis.__calls = [];
  let sent = ''; const out = await AI.dryAll(async (p, o) => { if (o.kind === 'reply') sent = p; return ask(p); }, l, k), at = i => out.get(l[i].id);
  assert.deepEqual(globalThis.__calls, [['sort', 6], ['reply', 3]]); assert.match(last(at(0)).text, /示例主理人/); assert.deepEqual(last(at(1)).cites.map(x => x.id), ['K04']); assert.deepEqual(last(at(2)).cites.map(x => x.id), ['K02']);
  const d = JSON.parse(sent.slice(sent.lastIndexOf('数据：\n') + 4)); assert.equal(new Set(d.sources.map(s => s.id)).size, d.sources.length); assert.ok(d.comments[0].use.includes('K01') && !d.comments[0].use.includes('K02') && d.comments[2].use.includes('K02'));
  assert.equal(at(3).items[0].suggest, 'noreply'); assert.equal(at(3).drafts.length, 0); assert.equal(C.openTasks(at(5))[0].role, 'handler');
  const x = at(4); assert.equal(x.items[0].intent, 'X'); assert.deepEqual(x.items[0].flags, ['unsure']); assert.equal(x.items[0].status, '待人工'); assert.equal(x.drafts.length, 0); assert.match(C.openTasks(x)[0].reason, /归纳不了.*那个/); assert.equal(C.stats([x], k.now).unsure, 1);
});
test('成批处理：漏掉的补问一次，读不懂的对半拆开再试，连不上就停', async () => {
  const k = K(), l = ['这位是谁？', '讲得真好！', '自由就是不受限制吗？', '这一期谁讲的？'].map(t => mk(t)), rows = l.map(c => ({ c })); globalThis.__calls = []; globalThis.__skip = '真好';
  let r = await AI.sort(ask, rows, k); assert.deepEqual(globalThis.__calls, [['sort', 4], ['sort', 1]]); assert.equal(r.get(l[1].id).items[0].intent, 'A');
  let n = 0; r = await AI.sort(async p => { n++; const m = JSON.parse(p.slice(p.lastIndexOf('数据：\n') + 4)).comments; return m.some(c => /自由/.test(c.comment)) ? '{"comments":[' : ask(p); }, rows, k);
  assert.equal(n, 5); assert.ok(r.get(l[2].id) instanceof Error); assert.equal(l.filter(c => !(r.get(c.id) instanceof Error)).length, 3);
  await assert.rejects(AI.sort(async () => { throw Object.assign(new Error('没额度'), { code: 'rate_limited' }); }, rows, k), /没额度/);
  assert.deepEqual(AI.cleanSplit({ items: [] }).items.map(i => [i.intent, i.action, i.flags]), [['X', 'human', ['unsure']]]); assert.deepEqual(AI.cleanSplit({ items: [{ q: '某事', intent: '其他', action: 'answer' }] }).items.map(i => [i.intent, i.action]), [['X', 'human']]);
});
test('预判意图：和归类分开，没写或写错就当看不出，人可以改，写回复时带上，不在回复里说破', async () => {
  const k = K(), g = x => AI.cleanSplit({ items: [{ q: '某事', intent: 'B', action: 'answer' }], guess: x }).aim; assert.deepEqual(g({ aim: 'join', why: ' 可能在比较价格 ' }), { k: 'join', why: '可能在比较价格' }); assert.equal(g({ aim: '想讨论' }).k, 'debate');
  for (const x of [undefined, null, 'join', { aim: 'constructor' }, { aim: 3 }]) assert.deepEqual(g(x), { k: 'none', why: '' }); assert.equal(g({ aim: 'ask', why: '长'.repeat(500) }).why.length, 120);
  const c = await full('S1 还是 99 元吗？', k); assert.equal(c.aim.k, 'join'); assert.equal(c.aim.by, 'AI'); assert.equal(c.items[0].intent, 'D'); assert.equal(C.openTasks(c).length, 0, '预判不该引起转交');
  let sent = ''; const grab = async p => { sent = p; return ask(p); }, of = () => JSON.parse(sent.slice(sent.lastIndexOf('数据：\n') + 4)).comments[0].guess; await AI.write(grab, c, k); assert.deepEqual(of(), { aim: '想参加或购买', why: c.aim.why });
  const e = C.apply('setAim', c, { k: 'ask', why: '只是打听，电话 13800000000' }, k); await AI.write(grab, e, k); assert.equal(of().aim, '想弄明白'); assert.ok(!/13800000000/.test(JSON.stringify(e))); assert.equal(e.aim.by, '全部角色'); assert.equal(C.currentDraft(e).n, 1, '已有的草稿不动');
  const s = C.stats([c, e, C.apply('setAim', e, { k: 'join' }, k)], k.now); assert.deepEqual(s.aims, { join: 2, ask: 1 }); assert.equal(s.aimFixed, 1);
  no(() => C.apply('setAim', c, { k: 'toString' }, k), /选择意图/); no(() => C.apply('setAim', c, { k: 'ask' }, K({ user: U['d-h1'] })), /没有权限/);
  const p = C.apply('purge', e, {}, k); assert.deepEqual([p.aim.k, p.aim.why], ['ask', '']); delete c.aim; await AI.write(grab, c, k); assert.deepEqual(of(), { aim: '看不出', why: '' }, '以前没有预判的留言照样能写');
  const chk = t => C.check({ text: '【AI小助手】' + t, cites: [], persona: 'service' }, c, C.checkEnv({ cites: [] }, c, k)).some(x => /说破/.test(x.msg) && !x.block);
  for (const t of ['看得出你想报名。', '看出来你是在比价格。', '你可能是来抬杠的。', '猜你是想买。']) assert.ok(chk(t), t); for (const t of ['你是想问 S1 吗？', '你可能是想问 S1 吧？', '谢谢你听得这么仔细。', '看得出你听得很仔细。']) assert.ok(!chk(t), t);
  const w = AI.writePrompt(C.project(Demo.PROJECT)), o = AI.sortPrompt(C.project(Demo.PROJECT)); for (const [a, b] of Object.entries(C.AIM)) { assert.ok(o.includes(a + ' ' + b), a); assert.ok(w.includes(b + '：'), b); }
});
test('待定的由真人接下来写：署名是工作人员，数字只提醒不拦，发出后算已解答；也可以决定不回', async () => {
  const k = K(), c = await full('那个绝绝子'), own = (text, o) => C.apply('saveDraft', C.apply('take', c, { as: '待拟答', result: '真人写回复：' + text }, k), Object.assign({ text: '【工作人员】' + text, persona: 'staff', cover: c.items.map(i => i.id), cites: [] }, o), k);
  const w = own('你说的是第 7 分钟那个例子吧？'); assert.equal(C.openTasks(w).length, 0); assert.equal(w.tasks[0].doneBy, '全部角色'); assert.deepEqual(C.blockers(last(w).checks), []); assert.ok(last(w).checks.some(x => /再核对/.test(x.msg)));
  assert.ok(C.blockers(own('请加微信 abc_12345').drafts[0].checks).length); assert.ok(C.blockers(own('好', { text: '好' }).drafts[0].checks).some(x => /【工作人员】/.test(x.msg)));
  assert.equal(C.status(publish(w, k)), '办结'); assert.equal(C.stats([publish(w, k)], k.now).unsureDone, 1);
  const s = C.apply('take', c, { as: '终止', result: '决定不回复' }, k); assert.equal(C.status(s), '办结'); assert.match(s.items[0].final, /决定不回复/);
  const g = C.apply('take', C.apply('saveDraft', c, { text: '【AI小助手】这一点还没有确认的信息。', persona: 'service', cover: [], cites: [] }, k), { as: '终止', result: '决定不回复' }, k); assert.equal(C.status(g), '办结'); assert.equal(C.currentDraft(g), null, '用不上的草稿不该留着');
  no(() => C.apply('take', c, { as: '待拟答', result: 'x' }, K({ user: U['d-ops'] })), /没有权限/); no(() => C.apply('take', C.apply('claim', c, { t: C.openTasks(c)[0].id }, K({ user: U['d-h2'] })), { as: '终止', result: 'x' }, k), /经办二负责/);
  no(() => C.apply('take', s, { as: '终止', result: 'x' }, k), /没有等人处理/); const cr = await full('我在楼顶。'); no(() => C.apply('take', cr, { as: '终止', result: 'x' }, k), /紧迫危机/);
});
test('一次读入页面上的评论：各条独立检查，同样文字按标记分清是不是同一个人', () => {
  const k = K(), t = (list, old = []) => C.addMany({ acc: Demo.JIA, title: '自由与选择', list }, old, k);
  const r = t([{ key: 'k1', text: '666', mark: '0000000a', time: '3小时前' }, { key: 'k2', text: '666', mark: '0000000b' }, { key: 'k3', text: '666', mark: '0000000a' }, { key: 'k4', text: '' }, { key: 'k5', text: '【工作人员】谢谢' }, { key: 'k6', text: '那这个空间有多大？电话 13800000000', above: '人有没有自由？', mark: '坏的' }]);
  assert.deepEqual(r.added.map(x => x.key), ['k1', 'k2', 'k6']); assert.deepEqual(r.same, [{ key: 'k3', id: r.added[0].c.id }]); assert.deepEqual(r.bad.map(x => x.key), ['k4', 'k5']);
  const [a, , b] = r.added.map(x => x.c); assert.equal(a.at, k.now - 3 * 36e5); assert.equal(a.atText, '3小时前'); assert.equal(b.at, k.now); assert.equal(b.mark, undefined); assert.equal(b.above, '人有没有自由？'); assert.ok(!/13800000000/.test(JSON.stringify(b))); assert.match(a.hist[0].what, /已经显示/);
  const again = t([{ key: 'k1', text: '666', mark: '0000000a' }, { key: 'k9', text: '666' }], r.added.map(x => x.c)); assert.equal(again.added.length, 0); assert.equal(again.same.length, 2);
  assert.equal(t(Array.from({ length: 300 }, (_, i) => ({ key: 'n' + i, text: '第' + i }))).added.length, C.PAGE_MAX);
  no(() => C.addMany({ acc: Demo.JIA, title: '', list: [] }, [], k), /作品标题/); no(() => C.addMany({ acc: Demo.JIA, title: 'x', list: [] }, [], K({ user: U['d-rev'] })), /没有权限/);
});
test('页面上的时间折算成大概时间', () => {
  const now = C.parseTime('2030-04-01 10:00'), g = s => { const t = C.guessTime(s, now); return t == null ? null : C.fmt(t); };
  assert.deepEqual(['刚刚', '5分钟前', '3小时前', '2天前', '1周前', '昨天 20:15', '前天', '今天 09:30', '08:12', '23:00', '03-30 11:22', '12-24 10:20', '2029-12-01', '2030年3月5日 08:00', '2031-01-01', '广东', ''].map(g),
    ['2030-04-01 10:00', '2030-04-01 09:55', '2030-04-01 07:00', '2030-03-30 10:00', '2030-03-25 10:00', '2030-03-31 20:15', '2030-03-30 10:00', '2030-04-01 09:30', '2030-04-01 08:12', '2030-03-31 23:00', '2030-03-30 11:22', '2029-12-24 10:20', '2029-12-01 00:00', '2030-03-05 08:00', null, null, null]);
});
