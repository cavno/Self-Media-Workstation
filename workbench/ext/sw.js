// 点工具栏图标就打开侧栏。工作台网页要用本机的 Agy 时，启动连接程序，在中间传话。
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// 只有工作台网页能用连接程序
const HOME = chrome.runtime.getManifest().content_scripts.find(x => x.js.includes('bridge.js')).matches[0].slice(0, -2), REST = 5 * 60e3;
chrome.runtime.onConnect.addListener(p => {
  if (p.name !== 'agy') return; if (!p.sender || p.sender.origin !== HOME) { p.disconnect(); return; }
  // 每个网页各用一个连接程序，网页关掉就停，闲置一阵也停
  let link = null, timer = 0; const waits = new Set();
  const say = m => { try { p.postMessage(m); } catch (e) { /* 网页已经关掉 */ } };
  function start() {
    const n = link = chrome.runtime.connectNative('workbench.agy');
    n.onMessage.addListener(m => { waits.delete(m.id); say(m); if (!waits.size) timer = setTimeout(() => { link = null; n.disconnect(); }, REST); });
    n.onDisconnect.addListener(() => {
      const why = (chrome.runtime.lastError || {}).message || '', code = /not found/i.test(why) ? 'nohost' : /forbidden/i.test(why) ? 'forbidden' : 'lost';
      if (link === n) link = null; clearTimeout(timer); waits.forEach(id => say({ id, ok: false, code })); waits.clear();
    });
  }
  p.onMessage.addListener(m => { clearTimeout(timer); waits.add(m.id); if (!link) start(); link.postMessage(m); });
  p.onDisconnect.addListener(() => { clearTimeout(timer); if (link) link.disconnect(); });
});
