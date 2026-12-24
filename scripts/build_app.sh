#!/usr/bin/env bash
# Builds Vlamaz Motion into an installer plus a full zip that can be handed to someone else.
#
#   bash scripts/build_app.sh [--debug] [--bundles <list>] [--no-bundle] [--skip-tests] [--strict] [--clean] [-h]
#
# What ends up in the installer (and nothing else):
#   * the app, the style templates,
#   * ffmpeg, a headless Chromium and (Windows only) whisper-cli for dictation, pinned in tools/tools.lock.json and
#     verified by SHA-256 before use. Speech models are not bundled: the app downloads them on first start,
#   * the example connector `echo-connector`, copied to the user's data folder on first run.
# Never included: .env files, environment variable values, settings.json, projects, and every connector
# other than echo-connector. People add their own connectors by hand afterwards.
#
# Output (git-ignored): dist-app/<version>/ and dist-app/vlamaz-motion-<version>-<os>-<arch>.zip

set -Eeuo pipefail

# ----------------------------------------------------------------------------- helpers

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STEP="starting"
TMP=""
WARNINGS=()

say()  { printf '\n==> %s\n' "$1"; }
info() { printf '    %s\n' "$1"; }
warn() { printf '    ! %s\n' "$1" >&2; WARNINGS+=("$1"); }
die()  { printf '\nERROR: %s\n' "$1" >&2; exit 1; }
step() { STEP="$1"; say "$1"; }

on_error() {
  local code=$?
  printf '\nBUILD FAILED during: %s (exit %s)\n' "$STEP" "$code" >&2
  exit "$code"
}
cleanup() {
  if [[ -n "$TMP" && -d "$TMP" ]]; then rm -rf -- "$TMP"; fi
}
trap on_error ERR
trap cleanup EXIT

usage() {
  cat <<'EOF'
Usage: bash scripts/build_app.sh [options]

  --debug           Unoptimized build (faster to compile, bigger and slower app).
  --bundles <list>  Comma separated installer kinds, for example "msi" or "deb,appimage".
                    Default: msi on Windows, deb,appimage on Linux.
  --no-bundle       Only compile the executable, no installer and no zip.
  --skip-tests      Skip the test suites (not recommended for a release).
  --strict          Also fail when an audit tool cannot be installed or cannot reach its database.
                    (Known vulnerabilities and licence/source violations always fail the build.)
  --clean           Remove dist-app/ and the generated resources before building.
  -h, --help        This text.

Output: dist-app/<version>/ (installer + SHA256SUMS) and dist-app/vlamaz-motion-<version>-<os>-<arch>.zip
EOF
}

winpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# ----------------------------------------------------------------------------- options

PROFILE="release"
BUNDLES=""
NO_BUNDLE=0
SKIP_TESTS=0
STRICT=0
CLEAN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --debug)       PROFILE="debug" ;;
    --bundles)     [[ $# -ge 2 ]] || die "--bundles needs a value"; BUNDLES="$2"; shift ;;
    --no-bundle)   NO_BUNDLE=1 ;;
    --skip-tests)  SKIP_TESTS=1 ;;
    --strict)      STRICT=1 ;;
    --clean)       CLEAN=1 ;;
    -h|--help)     usage; exit 0 ;;
    *)             usage >&2; die "unknown option: $1" ;;
  esac
  shift
done

if [[ -n "$BUNDLES" && ! "$BUNDLES" =~ ^[a-z,]+$ ]]; then die "--bundles may only contain lowercase letters and commas"; fi

cd "$ROOT"

# ----------------------------------------------------------------------------- platform

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) OS_KIND="windows"; EXE=".exe" ;;
  Linux*)               OS_KIND="linux";   EXE="" ;;
  Darwin*)              OS_KIND="macos";   EXE="" ;;
  *)                    die "unsupported operating system: $(uname -s)" ;;
esac
case "$(uname -m)" in
  x86_64|amd64|AMD64) ARCH="x64" ;;
  *)                  ARCH="$(uname -m)" ;;
esac
TOOLS_PLATFORM="${OS_KIND}-${ARCH}"

if [[ "$NO_BUNDLE" -eq 0 && -z "$BUNDLES" ]]; then
  case "$OS_KIND" in
    windows) BUNDLES="msi" ;;
    linux)   BUNDLES="deb,appimage" ;;
    *)       die "macOS builds are not supported yet (use --no-bundle to compile only)" ;;
  esac
fi
if [[ "$NO_BUNDLE" -eq 0 ]]; then
  case "$OS_KIND:$TOOLS_PLATFORM" in
    windows:windows-x64|linux:linux-x64) ;;
    *) die "no pinned ffmpeg/Chromium for $TOOLS_PLATFORM yet (see tools/tools.lock.json); use --no-bundle" ;;
  esac
fi

# ----------------------------------------------------------------------------- prerequisites

step "Checking prerequisites"

need() { command -v "$1" >/dev/null 2>&1 || die "'$1' is not installed or not on PATH. $2"; }
need node  "Install Node.js 20 or newer from https://nodejs.org"
need pnpm  "Install it with: npm install -g pnpm"
need cargo "Install Rust from https://rustup.rs"
need git   "Install git"

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" -ge 20 ]] || die "Node.js 20 or newer is required (found $(node -v))"

PY=()
find_python() {
  local c
  for c in python3 python; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -I -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then
      PY=("$c"); return 0
    fi
  done
  if command -v py >/dev/null 2>&1 && py -3 -I -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then
    PY=(py -3); return 0
  fi
  return 1
}
find_python || die "Python 3.8 or newer is required (it only runs the verified download/extract and zip helpers). Install it from https://www.python.org"

if [[ "$OS_KIND" == "linux" && "$NO_BUNDLE" -eq 0 ]] && command -v pkg-config >/dev/null 2>&1; then
  pkg-config --exists webkit2gtk-4.1 || warn "webkit2gtk-4.1 development files not found. Install libwebkit2gtk-4.1-dev, libgtk-3-dev, librsvg2-dev, libssl-dev and patchelf (AppImage needs them)."
fi

VERSION="$(node -p "require('./app/src-tauri/tauri.conf.json').version")"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]] || die "unexpected version string in tauri.conf.json: '$VERSION'"
info "version $VERSION, $TOOLS_PLATFORM, profile $PROFILE, bundles: ${BUNDLES:-none}"

RES="$ROOT/app/src-tauri/resources"
DIST="$ROOT/dist-app"
CACHE="$ROOT/.cache"
TARGET_DIR="$ROOT/target/$PROFILE"
# The only connector that ships. A fixed allowlist, never "whatever is in the folder".
ALLOWED_CONNECTORS=(echo-connector)

TMP="$(mktemp -d)"

if [[ "$CLEAN" -eq 1 ]]; then
  step "Cleaning previous output"
  rm -rf -- "$DIST" "$ROOT/app/dist" "$RES"
fi

# ----------------------------------------------------------------------------- dependencies

step "Installing JavaScript dependencies (lockfile enforced)"
pnpm install --frozen-lockfile

# ----------------------------------------------------------------------------- bundled tools

TOOLS_READY=0
if [[ "$NO_BUNDLE" -eq 0 ]]; then
  step "Preparing ffmpeg and headless Chromium (pinned, SHA-256 verified before extraction)"
  "${PY[@]}" -I scripts/lib/fetch_tools.py --self-test
  "${PY[@]}" -I scripts/lib/package.py self-test
  rm -rf -- "$RES/tools"
  mkdir -p -- "$RES" "$CACHE/tools"
  "${PY[@]}" -I scripts/lib/fetch_tools.py tools/tools.lock.json "$TOOLS_PLATFORM" "$CACHE/tools" "$RES/tools"
  TOOLS_READY=1
fi

# ----------------------------------------------------------------------------- tests

if [[ "$SKIP_TESTS" -eq 0 ]]; then
  step "Running tests"
  pnpm --filter @vlamaz/motion-sdk test
  pnpm --filter app test
  # The end-to-end export test runs against exactly the tools that will ship.
  if [[ "$TOOLS_READY" -eq 1 ]]; then
    VLAMAZ_FFMPEG="$(winpath "$RES/tools/ffmpeg/ffmpeg$EXE")" \
    VLAMAZ_CHROMIUM="$(winpath "$RES/tools/chromium/chrome-headless-shell$EXE")" \
      cargo test --locked --workspace
  else
    cargo test --locked --workspace
  fi
else
  warn "tests were skipped"
fi

# ----------------------------------------------------------------------------- dependency audits

step "Dependency audits (known vulnerabilities fail the build)"
# Versions are pinned. cargo-deny 0.22 needs rustc 1.95; 0.21 works from rustc 1.89.
CARGO_AUDIT_VERSION="0.23.0"
CARGO_DENY_VERSION="0.21.0"

# Tool or network problems are warnings (errors with --strict); real findings always fail the build.
audit_issue() { if [[ "$STRICT" -eq 1 ]]; then die "$1"; else warn "$1"; fi; }

ensure_cargo_tool() { # <subcommand> <crate> <version>
  if cargo "$1" --version >/dev/null 2>&1; then return 0; fi
  info "installing $2 $3 (one-time, pinned, built from source with --locked) ..."
  cargo install "$2" --locked --version "$3" >/dev/null 2>&1 || return 1
}

AUDIT_LOG="$TMP/audit.log"

if ensure_cargo_tool audit cargo-audit "$CARGO_AUDIT_VERSION"; then
  if cargo audit >"$AUDIT_LOG" 2>&1; then
    info "cargo audit: no known vulnerabilities ($(grep -c '^Warning:' "$AUDIT_LOG" || true) advisory warning(s), see 'cargo audit')"
  elif grep -qE 'vulnerabilit(y|ies) found' "$AUDIT_LOG"; then
    cat "$AUDIT_LOG" >&2
    die "cargo audit found known vulnerabilities in Rust dependencies. Update them (cargo update -p <crate>), or review and record an exception in deny.toml."
  else
    audit_issue "cargo audit could not complete (offline or advisory database unreachable?)."
  fi
else
  audit_issue "cargo-audit could not be installed, so Rust dependencies were not audited."
fi

if ensure_cargo_tool deny cargo-deny "$CARGO_DENY_VERSION"; then
  # licences, banned/duplicate crates and crate sources are deterministic; advisories are covered by cargo audit
  if cargo deny check bans licenses sources >"$AUDIT_LOG" 2>&1; then
    info "cargo deny: licences, bans and sources OK (policy in deny.toml)"
  else
    cat "$AUDIT_LOG" >&2
    die "cargo deny failed: a dependency breaks the policy in deny.toml (licence, source or banned crate)."
  fi
else
  audit_issue "cargo-deny could not be installed, so licences and crate sources were not checked."
fi

# ALL npm dependencies, not only --prod: the Motion SDK bundles dev dependencies (KaTeX) into every clip.
if pnpm audit --audit-level high >"$AUDIT_LOG" 2>&1; then
  info "pnpm audit: no high or critical findings (production and development dependencies)"
elif grep -q 'ERR_PNPM' "$AUDIT_LOG"; then
  audit_issue "pnpm audit could not complete (offline or registry unreachable?)."
else
  cat "$AUDIT_LOG" >&2
  die "pnpm audit found high or critical vulnerabilities in npm dependencies. Update them, then rebuild."
fi

# ----------------------------------------------------------------------------- build

step "Building the Motion SDK"
pnpm build:sdk

stage_connectors() {
  rm -rf -- "$RES/connectors"
  local name
  for name in "${ALLOWED_CONNECTORS[@]}"; do
    local src="$ROOT/llm-connectors/$name"
    [[ -f "$src/connector.json" ]] || die "connector '$name' is missing ($src/connector.json)"
    local cargo_flags=(--locked)
    if [[ "$PROFILE" == "release" ]]; then cargo_flags+=(--release); fi
    cargo build "${cargo_flags[@]}" -p "$name"
    local bin="$TARGET_DIR/$name$EXE"
    [[ -f "$bin" ]] || die "built connector not found at $bin"
    mkdir -p -- "$RES/connectors/$name/bin"
    cp -- "$bin" "$RES/connectors/$name/bin/$name$EXE"
    # the manifest ships with its entry pointing at the staged binary (the app appends .exe on Windows)
    node -e '
      const fs = require("fs");
      const [src, dst, entry] = process.argv.slice(1);
      const m = JSON.parse(fs.readFileSync(src, "utf8"));
      m.entry = entry;
      fs.writeFileSync(dst, JSON.stringify(m, null, 2) + "\n");
    ' "$src/connector.json" "$RES/connectors/$name/connector.json" "bin/$name"
  done
}

if [[ "$NO_BUNDLE" -eq 0 ]]; then
  step "Building and staging the example connector (echo-connector only)"
  stage_connectors
  step "Safety audit of everything the installer will contain"
  "${PY[@]}" -I scripts/lib/package.py audit "$RES"
fi

TAURI_ARGS=()
[[ "$PROFILE" == "debug" ]] && TAURI_ARGS+=(--debug)
if [[ "$NO_BUNDLE" -eq 1 ]]; then
  TAURI_ARGS+=(--no-bundle)
else
  TAURI_ARGS+=(--bundles "$BUNDLES")
  # Build-only overlay: adds the tools and connector resources. `tauri dev` and plain checkouts never need them.
  OVERLAY="$CACHE/tauri-build.conf.json"
  mkdir -p -- "$CACHE"
  cat >"$OVERLAY" <<'EOF'
{"bundle":{"resources":{"resources/tools":"tools","resources/connectors":"connectors"}}}
EOF
  TAURI_ARGS+=(--config "$(winpath "$OVERLAY")")
  rm -rf -- "$TARGET_DIR/bundle"
fi

step "Building the app ($PROFILE)"
pnpm --filter app tauri build "${TAURI_ARGS[@]}"

if [[ "$NO_BUNDLE" -eq 1 ]]; then
  say "Done (no installer requested)"
  info "executable: $TARGET_DIR/vlamaz-motion$EXE"
  exit 0
fi

# ----------------------------------------------------------------------------- collect installers

step "Collecting installers"
OUT="$DIST/$VERSION"
rm -rf -- "$OUT"
mkdir -p -- "$OUT"
FOUND=0
while IFS= read -r -d '' f; do
  cp -- "$f" "$OUT/"
  FOUND=$((FOUND + 1))
  info "$(basename "$f")"
done < <(find "$TARGET_DIR/bundle" -type f \( -name '*.msi' -o -name '*.deb' -o -name '*.AppImage' \) -name "*${VERSION}*" -print0)
[[ "$FOUND" -gt 0 ]] || die "no installer was produced under $TARGET_DIR/bundle"
"${PY[@]}" -I scripts/lib/package.py sums "$OUT"

# ----------------------------------------------------------------------------- the zip

step "Creating the distributable zip"
PKG_NAME="vlamaz-motion-${VERSION}-${OS_KIND}-${ARCH}"
STAGE="$TMP/$PKG_NAME"
mkdir -p -- "$STAGE/installer" "$STAGE/llm-connectors"
find "$OUT" -maxdepth 1 -type f ! -name SHA256SUMS -exec cp -- {} "$STAGE/installer/" \;
for name in "${ALLOWED_CONNECTORS[@]}"; do
  cp -R -- "$RES/connectors/$name" "$STAGE/llm-connectors/$name"
done
cp -- "$ROOT/LICENSE" "$STAGE/LICENSE"

# third-party notices come from the pinned lock file and the shipped manifest, so they cannot drift
node -e '
  const fs = require("fs");
  const [manifestPath, ffLic, chLic, version, outPath] = process.argv.slice(1);
  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "(license file not found in the build)");
  let out = "Vlamaz Motion " + version + " - third-party software\n" + "=".repeat(60) + "\n\n";
  out += "Vlamaz Motion itself is proprietary, for personal use only (see LICENSE).\n\n";
  for (const t of m.tools) {
    out += "-- " + t.id + " " + t.version + " --\n";
    out += "License:  " + t.license + "\nSource:   " + t.source + "\nDownload: " + t.url + "\n";
    out += "Archive SHA-256:    " + t.archiveSha256 + "\nExecutable SHA-256: " + t.exeSha256 + "\n";
    if (t.id === "ffmpeg") out += "ffmpeg is shipped unmodified, as a separate program that the app starts as a child process. The corresponding source code is available from the link above.\n";
    out += "\n";
  }
  out += "-- Also bundled in the app --\n";
  out += "KaTeX (MIT), https://katex.org\nRubik, Poppins and Great Vibes fonts (SIL Open Font License 1.1), https://fonts.google.com\n\n";
  out += "=".repeat(60) + "\nffmpeg license text\n" + "=".repeat(60) + "\n" + read(ffLic) + "\n\n";
  out += "=".repeat(60) + "\nChromium (headless shell) license text\n" + "=".repeat(60) + "\n" + read(chLic) + "\n";
  fs.writeFileSync(outPath, out);
' "$RES/tools/tools-manifest.json" \
  "$RES/tools/ffmpeg/$( [[ "$OS_KIND" == windows ]] && echo LICENSE || echo LICENSE.txt )" \
  "$RES/tools/chromium/LICENSE.headless_shell" "$VERSION" "$STAGE/THIRD-PARTY-NOTICES.txt"

INSTALLER_HINT="the file in installer/"
[[ "$OS_KIND" == "windows" ]] && INSTALLER_HINT="the .msi file in installer/"
cat >"$STAGE/INSTALL.md" <<EOF
# Vlamaz Motion $VERSION

## Install

1. Double-click ${INSTALLER_HINT} and follow the installer. Nothing else needs to be installed:
   ffmpeg and a headless Chromium (used for video export) are inside the installer, and nothing
   is downloaded when the app runs.
2. Start "Vlamaz Motion".

Windows may show a "Windows protected your PC" or "Unknown publisher" screen, because this
installer is not code-signed yet. Check that the file matches the checksum below before you
continue.

## Check the download

SHA256SUMS lists the SHA-256 of every file in this zip. In PowerShell:

    Get-FileHash .\\installer\\* -Algorithm SHA256

Compare with the matching line in SHA256SUMS (on Linux: sha256sum -c SHA256SUMS).

## First use

1. Open Settings > Connectors. The example connector "Echo" is already there. It needs no account
   and writes a sample clip, so you can try the whole app. Like every connector it starts
   disabled: read the ATTENTION banner, acknowledge it, then enable it.
2. To use a real model, add a connector yourself. Connectors are native programs, so they are not
   part of this package: paste the connector folder into the connectors folder (Settings > Open
   connectors folder) and press Refresh. Only install connectors from people you trust.
3. API keys and other secrets go in Settings > Environment variables. They are stored in your
   operating system's credential store, never in a file inside this package.

## What is not included, on purpose

No keys, no .env files, no settings, no projects, and no connector except the Echo example.
llm-connectors/echo-connector in this zip is the same copy the installer places on first start,
for people who prefer to install it by hand.

## Licenses

See THIRD-PARTY-NOTICES.txt (ffmpeg is GPL, shipped unmodified) and LICENSE (personal use only).
EOF

step "Final safety audit of the package contents"
"${PY[@]}" -I scripts/lib/package.py audit "$STAGE"
"${PY[@]}" -I scripts/lib/package.py sums "$STAGE"

ZIP="$DIST/$PKG_NAME.zip"
rm -f -- "$ZIP" "$ZIP.sha256"
"${PY[@]}" -I scripts/lib/package.py zip "$STAGE" "$ZIP"
"${PY[@]}" -I scripts/lib/package.py audit "$ZIP"
ZIP_HASH="$("${PY[@]}" -I -c 'import hashlib,sys; h=hashlib.sha256()
with open(sys.argv[1],"rb") as f:
    [h.update(c) for c in iter(lambda: f.read(1<<20), b"")]
print(h.hexdigest())' "$ZIP")"
printf '%s  %s\n' "$ZIP_HASH" "$(basename "$ZIP")" >"$ZIP.sha256"

# ----------------------------------------------------------------------------- nothing private may be tracked

step "Checking that build output stays out of git"
if git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  for p in target dist-app .cache app/src-tauri/resources .env projects .vlamaz-dev; do
    git -C "$ROOT" check-ignore -q -- "$p" || die "'$p' is not git-ignored. Add it to .gitignore before sharing this repository."
  done
  TRACKED="$(git -C "$ROOT" ls-files -- target dist-app .cache app/src-tauri/resources | head -n 5)"
  [[ -z "$TRACKED" ]] || die "build output is tracked by git: $TRACKED"
  info "target/, dist-app/, .cache/ and the generated resources are ignored and untracked"
else
  info "not a git checkout, skipped"
fi

# ----------------------------------------------------------------------------- summary

say "Build finished"
info "installer(s):  $OUT"
info "zip:           $ZIP"
info "zip SHA-256:   $ZIP_HASH"
info "size:          $(du -h "$ZIP" | cut -f1)"
if [[ ${#WARNINGS[@]} -gt 0 ]]; then
  printf '\nWarnings:\n'
  for w in "${WARNINGS[@]}"; do printf '  - %s\n' "$w"; done
fi
printf '\nNotes:\n  - The installer is not code-signed yet; Windows will show an "unknown publisher" prompt.\n  - Send the .msi alone, or the zip (installer + notices + checksums). Other connectors are added by hand.\n'
