// 15c-studio.js — 视频剪辑与配音：按文稿剪，加字幕，用 AI 声音配音。
const Studio = (() => {
  let list = null, one = null, id = 0, timer = null, sound = null, playEnd = 0;
  let form = { title: "", first: "", last: "", shape: "same", crop: 0.5, pause: 0, captions: true, voice: -1, speed: 1, bed: 0, notice: true };
  const J = (path, body, method = "POST") => api("/api/studio" + path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const fail = e => toast(e.message, "err");
  const clock = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const act = async (label, fn) => { try { await withBusy(evtBtn(), label, fn); } catch (e) { fail(e); } };

  async function enter() { await reload().catch(fail); clearTimeout(timer); tick(); }
  async function tick() {
    if (CURRENT_TAB !== "studio") return;
    const running = one?.job || list?.projects.some(p => p.job);
    if (running && !document.hidden) await reload(true).catch(() => {});
    clearTimeout(timer); timer = setTimeout(tick, running ? 1200 : 4000);
  }
  async function reload(quiet) {
    if (id) {
      const mine = id, r = await api("/api/studio/" + mine, { quiet });
      if (mine !== id) return;
      const ended = one?.job && !r.job, fresh = !one || one.id !== r.id;
      one = r;
      if (fresh || ended) {
        list = await api("/api/studio", { quiet: true });
        drawOne();
        if (ended && r.error) toast(r.error, "err"); else if (ended) toast("做好了", "ok");
      } else drawJob();
    } else { list = await api("/api/studio", { quiet }); drawList(); }
  }
  function drawList() {
    $("st-home").hidden = false; $("st-one").hidden = true;
    setHtmlIfChanged($("st-projects"), list.projects.map(p => `<div class="st-row"><button type="button" class="ghost st-open" onclick="Studio.open(${p.id})"><b>${esc(p.name)}</b><span>${clock(p.duration * 1000)} · ${p.count ? p.count + " 句" : "未转写"} · ${p.outputs.length} 个成片${p.job ? ` · ${esc(p.job.note)} ${p.job.pct}%` : ""}</span></button>
      <button type="button" class="ghost sm" aria-label="删除 ${esc(p.name)}" onclick="Studio.remove(${p.id})">${ic("i-trash")}</button></div>`).join("") || `<div class="empty"><div class="empty-t">还没有视频</div><div class="empty-sub">选一个视频，先转写成文稿，再按文稿剪辑、加字幕或配音。</div></div>`);
  }
  function drawJob() {
    const j = one.job, el = $("st-job");
    if (!el) return;
    el.hidden = !j && !one.error;
    setHtmlIfChanged(el, j ? `<div class="st-progress" role="status"><span>${esc(j.note)} ${j.pct}%</span><progress max="100" value="${j.pct}"></progress><button type="button" class="ghost sm" onclick="Studio.stop()">停止</button></div>`
      : one.error ? `<div class="form-note warn">${ic("i-alert")}<span>${esc(one.error)}</span></div>` : "");
    document.querySelectorAll("#st-one [data-work]").forEach(b => { b.disabled = !!j; });
  }
  function drawOne() {
    $("st-home").hidden = true; const box = $("st-one"); box.hidden = false;
    const asr = list.models.asr, tts = list.models.tts, has = one.lines.length;
    const at = $("st-video")?.dataset.pid == one.id ? $("st-video").currentTime : 0, y = $("st-lines")?.scrollTop || 0;
    const pick = (k, name) => `<div class="form-field"><label for="stf-${k}">${name}</label><select id="stf-${k}" onchange="Studio.set('${k}', this.value)"><option value="">${k === "first" ? "从头开始" : "到结尾"}</option>${one.lines.filter(x => !x.cut).map(x => `<option value="${x.id}"${form[k] === x.id ? " selected" : ""}>${clock(x.s)} ${esc(x.t.slice(0, 18))}</option>`).join("")}</select></div>`;
    const sel = (k, name, opts) => `<div class="form-field"><label for="stf-${k}">${name}</label><select id="stf-${k}" onchange="Studio.set('${k}', this.value)">${opts.map(([v, t]) => `<option value="${v}"${String(form[k]) === String(v) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>`;
    box.innerHTML = `
      <div class="card st-head"><button type="button" class="ghost sm" onclick="Studio.back()">${ic("i-prev")}全部视频</button><input id="st-name" value="${esc(one.name)}" aria-label="视频名称" onchange="Studio.meta({name: this.value})"><span class="field-help">${clock(one.duration * 1000)} · ${one.width}×${one.height}</span></div>
      <div id="st-job" class="card" hidden></div>
      <div class="st-grid">
        <div class="card stack">
          <video id="st-video" data-pid="${one.id}" controls preload="metadata" src="/api/studio/${one.id}/video"></video>
          <div class="form-field"><label for="st-terms">专有名词</label><input id="st-terms" value="${esc(one.terms)}" placeholder="人名、书名、术语，用逗号隔开" onchange="Studio.meta({terms: this.value})"><div class="field-help">先填再转写，会认得更准。</div></div>
          <div class="ib-actions"><button type="button" data-work ${has ? 'class="ghost"' : ""} onclick="Studio.transcribe()">${ic("i-captions")}${has ? "重新转写" : "转写成文稿"}</button>
            ${has ? `<button type="button" class="ghost" data-work onclick="Studio.typos()">${ic("i-sparkles")}AI 找错字</button><button type="button" class="ghost" data-work onclick="Studio.clips()">${ic("i-sparkles")}AI 挑片段</button>` : ""}</div>
          ${asr.ready ? "" : `<p class="field-help">第一次转写要先下载约 ${asr.mb} MB 的语音模型，之后不用联网。</p>`}
          ${one.clips.length ? `<h3>AI 挑的片段</h3>${one.clips.map((c, i) => `<div class="st-clip"><b>${esc(c.title)}</b><span class="field-help">${c.seconds} 秒 · ${esc(c.why)}</span>${c.risk ? `<span class="field-help st-risk">可能引起误解：${esc(c.risk)}</span>` : ""}<div class="ib-actions"><button type="button" class="ghost sm" onclick="Studio.hear(${jsArg(c.first)}, ${jsArg(c.last)})">${ic("i-play")}播放</button><button type="button" class="ghost sm" onclick="Studio.useClip(${i})">用这一段</button></div></div>`).join("")}` : ""}
        </div>
        <div class="card stack"><h3>文稿 <span class="sub">点时间播放，直接改字；剪掉的句子不会出现在成片里</span></h3>
          <div id="st-lines" class="st-lines">${one.lines.map(line).join("") || `<div class="empty"><div class="empty-t">还没有文稿</div><div class="empty-sub">不转写也能改画面大小；剪辑、字幕和配音要先转写。</div></div>`}</div></div>
      </div>
      <div class="card stack"><div class="card-head"><h2>生成成片</h2></div>
        <div class="form-grid cols-auto"><div class="form-field"><label for="stf-title">标题</label><input id="stf-title" value="${esc(form.title)}" placeholder="${esc(one.name)}" onchange="Studio.set('title', this.value)"></div>${has ? pick("first", "从哪一句") + pick("last", "到哪一句") : ""}
          ${sel("shape", "画面", [["same", "和原来一样"], ["blur", "竖屏，留全画面"], ["crop", "竖屏，裁掉两边"]])}
          ${form.shape === "crop" ? sel("crop", "裁切时保留", [[0, "最左边"], [0.25, "偏左"], [0.5, "中间"], [0.75, "偏右"], [1, "最右边"]]) : ""}
          ${has ? sel("pause", "停顿", [[0, "不改"], [1, "最长留 1 秒"], [0.6, "最长留 0.6 秒"], [0.3, "最长留 0.3 秒"]]) + sel("captions", "字幕", [[true, "加上"], [false, "不加"]])
            + sel("voice", "声音", [[-1, "原声"], ...list.voices.map(v => [v.id, "AI " + v.name])]) : ""}
          ${form.voice >= 0 ? sel("speed", "语速", [[0.85, "慢一点"], [1, "正常"], [1.15, "快一点"], [1.3, "更快"]]) + sel("bed", "原声", [[0, "去掉"], [0.1, "很轻地留着"], [0.25, "轻一些"]]) + sel("notice", "画面标注“配音由 AI 生成”", [[true, "标注"], [false, "不标注"]]) : ""}</div>
        ${form.voice >= 0 ? `<p class="field-help">配音按文稿逐句读，请先把字改对。${tts.ready ? "" : `要先下载约 ${tts.mb} MB 的配音模型。`}${form.notice ? "" : "不在画面上标注时，请在发布时选择平台的 AI 内容声明。"}</p>` : ""}
        <div class="ib-actions"><button type="button" data-work onclick="Studio.render()">${ic("i-film")}生成</button>${form.voice >= 0 ? `<button type="button" class="ghost" data-work onclick="Studio.trial()">${ic("i-play")}试听声音</button>` : ""}</div>
        ${one.outputs.map(o => `<div class="st-out"><video controls preload="none" src="/api/studio/${one.id}/out/${o.id}.mp4"></video><div><b>${esc(o.title)}</b><span class="field-help">${clock(o.duration * 1000)}${o.dubbed ? " · AI 配音" : ""}${o.shape === "same" ? "" : " · 竖屏"} · ${new Date(o.at).toLocaleString("zh-CN")}</span>
          <div class="ib-actions"><button type="button" class="sm" onclick="Studio.publish(${jsArg(o.id)})">${ic("i-send")}拿去发布</button><a class="st-get" href="/api/studio/${one.id}/out/${o.id}.mp4?download=true">${ic("i-download")}视频</a>${o.srt ? `<a class="st-get" href="/api/studio/${one.id}/out/${o.id}.srt?download=true">${ic("i-captions")}字幕文件</a>` : ""}</div></div></div>`).join("")}</div>`;
    box.querySelectorAll("select").forEach(s => enhanceSelect?.(s));
    const v = $("st-video");
    if (at) v.currentTime = at;
    v.ontimeupdate = () => {
      if (playEnd && v.currentTime >= playEnd) { v.pause(); playEnd = 0; }
      const now = one.lines.find(x => v.currentTime * 1000 >= x.s && v.currentTime * 1000 < x.e)?.id;
      box.querySelectorAll(".st-line").forEach(el => el.classList.toggle("now", el.dataset.id === now));
    };
    $("st-lines").scrollTop = y;
    drawJob();
  }
  function line(x) {
    return `<div class="st-line${x.cut ? " cut" : ""}" data-id="${x.id}"><button type="button" class="ghost sm" onclick="Studio.hear(${jsArg(x.id)})" aria-label="播放 ${clock(x.s)}">${clock(x.s)}</button>
      <div><textarea rows="1" aria-label="${clock(x.s)} 的文字" onchange="Studio.edit(${jsArg(x.id)}, {t: this.value, ok: true})" ${x.cut ? "disabled" : ""}>${esc(x.t)}</textarea>
      ${x.tips.map((t, i) => `<button type="button" class="ghost sm st-tip" title="${esc(t.why)}" onclick="Studio.fix(${jsArg(x.id)}, ${i})">${esc(t.from)} → ${esc(t.to)}</button>`).join("")}${!x.ok && !x.cut && x.alt.length && !x.tips.length ? '<span class="field-help">这句两次识别不一致，请听一下</span>' : ""}</div>
      <button type="button" class="ghost sm" aria-pressed="${!!x.ok}" onclick="Studio.edit(${jsArg(x.id)}, {ok: ${!x.ok}})" ${x.cut ? "disabled" : ""}>${x.ok ? "听过了" : "没问题"}</button>
      <button type="button" class="ghost sm" onclick="Studio.edit(${jsArg(x.id)}, {cut: ${!x.cut}})">${x.cut ? "恢复" : "剪掉"}</button></div>`;
  }
  async function start(path, body) { await J(`/${id}${path}`, body); await reload(); drawJob(); clearTimeout(timer); tick(); }
  async function add(file) {
    const fd = new FormData(); fd.append("file", file);
    const say = $("st-file-text"), old = say.innerHTML;
    try { const r = await apiUploadWithProgress("/api/studio/upload", fd, { onProgress: p => { say.textContent = `正在放进来 ${p.percent ?? 0}%`; } }); Studio.open(r.id); }
    catch (e) { fail(e); } finally { say.innerHTML = old; $("st-file").value = ""; }
  }
  $("st-file").addEventListener("change", e => { if (e.target.files[0]) add(e.target.files[0]); });
  return {
    enter,
    open(n) { id = n; one = null; form = { ...form, title: "", first: "", last: "" }; reload().catch(fail); },
    back() { id = 0; one = null; sound?.pause(); $("st-one").innerHTML = ""; reload().catch(fail); },
    local: () => act("打开中", async () => { const r = await J("/local", { path: $("st-path").value }); $("st-path").value = ""; Studio.open(r.id); }),
    async remove(n) { if (await uiConfirm({ title: "删除这个视频项目", message: "文稿和成片会一起删掉。放进来的那一份视频也会删，你电脑上原来的文件不受影响。", okText: "删除", danger: true })) { await api("/api/studio/" + n, { method: "DELETE" }).catch(fail); reload(); } },
    meta: b => J("/" + id, b, "PATCH").then(r => { one = r; }).catch(fail),
    async transcribe() { if (one.lines.length && !await uiConfirm({ title: "重新转写", message: "现在的文稿和改动会被换掉。", okText: "重新转写" })) return; act("提交中", () => start("/transcribe")); },
    typos: () => act("提交中", () => start("/typos")),
    clips: () => act("提交中", () => start("/clips", {})),
    stop: () => act("", () => J(`/${id}/stop`)),
    set(k, v) { form[k] = ["title", "first", "last", "shape"].includes(k) ? v : ["captions", "notice"].includes(k) ? v === "true" || v === true : Number(v); if (["shape", "voice", "notice"].includes(k)) drawOne(); },
    async edit(x, change) {
      const row = one.lines.find(l => l.id === x), old = { ...row };
      try {
        await J(`/${id}/lines`, { changes: [{ id: x, ...change }] }, "PUT");
        Object.assign(row, change); if ("t" in change) row.tips = [];
        if (row.cut && form.first === x) form.first = ""; if (row.cut && form.last === x) form.last = "";
      } catch (e) { fail(e); Object.assign(row, old); }
      const el = document.querySelector(`.st-line[data-id="${x}"]`); if (el) el.outerHTML = line(row);
      if ("cut" in change) for (const k of ["first", "last"]) { const s = $("stf-" + k), o = [...s.options].find(n => n.value === x); if (row.cut) o?.remove(); else if (!o) { drawOne(); break; } s._csSync?.(); }
    },
    fix(x, i) { const row = one.lines.find(l => l.id === x), t = row.tips[i], rest = row.tips.filter((_, n) => n !== i), next = row.t.replace(t.from, () => t.to); Studio.edit(x, { t: next, ok: true }).then(() => { row.tips = rest.filter(r => next.includes(r.from)); const el = document.querySelector(`.st-line[data-id="${x}"]`); if (el) el.outerHTML = line(row); }); },
    hear(a, b = a) { const v = $("st-video"), s = one.lines.find(l => l.id === a), e = one.lines.find(l => l.id === b); if (!s || !e) return; v.currentTime = Math.max(0, s.s / 1000 - 0.1); playEnd = e.e / 1000 + 0.1; v.play(); },
    useClip(i) { const c = one.clips[i]; form = { ...form, title: c.title, first: c.first, last: c.last }; drawOne(); $("stf-title").scrollIntoView({ block: "center" }); toast("已选好这一段，点“生成”", "ok"); },
    render: () => act("提交中", () => start("/render", form)),
    trial: () => act("正在合成", async () => {
      if (!list.models.tts.ready) { await start("/voice-model"); return; }
      const r = await apiFetch("/api/studio/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voice: form.voice, speed: form.speed, text: (one.lines.find(x => !x.cut)?.t || "你好，这是配音的试听。").slice(0, 60) }) });
      if (!r.ok) throw new Error((await r.json()).detail);
      sound?.pause(); sound = new Audio(URL.createObjectURL(await r.blob())); await sound.play();
    }),
    publish: oid => act("正在带过去", async () => {
      const o = one.outputs.find(x => x.id === oid), r = await apiFetch(`/api/studio/${id}/out/${oid}.mp4`);
      if (!r.ok) throw new Error("读不到这个成片");
      const file = new File([await r.blob()], o.title + ".mp4", { type: "video/mp4" });
      switchTab("publish", true); window.CreatorHubWorkbench?.showSection?.("publish", "editor");
      if ($("pub-type").value !== "video") { $("pub-type").value = "video"; $("pub-type")._csSync?.(); onPubType(); }
      pubFilesDT = new DataTransfer(); pubFilesDT.items.add(file); _pubSync();
      if (!$("pub-title").value) { $("pub-title").value = o.title.slice(0, 20); $("pub-title").dispatchEvent(new Event("input", { bubbles: true })); }
      toast(o.dubbed ? "视频已放进发布页。用了 AI 配音，发布时请选择平台的 AI 内容声明" : "视频已放进发布页，填好内容再发布", "ok", 6000);
    }),
  };
})();
window.Studio = Studio;
