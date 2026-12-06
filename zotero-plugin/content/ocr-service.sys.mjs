// SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
// SPDX-License-Identifier: AGPL-3.0-only
//
// OCR Center of Nodus for Zotero: engines, analysis, the global queue and the results.
// See docs/ocr-center.md.
//
// This module lives for the whole Zotero session (like translation-service.sys.mjs). The OCR
// Center window and the sidebar's OCR section are two views of it: they share the engines,
// the settings, the queue and the results, and closing either never stops a job.
//
// Recognition is entirely local. OCRmyPDF 17.15 (MPL-2.0) builds the invisible text layer over
// the original pages (fpdf2 renderer, pypdfium2 rasterizer: no Ghostscript, no system binary);
// Tesseract 5.5 runs in-process through tesserocr (MIT, libtesseract Apache-2.0 inside its
// wheel); RapidOCR 3.10 (Apache-2.0) runs PaddleOCR's PP-OCRv6 models on ONNX Runtime. All of it
// runs in a private Python environment installed only when the user asks, from pinned sources:
//  - python-build-standalone 3.12 (the same pinned build and SHA-256 as the other runtimes);
//  - runtime/ocr/requirements-*.lock: every wheel pinned by SHA-256 (pip --require-hashes
//    --only-binary=:all: --no-deps);
//  - runtime/ocr/models.json: every traineddata file (tessdata_fast / tessdata_best at a pinned
//    commit) and every RapidOCR model with its size and SHA-256, checked before use.
// The network is used only by those explicit installs. No document, image, text or metadata
// ever leaves the computer, and the logs never hold document text.

import * as core from "./ocr-core.sys.mjs";
import { ocrStrings, errorText } from "./ocr-strings.sys.mjs";

const { Zotero } = ChromeUtils.importESModule("chrome://zotero/content/zotero.mjs");
const { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");

const SETTINGS_PREF = "nodus.ocr";
const RATES_PREF = "nodus.ocrRates";
const WINDOW_NAME = "nodus-ocr-center";
const PIP_TIMEOUT_MS = 1_800_000;
const DRIVER_TIMEOUT_MS = 180_000;
const DRIVER_FILES = ["nodus_ocr.py", "nodus_ocr_plugin.py", "requirements-ocr.lock", "requirements-rapidocr.lock", "models.json"];
// Approximate download and disk sizes for the install confirmations (macOS arm64, Dec. 2026).
export const INSTALL_SIZES = { python: 30e6, base: 95e6, baseDisk: 260e6, rapidocr: 75e6, rapidocrDisk: 300e6 };

// ───────────────────────────── platform and paths
function platformKey() {
  const os = Services.appinfo.OS === "Darwin" ? "darwin" : Services.appinfo.OS === "WINNT" ? "win32" : "linux";
  const abi = String(Services.appinfo.XPCOMABI || "");
  const arch = /^(aarch64|arm64)/i.test(abi) ? "arm64" : /^(x86_64|x64|amd64)/i.test(abi) ? "x64" : abi.split("-")[0] || "unknown";
  return { os, arch, key: os + "-" + arch };
}
const isWin = () => platformKey().os === "win32";
const P = {
  root: () => PathUtils.join(PathUtils.profileDir, "nodus-zotero-ocr"),
  interpreter: () => PathUtils.join(P.root(), "interpreter"),
  runtime: () => PathUtils.join(P.root(), "runtime"),
  driver: () => PathUtils.join(P.root(), "driver"),
  home: () => PathUtils.join(P.root(), "home"),
  tessdata: (variant) => PathUtils.join(P.root(), "tessdata", variant),
  rapidModels: () => PathUtils.join(P.root(), "models", "rapidocr"),
  jobs: () => PathUtils.join(P.root(), "jobs"),
  logs: () => PathUtils.join(P.root(), "logs"),
  queue: () => PathUtils.join(P.root(), "queue.json"),
  analysis: () => PathUtils.join(P.root(), "analysis.json"),
  // Results the user keeps (exports, backups, history) sit next to Zotero's data.
  library: () => PathUtils.join(Zotero.DataDirectory.dir, "nodus-ocr"),
  documents: () => PathUtils.join(P.library(), "documents.json"),
  thumbs: () => PathUtils.join(P.library(), ".thumbs"),
  previews: () => PathUtils.join(P.library(), ".previews"),
  backups: () => PathUtils.join(P.library(), "backups"),
  exports: () => PathUtils.join(P.library(), "exports"),
  translateInterpreter: () => PathUtils.join(PathUtils.profileDir, "nodus-zotero-translate", "interpreter"),
};
const pythonIn = (envRoot) => PathUtils.join(envRoot, ...(isWin() ? ["Scripts", "python.exe"] : ["bin", "python"]));
const basePythonIn = (root) => PathUtils.join(root, "python", ...(isWin() ? ["python.exe"] : ["bin", "python3"]));

function darwinMajor() { try { return parseInt(Services.sysinfo.getProperty("version"), 10) || 0; } catch (e) { return 0; } }
let pythonManifest = null;
async function manifest() {
  if (!pythonManifest) pythonManifest = JSON.parse(await Zotero.File.getContentsFromURLAsync(runtimeURL("python.json")));
  return pythonManifest;
}
let modelsManifest = null;
async function models() {
  if (!modelsManifest) modelsManifest = JSON.parse(await Zotero.File.getContentsFromURLAsync(runtimeURL("models.json")));
  return modelsManifest;
}
// Why the engine cannot run here ("" when it can). The locks carry wheels for macOS 15+ on Apple
// silicon (Darwin 24), Windows x64 and Linux x64 with glibc 2.28: pikepdf 10.18, which
// OCRmyPDF 17.15 needs, and onnxruntime 1.32 publish no macOS Intel wheels.
async function unsupportedReason() {
  const { os, arch, key } = platformKey();
  const m = await manifest().catch(() => null);
  if (!m || !m.platforms || !m.platforms[key]) return "platform";
  if (os === "darwin" && arch !== "arm64") return "platform";
  if (os === "win32" && arch !== "x64") return "platform";
  if (os === "linux" && arch !== "x64") return "platform";
  const major = darwinMajor();
  if (os === "darwin" && major && major < 24) return "os-version";
  return "";
}

// ───────────────────────────── small helpers
function uid() { return Services.uuid.generateUUID().toString().replace(/[{}]/g, ""); }
async function exists(path) { try { return await IOUtils.exists(path); } catch (e) { return false; } }
async function fileSize(path) { try { return (await IOUtils.stat(path)).size; } catch (e) { return -1; } }
async function dirSize(path) {
  let total = 0;
  try {
    for (const child of await IOUtils.getChildren(path)) {
      const st = await IOUtils.stat(child).catch(() => null);
      if (!st) continue;
      total += st.type === "directory" ? await dirSize(child) : st.size;
    }
  } catch (e) {}
  return total;
}
function hex(binary) { let out = ""; for (let i = 0; i < binary.length; i++) out += binary.charCodeAt(i).toString(16).padStart(2, "0"); return out; }
async function sha256File(path, signal) {
  const hash = Cc["@mozilla.org/security/hash;1"].createInstance(Ci.nsICryptoHash);
  hash.init(Ci.nsICryptoHash.SHA256);
  const size = await fileSize(path);
  const CHUNK = 8 * 1024 * 1024;
  for (let offset = 0; offset < size; offset += CHUNK) {
    if (signal && signal.aborted) throw new Error("OCR_CANCELLED");
    const bytes = await IOUtils.read(path, { offset, maxBytes: Math.min(CHUNK, size - offset) });
    hash.update(bytes, bytes.length);
  }
  return hex(hash.finish(false));
}
function sha256Text(text) {
  const hash = Cc["@mozilla.org/security/hash;1"].createInstance(Ci.nsICryptoHash);
  hash.init(Ci.nsICryptoHash.SHA256);
  const bytes = new TextEncoder().encode(text);
  hash.update(bytes, bytes.length);
  return hex(hash.finish(false));
}
// Log lines carry codes, counts and timings only: never document text, never full paths of
// the user's files beyond the attachment key.
async function logLine(name, text) {
  try {
    await IOUtils.makeDirectory(P.logs(), { createAncestors: true, ignoreExisting: true });
    await IOUtils.writeUTF8(PathUtils.join(P.logs(), name), new Date().toISOString() + " " + String(text).replace(/\s+$/, "").slice(0, 2000) + "\n", { mode: "appendOrCreate" });
  } catch (e) {}
}
const lang = () => (Zotero.Prefs.get("nodus.lang") === "es" ? "es" : "en");
const tr = () => ocrStrings(lang());

// A minimal environment: no user PYTHON* variable can redirect imports; caches go to this
// plugin's folder. OMP_THREAD_LIMIT=1: OCRmyPDF already runs one worker thread per page, and
// Tesseract's OpenMP threads would multiply them.
function scrubbedEnv(extra) {
  const env = {};
  for (const name of ["PATH", "SYSTEMROOT", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "COMSPEC", "PATHEXT", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "SSL_CERT_FILE"]) {
    try { if (Services.env.exists(name)) env[name] = Services.env.get(name); } catch (e) {}
  }
  Object.assign(env, {
    HOME: P.home(), USERPROFILE: P.home(), XDG_CACHE_HOME: PathUtils.join(P.home(), ".cache"),
    PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8",
    PIP_DISABLE_PIP_VERSION_CHECK: "1", PIP_NO_INPUT: "1", OMP_THREAD_LIMIT: "1", OMP_NUM_THREADS: "1",
    OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1", HF_HUB_OFFLINE: "1", NO_COLOR: "1",
  }, extra || {});
  return env;
}

// Runs a process without a shell: the command and every argument are passed as they are, so a
// file name with spaces, accents or shell characters is never interpreted. Every stdout line
// goes to onLine. Resolves with the exit code; rejects with OCR_CANCELLED / OCR_PROCESS_TIMEOUT.
async function spawn(command, args, { env, workdir, stdin, onLine, onError, signal, timeoutMs = 300_000, onProcess } = {}) {
  const proc = await Subprocess.call({ command, arguments: args, environment: env || scrubbedEnv(), environmentAppend: false, workdir, stderr: "pipe" });
  if (onProcess) onProcess(proc);
  let killed = false;
  const kill = () => { killed = true; try { proc.kill(); } catch (e) {} };
  const timer = timeoutMs ? setTimeout(kill, timeoutMs) : null;
  if (signal) signal.addEventListener("abort", kill, { once: true });
  if (stdin != null) {
    try { await proc.stdin.write(stdin); } catch (e) {}
    try { await proc.stdin.close(); } catch (e) {}
  }
  let buffer = "";
  const pumpOut = (async () => {
    for (;;) {
      const chunk = await proc.stdout.readString().catch(() => "");
      if (!chunk) break;
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (line.trim() && onLine) { try { onLine(line); } catch (e) { Zotero.logError(e); } }
      }
    }
    if (buffer.trim() && onLine) { try { onLine(buffer); } catch (e) {} }
  })();
  let errTail = "";
  const pumpErr = (async () => {
    for (;;) {
      const chunk = await proc.stderr.readString().catch(() => "");
      if (!chunk) break;
      errTail = (errTail + chunk).slice(-20000);
      if (onError) onError(chunk);
    }
  })();
  await Promise.all([pumpOut, pumpErr]);
  const { exitCode } = await proc.wait();
  if (timer) clearTimeout(timer);
  if (signal) signal.removeEventListener("abort", kill);
  if (signal && signal.aborted) throw new Error("OCR_CANCELLED");
  if (killed) throw new Error("OCR_PROCESS_TIMEOUT");
  return { exitCode, errTail };
}
async function run(command, args, opts = {}) {
  const lines = [];
  const { exitCode, errTail } = await spawn(command, args, { ...opts, onLine: (l) => { lines.push(l); if (opts.onLine) opts.onLine(l); } });
  if (exitCode !== 0) throw new Error("OCR_PROCESS_FAILED: " + (errTail || lines.join("\n")).trim().split(/\r?\n/).slice(-6).join(" | ").slice(0, 600));
  return lines;
}
const parseLine = (line) => { try { const v = JSON.parse(line); return v && typeof v.type === "string" ? v : null; } catch (e) { return null; } };

// ───────────────────────────── events
const listeners = new Set();
function emit(event) { for (const fn of listeners) { try { fn(event); } catch (e) {} } }

// ───────────────────────────── settings, hardware, rates
function readSettings() {
  let raw = {};
  try { raw = JSON.parse(Zotero.Prefs.get(SETTINGS_PREF) || "{}"); } catch (e) {}
  const s = core.normalizeSettings(raw);
  if (!raw.languages) s.languages = lang() === "es" ? ["spa", "eng"] : ["eng"];
  return s;
}
function writeSettings(patch) {
  const next = core.normalizeSettings({ ...readSettings(), ...(patch || {}) });
  Zotero.Prefs.set(SETTINGS_PREF, JSON.stringify(next));
  emit({ kind: "settings" });
  pump();
  return next;
}
// Logical CPUs. Recent Gecko no longer answers "cpucount" synchronously (it reported 1 on an
// 8-core Mac); the window's navigator and the asynchronous processInfo do.
let cpuCount = 0;
function logicalCores() {
  if (cpuCount > 0) return cpuCount;
  let n = 0;
  try { n = Number(Services.sysinfo.getProperty("cpucount")) || 0; } catch (e) {}
  if (n < 2) { try { n = Math.max(n, Number(Zotero.getMainWindow()?.navigator?.hardwareConcurrency) || 0); } catch (e) {} }
  if (n < 2) {
    try { Promise.resolve(Services.sysinfo.processInfo).then((info) => { if (info && info.cpuCount > 0) { cpuCount = info.cpuCount; emit({ kind: "settings" }); } }).catch(() => {}); } catch (e) {}
  }
  if (n >= 2) cpuCount = n;
  return Math.max(1, n);
}
function hardware() {
  let memory = 0;
  try { memory = Number(Services.sysinfo.getProperty("memsize")) || 0; } catch (e) {}
  const cores = logicalCores();
  // Free memory is not exposed to plugins on every system; the budget then counts on a third
  // of the total memory (core.recommend).
  let available = 0;
  try { available = Number(Services.sysinfo.getProperty("availableMemory")) || 0; } catch (e) {}
  return { memory, available, cores, arch: platformKey().arch, os: platformKey().os };
}
function rates() { try { return JSON.parse(Zotero.Prefs.get(RATES_PREF) || "{}") || {}; } catch (e) { return {}; } }
function saveRate(sample) { try { Zotero.Prefs.set(RATES_PREF, JSON.stringify(core.learnRate(rates(), sample))); } catch (e) {} }
function budget(settings, engine) {
  const s = settings || readSettings();
  return core.recommend(hardware(), s.profile, engine || s.engine, { workers: s.workers, documents: s.documents });
}

// ───────────────────────────── the engine (Python + OCRmyPDF + Tesseract [+ RapidOCR])
let pluginVersion = "";
// The bundled driver, locks and manifests come from this version's own chrome package.
function runtimeURL(name) {
  const pkg = pluginVersion ? "nodus-" + pluginVersion.toLowerCase().replace(/[^0-9a-z]+/g, "-") : "nodus";
  return "chrome://" + pkg + "/content/runtime/ocr/" + name;
}
const engine = { job: null, state: null };
async function driverDir() {
  const dir = P.driver();
  const stamp = PathUtils.join(dir, "files.json");
  const wanted = [];
  for (const name of DRIVER_FILES) wanted.push([name, await Zotero.File.getContentsFromURLAsync(runtimeURL(name))]);
  const digest = sha256Text(wanted.map(([n, t]) => n + "\0" + t).join("\0") + pluginVersion);
  try { if (JSON.parse(await IOUtils.readUTF8(stamp)).digest === digest) return dir; } catch (e) {}
  await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
  for (const [name, text] of wanted) await IOUtils.writeUTF8(PathUtils.join(dir, name), text);
  await IOUtils.writeUTF8(stamp, JSON.stringify({ digest }));
  return dir;
}
async function lockDigest(name) { return sha256Text(await Zotero.File.getContentsFromURLAsync(runtimeURL(name))); }
async function installedInfo() {
  try {
    const value = JSON.parse(await IOUtils.readUTF8(PathUtils.join(P.runtime(), "installed.json")));
    if (!value.python || !(await exists(value.python))) return null;
    return value;
  } catch (e) { return null; }
}
async function writeInstalled(info) {
  await IOUtils.makeDirectory(P.runtime(), { createAncestors: true, ignoreExisting: true });
  await IOUtils.writeUTF8(PathUtils.join(P.runtime(), "installed.json"), JSON.stringify(info), { tmpPath: PathUtils.join(P.runtime(), "installed.json.tmp") });
}
function systemTar() {
  if (isWin()) return PathUtils.join(Services.env.get("SystemRoot") || "C:\\Windows", "System32", "tar.exe");
  return null;
}
// A download from a pinned official URL, kept only when its size and SHA-256 match.
async function downloadVerified(url, target, { size, sha256 }, signal, progress) {
  const part = target + ".part";
  await IOUtils.remove(part, { ignoreAbsent: true }).catch(() => {});
  const download = await Downloads.createDownload({ source: { url }, target: { path: part, partFilePath: part + ".partial" } });
  download.onchange = () => { if (progress) progress(download.currentBytes, download.totalBytes || size); };
  const abort = () => { download.cancel().catch(() => {}); };
  if (signal) signal.addEventListener("abort", abort, { once: true });
  try { await download.start(); } finally { if (signal) signal.removeEventListener("abort", abort); try { await download.finalize(true); } catch (e) {} }
  if (signal && signal.aborted) { await IOUtils.remove(part, { ignoreAbsent: true }).catch(() => {}); throw new Error("OCR_CANCELLED"); }
  if ((size && (await fileSize(part)) !== size) || (await sha256File(part, signal)) !== sha256) {
    await IOUtils.remove(part, { ignoreAbsent: true }).catch(() => {});
    throw new Error("OCR_INTEGRITY_FAILED");
  }
  await IOUtils.move(part, target);
}
// python-build-standalone 3.12. A copy already verified by the Translation Center is reused
// (same pinned build); otherwise it is downloaded and checked against the pinned SHA-256.
async function basePython(signal, progress) {
  const root = P.interpreter();
  if (await exists(basePythonIn(root))) return basePythonIn(root);
  const m = await manifest();
  const target = m.platforms[platformKey().key];
  if (!target) throw new Error("OCR_PLATFORM_UNSUPPORTED");
  const shared = basePythonIn(P.translateInterpreter());
  if (await exists(shared)) {
    try {
      const out = await run(shared, ["-I", "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"], { timeoutMs: 30_000 });
      if (String(out[0] || "").trim() === m.version) {
        const staging = PathUtils.join(P.root(), "python-" + uid());
        await IOUtils.copy(P.translateInterpreter(), staging, { recursive: true });
        await IOUtils.remove(root, { recursive: true, ignoreAbsent: true });
        await IOUtils.move(staging, root);
        if (await exists(basePythonIn(root))) { progress(1, 0, 0); return basePythonIn(root); }
      }
    } catch (e) { Zotero.logError(e); }
  }
  const staging = PathUtils.join(P.root(), "python-" + uid());
  await IOUtils.makeDirectory(staging, { createAncestors: true });
  try {
    const name = "cpython-" + m.version + "+" + m.build + "-" + target.triple + "-install_only_stripped.tar.gz";
    const archive = PathUtils.join(staging, "python.tar.gz");
    const url = "https://github.com/astral-sh/python-build-standalone/releases/download/" + m.build + "/" + encodeURIComponent(name);
    await downloadVerified(url, archive, { size: 0, sha256: target.sha256 }, signal, (done, total) => progress(total ? done / total : 0.3, done, total));
    const tar = systemTar() || (await Subprocess.pathSearch("tar").catch(() => null)) || "/usr/bin/tar";
    await run(tar, ["-xzf", archive, "-C", staging], { timeoutMs: 300_000, signal });
    await IOUtils.remove(archive).catch(() => {});
    await IOUtils.remove(root, { recursive: true, ignoreAbsent: true });
    await IOUtils.move(staging, root);
    return basePythonIn(root);
  } finally {
    await IOUtils.remove(staging, { recursive: true, ignoreAbsent: true }).catch(() => {});
  }
}
async function selfCheck(python) {
  const dir = await driverDir();
  const lines = await run(python, ["-I", "-B", PathUtils.join(dir, "nodus_ocr.py"), "--self-check"], { timeoutMs: 180_000, workdir: dir });
  const result = lines.map(parseLine).filter(Boolean).find((l) => l.type === "self-check");
  if (!result || !result.ok) throw new Error("OCR_INSTALL_VERIFY_FAILED");
  return result;
}
function lockCount(lock) { return (lock.match(/^[A-Za-z0-9][^\n]*==/gm) || []).length; }
async function pipInstall(python, lockPath, signal, progress) {
  const lock = await IOUtils.readUTF8(lockPath);
  const total = Math.max(1, lockCount(lock));
  let seen = 0;
  await run(python, ["-I", "-m", "pip", "--isolated", "install", "--index-url", "https://pypi.org/simple",
    "--disable-pip-version-check", "--no-input", "--no-cache-dir", "--only-binary=:all:", "--require-hashes", "--no-deps",
    "--progress-bar", "off", "--timeout", "60", "--retries", "3", "-r", lockPath], {
    timeoutMs: PIP_TIMEOUT_MS, signal, env: scrubbedEnv(),
    onLine: (line) => {
      if (/^\s*(Collecting|Ignoring|Requirement already satisfied)\b/.test(line)) { seen++; progress(0.9 * seen / total); }
      else if (/^\s*Installing collected packages/.test(line)) progress(0.92);
    },
  });
}
// A traineddata file: pinned commit, size and SHA-256 from models.json; written only when they match.
async function installLanguage(variant, code, signal, progress) {
  const m = await models();
  const repo = m.tessdata[variant];
  const file = repo && repo.files[code];
  if (!file) throw new Error("OCR_LANGUAGE_UNKNOWN");
  const dir = P.tessdata(variant);
  await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
  const target = PathUtils.join(dir, code + ".traineddata");
  if ((await fileSize(target)) === file.size && (await sha256File(target, signal)) === file.sha256) return;
  const url = "https://raw.githubusercontent.com/" + repo.repository + "/" + repo.commit + "/" + encodeURIComponent(code) + ".traineddata";
  await downloadVerified(url, target, file, signal, progress);
  await logLine("install.log", "language " + variant + "/" + code + " installed (" + file.size + " bytes)");
}
async function installedLanguages() {
  const out = { fast: [], best: [] };
  for (const variant of ["fast", "best"]) {
    try {
      for (const child of await IOUtils.getChildren(P.tessdata(variant))) {
        const name = PathUtils.filename(child);
        if (name.endsWith(".traineddata")) out[variant].push(name.slice(0, -12));
      }
    } catch (e) {}
    out[variant].sort();
  }
  return out;
}
async function removeLanguage(variant, code) {
  if (!/^[a-z][a-z_]{1,15}$/.test(code) || !["fast", "best"].includes(variant)) throw new Error("OCR_LANGUAGE_UNKNOWN");
  if (variant === "fast" && code === "osd") throw new Error("OCR_LANGUAGE_REQUIRED");
  await IOUtils.remove(PathUtils.join(P.tessdata(variant), code + ".traineddata"), { ignoreAbsent: true });
  engine.state = null;
  emit({ kind: "engine" });
}
// Verifies every installed traineddata and RapidOCR model against models.json; damaged files
// are removed (and reinstalled by repair).
async function verifyFiles(signal) {
  const m = await models();
  const damaged = [];
  const have = await installedLanguages();
  for (const variant of ["fast", "best"]) {
    for (const code of have[variant]) {
      const file = m.tessdata[variant].files[code];
      const path = PathUtils.join(P.tessdata(variant), code + ".traineddata");
      if (!file || (await fileSize(path)) !== file.size || (await sha256File(path, signal)) !== file.sha256) {
        damaged.push(variant + "/" + code);
        await IOUtils.remove(path, { ignoreAbsent: true }).catch(() => {});
      }
    }
  }
  for (const [name, file] of Object.entries(m.rapidocr.files)) {
    const path = PathUtils.join(P.rapidModels(), name);
    if (!(await exists(path))) continue;
    if ((await fileSize(path)) !== file.size || (await sha256File(path, signal)) !== file.sha256) {
      damaged.push("rapidocr/" + name);
      await IOUtils.remove(path, { ignoreAbsent: true }).catch(() => {});
    }
  }
  return damaged;
}
// RapidOCR models of one size. The small ones ship inside the rapidocr wheel (copied and
// checked); tiny and medium come from RapidAI's pinned ModelScope release.
async function installRapidModels(size, python, signal, progress) {
  const m = await models();
  const dir = P.rapidModels();
  await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
  const files = Object.entries(m.rapidocr.files).filter(([, f]) => f.size_of === size);
  let i = 0;
  for (const [name, file] of files) {
    const target = PathUtils.join(dir, name);
    if ((await fileSize(target)) === file.size && (await sha256File(target, signal)) === file.sha256) { i++; continue; }
    if (file.bundled) {
      const lines = await run(python, ["-I", "-c", "import importlib.util,os;print(os.path.join(os.path.dirname(importlib.util.find_spec('rapidocr').origin),'models'))"], { timeoutMs: 60_000 });
      const source = PathUtils.join(String(lines[0] || "").trim(), name);
      await IOUtils.copy(source, target + ".part");
      if ((await sha256File(target + ".part", signal)) !== file.sha256) { await IOUtils.remove(target + ".part", { ignoreAbsent: true }); throw new Error("OCR_INTEGRITY_FAILED"); }
      await IOUtils.move(target + ".part", target);
    } else {
      await downloadVerified(m.rapidocr.base + file.path, target, file, signal, (d, t) => progress((i + (t ? d / t : 0)) / files.length, d, t));
    }
    i++;
    progress(i / files.length);
  }
  const o = m.rapidocr.orientation;
  const target = PathUtils.join(dir, o.file);
  if (!((await fileSize(target)) === o.size && (await sha256File(target, signal)) === o.sha256)) await downloadVerified(o.url, target, o, signal, null);
}
async function rapidModelsInstalled() {
  const m = await models();
  const out = [];
  for (const size of ["tiny", "small", "medium"]) {
    const files = Object.entries(m.rapidocr.files).filter(([, f]) => f.size_of === size);
    let ok = true;
    for (const [name, f] of files) if ((await fileSize(PathUtils.join(P.rapidModels(), name))) !== f.size) ok = false;
    if (ok) out.push(size);
  }
  return out;
}

// One install task at a time. kind: "base" (Python, OCRmyPDF, Tesseract, osd and the first
// languages), "rapidocr" (the add-on and the models of one size), "language", "repair".
async function installTask(kind, opts = {}) {
  if (engine.job) throw new Error("OCR_BUSY_INSTALLING");
  const reason = await unsupportedReason();
  if (reason) throw new Error(reason === "os-version" ? "OCR_OS_TOO_OLD" : "OCR_PLATFORM_UNSUPPORTED");
  const job = { kind, controller: new AbortController(), phase: "checking", fraction: 0, detail: "", promise: null, error: "", target: opts.code || opts.size || "" };
  engine.job = job;
  const progress = (phase, from, to) => (local, done, total) => {
    job.phase = phase;
    job.fraction = Math.max(job.fraction, from + (to - from) * Math.max(0, Math.min(1, Number(local) || 0)));
    job.detail = done && total ? core.formatBytes(done, lang()) + " / " + core.formatBytes(total, lang()) : "";
    emit({ kind: "engine" });
  };
  job.promise = (async () => {
    const signal = job.controller.signal;
    await IOUtils.makeDirectory(P.root(), { createAncestors: true, ignoreExisting: true });
    const dir = await driverDir();
    const info = await installedInfo();
    if (kind === "base" || kind === "repair" || ((kind === "rapidocr" || kind === "language") && !info)) {
      const lockPath = PathUtils.join(dir, "requirements-ocr.lock");
      const digest = sha256Text(await IOUtils.readUTF8(lockPath));
      let python = info && info.digest === digest && kind !== "repair" ? info.python : "";
      let check = null;
      if (python) { try { check = await selfCheck(python); } catch (e) { python = ""; } }
      let staging = "";
      try {
        if (!python) {
          const base = await basePython(signal, progress("python", 0, 0.1));
          progress("environment", 0.1, 0.12)(0);
          await IOUtils.makeDirectory(P.runtime(), { createAncestors: true, ignoreExisting: true });
          staging = PathUtils.join(P.runtime(), "env-" + uid());
          await run(base, ["-I", "-m", "venv", staging], { timeoutMs: 300_000, signal });
          python = pythonIn(staging);
          await pipInstall(python, lockPath, signal, progress("dependencies", 0.12, 0.62));
          if (info && info.rapidocr) await pipInstall(python, PathUtils.join(dir, "requirements-rapidocr.lock"), signal, progress("dependencies", 0.62, 0.72));
          progress("verifying", 0.72, 0.76)(0);
          await run(python, ["-I", "-m", "pip", "--isolated", "check"], { timeoutMs: 120_000, signal });
          check = await selfCheck(python);
        }
        if (kind === "repair") {
          progress("verifying", 0.76, 0.8)(0);
          const damaged = await verifyFiles(signal);
          if (damaged.length) await logLine("install.log", "repair: removed damaged files " + damaged.join(", "));
        }
        // Orientation data and the first languages (the interface language and English).
        const wanted = ["osd", ...new Set([...(opts.languages || []), ...readSettings().languages])];
        const have = (await installedLanguages()).fast;
        const missing = wanted.filter((c) => !have.includes(c));
        for (let i = 0; i < missing.length; i++) {
          await installLanguage("fast", missing[i], signal, (d, t) => progress("languages", 0.8 + 0.18 * i / missing.length, 0.8 + 0.18 * (i + 1) / missing.length)(t ? d / t : 0, d, t));
        }
        const next = { ...(info || {}), python, digest, at: Date.now(), versions: check };
        await writeInstalled(next);
        if (staging && info && info.python && info.python !== python) {
          await IOUtils.remove(PathUtils.parent(PathUtils.parent(info.python)), { recursive: true, ignoreAbsent: true }).catch(() => {});
        }
        staging = "";
        await logLine("install.log", "installed OCRmyPDF " + check.ocrmypdf + ", Tesseract " + check.tesseract + " (" + digest.slice(0, 12) + ")");
      } finally {
        if (staging) await IOUtils.remove(staging, { recursive: true, ignoreAbsent: true }).catch(() => {});
      }
    }
    if (kind === "rapidocr") {
      const current = await installedInfo();
      const lockPath = PathUtils.join(dir, "requirements-rapidocr.lock");
      const digest = sha256Text(await IOUtils.readUTF8(lockPath));
      if (!current.rapidocr || current.rapidocr !== digest) {
        await pipInstall(current.python, lockPath, signal, progress("dependencies", 0, 0.55));
        await run(current.python, ["-I", "-m", "pip", "--isolated", "check"], { timeoutMs: 120_000, signal });
        const check = await selfCheck(current.python);
        if (!check.rapidocr) throw new Error("OCR_INSTALL_VERIFY_FAILED");
        await writeInstalled({ ...current, rapidocr: digest, versions: check });
      }
      await installRapidModels(opts.size || "small", current.python, signal, progress("models", 0.55, 1));
      await logLine("install.log", "installed RapidOCR models " + (opts.size || "small"));
    }
    if (kind === "language") {
      await installLanguage(opts.variant === "best" ? "best" : "fast", opts.code, signal, progress("languages", 0, 1));
    }
    job.phase = "ready"; job.fraction = 1;
    return true;
  })().catch(async (error) => {
    const code = String((error && error.message) || error);
    job.error = job.controller.signal.aborted ? "OCR_CANCELLED" : code.startsWith("OCR_") ? code.split(":")[0] : "OCR_INSTALL_FAILED";
    await logLine("install.log", kind + " failed: " + code.slice(0, 600));
    const err = new Error(job.error);
    err.detail = code.slice(0, 600);
    throw err;
  }).finally(() => {
    engine.job = null; engine.state = null;
    emit({ kind: "engine", done: true, error: job.error });
    pump();
  });
  return job.promise;
}
function cancelInstall() { if (engine.job) engine.job.controller.abort(); }
async function uninstallEngine({ component } = {}) {
  cancelInstall();
  if (component === "rapidocr") {
    const info = await installedInfo();
    if (info && info.rapidocr) {
      try {
        await run(info.python, ["-I", "-m", "pip", "--isolated", "uninstall", "-y", "rapidocr", "onnxruntime", "opencv-python-headless", "shapely", "pyclipper", "omegaconf"], { timeoutMs: 300_000 });
      } catch (e) { Zotero.logError(e); }
      delete info.rapidocr;
      await writeInstalled(info);
    }
    await IOUtils.remove(P.rapidModels(), { recursive: true, ignoreAbsent: true });
  } else {
    for (const id of [...running.keys()]) await cancelJob(id, { requeue: true });
    for (const dir of [P.runtime(), P.interpreter(), P.home(), P.driver(), P.jobs(), PathUtils.join(P.root(), "tessdata"), PathUtils.join(P.root(), "models")]) {
      await IOUtils.remove(dir, { recursive: true, ignoreAbsent: true });
    }
  }
  engine.state = null;
  emit({ kind: "engine" });
}
async function engineStatus() {
  if (engine.state && !engine.job) return engine.state;
  const reason = await unsupportedReason();
  const info = await installedInfo();
  const baseDigest = await lockDigest("requirements-ocr.lock").catch(() => "");
  const rapidDigest = await lockDigest("requirements-rapidocr.lock").catch(() => "");
  const langs = await installedLanguages();
  const rapidSizes = info && info.rapidocr ? await rapidModelsInstalled() : [];
  const engines = [];
  if (info) {
    if (langs.fast.some((c) => c !== "osd")) engines.push("tesseract-fast");
    if (langs.best.length) engines.push("tesseract-best");
    for (const size of rapidSizes) engines.push("rapidocr-" + size);
  }
  const status = {
    platform: platformKey().key, supported: !reason, reason,
    installed: !!info, versions: info ? info.versions || {} : {}, pythonPath: info ? info.python : "",
    rapidocr: !!(info && info.rapidocr), rapidSizes, engines, languages: langs,
    updateAvailable: !!(info && baseDigest && info.digest !== baseDigest) || !!(info && info.rapidocr && rapidDigest && info.rapidocr !== rapidDigest),
    installedAt: info ? info.at : 0,
    job: engine.job ? { kind: engine.job.kind, phase: engine.job.phase, fraction: engine.job.fraction, detail: engine.job.detail, target: engine.job.target } : null,
  };
  if (!engine.job) engine.state = status;
  return status;
}
async function storage() {
  const [interpreter, runtime, tessFast, tessBest, rapid, jobsSize, logs, library, backups] = await Promise.all([
    dirSize(P.interpreter()), dirSize(P.runtime()), dirSize(P.tessdata("fast")), dirSize(P.tessdata("best")), dirSize(P.rapidModels()),
    dirSize(P.jobs()), dirSize(P.logs()), dirSize(P.library()), dirSize(P.backups()),
  ]);
  return {
    engine: interpreter + runtime, languages: tessFast + tessBest, models: rapid, temp: jobsSize + logs,
    results: Math.max(0, library - backups), backups,
    paths: { engine: P.root(), results: P.library() },
  };
}
async function clearTemporary() {
  try {
    for (const child of await IOUtils.getChildren(P.jobs())) {
      if (!running.has(PathUtils.filename(child))) await IOUtils.remove(child, { recursive: true, ignoreAbsent: true }).catch(() => {});
    }
  } catch (e) {}
  await IOUtils.remove(P.logs(), { recursive: true, ignoreAbsent: true }).catch(() => {});
  await IOUtils.remove(P.previews(), { recursive: true, ignoreAbsent: true }).catch(() => {});
  emit({ kind: "storage" });
}
// Catalogue of every downloadable language with its size, for the language manager.
async function languageCatalog() {
  const m = await models();
  const have = await installedLanguages();
  const out = [];
  for (const variant of ["fast", "best"]) {
    for (const [code, f] of Object.entries(m.tessdata[variant].files)) {
      if (code === "osd" && variant === "best") continue;
      out.push({ variant, code, size: f.size, installed: have[variant].includes(code), name: core.languageName(code, lang()) });
    }
  }
  return out;
}

// ───────────────────────────── driver helpers
async function driverCommand(args, { stdin, timeoutMs = DRIVER_TIMEOUT_MS, signal } = {}) {
  const info = await installedInfo();
  if (!info) throw new Error("OCR_ENGINE_NOT_INSTALLED");
  const dir = await driverDir();
  const out = [];
  const { exitCode, errTail } = await spawn(info.python, ["-I", "-B", PathUtils.join(dir, "nodus_ocr.py"), ...args], {
    env: scrubbedEnv(), workdir: dir, timeoutMs, signal, stdin: stdin == null ? null : JSON.stringify(stdin) + "\n",
    onLine: (l) => { const ev = parseLine(l); if (ev) out.push(ev); },
  });
  const error = out.find((e) => e.type === "error");
  if (error) { const err = new Error("OCR_" + error.code); err.detail = error.message || ""; throw err; }
  if (exitCode !== 0) throw new Error("OCR_PROCESS_FAILED: " + String(errTail).slice(-300));
  return out;
}

// ───────────────────────────── analysis (per page, cached until the file changes)
let analysisCache = null;
let analysisSaveTimer = null;
async function loadAnalysisCache() {
  if (analysisCache) return analysisCache;
  try { const v = JSON.parse(await IOUtils.readUTF8(P.analysis())); analysisCache = v && v.version === 2 && v.entries ? v.entries : {}; } catch (e) { analysisCache = {}; }
  return analysisCache;
}
function saveAnalysisCache() {
  if (analysisSaveTimer) clearTimeout(analysisSaveTimer);
  analysisSaveTimer = setTimeout(async () => {
    analysisSaveTimer = null;
    try {
      const keys = Object.keys(analysisCache).sort((a, b) => (analysisCache[b].at || 0) - (analysisCache[a].at || 0));
      for (const old of keys.slice(5000)) delete analysisCache[old];
      await IOUtils.makeDirectory(P.root(), { createAncestors: true, ignoreExisting: true });
      await IOUtils.writeUTF8(P.analysis(), JSON.stringify({ version: 2, entries: analysisCache }), { tmpPath: P.analysis() + ".tmp" });
    } catch (e) { Zotero.logError(e); }
  }, 600);
}
// Compact storage of the per-page features.
const FEATURE_KEYS = ["vis", "inv", "tok", "wl", "img", "txt", "w", "h", "rot"];
const packPages = (pages) => (pages || []).map((f) => FEATURE_KEYS.map((k) => f[k] ?? 0));
const unpackPages = (rows) => (rows || []).map((r) => Object.fromEntries(FEATURE_KEYS.map((k, i) => [k, r[i]])));
async function attachmentFile(att) {
  if (!att || !att.isAttachment || !att.isAttachment()) return { error: "OCR_NOT_ATTACHMENT" };
  if (att.attachmentContentType !== "application/pdf") return { error: "OCR_NOT_PDF" };
  const path = await att.getFilePathAsync();
  if (!path) return { error: "OCR_SOURCE_MISSING" };
  const st = await IOUtils.stat(path).catch(() => null);
  if (!st) return { error: "OCR_SOURCE_MISSING" };
  return { path, size: st.size, mtime: st.lastModified, signature: st.size + ":" + st.lastModified };
}
const cacheKey = (att) => att.libraryID + ":" + att.key;
// The cached analysis of an attachment, if the file has not changed since.
async function cachedAnalysis(att) {
  const cache = await loadAnalysisCache();
  const file = await attachmentFile(att);
  if (file.error) return { file, entry: null };
  const entry = cache[cacheKey(att)];
  return { file, entry: entry && entry.signature === file.signature ? entry : null };
}
function entryToAnalysis(entry) {
  if (!entry) return null;
  return { ...entry.meta, ok: entry.ok, code: entry.code, pages: unpackPages(entry.pages), labels: entry.labels || [] };
}
// Without a per-page analysis (engine not installed, or not analysed yet): an approximate state
// from Zotero's own full-text index, read in one query. A PDF Zotero indexed with (almost) no
// text per page is probably scanned. Shown as an estimate, never as the analysis. Zotero 10
// keeps the characters it indexed in fulltextItems (its word tables are gone: the index is an
// FTS5 table in fulltext.sqlite); Zotero 7 keeps words per item, used when there are no counts.
async function quickEstimates(attachmentIDs) {
  const out = new Map();
  const ids = (attachmentIDs || []).map(Number).filter((n) => n > 0);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const marks = chunk.map(() => "?").join(",");
    let rows = [];
    try {
      rows = await Zotero.DB.queryAsync("SELECT itemID, indexedPages, totalPages, indexedChars FROM fulltextItems WHERE itemID IN (" + marks + ")", chunk);
    } catch (e) { Zotero.logError(e); }
    let words = null;
    if (rows.some((r) => !(Number(r.indexedChars) > 0))) {
      try {
        const w = await Zotero.DB.queryAsync("SELECT itemID, COUNT(*) AS n FROM fulltextItemWords WHERE itemID IN (" + marks + ") GROUP BY itemID", chunk);
        words = new Map(w.map((r) => [r.itemID, Number(r.n) || 0]));
      } catch (e) { words = null; } // Zotero 10: no word table
    }
    for (const r of rows) {
      const total = Number(r.totalPages) || 0;
      const pages = Math.max(1, Number(r.indexedPages) || total || 1);
      const chars = Number(r.indexedChars) || 0;
      let state = "unknown";
      if (chars > 0) state = chars / pages < 60 ? "scanned" : "text";
      else if (words) { const n = words.get(r.itemID) || 0; state = n / Math.min(pages, 40) < 3 ? "scanned" : "text"; }
      else if (total > 0) state = "scanned"; // indexed, but no text at all
      out.set(r.itemID, { state, approximate: true, pages: total, counts: {}, needs: [] });
    }
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { state: "unknown", approximate: true, pages: 0, counts: {}, needs: [] });
  return out;
}
// Analyses attachments (IDs) not in the cache, in batches, in one driver process per batch.
// onEach(attachmentID, summary) runs as each one is known.
// cachedOnly: never start the engine; what is not cached gets the index estimate.
async function analyze(attachmentIDs, { force = false, onEach, signal, cachedOnly = false, onProgress } = {}) {
  const cache = await loadAnalysisCache();
  const info = await installedInfo();
  const results = new Map();
  const todo = [];
  for (const id of attachmentIDs || []) {
    const att = await Zotero.Items.getAsync(id).catch(() => null);
    if (!att) continue;
    const file = await attachmentFile(att);
    if (file.error) {
      const s = { state: file.error === "OCR_SOURCE_MISSING" ? "missing" : "inaccessible", code: file.error, pages: 0, counts: {}, needs: [] };
      results.set(id, s); if (onEach) onEach(id, s);
      continue;
    }
    const entry = cache[cacheKey(att)];
    if (!force && entry && entry.signature === file.signature) {
      const s = core.summarizeAnalysis(entryToAnalysis(entry));
      results.set(id, s); if (onEach) onEach(id, s);
      continue;
    }
    if (!info || cachedOnly) { todo.push({ id, att, file, estimateOnly: true }); continue; }
    todo.push({ id, att, file });
  }
  const estimateOnly = todo.filter((x) => x.estimateOnly);
  if (estimateOnly.length) {
    const est = await quickEstimates(estimateOnly.map((x) => x.id));
    for (const x of estimateOnly) { const s = est.get(x.id); results.set(x.id, s); if (onEach) onEach(x.id, s); }
  }
  todo.splice(0, todo.length, ...todo.filter((x) => !x.estimateOnly));
  let doneCount = 0;
  for (let i = 0; i < todo.length; i += 4) {
    if (signal && signal.aborted) break;
    const batch = todo.slice(i, i + 4);
    let events = [];
    try {
      events = await driverCommand(["--analyze"], { stdin: { files: batch.map((b) => ({ id: String(b.id), path: b.file.path })) }, timeoutMs: 600_000, signal });
    } catch (e) {
      if (signal && signal.aborted) break;
      Zotero.logError(e);
    }
    for (const b of batch) {
      const ev = events.find((x) => x.type === "analysis" && String(x.id) === String(b.id));
      if (!ev) continue;
      const { pages, labels, type, id, ...meta } = ev;
      cache[cacheKey(b.att)] = { signature: b.file.signature, at: Date.now(), ok: ev.ok !== false, code: ev.code || "", meta, pages: packPages(pages), labels: labels || [] };
      const s = core.summarizeAnalysis(entryToAnalysis(cache[cacheKey(b.att)]));
      results.set(b.id, s); if (onEach) onEach(b.id, s);
    }
    doneCount += batch.length;
    if (onProgress) onProgress(doneCount, todo.length);
    saveAnalysisCache();
    emit({ kind: "analysis", ids: batch.map((b) => b.id) });
  }
  return results;
}
async function analysisFor(attachmentID, opts = {}) {
  const r = await analyze([attachmentID], opts);
  return r.get(attachmentID) || null;
}
async function rawAnalysis(attachmentID) {
  const att = await Zotero.Items.getAsync(attachmentID);
  const { entry } = await cachedAnalysis(att);
  return entryToAnalysis(entry);
}

// ───────────────────────────── the queue
let jobs = [];
const running = new Map(); // id → { proc, controller, cancelled, requeue }
let saveTimer = null;
let started = false;
let stopping = false;
function scheduleSave(now) {
  if (saveTimer) clearTimeout(saveTimer);
  const write = async () => {
    saveTimer = null;
    try {
      await IOUtils.makeDirectory(P.root(), { createAncestors: true, ignoreExisting: true });
      await IOUtils.writeUTF8(P.queue(), JSON.stringify({ version: 1, jobs }), { tmpPath: P.queue() + ".tmp" });
    } catch (e) { Zotero.logError(e); }
  };
  if (now) return write();
  saveTimer = setTimeout(write, 800);
  return null;
}
let emitTimer = null;
function emitJobs(throttled) {
  if (!throttled) { if (emitTimer) { clearTimeout(emitTimer); emitTimer = null; } emit({ kind: "jobs", active: core.activeCount(jobs) }); return; }
  if (emitTimer) return;
  emitTimer = setTimeout(() => { emitTimer = null; emit({ kind: "jobs", active: core.activeCount(jobs) }); }, 250);
}
function update(id, patch, opts = {}) {
  const i = jobs.findIndex((j) => j.id === id);
  if (i < 0) return null;
  jobs[i] = { ...jobs[i], ...patch };
  scheduleSave(opts.saveNow);
  emitJobs(opts.throttle);
  return jobs[i];
}
// A job spec (from the window or the sidebar): the attachment, the engine, the languages, the
// pages and the destination. Missing options come from the settings.
async function enqueue(specs) {
  const settings = readSettings();
  const ids = [];
  for (const spec of specs || []) {
    if (!spec || !spec.attachmentKey) continue;
    const existing = core.findPendingDuplicate(jobs, { libraryID: Number(spec.libraryID), attachmentKey: String(spec.attachmentKey) });
    if (existing) { ids.push(existing.id); continue; }
    const engineId = core.ENGINES[spec.engine] ? spec.engine : settings.engine;
    const languages = (Array.isArray(spec.languages) && spec.languages.length ? spec.languages : settings.languages).filter((c) => /^[a-z][a-z_]{1,15}$/.test(c)).slice(0, 5);
    const job = {
      id: uid(), createdAt: Date.now(), status: "queued", priority: spec.priority === "high" ? "high" : "normal",
      libraryID: Number(spec.libraryID), itemKey: String(spec.itemKey || ""), attachmentKey: String(spec.attachmentKey),
      title: String(spec.title || "").slice(0, 400), fileName: String(spec.fileName || "").slice(0, 400),
      engine: engineId, languages: languages.length ? languages : ["eng"], languageSource: String(spec.languageSource || ""),
      scope: core.SCOPES.includes(spec.scope) ? spec.scope : settings.scope, range: String(spec.range || "").slice(0, 400),
      current: Number(spec.current) || 0, sections: Array.isArray(spec.sections) ? spec.sections.slice(0, 500).map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0 })) : [],
      scopeLabel: String(spec.scopeLabel || "").slice(0, 200),
      pageCount: Number(spec.pageCount) || 0, ocrPages: Number(spec.ocrPages) || 0,
      destination: core.DESTINATIONS.includes(spec.destination) ? spec.destination : settings.destination,
      textFormat: core.TEXT_FORMATS.includes(spec.textFormat) ? spec.textFormat : settings.textFormat,
      createNote: spec.createNote === undefined ? settings.createNote : !!spec.createNote,
      openResult: spec.openResult === undefined ? settings.openResult : !!spec.openResult,
      options: {
        rotate: spec.rotate === undefined ? settings.rotate : !!spec.rotate,
        deskew: spec.deskew === undefined ? settings.deskew : !!spec.deskew,
        denoise: spec.denoise === undefined ? settings.denoise : !!spec.denoise,
        optimize: spec.optimize === undefined ? settings.optimize : !!spec.optimize,
        dpi: core.DPI_CHOICES.includes(Number(spec.dpi)) ? Number(spec.dpi) : settings.dpi,
      },
      invalidateSignatures: !!spec.invalidateSignatures,
      resume: spec.resume && typeof spec.resume === "object" ? { tool: String(spec.resume.tool || "").slice(0, 40), data: spec.resume.data ?? null } : null,
      origin: String(spec.origin || "").slice(0, 20),
      progress: { overall: 0, phase: "waiting" }, error: null, attempts: 0, result: null, notices: [],
    };
    jobs.push(job);
    ids.push(job.id);
  }
  scheduleSave(true);
  emitJobs();
  pump();
  return ids;
}
function moveJob(id, where) { jobs = core.moveJob(jobs, id, where); scheduleSave(); emitJobs(); pump(); }
function setPriority(id, priority) {
  const job = jobs.find((j) => j.id === id);
  if (!job || job.status !== "queued") return;
  update(id, { priority: priority === "high" ? "high" : "normal" });
  pump();
}
async function cancelJob(id, { requeue = false } = {}) {
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  const r = running.get(id);
  if (r) {
    r.cancelled = !requeue; r.requeue = requeue;
    r.controller.abort();
    try { r.proc && r.proc.kill(); } catch (e) {}
    return;
  }
  if (job.status === "queued") update(id, { status: "cancelled", finishedAt: Date.now(), progress: { ...job.progress, phase: "waiting" } }, { saveNow: true });
}
// Stop a running job and queue it again from the start (OCRmyPDF cannot pause half way).
function restartJob(id) { return cancelJob(id, { requeue: true }); }
function retryJob(id) {
  const job = jobs.find((j) => j.id === id);
  if (!job || !core.FINISHED.has(job.status) || job.status === "done") return;
  update(id, { status: "queued", error: null, progress: { overall: 0, phase: "waiting" }, attempts: (job.attempts || 0) + 1, finishedAt: 0, notices: [] }, { saveNow: true });
  pump();
}
function removeJob(id) {
  const job = jobs.find((j) => j.id === id);
  if (!job || job.status === "running") return;
  jobs = jobs.filter((j) => j.id !== id);
  scheduleSave(true); emitJobs();
}
function clearFinished() {
  jobs = jobs.filter((j) => !core.FINISHED.has(j.status));
  scheduleSave(true); emitJobs();
}
let pumping = false;
async function pump() {
  if (!started || stopping || pumping) return;
  pumping = true;
  try {
    if (engine.job || !(await installedInfo())) return;
    const settings = readSettings();
    const b = budget(settings);
    for (const job of core.runnable(jobs, b.documents)) {
      if (running.has(job.id)) continue;
      runJob(job.id);
    }
  } finally { pumping = false; }
}

async function sourceFor(job) {
  const att = await Zotero.Items.getByLibraryAndKeyAsync(job.libraryID, job.attachmentKey);
  if (!att || att.deleted) throw new Error("OCR_SOURCE_MISSING");
  const file = await attachmentFile(att);
  if (file.error) throw new Error(file.error);
  return { att, ...file };
}
// The pages a job recognises, from a fresh (or still valid) analysis of the file as it is now.
async function planFor(job, att) {
  let analysis = await rawAnalysis(att.id);
  if (!analysis) { await analyze([att.id], { force: true }); analysis = await rawAnalysis(att.id); }
  if (!analysis || analysis.ok === false) throw new Error("OCR_" + ((analysis && analysis.code) || "PDF_DAMAGED"));
  if (analysis.encrypted) throw new Error("OCR_PDF_ENCRYPTED");
  if (analysis.signed && !job.invalidateSignatures) throw new Error("OCR_PDF_SIGNED");
  const summary = core.summarizeAnalysis(analysis);
  const sel = core.selectPages(summary, { scope: job.scope, range: job.range, current: job.current, sections: job.sections });
  if (sel.error) throw new Error(sel.error === "nothing-to-do" ? "OCR_NOTHING_TO_DO" : "OCR_BAD_PAGES");
  return { analysis, summary, sel };
}
async function tessdataFor(job) {
  const variant = core.ENGINES[job.engine].data || "fast";
  const have = (await installedLanguages())[variant];
  const missing = job.languages.filter((c) => !have.includes(c));
  if (missing.length) { const e = new Error("OCR_LANGUAGE_MISSING"); e.detail = variant + ": " + missing.join(", "); throw e; }
  // OSD (orientation) lives with the fast data; best jobs that rotate need it beside them.
  if (variant === "best" && job.options.rotate && !have.includes("osd")) {
    const src = PathUtils.join(P.tessdata("fast"), "osd.traineddata");
    if (await exists(src)) await IOUtils.copy(src, PathUtils.join(P.tessdata("best"), "osd.traineddata"));
  }
  return P.tessdata(variant);
}
async function runJob(id) {
  const controller = new AbortController();
  const slot = { controller, proc: null, cancelled: false, requeue: false };
  running.set(id, slot);
  let job = update(id, { status: "running", startedAt: Date.now(), progress: { overall: 0, phase: "preparing" }, error: null, notices: [] }, { saveNow: true });
  const jobDir = PathUtils.join(P.jobs(), id);
  const logName = "job-" + id + ".log";
  try {
    const { att, path } = await sourceFor(job);
    const plan = await planFor(job, att);
    const def = core.ENGINES[job.engine];
    const status = await engineStatus();
    if (!status.engines.includes(job.engine)) throw new Error(def.family === "rapidocr" ? "OCR_RAPIDOCR_NOT_INSTALLED" : "OCR_LANGUAGE_MISSING");
    if (!core.engineReads(job.engine, job.languages)) throw new Error("OCR_ENGINE_LANGUAGE");
    const tessdata = def.family === "tesseract" ? await tessdataFor(job) : "";
    const settings = readSettings();
    const b = { ...budget(settings, job.engine) };
    // Big pages (slides, maps, posters) take more memory a worker: fewer workers for them.
    const fit = core.workersForPages(b.perDocument, plan.analysis.pages, plan.sel.pages, job.engine, hardware(), b.documents);
    b.perDocument = fit.workers;
    job = update(id, { pageCount: plan.summary.pages, ocrPages: plan.sel.count, pages: plan.sel.spec, mode: plan.sel.mode, workers: b.perDocument });
    if (fit.limited) await logLine(logName, "big pages (" + fit.ratio + " × A4): " + fit.workers + " worker(s)");
    await IOUtils.makeDirectory(PathUtils.join(jobDir, "tmp"), { createAncestors: true, ignoreExisting: true });
    // The engine reads a private copy: the original is never opened for writing.
    const sourceHash = await sha256File(path, controller.signal);
    const input = PathUtils.join(jobDir, "source.pdf");
    await IOUtils.copy(path, input);
    const output = PathUtils.join(jobDir, "result.pdf");
    const info = await installedInfo();
    const dir = await driverDir();
    const payload = {
      input, output, workDir: PathUtils.join(jobDir, "tmp"), engine: job.engine, tessdata, rapidocrModels: P.rapidModels(),
      languages: job.languages, pages: plan.sel.spec, mode: plan.sel.mode, jobs: b.perDocument,
      rotate: job.options.rotate, deskew: job.options.deskew, denoise: job.options.denoise, optimize: job.options.optimize, dpi: job.options.dpi,
      invalidateSignatures: job.invalidateSignatures,
    };
    // Lower priority keeps Zotero and the reader responsive while pages are recognised.
    const nice = !isWin() ? await Subprocess.pathSearch("nice").catch(() => null) : null;
    const command = nice || info.python;
    const args = [...(nice ? ["-n", "10", info.python] : []), "-I", "-B", PathUtils.join(dir, "nodus_ocr.py"), "--ocr"];
    await logLine(logName, "start " + job.engine + " " + job.languages.join("+") + " pages " + plan.sel.count + "/" + plan.summary.pages + " mode " + plan.sel.mode + " workers " + b.perDocument + " key " + job.attachmentKey);
    let outcome = null;
    const startedAt = Date.now();
    const { exitCode, errTail } = await spawn(command, args, {
      env: scrubbedEnv(), workdir: dir, stdin: JSON.stringify(payload) + "\n", signal: controller.signal, timeoutMs: 0,
      onProcess: (proc) => { slot.proc = proc; },
      onError: (chunk) => {
        // OCRmyPDF's messages: warnings only (they never contain recognised text).
        for (const line of String(chunk).split(/\r?\n/)) if (/WARNING|ERROR|error/i.test(line)) logLine(logName, line.slice(0, 300));
      },
      onLine: (line) => {
        const ev = parseLine(line);
        if (!ev) return;
        if (ev.type === "stage" || ev.type === "stage-progress" || ev.type === "stage-done") {
          const current = jobs.find((j) => j.id === id);
          update(id, { progress: core.applyProgress(current && current.progress, ev, Date.now()) }, { throttle: true });
        } else if (ev.type === "done" || ev.type === "error") outcome = ev;
      },
    });
    if (!outcome || outcome.type !== "done") {
      const code = outcome && outcome.code ? "OCR_" + outcome.code : exitCode !== 0 ? "OCR_ENGINE_CRASHED" : "OCR_NO_RESULT";
      const err = new Error(code);
      err.detail = (outcome && outcome.message) || String(errTail || "").split(/\r?\n/).filter(Boolean).slice(-4).join(" | ");
      throw err;
    }
    controller.signal.throwIfAborted();
    // Verify before anything else happens to the result.
    update(id, { progress: { ...jobs.find((j) => j.id === id).progress, phase: "verifying", overall: 98 } });
    const verify = (await driverCommand(["--verify"], { stdin: { original: input, output, pages: plan.sel.pages }, timeoutMs: 600_000 })).find((e) => e.type === "verify");
    if (!verify || (verify.issues || []).includes("OPEN_FAILED") || (verify.issues || []).includes("PAGE_COUNT")) {
      const err = new Error("OCR_VERIFY_FAILED"); err.detail = verify ? (verify.issues || []).join(", ") : ""; throw err;
    }
    const seconds = (Date.now() - startedAt) / 1000;
    // The original must still be exactly what the engine read.
    if ((await sha256File(path, controller.signal)) !== sourceHash) throw new Error("OCR_SOURCE_CHANGED");
    update(id, { progress: { ...jobs.find((j) => j.id === id).progress, phase: "saving", overall: 99 } });
    const result = await deliver(jobs.find((j) => j.id === id), { att, path, output, verify, plan, seconds, sourceHash, jobDir });
    saveRate({ engine: job.engine, workers: b.perDocument, pages: plan.sel.count, seconds });
    job = update(id, { status: "done", finishedAt: Date.now(), seconds, result, progress: { phase: "done", overall: 100, done: plan.summary.pages, total: plan.summary.pages } }, { saveNow: true });
    await logLine(logName, "done in " + seconds.toFixed(1) + " s · " + plan.sel.count + " pages · " + result.destination + (result.notices && result.notices.length ? " · " + result.notices.join(",") : ""));
    // The analysis of the processed attachment changes with it.
    if (result.attachmentID) analyze([result.attachmentID], { force: true }).catch(() => {});
    if (result.destination === "replace") analyze([att.id], { force: true }).catch(() => {});
    notify("done", job);
    emit({ kind: "finished", job: { ...job } });
    if (job.openResult && result.attachmentID) openAttachment(result.attachmentID).catch(() => {});
  } catch (error) {
    const aborted = controller.signal.aborted || /OCR_CANCELLED/.test(String(error && error.message));
    if (stopping) {
      // Zotero is quitting: the job stays "running" in queue.json and is queued again first at
      // the next start (recoverJobs). Marking it cancelled here lost it (found by the live test).
    } else if (aborted && slot.requeue) {
      update(id, { status: "queued", progress: { overall: 0, phase: "waiting" } }, { saveNow: true });
    } else if (aborted || slot.cancelled) {
      update(id, { status: "cancelled", finishedAt: Date.now() }, { saveNow: true });
    } else if (!stopping) {
      const code = String((error && error.message) || error).split(":")[0];
      const detail = String((error && error.detail) || (error && error.message) || "").slice(0, 1200);
      await logLine(logName, "failed: " + code + " " + detail.split("\n")[0].slice(0, 400));
      const failed = update(id, { status: "failed", finishedAt: Date.now(), error: { code: /^OCR_/.test(code) ? code : "OCR_FAILED", message: detail } }, { saveNow: true });
      if (failed) notify("failed", failed);
    }
  } finally {
    running.delete(id);
    if (!stopping) await IOUtils.remove(jobDir, { recursive: true, ignoreAbsent: true }).catch(() => {});
    emitJobs();
    if (!stopping) pump();
  }
}
function notify(kind, job) {
  try {
    if (!readSettings().notifications) return;
    const t = tr();
    const box = new Zotero.ProgressWindow({ closeOnClick: true });
    box.changeHeadline(kind === "done" ? t("notify.done") : t("notify.failed"));
    box.addDescription(job.title || job.fileName || "");
    box.show();
    box.startCloseTimer(kind === "done" ? 6000 : 9000);
  } catch (e) {}
}

// ───────────────────────────── results
let documents = null;
async function loadDocuments() {
  if (documents) return documents;
  try {
    const saved = JSON.parse(await IOUtils.readUTF8(P.documents()));
    documents = Array.isArray(saved && saved.documents) ? saved.documents.filter((d) => d && d.id) : [];
  } catch (e) { documents = []; }
  return documents;
}
async function saveDocuments() {
  await IOUtils.makeDirectory(P.library(), { createAncestors: true, ignoreExisting: true });
  await IOUtils.writeUTF8(P.documents(), JSON.stringify({ version: 1, documents }), { tmpPath: P.documents() + ".tmp" });
  emit({ kind: "documents" });
}
async function uniquePath(dir, name) {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
  let candidate = PathUtils.join(dir, name);
  for (let n = 2; await exists(candidate); n++) candidate = PathUtils.join(dir, stem + " " + n + ext);
  return candidate;
}
async function thumbnail(pdf, png, width, page) {
  try {
    const ev = (await driverCommand(["--thumbnail", pdf, png, String(width || 360), String(page || 0)])).find((e) => e.type === "thumbnail");
    return ev || null;
  } catch (e) { return null; }
}
async function textPages(pdf, jobDir) {
  const out = PathUtils.join(jobDir, "text.json");
  await driverCommand(["--text"], { stdin: { input: pdf, output: out, format: "json" }, timeoutMs: 600_000 });
  const data = JSON.parse(await IOUtils.readUTF8(out));
  await IOUtils.remove(out, { ignoreAbsent: true }).catch(() => {});
  return data.pages || [];
}
async function writeText(pdf, target, format, title) {
  await driverCommand(["--text"], { stdin: { input: pdf, output: target, format, title, pageWord: tr()("text.page") }, timeoutMs: 600_000 });
}
async function exportDir() {
  const s = readSettings();
  let dir = s.exportDir;
  if (!dir || !(await exists(dir))) dir = P.exports();
  await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
  return dir;
}
// Puts the verified result where the job asked, then records it. Nothing here writes over the
// original unless replacing was asked AND is safe; otherwise the result becomes a new attachment.
async function deliver(job, { att, path, output, verify, plan, seconds, sourceHash, jobDir }) {
  await loadDocuments();
  const t = tr();
  const parent = att.parentItem && att.parentItem.isRegularItem() ? att.parentItem : null;
  const notices = [];
  if ((verify.issues || []).length) notices.push(...verify.issues.map((i) => "VERIFY_" + i));
  const originalName = PathUtils.filename(path);
  const id = uid();
  const doc = {
    id, createdAt: Date.now(), title: job.title || (parent ? parent.getDisplayTitle() : att.getDisplayTitle()), originalTitle: job.title,
    libraryID: att.libraryID, itemKey: parent ? parent.key : "", attachmentKey: att.key, originalFile: originalName,
    engine: job.engine, engineVersion: "", languages: job.languages, pages: plan.sel.spec, ocrPages: plan.sel.count, pageCount: plan.summary.pages,
    seconds: Math.round(seconds * 10) / 10, originalBytes: await fileSize(path), bytes: await fileSize(output),
    destination: job.destination, file: "", path: "", attachmentItemKey: "", attachmentLibraryID: 0, backup: "", noteKey: "", thumb: "",
    sourceHash, options: job.options, notices,
  };
  try { doc.engineVersion = ((await engineStatus()).versions || {})[core.ENGINES[job.engine].family === "rapidocr" ? "rapidocr" : "tesseract"] || ""; } catch (e) {}
  let destination = job.destination;
  let attachmentID = 0;
  if (destination === "replace") {
    const annotations = (att.getAnnotations ? att.getAnnotations() : []).length;
    const blockers = core.replaceBlockers({ verify, options: job.options, annotations });
    if (blockers.length) { notices.push("REPLACE_BLOCKED", ...blockers.map((b) => "BLOCK_" + b)); destination = "attach"; }
  }
  if (destination === "replace") {
    // 1. A recoverable copy of the original, verified. 2. The result next to the original
    // under a temporary name. 3. An atomic rename over the original. 4. Zotero's own steps
    // after a file changes in place (as Zotero does when it deletes or rotates pages).
    await IOUtils.makeDirectory(P.backups(), { createAncestors: true, ignoreExisting: true });
    const backup = await uniquePath(P.backups(), att.key + " " + new Date().toISOString().slice(0, 10) + " " + core.resultFileName(originalName).replace(" [OCR]", ""));
    await IOUtils.copy(path, backup);
    if ((await sha256File(backup)) !== sourceHash) { await IOUtils.remove(backup, { ignoreAbsent: true }); throw new Error("OCR_BACKUP_FAILED"); }
    if ((await sha256File(path)) !== sourceHash) throw new Error("OCR_SOURCE_CHANGED");
    const tmp = path + ".nodus-ocr.tmp";
    await IOUtils.copy(output, tmp);
    await IOUtils.move(tmp, path);
    try {
      const mtime = Math.floor((await att.attachmentModificationTime) / 1000);
      att.attachmentLastProcessedModificationTime = mtime;
      await att.saveTx({ skipAll: true });
    } catch (e) { Zotero.logError(e); }
    doc.backup = PathUtils.filename(backup);
    doc.path = path;
    doc.attachmentItemKey = att.key; doc.attachmentLibraryID = att.libraryID;
    attachmentID = att.id;
    await reindex(att.id);
  } else if (destination === "attach") {
    const target = await uniquePath(jobDir, core.resultFileName(originalName));
    await IOUtils.move(output, target);
    const title = core.attachmentTitle(att.getField("title") || originalName.replace(/\.pdf$/i, ""));
    const item = await Zotero.Attachments.importFromFile(parent
      ? { file: target, parentItemID: parent.id, title }
      : { file: target, libraryID: att.libraryID, title });
    attachmentID = item.id;
    doc.attachmentItemKey = item.key; doc.attachmentLibraryID = item.libraryID;
    doc.path = (await item.getFilePathAsync()) || "";
    await reindex(item.id);
  } else if (destination === "export") {
    const target = await uniquePath(await exportDir(), core.resultFileName(originalName));
    await IOUtils.move(output, target);
    doc.path = target;
  } else if (destination === "text") {
    const target = await uniquePath(await exportDir(), core.resultFileName(originalName, job.textFormat));
    await writeText(output, target, job.textFormat, doc.title);
    doc.path = target;
    doc.textOnly = true;
  }
  doc.destination = destination;
  doc.file = PathUtils.filename(doc.path || "");
  if (job.createNote) {
    try {
      const pages = await textPages(doc.textOnly ? output : (doc.path || output), jobDir);
      const note = new Zotero.Item("note");
      note.libraryID = att.libraryID;
      if (parent) note.parentID = parent.id;
      note.setNote(core.noteHtml(t("note.title", { title: doc.title }), pages, t("text.page")));
      await note.saveTx();
      doc.noteKey = note.key;
    } catch (e) { Zotero.logError(e); notices.push("NOTE_FAILED"); }
  }
  if (!doc.textOnly) {
    await IOUtils.makeDirectory(P.thumbs(), { createAncestors: true, ignoreExisting: true });
    const firstOcr = Math.max(0, (plan.sel.pages[0] || 1) - 1);
    const thumb = await thumbnail(doc.path, PathUtils.join(P.thumbs(), id + ".png"), 300, firstOcr);
    if (thumb) doc.thumb = id + ".png";
  }
  doc.notices = notices;
  documents.unshift(doc);
  await saveDocuments();
  return { documentId: id, destination, attachmentID, path: doc.path, notices, verify: { issues: verify.issues || [], textPages: verify.textPages || 0, emptyPages: verify.emptyPages || [] } };
}
// Zotero's full-text index, through its own API.
async function reindex(attachmentID) {
  try { await Zotero.FullText.indexItems([attachmentID], { complete: true }); } catch (e) { Zotero.logError(e); }
}
async function openAttachment(attachmentID, location) {
  const win = Zotero.getMainWindow();
  if (!win) return;
  win.focus();
  await Zotero.Reader.open(attachmentID, location || null);
}
// Reload open reader tabs of an attachment whose file changed in place, keeping their page.
async function reloadReaders(attachmentID) {
  for (const reader of (Zotero.Reader && Zotero.Reader._readers) || []) {
    if (reader.itemID === attachmentID) { try { await reader.reload(); } catch (e) { Zotero.logError(e); } }
  }
}
async function getDoc(id) { await loadDocuments(); const doc = documents.find((d) => d.id === id); if (!doc) throw new Error("OCR_DOCUMENT_MISSING"); return doc; }
async function zoteroItem(libraryID, key) {
  if (!key) return null;
  try { const item = await Zotero.Items.getByLibraryAndKeyAsync(Number(libraryID), key); return item && !item.deleted ? item : null; } catch (e) { return null; }
}
async function listDocuments() {
  await loadDocuments();
  const out = [];
  for (const doc of documents) {
    const original = await zoteroItem(doc.libraryID, doc.attachmentKey);
    const attachment = doc.attachmentItemKey ? await zoteroItem(doc.attachmentLibraryID || doc.libraryID, doc.attachmentItemKey) : null;
    const path = attachment && doc.destination !== "export" && doc.destination !== "text" ? ((await attachment.getFilePathAsync()) || doc.path) : doc.path;
    out.push({
      ...doc, path, exists: !!path && (await exists(path)),
      thumbUrl: doc.thumb ? PathUtils.toFileURI(PathUtils.join(P.thumbs(), doc.thumb)) : "",
      originalExists: !!original, attached: !!attachment, attachmentItemID: attachment ? attachment.id : 0,
      attachmentLost: !!doc.attachmentItemKey && !attachment, backupExists: !!doc.backup && (await exists(PathUtils.join(P.backups(), doc.backup))),
    });
  }
  return out;
}
async function openDocument(id) {
  const doc = await getDoc(id);
  const attachment = doc.attachmentItemKey ? await zoteroItem(doc.attachmentLibraryID || doc.libraryID, doc.attachmentItemKey) : null;
  if (attachment) { await openAttachment(attachment.id); return; }
  if (!doc.path || !(await exists(doc.path))) throw new Error("OCR_DOCUMENT_MISSING");
  Zotero.launchFile(doc.path);
}
async function revealDocument(id) {
  const doc = id ? await getDoc(id) : null;
  const list = doc ? (await listDocuments()).find((d) => d.id === doc.id) : null;
  if (list && list.exists) { Zotero.File.reveal(list.path); return; }
  await IOUtils.makeDirectory(P.library(), { createAncestors: true, ignoreExisting: true });
  Zotero.launchFile(P.library());
}
async function locateInZotero(id) {
  const doc = await getDoc(id);
  const item = (await zoteroItem(doc.attachmentLibraryID || doc.libraryID, doc.attachmentItemKey)) || (await zoteroItem(doc.libraryID, doc.attachmentKey));
  if (!item) throw new Error("OCR_ORIGINAL_MISSING");
  const win = Zotero.getMainWindow();
  if (!win) return;
  win.focus();
  try { win.Zotero_Tabs && win.Zotero_Tabs.select("zotero-pane"); } catch (e) {}
  await win.ZoteroPane.selectItem(item.id);
}
async function saveDocumentAs(id, win) {
  const doc = (await listDocuments()).find((d) => d.id === id);
  if (!doc || !doc.exists) throw new Error("OCR_DOCUMENT_MISSING");
  const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
  const fp = new FilePicker();
  fp.init(win, tr()("doc.export"), fp.modeSave);
  fp.defaultString = doc.textOnly ? doc.file : core.resultFileName(doc.originalFile || doc.file);
  const ext = doc.textOnly ? (doc.file.endsWith(".md") ? "md" : "txt") : "pdf";
  fp.appendFilter(ext.toUpperCase(), "*." + ext);
  const rv = await fp.show();
  if (rv !== fp.returnOK && rv !== fp.returnReplace) return "";
  const target = String(fp.file);
  await IOUtils.copy(doc.path, target);
  return target;
}
async function pickExportDir(win) {
  const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
  const fp = new FilePicker();
  fp.init(win, tr()("s.exportDir"), fp.modeGetFolder);
  const rv = await fp.show();
  if (rv !== fp.returnOK) return "";
  writeSettings({ exportDir: String(fp.file) });
  return String(fp.file);
}
// Renames the result: the Zotero attachment's title (and its file), or the exported file.
async function renameDocument(id, title) {
  const doc = await getDoc(id);
  const clean = String(title || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!clean) throw new Error("OCR_BAD_NAME");
  const attachment = doc.attachmentItemKey && doc.destination === "attach" ? await zoteroItem(doc.attachmentLibraryID || doc.libraryID, doc.attachmentItemKey) : null;
  if (attachment) {
    attachment.setField("title", clean);
    await attachment.saveTx();
    try { await attachment.renameAttachmentFile(core.resultFileName(clean).replace(/\.pdf$/, "")); } catch (e) { Zotero.logError(e); }
    doc.path = (await attachment.getFilePathAsync()) || doc.path;
  } else if ((doc.destination === "export" || doc.destination === "text") && doc.path && (await exists(doc.path))) {
    const ext = doc.textOnly ? (doc.path.endsWith(".md") ? "md" : "txt") : "pdf";
    const target = await uniquePath(PathUtils.parent(doc.path), core.resultFileName(clean, ext));
    await IOUtils.move(doc.path, target);
    doc.path = target;
  }
  doc.title = clean;
  doc.file = PathUtils.filename(doc.path || "");
  await saveDocuments();
}
// Forget the record only: files, attachments and backups stay where they are.
async function forgetDocument(id) {
  const doc = await getDoc(id);
  if (doc.thumb) await IOUtils.remove(PathUtils.join(P.thumbs(), doc.thumb), { ignoreAbsent: true }).catch(() => {});
  documents = documents.filter((d) => d.id !== id);
  await saveDocuments();
}
// Delete the result itself (after an explicit confirmation in the interface): a Zotero
// attachment made by the OCR Center goes to Zotero's trash (recoverable); an exported file is
// removed. An original replaced in place is never deleted here: restore it instead.
async function deleteResult(id) {
  const doc = await getDoc(id);
  if (doc.destination === "replace") throw new Error("OCR_DELETE_REPLACED");
  if (doc.destination === "attach") {
    const item = await zoteroItem(doc.attachmentLibraryID || doc.libraryID, doc.attachmentItemKey);
    if (item) { item.deleted = true; await item.saveTx(); }
  } else if (doc.path && doc.path.startsWith(PathUtils.parent(doc.path))) {
    await IOUtils.remove(doc.path, { ignoreAbsent: true });
  }
  await forgetDocument(id);
}
// Puts the backed-up original back over a file replaced in place.
async function restoreOriginal(id) {
  const doc = await getDoc(id);
  if (doc.destination !== "replace" || !doc.backup) throw new Error("OCR_NO_BACKUP");
  const backup = PathUtils.join(P.backups(), doc.backup);
  if (!(await exists(backup)) || (await sha256File(backup)) !== doc.sourceHash) throw new Error("OCR_BACKUP_DAMAGED");
  const att = await zoteroItem(doc.libraryID, doc.attachmentKey);
  if (!att) throw new Error("OCR_ORIGINAL_MISSING");
  const path = await att.getFilePathAsync();
  if (!path) throw new Error("OCR_ORIGINAL_MISSING");
  const tmp = path + ".nodus-restore.tmp";
  await IOUtils.copy(backup, tmp);
  await IOUtils.move(tmp, path);
  try { att.attachmentLastProcessedModificationTime = Math.floor((await att.attachmentModificationTime) / 1000); await att.saveTx({ skipAll: true }); } catch (e) {}
  await reindex(att.id);
  await reloadReaders(att.id);
  doc.restoredAt = Date.now();
  doc.destination = "restored";
  await saveDocuments();
  analyze([att.id], { force: true }).catch(() => {});
}
async function previewPages(id, count = 4) {
  const doc = (await listDocuments()).find((d) => d.id === id);
  if (!doc || !doc.exists || doc.textOnly) return [];
  const dir = PathUtils.join(P.previews(), doc.id);
  await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
  const first = Math.max(0, (core.parsePageRange(doc.pages || "1", doc.pageCount || 0).pages || [1])[0] - 1);
  const urls = [];
  for (let page = first; page < Math.min(first + count, doc.pageCount || first + count); page++) {
    const png = PathUtils.join(dir, "p" + (page + 1) + ".png");
    if (!(await exists(png))) { const ev = await thumbnail(doc.path, png, 900, page); if (!ev) break; }
    urls.push({ page: page + 1, url: PathUtils.toFileURI(png) });
  }
  return urls;
}

// ───────────────────────────── the window, the menus and the badge
let centerWindow = null;
let pendingSelection = null;
const menus = [];
function openCenter({ itemIDs, collectionID, libraryID, tab } = {}) {
  pendingSelection = { itemIDs: Array.isArray(itemIDs) ? itemIDs.filter((n) => Number(n) > 0) : [], collectionID: Number(collectionID) || 0, libraryID: Number(libraryID) || 0, tab: tab || "" };
  if (centerWindow && !centerWindow.closed) {
    try {
      const api = centerWindow.wrappedJSObject ? centerWindow.wrappedJSObject.NodusOcrCenter : centerWindow.NodusOcrCenter;
      if (api && api.receive) api.receive(takeSelection());
    } catch (e) {}
    centerWindow.focus();
    return centerWindow;
  }
  const url = "chrome://nodus/content/ocr-center.html" + (pluginVersion ? "?v=" + encodeURIComponent(pluginVersion) : "");
  centerWindow = Services.ww.openWindow(null, url, WINDOW_NAME, "chrome,dialog=no,resizable,centerscreen,width=1120,height=840", null);
  return centerWindow;
}
function takeSelection() { const s = pendingSelection; pendingSelection = null; return s || { itemIDs: [], collectionID: 0, tab: "" }; }
const isPdfAttachment = (item) => item && item.isAttachment() && item.attachmentContentType === "application/pdf";
const hasPdf = (item) => item && (isPdfAttachment(item) || (item.isRegularItem() && item.getAttachments().some((id) => isPdfAttachment(Zotero.Items.get(id)))));
function registerMenus(pluginID) {
  const add = (menuID, target, onShowing, onCommand) => {
    try {
      const key = Zotero.MenuManager.registerMenu({ menuID, pluginID, target, menus: [{ menuType: "menuitem", onShowing, onCommand }] });
      if (key) menus.push(key);
    } catch (e) { Zotero.logError(e); }
  };
  add("ocr-center-items", "main/library/item",
    (_e, ctx) => {
      ctx.menuElem.setAttribute("label", tr()("menu.ocr"));
      ctx.setVisible((ctx.items || []).some(hasPdf));
    },
    (_e, ctx) => openCenter({ itemIDs: (ctx.items || []).filter(hasPdf).map((i) => i.id), tab: "ocr" }));
  add("ocr-center-collection", "main/library/collection",
    (_e, ctx) => {
      ctx.menuElem.setAttribute("label", tr()("menu.ocr"));
      let visible = false;
      try { visible = !!(ctx.collectionTreeRow && (ctx.collectionTreeRow.isCollection() || ctx.collectionTreeRow.isLibrary(true))); } catch (e) {}
      ctx.setVisible(visible);
    },
    (_e, ctx) => {
      let collectionID = 0, libraryID = 0;
      try {
        const row = ctx.collectionTreeRow;
        if (row.isCollection()) collectionID = row.ref.id; else libraryID = row.ref.libraryID;
      } catch (e) {}
      openCenter({ collectionID, libraryID, tab: "ocr" });
    });
  add("ocr-center-tools", "main/menubar/tools",
    (_e, ctx) => ctx.menuElem.setAttribute("label", tr()("menu.open")),
    () => openCenter({}));
}

// ───────────────────────────── public API
export const OcrService = {
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  strings: () => tr(),
  errorText: (e) => errorText(tr(), e),
  language: lang,
  settings: readSettings,
  setSettings: writeSettings,
  hardware,
  budget: (engineId) => budget(readSettings(), engineId),
  rates,
  engine: engineStatus,
  install: (kind, opts) => installTask(kind || "base", opts || {}),
  cancelInstall,
  uninstall: uninstallEngine,
  removeLanguage,
  languageCatalog,
  verifyFiles: async () => { const d = await verifyFiles(); engine.state = null; emit({ kind: "engine" }); return d; },
  storage,
  clearTemporary,
  analyze,
  analysisFor,
  rawAnalysis,
  summarize: core.summarizeAnalysis,
  jobs: () => jobs.map((j) => ({ ...j })),
  activeCount: () => core.activeCount(jobs),
  jobFor: (libraryID, attachmentKey) => { const j = [...jobs].reverse().find((x) => x.libraryID === libraryID && x.attachmentKey === attachmentKey); return j ? { ...j } : null; },
  enqueue, cancel: (id) => cancelJob(id), restart: restartJob, retry: retryJob, remove: removeJob, move: moveJob, setPriority, clearFinished,
  documents: listDocuments,
  openDocument, revealDocument, locateInZotero, saveDocumentAs, renameDocument, forgetDocument, deleteResult, restoreOriginal, previewPages,
  openAttachment, reloadReaders, pickExportDir,
  openCenter, takeSelection,
  paths: () => ({ engine: P.root(), results: P.library(), exports: P.exports() }),
  installSizes: INSTALL_SIZES,

  async start({ version, pluginID }) {
    pluginVersion = String(version || "");
    stopping = false;
    try {
      const saved = JSON.parse(await IOUtils.readUTF8(P.queue()));
      jobs = core.recoverJobs(saved && saved.jobs);
    } catch (e) { jobs = []; }
    registerMenus(pluginID);
    started = true;
    // Interrupted jobs resume once Zotero has settled.
    Zotero.uiReadyPromise.then(() => setTimeout(() => pump(), 5000));
  },
  async shutdown() {
    stopping = true;
    started = false;
    cancelInstall();
    for (const id of menus.splice(0)) { try { Zotero.MenuManager.unregisterMenu(id); } catch (e) {} }
    // Running jobs stay "running" in queue.json: the next session queues them again first.
    for (const slot of running.values()) {
      slot.controller.abort();
      try { slot.proc?.kill(); } catch (e) {}
    }
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    await scheduleSave(true);
    if (analysisSaveTimer) { clearTimeout(analysisSaveTimer); analysisSaveTimer = null; try { await IOUtils.writeUTF8(P.analysis(), JSON.stringify({ version: 2, entries: analysisCache || {} }), { tmpPath: P.analysis() + ".tmp" }); } catch (e) {} }
    try { if (centerWindow && !centerWindow.closed) centerWindow.close(); } catch (e) {}
    centerWindow = null;
    listeners.clear();
  },
};
