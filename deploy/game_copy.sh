#!/bin/bash
# A clean copy of the game folder for the public server: only what the game and the page read, none of the
# install's other programs and none of its owner's own files.
#
#   deploy/game_copy.sh [<game folder> [<copy>]]
#       default: ../games/worms2 -> ../games/worms2-public (both beside the repository, never in it)
#
# Taken:  worms2.exe (the game reads its own headers), wkReSolution.dll (W2-Plus's module, run with the game),
#         Data/Filter.FTR, Data/Gfx, Data/LEVEL, Data/Water, Data/Wav (the game's pictures, terrain and water
#         themes, sounds and voices), Data/Import (W2-Plus's: the themes of the ready-made terrains, which
#         name them as data\Import\...; a terrain whose theme is not there ends the game while it loads),
#         Data/land.dat (the terrain of "the original game's last terrain"),
#         Levels/ (the ready-made terrains), Options/ and Weapons/ (the schemes), music/, language.txt with
#         the *.dw2lang files (W2-Plus's: the game's sentences in another language, for a page in it), and the
#         folder's own *.mp4 (the game's movies as GOG has them, 66 MB: the page plays them, and offers them
#         only when they are there).
# Made:   Options/Default.opt and Weapons/Default.wep, the original front end's own "Default" scheme, read out
#         of frontend.exe (needs node; a file of that name in the install is kept instead).
# Left:   Data/game.dat, session.dat, stats.dat, thumbs.dat, preview.dat (the owner's last match: team and worm
#         names), Saves/, Teams/, the movies' .wmv, the manual, frontend.exe and every other program and
#         library, the .ini files, logs.  Without Data/game.dat the page makes its match from the schemes alone.
# The copy keeps the files' times: the page's cache knows a file by its size and time.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${1:-$ROOT/../games/worms2}"; DST="${2:-$ROOT/../games/worms2-public}"
[ -f "$SRC/worms2.exe" ] || { echo "no worms2.exe in $SRC"; exit 1; }
case "$(cd "$SRC" && pwd)/" in "$ROOT"/*) echo "the game folder must not be inside the repository"; exit 1;; esac
mkdir -p "$DST"
case "$(cd "$DST" && pwd)/" in "$ROOT"/*) echo "the copy must not be inside the repository"; exit 1;; esac
# names as the install writes them, whatever their case (rsync's filters are case sensitive)
find_ci() { (cd "$SRC" && find . -maxdepth "$1" -iname "$2" -path "$3" | sed 's|^\./||' | head -1); }
INC=()
for n in worms2.exe wkReSolution.dll; do f="$(find_ci 1 "$n" '*')"; [ -n "$f" ] && INC+=("--include=/$f") || { echo "missing: $n"; exit 1; }; done
# the folder's language, when W2-Plus set it up for one: its code, and the game's sentences in it
while IFS= read -r f; do [ -n "$f" ] && INC+=("--include=/$f"); done < <(cd "$SRC" && find . -maxdepth 1 -type f \( -iname 'language.txt' -o -iname '*.dw2lang' \) | sed 's|^\./||')
# the game's movies, for the page to play
while IFS= read -r f; do [ -n "$f" ] && INC+=("--include=/$f"); done < <(cd "$SRC" && find . -maxdepth 1 -type f -iname '*.mp4' | sed 's|^\./||')
D="$(find_ci 1 Data '*')"; [ -n "$D" ] || { echo "missing: Data"; exit 1; }
INC+=("--include=/$D/")
for n in Filter.FTR land.dat; do f="$(cd "$SRC/$D" && find . -maxdepth 1 -iname "$n" | sed 's|^\./||' | head -1)"; [ -n "$f" ] && INC+=("--include=/$D/$f") || { echo "missing: $D/$n"; exit 1; }; done
for n in Gfx LEVEL Water Wav; do f="$(cd "$SRC/$D" && find . -maxdepth 1 -iname "$n" | sed 's|^\./||' | head -1)"; [ -n "$f" ] && INC+=("--include=/$D/$f/***") || { echo "missing: $D/$n"; exit 1; }; done
# the themes of the ready-made terrains (Levels/Import): nearly every one of them names a folder of Data/Import
f="$(cd "$SRC/$D" && find . -maxdepth 1 -iname Import | sed 's|^\./||' | head -1)"
[ -n "$f" ] && INC+=("--include=/$D/$f/***") || echo "not there: $D/Import (the ready-made terrains that name a theme of it will not load)"
for n in Levels Options Weapons music; do f="$(find_ci 1 "$n" '*')"; [ -n "$f" ] && INC+=("--include=/$f/***") || echo "not there (the page does without): $n"; done
rsync -a --delete --delete-excluded --prune-empty-dirs --exclude='.*' --exclude='*.ini' --exclude='*.log' --exclude='Thumbs.db' "${INC[@]}" --exclude='*' "$SRC/" "$DST/"
# The original front end's own scheme, "Default": frontend.exe carries it and is not copied, so its rules and
# weapons become two files of the copy's schemes (web-w2/fescheme.mjs), which the page offers as "Default".
FE="$(find_ci 1 frontend.exe '*')"
if [ -z "$FE" ]; then echo "no frontend.exe in $SRC: the copy's schemes are its own files alone"
elif ! command -v node > /dev/null; then echo "no node on the PATH: the front end's Default scheme is not in the copy"
else node "$ROOT/web-w2/fescheme.mjs" "$SRC/$FE" "$DST" || echo "the front end's Default scheme is not in the copy"
fi
chmod -R a+rX,go-w "$DST" 2>/dev/null || true
echo "the copy: $DST"
echo "  $(find "$DST" -type f | wc -l) files, $(du -sm "$DST" | cut -f1) MB"
du -sm "$DST"/* "$DST/$D"/* 2>/dev/null | sort -rn | head -12 | sed 's/^/  /'
# nothing of the owner's may be in it
bad="$(cd "$DST" && find . -iname 'game.dat' -o -iname 'session.dat' -o -iname 'stats.dat' -o -iname '*.st1' -o -ipath './Saves/*' -o -ipath './Teams/*' | head -5)"
[ -z "$bad" ] || { echo "IN THE COPY BUT NOT MEANT TO BE:"; echo "$bad"; exit 1; }
