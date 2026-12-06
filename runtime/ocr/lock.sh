#!/bin/sh
# Regenerate the hash-pinned locks of the OCR Center (Nodus for Zotero) for Python 3.12 on
# macOS 15+ on Apple silicon (tesserocr and pikepdf publish macOS 15 wheels; there are no
# macOS Intel wheels of pikepdf 10.18 or onnxruntime 1.32), Windows x64 and Linux x64 (glibc 2.28). uv resolves; the plugin installs with pip
# (--require-hashes --no-deps --only-binary=:all:). The RapidOCR lock is resolved against the
# base lock, and only the packages the base lock lacks are kept in it.
set -eu
cd "$(dirname "$0")"
uv pip compile requirements-ocr.in --universal --python-version 3.12 --generate-hashes \
  --only-binary :all: --emit-index-url --index-url https://pypi.org/simple -o requirements-ocr.lock
uv pip compile requirements-rapidocr.in --universal --python-version 3.12 --generate-hashes \
  --only-binary :all: --emit-index-url --index-url https://pypi.org/simple \
  -c requirements-ocr.lock -o requirements-rapidocr.full.lock
python3 prune_lock.py requirements-ocr.lock requirements-rapidocr.full.lock requirements-rapidocr.lock
rm -f requirements-rapidocr.full.lock
python3 verify_wheels.py requirements-ocr.lock requirements-rapidocr.lock
