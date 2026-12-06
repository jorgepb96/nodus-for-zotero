# OCR Center (Nodus for Zotero)

The OCR Center makes scanned PDFs in the Zotero library searchable. It adds an invisible text
layer to the pages that have none, on this computer, with free and open-source engines.
The pages keep their look: image streams are copied byte for byte, nothing is rasterised and
nothing is recompressed by default. The result can be attached next to the original (the
default), replace it after a verified backup, or be exported as a PDF, a TXT or a Markdown
file.

It has two ways in that share one engine, one queue and one set of preferences:

- **The OCR Center window** (Tools → OCR Center, the toolbar button, or *Run OCR…* on items,
  attachments and collections). Tabs: OCR (library explorer, document table, options), Queue,
  Documents and Settings.
- **The OCR section of the Nodus sidebar** (the text-recognition icon in the tab bar, which can
  be reordered or hidden in Settings → General like the other tabs). It works on the open or
  selected document.

## Files

| File | Role |
| --- | --- |
| `zotero-plugin/content/ocr-service.sys.mjs` | Engine install, page analysis, queue, jobs, delivery to Zotero, the Documents list, menus. Lives for the whole Zotero session. |
| `zotero-plugin/content/ocr-core.sys.mjs` | Pure decisions: page and document states, page selection, languages, profiles and concurrency, progress and estimates, file names. Tested in Node. |
| `zotero-plugin/content/ocr-strings.sys.mjs` | English and Spanish strings; both views follow the Nodus language. |
| `zotero-plugin/content/ocr-center.{html,js,css}`, `ocr-style-loader.js` | The window. It observes the service and asks for actions; closing it stops nothing. |
| `zotero-plugin/content/ocr-sidebar.js` | The sidebar section and the offers shown under the other tools. |
| `runtime/ocr/nodus_ocr.py` | The Python driver: `--self-check`, `--analyze`, `--ocr`, `--verify`, `--text`, `--thumbnail`. JSON lines on stdout. |
| `runtime/ocr/nodus_ocr_plugin.py` | OCRmyPDF plugin: Tesseract through tesserocr with pinned traineddata, the PP-OCRv6 size of RapidOCR, optional light denoising of the image OCR reads, progress as JSON. |
| `runtime/ocr/requirements-*.{in,lock}`, `lock.sh`, `prune_lock.py`, `verify_wheels.py` | Hash-pinned dependencies and the tools that regenerate and check them. |
| `runtime/ocr/models.json` | Pinned language data (tessdata commit + SHA-256 of each file) and RapidOCR models (version + SHA-256). |
| `scripts/test-zotero-ocr.mjs` | Unit and wiring tests (`npm test`). |
| `scripts/ocr-validation/` | The validation on real PDFs (copies only) and its report generator. |
| `scripts/smoke-zotero-xpi.mjs --ocr-smoke` | The live test in a disposable Zotero profile. |

## Engines

| Engine | What it is | Status |
| --- | --- | --- |
| **Tesseract Fast** (default) | Tesseract 5.5.4 (inside the tesserocr 2.13.0 wheel) with `tessdata_fast` | Installed with the base engine. |
| **Tesseract Best** | The same Tesseract with `tessdata_best` (slower, larger models) | Per-language download in Settings. |
| **RapidOCR PP-OCRv6 Tiny / Small / Medium** | RapidOCR 3.10.0 on ONNX Runtime 1.32.0, OCRmyPDF's own RapidOCR engine | Optional add-on; Small ships inside the wheel, Tiny and Medium are downloaded. Reads Latin-script languages and Chinese, Japanese and Korean (the UI says which). |
| Apple Vision | `ocrmypdf-appleocr` | **Not included.** See *Apple Vision* below. |

OCRmyPDF 17.15.1 is the infrastructure for all of them. It runs with `output_type="pdf"`,
the fpdf2 renderer and the pypdfium rasterizer, so neither Ghostscript nor any other system
binary is needed, and no PDF/A conversion happens (it would rewrite the file).

### Platforms

macOS 15 or newer on Apple silicon, Windows x64 and Linux x64. Intel Macs are not supported:
pikepdf and onnxruntime publish no wheels for them in the pinned versions. macOS older than 15
is refused for the same reason (wheel tags). The service reports the reason and the UI shows it
instead of failing during the install.

## Engine install

Nothing is installed until the user asks in Settings (starting OCR without the engine opens
Settings). Everything goes under `<Zotero profile>/nodus-zotero-ocr/`:

1. python-build-standalone 3.12 — the same build and SHA-256 as the other managed runtimes
   (`runtime/zotero-mcp/manifest.json`, copied into the XPI as `runtime/ocr/python.json`). If
   the Translation Center already downloaded the same interpreter, it is reused.
2. A private virtual environment filled with
   `pip install --require-hashes --no-deps --only-binary=:all: -r requirements-ocr.lock`, then
   `pip check` and the driver's `--self-check`.
3. Orientation data (`osd`) and the first languages (the interface language and English),
   each `*.traineddata` downloaded from `raw.githubusercontent.com/tesseract-ocr/tessdata_fast`
   (or `_best`) at the pinned commit and checked against its SHA-256 before it is moved in.

The RapidOCR add-on installs `requirements-rapidocr.lock` into the same environment and its
models from the pinned RapidOCR release on ModelScope (the orientation model from Hugging
Face), each checked by size and SHA-256.

No script from a third party is ever run: only wheels (no source builds) and data files.
Downloads go through Zotero's download manager to a `.part` file; a file that fails its hash is
deleted. Settings shows the size of every part, the disk used, and offers *Verify files*
(re-hashes everything and removes damaged files), *Repair*, *Update* (when the lock changes),
per-language removal and *Uninstall*. Approximate sizes on macOS arm64
(`INSTALL_SIZES`): base download ≈ 125 MB, ≈ 260 MB on disk; RapidOCR ≈ 75 MB more,
≈ 300 MB on disk.

To move to a new OCRmyPDF or Tesseract: edit `requirements-*.in`, run `runtime/ocr/lock.sh`
(it fails if a pinned wheel is missing for a supported platform), run
`python3 runtime/ocr/verify_wheels.py`, update `INSTALL_SIZES`, and run the validation below.

## Text-layer detection

`nodus_ocr.py --analyze` measures every page with pdfium: visible and invisible characters,
tokens and the share that look like words, the share of the page covered by images and by
text, page size and rotation, plus the document's structure (encryption, signatures, XFA,
tags, outline, links, annotations, page labels). It reads the file; it never writes it. The
result is cached in `analysis.json`, keyed by library and attachment key and invalidated when
the file's size or modification time changes.

`ocr-core.sys.mjs` turns those numbers into a page state:

- **text** — usable text: born-digital, or real text drawn over a scan;
- **ocr** — an existing invisible OCR layer;
- **suspect** — an existing OCR layer whose tokens mostly don't look like words;
- **none** — no usable text: a scan, or a page whose only text is a page number, a running
  head or a watermark line (too few characters, or text covering too little of a page that is
  mostly image);
- **blank**.

And a document state: *Scanned*, *Partial*, *Selectable text*, *Existing OCR*, *OCR layer may
be defective* or *Not readable*. Two rules come from the validation on real PDFs:

- A born-digital document with one or two picture pages (a cover, a plate, a back cover) is
  *Selectable text*. Those pages stay listed as without text, and "Only pages without text"
  still recognises them when the user starts OCR, but the tools don't offer OCR for them.
- A doubtful layer (*suspect*) is not offered for OCR either. The heuristic also flags correct
  layers of number tables, so the interface shows it as an estimate and points to *Redo a
  defective OCR layer*, which replaces it.

The states are estimates of the text layer, never a measure of OCR accuracy, and the UI says
so. Before the engine is installed, the window shows approximate states from Zotero's own
full-text index (marked as approximate).

## Processing

| Scope | Pages | OCRmyPDF mode |
| --- | --- | --- |
| Only pages without text (default) | the *none* pages | `default`, or `redo` if any chosen page carries text |
| Every page | all non-blank pages | `redo` |
| Redo a defective OCR layer | *none* and *suspect* pages | `redo` |
| Current page (sidebar), range, Smart Outline sections | as chosen | `default` or `redo` |

`redo` keeps visible text and replaces only an old invisible layer. `force` (which rasterises
vector content) is never used.

Options: language(s) (from the item's Language field when Zotero has one, else the defaults
in Settings; the source is shown), resolution (OCRmyPDF's choice, 200, 300 or 400 dpi),
automatic rotation, deskew, light denoising of the image OCR reads, and optimisation. Rotation,
deskew and optimisation change the page and are off by default; denoising never touches the
page.

### Performance profiles and concurrency

*Low* (one page at a time, Tesseract Fast), *Balanced* (default), *Accurate* (prefers
Tesseract Best when installed) and *Custom* (pages and documents at a time, with a warning
beyond what the computer can take). One budget covers the whole queue: documents at a time ×
pages at a time never exceed it. It leaves one core (two from eight cores on) to Zotero and
the system, and uses at most half of the free memory, never less than a sixth or more than half
of the total (macOS reports little memory as free — the rest is file cache it hands back), or a
third of the total when the free memory is unknown. The number of logical CPUs comes from the
main window's `navigator.hardwareConcurrency` (or `Services.sysinfo.processInfo`): Zotero 10's
synchronous `cpucount` answered 1 on an 8-core Mac, which left one page at a time.

Big pages take more memory per worker: a 1440 × 810 pt slide took 1.1 GB with one Tesseract
Fast worker and 2 GB with three in the validation. Documents whose chosen pages are larger
than 1.5 × A4 get as many workers as their share of the memory budget allows
(`workersForPages`).

The engine runs at `nice 10` on macOS and Linux. Time left is shown only once pages have been
measured, and estimates before a run use only throughput measured on this computer
(pages/second per engine and worker count, kept in the preferences).

### What the engine runs on

The original is never opened for writing. Each job copies it to `jobs/<id>/source.pdf`, hashes
the original, runs the driver with the job as one JSON line on stdin (no shell, arguments as a
list, a scrubbed environment with `OMP_THREAD_LIMIT=1`), then `--verify` compares the result
with the copy: it must open, keep the page count, every page's boxes and rotation, the outline,
page labels, links and other annotations, and carry text on the recognised pages. Before
delivery the original is hashed again; if it changed during the run the job stops
(`OCR_SOURCE_CHANGED`).

Encrypted PDFs are refused. Signed PDFs need an explicit confirmation (the signature becomes
invalid). The job log (`logs/job-<id>.log`) holds the engine, languages, page counts, workers,
times and error codes — never document text.

## Delivery

- **Attach** (default): `Zotero.Attachments.importFromFile` adds `<name> [OCR].pdf` to the
  same item (or as a standalone attachment), titled `<title> [OCR]`.
- **Replace**: only when verification found no issue and, if a visual option was on, the
  document has no annotations. The original is first copied to `<Zotero data>/nodus-ocr/backups`
  and the copy is hashed; then the result is written to a temporary file next to the original
  and moved over it. Zotero's annotations live in its database and are kept. If anything is
  missing, the result is attached instead and the job says why. *Restore the original* in
  Documents puts the backup back, byte for byte.
- **Export PDF**, **TXT / Markdown**: to the chosen folder (default
  `<Zotero data>/nodus-ocr/exports`).
- **Note** (optional): a child note with the recognised text, page by page.

Zotero indexes the result through `Zotero.FullText.indexItems`. Open readers of a replaced file
are reloaded; *Open result* opens it at the page the user was reading.

## Queue

The queue lives in the service and is saved to `queue.json`. Jobs can be prioritised, moved,
cancelled, retried and removed. A job that was running when Zotero quit is queued again first
at the next start (its partial work is discarded). There is no pause: a running OCRmyPDF job
cannot be paused safely, so the UI offers *Cancel* and *Restart* instead. The number of active
jobs appears as a badge on the toolbar button and on the sidebar tab.

## Documents

Every result is listed with its thumbnail, pages, engine, languages, time and destination. The
user can open, preview, export, locate it in Zotero, rename, reveal the file, *forget* the
record (the file stays) or *delete* the result (an attached result goes to Zotero's trash after
a confirmation that names it; a replaced original can't be deleted from here, only restored).

## The other tools

When a sidebar tool that works on one document (Chat, Listen, Outline, Notes, Concepts, Study,
Visuals, Podcasts and the others with a document card) shows a document with pages without
text, a short note under its document card offers *Run OCR and continue*. Nothing starts on its
own. The OCR section opens with the document; when the job ends, the result is opened (attach)
or the reader reloaded (replace), and the user is taken back to the tool they came from. In the
Translation Center, a document that looks scanned has a *Run OCR…* link that opens the OCR
Center on it.

## Privacy

All recognition runs on this computer. The network is used only for the explicit installs
(Python, wheels from PyPI, language data from GitHub, RapidOCR models from ModelScope and
Hugging Face) and for nothing else: no document, image, recognised text or bibliographic data
leaves the computer. Logs carry no document text.

## Apple Vision

`ocrmypdf-appleocr` 0.4.2 (Apple's Vision framework through PyObjC) was considered and is not
included. What was checked is its PyPI metadata, not the engine itself: it runs only on macOS,
it depends on unpinned `pyobjc-core`, `pyobjc-framework-Vision` and `pyobjc-framework-Cocoa`,
and its package declares no licence, so its compatibility with AGPL-3.0 could not be
established from the package. It was not run in the validation. Integrity, reliability and
the same behaviour on every supported platform come first; Apple Vision can be added later as
another optional component without changing the queue or the delivery, once its licence and
a pinned, hash-checked install are settled.

## Testing

- `npm test` runs `scripts/test-zotero-ocr.mjs`: page and document states, page selection,
  profiles and concurrency, progress and estimates, the queue, names and replacement rules,
  English/Spanish parity, every key and error code having a sentence, and the wiring (no shell,
  hashes, private copy, indexing through Zotero, no direct database writes, the build).
- `scripts/ocr-validation/` runs the engine the way the plugin does on copies of real library
  PDFs and writes the report in `docs/ocr-validation-report.md`. See its README.
- `npm run smoke -- --ocr-smoke --ocr-docs <dir>` runs the OCR Center in a disposable Zotero
  profile with copies of real PDFs: the real install, the window in both languages and themes,
  the sidebar section, attach with indexing and reader search, cancel, replace with an
  annotation and restore, a damaged file, and a job resumed after a restart.
