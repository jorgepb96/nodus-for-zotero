# SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
# SPDX-License-Identifier: AGPL-3.0-only
"""OCRmyPDF plugin of the OCR Center (Nodus for Zotero).

Loaded by nodus_ocr.py through ``ocrmypdf.ocr(..., plugins=[this file])``. It adds:

- ``--ocr-engine nodus-tesseract``: Tesseract through tesserocr, which carries libtesseract and
  Leptonica inside its wheel, so no system ``tesseract`` binary is needed. One
  ``PyTessBaseAPI`` per worker thread and language set (tesserocr releases the GIL while it
  recognises). The traineddata folder (tessdata_fast or tessdata_best) comes from
  ``NODUS_TESSDATA``.
- The PP-OCRv6 size of OCRmyPDF's own RapidOCR engine (``NODUS_RAPIDOCR_SIZE``: tiny, small or
  medium). OCRmyPDF 17.15 always asks RapidOCR for the small models; the plugin swaps the
  recognition and detection models of the same family, nothing else.
- Light denoising of the image OCR sees (``NODUS_OCR_DENOISE=1``). It never touches the page
  the user sees.
- A progress bar that prints JSON lines on stdout for the Zotero side.
"""
from __future__ import annotations

import json
import math
import os
import sys
import threading
from pathlib import Path

from ocrmypdf import hookimpl
from ocrmypdf.pluginspec import OcrEngine, OrientationConfidence

_local = threading.local()
_emit_lock = threading.Lock()


def emit(event: dict) -> None:
    with _emit_lock:
        sys.stdout.write(json.dumps(event, ensure_ascii=False) + "\n")
        sys.stdout.flush()


# ───────────────────────────── Tesseract through tesserocr

def _tessdata() -> str:
    path = os.environ.get("NODUS_TESSDATA", "")
    if not path or not Path(path).is_dir():
        from ocrmypdf.exceptions import MissingDependencyError
        raise MissingDependencyError("NODUS_TESSDATA does not name a folder of traineddata files")
    return path


def _api(languages, psm=None):
    import tesserocr
    if psm is None:
        psm = tesserocr.PSM.AUTO
    key = ("+".join(languages), int(psm))
    cache = getattr(_local, "apis", None)
    if cache is None:
        cache = _local.apis = {}
    api = cache.get(key)
    if api is None:
        oem = tesserocr.OEM.DEFAULT if languages == ["osd"] else tesserocr.OEM.LSTM_ONLY
        api = tesserocr.PyTessBaseAPI(path=_tessdata(), lang=key[0], psm=psm, oem=oem)
        # Keep word spaces as Tesseract sees them; the default dictionary stays on.
        api.SetVariable("preserve_interword_spaces", "0")
        cache[key] = api
    return api


_HOCR_HEAD = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" '
    '"http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">\n'
    '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">\n<head>\n<title></title>\n'
    '<meta http-equiv="Content-Type" content="text/html;charset=utf-8"/>\n'
    '<meta name="ocr-system" content="tesseract"/>\n'
    '<meta name="ocr-capabilities" content="ocr_page ocr_carea ocr_par ocr_line ocrx_word ocrp_wconf"/>\n'
    '</head>\n<body>\n'
)


class NodusTesseractEngine(OcrEngine):
    """Tesseract (libtesseract via tesserocr) as an OCRmyPDF engine."""

    @staticmethod
    def version() -> str:
        import tesserocr
        first = tesserocr.tesseract_version().splitlines()[0]
        return first.split()[-1]

    @staticmethod
    def creator_tag(options) -> str:
        return f"OCRmyPDF fpdf2 + Tesseract {NodusTesseractEngine.version()} (Nodus OCR Center)"

    def __str__(self) -> str:
        return f"Tesseract {NodusTesseractEngine.version()}"

    @staticmethod
    def languages(options) -> set[str]:
        return {p.stem for p in Path(_tessdata()).glob("*.traineddata") if p.stem != "osd"}

    @staticmethod
    def get_orientation(input_file: Path, options) -> OrientationConfidence:
        import tesserocr
        if not (Path(_tessdata()) / "osd.traineddata").exists():
            return OrientationConfidence(angle=0, confidence=0.0)
        api = _api(["osd"], tesserocr.PSM.OSD_ONLY)
        api.SetImageFile(str(input_file))
        try:
            result = api.DetectOrientationScript()
        except RuntimeError:
            result = None
        finally:
            api.Clear()
        if not result:
            return OrientationConfidence(angle=0, confidence=0.0)
        return OrientationConfidence(angle=int(result["orient_deg"]) % 360, confidence=float(result["orient_conf"]))

    @staticmethod
    def get_deskew(input_file: Path, options) -> float:
        api = _api(list(options.languages))
        api.SetImageFile(str(input_file))
        try:
            it = api.AnalyseLayout()
            if it is None:
                return 0.0
            _orientation, _direction, _order, angle = it.Orientation()
            return -math.degrees(angle)
        finally:
            api.Clear()

    @staticmethod
    def generate_hocr(input_file: Path, output_hocr: Path, output_text: Path, options) -> None:
        api = _api(list(options.languages))
        api.SetImageFile(str(input_file))
        try:
            api.Recognize()
            hocr = api.GetHOCRText(0)
            text = api.GetUTF8Text()
        finally:
            api.Clear()
        Path(output_hocr).write_text(_HOCR_HEAD + hocr + "</body>\n</html>\n", encoding="utf-8")
        Path(output_text).write_text(text, encoding="utf-8")

    @staticmethod
    def generate_pdf(input_file: Path, output_pdf: Path, output_text: Path, options) -> None:
        raise NotImplementedError("The Nodus Tesseract engine renders through fpdf2 (hOCR).")


# ───────────────────────────── RapidOCR model size

def _patch_rapidocr(size: str) -> None:
    """Use the PP-OCRv6 detection and recognition models of the given size."""
    if size not in ("tiny", "medium"):
        return
    from ocrmypdf.rapidocr import engine as rengine
    from ocrmypdf.rapidocr import languages as rlang

    v6 = rlang.RecModel("PP-OCRv6", size, "ch")
    for code, model in list(rlang._LANGUAGE_MODELS.items()):
        if model == rlang._PPOCR_V6:
            rlang._LANGUAGE_MODELS[code] = v6
    rlang._PPOCR_V6 = v6
    original = rengine.EngineConfig.rapidocr_params

    def params(self, rapidocr):
        values = original(self, rapidocr)
        if self.rec.ocr_version == "PP-OCRv6":
            values["Det.ocr_version"] = rapidocr.OCRVersion("PP-OCRv6")
            values["Det.model_type"] = rapidocr.ModelType(size)
        return values

    rengine.EngineConfig.rapidocr_params = params


_patch_rapidocr(os.environ.get("NODUS_RAPIDOCR_SIZE", "small"))


# ───────────────────────────── hooks

@hookimpl
def get_ocr_engine(options):
    if options is not None and getattr(options, "ocr_engine", "") == "nodus-tesseract":
        return NodusTesseractEngine()
    return None


@hookimpl
def filter_ocr_image(page, image):
    """Light, conservative cleaning of the image OCR reads; the visible page is never changed."""
    if os.environ.get("NODUS_OCR_DENOISE") != "1":
        return image
    from PIL import ImageFilter
    if image.mode not in ("L", "RGB"):
        image = image.convert("L")
    return image.filter(ImageFilter.MedianFilter(3))


class JsonProgressBar:
    """OCRmyPDF's progress bar protocol, reported as JSON lines on stdout."""

    def __init__(self, *, desc: str = "", total: float | None = None, unit: str | None = None, disable: bool = False, **kwargs):
        self.desc = str(desc or "")
        self.total = float(total) if total else 0.0
        self.done = 0.0
        self.unit = unit or ""
        self._last = -1.0

    def __enter__(self):
        emit({"type": "stage", "stage": self.desc, "total": self.total, "unit": self.unit})
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is None:
            emit({"type": "stage-done", "stage": self.desc, "total": self.total})
        return False

    def update(self, n=1, *, completed=None):
        if completed is not None:
            self.done = float(completed)
        else:
            self.done += float(n if n is not None else 1)
        if self.total and (self.done - self._last >= max(0.5, self.total / 400) or self.done >= self.total):
            self._last = self.done
            emit({"type": "stage-progress", "stage": self.desc, "done": self.done, "total": self.total})


@hookimpl
def get_progressbar_class():
    return JsonProgressBar
