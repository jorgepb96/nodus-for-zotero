# SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
# SPDX-License-Identifier: AGPL-3.0-only
"""Driver of the OCR Center (Nodus for Zotero). See docs/ocr-center.md.

Runs with ``python -I -B nodus_ocr.py <command>`` inside the OCR Center's private environment.
Every answer is one JSON object per line on stdout. Paths always arrive as arguments or in the
JSON job on stdin, never through a shell. Document text never goes to the log.

Commands
  --self-check                      versions of the engine and its parts
  --analyze                         stdin {"files": [{"id", "path"}]}: page features per file
  --ocr                             stdin: the job (see run_ocr)
  --verify                          stdin {"original", "output", "pages"}: what the result kept
  --text                            stdin {"input", "output", "format", "title", "pages"}: TXT/Markdown/JSON
  --thumbnail <pdf> <png> <width> [page]
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import traceback
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))


def emit(event: dict) -> None:
    sys.stdout.write(json.dumps(event, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def fail(code: str, message: str = "") -> None:
    emit({"type": "error", "code": code, "message": message[:600]})


# ───────────────────────────── self-check

def self_check() -> None:
    out = {"type": "self-check", "ok": False, "python": sys.version.split()[0]}
    try:
        import ocrmypdf, pikepdf, pypdfium2, tesserocr, fpdf  # noqa: F401
        out.update(
            ocrmypdf=ocrmypdf.__version__, pikepdf=pikepdf.__version__,
            pypdfium2=pypdfium2.version.PYPDFIUM_INFO.__str__() if hasattr(pypdfium2, "version") else "",
            tesserocr=getattr(tesserocr, "__version__", ""),
            tesseract=tesserocr.tesseract_version().splitlines()[0].split()[-1],
            fpdf2=getattr(fpdf, "__version__", ""),
        )
        out["ok"] = True
    except Exception as exc:  # pragma: no cover - reported to the UI
        out["error"] = f"{type(exc).__name__}: {exc}"
    try:
        import importlib.metadata as md
        out["rapidocr"] = md.version("rapidocr")
        out["onnxruntime"] = md.version("onnxruntime")
        import onnxruntime  # noqa: F401
        import rapidocr  # noqa: F401
    except Exception:
        out["rapidocr"] = ""
        out["onnxruntime"] = ""
    emit(out)


# ───────────────────────────── analysis

# A token that looks like a word of a natural language: letters (any script), possibly with
# inner apostrophes or hyphens. Used only to estimate whether an existing text layer reads like
# text or like OCR noise; it is never shown as a measurement of accuracy.
WORD = re.compile(r"^[^\W\d_]{2,}(?:['’\-][^\W\d_]+)*[.,;:!?»”\")\]]*$", re.UNICODE)


def text_quality(text: str) -> tuple[int, float]:
    tokens = [t for t in re.split(r"\s+", text) if t]
    if not tokens:
        return 0, 0.0
    good = 0
    for tok in tokens:
        core = tok.strip("«“\"'([¿¡")
        if WORD.match(core):
            vowels = sum(1 for ch in core.lower() if ch in "aeiouyáéíóúàèìòùâêîôûäëïöüåæøœ")
            letters = sum(1 for ch in core if ch.isalpha())
            # Latin words without vowels ("rnmn") are typical OCR noise; other scripts pass.
            if letters and (vowels or not all("LATIN" in unicodedata.name(ch, "") for ch in core if ch.isalpha())):
                good += 1
    return len(tokens), round(good / len(tokens), 3)


def page_features(pdfium, raw, page) -> dict:
    width, height = page.get_size()
    area = max(1.0, width * height)
    rotation = page.get_rotation()
    textpage = page.get_textpage()
    try:
        count = textpage.count_chars()
        visible = invisible = 0
        for i in range(count):
            code = raw.FPDFText_GetUnicode(textpage, i)
            if code in (32, 9, 10, 13, 160, 0xFFFE, 0xFFFF, 0):
                continue
            obj = raw.FPDFText_GetTextObject(textpage, i)
            mode = raw.FPDFTextObj_GetTextRenderMode(obj) if obj else 0
            if mode in (3, 7):
                invisible += 1
            else:
                visible += 1
        text_area = 0.0
        if count:
            n = raw.FPDFText_CountRects(textpage, 0, -1)
            import ctypes
            l, t, r, b = (ctypes.c_double() for _ in range(4))
            for i in range(min(n, 20000)):
                if raw.FPDFText_GetRect(textpage, i, l, t, r, b):
                    text_area += max(0.0, r.value - l.value) * max(0.0, t.value - b.value)
        text = textpage.get_text_range() if count else ""
    finally:
        textpage.close()
    tokens, wordlike = text_quality(text)
    image_area = 0.0
    images = 0
    for obj in page.get_objects(filter=(raw.FPDF_PAGEOBJ_IMAGE,), max_depth=4):
        images += 1
        try:
            left, bottom, right, top = obj.get_bounds()
        except Exception:
            continue
        image_area += max(0.0, min(right, width) - max(left, 0.0)) * max(0.0, min(top, height) - max(bottom, 0.0))
    return {
        "w": round(width, 2), "h": round(height, 2), "rot": rotation,
        "vis": visible, "inv": invisible, "tok": tokens, "wl": wordlike,
        "img": round(min(1.0, image_area / area), 3), "nimg": images,
        "txt": round(min(1.0, text_area / area), 4),
    }


def pdf_structure(path: str) -> dict:
    """What OCR could disturb or must respect: encryption, signatures, forms, outline, links."""
    import pikepdf
    info = {"encrypted": False, "signed": False, "xfa": False, "tagged": False, "outline": 0, "links": 0,
            "annotations": 0, "pageLabels": False, "producer": "", "creator": ""}
    try:
        pdf = pikepdf.open(path)
    except pikepdf.PasswordError:
        info["encrypted"] = True
        info["needsPassword"] = True
        return info
    with pdf:
        info["encrypted"] = bool(pdf.is_encrypted)
        root = pdf.Root
        acro = root.get("/AcroForm")
        if acro is not None:
            info["xfa"] = "/XFA" in acro
            flags = int(acro.get("/SigFlags", 0) or 0)
            signed = bool(flags & 1)
            for field in acro.get("/Fields", []) or []:
                try:
                    if field.get("/FT") == "/Sig" and field.get("/V") is not None:
                        signed = True
                        break
                except Exception:
                    pass
            info["signed"] = signed
        info["tagged"] = bool(root.get("/MarkInfo", {}).get("/Marked", False)) if "/MarkInfo" in root else False
        info["pageLabels"] = "/PageLabels" in root
        try:
            with pdf.open_outline() as outline:
                stack, count = list(outline.root), 0
                while stack and count < 100000:
                    node = stack.pop()
                    count += 1
                    stack.extend(node.children)
                info["outline"] = count
        except Exception:
            pass
        for page in pdf.pages:
            for annot in page.get("/Annots", []) or []:
                try:
                    sub = annot.get("/Subtype")
                except Exception:
                    continue
                if sub == "/Link":
                    info["links"] += 1
                elif sub not in ("/Popup",):
                    info["annotations"] += 1
        docinfo = pdf.docinfo if pdf.trailer.get("/Info") is not None else {}
        info["producer"] = str(docinfo.get("/Producer", ""))[:120] if docinfo else ""
        info["creator"] = str(docinfo.get("/Creator", ""))[:120] if docinfo else ""
    return info


def analyze() -> None:
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    job = json.loads(sys.stdin.readline() or "{}")
    for entry in job.get("files", []):
        fid, path = entry.get("id"), entry.get("path")
        started = time.monotonic()
        try:
            size = os.path.getsize(path)
            result = {"type": "analysis", "id": fid, "ok": True, "bytes": size}
            try:
                structure = pdf_structure(path)
            except Exception as exc:
                emit({"type": "analysis", "id": fid, "ok": False, "code": "PDF_DAMAGED", "message": type(exc).__name__})
                continue
            result.update(structure)
            if structure.get("needsPassword"):
                result.update(ok=False, code="PDF_ENCRYPTED")
                emit(result)
                continue
            doc = pdfium.PdfDocument(path)
            try:
                pages = []
                for index in range(len(doc)):
                    page = doc[index]
                    try:
                        pages.append(page_features(pdfium, raw, page))
                    finally:
                        page.close()
                result["pages"] = pages
                labels = []
                if structure.get("pageLabels"):
                    for index in range(min(len(doc), 5000)):
                        labels.append(doc.get_page_label(index) if hasattr(doc, "get_page_label") else "")
                result["labels"] = labels
            finally:
                doc.close()
            result["seconds"] = round(time.monotonic() - started, 3)
            emit(result)
        except FileNotFoundError:
            emit({"type": "analysis", "id": fid, "ok": False, "code": "SOURCE_MISSING"})
        except Exception as exc:
            msg = str(exc)
            code = "PDF_ENCRYPTED" if "security" in msg.lower() or "password" in msg.lower() else "PDF_DAMAGED"
            emit({"type": "analysis", "id": fid, "ok": False, "code": code, "message": type(exc).__name__ + ": " + msg[:200]})


# ───────────────────────────── OCR

ENGINES = {
    "tesseract-fast": ("nodus-tesseract", None),
    "tesseract-best": ("nodus-tesseract", None),
    "rapidocr-tiny": ("rapidocr", "tiny"),
    "rapidocr-small": ("rapidocr", "small"),
    "rapidocr-medium": ("rapidocr", "medium"),
}


def run_ocr() -> None:
    """The job (one JSON line on stdin):
    input, output, workDir, engine, tessdata, rapidocrModels, languages [..], pages "1-3,7" | null,
    mode default|redo|force, rotate, deskew, denoise, dpi (0 = OCRmyPDF's choice), jobs,
    optimize (0/1), invalidateSignatures, sidecar (path or null).
    """
    job = json.loads(sys.stdin.readline() or "{}")
    engine = job.get("engine", "tesseract-fast")
    if engine not in ENGINES:
        fail("ENGINE_UNKNOWN", engine)
        return
    ocr_engine, size = ENGINES[engine]
    if not os.path.isfile(job.get("input") or ""):
        fail("SOURCE_MISSING")
        return
    os.environ["NODUS_TESSDATA"] = job.get("tessdata") or ""
    os.environ["NODUS_RAPIDOCR_SIZE"] = size or "small"
    os.environ["NODUS_OCR_DENOISE"] = "1" if job.get("denoise") else "0"
    if job.get("workDir"):
        os.environ["TMPDIR"] = os.environ["TEMP"] = os.environ["TMP"] = job["workDir"]
        import tempfile
        tempfile.tempdir = job["workDir"]
    import ocrmypdf
    from ocrmypdf import exceptions as ex
    kwargs = dict(
        language=job.get("languages") or ["eng"],
        output_type="pdf",
        pdf_renderer="fpdf2",
        rasterizer="pypdfium",
        ocr_engine=ocr_engine,
        plugins=[os.path.join(HERE, "nodus_ocr_plugin.py")],
        optimize=1 if job.get("optimize") else 0,
        jobs=max(1, int(job.get("jobs") or 1)),
        use_threads=True,
        progress_bar=True,
        rotate_pages=bool(job.get("rotate")),
        deskew=bool(job.get("deskew")),
        mode=job.get("mode") or "default",
        invalidate_digital_signatures=bool(job.get("invalidateSignatures")),
        tagged_pdf_mode="ignore",
        fast_web_view=999999,  # never linearize: keep the file's own structure
        continue_on_soft_render_error=True,
    )
    if job.get("pages"):
        kwargs["pages"] = job["pages"]
    if job.get("dpi"):
        kwargs["oversample"] = int(job["dpi"])
    if job.get("sidecar"):
        kwargs["sidecar"] = job["sidecar"]
    if ocr_engine == "rapidocr" and job.get("rapidocrModels"):
        kwargs["rapidocr_model_dir"] = job["rapidocrModels"]
    started = time.monotonic()
    emit({"type": "started", "engine": engine})
    try:
        code = ocrmypdf.ocr(job["input"], job["output"], **kwargs)
    except ex.EncryptedPdfError:
        fail("PDF_ENCRYPTED"); return
    except ex.DigitalSignatureError:
        fail("PDF_SIGNED"); return
    except ex.PriorOcrFoundError:
        fail("PRIOR_TEXT"); return
    except ex.TaggedPDFError:
        fail("PDF_TAGGED"); return
    except ex.InputFileError as exc:
        fail("SOURCE_MISSING" if "not found" in str(exc).lower() else "PDF_DAMAGED", str(exc)); return
    except ex.MissingDependencyError as exc:
        fail("ENGINE_INCOMPLETE", str(exc)); return
    except ex.BadArgsError as exc:
        fail("BAD_OPTIONS", str(exc)); return
    except MemoryError:
        fail("OUT_OF_MEMORY"); return
    except Exception as exc:
        fail("OCR_FAILED", f"{type(exc).__name__}: {exc}\n{traceback.format_exc(limit=4)}"); return
    seconds = round(time.monotonic() - started, 2)
    if int(code) != 0:
        fail("OCR_EXIT_" + str(int(code)))
        return
    emit({"type": "done", "output": job["output"], "seconds": seconds})


# ───────────────────────────── verification

def page_boxes(pdf):
    out = []
    for page in pdf.pages:
        def box(name):
            value = page.obj.get(name)
            if value is None:
                inherited = page.obj.get("/Parent")
                while inherited is not None and value is None:
                    value = inherited.get(name)
                    inherited = inherited.get("/Parent")
            return [round(float(v), 2) for v in value] if value is not None else None
        media = box("/MediaBox")
        crop = box("/CropBox") or media
        rotate = int(page.obj.get("/Rotate", 0) or 0) % 360
        out.append((media, crop, rotate))
    return out


def verify() -> None:
    """Compares the result with the original. The result must open, keep the page count, every
    page's boxes and rotation, the outline, the page labels and the links, and carry text on the
    pages that were recognised."""
    import pikepdf
    import pypdfium2 as pdfium
    job = json.loads(sys.stdin.readline() or "{}")
    issues = []
    try:
        orig = pikepdf.open(job["original"])
        out = pikepdf.open(job["output"])
    except Exception as exc:
        emit({"type": "verify", "ok": False, "issues": ["OPEN_FAILED"], "message": type(exc).__name__})
        return
    with orig, out:
        if len(orig.pages) != len(out.pages):
            issues.append("PAGE_COUNT")
        else:
            a, b = page_boxes(orig), page_boxes(out)
            geometry = [i + 1 for i, (x, y) in enumerate(zip(a, b)) if x != y]
            if geometry:
                issues.append("PAGE_GEOMETRY")
        def outline_count(pdf):
            try:
                with pdf.open_outline() as ol:
                    stack, n = list(ol.root), 0
                    while stack:
                        node = stack.pop(); n += 1; stack.extend(node.children)
                    return n
            except Exception:
                return -1
        if outline_count(orig) != outline_count(out):
            issues.append("OUTLINE")
        if ("/PageLabels" in orig.Root) != ("/PageLabels" in out.Root):
            issues.append("PAGE_LABELS")
        def annot_counts(pdf):
            links = other = 0
            for page in pdf.pages:
                for annot in page.get("/Annots", []) or []:
                    try:
                        sub = annot.get("/Subtype")
                    except Exception:
                        continue
                    if sub == "/Link":
                        links += 1
                    elif sub != "/Popup":
                        other += 1
            return links, other
        (la, oa), (lb, ob) = annot_counts(orig), annot_counts(out)
        if la != lb:
            issues.append("LINKS")
        if oa != ob:
            issues.append("ANNOTATIONS")
        result = {"type": "verify", "pages": len(out.pages), "geometry": "PAGE_GEOMETRY" not in issues}
    doc = pdfium.PdfDocument(job["output"])
    try:
        wanted = job.get("pages") or []
        text_pages = 0
        empty = []
        for number in wanted:
            index = int(number) - 1
            if index < 0 or index >= len(doc):
                continue
            page = doc[index]
            tp = page.get_textpage()
            chars = tp.count_chars()
            tp.close(); page.close()
            if chars > 0:
                text_pages += 1
            else:
                empty.append(number)
        result["textPages"] = text_pages
        result["emptyPages"] = empty[:200]
    finally:
        doc.close()
    result["issues"] = issues
    result["ok"] = not issues
    emit(result)


# ───────────────────────────── text export

def export_text() -> None:
    import pypdfium2 as pdfium
    job = json.loads(sys.stdin.readline() or "{}")
    fmt = job.get("format", "txt")
    doc = pdfium.PdfDocument(job["input"])
    pages = []
    try:
        for index in range(len(doc)):
            page = doc[index]
            tp = page.get_textpage()
            text = tp.get_text_range() if tp.count_chars() else ""
            tp.close(); page.close()
            text = text.replace("\r\n", "\n").replace("\r", "\n")
            text = re.sub(r"[ \t]+\n", "\n", text).strip()
            label = ""
            try:
                label = doc.get_page_label(index) if hasattr(doc, "get_page_label") else ""
            except Exception:
                label = ""
            pages.append({"index": index, "label": label or str(index + 1), "text": text})
    finally:
        doc.close()
    title = job.get("title") or ""
    if fmt == "json":
        body = json.dumps({"title": title, "pages": pages}, ensure_ascii=False)
    elif fmt == "md":
        parts = [f"# {title}\n"] if title else []
        for p in pages:
            parts.append(f"\n## {job.get('pageWord', 'Page')} {p['label']}\n\n{p['text']}\n")
        body = "".join(parts)
    else:
        parts = []
        for p in pages:
            parts.append(f"--- {job.get('pageWord', 'Page')} {p['label']} ---\n{p['text']}\n")
        body = "\n".join(parts)
    with open(job["output"], "w", encoding="utf-8") as fh:
        fh.write(body)
    emit({"type": "text", "output": job["output"], "pages": len(pages), "chars": sum(len(p["text"]) for p in pages)})


# ───────────────────────────── thumbnails

def thumbnail(pdf_path: str, png_path: str, width: str, page_index: str = "0") -> None:
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(pdf_path)
    try:
        index = max(0, min(len(doc) - 1, int(page_index or 0)))
        page = doc[index]
        w, _h = page.get_size()
        scale = max(0.05, float(width) / max(1.0, w))
        image = page.render(scale=scale).to_pil()
        image.save(png_path, "PNG", optimize=True)
        emit({"type": "thumbnail", "pages": len(doc), "page": index, "path": png_path})
    finally:
        doc.close()


def main(argv) -> int:
    try:
        if not argv:
            fail("NO_COMMAND"); return 2
        cmd = argv[0]
        if cmd == "--self-check":
            self_check()
        elif cmd == "--analyze":
            analyze()
        elif cmd == "--ocr":
            run_ocr()
        elif cmd == "--verify":
            verify()
        elif cmd == "--text":
            export_text()
        elif cmd == "--thumbnail":
            thumbnail(*argv[1:5])
        else:
            fail("NO_COMMAND", cmd); return 2
        return 0
    except Exception as exc:
        fail("DRIVER_FAILED", f"{type(exc).__name__}: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
