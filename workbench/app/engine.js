// AI 从哪里来。默认用这台电脑上的 Agy：网页 → 浏览器扩展 → 连接程序 → agy。
// 也可以改用打开网页的人自己的 Claude。两种都只交去掉昵称和联系方式的内容。
(function (root) {
  'use strict';
  // 一次交几条。回复比归类长，所以少一些
  const SIZE = { agy: { sort: 20, reply: 8 }, claude: { sort: 8, reply: 4 } };
  const NAME = { agy: 'Agy', claude: 'Claude' };
  // 没连上时，告诉人差哪一步
  const HELP = {
    noext: '没有连上浏览器扩展。装好扩展后，刷新这个网页',
    stale: '扩展更新过，刷新这个网页再试',
    nohost: '这台电脑还没有装 Agy 连接程序，或者装了以后还没重开浏览器',
    forbidden: '连接程序和扩展的版本对不上，重新运行一次安装程序',
    noagy: '这台电脑上没有找到 Agy。先安装 Antigravity 的命令行工具，再点“重新检查”',
    old: 'Agy 的版本太旧，打开终端运行 agy update，再点“重新检查”',
    login: 'Agy 还没有登录。打开终端运行 agy login，用你自己的谷歌账号登录，再点“重新检查”',
    quota: 'Agy 的用量到了上限，过一会儿再试，或者在“设置”里换一个模型',
    network: 'Agy 连不上谷歌的服务，检查网络或代理后再试',
    busy: '谷歌的服务现在很忙，过一会儿再试',
    region: '谷歌说你所在的地区或这个账号不能用 Agy。可以在“设置”里改用 Claude',
    timeout: 'Agy 太久没有答完，已经停掉，请重试',
    lost: '和 Agy 连接程序的连接断开了，请重试',
    model: '选定的模型现在不能用，在“设置”里换一个',
  };
  // 遇到这些就停下整个队列：再试也是同样的结果
  const STOP = ['noext', 'stale', 'nohost', 'forbidden', 'noagy', 'old', 'login', 'quota', 'network', 'busy', 'region', 'model', 'rate_limited', 'not_granted', 'noai'];
  const err = (code, more) => Object.assign(new Error((HELP[code] || 'Agy 没有完成这次任务，请重试') + (more ? `（${more}）` : '')), { code: code || 'failed' });

  function create({ S, mem, render }) {
    const pref = Object.assign({ from: 'agy', model: '' }, mem.get('ai'));
    const E = { pref, agy: { state: 'wait', code: '', why: '', ver: '', link: '', login: null, models: [] }, trying: '' };
    const waits = new Map(); let seq = 0;

    // ---- 和扩展收发 ----
    window.addEventListener('message', e => {
      const d = e.data; if (e.source !== window || !d || d.wbx !== 1 || d.to !== 'page') return;
      if (d.down) { waits.forEach(w => w.no(err('lost'))); waits.clear(); return; }
      const w = waits.get(d.id); if (!w) return; waits.delete(d.id); clearTimeout(w.t);
      if (d.ok) w.yes(d.r); else w.no(err(d.code, d.why));
    });
    const call = (op, a, ms, late) => new Promise((yes, no) => {
      const id = 'a' + (++seq), t = setTimeout(() => { waits.delete(id); no(err(late)); }, ms); waits.set(id, { yes, no, t });
      window.postMessage({ wbx: 1, to: 'agy', id, op, a }, '/');
    });

    // 看 Agy 现在能不能用。扩展没装时没有任何回应
    let checking = null;
    function check() {
      if (checking) return checking;
      return checking = (async () => {
        const A = E.agy; A.state = 'wait'; render();
        try {
          await call('ping', {}, 3000, 'noext'); // 先问扩展在不在
          const r = await call('hello', {}, 40000, 'timeout'); Object.assign(A, { state: 'ok', code: '', why: '', ver: r.ver || '', link: r.link || '', login: r.login });
          if (r.miss && r.miss.length) throw err('old', '缺少 ' + r.miss.join('、')); if (r.login === false) throw err('login');
          render(); A.models = (await call('models', {}, 60000, 'timeout').catch(() => ({ list: [] }))).list || [];
        } catch (e) { Object.assign(A, { state: 'bad', code: e.code, why: e.message }); }
        checking = null; render(); return A.state === 'ok';
      })();
    }

    const has = { agy: () => E.agy.state === 'ok', claude: () => !!S.sample };
    const why = { agy: () => E.agy.state === 'wait' ? '正在连接这台电脑上的 Agy' : E.agy.why, claude: () => '当前打不开 Claude。请在 claude.ai 里登录后打开这个网页' };
    // any：两种都行，优先用选定的那种
    const pick = any => has[pref.from]() ? pref.from : any ? ['claude', 'agy'].find(k => has[k]()) || '' : '';

    // 交一批任务，返回 { data, via }。data 是文字，由 ai.js 读
    async function ask(prompt, { any } = {}) {
      if (pref.from === 'agy' && E.agy.state === 'wait' && checking) await checking;
      const from = pick(any); if (!from) throw Object.assign(new Error(why[pref.from]()), { code: pref.from === 'agy' ? E.agy.code || 'noai' : 'noai' });
      if (from === 'claude') {
        const r = await S.sample(prompt); if (r.truncated) throw Object.assign(new Error('AI 的回答被截断，请重试'), { code: 'format' });
        return { data: r.text, via: NAME.claude };
      }
      try {
        const r = await call('run', { prompt, model: pref.model }, 6 * 6e4, 'timeout');
        return { data: r.text, via: [NAME.agy, r.model || pref.model].filter(Boolean).join(' '), secs: r.secs };
      } catch (e) {
        if (['login', 'noagy', 'nohost', 'forbidden', 'stale', 'old', 'region'].includes(e.code)) { Object.assign(E.agy, { state: 'bad', code: e.code, why: e.message }); render(); }
        throw e;
      }
    }
    function set(o) { Object.assign(pref, o); mem.set('ai', { from: pref.from, model: pref.model }); render(); }

    return Object.assign(E, { check, ask, set, ready: () => !!pick(), any: () => NAME[pick(true)] || '', why: () => why[pref.from](), name: () => NAME[pref.from], size: k => SIZE[pick(true) || pref.from][k], stops: e => !!e && STOP.includes(e.code) });
  }
  root.Engine = { create, HELP };
})(window);
