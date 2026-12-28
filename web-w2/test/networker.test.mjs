// node --test web-w2/test/*.test.mjs
// The net worker's signs of life, and what it tells the page when its link ends (web-w2/src/net-worker.ts), without a
// browser: a made-up WebSocket and game block, timers called by hand, and a clock the test moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

let clock = 1e6, sock = null, timers = [], posts = [];
Date.now = () => clock;
Atomics.waitAsync = undefined;                 // the worker then lives by its timers alone
globalThis.setInterval = (fn, ms) => { timers.push({ fn, ms }); return 0; };
globalThis.self = { postMessage: m => posts.push(m) };
globalThis.WebSocket = class {
  static OPEN = 1;
  constructor() { sock = this; this.readyState = 1; this.sent = []; }
  send(f) { this.sent.push(String.fromCharCode(f[0])); }
  close() { this.readyState = 3; }
};
await loadTs('web-w2/src/net-worker.ts');

/** a worker whose link is open, or (`joined` false) still waits for the relay's answer to its join */
function open(alive, joined = true) {
  timers = []; posts = [];
  const memory = { buffer: new SharedArrayBuffer(4096) }, w = new Int32Array(memory.buffer, 0, 12);
  w.set([0x544e3257, 1, 1, 0, 0, 0, 0, 0, 0, 1024, 1024]);
  self.onmessage({ data: { memory, ptr: 0, url: 'ws://x', alive } });
  const get = (...bytes) => sock.onmessage({ data: new Uint8Array(bytes).buffer });
  sock.onopen();
  if (joined) get(0x57, 1, 0, 0, 0);
  return {
    get, state: () => w[2], ringed: () => w[7], dropped: () => posts.filter(p => p.t === 'dropped').length,
    tick: ms => { for (const x of timers) if (!ms || x.ms === ms) x.fn(); },
    /** time passes with the timers running, a second at a time */
    live(s) { for (let i = 0; i < s; i++) { clock += 1000; for (const x of timers) if (x.ms < 1000 || i % (x.ms / 1000) === 0) x.fn(); } },
    /** time passes in a frozen page */
    frozen(s) { clock += s * 1000; },
    /** the game closes its session */
    closes() { w[2] = 0; for (const x of timers) if (x.ms < 1000) x.fn(); },
    lost() { sock.readyState = 3; sock.onerror(); sock.onclose({ reason: '' }); },
  };
}

test('signs of life only to a server that knows them', () => {
  open(true).live(10);
  assert.deepEqual(sock.sent, ['J', 'A', 'A', 'A']);
  open(false).live(10);
  assert.deepEqual(sock.sent, ['J']);
});

test('the relay\'s word that the page is dropped goes to the page, not to the game, and once', () => {
  const l = open(true);
  l.frozen(25);
  l.get(0x58);
  l.lost();
  assert.deepEqual([l.dropped(), l.ringed(), l.state()], [1, 0, 3]);
});

test('a page back from a long freeze whose link is gone was dropped, though the relay\'s word never came', () => {
  let l = open(true);
  l.frozen(25);
  l.lost();                                    // the link's end is seen before any timer runs
  assert.equal(l.dropped(), 1);
  l = open(true);
  l.frozen(25);
  l.tick();                                    // or after
  l.lost();
  assert.equal(l.dropped(), 1);
  l = open(true);
  for (let i = 0; i < 25; i++) { l.frozen(1); l.tick(4); }        // woken now and then, but nothing sent
  l.lost();
  assert.equal(l.dropped(), 1);
});

test('a link lost for another reason is not the player\'s absence', () => {
  let l = open(true);
  l.live(60);
  l.lost();
  assert.deepEqual([l.dropped(), l.state()], [0, 3]);
  l = open(true);
  l.frozen(10);
  l.lost();
  assert.equal(l.dropped(), 0);
  l = open(true);
  l.frozen(21);                                // back just before the relay looked
  l.live(30);
  l.lost();
  assert.equal(l.dropped(), 0);
  l = open(false);                             // an old server drops nobody for it
  l.frozen(25);
  l.lost();
  assert.equal(l.dropped(), 0);
});

test('the game back from a long freeze that gives up before the link\'s end is seen: dropped all the same', () => {
  let l = open(true);
  l.frozen(25);
  l.closes();
  l.lost();
  assert.equal(l.dropped(), 1);
  l = open(true);
  l.frozen(25);
  l.live(12);                                  // the socket still looks open, and signs of life go into it
  l.closes();
  assert.equal(l.dropped(), 1);
});

test('a game that closes its session was not dropped after a shorter silence, or one long past', () => {
  for (const [away, then] of [[0, 60], [10, 0], [21, 0], [21, 3], [25, 30]]) {     // 21: perhaps before the relay looked
    const l = open(true);
    l.frozen(away);
    l.live(then);
    l.closes();
    assert.equal(l.dropped(), 0, `away ${away} s, then ${then} s`);
  }
});

test('nobody is dropped from a room not joined yet', () => {
  let l = open(true, false);
  l.frozen(25);
  l.lost();
  assert.deepEqual([l.dropped(), l.state()], [0, 3]);
  l = open(true, false);
  l.frozen(25);
  l.closes();
  assert.equal(l.dropped(), 0);
});
