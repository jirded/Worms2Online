#!/bin/bash
# Lift a W2-Plus module of the game folder (wkReSolution.dll: any resolution, zoom) to C as the second guest
# module, at 0x00A00000: gen/server, symbol prefix srv_ (the slot NFSU2's server.dll had in the shared runtime).
#
#   tools/w2_module_lift.sh [path/to/wkReSolution.dll]
#
# The module is somebody's patch for the game, loaded by W2-Plus into the game's process; runtime/module.c maps
# the file of the game folder (pinned by its SHA-256) and runs its DllMain before the game starts.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
DLL="${1:-$ROOT/../games/worms2/wkReSolution.dll}"
[ -f "$DLL" ] || { echo "module not found: $DLL"; exit 1; }
mkdir -p out/server gen/server
find gen/server/ -mindepth 1 -delete
.venv/bin/python -I tools/prepare_module.py "$DLL" 0x00A00000 out/server gen/server srv_
GENOUT=gen/server RELOCS=out/server/relocs.txt SEEDS=out/server/seeds.txt SYMPFX=srv_ OVERRIDE= HOOKS= X87PC=1 \
  .venv/bin/python tools/genall.py out/server/image.dll 8 > out/server/genall.log 2>&1 || { tail -20 out/server/genall.log; exit 1; }
sed -n '/GENERATION SUMMARY/,$p' out/server/genall.log
grep -ho 'unsupported_insn(c, *0x[0-9a-f]*u*, *"[^"]*"' gen/server/shard_*.c | sed 's/0x[0-9a-f]*u*, *//' | sort | uniq -c | sort -rn | head -30
RELOCS=out/server/relocs.txt IMPOUT=gen/server/impargs.c SYMPFX=srv_ STRICT=${STRICT:-1} IMPDLL="$DLL" \
  .venv/bin/python tools/argcount.py out/server/image.dll > out/server/argcount.log 2>&1 || { tail -5 out/server/argcount.log; exit 1; }
tail -2 out/server/argcount.log
