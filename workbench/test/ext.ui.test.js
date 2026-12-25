// 用真浏览器装上扩展，连着工作台网页走一遍：练习页、几种模拟的评论页、几种回复框。node workbench/test/ext.ui.test.js [截图目录] [只跑哪种版式]
// 评论页是按常见版式仿写的，不是抖音的真实网页；AI 和数据库是假的。
const { chromium } = require('playwright'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const serve = require('./serve.js'), pages = require('./comment-pages.js'), { build, frameOf } = require('../tools/build-ext.js');
const WB = 'https://claude.ai/artifact/00000000-0000-4000-8000-0000000000a1', FRAME = frameOf(WB), COMMENTS = 'https://creator.douyin.com/creator-micro/interaction/comment', out = process.argv[2], kinds = Object.keys(pages).filter(k => !process.argv[3] || k === process.argv[3]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbx-')), ext = path.join(dir, 'ext'); build(WB, ext);
(async () => {
  const { srv, url } = serve(), errs = [];
  const cx = await chromium.launchPersistentContext(path.join(dir, 'user'), { channel: 'chromium', headless: true, viewport: { width: 1000, height: 860 }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] }); // 不访问任何真实网站
  cx.setDefaultTimeout(8000); process.on('exit', () => errs.length && console.error('页面错误', errs.slice(0, 5)));
  const html = (r, body) => r.fulfill({ contentType: 'text/html;charset=utf-8', body });
  await cx.route('https://claude.ai/**', r => html(r, `<title>工作台</title><link rel="icon" href="data:,"><style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts allow-same-origin allow-forms" src="${FRAME}/_f/v1/"></iframe>`));
  await cx.route(FRAME + '/**', async r => { const x = await fetch(url + new URL(r.request().url()).pathname.replace(/^\/_f\/v1\//, '')); r.fulfill({ status: x.status, contentType: x.headers.get('content-type') || '', body: Buffer.from(await x.arrayBuffer()) }); });
  let kind = 'nested'; await cx.route('https://creator.douyin.com/**', r => html(r, pages[kind]()));
  const watch = p => { p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && !/favicon|404/.test(m.text()) && errs.push(m.text())); return p; }; cx.on('page', watch);
  const id = (cx.serviceWorkers()[0] || await cx.waitForEvent('serviceworker')).url().split('/')[2];
  const pn = await cx.newPage(); await pn.setViewportSize({ width: 380, height: 860 }); await pn.goto(`chrome-extension://${id}/panel.html`);
  const B = n => pn.getByRole('button', typeof n === 'string' ? { name: n, exact: true } : { name: n }), shot = async (n, p = pn) => out && p.screenshot({ path: path.join(out, 'ext-' + n + '.png') });
  const see = (t, ms = 8000) => pn.getByText(t).first().waitFor({ timeout: ms }).catch(async () => { throw new Error(`没看到“${t}”，侧栏现在是：\n${await pn.locator('body').innerText()}`); });
  const until = (p, f) => p.waitForFunction(f, null, { polling: 100 }).catch(async () => { throw new Error('一直没等到：' + f + '\n' + await p.locator('body').innerText() + '\n标题：' + await pn.locator('#title').inputValue().catch(() => '')); }); // 后台标签页不刷新画面，要定时查
  const gone = async t => assert.equal(await pn.getByText(t).count(), 0, '不该看到“' + t + '”');

  // 先打开工作台，再打开练习页
  await see('先打开工作台'); await shot('1-start'); const wb = await cx.newPage(); await wb.goto(WB); const app = wb.frameLocator('iframe'), fr = () => wb.frames().find(f => f.url().startsWith(FRAME));
  await see('再打开抖音的评论页'); const [pr] = await Promise.all([cx.waitForEvent('page'), B('先用练习页试').click()]); await pr.waitForLoadState(); await see('作品标题'); await see('演示项目');
  const comments = async (pid = 'demo') => fr().evaluate(p => [...window.__db.docs].filter(([k]) => k.startsWith(`work/${p}/comments/`)).map(([, v]) => JSON.parse(v)).filter(c => c.v), pid);
  const pick = async (p, t) => { await p.bringToFront(); const l = p.getByText(t, { exact: true }).first(); await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(), y = r.y + r.height / 2; await p.mouse.move(r.x + 1, y); await p.mouse.down(); await p.mouse.move(r.x + r.width / 2, y); await p.mouse.move(r.x + r.width + 2, y); await p.mouse.up(); };
  const reply = async (p, t) => { await p.bringToFront(); await (p === pr ? p.locator('.text').getByText(t, { exact: true }).locator('xpath=following-sibling::div[1]').getByText('回复', { exact: true }) : p.locator(`[data-for="${t}"]`)).click(); };
  const box = p => p.locator('[contenteditable=true],textarea').first(), typed = async p => { const b = box(p); return (await b.evaluate(e => 'value' in e ? e.value : e.innerText)).replace(/\ufeff/g, '').replace(/^回复 @[^：]+：/, '').trim(); };

  // 点回复、核对、拟答、批准并填入，人点发送，自动登记
  await reply(pr, '深圳 S1 场在哪、几点开始？'); await see('读到的评论'); assert.equal(await pn.locator('#read').inputValue(), '深圳 S1 场在哪、几点开始？'); assert.ok(await B('让 AI 拟答').isDisabled());
  await pick(pr, '自由与选择'); await B('用页面上选中的文字').click(); await until(pn, () => document.querySelector('#title').value === '自由与选择'); await shot('2-read'); await B('让 AI 拟答').click(); await see('自动检查没有发现问题'); await shot('3-draft');
  const t1 = await pn.locator('#draft').inputValue(); assert.match(t1, /^【AI小助手】/); assert.equal((await comments()).length, 1); assert.equal(await typed(pr), '');
  await B('批准并填入').click(); await see('已填入回复框'); assert.equal(await typed(pr), t1); await shot('4-filled'); await shot('practice', pr); await pr.waitForTimeout(1500); assert.equal(await pr.getByText(t1).count(), 1, '没有点发送，不该出现在评论下面');
  let c = (await comments())[0]; assert.equal(c.drafts[0].state, '批准'); assert.equal(c.drafts[0].ext.status, '未执行'); assert.ok(c.hist.some(x => /填入平台的回复框/.test(x.what)));
  await pr.getByRole('button', { name: '发送' }).click(); await see('登记为已发出'); await see('今天已回复 1 条'); c = (await comments())[0]; assert.equal(c.drafts[0].ext.status, '已核验'); assert.equal(c.drafts[0].ext.posted, t1); await shot('5-sent');

  // 楼中楼带上文；改稿会重新检查，有问题不能批准；在回复框里又改了几个字，按实际发出的登记
  await reply(pr, '那这个空间到底有多大？'); await see('上文：'); await see('人总有做不到的事'); await B('让 AI 拟答').click(); await see('批准并填入'); assert.equal((await comments()).find(x => /空间/.test(x.text)).above, '自由难道不是想做什么就做什么吗？\n我觉得不是，人总有做不到的事。');
  const t2 = await pn.locator('#draft').inputValue(); await pn.locator('#draft').fill(t2 + '共 88 次。'); await see('数字 88 没有依据'); assert.ok(await B('批准并填入').isDisabled()); await pn.locator('#draft').fill(t2 + '欢迎再聊。'); await until(pn, () => !document.querySelector('[data-a=fill]').disabled && !/88/.test(document.querySelector('#chk').textContent));
  await B('批准并填入').click(); await see('已填入回复框'); assert.equal(await typed(pr), t2 + '欢迎再聊。'); await box(pr).focus(); await pr.keyboard.press('End'); await pr.keyboard.type('谢谢'); await pr.getByRole('button', { name: '发送' }).click(); await see('今天已回复 2 条');
  c = (await comments()).find(x => /空间/.test(x.text)); assert.equal(c.drafts[1].ext.posted, t2 + '欢迎再聊。谢谢'); assert.ok(c.drafts[1].ext.diff);

  // 打开“直接拟答”；要真人的不拟答；同一条再点一次，翻到原来那张，也可以另算一条
  await reply(pr, '别让机器人答，我要找真人退款。'); await pn.locator('#auto').check(); await B('让 AI 拟答').click(); await see('这条要真人处理'); await see('要求真人'); await shot('6-human');
  await reply(pr, '这个例子推不出你的结论吧。'); await see('说的是哪一处'); await reply(pr, '深圳 S1 场在哪、几点开始？'); await see('已经有同样文字的评论'); assert.equal((await comments()).length, 4); await B('另算一条').click(); await see('批准并填入'); assert.equal((await comments()).length, 5);
  // 读错了可以删掉；不回复；AI 出错可以重试或自己写
  await B('读错了，删掉这条').click(); await see('已从工作台删除'); assert.equal((await comments()).length, 4);
  await fr().evaluate(() => { window.__fail = 1; }); await reply(pr, 'S1 还是 99 元吗？'); await see('没写成'); await B('自己写').click(); await pn.locator('#own').fill('费用还没有公布。'); await B('保存').click(); await see('批准并填入'); assert.equal(await pn.locator('#draft').inputValue(), '【AI小助手】费用还没有公布。'); await B('不回复').click(); await see('在评论页决定不回复');
  // 回复框没打开时不乱填，提示再点一次
  await reply(pr, '这一期是谁讲的？讲得真清楚。'); await see('批准并填入'); await pr.getByRole('button', { name: '取消' }).click(); await B('批准并填入').click(); await see('没找到这条评论的回复框'); await reply(pr, '这一期是谁讲的？讲得真清楚。'); await B('填入回复框').click(); await see('已填入回复框'); await pr.getByRole('button', { name: '取消' }).click();
  await B('改一下').click(); await see('批准并填入'); await shot('7-list');

  // 只有录入权限的人不能批准，只能送审
  await app.locator('#who').selectOption('d-ops'); await see('你没有审核权限'); assert.equal(await B('批准并填入').count(), 0); await pn.locator('#draft').fill('【AI小助手】主理人是示例主理人。'); await B('保存，送去审核').click(); await see('等审核的人'); await app.locator('#who').selectOption('d-all'); await see('批准并填入');
  // 关掉侧栏后，评论页不再监听
  await pr.evaluate(() => { window.__off = []; const f = document.removeEventListener; document.removeEventListener = function (t, ...a) { window.__off.push(t); return f.call(this, t, ...a); }; }); await pn.goto('about:blank'); await until(pr, () => window.__off.includes('click') && window.__off.includes('focusin')); await pn.goto(`chrome-extension://${id}/panel.html`); await pr.bringToFront(); await see('最近的评论');

  // 真实评论页只配正式项目，第一次用要先确认账号注册人同意
  await fr().evaluate(async () => { const g = Core.ROLES.map(r => ({ role: r.key, accounts: ['*'], from: null, to: null })), w = (p, d) => window.__db.collection(p.slice(0, p.lastIndexOf('/'))).doc(p.split('/').pop()).set({ v: 1, ...d }); await w('members/p1/list/u1', { id: 'u1', name: '测试员', grants: g }); await w('projects/p1', { id: 'p1', name: '甲项目', creator: '阿某', active: true, accounts: ['抖音/小号', '视频号/别的'], paused: [] }); });
  const dy = await cx.newPage(); await dy.goto(COMMENTS); await dy.bringToFront(); await see('真实评论要放进正式项目'); await shot('8-switch'); await B('切换到“甲项目”').click(); await see('第一次在这个账号上使用'); await shot('9-consent'); await B('账号注册人知道并同意').click(); await see('点某条评论的“回复”'); assert.equal(await app.locator('.envline.live').count(), 1);
  assert.ok(await fr().evaluate(() => JSON.parse(window.__db.docs.get('work/p1/settings/ext')).ok[0].acc === '抖音/小号'));
  await pick(dy, '第八期 自由与选择'); await B('用页面上选中的文字').click(); await until(pn, () => document.querySelector('#title').value === '第八期 自由与选择');
  const all = () => dy.evaluate(() => window.__sent);
  for (kind of kinds) {
    await dy.goto(COMMENTS + '?' + kind); await until(dy, () => window.__ready); await dy.waitForTimeout(1000); await see('作品标题'); // 网页刷新后侧栏会自己重新连上
    const who = kind + '：'; // 每种版式都走：主评论、楼中楼、别人写过字的回复框、填错位置的防护
    await reply(dy, who + '人有没有自由？'); await see('批准并填入'); await B('批准并填入').click(); await see('已填入回复框'); const a = await pn.locator('.reply').innerText();
    assert.equal(await typed(dy), a, kind); assert.deepEqual(await all(), []); await dy.locator('[data-send]').click(); await see('登记为已发出'); assert.deepEqual(await all(), [[who + '人有没有自由？', a]], kind); await until(pn, () => !document.querySelector('#say').textContent, null, { timeout: 12000, polling: 100 });
    await reply(dy, who + '那这个空间有多大？'); await see('上文：'); await see('批准并填入'); await dy.bringToFront(); await box(dy).click(); await dy.keyboard.type('我自己写的'); await B('批准并填入').click(); await see('回复框里已经有字'); assert.equal(await typed(dy), '我自己写的'); await B('换成这一版').click(); await see('已填入回复框'); const b = await pn.locator('.reply').innerText(); assert.equal(await typed(dy), b, kind + ' 替换');
    // 打开的是另一条的回复框，回头填这一条：不能填进去。中间的和最后一条都试
    const other = async t => { await pn.locator('.list button', { hasText: who + t }).first().click(); await B(/^(批准并填入|填入回复框)$/).click(); await see('没找到这条评论的回复框'); assert.equal(await typed(dy), '', kind + ' 填错了位置'); };
    await reply(dy, who + '讲得真好'); await see('批准并填入'); await other('那这个空间有多大？'); await reply(dy, who + '没有吧'); await see('上文：'); await see('批准并填入'); await other('讲得真好'); assert.equal((await all()).length, 1);
    // 读不出文字的那条：人选中文字再拟答，仍能填对位置，发出后也能登记
    await reply(dy, who + '认不出的'); await see(kind === 'bottom' ? '没认出评论文字' : '不确定读到的是不是评论'); await dy.waitForTimeout(200); await pick(dy, who + '认不出的'); await B(/^(用|改用)选中的文字$/).first().click(); await until(pn, () => /认不出的$/.test((document.querySelector('#read') || {}).value)); await B('让 AI 拟答').click(); await see('批准并填入'); await B('批准并填入').click(); await see('发出后这里会自动登记');
    const o = await pn.locator('.reply').innerText(); assert.equal(await typed(dy), o); await dy.locator('[data-send]').click(); await see('登记为已发出'); assert.deepEqual((await all())[1], [who + '认不出的', o], kind);
    // 前面有一条填过同样的文字但没发，不能跟着登记
    await dy.waitForTimeout(2500); assert.equal(o, b); assert.equal((await comments('p1')).find(x => x.text === who + '那这个空间有多大？').drafts.some(d => d.ext.status !== '未执行'), false, kind + ' 没发的也登记了');
  }
  // 工作台关掉后，侧栏会说明；重新打开后接着用
  await wb.close(); await see('先打开工作台'); assert.deepEqual(errs, []); console.log('扩展流程全部通过，版式：' + kinds.join('、')); await cx.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
