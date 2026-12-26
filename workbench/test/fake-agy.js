#!/usr/bin/env node
// 冒充 agy，给扩展的测试用：参数和输出照官方 1.6.4 版的样子，回答由 mock.js 按关键词给。
// 状态写在 WB_FAKE_STATE 指的文件里：login 为 false 时没登录，quota 为 true 时没额度。每次收到的提示词长度和写回复时带的预判记在 runs 里
const fs = require('fs'), Mock = require('./mock.js'), args = process.argv.slice(2), file = process.env.WB_FAKE_STATE;
const state = () => { try { return JSON.parse(fs.readFileSync(file)); } catch (e) { return {}; } }, has = f => args.includes(f), at = f => args[args.indexOf(f) + 1];
const die = (code, s) => { console.error(s); process.exit(code); };
(async () => {
  if (has('--version')) return console.log('1.6.4');
  if (has('--help')) return console.error('Usage of agy.exe:\n' + ['agent', 'disable-slash-commands', 'input-format', 'model', 'output-format', 'settings'].map(f => `  --${f}  x`).join('\n'));
  if (args[0] === 'login') return state().login === false ? die(1, "Error: not signed in; run 'agy login' to sign in") : console.log('Signed in');
  if (args[0] === 'conversations') return;
  if (args[0] === 'models') return console.log('gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)');
  const deny = JSON.parse(fs.readFileSync(at('--settings'))).permissions.deny; if (!deny.includes('command(*)') || !deny.includes('read_file(*)')) die(1, '没有禁用工具'); const agent = fs.readFileSync(`.agents/agents/${at('--agent')}.md`, 'utf8').includes('tools: []');
  let s = ''; process.stdin.setEncoding('utf8'); for await (const d of process.stdin) { s += d; if (s.includes('\n')) break; }
  const prompt = JSON.parse(s.split('\n')[0]).message.content, say = r => { console.log(JSON.stringify({ event: 'init', conversation_id: 'c1' })); console.log(JSON.stringify({ event: 'result', result: Object.assign({ conversation_id: 'c1', status: 'SUCCESS', response: '', error: '' }, r) })); };
  if (state().quota) { console.error('AGY_ERROR: {"short_error":"Error 429, Message: Your quota will reset after 3h22m10s., Status: RESOURCE_EXHAUSTED"}'); say({ status: 'ERROR', error: 'You have exhausted your quota on this model.' }); process.exit(3); }
  fs.appendFileSync(file + '.runs', JSON.stringify({ model: has('--model') ? at('--model') : '', agent, chars: prompt.length, aims: prompt.includes('"replies"') ? JSON.parse(prompt.slice(prompt.lastIndexOf('数据：\n') + 4)).comments.map(c => c.guess.aim) : [] }) + '\n');
  await new Promise(r => setTimeout(r, 300)); say({ response: (await Mock.sample(prompt)).text });
})();
