# Worms 2 in the browser

A fan project to run the PC game *Worms 2* (1997, v1.05) in Google Chrome: against the computer and online. The
game's x86 code is translated to C ahead of time and compiled to WebAssembly; DirectDraw, DirectSound and DirectPlay
are reimplemented for the browser. You bring your own copy of the game.

> Not affiliated with or endorsed by Team17. This repository contains none of the game's code or data.

## Status

Work in progress (started 2026-12-13). `worms2.exe` (the game proper) runs in Chrome at 60 fps with picture,
keyboard, mouse, sound and the music of your game folder (`music/TrackNN.ogg` or `.flac`), and the page has a match menu in place of the original front end: 2 to 6 teams,
each played by a person or the computer (easy, good, hard), worm names, worms per team, energy, turn time, and
one of the game folder's ready-made terrains, the rules and weapons of the game folder's schemes
(`Options/*.opt`, `Weapons/*.wep`), each team's voices (the sound banks of `Data/Wav/Speech`), and matches of several rounds with the result of each. A match
against the computer plays from the menu to the winner.
Checked mostly in a headless Chrome and for the first minute of a match only.
The picture can be the size of your screen with zooming (W2-Plus's `wkReSolution.dll`, translated like the game),
and the computer can play its turns without its thinking pauses.
Online play: the page has a public list of rooms (with a password or without, an invitation link), and the game's
own network play runs between the browsers through the server's relay. Checked between two browsers on one machine.
Not there yet: new random terrain.

## What you need

- **The game:** your own PC copy (GOG, v1.05) with the [W2-Plus](https://github.com/Carlmundo/W2-Plus) patch and this
  exact `worms2.exe` (other versions will not work): 554,496 bytes,
  SHA-256 `be4f94dd2f75d0be600bc5ab912e0e2e722e88c8fe4efec4f21c1db80c9acf69`.
- **To build:** Linux or WSL 2 on Windows, Python 3, Node.js 20 or newer, and
  [wasi-sdk](https://github.com/WebAssembly/wasi-sdk/releases) 34 for x86_64 Linux unpacked into `deps/`.
  The optional native headless build also needs clang.
- **To play:** a current Google Chrome on a computer.

## Build

```sh
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
(cd web && npm ci)                               # esbuild for the page

tools/w2_lift.sh "/path/to/Worms 2/worms2.exe"   # the game's code to C (gen/all)
tools/w2_module_lift.sh "/path/to/Worms 2/wkReSolution.dll"   # W2-Plus's module for any screen size (gen/server)
tools/w2_web_build.sh                            # out/web/w2.wasm
node web-w2/build.mjs                            # the page (web-w2/dist)
```

The generated C and the compiled module are made from the game, so they are never committed (`.gitignore`).
`tools/w2_native.sh` builds a native headless Linux binary (`out/native/w2_boot`) for debugging; `W2_DUMP=60`
makes it write every 60th frame as a PNG.

## Play

```sh
node web-w2/server.mjs --data "/path/to/Worms 2" --port 8095
```

Open **http://localhost:8095/** in Chrome, set up the match and press **Play**. The game folder is only read; what
the game writes stays in this browser. Choose the rules and the weapons from your game folder's schemes
(the menu says what each is, and compares them all); "Worms" is chosen to begin with.
Click the picture to give the game the mouse; **Esc** is the game's own menu (and frees the
mouse); **Home** opens the page's bar (full screen, frame rate, quit).

## How it works

- **`tools/`:** a Python lifter (Capstone) turns every function of `worms2.exe` into C.
- **`runtime/`:** Windows, DirectSound and the rest, reimplemented. `runtime/w2/` holds what Worms 2 needs on top
  (DirectDraw in software, its extra Win32 calls, DirectPlay over a relay), `runtime/w2_web/` the browser entry point
  and the screen for the page, `runtime/web/` the browser audio and input, `runtime/linux/` the native headless
  entry point.
- **`web/`:** the shared host of the page (the game's threads as workers on one shared memory, audio, input).
- **`web-w2/`:** the page (the match menu, which writes the game's `data\game.dat`; the game's picture on a
  canvas; the rooms of online play) and the server (with the lobby and the relay of network matches).
  `node --test web-w2/test/*.test.mjs` runs its unit tests.
- **`deploy/`:** running it on a server of one's own: [deploy/README.md](deploy/README.md).

## Credits

Started from [nfspu-web](https://github.com/jirded/nfspu-web) (Need for Speed: Porsche Unleashed in the browser),
built on [nfsu2-web](https://github.com/th0mk/nfsu2-web) by th0mk, itself built on the recompiler and runtime of
Talha Müderrisoğlu (NFSU2Recomp). MIT licence, see [LICENSE](LICENSE).
