#!/usr/bin/env python3
"""Packaging helpers for scripts/build_app.sh (standard library only, run with `python -I`).

  package.py sums <dir>            write <dir>/SHA256SUMS for every file below <dir>
  package.py zip <dir> <out.zip>   zip <dir> (kept as the top-level folder), refusing symlinks
  package.py audit <dir|zip>       fail if anything that must never ship is present
  package.py self-test
"""
import fnmatch
import hashlib
import os
import re
import shutil
import stat
import sys
import tempfile
import zipfile

# Names (matched on every path segment, case-insensitive) that must never end up in a build or a zip.
FORBIDDEN_NAMES = [
    ".env", ".env.*", "*.env", "settings.json", "*.key", "*.pem", "*.pfx", "*.p12", "*.keystore",
    "id_rsa*", "id_ed25519*", ".npmrc", ".netrc", "credentials*", "secrets*",
    "projects", "vlamaz-os-motion-projects", ".vlamaz-dev", ".git", ".github", ".claude", "node_modules",
    "*.map", "*.log", "*.pdb",
]
# The one connector that may ship. Anything else below llm-connectors/ is a hard failure.
ALLOWED_CONNECTORS = {"echo-connector"}
# Third-party payloads that are pinned by SHA-256 in tools/tools.lock.json: skipped by the text scan only.
THIRD_PARTY_DIRS = {"chromium", "ffmpeg"}
SECRET_PATTERNS = [
    re.compile(rb"sk-ant-[A-Za-z0-9_\-]{20,}"),
    re.compile(rb"sk-[A-Za-z0-9]{40,}"),
    re.compile(rb"ghp_[A-Za-z0-9]{30,}"),
    re.compile(rb"github_pat_[A-Za-z0-9_]{30,}"),
    re.compile(rb"AKIA[0-9A-Z]{16}"),
    re.compile(rb"AIza[0-9A-Za-z_\-]{35}"),
    re.compile(rb"xox[baprs]-[0-9A-Za-z\-]{10,}"),
    re.compile(rb"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
]


def _bad_name(seg):
    s = seg.lower()
    return any(fnmatch.fnmatch(s, p) for p in FORBIDDEN_NAMES)


def check_paths(rels):
    """rels: posix relative paths. Returns a list of problems."""
    problems = []
    for rel in rels:
        parts = [p for p in rel.split("/") if p]
        if any(p == ".." for p in parts) or rel.startswith("/") or (len(rel) > 1 and rel[1] == ":"):
            problems.append(f"unsafe path: {rel}")
            continue
        # third-party payloads are exempt from the name rules (they are hash-pinned), but not from the rest
        exempt = len(parts) > 1 and any(p in THIRD_PARTY_DIRS for p in parts[:-1]) and "tools" in parts
        for p in parts:
            if _bad_name(p) and not exempt:
                problems.append(f"forbidden file or folder: {rel}")
                break
        if "llm-connectors" in parts:
            i = parts.index("llm-connectors")
            if len(parts) > i + 1 and parts[i + 1] not in ALLOWED_CONNECTORS:
                problems.append(f"connector that must not ship: {rel}")
        if "connectors" in parts and "tools" not in parts:
            i = parts.index("connectors")
            if len(parts) > i + 1 and parts[i + 1] not in ALLOWED_CONNECTORS:
                problems.append(f"connector that must not ship: {rel}")
    return problems


def walk(root):
    for base, dirs, files in os.walk(root, followlinks=False):
        for n in dirs + files:
            full = os.path.join(base, n)
            yield os.path.relpath(full, root).replace(os.sep, "/"), full


def scan_secrets(root):
    problems = []
    for rel, full in walk(root):
        if not os.path.isfile(full) or os.path.islink(full):
            continue
        if THIRD_PARTY_DIRS & set(rel.split("/")[:-1]):
            continue
        if os.path.getsize(full) > 64 << 20:
            continue
        data = open(full, "rb").read()
        if b"\0" in data[:4096]:
            continue
        for pat in SECRET_PATTERNS:
            if pat.search(data):
                problems.append(f"secret-looking text in {rel} (pattern {pat.pattern[:14].decode()}...)")
                break
    return problems


def audit(target):
    if os.path.isdir(target):
        rels = [r for r, _ in walk(target)]
        links = [r for r, f in walk(target) if os.path.islink(f)]
        problems = check_paths(rels) + [f"symlink: {r}" for r in links]
        problems += scan_secrets(target)
    else:
        with zipfile.ZipFile(target) as z:
            infos = z.infolist()
            problems = check_paths([i.filename for i in infos])
            for i in infos:
                if (i.external_attr >> 16) & 0o170000 == 0o120000:
                    problems.append(f"symlink: {i.filename}")
    return problems


def sums(root):
    out = os.path.join(root, "SHA256SUMS")
    if os.path.exists(out):
        os.remove(out)
    lines = []
    for rel, full in sorted(walk(root)):
        if os.path.isfile(full) and not os.path.islink(full):
            h = hashlib.sha256()
            with open(full, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
            lines.append(f"{h.hexdigest()}  {rel}\n")
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.writelines(lines)
    return len(lines)


def make_zip(src, out):
    src = os.path.abspath(src)
    top = os.path.basename(src.rstrip("/\\"))
    if os.path.exists(out):
        os.remove(out)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for rel, full in sorted(walk(src)):
            if os.path.islink(full):
                raise SystemExit(f"refusing symlink: {rel}")
            if os.path.isdir(full):
                continue
            z.write(full, f"{top}/{rel}")
    return out


def self_test():
    d = tempfile.mkdtemp()
    try:
        ok = os.path.join(d, "ok")
        os.makedirs(os.path.join(ok, "llm-connectors", "echo-connector", "bin"))
        open(os.path.join(ok, "llm-connectors", "echo-connector", "connector.json"), "w").write("{}")
        open(os.path.join(ok, "INSTALL.md"), "w").write("hello")
        assert audit(ok) == [], audit(ok)
        for bad in ["connectors/other/x.json", ".env", ".env.local", "settings.json", "projects/a.txt", ".vlamaz-dev/x", "llm-connectors/other-connector/connector.json", "a/key.pem", "x.map"]:
            p = os.path.join(d, "bad")
            shutil.rmtree(p, ignore_errors=True)
            os.makedirs(os.path.dirname(os.path.join(p, bad)) or p, exist_ok=True)
            open(os.path.join(p, bad), "w").write("x")
            assert audit(p), f"audit missed {bad}"
        p = os.path.join(d, "sec")
        os.makedirs(p)
        open(os.path.join(p, "a.txt"), "w").write("key=" + "sk-ant-" + "A" * 30)
        assert audit(p), "audit missed an API key"
        z = make_zip(ok, os.path.join(d, "ok.zip"))
        assert audit(z) == []
        sums(ok)
        assert open(os.path.join(ok, "SHA256SUMS")).read().count("\n") == 2
        print("package self-test OK")
    finally:
        shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    a = sys.argv[1:]
    if a == ["self-test"]:
        self_test()
    elif len(a) == 2 and a[0] == "sums":
        print(f"  wrote SHA256SUMS ({sums(a[1])} files)")
    elif len(a) == 3 and a[0] == "zip":
        make_zip(a[1], a[2])
    elif len(a) == 2 and a[0] == "audit":
        probs = audit(a[1])
        for p in probs:
            print(f"  ! {p}", file=sys.stderr)
        if probs:
            print(f"SAFETY AUDIT FAILED ({len(probs)} problem(s)) for {a[1]}", file=sys.stderr)
            sys.exit(3)
        print(f"  safety audit passed: {a[1]}")
    else:
        raise SystemExit(__doc__)
