#!/bin/bash
# Build the site ON THE SERVER ITSELF: the repository is cloned there and the game is copied there; this makes
# the rest (deploy/README.md).  Run it again after every `git pull`.
#
#   deploy/vps_build.sh <the game folder> [<the folder the site serves the game from>]
#       e.g.  deploy/vps_build.sh /srv/worms2/game-src        (serves from ../game: /srv/worms2/game)
#
# <the game folder>: the game as copied to the server: the whole install, or already a clean copy
# (deploy/game_copy.sh).  It must be THE game this project is made for: GOG's Worms 2 v1.05 with the W2-Plus
# patch; the two files the build reads are checked against their SHA-256 below, because the translation is made
# for those very bytes.
#
# What it does, each step only when needed:
#   1. Python's two packages in .venv (capstone, pefile), wasi-sdk 34 in deps/ (a 190 MB download, once)
#   2. worms2.exe and wkReSolution.dll translated to C (gen/), then compiled to the module out/web/w2.wasm
#   3. the page (web-w2/dist)
#   4. the clean copy of the game the site serves (none of its owner's files)
# Needs: python3 with venv, Node 20 or newer with npm, rsync, curl, tar.  About 3 GB of disk in all.
# Nothing of the game or made from it goes into git: gen/, out/ and deps/ are ignored, the game lies outside.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
SRC="$1"; SERVE="${2:-$ROOT/../game}"
[ -n "$SRC" ] || { echo "usage: deploy/vps_build.sh <the game folder> [<the folder the site serves the game from>]"; exit 2; }
[ -d "$SRC" ] || { echo "no such folder: $SRC"; exit 1; }
EXE_SHA=be4f94dd2f75d0be600bc5ab912e0e2e722e88c8fe4efec4f21c1db80c9acf69     # worms2.exe, GOG v1.05 + W2-Plus
DLL_SHA=eb0a6dacffae640935f57a91b88e8fd005e80c074827b943ff1096875ec842fb     # wkReSolution.dll of that W2-Plus
WASI_URL=https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-x86_64-linux.tar.gz
step() { echo; echo "== $1"; }

for t in python3 node npm rsync curl tar sha256sum; do command -v "$t" > /dev/null || { echo "missing on this machine: $t"; exit 1; }; done
[ "$(node -p 'process.versions.node.split(".")[0] >= 20')" = true ] || { echo "Node 20 or newer is needed (this is $(node -v))"; exit 1; }

step "the game: $SRC"
EXE="$(find "$SRC" -maxdepth 1 -iname worms2.exe | head -1)"; DLL="$(find "$SRC" -maxdepth 1 -iname wkReSolution.dll | head -1)"
[ -n "$EXE" ] || { echo "no worms2.exe in it"; exit 1; }
[ -n "$DLL" ] || { echo "no wkReSolution.dll in it: the game needs the W2-Plus patch"; exit 1; }
check() {   # file, expected, name
  local got; got="$(sha256sum "$1" | cut -d' ' -f1)"
  [ "$got" = "$2" ] && { echo "  $3: the expected file"; return; }
  echo "  $3 is ANOTHER FILE than the one this project is made for:"
  echo "    here      $got"; echo "    expected  $2"
  echo "  The translation (tools/w2_sites.txt, the runtime) fits GOG's Worms 2 v1.05 with W2-Plus only."
  exit 1
}
check "$EXE" "$EXE_SHA" worms2.exe
check "$DLL" "$DLL_SHA" wkReSolution.dll

step "the build's tools"
if [ ! -x .venv/bin/python ] || ! .venv/bin/python -c 'import capstone, pefile' 2> /dev/null; then
  python3 -m venv .venv || { echo "python3's venv is missing: apt-get install -y python3-venv"; exit 1; }
  .venv/bin/pip install --quiet capstone==5.0.9 pefile
fi
echo "  Python: $(.venv/bin/python -c 'import capstone; print("capstone", capstone.__version__)')"
if ! ls -d deps/wasi-sdk-*-x86_64-linux/bin/clang > /dev/null 2>&1; then
  echo "  wasi-sdk 34: downloading (190 MB)"
  mkdir -p deps
  curl -fL --retry 3 -o deps/wasi-sdk.tar.gz "$WASI_URL"
  tar -xzf deps/wasi-sdk.tar.gz -C deps && rm deps/wasi-sdk.tar.gz
fi
echo "  wasi-sdk: $(ls -d deps/wasi-sdk-*-x86_64-linux | tail -1)"

step "the game translated to C (gen/)"
tools/w2_lift.sh "$EXE" | sed 's/^/  /'
tools/w2_module_lift.sh "$DLL" | tail -3 | sed 's/^/  /'

step "the module (out/web/w2.wasm): some minutes the first time"
tools/w2_web_build.sh 2>&1 | tail -4 | sed 's/^/  /'
[ -f out/web/w2.wasm ] || { echo "the module was not built"; exit 1; }

step "the page (web-w2/dist)"
[ -d web/node_modules ] || (cd web && npm ci --no-audit --no-fund 2>&1 | tail -1)
node web-w2/build.mjs 2>&1 | tail -1 | sed 's/^/  /'

step "the game as the site serves it: $SERVE"
mkdir -p "$SERVE"
if [ "$(cd "$SRC" && pwd -P)" = "$(cd "$SERVE" && pwd -P)" ]; then
  echo "  the game folder is the served folder itself: left as it is."
  bad="$(cd "$SERVE" && find . -maxdepth 2 \( -iname 'game.dat' -o -iname 'session.dat' -o -iname 'stats.dat' -o -iname '*.st1' -o -iname frontend.exe \) | head -3)"
  [ -z "$bad" ] || echo "  NOTE: it is not a clean copy (it has e.g. $bad). Copy the game elsewhere and give that folder: the site then serves only what it should."
else
  deploy/game_copy.sh "$SRC" "$SERVE" | sed 's/^/  /'
fi

echo
echo "built: the module $(du -h out/web/w2.wasm | cut -f1), the page, the game in $SERVE"
if command -v systemctl > /dev/null && systemctl cat worms2-web > /dev/null 2>&1; then
  echo "now:   systemctl restart worms2-web"
else
  echo "next:  the service and Caddy, the first time (deploy/README.md)"
fi
