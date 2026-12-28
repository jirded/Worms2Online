// The game's music.  The game drives a CD player (runtime/w2/mci.c): "play track N", "stop", and it asks now and
// then whether the track still plays, to start it again when it does not.  The tracks are the game folder's
// music/TrackNN.ogg or .flac (W2-Plus's replacement for the CD).  This plays them: it reads the player's block
// (host kind 11) and answers in it when a track has ended, how many tracks there are and how long they are.
//
// The block, all u32: 0 magic 'W2MU', 1 version, 2 seq (one more at each command), 3 cmd (0 stop, 1 play,
// 2 pause, 3 resume), 4 track, 5 page (we set 1), 6 done_seq (we set: that play command's track is over),
// 7 ntracks, 8.. len_ms[32].
import type { GameProcess } from '../../web/src/host/process';

export const HOST_KIND_MUSIC = 11;
const MAGIC = 0x554d3257, W_SEQ = 2, W_CMD = 3, W_TRACK = 4, W_PAGE = 5, W_DONE = 6, W_NTRACKS = 7, W_LEN = 8, TRACKS = 32;
const STOP = 0, PLAY = 1, PAUSE = 2, RESUME = 3;

/** the tracks a game folder has, by CD track number: the path of music/TrackNN.ogg, or .flac when there is no .ogg */
export function tracksOf(paths: string[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const p of paths) {
    const m = /^music\/track(\d+)\.(ogg|flac|mp3|wav)$/i.exec(p);
    if (!m) continue;
    const n = +m[1];
    if (n >= 1 && n <= TRACKS && (!out.has(n) || /\.ogg$/i.test(p))) out.set(n, p);
  }
  return out;
}

export interface Music {
  /** 0 to 1 */
  setVolume(v: number): void;
  detach(): void;
}

/** The element the music will play through, made inside the click on Play.  Safari lets an element sound only when
 *  something was played on it inside a gesture, and the game asks for its first track half a minute after the
 *  click: so nothing is played on it here, muted, and stopped at once.  Made outside a gesture it is an element like
 *  any other: the refusal is no error, and the browser decides when a track comes. */
export function unlockedMusic(): HTMLAudioElement {
  const el = new Audio();
  el.preload = 'auto';
  unlock(el);
  return el;
}
function unlock(el: HTMLAudioElement) {
  el.muted = true;
  el.play().catch(() => { /* stopped at once, or refused */ });
  el.pause();
  el.muted = false;
}

/** An element unlocked before its round starts.  A round in a room starts with a message of the lobby, not in a tap, and on
 *  iOS only a gesture unlocks an element: so it is made in a tap before (Ready, or the host's Play).  It serves one round:
 *  a track's sound goes through the round's own AudioContext, and an element can never be moved to another one.  A guest
 *  taps nothing between two rounds, so the next one's is made at a touch during the game (main.ts).  One at most. */
let kept: HTMLAudioElement | null = null;
/** At a tap or a touch before a round.  Not every touch is a gesture to the browser (the end of a drag may be none), and the
 *  element does not tell: Safari does not refuse a muted play, it only leaves the element locked.  So the browser is
 *  asked, and without a gesture nothing is made: the next touch may be one.  A browser that cannot say: taken for one.
 *  Its word holds for some seconds after a tap, so the end of a drag may pass for a gesture and leave the element locked:
 *  each later touch unlocks the one kept again (once unlocked it stays so).  The one a round plays is not kept any more. */
export function keepMusic() {
  if (navigator.userActivation?.isActive === false) return;
  if (kept) unlock(kept); else kept = unlockedMusic();
}
/** no round is to come: the element kept (stopped, and attached to nothing) goes */
export function dropMusic() { kept = null; }
/** the element for a round that starts now: the one kept, or one made here */
export function takeMusic(): HTMLAudioElement {
  const el = kept ?? unlockedMusic();
  kept = null;
  return el;
}

/** `element`: takeMusic's */
export async function attachMusic(proc: GameProcess, tracks: Map<number, string>, o: { element: HTMLAudioElement; context: AudioContext; volume: number; log(s: string): void }): Promise<Music> {
  const { ptr } = await proc.registered(HOST_KIND_MUSIC);
  const w = new Uint32Array(proc.memory.buffer as unknown as ArrayBuffer, ptr, W_LEN + TRACKS);
  if (w[0] !== MAGIC) throw new Error('the game\'s music block is not what this page knows');
  const el = o.element;
  // through the page's AudioContext (made in the Play click, so it may sound) and a gain of its own
  const gain = o.context.createGain();
  gain.gain.value = o.volume;
  o.context.createMediaElementSource(el).connect(gain).connect(o.context.destination);
  let seq = Atomics.load(w, W_SEQ), playing = 0 /* the seq whose track sounds */, on = true, said = 0;
  const done = (s: number) => { if (s === playing) { playing = 0; Atomics.store(w, W_DONE, s); } };
  el.addEventListener('ended', () => { o.log('[music] the track ended'); done(playing); });
  el.addEventListener('playing', () => o.log(`[music] playing (${Number.isFinite(el.duration) ? el.duration.toFixed(0) + ' s' : 'length not known'})`));
  el.addEventListener('error', () => { if (playing) { if (said++ < 3) o.log(`[music] ${el.src.split('/').pop()}: cannot be played`); done(playing); } });
  el.addEventListener('loadedmetadata', () => {
    const m = /track(\d+)\./i.exec(el.src);
    if (m && Number.isFinite(el.duration)) Atomics.store(w, W_LEN + (+m[1] - 1), Math.round(el.duration * 1000));
  });
  Atomics.store(w, W_NTRACKS, tracks.size ? Math.max(...tracks.keys()) : 0);
  Atomics.store(w, W_PAGE, 1);
  o.log(`[music] attached: ${tracks.size} tracks in the game folder`);

  function command(s: number) {
    const cmd = w[W_CMD], track = w[W_TRACK];
    if (cmd === PLAY) {
      const path = tracks.get(track);
      if (!path) { if (said++ < 3) o.log(`[music] no file for track ${track}`); playing = s; done(s); return; }
      playing = s;
      el.src = '/data/' + path.split('/').map(encodeURIComponent).join('/');
      el.currentTime = 0;
      o.log(`[music] track ${track}: ${path}`);
      el.play().catch(e => { if (said++ < 3) o.log(`[music] ${path}: ${e}`); done(s); });
    } else if (cmd === STOP) { el.pause(); playing = 0; }
    else if (cmd === PAUSE) el.pause();
    else if (cmd === RESUME && playing) el.play().catch(() => done(playing));
  }
  const timer = setInterval(() => {
    if (!on) return;
    const s = Atomics.load(w, W_SEQ);
    if (s !== seq) { seq = s; command(s); }
  }, 50);
  if (w[W_CMD] === PLAY && seq) command(seq);     // a track asked for before the page listened
  return {
    setVolume(v) { gain.gain.value = Math.max(0, Math.min(1, v)); },
    detach() { on = false; clearInterval(timer); el.pause(); el.removeAttribute('src'); el.load(); gain.disconnect(); },
  };
}
