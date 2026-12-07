// SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// OCR Center of Nodus for Zotero: pure helpers (no Zotero, no files), tested in Node by
// scripts/test-zotero-ocr.mjs. See docs/ocr-center.md.
//
//  - engines, languages and their Tesseract codes;
//  - the text-layer classification of every page and of the document;
//  - settings, performance profiles and the global concurrency budget;
//  - page selection (missing text, all, current page, ranges, outline sections);
//  - progress and time estimates from the throughput observed on this computer;
//  - queue helpers and file names.

import {
  detectLanguage, normalizeLanguage, parsePageRange, compressPages, formatBytes, formatDuration,
  moveJob as moveQueuedJob,
} from "./translation-core.sys.mjs";

export { parsePageRange, compressPages, formatBytes, formatDuration };

// ── engines ─────────────────────────────────────────────────────────────────
// ram: resident memory of one OCRmyPDF worker thread with that engine, measured on the
// reference computer of docs/ocr-validation-report.md (bytes, rounded up). It sizes the
// worker budget; it is not shown as a promise.
export const ENGINES = {
  "tesseract-fast": { family: "tesseract", data: "fast", component: "base", ram: 160e6, accuracy: 1 },
  "tesseract-best": { family: "tesseract", data: "best", component: "base", ram: 260e6, accuracy: 2 },
  "rapidocr-tiny": { family: "rapidocr", size: "tiny", component: "rapidocr", ram: 650e6, accuracy: 1 },
  "rapidocr-small": { family: "rapidocr", size: "small", component: "rapidocr", ram: 1100e6, accuracy: 2 },
  "rapidocr-medium": { family: "rapidocr", size: "medium", component: "rapidocr", ram: 1600e6, accuracy: 3 },
};
export const ENGINE_IDS = Object.keys(ENGINES);
export const DEFAULT_ENGINE = "tesseract-fast";
// The base Python process (OCRmyPDF, pikepdf, pdfium) before any worker.
export const BASE_RAM = 180e6;

// ── languages ───────────────────────────────────────────────────────────────
// Tesseract traineddata codes shown first, with their ISO 639-1 equivalents for metadata
// and detection. Every other code of the pinned tessdata repositories is offered too, by code.
export const OCR_LANGUAGES = [
  { code: "eng", iso: "en", en: "English", es: "Inglés" },
  { code: "spa", iso: "es", en: "Spanish", es: "Español" },
  { code: "fra", iso: "fr", en: "French", es: "Francés" },
  { code: "deu", iso: "de", en: "German", es: "Alemán" },
  { code: "ita", iso: "it", en: "Italian", es: "Italiano" },
  { code: "por", iso: "pt", en: "Portuguese", es: "Portugués" },
  { code: "cat", iso: "ca", en: "Catalan", es: "Catalán" },
  { code: "glg", iso: "gl", en: "Galician", es: "Gallego" },
  { code: "eus", iso: "eu", en: "Basque", es: "Euskera" },
  { code: "lat", iso: "la", en: "Latin", es: "Latín" },
  { code: "nld", iso: "nl", en: "Dutch", es: "Neerlandés" },
  { code: "swe", iso: "sv", en: "Swedish", es: "Sueco" },
  { code: "dan", iso: "da", en: "Danish", es: "Danés" },
  { code: "nor", iso: "no", en: "Norwegian", es: "Noruego" },
  { code: "fin", iso: "fi", en: "Finnish", es: "Finés" },
  { code: "pol", iso: "pl", en: "Polish", es: "Polaco" },
  { code: "ces", iso: "cs", en: "Czech", es: "Checo" },
  { code: "slk", iso: "sk", en: "Slovak", es: "Eslovaco" },
  { code: "slv", iso: "sl", en: "Slovenian", es: "Esloveno" },
  { code: "hrv", iso: "hr", en: "Croatian", es: "Croata" },
  { code: "hun", iso: "hu", en: "Hungarian", es: "Húngaro" },
  { code: "ron", iso: "ro", en: "Romanian", es: "Rumano" },
  { code: "tur", iso: "tr", en: "Turkish", es: "Turco" },
  { code: "ell", iso: "el", en: "Greek", es: "Griego" },
  { code: "grc", iso: "", en: "Ancient Greek", es: "Griego antiguo" },
  { code: "rus", iso: "ru", en: "Russian", es: "Ruso" },
  { code: "ukr", iso: "uk", en: "Ukrainian", es: "Ucraniano" },
  { code: "bul", iso: "bg", en: "Bulgarian", es: "Búlgaro" },
  { code: "srp", iso: "sr", en: "Serbian", es: "Serbio" },
  { code: "ara", iso: "ar", en: "Arabic", es: "Árabe" },
  { code: "heb", iso: "he", en: "Hebrew", es: "Hebreo" },
  { code: "fas", iso: "fa", en: "Persian", es: "Persa" },
  { code: "hin", iso: "hi", en: "Hindi", es: "Hindi" },
  { code: "chi_sim", iso: "zh-CN", en: "Chinese (simplified)", es: "Chino (simplificado)" },
  { code: "chi_tra", iso: "zh-TW", en: "Chinese (traditional)", es: "Chino (tradicional)" },
  { code: "jpn", iso: "ja", en: "Japanese", es: "Japonés" },
  { code: "kor", iso: "ko-KR", en: "Korean", es: "Coreano" },
  { code: "vie", iso: "vi", en: "Vietnamese", es: "Vietnamita" },
  { code: "ind", iso: "id", en: "Indonesian", es: "Indonesio" },
  { code: "frk", iso: "", en: "German (Fraktur)", es: "Alemán (Fraktur)" },
  { code: "deu_latf", iso: "", en: "German (Latin Fraktur)", es: "Alemán (Fraktur latina)" },
  { code: "spa_old", iso: "", en: "Old Spanish", es: "Español antiguo" },
  { code: "ita_old", iso: "", en: "Old Italian", es: "Italiano antiguo" },
  { code: "frm", iso: "", en: "Middle French", es: "Francés medio" },
  { code: "enm", iso: "", en: "Middle English", es: "Inglés medio" },
];
const BY_CODE = new Map(OCR_LANGUAGES.map((l) => [l.code, l]));
const BY_ISO = new Map(OCR_LANGUAGES.filter((l) => l.iso).map((l) => [l.iso, l.code]));
export function languageName(code, ui) {
  const l = BY_CODE.get(code);
  if (l) return ui === "es" ? l.es : l.en;
  // The other Tesseract languages: the ISO 639 name when the runtime knows it ("afr" →
  // Afrikaans), else the code. Script data ("script/Latin") and variants keep their code.
  const base = String(code || "").split("_")[0];
  if (/^[a-z]{3}$/.test(base)) {
    try {
      const name = new Intl.DisplayNames([ui === "es" ? "es" : "en"], { type: "language", fallback: "none" }).of(base);
      if (name && name.toLowerCase() !== base) return name.charAt(0).toUpperCase() + name.slice(1) + (base !== code ? " (" + code + ")" : "");
    } catch (e) {}
  }
  return String(code || "");
}
// RapidOCR's PP-OCRv6 reads these Latin-script and CJK languages with one model (OCRmyPDF 17.15,
// ocrmypdf/rapidocr/languages.py). Others are left to Tesseract in this version.
export const RAPIDOCR_LANGUAGES = new Set(("eng chi_sim chi_tra jpn afr aze bos cat ces cym dan deu est eus fin "
  + "fra gle glg hrv hun ind isl ita kmr lat lav lit ltz mlt mri msa nld nor oci pol por que ron slk slv spa sqi "
  + "srp_latn swa swe tgl tur uzb vie").split(" "));
export function engineReads(engine, languages) {
  const def = ENGINES[engine];
  if (!def) return false;
  if (def.family !== "rapidocr") return true;
  return (languages || []).every((code) => RAPIDOCR_LANGUAGES.has(code));
}
// Zotero's Language field ("en", "en-US", "English", "Español", "spa") → a Tesseract code.
export function tesseractLanguage(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (BY_CODE.has(lower)) return lower;
  const iso = normalizeLanguage(raw);
  if (iso && BY_ISO.has(iso)) return BY_ISO.get(iso);
  const base = lower.split(/[-_\s]/)[0];
  if (BY_ISO.has(base)) return BY_ISO.get(base);
  return "";
}
// The language to use when the user leaves "Automatic": the item's Language field, else the
// language of an existing (partial) text layer when the detector is sure, else the default.
export function chooseLanguages({ itemLanguage, sample, fallback }) {
  const fromItem = tesseractLanguage(itemLanguage);
  if (fromItem) return { languages: [fromItem], source: "metadata" };
  const detected = detectLanguage(sample || "");
  const fromText = detected.confidence >= 0.5 ? tesseractLanguage(detected.code) : "";
  if (fromText) return { languages: [fromText], source: "text" };
  const list = (Array.isArray(fallback) ? fallback : []).filter((c) => /^[a-z_]{3,12}$/.test(c));
  return { languages: list.length ? list : ["eng"], source: "default" };
}

// ── text layer ──────────────────────────────────────────────────────────────
// Thresholds of the page classification. A page counts as having usable text only when the
// text is more than a page number, a running head or a watermark: enough characters AND, on a
// page covered by an image (a scan), enough of the page area actually covered by text.
export const LAYER = {
  minChars: 40,          // fewer visible characters is never usable text
  scanImage: 0.5,        // an image covering at least half the page makes it a scan
  scanMinChars: 160,     // a scan needs this many characters of text over it…
  scanMinArea: 0.03,     // …covering at least 3 % of the page (a watermark line covers ~1 %)
  figureImage: 0.15,     // a vector page with a sizeable image and no text may hold text in it
  ocrMinChars: 20,       // invisible text from this size on is an OCR layer
  suspectWordlike: 0.55, // share of tokens that look like words below which a layer is suspect
  suspectMinTokens: 25,  // too few tokens to judge
};
// One page's features (nodus_ocr.py --analyze) → its state:
//   text    usable text drawn on the page (born-digital, or a scan with real text on it)
//   ocr     an invisible OCR layer that reads like text
//   suspect an invisible OCR layer that does not read like text (an estimate, not a measure)
//   none    no usable text: needs OCR
//   blank   no text and nothing an OCR engine could read
export function classifyPage(f) {
  const vis = Number(f && f.vis) || 0;
  const inv = Number(f && f.inv) || 0;
  const img = Number(f && f.img) || 0;
  const area = Number(f && f.txt) || 0;
  const tokens = Number(f && f.tok) || 0;
  const wordlike = Number(f && f.wl) || 0;
  if (inv >= LAYER.ocrMinChars && inv >= vis) {
    const judged = tokens >= LAYER.suspectMinTokens;
    return judged && wordlike < LAYER.suspectWordlike ? "suspect" : "ocr";
  }
  if (img >= LAYER.scanImage) {
    if (vis >= LAYER.scanMinChars && area >= LAYER.scanMinArea) return "text";
    return "none";
  }
  if (vis >= LAYER.minChars) return "text";
  if (img >= LAYER.figureImage) return "none";
  // A short vector page (a title page, a part divider): its text, if any, is real text.
  if (vis > 0) return "text";
  return "blank";
}
export const PAGE_STATES = ["text", "ocr", "suspect", "none", "blank"];
// Document states shown by the interface.
export const DOC_STATES = ["unknown", "text", "ocr", "partial", "scanned", "suspect", "inaccessible"];
export function summarizeAnalysis(analysis) {
  if (!analysis) return { state: "unknown", pages: 0, counts: {}, needs: [], usable: 0 };
  if (analysis.ok === false) return { state: "inaccessible", code: analysis.code || "PDF_DAMAGED", pages: 0, counts: {}, needs: [], usable: 0 };
  const states = (analysis.pages || []).map(classifyPage);
  const counts = Object.fromEntries(PAGE_STATES.map((s) => [s, 0]));
  for (const s of states) counts[s]++;
  const pages = states.length;
  const needs = [], suspect = [];
  states.forEach((s, i) => { if (s === "none") needs.push(i + 1); if (s === "suspect") suspect.push(i + 1); });
  const usable = counts.text + counts.ocr;
  const content = pages - counts.blank;
  let state;
  if (!pages) state = "inaccessible";
  else if (content === 0) state = "text";
  else if (counts.none === content) state = "scanned";
  // A born-digital document with a picture page or two (a cover, a plate, a back cover) reads
  // as text: those pages stay listed in "needs" (OCR of missing pages still covers them) but do
  // not mark the document as needing OCR. Seen on 8 of 24 real library PDFs.
  else if (counts.none > 0 && content >= 5 && counts.text >= content * 0.8 && counts.none <= Math.max(1, Math.floor(content * 0.1))) state = "text";
  else if (counts.none > 0) state = "partial";
  else if (counts.suspect > 0 && counts.suspect >= Math.max(1, Math.ceil((counts.ocr + counts.suspect) * 0.3))) state = "suspect";
  else if (counts.ocr > 0 && counts.ocr >= counts.text) state = "ocr";
  else state = "text";
  return {
    state, pages, counts, needs, suspect, usable, states, pictures: state === "text" ? needs.length : 0,
    chars: (analysis.pages || []).map((f) => (Number(f.vis) || 0) + (Number(f.inv) || 0)),
    coverage: content ? usable / content : 1,
    encrypted: !!analysis.encrypted, signed: !!analysis.signed, xfa: !!analysis.xfa,
    outline: Number(analysis.outline) || 0, links: Number(analysis.links) || 0, annotations: Number(analysis.annotations) || 0,
    pageLabels: !!analysis.pageLabels, bytes: Number(analysis.bytes) || 0,
  };
}
// Whether a document is worth offering OCR for, and why not.
// Pages without usable text. A doubtful OCR layer ("suspect") is still text the tools can read:
// it is shown, and "redo" replaces it, but the tools do not offer OCR for it (on real documents
// the heuristic also flags correct layers of number tables).
export function needsOcr(summary) {
  return !!summary && ["scanned", "partial"].includes(summary.state);
}
// The fast estimate used before the real engine analysis (when it is not cached): Zotero's
// fulltext row and, on older schemas, its word count. Zotero 10 leaves indexedChars NULL for
// most indexed items, so a missing character count must never be read as "scanned": unknown
// is the honest answer, and the tools do not offer OCR from an unknown estimate.
export function estimateState(row, words) {
  const raw = row && row.indexedChars;
  const hasChars = raw !== null && raw !== undefined && Number.isFinite(Number(raw));
  const chars = Number(raw) || 0;
  const total = Number(row && row.totalPages) || 0;
  const pages = Math.max(1, Number(row && row.indexedPages) || total || 1);
  if (hasChars && chars > 0) return chars / pages < 60 ? "scanned" : "text";
  if (words != null && Number.isFinite(Number(words))) {
    const n = Number(words) || 0;
    return n / Math.min(pages, 40) < 3 ? "scanned" : "text";
  }
  return "unknown";
}

// ── scope: which pages to recognise ────────────────────────────────────────
export const SCOPES = ["missing", "all", "redo", "current", "range", "sections"];
// Returns { pages: [1-based], mode } for OCRmyPDF, or { error }.
//   missing  pages without usable text (the default);
//   all      every page that is not blank: text already there is kept and masked from OCR;
//   redo     pages without text plus pages whose OCR layer looks defective (old layer stripped);
//   current  the page open in the reader; range / sections: the user's pages.
export function selectPages(summary, { scope, range, current, sections } = {}) {
  const total = summary ? summary.pages : 0;
  const states = (summary && summary.states) || [];
  const content = (n) => states[n - 1] !== "blank";
  let pages = [];
  if (!total) return { error: "not-analyzed" };
  switch (scope || "missing") {
    case "missing": pages = summary.needs.slice(); break;
    case "redo": pages = [...summary.needs, ...(summary.suspect || [])].sort((a, b) => a - b); break;
    case "all": pages = Array.from({ length: total }, (_, i) => i + 1).filter(content); break;
    case "current": {
      const n = Math.floor(Number(current) || 0);
      if (n < 1 || n > total) return { error: "no-current" };
      pages = [n]; break;
    }
    case "range": {
      const parsed = parsePageRange(range, total);
      if (!parsed.ok) return { error: "range-" + parsed.error, max: parsed.max };
      pages = parsed.pages; break;
    }
    case "sections": {
      const set = new Set();
      for (const s of sections || []) {
        const a = Math.max(1, Math.floor(Number(s.start) || 0) + 1);
        const b = Math.min(total, Math.floor(Number(s.end ?? s.start) || 0) + 1);
        for (let p = a; p <= b; p++) set.add(p);
      }
      pages = [...set].sort((x, y) => x - y);
      if (!pages.length) return { error: "no-sections" };
      break;
    }
    default: return { error: "scope" };
  }
  if (!pages.length) return { error: "nothing-to-do" };
  // OCRmyPDF's default mode refuses a page that already carries any text; "redo" strips an old
  // invisible layer and masks visible text from OCR instead, so it is used whenever a chosen
  // page has text of any kind. It never rasterises vector content (that is "force", unused).
  const chars = summary.chars || [];
  const withText = pages.some((p) => ["text", "ocr", "suspect"].includes(states[p - 1]) || (chars[p - 1] || 0) > 0);
  return { pages, spec: compressPages(pages), count: pages.length, mode: withText || scope === "redo" ? "redo" : "default" };
}
// ── settings ────────────────────────────────────────────────────────────────
export const PROFILES = ["low", "balanced", "accurate", "custom"];
export const DESTINATIONS = ["attach", "replace", "export", "text"];
export const TEXT_FORMATS = ["txt", "md"];
export const DPI_CHOICES = [0, 200, 300, 400];
export function normalizeSettings(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const pick = (x, allowed, d) => (allowed.includes(x) ? x : d);
  const int = (x, lo, hi, d) => { const n = Math.round(Number(x)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
  const langs = (Array.isArray(v.languages) ? v.languages : []).filter((c, i, a) => /^[a-z][a-z_]{1,15}$/.test(c) && c !== "osd" && a.indexOf(c) === i).slice(0, 5);
  return {
    engine: pick(v.engine, ENGINE_IDS, DEFAULT_ENGINE),
    languages: langs.length ? langs : ["eng"],
    autoLanguage: v.autoLanguage !== false,
    profile: pick(v.profile, PROFILES, "balanced"),
    scope: pick(v.scope, ["missing", "all", "redo"], "missing"),
    destination: pick(v.destination, DESTINATIONS, "attach"),
    textFormat: pick(v.textFormat, TEXT_FORMATS, "txt"),
    createNote: !!v.createNote,
    openResult: !!v.openResult,
    // Custom profile (and the advanced options): visual transformations are off by default.
    workers: int(v.workers, 1, 16, 0) || 0,
    documents: int(v.documents, 1, 4, 1),
    dpi: pick(Number(v.dpi) || 0, DPI_CHOICES, 0),
    rotate: !!v.rotate,
    deskew: !!v.deskew,
    denoise: !!v.denoise,
    optimize: !!v.optimize,
    notifications: v.notifications !== false,
    idleUnloadMinutes: int(v.idleUnloadMinutes, 0, 120, 0),
    exportDir: typeof v.exportDir === "string" ? v.exportDir.slice(0, 2000) : "",
  };
}

// ── hardware and concurrency ────────────────────────────────────────────────
// hw: { memory (bytes, total), available (bytes, may be 0 = unknown), cores (logical), arch }.
// Returns the worker budget for one profile: how many documents at once and how many OCRmyPDF
// worker threads each. documents × workers never exceeds the budget, so a queue of several
// documents never multiplies the threads.
// Memory OCR may use: half of what is free now, but never less than a sixth of the total (macOS
// keeps little memory "free" — it holds files in cache and hands that memory back on demand —
// so a free figure alone can make a large Mac look full), and a third of the total when the
// free memory is unknown. Zotero, the reader and the rest of the computer keep the rest.
export function memoryRoom(hw) {
  const total = Math.max(0, Number(hw && hw.memory) || 0);
  const available = Math.max(0, Number(hw && hw.available) || 0);
  if (!total) return available > 256e6 ? available * 0.5 : 2e9;
  if (available > 256e6) return Math.min(total / 2, Math.max(available * 0.5, total / 6));
  return total / 3;
}
export function recommend(hw, profile, engine, custom) {
  const def = ENGINES[engine] || ENGINES[DEFAULT_ENGINE];
  const cores = Math.max(1, Math.floor(Number(hw && hw.cores) || 1));
  const total = Math.max(0, Number(hw && hw.memory) || 0);
  const room = memoryRoom(hw);
  const byMemory = Math.max(1, Math.floor((room - BASE_RAM) / def.ram));
  // Leave at least one core (two from eight on) to Zotero and the system.
  const byCpu = Math.max(1, cores - (cores >= 8 ? 2 : 1));
  let workers, documents = 1;
  switch (profile) {
    case "low": workers = 1; break;
    case "accurate": workers = Math.min(byCpu, byMemory, 4); break;
    case "custom": {
      workers = Math.max(1, Math.min(16, Math.floor(Number(custom && custom.workers) || 0) || Math.min(byCpu, byMemory, 4)));
      documents = Math.max(1, Math.min(4, Math.floor(Number(custom && custom.documents) || 1)));
      break;
    }
    default: workers = Math.min(byCpu, byMemory, 6);
  }
  if (profile === "balanced" && workers >= 6 && total >= 16e9 && def.family === "tesseract") documents = 2;
  // Never more documents than workers: each document needs at least one worker.
  documents = Math.min(documents, workers);
  const perDocument = Math.max(1, Math.floor(workers / documents));
  const unsafe = profile === "custom" && (workers > byCpu || workers > byMemory);
  return { workers, documents, perDocument, byCpu, byMemory, unsafe, estimatedRam: BASE_RAM * documents + def.ram * perDocument * documents };
}
// Workers for one document, from the size of its biggest chosen page. A page is rasterised at
// about 300 dpi, so memory grows with its area: on an Apple M2 a 1440×810 pt slide took 1.1 GB
// with one Tesseract Fast worker and 2 GB with three, an A4 scan under 0.4 GB with three. Pages
// up to 1.5 × A4 keep the budget; bigger ones get as many workers as their memory share allows.
export const A4_AREA = 595 * 842;
export function workersForPages(perDocument, pageFeatures, chosen, engine, hw, documents) {
  const want = Math.max(1, Math.floor(Number(perDocument) || 1));
  const pages = Array.isArray(pageFeatures) ? pageFeatures : [];
  let area = 0;
  for (const n of chosen || []) {
    const f = pages[n - 1];
    if (f) area = Math.max(area, (Number(f.w) || 0) * (Number(f.h) || 0));
  }
  const ratio = area / A4_AREA;
  if (!(ratio > 1.5)) return { workers: want, ratio: Math.round(ratio * 100) / 100, limited: false };
  const def = ENGINES[engine] || ENGINES[DEFAULT_ENGINE];
  const room = memoryRoom(hw) / Math.max(1, Number(documents) || 1);
  const perWorker = def.ram * ratio * 1.6;
  const fit = Math.max(1, Math.floor((room - BASE_RAM * ratio) / perWorker));
  const workers = Math.min(want, fit);
  return { workers, ratio: Math.round(ratio * 100) / 100, limited: workers < want };
}
// The engine a profile prefers, among the installed ones.
export function profileEngine(profile, chosen, installed) {
  const has = (id) => (installed || []).includes(id);
  if (profile === "low") return "tesseract-fast";
  if (profile === "accurate") {
    if (chosen && ENGINES[chosen] && ENGINES[chosen].accuracy >= 2 && has(chosen)) return chosen;
    return has("tesseract-best") ? "tesseract-best" : "tesseract-fast";
  }
  return has(chosen) ? chosen : "tesseract-fast";
}

// ── progress and estimates ──────────────────────────────────────────────────
// OCRmyPDF reports stages; "OCR" counts every page of the file (pages outside the selection
// pass through quickly). Weights only order the bar; the time left comes from the measured rate.
const STAGE_WEIGHTS = { prepare: [0, 4], OCR: [4, 88], "Grafting hOCR to PDF": [88, 94], "Checking output": [94, 98], saving: [98, 100] };
export function stageKey(name) {
  const s = String(name || "");
  if (/^OCR|^Image processing/.test(s)) return "OCR";
  if (/graft/i.test(s)) return "Grafting hOCR to PDF";
  if (/check/i.test(s)) return "Checking output";
  return s || "prepare";
}
export function applyProgress(previous, event, now) {
  const p = { phase: "preparing", overall: 0, done: 0, total: 0, ocrStartedAt: 0, ...(previous || {}) };
  if (!event) return p;
  const key = stageKey(event.stage);
  const [a, b] = STAGE_WEIGHTS[key] || [p.overall, p.overall];
  if (event.type === "stage") {
    p.phase = key === "OCR" ? "recognising" : key === "Grafting hOCR to PDF" ? "assembling" : key === "Checking output" ? "checking" : "preparing";
    if (key === "OCR") { p.total = Number(event.total) || p.total; p.ocrStartedAt = now || Date.now(); p.done = 0; }
    p.overall = Math.max(p.overall, a);
  } else if (event.type === "stage-progress" || event.type === "stage-done") {
    const total = Number(event.total) || 0;
    const done = event.type === "stage-done" ? total : Number(event.done) || 0;
    const local = total ? Math.max(0, Math.min(1, done / total)) : 0;
    p.overall = Math.max(p.overall, Math.round((a + (b - a) * local) * 10) / 10);
    if (key === "OCR") { p.done = done; p.total = total || p.total; }
  }
  return p;
}
// Seconds left for the running document, from its own measured rate. null until enough of it
// has been observed (no figure is ever invented).
export function remainingSeconds(progress, now) {
  const p = progress || {};
  if (!p.ocrStartedAt || !(p.total > 0) || !(p.done >= Math.min(2, p.total))) return null;
  const elapsed = ((now || Date.now()) - p.ocrStartedAt) / 1000;
  if (elapsed < 3) return null;
  const rate = p.done / elapsed;
  if (!(rate > 0)) return null;
  return Math.max(0, Math.round((p.total - p.done) / rate));
}
// Measured seconds per recognised page on this computer, per engine and worker count, from
// finished jobs. The newest job weighs about a third.
export function learnRate(store, { engine, workers, pages, seconds }) {
  const next = { ...(store || {}) };
  if (!(pages > 0) || !(seconds > 0)) return next;
  const key = engine + "@" + Math.max(1, Math.floor(workers || 1));
  const sample = seconds / pages;
  const old = next[key];
  next[key] = old && old.n ? { spp: old.spp * 0.66 + sample * 0.34, n: Math.min(50, old.n + 1), at: Date.now() } : { spp: sample, n: 1, at: Date.now() };
  return next;
}
// An estimate for queued work, only from rates measured on this computer.
export function queueEstimate(store, { engine, workers, pages }) {
  const r = store && store[engine + "@" + Math.max(1, Math.floor(workers || 1))];
  if (!r || !(r.spp > 0) || !(pages > 0)) return null;
  return { seconds: Math.round(r.spp * pages), samples: r.n };
}

// ── queue ───────────────────────────────────────────────────────────────────
export const ACTIVE = new Set(["queued", "running"]);
export const FINISHED = new Set(["done", "failed", "cancelled"]);
export const activeCount = (jobs) => (jobs || []).filter((j) => ACTIVE.has(j.status)).length;
// Jobs to start now: queued jobs by priority (high first), then queue order, up to the slots.
export function runnable(jobs, limit) {
  const list = jobs || [];
  const running = list.filter((j) => j.status === "running").length;
  const free = Math.max(0, Math.min(4, Number(limit) || 1) - running);
  const queued = list.map((j, i) => ({ j, i })).filter((x) => x.j.status === "queued");
  queued.sort((a, b) => (b.j.priority === "high") - (a.j.priority === "high") || a.i - b.i);
  return queued.slice(0, free).map((x) => x.j);
}
export const moveJob = moveQueuedJob;
// After a restart: a job that was running is queued again first, from the start (OCRmyPDF
// cannot resume a file half way; it never wrote over the original).
export function recoverJobs(jobs) {
  const list = Array.isArray(jobs) ? jobs.filter((j) => j && j.id && j.status) : [];
  const interrupted = list.filter((j) => j.status === "running").map((j) => ({ ...j, status: "queued", recovered: true, progress: { phase: "waiting", overall: 0 } }));
  return [...interrupted, ...list.filter((j) => j.status !== "running")];
}
export function findPendingDuplicate(jobs, { libraryID, attachmentKey }) {
  return (jobs || []).find((j) => ACTIVE.has(j.status) && j.libraryID === libraryID && j.attachmentKey === attachmentKey) || null;
}

// ── names ───────────────────────────────────────────────────────────────────
// "Spanish Journey.pdf" → "Spanish Journey [OCR].pdf". Every file system accepts the result.
export function resultFileName(name, ext) {
  let base = String(name || "document").normalize("NFC").replace(/\.(pdf|txt|md)$/i, "");
  base = base.replace(/\s*\[OCR\]$/i, "");
  base = base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 150) || "document";
  const out = base + " [OCR]." + (ext || "pdf");
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|\s|$)/i.test(out) ? "_" + out : out;
}
export function attachmentTitle(title) {
  const base = String(title || "PDF").replace(/\s*\[OCR\]$/i, "").trim() || "PDF";
  return base + " [OCR]";
}
// Text for a Zotero note: escaped HTML, one heading per page.
export function noteHtml(title, pages, pageWord) {
  const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const parts = ["<h1>" + esc(title) + "</h1>"];
  for (const p of pages || []) {
    if (!String(p.text || "").trim()) continue;
    parts.push("<h2>" + esc(pageWord) + " " + esc(p.label) + "</h2>");
    for (const para of String(p.text).split(/\n{2,}/)) {
      const clean = para.replace(/\n/g, " ").replace(/\s+/g, " ").trim();
      if (clean) parts.push("<p>" + esc(clean) + "</p>");
    }
  }
  return '<div data-schema-version="9">' + parts.join("") + "</div>";
}
// Safe to replace the original in place? Only when the result kept every page's geometry, the
// outline, the labels and the links, and nothing in the job changed what the page looks like
// where annotations sit.
export function replaceBlockers({ verify, options, annotations }) {
  const out = [];
  if (!verify || !verify.ok) for (const issue of (verify && verify.issues) || ["UNVERIFIED"]) out.push(issue);
  if (options && (options.deskew || options.rotate) && annotations > 0) out.push("VISUAL_CHANGE_WITH_ANNOTATIONS");
  if (options && options.optimize && annotations > 0) out.push("OPTIMIZED_WITH_ANNOTATIONS");
  return [...new Set(out)];
}

export function filterDocuments(documents, { query, engine, link } = {}) {
  const q = String(query || "").trim().toLowerCase();
  return (documents || []).filter((d) => {
    if (engine && d.engine !== engine) return false;
    if (link === "attached" && !d.attachmentItemKey) return false;
    if (link === "detached" && d.attachmentItemKey) return false;
    if (!q) return true;
    return [d.title, d.originalTitle, d.file, d.originalFile].some((v) => String(v || "").toLowerCase().includes(q));
  }).sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
}
// Library table filters.
export const LIBRARY_FILTERS = ["all", "needs", "scanned", "partial", "ocr", "text", "unavailable", "unknown"];
export function matchesFilter(state, filter) {
  switch (filter) {
    case "needs": return state === "scanned" || state === "partial" || state === "suspect";
    case "scanned": return state === "scanned";
    case "partial": return state === "partial";
    case "ocr": return state === "ocr" || state === "suspect";
    case "text": return state === "text";
    case "unavailable": return state === "inaccessible" || state === "missing";
    case "unknown": return state === "unknown";
    default: return true;
  }
}
