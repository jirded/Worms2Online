// The game's link to the relay (runtime/w2_web/w2net_web.c has the block): this worker holds the WebSocket and
// moves frames between it and the block's two rings.  A worker, not the page: the page's timers slow to one a
// second in a tab that is not looked at, and the other players' game would wait for this one's messages.
//
// Block, u32 words: 0 magic 'W2NT', 1 version, 2 state, 3 host, 4 id, 5 out head, 6 out tail, 7 in head, 8 in
// tail, 9 out size, 10 in size; then room[64], the out ring (game -> relay), the in ring.
// state: 0 closed, 1 the game asks for the room, 2 open, 3 the link is gone.
//
// While the link is open the worker also gives the relay signs of life (relay.mjs 'A'), when the server knows them
// (`alive`).  Its timer runs in a tab that is not looked at, but not in a page the device has frozen: that is how the
// relay tells the two apart, and drops the second after a while.  Its word for that, 'X', is for the page, not the game.
// A browser may lose that word (Chrome, back from a freeze, reports only a failed link), so a link that is gone when
// the page comes back from a silence that long means the same.
const MAGIC = 0x544e3257, STATE = 2, HOST = 3, ID = 4, OUT_HEAD = 5, OUT_TAIL = 6, IN_HEAD = 7, IN_TAIL = 8, OUT_SIZE = 9, IN_SIZE = 10;
const HEADER = 48, ROOM = 64;
const ALIVE_MS = 5000;
/** how long the relay lets a page be silent (relay.mjs awayMs), after how long it has surely looked (its sweep), and how
 *  soon after such a silence the end of the link is put down to it (the game gives up some 9 s after it) */
const AWAY_MS = 20000, SWEPT_MS = 22000, BACK_MS = 15000;

self.onmessage = (e: MessageEvent<{ memory: WebAssembly.Memory; ptr: number; url: string; alive: boolean }>) => {
  const { memory, ptr, url, alive } = e.data;
  const buf = memory.buffer as unknown as SharedArrayBuffer;
  const w = new Int32Array(buf, ptr, 12), bytes = new Uint8Array(buf);
  const say = (s: string) => (self as unknown as Worker).postMessage({ t: 'log', s: `[net] ${s}` });
  if (w[0] !== MAGIC) { say('the game\'s network block is not what this page knows'); return; }
  const outSize = w[OUT_SIZE], inSize = w[IN_SIZE], out = ptr + HEADER + ROOM, inn = out + outSize;
  let ws: WebSocket | null = null, sent = 0, got = 0;
  // when the relay last heard from this page (0: not in the room yet), when that ended a silence of AWAY_MS and how long
  // it was (0: none), whether the page was told
  let heard = 0, back = 0, silence = 0, told = false;
  const speaks = () => { const at = Date.now(); if (at - heard > AWAY_MS) { back = at; silence = at - heard; } heard = at; };
  /** whether this page is silent for longer than `ms`, or was until a moment ago */
  const wasAway = (ms: number) => { const at = Date.now(); return alive && !!heard && (at - heard > ms || silence > ms && at - back < BACK_MS); };
  const dropped = (why: string) => {
    if (told) return;
    told = true;
    say(`the relay has dropped this page: ${why}`);
    (self as unknown as Worker).postMessage({ t: 'dropped' });
  };

  const setState = (s: number) => { Atomics.store(w, STATE, s); Atomics.notify(w, STATE); };
  /** the link is gone, unless the game has closed it itself (or opened another) meanwhile */
  const gone = (sock: WebSocket, why: string) => {
    if (ws !== sock) return;
    ws = null;
    const s = Atomics.load(w, STATE);
    if (s === 1 || s === 2) {
      say(`the link is gone: ${why} (${sent} frames sent, ${got} received)`);
      if (wasAway(AWAY_MS)) dropped('the link was gone when it came back from a long silence');
      setState(3);
    }
  };
  function connect() {
    let room = '';
    for (let i = 0; i < ROOM - 1 && bytes[ptr + HEADER + i]; i++) room += String.fromCharCode(bytes[ptr + HEADER + i]);
    const sock = ws = new WebSocket(url);
    sock.binaryType = 'arraybuffer';
    sent = got = heard = back = silence = 0; told = false;
    sock.onopen = () => {
      const f = new Uint8Array(3 + room.length);
      f[0] = 0x4a /* J */; f[1] = w[HOST] ? 1 : 0;
      for (let i = 0; i < room.length; i++) f[2 + i] = room.charCodeAt(i) & 0xff;
      sock.send(f);
    };
    sock.onmessage = m => {
      if (ws !== sock || !(m.data instanceof ArrayBuffer)) return;
      const f = new Uint8Array(m.data);
      if (Atomics.load(w, STATE) === 1) {                        // the answer to the join: 'W' u32 id
        if (f.length < 5 || f[0] !== 0x57) { sock.close(); return; }
        Atomics.store(w, ID, (f[1] | f[2] << 8 | f[3] << 16 | f[4] << 24) | 0);
        say(`joined the room "${room}" as member ${w[ID] >>> 0}${w[HOST] ? ' (host)' : ''}`);
        setState(2);
        heard = Date.now();
        if (alive) { say(`signs of life to the relay every ${ALIVE_MS / 1000} s`); signOfLife(); }
        pump();
        return;
      }
      if (f[0] === 0x58 /* X */) {                                // the link closes next
        dropped('it was silent for too long');
        return;
      }
      const head = Atomics.load(w, IN_HEAD) >>> 0, used = (head - (Atomics.load(w, IN_TAIL) >>> 0)) >>> 0;
      if (f.length + 4 > inSize - used) { say('the game does not take its messages: closing'); sock.close(); return; }
      const len = [f.length & 0xff, (f.length >> 8) & 0xff, (f.length >> 16) & 0xff, f.length >>> 24];
      for (let i = 0; i < 4; i++) bytes[inn + (head + i) % inSize] = len[i];
      const at = (head + 4) % inSize, first = Math.min(f.length, inSize - at);
      bytes.set(f.subarray(0, first), inn + at);
      bytes.set(f.subarray(first), inn);
      Atomics.store(w, IN_HEAD, (head + 4 + f.length) | 0);
      got++;
    };
    sock.onclose = ev => gone(sock, `closed${ev.reason ? ` (${ev.reason})` : ''}`);
    sock.onerror = () => gone(sock, `no connection to ${url}`);
  }
  function signOfLife() {
    if (ws && ws.readyState === WebSocket.OPEN && Atomics.load(w, STATE) === 2) { ws.send(new Uint8Array([0x41 /* A */])); speaks(); }
  }
  /** everything the game has put into the out ring goes to the relay */
  function pump() {
    if (!ws || ws.readyState !== WebSocket.OPEN || Atomics.load(w, STATE) !== 2) return;
    let tail = Atomics.load(w, OUT_TAIL) >>> 0;
    const head = Atomics.load(w, OUT_HEAD) >>> 0;
    while (tail !== head) {
      let n = 0;
      for (let i = 0; i < 4; i++) n |= bytes[out + (tail + i) % outSize] << (8 * i);
      n >>>= 0;
      if (!n || n + 4 > ((head - tail) >>> 0)) { say(`a frame of ${n} bytes in the out ring: closing`); ws.close(); return; }
      const f = new Uint8Array(n), at = (tail + 4) % outSize, first = Math.min(n, outSize - at);
      f.set(bytes.subarray(out + at, out + at + first));
      f.set(bytes.subarray(out, out + n - first), first);
      ws.send(f); speaks();
      sent++;
      tail = (tail + 4 + n) >>> 0;
    }
    Atomics.store(w, OUT_TAIL, tail | 0);
  }
  /** one look at the block: what the game asks, what it has to send */
  function step() {
    const s = Atomics.load(w, STATE);
    if (s === 1 && !ws) connect();
    else if (s === 0 && ws) {
      const sock = ws;
      ws = null; sock.close();
      say(`closed by the game (${sent} frames sent, ${got} received)`);
      // the browser may not have seen yet that the link is dead: only a silence that the relay cannot have missed counts
      if (wasAway(SWEPT_MS)) dropped('the game closed the link after a long silence');
    }
    else if (s === 2) pump();
  }
  // woken by the game (it notifies the state and the out head when it writes them); a timer besides, for browsers
  // without Atomics.waitAsync and for whatever a wake-up misses
  const waitAsync = (Atomics as unknown as { waitAsync?: (a: Int32Array, i: number, v: number, ms: number) => { async: boolean; value: Promise<string> | string } }).waitAsync;
  const watch = (index: number) => {
    if (!waitAsync) return;
    const again = () => { step(); const r = waitAsync(w, index, Atomics.load(w, index), 1000); if (r.async) void (r.value as Promise<string>).then(again); else setTimeout(again, 0); };
    again();
  };
  watch(OUT_HEAD); watch(STATE);
  setInterval(step, waitAsync ? 50 : 4);
  if (alive) setInterval(signOfLife, ALIVE_MS);
  step();
};
