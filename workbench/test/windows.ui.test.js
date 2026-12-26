// 只在 Windows 测试机上跑：用解压好的安装包装上连接程序，用官方的 agy，在浏览器里从“读入”走到“发送”。node workbench/test/windows.ui.test.js <解压出来的文件夹> [截图目录]
// 安装包要用下面这个工作台链接来打
// 除了模型换成本机的假服务、评论页是练习页，别的都是真的。不登录，也不访问谷歌和抖音。
const { chromium } = require('playwright'), { execFileSync } = require('child_process'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const Mock = require('./mock.js'), serve = require('./serve.js'), { frameOf } = require('../tools/build-ext.js');
const WB = 'https://claude.ai/artifact/00000000-0000-4000-8000-0000000000a1', FRAME = frameOf(WB), out = process.argv[3], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbw-'));
const setup = path.join(process.argv[2], '安装.exe'), home = path.join(dir, 'home'), ext = path.join(process.env.LOCALAPPDATA, 'WorkbenchAgy', 'extension'); for (const f of ['先看这里.txt', '扩展/manifest.json']) assert.ok(fs.existsSync(path.join(process.argv[2], f)), '安装包里没有 ' + f);
fs.mkdirSync(path.join(home, '.gemini', 'antigravity-cli'), { recursive: true }); fs.writeFileSync(path.join(home, '.gemini', 'antigravity-cli', 'settings.json'), '{"modelProvider":"gemini"}');

let broke = false, first = ''; const asked = [];
const model = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d).on('end', async () => {
  if (broke) { r.writeHead(429, { 'content-type': 'application/json' }); return r.end('{"error":{"code":429,"message":"You have exhausted your capacity on this model. Your quota will reset after 3h22m10s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"QUOTA_EXHAUSTED","domain":"cloudcode-pa.googleapis.com","metadata":{"quotaResetDelay":"3h22m10s"}}]}}'); }
  const text = ((JSON.parse(b || '{}').contents) || []).flatMap(c => c.parts || []).map(p => p.text || '').join('\n'), at = text.lastIndexOf('数据：\n'); let say = '{"ok":true}'; asked.push(at >= 0); first = first || text;
  if (at >= 0) say = (await Mock.sample(text.slice(0, text.lastIndexOf('}') + 1))).text;
  r.writeHead(200, { 'content-type': 'text/event-stream' }); r.end('data: ' + JSON.stringify({ candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text: say }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }) + '\r\n\r\n');
}); }).listen(0);

(async () => {
  const { srv, url } = serve(), errs = []; let cx = null, pn = null;
  const env = Object.assign({}, process.env, { USERPROFILE: home, HOME: home, GEMINI_API_KEY: 'test', GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${model.address().port}` });
  console.log(execFileSync(setup, ['--quiet'], { env }).toString()); assert.ok(fs.existsSync(path.join(ext, 'manifest.json')));
  try {
    cx = await chromium.launchPersistentContext(path.join(dir, 'user'), { channel: 'chromium', headless: true, viewport: { width: 1000, height: 860 }, env, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] }); cx.setDefaultTimeout(20000);
    const html = (r, body) => r.fulfill({ contentType: 'text/html;charset=utf-8', body });
    await cx.route('https://claude.ai/**', r => html(r, `<title>工作台</title><link rel="icon" href="data:,"><style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts allow-same-origin allow-forms" src="${FRAME}/_f/v1/?agy"></iframe>`));
    await cx.route(FRAME + '/**', async r => { const x = await fetch(url + new URL(r.request().url()).pathname.replace(/^\/_f\/v1\//, '')); r.fulfill({ status: x.status, contentType: x.headers.get('content-type') || '', body: Buffer.from(await x.arrayBuffer()) }); });
    cx.on('page', p => p.on('pageerror', e => errs.push(e.stack || e.message)));
    const id = (cx.serviceWorkers()[0] || await cx.waitForEvent('serviceworker')).url().split('/')[2]; pn = await cx.newPage(); await pn.setViewportSize({ width: 380, height: 860 }); await pn.goto(`chrome-extension://${id}/panel.html`);
    const B = n => pn.getByRole('button', typeof n === 'string' ? { name: n, exact: true } : { name: n }), see = (t, ms = 60000) => pn.getByText(t).first().waitFor({ timeout: ms }), shot = n => out && pn.screenshot({ path: path.join(out, `win-${n}.png`), fullPage: true });
    const tab = async (t, n) => { await pn.waitForFunction(s => [...document.querySelectorAll('.tabs button')].some(b => b.textContent === s), `${t} ${n}`, { polling: 200, timeout: 120000 }); await B(`${t} ${n}`).click(); };
    const wb = await cx.newPage(); await wb.goto(WB); await see('再打开抖音的评论页'); const [pr] = await Promise.all([cx.waitForEvent('page'), B('先用练习页试').click()]); await see('作品标题'); await B('自由与选择').click(); await see('作品：');
    await pn.waitForFunction(() => !/正在连接这台电脑上的 Agy|AI 现在用不了/.test(document.body.innerText), null, { polling: 200, timeout: 60000 }); console.log('连上了 Agy');
    const at = Date.now(); await B('读入页面上的评论').click(); await see('新读入 10 条'); await tab('待看', 5); await pn.locator('.one', { hasText: '想参加或购买' }).first().waitFor(); await tab('待定', 4); await tab('不用回', 1); console.log(`10 条归类和拟答用了 ${((Date.now() - at) / 1000).toFixed(1)} 秒，问了 ${asked.length} 次`); await shot('1-list');
    console.log('交给模型的第一段话，去掉要求和数据：', JSON.stringify(first.slice(0, 200)), '…', JSON.stringify(first.slice(first.lastIndexOf('}'))));
    await B('待看 5').click(); await pn.locator('.one', { hasText: '深圳 S1 场' }).click(); await see('自动检查没有发现问题'); const t = await pn.locator('#draft').inputValue(); await B('批准并填入').click(); await see('已填入回复框'); assert.equal((await pr.locator('[contenteditable=true]').innerText()).trim(), t); await pr.getByRole('button', { name: '发送' }).click(); await see('登记为已发出'); await shot('2-sent');
    // 没额度时，官方程序的报错也要认得出来
    broke = true; await pn.locator('.one', { hasText: '这一期是谁讲的' }).click(); await B('重新拟答').click(); await see('没有重新写成，下面还是原来的。Agy 的用量到了上限'); await see('约 3 小时 22 分钟后恢复'); await shot('3-quota');
    assert.deepEqual(errs, []); console.log('Windows 上从读入到发送全部走通');
  } catch (e) { if (pn) { console.error(await pn.locator('body').innerText().catch(() => '')); await pn.screenshot({ path: path.join(out || dir, 'win-error.png'), fullPage: true }).catch(() => {}); } throw e; }
  finally {
    if (cx) await cx.close(); srv.close(); model.close(); const log = path.join(process.env.LOCALAPPDATA, 'WorkbenchAgy', 'log.txt'); if (fs.existsSync(log)) console.log(fs.readFileSync(log, 'utf8'));
    await new Promise(r => setTimeout(r, 1000)); console.log(execFileSync(setup, ['uninstall', '--quiet'], { env }).toString());
  }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
