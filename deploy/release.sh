#!/bin/bash
# Put the site onto the server (deploy/README.md).  Plain bash, rsync and ssh: any Linux, WSL too.
#
#   deploy/release.sh <user@host | /a/folder> [--game]
#
# Run from the repository, it takes what is built there: the server's files, the page (web-w2/dist, without
# its source maps), the module (out/web/w2.wasm), and with --game the clean copy of the game
# (../games/worms2-public, made by deploy/game_copy.sh).
#
# Given a folder instead of a host, it makes a RELEASE FOLDER there: app/ and game/ laid out as on the server,
# and this script with the service's and Caddy's files in deploy/.  That folder is all another machine needs to
# release (no repository, no build tools, no game install): carried there by whatever means, then
#   <the folder>/deploy/release.sh <user@host> [--game]
# sends it.  It is also the layout to try on one's own machine (nothing is restarted for a folder).
#
# On a host the files go to /srv/worms2 (W2_DIR=... for another place), the service is restarted and asked whether
# it answers.  Neither the game nor the module is ever in the repository: they travel only by this script.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(dirname "$HERE")"
TARGET="$1"; shift || true
[ -n "$TARGET" ] || { echo "usage: deploy/release.sh <user@host | /a/folder> [--game]"; exit 2; }
GAME=""; [ "$1" = "--game" ] && GAME=1

# ---- where the files come from: the repository, or a release folder this script lies in
if [ -f "$ROOT/web-w2/build.mjs" ]; then
  FROM=repository
  [ -f "$ROOT/web-w2/dist/index.html" ] || { echo "no built page: run node web-w2/build.mjs"; exit 1; }
  [ -f "$ROOT/out/web/w2.wasm" ] || { echo "no module: run tools/w2_web_build.sh"; exit 1; }
  [ "$ROOT/web-w2/dist/main.js" -nt "$ROOT/web-w2/src/main.ts" ] || echo "NOTE: web-w2/dist is older than web-w2/src/main.ts: built before the last change?"
  APP_FILES=("$ROOT/web-w2/server.mjs" "$ROOT/web-w2/relay.mjs" "$ROOT/web-w2/lobby.mjs" "$ROOT/web-w2/announce.mjs" "$ROOT/web-w2/ws.mjs" "$ROOT/web-w2/fescheme.mjs" "$ROOT/web-w2/dist")
  MODULE="$ROOT/out/web/w2.wasm"; COPY="$ROOT/../games/worms2-public"
  [ -z "$GAME" ] || [ -f "$COPY/worms2.exe" ] || { echo "no clean copy of the game: run deploy/game_copy.sh"; exit 1; }
elif [ -f "$ROOT/app/web-w2/server.mjs" ]; then
  FROM="release folder $ROOT"
  APP_FILES=("$ROOT/app/web-w2/server.mjs" "$ROOT/app/web-w2/relay.mjs" "$ROOT/app/web-w2/lobby.mjs" "$ROOT/app/web-w2/announce.mjs" "$ROOT/app/web-w2/ws.mjs" "$ROOT/app/web-w2/fescheme.mjs" "$ROOT/app/web-w2/dist")
  MODULE="$ROOT/app/out/web/w2.wasm"; COPY="$ROOT/game"
  [ -f "$MODULE" ] || { echo "no module in $ROOT/app/out/web"; exit 1; }
  [ -z "$GAME" ] || [ -f "$COPY/worms2.exe" ] || { echo "this release folder has no game in it (it was made without --game)"; exit 1; }
  case "$TARGET" in /*) echo "a release folder is sent to a host, not copied to another folder (copy it as it is)"; exit 2;; esac
else
  echo "neither the repository nor a release folder: $ROOT"; exit 1
fi

# ---- where they go
case "$TARGET" in
  /*) DIR="$TARGET"; DEST="$TARGET"; run() { bash -c "$1"; };;
  *)  DIR="${W2_DIR:-/srv/worms2}"; DEST="$TARGET:$DIR"; run() { ssh "$TARGET" "$1"; };;
esac
run "mkdir -p '$DIR/app/web-w2' '$DIR/app/out/web' '$DIR/game' '$DIR/deploy'"
echo "from the $FROM: the server's files and the page -> $DEST/app"
rsync -a --delete --exclude='*.map' "${APP_FILES[@]}" "$DEST/app/web-w2/"
# the module under another name first, then in one step in its place: the server never reads half of it
rsync -a "$MODULE" "$DEST/app/out/web/w2.wasm.new"
run "mv '$DIR/app/out/web/w2.wasm.new' '$DIR/app/out/web/w2.wasm'"
# the service's and Caddy's files (put in their places by hand the first time: deploy/README.md), and this script
rsync -a "$HERE/worms2-web.service" "$HERE/Caddyfile" "$HERE/release.sh" "$HERE/README.md" "$DEST/deploy/"
if [ -n "$GAME" ]; then
  echo "the game ($(du -sm "$COPY" | cut -f1) MB) -> $DEST/game"
  rsync -a --delete --info=progress2 "$COPY/" "$DEST/game/"
fi

case "$TARGET" in
  /*) echo "the release folder is made: $DIR ($(du -sm "$DIR" | cut -f1) MB$([ -n "$GAME" ] || echo ', without the game'))"
      echo "  to send it from any Linux:  $DIR/deploy/release.sh <user@host>$([ -n "$GAME" ] && echo ' --game')"
      echo "  to try it on this machine:  node $DIR/app/web-w2/server.mjs --data $DIR/game --port 8097 --public --site localhost --contact you@example.org";;
  *)  if ! run "systemctl cat worms2-web > /dev/null 2>&1"; then
        echo "copied.  The service is not set up on the server yet: deploy/README.md, \"Once, on the server\" and after it."
        exit 0
      fi
      run "systemctl restart worms2-web && sleep 3 && systemctl is-active worms2-web && . $DIR/env && curl -fsS -H \"Host: \$W2_SITE\" http://127.0.0.1:8095/server.json && echo"
      echo "released.  Look at it: https://<the site>/";;
esac
