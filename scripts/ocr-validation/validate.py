# SPDX-FileCopyrightText: 2026 Jorge Pérez Burgueño and Nodus contributors
# SPDX-License-Identifier: AGPL-3.0-only
"""OCR Center validation on real PDFs — on copies only. See scripts/ocr-validation/README.md.

Run it with the interpreter of an environment built from runtime/ocr/requirements-*.lock (the
same pinned OCRmyPDF, tesserocr, RapidOCR and pdfium the plugin installs):

  python -I validate.py prepare  --work W [--tessdata-src DIR] [--models-src DIR]
  python -I validate.py select   --work W [--storage ~/Zotero/storage] [--count 24] [--min-ocr 14]
  python -I validate.py run      --work W --tag T [--engine tesseract-fast] [--jobs 4] [--docs doc01,..]
  python -I validate.py parallel --work W --tag T --docs doc01,doc02 [--jobs 2]
  python -I validate.py render   --work W --id doc03 --page 2 --out crop.png [--tag T] [--bbox x0,y0,x1,y1]
  python -I validate.py cer      --work W --tags T1,T2
  python -I validate.py originals --work W
  python -I validate.py report   --work W --out report.md

Everything it writes stays in the work folder W, which must be outside the repository: the
library copies, their original paths (manifest.json) and the reference transcriptions. The
report names documents only by their anonymous id (doc01, doc02 …) and never holds their text.
The library is only ever read: each picked file is copied once, and `originals` re-hashes every
original at the end to prove none changed. The engine is run like the plugin runs it: the same
driver (runtime/ocr/nodus_ocr.py), arguments as a list (no shell), a scrubbed environment, at
`nice 10`, on a private copy of the document.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import random
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
RUNTIME = REPO / "runtime" / "ocr"
DRIVER = RUNTIME / "nodus_ocr.py"
BRIDGE = REPO / "scripts" / "ocr-validation" / "core-bridge.mjs"
MODELS = json.loads((RUNTIME / "models.json").read_text("utf-8"))
ENGINE_DATA = {"tesseract-fast": "fast", "tesseract-best": "best"}


# ───────────────────────────── helpers

def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(path: Path, default=None):
    try:
        return json.loads(Path(path).read_text("utf-8"))
    except FileNotFoundError:
        return default


def save_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
    os.replace(tmp, path)


def check_work(work: Path) -> Path:
    work = work.expanduser().resolve()
    if work == REPO or REPO in work.parents:
        sys.exit("The work folder must be outside the repository: it holds copies of library documents.")
    work.mkdir(parents=True, exist_ok=True)
    return work


def scrubbed_env(work: Path) -> dict:
    """The environment the plugin gives the engine (ocr-service.sys.mjs scrubbedEnv)."""
    env = {k: os.environ[k] for k in ("PATH", "LANG", "LC_ALL", "TMPDIR") if k in os.environ}
    home = work / "home"
    home.mkdir(exist_ok=True)
    env.update(HOME=str(home), XDG_CACHE_HOME=str(home / ".cache"), PYTHONNOUSERSITE="1",
               PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1", PYTHONIOENCODING="utf-8", OMP_THREAD_LIMIT="1",
               OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1", HF_HUB_OFFLINE="1", NO_COLOR="1")
    return env


def bridge(request: dict) -> dict:
    out = subprocess.run(["node", str(BRIDGE)], input=json.dumps(request), capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def driver(work: Path, args: list, job: dict | None = None, *, timed: bool = False, timeout: int = 7200) -> dict:
    """Runs the driver as the plugin does; returns its events and, when timed, wall time, peak
    memory and CPU time of the process (it runs every OCR worker as a thread, so its peak RSS is
    the job's)."""
    cmd = [sys.executable, "-I", "-B", str(DRIVER), *args]
    if os.name != "nt":
        cmd = ["nice", "-n", "10", *cmd]
    measure = timed and platform.system() in ("Darwin", "Linux") and Path("/usr/bin/time").exists()
    if measure:
        cmd = ["/usr/bin/time", "-l" if platform.system() == "Darwin" else "-v", *cmd]
    started = time.monotonic()
    proc = subprocess.run(cmd, input=(json.dumps(job) + "\n") if job is not None else "", capture_output=True,
                          text=True, env=scrubbed_env(work), timeout=timeout)
    wall = time.monotonic() - started
    events = []
    for line in proc.stdout.splitlines():
        line = line.strip()
        if line.startswith("{"):
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    result = {"events": events, "exit": proc.returncode, "wall": round(wall, 2)}
    if measure:
        err = proc.stderr
        if platform.system() == "Darwin":
            rss = re.search(r"(\d+)\s+maximum resident set size", err)
            times = re.search(r"([\d.]+)\s+real\s+([\d.]+)\s+user\s+([\d.]+)\s+sys", err)
            if rss:
                result["peakRssMB"] = round(int(rss.group(1)) / 1048576, 1)
            if times:
                result["cpuSeconds"] = round(float(times.group(2)) + float(times.group(3)), 1)
        else:
            rss = re.search(r"Maximum resident set size \(kbytes\): (\d+)", err)
            user = re.search(r"User time \(seconds\): ([\d.]+)", err)
            sys_t = re.search(r"System time \(seconds\): ([\d.]+)", err)
            if rss:
                result["peakRssMB"] = round(int(rss.group(1)) / 1024, 1)
            if user and sys_t:
                result["cpuSeconds"] = round(float(user.group(1)) + float(sys_t.group(1)), 1)
    if proc.returncode != 0 and not any(e.get("type") == "error" for e in events):
        # stderr may only carry tracebacks and the progress bar; never document text.
        result["stderrTail"] = proc.stderr.strip().splitlines()[-3:]
    return result


def hardware() -> dict:
    info = {"system": platform.system(), "release": platform.release(), "machine": platform.machine(),
            "cores": os.cpu_count(), "python": platform.python_version()}
    if platform.system() == "Darwin":
        def sysctl(name):
            try:
                return subprocess.run(["sysctl", "-n", name], capture_output=True, text=True).stdout.strip()
            except Exception:
                return ""
        info["cpu"] = sysctl("machdep.cpu.brand_string")
        info["memory"] = int(sysctl("hw.memsize") or 0)
        info["performanceCores"] = int(sysctl("hw.perflevel0.physicalcpu") or 0)
        info["efficiencyCores"] = int(sysctl("hw.perflevel1.physicalcpu") or 0)
        info["macOS"] = subprocess.run(["sw_vers", "-productVersion"], capture_output=True, text=True).stdout.strip()
    elif hasattr(os, "sysconf"):
        info["memory"] = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    return info


def download(url: str, target: Path, size: int, digest: str) -> None:
    part = target.with_suffix(target.suffix + ".part")
    with urllib.request.urlopen(url, timeout=120) as resp, open(part, "wb") as fh:
        shutil.copyfileobj(resp, fh)
    if part.stat().st_size != size or sha256(part) != digest:
        part.unlink()
        raise SystemExit(f"integrity check failed for {target.name}")
    os.replace(part, target)


def place(target: Path, size: int, digest: str, local: Path | None, url: str) -> str:
    """Puts a pinned file in place: kept if it already matches, copied from a local folder if a
    copy there matches, else downloaded from its official pinned URL. Never unverified."""
    if target.exists() and target.stat().st_size == size and sha256(target) == digest:
        return "present"
    target.parent.mkdir(parents=True, exist_ok=True)
    if local and local.exists() and local.stat().st_size == size and sha256(local) == digest:
        shutil.copyfile(local, target)
        return "copied"
    download(url, target, size, digest)
    return "downloaded"


# ───────────────────────────── prepare

def cmd_prepare(a) -> None:
    work = check_work(a.work)
    langs = {"fast": a.fast.split(","), "best": a.best.split(",")}
    for variant, codes in langs.items():
        repo = MODELS["tessdata"][variant]
        for code in codes:
            f = repo["files"][code]
            url = f"https://raw.githubusercontent.com/{repo['repository']}/{repo['commit']}/{code}.traineddata"
            src = Path(a.tessdata_src) / f"tessdata_{variant}" / f"{code}.traineddata" if a.tessdata_src else None
            how = place(work / "tessdata" / variant / f"{code}.traineddata", f["size"], f["sha256"], src, url)
            print(f"tessdata {variant}/{code}: {how}")
    # OSD lives with the fast data; the best folder needs it beside it to rotate (as the plugin does).
    osd = work / "tessdata" / "fast" / "osd.traineddata"
    if osd.exists():
        shutil.copyfile(osd, work / "tessdata" / "best" / "osd.traineddata")
    import importlib.util
    bundled = Path(importlib.util.find_spec("rapidocr").origin).parent / "models"
    rapid = MODELS["rapidocr"]
    for name, f in rapid["files"].items():
        local = bundled / name if f.get("bundled") else (Path(a.models_src) / name if a.models_src else None)
        how = place(work / "models" / "rapidocr" / name, f["size"], f["sha256"], local, rapid["base"] + f["path"])
        print(f"rapidocr {name}: {how}")
    o = rapid["orientation"]
    local = Path(a.models_src) / o["file"] if a.models_src else None
    print(f"rapidocr {o['file']}: {place(work / 'models' / 'rapidocr' / o['file'], o['size'], o['sha256'], local, o['url'])}")
    check = driver(work, ["--self-check"])
    print(json.dumps(check["events"][-1] if check["events"] else check, indent=1))


# ───────────────────────────── select

def zotero_languages(storage: Path, work: Path) -> dict:
    """Attachment key → its parent item's Language field, from a read-only copy of zotero.sqlite."""
    db = storage.parent / "zotero.sqlite"
    if not db.exists():
        return {}
    copy = work / "zotero-copy.sqlite"
    shutil.copyfile(db, copy)
    con = sqlite3.connect(f"file:{copy}?mode=ro", uri=True)
    try:
        rows = con.execute(
            """SELECT i.key, v.value FROM itemAttachments ia JOIN items i ON i.itemID = ia.itemID
               JOIN itemData d ON d.itemID = ia.parentItemID
               JOIN fields f ON f.fieldID = d.fieldID AND f.fieldName = 'language'
               JOIN itemDataValues v ON v.valueID = d.valueID""").fetchall()
    finally:
        con.close()
        copy.unlink()
    return {k: v for k, v in rows}


def sample(path: Path, max_pages: int):
    """Reads five pages' features (the driver's own code) — enough to tell a scan from text."""
    sys.dont_write_bytecode = True  # no __pycache__ in the repository
    sys.path.insert(0, str(RUNTIME))
    import nodus_ocr
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    doc = pdfium.PdfDocument(str(path))
    try:
        n = len(doc)
        if n == 0 or n > max_pages:
            return n, None
        idx = sorted({0, n // 4, n // 2, (3 * n) // 4, n - 1})
        pages = []
        for i in idx:
            page = doc[i]
            try:
                pages.append(nodus_ocr.page_features(pdfium, raw, page))
            finally:
                page.close()
        return n, pages
    finally:
        doc.close()


def cmd_select(a) -> None:
    work = check_work(a.work)
    storage = Path(a.storage).expanduser()
    manifest = load_json(work / "manifest.json", {"documents": []})
    if manifest["documents"]:
        sys.exit("manifest.json already lists documents; use a new work folder to pick again.")
    files = sorted(p for p in storage.glob("*/*") if p.suffix.lower() == ".pdf" and p.is_file())
    random.Random(a.seed).shuffle(files)
    languages = zotero_languages(storage, work)
    want_other = a.count - a.min_ocr
    ocr, other = [], []
    looked = 0
    for path in files:
        if len(ocr) >= a.min_ocr and len(other) >= want_other:
            break
        size = path.stat().st_size
        if size > a.max_mb * 1048576:
            continue
        looked += 1
        try:
            n, pages = sample(path, a.max_pages)
        except Exception:
            continue
        if not pages:
            continue
        plan = bridge({"op": "plan", "analysis": {"ok": True, "pages": pages}, "scope": "missing"})
        entry = {"path": path, "pages": n, "bytes": size, "sampled": plan["state"]}
        if plan["needsOcr"] and len(ocr) < a.min_ocr:
            ocr.append(entry)
        elif not plan["needsOcr"] and plan["state"] in ("text", "ocr") and len(other) < want_other:
            other.append(entry)
    picked = ocr + other
    for i, entry in enumerate(picked, 1):
        doc_id = f"doc{i:02d}"
        target = work / "library" / f"{doc_id}.pdf"
        target.parent.mkdir(parents=True, exist_ok=True)
        before = sha256(entry["path"])
        shutil.copyfile(entry["path"], target)
        if sha256(target) != before:
            sys.exit(f"copy of {doc_id} does not match its original")
        manifest["documents"].append({
            "id": doc_id, "original": str(entry["path"]), "originalSha256": before,
            "originalMtime": entry["path"].stat().st_mtime, "bytes": entry["bytes"], "pages": entry["pages"],
            "sampledState": entry["sampled"], "itemLanguage": languages.get(entry["path"].parent.name, ""),
        })
    manifest.update(storage=str(storage), seed=a.seed, looked=looked, pickedAt=time.strftime("%Y-%m-%d %H:%M"))
    save_json(work / "manifest.json", manifest)
    print(f"looked at {looked} PDFs; picked {len(ocr)} that need OCR and {len(other)} with text")


# ───────────────────────────── run

def page_checks(source: Path, output: Path, selected: list, other_text: list) -> dict:
    """What a reader of the result sees: text on the recognised pages, selectable and searchable,
    placed over the page image; the page images unchanged; text that was already there kept."""
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    from PIL import ImageChops, ImageStat
    src, out = pdfium.PdfDocument(str(source)), pdfium.PdfDocument(str(output))
    res = {"pagesWithText": 0, "words": 0, "charsInPage": 0, "charsOverImages": 0, "chars": 0,
           "searchTried": 0, "searchFound": 0, "visual": [], "keptText": None}
    try:
        for number in selected:
            page = out[number - 1]
            tp = page.get_textpage()
            text = tp.get_text_range()
            n = tp.count_chars()
            w, h = page.get_size()
            boxes = []
            for obj in page.get_objects(filter=(raw.FPDF_PAGEOBJ_IMAGE,), max_depth=3):
                boxes.append(obj.get_bounds())
            words = re.findall(r"\w+", text)
            if words:
                res["pagesWithText"] += 1
                res["words"] += len(words)
            for i in range(0, n, max(1, n // 400)):  # a sample of up to ~400 characters a page
                if text and i < len(text) and text[i].isspace():
                    continue
                l, b, r, t = tp.get_charbox(i)
                cx, cy = (l + r) / 2, (b + t) / 2
                res["chars"] += 1
                if 0 <= cx <= w and 0 <= cy <= h:
                    res["charsInPage"] += 1
                if any(x0 <= cx <= x1 and y0 <= cy <= y1 for x0, y0, x1, y1 in boxes):
                    res["charsOverImages"] += 1
            # Search: the longest word of the page must be found on it (only booleans are kept).
            long_words = sorted({wd for wd in words if len(wd) >= 6 and wd.isalpha()}, key=len, reverse=True)
            if long_words:
                res["searchTried"] += 1
                searcher = tp.search(long_words[0], match_case=False)
                if searcher.get_next():
                    res["searchFound"] += 1
                searcher.close()
            tp.close()
            page.close()
        # The page images: a few pages rendered from the copy and from the result must match.
        probe = sorted({selected[0], selected[-1], *(other_text[:1])}) if selected else other_text[:1]
        for number in probe:
            a_img = src[number - 1].render(scale=50 / 72).to_pil().convert("L")
            b_img = out[number - 1].render(scale=50 / 72).to_pil().convert("L")
            if a_img.size != b_img.size:
                res["visual"].append({"page": number, "sameSize": False})
                continue
            diff = ImageChops.difference(a_img, b_img)
            res["visual"].append({"page": number, "sameSize": True, "meanDiff": round(ImageStat.Stat(diff).mean[0], 3),
                                  "maxDiff": diff.getextrema()[1]})
        kept = True
        for number in other_text[:20]:
            ta, tb = src[number - 1].get_textpage(), out[number - 1].get_textpage()
            if ta.get_text_range() != tb.get_text_range():
                kept = False
            ta.close(), tb.close()
        res["keptText"] = kept if other_text else None
    finally:
        src.close()
        out.close()
    return res


def structure_checks(path: Path) -> dict:
    import pikepdf
    with pikepdf.open(path) as pdf:
        problems = (getattr(pdf, "check_pdf_syntax", None) or pdf.check)()
        return {"opens": True, "qpdfProblems": len(problems), "pdfVersion": pdf.pdf_version}


def image_streams(path: Path) -> list:
    """The encoded bytes of every image the pages draw (as stored: filters included)."""
    import pikepdf
    found = []
    seen = set()

    def walk(resources, depth=0):
        if depth > 6 or resources is None:
            return
        xobjects = resources.get("/XObject")
        if xobjects is None:
            return
        for _, xo in xobjects.items():
            try:
                key = xo.objgen
                if key != (0, 0) and key in seen:
                    continue
                seen.add(key)
                if xo.get("/Subtype") == "/Image":
                    found.append(hashlib.sha256(xo.read_raw_bytes()).hexdigest())
                elif xo.get("/Subtype") == "/Form":
                    walk(xo.get("/Resources"), depth + 1)
            except Exception:
                continue

    with pikepdf.open(path) as pdf:
        for page in pdf.pages:
            walk(page.obj.get("/Resources"))
    return sorted(found)


def images_kept(source: Path, output: Path) -> dict:
    a, b = image_streams(source), image_streams(output)
    missing = len(set(a) - set(b))
    return {"images": len(a), "imagesIdentical": len(a) - missing, "imagesKept": missing == 0}


def process(work: Path, doc: dict, a, tag: str, jobs: int) -> dict:
    lib = work / "library" / f"{doc['id']}.pdf"
    lib_hash = sha256(lib)
    row = {"id": doc["id"], "tag": tag, "engine": a.engine, "jobs": jobs, "bytes": lib.stat().st_size}
    analysis = driver(work, ["--analyze"], {"files": [{"id": doc["id"], "path": str(lib)}]}, timed=True)
    result = next((e for e in analysis["events"] if e.get("type") == "analysis"), None)
    row["analysisSeconds"] = analysis["wall"]
    if not result:
        row.update(status="analysis-failed")
        return row
    plan = bridge({"op": "plan", "analysis": result, "scope": a.scope, "range": a.range,
                   "itemLanguage": doc.get("itemLanguage", ""), "fallback": a.fallback.split(","),
                   "perDocument": jobs, "engine": a.engine, "documents": getattr(a, "documents", 1),
                   "hardware": {"memory": hardware().get("memory", 0), "available": 0}})
    row.update(state=plan["state"], pages=plan["pages"], pageStates=plan["pageStates"], needs=plan["needs"],
               languages=plan["languages"]["languages"], languageSource=plan["languages"]["source"],
               outline=result.get("outline", 0), links=result.get("links", 0), annotations=result.get("annotations", 0),
               signed=result.get("signed", False), pageLabels=result.get("pageLabels", False))
    if a.languages:
        row.update(languages=a.languages.split(","), languageSource="forced")
    sel = plan["selection"]
    if sel.get("error"):
        row.update(status="skipped", reason=sel["error"])
        return row
    pages = sel["pages"]
    row.update(selected=len(pages), mode=sel["mode"], pictures=plan.get("pictures", 0))
    if plan.get("workers") and not a.fixed_workers:
        jobs = plan["workers"]["workers"]
        row.update(jobs=jobs, pageRatio=plan["workers"]["ratio"], workersLimited=plan["workers"]["limited"])
    job_dir = work / "runs" / tag / doc["id"]
    if job_dir.exists():
        shutil.rmtree(job_dir)
    (job_dir / "tmp").mkdir(parents=True)
    source, output = job_dir / "source.pdf", job_dir / "output.pdf"
    shutil.copyfile(lib, source)
    source_hash = sha256(source)
    variant = ENGINE_DATA.get(a.engine)
    job = {"input": str(source), "output": str(output), "workDir": str(job_dir / "tmp"), "engine": a.engine,
           "tessdata": str(work / "tessdata" / (variant or "fast")), "rapidocrModels": str(work / "models" / "rapidocr"),
           "languages": row["languages"], "pages": sel["spec"], "mode": sel["mode"], "jobs": jobs,
           "rotate": a.rotate, "deskew": a.deskew, "denoise": False, "dpi": a.dpi, "optimize": 0,
           "invalidateSignatures": False, "sidecar": None}
    ocr = driver(work, ["--ocr"], job, timed=True)
    shutil.rmtree(job_dir / "tmp", ignore_errors=True)
    error = next((e for e in ocr["events"] if e.get("type") == "error"), None)
    done = next((e for e in ocr["events"] if e.get("type") == "done"), None)
    row.update(wall=ocr["wall"], peakRssMB=ocr.get("peakRssMB"), cpuSeconds=ocr.get("cpuSeconds"),
               engineSeconds=done and done.get("seconds"), progressEvents=sum(1 for e in ocr["events"] if e.get("type") == "stage-progress"))
    if error or not done or not output.exists():
        row.update(status="failed", error=(error or {}).get("code") or f"exit {ocr['exit']}", stderr=ocr.get("stderrTail"))
        return row
    row["secondsPerPage"] = round(ocr["wall"] / max(1, len(pages)), 2)
    verify = driver(work, ["--verify"], {"original": str(source), "output": str(output), "pages": pages})
    v = next((e for e in verify["events"] if e.get("type") == "verify"), {"ok": False, "issues": ["NO_ANSWER"]})
    row.update(verifyOk=v.get("ok"), issues=v.get("issues"), textPages=v.get("textPages"), emptyPages=len(v.get("emptyPages") or []),
               outputBytes=output.stat().st_size)
    row.update(structure_checks(output))
    row.update(images_kept(source, output))
    other_text = [i + 1 for i, s in enumerate(result["pages"]) if (i + 1) not in pages and s.get("vis", 0) >= 40]
    row.update(checks=page_checks(source, output, pages, other_text))
    row.update(sourceUnchanged=sha256(source) == source_hash, libraryCopyUnchanged=sha256(lib) == lib_hash,
               status="done")
    if not a.keep:
        output.unlink()
    source.unlink()
    return row


def cmd_run(a) -> None:
    work = check_work(a.work)
    manifest = load_json(work / "manifest.json")
    docs = [d for d in manifest["documents"] if not a.docs or d["id"] in a.docs.split(",")]
    results = work / "results" / f"{a.tag}.jsonl"
    results.parent.mkdir(parents=True, exist_ok=True)
    done_ids = set()
    if results.exists() and not a.redo:
        done_ids = {json.loads(l)["id"] for l in results.read_text("utf-8").splitlines() if l.strip()}
    meta = load_json(work / "results" / "runs.json", {})
    meta[a.tag] = {"engine": a.engine, "jobs": a.jobs, "scope": a.scope, "hardware": hardware(),
                   "started": time.strftime("%Y-%m-%d %H:%M"), "rotate": a.rotate, "deskew": a.deskew}
    save_json(work / "results" / "runs.json", meta)
    with open(results, "a" if not a.redo else "w", encoding="utf-8") as fh:
        for doc in docs:
            if doc["id"] in done_ids:
                continue
            row = process(work, doc, a, a.tag, a.jobs)
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
            fh.flush()
            print(f"{row['id']}: {row.get('status')} {row.get('error', '')} pages={row.get('selected', 0)}/{row.get('pages', 0)} "
                  f"wall={row.get('wall', 0)}s rss={row.get('peakRssMB')}MB verify={row.get('verifyOk')}", flush=True)


def cmd_parallel(a) -> None:
    """Several documents at once, each with its own process, as the queue runs them."""
    work = check_work(a.work)
    manifest = load_json(work / "manifest.json")
    docs = [d for d in manifest["documents"] if d["id"] in a.docs.split(",")]
    a.documents = len(docs)
    rows = [None] * len(docs)
    started = time.monotonic()

    def one(i, doc):
        rows[i] = process(work, doc, a, a.tag, a.jobs)

    threads = [threading.Thread(target=one, args=(i, d)) for i, d in enumerate(docs)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    total = round(time.monotonic() - started, 2)
    out = work / "results" / f"{a.tag}.jsonl"
    with open(out, "w", encoding="utf-8") as fh:
        for row in rows:
            row["parallelWall"] = total
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    meta = load_json(work / "results" / "runs.json", {})
    meta[a.tag] = {"engine": a.engine, "jobs": a.jobs, "parallel": len(docs), "wall": total, "hardware": hardware(),
                   "started": time.strftime("%Y-%m-%d %H:%M")}
    save_json(work / "results" / "runs.json", meta)
    print(f"{len(docs)} documents at once: {total}s; " + ", ".join(f"{r['id']} {r.get('wall')}s" for r in rows))


# ───────────────────────────── accuracy against reference fragments

def norm(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = re.sub(r"-\s*\n\s*", "", text)  # a word hyphenated across lines
    return re.sub(r"\s+", " ", text).strip()


def distance(a, b) -> int:
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def fragment_distance(ref, hyp) -> int:
    """Edits between the reference and the closest stretch of the page text (semi-global
    alignment: the page text may start and end anywhere for free). The fragment's position on the
    page and where the engine broke lines then do not count, only what it read."""
    prev = [0] * (len(hyp) + 1)
    for i, x in enumerate(ref, 1):
        cur = [i]
        for j, y in enumerate(hyp, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return min(prev)


def cmd_cer(a) -> None:
    """Character and word error rates on reference fragments transcribed by hand from the page
    image (work/truth/*.json: {"id", "page", "text"}), against the closest stretch of the text the
    result carries on that page. Needs the results of the given tags kept (run --keep)."""
    import pypdfium2 as pdfium
    work = check_work(a.work)
    rows = []
    for truth_file in sorted((work / "truth").glob("*.json")):
        truth = load_json(truth_file)
        ref = norm(truth["text"])
        for tag in a.tags.split(","):
            out = work / "runs" / tag / truth["id"] / "output.pdf"
            if not out.exists():
                continue
            doc = pdfium.PdfDocument(str(out))
            page = doc[truth["page"] - 1]
            tp = page.get_textpage()
            hyp = norm(tp.get_text_range())
            tp.close(), page.close(), doc.close()
            cer = fragment_distance(ref, hyp) / max(1, len(ref))
            wer = fragment_distance(ref.split(), hyp.split()) / max(1, len(ref.split()))
            rows.append({"fragment": truth_file.stem, "id": truth["id"], "page": truth["page"], "tag": tag,
                         "refChars": len(ref), "refWords": len(ref.split()), "cer": round(cer, 4), "wer": round(wer, 4)})
    save_json(work / "results" / "accuracy.json", rows)
    for r in rows:
        print(f"{r['fragment']} {r['tag']}: CER {r['cer']:.2%} WER {r['wer']:.2%} ({r['refChars']} chars)")


def cmd_render(a) -> None:
    """Renders a page (or a part of it) to PNG so a reference fragment can be transcribed by eye."""
    import pypdfium2 as pdfium
    work = check_work(a.work)
    src = work / "runs" / a.tag / a.id / "output.pdf" if a.tag else work / "library" / f"{a.id}.pdf"
    doc = pdfium.PdfDocument(str(src))
    page = doc[a.page - 1]
    w, h = page.get_size()
    kwargs = {}
    if a.bbox:
        x0, y0, x1, y1 = (float(v) for v in a.bbox.split(","))
        kwargs["crop"] = (x0, y0, w - x1, h - y1)
    page.render(scale=a.dpi / 72, **kwargs).to_pil().save(a.out)
    print(f"page {a.page} of {a.id}: {w:.0f}×{h:.0f} pt → {a.out}")


def cmd_originals(a) -> None:
    work = check_work(a.work)
    manifest = load_json(work / "manifest.json")
    changed = [d["id"] for d in manifest["documents"] if sha256(Path(d["original"])) != d["originalSha256"]]
    copies = [d["id"] for d in manifest["documents"] if sha256(work / "library" / f"{d['id']}.pdf") != d["originalSha256"]]
    manifest["originalsCheckedAt"] = time.strftime("%Y-%m-%d %H:%M")
    manifest["originalsChanged"] = changed
    manifest["copiesChanged"] = copies
    save_json(work / "manifest.json", manifest)
    print(f"{len(manifest['documents'])} originals re-hashed: {len(changed)} changed; library copies changed: {len(copies)}")


# ───────────────────────────── report

def cmd_report(a) -> None:
    work = check_work(a.work)
    manifest = load_json(work / "manifest.json")
    meta = load_json(work / "results" / "runs.json", {})
    runs = {}
    for f in sorted((work / "results").glob("*.jsonl")):
        runs[f.stem] = [json.loads(l) for l in f.read_text("utf-8").splitlines() if l.strip()]
    lines = ["<!-- generated by scripts/ocr-validation/validate.py report -->", ""]
    hw = next(iter(meta.values()), {}).get("hardware", hardware())
    lines += ["## Machine", "", f"- {hw.get('cpu', hw.get('machine'))}, {hw.get('cores')} cores "
              f"({hw.get('performanceCores', '?')} performance + {hw.get('efficiencyCores', '?')} efficiency), "
              f"{round((hw.get('memory') or 0) / 2**30)} GB, macOS {hw.get('macOS', hw.get('release'))}, Python {hw.get('python')}", ""]
    docs = manifest["documents"]
    lines += ["## Documents", "", f"{len(docs)} PDFs copied from the library (seed {manifest.get('seed')}, "
              f"{manifest.get('looked')} looked at). Originals re-hashed after the runs: "
              f"{len(manifest.get('originalsChanged', [])) if 'originalsChanged' in manifest else 'not yet checked'} changed.", ""]
    for tag, rows in runs.items():
        m = meta.get(tag, {})
        lines += [f"## Run `{tag}` — {m.get('engine')} · {m.get('jobs')} worker(s)"
                  + (f" · {m.get('parallel')} documents at once, {m.get('wall')} s in all" if m.get("parallel") else ""), ""]
        lines += ["| Doc | Pages | MB | Detected | Pages OCR | Lang | Time s | s/page | Peak RSS MB | CPU s | Verify | qpdf | Text pages | Search | Chars over image | Visual Δ max | Images intact | Kept text | Copy intact |",
                  "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
        for r in rows:
            c = r.get("checks") or {}
            vis = max((v.get("maxDiff", 999) for v in c.get("visual", [])), default="—")
            over = f"{c['charsOverImages'] / c['chars']:.0%}" if c.get("chars") else "—"
            search = f"{c['searchFound']}/{c['searchTried']}" if c.get("searchTried") else "—"
            lines.append("| " + " | ".join(str(x) for x in [
                r["id"], r.get("pages", "—"), round(r.get("bytes", 0) / 1048576, 1), r.get("state", "—"),
                r.get("selected", "—") if r.get("status") != "skipped" else f"— ({r.get('reason')})",
                "+".join(r.get("languages", [])) or "—", r.get("wall", "—"), r.get("secondsPerPage", "—"),
                r.get("peakRssMB", "—"), r.get("cpuSeconds", "—"),
                ("ok" if r.get("verifyOk") else ",".join(r.get("issues") or [r.get("error", "—")])) if r.get("status") != "skipped" else "—",
                r.get("qpdfProblems", "—"), r.get("textPages", "—"), search, over, vis,
                (f"{r['imagesIdentical']}/{r['images']}" if "images" in r else "—"),
                {True: "yes", False: "NO", None: "—"}[c.get("keptText")],
                {True: "yes", False: "NO"}.get(r.get("libraryCopyUnchanged") and r.get("sourceUnchanged"), "—"),
            ]) + " |")
        done = [r for r in rows if r.get("status") == "done"]
        if done:
            pages = sum(r["selected"] for r in done)
            wall = sum(r["wall"] for r in done)
            lines += ["", f"{len(done)} done, {sum(1 for r in rows if r.get('status') == 'failed')} failed, "
                      f"{sum(1 for r in rows if r.get('status') == 'skipped')} skipped. {pages} pages in {wall:.0f} s "
                      f"({pages / wall:.2f} pages/s); peak RSS max {max(r.get('peakRssMB') or 0 for r in done)} MB."]
        lines.append("")
    acc = load_json(work / "results" / "accuracy.json", [])
    if acc:
        lines += ["## Accuracy on reference fragments", "", "| Fragment | Doc | Page | Run | Ref. chars | CER | WER |", "|---|---|---|---|---|---|---|"]
        for r in acc:
            lines.append(f"| {r['fragment']} | {r['id']} | {r['page']} | {r['tag']} | {r['refChars']} | {r['cer']:.1%} | {r['wer']:.1%} |")
        lines.append("")
    Path(a.out).write_text("\n".join(lines), "utf-8")
    print(f"wrote {a.out}")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    def common(sp):
        sp.add_argument("--work", type=Path, required=True)
        return sp
    sp = common(sub.add_parser("prepare"))
    sp.add_argument("--fast", default="eng,spa,fra,deu,lat,osd")
    sp.add_argument("--best", default="eng,spa")
    sp.add_argument("--tessdata-src")
    sp.add_argument("--models-src")
    sp = common(sub.add_parser("select"))
    sp.add_argument("--storage", default="~/Zotero/storage")
    sp.add_argument("--count", type=int, default=24)
    sp.add_argument("--min-ocr", type=int, default=14)
    sp.add_argument("--max-pages", type=int, default=60)
    sp.add_argument("--max-mb", type=float, default=80)
    sp.add_argument("--seed", type=int, default=20261206)
    for name in ("run", "parallel"):
        sp = common(sub.add_parser(name))
        sp.add_argument("--tag", required=True)
        sp.add_argument("--engine", default="tesseract-fast")
        sp.add_argument("--jobs", type=int, default=4)
        sp.add_argument("--docs", default="")
        sp.add_argument("--scope", default="missing")
        sp.add_argument("--range", default="")
        sp.add_argument("--languages", default="")
        sp.add_argument("--fallback", default="spa")
        sp.add_argument("--dpi", type=int, default=0)
        sp.add_argument("--rotate", action="store_true")
        sp.add_argument("--deskew", action="store_true")
        sp.add_argument("--keep", action="store_true", help="keep the results (for cer, render and the Zotero smoke)")
        sp.add_argument("--redo", action="store_true")
        sp.add_argument("--fixed-workers", action="store_true", help="ignore the page-size cap (to measure it)")
    sp = common(sub.add_parser("render"))
    sp.add_argument("--id", required=True)
    sp.add_argument("--page", type=int, required=True)
    sp.add_argument("--out", required=True)
    sp.add_argument("--tag", default="")
    sp.add_argument("--bbox", default="")
    sp.add_argument("--dpi", type=int, default=110)
    sp = common(sub.add_parser("cer"))
    sp.add_argument("--tags", required=True)
    common(sub.add_parser("originals"))
    sp = common(sub.add_parser("report"))
    sp.add_argument("--out", required=True)
    a = p.parse_args()
    {"prepare": cmd_prepare, "select": cmd_select, "run": cmd_run, "parallel": cmd_parallel, "render": cmd_render,
     "cer": cmd_cer, "originals": cmd_originals, "report": cmd_report}[a.cmd](a)


if __name__ == "__main__":
    main()
