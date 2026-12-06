# OCR Center validation on real PDFs

`validate.py` runs the OCR Center's engine the way the plugin runs it — the same driver
(`runtime/ocr/nodus_ocr.py`), the same decisions (`core-bridge.mjs` calls the plugin's
`ocr-core.sys.mjs`), arguments as a list with no shell, a scrubbed environment, `nice 10`, a
private copy of the document — on **copies** of PDFs from a Zotero library, and measures what a
user gets. The results are in [`docs/ocr-validation-report.md`](../../docs/ocr-validation-report.md).

## Safety

- The library is only read. `select` copies each picked PDF once into the work folder and
  checks that the copy's SHA-256 matches the original's; every later step uses the copy. At the
  end, `originals` re-hashes every original and reports any change.
- The work folder must be outside the repository (the script refuses otherwise). It holds the
  copies, `manifest.json` with the original paths, the results and the reference
  transcriptions. None of it goes into the repository or the report.
- The report names documents only as `doc01`, `doc02`… and holds numbers, never document text.
- No network, except `prepare` downloading pinned language data or models that are not
  already present locally (each checked against `runtime/ocr/models.json`).

## Environment

An interpreter with the pinned packages of `runtime/ocr/requirements-ocr.lock` and
`requirements-rapidocr.lock`, for example:

```bash
uv venv -p 3.12 /path/to/venv && uv pip install -p /path/to/venv/bin/python --require-hashes --only-binary :all: -r runtime/ocr/requirements-ocr.lock
uv pip install -p /path/to/venv/bin/python --require-hashes --only-binary :all: --no-deps -r runtime/ocr/requirements-rapidocr.lock
```

Node.js runs `core-bridge.mjs`.

## Steps

```bash
PY=/path/to/venv/bin/python; W=/path/outside/the/repo
$PY -I scripts/ocr-validation/validate.py prepare --work $W
$PY -I scripts/ocr-validation/validate.py select  --work $W --count 24 --min-ocr 14
$PY -I scripts/ocr-validation/validate.py run     --work $W --tag fast --jobs 3 --keep
$PY -I scripts/ocr-validation/validate.py run     --work $W --tag best --engine tesseract-best --docs doc01,doc06 --keep
$PY -I scripts/ocr-validation/validate.py parallel --work $W --tag par2 --docs doc10,doc13 --jobs 3
$PY -I scripts/ocr-validation/validate.py render  --work $W --id doc01 --page 3 --out crop.png
$PY -I scripts/ocr-validation/validate.py cer     --work $W --tags fast,best
$PY -I scripts/ocr-validation/validate.py originals --work $W
$PY -I scripts/ocr-validation/validate.py report  --work $W --out $W/report-tables.md
```

- `select` walks `~/Zotero/storage` in a seeded random order, samples five pages of each PDF
  with the driver's own feature code, classifies them with the plugin's core, and keeps the
  first documents that need OCR and the first that have text, up to the counts (PDFs over
  `--max-pages` or `--max-mb` are skipped). The Language field of each item comes from a
  read-only copy of `zotero.sqlite`, deleted afterwards.
- `run` analyses each copy, plans the pages and languages like the plugin, runs `--ocr` under
  `/usr/bin/time` (wall time, peak memory and CPU time of the engine process, whose OCR workers
  are threads), then `--verify` and its own checks on the result: qpdf's syntax check, text on
  every recognised page, characters placed inside the page and over its images, the page's
  longest word found by pdfium's search, the page images rendered from the copy and from the
  result and compared pixel by pixel, the image streams compared byte for byte, the text of
  pages that already had text unchanged, and the copy itself unchanged.
- `--jobs` is the per-document budget (pages at a time). The plugin's page-size cap
  (`workersForPages`) applies unless `--fixed-workers` is given.
- `cer` compares reference fragments with the text of the result. A fragment
  (`$W/truth/<doc>-p<page>.json`: `{"id", "page", "text"}`) is transcribed by a person from the
  page image (`render` makes a crop). The error counts the edits between the fragment and the
  closest stretch of the page's text (semi-global alignment), so line breaks and the crop's
  edges don't count, only what the engine read. These are the only accuracy figures the report
  gives.
