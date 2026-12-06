/* SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Nodus for Zotero — OCR Center window (ocr-center.html).
 * The engines, the queue, the settings and the results live in ocr-service.sys.mjs for the
 * whole Zotero session; this window (like the sidebar's OCR section) only shows them and asks
 * for actions, so closing it never stops a job. Its language is always the Nodus one.
 */
/* eslint-disable no-undef */
(function () {
  "use strict";
  const { Zotero } = ChromeUtils.importESModule("chrome://zotero/content/zotero.mjs");
  const NS = window.NodusStore;
  const NO = window.NodusOutline;
  const NI = window.NodusIcons;
  let OS, core, strings;
  try {
    OS = NS.importModule("ocr-service.sys.mjs").OcrService;
    core = NS.importModule("ocr-core.sys.mjs");
    strings = NS.importModule("ocr-strings.sys.mjs");
  } catch (e) {
    Zotero.logError(e);
    document.body.textContent = "Nodus for Zotero: the OCR Center could not load (" + (e && e.message) + ").";
    return;
  }

  // ───────────────────────────── basics
  const $ = (sel, root) => (root || document).querySelector(sel);
  let lang = OS.language();
  let t = strings.ocrStrings(lang);
  const ico = (name, size) => (NI ? NI.svg(name, { size: size || 16 }) : "");
  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v; // static icons only
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(node.dataset, v);
      else if (v === true) node.setAttribute(k, "");
      else node.setAttribute(k, String(v));
    }
    for (const child of children.flat(Infinity)) {
      if (child == null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }
  const icon = (name, size) => h("span", { class: "tc-ico", "aria-hidden": "true", html: ico(name, size) });
  const langName = (code) => core.languageName(code, lang);
  const engineName = (id) => t("engine." + id);
  const fmtDate = (ms) => { try { return new Intl.DateTimeFormat(lang === "es" ? "es-ES" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms)); } catch (e) { return ""; } };
  const fmtInt = (n) => Number(n || 0).toLocaleString(lang === "es" ? "es-ES" : "en-US");
  const bytes = (n) => (Number(n) > 0 ? core.formatBytes(n, lang) : "—");
  const duration = (s) => core.formatDuration(s, lang);
  const errText = (e) => strings.errorText(t, e);
  const collator = () => new Intl.Collator(lang, { numeric: true, sensitivity: "base" });

  // ───────────────────────────── accent (Settings → General of the sidebar)
  function accentRgb(hex) { const n = parseInt(String(hex).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const lumOf = (hex) => accentRgb(hex).map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const mixWhite = (hex, a) => "#" + accentRgb(hex).map((c) => Math.round(c + (255 - c) * a).toString(16).padStart(2, "0")).join("");
  function contrast(a, b) { const [x, y] = [lumOf(a), lumOf(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); }
  function applyAccent() {
    const hex = (NS.normalizeHex && NS.normalizeHex(NS.getAccent && NS.getAccent())) || "#cc2936";
    const root = document.documentElement.style;
    root.setProperty("--nd-accent", hex);
    root.setProperty("--nd-accent-rgb", accentRgb(hex).join(", "));
    const L = lumOf(hex);
    root.setProperty("--nd-on-accent", 1.05 / (L + 0.05) >= (L + 0.05) / 0.05 ? "#ffffff" : "#111827");
    let dark = mixWhite(hex, 0.85);
    for (let a = 0; a <= 0.85; a += 0.05) { const c = mixWhite(hex, a); if (contrast(c, "#1c1c22") >= 4.5) { dark = c; break; } }
    root.setProperty("--nd-accent-dark-text", dark);
    const shades = [mixWhite(hex, 0.78), mixWhite(hex, 0.45), mixWhite(hex, 0.18)];
    const mark = $("#tc-mark");
    if (mark) {
      mark.innerHTML = '<svg width="15" height="15" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="ocg" x1="14" y1="10" x2="50" y2="54" gradientUnits="userSpaceOnUse">'
        + '<stop offset="0" stop-color="' + shades[0] + '"/><stop offset="0.45" stop-color="' + shades[1] + '"/><stop offset="1" stop-color="' + hex + '"/></linearGradient></defs>'
        + '<path d="M18 48V16L46 48V16" fill="none" stroke="url(#ocg)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>'
        + '<circle cx="18" cy="16" r="6.5" fill="' + shades[0] + '"/><circle cx="18" cy="48" r="6.5" fill="' + shades[1] + '"/><circle cx="46" cy="48" r="6.5" fill="' + shades[2] + '"/><circle cx="46" cy="16" r="6.5" fill="' + hex + '"/></svg>';
    }
  }

  // ───────────────────────────── toast, modals, menus
  let toastTimer = null;
  function toast(text, bad) {
    const el = $("#tc-toast");
    el.textContent = text;
    el.className = "tc-toast" + (bad ? " tc-toast--bad" : "");
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 6500 : 3200);
  }
  function modal({ title, body, buttons, wide, onOpen }) {
    return new Promise((resolve) => {
      const root = $("#tc-modal-root");
      const previous = document.activeElement;
      let done = false;
      const close = (value) => {
        if (done) return; done = true;
        back.remove(); document.removeEventListener("keydown", onKey, true);
        try { previous && previous.focus(); } catch (e) {}
        resolve(value);
      };
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); close(null); }
        if (e.key === "Tab") {
          const f = [...box.querySelectorAll("button, input, select, textarea, a[href]")].filter((n) => !n.disabled && n.offsetParent);
          if (!f.length) return;
          const i = f.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
      };
      const actions = h("div", { class: "tc-modal-actions" }, (buttons || [{ label: t("c.close"), value: true }]).map((b) =>
        h("button", { type: "button", class: "tc-btn" + (b.kind ? " tc-btn--" + b.kind : ""), onclick: () => close(typeof b.value === "function" ? b.value() : b.value) }, b.label)));
      const box = h("div", { class: "tc-modal" + (wide ? " tc-modal--wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title },
        h("h2", { text: title }), body, actions);
      const back = h("div", { class: "tc-modal-back", onmousedown: (e) => { if (e.target === back) close(null); } }, box);
      root.append(back);
      document.addEventListener("keydown", onKey, true);
      if (onOpen) onOpen(box, close);
      const focus = box.querySelector("input, select") || actions.lastElementChild;
      if (focus) focus.focus();
    });
  }
  const confirmModal = (title, text, okLabel, danger) => modal({
    title, body: h("div", { class: "tc-section" }, h("p", { text })),
    buttons: [{ label: t("c.cancel"), value: false }, { label: okLabel, value: true, kind: danger ? "danger-solid" : "primary" }],
  });
  async function attempt(fn, okText) {
    try { const r = await fn(); if (okText) toast(okText); return r; } catch (e) { Zotero.logError(e); toast(errText(e), true); return undefined; }
  }
  let openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
  function showMenu(anchor, items) {
    closeMenu();
    const menu = h("div", { class: "tc-menu", role: "menu" }, items.filter(Boolean).map((it) => it === "-" ? h("hr") :
      h("button", { type: "button", role: "menuitem", class: it.bad ? "tc-bad" : "", disabled: it.disabled || null, onclick: () => { closeMenu(); it.run(); } }, icon(it.icon), h("span", { class: "tc-ellipsis", text: it.label }))));
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth, hgt = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + "px";
    menu.style.top = (r.bottom + 4 + hgt > window.innerHeight ? Math.max(8, r.top - hgt - 4) : r.bottom + 4) + "px";
    openMenu = menu;
    const first = menu.querySelector("button:not(:disabled)"); if (first) first.focus();
  }
  document.addEventListener("mousedown", (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openMenu) closeMenu(); });

  // ───────────────────────────── dropdowns
  // A top-level chrome window draws no <select> popup: every <select> keeps its element (value,
  // options, change events) behind a button that opens this list (as in the Translation Center).
  const selectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const selectIndex = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex");
  const fold = (text) => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase();
  let openList = null;
  function closeList(refocus) {
    if (!openList) return;
    const { pop, button } = openList;
    openList = null;
    pop.remove();
    button.setAttribute("aria-expanded", "false");
    if (refocus && button.isConnected) button.focus();
  }
  function chooseOption(sel, index) {
    if (index < 0 || index === selectIndex.get.call(sel)) return;
    selectIndex.set.call(sel, index);
    sel._ndSync();
    sel.dispatchEvent(new Event("input", { bubbles: true }));
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function openSelect(sel, button) {
    closeMenu();
    closeList(false);
    const current = selectIndex.get.call(sel);
    const entries = [];
    for (const child of sel.children) {
      if (child.tagName === "OPTGROUP") {
        entries.push({ heading: child.label });
        for (const opt of child.children) if (opt.tagName === "OPTION" && !opt.hidden) entries.push({ opt });
      } else if (child.tagName === "OPTION" && !child.hidden) entries.push({ opt: child });
    }
    const count = entries.filter((e) => e.opt).length;
    if (!count) return;
    const searchable = sel.dataset.search === "on" || (sel.dataset.search !== "off" && count >= 9);
    const pop = h("div", { class: "tc-dd-menu" });
    let search = null;
    if (searchable) {
      search = h("input", { type: "search", placeholder: t("dd.search"), "aria-label": t("dd.search") });
      pop.append(h("div", { class: "tc-dd-search" }, search));
    }
    const list = h("div", { class: "tc-dd-items", role: "listbox" });
    pop.append(list);
    const rows = () => [...list.querySelectorAll(".tc-dd-item:not(:disabled)")];
    const render = () => {
      list.textContent = "";
      const words = search ? fold(search.value).split(/\s+/).filter(Boolean) : [];
      const hit = (opt) => !words.length || words.every((w) => fold(opt.textContent + " " + (opt.dataset.sub || "") + " " + (opt.value || "")).includes(w));
      let heading = null, shown = 0;
      for (const e of entries) {
        if (e.heading != null) { heading = e.heading; continue; }
        if (!hit(e.opt)) continue;
        if (heading != null) { list.append(h("div", { class: "tc-dd-group", role: "presentation", text: heading })); heading = null; }
        const opt = e.opt, selected = opt.index === current;
        list.append(h("button", {
          type: "button", role: "option", class: "tc-dd-item" + (selected ? " tc-dd-item--sel" : ""), "aria-selected": selected ? "true" : "false", disabled: opt.disabled || null,
          onclick: () => { closeList(true); chooseOption(sel, opt.index); },
        }, h("span", { class: "tc-dd-item-txt" }, h("span", { class: "tc-dd-item-title", text: opt.textContent }), opt.dataset.sub ? h("span", { class: "tc-dd-item-sub", text: opt.dataset.sub }) : null),
          h("span", { class: "tc-dd-check", "aria-hidden": "true", html: selected ? ico("check", 14) : "" })));
        shown++;
      }
      if (!shown) list.append(h("div", { class: "tc-dd-empty", text: t("dd.noMatch") }));
    };
    render();
    document.body.append(pop);
    const r = button.getBoundingClientRect();
    const width = Math.min(window.innerWidth - 16, Math.max(r.width, 240));
    pop.style.width = width + "px";
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const down = below >= Math.min(pop.scrollHeight, 280) || below >= above;
    pop.style.maxHeight = Math.max(140, Math.min(420, down ? below : above)) + "px";
    const hgt = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left)) + "px";
    pop.style.top = (down ? r.bottom + 4 : Math.max(8, r.top - hgt - 4)) + "px";
    openList = { pop, button, sel };
    button.setAttribute("aria-expanded", "true");
    const chosen = list.querySelector(".tc-dd-item--sel");
    if (chosen) chosen.scrollIntoView({ block: "nearest" });
    if (search) search.focus(); else (chosen && !chosen.disabled ? chosen : rows()[0] || button).focus();
    const move = (from, step) => {
      const all = rows();
      if (!all.length) return;
      const at = all.indexOf(from);
      if (at === 0 && step < 0 && search) { search.focus(); return; }
      const next = at < 0 ? all[step > 0 ? 0 : all.length - 1] : all[Math.max(0, Math.min(all.length - 1, at + step))];
      next.focus(); next.scrollIntoView({ block: "nearest" });
    };
    if (search) {
      search.addEventListener("input", render);
      search.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); move(null, 1); }
        else if (e.key === "Enter") { e.preventDefault(); const first = rows()[0]; if (first) first.click(); }
      });
    }
    pop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeList(true); return; }
      if (e.key === "Tab") { closeList(false); return; }
      if (e.target === search) return;
      if (e.key === "ArrowDown") { e.preventDefault(); move(e.target, 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); move(e.target, -1); }
    });
  }
  function enhanceSelect(sel) {
    if (sel._ndSync || !sel.isConnected || sel.multiple || sel.size > 1) return;
    const label = h("span", { class: "tc-dd-label" });
    const button = h("button", { type: "button", class: (sel.className + " tc-dd").trim(), "aria-haspopup": "listbox", "aria-expanded": "false" },
      label, h("span", { class: "tc-dd-chevron", "aria-hidden": "true", html: ico("chevron", 13) }));
    sel._ndSync = () => {
      const opt = sel.options[selectIndex.get.call(sel)];
      label.textContent = opt ? opt.textContent : "—";
      button.disabled = sel.disabled;
      for (const a of ["title", "aria-label"]) { if (sel.hasAttribute(a)) button.setAttribute(a, sel.getAttribute(a)); }
    };
    Object.defineProperty(sel, "value", { configurable: true, get() { return selectValue.get.call(sel); }, set(v) { selectValue.set.call(sel, v); sel._ndSync(); } });
    Object.defineProperty(sel, "selectedIndex", { configurable: true, get() { return selectIndex.get.call(sel); }, set(v) { selectIndex.set.call(sel, v); sel._ndSync(); } });
    sel.classList.add("tc-dd-native");
    sel.tabIndex = -1;
    sel.setAttribute("aria-hidden", "true");
    sel.after(button);
    button.addEventListener("click", () => { if (openList && openList.sel === sel) closeList(true); else openSelect(sel, button); });
    button.addEventListener("keydown", (e) => { if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); openSelect(sel, button); } });
    sel.addEventListener("focus", () => button.focus());
    new MutationObserver(() => sel._ndSync()).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled", "selected", "label", "title", "aria-label"] });
    sel._ndSync();
  }
  new MutationObserver((records) => {
    if (openList && !openList.button.isConnected) closeList(false);
    for (const rec of records) {
      for (const n of rec.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.tagName === "SELECT") enhanceSelect(n);
        else for (const s of n.querySelectorAll("select")) enhanceSelect(s);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("mousedown", (e) => { if (openList && !openList.pop.contains(e.target) && !openList.button.contains(e.target)) closeList(false); });
  document.addEventListener("scroll", (e) => { if (openList && !openList.pop.contains(e.target)) closeList(false); }, true);
  window.addEventListener("resize", () => closeList(false));
  window.addEventListener("blur", () => closeList(false));
  const select = (attrs, value, options) => {
    const s = h("select", { class: "tc-select", ...attrs }, options.map((o) => h("option", { value: o.value, text: o.label, disabled: o.disabled || null, dataset: o.sub ? { sub: o.sub } : null })));
    s.value = value;
    return s;
  };

  // ───────────────────────────── state
  const PAGE = 200;
  const state = {
    tab: "ocr",
    scope: { kind: "library", libraryID: Zotero.Libraries.userLibraryID, collectionID: 0, includeSub: true },
    openNodes: new Set(),
    rows: [], loading: false, loadToken: 0,
    selected: new Set(), query: "", filter: "all", shown: PAGE,
    analysis: null, // { done, total, controller }
    range: "", sectionIdx: [], outline: null, outlineFor: 0,
    engine: null, jobs: OS.jobs(), documents: [], documentsLoaded: false,
    docFilters: { query: "", engine: "", link: "" },
    openErrors: new Set(), storage: null, catalog: null,
  };
  const settings = () => OS.settings();

  // ───────────────────────────── the library: tree and rows
  function libraries() {
    try { return Zotero.Libraries.getAll().filter((l) => l.libraryType === "user" || l.libraryType === "group"); } catch (e) { return []; }
  }
  function libraryName(lib) { return lib.libraryType === "user" ? t("lib.myLibrary") : lib.name; }
  function collectionTree(libraryID) {
    const sortByName = (a, b) => collator().compare(a.name, b.name);
    let tops = [];
    try { tops = Zotero.Collections.getByLibrary(libraryID).filter((c) => !c.deleted).sort(sortByName); } catch (e) {}
    return tops;
  }
  function descendantIDs(collectionID) {
    const out = [collectionID];
    const walk = (id) => {
      let kids = [];
      try { kids = Zotero.Collections.get(id).getChildCollections(); } catch (e) {}
      for (const c of kids) { if (!c.deleted) { out.push(c.id); walk(c.id); } }
    };
    walk(collectionID);
    return out;
  }
  // PDF attachments in the scope, read through Zotero's database API (read only).
  async function attachmentIDsFor(scope) {
    if (scope.kind === "selection") return scope.ids || [];
    const base = "SELECT IA.itemID FROM itemAttachments IA JOIN items I USING (itemID) WHERE IA.contentType = 'application/pdf' AND IA.linkMode IN (0, 1, 2)"
      + " AND IA.itemID NOT IN (SELECT itemID FROM deletedItems) AND (IA.parentItemID IS NULL OR IA.parentItemID NOT IN (SELECT itemID FROM deletedItems))";
    if (scope.kind === "collection") {
      const ids = scope.includeSub ? descendantIDs(scope.collectionID) : [scope.collectionID];
      const marks = ids.map(() => "?").join(",");
      return Zotero.DB.columnQueryAsync(base + " AND (IA.itemID IN (SELECT itemID FROM collectionItems WHERE collectionID IN (" + marks + "))"
        + " OR IA.parentItemID IN (SELECT itemID FROM collectionItems WHERE collectionID IN (" + marks + ")))", [...ids, ...ids]);
    }
    return Zotero.DB.columnQueryAsync(base + " AND I.libraryID = ?", [scope.libraryID]);
  }
  async function rowFor(att) {
    const parent = att.parentItem && att.parentItem.isRegularItem() ? att.parentItem : null;
    let language = "";
    try { language = parent ? parent.getField("language") : ""; } catch (e) {}
    return {
      id: att.id, libraryID: att.libraryID, key: att.key, itemKey: parent ? parent.key : "", itemID: parent ? parent.id : 0,
      title: (parent && parent.getDisplayTitle()) || att.getDisplayTitle() || att.attachmentFilename || "",
      fileName: att.attachmentFilename || "", language, size: -1, summary: null,
    };
  }
  async function loadRows() {
    const my = ++state.loadToken;
    stopAnalysis();
    state.loading = true; state.rows = []; state.shown = PAGE;
    renderOcr();
    let ids = [];
    try { ids = await attachmentIDsFor(state.scope); } catch (e) { Zotero.logError(e); }
    const items = ids.length ? await Zotero.Items.getAsync(ids).catch(() => []) : [];
    const rows = [];
    for (const att of items) { if (att && !att.deleted) rows.push(await rowFor(att)); }
    if (my !== state.loadToken) return;
    rows.sort((a, b) => collator().compare(a.title, b.title));
    state.rows = rows;
    state.loading = false;
    const keep = new Set(rows.map((r) => r.id));
    for (const id of [...state.selected]) if (!keep.has(id)) state.selected.delete(id);
    if (state.scope.kind === "selection") for (const r of rows) state.selected.add(r.id);
    renderOcr();
    // What is known now (cached analyses, else Zotero's index), then the sizes.
    await OS.analyze(rows.map((r) => r.id), { cachedOnly: true, onEach: (id, s) => { const r = rows.find((x) => x.id === id); if (r) r.summary = s; } }).catch((e) => Zotero.logError(e));
    if (my !== state.loadToken) return;
    renderOcr();
    statSizes(rows, my);
    autoAnalyze();
  }
  async function statSizes(rows, my) {
    for (let i = 0; i < rows.length; i += 40) {
      await Promise.all(rows.slice(i, i + 40).map(async (r) => {
        try {
          const att = Zotero.Items.get(r.id);
          const path = att && att.getFilePath();
          r.size = path ? (await IOUtils.stat(path)).size : 0;
        } catch (e) { r.size = 0; }
      }));
      if (my !== state.loadToken) return;
    }
    scheduleRender();
  }
  let renderTimer = null;
  function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(() => { if (state.tab === "ocr") renderOcr(); }, 80); }
  const notAnalysed = () => state.rows.filter((r) => !r.summary || r.summary.approximate);
  function autoAnalyze() {
    const e = state.engine;
    if (!e || !e.installed || e.job) return;
    const todo = notAnalysed();
    if (todo.length && todo.length <= 300) runAnalysis(todo);
  }
  function stopAnalysis() { if (state.analysis) { state.analysis.controller.abort(); state.analysis = null; } }
  async function runAnalysis(rows) {
    stopAnalysis();
    if (!rows.length) return;
    const controller = new AbortController();
    const my = state.loadToken;
    const run = { done: 0, total: rows.length, controller };
    state.analysis = run;
    renderOcr();
    try {
      await OS.analyze(rows.map((r) => r.id), {
        signal: controller.signal,
        onEach: (id, s) => { const r = rows.find((x) => x.id === id); if (r) r.summary = s; },
        onProgress: (done) => { run.done = done; scheduleRender(); },
      });
    } catch (e) { if (!controller.signal.aborted) toast(errText(e), true); }
    if (state.analysis === run) state.analysis = null;
    if (my === state.loadToken) scheduleRender();
  }
  async function itemsToRows(itemIDs) {
    const out = [];
    for (const id of itemIDs || []) {
      const item = await Zotero.Items.getAsync(id).catch(() => null);
      if (!item) continue;
      if (item.isAttachment()) { if (item.attachmentContentType === "application/pdf") out.push(item.id); continue; }
      if (item.isRegularItem()) for (const aid of item.getAttachments()) { const a = Zotero.Items.get(aid); if (a && a.attachmentContentType === "application/pdf" && !a.deleted) out.push(a.id); }
    }
    return [...new Set(out)];
  }
  async function useSelection(itemIDs) {
    const ids = await itemsToRows(itemIDs);
    state.scope = { kind: "selection", ids, libraryID: state.scope.libraryID, includeSub: state.scope.includeSub };
    state.selected = new Set(ids);
    loadRows();
  }
  function zoteroSelection() {
    const win = Zotero.getMainWindow();
    if (!win) return [];
    try {
      if (win.Zotero_Tabs && win.Zotero_Tabs.selectedType === "reader") {
        const reader = Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
        if (reader && reader.itemID) return [reader.itemID];
      }
    } catch (e) {}
    try { return win.ZoteroPane.getSelectedItems().map((i) => i.id); } catch (e) { return []; }
  }

  // ───────────────────────────── the OCR tab
  const jobByKey = () => {
    const map = new Map();
    for (const j of state.jobs) map.set(j.libraryID + ":" + j.attachmentKey, j);
    return map;
  };
  function layerPill(summary) {
    const s = summary || { state: "unknown" };
    const st = s.state || "unknown";
    return h("span", { class: "oc-layer", title: t("state." + st + ".d") + (s.approximate && st !== "unknown" ? " (" + t("state.approx") + ")" : "") },
      h("span", { class: "tc-pill oc-st-" + st + (s.approximate ? " oc-approx" : "") }, (s.approximate && st !== "unknown" ? "≈ " : "") + t("state." + st)));
  }
  function statusCell(job) {
    if (!job) return "";
    const map = { queued: ["", "lib.inQueue"], running: ["tc-pill--accent", "lib.running"], done: ["tc-pill--ok", "lib.done"], failed: ["tc-pill--bad", "lib.failed"] };
    const m = map[job.status];
    if (!m) return "";
    const pct = job.status === "running" ? " · " + Math.round((job.progress && job.progress.overall) || 0) + "%" : "";
    return h("span", { class: "tc-pill " + m[0] }, h("span", { class: "tc-dot" }), t(m[1]) + pct);
  }
  function visibleRows() {
    const q = fold(state.query.trim());
    return state.rows.filter((r) => {
      const st = r.summary ? r.summary.state : "unknown";
      if (!core.matchesFilter(st, state.filter)) return false;
      if (!q) return true;
      return fold(r.title + " " + r.fileName).includes(q);
    });
  }
  function treeView() {
    const nodes = [];
    const scope = state.scope;
    const isCurrent = (kind, id) => (kind === "library" ? scope.kind === "library" && scope.libraryID === id : scope.kind === "collection" && scope.collectionID === id);
    const node = (depth, kind, id, label, iconName, hasKids, key) => {
      const open = state.openNodes.has(key);
      return h("button", {
        type: "button", class: "oc-node", "aria-current": isCurrent(kind, id) ? "true" : null, style: "padding-left:" + (6 + depth * 14) + "px",
        onclick: (e) => {
          if (e.target.closest(".oc-twisty") && hasKids) { if (open) state.openNodes.delete(key); else state.openNodes.add(key); renderOcr(); return; }
          state.scope = kind === "library" ? { kind, libraryID: id, collectionID: 0, includeSub: scope.includeSub } : { kind, libraryID: Zotero.Collections.get(id).libraryID, collectionID: id, includeSub: scope.includeSub };
          if (hasKids) state.openNodes.add(key);
          loadRows();
        },
      }, h("span", { class: "oc-twisty" + (open ? "" : " oc-twisty--closed"), html: hasKids ? ico("chevron", 12) : "" }), icon(iconName, 14), h("span", { class: "tc-ellipsis", text: label }));
    };
    const walk = (collections, depth) => {
      for (const c of collections) {
        let kids = [];
        try { kids = c.getChildCollections().filter((k) => !k.deleted).sort((a, b) => collator().compare(a.name, b.name)); } catch (e) {}
        const key = "c" + c.id;
        nodes.push(node(depth, "collection", c.id, c.name, "folder", kids.length > 0, key));
        if (kids.length && state.openNodes.has(key)) walk(kids, depth + 1);
      }
    };
    for (const lib of libraries()) {
      const key = "l" + lib.libraryID;
      const tops = collectionTree(lib.libraryID);
      if (!state.openNodes.size && lib.libraryType === "user") state.openNodes.add(key);
      nodes.push(node(0, "library", lib.libraryID, libraryName(lib), "library", tops.length > 0, key));
      if (state.openNodes.has(key)) walk(tops, 1);
    }
    return h("div", { class: "tc-card oc-tree-card" },
      h("h2", { text: t("lib.title") }),
      h("div", { class: "oc-tree", role: "tree" }, nodes),
      h("div", { class: "oc-tree-foot" },
        h("label", { class: "tc-check" },
          h("input", { type: "checkbox", checked: state.scope.includeSub || null, onchange: (e) => { state.scope = { ...state.scope, includeSub: e.target.checked }; if (state.scope.kind === "collection") loadRows(); } }),
          h("span", { text: t("lib.includeSub") })),
        h("button", { type: "button", class: "tc-btn tc-btn--ghost", style: "margin-top:6px;width:100%", onclick: () => useSelection(zoteroSelection()) }, icon("locate", 14), t("lib.useSelection"))));
  }
  function tableView() {
    const list = visibleRows();
    const jobs = jobByKey();
    const shown = list.slice(0, state.shown);
    const allShownSelected = shown.length > 0 && shown.every((r) => state.selected.has(r.id));
    const toggle = (id, on) => { if (on) state.selected.add(id); else state.selected.delete(id); renderOcr(); };
    const head = h("tr", null,
      h("th", { class: "oc-c-check" }, h("input", { type: "checkbox", "aria-label": t("lib.selectAll"), checked: allShownSelected || null,
        onchange: (e) => { for (const r of shown) { if (e.target.checked) state.selected.add(r.id); else state.selected.delete(r.id); } renderOcr(); } })),
      h("th", { text: t("lib.colTitle") }),
      h("th", { class: "oc-c-pages", text: t("lib.colPages") }),
      h("th", { class: "oc-c-size", text: t("lib.colSize") }),
      h("th", { class: "oc-c-layer", text: t("lib.colLayer") }),
      h("th", { class: "oc-c-pending", text: t("lib.colPending") }),
      h("th", { class: "oc-c-status", text: t("lib.colStatus") }));
    const body = shown.map((r) => {
      const s = r.summary;
      const pending = s && !s.approximate && s.pages ? (s.needs || []).length : null;
      const checked = state.selected.has(r.id);
      return h("tr", { "aria-selected": checked ? "true" : "false", onclick: (e) => { if (e.target.tagName !== "INPUT") toggle(r.id, !checked); } },
        h("td", { class: "oc-c-check" }, h("input", { type: "checkbox", "aria-label": r.title, checked: checked || null, onchange: (e) => toggle(r.id, e.target.checked) })),
        // The file name under the title: a separate column left the title a few pixels wide.
        h("td", null, h("div", { class: "oc-title", title: r.title, text: r.title }),
          r.fileName && r.fileName !== r.title ? h("div", { class: "oc-file", title: r.fileName, text: r.fileName }) : null),
        h("td", { class: "oc-c-pages", text: s && s.pages ? fmtInt(s.pages) : "—" }),
        h("td", { class: "oc-c-size", text: r.size > 0 ? bytes(r.size) : "—" }),
        h("td", { class: "oc-c-layer" }, layerPill(s)),
        h("td", { class: "oc-c-pending", text: pending == null ? "—" : fmtInt(pending) }),
        h("td", { class: "oc-c-status" }, statusCell(jobs.get(r.libraryID + ":" + r.key))));
    });
    const wrap = h("div", { class: "oc-table-wrap" });
    if (state.loading) wrap.append(h("div", { class: "tc-empty" }, h("p", { text: t("lib.loading") })));
    else if (!state.rows.length) wrap.append(h("div", { class: "tc-empty" }, h("span", { class: "tc-tile", html: ico("files", 22) }), h("p", { text: t("lib.empty") })));
    else if (!list.length) wrap.append(h("div", { class: "tc-empty" }, h("p", { text: t("lib.noMatch") })));
    else {
      wrap.append(h("table", { class: "oc-table" }, h("thead", null, head), h("tbody", null, body)));
      if (list.length > shown.length) wrap.append(h("div", { class: "oc-more" }, h("button", { type: "button", class: "tc-btn", onclick: () => { state.shown += PAGE; renderOcr(); } }, t("lib.more", { n: fmtInt(Math.min(PAGE, list.length - shown.length)) }))));
    }
    return { wrap, list };
  }
  function mainView() {
    const { wrap, list } = tableView();
    const filterSel = select({ id: "oc-filter", "aria-label": t("lib.filter"), onchange: (e) => { state.filter = e.target.value; state.shown = PAGE; renderOcr(); } },
      state.filter, core.LIBRARY_FILTERS.map((f) => ({ value: f, label: t("f." + f) })));
    const unanalysed = notAnalysed().length;
    const e = state.engine;
    const tools = h("div", { class: "oc-tools" },
      h("div", { class: "tc-search" }, h("span", { html: ico("search", 15) }),
        h("input", { class: "tc-input", id: "oc-search", type: "search", value: state.query, placeholder: t("lib.search"), "aria-label": t("lib.search"),
          oninput: (ev) => { state.query = ev.target.value; state.shown = PAGE; renderOcr(); } })),
      filterSel);
    const selCount = state.selected.size;
    const bar = h("div", { class: "oc-bar" },
      h("span", { text: (list.length === 1 ? t("lib.countOne") : t("lib.count", { n: fmtInt(list.length) })) + (selCount ? " · " + t("lib.selected", { n: fmtInt(selCount) }) : "") }),
      h("span", { class: "tc-grow" }),
      h("button", { type: "button", class: "tc-btn", disabled: !list.length || null, onclick: () => { for (const r of list) state.selected.add(r.id); renderOcr(); } }, t("lib.selectAll")),
      h("button", { type: "button", class: "tc-btn", disabled: !state.rows.length || null, onclick: selectNeeding }, icon("scan-text", 14), t("lib.selectNeeds")),
      selCount ? h("button", { type: "button", class: "tc-btn tc-btn--ghost", onclick: () => { state.selected.clear(); renderOcr(); } }, t("lib.clear")) : null,
      e && e.installed && unanalysed && !state.analysis ? h("button", { type: "button", class: "tc-btn", onclick: () => runAnalysis(notAnalysed()) }, icon("search", 14), t("lib.analyzeN", { n: fmtInt(unanalysed) })) : null);
    const parts = [tools, bar];
    if (state.analysis) {
      const a = state.analysis;
      parts.push(h("div", { class: "oc-analysis" },
        h("span", { text: t("lib.analyzing", { done: fmtInt(a.done), total: fmtInt(a.total) }) }),
        h("div", { class: "tc-progress" }, h("i", { style: "width:" + (a.total ? 100 * a.done / a.total : 0) + "%" })),
        h("button", { type: "button", class: "tc-btn tc-btn--ghost", onclick: () => { stopAnalysis(); renderOcr(); } }, t("lib.stop"))));
    } else if (state.rows.some((r) => r.summary && r.summary.approximate && r.summary.state !== "unknown") && !(e && e.installed)) {
      parts.push(h("div", { class: "tc-note" }, icon("info"), h("span", { text: t("lib.approxNote") })));
    }
    parts.push(wrap);
    return h("div", { class: "oc-main" }, parts);
  }
  async function selectNeeding() {
    const e = state.engine;
    const todo = notAnalysed();
    if (e && e.installed && todo.length) await runAnalysis(todo);
    state.selected = new Set(state.rows.filter((r) => r.summary && core.matchesFilter(r.summary.state, "needs")).map((r) => r.id));
    state.filter = "needs";
    renderOcr();
  }
  const selectedRows = () => state.rows.filter((r) => state.selected.has(r.id));
  function pagesFor(r, s) {
    const sum = r.summary;
    if (!sum || !sum.pages) return null;
    if (sum.approximate) return sum.state === "scanned" ? sum.pages : null;
    const sel = core.selectPages(sum, { scope: s.scope === "range" || s.scope === "sections" ? s.scope : s.scope, range: state.range, sections: sectionRanges(sum.pages) });
    return sel.error ? 0 : sel.count;
  }
  function sectionRanges(total) {
    if (!state.outline || !state.sectionIdx.length) return [];
    return state.sectionIdx.map((i) => { const r = NO.entryRange(state.outline, i, total); return { start: r.startPage, end: r.endPage }; });
  }
  async function loadOutline(row) {
    state.outline = null; state.outlineFor = row ? row.id : 0; state.sectionIdx = [];
    if (!row) return;
    try {
      const saved = await NO.store({ IOUtils, PathUtils }).load({ libraryID: row.libraryID, attachmentKey: row.key });
      if (state.outlineFor !== row.id) return;
      state.outline = saved && saved.entries && saved.entries.length ? saved.entries.map((e) => ({ title: e.title, level: Number(e.level) || 0, pageIndex: Number(e.pageIndex) || 0 })) : [];
    } catch (e) { state.outline = []; }
    renderOcr();
  }
  // The scope of the run: the settings' default (missing/all/redo) or, for one document, a
  // range or outline sections chosen here.
  let runScope = null;
  const scopeNow = () => runScope || settings().scope;
  function optionsView() {
    const s = settings();
    const e = state.engine || { engines: [], installed: false, languages: { fast: [], best: [] } };
    const sel = selectedRows();
    const one = sel.length === 1 ? sel[0] : null;
    if (one && state.outlineFor !== one.id) loadOutline(one);
    if (!one && (scopeNow() === "range" || scopeNow() === "sections")) runScope = null;
    const set = (patch) => { OS.setSettings(patch); renderOcr(); };
    const engineSel = select({ id: "oc-engine", "aria-label": t("o.engine"), onchange: (ev) => set({ engine: ev.target.value }) }, s.engine,
      core.ENGINE_IDS.map((id) => {
        const def = core.ENGINES[id];
        const installed = def.family === "tesseract" ? e.installed : (e.rapidSizes || []).includes(def.size);
        return { value: id, label: engineName(id) + (installed ? "" : " · " + t("engine.notInstalled")), sub: t("engine." + id + ".d") };
      }));
    const cantRead = !core.engineReads(s.engine, s.languages);
    const langOptions = [{ value: "", label: t("o.addLanguage") }, ...core.OCR_LANGUAGES.filter((l) => !s.languages.includes(l.code)).map((l) => ({ value: l.code, label: langName(l.code), sub: l.code }))];
    const chips = h("div", { class: "oc-chips" },
      s.languages.map((code) => h("span", { class: "oc-chip" }, langName(code),
        s.languages.length > 1 ? h("button", { type: "button", title: t("o.removeLanguage", { lang: langName(code) }), "aria-label": t("o.removeLanguage", { lang: langName(code) }), html: ico("x", 12),
          onclick: () => set({ languages: s.languages.filter((c) => c !== code) }) }) : null)),
      s.languages.length < 5 ? select({ "aria-label": t("o.addLanguage"), "data-search": "on", onchange: (ev) => { if (ev.target.value) set({ languages: [...s.languages, ev.target.value] }); } }, "", langOptions) : null);
    const profile = h("div", { class: "tc-segmented oc-segmented", role: "group", "aria-label": t("o.profile") },
      core.PROFILES.map((p) => h("button", { type: "button", "aria-pressed": String(s.profile === p), title: t("profile." + p + ".d"),
        onclick: () => {
          const patch = { profile: p };
          if (p === "low") patch.engine = "tesseract-fast";
          else if (p === "accurate") patch.engine = core.profileEngine(p, s.engine, e.engines);
          set(patch);
        } }, t("profile." + p))));
    const b = OS.budget(s.engine);
    const custom = s.profile === "custom" ? h("div", { class: "oc-numbers" },
      h("label", null, t("o.workers"), h("input", { class: "tc-input", type: "number", min: "1", max: "16", value: String(b.workers), onchange: (ev) => set({ workers: Number(ev.target.value) || 1 }) })),
      h("label", null, t("o.documents"), h("input", { class: "tc-input", type: "number", min: "1", max: "4", value: String(b.documents), onchange: (ev) => set({ documents: Number(ev.target.value) || 1 }) }))) : null;
    const radio = (name, value, current, label, desc, onPick, disabled, extra) => h("label", { class: "tc-radio" },
      h("input", { type: "radio", name, value, checked: current === value || null, disabled: disabled || null, onchange: () => onPick(value) }),
      h("span", null, h("b", { text: label }), desc ? h("span", { class: "tc-hint", style: "display:block", text: desc }) : null), extra || null);
    const scope = scopeNow();
    const pickScope = (v) => { if (v === "range" || v === "sections") runScope = v; else { runScope = null; set({ scope: v }); } renderOcr(); };
    const scopeBox = h("div", { class: "tc-scope" },
      radio("oc-scope", "missing", scope, t("scope.missing"), t("scope.missing.d"), pickScope),
      radio("oc-scope", "all", scope, t("scope.all"), t("scope.all.d"), pickScope),
      radio("oc-scope", "redo", scope, t("scope.redo"), t("scope.redo.d"), pickScope),
      radio("oc-scope", "range", scope, t("scope.range"), one ? "" : t("scope.oneDoc"), pickScope, !one,
        scope === "range" && one ? h("div", { class: "tc-radio-extra" }, h("input", { class: "tc-input", type: "text", value: state.range, placeholder: t("scope.rangePlaceholder"), oninput: (ev) => { state.range = ev.target.value; scheduleEstimate(); } })) : null),
      radio("oc-scope", "sections", scope, t("scope.sections"), one ? (state.outline && !state.outline.length ? t("scope.noOutline") : "") : t("scope.oneDoc"), pickScope, !one || (state.outline && !state.outline.length),
        scope === "sections" && one && state.outline && state.outline.length ? h("div", { class: "tc-radio-extra", style: "max-height:160px;overflow:auto" },
          state.outline.map((entry, i) => h("label", { class: "tc-check", style: "padding-left:" + entry.level * 12 + "px" },
            h("input", { type: "checkbox", checked: state.sectionIdx.includes(i) || null, onchange: (ev) => { state.sectionIdx = ev.target.checked ? [...state.sectionIdx, i] : state.sectionIdx.filter((x) => x !== i); scheduleEstimate(); } }),
            h("span", { class: "tc-ellipsis", text: entry.title + " · p. " + (entry.pageIndex + 1) })))) : null));
    const name = one ? core.resultFileName(one.fileName || one.title) : core.resultFileName("Document.pdf");
    const destBox = h("div", { class: "tc-scope" },
      radio("oc-dest", "attach", s.destination, t("dest.attach"), t("dest.attach.d", { name }), (v) => set({ destination: v })),
      radio("oc-dest", "replace", s.destination, t("dest.replace"), t("dest.replace.d"), (v) => set({ destination: v }), false,
        s.destination === "replace" ? h("div", { class: "tc-radio-extra tc-hint", text: t("dest.replaceWarn") }) : null),
      radio("oc-dest", "export", s.destination, t("dest.export"), t("dest.export.d"), (v) => set({ destination: v })),
      radio("oc-dest", "text", s.destination, t("dest.text"), t("dest.text.d"), (v) => set({ destination: v }), false,
        s.destination === "text" ? h("div", { class: "tc-radio-extra" }, select({ "aria-label": t("o.textFormat"), onchange: (ev) => set({ textFormat: ev.target.value }) }, s.textFormat, core.TEXT_FORMATS.map((f) => ({ value: f, label: t("fmt." + f) })))) : null));
    const check = (key, label, hint) => h("label", { class: "tc-check" },
      h("input", { type: "checkbox", checked: s[key] || null, onchange: (ev) => set({ [key]: ev.target.checked }) }),
      h("span", null, label, hint ? h("span", { class: "tc-hint", style: "display:block", text: hint }) : null));
    const advanced = h("details", { class: "oc-advanced", open: advancedOpen || null, ontoggle: (ev) => { advancedOpen = ev.target.open; } },
      h("summary", null, icon("chevron", 13), t("o.advanced")),
      h("div", { class: "tc-section" },
        h("label", { class: "tc-label", for: "oc-dpi", text: t("o.dpi") }),
        select({ id: "oc-dpi", onchange: (ev) => set({ dpi: Number(ev.target.value) }) }, String(s.dpi), core.DPI_CHOICES.map((d) => ({ value: String(d), label: t("dpi." + d) }))),
        check("denoise", t("o.denoise"), t("o.denoiseHint")),
        check("rotate", t("o.rotate"), t("o.visualWarn")),
        check("deskew", t("o.deskew"), t("o.visualWarn")),
        check("optimize", t("o.optimize"), t("o.optimizeHint"))));
    // Pages to recognise and time, only from what was measured here.
    let pages = 0, unknown = 0;
    for (const r of sel) { const n = pagesFor(r, { scope }); if (n == null) unknown++; else pages += n; }
    const est = core.queueEstimate(OS.rates(), { engine: s.engine, workers: b.perDocument, pages });
    const estimate = h("div", { class: "oc-estimate" },
      h("span", { class: "tc-hint" }, sel.length ? (pages === 1 ? t("o.pagesToReadOne") : t("o.pagesToRead", { n: fmtInt(pages) })) + (unknown ? " + " + t("o.pagesUnknown") : "") : ""),
      est && pages ? h("b", { title: t("o.estimateBasis", { engine: engineName(s.engine) }), text: t("o.estimateValue", { time: duration(est.seconds / Math.max(1, b.documents)) }) }) : null);
    const canStart = sel.length > 0 && e.installed && !e.job;
    const startLabel = !sel.length ? t("o.start") : sel.length === 1 ? t("o.startOne") : t("o.startN", { n: fmtInt(sel.length) });
    return h("div", { class: "oc-options" },
      h("div", { class: "tc-card" },
        h("div", { class: "tc-section" }, h("label", { class: "tc-label", for: "oc-engine", text: t("o.engine") }), engineSel),
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: t("o.languages") }), chips,
          check("autoLanguage", t("o.autoLanguage")),
          cantRead ? h("div", { class: "tc-note tc-note--warn" }, icon("alert"), h("span", { text: t("engine.cantRead", { engine: engineName(s.engine), langs: s.languages.map(langName).join(", ") }) })) : null),
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: t("o.profile") }), profile,
          h("span", { class: "tc-hint", text: t("profile." + s.profile + ".d") }), custom,
          h("span", { class: "tc-hint", text: t("o.budget", { workers: b.workers, documents: b.documents, ram: bytes(b.estimatedRam) }) }),
          b.unsafe ? h("div", { class: "tc-note tc-note--warn" }, icon("alert"), h("span", { text: t("o.unsafe") })) : null)),
      h("div", { class: "tc-card" },
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: t("o.scope") }), scopeBox),
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: t("o.destination") }), destBox,
          check("createNote", t("o.createNote")), check("openResult", t("o.openResult"))),
        advanced),
      h("div", { class: "tc-card oc-start" },
        estimate,
        sel.length && !est && pages ? h("span", { class: "tc-hint", text: t("o.estimateNone") }) : null,
        h("button", { type: "button", class: "tc-btn tc-btn--primary tc-btn--block", disabled: !canStart || null, onclick: startOcr }, icon("scan-text", 16), startLabel),
        !e.installed ? h("div", { class: "tc-note tc-note--warn" }, icon("alert"), h("span", null, t("o.engineFirst"), " ", h("button", { type: "button", class: "tc-link", onclick: () => selectTab("settings") }, t("tab.settings")))) : null,
        !sel.length ? h("span", { class: "tc-hint", text: t("o.selectFirst") }) : null,
        h("div", { class: "oc-privacy" }, icon("lock", 13), h("span", { text: t("o.local") }))));
  }
  let advancedOpen = false;
  let estimateTimer = null;
  function scheduleEstimate() { clearTimeout(estimateTimer); estimateTimer = setTimeout(() => renderOcr(), 350); }
  function renderOcr() {
    if (state.tab !== "ocr") return;
    const panel = $("#tc-panel-ocr");
    const focusId = document.activeElement && document.activeElement.id;
    const caret = focusId && document.activeElement.selectionStart;
    const treeScroll = $(".oc-tree") ? $(".oc-tree").scrollTop : 0;
    const tableScroll = $(".oc-table-wrap") ? $(".oc-table-wrap").scrollTop : 0;
    const optScroll = $(".oc-options") ? $(".oc-options").scrollTop : 0;
    panel.replaceChildren(h("div", { class: "oc-layout" }, h("div", { class: "oc-col" }, treeView()), mainView(), optionsView()));
    if ($(".oc-tree")) $(".oc-tree").scrollTop = treeScroll;
    if ($(".oc-table-wrap")) $(".oc-table-wrap").scrollTop = tableScroll;
    if ($(".oc-options")) $(".oc-options").scrollTop = optScroll;
    if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); if (caret != null) { try { el.setSelectionRange(caret, caret); } catch (e) {} } } }
  }

  // ───────────────────────────── start a run
  async function languagesFor(rows, s) {
    const out = new Map();
    for (const r of rows) {
      if (s.autoLanguage) {
        const choice = core.chooseLanguages({ itemLanguage: r.language, sample: "", fallback: s.languages });
        out.set(r.id, choice.source === "metadata" ? choice : { languages: s.languages, source: "default" });
      } else out.set(r.id, { languages: s.languages, source: "default" });
    }
    return out;
  }
  async function ensureLanguages(variant, codes) {
    const e = await OS.engine();
    const have = e.languages[variant] || [];
    const missing = [...new Set(codes)].filter((c) => !have.includes(c));
    if (!missing.length) return true;
    const catalog = await OS.languageCatalog();
    const sizeOf = (c) => (catalog.find((x) => x.variant === variant && x.code === c) || {}).size || 0;
    const unknown = missing.filter((c) => !sizeOf(c));
    if (unknown.length) { toast(t("err.OCR_LANGUAGE_UNKNOWN") + " " + unknown.join(", "), true); return false; }
    const ok = await modal({
      title: t("lang.missingTitle"),
      body: h("div", { class: "tc-section" }, h("p", { text: t("lang.missingText", { variant: "tessdata_" + variant }) }),
        h("ul", null, missing.map((c) => h("li", { text: langName(c) + " (" + c + ") · " + bytes(sizeOf(c)) })))),
      buttons: [{ label: t("c.cancel"), value: false }, { label: t("lang.download"), value: true, kind: "primary" }],
    });
    if (!ok) return false;
    for (const code of missing) {
      try { await OS.install("language", { variant, code }); }
      catch (err) { toast(t("s.installFailed", { error: errText(err) }), true); return false; }
    }
    return true;
  }
  async function startOcr() {
    const s = settings();
    const e = state.engine = await OS.engine();
    if (!e.installed) { selectTab("settings"); return; }
    const def = core.ENGINES[s.engine];
    if (def.family === "rapidocr" && !(e.rapidSizes || []).includes(def.size)) { toast(t("err.OCR_RAPIDOCR_NOT_INSTALLED"), true); selectTab("settings"); return; }
    let rows = selectedRows();
    const skipped = rows.filter((r) => r.summary && ["inaccessible", "missing"].includes(r.summary.state));
    rows = rows.filter((r) => !skipped.includes(r));
    const scope = scopeNow();
    // Documents whose pages all have text already need nothing in "missing" mode.
    const nothing = scope === "missing" ? rows.filter((r) => r.summary && !r.summary.approximate && r.summary.pages && !r.summary.needs.length) : [];
    rows = rows.filter((r) => !nothing.includes(r));
    if (!rows.length) {
      const doubtful = nothing.filter((r) => (r.summary.suspect || []).length).length;
      toast(doubtful ? t("o.suspectRedoMany", { n: doubtful }) : nothing.length ? t("o.nothingNeeded") : t("o.skipped", { n: skipped.length }), true);
      return;
    }
    const langs = await languagesFor(rows, s);
    const all = [...langs.values()].flatMap((x) => x.languages);
    if (!core.engineReads(s.engine, all)) { toast(t("engine.cantRead", { engine: engineName(s.engine), langs: [...new Set(all)].map(langName).join(", ") }), true); return; }
    if (def.family === "tesseract" && !(await ensureLanguages(def.data, all))) return;
    const signed = rows.filter((r) => r.summary && r.summary.signed);
    let invalidate = false;
    if (signed.length) {
      const choice = await modal({
        title: t("sig.title"), body: h("div", { class: "tc-section" }, h("p", { text: t("sig.text", { n: signed.length }) })),
        buttons: [{ label: t("c.cancel"), value: null }, { label: t("sig.skip"), value: "skip" }, { label: t("sig.ok"), value: "ok", kind: "danger-solid" }],
      });
      if (!choice) return;
      if (choice === "skip") rows = rows.filter((r) => !signed.includes(r));
      else invalidate = true;
      if (!rows.length) return;
    }
    const one = rows.length === 1 ? rows[0] : null;
    const specs = rows.map((r) => {
      const l = langs.get(r.id);
      const spec = {
        libraryID: r.libraryID, itemKey: r.itemKey, attachmentKey: r.key, title: r.title, fileName: r.fileName,
        engine: s.engine, languages: l.languages, languageSource: l.source, scope, origin: "window",
        pageCount: r.summary && r.summary.pages, invalidateSignatures: invalidate && !!(r.summary && r.summary.signed),
      };
      if (one && scope === "range") { spec.range = state.range; spec.scopeLabel = "pp. " + state.range; }
      if (one && scope === "sections") { spec.sections = sectionRanges(r.summary ? r.summary.pages : 0); spec.scopeLabel = state.sectionIdx.map((i) => state.outline[i].title).join(" · ").slice(0, 180); }
      return spec;
    });
    const ids = await attempt(() => OS.enqueue(specs));
    if (!ids) return;
    const extra = skipped.length + nothing.length;
    toast((ids.length === 1 ? t("o.queuedOne") : t("o.queued", { n: ids.length })) + (extra ? " · " + t("o.skipped", { n: extra }) : ""));
    renderTabs();
  }

  // ───────────────────────────── the Queue tab
  function statusPill(job) {
    const map = { queued: "", running: "tc-pill--accent", done: "tc-pill--ok", failed: "tc-pill--bad", cancelled: "" };
    return h("span", { class: "tc-pill " + (map[job.status] || "") }, h("span", { class: "tc-dot" }), job.status === "queued" && job.recovered ? t("st.recovered") : t("st." + job.status));
  }
  function noticeText(code) {
    if (code === "REPLACE_BLOCKED" || code.startsWith("VERIFY_") || code === "NOTE_FAILED") { const k = "notice." + code; const s = t(k); return s === k ? code : s; }
    return null;
  }
  function jobView(job, pendingIds) {
    const p = job.progress || {};
    const running = job.status === "running";
    const queued = job.status === "queued";
    const high = job.priority === "high";
    const head = h("div", { class: "tc-job-head" },
      h("div", { style: "min-width:0" },
        h("div", { class: "tc-row" }, statusPill(job), high && queued ? h("span", { class: "tc-pill tc-pill--accent", text: t("q.priority") }) : null,
          h("span", { class: "tc-job-title tc-ellipsis", title: job.title, text: job.title || job.fileName, style: "flex:1 1 0" })),
        h("div", { class: "tc-job-meta" },
          h("span", null, icon("scan-text", 12), engineName(job.engine)),
          h("span", null, icon("languages", 12), job.languages.map(langName).join(" + ") + (job.languageSource ? " · " + t("lsrc." + job.languageSource) : "")),
          h("span", null, icon("file", 12), job.scopeLabel || (job.ocrPages ? t("q.pagesSel", { n: fmtInt(job.ocrPages), total: fmtInt(job.pageCount) }) : t("scope." + job.scope))),
          h("span", null, icon("download", 12), t("dest." + (job.result ? job.result.destination : job.destination))),
          job.workers ? h("span", { text: t("q.workers", { n: job.workers }) }) : null,
          h("span", { text: t("q.created", { date: fmtDate(job.createdAt) }) }))),
      h("div", { class: "tc-job-actions" },
        queued ? [
          h("button", { type: "button", class: "tc-icon-btn", title: high ? t("q.priorityOff") : t("q.priority"), "aria-label": t("q.priority"), "aria-pressed": String(high), html: ico("star-line"), onclick: () => OS.setPriority(job.id, high ? "normal" : "high") }),
          h("button", { type: "button", class: "tc-icon-btn", title: t("q.top"), "aria-label": t("q.top"), disabled: pendingIds[0] === job.id || null, html: ico("level-up"), onclick: () => OS.move(job.id, "top") }),
          h("button", { type: "button", class: "tc-icon-btn", title: t("q.up"), "aria-label": t("q.up"), disabled: pendingIds[0] === job.id || null, html: '<span style="display:block;transform:rotate(180deg)">' + ico("chevron") + "</span>", onclick: () => OS.move(job.id, "up") }),
          h("button", { type: "button", class: "tc-icon-btn", title: t("q.down"), "aria-label": t("q.down"), disabled: pendingIds[pendingIds.length - 1] === job.id || null, html: ico("chevron"), onclick: () => OS.move(job.id, "down") }),
        ] : null,
        running ? h("button", { type: "button", class: "tc-icon-btn", title: t("q.restart"), "aria-label": t("q.restart"), html: ico("rotate"), onclick: () => OS.restart(job.id) }) : null,
        running || queued ? h("button", { type: "button", class: "tc-icon-btn tc-icon-btn--bad", title: t("q.cancel"), "aria-label": t("q.cancel"), html: ico("square"),
          onclick: async () => { if (await confirmModal(t("q.cancel"), t("q.cancelConfirm", { title: job.title }), t("q.cancel"), true)) OS.cancel(job.id); } }) : null,
        job.status === "failed" || job.status === "cancelled" ? h("button", { type: "button", class: "tc-btn", onclick: () => OS.retry(job.id) }, icon("refresh", 14), t("q.retry")) : null,
        job.status === "done" && job.result && job.result.documentId ? h("button", { type: "button", class: "tc-btn", onclick: () => attempt(() => OS.openDocument(job.result.documentId)) }, icon("external", 14), t("q.open")) : null,
        !running && !queued ? h("button", { type: "button", class: "tc-icon-btn", title: t("q.remove"), "aria-label": t("q.remove"), html: ico("x"), onclick: () => OS.remove(job.id) }) : null));
    const body = [];
    if (running) {
      const overall = Math.max(0, Math.min(100, Number(p.overall) || 0));
      const eta = core.remainingSeconds(p, Date.now());
      const elapsed = job.startedAt ? (Date.now() - job.startedAt) / 1000 : 0;
      const phases = ["recognising", "assembling", "checking"];
      const pi = phases.indexOf(p.phase);
      body.push(h("div", { class: "tc-job-progress" },
        h("div", { class: "tc-job-line" },
          h("span", null, h("b", { text: t("ph." + (p.phase || "preparing")) }), p.phase === "recognising" && p.total ? " · " + t("q.pages", { done: fmtInt(Math.floor(p.done)), total: fmtInt(p.total) }) : ""),
          h("span", null, h("b", { text: Math.round(overall) + "%" }), eta != null ? " · " + t("q.eta", { time: duration(eta) }) : elapsed > 2 ? " · " + t("q.elapsed", { time: duration(elapsed) }) : "")),
        h("div", { class: "tc-progress" + (p.phase === "preparing" && !overall ? " tc-progress--indeterminate" : ""), role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(overall)) }, h("i", { style: "width:" + overall + "%" })),
        h("div", { class: "tc-steps" }, phases.map((step, i) => {
          const done = pi > i || ["verifying", "saving"].includes(p.phase), active = pi === i;
          const local = done ? 100 : active && step === "recognising" && p.total ? Math.min(100, 100 * (Number(p.done) || 0) / p.total) : active ? 50 : 0;
          return h("div", { class: "tc-step" + (active ? " tc-step--active" : done ? " tc-step--done" : "") },
            h("span", null, done ? "✓ " : "", t("ph." + step)),
            h("div", { class: "tc-progress" }, h("i", { style: "width:" + local + "%" })));
        }))));
    }
    if (job.status === "done") {
      const bits = [];
      if (job.seconds) bits.push(t("q.took", { time: duration(job.seconds) }));
      if (job.ocrPages) bits.push(t("q.pagesSel", { n: fmtInt(job.ocrPages), total: fmtInt(job.pageCount) }));
      body.push(h("div", { class: "tc-job-line" }, h("span", { text: bits.join(" · ") })));
      const r = job.result || {};
      const notes = (r.notices || []).map((c) => noticeText(c)).filter(Boolean);
      if (r.verify && r.verify.emptyPages && r.verify.emptyPages.length) notes.push(t("notice.empty", { n: r.verify.emptyPages.length }));
      if (notes.length) body.push(h("div", { class: "oc-notices" }, [...new Set(notes)].map((n) => h("div", { class: "tc-row" }, icon("info", 12), h("span", { text: n })))));
    }
    if (job.status === "failed" && job.error) {
      const open = state.openErrors.has(job.id);
      body.push(h("div", { class: "tc-error" },
        h("div", { class: "tc-row tc-row--between" }, h("b", { text: errText(job.error) }),
          job.error.message ? h("button", { type: "button", class: "tc-link", onclick: () => { if (open) state.openErrors.delete(job.id); else state.openErrors.add(job.id); renderQueue(); } }, open ? t("q.hideError") : t("q.error")) : null),
        open && job.error.message ? h("code", { text: job.error.code + "\n" + job.error.message }) : null));
    }
    return h("div", { class: "tc-card tc-job" + (job.status === "done" ? " tc-job--done" : ""), dataset: { id: job.id } }, head, body);
  }
  function renderQueue() {
    if (state.tab !== "queue") return;
    const panel = $("#tc-panel-queue");
    const jobs = state.jobs;
    const running = jobs.filter((j) => j.status === "running").length;
    const queued = jobs.filter((j) => j.status === "queued");
    const pendingIds = core.runnable(jobs, 99).map((j) => j.id);
    const s = settings();
    const b = OS.budget(s.engine);
    let waitSeconds = 0, measured = true;
    for (const j of queued) {
      const est = core.queueEstimate(OS.rates(), { engine: j.engine, workers: b.perDocument, pages: j.ocrPages || 0 });
      if (est) waitSeconds += est.seconds; else measured = false;
    }
    const keep = $("#tc-main").scrollTop;
    panel.replaceChildren();
    panel.append(h("div", { class: "tc-toolbar" },
      h("h2", { text: t("q.title") }),
      h("span", { class: "tc-pill", text: t("q.summary", { running, queued: queued.length }) }),
      h("span", { class: "tc-pill", text: t("o.budget", { workers: b.workers, documents: b.documents, ram: bytes(b.estimatedRam) }) }),
      queued.length && measured && waitSeconds ? h("span", { class: "tc-pill", text: t("q.waitingEstimate", { time: duration(waitSeconds / Math.max(1, b.documents)) }) }) : null,
      h("span", { class: "tc-grow" }),
      h("button", { type: "button", class: "tc-btn", disabled: !jobs.some((j) => core.FINISHED.has(j.status)) || null, onclick: () => OS.clearFinished() }, icon("trash", 14), t("q.clearFinished"))));
    const e = state.engine;
    if (e && queued.length && !running) {
      if (e.job) panel.append(h("div", { class: "tc-note tc-note--accent", style: "margin-bottom:12px" }, icon("hourglass"), h("span", { text: t("q.installing") })));
      else if (!e.installed) panel.append(h("div", { class: "tc-note tc-note--warn", style: "margin-bottom:12px" }, icon("alert"),
        h("span", null, t("q.engineMissing"), " ", h("button", { type: "button", class: "tc-link", onclick: () => selectTab("settings") }, t("tab.settings")))));
    }
    if (!jobs.length) {
      panel.append(h("div", { class: "tc-empty" }, h("span", { class: "tc-tile", html: ico("scan-text", 22) }), h("p", { text: t("q.empty") }),
        h("button", { type: "button", class: "tc-btn", onclick: () => selectTab("ocr") }, t("tab.ocr"))));
    } else {
      const order = (j) => (j.status === "running" ? 0 : j.status === "queued" ? 1 : 2);
      const rank = new Map(pendingIds.map((id, i) => [id, i]));
      const list = jobs.map((j, i) => [j, i]).sort((a, b2) => order(a[0]) - order(b2[0])
        || (order(a[0]) === 1 ? (rank.get(a[0].id) ?? 0) - (rank.get(b2[0].id) ?? 0) : 0)
        || (order(a[0]) === 2 ? (Number(b2[0].finishedAt) || 0) - (Number(a[0].finishedAt) || 0) : a[1] - b2[1]));
      panel.append(h("div", { class: "tc-jobs" }, list.map(([j]) => jobView(j, pendingIds))));
    }
    panel.append(h("p", { class: "tc-hint", style: "margin-top:14px;text-align:center", text: t("q.background") }));
    $("#tc-main").scrollTop = keep;
  }
  function patchRunning() {
    const panel = $("#tc-panel-queue");
    const pendingIds = core.runnable(state.jobs, 99).map((j) => j.id);
    for (const job of state.jobs) {
      if (job.status !== "running") continue;
      const old = panel.querySelector('.tc-job[data-id="' + CSS.escape(job.id) + '"]');
      if (!old) return false;
      const fresh = jobView(job, pendingIds);
      const oldBars = old.querySelectorAll(".tc-progress > i");
      const newBars = fresh.querySelectorAll(".tc-progress > i");
      const oldLines = old.querySelectorAll(".tc-job-line, .tc-step > span");
      const newLines = fresh.querySelectorAll(".tc-job-line, .tc-step > span");
      if (oldBars.length !== newBars.length || oldLines.length !== newLines.length) { old.replaceWith(fresh); continue; }
      newBars.forEach((bar, i) => { oldBars[i].style.width = bar.style.width; });
      newLines.forEach((line, i) => { oldLines[i].replaceChildren(...line.childNodes); });
      old.querySelectorAll(".tc-step").forEach((step, i) => { step.className = fresh.querySelectorAll(".tc-step")[i].className; });
      const bar = old.querySelector(".tc-job-progress > .tc-progress"), nbar = fresh.querySelector(".tc-job-progress > .tc-progress");
      if (bar && nbar) { bar.className = nbar.className; bar.setAttribute("aria-valuenow", nbar.getAttribute("aria-valuenow")); }
    }
    return true;
  }

  // ───────────────────────────── the Documents tab
  async function loadDocuments() {
    try { state.documents = await OS.documents(); } catch (e) { Zotero.logError(e); state.documents = []; }
    state.documentsLoaded = true;
  }
  function locationLabel(doc) {
    if (doc.destination === "replace") return t("d.replaced");
    if (doc.destination === "restored") return t("d.restoredBadge");
    if (doc.destination === "attach") return doc.attached ? t("d.inZotero") : doc.attachmentLost ? t("d.attachmentLost") : t("d.inZotero");
    if (doc.destination === "text") return t("d.textOnly");
    return t("d.exported");
  }
  function docMenu(doc, anchor) {
    showMenu(anchor, [
      { icon: "pencil", label: t("d.rename"), run: () => renameDoc(doc), disabled: doc.destination === "replace" || doc.destination === "restored" },
      { icon: "folder", label: t("d.reveal"), run: () => attempt(() => OS.revealDocument(doc.id)), disabled: !doc.exists },
      doc.destination === "replace" ? { icon: "undo", label: t("d.restore"), run: () => restoreDoc(doc), disabled: !doc.backupExists } : null,
      "-",
      { icon: "x", label: t("d.forget"), run: () => forgetDoc(doc) },
      doc.destination !== "replace" && doc.destination !== "restored" ? { icon: "trash", label: t("d.delete"), bad: true, run: () => deleteDoc(doc), disabled: !doc.exists && !doc.attached } : null,
    ]);
  }
  async function renameDoc(doc) {
    let value = doc.title;
    const ok = await modal({
      title: t("d.renameTitle"),
      body: h("div", { class: "tc-section" }, h("input", { class: "tc-input", type: "text", value: doc.title, oninput: (e) => { value = e.target.value; } })),
      buttons: [{ label: t("c.cancel"), value: false }, { label: t("c.save"), value: true, kind: "primary" }],
    });
    if (ok && value.trim() && value !== doc.title) await attempt(() => OS.renameDocument(doc.id, value));
  }
  async function restoreDoc(doc) {
    if (await confirmModal(t("d.restore"), t("d.restoreConfirm", { title: doc.title }), t("d.restore"), true)) await attempt(() => OS.restoreOriginal(doc.id), t("d.restored"));
  }
  async function forgetDoc(doc) {
    if (await confirmModal(t("d.forget"), t("d.forgetConfirm", { title: doc.title }), t("d.forget"), false)) await attempt(() => OS.forgetDocument(doc.id));
  }
  async function deleteDoc(doc) {
    const text = doc.destination === "attach" ? t("d.deleteAttach", { title: doc.title }) : t("d.deleteFile", { file: doc.file });
    if (await confirmModal(t("d.delete").replace(/…$/, ""), text, t("c.delete"), true)) await attempt(() => OS.deleteResult(doc.id), t("d.deleted"));
  }
  async function preview(doc) {
    const pages = await attempt(() => OS.previewPages(doc.id, 4));
    if (!pages || !pages.length) return;
    modal({ title: doc.title, wide: true, body: h("div", { class: "tc-preview" }, pages.map((p) => h("figure", { style: "margin:0" }, h("img", { src: p.url, alt: "" }), h("figcaption", { class: "tc-hint", text: t("text.page") + " " + p.page })))) });
  }
  function docCard(doc) {
    const linkPill = !doc.exists && !doc.attached ? h("span", { class: "tc-pill tc-pill--bad", text: t("d.missingFile") })
      : doc.attachmentLost ? h("span", { class: "tc-pill tc-pill--warn", text: t("d.attachmentLost") })
        : h("span", { class: "tc-pill " + (doc.attached ? "tc-pill--ok" : "") }, doc.attached ? icon("check", 11) : null, locationLabel(doc));
    const thumb = h("div", { class: "tc-thumb", title: t("d.preview"), onclick: () => doc.exists && !doc.textOnly && preview(doc) },
      doc.thumbUrl && doc.exists ? h("img", { src: doc.thumbUrl, alt: "", loading: "lazy" }) : h("span", { class: "tc-tile", html: ico(doc.textOnly ? "lines" : "file", 22) }),
      h("div", { class: "oc-badges" }, h("span", { class: "tc-pill tc-pill--accent", text: engineName(doc.engine) }), linkPill));
    const metaRow = (k, v) => [h("dt", { text: k }), h("dd", { title: v, text: v })];
    const more = h("button", { type: "button", class: "tc-icon-btn", title: t("c.more"), "aria-label": t("c.more"), "aria-haspopup": "menu", html: ico("more"), onclick: (e) => docMenu(doc, e.currentTarget) });
    return h("div", { class: "tc-card tc-doccard" }, thumb,
      h("div", { class: "tc-doccard-body" },
        h("div", { class: "tc-doccard-title tc-clamp2", title: doc.title, text: doc.title }),
        h("dl", { class: "tc-meta oc-doc-meta" },
          metaRow(t("m.original"), doc.originalFile || "—"),
          metaRow(t("m.engine"), engineName(doc.engine) + (doc.engineVersion ? " " + doc.engineVersion : "")),
          metaRow(t("m.languages"), (doc.languages || []).map(langName).join(", ")),
          metaRow(t("m.pages"), fmtInt(doc.ocrPages) + " / " + fmtInt(doc.pageCount)),
          metaRow(t("m.date"), fmtDate(doc.createdAt)),
          metaRow(t("m.time"), doc.seconds ? duration(doc.seconds) : "—"),
          metaRow(t("m.size"), bytes(doc.originalBytes) + " → " + bytes(doc.bytes)),
          metaRow(t("m.location"), doc.path ? doc.path : locationLabel(doc)),
          metaRow(t("m.link"), !doc.originalExists ? t("d.originalMissing") : locationLabel(doc)),
          doc.backup ? metaRow(t("m.backup"), doc.backupExists ? doc.backup : "—") : null),
        h("div", { class: "tc-doccard-actions" },
          h("button", { type: "button", class: "tc-btn", disabled: (!doc.exists && !doc.attached) || null, onclick: () => attempt(() => OS.openDocument(doc.id)) }, icon("external", 14), t("d.open")),
          h("button", { type: "button", class: "tc-icon-btn", title: t("d.preview"), "aria-label": t("d.preview"), disabled: !doc.exists || doc.textOnly || null, html: ico("eye"), onclick: () => preview(doc) }),
          h("button", { type: "button", class: "tc-icon-btn", title: t("d.export"), "aria-label": t("d.export"), disabled: !doc.exists || null, html: ico("download"),
            onclick: async () => { const p = await attempt(() => OS.saveDocumentAs(doc.id, window)); if (p) toast(t("d.savedTo", { path: p })); } }),
          h("button", { type: "button", class: "tc-icon-btn", title: t("d.locate"), "aria-label": t("d.locate"), disabled: !doc.originalExists || null, html: ico("locate"), onclick: () => attempt(() => OS.locateInZotero(doc.id)) }),
          more)));
  }
  function renderDocuments() {
    if (state.tab !== "documents") return;
    const panel = $("#tc-panel-documents");
    const focusId = document.activeElement && document.activeElement.id;
    const caret = focusId === "oc-doc-search" ? document.activeElement.selectionStart : null;
    panel.replaceChildren();
    const f = state.docFilters;
    const all = state.documents;
    const engines = [...new Set(all.map((d) => d.engine))];
    panel.append(h("div", { class: "tc-toolbar" },
      h("h2", { text: t("d.title") }),
      h("span", { class: "tc-pill", text: all.length === 1 ? t("d.countOne") : t("d.count", { n: all.length }) }),
      h("span", { class: "tc-grow" }),
      h("button", { type: "button", class: "tc-btn", onclick: () => attempt(() => OS.revealDocument("")) }, icon("folder", 14), t("d.openFolder"))));
    panel.append(h("div", { class: "tc-filters", style: "grid-template-columns:minmax(180px,1fr) repeat(2,minmax(130px,200px))" },
      h("div", { class: "tc-search" }, h("span", { html: ico("search", 15) }),
        h("input", { class: "tc-input", id: "oc-doc-search", type: "search", value: f.query, placeholder: t("d.search"), "aria-label": t("d.search"), oninput: (e) => { f.query = e.target.value; renderDocuments(); } })),
      select({ "aria-label": t("m.engine"), onchange: (e) => { f.engine = e.target.value; renderDocuments(); } }, f.engine, [{ value: "", label: t("d.allEngines") }, ...engines.map((x) => ({ value: x, label: engineName(x) }))]),
      select({ "aria-label": t("m.link"), onchange: (e) => { f.link = e.target.value; renderDocuments(); } }, f.link, [{ value: "", label: t("d.anyLink") }, { value: "attached", label: t("d.attachedOnly") }, { value: "detached", label: t("d.detachedOnly") }])));
    const list = core.filterDocuments(all.map((d) => ({ ...d, attachmentItemKey: d.attached ? d.attachmentItemKey : "" })), f).map((d) => all.find((x) => x.id === d.id));
    if (!state.documentsLoaded) panel.append(h("div", { class: "tc-empty" }, h("p", { text: t("c.working") })));
    else if (!all.length) panel.append(h("div", { class: "tc-empty" }, h("span", { class: "tc-tile", html: ico("files", 22) }), h("p", { text: t("d.empty") })));
    else if (!list.length) panel.append(h("div", { class: "tc-empty" }, h("p", { text: t("d.noMatch") })));
    else panel.append(h("div", { class: "tc-docgrid" }, list.map(docCard)));
    if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); if (caret != null) { try { el.setSelectionRange(caret, caret); } catch (e) {} } } }
  }
  async function refreshDocuments() { await loadDocuments(); renderDocuments(); renderTabs(); }

  // ───────────────────────────── the Settings tab
  async function refreshEngine() {
    try { state.engine = await OS.engine(); } catch (e) { Zotero.logError(e); }
    renderTabs();
    if (state.tab === "settings") renderSettings();
    if (state.tab === "ocr") renderOcr();
    if (state.tab === "queue") renderQueue();
  }
  async function refreshStorage() {
    try { state.storage = await OS.storage(); } catch (e) { state.storage = null; }
    if (state.tab === "settings") renderSettings();
  }
  async function loadCatalog() { try { state.catalog = await OS.languageCatalog(); } catch (e) { state.catalog = []; } if (state.tab === "settings") renderSettings(); }
  async function installFlow(kind) {
    const e = state.engine || {};
    const sizes = OS.installSizes;
    if (kind === "base" && !e.installed) {
      let python = "3.12";
      try { python = JSON.parse(await Zotero.File.getContentsFromURLAsync("chrome://nodus/content/runtime/ocr/python.json")).version; } catch (err) {}
      const langs = [...new Set(["osd", ...settings().languages])];
      const catalog = state.catalog || (await OS.languageCatalog().catch(() => []));
      const langBytes = langs.reduce((n, c) => n + ((catalog.find((x) => x.variant === "fast" && x.code === c) || {}).size || 0), 0);
      const ok = await modal({
        title: t("s.installTitle"),
        body: h("div", { class: "tc-section" }, h("p", { text: t("s.installText") }),
          h("ul", null,
            h("li", { text: t("s.installPython", { v: python }) + " · ≈ " + bytes(sizes.python) }),
            h("li", { text: t("s.installLibs") + " · ≈ " + bytes(sizes.base) }),
            h("li", { text: t("s.installLangs", { langs: langs.filter((c) => c !== "osd").map(langName).join(", ") }) + " · " + bytes(langBytes) })),
          h("p", { class: "tc-hint", text: t("s.installTotal", { size: bytes(sizes.python + sizes.base + langBytes), disk: bytes(sizes.baseDisk + langBytes) }) }),
          h("p", { class: "tc-hint", text: t("s.license") })),
        buttons: [{ label: t("c.cancel"), value: false }, { label: t("s.installOk"), value: true, kind: "primary" }],
      });
      if (!ok) return;
    }
    const run = OS.install(kind === "update" ? "base" : kind);
    refreshEngine();
    try { await run; toast(t("s.installed")); }
    catch (err) { if (!/OCR_CANCELLED/.test(String(err && err.message))) toast(t("s.installFailed", { error: errText(err) }), true); }
    refreshEngine(); refreshStorage(); loadCatalog();
  }
  async function installRapid(size) {
    const m = await Zotero.File.getContentsFromURLAsync("chrome://nodus/content/runtime/ocr/models.json").then(JSON.parse).catch(() => null);
    const modelBytes = m ? Object.values(m.rapidocr.files).filter((f) => f.size_of === size && !f.bundled).reduce((n, f) => n + f.size, 0) + m.rapidocr.orientation.size : 0;
    const total = (state.engine && state.engine.rapidocr ? 0 : OS.installSizes.rapidocr) + modelBytes;
    if (!(await confirmModal(t("s.rapidTitle"), t("s.rapidConfirm", { size, mb: bytes(total) }), t("s.installOk"), false))) return;
    const run = OS.install("rapidocr", { size });
    refreshEngine();
    try { await run; toast(t("s.installed")); } catch (err) { if (!/OCR_CANCELLED/.test(String(err && err.message))) toast(t("s.installFailed", { error: errText(err) }), true); }
    refreshEngine(); refreshStorage();
  }
  function installProgress(job) {
    return h("div", { class: "oc-install-progress" },
      h("div", { class: "tc-job-line" }, h("span", null, h("b", { text: t("s.phase." + job.phase) }), job.detail ? " · " + job.detail : ""), h("span", { text: Math.round(job.fraction * 100) + "%" })),
      h("div", { class: "tc-progress" }, h("i", { style: "width:" + Math.round(job.fraction * 100) + "%" })),
      h("div", null, h("button", { type: "button", class: "tc-btn", onclick: () => OS.cancelInstall() }, t("s.cancelInstall"))));
  }
  let langPick = { code: "", variant: "fast" };
  function renderSettings() {
    if (state.tab !== "settings") return;
    const panel = $("#tc-panel-settings");
    const keep = $("#tc-main").scrollTop;
    const e = state.engine || { installed: false, languages: { fast: [], best: [] }, versions: {}, rapidSizes: [] };
    const s = settings();
    const job = e.job;
    const status = !e.supported && e.reason ? ["tc-pill--bad", t("s.unsupported")] : job ? ["tc-pill--accent", t("s.installing")] : e.installed ? (e.updateAvailable ? ["tc-pill--warn", t("s.updateAvailable")] : ["tc-pill--ok", t("s.ready")]) : ["", t("s.missing")];
    const versions = e.versions || {};
    const engineCard = h("div", { class: "tc-card tc-wide" },
      h("h2", null, icon("scan-text"), t("s.engineTitle"), h("span", { class: "tc-pill " + status[0], style: "margin-left:auto" }, h("span", { class: "tc-dot" }), status[1])),
      h("p", { class: "tc-hint", text: t("s.engineText") }),
      h("div", { class: "tc-card-body" },
        !e.supported && e.reason ? h("div", { class: "tc-note tc-note--bad" }, icon("alert"), h("span", { text: t("s.reason." + e.reason, { platform: e.platform }) })) : null,
        job && job.kind !== "rapidocr" ? installProgress(job) : null,
        e.installed ? h("dl", { class: "tc-kv" }, ["ocrmypdf", "tesseract", "pikepdf", "pypdfium2", "rapidocr", "onnxruntime", "python"].filter((k) => versions[k]).map((k) =>
          h("div", null, h("dt", { text: { ocrmypdf: "OCRmyPDF", tesseract: "Tesseract", pikepdf: "pikepdf", pypdfium2: "pdfium", rapidocr: "RapidOCR", onnxruntime: "ONNX Runtime", python: "Python" }[k] }), h("dd", { text: String(versions[k]).slice(0, 40) })))) : null,
        h("div", { class: "tc-row" },
          !e.installed ? h("button", { type: "button", class: "tc-btn tc-btn--primary", disabled: !!job || !e.supported || null, onclick: () => installFlow("base") }, icon("download", 14), t("s.install")) : null,
          e.installed && e.updateAvailable ? h("button", { type: "button", class: "tc-btn tc-btn--primary", disabled: !!job || null, onclick: () => installFlow("update") }, icon("refresh", 14), t("s.update")) : null,
          e.installed ? h("button", { type: "button", class: "tc-btn", disabled: !!job || null, onclick: () => installFlow("repair") }, icon("refresh", 14), t("s.repair")) : null,
          e.installed ? h("button", { type: "button", class: "tc-btn", disabled: !!job || null, onclick: async () => { const d = await attempt(() => OS.verifyFiles()); if (d) toast(d.length ? t("s.damaged", { n: d.length }) : t("s.verified")); } }, icon("file-check", 14), t("s.verify")) : null,
          h("span", { class: "tc-grow", style: "flex:1" }),
          e.installed ? h("button", { type: "button", class: "tc-btn tc-btn--danger", disabled: !!job || null, onclick: async () => { if (await confirmModal(t("s.uninstall"), t("s.uninstallConfirm"), t("s.uninstall"), true)) { await attempt(() => OS.uninstall({}), t("s.uninstalled")); refreshEngine(); refreshStorage(); } } }, icon("trash", 14), t("s.uninstall")) : null),
        h("p", { class: "tc-hint", text: t("s.license") })));
    // Languages
    const have = e.languages || { fast: [], best: [] };
    const catalog = state.catalog || [];
    const avail = catalog.filter((c) => c.variant === langPick.variant && !c.installed && c.code !== "osd").sort((a, b) => collator().compare(a.name, b.name));
    if (!avail.some((c) => c.code === langPick.code)) langPick.code = avail.length ? (avail.find((c) => c.code === "spa") || avail[0]).code : "";
    const chipList = (variant) => have[variant].filter((c) => c !== "osd").length
      ? h("div", { class: "oc-lang-list" }, have[variant].filter((c) => c !== "osd").map((code) => h("span", { class: "oc-chip" }, langName(code),
        h("button", { type: "button", title: t("s.langRemove", { lang: langName(code) }), "aria-label": t("s.langRemove", { lang: langName(code) }), html: ico("x", 12), onclick: () => attempt(() => OS.removeLanguage(variant, code)).then(() => { refreshEngine(); loadCatalog(); refreshStorage(); }) }))))
      : h("span", { class: "tc-hint", text: t("s.langNone") });
    const langCard = h("div", { class: "tc-card" },
      h("h2", null, icon("languages"), t("s.langTitle")),
      h("p", { class: "tc-hint", text: t("s.langText") }),
      h("div", { class: "tc-card-body" },
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: "Tesseract " + t("s.langFast") }), chipList("fast")),
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: "Tesseract " + t("s.langBest") }), chipList("best")),
        e.installed ? h("div", { class: "oc-lang-add" },
          h("label", { class: "tc-section" }, h("span", { class: "tc-label", text: t("s.langPick") }),
            select({ "data-search": "on", onchange: (ev) => { langPick.code = ev.target.value; } }, langPick.code, avail.map((c) => ({ value: c.code, label: c.name, sub: c.code + " · " + bytes(c.size) })))),
          h("label", { class: "tc-section" }, h("span", { class: "tc-label", text: t("s.langVariant") }),
            select({ onchange: (ev) => { langPick.variant = ev.target.value; renderSettings(); } }, langPick.variant, [{ value: "fast", label: t("s.langFast") }, { value: "best", label: t("s.langBest") }])),
          h("button", { type: "button", class: "tc-btn", disabled: !langPick.code || !!job || null,
            onclick: async () => { const run = OS.install("language", { variant: langPick.variant, code: langPick.code }); refreshEngine(); try { await run; toast(t("s.installed")); } catch (err) { toast(t("s.installFailed", { error: errText(err) }), true); } refreshEngine(); loadCatalog(); refreshStorage(); } },
            icon("download", 14), t("s.langAdd"))) : null,
        job && job.kind === "language" ? installProgress(job) : null));
    // RapidOCR
    const rapidCard = h("div", { class: "tc-card" },
      h("h2", null, icon("sparkles"), t("s.rapidTitle")),
      h("p", { class: "tc-hint", text: t("s.rapidText") }),
      h("div", { class: "tc-card-body" },
        h("div", { class: "oc-rapid-sizes" }, ["tiny", "small", "medium"].map((size) => {
          const installed = (e.rapidSizes || []).includes(size);
          return h("div", { class: "oc-rapid-size" }, h("b", { text: engineName("rapidocr-" + size) }), h("span", { text: t("engine.rapidocr-" + size + ".d") }),
            installed ? h("span", { class: "tc-pill tc-pill--ok" }, icon("check", 11), t("s.rapidInstalled"))
              : h("button", { type: "button", class: "tc-btn", disabled: !e.installed || !!job || null, onclick: () => installRapid(size) }, icon("download", 14), t("s.install")));
        })),
        job && job.kind === "rapidocr" ? installProgress(job) : null,
        e.rapidocr ? h("div", null, h("button", { type: "button", class: "tc-btn tc-btn--danger", disabled: !!job || null, onclick: async () => { if (await confirmModal(t("s.rapidRemove"), t("s.uninstallConfirm"), t("s.rapidRemove"), true)) { await attempt(() => OS.uninstall({ component: "rapidocr" })); refreshEngine(); refreshStorage(); } } }, icon("trash", 14), t("s.rapidRemove"))) : null));
    // Defaults
    const defaultsCard = h("div", { class: "tc-card" },
      h("h2", null, icon("sliders"), t("s.defaultsTitle")),
      h("p", { class: "tc-hint", text: t("s.defaultsText") }),
      h("div", { class: "tc-card-body" },
        h("label", { class: "tc-check" }, h("input", { type: "checkbox", checked: s.notifications || null, onchange: (ev) => OS.setSettings({ notifications: ev.target.checked }) }), h("span", { text: t("s.notifications") })),
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: t("s.exportFolder") }),
          h("div", { class: "tc-path", text: s.exportDir || OS.paths().exports }),
          h("div", { class: "tc-row" },
            h("button", { type: "button", class: "tc-btn", onclick: async () => { await attempt(() => OS.pickExportDir(window)); renderSettings(); } }, icon("folder", 14), t("s.choose")),
            s.exportDir ? h("button", { type: "button", class: "tc-btn tc-btn--ghost", onclick: () => { OS.setSettings({ exportDir: "" }); renderSettings(); } }, t("s.default")) : null))));
    // Performance
    const hw = OS.hardware();
    const rates = OS.rates();
    const rateRows = Object.entries(rates).sort((a, b) => a[0].localeCompare(b[0])).map(([key, r]) => {
      const [engineId, workers] = key.split("@");
      return h("div", { text: t("s.rateRow", { engine: engineName(engineId), workers, spp: (r.spp || 0).toFixed(2), n: r.n }) });
    });
    const perfCard = h("div", { class: "tc-card" },
      h("h2", null, icon("hourglass"), t("s.perfTitle")),
      h("p", { class: "tc-hint", text: t("s.hardware", { cores: hw.cores, memory: bytes(hw.memory), arch: hw.os + " " + hw.arch }) }),
      h("div", { class: "tc-card-body" },
        h("p", { class: "tc-hint", text: t("s.perfText") }),
        h("dl", { class: "tc-kv" }, ["low", "balanced", "accurate"].map((p) => {
          const r = core.recommend(hw, p, p === "low" ? "tesseract-fast" : s.engine, {});
          return h("div", null, h("dt", { text: t("profile." + p) }), h("dd", { text: t("q.workers", { n: r.workers }) + " · " + r.documents }));
        })),
        h("div", { class: "tc-section" }, h("span", { class: "tc-label", text: t("s.rates") }), rateRows.length ? h("div", { class: "oc-rates" }, rateRows) : h("span", { class: "tc-hint", text: t("s.noRates") }))));
    // Storage
    const st = state.storage;
    const colors = ["var(--nd-accent)", "#6366f1", "#0ea5e9", "#a3a3a3", "#16a34a", "#d97706"];
    const parts = st ? [["s.storageEngine", st.engine], ["s.storageLanguages", st.languages], ["s.storageModels", st.models], ["s.storageTemp", st.temp], ["s.storageResults", st.results], ["s.storageBackups", st.backups]] : [];
    const total = parts.reduce((n, p) => n + p[1], 0) || 1;
    const storageCard = h("div", { class: "tc-card" },
      h("h2", null, icon("folder"), t("s.storageTitle")),
      h("div", { class: "tc-card-body" },
        st ? h("div", { class: "tc-storage" },
          h("div", { class: "tc-storage-bar" }, parts.map((p, i) => h("i", { style: "width:" + (100 * p[1] / total) + "%;background:" + colors[i] }))),
          parts.map((p, i) => h("div", { class: "tc-storage-row" }, h("i", { style: "background:" + colors[i] }), h("span", { text: t(p[0]) }), h("b", { text: bytes(p[1]) })))) : h("p", { class: "tc-hint", text: t("c.working") }),
        h("div", { class: "tc-row" },
          h("button", { type: "button", class: "tc-btn", onclick: async () => { await attempt(() => OS.clearTemporary()); refreshStorage(); } }, icon("trash", 14), t("s.clearTemp")),
          h("button", { type: "button", class: "tc-btn tc-btn--ghost", onclick: () => { try { Zotero.launchFile(OS.paths().engine); } catch (err) {} } }, icon("folder", 14), t("s.openEngineFolder")),
          h("button", { type: "button", class: "tc-btn tc-btn--ghost", onclick: () => attempt(() => OS.revealDocument("")) }, icon("folder", 14), t("s.openResultsFolder")))));
    const privacyCard = h("div", { class: "tc-card tc-wide" }, h("h2", null, icon("lock"), t("s.privacyTitle")), h("p", { class: "tc-hint", style: "margin-top:6px", text: t("s.privacyText") }));
    panel.replaceChildren(h("div", { class: "tc-settings" }, engineCard, langCard, rapidCard, defaultsCard, perfCard, storageCard, privacyCard));
    $("#tc-main").scrollTop = keep;
  }

  // ───────────────────────────── tabs and shell
  const TABS = ["ocr", "queue", "documents", "settings"];
  function renderTabs() {
    const nav = $("#tc-tabs");
    const counts = { queue: OS.activeCount(), documents: state.documents.length };
    nav.replaceChildren(...TABS.map((id) => h("button", {
      type: "button", class: "tc-tab", role: "tab", id: "tc-tab-" + id, "aria-selected": String(state.tab === id), "aria-controls": "tc-panel-" + id, tabindex: state.tab === id ? "0" : "-1",
      onclick: () => selectTab(id),
      onkeydown: (e) => {
        const i = TABS.indexOf(id);
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]; selectTab(next); $("#tc-tab-" + next).focus(); }
      },
    }, icon({ ocr: "scan-text", queue: "hourglass", documents: "files", settings: "gear" }[id], 15), t("tab." + id),
      counts[id] ? h("span", { class: "tc-count" + (id === "queue" ? " tc-count--live" : ""), text: String(counts[id]) }) : null)));
  }
  function renderPanel() {
    for (const id of TABS) { const p = $("#tc-panel-" + id); p.hidden = id !== state.tab; p.setAttribute("aria-labelledby", "tc-tab-" + id); }
    if (state.tab === "ocr") renderOcr();
    if (state.tab === "queue") renderQueue();
    if (state.tab === "documents") renderDocuments();
    if (state.tab === "settings") renderSettings();
  }
  function selectTab(id) {
    if (!TABS.includes(id)) return;
    closeMenu();
    state.tab = id;
    $("#tc-main").scrollTop = 0;
    $("#tc-main").style.overflow = id === "ocr" ? "hidden" : "";
    renderTabs();
    renderPanel();
    if (id === "documents") refreshDocuments();
    if (id === "settings") { refreshEngine(); refreshStorage(); loadCatalog(); }
  }
  function renderAll() {
    document.documentElement.lang = lang;
    document.title = t("app.title") + " · Nodus for Zotero";
    $("#tc-title").textContent = t("app.title");
    $("#tc-subtitle").textContent = t("app.subtitle");
    const tile = $(".tc-header .tc-tile"); if (tile) tile.innerHTML = ico("scan-text", 20);
    renderTabs();
    renderPanel();
  }

  // ───────────────────────────── live updates
  let jobsTimer = null;
  const unsubscribe = OS.onChange((ev) => {
    if (ev.kind === "jobs") {
      const before = state.jobs;
      state.jobs = OS.jobs();
      const shape = (list) => list.map((j) => j.id + ":" + j.status + ":" + j.priority).join("|");
      const sameShape = shape(before) === shape(state.jobs);
      if (state.tab === "queue" && !(sameShape && patchRunning())) { clearTimeout(jobsTimer); jobsTimer = setTimeout(renderQueue, 30); }
      if (!sameShape) {
        renderTabs();
        if (state.tab === "ocr") scheduleRender();
      }
    } else if (ev.kind === "finished") {
      loadDocuments().then(() => { renderTabs(); renderDocuments(); });
      // The processed attachment's analysis changes: read it again.
      const job = ev.job;
      const row = state.rows.find((r) => r.libraryID === job.libraryID && r.key === job.attachmentKey);
      if (row) OS.analyze([row.id], { cachedOnly: true, onEach: (id, s) => { row.summary = s; } }).then(scheduleRender).catch(() => {});
      if (job.result && job.result.destination === "attach" && state.scope.kind !== "selection") setTimeout(() => loadRows(), 1500);
    } else if (ev.kind === "engine") {
      refreshEngine();
      if (ev.done) { refreshStorage(); if (state.tab === "ocr") autoAnalyze(); }
    } else if (ev.kind === "documents") {
      refreshDocuments();
    } else if (ev.kind === "storage") refreshStorage();
    else if (ev.kind === "settings") { if (state.tab === "ocr") scheduleRender(); if (state.tab === "queue") renderQueue(); }
    else if (ev.kind === "analysis") {
      // Another view (the sidebar) analysed documents shown here.
      const ids = new Set(ev.ids || []);
      const rows = state.rows.filter((r) => ids.has(r.id) && (!r.summary || r.summary.approximate));
      if (rows.length && !state.analysis) OS.analyze(rows.map((r) => r.id), { cachedOnly: true, onEach: (id, s) => { const r = rows.find((x) => x.id === id); if (r) r.summary = s; } }).then(scheduleRender).catch(() => {});
    }
  });
  const prefObservers = [];
  try {
    prefObservers.push(Zotero.Prefs.registerObserver("nodus.lang", () => { lang = OS.language(); t = strings.ocrStrings(lang); renderAll(); }));
    prefObservers.push(Zotero.Prefs.registerObserver("nodus.accent", () => applyAccent()));
  } catch (e) {}
  // ETA and elapsed time move even between progress events.
  const ticker = setInterval(() => { if (state.tab === "queue" && state.jobs.some((j) => j.status === "running")) patchRunning(); }, 1000);
  window.addEventListener("unload", () => {
    clearInterval(ticker);
    stopAnalysis();
    try { unsubscribe(); } catch (e) {}
    for (const id of prefObservers) { try { Zotero.Prefs.unregisterObserver(id); } catch (e) {} }
  });

  // Called by the service when the window is already open and the person asks for it again.
  function receive(selection) {
    const s = selection || {};
    if (s.itemIDs && s.itemIDs.length) useSelection(s.itemIDs);
    else if (s.collectionID) { const c = Zotero.Collections.get(s.collectionID); state.scope = { kind: "collection", libraryID: c ? c.libraryID : state.scope.libraryID, collectionID: s.collectionID, includeSub: true }; loadRows(); }
    else if (s.libraryID) { state.scope = { kind: "library", libraryID: s.libraryID, collectionID: 0, includeSub: true }; loadRows(); }
    selectTab(s.tab || state.tab);
  }
  window.NodusOcrCenter = { receive };

  // ───────────────────────────── start
  applyAccent();
  $("#tc-app").hidden = false;
  const initial = OS.takeSelection();
  state.tab = TABS.includes(initial.tab) ? initial.tab : "ocr";
  $("#tc-main").style.overflow = state.tab === "ocr" ? "hidden" : "";
  renderAll();
  (async () => {
    try { state.engine = await OS.engine(); } catch (e) {}
    if (initial.itemIDs && initial.itemIDs.length) useSelection(initial.itemIDs);
    else if (initial.collectionID) receive({ collectionID: initial.collectionID, tab: state.tab });
    else if (initial.libraryID) receive({ libraryID: initial.libraryID, tab: state.tab });
    else loadRows();
    renderTabs();
  })();
  loadDocuments().then(() => renderTabs());
  if (state.tab === "settings") { refreshStorage(); loadCatalog(); }
})();
