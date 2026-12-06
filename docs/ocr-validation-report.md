# OCR Center — validation report

Validation of the OCR Center on real PDFs from a Zotero library, on 6 December 2026. Every
figure below was measured; nothing was estimated or carried over. Documents are named only as
`doc01`…`doc24`; no document, text or bibliographic data leaves the machine or appears here.

How to repeat it: [`scripts/ocr-validation/README.md`](../scripts/ocr-validation/README.md)
(engine on copies of library PDFs) and `npm run smoke -- --ocr-smoke --ocr-docs <dir>` (the
plugin inside a disposable Zotero profile).

## Machine

Apple M2, 8 cores (4 performance + 4 efficiency), 16 GB, macOS 27.0.1, Zotero 10.0.10.
OCR runtime: Python 3.12.14 (python-build-standalone), OCRmyPDF 17.15.1, Tesseract 5.5.4
(tesserocr 2.13.0), RapidOCR 3.10.0 with ONNX Runtime 1.32.0. The engine-on-copies runs used a
virtual environment with the same pinned packages on Python 3.12.9; the Zotero smoke used the
runtime the plugin installs.

Timings were taken on a working machine, not an idle one: Google Drive was using a full core
during the runs. They are a fair picture of a user's machine, not a benchmark; the same
document at the same settings took 21.5 s in one pass and 33.7 s in another.

## Safety

- The library was only read. 24 PDFs were copied once (SHA-256 of copy = original) and every
  run worked on a private copy of that copy, like the plugin does.
- After all runs the 24 originals and their copies were hashed again: **none changed**.
- The Zotero tests ran in a disposable profile with copies of four of these PDFs.
- No network use except installing the pinned runtime and language data.

## Corpus and detection

62 library PDFs were looked at in a seeded random order (seed 20261206); 24 were kept: 13 that
the detector says need OCR (or have a page that does) and 11 with a full text layer.

| Detected | Docs | What it was |
|---|---|---|
| Scanned | 4 (doc01, doc06, doc10, doc13) | Image-only scans, 8–56 pages |
| Partly scanned | 2 (doc04, doc09) | Text pages plus scanned pages |
| Text, one picture page | 7 (doc02, doc05, doc07, doc08, doc11, doc12, doc14) | A cover or figure page with no text |
| Text | 10 | Nothing to do |
| Doubtful | 1 (doc03) | Tables of numbers with a correct layer; not redone unless asked |

The doubtful document and the picture pages were looked at on rendered pages and the calls
were right; the rest was not checked page by page.

## Integrity (Tesseract Fast, 3 pages at a time, the default)

All 13 documents with something to recognise were processed; 11 were correctly skipped.

- **Valid PDF:** the engine's own verify passed on all 13; qpdf's syntax check found 0 problems.
- **Nothing visible changed:** every page rendered from the original and from the result was
  pixel-identical (max difference 0 at 50 dpi), and every image stream was byte-identical
  (all images kept in all 13 documents). Results are a little smaller than the originals only
  because of structure, never because of recompression.
- **Text that was there stays:** on every page that already had text, the text is unchanged.
- **The new text is where the words are:** every character of the added layer lies inside its
  page and over the page image.
- **Searchable:** pdfium's search found the longest recognised word of every page in 12
  documents, and of 51 of 52 pages in doc10. Pages that gave no text: 4 of 56 in doc10, and the
  single picture page of doc02, doc04 and doc12.
- **Originals and copies unchanged** after every run.

## Accuracy

Reference fragments were transcribed by eye from page images by the assistant that ran the
validation (not checked by the user), seven fragments from four documents. The error counts
the edits between each fragment and the closest stretch of the page's text.

With Tesseract Fast and the language Zotero gives each item:

| Fragment | Characters | CER | WER |
|---|---|---|---|
| doc01 p3 | 184 | 1.1% | 5.6% |
| doc01 p6 | 192 | 0 | 0 |
| doc06 p5 | 286 | 0 | 0 |
| doc06 p10 | 179 | 0.6% | 3.4% |
| doc10 p30 | 306 | 2.6% | 15.4% |
| doc13 p8 | 302 | 0 | 0 |
| doc13 p20 | 317 | 0 | 0 |

doc10 is in Spanish but its Zotero item says French, so it was read with French data. Read
again with Spanish, the same fragment has no error at all (CER 0). The language of the item
matters more than the engine; the window shows the language before starting and lets the user
change it.

## Engines

The four scanned documents (106 pages, Spanish), 3 pages at a time, Spanish for all.
Accuracy is over the seven fragments together (1,766 characters).

| Engine | CER | WER | Time | s/page | Peak memory | Integrity checks |
|---|---|---|---|---|---|---|
| Tesseract Fast (default) | 0.17% | 1.0% | 67 s | 0.63 | 0.49 GB | all passed |
| Tesseract Best | 0.28% | 2.0% | 116 s | 1.09 | 0.53 GB | all passed |
| RapidOCR Tiny | 0.51% | 3.3% | 76 s | 0.72 | 2.0 GB | all passed |
| RapidOCR Small | 0.11% | 0.3% | 254 s | 2.40 | 3.4 GB | all passed |
| RapidOCR Medium | 0.11% | 0.3% | 1,210 s | 11.4 | 4.0 GB | all passed |

"All passed" means: valid PDF, qpdf clean, pages pixel-identical, images byte-identical,
copies unchanged, the longest word of every page with text found by search.

What this supports, within the limits of a small sample:

- Tesseract Fast stays the default: as good as anything else here on clean scans, fastest,
  and the lightest on memory.
- RapidOCR Small is the most accurate option that is still practical (about 4× slower).
  RapidOCR Medium was no more accurate than Small on these pages and was 5× slower than it.
- Tesseract Best was not better than Fast on these scans; it can still help on poor ones,
  which this set did not have.
- RapidOCR uses far more memory per page at a time (about 0.6–1.25 GB); the plugin sizes the
  pages at a time from these measurements. Its estimate for Small was raised from 0.95 to
  1.1 GB after this run.

## Pages at a time, memory, low profile

Measured on the same documents (wall time of the engine process):

| Doc | Pages | 1 at a time | 2 at a time | 3 at a time |
|---|---|---|---|---|
| doc10 | 56 | 52 s | 29 s | 21.5 s |
| doc13 | 27 | 49 s | 27.7 s | 20.3 s |

Peak memory of the engine process: 1.14 GB at 1 page at a time and 1.62 GB at 2 on the
document with the largest pages (doc09), and 1.98 GB at 3 — which is why the plugin now lowers
the pages at a time for large pages (`workersForPages`). Ordinary A4 scans stayed between
0.2 and 0.5 GB at 3. The "low" profile is 1 page at a time and one document at a time; its
cost is the first column.

On this machine the plugin's automatic budget is 6 pages at a time in all, 2 documents at a
time, 3 pages each.

## Inside Zotero (disposable profile, real runtime)

`npm run smoke -- --ocr-smoke` passed in full:

- Install of the runtime: 20 s, every version checked; a cancelled install leaves no files.
- Detection of scanned, partly scanned, text and unreadable files: correct.
- Window in English and Spanish, light and dark theme; sidebar section and the offer in Listen.
- Attach a scanned 8-page PDF: 7 s, verified, indexed by Zotero (state "indexed", found by a
  full-text search), shown in the reader with 596 text items and found by the reader's search.
  Zotero's main thread never stalled for more than 13 ms during the job.
- Cancel: nothing added, temporary files removed.
- Replace with an annotation on the original: annotation kept; restore gave back the original
  byte for byte.
- A damaged PDF: a clear error, nothing written.
- A job interrupted by quitting Zotero was queued again and finished after restart.

## Bugs found by these tests and fixed

- Zotero 10 has no word index table: the quick estimate now uses the indexed character count.
- Zotero 10 reported 1 CPU core through the old API, so jobs ran 1 page at a time: the core
  count now comes from the window's `hardwareConcurrency` or `processInfo`.
- A job interrupted by quitting was marked cancelled instead of being resumed.
- Large pages could use close to 2 GB at 3 pages at a time: pages at a time are now capped by
  page size and free memory.
- Documents with a single picture page were reported as partly scanned: now "text, with N
  picture pages".
- Unknown language codes showed as codes ("afr"): names now come from the system.

## Not covered

- Windows and Linux were not run; only macOS (Apple Silicon).
- Apple Vision was not run (see `docs/ocr-center.md`).
- The accuracy figures rest on seven fragments transcribed by the assistant, not by a person
  who checked them against the paper.
- The full matrix of pages at a time (1/2/3/6) and two documents in parallel was not re-run
  after the final changes; the figures above are from the earlier pass with the same engine.
