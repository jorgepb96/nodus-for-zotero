"""Check that every pinned requirement has a wheel, with a pinned hash, for each supported
platform (CPython 3.12): macOS 15 arm64, Windows x64, Linux x64 (glibc 2.28). Intel Macs are not
served: pikepdf 10.18 (needed by OCRmyPDF 17.15) and onnxruntime 1.32 publish no macOS x86_64 wheels."""
import json, re, sys, urllib.request
from packaging.tags import Tag, cpython_tags, compatible_tags, mac_platforms
from packaging.utils import parse_wheel_filename
from packaging.markers import Marker

PLATFORMS = {
    "darwin-arm64": ({"sys_platform": "darwin", "platform_machine": "arm64", "platform_system": "Darwin", "os_name": "posix"}, list(mac_platforms((15, 0), "arm64"))),
    "win32-x64": ({"sys_platform": "win32", "platform_machine": "AMD64", "platform_system": "Windows", "os_name": "nt"}, ["win_amd64"]),
    "linux-x64": ({"sys_platform": "linux", "platform_machine": "x86_64", "platform_system": "Linux", "os_name": "posix"},
                  [f"manylinux_2_{m}_x86_64" for m in range(28, 16, -1)] + ["manylinux2014_x86_64", "linux_x86_64"]),
}

def tags_for(platforms):
    tags = set(cpython_tags((3, 12), platforms=platforms)) | set(compatible_tags((3, 12), platforms=platforms))
    return tags

def requirements(path):
    reqs, cur = [], None
    for line in open(path):
        m = re.match(r"^([A-Za-z0-9._-]+)==([^\s;\\]+)\s*(?:;\s*([^\\]+?))?\s*\\?$", line.rstrip())
        if m:
            cur = {"name": m.group(1), "version": m.group(2), "marker": (m.group(3) or "").strip(), "hashes": set()}
            reqs.append(cur)
        elif cur and "--hash=sha256:" in line:
            cur["hashes"].add(line.split("--hash=sha256:")[1].split()[0])
    return reqs

failed = False
for path in sys.argv[1:]:
    for req in requirements(path):
        data = json.load(urllib.request.urlopen(f"https://pypi.org/pypi/{req['name']}/{req['version']}/json"))
        wheels = [(f["filename"], f["digests"]["sha256"]) for f in data["urls"] if f["filename"].endswith(".whl")]
        for key, (env, platforms) in PLATFORMS.items():
            env = {**env, "python_version": "3.12", "python_full_version": "3.12.14", "implementation_name": "cpython", "platform_python_implementation": "CPython"}
            if req["marker"] and not Marker(req["marker"]).evaluate(env):
                continue
            tags = tags_for(platforms)
            ok = [w for w, digest in wheels if digest in req["hashes"] and any(t in tags for t in parse_wheel_filename(w)[3])]
            if not ok:
                failed = True
                print(f"MISSING {path}: {req['name']}=={req['version']} for {key}")
print("wheel check failed" if failed else "every platform has a pinned wheel")
sys.exit(1 if failed else 0)
