/* SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Nodus for Zotero — the OCR section of the sidebar (window.NodusOcrSidebar).
 * A compact view of the OCR Center for the document open in the reader: its text layer, the
 * options (shared with the OCR Center window: same settings, same queue), a start button and
 * the real progress of its job. It also places, under the document card of the other tools,
 * the offer to run OCR when the document has no text (never started on its own).
 */
/* eslint-disable no-undef */
(function () {
  "use strict";
  const NS = window.NodusStore;
  const NI = window.NodusIcons;
  let OS = null, core = null, strings = null;
  function load() {
    if (OS) return true;
    try {
      OS = NS.importModule("ocr-service.sys.mjs").OcrService;
      core = NS.importModule("ocr-core.sys.mjs");
      strings = NS.importModule("ocr-strings.sys.mjs");
      return true;
    } catch (e) { try { Zotero.logError(e); } catch (x) {} return false; }
  }
  const ico = (name, size) => (NI ? NI.svg(name, { size: size || 14 }) : "");
  const t = (k, v) => strings.ocrStrings(OS.language())(k, v);
  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v; // static icons only
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else if (v === true) node.setAttribute(k, "");
      else node.setAttribute(k, String(v));
    }
    for (const c of children.flat(Infinity)) { if (c != null && c !== false) node.append(c instanceof Node ? c : document.createTextNode(String(c))); }
    return node;
  }
  const iconSpan = (name, size) => h("span", { class: "nd-oc-ico", "aria-hidden": "true", html: ico(name, size) });
  const fmtInt = (n) => Number(n || 0).toLocaleString(OS.language() === "es" ? "es-ES" : "en-US");

  // ───────────────────────────── the OCR section
  function mount(root, ctx) {
    if (!load()) { root.textContent = "OCR Center could not load."; return { refresh() {}, destroy() {} }; }
    const view = {
      key: "", summary: null, analyzing: false, engine: null, runScope: null, range: "", outline: null, sectionIdx: [],
      advanced: false, destroyed: false, error: "",
    };
    const unsub = OS.onChange((ev) => {
      if (view.destroyed) return;
      if (ev.kind === "jobs" || ev.kind === "settings") scheduleRender();
      else if (ev.kind === "engine") { view.engine = null; scheduleRender(); }
      else if (ev.kind === "finished") {
        const doc = ctx.doc();
        if (doc && ev.job.libraryID === doc.att.libraryID && ev.job.attachmentKey === doc.att.key) { view.summary = null; refresh(); }
        else scheduleRender();
      } else if (ev.kind === "analysis") {
        const doc = ctx.doc();
        if (doc && (ev.ids || []).includes(doc.att.id)) { view.summary = null; refresh(); }
      }
    });
    let timer = null;
    function scheduleRender() { if (timer) return; timer = setTimeout(() => { timer = null; render(); }, 150); }
    async function refresh() {
      const doc = ctx.doc();
      const key = doc ? doc.key : "";
      if (key !== view.key) { view.key = key; view.summary = null; view.runScope = null; view.range = ""; view.outline = null; view.sectionIdx = []; view.error = ""; }
      try { view.engine = await OS.engine(); } catch (e) {}
      if (doc && doc.att.attachmentContentType === "application/pdf" && !view.summary) {
        const r = await OS.analyze([doc.att.id], { cachedOnly: true }).catch(() => null);
        if (ctx.doc() && ctx.doc().key === key) view.summary = r ? r.get(doc.att.id) : null;
        if (doc && view.outline == null) loadOutline(doc, key);
        // With the engine installed, a document that was never analysed is analysed now (fast, local).
        if (view.engine && view.engine.installed && view.summary && view.summary.approximate && !view.analyzing) analyzeNow();
      }
      render();
    }
    async function loadOutline(doc, key) {
      view.outline = [];
      try {
        const saved = await ctx.loadOutline(doc.att);
        if (view.key !== key) return;
        view.outline = saved && saved.entries ? saved.entries.map((e) => ({ title: e.title, level: Number(e.level) || 0, pageIndex: Number(e.pageIndex) || 0 })) : [];
        scheduleRender();
      } catch (e) {}
    }
    async function analyzeNow() {
      const doc = ctx.doc(); if (!doc) return;
      view.analyzing = true; render();
      try {
        const r = await OS.analyze([doc.att.id], { force: true });
        if (ctx.doc() && ctx.doc().key === doc.key) view.summary = r.get(doc.att.id) || null;
      } catch (e) { view.error = OS.errorText(e); }
      view.analyzing = false; render();
    }
    function picker(items, value, onChange, label) {
      const host = h("div");
      ctx.makePicker(host, { items, value, onChange, ariaLabel: label, search: items.length > 8 });
      return host;
    }
    function row(label, ...content) { return h("div", { class: "nd-set-row" }, label ? h("div", { class: "nd-set-label", text: label }) : null, content); }
    function check(key, label, s, hint) {
      return h("label", { class: "nd-check" }, h("input", { type: "checkbox", checked: s[key] || null, onchange: (e) => OS.setSettings({ [key]: e.target.checked }) }),
        h("span", null, label, hint ? h("span", { class: "nd-set-hint", style: "display:block", text: hint }) : null));
    }
    function stat(label, value, cls) { return h("div", { class: "nd-oc-stat" + (cls ? " " + cls : "") }, h("b", { text: value }), h("span", { text: label })); }
    function statusBlock() {
      const s = view.summary;
      const parts = [];
      const st = s ? s.state : "unknown";
      parts.push(h("div", { class: "nd-oc-layer-row" },
        h("span", { class: "nd-set-label", text: t("sb.layer") }),
        h("span", { class: "nd-oc-pill nd-oc-st-" + st, title: t("state." + st + ".d") }, (s && s.approximate && st !== "unknown" ? "≈ " : "") + t("state." + st)),
        view.engine && view.engine.installed && (!s || s.approximate) ? h("button", { type: "button", class: "nd-oc-link", disabled: view.analyzing || null, onclick: analyzeNow }, view.analyzing ? t("sb.analyzing") : t("sb.analyze")) : null));
      if (s && !s.approximate && s.pages) {
        parts.push(h("div", { class: "nd-oc-stats" },
          stat(t("sb.pages"), fmtInt(s.pages)),
          stat(t("sb.withText"), fmtInt(s.usable)),
          stat(t("sb.needs"), fmtInt((s.needs || []).length), (s.needs || []).length ? "nd-oc-stat--accent" : ""),
          (s.suspect || []).length ? stat(t("sb.suspect"), fmtInt(s.suspect.length), "nd-oc-stat--warn") : null));
      } else if (s && s.approximate && s.pages) {
        parts.push(h("div", { class: "nd-set-hint", text: t("sb.pages") + ": " + fmtInt(s.pages) + " · " + t("state.approx") }));
      }
      if (s && s.signed) parts.push(h("div", { class: "nd-set-hint nd-set-hint--warn", text: t("sb.signed") }));
      if (s && (s.encrypted || s.state === "inaccessible")) parts.push(h("div", { class: "nd-set-hint nd-set-hint--warn", text: s.encrypted ? t("sb.encrypted") : t("state.inaccessible.d") }));
      if (view.error) parts.push(h("div", { class: "nd-set-hint nd-set-hint--warn", text: view.error }));
      return h("div", { class: "nd-set nd-oc-card" }, h("div", { class: "nd-set-body" }, h("div", { class: "nd-set-row" }, parts)));
    }
    function optionsBlock(doc, s) {
      const e = view.engine || { installed: false, rapidSizes: [], engines: [] };
      const engineItems = core.ENGINE_IDS.map((id) => {
        const def = core.ENGINES[id];
        const installed = def.family === "tesseract" ? e.installed : (e.rapidSizes || []).includes(def.size);
        return { value: id, label: t("engine." + id), sub: installed ? t("engine." + id + ".d") : t("engine.notInstalled") };
      });
      const langs = h("div", { class: "nd-oc-chips" },
        s.languages.map((code) => h("span", { class: "nd-oc-chip" }, core.languageName(code, OS.language()),
          s.languages.length > 1 ? h("button", { type: "button", "aria-label": t("o.removeLanguage", { lang: core.languageName(code, OS.language()) }), html: ico("x", 11), onclick: () => OS.setSettings({ languages: s.languages.filter((c) => c !== code) }) }) : null)));
      const addLang = s.languages.length < 5 ? picker([{ value: "", label: t("o.addLanguage") }, ...core.OCR_LANGUAGES.filter((l) => !s.languages.includes(l.code)).map((l) => ({ value: l.code, label: core.languageName(l.code, OS.language()), sub: l.code }))], "",
        (v) => { if (v) OS.setSettings({ languages: [...s.languages, v] }); }, t("o.addLanguage")) : null;
      const prof = h("div", { class: "nd-seg", role: "group", "aria-label": t("o.profile") }, core.PROFILES.map((p) => h("button", {
        type: "button", class: "nd-seg-btn" + (s.profile === p ? " nd-seg-btn--active" : ""), title: t("profile." + p + ".d"), "aria-pressed": String(s.profile === p),
        onclick: () => { const patch = { profile: p }; if (p === "low") patch.engine = "tesseract-fast"; else if (p === "accurate") patch.engine = core.profileEngine(p, s.engine, e.engines); OS.setSettings(patch); },
      }, t("profile." + p))));
      const b = OS.budget(s.engine);
      const scope = view.runScope || s.scope;
      const scopeItems = ["missing", "all", "redo", "current", "range", "sections"].filter((x) => x !== "sections" || (view.outline && view.outline.length)).map((x) => ({ value: x, label: t("scope." + x) }));
      const scopeExtra = scope === "range" ? h("input", { class: "nd-oc-input", type: "text", value: view.range, placeholder: t("scope.rangePlaceholder"), "aria-label": t("scope.range"), oninput: (ev) => { view.range = ev.target.value; } })
        : scope === "current" ? h("div", { class: "nd-set-hint", text: t("text.page") + " " + (ctx.currentPage() || "—") })
          : scope === "sections" && view.outline && view.outline.length ? h("div", { class: "nd-oc-sections" }, view.outline.map((entry, i) => h("label", { class: "nd-check", style: "padding-left:" + entry.level * 10 + "px" },
            h("input", { type: "checkbox", checked: view.sectionIdx.includes(i) || null, onchange: (ev) => { view.sectionIdx = ev.target.checked ? [...view.sectionIdx, i] : view.sectionIdx.filter((x) => x !== i); } }),
            h("span", { text: entry.title + " · p. " + (entry.pageIndex + 1) })))) : h("div", { class: "nd-set-hint", text: t("scope." + scope + ".d") });
      const destItems = core.DESTINATIONS.map((d) => ({ value: d, label: t("dest." + d) }));
      const name = core.resultFileName(doc.att.attachmentFilename || doc.title);
      const advanced = h("details", { class: "nd-set-more nd-oc-adv", open: view.advanced || null, ontoggle: (ev) => { view.advanced = ev.target.open; } },
        h("summary", { text: t("o.advanced") }),
        h("div", { class: "nd-oc-adv-body" },
          h("div", { class: "nd-set-label", text: t("o.dpi") }),
          picker(core.DPI_CHOICES.map((d) => ({ value: String(d), label: t("dpi." + d) })), String(s.dpi), (v) => OS.setSettings({ dpi: Number(v) }), t("o.dpi")),
          check("denoise", t("o.denoise"), s, t("o.denoiseHint")),
          check("rotate", t("o.rotate"), s, t("o.visualWarn")),
          check("deskew", t("o.deskew"), s, t("o.visualWarn")),
          check("optimize", t("o.optimize"), s, t("o.optimizeHint")),
          s.profile === "custom" ? h("div", { class: "nd-oc-numbers" },
            h("label", null, h("span", { class: "nd-set-hint", text: t("o.workers") }), h("input", { class: "nd-oc-input", type: "number", min: "1", max: "16", value: String(b.workers), onchange: (ev) => OS.setSettings({ workers: Number(ev.target.value) || 1 }) })),
            h("label", null, h("span", { class: "nd-set-hint", text: t("o.documents") }), h("input", { class: "nd-oc-input", type: "number", min: "1", max: "4", value: String(b.documents), onchange: (ev) => OS.setSettings({ documents: Number(ev.target.value) || 1 }) }))) : null,
          h("div", { class: "nd-set-hint", text: t("o.budget", { workers: b.workers, documents: b.documents, ram: core.formatBytes(b.estimatedRam, OS.language()) }) })));
      return h("div", { class: "nd-set nd-oc-card" }, h("div", { class: "nd-set-body" },
        row(t("o.engine"), picker(engineItems, s.engine, (v) => OS.setSettings({ engine: v }), t("o.engine")),
          !core.engineReads(s.engine, s.languages) ? h("div", { class: "nd-set-hint nd-set-hint--warn", text: t("engine.cantRead", { engine: t("engine." + s.engine), langs: s.languages.map((c) => core.languageName(c, OS.language())).join(", ") }) }) : null),
        row(t("o.languages"), langs, addLang),
        row(t("o.profile"), prof),
        row(t("o.scope"), picker(scopeItems, scope, (v) => { if (["missing", "all", "redo"].includes(v)) { view.runScope = null; OS.setSettings({ scope: v }); } else { view.runScope = v; render(); } }, t("o.scope")), scopeExtra),
        row(t("o.destination"), picker(destItems, s.destination, (v) => OS.setSettings({ destination: v }), t("o.destination")),
          h("div", { class: "nd-set-hint", text: s.destination === "attach" ? t("dest.attach.d", { name }) : t("dest." + s.destination + ".d") }),
          s.destination === "replace" ? h("div", { class: "nd-set-hint nd-set-hint--warn", text: t("dest.replaceWarn") }) : null,
          s.destination === "text" ? picker(core.TEXT_FORMATS.map((f) => ({ value: f, label: t("fmt." + f) })), s.textFormat, (v) => OS.setSettings({ textFormat: v }), t("o.textFormat")) : null,
          check("createNote", t("o.createNote"), s), check("openResult", t("o.openResult"), s)),
        h("div", { class: "nd-set-row" }, advanced)));
    }
    function jobBlock(doc, job) {
      const p = job.progress || {};
      const running = job.status === "running";
      const pct = Math.round(Number(p.overall) || 0);
      const eta = running ? core.remainingSeconds(p, Date.now()) : null;
      const line = running
        ? t("ph." + (p.phase || "preparing")) + (p.phase === "recognising" && p.total ? " · " + t("q.pages", { done: fmtInt(Math.floor(p.done)), total: fmtInt(p.total) }) : "") + (eta != null ? " · " + t("q.eta", { time: core.formatDuration(eta) }) : "")
        : t("st.queued");
      return h("div", { class: "nd-set nd-oc-card" }, h("div", { class: "nd-set-body" }, h("div", { class: "nd-set-row" },
        h("div", { class: "nd-oc-job-line" }, h("b", { text: running ? t("sb.running", { pct }) : t("st.queued") }), h("span", { class: "nd-set-hint", text: line })),
        h("div", { class: "nd-oc-bar" + (running && !pct ? " nd-oc-bar--busy" : ""), role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) }, h("span", { style: "width:" + pct + "%" })),
        h("div", { class: "nd-oc-actions" },
          h("button", { type: "button", class: "nd-btn-ghost", onclick: () => OS.openCenter({ tab: "queue" }) }, t("sb.queue")),
          h("button", { type: "button", class: "nd-danger", onclick: async () => { if (await ctx.confirm(t("q.cancelConfirm", { title: job.title }), t("q.cancel"))) OS.cancel(job.id); } }, t("q.cancel"))))));
    }
    function doneBlock(doc, job) {
      const r = job.result || {};
      const page = ctx.currentPage();
      const location = page ? { pageIndex: page - 1 } : null;
      const notes = (r.notices || []).filter((c) => c === "REPLACE_BLOCKED").map((c) => t("notice." + c));
      return h("div", { class: "nd-set nd-oc-card nd-oc-done" }, h("div", { class: "nd-set-body" }, h("div", { class: "nd-set-row" },
        h("div", { class: "nd-oc-job-line" }, iconSpan("check", 14), h("b", { text: t("sb.done") }), job.seconds ? h("span", { class: "nd-set-hint", text: t("q.took", { time: core.formatDuration(job.seconds) }) }) : null),
        notes.map((n) => h("div", { class: "nd-set-hint", text: n })),
        h("div", { class: "nd-oc-actions" },
          r.destination === "replace" ? h("button", { type: "button", class: "nd-btn-primary", onclick: async () => { await OS.reloadReaders(r.attachmentID); ctx.toast(t("sb.reloaded")); } }, t("sb.reload")) : null,
          r.destination === "attach" && r.attachmentID ? h("button", { type: "button", class: "nd-btn-primary", onclick: () => OS.openAttachment(r.attachmentID, location) }, t("sb.openResult")) : null,
          r.documentId && r.destination !== "attach" && r.destination !== "replace" ? h("button", { type: "button", class: "nd-btn-primary", onclick: () => OS.openDocument(r.documentId).catch((e) => ctx.toast(OS.errorText(e))) }, t("q.open")) : null))));
    }
    function render() {
      if (view.destroyed) return;
      const doc = ctx.doc();
      const s = OS.settings();
      const e = view.engine;
      root.replaceChildren();
      if (!doc) { root.append(h("p", { class: "nd-set-hint nd-oc-empty", text: t("sb.noDoc") })); return footer(); }
      if (doc.att.attachmentContentType !== "application/pdf") { root.append(h("p", { class: "nd-set-hint nd-oc-empty", text: t("sb.notPdf") })); return footer(); }
      root.append(statusBlock());
      if (e && !e.installed) {
        root.append(h("div", { class: "nd-set nd-oc-card" }, h("div", { class: "nd-set-body" }, h("div", { class: "nd-set-row" },
          h("div", { class: "nd-set-hint", text: e.supported ? t("sb.installHint") : t("s.reason." + (e.reason || "platform"), { platform: e.platform }) }),
          e.supported ? h("button", { type: "button", class: "nd-lp-markbtn", onclick: () => OS.openCenter({ tab: "settings" }) }, iconSpan("download", 14), t("sb.install")) : null))));
      }
      const job = OS.jobFor(doc.att.libraryID, doc.att.key);
      if (job && (job.status === "running" || job.status === "queued")) root.append(jobBlock(doc, job));
      else {
        if (job && job.status === "done" && job.finishedAt && Date.now() - job.finishedAt < 6 * 3600e3) root.append(doneBlock(doc, job));
        if (job && job.status === "failed" && job.error) root.append(h("div", { class: "nd-set-hint nd-set-hint--warn", text: OS.errorText(job.error) }));
        root.append(optionsBlock(doc, s));
        const blocked = view.summary && (view.summary.encrypted || view.summary.state === "inaccessible");
        root.append(h("button", { type: "button", class: "nd-lp-markbtn nd-oc-start", disabled: !(e && e.installed) || blocked || null, onclick: () => start(doc) }, iconSpan("scan-text", 15), t("sb.start")));
      }
      footer();
    }
    function footer() {
      const n = OS.activeCount();
      root.append(h("div", { class: "nd-oc-footer" },
        h("button", { type: "button", class: "nd-oc-link", onclick: () => OS.openCenter({ tab: "queue" }) }, iconSpan("hourglass", 13), n ? t("sb.queueLink", { n }) : t("sb.queueEmpty")),
        h("button", { type: "button", class: "nd-oc-link", onclick: () => { const doc = ctx.doc(); OS.openCenter({ itemIDs: doc ? [doc.att.id] : [], tab: "ocr" }); } }, iconSpan("external", 13), t("sb.openCenter"))));
    }
    async function start(doc) {
      view.error = "";
      const s = OS.settings();
      const scope = view.runScope || s.scope;
      const sum = view.summary;
      if (sum && sum.signed && !(await ctx.confirm(t("sig.text", { n: 1 }), t("sig.ok")))) return;
      const spec = {
        libraryID: doc.att.libraryID, itemKey: doc.parent ? doc.parent.key : "", attachmentKey: doc.att.key, title: doc.title, fileName: doc.att.attachmentFilename || "",
        engine: s.engine, scope, origin: "sidebar", invalidateSignatures: !!(sum && sum.signed), pageCount: sum ? sum.pages : 0,
      };
      let itemLanguage = "";
      try { itemLanguage = doc.parent ? doc.parent.getField("language") : ""; } catch (e) {}
      const choice = s.autoLanguage ? core.chooseLanguages({ itemLanguage, sample: "", fallback: s.languages }) : { languages: s.languages, source: "default" };
      spec.languages = choice.source === "metadata" ? choice.languages : s.languages;
      spec.languageSource = choice.source === "metadata" ? "metadata" : "default";
      if (scope === "current") { spec.current = ctx.currentPage(); spec.scopeLabel = t("scope.current") + " · " + spec.current; }
      if (scope === "range") {
        const r = core.parsePageRange(view.range, sum ? sum.pages : 0);
        if (!r.ok) { view.error = t("err.OCR_BAD_PAGES"); render(); return; }
        spec.range = view.range; spec.scopeLabel = "pp. " + r.spec;
      }
      if (scope === "sections") {
        if (!view.sectionIdx.length) { view.error = t("err.OCR_BAD_PAGES"); render(); return; }
        const total = sum ? sum.pages : 0;
        spec.sections = view.sectionIdx.map((i) => { const r = window.NodusOutline.entryRange(view.outline, i, total); return { start: r.startPage, end: r.endPage }; });
        spec.scopeLabel = view.sectionIdx.map((i) => view.outline[i].title).join(" · ").slice(0, 180);
      }
      if (sum && !sum.approximate && sum.pages) {
        const sel = core.selectPages(sum, { scope, range: spec.range, current: spec.current, sections: spec.sections });
        if (sel.error === "nothing-to-do") { view.error = (sum.suspect || []).length && scope === "missing" ? t("o.suspectRedo", { n: sum.suspect.length }) : t("o.nothingNeeded"); render(); return; }
      }
      const resumeTool = pendingToolFor(doc.att.libraryID, doc.att.key);
      if (resumeTool) spec.resume = { tool: resumeTool };
      const ok = await ensureLanguages(spec, ctx);
      if (!ok) return;
      try { await OS.enqueue([spec]); } catch (e) { view.error = OS.errorText(e); }
      render();
    }
    root.classList.add("nd-oc");
    refresh();
    return {
      refresh,
      destroy() { view.destroyed = true; try { unsub(); } catch (e) {} clearTimeout(timer); root.replaceChildren(); },
    };
  }
  // Language files the job needs and that are not installed yet: download them after a
  // confirmation that names them and their size.
  async function ensureLanguages(spec, ctx) {
    const def = core.ENGINES[spec.engine];
    if (!core.engineReads(spec.engine, spec.languages)) { ctx.toast(t("err.OCR_ENGINE_LANGUAGE")); return false; }
    if (def.family !== "tesseract") return true;
    const e = await OS.engine();
    const missing = spec.languages.filter((c) => !(e.languages[def.data] || []).includes(c));
    if (!missing.length) return true;
    const catalog = await OS.languageCatalog();
    const size = missing.reduce((n, c) => n + ((catalog.find((x) => x.variant === def.data && x.code === c) || {}).size || 0), 0);
    const names = missing.map((c) => core.languageName(c, OS.language())).join(", ");
    if (!(await ctx.confirm(t("lang.missingText", { variant: "tessdata_" + def.data }) + "\n\n" + names + " · " + core.formatBytes(size, OS.language()), t("lang.download")))) return false;
    for (const code of missing) {
      try { await OS.install("language", { variant: def.data, code }); } catch (err) { ctx.toast(OS.errorText(err)); return false; }
    }
    return true;
  }

  // ───────────────────────────── the offer in the other tools
  // Under a tool's document card: when the open PDF has pages without text, an offer to run
  // OCR (and then come back to the tool). Nothing starts without a click.
  const dismissed = new Set();
  const pendingResume = new Map(); // "libraryID:key" → tool
  let offerListener = null;
  function toolLabel(tool, ctx) { return ctx.toolName ? ctx.toolName(tool) : tool; }
  async function syncOffer(card, ctx) {
    if (!card || !load()) return;
    const panel = card.closest(".nd-panel");
    const tool = panel ? panel.getAttribute("data-panel") : "";
    let box = card.nextElementSibling && card.nextElementSibling.classList.contains("nd-oc-offer") ? card.nextElementSibling : null;
    const doc = ctx.doc();
    const remove = () => { if (box) box.remove(); };
    if (!tool || tool === "ocr" || !doc || doc.att.attachmentContentType !== "application/pdf") return remove();
    const key = doc.att.libraryID + ":" + doc.att.key;
    if (dismissed.has(key)) return remove();
    const r = await OS.analyze([doc.att.id], { cachedOnly: true }).catch(() => null);
    const s = r && r.get(doc.att.id);
    const current = ctx.doc();
    if (!current || current.key !== doc.key) return;
    box = card.nextElementSibling && card.nextElementSibling.classList.contains("nd-oc-offer") ? card.nextElementSibling : null;
    const job = OS.jobFor(doc.att.libraryID, doc.att.key);
    const active = job && (job.status === "queued" || job.status === "running");
    // An approximate state is only an index estimate: never offer OCR from it. The
    // real, cached per-page analysis is what can say that pages truly lack text.
    if (!active && !(s && !s.approximate && core.needsOcr(s))) return remove();
    if (!box) { box = h("div", { class: "nd-oc-offer", role: "note" }); card.after(box); }
    const name = toolLabel(tool, ctx);
    box.replaceChildren();
    if (active) {
      box.append(iconSpan("scan-text", 15), h("div", { class: "nd-oc-offer-body" },
        h("span", { text: t("offer.waiting", { pct: Math.round((job.progress && job.progress.overall) || 0), tool: name }) }),
        h("div", { class: "nd-oc-actions" }, h("button", { type: "button", class: "nd-oc-link", onclick: () => ctx.switchTab("ocr") }, t("sb.queue")))));
      return;
    }
    const partial = s.state === "partial";
    box.append(iconSpan("scan-text", 15), h("div", { class: "nd-oc-offer-body" },
      h("b", { text: partial ? t("offer.partial", { n: (s.needs || []).length, tool: name }) : t("offer.title") }),
      partial ? null : h("span", { text: t("offer.text", { tool: name }) }),
      h("div", { class: "nd-oc-actions" },
        h("button", { type: "button", class: "nd-btn-primary", onclick: () => { pendingResume.set(key, tool); ctx.switchTab("ocr"); } }, t("offer.runResume")),
        h("button", { type: "button", class: "nd-btn-ghost", onclick: () => { dismissed.add(key); box.remove(); } }, t("offer.dismiss")))));
  }
  // After a job started from an offer finishes, return to the tool on the recognised file:
  // the new attachment (opened at the same page) or the original reloaded in place.
  function watchResume(ctx) {
    if (!load() || offerListener) return;
    offerListener = OS.onChange(async (ev) => {
      if (ev.kind === "jobs") {
        // A job for a pending offer was enqueued: remember the tool on the job's own key.
        return;
      }
      if (ev.kind !== "finished") return;
      const job = ev.job;
      const key = job.libraryID + ":" + job.attachmentKey;
      const tool = pendingResume.get(key) || (job.resume && job.resume.tool) || "";
      if (!tool) return;
      pendingResume.delete(key);
      const r = job.result || {};
      const page = ctx.currentPage();
      try {
        if (r.destination === "attach" && r.attachmentID) await OS.openAttachment(r.attachmentID, page ? { pageIndex: page - 1 } : null);
        else if (r.destination === "replace") await OS.reloadReaders(r.attachmentID);
      } catch (e) {}
      setTimeout(() => { ctx.switchTab(tool); ctx.toast(t("offer.resumeAction", { tool: toolLabel(tool, ctx) })); }, 900);
    });
  }
  function stopWatching() { if (offerListener) { try { offerListener(); } catch (e) {} offerListener = null; } }
  function pendingToolFor(libraryID, key) { return pendingResume.get(libraryID + ":" + key) || ""; }

  window.NodusOcrSidebar = { mount, syncOffer, watchResume, stopWatching, pendingToolFor, activeCount: () => (load() ? OS.activeCount() : 0), onChange: (fn) => (load() ? OS.onChange(fn) : () => {}) };
})();
