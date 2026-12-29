// 15b-inbox.js — “自动评论”里的“评论回复”：同步账号窗口里显示的评论，AI 归类和拟答，由人在窗口里点“发送”。
const Inbox = (() => {
  const GROUPS = [["review", "待看"], ["manual", "待定，要人回"], ["new", "待归类"], ["filled", "已填入，等发送"], ["skip", "不用回"], ["done", "已处理"]];
  const OUTCOME = { sent: "已发出", elsewhere: "在别处回过", rule: "规则已自动回复", ignored: "不回" };
  let accounts = [], aims = {}, acc = 0, data = null, group = "review", timer = null, profile = null, corpus = [], pulled = null, note = "", busy = false;
  const drafts = new Map();   // 正在改、还没存的回复
  const auto = () => { try { return localStorage.getItem("ch-inbox-auto") !== "0"; } catch (e) { return true; } };
  const post = (path, body, method = "POST") => api("/api/smart" + path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const showing = () => CURRENT_TAB === "autocomment" && !!$("ib-top")?.getClientRects().length;
  const fail = e => toast(e.message, "err");

  async function enter() {
    if (!showing()) return;
    try {
      const r = await api("/api/smart/accounts");
      accounts = r.accounts.filter(a => GLOBAL_MODE || a.platform === PLATFORM); aims = r.aims;
      let last = 0; try { last = Number(localStorage.getItem("ch-inbox-acc")); } catch (e) {}
      const before = acc;
      acc = [acc, last, accounts.find(a => a.platform === PLATFORM)?.id, accounts[0]?.id].find(i => accounts.some(a => a.id === i)) || 0;
      if (acc !== before) { pulled = null; note = ""; drafts.clear(); }
      await Promise.all([loadProfile(), loadEngine(), refresh()]);
      if (acc && !profile.consent) $("ib-profile").open = true;
    } catch (e) { fail(e); }
    clearTimeout(timer); tick();
  }
  // 页面开着、窗口也开着时才同步：只读窗口里已经显示的内容
  async function tick() {
    if (!showing()) return;
    if (!document.hidden && acc && !busy) {
      try { if (data?.window && data.consent) await pull(true); await refresh(); } catch (e) {}
    }
    clearTimeout(timer);
    timer = setTimeout(tick, 4500);
  }
  async function pull(quiet) {
    const mine = acc;
    try {
      const r = await api(`/api/smart/comments/${mine}/sync?auto=${auto()}`, { method: "POST", quiet: true });
      if (mine === acc) { pulled = r; note = ""; }
    } catch (e) { note = e.message; if (!quiet) fail(e); }
  }
  async function refresh() {
    if (!acc) { data = null; return render(); }
    const mine = acc, r = await api("/api/smart/comments/" + mine, { quiet: true });
    if (mine !== acc) return;
    data = r; render();
  }

  function render() {
    const opts = accounts.map(a => `<option value="${a.id}"${a.id === acc ? " selected" : ""}>${esc(PF_NAME[a.platform] || a.platform)} · ${esc(a.name)}</option>`).join("");
    if (!acc) {
      setHtmlIfChanged($("ib-top"), `<div class="empty"><div class="empty-ic">${ic("i-card")}</div><div class="empty-t">还没有可以用的账号</div><div class="empty-sub">先在“账号矩阵”添加并登录账号。目前支持抖音、视频号、快手、B 站和小红书。</div><button type="button" onclick="switchTab('accounts', true)">去添加账号</button></div>`);
      $("ib-list-card").hidden = $("ib-profile").hidden = true;
      return;
    }
    $("ib-list-card").hidden = $("ib-profile").hidden = false;
    const n = k => k === "done" ? data.done.length : data.comments.filter(c => c.status === k).length;
    const say = !data.consent ? "先在下面的“回复设定”里确认账号注册人知道并同意。"
      : !data.window ? "打开账号窗口，它会停在这个账号的评论页。你在窗口里翻看，这里就同步显示。"
      : note || (pulled ? `窗口里现在有 ${pulled.seen} 条评论，这次新收进 ${pulled.added} 条。${pulled.unsure ? `另有 ${pulled.unsure} 条没认准，没有收。` : ""}往下翻会继续同步。` : "正在读取窗口里的评论…");
    if (!$("ib-top").contains(document.activeElement) || document.activeElement.matches("button"))
      if (setHtmlIfChanged($("ib-top"), `<div class="ib-bar">
        <select id="ib-acc" aria-label="账号" onchange="Inbox.pick(this.value)">${opts}</select>
        <button type="button" ${data.window ? 'class="ghost"' : ""} onclick="Inbox.open()" ${data.consent ? "" : "disabled"}>${ic("i-external")}${data.window ? "回到评论页" : "打开账号窗口"}</button>
        <button type="button" class="ghost" onclick="Inbox.draft()" ${data.working || !n("new") ? "disabled" : ""}>${data.working ? '<span class="spin"></span>AI 正在处理' : `${ic("i-sparkles")}归类并拟答（${n("new")}）`}</button>
        <label class="ib-auto"><input type="checkbox" ${auto() ? "checked" : ""} onchange="Inbox.setAuto(this.checked)">新评论自动交给 AI</label></div>
        <p class="ib-say" role="status">${esc(say)}</p>
        ${data.window ? `<div class="row ib-title"><input id="ib-title" value="${esc(data.title)}" placeholder="这些评论属于哪条作品？认不出时请填标题" aria-label="作品标题" list="ib-titles" onchange="Inbox.title(this.value)"><datalist id="ib-titles">${(pulled?.titles || []).map(t => `<option value="${esc(t)}">`).join("")}</datalist></div>` : ""}
        ${data.error ? `<div class="form-note warn" role="alert">${ic("i-alert")}<span>${esc(data.error)}</span></div>` : ""}`)) enhanceSelect?.($("ib-acc"));
    setHtmlIfChanged($("ib-tabs"), GROUPS.map(([k, name]) => `<button type="button" class="ghost sm" aria-pressed="${k === group}" onclick="Inbox.show('${k}')">${name} <b>${n(k)}</b></button>`).join("") +
      (group === "done" && n("done") ? `<button type="button" class="ghost sm ib-clear" onclick="Inbox.clear()">${ic("i-trash")}清空已处理</button>` : ""));
    if ($("ib-list").querySelector("textarea:focus, select:focus, input:focus")) return;   // 正在改字时不重画
    const rows = group === "done" ? data.done : data.comments.filter(c => c.status === group);
    setHtmlIfChanged($("ib-list"), rows.map(card).join("") || `<div class="empty"><div class="empty-t">这一组没有评论</div></div>`);
    $("ib-engine-label").textContent = data.engine;
  }
  function card(c) {
    const kinds = c.items.map(i => `<span class="pill bare">${esc(i.kind)}</span>${i.human ? `<span class="pill bare pending">${esc(i.human)}</span>` : ""}`).join("");
    const text = drafts.get(c.id) ?? c.reply, done = c.status === "done";
    const head = `<div class="ib-meta">${c.nickname ? `<b>${esc(c.nickname)}</b>` : ""}<span>${esc([c.time_text, c.work_title].filter(Boolean).join(" · "))}</span></div>
      ${c.above ? `<p class="ib-above">${esc(c.above)}</p>` : ""}<p class="ib-text">${esc(c.text)}</p>`;
    if (done) return `<article class="ib-card">${head}<div class="ib-meta"><span class="pill bare ${c.outcome === "ignored" ? "skipped" : "done"}">${OUTCOME[c.outcome] || ""}</span></div>${c.sent_text ? `<p class="ib-sent">${esc(c.sent_text)}</p>` : ""}</article>`;
    const aim = c.aim ? `<div class="ib-aim"><span>预判意图</span><select aria-label="预判意图" onchange="Inbox.aim(${c.id}, this.value)">${Object.entries(aims).map(([k, v]) => `<option value="${k}"${k === c.aim ? " selected" : ""}>${esc(v)}</option>`).join("")}</select><span>${esc(c.aim_why)}${c.aim_by === "人" ? "（人改过）" : ""}</span></div>` : "";
    const list = [...c.checks.map(x => `<li class="${x.block ? "bad" : ""}">${esc(x.msg)}</li>`), ...c.gaps.map(x => `<li>要人补充：${esc(x)}</li>`), ...c.notes.map(x => `<li>${esc(x)}</li>`)].join("");
    const cites = c.cites.map(x => [x.where || x.id, x.quote && `“${x.quote}”`].filter(Boolean).join("：")).join("；");
    return `<article class="ib-card" data-id="${c.id}">${head}<div class="ib-meta">${kinds}${c.error ? `<span class="pill failed">${esc(c.error)}</span>` : ""}</div>${aim}
      <textarea rows="3" aria-label="回复" placeholder="${c.status === "new" ? "等 AI 拟答，也可以自己写" : "自己写回复"}" oninput="Inbox.typing(${c.id}, this.value)" onchange="Inbox.save(${c.id})">${esc(text)}</textarea>
      ${c.rule ? `<p class="ib-above">自动评论规则也给这条拟了回复（${c.rule.status === "draft" ? "草稿待审" : c.rule.status === "pending" ? "排队中" : "正在发送或待确认"}）：${esc(c.rule.content)}\n在这里填入并发出后，规则那条不会再发。</p>` : ""}
      ${list ? `<ul class="ib-checks">${list}</ul>` : ""}${cites ? `<p class="field-help">依据：${esc(cites)}</p>` : ""}
      <div class="ib-actions">
        ${c.status === "filled"
          ? `<span class="ib-wait">已填进窗口里的回复框，请在窗口里点“发送”。发出后这里会自动登记。</span><button type="button" class="ghost sm" onclick="Inbox.finish(${c.id}, 'sent')">${ic("i-check")}我已发出</button><button type="button" class="ghost sm" onclick="Inbox.finish(${c.id}, 'back')">退回再改</button>`
          : `<button type="button" class="sm" onclick="Inbox.fill(${c.id})" data-text ${text ? "" : "disabled"}>${ic("i-check")}批准并填入</button><button type="button" class="ghost sm" onclick="Inbox.copy(${c.id})" data-text ${text ? "" : "disabled"}>${ic("i-copy")}复制</button><button type="button" class="ghost sm" onclick="Inbox.redo(${c.id})" ${data.working ? "disabled" : ""}>${ic("i-refresh")}重新拟答</button>
             <label class="ib-auto"><input type="checkbox" ${c.persona === "staff" ? "checked" : ""} onchange="Inbox.staff(${c.id}, this.checked)">署名工作人员</label><button type="button" class="ghost sm" onclick="Inbox.finish(${c.id}, 'sent')">我已回复</button><button type="button" class="ghost sm" onclick="Inbox.finish(${c.id}, 'ignored')">不回</button>`}
      </div></article>`;
  }
  const act = async (label, fn) => { busy = true; try { await withBusy(evtBtn(), label, fn); } catch (e) { fail(e); } finally { busy = false; await refresh().catch(() => {}); } };
  async function save(id) {
    if (!drafts.has(id)) return;
    const text = drafts.get(id), old = data.comments.find(c => c.id === id);
    if (old && text !== old.reply) await post("/comment/" + id, { reply: text }, "PATCH");
    if (drafts.get(id) === text) drafts.delete(id);
  }
  // 从输入框直接点按钮时，保存和点击几乎同时发生，点击要等保存完
  let saving = Promise.resolve();
  const settle = id => (saving = saving.catch(() => {}).then(() => save(id)));

  async function loadProfile() {
    if (!acc) return;
    const r = await api("/api/smart/profile/" + acc); profile = r.profile; corpus = r.corpus;
    const f = (k, name, help = "", area = false) => `<div class="form-field"><label for="ibp-${k}">${name}</label>${area ? `<textarea id="ibp-${k}" rows="3">` + esc(Array.isArray(profile[k]) ? profile[k].join("\n") : profile[k]) + "</textarea>" : `<input id="ibp-${k}" value="${esc(profile[k])}">`}${help ? `<div class="field-help">${help}</div>` : ""}</div>`;
    $("ib-profile-body").innerHTML = `
      <label class="check-row"><input type="checkbox" id="ibp-consent" ${profile.consent ? "checked" : ""}><span>账号注册人知道并同意用工具辅助回复。平台规则可能限制第三方工具，建议先用小号试。</span></label>
      <div class="form-grid">${f("creator", "主理人的称呼", "回复里怎么称呼账号的主人")}${f("max_len", "回复最长多少字")}</div>
      ${f("about", "账号是做什么的", "", true)}
      <div class="form-grid">${f("service_label", "一般回复的署名", "要带“AI”，让对方知道不是真人")}${f("content_label", "谈内容时的署名", "用来转述主理人讲过的内容")}${f("service_scope", "一般回复管哪些事")}${f("content_scope", "谈内容时管哪些事")}${f("staff_label", "真人回复的署名")}</div>
      <div class="form-grid">${f("style", "口吻要求", "一行一条", true)}${f("avoid", "不能说的", "一行一条", true)}</div>
      <div class="form-field"><label for="ibp-facts">已确认的信息</label><textarea id="ibp-facts" rows="4" placeholder="开课时间｜每周六晚八点">${esc(profile.facts.map(x => [x.title, x.body, x.until].filter(Boolean).join("｜")).join("\n"))}</textarea><div class="field-help">一行一条，写成“名称｜内容”；有期限的在后面加“｜2027-01-31”，过期后 AI 不再引用。没写在这里的，AI 不会替你答应。</div></div>
      <div class="form-field"><label>可以引用的素材</label><div class="ib-files">${corpus.map(x => `<span class="pill bare">${esc(x.name)} · ${x.chars} 字<button type="button" class="ghost sm" aria-label="删除 ${esc(x.name)}" onclick="Inbox.drop(${jsArg(x.name)})">${ic("i-x")}</button></span>`).join("") || '<span class="field-help">还没有。可以放讲稿、文章，AI 谈内容时只按这些转述。</span>'}</div>
      <input type="file" accept=".txt,.md" aria-label="添加素材" onchange="Inbox.upload(this)"></div>
      <div class="form-actions"><button type="button" onclick="Inbox.saveProfile()">${ic("i-check")}保存设定</button></div>`;
  }
  async function loadEngine() {
    const r = await api("/api/smart/engine"), c = r.config;
    $("ib-engine-label").textContent = r.label;
    $("ib-engine-body").innerHTML = `<div class="form-grid"><div class="form-field"><label for="ibe-engine">用哪个</label><select id="ibe-engine"><option value="agy"${c.engine === "agy" ? " selected" : ""}>Agy CLI（本机已登录的）</option><option value="channel"${c.engine === "channel" ? " selected" : ""}>系统设置里的 AI 渠道</option></select></div>
      <div class="form-field"><label for="ibe-model">Agy 的模型</label><input id="ibe-model" list="ibe-models" value="${esc(c.agy_model)}" placeholder="留空用默认"><datalist id="ibe-models"></datalist></div>
      <div class="form-field"><label for="ibe-channel">渠道</label><select id="ibe-channel"><option value="">默认渠道</option>${r.channels.map(x => `<option value="${esc(x.id)}"${x.id === c.channel_id ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>
      <div class="form-field"><label for="ibe-cmodel">渠道的模型</label><input id="ibe-cmodel" value="${esc(c.channel_model)}" placeholder="留空用渠道默认"></div></div>
      <p class="field-help" id="ibe-say">评论、作品标题和相关素材会交给所选的 AI；评论里的联系方式先遮住，昵称不交。视频页的“找错字”“挑片段”也用这个引擎。</p>
      <div class="form-actions"><button type="button" onclick="Inbox.saveEngine()">${ic("i-check")}保存并试一次</button><button type="button" class="ghost" onclick="Inbox.agy()">检查 Agy</button></div>`;
    enhanceSelect?.($("ibe-engine")); enhanceSelect?.($("ibe-channel"));
  }
  const lines = id => $(id).value.split("\n").map(x => x.trim()).filter(Boolean);
  return {
    enter,
    async pick(v) { acc = Number(v); try { localStorage.setItem("ch-inbox-acc", acc); } catch (e) {} pulled = null; note = ""; drafts.clear(); await Promise.all([loadProfile(), refresh()]).catch(fail); },
    open: () => act("正在打开", async () => { await post(`/comments/${acc}/open`); data.window = true; }),
    draft: () => act("提交中", () => post(`/comments/${acc}/draft`)),
    redo: id => act("提交中", async () => { drafts.delete(id); await post(`/comments/${acc}/draft`, { ids: [id] }); }),
    title: v => post(`/comments/${acc}/title`, { title: v }, "PUT").then(refresh).catch(fail),
    setAuto(on) { try { localStorage.setItem("ch-inbox-auto", on ? "1" : "0"); } catch (e) {} },
    show(k) { group = k; render(); },
    typing(id, v) { drafts.set(id, v); document.querySelectorAll(`.ib-card[data-id="${id}"] [data-text]`).forEach(b => { b.disabled = !v.trim(); }); },
    save: id => settle(id).then(() => { if (!busy) return refresh(); }).catch(fail),
    aim: (id, v) => post("/comment/" + id, { aim: v }, "PATCH").then(() => { document.activeElement?.blur(); return refresh(); }).then(() => toast("已改。要按新的意图重写，点“重新拟答”", "ok")).catch(fail),
    staff: (id, on) => settle(id).then(() => post("/comment/" + id, { staff: on }, "PATCH")).then(() => { document.activeElement?.blur(); return refresh(); }).catch(fail),
    fill: id => act("正在填入", async () => {
      await settle(id);
      let r = await post(`/comment/${id}/fill`);
      if (!r.ok && r.over && await uiConfirm({ title: "回复框里已经有字", message: r.ask, okText: "换掉" })) r = await post(`/comment/${id}/fill`, { over: true });
      else if (!r.ok && !r.over) throw new Error(r.ask);
      if (r.ok) toast("已填好，请到账号窗口里点“发送”", "ok");
    }),
    copy: async id => { try { await settle(id); await refresh(); await navigator.clipboard.writeText(data.comments.find(c => c.id === id).reply); toast("已复制", "ok"); } catch (e) { fail(e); } },
    finish: (id, outcome) => act("", async () => { await settle(id); await post(`/comment/${id}/finish`, { outcome }); }),
    async clear() { if (await uiConfirm({ title: "清空已处理的评论", message: "只删这台电脑上的记录，不影响平台上的评论和回复。", okText: "清空", danger: true })) act("", () => api(`/api/smart/comments/${acc}/done`, { method: "DELETE" })); },
    saveProfile: () => act("保存中", async () => {
      const v = k => $("ibp-" + k).value.trim();
      const facts = lines("ibp-facts").map(x => {
        const m = x.match(/^(.+?)[｜|](.+?)(?:[｜|](\d{4}-\d\d-\d\d))?$/);
        if (!m) throw new Error(`“${x.slice(0, 20)}”要写成“名称｜内容”`);
        return { title: m[1].trim(), body: m[2].trim(), until: m[3] || "" };
      });
      await post("/profile/" + acc, { ...profile, consent: $("ibp-consent").checked, creator: v("creator"), about: v("about"), service_label: v("service_label"), content_label: v("content_label"), service_scope: v("service_scope"), content_scope: v("content_scope"), staff_label: v("staff_label"), max_len: Number(v("max_len")), style: lines("ibp-style"), avoid: lines("ibp-avoid"), facts }, "PUT");
      await loadProfile(); toast("已保存", "ok");
    }),
    async upload(el) { try { const fd = new FormData(); fd.append("file", el.files[0]); await api(`/api/smart/profile/${acc}/corpus`, { method: "POST", body: fd }); await loadProfile(); toast("已添加", "ok"); } catch (e) { fail(e); } },
    drop: name => api(`/api/smart/profile/${acc}/corpus/${encodeURIComponent(name)}`, { method: "DELETE" }).then(loadProfile).catch(fail),
    saveEngine: () => act("正在试", async () => {
      await post("/engine", { engine: $("ibe-engine").value, agy_model: $("ibe-model").value.trim(), channel_id: $("ibe-channel").value, channel_model: $("ibe-cmodel").value.trim() }, "PUT");
      const r = await post("/engine/test"); $("ib-engine-label").textContent = r.label;
      toast(r.ok ? "已保存，AI 能正常回答" : "已保存，但 AI 没有按要求回答，换个模型试试", r.ok ? "ok" : "err");
    }),
    agy: () => act("检查中", async () => {
      const r = await api("/api/smart/engine/agy");
      $("ibe-models").innerHTML = (r.models || []).map(m => `<option value="${esc(m.id)}">`).join("");
      $("ibe-say").textContent = r.ok ? `Agy 可以用${r.models?.length ? `，有 ${r.models.length} 个模型可选` : ""}。` : (r.error || "Agy 还不能用");
    }),
  };
})();
window.Inbox = Inbox;
window.addEventListener("creatorhub:section", e => { if (e.detail.key === "autocomment" && e.detail.value === "inbox") Inbox.enter(); });
