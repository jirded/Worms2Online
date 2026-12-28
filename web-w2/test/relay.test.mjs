// node --test web-w2/test/*.test.mjs
// The relay's members who go silent (web-w2/relay.mjs sweep), without sockets and without waiting: each "member" is
// a list of the frames it was sent, and the clock is a number the test moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../relay.mjs';

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const J = (room, host = false) => Buffer.from(`J${host ? '\x01' : '\0'}${room}\0`, 'latin1'), P = name => Buffer.from(`P${name}\0`, 'latin1');
const A = Buffer.from('A'), D = (to, data) => Buffer.concat([Buffer.from('D'), u32(to), Buffer.from(data)]);
const L = id => Buffer.concat([Buffer.from('L'), u32(id)]);

function setup(t) {
  let clock = 1000;
  const lines = [], relay = createRelay({ now: () => clock, awayMs: 20000, log: s => lines.push(s) });
  t.after(() => relay.stop());
  /** a connection; what happens to it is in `got`, in order: a frame's Buffer, or 'closed' */
  const connect = () => {
    const got = [], m = { got };
    const c = relay.attach(f => got.push(f), () => got.push('closed'));
    m.say = f => c.onFrame(f);
    m.gone = () => c.onClose();                 // its socket has closed
    m.closed = () => got.includes('closed');
    m.kinds = () => got.map(f => f === 'closed' ? f : String.fromCharCode(f[0])).join(' ');
    return m;
  };
  /** a member with a player; what the joining brought is forgotten */
  const member = (name, host) => { const m = connect(); m.say(J('room', host)); m.say(P(name)); m.id = m.got[0].readUInt32LE(1); return m; };
  const forget = (...ms) => { for (const m of ms) m.got.length = 0; };
  return { relay, lines, connect, member, forget, pass: ms => { clock += ms; } };
}

test('a member that gave a sign of life and is silent for more than 20 s is dropped, and the others are told', t => {
  const { relay, lines, member, forget, pass } = setup(t), a = member('Anna'), b = member('Bob');
  forget(a, b);
  b.say(A);
  pass(20001);
  relay.sweep();
  assert.equal(b.kinds(), 'X closed');                                 // told first, then closed
  assert.equal(b.got[0].length, 1);
  assert.deepEqual(a.got, [L(b.id)]);
  assert.ok(lines.includes(`member ${b.id} of "room": silent for 20 s, dropped`), lines.join('\n'));
  // a frozen page's socket may take minutes to close: nobody has waited for it, and nothing happens twice
  b.gone();
  relay.sweep();
  assert.equal(a.got.length, 1);
  assert.equal(b.got.length, 2);
  assert.deepEqual([...relay.rooms.get('room').members.keys()], [a.id]);
});

test('exactly 20 s of silence is not too long', t => {
  const { relay, member, forget, pass } = setup(t), a = member('Anna'), b = member('Bob');
  forget(a, b);
  b.say(A);
  pass(20000);
  relay.sweep();
  assert.deepEqual([a.got, b.got], [[], []]);
});

test('a member that never gave a sign of life (an old page, the native build) may be silent', t => {
  const { relay, member, forget, pass } = setup(t), a = member('Anna'), b = member('Bob');
  b.say(D(0, 'x'));
  forget(a, b);
  pass(60000);
  relay.sweep();
  assert.deepEqual([a.got, b.got], [[], []]);
});

test('any frame is a sign of life after the first A', t => {
  const { relay, member, pass } = setup(t), both = member('Anna'), data = member('Bob');
  both.say(A); data.say(A);
  for (let i = 0; i < 12; i++) {
    pass(5000);
    both.say(i % 2 ? A : D(0, 'x'));
    data.say(D(0, 'x'));                                               // and only data from this one
    relay.sweep();
  }
  assert.ok(!both.closed() && !data.closed());
  assert.equal(relay.rooms.get('room').members.size, 2);
});

test('A is passed on to nobody and answered with nothing', t => {
  const { member, forget } = setup(t), a = member('Anna'), b = member('Bob');
  forget(a, b);
  b.say(A);
  assert.deepEqual([a.got, b.got], [[], []]);
  b.say(D(0, 'x'));
  assert.equal(a.kinds(), 'D');
});

test('A without a room closes, like any frame', t => {
  const { connect } = setup(t), c = connect();
  c.say(A);
  assert.equal(c.kinds(), 'closed');
});

test('A counts in the limit of frames a second', t => {
  const { member } = setup(t), a = member('Anna');
  for (let i = 0; i < 400; i++) a.say(A);
  assert.ok(a.closed());
});

test('two members dropped in one sweep: the third is told of both', t => {
  const { relay, member, forget, pass } = setup(t), a = member('Anna'), b = member('Bob'), c = member('Cyril');
  for (const m of [a, b, c]) m.say(A);
  pass(15000);
  c.say(A);
  forget(a, b, c);
  pass(5001);
  relay.sweep();
  assert.ok(a.closed() && b.closed() && !c.closed());
  assert.deepEqual(c.got, [L(a.id), L(b.id)]);
  assert.equal(a.kinds(), 'X closed');
  assert.match(b.kinds(), /X closed$/);
});

test('the host dropped: the next member with a player is the host', t => {
  const { relay, connect, member, forget, pass } = setup(t), a = member('Anna', true), n = connect(), b = member('Bob'), c = member('Cyril');
  n.say(J('room'));                                                    // in the room, but without a player yet
  forget(a, n, b, c);
  a.say(A);
  pass(20001);
  relay.sweep();
  assert.deepEqual([a.kinds(), n.kinds(), b.kinds(), c.kinds()], ['X closed', 'L', 'L H', 'L']);
  assert.equal(relay.rooms.get('room').host, b.id);
});

test('the host and the next one dropped in one sweep: the one after them is the host', t => {
  const { relay, member, forget, pass } = setup(t), a = member('Anna', true), b = member('Bob'), c = member('Cyril');
  a.say(A); b.say(A);
  forget(a, b, c);
  pass(20001);
  relay.sweep();
  assert.ok(a.closed() && b.closed());
  assert.equal(c.kinds(), 'L L H');
  assert.equal(relay.rooms.get('room').host, c.id);
});

test('the last member dropped: the room is gone', t => {
  const { relay, member, pass } = setup(t), a = member('Anna');
  a.say(A);
  pass(20001);
  relay.sweep();
  assert.ok(a.closed());
  assert.equal(relay.rooms.size, 0);
});

test('a sweep that comes late (the server itself stood still) drops nobody, and the silence is counted anew', t => {
  const { relay, member, pass } = setup(t), a = member('Anna');
  a.say(A);
  relay.sweep();
  pass(60000);
  relay.sweep();
  assert.ok(!a.closed());
  for (let i = 0; i < 10; i++) { pass(2000); relay.sweep(); }
  assert.ok(!a.closed());                                              // 20 s after the late sweep
  pass(2000);
  relay.sweep();
  assert.ok(a.closed());
});

test('the computer\'s clock put forward is nobody\'s silence', t => {
  const real = Date.now, got = [];
  let ahead = 0;
  Date.now = () => real() + ahead;                                     // before the relay takes its clock
  const relay = createRelay();
  t.after(() => { Date.now = real; relay.stop(); });
  const c = relay.attach(f => got.push(f), () => got.push('closed'));
  c.onFrame(J('room')); c.onFrame(A);
  ahead = 3600000;
  relay.sweep();
  assert.ok(!got.includes('closed'));
});

test('the relay sweeps by itself every 2 s, keeps no process alive for it, and stop() ends it', t => {
  const timers = [], real = { set: globalThis.setInterval, clear: globalThis.clearInterval };
  t.after(() => { globalThis.setInterval = real.set; globalThis.clearInterval = real.clear; });
  globalThis.setInterval = (fn, ms) => { const x = { fn, ms, unref() { x.free = true; return x; } }; timers.push(x); return x; };
  globalThis.clearInterval = x => { x.ended = true; };
  const { relay, member, pass } = setup(t), b = member('Bob');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 2000);
  assert.ok(timers[0].free);
  b.say(A);
  pass(20001);
  timers[0].fn();
  assert.ok(b.closed());
  assert.ok(!timers[0].ended);
  relay.stop();
  assert.ok(timers[0].ended);
});
