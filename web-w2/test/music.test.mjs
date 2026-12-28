// node --test web-w2/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const m = await loadTs('web-w2/src/music.ts');

test('the tracks of a game folder: by number, .ogg before .flac, whatever the case', () => {
  const t = m.tracksOf(['music/Track03.flac', 'music/Track03.ogg', 'Music/TRACK04.FLAC', 'music/Track11.ogg', 'music/readme.txt',
                        'music/sub/Track05.ogg', 'Data/Wav/Track06.ogg', 'music/Track00.ogg', 'music/Track99.ogg']);
  assert.deepEqual([...t.entries()].sort((a, b) => a[0] - b[0]), [[3, 'music/Track03.ogg'], [4, 'Music/TRACK04.FLAC'], [11, 'music/Track11.ogg']]);
});

test('.ogg wins whichever comes first', () => {
  assert.equal(m.tracksOf(['music/Track07.ogg', 'music/Track07.flac']).get(7), 'music/Track07.ogg');
  assert.equal(m.tracksOf(['music/Track07.flac', 'music/Track07.ogg']).get(7), 'music/Track07.ogg');
});

test('no music folder, no tracks', () => {
  assert.equal(m.tracksOf(['Data/game.dat', 'worms2.exe']).size, 0);
});

/** an <audio> element that only writes down what is done to it; `refuse`: no gesture is going on.  As in WebKit only a play
 *  that would be heard is refused then; a muted one of nothing is ended by the pause() after it, gesture or not */
class FakeAudio extends EventTarget {
  static made = [];
  static refuse = false;
  constructor() { super(); this.did = []; this.muted = false; this.src = ''; this.currentTime = 0; FakeAudio.made.push(this); }
  play() {
    this.did.push(`play${this.muted ? ' muted' : ''} ${this.src}`);
    const why = this.muted ? 'AbortError' : FakeAudio.refuse ? 'NotAllowedError' : null;
    return why ? Promise.reject(Object.assign(new Error(why), { name: why })) : Promise.resolve();
  }
  pause() { this.did.push('pause'); }
  load() {}
  removeAttribute() { this.src = ''; }
}
function withFakeAudio(t) {
  const was = globalThis.Audio;
  Object.assign(FakeAudio, { made: [], refuse: false });
  globalThis.Audio = FakeAudio;
  t.after(() => { globalThis.Audio = was; });
}
/** the browser's word on whether a gesture is going on; undefined: a browser that does not say */
function withActivation(t, userActivation) {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userActivation } });
  t.after(() => { if (was) Object.defineProperty(globalThis, 'navigator', was); else delete globalThis.navigator; });
}

test('the music\'s element is unlocked by a play of nothing, muted, stopped at once and heard after', t => {
  withFakeAudio(t);
  const el = m.unlockedMusic();
  assert.deepEqual(el.did, ['play muted ', 'pause']);
  assert.equal(el.muted, false);
});

test('made outside a gesture the element is there all the same, and nothing is said', async t => {
  withFakeAudio(t);
  FakeAudio.refuse = true;
  const el = m.unlockedMusic();
  await new Promise(r => setTimeout(r));                   // a refusal nobody took would fail this test
  assert.equal(el.muted, false);
});

test('an element unlocked in a tap before the round is kept for it, one at most, and each round has its own', t => {
  withFakeAudio(t); withActivation(t, { isActive: true });
  m.keepMusic(); m.keepMusic();                            // Ready, not ready after all, Ready
  assert.equal(FakeAudio.made.length, 1);
  const before = [...FakeAudio.made[0].did], first = m.takeMusic();
  assert.equal(first, FakeAudio.made[0]);
  assert.deepEqual(first.did, before);                     // nothing more is done to it: there is no tap now
  const second = m.takeMusic();                            // none was kept: made as the round starts
  assert.notEqual(second, first);
  assert.deepEqual(second.did, ['play muted ', 'pause']);
  m.keepMusic();
  assert.ok(![first, second].includes(m.takeMusic()));     // a played one belongs to its round's AudioContext for good
});

test('a touch that is no gesture keeps no element: the next one that is makes it', t => {
  const touch = { isActive: false };
  withFakeAudio(t); withActivation(t, touch);
  FakeAudio.refuse = true;
  m.keepMusic(); m.keepMusic();                            // the ends of two drags
  assert.equal(FakeAudio.made.length, 0);
  touch.isActive = true; FakeAudio.refuse = false;
  m.keepMusic();
  assert.equal(FakeAudio.made.length, 1);
  touch.isActive = false;
  m.keepMusic();
  assert.equal(m.takeMusic(), FakeAudio.made[0]);          // the unlocked one stays, and is there without a gesture
  assert.equal(FakeAudio.made.length, 1);
});

test('a later touch repeats the unlocking of the element kept, and leaves the one that plays alone', async t => {
  const touch = { isActive: true };
  withFakeAudio(t); withActivation(t, touch);
  const playing = m.takeMusic(), did = [...playing.did];
  m.keepMusic();                                           // the browser may have left this one locked
  m.keepMusic();
  const spare = FakeAudio.made[1];
  assert.deepEqual(spare.did, ['play muted ', 'pause', 'play muted ', 'pause']);
  assert.equal(spare.muted, false);
  touch.isActive = false;
  m.keepMusic();
  assert.equal(spare.did.length, 4);                       // no gesture: nothing is done
  await new Promise(r => setTimeout(r));                   // a refusal nobody took would fail this test
  assert.deepEqual(playing.did, did);
  assert.equal(FakeAudio.made.length, 2);
  assert.equal(m.takeMusic(), spare);
});

test('a browser that does not say whether a gesture is going on: every touch counts as one', t => {
  withFakeAudio(t); withActivation(t, undefined);
  m.keepMusic(); m.keepMusic();
  assert.equal(FakeAudio.made.length, 1);
  assert.equal(m.takeMusic(), FakeAudio.made[0]);
});

test('the element kept is dropped when no round is to come', t => {
  withFakeAudio(t); withActivation(t, { isActive: true });
  m.keepMusic(); m.dropMusic();
  assert.equal(FakeAudio.made[0].did.at(-1), 'pause');
  assert.notEqual(m.takeMusic(), FakeAudio.made[0]);
  m.dropMusic();                                           // none kept: nothing to do
});

test('the game\'s track plays through the element it was given, through the page\'s AudioContext', async t => {
  withFakeAudio(t);
  const el = new FakeAudio(), routed = [], node = { gain: { value: 0 }, connect: to => to, disconnect() {} };
  const context = { destination: {}, createGain: () => node, createMediaElementSource: e => { routed.push(e); return node; } };
  const memory = { buffer: new SharedArrayBuffer(256) }, w = new Uint32Array(memory.buffer);
  w.set([0x554d3257, 1, 1, 1, 3]);                         // the player's block: "play track 3" asked already
  const music = await m.attachMusic({ memory, registered: async () => ({ ptr: 0 }) }, new Map([[3, 'music/Track03.ogg']]), { element: el, context, volume: 0.5, log() {} });
  t.after(() => music.detach());
  assert.deepEqual(routed, [el]);
  assert.deepEqual(el.did, ['play /data/music/Track03.ogg']);
  assert.equal(FakeAudio.made.length, 1);
});
