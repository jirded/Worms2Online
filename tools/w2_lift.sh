#!/bin/bash
# Lift worms2.exe (Worms 2 v1.05, the game proper) to C: gen/all, one C function per guest function.
#
#   tools/w2_lift.sh [path/to/worms2.exe]
#
# 1. tools/reloc_dir.py: out/relocs.txt from the exe's base-relocation directory.
# 2. tools/genall.py: gen/all. OVERRIDE: the guest functions the runtime replaces
#    (runtime/w2/w2_hle.c, none yet); the lifted original of each is sub_XXXXXXXX_orig.
# 3. tools/argcount.py: gen/all/impargs.c (the argument count of every import).
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
EXE="${1:-$ROOT/../games/worms2/worms2.exe}"
[ -f "$EXE" ] || { echo "worms2.exe not found: $EXE"; exit 1; }
NSHARD="${NSHARD:-16}"
mkdir -p out
.venv/bin/python -I tools/reloc_dir.py "$EXE" > out/reloc_dir.log 2>&1 || { tail -5 out/reloc_dir.log; exit 1; }
# LIVESITES: the instructions W2-Plus's modules patch at run time read their bytes from memory (tools/w2_sites.txt)
export LIVESITES="${LIVESITES-tools/w2_sites.txt}"
OVERRIDE="${OVERRIDE:-}" X87PC=1 .venv/bin/python tools/genall.py "$EXE" "$NSHARD" > out/genall.log 2>&1 || { tail -20 out/genall.log; exit 1; }
sed -n '/GENERATION SUMMARY/,/^$/p' out/genall.log
grep 'override' out/genall.log || true
if [ -n "$LIVESITES" ]; then
  n=0; miss=""
  for a in $(sed 's/#.*//' "$LIVESITES" | awk 'NF && $1 != "range" {print $1}'); do
    n=$((n + 1)); grep -q "live site 0x$a" gen/all/shard_*.c || miss="$miss $a"
  done
  [ -z "$miss" ] || { echo "live sites that are in no lifted function:$miss"; exit 1; }
  echo "  live sites       : $n ($LIVESITES)"
fi
STRICT=1 .venv/bin/python tools/argcount.py "$EXE" > out/argcount.log 2>&1 || { tail -3 out/argcount.log; exit 1; }
tail -1 out/argcount.log
