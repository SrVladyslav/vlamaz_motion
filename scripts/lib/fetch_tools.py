#!/usr/bin/env python3
"""Downloads, verifies and safely extracts the pinned third-party tools (see tools/tools.lock.json).

Security rules:
* only https URLs, TLS verified by the standard library;
* the SHA-256 of the archive is checked BEFORE anything is extracted, a mismatch deletes the file and aborts;
* extraction rejects absolute paths, `..` segments, symlinks/hardlinks/devices, and anything outside the
  allowlist (`include` / `exclude`);
* nothing that was downloaded is executed here.

Usage: fetch_tools.py <lock.json> <platform> <cache_dir> <out_dir>
       fetch_tools.py --self-test
"""
import fnmatch
import hashlib
import json
import os
import shutil
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

MAX_FILE = 1 << 30  # 1 GiB per extracted file
MAX_TOTAL = 4 << 30


class Abort(Exception):
    pass


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def download(url, dest):
    if not url.startswith("https://"):
        raise Abort(f"refusing non-https url: {url}")
    tmp = dest + ".part"
    req = urllib.request.Request(url, headers={"User-Agent": "vlamaz-build"})
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
        if not r.geturl().startswith("https://"):
            raise Abort("redirected to a non-https url")
        shutil.copyfileobj(r, f, 1 << 20)
    os.replace(tmp, dest)


def safe_rel(name, strip):
    """Normalized relative path inside the archive after stripping the prefix, or None to skip."""
    n = name.replace("\\", "/")
    if n.startswith("/") or (len(n) > 1 and n[1] == ":"):
        raise Abort(f"absolute path in archive: {name}")
    parts = n.split("/")
    if ".." in parts:
        raise Abort(f"path traversal in archive: {name}")
    if strip:
        if not n.startswith(strip):
            return None
        n = n[len(strip):]
    return n.rstrip("/") or None


def wanted(rel, tool):
    if any(fnmatch.fnmatch(rel, pat) for pat in tool.get("exclude", [])):
        return False
    inc = tool.get("include")
    return True if not inc else rel in inc


def members(tool, archive):
    """Yields (name_in_archive, rel_path, is_dir, opener) for regular files and directories only."""
    strip = tool.get("strip", "")
    if tool["archive"] == "zip":
        z = zipfile.ZipFile(archive)
        for i in z.infolist():
            mode = (i.external_attr >> 16) & 0o170000
            if mode in (0o120000, 0o060000, 0o020000, 0o010000):
                raise Abort(f"special file in archive: {i.filename}")
            rel = safe_rel(i.filename, strip)
            if rel is None:
                continue
            yield i.filename, rel, i.is_dir(), (lambda i=i: z.open(i)), i.file_size
    elif tool["archive"] == "tar.xz":
        t = tarfile.open(archive, "r:xz")
        for m in t.getmembers():
            if m.issym() or m.islnk() or m.isdev() or m.isfifo():
                continue  # links are never extracted; the allowlist does not need them
            rel = safe_rel(m.name, strip)
            if rel is None:
                continue
            yield m.name, rel, m.isdir(), (lambda m=m: t.extractfile(m)), m.size
    else:
        raise Abort(f"unknown archive type {tool['archive']}")


def extract(tool, archive, out_dir):
    dest = os.path.join(out_dir, tool["dest"])
    if os.path.exists(dest):
        shutil.rmtree(dest)
    os.makedirs(dest)
    base = os.path.realpath(dest)
    rename = tool.get("rename", {})
    total = 0
    count = 0
    for name, rel, is_dir, opener, size in members(tool, archive):
        if is_dir or not wanted(rel, tool):
            continue
        if size > MAX_FILE:
            raise Abort(f"file too large: {rel}")
        total += size
        if total > MAX_TOTAL:
            raise Abort("archive too large")
        target = os.path.realpath(os.path.join(dest, rename.get(rel, rel)))
        if not (target == base or target.startswith(base + os.sep)):
            raise Abort(f"escapes the destination: {rel}")
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with opener() as src, open(target, "wb") as dst:
            shutil.copyfileobj(src, dst, 1 << 20)
        if tool["id"] in ("ffmpeg", "chromium") and os.path.basename(target) == tool["exe"]:
            os.chmod(target, 0o755)
        count += 1
    exe = os.path.join(dest, tool["exe"])
    if not os.path.isfile(exe):
        raise Abort(f"{tool['id']}: expected executable {tool['exe']} was not found in the archive")
    return dest, count


def main(lock_path, platform, cache_dir, out_dir):
    lock = json.load(open(lock_path, encoding="utf-8"))
    tools = [t for t in lock["tools"] if t["platform"] == platform]
    if not tools:
        raise Abort(f"no tools pinned for platform {platform}")
    os.makedirs(cache_dir, exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)
    manifest = {"schema": 1, "platform": platform, "tools": []}
    for t in tools:
        fname = f"{t['id']}-{t['platform']}-{t['version']}.{t['archive']}".replace("/", "_")
        path = os.path.join(cache_dir, fname)
        if os.path.exists(path) and sha256_file(path) != t["sha256"]:
            print(f"  cached {fname} has the wrong hash, deleting")
            os.remove(path)
        if not os.path.exists(path):
            print(f"  downloading {t['id']} {t['version']} ...")
            download(t["url"], path)
        digest = sha256_file(path)
        if digest != t["sha256"]:
            os.remove(path)
            raise Abort(f"SHA-256 MISMATCH for {t['id']} {t['version']}: expected {t['sha256']}, got {digest}. Download deleted, nothing extracted.")
        print(f"  verified {t['id']} {t['version']} (sha256 {digest[:16]}...)")
        dest, count = extract(t, path, out_dir)
        exe = os.path.join(dest, t["exe"])
        manifest["tools"].append(
            {
                "id": t["id"],
                "version": t["version"],
                "dir": t["dest"],
                "exe": t["exe"],
                "exeSha256": sha256_file(exe),
                "archiveSha256": t["sha256"],
                "license": t["license"],
                "source": t["source"],
                "url": t["url"],
            }
        )
        print(f"  extracted {count} files to {dest}")
    with open(os.path.join(out_dir, "tools-manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)


def self_test():
    """Hostile-archive checks. Exits non-zero if the extractor lets any of them through."""
    d = tempfile.mkdtemp()
    try:
        tool = {"id": "x", "archive": "zip", "strip": "", "dest": "x", "exe": "a.txt"}
        for bad in ("../evil.txt", "a/../../evil.txt", "/abs.txt", "C:/abs.txt"):
            p = os.path.join(d, "bad.zip")
            with zipfile.ZipFile(p, "w") as z:
                z.writestr(bad, "x")
            try:
                extract(tool, p, os.path.join(d, "out"))
            except Abort:
                continue
            raise SystemExit(f"self-test FAILED: {bad} was extracted")
        p = os.path.join(d, "ok.zip")
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("a.txt", "x")
            z.writestr("deps/skip.deps", "x")
        tool["exclude"] = ["*.deps"]
        dest, n = extract(tool, p, os.path.join(d, "out2"))
        assert n == 1 and not os.path.exists(os.path.join(dest, "deps", "skip.deps"))
        # a wrong hash must abort before extraction
        lock = os.path.join(d, "lock.json")
        json.dump({"tools": [{"id": "x", "platform": "p", "version": "1", "url": "https://example.invalid/x.zip", "sha256": "0" * 64, "archive": "zip", "dest": "x", "exe": "a.txt", "license": "", "source": ""}]}, open(lock, "w"))
        cache = os.path.join(d, "cache")
        os.makedirs(cache)
        shutil.copy(p, os.path.join(cache, "x-p-1.zip"))
        real_download = globals()["download"]
        # the "server" keeps serving the same wrong bytes, so the fresh download must be rejected too
        globals()["download"] = lambda url, dest: shutil.copy(p, dest)
        try:
            main(lock, "p", cache, os.path.join(d, "out3"))
        except Abort as e:
            assert "MISMATCH" in str(e), e
            assert not os.path.exists(os.path.join(cache, "x-p-1.zip")), "bad download must be deleted"
            assert not os.path.exists(os.path.join(d, "out3", "x")), "nothing may be extracted"
        else:
            raise SystemExit("self-test FAILED: hash mismatch was accepted")
        finally:
            globals()["download"] = real_download
        try:
            download("http://example.com/x", os.path.join(d, "x"))
        except Abort:
            pass
        else:
            raise SystemExit("self-test FAILED: http accepted")
        print("fetch_tools self-test OK")
    finally:
        shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--self-test"]:
            self_test()
        elif len(sys.argv) == 5:
            main(*sys.argv[1:])
        else:
            raise SystemExit(__doc__)
    except Abort as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(2)
