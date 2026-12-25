// 放进工作台网页：把侧栏的请求转给网页，把网页的答复转回侧栏；网页要用本机的 Agy 时，转给后台脚本。自己不处理内容。
(function () {
  'use strict';
  const ports = new Set(), tell = m => window.postMessage(Object.assign({ wbx: 1, to: 'page' }, m), '/');
  let agy = null;
  // 扩展更新以后，留在旧网页里的这段脚本就连不上后台了，要刷新网页
  const stale = id => tell({ id, ok: false, code: 'stale' });
  function dial() {
    if (agy) return agy; const p = agy = chrome.runtime.connect({ name: 'agy' });
    p.onMessage.addListener(tell); p.onDisconnect.addListener(() => { void chrome.runtime.lastError; if (agy === p) agy = null; tell({ down: 1 }); }); return p;
  }
  window.addEventListener('message', e => {
    const d = e.data; if (e.source !== window || !d || d.wbx !== 1) return;
    if (d.to === 'ext') ports.forEach(p => { try { p.postMessage(d); } catch (x) { ports.delete(p); } });
    if (d.to !== 'agy') return;
    if (!chrome.runtime || !chrome.runtime.id) stale(d.id); else if (d.op === 'ping') tell({ id: d.id, ok: true, r: {} });
    else try { dial().postMessage({ id: d.id, op: d.op, a: d.a }); } catch (x) { stale(d.id); }
  });
  chrome.runtime.onConnect.addListener(p => {
    if (p.name !== 'wb') return;
    ports.add(p); p.onDisconnect.addListener(() => ports.delete(p));
    p.onMessage.addListener(m => window.postMessage({ wbx: 1, to: 'app', id: m.id, op: m.op, a: m.a, env: m.env }, '/'));
    p.postMessage({ hi: 'wb' });
  });
  chrome.runtime.sendMessage({ here: 'wb' }).catch(() => {});
})();
