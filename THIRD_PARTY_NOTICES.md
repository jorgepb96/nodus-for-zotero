# Nodus for Zotero third-party notices

Nodus for Zotero is free software distributed under the GNU Affero General
Public License v3.0 (`AGPL-3.0-only`). It includes or downloads the components
described below. They keep their own licenses, and their authors don't endorse
Nodus for Zotero.

Every XPI carries this file, `LICENSE` and `SOURCE_CODE.md`. The Notepad bundle
adds `content/runtime/notepad/LICENSES.txt` with the name, version, license and
full license text of every npm package compiled into it. The bundled Harrier
model has its own notice in `content/models/NOTICE.md`.

## Code shared with Nodus Research

The voice catalogues, the Hugging Face sign-in helpers and the editor
components that Notepad reuses come from Nodus Research
(<https://github.com/jorgepb96/nodus>, AGPL-3.0-only, same author). Their
copies live in `vendor/nodus/`, and the narration sidecar in `runtime/ming-tts/`.

## BlockNote editorial editor

Notepad uses the unmodified base packages `@blocknote/core`, `@blocknote/react`
and `@blocknote/ariakit`, each pinned to 0.55.0, by TypeCell and the BlockNote
contributors. Source: <https://github.com/TypeCellOS/BlockNote/tree/v0.55.0>.
These packages are licensed under Mozilla Public License 2.0 (MPL-2.0).
Their complete license is distributed in `content/runtime/notepad/LICENSES.txt`
inside the XPI. The editor schema, user interface, storage adapters, AI and voice integration are Nodus source files.
No BlockNote XL packages are used. Upstream licensing details:
<https://github.com/TypeCellOS/BlockNote/blob/v0.55.0/LICENSE.txt>.


## Transformers.js — Apache License 2.0

The local embedding worker bundles Transformers.js 4.3.1 to run the bundled
Harrier model. Transformers.js is copyright Hugging Face and contributors and
is licensed under the Apache License 2.0.

## ONNX Runtime Web — MIT

The XPI ships the ONNX Runtime Web WebAssembly files that Transformers.js
loads. Copyright Microsoft Corporation. ONNX Runtime is licensed under MIT.

## Poster prompt patterns (Nodus for Zotero) — CC BY 4.0 and MIT

The Posters feature (`zotero-plugin/content/posters.js`)
writes its prompts with patterns adapted from three openly licensed prompt
libraries. No prompt is copied whole; the wording, structure and combinations
are Nodus's own, changed from the originals. The authors do not endorse Nodus.

- **Yila-AI, awesome-scientific-figure-prompts** — CC BY 4.0
  (<https://creativecommons.org/licenses/by/4.0/>). Source:
  <https://github.com/Yila-AI/awesome-scientific-figure-prompts>. Adapted: naming
  one visual technique and numbering its regions in reading order; closing a
  prompt with the list of labels, each written once and spelled exactly as
  given; colours with one fixed meaning; explicit negative constraints.
- **YouMind OpenLab, ai-image-prompts-skill** — MIT License, Copyright (c) 2026
  YouMind-OpenLab. Source: <https://github.com/YouMind-OpenLab/ai-image-prompts-skill>.
  Adapted: inferring a subject's visual "DNA" (period, places, visual culture,
  palette, textures, symbols) before choosing an art direction.
- **YouMind OpenLab, awesome-nano-banana-pro-prompts** — CC BY 4.0, Copyright
  (c) 2025 YouMind OpenLab. Source:
  <https://github.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts>. Adapted:
  container concepts and art directions such as the museum installation, the
  archival dossier, the evidence board, the patent or encyclopedia plate, the
  study-notes page and the illustrated atlas.

The MIT License of ai-image-prompts-skill: Permission is hereby granted, free of
charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify,
merge, publish, distribute, sublicense, and/or sell copies of the Software, and
to permit persons to whom the Software is furnished to do so, subject to the
following conditions: The above copyright notice and this permission notice
shall be included in all copies or substantial portions of the Software. THE
SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.

## Zotero mark

The Zotero “Z” shown in the in-app tutorial is the official symbolic icon from
the Zotero source distribution:
https://github.com/zotero/zotero/blob/main/app/linux/icons/symbolic.svg

Zotero is developed by the Corporation for Digital Scholarship. Zotero and its
logo are trademarks of the Corporation for Digital Scholarship. Nodus is an
independent project and is not affiliated with or endorsed by Zotero.


## Runtimes downloaded on demand

None of these are bundled with the plugin. Each is installed only when the user
turns the feature on, into a private folder that doesn't touch an installed
Python.

**CPython.** The Translation Center and the standalone voices download the
pinned python-build-standalone CPython build listed in
`runtime/zotero-mcp/manifest.json`, checked by SHA-256.
Source: <https://github.com/astral-sh/python-build-standalone>.

**BabelDOC.** The Translation Center installs BabelDOC 0.8.1 by funstory.ai
(AGPL-3.0) only when the user asks for it from its settings; it is not bundled with
the plugin. The plugin downloads the same pinned python-build-standalone CPython as
the managed runtimes above, then installs the unmodified `babeldoc` wheel and its
dependencies from PyPI, each pinned by SHA-256 in
`runtime/babeldoc/requirements-babeldoc.lock` (among them PyMuPDF, AGPL-3.0;
OpenCV, Apache-2.0; and onnxruntime, MIT). BabelDOC then fetches its layout model
and fonts from its official GitHub and Hugging Face repositories, each checked
against the SHA3-256 pinned in the wheel. The license texts travel inside the
installed distributions. The plugin drives BabelDOC from `runtime/babeldoc/nodus_babeldoc.py`
(AGPL-3.0-only), which adjusts its behaviour at run time without changing its files.

- Source: https://github.com/funstory-ai/BabelDOC and https://pypi.org/project/babeldoc/0.8.1/

**OCR Center.** Installed only when the user asks, from Settings of the OCR Center, into
`<Zotero profile>/nodus-zotero-ocr/`; nothing of it is bundled except the driver
(`runtime/ocr/nodus_ocr.py`, `nodus_ocr_plugin.py`, AGPL-3.0-only) and the locks. It uses the
same pinned python-build-standalone CPython as the runtimes above and installs unmodified
wheels from PyPI, each pinned by SHA-256 in `runtime/ocr/requirements-ocr.lock` and
`requirements-rapidocr.lock`. The licence texts travel inside the installed distributions.

- OCRmyPDF 17.15.1 — MPL-2.0. <https://github.com/ocrmypdf/OCRmyPDF>
- tesserocr 2.13.0 — MIT; its wheels carry Tesseract 5.5.4 (Apache-2.0) and Leptonica
  (BSD-2-Clause-style Leptonica licence). <https://github.com/sirfz/tesserocr>,
  <https://github.com/tesseract-ocr/tesseract>, <http://www.leptonica.org/>
- pikepdf 10.18.4 — MPL-2.0; its wheels carry qpdf (Apache-2.0).
- pypdfium2 5.15.2 — BSD-3-Clause and Apache-2.0; its wheels carry PDFium (BSD-3-Clause and
  Apache-2.0, with the licences of PDFium's own dependencies).
- fpdf2 2.9.0 and img2pdf 0.6.3 — LGPL-3.0. Used unmodified as separate, replaceable packages.
- pdfminer.six (MIT), Pillow (MIT-CMU), lxml (BSD-3-Clause), fonttools (MIT), uharfbuzz
  (Apache-2.0; HarfBuzz, MIT), pluggy (MIT), rich (MIT), pygments (BSD-2-Clause),
  markdown-it-py and mdurl (MIT), packaging (Apache-2.0 OR BSD-2-Clause), cryptography
  (Apache-2.0 OR BSD-3-Clause), cffi (MIT-0), pycparser (BSD-3-Clause), pydantic,
  pydantic-core, annotated-types, typing-inspection (MIT), typing-extensions (PSF-2.0), attrs
  (MIT), jsonschema, jsonschema-specifications, referencing, rpds-py (MIT), certifi (MPL-2.0),
  requests (Apache-2.0), urllib3, charset-normalizer (MIT), idna (BSD-3-Clause), tqdm
  (MPL-2.0 AND MIT), colorlog (MIT), numpy (BSD-3-Clause and others listed in its wheel).
- Optional RapidOCR add-on: rapidocr 3.10.0 (Apache-2.0), onnxruntime 1.32.0 (MIT),
  opencv-python-headless 5.1.0.95 (Apache-2.0), shapely (BSD-3-Clause), pyclipper (MIT),
  omegaconf (BSD-3-Clause), PyYAML (MIT), six (MIT), protobuf (BSD-3-Clause), flatbuffers
  (Apache-2.0), colorama on Windows (BSD-3-Clause).

Language data and models, downloaded on demand and checked against the SHA-256 in
`runtime/ocr/models.json`:

- Tesseract `tessdata_fast` and `tessdata_best` — Apache-2.0, from
  <https://github.com/tesseract-ocr/tessdata_fast> and
  <https://github.com/tesseract-ocr/tessdata_best> at pinned commits.
- PaddleOCR PP-OCRv6 detection and recognition models (tiny, small, medium) — Apache-2.0,
  exported to ONNX by RapidAI, from the RapidOCR v3.10.0 release on ModelScope; the small ones
  ship inside the rapidocr wheel.
- PP-LCNet_x1_0_doc_ori document-orientation model — Apache-2.0, from PaddlePaddle on
  Hugging Face.

All of these licences allow use and redistribution alongside AGPL-3.0 software; the plugin
redistributes none of them.

**Voices.** Listen can run its voices without Nodus Research. It installs the
hash-pinned runtime for the chosen engine from `runtime/ming-tts/requirements-*.lock`
and downloads the model only when the user asks:

**Phonon** by Gradium. The `ptts` runtime (gradium-ai/xn-ptts) is
installed from PyPI under MIT OR Apache-2.0 (`runtime/ming-tts/requirements-phonon.lock`). Its
weights are downloaded only when the user asks, never bundled:

- Phonon S 31M (`gradium/phonon-31m-en`): Apache-2.0.
- Phonon 40M Spanish and multilingual (`gradium/phonon-40m-es`, `gradium/phonon-40m-multilingual`):
  **CC BY-NC 4.0, non-commercial**. These repositories are gated on Hugging Face. The plugin downloads
  them only after the user accepts the licence in Settings and supplies their own Hugging Face
  token. CC BY-NC terms are not compatible with redistribution under AGPL-3.0, so the plugin never
  ships or redistributes these weights.
- Voice catalogue (`gradium/phonon-voices`): Apache-2.0. Each voice embedding is downloaded on
  first use.

**Kokoro-82M** by hexgrad. The checkpoint and its voice styles are
Apache-2.0; the 31 English and Spanish voices are shipped in `voices-v1.0.bin` and are not
separate downloads. The plugin downloads the model from the pinned
`thewh1teagle/kokoro-onnx` v1.0 release only when the user asks. The private runtime is
built from `runtime/ming-tts/requirements-kokoro.lock`: `kokoro-onnx` (MIT), ONNX Runtime
(MIT), `phonemizer` (GPL-3.0) and `espeakng-loader`/eSpeak NG (GPL-3.0), installed into a
separate Python environment on the user's machine. Sources:

- https://huggingface.co/hexgrad/Kokoro-82M
- https://github.com/thewh1teagle/kokoro-onnx
- https://github.com/espeak-ng/espeak-ng

**Kyutai Pocket TTS.** Its official `pocket-tts` 4.0.1
implementation (MIT) is installed with CPU PyTorch into a separate private environment
from `runtime/ming-tts/requirements-pocket.lock`. No Pocket runtime packages, weights
or voice states are included in the plugin. The plugin downloads the official six-layer
checkpoints (CC BY 4.0) after the user accepts Kyutai's terms on Hugging Face and provides
their own read token. The multilingual catalogue groups seven language checkpoints;
only one language is resident at a time. There is no MLX Pocket implementation.

The official defaults are Alba (English), Lola (Spanish), Estelle (French), Juergen
(German), Giovanni (Italian), Rafael (Portuguese) and Daan (Dutch). Default voice states
are included in the optional model download; the remaining official voices download on
demand. Voice states preserve the source recordings' licences: CC0 for voice donations,
Voice-Zero and the Common Voice samples; CC BY 4.0 for Alba, VCTK and CML-TTS; CC BY-NC
4.0 for Expresso (Cosette) and EARS (Jean). The catalogue displays each voice's attribution.
Saved user references and derived conditioning states stay on the user's machine.
Sources:

- https://github.com/kyutai-labs/pocket-tts
- https://huggingface.co/kyutai/pocket-tts
- https://huggingface.co/kyutai/tts-voices
- https://huggingface.co/kyutai/pocket-tts-without-voice-cloning
