# Worms 2 in the browser

A fan project to run the PC game *Worms 2* (1997, v1.05) in Google Chrome: against the computer, with friends at
one computer, and online. The game's x86 code is translated to C ahead of time and compiled to WebAssembly;
DirectDraw, DirectSound and DirectPlay are reimplemented for the browser. You bring your own copy of the game.

> Not affiliated with or endorsed by Team17. This repository contains none of the game's code or data.

## Status

Work in progress (started 2026-12-13). `worms2.exe`, the game proper, runs in Chrome at 60 fps with picture,
keyboard, mouse, sound and the music of the game folder. The original front end is not ported: the page has a
menu of its own and writes the files the game reads.

**Local game**

- 2 to 6 teams, each played by a person or the computer (easy, good, hard).
- Team and worm names (or random ones), each team's voices, worms per team, energy, turn time.
- The rules and weapons of the game folder's schemes, and the original front end's own "Default" scheme (read
  out of `frontend.exe`), said in words and compared.
- The game folder's ready-made terrains, with a picture of the chosen one.
- Matches of several rounds, with the result of each.
- The picture can be the size of the screen with zooming (W2-Plus's `wkReSolution.dll`, translated like the
  game), and the computer can play its turns without its thinking pauses.

**Online game**

- A public list of rooms: name, founder, players, public or private, terrain.
- A room is made with all its settings (2 to 6 players, the same choices as a local match) and can have a
  password. An invitation link takes a friend straight into it.
- One team per player, no computer teams. Each player sets only their own worm names and voices; the founder sets
  the rest and starts the match when everyone has pressed **Ready**.
- The match itself is the game's own network play, carried between the browsers by the server's relay.

**Terrain editor**

- A terrain's shape is drawn (brush, eraser, fill, or a black and white picture) with a live picture of the terrain
  in a theme of the game folder. It is made as the original game's generator makes one from a drawing: the ground
  is the original's pixel for pixel (checked against `Landgen.exe` on all the game's themes); the original's
  girders and objects are not made.
- **My terrains** are kept in this browser, with a file to keep a copy and to load it again.
- One's own terrain plays in a local match and in a room: the founder's terrain is sent to the room's players for
  the match. The server only passes it on: it holds it in memory while the room exists and never writes it to disk.

**Languages**

- The page is in English, Czech and German: it follows the browser, and the choice is at the top of the page
  (`web-w2/src/lang/`: a language is one table from the English sentences).
- The game itself speaks the page's language: the weapons' names, what it says during a round, its Escape
  menu. German comes from this repository (`web-w2/gamelang/`: our own translation, by the numbers of the
  game's sentences); Czech from the game folder, when W2-Plus set it up for Czech (`cs.dw2lang`), because
  Czech letters need that folder's font. Names can have the letters the folder's font has.

**Movies**

- The game's intro and short films (the `.mp4` files of GOG's install), to watch one by one or all in a row.
  The original front end played them; the page does, when the game folder has them.

**Phones and tablets**

- On a device with a touch screen the game plays with buttons over the full-screen picture, the device held
  sideways: a cross to walk and aim, **FIRE**, jump and backflip, **Weapons**, **Next worm**, the fuse (1 to 5)
  and the game's menu. A finger dragged over the picture moves the view, two fingers zoom, a tap is the mouse's
  click (aiming, placing). The weapons panel and the Escape menu are shown enlarged while they are open.
- The page's own views (the match's settings, rooms, the terrain editor, movies) fit a phone's width.
- In an online match a player whose page is silent for more than 20 seconds (the phone asleep, the browser put
  away for long) drops out, so the others are not left waiting. A shorter absence usually plays on (a page that the
  browser itself has frozen loses its connection however short the pause), and a player whose game stood still for
  a moment catches up with the others.
- **Touch controls** among the picture's settings chooses them: automatically, always or never.

**Not there yet:** new random terrain; objects and girders on one's own terrain; accounts and moderation.

**How far it is checked:** mostly in a headless Chrome, and mostly for the first minute of a match. A match
against the computer plays from the menu to the winner. Online play is checked between two browsers on one
machine for the start of a match: not yet with three or more players, between distant machines, or to a match's
end. The terrain editor is checked in a headless Chrome, and play on one's own terrain in a room of two pages on
one machine, and with a third page joining after the terrain's author had left. Play by touch is checked in
Chrome of an Android emulator and in Safari of a virtual iPhone (there slowly, and without full screen, which
Safari does not give a page on an iPhone): not on a real phone or tablet.

## What you need

- **The game:** your own PC copy (GOG, v1.05) with the [W2-Plus](https://github.com/Carlmundo/W2-Plus) patch and
  this exact `worms2.exe` (other versions will not work): 554,496 bytes,
  SHA-256 `be4f94dd2f75d0be600bc5ab912e0e2e722e88c8fe4efec4f21c1db80c9acf69`.
- **To build:** Linux or WSL 2 on Windows, Python 3, Node.js 20 or newer, and
  [wasi-sdk](https://github.com/WebAssembly/wasi-sdk/releases) 34 for x86_64 Linux unpacked into `deps/`.
  The optional native headless build also needs clang.
- **To play:** a current Google Chrome on a computer; or a phone or tablet with a current Chrome (Android) or
  Safari (see "How far it is checked").

## Build

```sh
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
(cd web && npm ci)                                            # esbuild for the page

tools/w2_lift.sh "/path/to/Worms 2/worms2.exe"                # the game's code to C (gen/all)
tools/w2_module_lift.sh "/path/to/Worms 2/wkReSolution.dll"   # W2-Plus's module for any screen size (gen/server)
tools/w2_web_build.sh                                         # out/web/w2.wasm
node web-w2/build.mjs                                         # the page (web-w2/dist)
```

The generated C and the compiled module are made from the game, so they are never committed (`.gitignore`).

`tools/w2_native.sh` builds a native headless Linux binary (`out/native/w2_boot`) for debugging; `W2_DUMP=60`
makes it write every 60th frame as a PNG. `node --test web-w2/test/*.test.mjs` runs the page's unit tests.

## Play

```sh
node web-w2/server.mjs --data "/path/to/Worms 2" --port 8095
```

Open **http://localhost:8095/** in Chrome and choose **Local game**, **Online game**, **My terrains** or
**Movies**. The game folder is only read; what the game writes, and your settings, stay in this browser.

- **Local game:** set up the match and press **Play**.
- **Online game:** give yourself a name, then join a room from the list or make your own. In a room, set your worm
  names and voices and press **Ready**; the founder presses **Play** when everyone is ready. Local and online
  settings are kept apart.
- **My terrains:** draw a terrain with **New terrain** and save it; it is then among the terrains of a local match
  and of a room you make. **Save to a file** keeps a copy, **Load from a file** brings it back.
- **In the game:** click the picture to give the game the mouse. **Esc** is the game's own menu (and frees the
  mouse); **Home** opens the page's bar (full screen, frame rate, quit).
- **On a phone or tablet:** hold it sideways; the buttons fade while you do not touch them. The button with three
  lines opens the page's sheet (the game's menu, full screen, quit).

Started like this, the server is for your own machine: other people can reach its rooms only if they can reach
the server, and their browsers need a secure (HTTPS) page. For a server others can use see
[deploy/README.md](deploy/README.md).

## How it works

- **`tools/`:** a Python lifter (Capstone) turns every function of `worms2.exe` into C, and the scripts that
  build the module.
- **`runtime/`:** Windows, DirectSound and the rest, reimplemented. `runtime/w2/` holds what Worms 2 needs on top
  (DirectDraw in software, its extra Win32 calls, DirectPlay over a relay), `runtime/w2_web/` the browser entry
  point and the screen for the page, `runtime/web/` the browser audio and input, `runtime/linux/` the native
  headless entry point.
- **`web/`:** the shared host of the page (the game's threads as workers on one shared memory, audio, input).
- **`web-w2/`:** the page (the menu, which writes the game's `data\game.dat`; the terrain editor, which makes the
  game's terrain files; the game's picture on a canvas; the rooms of online play) and the server (the files, the
  lobby, the relay of network matches).
- **`deploy/`:** running it on a server of one's own, built there from a clone and a copy of the game.

## Credits

Started from [nfspu-web](https://github.com/jirded/nfspu-web) (Need for Speed: Porsche Unleashed in the browser),
built on [nfsu2-web](https://github.com/th0mk/nfsu2-web) by th0mk, itself built on the recompiler and runtime of
Talha Müderrisoğlu (NFSU2Recomp). MIT licence, see [LICENSE](LICENSE).
