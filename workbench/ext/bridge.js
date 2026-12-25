// 放进工作台网页：把侧栏的请求转给网页，把网页的答复转回侧栏。自己不处理内容。
(function () {
  'use strict';
  const ports = new Set();
  window.addEventListener('message', e => {
    const d = e.data; if (e.source !== window || !d || d.wbx !== 1 || d.to !== 'ext') return;
    ports.forEach(p => { try { p.postMessage(d); } catch (x) { ports.delete(p); } });
  });
  chrome.runtime.onConnect.addListener(p => {
    if (p.name !== 'wb') return;
    ports.add(p); p.onDisconnect.addListener(() => ports.delete(p));
    p.onMessage.addListener(m => window.postMessage({ wbx: 1, to: 'app', id: m.id, op: m.op, a: m.a, env: m.env }, '/'));
    p.postMessage({ hi: 'wb' });
  });
  chrome.runtime.sendMessage({ here: 'wb' }).catch(() => {});
})();
