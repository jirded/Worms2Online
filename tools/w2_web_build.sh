#!/bin/bash
# Build Worms 2 for the browser: out/web/w2.wasm
#
#   tools/w2_web_build.sh          lifted shards (incremental) + runtime + link
#   FULL=1 tools/w2_web_build.sh   recompile all shards
#
# Needs gen/all (worms2.exe: tools/w2_lift.sh) and wasi-sdk 34 in deps/ (or WASI=/path/to/wasi-sdk).
# Flags as nfsu2-web's browser build; the runtime is the shared core, runtime/w2 (DirectDraw, Worms 2's
# Win32 extras), runtime/w2_web (entry point, the screen for the page, precise sleeps) and the browser
# parts of runtime/web (audio, input, status).
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
WASI="${WASI:-$(ls -d "$ROOT"/deps/wasi-sdk-*-x86_64-linux 2>/dev/null | tail -1)}"
[ -x "$WASI/bin/clang" ] || { echo "wasi-sdk not found in deps/ (set WASI=/path/to/wasi-sdk-34.0-x86_64-linux)"; exit 1; }
CC="$WASI/bin/clang"; OBJDUMP="$WASI/bin/llvm-objdump"
J="${J:-$(nproc)}"
OPT="${OPT:--O3}"
OUT="$ROOT/out/web"; mkdir -p "$OUT/pobj" "$OUT/psrv" "$OUT/prt"
GUEST_END=671088640   # 0x28000000
INITIAL_MB="${INITIAL_MB:-1024}"
TARGET="--target=wasm32-wasip1-threads -pthread"
FEAT="-msimd128 -mbulk-memory -mnontrapping-fptoint -mtail-call -mexception-handling -mllvm -wasm-enable-sjlj -mllvm -wasm-use-legacy-eh=false"
DEFS="-D_WASI_EMULATED_MMAN -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS"
CFLAGS="$TARGET $OPT $FEAT $DEFS -fno-delete-null-pointer-checks -include runtime/web/compat/wasm_plat.h -Iruntime/web/compat -Iruntime -Iruntime/web -Iruntime/w2 -Igen/all"
SHARDFLAGS="-DNFSU2_GUEST_OBJ"
WARN="-Wno-unused-label -Wno-parentheses-equality"
export CC OBJDUMP CFLAGS SHARDFLAGS WARN OUT FULL
export HDRSUM="$( (cat runtime/cpu.h runtime/web/compat/wasm_plat.h; echo "$CFLAGS $SHARDFLAGS") | sha1sum | cut -c1-16)"

# ---- second guest module: none -> an empty one (as tools/w2_native.sh)
if [ ! -f gen/server/fntab.c ]; then
  mkdir -p gen/server
  printf '#include "module.h"\nconst ModInfo g_srv_modinfo = { "server.dll", "", 0x00a00000u, 0, 0, 0, 0, 0, 0 };\n' > gen/server/modinfo.c
  printf '#include "cpu.h"\ntypedef void(*guest_fn)(CPU*);\nconst uint32_t g_srv_fn_count = 0;\nconst uint32_t g_srv_fn_addr[1] = {0};\nconst guest_fn g_srv_fn_ptr[1] = {0};\n' > gen/server/fntab.c
  printf '#include <stdint.h>\ntypedef struct { uint32_t iat; const char*dll; const char*name; int nargs; } ImpEnt;\nconst uint32_t g_srv_imp_count = 0;\nconst ImpEnt g_srv_imp[1] = {{0}};\n' > gen/server/impargs.c
  printf '#ifndef DECLS_H\n#define DECLS_H\n#include "cpu.h"\n#endif\n' > gen/server/decls.h
  echo "gen/server: stub module"
fi

# ---- lifted shards: content-hash incremental; a shard with a lookup table of guest addresses in its
# data (g_guest + K, which wasm-ld resolves to 0) is compiled again without jump tables (web/build.sh)
t0=$(date +%s)
{ (cd gen/all && ls shard_*.c fntab.c impargs.c | sed "s|^|all |")
  (cd gen/server && ls $(ls shard_*.c 2>/dev/null) fntab.c impargs.c modinfo.c | sed "s|^|server |"); } |
  xargs -P "$J" -n 2 sh -c '
  case "$1" in all) od="$OUT/pobj" ;; *) od="$OUT/psrv" ;; esac
  src="gen/$1/$2"; obj="$od/$(basename "$2" .c).o"
  sum=$( (cat "$src" "gen/$1/decls.h"; echo "$HDRSUM") | sha1sum | cut -c1-40)
  if [ -z "$FULL" ] && [ -f "$obj" ] && [ "$(cat "$obj.sum" 2>/dev/null)" = "$sum" ]; then exit 0; fi
  o=$($CC $CFLAGS $SHARDFLAGS $WARN -I"gen/$1" -c -o "$obj" "$src" 2>&1); r=$?
  [ -z "$o" ] || printf "%s\n" "$o" | head -5
  [ $r -eq 0 ] || { echo "FAILED: $src" >&2; exit $r; }
  guestdata() { "$OBJDUMP" -r "$obj" | awk "/^RELOCATION RECORDS FOR \\[DATA\\]/ { d = 1; next } /^RELOCATION RECORDS/ { d = 0 }
    d && \$3 ~ /^g_guest[+-]/ && \$3 != \"g_guest+0\" { f = 1 } END { exit !f }"; }
  if guestdata; then
    $CC $CFLAGS $SHARDFLAGS $WARN -fno-jump-tables -I"gen/$1" -c -o "$obj" "$src" || { echo "FAILED: $src" >&2; exit 1; }
    if guestdata; then echo "FAILED: $src has guest addresses in data, without jump tables too" >&2; exit 1; fi
    echo "  $src: without jump tables (a lookup table of guest addresses)"
  fi
  echo "$sum" > "$obj.sum"' sh
echo "shards: $(( $(date +%s) - t0 )) s"

# ---- runtime
RT="mem dispatch genexec heap watchdog win32 win32_ext com vsemu debug res fileio module modheap lifecycle keyboard dinput_kbd dikeys"
WEB="audio_web gcpu input_web memchk memcmp null_platform sha256 shader_dump stackprobe status_web tz"
rm -f "$OUT"/prt/*.o "$OUT"/prt/*.err
pids=""
for f in $RT; do $CC $CFLAGS $WARN -DNFS_ENHANCED=0 -c -o "$OUT/prt/$f.o" "runtime/$f.c" 2> "$OUT/prt/$f.err" & pids="$pids $!"; done
for f in $WEB; do $CC $CFLAGS $WARN -DNFS_ENHANCED=0 -c -o "$OUT/prt/web_$f.o" "runtime/web/$f.c" 2> "$OUT/prt/web_$f.err" & pids="$pids $!"; done
$CC $TARGET $OPT $FEAT -c -o "$OUT/prt/web_thread_exit.o" runtime/web/thread_exit.c 2> "$OUT/prt/web_thread_exit.err" & pids="$pids $!"
WASMNAME=w2.wasm
for f in runtime/w2/*.c runtime/w2_web/*.c; do
  b=$(basename "$f" .c); d=$(basename "$(dirname "$f")")
  $CC $CFLAGS $WARN -DNFS_ENHANCED=0 -c -o "$OUT/prt/${d}_$b.o" "$f" 2> "$OUT/prt/${d}_$b.err" & pids="$pids $!"
done
fail=0
for p in $pids; do wait "$p" || fail=1; done
for e in "$OUT"/prt/*.err; do if grep -q "error" "$e"; then echo "== $(basename "$e" .err)"; grep -E "error" "$e" | head -10; fi; done
[ $fail -eq 0 ] || { echo "runtime compile FAILED"; exit 1; }

# ---- link
rm -f "$OUT/$WASMNAME"
$CC $TARGET $OPT $FEAT -o "$OUT/$WASMNAME" "$OUT"/pobj/*.o "$OUT"/psrv/*.o "$OUT"/prt/*.o \
  -Wl,--import-memory,--export-memory,--shared-memory,--max-memory=4294967296 \
  -Wl,--initial-memory=$(( INITIAL_MB * 1048576 )),--global-base=$GUEST_END \
  -Wl,-z,stack-size=$(( 8 * 1048576 )) -Wl,--no-stack-first \
  -Wl,--error-limit=0 -lsetjmp -lwasi-emulated-mman -lwasi-emulated-signal -lwasi-emulated-process-clocks > "$OUT/w2-link.log" 2>&1 || true
if [ ! -f "$OUT/$WASMNAME" ]; then
  echo "link FAILED ($(grep -c "undefined symbol" "$OUT/w2-link.log") undefined symbols):"
  grep -oE "undefined symbol: [A-Za-z0-9_]+" "$OUT/w2-link.log" | sort | uniq -c | sort -rn | head -120
  grep -E "error" "$OUT/w2-link.log" | grep -v "undefined symbol" | head -10
  exit 1
fi
echo "link OK: out/web/$WASMNAME ($(( $(stat -c %s "$OUT/$WASMNAME") / 1048576 )) MB)"
grep -A2 "signature mismatch" "$OUT/w2-link.log" | head -20 || true
