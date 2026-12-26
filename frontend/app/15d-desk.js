// 15d-desk.js — 放在服务器上用时，在网页里显示和操作服务器上的账号窗口。
const Desk = (() => {
  const remote = document.documentElement.dataset.remote === "1";
  // 这些操作会在服务器上弹出窗口，要人接着扫码、验证或点“发送”
  const POPS = /^\/api\/(login\/[\w-]+\/start|accounts\/\d+\/(open-browser|environment-check|relogin\/start)|smart\/comments\/\d+\/open|smart\/comment\/\d+\/fill)(\?|$)/;
  let rfb = null, box = null, back = null, retry = 0, opening = false;

  function draw() {
    box = document.createElement("div");
    box.className = "desk"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", "账号窗口");
    box.innerHTML = `<div class="desk-bar"><b>账号窗口</b><span id="desk-say" role="status">正在连接…</span>
      <form id="desk-type"><input id="desk-text" placeholder="中文在这里打好，再放进窗口" aria-label="要放进窗口的文字" autocomplete="off"><button class="sm">放进窗口</button></form>
      <button type="button" class="ghost sm" onclick="Desk.close()">${ic("i-x")}回到工作台</button></div><div id="desk-screen"></div>`;
    document.body.append(box);
    $("desk-type").addEventListener("submit", e => {
      e.preventDefault();
      const text = $("desk-text").value;
      if (!text || !rfb) return;
      const mine = rfb, wait = ms => new Promise(r => setTimeout(r, ms));
      mine.clipboardPasteFrom(text);
      (async () => {      // 等文字到了那边的剪贴板，再按 Ctrl+V
        await wait(300);
        for (const [sym, code, down] of [[0xffe3, "ControlLeft", true], [0x76, "KeyV", true], [0x76, "KeyV", false], [0xffe3, "ControlLeft", false]]) { mine.sendKey(sym, code, down); await wait(40); }
        if ($("desk-text")?.value === text) $("desk-text").value = "";
        mine.focus();
      })();
    });
  }
  async function connect() {
    const say = t => { if ($("desk-say")) $("desk-say").textContent = t; };
    say("正在连接…");
    try {
      const { default: RFB } = await import("/static/desk.js");
      if (!box) return;
      $("desk-screen").replaceChildren();
      const mine = rfb = new RFB($("desk-screen"), `wss://${location.host}/desk/ws`);
      const wide = innerWidth >= 900;
      mine.scaleViewport = !wide; mine.resizeSession = wide; mine.background = "transparent"; mine.qualityLevel = 7;
      mine.addEventListener("connect", () => { retry = 0; say(wide ? "在这里扫码、验证、点“发送”，和在自己电脑上一样" : "手机横过来看得更大，用电脑打开最方便"); mine.focus(); });
      mine.addEventListener("clipboard", e => { navigator.clipboard?.writeText(e.detail.text).catch(() => {}); });
      mine.addEventListener("disconnect", () => {
        if (rfb !== mine) return;
        rfb = null;
        if (!box) return;
        if (retry++ < 5) { say("断开了，正在重连…"); setTimeout(() => { if (box && !rfb) connect(); }, 1500 * retry); }
        else say("连不上账号窗口，请回到工作台刷新页面再试");
      });
    } catch (e) { say("账号窗口没有加载出来，请刷新页面再试"); }
  }
  const key = e => { if (e.key === "Escape" && box && !e.target.closest("#desk-screen")) close(); };
  function open() {
    if (!remote || box) return;
    back = document.activeElement; retry = 0;
    draw(); document.body.classList.add("desk-open"); document.addEventListener("keydown", key); connect();
  }
  function close() {
    if (!box) return;
    const r = rfb; rfb = null; r?.disconnect();
    box.remove(); box = null; document.body.classList.remove("desk-open"); document.removeEventListener("keydown", key); back?.focus?.();
  }
  return {
    open, close, remote,
    after(path, result) { if (remote && POPS.test(path) && result?.ok !== false) open(); },
    async leave() { if (await uiConfirm({ title: "退出登录", message: "只退出这台设备，服务器上的任务会继续。", okText: "退出" })) { await fetch("/logout", { method: "POST" }); location.href = "/login"; } },
  };
})();
window.Desk = Desk;
