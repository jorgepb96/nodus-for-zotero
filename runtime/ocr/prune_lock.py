"""Keep, from an add-on lock, only the requirements the base lock does not already pin."""
import re, sys

def blocks(text):
    out, cur = [], []
    for line in text.splitlines():
        if re.match(r"^[A-Za-z0-9]", line):
            if cur: out.append(cur)
            cur = [line]
        elif cur and (line.startswith("    ") or line.startswith("\t")):
            cur.append(line)
        else:
            if cur: out.append(cur); cur = []
    if cur: out.append(cur)
    return out

def name(block):
    return re.split(r"[=<>; ]", block[0], maxsplit=1)[0].lower().replace("_", "-")

base, full, target = sys.argv[1:4]
have = {name(b) for b in blocks(open(base).read())}
header = "# OCR Center add-on lock: installed on top of requirements-ocr.lock (see lock.sh).\n--index-url https://pypi.org/simple\n\n"
keep = [b for b in blocks(open(full).read()) if not b[0].startswith("--") and name(b) not in have]
open(target, "w").write(header + "\n".join("\n".join(b) for b in keep) + "\n")
print(f"{target}: {len(keep)} requirements")
