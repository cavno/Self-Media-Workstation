// 检查扩展认评论的办法：同一段规则用在几种仿写的版式上。node workbench/test/find.ui.test.js
// 版式按常见写法编的，不是抖音的真实网页。
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), assert = require('assert/strict');
const src = fs.readFileSync(path.join(__dirname, '../ext/find.js'), 'utf8');
(async () => {
  let n = 0; const br = await chromium.launch(), pg = await br.newPage({ viewport: { width: 1100, height: 900 } });
  const css = '<style>body{margin:0;font:14px sans-serif}.k{margin-left:48px}[class*=item],[class*=act],.r{cursor:pointer}.box,[contenteditable]{min-height:30px;border:1px solid #ccc}</style>';
  const run = async (name, html, sel, nth, want, shape) => {
    await pg.setContent(css + html); await pg.addScriptTag({ content: src }); if (shape) await pg.evaluate(shape, css);
    const got = await pg.evaluate(([sel, nth]) => { const all = r => [...r.querySelectorAll('*')].flatMap(e => [...(e.matches(sel) ? [e] : []), ...(e.shadowRoot ? all(e.shadowRoot) : [])]), l = all(document), e = l[nth < 0 ? l.length + nth : nth], b = WbFind.button(e); if (!b) return { button: null }; const c = WbFind.comment(b); if (!c || c.submit) return c; const x = WbFind.boxAfter(b); return { text: c.text, sure: c.sure, cut: c.cut, above: WbFind.above(c).text, box: x ? x.id || x.className : '' }; }, [sel, nth]);
    n++; if (want === null) assert.equal(got, null, name); else for (const [k, v] of Object.entries(want)) assert.deepEqual(got && got[k], v, `${name}：${k}，读到的是 ${JSON.stringify(got)}`);
  };
  // 甲：嵌套容器 + 哈希样式名，回复框在操作行后面，楼中楼在主评论容器里
  const jia = (o) => `<div class="container-sX"><div class="avatar-a"><img src="data:,"></div><div class="content-b"><div class="info-c"><div class="username-aL">${o.n}</div><div class="time-NR">${o.t || '3小时前'}</div><span>${o.loc || '广东'}</span></div><div class="comment-content-text-Jv">${o.x}</div><div class="ops-WF"><div class="item-M3"><svg><title>赞</title></svg>2</div><div class="item-M3"><svg></svg><span>回复</span></div><div class="item-M3">删除</div><div class="item-M3">举报</div></div>${o.box ? `<div class="reply-ed"><div class="input-d24" contenteditable="true" placeholder="回复 @${o.n}">${o.box === true ? '' : o.box}</div><div><span>0/100</span><button>发送</button></div></div>` : ''}${o.kids ? `<div class="kids k">${o.kids}</div>` : ''}</div></div>`;
  const J = `<div class="head"><h2>评论管理</h2><div class="title">自由与选择</div><button>选择作品</button></div><div class="list">${jia({ n: '张三', x: '人有没有自由？', kids: jia({ n: '李四', x: '回复 <a href="/user/1">@张三</a>：没有吧' }) + jia({ n: '王五', x: '那这个空间有多大？', box: true }) })}${jia({ n: '赵六', x: '666' })}${jia({ n: '钱七', x: '讲得真好<img alt="[赞]" src="data:,"><img alt="[玫瑰]" src="data:,"> <a href="/user/3">@小明</a> 来看', box: true })}</div>`;
  await run('甲 主评论', J, '.item-M3 span', 0, { text: '人有没有自由？', sure: true, above: '' });
  await run('甲 楼中楼第一条', J, '.item-M3 span', 1, { text: '没有吧', above: '人有没有自由？', box: '' });
  await run('甲 楼中楼第二条', J, '.item-M3 span', 2, { text: '那这个空间有多大？', above: '人有没有自由？\n没有吧', box: 'input-d24' });
  await run('甲 纯数字评论', J, '.item-M3 span', 3, { text: '666', sure: true, above: '' });
  await run('甲 表情和提到别人', J, '.item-M3 span', 4, { text: '讲得真好[赞][玫瑰]@小明 来看', sure: true, box: 'input-d24' });
  await run('甲 点图标', J, '.item-M3 svg', 1, { text: '人有没有自由？' });
  // 同样的内容放进“影子”结构：整页一层；每条评论各一层；“回复”按钮是个组件，字从外面传进去
  const whole = css => { const h = document.createElement('div'), r = h.attachShadow({ mode: 'open' }); r.innerHTML = css; r.append(...document.body.children); document.body.append(h); };
  const each = css => { [...document.querySelectorAll('.container-sX')].reverse().forEach(e => { const h = document.createElement('x-item'), r = h.attachShadow({ mode: 'open' }); r.innerHTML = css + '<style>:host{display:block}</style>'; e.replaceWith(h); r.append(e); }); };
  const slot = () => document.querySelectorAll('.item-M3').forEach(e => { const h = document.createElement('x-btn'); h.style.cursor = 'pointer'; h.attachShadow({ mode: 'open' }).innerHTML = '<div><slot></slot></div>'; h.append(...e.childNodes); e.replaceWith(h); });
  for (const [k, f] of [['整页', whole], ['每条', each]]) {
    await run(`影子 ${k} 主评论`, J, '.item-M3 span', 0, { text: '人有没有自由？', sure: true, above: '', box: '' }, f);
    await run(`影子 ${k} 楼中楼`, J, '.item-M3 span', 2, { text: '那这个空间有多大？', sure: true, above: '人有没有自由？\n没有吧', box: 'input-d24' }, f);
    await run(`影子 ${k} 表情`, J, '.item-M3 span', 4, { text: '讲得真好[赞][玫瑰]@小明 来看', sure: true, box: 'input-d24' }, f);
  }
  await run('影子 按钮组件', J, 'x-btn span', 2, { text: '那这个空间有多大？', above: '人有没有自由？\n没有吧', box: 'input-d24' }, slot);
  // 乙：完全打平，没有逐条容器，样式名看不出含义
  const yi = l => `<div class="wrap">` + l.map(o => `<div class="a1${o.k ? ' k' : ''}">${o.n}</div><div class="a2${o.k ? ' k' : ''}">${o.x}</div><div class="a3${o.k ? ' k' : ''}"><span>12-24 10:20</span><span>IP属地：四川</span><span class="act">赞</span><span class="act">设为精选</span><span class="act">回复</span></div>${o.box ? '<div class="ed"><textarea id="t"></textarea><span class="act">取消</span><span class="act">回复</span></div>' : ''}`).join('') + '</div>';
  const Y = yi([{ n: '张三', x: '自由就是不受限制吗？', box: 1 }, { n: '李四', x: '好看', k: 1 }, { n: '王五', x: '第一段<br>第二段' }]);
  await run('乙 主评论', Y, '.act', 2, { text: '自由就是不受限制吗？', sure: true, box: 't', above: '' });
  await run('乙 提交按钮也叫回复', Y, '.act', 4, { submit: true });
  await run('乙 上一条的框开着时点下一条', Y, '.act', 7, { text: '好看', above: '自由就是不受限制吗？', box: '' });
  await run('乙 换行', Y, '.act', 10, { text: '第一段第二段', above: '' });
  // 丙：昵称和正文在同一行，回复关系写成“甲 回复 乙”
  const B = `<ul><li><div><a href="/user/9">张三</a><span>：S1 场几点开始？</span></div><div><i>昨天 12:30</i><button class="r">回复(2)</button></div><div class="k"><div class="x"><a class="nm">李四</a> 回复 <a class="nm">张三</a></div><div class="y">我也想知道</div><div><i>刚刚</i><button class="r">回复</button></div></div></li><li><div><a href="/user/9">王五</a></div><div><i>5分钟前</i><button class="r">回复</button></div></li></ul>`;
  await run('丙 昵称同行', B, '.r', 0, { text: 'S1 场几点开始？', above: '' });
  await run('丙 “甲 回复 乙”', B, '.r', 1, { text: '我也想知道', sure: true, above: 'S1 场几点开始？' });
  await run('丙 只有图片，不把昵称当成评论', B, '.r', 2, null);
  await run('丙 “回复”标签不是按钮，也不会混进上文', B.replace('</li></ul>', '') , '.r', 1, { above: 'S1 场几点开始？' });
  // 丁：长评论没展开，多段
  const D = `<section><article><header><b class="user-name">张三</b><time>2030-04-01 08:10</time></header><div class="c-main"><p>第一段话。</p><p>第二段话，</p><p>第三段。</p></div><footer><span>12</span><span class="r">回复 3</span></footer><input placeholder="说点什么" id="in"></article><article><header><b class="user-name">李四</b></header><div class="c-main">很长很长…<span>展开</span></div><footer><span class="r">回复</span></footer></article><input type="text" id="page" placeholder="跳转页码"></section>`;
  await run('丁 多段', D, '.r', 0, { text: '第一段话。\n第二段话，\n第三段。', sure: true, box: 'in' });
  await run('丁 没展开', D, '.r', 1, { text: '很长很长…', cut: true, sure: false, box: '' });
  await run('戊 不是回复', '<div><p>你好</p><button class="r">查看3条回复</button></div>', '.r', 0, { button: null });
  await run('戊 发送按钮', '<div><p>你好</p><span class=r>回复</span><textarea></textarea><span class=r>取消</span><span class=r>0/100</span><button class="r">回复</button></div>', '.r', 3, { submit: true });
  await run('戊 没有文字', '<div><i>3小时前</i><button class="r">回复</button></div>', '.r', 0, null);
  // 整页一起读：几种版式都要读全，并且分清主评论和楼中楼、昵称和时间
  const page = async (name, html, want, me, shape) => {
    await pg.setContent(css + html); await pg.addScriptTag({ content: src }); if (shape) await pg.evaluate(shape, css);
    const got = await pg.evaluate(me => { const r = WbFind.all(me); return { list: r.list.map(c => [c.nick, c.text, c.time, c.above]), cut: r.cut, unsure: r.unsure, own: r.own, done: r.done, heads: WbFind.heads() }; }, me); n++;
    for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, `${name}：${k}`);
  };
  const five = [['张三', '人有没有自由？', '3小时前', ''], ['李四', '没有吧', '3小时前', '人有没有自由？'], ['王五', '那这个空间有多大？', '3小时前', '人有没有自由？\n没有吧'], ['赵六', '666', '3小时前', ''], ['钱七', '讲得真好[赞][玫瑰]@小明 来看', '3小时前', '']];
  await page('整页 甲', J, { list: five, cut: 0, unsure: 0, own: 0, done: 0, heads: ['自由与选择'] }); await page('整页 影子', J, { list: five }, '', whole); await page('整页 每条影子', J, { list: five }, '', each);
  await page('整页 乙', Y, { list: [['张三', '自由就是不受限制吗？', '12-24 10:20', ''], ['李四', '好看', '12-24 10:20', '自由就是不受限制吗？'], ['王五', '第一段第二段', '12-24 10:20', '']], unsure: 0 });
  await page('整页 丙', B, { list: [['张三', 'S1 场几点开始？', '昨天 12:30', ''], ['李四', '我也想知道', '刚刚', 'S1 场几点开始？']], unsure: 1 });
  await page('整页 丁', D, { list: [['张三', '第一段话。\n第二段话，\n第三段。', '2030-04-01 08:10', '']], cut: 1 });
  // 主理人回过的不再读：有“作者”标记的、署名开头的、昵称和账号一样的；标着“作者回复过”的也算。最后一次回复以后的追问照样读
  const own = jia({ n: '主理人</div><div>作者', x: '谢谢' }), signed = jia({ n: '小号', x: '【AI小助手】谢谢你' });
  const talk = who => jia({ n: '甲', x: '第一问', kids: jia({ n: '乙', x: '我也想问' }) + who + jia({ n: '甲', x: '那第二问呢？' }) }), left = [['甲', '那第二问呢？', '3小时前', '第一问\n我也想问\n谢谢'], ['丁', '新的', '3小时前', '']], rest = jia({ n: '丁', x: '新的' });
  await page('整页 作者标记', talk(own) + rest, { list: left, own: 1, done: 2 }); await page('整页 账号昵称', talk(jia({ n: '小号', x: '谢谢' })) + rest, { list: left, own: 1, done: 2 }, '小号');
  await page('整页 署名开头', talk(signed) + jia({ n: '小号', x: '置顶：欢迎提问' }) + rest, { list: [['甲', '那第二问呢？', '3小时前', '第一问\n我也想问\n【AI小助手】谢谢你'], left[1]], own: 2, done: 2 });
  await page('整页 作者回复过', jia({ n: '甲', x: '问过的', loc: '广东</span><span>作者回复过' }) + rest, { list: [left[1]], done: 1 });
  // 导航里的“回复”、藏着的另一个列表、只有图片的评论，都不能当成评论；鼠标移上去才显示“回复”的照样要读
  const tabs = '<nav><h3>互动管理</h3><span>内容管理</span><span class="r">全部</span><span class="r">评论</span><span class="r">回复</span></nav>', hid = `<div style="display:none">${jia({ n: '戊', x: '藏着的' })}</div>`;
  await page('整页 杂项', tabs + hid + jia({ n: '甲', x: '看得见的' }) + jia({ n: '己', x: '<img src="data:,">' }) + rest, { list: [['甲', '看得见的', '3小时前', ''], left[1]], unsure: 1 });
  await page('整页 悬停', '<style>.ops-WF{display:none}</style>' + J, { list: five }); await page('整页 空', '<p>还没有评论</p>', { list: [], unsure: 0, heads: [] });
  // 数一条评论下面有没有出现某段回复，用来登记“已发出”
  await pg.setContent(css + J); await pg.addScriptTag({ content: src });
  assert.deepEqual(await pg.evaluate(() => {
    const b = WbFind.button(document.querySelectorAll('.item-M3 span')[2]), t = '【AI小助手】谢谢，主理人说过。', a = WbFind.count(b, t), d = document.createElement('div');
    d.className = 'k'; d.innerHTML = '<span>张三</span><div><span>【AI小助手】</span>谢谢，主理人说过。</div><span class="r">回复</span>'; b.closest('.kids').append(d);
    return [a, WbFind.count(b, t), WbFind.count(null, t), WbFind.has('自由与选择'), WbFind.has('没有这个')];
  }), [0, 1, 1, true, false]);
  // 给维护人看的页面结构里，不能有评论和昵称
  const o = await pg.evaluate(() => WbFind.outline(document.querySelectorAll('.item-M3 span')[2])); assert.match(o, /comment-content-text-Jv/); assert.match(o, /点的位置/); assert.doesNotMatch(o, /自由|张三|空间|小明|王五/);
  // 灰色提示字放在框里的，不算人写的字
  await pg.setContent(css + '<div contenteditable="true"><span data-slate-placeholder="true" contenteditable="false">回复</span><p>你好</p></div>'); await pg.addScriptTag({ content: src }); assert.equal(await pg.evaluate(() => WbFind.flat(WbFind.value(document.querySelector('[contenteditable=true]')))), '你好');
  console.log(`认评论的规则通过，${n} 种情形`); await br.close();
})().catch(e => { console.error(e); process.exit(1); });
