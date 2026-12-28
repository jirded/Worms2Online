// One run of the game: the recompiled worms2.exe (/game.wasm) started through the shared host
// (web/src/host: shared memory, game-thread workers, the I/O worker that serves /data from the server
// and /save from OPFS), with its ticker, sound, input and picture attached.  The picture: the module
// draws in software (runtime/w2/ddraw.c) and publishes each finished frame as RGBA
// (runtime/w2_web/fb_web.c, host kind 8), which is copied onto the canvas.
// Everything attached here is taken off again when the game ends, so the page can start another.
import { startProcess, type GameProcess } from '../../web/src/host/process';
import { attachAudio, type AudioHandle } from '../../web/src/audio/index';
import { attachInput, type InputHandle } from '../../web/src/input/index';
import { attachMusic } from './music';

export const SAVE_DIR = 'w2-save';
const HOST_KIND_FB = 8, HOST_KIND_TICKER = 10, HOST_KIND_NET = 12;
/** how long quit() waits for the game: the runtime's own 2 s for WM_CLOSE, then at most 5 s for open save files
 *  and 2 s to stop the game's threads, and some room */
const QUIT_GRACE_MS = 12000;

/** the game's input mailbox is not the one this page knows: the page and the module are of two versions, and the game
 *  would run without a key or a click reaching it.  startGame ends it and throws this; main.ts says what to do */
export class OtherVersion extends Error {
  override name = 'OtherVersion';
}

export interface GameOptions {
  module: WebAssembly.Module;
  canvas: HTMLCanvasElement;
  /** made inside the Play click, so it may play; closed when the game ends */
  audio: AudioContext;
  /** the music's element, made inside the Play click too, or in a room's Ready (music.ts takeMusic) */
  music: HTMLAudioElement;
  /** added to HOME, NFSU2_SAVEDIR and NFSU2_READONLY_DATA */
  env: Record<string, string>;
  log(s: string): void;
  /** the game closed a file of the save folder it had written, path relative to it */
  onSaved?(path: string): void;
  /** the picture's size changed (the game's display mode) */
  onSize?(w: number, h: number): void;
  /** the game folder's music by CD track number (music.ts tracksOf) and how loud, 0 to 1 (0: no music) */
  tracks?: Map<number, string>;
  musicVolume?: number;
  /** a network match: the game is never told that its window is not the active one (it would stop showing
   *  frames and keep its network going in a loop that never sleeps, while the others wait) */
  network?: boolean;
  /** the server's relay knows the sign of life (/server.json `alive`): the network match's link gives it */
  alive?: boolean;
  /** the relay has dropped this page from the network match: it was frozen for too long.  The game goes on until it
   *  ends by itself, without the others */
  onDropped?(): void;
  /** played by touch */
  touch?: boolean;
}

export interface RunningGame {
  input: InputHandle;
  /** the exit code; -1 when it was stopped */
  exited: Promise<number>;
  /** asks the game to close, waits graceMs (default 12 s) for it, then stops it */
  quit(graceMs?: number): Promise<'quit' | 'stopped'>;
  /** frames shown in the last second */
  fps(): number;
  /** gives the pointer back to the page (for the page's own bar) without the game seeing an Escape */
  releasePointer(): void;
  /** the game's memory; a guest address is an offset into it (for looking at the game while it runs) */
  memory: WebAssembly.Memory;
}

/** copies each frame the game publishes onto the canvas; returns its frame count and a stop */
function present(p: GameProcess, canvas: HTMLCanvasElement, ptr: number, onSize?: (w: number, h: number) => void) {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  let img: ImageData | null = null, last = -1, frames = 0, on = true;
  const tick = () => {
    if (!on) return;
    const buf = p.memory.buffer as unknown as SharedArrayBuffer;
    const u = new Uint32Array(buf, ptr, 8);
    const fr = Atomics.load(u, 4);
    if (fr !== last) {
      last = fr;
      const w = u[2], h = u[3], cur = Atomics.load(u, 7) & 1, px = u[5 + cur];
      if (w && h && px) {
        if (!img || img.width !== w || img.height !== h) { canvas.width = w; canvas.height = h; img = ctx.createImageData(w, h); onSize?.(w, h); }
        img.data.set(new Uint8Array(buf, px, w * h * 4));
        ctx.putImageData(img, 0, 0);
        frames++;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return { frames: () => frames, stop: () => { on = false; } };
}

export async function startGame(o: GameOptions): Promise<RunningGame> {
  const { log, canvas } = o;
  const t0 = performance.now();
  const undo: (() => void)[] = [];
  let p: GameProcess | null = null;
  let releasePointer = () => { /* set once the input is attached */ };
  try {
    p = await startProcess({
      module: o.module,
      initialPages: 16384,   // 1 GB: the guest's 640 MB and the runtime above it (tools/w2_web_build.sh)
      cfg: {
        args: ['worms2', '/data/worms2.exe'],
        // NFSU2_QUIT_GRACE: if the game's window ignores WM_CLOSE, the runtime ends the game itself after this
        // many seconds, once the save files are closed (runtime/lifecycle.c).  Worms 2 never answers WM_CLOSE in a
        // round, so the wait is only time the player looks at "Closing the game…": it was 2 s.
        env: { HOME: '/save', NFSU2_SAVEDIR: '/save', NFSU2_READONLY_DATA: '1', NFSU2_QUIT_GRACE: '0.3', ...o.env },
        dataBase: '/data/', manifestUrl: '/data-manifest', saveDir: SAVE_DIR,
      },
      onLog: (s, fd, tid) => log(`[${tid}${fd === 2 ? '!' : ''}] ${s}`),
      onNote: log,
      onSaved: path => o.onSaved?.(path),
      onExit: code => log(`EXIT ${code}`),
    });
    const proc = p;
    log(`[page] process started in ${(performance.now() - t0).toFixed(0)} ms`);
    // precise sleeps for the game's threads (runtime/w2_web/ticker.c)
    let over = false;
    void proc.exited.then(() => { over = true; });
    void proc.registered(HOST_KIND_TICKER).then(r => {
      if (over) return;
      const w = new Worker(new URL('/ticker.js', import.meta.url), { type: 'module', name: 'ticker' });
      w.postMessage({ memory: proc.memory, ptr: r.ptr });
      undo.push(() => w.terminate());
      log('[page] ticker started (precise sleeps)');
    });
    // a network match: the game's link to the relay (it registers when the game opens its DirectPlay session)
    void proc.registered(HOST_KIND_NET).then(r => {
      if (over) return;
      const w = new Worker(new URL('/net.js', import.meta.url), { type: 'module', name: 'net' });
      w.onmessage = e => { if (e.data?.t === 'log') log(e.data.s); else if (e.data?.t === 'dropped') o.onDropped?.(); };
      w.postMessage({ memory: proc.memory, ptr: r.ptr, url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/relay`, alive: !!o.alive });
      undo.push(() => w.terminate());
    });
    // The sound is attached BESIDE the start, not before it.  It was waited for, and where a browser never gets
    // its sound going (the worklet's module that never loads: a machine with no sound output is the suspect) the
    // page then showed a black picture for good, with no error and no word: the game ran behind it unseen.
    // The music is the game's CD player, played from the game folder's files (it registers when the game opens
    // the CD); it needs the sound's context, so it comes after it.
    let soundGone = false;
    undo.push(() => { soundGone = true; });
    const soundLate = setTimeout(() => log('[page] the sound has not started after 3 s: the game goes on without it'), 3000);
    undo.push(() => clearTimeout(soundLate));
    void attachAudio(proc, { context: o.audio, log }).then((a: AudioHandle) => {
      clearTimeout(soundLate);
      if (soundGone) { a.detach(); return; }
      undo.push(() => a.detach());
      if (o.tracks && (o.musicVolume ?? 0) > 0) {
        void attachMusic(proc, o.tracks, { element: o.music, context: o.audio, volume: o.musicVolume!, log })
          .then(m => { if (soundGone) m.detach(); else undo.push(() => m.detach()); }, e => log(`[music] ${e}`));
      }
    }, e => { clearTimeout(soundLate); log(`[page] audio: ${e}`); void o.audio.close().catch(() => {}); });
    // The game draws its own cursor and moves it by the mouse's travel: the page takes the pointer at a click on
    // the picture (pointer lock).  Chrome gives the pointer back at Escape and keeps that key press to itself, so
    // the game's Escape (its menu) is sent from here when the lock ends that way.
    let otherVersion = false, refuse!: (e: Error) => void;
    const refused = new Promise<never>((_, no) => { refuse = no; });
    const input = attachInput(proc, canvas, { log, pointerLock: true, fingers: o.touch ? 'none' : 'mouse', keepActive: !!o.network,
      onRefused: () => { otherVersion = true; refuse(new OtherVersion('the game\'s input is of another version than the page\'s')); } });
    undo.push(() => input.detach());
    let escAt = -1e9, ownRelease = false;
    const onKey = (e: KeyboardEvent) => { if (e.code === 'Escape' && e.isTrusted) escAt = performance.now(); };
    const onLock = () => {
      if (document.pointerLockElement === canvas) return;
      if (ownRelease) { ownRelease = false; return; }
      setTimeout(() => {
        if (performance.now() - escAt < 400 || !document.hasFocus() || document.hidden) return;
        for (const t of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(t, { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }));
      }, 60);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerlockchange', onLock);
    undo.push(() => {
      window.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerlockchange', onLock);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
    });
    releasePointer = () => { if (document.pointerLockElement === canvas) { ownRelease = true; document.exitPointerLock(); } };
    canvas.focus();

    const fb = await Promise.race([
      proc.registered(HOST_KIND_FB),
      proc.exited.then(code => { throw new Error(`the game ended before its first frame (exit code ${code})`); }),
      refused,                                             // the mailbox comes before the first frame (runtime/w2_web/main.c)
    ]);
    if (otherVersion) await refused;                       // both were there already: the frame won the race
    log(`[page] first frame from the game at ${(performance.now() - t0).toFixed(0)} ms`);
    const s = present(proc, canvas, fb.ptr, o.onSize);
    undo.push(s.stop);
    let rate = 0, last = s.frames(), t1 = performance.now();
    const meter = setInterval(() => {
      const f = s.frames(), now = performance.now();
      rate = (f - last) * 1000 / (now - t1); last = f; t1 = now;
    }, 1000);
    undo.push(() => clearInterval(meter));

    void proc.exited.then(() => {
      for (const u of undo.splice(0).reverse()) try { u(); } catch (e) { log(`[page] cleanup: ${e}`); }
      // the game is over, its files are closed: the workers go, and with them the I/O worker's hold on the data cache
      proc.terminate();
    });
    return {
      input, exited: proc.exited, memory: proc.memory as WebAssembly.Memory,
      fps: () => rate,
      releasePointer: () => releasePointer(),
      async quit(graceMs = QUIT_GRACE_MS) {
        let done = false;
        void proc.exited.then(() => { done = true; });
        if (graceMs > 0 && input.requestQuit()) await Promise.race([proc.exited, new Promise(r => setTimeout(r, graceMs))]);
        await Promise.resolve();
        if (done) return 'quit';
        log('[page] the game did not close: stopping it');
        proc.terminate();
        await proc.exited;
        return 'stopped';
      },
    };
  } catch (e) {
    for (const u of undo.splice(0).reverse()) try { u(); } catch { /* going down anyway */ }
    p?.terminate();
    throw e;
  }
}
