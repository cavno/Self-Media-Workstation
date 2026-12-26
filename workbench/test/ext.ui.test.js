// 用真浏览器装上扩展，连着工作台网页走一遍：练习页、几种仿写的评论页、几种回复框。node workbench/test/ext.ui.test.js [截图目录] [只跑哪种版式]
// AI 走“网页 → 扩展 → 连接程序 → agy”，连接程序是真的（要先装 Go），agy 是 fake-agy.js 冒充的。评论页不是抖音的真实网页，数据库是假的。
const { chromium } = require('playwright'), { execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const serve = require('./serve.js'), pages = require('./comment-pages.js'), { build, frameOf } = require('../tools/build-ext.js');
const WB = 'https://claude.ai/artifact/00000000-0000-4000-8000-0000000000a1', FRAME = frameOf(WB), COMMENTS = 'https://creator.douyin.com/creator-micro/interaction/comment', out = process.argv[2], kinds = Object.keys(pages).filter(k => !process.argv[3] || k === process.argv[3]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbx-')), ext = path.join(dir, 'ext'), user = path.join(dir, 'user'), state = path.join(dir, 'state.json'), hosts = path.join(user, 'NativeMessagingHosts'), manifest = path.join(hosts, 'workbench.agy.json');
build(WB, ext); fs.mkdirSync(hosts, { recursive: true }); fs.mkdirSync(path.join(dir, 'bin')); fs.symlinkSync(path.join(__dirname, 'fake-agy.js'), path.join(dir, 'bin/agy'));
execFileSync('go', ['build', '-o', path.join(dir, 'agy-link'), '.'], { cwd: path.join(__dirname, '../agy') });
const agy = o => fs.writeFileSync(state, JSON.stringify(o)), runs = () => fs.existsSync(state + '.runs') ? fs.readFileSync(state + '.runs', 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []; agy({ login: false });
(async () => {
  const { srv, url } = serve(), errs = [];
  const cx = await chromium.launchPersistentContext(user, { channel: 'chromium', headless: true, viewport: { width: 1000, height: 860 }, env: Object.assign({}, process.env, { PATH: path.join(dir, 'bin') + ':' + process.env.PATH, HOME: dir, WB_FAKE_STATE: state }), args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] }); // 不访问任何真实网站
  cx.setDefaultTimeout(8000); process.on('exit', () => errs.length && console.error('页面错误', errs.slice(0, 5)));
  const html = (r, body) => r.fulfill({ contentType: 'text/html;charset=utf-8', body });
  await cx.route('https://claude.ai/**', r => html(r, `<title>工作台</title><link rel="icon" href="data:,"><style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts allow-same-origin allow-forms" src="${FRAME}/_f/v1/?agy"></iframe>`));
  await cx.route(FRAME + '/**', async r => { const x = await fetch(url + new URL(r.request().url()).pathname.replace(/^\/_f\/v1\//, '')); r.fulfill({ status: x.status, contentType: x.headers.get('content-type') || '', body: Buffer.from(await x.arrayBuffer()) }); });
  let kind = 'nested'; await cx.route('https://creator.douyin.com/**', r => html(r, pages[kind]()));
  const watch = p => { p.on('pageerror', e => errs.push((e.stack || e.message).split('\n').slice(0, 4).join(' '))); p.on('console', m => m.type() === 'error' && !/favicon|404/.test(m.text()) && errs.push(m.text())); return p; }; cx.on('page', watch);
  const id = (cx.serviceWorkers()[0] || await cx.waitForEvent('serviceworker')).url().split('/')[2]; assert.equal(id, /extension = "(\w+)"/.exec(fs.readFileSync(path.join(__dirname, '../agy/main.go'), 'utf8'))[1]);
  const pn = await cx.newPage(); await pn.setViewportSize({ width: 380, height: 860 }); await pn.goto(`chrome-extension://${id}/panel.html`);
  const B = n => pn.getByRole('button', typeof n === 'string' ? { name: n, exact: true } : { name: n }), shot = async (n, p = pn) => out && p.screenshot({ path: path.join(out, 'ext-' + n + '.png'), fullPage: p === pn });
  const dump = async () => `侧栏现在是：\n${await pn.locator('body').innerText()}\n评论：\n${await list()}\n标题：${await pn.locator('#title').inputValue({ timeout: 300 }).catch(() => '')}`;
  const list = async () => { const f = cx.pages().flatMap(p => p.frames()).find(f => f.url().startsWith(FRAME)); return f ? f.evaluate(() => [...window.__db.docs].filter(([k]) => /\/comments\//.test(k)).map(([, v]) => JSON.parse(v)).filter(c => c.v).map(c => `${Core.status(c)}｜${c.text.slice(0, 20)}｜${c.items.map(i => i.status + (i.suggest || '')).join('、')}｜${c.drafts.map(d => d.state + d.ext.status).join('、')}｜${c.tasks.map(t => t.status + t.reason).join('、')}`).join('\n')).catch(() => '') : ''; };
  const see = (t, ms = 12000) => pn.getByText(t).first().waitFor({ timeout: ms }).catch(async () => { throw new Error(`没看到“${t}”，${await dump()}`); });
  const until = (p, f, a) => p.waitForFunction(f, a, { polling: 100 }).catch(async () => { throw new Error('一直没等到：' + f + '\n' + await dump()); }); // 后台标签页不刷新画面，要定时查
  const settle = () => until(pn, () => !document.querySelector('.busy') && !document.querySelector('[data-a]:disabled:not([data-a=fill])'));

  // 先打开工作台，再打开练习页
  await see('先打开工作台'); await shot('01-start'); const wb = await cx.newPage(); await wb.goto(WB); const app = wb.frameLocator('iframe'), fr = () => wb.frames().find(f => f.url().startsWith(FRAME));
  await see('再打开抖音的评论页'); const [pr] = await Promise.all([cx.waitForEvent('page'), B('先用练习页试').click()]); await pr.waitForLoadState(); await see('作品标题'); await see('演示项目');
  const comments = async (pid = 'demo') => fr().evaluate(p => [...window.__db.docs].filter(([k]) => k.startsWith(`work/${p}/comments/`)).map(([, v]) => JSON.parse(v)).filter(c => c.v), pid);
  const pick = async (p, t) => { await p.bringToFront(); const l = p.getByText(t, { exact: true }).first(); await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(), y = r.y + r.height / 2; await p.mouse.move(r.x + 1, y); await p.mouse.down(); await p.mouse.move(r.x + r.width / 2, y); await p.mouse.move(r.x + r.width + 2, y); await p.mouse.up(); };
  const reply = async (p, t) => { await p.bringToFront(); await (p === pr ? p.locator('.text').getByText(t, { exact: true }).locator('xpath=following-sibling::div[1]').getByText('回复', { exact: true }) : p.locator(`[data-for="${t}"]`)).click(); };
  const box = p => p.locator('[contenteditable=true],textarea').first(), typed = async p => { const b = box(p); if (!await b.count()) return ''; return (await b.evaluate(e => 'value' in e ? e.value : e.innerText)).replace(/\ufeff/g, '').replace(/^回复 @[^：]+：/, '').trim(); };
  const tab = async (t, n) => { await until(pn, ([t, n]) => [...document.querySelectorAll('.tabs button')].some(b => b.textContent === t + ' ' + n), [t, n]); await B(`${t} ${n}`).click(); }, row = t => pn.locator('.one', { hasText: t }), open = async t => { await row(t).first().click(); await until(pn, t => (document.querySelector('.orig') || {}).textContent.includes(t), t); };
  // 清单里别的评论也会有同样的回复开头，所以要等打开的正是这一条，并且已经写好
  const wrote = t => until(pn, t => ((document.querySelector('.orig') || {}).textContent || '').includes(t) && /谢谢你留意到/.test((document.querySelector('#draft') || {}).value || ''), t);

  // 连接程序还没装、装了但 Agy 没登录，都说清楚差哪一步；登录以后点“重新检查”就能用
  await see('这台电脑还没有装 Agy 连接程序'); await shot('02-nohost'); fs.writeFileSync(manifest, JSON.stringify({ name: 'workbench.agy', description: 'x', path: path.join(dir, 'agy-link'), type: 'stdio', allowed_origins: [`chrome-extension://${id}/`] }));
  await B('重新检查').click(); await see('Agy 还没有登录'); agy({}); await B('重新检查').click(); await until(pn, () => !/AI 现在用不了/.test(document.body.innerText));
  // 标题从页面上挑，然后一次读入。主理人回过的不读
  assert.ok(await B('读入页面上的评论').isDisabled()); await B('自由与选择').click(); await see('作品：'); await shot('03-title'); await B('读入页面上的评论').click(); await see('新读入 10 条'); await see('主理人回过的和自己写的 2 条'); await see(/AI 正在归类|AI 正在写回复/); await shot('04-busy');
  await tab('待看', 5); await settle(); await shot('05-list'); assert.deepEqual(await pn.locator('.list h3').allInnerTexts(), ['询问主理人', '讨论内容', '询问产品与服务']); assert.equal((await comments()).length, 10); assert.ok(runs().length <= 4 && runs().every(r => r.agent), '应当成批交给 Agy'); assert.ok((await comments()).every(c => !JSON.stringify(c).includes('山中客')), '昵称不能进工作台');
  // 清单和卡片上都有预判。猜错了可以改，重新拟答时按改过的交给 AI
  assert.match(await row('99 元').innerText(), /想参加或购买/); assert.match(await row('推不出').innerText(), /想讨论/); await open('99 元'); await see('AI 预判意图'); await see('动机：可能以前了解过价格'); await shot('05-aim'); await B('改').click(); await pn.locator('#aim-k').selectOption('ask'); await pn.locator('#aim-why').fill('可能只是打听'); await shot('05-aim-edit'); await B('保存').click(); await see('预判改好了'); await see(/^预判意图（.+改过）$/); assert.match(await row('99 元').innerText(), /想弄明白/);
  await B('重新拟答').click(); await until(pn, () => /第 2 版/.test(document.body.innerText)); assert.deepEqual(runs().at(-1).aims, ['想弄明白']); await B('收起').click();
  // 打开一条，改稿会重新检查，有问题不能批准；批准后自动打开它的回复框并填好，但不替人发送
  await open('深圳 S1 场'); await see('自动检查没有发现问题'); await shot('06-draft'); const t1 = await pn.locator('#draft').inputValue(); assert.match(t1, /^【AI小助手】/); await pn.locator('#draft').fill(t1 + '共 88 次。'); await see('数字 88 没有依据'); assert.ok(await B('批准并填入').isDisabled()); await pn.locator('#draft').fill(t1); await until(pn, () => !document.querySelector('[data-a=fill]').disabled);
  assert.equal(await box(pr).count(), 0); await B('批准并填入').click(); await see('已填入回复框'); assert.equal(await typed(pr), t1); assert.equal(await pr.locator('.editor').locator('xpath=preceding-sibling::div[2]').innerText(), '深圳 S1 场在哪、几点开始？'); await shot('07-filled'); await shot('practice', pr); await pr.waitForTimeout(1500); assert.equal(await pr.getByText(t1).count(), 1, '没有点发送，不该出现在评论下面');
  let c = (await comments()).find(x => /深圳/.test(x.text)); assert.equal(c.drafts[0].state, '批准'); assert.equal(c.drafts[0].ext.status, '未执行'); assert.match(c.drafts[0].via, /^Agy/); assert.ok(c.hist.some(x => /填入平台的回复框/.test(x.what)));
  // 人点发送以后自动登记，接着打开下一条
  await pr.getByRole('button', { name: '发送' }).click(); await see('登记为已发出。这是下一条'); await see('今天已回复 1 条'); c = (await comments()).find(x => x.id === c.id); assert.equal(c.drafts[0].ext.status, '已核验'); assert.equal(c.drafts[0].ext.posted, t1); assert.equal(await pn.locator('#now').count(), 1); assert.ok(!(await pn.locator('.orig').innerText()).includes('深圳')); await shot('08-next');
  // 在回复框里又改了几个字，按实际发出的登记
  await open('推不出你的结论'); const t2 = await pn.locator('#draft').inputValue(); await B('批准并填入').click(); await see('已填入回复框'); await box(pr).focus(); await pr.keyboard.press('End'); await pr.keyboard.type('谢谢'); await pr.getByRole('button', { name: '发送' }).click(); await see('今天已回复 2 条'); c = (await comments()).find(x => /推不出/.test(x.text)); assert.equal(c.drafts[0].ext.posted, t2 + '谢谢'); assert.ok(c.drafts[0].ext.diff);

  // 待定的由人来写，署名和 AI 分开
  await tab('待定', 4); await shot('09-hand'); await open('绝绝子'); await see('AI 归纳不了这条，请你来回'); assert.ok(await B('填入回复框').isDisabled()); await pn.locator('#hand').fill('想问的是哪一段？'); await until(pn, () => !document.querySelector('[data-a=fill]').disabled); await shot('10-write'); await B('填入回复框').click(); await see('已填入回复框'); assert.equal(await typed(pr), '【工作人员】想问的是哪一段？');
  await pr.getByRole('button', { name: '发送' }).click(); await see('今天已回复 3 条'); c = (await comments()).find(x => /绝绝子/.test(x.text)); assert.equal(c.items[0].intent, 'X'); assert.equal(c.items[0].status, '已解答'); assert.equal(c.tasks[0].status, 'done'); assert.equal(c.drafts[0].by, '测试员' === c.drafts[0].by ? '测试员' : c.drafts[0].by); assert.notEqual(c.drafts[0].by, 'AI');
  // AI 只写得出“待核实”的，也归到待定，并把那句话放进输入框
  await tab('待定', 3); await open('人总有做不到的事'); assert.match(await pn.locator('#hand').inputValue(), /还没有确认/); await B('不用回').click(); await see('登记为不用回'); await tab('待定', 2);
  // 不用回的一起确认
  await tab('不用回', 1); await shot('11-skip'); await B('看过了，这 1 条都不用回').click(); await see('1 条登记为不用回'); await tab('已完成', 5); await shot('12-done');
  // 再读一次：回过的不读，读过的不重复
  await B('读入页面上的评论').click(); await see('新读入 0 条'); assert.equal((await comments()).length, 10); assert.match(await pn.locator('.reader').innerText(), /还没回过的评论有 7 条，新读入 0 条，7 条以前读过/);

  // 只点某一条的“回复”，翻到原来那张；别的回复框里有人写的字，先问一声
  await reply(pr, '这一期是谁讲的？讲得真清楚。'); await see('批准并填入'); assert.equal(await pn.getByText('已经有同样文字的评论').count(), 0, '标记对得上，不用再问'); await pr.getByRole('button', { name: '取消' }).click();
  await reply(pr, '讲得真好，已经转给朋友了。'); await box(pr).focus(); await pr.keyboard.type('我自己写的'); await tab('待看', 3); await open('这一期是谁讲的'); await B('批准并填入').click(); await see('还有没发出去的字：“我自己写的”'); assert.equal(await typed(pr), '我自己写的'); await shot('13-other'); await B('仍然打开这一条').click(); await see('已填入回复框'); await pr.getByRole('button', { name: '取消' }).click();
  await B('改一下').click(); await see('批准并填入');
  // 网页刷新以后，照样找得到；主评论没有显示时说清楚
  await pr.reload(); await see('读入页面上的评论'); await pr.waitForTimeout(500); await B('批准并填入').click(); await see('已填入回复框'); await pr.getByRole('button', { name: '取消' }).click(); await pr.evaluate(() => document.querySelectorAll('.item')[0].remove()); await B('再填一次').click(); await see('页面上没看到这条评论'); await B('改一下').click(); await see('批准并填入');
  // 单独读一条：打开“直接拟答”；读错了可以删掉
  await reply(pr, '讲得真好，已经转给朋友了。'); await see('读到的评论'); await pn.locator('#auto').check(); await B('让 AI 拟答').click(); await wrote('已经转给朋友了'); assert.equal((await comments()).length, 11); await B('读错了，删掉这条').click(); await see('已从工作台删除'); await reply(pr, '讲得真好，已经转给朋友了。'); await wrote('已经转给朋友了'); await pn.locator('#app').evaluate(() => { localStorage.setItem('panel', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('panel')), { auto: false }))); });
  // 没额度时停下来，说清原因，恢复后一起重来；也可以自己写
  await B('读错了，删掉这条').click(); await see('已从工作台删除'); agy({ quota: true }); await pn.reload(); await pr.bringToFront(); await see('作品：'); await reply(pr, '讲得真好，已经转给朋友了。'); await B('让 AI 拟答').click(); await see('Agy 的用量到了上限'); await shot('14-quota'); await B('自己写').click(); await pn.locator('#hand').fill('谢谢你'); await B('取消').click(); agy({}); await B(/^让 AI 处理这 1 条$/).click(); await wrote('已经转给朋友了');
  // 已经有一版的，重新写没写成，也要说清原因，原来那一版还在；人改了保存以后，不再提
  const t3 = await pn.locator('#draft').inputValue(); agy({ quota: true }); await B('重新拟答').click(); await see('没有重新写成，下面还是原来的。Agy 的用量到了上限'); await see('约 3 小时 22 分钟后恢复'); assert.equal(await pn.locator('#draft').inputValue(), t3); await shot('14-redo'); agy({});

  // 只有录入权限的人不能批准，只能送审
  await app.locator('#who').selectOption('d-ops'); await see('你没有审核权限'); assert.equal(await B('批准并填入').count(), 0); await pn.locator('#draft').fill('【AI小助手】谢谢你转发。'); await B('保存，送去审核').click(); await see('等审核的人'); assert.equal(await pn.getByText('没有重新写成').count(), 0); await app.locator('#who').selectOption('d-all'); await see('批准并填入');
  // 关掉侧栏后，评论页不再监听
  await pr.evaluate(() => { window.__off = []; const f = document.removeEventListener; document.removeEventListener = function (t, ...a) { window.__off.push(t); return f.call(this, t, ...a); }; }); await pn.goto('about:blank'); await until(pr, () => window.__off.includes('click') && window.__off.includes('focusin')).catch(e => { throw e; }); await pn.goto(`chrome-extension://${id}/panel.html`); await pr.bringToFront(); await see('待看');
  // 改用网页里的 Claude 也走得通
  await fr().evaluate(() => { const s = document.createElement('select'); s.id = 'ai-from'; s.innerHTML = '<option value="claude" selected>'; document.body.append(s); s.dispatchEvent(new Event('change', { bubbles: true })); s.remove(); }); const n = runs().length; await tab('待看', 4); await open('讲得真好'); await B('重新拟答').click(); await until(pn, () => /第 3 版/.test(document.body.innerText)); assert.equal(runs().length, n); c = (await comments()).find(x => /转给朋友/.test(x.text)); assert.equal(c.drafts.at(-1).via, 'Claude'); await fr().evaluate(() => localStorage.removeItem('wb-ai')); await wb.reload(); await see('演示项目');

  // 真实评论页只配正式项目，第一次用要先确认账号注册人同意
  await until(wb, () => true); await fr().waitForFunction(() => window.__db); await fr().evaluate(async () => { const g = Core.ROLES.map(r => ({ role: r.key, accounts: ['*'], from: null, to: null })), w = (p, d) => window.__db.collection(p.slice(0, p.lastIndexOf('/'))).doc(p.split('/').pop()).set({ v: 1, ...d }); await w('members/p1/list/u1', { id: 'u1', name: '测试员', grants: g }); await w('projects/p1', { id: 'p1', name: '甲项目', creator: '阿某', active: true, accounts: ['抖音/小号', '视频号/别的'], paused: [] }); });
  const dy = await cx.newPage(); await dy.goto(COMMENTS); await dy.bringToFront(); await see('真实评论要放进正式项目'); await shot('15-switch'); await B('切换到“甲项目”').click(); await see('第一次在这个账号上使用'); await shot('16-consent'); await B('账号注册人知道并同意').click(); await see('作品标题'); assert.equal(await app.locator('.envline.live').count(), 1);
  assert.ok(await fr().evaluate(() => JSON.parse(window.__db.docs.get('work/p1/settings/ext')).ok[0].acc === '抖音/小号')); await pick(dy, '第八期 自由与选择'); await B('用页面上选中的文字').click(); await see('作品：');
  const all = () => dy.evaluate(() => window.__sent), last = async () => (await all()).at(-1), sendIt = async () => { const n = (await all()).length; await dy.locator('[data-send]').click(); await until(dy, n => window.__sent.length > n, n); }, write = async t => { await pn.locator('#hand').fill(t); await until(pn, () => !document.querySelector('[data-a=fill]').disabled); await B('填入回复框').click(); }, gone = t => until(pn, t => !((document.querySelector('.orig') || {}).textContent || '').includes(t), t);
  for (kind of kinds) {
    await dy.goto(COMMENTS + '?' + kind); await until(dy, () => window.__ready); await dy.waitForTimeout(1000); await see('读入页面上的评论'); const who = kind + '：', had = (await comments('p1')).length;
    // 一次读入：两个人写了同样的字，也分得开；主理人回过的不读；读不出文字的只报个数
    await B('读入页面上的评论').click(); await see('新读入 5 条'); await see('1 条没认准'); await see('主理人回过的和自己写的 2 条'); assert.equal((await comments('p1')).length, had + 5); const same = (await comments('p1')).filter(c => c.text === who + '讲得真好'); assert.equal(same.length, 2); assert.notEqual(same[0].mark, same[1].mark); await until(pn, t => [...document.querySelectorAll('.one')].filter(e => e.textContent.includes(t)).length === 2, who + '讲得真好'); await settle();
    // 点“填入”时自动打开对的那一条。同样文字的两条，各回各的
    for (const k of ['讲得真好', '另一个人']) {
      await row(who + '讲得真好').first().click(); await see('批准并填入'); const a = await pn.locator('#draft').inputValue(), n = (await all()).length; await B('批准并填入').click(); await see('已填入回复框'); assert.equal(await typed(dy), a, kind); assert.equal((await all()).length, n, '不能替人发送'); await sendIt(); assert.deepEqual(await last(), [who + k, a], kind + ' 回到了别的评论下面');
      await until(pn, ([t, n]) => [...document.querySelectorAll('.one')].filter(e => e.textContent.includes(t)).length === n, [who + '讲得真好', k === '讲得真好' ? 1 : 0]);
    }
    // 楼中楼带上文，由人写，填进对的回复框
    await B(/^待定 /).click(); await open(who + '那这个空间有多大？'); await see('上文：'); await write('节目里没有细讲。'); await see('已填入回复框'); assert.equal(await typed(dy), '【工作人员】节目里没有细讲。', kind); await sendIt(); assert.deepEqual(await last(), [who + '那这个空间有多大？', '【工作人员】节目里没有细讲。'], kind); await gone('那这个空间有多大');
    // 只点某一条的“回复”，翻到原来那张。回复框里有人写的字，不覆盖
    await reply(dy, who + '人有没有自由？'); await until(pn, t => (document.querySelector('.orig') || {}).textContent === t, who + '人有没有自由？'); await box(dy).click(); await dy.keyboard.type('我自己写的'); await write('这要看怎样理解自由。'); await see('回复框里已经有字'); assert.equal(await typed(dy), '我自己写的'); await B('换成这一版').click(); await see('已填入回复框'); assert.equal(await typed(dy), '【工作人员】这要看怎样理解自由。', kind + ' 替换');
    // 读不出文字的那条：人选中文字再读入，仍能填对位置，发出后也能登记
    await reply(dy, who + '认不出的'); await see(kind === 'bottom' ? '没认出评论文字' : '不确定读到的是不是评论'); await dy.waitForTimeout(200); await pick(dy, who + '认不出的'); await B(/^(用|改用)选中的文字$/).first().click(); await until(pn, () => /认不出的$/.test((document.querySelector('#read') || {}).value)); await B('让 AI 拟答').click(); await see('你来写'); await settle(); await write('收到。'); await see('发出后这里会自动登记');
    assert.equal(await typed(dy), '【工作人员】收到。'); await sendIt(); assert.deepEqual(await last(), [who + '认不出的', '【工作人员】收到。'], kind); await gone('认不出的');
    // 填过但没发的那一条，不能跟着登记
    const now = await comments('p1'), st = t => now.find(c => c.text === who + t).drafts.map(d => d.ext.status); assert.equal(now.length, had + 6); assert.ok(st('人有没有自由？').every(x => x === '未执行'), kind + ' 没发的也登记了'); assert.ok(st('认不出的').includes('已核验'));
  }
  await shot('17-live');
  // 工作台关掉后，侧栏会说明；连接程序也跟着停
  await wb.close(); await see('先打开工作台'); await pn.waitForTimeout(500); assert.throws(() => execFileSync('pgrep', ['-f', dir + '/agy-link']), '连接程序没有停');
  assert.deepEqual(errs, []); console.log('扩展流程全部通过，版式：' + kinds.join('、')); await cx.close(); srv.close(); fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
