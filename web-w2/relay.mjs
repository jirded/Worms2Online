// The relay of network matches: rooms whose members' frames it passes on.  The game's DirectPlay
// (runtime/w2/dplay.c) is a member through a link (runtime/w2/w2net.h has the frames).
//
//   node web-w2/relay.mjs [--port 8096] [--quiet]      the relay alone, for the native build (TCP, each frame
//                                                      with its u32 length before it)
//   import { createRelay } from './relay.mjs'          the page's server: relay.ws(req, socket, head) takes a
//                                                      WebSocket (each binary message a frame), relay.tcp(socket)
//                                                      a native build's connection; both meet in the same rooms
//
// Frames (one byte of kind, numbers little endian, strings end in 0):
//   from a member  'J' u8 host, room     join the room (made when it is not there); answered 'W' u32 id
//                  'P' name              my player exists: the others get 'R', I get an 'R' for each of theirs
//                  'D' u32 to, data      passed on as 'D' u32 from, u32 to, data (to 0: every other member)
//                  'A'                   a sign of life, passed on to nobody
//   to a member    'W' u32 id            you are in, under this number (never 0)
//                  'R' u32 id, name      a member's player
//                  'L' u32 id            a member with a player is gone
//                  'H'                   you are the host now (the member who joined as host is gone)
//                  'X'                   you were silent for too long and are out of the room; the link closes
//
// A phone freezes a page that is put away (another app, a locked screen) but keeps its connections open, and the
// others' games would wait for it.  So a member that has once sent an 'A' says something at least every awayMs
// (any frame will do), or is dropped like one whose link closed.  Who never sends an 'A' is left alone: a page
// from before this rule, the native build.
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { acceptWs } from './ws.mjs';

const u32 = (b, o) => b.readUInt32LE(o);
const cstr = (b, o) => { const e = b.indexOf(0, o); return b.toString('latin1', o, e < 0 ? b.length : e); };
function frame(kind, ...parts) {
  const bufs = [Buffer.from(kind, 'latin1')];
  for (const p of parts) {
    if (typeof p === 'number') { const b = Buffer.alloc(4); b.writeUInt32LE(p >>> 0); bufs.push(b); }
    else if (typeof p === 'string') bufs.push(Buffer.from(p + '\0', 'latin1'));
    else bufs.push(p);
  }
  return Buffer.concat(bufs);
}

export const MAX_FRAME = 16384, MAX_MEMBERS = 16;
/** how often the relay looks for members that have gone silent, and how long after the last look it was the server
 *  itself that stood still (its computer slept): the members' frames of that time are still to be read */
const SWEEP_MS = 2000, LATE_MS = 10000;

/** `roomOk(name)`: whether a room of that name may be made (the public server: only the names the lobby's pages
 *  make up); `maxRooms`; `rate`: frames a second a member may send (twice that in a burst): a game sends some
 *  twenty, and a member that floods is dropped; `awayMs`: how long a member that gives signs of life may be
 *  silent; `now`: the clock, one that nobody sets (the tests have their own).  stop() ends the relay's timer. */
export function createRelay({ log = () => {}, roomOk = () => true, maxRooms = 500, rate = 200, awayMs = 20000, now = () => performance.now() } = {}) {
  /** room name -> { members: Map<id, member>, next: number, host: id | 0 } */
  const rooms = new Map();

  /** a new connection: give it the way to send a frame to it and to close it; hand it the frames that come */
  function attach(send, close) {
    // alive: it has sent an 'A'; seen: when its last frame came, of any kind
    const me = { send, close, onClose, room: null, name: null, id: 0, frames: 0, bytes: 0, alive: false, seen: now() };
    let tokens = 2 * rate;
    const others = () => [...me.room.members.values()].filter(m => m !== me);

    function onFrame(b) {
      if (!b.length || b.length > MAX_FRAME) return close();
      const at = now();
      tokens = Math.min(2 * rate, tokens + (at - me.seen) * rate / 1000) - 1; me.seen = at;
      if (tokens < 0) { log(`member ${me.id}${me.room ? ` of "${me.room.name}"` : ''}: too many frames, dropped`); return close(); }
      const kind = String.fromCharCode(b[0]);
      if (kind === 'J') {
        if (me.room || b.length < 3) return close();
        const name = cstr(b, 2).slice(0, 63) || 'worms2';
        let room = rooms.get(name);
        if (!room && (!roomOk(name) || rooms.size >= maxRooms)) { log(`room "${name}" is not made (${rooms.size} rooms)`); return close(); }
        if (!room) rooms.set(name, room = { name, members: new Map(), next: 1, host: 0 });
        if (room.members.size >= MAX_MEMBERS) { log(`room "${name}" is full`); return close(); }
        me.room = room; me.id = room.next++;
        room.members.set(me.id, me);
        if (b[1] && !room.host) room.host = me.id;
        log(`room "${name}": member ${me.id} joined${b[1] ? ' as host' : ''} (${room.members.size} in it)`);
        return send(frame('W', me.id));
      }
      if (!me.room) return close();
      if (kind === 'P') {
        me.name = cstr(b, 1).slice(0, 63);
        log(`room "${me.room.name}": member ${me.id} plays as "${me.name}"`);
        for (const m of others()) {
          if (m.name !== null) send(frame('R', m.id, m.name));
          m.send(frame('R', me.id, me.name));
        }
      } else if (kind === 'D') {
        if (b.length < 5) return close();
        const to = u32(b, 1), out = frame('D', me.id, to, b.subarray(5));
        me.frames++; me.bytes += b.length - 5;
        if (to === 0) for (const m of others()) m.send(out);
        else me.room.members.get(to)?.send(out);
      } else if (kind === 'A') me.alive = true;
      else { log(`member ${me.id}: a frame of unknown kind ${JSON.stringify(kind)}`); close(); }
    }

    function onClose() {
      const room = me.room;
      if (!room) return;
      me.room = null;
      room.members.delete(me.id);
      log(`room "${room.name}": member ${me.id} left after ${me.frames} messages, ${me.bytes} bytes (${room.members.size} in it)`);
      if (me.name !== null) for (const m of room.members.values()) m.send(frame('L', me.id));
      if (room.host === me.id) {
        const next = [...room.members.values()].filter(m => m.name !== null).sort((a, b) => a.id - b.id)[0];
        room.host = next ? next.id : 0;
        if (next) { next.send(frame('H')); log(`room "${room.name}": member ${next.id} is the host now`); }
      }
      if (!room.members.size) rooms.delete(room.name);
    }
    return { onFrame, onClose };
  }

  let swept = null;                                              // when the last sweep was
  /** drops the members that gave signs of life and are silent for longer than awayMs */
  function sweep() {
    const at = now(), late = swept !== null && at - swept > LATE_MS;
    swept = at;
    for (const m of [...rooms.values()].flatMap(r => [...r.members.values()])) {
      if (late) { m.seen = at; continue; }
      if (!m.alive || at - m.seen <= awayMs) continue;
      log(`member ${m.id} of "${m.room.name}": silent for ${awayMs / 1000} s, dropped`);
      m.send(frame('X'));
      m.close();
      m.onClose();                                               // now: a frozen page's socket may take minutes to close
    }
  }
  const timer = setInterval(sweep, SWEEP_MS);
  timer.unref();

  /** a TCP connection of the native build: frames with their u32 length before them */
  function tcp(socket) {
    let buf = Buffer.alloc(0), open = true;
    socket.setNoDelay(true);
    const m = attach(
      f => { if (open) { const h = Buffer.alloc(4); h.writeUInt32LE(f.length); socket.write(Buffer.concat([h, f])); } },
      () => { open = false; socket.destroy(); });
    socket.on('data', d => {
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      while (open && buf.length >= 4) {
        const n = u32(buf, 0);
        if (!n || n > MAX_FRAME) { open = false; socket.destroy(); return; }
        if (buf.length < 4 + n) break;
        m.onFrame(buf.subarray(4, 4 + n));
        buf = buf.subarray(4 + n);
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => { open = false; m.onClose(); });
  }

  /** a WebSocket of the page (an HTTP server's 'upgrade'): each binary message is a frame */
  function ws(req, socket, head) {
    let m = null;
    const c = acceptWs(req, socket, head, { max: MAX_FRAME, onMessage: (f, text) => { if (text) c.close(); else m.onFrame(f); }, onClose: () => m?.onClose() });
    if (c) m = attach(f => c.send(f), () => c.close());
  }

  return { attach, tcp, ws, rooms, sweep, stop: () => clearInterval(timer) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), at = a.indexOf('--port');
  const port = at >= 0 ? +a[at + 1] : 8096;
  const relay = createRelay({ log: a.includes('--quiet') ? undefined : s => console.log(new Date().toISOString().slice(11, 23), s) });
  net.createServer(s => relay.tcp(s)).listen(port, '127.0.0.1', () => console.log(`relay: tcp://127.0.0.1:${port}`));
}
