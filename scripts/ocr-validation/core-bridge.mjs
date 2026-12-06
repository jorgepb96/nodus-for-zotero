// SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
// SPDX-License-Identifier: AGPL-3.0-only

// OCR Center validation: runs the plugin's real decision code (zotero-plugin/content/ocr-core.sys.mjs)
// for validate.py, so the benchmark classifies pages, picks pages, languages and concurrency exactly
// as Zotero does. One JSON request on stdin, one JSON answer on stdout.
//   {"op": "plan", "analysis": {...}, "scope": "missing", "itemLanguage": "es", "fallback": ["spa"]}
//   {"op": "recommend", "hardware": {...}, "profile": "balanced", "engine": "tesseract-fast"}
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const core = await import(pathToFileURL(path.join(root, 'zotero-plugin/content/ocr-core.sys.mjs')).href);

let input = '';
for await (const chunk of process.stdin) input += chunk;
const req = JSON.parse(input || '{}');
let out;
if (req.op === 'plan') {
  const summary = core.summarizeAnalysis(req.analysis);
  const selection = core.selectPages(summary, { scope: req.scope || 'missing', range: req.range || '' });
  const languages = core.chooseLanguages({ itemLanguage: req.itemLanguage || '', sample: '', fallback: req.fallback || ['eng'] });
  out = {
    state: summary.state, pages: summary.pages, usable: summary.usable, needs: summary.needs.length,
    pageStates: summary.counts, needsOcr: core.needsOcr(summary), pictures: summary.pictures || 0, selection, languages,
  };
  if (req.perDocument && selection.pages) {
    out.workers = core.workersForPages(req.perDocument, req.analysis.pages, selection.pages, req.engine || 'tesseract-fast', req.hardware || {}, req.documents || 1);
  }
} else if (req.op === 'recommend') {
  out = core.recommend(req.hardware, req.profile || 'balanced', req.engine || 'tesseract-fast', req.custom || {});
} else {
  out = { error: 'unknown op' };
}
process.stdout.write(JSON.stringify(out) + '\n');
