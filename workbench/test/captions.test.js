// 字幕规则测试。node --test workbench/test/captions.test.js
const test = require('node:test'), assert = require('assert/strict');
const C = require('../app/core.js'), K = require('../app/captions.js'), Demo = require('../app/demo.js');
const U = (...a) => ({ user: { name: '甲', grants: a.map(role => ({ role, accounts: ['*'] })) }, now: 1000, project: C.project({ active: true }) });
const all = U('admin', 'cutter', 'content', 'proof'), use = { transcribe: true };
const line = (t, s = 0, o = {}) => Object.assign({ id: 'L0001', s, e: s + t.length * 200 + 300, o: t, t, c: [...t].map((_, i) => s + i * 200), x: [] }, o);
const packOf = l => JSON.stringify({ kind: 'wb-transcript', ver: 1, media: { name: 'a.mp4', size: 5, mark: 'a'.repeat(32), dur: 9000, w: 1080, h: 1920 }, lines: l });
const media = { name: 'a.mp4', size: 5, mark: 'a'.repeat(32), dur: 9000, w: 1080, h: 1920 };
const width = t => [...t].reduce((n, ch) => n + (ch < '\x7f' ? .5 : 1), 0);
const reg = () => K.apply('register', null, { id: 'v1', name: '录像', source: '自己拍的', day: '2030-01-01' }, all);

test('文稿检查：格式不对、时间倒退、字数和时间对不上都拒收', () => {
  const ok = { s: 0, e: 900, t: '你好。', c: [0, 200, 400], x: [[0, 1, '泥']] };
  assert.equal(K.parsePack(packOf([ok])).lines[0].id, 'L0001');
  for (const bad of ['{', '{}', packOf([]), packOf([{ ...ok, c: [0] }]), packOf([{ ...ok, e: 0 }]), packOf([{ ...ok, s: 500 }, ok]), packOf([{ ...ok, t: '。。。' }])]) assert.throws(() => K.parsePack(bad));
});
test('素材用途没有确认就不能导入，没允许转写也不能', () => {
  const v = reg(); assert.equal(v.state, '待确认'); assert.throws(() => K.apply('attach', v, { media, n: 1, parts: 1 }, all), /用途/);
  assert.throws(() => K.apply('attach', K.apply('rights', v, { publish: true }, all), { media, n: 1, parts: 1 }, all), /没有允许/);
  assert.throws(() => K.apply('rights', v, {}, all), /至少/);
  const s = K.apply('attach', K.apply('rights', v, use, all), { media, n: 1, parts: 1 }, all); assert.equal(s.sub.ver, 1);
  assert.throws(() => K.editLine(K.apply('disable', s, { reason: '撤回' }, all), { lines: [line('你好')] }, 'L0001', { ok: true }, all), /停用/);
});
test('各动作按角色授权', () => {
  const v = reg(), r = K.apply('rights', v, use, all), s = K.apply('attach', r, { media, n: 1, parts: 1 }, all), L = [line('你好', 0, { ok: { by: '甲' } })];
  assert.throws(() => K.apply('register', null, { id: 'x', name: 'a', source: 'b', day: 'c' }, U('proof')), /没有权限/);
  assert.throws(() => K.apply('rights', v, use, U('cutter')), /没有权限/);
  assert.throws(() => K.apply('confirm', s, { lines: L, heard: true }, U('proof', 'cutter')), /没有权限/);
  assert.throws(() => K.editLine(s, { lines: L }, 'L0001', { t: '好' }, U('content')), /没有权限/);
  assert.throws(() => K.exportable(s, L, U()), /没有权限/);
});
test('全部校对才能确认；确认后锁定，重新打开成为新版本', () => {
  const s = K.apply('attach', K.apply('rights', reg(), use, all), { media, n: 2, parts: 1 }, all);
  let p = { id: 'v1-000', vid: 'v1', lines: [line('你好'), line('再见', 2000, { id: 'L0002' })] };
  p = K.editLine(s, p, 'L0001', { t: '您好', ok: true }, all); assert.equal(p.lines[0].t, '您好');
  assert.throws(() => K.apply('confirm', s, { lines: p.lines, heard: true }, all), /还有 1 句/);
  p = K.editLine(s, p, 'L0002', { off: true, ok: true }, all);
  assert.throws(() => K.apply('confirm', s, { lines: p.lines }, all), /原声/); assert.throws(() => K.apply('confirm', s, { lines: p.lines.slice(1), heard: true }, all), /读全/);
  assert.throws(() => K.exportable(s, p.lines, all), /确认后/);
  const d = K.apply('confirm', s, { lines: p.lines, heard: true }, all); K.exportable(d, p.lines, all);
  assert.deepEqual(K.cues(p.lines, 'tall', []).map(c => c[2]), ['您好']);
  assert.throws(() => K.editLine(d, p, 'L0001', { t: '改' }, all), /重新打开/); assert.throws(() => K.apply('attach', d, { media, n: 1, parts: 1 }, all), /重新打开/);
  assert.equal(K.apply('reopen', d, { reason: '错字' }, all).sub.ver, 2);
  // 改了文字就要重新校对
  assert.equal(K.editLine(s, p, 'L0001', { t: '你们好' }, all).lines[0].ok, null);
});
test('改字、加字、删字后时间仍对得上，并且不倒退', () => {
  const l = line('由罗马皇帝清点的犹地亚王', 1000);
  const a = K.times({ ...l, t: '由罗马皇帝钦点的犹地亚王' }); assert.deepEqual(a.slice(0, -1), l.c.map((x, i) => i === 5 ? a[5] : x)); assert.ok(a[5] > a[4] && a[5] < a[6]);
  for (const t of ['罗马皇帝点的犹地亚王', '啊，由罗马的皇帝钦点的犹地亚王呀', '完全不同', '王']) { const x = K.times({ ...l, t }); assert.equal(x.length, t.length + 1); x.reduce((p, q) => { assert.ok(q >= p && q <= l.e, t); return q; }, l.s); }
});
test('断句：不超长，不拆人名和词，不改字，竖线强制断开', () => {
  const t = '由罗马皇帝钦点的犹地亚王大希律王统治期间，月面样本缺少挥发性物质。';
  for (const k of ['tall', 'wide']) {
    const q = K.cues([line(t)], k, ['大希律王', '犹地亚王']).map(c => c[2]);
    assert.ok(q.every(x => width(x) <= K.SHAPES[k].max), q.join('/')); assert.ok(q.some(x => x.includes('大希律王')) && q.some(x => x.includes('犹地亚王')) && q.some(x => x.includes('物质')), q.join('/')); assert.ok(!q.some(x => /^[，。]|[，。]$/.test(x)));
  }
  assert.deepEqual(K.cues([line('你好|世界真大')], 'tall', []).map(c => c[2]), ['你好', '世界真大']);
  assert.deepEqual(K.cues([line('真的吗？他说：“圆周率约 3.14。”')], 'wide', []).map(c => c[2]).join('|').includes('3.14'), true);
  assert.ok(K.cues([line('Internationalization 很长')], 'tall', []).every(c => width(c[2]) <= 14));
});
test('随机文字断句后内容不变，时间递增、不重叠', () => {
  const pool = '自由的选择，与不受限制是两个问题。苏格拉底说：“认识你自己！”（笑）《理想国》A b 12.5、吗？|'; let r = 7; const rnd = n => (r = r * 48271 % 2147483647) % n;
  for (let i = 0; i < 300; i++) {
    const L = []; let s = 0; for (let j = 0; j < 3; j++) { let t = '好'; for (let k = rnd(60); k > 0; k--) t += pool[rnd(pool.length)]; const l = line(t, s); s = l.e + rnd(3) * 100; L.push(l); }
    const q = K.cues(L, i % 2 ? 'tall' : 'wide', ['苏格拉底']); q.forEach((c, k) => { assert.ok(c[1] > c[0] && c[2]); assert.ok(width(c[2]) <= (i % 2 ? 14 : 16), c[2]); if (k) assert.ok(c[0] >= q[k - 1][1], JSON.stringify(q.slice(k - 1, k + 1))); });
  }
});
test('导出的 SRT、压缩包和字幕包', () => {
  const q = [[0, 1500, '你好'], [3661001, 3662000, '再见']]; assert.equal(K.srt(q), '1\n00:00:00,000 --> 00:00:01,500\n你好\n\n2\n01:01:01,001 --> 01:01:02,000\n再见\n');
  const fs = require('fs'), os = require('os'), path = require('path'), d = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), f = path.join(d, 'a.zip'); fs.writeFileSync(f, K.zip('字幕 1.srt', K.srt(q)));
  const r = require('child_process').spawnSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(ascii(z.namelist()[0]),len(z.read(z.namelist()[0])))', f], { encoding: 'utf8' }); assert.equal(r.stdout.trim(), "'\\u5b57\\u5e55 1.srt' " + Buffer.byteLength(K.srt(q)), r.stderr);
  const p = JSON.parse(K.pack({ id: 'v1', sub: { ver: 1, okBy: '甲', media } }, q.map(c => [...c, 'L0001']), all)); assert.equal(p.kind, 'wb-captions'); assert.deepEqual(p.cues[0], [0, 1500, '你好']);
});
test('AI 的改字建议只收能在原句里唯一找到、改动不大的', () => {
  const L = [line('他说大西律王是王')]; const f = (from, to, id = 'L0001') => ({ id, from, to, why: '同音' });
  assert.deepEqual(K.fixes({ fixes: [f('大西律王', '大希律王'), f('王', '皇'), f('没有', '有'), f('他说', '他说'), f('他说', ''), f('他', '他认为这件事情很重要'), f('他', '她', 'L9')] }, L), { L0001: [{ from: '大西律王', to: '大希律王', why: '同音' }] });
  assert.deepEqual(K.fixes(null, L), {}); assert.deepEqual(K.fixes({ fixes: [null, 3] }, L), {});
});
test('演示字幕稿符合同样的格式', () => { const { part, video } = Demo.VIDEO(); assert.equal(part.lines.length, video.sub.n); K.parsePack(packOf(part.lines)); K.cues(part.lines, 'tall', []); });
test('夹在中文里的英文词组不拆开，字母按半个汉字算宽度', () => {
  const t = '然后变成 the will of the law 法的意思，个体的良知变成社会文化的 common will 了。', p = K.pieces(t, 16, []).map(([a, b]) => t.slice(a, b));
  assert.equal(p.join(''), t); assert.ok(p.some(x => x.includes('the will of the law')) && p.some(x => x.includes('common will')), p.join('/'));
});
