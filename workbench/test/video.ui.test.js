// 用真浏览器走一遍视频页，包括播放本机录像。需要 playwright 和 ffmpeg。node workbench/test/video.ui.test.js [截图目录]
const { chromium } = require('playwright'), { spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), assert = require('assert/strict');
const serve = require('./serve.js'), out = process.argv[2], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), clip = path.join(dir, '录像 1.webm'), other = path.join(dir, '别的.webm');
const make = (f, s) => assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=720x1280:r=15:d=${s}`, '-f', 'lavfi', '-i', `sine=d=${s}`, '-c:v', 'libvpx', '-b:v', '3M', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', f]).status, 0);
make(clip, 8); make(other, 4);
const mark = f => { const b = fs.readFileSync(f), M = 1 << 20, h = crypto.createHash('sha256').update(String(b.length)).update(b.subarray(0, M)); if (b.length > M) h.update(b.subarray(Math.max(M, b.length - M))); return h.digest('hex').slice(0, 32); };
const say = (s, t, x = []) => ({ s, e: s + t.length * 100 + 200, t, c: [...t].map((_, i) => s + i * 100), x });
const many = Array.from({ length: 118 }, (_, i) => say(5000 + i * 10, `第${i}句。`));
const pack = { kind: 'wb-transcript', ver: 1, media: { name: '录像 1.webm', size: fs.statSync(clip).size, mark: mark(clip), dur: 8000, w: 720, h: 1280 }, lines: [say(500, '由罗马皇帝清点的犹地亚王大希律王统治期间。', [[5, 1, '钦']]), say(3000, '<img src=x onerror=window.__x=1>有选者。'), ...many.map((l, i) => i ? { ...l, s: 5000 + i * 10 } : l)] };
fs.writeFileSync(path.join(dir, 'a_文稿.json'), JSON.stringify(pack));
(async () => {
  const { srv, url } = serve(), br = await chromium.launch({ env: { ...process.env, LC_ALL: 'C.UTF-8' } }), pg = await br.newPage({ viewport: { width: 1280, height: 860 } }), errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !/favicon|404/.test(m.text()) && errs.push(m.text())); pg.setDefaultTimeout(6000);
  const B = n => pg.getByRole('button', { name: n, exact: true }), see = t => pg.getByText(t).first().waitFor().catch(async () => { throw new Error('没看到“' + t + '”，提示：' + await pg.locator('#notice').textContent() + errs.join()); }), shot = async n => out && pg.screenshot({ path: path.join(out, n + '.png') });
  const db = () => pg.evaluate(() => JSON.parse(JSON.stringify([...window.__db.docs])).filter(([k]) => /vsubs|videos/.test(k)).map(([k, v]) => [k, JSON.parse(v)]));
  await pg.goto(url); await B('视频').click(); await see('还没有素材'); await B('登记素材').click(); await pg.locator('#m-name').fill('第 1 期'); await pg.locator('#m-source').fill('自己拍的'); await pg.locator('#m-day').fill('2030-01-01'); await B('登记').click();
  await see('确认用途后才能导入文稿'); assert.equal(await B('导入文稿').count(), 0); assert.ok(!(await pg.locator('#player').isVisible()));
  await B('确认用途').click(); await pg.locator('#m-transcribe').check(); await B('确定').click(); await B('导入文稿').click(); await pg.locator('#m-file').setInputFiles(path.join(dir, 'a_文稿.json')); await B('导入').click(); await see('已导入 120 句'); await see('第 1 页，共 3 页');
  assert.equal(await pg.evaluate(() => window.__x), undefined);
  // 本机录像：选错会提示，选对后按句播放，到句末停下
  await pg.locator('#vfile').setInputFiles(other); await see('对不上'); await pg.locator('#vfile').setInputFiles(clip); await see('录像与文稿一致');
  await pg.locator('#r-L0001 button').first().click(); await pg.waitForFunction(() => { const v = document.querySelector('#vid'); return v.currentTime > .9 && !v.paused; }); await shot('video');
  await pg.waitForFunction(() => { const v = document.querySelector('#vid'); return v.paused && v.currentTime > 2.7 && v.currentTime < 3.6; });
  // 改字后回车：保存、跳到下一句并播放，播放器不重建
  await pg.evaluate(() => { document.querySelector('#vid').__same = 1; });
  await pg.locator('#vl-L0001').fill('由罗马皇帝钦点的犹地亚王大希律王统治期间。'); await pg.keyboard.press('Enter'); await see('已校对 1 句'); assert.equal(await pg.evaluate(() => document.activeElement.id), 'vl-L0002'); assert.equal(await pg.evaluate(() => document.querySelector('#vid').__same), 1);
  await pg.waitForFunction(() => document.querySelector('#vid').currentTime > 2.9);
  assert.ok(await pg.locator('#r-L0001').getByText('已校对', { exact: true }).count());
  // 正在改的字，别处刷新不会丢
  await pg.locator('#vl-L0003').fill('改到一半'); await pg.locator('#r-L0002').getByRole('button', { name: '校对好了' }).click(); await see('已校对 2 句'); assert.equal(await pg.locator('#vl-L0003').inputValue(), '改到一半');
  // 别人先改了同一句，不覆盖
  await pg.evaluate(() => { const k = [...window.__db.docs.keys()].find(x => /vsubs.*-000$/.test(x)), d = JSON.parse(window.__db.docs.get(k)); d.lines[2].t = '别人改的'; d.v++; window.__db.docs.set(k, JSON.stringify(d)); });
  await pg.locator('#vl-L0003').focus(); await pg.keyboard.press('Enter'); await see('刚被别人改过'); await pg.evaluate(() => { const k = [...window.__db.docs.keys()].find(x => /vsubs.*-000$/.test(x)); return window.__db.collection(k.slice(0, k.lastIndexOf('/'))).doc(k.split('/').pop()).set(JSON.parse(window.__db.docs.get(k))); }); await pg.locator('#vl-L0003').fill('第0句。'); await pg.keyboard.press('Enter'); await see('已校对 3 句');
  // AI 建议要人采用才改
  await pg.locator('#r-L0002').getByRole('button', { name: '取消已校对' }).click(); await see('已校对 2 句'); await B('让 AI 检查错字').click(); await B('开始检查').click(); await see('AI 提了 1 处建议'); assert.match(await pg.locator('#vl-L0002').inputValue(), /有选者/);
  await B('采用').click(); await pg.waitForFunction(() => /有选择/.test(document.querySelector('#vl-L0002').value)); await pg.locator('#r-L0002').getByRole('button', { name: '不上字幕' }).click(); await see('已校对 3 句'); assert.ok(await B('确认字幕稿').isDisabled());
  // 其余直接标好，再确认、导出
  await pg.evaluate(async () => { for (const [k, v] of [...window.__db.docs]) if (/vsubs/.test(k)) { const d = JSON.parse(v); d.lines.forEach(l => { l.ok = l.ok || { by: 'x', at: 1 }; }); d.v += 5; await window.__db.collection(k.slice(0, k.lastIndexOf('/'))).doc(k.split('/').pop()).set(d); } });
  await see('还剩 0 句'); await B('确认字幕稿').click(); await B('确认').click(); await see('请先确认已对照原声'); await B('确认字幕稿').click(); await pg.locator('#m-heard').check(); await B('确认').click(); await see('共 '); await see('导出字幕包'); assert.equal(await pg.locator('textarea[data-line]').count(), 0);
  await pg.getByText('预览断句').click(); assert.equal(await pg.locator('#vshape').inputValue(), 'tall'); await shot('export'); await B('导出字幕包').click(); await see('已导出'); await B('导出 SRT').click(); await see('解压后');
  const f = await pg.evaluate(() => window.__files.map(x => [x.filename, typeof x.data === 'string' ? x.data : x.data.length])); assert.equal(f[0][0], '录像 1_字幕包.json'); assert.equal(f[1][0], '录像 1.zip'); const p = JSON.parse(f[0][1]); assert.equal(p.media.mark, mark(clip)); assert.ok(p.cues.map(c => c[2]).join('').includes('大希律王') && !f[0][1].includes('onerror'));
  if (out) fs.writeFileSync(path.join(out, 'pack.json'), f[0][1]);
  await B('重新打开修改').click(); await pg.locator('#m-reason').fill('有错字'); await B('确定').click(); await see('字幕稿第 2 版 待校对');
  // 权限：只有“字幕校对”角色时不能确认用途和字幕稿；没有权限的看不到
  await pg.evaluate(async () => { const w = window.__db.collection('work/demo/members'); for (const m of Demo.MEMBERS) await w.doc(m.id).set({ ...m, v: 1, grants: m.id === 'd-ops' ? [{ role: 'proof', accounts: ['*'], from: null, to: null }] : m.id === 'd-rev' ? [] : m.grants }); });
  await pg.selectOption('#who', 'd-ops'); await see('字幕稿第 2 版'); assert.equal(await B('停用').count(), 0); assert.equal(await B('确认字幕稿').count(), 0); assert.ok(await pg.locator('textarea[data-line]').count()); await pg.selectOption('#who', 'd-rev'); await see('没有查看视频素材的权限'); assert.ok(!(await pg.locator('#player').isVisible())); await pg.selectOption('#who', 'd-all');
  for (const [w, s] of [[390, 'video-phone'], [720, 'video-pane']]) { await pg.setViewportSize({ width: w, height: 800 }); assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#main').scrollWidth <= document.querySelector('#main').clientWidth), s + ' 横向溢出'); await shot(s); }
  await B('收件箱').click(); assert.ok(!(await pg.locator('#player').isVisible())); await B('载入演示数据').click(); await B('视频').click(); await B('返回素材列表').click(); await see('虚构'); await B('打开').last().click(); await see('席');
  assert.equal((await db()).filter(([k]) => /videos/.test(k)).length, 2); assert.deepEqual(errs, []); console.log('视频页流程全部通过'); await br.close(); srv.close(); fs.rmSync(dir, { recursive: true });
})().catch(e => { console.error(e); process.exit(1); });
