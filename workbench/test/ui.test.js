// 用真浏览器走一遍网页。node workbench/test/ui.test.js [截图目录]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert/strict');
const app = path.join(__dirname, '../app'), out = process.argv[2];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const boot = `;(()=>{const db=Mock.makeDb();window.__db=db;const o=new URLSearchParams(location.search);
window.claude={use:async n=>({db,sample:(p)=>Mock.sample(p),user:{id:async()=>'u1',isOwner:async()=>!o.has('guest'),search:async()=>[{id:'u2',name:'小王'}]}})[n]||null}})();`;
(async () => {
  const srv = http.createServer((q, r) => {
    const f = decodeURIComponent(q.url.split('?')[0]); if (f === '/mock.js') { r.setHeader('content-type', 'text/javascript'); return r.end(fs.readFileSync(path.join(__dirname, 'mock.js')) + boot); }
    const p = path.join(app, f === '/' ? 'index.html' : f); if (!fs.existsSync(p)) { r.statusCode = 404; return r.end(); }
    r.setHeader('content-type', types[path.extname(p)] + ';charset=utf-8'); let b = fs.readFileSync(p); if (p.endsWith('index.html')) b = b.toString().replace('<script src="core.js">', '<script src="mock.js"></script><script src="core.js">'); r.end(b);
  }).listen(0); const url = `http://localhost:${srv.address().port}/`;
  const br = await chromium.launch(), pg = await br.newPage({ viewport: { width: 1280, height: 860 } }), errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type() === 'error' && !/favicon|404/.test(m.text()) && errs.push(m.text()));
  const B = n => pg.getByRole('button', { name: n, exact: true }), shot = async n => out && pg.screenshot({ path: path.join(out, n + '.png') }), see = t => pg.getByText(t).first().waitFor({ timeout: 5000 });
  pg.setDefaultTimeout(6000); process.on('exit', () => errs.length && console.error('页面错误', errs.slice(0, 5)));
  await pg.goto(url); await B('载入演示数据').click(); await see('显示 7 条'); await pg.getByRole('button', { name: /让 AI 处理 6 条/ }).click();
  await pg.locator('.c', { hasText: '这位是谁' }).click(); await see('主理人是示例主理人'); await see('自动检查没有发现问题'); await see('已解答 0/3');
  await pg.waitForFunction(() => !/排队中|正在/.test(document.querySelector('.list').textContent)); await shot('inbox');
  // 改稿：编辑中不丢字，编造的数字拦住批准，保存后是新版本
  const ta = pg.locator('textarea[data-draft]'), t0 = await ta.inputValue(); await ta.fill(t0 + '学费 88 元。'); await see('数字 88 没有依据'); assert.ok(await B('批准这一版').isDisabled());
  await B('放弃修改').click(); await ta.fill(t0 + '谢谢提问。'); await B('保存为新版本').click(); await pg.locator('.box.now', { hasText: '第 2 版' }).waitFor();
  await B('批准这一版').click(); await see('待核验'); await B('登记模拟发布').click(); await B('确定').click(); await B('核验').click(); await pg.getByLabel('确实在原评论下面').check(); await pg.getByLabel('平台上的文字与登记的一致').check(); await B('确认已发布').click(); await see('已解答 2/3');
  // 待办：认领后仍未结
  await pg.getByRole('button', { name: /^人工待办/ }).click(); await see('未分配'); await shot('todo'); const n = await B('认领').count(); await B('认领').first().click(); await see('我负责的'); assert.equal(await B('认领').count(), n - 1);
  await B('复盘').click(); await see('实质解答'); await shot('report'); await B('知识库').click(); await see('K05'); await see('已过期'); await shot('kb');
  // 换成只有演示甲权限的运营
  await pg.selectOption('#who', 'd-ops'); await see('内部资料，仅有权限的角色可见'); assert.equal(await pg.getByText('内部样本甲').count(), 0); await B('收件箱').click(); await see('共 6 条'); assert.equal(await pg.getByText('这一期谁讲的').count(), 0); assert.equal(await B('批准这一版').count(), 0);
  await pg.selectOption('#who', 'd-all');
  // 资料更新后，引用它的草稿失效
  await B('知识库').click(); const k4 = pg.locator('.box', { hasText: 'K04' }); await k4.getByRole('button', { name: '更新内容' }).click(); await pg.locator('#m-body').fill('深圳 S1 场，2030 年 4 月 10 日 14 时，演示教室。'); await B('提交确认').click(); await k4.getByRole('button', { name: '确认生效' }).click(); await see('1 条留言引用过这份资料');
  // 失败可重试，留言内容按文字显示
  await B('收件箱').click(); await B('录入留言').click(); await pg.locator('#m-texts').fill('讲得真好！<img src=x onerror=window.__x=1>\n想报名，电话 13800000000。'); await pg.locator('#m-work').fill('W2'); await pg.locator('#m-day').fill('2030-04-01'); await pg.getByLabel(/我看过原位置/).check(); await pg.evaluate(() => { window.__fail = 1; });
  await B('下一步').click(); await see('共 2 行'); await B('保存 2 条').click(); await pg.locator('.c', { hasText: '拟答失败' }).click(); await B('重试').click(); await pg.locator('.box.now').waitFor();
  assert.equal(await pg.evaluate(() => window.__x), undefined); assert.ok(!(await pg.evaluate(() => JSON.stringify([...window.__db.docs]))).includes('13800000000'));
  // AI 测试页能跑完并存结果
  await B('AI 测试').click(); await B('运行全部测试').click(); await see('最近一次'); await shot('aitest'); assert.ok(await pg.evaluate(() => JSON.parse(window.__db.docs.get('work/demo/aitests/latest')).rows.length === Demo.TESTS.length));
  // 改角色动作后权限立刻变化
  await B('设置').click(); await see('角色和动作'); await shot('config'); await B('审核').click(); await pg.locator('#m-a_review').uncheck(); await B('确定').click(); await pg.selectOption('#who', 'd-rev'); await B('收件箱').click(); await pg.locator('.c', { hasText: '推不出结论' }).click(); await see('推不出来'); assert.equal(await B('批准这一版').count(), 0); await pg.selectOption('#who', 'd-all');
  // 新建两个项目，数据互相分开
  const make = async (name, acc) => { await pg.selectOption('#env', '+'); await pg.locator('#m-name').fill(name); await pg.locator('#m-creator').fill('阿某'); await B('新建').click(); await see(name + '还没启用'); await B('启用这个项目').click(); await pg.locator('#m-name').fill('测试员'); await pg.locator('#m-acc').fill(acc); for (const i of ['d1', 'd2', 'd4', 'd5']) await pg.locator('#m-' + i).check(); await B('启用').click(); await see('还没有留言。点'); };
  await make('甲项目', '某账号'); await B('知识库').click(); await B('导入素材').click(); await pg.locator('#m-name').fill('文稿'); await pg.locator('#m-txt').fill('## 第一篇\n### 自由\n人有作为的空间，但这个空间是有限度的，所以要先弄清楚自由和选择分别指什么，再来讨论它。'); await pg.locator('#m-sure').check(); await B('导入').click(); await see('1 段');
  await B('收件箱').click(); await B('录入留言').click(); await pg.locator('#m-texts').fill('人有没有自由？'); await pg.locator('#m-work').fill('第 8 期'); await pg.getByLabel(/我看过原位置/).check(); await B('下一步').click(); await B('保存 1 条').click(); await pg.locator('.c').first().click(); await see('素材里谈过这个'); assert.ok(await pg.locator('.src', { hasText: 'S1-01' }).count()); await shot('live');
  await B('设置').click(); await pg.locator('section', { hasText: '项目信息' }).getByRole('button', { name: '修改' }).first().click(); await pg.locator('#m-l1').fill('客服'); await B('确定').click(); await see('要带“AI”'); await B('AI 测试').click(); await B('添加测试题').click(); await pg.locator('#m-text').fill('自由是什么？'); await B('确定').click(); await see('题1'); await B('运行全部测试').click(); await see('通过 1 条');
  await make('乙项目', '另一账号'); assert.equal(await pg.getByText('人有没有自由').count(), 0); assert.equal(await pg.locator('#env option').count(), 4);
  await pg.selectOption('#env', { label: '甲项目' }); await see('共 1 条'); await pg.locator('.c').first().click();
  for (const [w, s] of [[390, 'phone'], [720, 'pane']]) { await pg.setViewportSize({ width: w, height: 800 }); for (const v of ['收件箱', '知识库', 'AI 测试', '复盘', '设置']) { await B(v).click(); assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#main').scrollWidth <= innerWidth), v + w + ' 横向溢出'); } await B('收件箱').click(); await shot(s); if (w === 390) { await B('返回列表').click(); await shot('phone-list'); } }
  await pg.emulateMedia({ colorScheme: 'dark' }); await pg.setViewportSize({ width: 1280, height: 860 }); await shot('dark');
  const g = await br.newPage(); await g.goto(url + '?guest'); await g.getByText('演示项目').first().waitFor({ state: 'attached' }); assert.equal(await g.locator('#env option', { hasText: '新建' }).count(), 0);
  assert.deepEqual(errs, []); console.log('网页流程全部通过'); await br.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });
