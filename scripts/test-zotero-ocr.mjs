// SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Nodus for Zotero — OCR Center. The pure core and the strings run here for real; the
// Zotero wiring (service, window, sidebar, buttons, build) is checked in the source. The
// Python driver is exercised against real PDFs by scripts/ocr-validation/ (it needs the
// engine installed) and inside Zotero by `npm run smoke:zotero -- --ocr-smoke`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(repoRoot, rel), 'utf8');
const core = await import(pathToFileURL(path.join(repoRoot, 'zotero-plugin/content/ocr-core.sys.mjs')).href);
const strings = await import(pathToFileURL(path.join(repoRoot, 'zotero-plugin/content/ocr-strings.sys.mjs')).href);

// A page's features as nodus_ocr.py --analyze reports them.
const page = (f) => ({ vis: 0, inv: 0, tok: 0, wl: 0, img: 0, txt: 0, w: 595, h: 842, rot: 0, ...f });
const scan = () => page({ img: 0.98 });
const digital = () => page({ vis: 2400, tok: 400, wl: 0.92, txt: 0.42 });
const ocrLayer = (wl = 0.9) => page({ img: 0.98, inv: 1800, tok: 300, wl, txt: 0.35 });

test('pages: a page number or a watermark over a scan is not usable text', () => {
  assert.equal(core.classifyPage(scan()), 'none');
  assert.equal(core.classifyPage(page({ img: 0.97, vis: 3, txt: 0.0004 })), 'none', 'a page number');
  assert.equal(core.classifyPage(page({ img: 0.97, vis: 120, txt: 0.012 })), 'none', 'a watermark line or a running head');
  assert.equal(core.classifyPage(page({ img: 0.97, vis: 220, txt: 0.011 })), 'none', 'many characters in one thin band');
  assert.equal(core.classifyPage(page({ img: 0.97, vis: 1600, txt: 0.3 })), 'text', 'real text drawn over a scan');
  assert.equal(core.classifyPage(digital()), 'text');
  assert.equal(core.classifyPage(page({ vis: 25 })), 'text', 'a short vector page (a title) is text');
  assert.equal(core.classifyPage(page({ img: 0.3 })), 'none', 'a picture page without text may hold text');
  assert.equal(core.classifyPage(page({})), 'blank');
});

test('pages: an existing OCR layer, and one that does not read like text', () => {
  assert.equal(core.classifyPage(ocrLayer(0.9)), 'ocr');
  assert.equal(core.classifyPage(ocrLayer(0.3)), 'suspect');
  assert.equal(core.classifyPage(page({ img: 0.98, inv: 60, tok: 10, wl: 0.1 })), 'ocr', 'too few tokens to judge');
});

test('estimation: a missing character count is unknown, never a scan', () => {
  assert.equal(core.estimateState({ indexedPages: 26, totalPages: 26, indexedChars: null }), 'unknown', 'Zotero 10 leaves indexedChars empty for most text PDFs');
  assert.equal(core.estimateState({ indexedPages: 26, totalPages: 26, indexedChars: 0 }), 'unknown', 'zero is not proof of a scan either');
  assert.equal(core.estimateState({ indexedPages: 10, totalPages: 10, indexedChars: 6000 }), 'text');
  assert.equal(core.estimateState({ indexedPages: 10, totalPages: 10, indexedChars: 60 }), 'scanned');
  assert.equal(core.estimateState({ indexedPages: 10, totalPages: 10, indexedChars: null }, 0), 'scanned', 'the old word table can still say it');
});

test('documents: states from the pages, and their counts', () => {
  const summarize = (pages, extra) => core.summarizeAnalysis({ ok: true, pages, ...extra });
  assert.equal(summarize([scan(), scan(), page({})]).state, 'scanned', 'blank pages do not make it partial');
  assert.equal(summarize([digital(), digital()]).state, 'text');
  assert.equal(summarize([ocrLayer(), ocrLayer()]).state, 'ocr');
  assert.equal(summarize([ocrLayer(0.2), ocrLayer(0.2), ocrLayer()]).state, 'suspect');
  assert.ok(!core.needsOcr(summarize([ocrLayer(0.2), ocrLayer(0.2), ocrLayer()])), 'a doubtful layer is still text: no offer, "redo" replaces it');
  assert.equal(core.selectPages(summarize([ocrLayer(0.2), ocrLayer()]), { scope: 'missing' }).error, 'nothing-to-do');
  const partial = summarize([digital(), scan(), digital(), scan()]);
  assert.equal(partial.state, 'partial');
  assert.deepEqual(partial.needs, [2, 4]);
  assert.equal(partial.usable, 2);
  assert.equal(partial.pages, 4);
  assert.equal(core.summarizeAnalysis({ ok: false, code: 'PDF_ENCRYPTED' }).state, 'inaccessible');
  const covered = summarize([scan(), ...Array(9).fill(0).map(digital)]);
  assert.equal(covered.state, 'text', 'a cover picture does not make a digital document partial');
  assert.deepEqual(covered.needs, [1], 'but the page stays available to OCR of missing pages');
  assert.equal(covered.pictures, 1);
  assert.equal(summarize([scan(), scan(), ...Array(8).fill(0).map(digital)]).state, 'partial');
  assert.equal(summarize([scan(), digital(), digital()]).state, 'partial', 'short documents are not judged that way');
  assert.equal(core.summarizeAnalysis(null).state, 'unknown');
  assert.ok(core.needsOcr(partial));
  assert.ok(!core.needsOcr(summarize([digital()])));
  const s = summarize([digital()], { signed: true, outline: 12, links: 3, pageLabels: true });
  assert.ok(s.signed && s.pageLabels);
  assert.equal(s.outline, 12);
});

test('scope: only pages without text by default; redo only where text exists', () => {
  const s = core.summarizeAnalysis({ ok: true, pages: [digital(), scan(), page({}), scan(), ocrLayer(0.2)] });
  const missing = core.selectPages(s, { scope: 'missing' });
  assert.deepEqual(missing.pages, [2, 4]);
  assert.equal(missing.mode, 'default', 'pages without any text: OCRmyPDF default mode');
  assert.equal(missing.spec, '2,4');
  const all = core.selectPages(s, { scope: 'all' });
  assert.deepEqual(all.pages, [1, 2, 4, 5], 'blank pages are skipped');
  assert.equal(all.mode, 'redo', 'text present: redo keeps it and never rasterises (no force)');
  assert.deepEqual(core.selectPages(s, { scope: 'redo' }).pages, [2, 4, 5]);
  assert.deepEqual(core.selectPages(s, { scope: 'current', current: 4 }).pages, [4]);
  assert.equal(core.selectPages(s, { scope: 'current', current: 9 }).error, 'no-current');
  assert.deepEqual(core.selectPages(s, { scope: 'range', range: '2-4' }).pages, [2, 3, 4]);
  assert.equal(core.selectPages(s, { scope: 'range', range: '3-9' }).error, 'range-out-of-range');
  assert.deepEqual(core.selectPages(s, { scope: 'sections', sections: [{ start: 1, end: 2 }] }).pages, [2, 3], 'outline pages are 0-based');
  const text = core.summarizeAnalysis({ ok: true, pages: [digital()] });
  assert.equal(core.selectPages(text, { scope: 'missing' }).error, 'nothing-to-do');
  assert.equal(core.selectPages({ pages: 0 }, {}).error, 'not-analyzed');
  for (const mode of ['default', 'redo']) assert.ok(['default', 'redo'].includes(mode));
  assert.ok(!JSON.stringify(core.selectPages(s, { scope: 'all' })).includes('force'));
});

test('settings: defaults keep originals intact and are local-first', () => {
  const s = core.normalizeSettings({});
  assert.equal(s.engine, 'tesseract-fast');
  assert.equal(s.scope, 'missing');
  assert.equal(s.destination, 'attach');
  assert.equal(s.profile, 'balanced');
  for (const visual of ['rotate', 'deskew', 'denoise', 'optimize']) assert.equal(s[visual], false, visual + ' off by default');
  assert.equal(s.createNote, false);
  assert.deepEqual(core.normalizeSettings({ languages: ['spa', 'osd', 'spa', 'bad code', 'eng'] }).languages, ['spa', 'eng']);
  assert.equal(core.normalizeSettings({ engine: 'nope' }).engine, 'tesseract-fast');
  assert.equal(core.normalizeSettings({ dpi: 123 }).dpi, 0);
  assert.equal(core.normalizeSettings({ scope: 'current' }).scope, 'missing', 'per-run scopes are never the default');
});

test('concurrency: one budget for the whole queue, sized by cores and memory', () => {
  const small = { memory: 4e9, available: 0, cores: 4, arch: 'x64' };
  const big = { memory: 16e9, available: 0, cores: 8, arch: 'arm64' };
  // macOS reports little memory as free (the rest is cache it gives back): a 16 GB Mac with
  // 300 MB "free" must still get a real budget.
  const mac = core.recommend({ memory: 16e9, available: 3e8, cores: 8 }, 'balanced', 'tesseract-fast', {});
  assert.equal(mac.workers, 6);
  assert.ok(core.memoryRoom({ memory: 16e9, available: 3e8 }) >= 16e9 / 6);
  assert.equal(core.memoryRoom({ memory: 16e9, available: 50 }), 16e9 / 3, 'an implausible free figure is ignored');
  const low = core.recommend(big, 'low', 'tesseract-fast', {});
  assert.equal(low.workers, 1);
  assert.equal(low.documents, 1);
  const balanced4 = core.recommend(small, 'balanced', 'tesseract-fast', {});
  assert.ok(balanced4.workers <= 3, 'one core is left to Zotero');
  assert.ok(balanced4.estimatedRam <= small.memory / 2);
  const balanced16 = core.recommend(big, 'balanced', 'tesseract-fast', {});
  assert.ok(balanced16.workers <= 6);
  assert.ok(balanced16.documents * balanced16.perDocument <= balanced16.workers, 'documents × workers never exceed the budget');
  const rapid = core.recommend(small, 'balanced', 'rapidocr-medium', {});
  assert.equal(rapid.workers, 1, 'heavy models get fewer workers on 4 GB');
  const custom = core.recommend(small, 'custom', 'tesseract-fast', { workers: 12, documents: 3 });
  assert.ok(custom.unsafe);
  assert.ok(custom.documents * custom.perDocument <= custom.workers);
  assert.equal(core.profileEngine('low', 'rapidocr-small', ['rapidocr-small']), 'tesseract-fast');
  assert.equal(core.profileEngine('accurate', 'tesseract-fast', ['tesseract-fast', 'tesseract-best']), 'tesseract-best');
  assert.equal(core.profileEngine('accurate', 'tesseract-fast', ['tesseract-fast']), 'tesseract-fast');
});

test('concurrency: big pages get fewer workers, A4 keeps the budget', () => {
  const a4 = { w: 595, h: 842 }, slide = { w: 1440, h: 810 }, poster = { w: 2384, h: 3370 };
  const hw8 = { memory: 8e9, available: 0, cores: 8 };
  assert.deepEqual(core.workersForPages(3, [a4, a4], [1, 2], 'tesseract-fast', hw8, 1), { workers: 3, ratio: 1, limited: false });
  const s = core.workersForPages(3, [a4, slide], [2], 'tesseract-fast', hw8, 2);
  assert.ok(s.ratio > 2 && s.workers <= 3 && s.workers >= 1);
  assert.equal(core.workersForPages(3, [a4, slide], [1], 'tesseract-fast', hw8, 2).limited, false, 'only the chosen pages count');
  const p = core.workersForPages(4, [poster], [1], 'tesseract-fast', { memory: 4e9, available: 0 }, 1);
  assert.equal(p.workers, 1);
  assert.ok(p.limited);
  assert.equal(core.workersForPages(2, [poster], [1], 'tesseract-fast', { memory: 64e9, available: 0 }, 1).workers, 2, 'never more than the budget');
});

test('progress: from OCRmyPDF stages; no time left until it was measured', () => {
  let p = core.applyProgress(null, { type: 'stage', stage: 'Scanning contents', total: 10 }, 1000);
  assert.equal(p.phase, 'preparing');
  p = core.applyProgress(p, { type: 'stage', stage: 'OCR', total: 10 }, 2000);
  assert.equal(p.phase, 'recognising');
  assert.equal(core.remainingSeconds(p, 2500), null);
  p = core.applyProgress(p, { type: 'stage-progress', stage: 'OCR', done: 4, total: 10 }, 10000);
  assert.equal(p.done, 4);
  assert.equal(core.remainingSeconds(p, 10000), 12, '4 pages in 8 s → 6 pages in 12 s');
  const before = p.overall;
  p = core.applyProgress(p, { type: 'stage', stage: 'Grafting hOCR to PDF' }, 11000);
  assert.equal(p.phase, 'assembling');
  assert.ok(p.overall >= before, 'the bar never goes back');
  let rates = core.learnRate({}, { engine: 'tesseract-fast', workers: 4, pages: 10, seconds: 8 });
  assert.equal(core.queueEstimate(rates, { engine: 'tesseract-fast', workers: 4, pages: 20 }).seconds, 16);
  assert.equal(core.queueEstimate(rates, { engine: 'tesseract-best', workers: 4, pages: 20 }), null, 'no measurement, no estimate');
  rates = core.learnRate(rates, { engine: 'tesseract-fast', workers: 4, pages: 0, seconds: 3 });
  assert.equal(rates['tesseract-fast@4'].n, 1, 'an empty sample is ignored');
});

test('queue: priorities, recovery after a restart, duplicates', () => {
  const jobs = [
    { id: 'a', status: 'done' }, { id: 'b', status: 'queued' }, { id: 'c', status: 'queued', priority: 'high' },
    { id: 'd', status: 'running' }, { id: 'e', status: 'queued' },
  ];
  assert.deepEqual(core.runnable(jobs, 2).map((j) => j.id), ['c'], 'one slot left, high priority first');
  assert.deepEqual(core.runnable(jobs, 3).map((j) => j.id), ['c', 'b']);
  const recovered = core.recoverJobs(jobs);
  assert.equal(recovered[0].id, 'd');
  assert.equal(recovered[0].status, 'queued');
  assert.ok(recovered[0].recovered);
  assert.equal(core.activeCount(jobs), 4);
  const dup = core.findPendingDuplicate([{ id: 'x', status: 'queued', libraryID: 1, attachmentKey: 'K' }], { libraryID: 1, attachmentKey: 'K' });
  assert.equal(dup.id, 'x');
  assert.equal(core.findPendingDuplicate([{ id: 'x', status: 'done', libraryID: 1, attachmentKey: 'K' }], { libraryID: 1, attachmentKey: 'K' }), null);
});

test('names, notes and the safety of replacing an original', () => {
  assert.equal(core.resultFileName('Spanish Journey.pdf'), 'Spanish Journey [OCR].pdf');
  assert.equal(core.resultFileName('Spanish Journey [OCR].pdf'), 'Spanish Journey [OCR].pdf', 'never doubled');
  assert.equal(core.resultFileName('a/b:c*?.pdf'), 'a b c [OCR].pdf');
  assert.equal(core.resultFileName('Año 1898 — Cádiz.pdf', 'md'), 'Año 1898 — Cádiz [OCR].md', 'accents stay');
  assert.equal(core.resultFileName('CON.pdf'), '_CON [OCR].pdf');
  assert.equal(core.attachmentTitle('PDF'), 'PDF [OCR]');
  const html = core.noteHtml('T <x>', [{ label: 'iv', text: 'one\n\ntwo <b>' }, { label: '2', text: '' }], 'Page');
  assert.ok(html.includes('<h2>Page iv</h2><p>one</p><p>two &lt;b&gt;</p>'));
  assert.ok(!html.includes('Page 2'), 'empty pages are left out');
  const ok = { ok: true, issues: [] };
  assert.deepEqual(core.replaceBlockers({ verify: ok, options: {}, annotations: 5 }), []);
  assert.deepEqual(core.replaceBlockers({ verify: { ok: false, issues: ['PAGE_GEOMETRY'] }, options: {}, annotations: 0 }), ['PAGE_GEOMETRY']);
  assert.deepEqual(core.replaceBlockers({ verify: ok, options: { deskew: true }, annotations: 2 }), ['VISUAL_CHANGE_WITH_ANNOTATIONS']);
  assert.deepEqual(core.replaceBlockers({ verify: ok, options: { deskew: true }, annotations: 0 }), []);
  assert.deepEqual(core.replaceBlockers({ verify: null, options: {}, annotations: 0 }), ['UNVERIFIED']);
});

test('languages: Tesseract codes, metadata first, RapidOCR limits', () => {
  assert.equal(core.tesseractLanguage('es'), 'spa');
  assert.equal(core.tesseractLanguage('English'), 'eng');
  assert.equal(core.tesseractLanguage('fr-FR'), 'fra');
  assert.deepEqual(core.chooseLanguages({ itemLanguage: 'Spanish', fallback: ['eng'] }), { languages: ['spa'], source: 'metadata' });
  assert.equal(core.chooseLanguages({ itemLanguage: '', sample: '', fallback: ['deu'] }).source, 'default');
  assert.ok(core.engineReads('tesseract-fast', ['spa', 'lat']));
  assert.ok(core.engineReads('rapidocr-small', ['eng', 'chi_sim']));
  assert.ok(!core.engineReads('rapidocr-small', ['grc']));
  for (const l of core.OCR_LANGUAGES) assert.ok(l.en && l.es && /^[a-z_]{3,10}$/.test(l.code), l.code);
  assert.equal(core.languageName('afr', 'en'), 'Afrikaans', 'other Tesseract languages get their ISO name');
  assert.equal(core.languageName('osd', 'en'), 'osd', 'non-language data keeps its code');
});

test('strings: English and Spanish have the same keys and the same placeholders', () => {
  const { en, es } = strings.OCR_STRINGS;
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const key of Object.keys(en)) assert.equal(vars(es[key]), vars(en[key]), key);
  const t = strings.ocrStrings('es');
  assert.equal(t('tab.queue'), 'Cola');
  assert.equal(t('menu.ocr'), 'Realizar OCR…');
  assert.equal(strings.errorText(t, new Error('OCR_PDF_ENCRYPTED: detail')), es['err.OCR_PDF_ENCRYPTED']);
  assert.equal(strings.errorText(t, 'OCR_SOMETHING_NEW'), t('err.generic', { code: 'OCR_SOMETHING_NEW' }));
});

test('strings: every key the window, the sidebar and the service use exists', () => {
  const { en } = strings.OCR_STRINGS;
  const sources = ['ocr-center.js', 'ocr-sidebar.js', 'ocr-service.sys.mjs'].map((f) => read('zotero-plugin/content/' + f));
  const used = new Set();
  for (const src of sources) for (const m of src.matchAll(/\bt\(\s*"([a-zA-Z][\w.-]*)"\s*(\+)?/g)) if (!m[2]) used.add(m[1]); // "x." + y is built below
  for (const key of used) assert.ok(key in en, 'missing string ' + key);
  // Keys built from values.
  const dynamic = [
    ...[...core.DOC_STATES, 'missing'].map((s) => 'state.' + s),
    ...core.DOC_STATES.map((s) => 'state.' + s + '.d'),
    ...core.LIBRARY_FILTERS.map((f) => 'f.' + f),
    ...core.PROFILES.flatMap((p) => ['profile.' + p, 'profile.' + p + '.d']),
    ...core.SCOPES.map((s) => 'scope.' + s),
    ...['missing', 'all', 'redo'].map((s) => 'scope.' + s + '.d'),
    ...core.DESTINATIONS.flatMap((d) => ['dest.' + d, 'dest.' + d + '.d']),
    ...core.ENGINE_IDS.flatMap((id) => ['engine.' + id, 'engine.' + id + '.d']),
    ...core.DPI_CHOICES.map((d) => 'dpi.' + d),
    ...core.TEXT_FORMATS.map((f) => 'fmt.' + f),
    ...['queued', 'running', 'done', 'failed', 'cancelled'].map((s) => 'st.' + s),
    ...['waiting', 'preparing', 'recognising', 'assembling', 'checking', 'verifying', 'saving', 'done'].map((p) => 'ph.' + p),
    ...['checking', 'python', 'environment', 'dependencies', 'verifying', 'languages', 'models', 'ready'].map((p) => 's.phase.' + p),
    ...['platform', 'os-version'].map((r) => 's.reason.' + r),
    ...['metadata', 'default'].map((s) => 'lsrc.' + s),
  ];
  for (const key of dynamic) assert.ok(key in en, 'missing string ' + key);
  // Every error code the service throws has a sentence.
  const service = read('zotero-plugin/content/ocr-service.sys.mjs');
  for (const m of service.matchAll(/Error\("(OCR_[A-Z_]+)"/g)) assert.ok('err.' + m[1] in en, 'missing error text ' + m[1]);
  // Every code the driver reports, as the service prefixes it.
  const driver = read('runtime/ocr/nodus_ocr.py');
  for (const m of driver.matchAll(/fail\("([A-Z_]+)"/g)) assert.ok('err.OCR_' + m[1] in en || m[1] === 'ENGINE_UNKNOWN' || m[1].endsWith('_'), 'missing driver error text ' + m[1]);
});

test('wiring: service, window, sidebar section, menus, button and build', () => {
  const service = read('zotero-plugin/content/ocr-service.sys.mjs');
  // Safety: no shell, scrubbed environment, hashes, the original never written by the engine.
  assert.ok(!/sh\s+-c|cmd\.exe|\/bin\/sh/.test(service), 'no shell');
  assert.ok(service.includes('--require-hashes') && service.includes('--only-binary=:all:') && service.includes('--no-deps'));
  assert.ok(service.includes('scrubbedEnv') && service.includes('PYTHONNOUSERSITE'));
  assert.ok(/IOUtils\.copy\(path, input\)/.test(service), 'the engine reads a private copy');
  assert.ok(service.includes('OCR_SOURCE_CHANGED'), 'the original is re-hashed after the run');
  assert.ok(service.includes('OCR_BACKUP_FAILED') && service.includes('replaceBlockers'), 'replace only after a verified backup and checks');
  assert.ok(service.includes('Zotero.FullText.indexItems'), 'indexing through Zotero\'s API');
  assert.match(service, /if \(stopping\) \{[^}]*queued again/, 'a job interrupted by quitting is not marked cancelled');
  assert.ok(service.includes('hardwareConcurrency') && service.includes('processInfo'), 'CPU count does not rely on the synchronous cpucount alone');
  assert.ok(!/DB\.query(Async)?\(\s*"(INSERT|UPDATE|DELETE)/i.test(service), 'the database is never written directly');
  assert.ok(service.includes('main/library/item') && service.includes('main/library/collection') && service.includes('main/menubar/tools'));
  const html = read('zotero-plugin/content/sidebar.html');
  assert.ok(html.includes('data-tab="ocr"') && html.includes('id="nd-panel-ocr"') && html.includes('ocr-sidebar.js'));
  assert.ok(html.includes('data-ico="scan-text"'));
  const store = read('zotero-plugin/content/store.js');
  assert.match(store, /MOVABLE_TABS = \[[^\]]*"ocr"/);
  const sidebar = read('zotero-plugin/content/sidebar.js');
  assert.ok(sidebar.includes('ocr: "scan-text"') && sidebar.includes('renderOcrTab') && sidebar.includes('syncOcrOffersSoon'));
  assert.match(read('zotero-plugin/content/ocr-sidebar.js'), /!s\.approximate && core\.needsOcr\(s\)/, 'an estimate never opens the OCR offer');
  assert.match(service, /core\.estimateState\(r, words \? words\.get\(r\.itemID\) : undefined\)/, 'the fast estimate is the shared, honest one');
  assert.ok(sidebar.includes('"tab.ocr": "OCR"'));
  assert.ok(read('zotero-plugin/content/icons.js').includes('"scan-text"'));
  const boot = read('zotero-plugin/bootstrap.js');
  assert.ok(boot.includes('ocr-service.sys.mjs') && boot.includes('Nodus.ocr?.shutdown()') && boot.includes('OCR_BTN_CLASS'));
  const build = read('scripts/build-zotero-xpi.mjs');
  for (const f of ['nodus_ocr.py', 'nodus_ocr_plugin.py', 'requirements-ocr.lock', 'requirements-rapidocr.lock', 'models.json']) assert.ok(build.includes(f), f);
  for (const f of ['ocr-center.html', 'ocr-center.js', 'ocr-sidebar.js', 'ocr-service.sys.mjs']) assert.ok(build.includes(f), f);
});

test('runtime: every pinned wheel and model carries a SHA-256', () => {
  for (const lock of ['requirements-ocr.lock', 'requirements-rapidocr.lock']) {
    const text = read('runtime/ocr/' + lock);
    const reqs = text.split(/\n(?=[a-z0-9])/i).filter((b) => /==/.test(b));
    assert.ok(reqs.length > 5, lock);
    for (const r of reqs) assert.match(r, /--hash=sha256:[0-9a-f]{64}/, r.split('\n')[0]);
  }
  const models = JSON.parse(read('runtime/ocr/models.json'));
  for (const variant of ['fast', 'best']) {
    const repo = models.tessdata[variant];
    assert.match(repo.commit, /^[0-9a-f]{40}$/);
    assert.ok(Object.keys(repo.files).length > 100);
    for (const [code, f] of Object.entries(repo.files)) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/, variant + '/' + code);
      assert.ok(f.size > 0);
    }
    for (const code of ['eng', 'spa', 'fra', 'deu', 'lat']) assert.ok(repo.files[code], variant + ' has ' + code);
  }
  assert.ok(models.tessdata.fast.files.osd, 'orientation data');
  for (const [name, f] of Object.entries(models.rapidocr.files)) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/, name);
    assert.ok(['tiny', 'small', 'medium'].includes(f.size_of));
  }
  assert.match(models.rapidocr.base, /^https:\/\/www\.modelscope\.cn\/models\/RapidAI\/RapidOCR\/resolve\/v[\d.]+\//);
});
