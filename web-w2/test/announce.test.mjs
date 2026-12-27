// node --test web-w2/test/*.test.mjs
// A room's announcement on Discord (web-w2/announce.mjs), without Discord and without waiting: what would be
// sent is a list, the clock and the timers are the test's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnnouncer, roomMessage, ANNOUNCE_AFTER, ANNOUNCE_GAP, ANNOUNCE_EACH } from '../announce.mjs';

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abc-DEF_ghi';
const room = (over = {}) => ({ id: 'room1', name: 'Friday', host: 'Anna', players: 1, max: 6, locked: false, playing: false, level: '', ...over });

function setup(over = {}) {
  const sent = [], logged = [], timers = [];
  let clock = 1000000, n = 0;
  const a = createAnnouncer({
    webhook: HOOK, site: 'worms.example', log: s => logged.push(s), now: () => clock,
    send: async (method, url, body) => { sent.push({ method, url, body }); if (over.fail) throw new Error('POST answered 500'); return method === 'POST' ? { id: `msg${++n}` } : null; },
    later: (fn, ms) => { const t = { fn, ms, off: false }; timers.push(t); return t; },
    cancel: t => { t.off = true; },
    ...over.opts,
  });
  /** the timers that are due go off; then what they started is let finish */
  const fire = async () => { for (const t of timers.splice(0)) if (!t.off) t.fn(); await new Promise(r => setImmediate(r)); };
  return { a, sent, logged, timers, fire, pass: ms => { clock += ms; } };
}

test('a room\'s words: the names as code spans, the link to join it', () => {
  assert.equal(roomMessage(room(), 'worms.example'),
    'A room is waiting for players: `Friday`, made by `Anna` (1 of 6 in it).\nJoin: <https://worms.example/?room=room1>');
  assert.equal(roomMessage(room(), ''), 'A room is waiting for players: `Friday`, made by `Anna` (1 of 6 in it).');
  // whatever a visitor typed stays inside its span: no link, no mention, no way out of it
  const m = roomMessage(room({ name: '`@everyone` https://spam.example  **x**', host: '``' }), '');
  assert.equal(m, 'A room is waiting for players: `\'@everyone\' https://spam.example **x**`, made by `\'\'` (1 of 6 in it).');
  assert.equal(roomMessage(room({ name: '   ' }), '').includes('`?`'), true);
});

test('a public room is announced a while after it was made, and nobody is mentioned', async () => {
  const { a, sent, timers, fire } = setup();
  a.made('room1', '1.2.3.4', () => room());
  assert.equal(sent.length, 0);
  assert.equal(timers[0].ms, ANNOUNCE_AFTER);
  await fire();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].url, `${HOOK}?wait=true`);
  assert.equal(sent[0].body.content, roomMessage(room(), 'worms.example'));
  assert.deepEqual(sent[0].body.allowed_mentions, { parse: [] });
});

test('not announced: a room with a password, a full one, one being played in, one that is gone by then', async () => {
  for (const still of [() => room({ locked: true }), () => room({ players: 6 }), () => room({ playing: true }), () => null]) {
    const { a, sent, fire } = setup();
    a.made('room1', '1.2.3.4', still);
    await fire();
    assert.equal(sent.length, 0);
  }
  // gone before its time: the timer is called off
  const { a, sent, timers, fire } = setup();
  a.made('room1', '1.2.3.4', () => room());
  await a.gone('room1');
  assert.equal(timers[0].off, true);
  await fire();
  assert.equal(sent.length, 0);
});

test('a room that is gone takes its announcement with it', async () => {
  const { a, sent, fire } = setup();
  a.made('room1', '1.2.3.4', () => room());
  await fire();
  await a.gone('room1');
  assert.deepEqual(sent.map(s => [s.method, s.url]), [['POST', `${HOOK}?wait=true`], ['DELETE', `${HOOK}/messages/msg1`]]);
  await a.gone('room1');                                  // once
  assert.equal(sent.length, 2);
});

test('the channel is not a visitor\'s to fill: one room in a while, and one of an address in a longer while', async () => {
  const { a, sent, logged, fire, pass } = setup();
  a.made('room1', '1.2.3.4', () => room());
  await fire();
  a.made('room2', '5.6.7.8', () => room({ id: 'room2' }));          // somebody else, at once: too soon after the first
  await fire();
  assert.equal(sent.length, 1);
  assert.match(logged.at(-1), /room2: not announced/);
  pass(ANNOUNCE_GAP);
  a.made('room3', '5.6.7.8', () => room({ id: 'room3' }));          // later: announced
  await fire();
  assert.equal(sent.length, 2);
  pass(ANNOUNCE_GAP);
  a.made('room4', '1.2.3.4', () => room({ id: 'room4' }));          // the first address again: not yet
  await fire();
  assert.equal(sent.length, 2);
  pass(ANNOUNCE_EACH);
  a.made('room5', '1.2.3.4', () => room({ id: 'room5' }));
  await fire();
  assert.equal(sent.length, 3);
});

test('Discord failing is a line in the log, nothing more; the webhook\'s address is never in it', async () => {
  const { a, sent, logged, fire } = setup({ fail: true });
  a.made('room1', '1.2.3.4', () => room());
  await fire();
  assert.equal(sent.length, 1);
  assert.match(logged.at(-1), /announcement of room room1 failed \(POST answered 500\)/);
  await a.gone('room1');                                  // there is no message to take away
  assert.equal(sent.length, 1);
  assert.equal(logged.some(l => l.includes('abc-DEF_ghi')), false);
});

test('the server stopping takes every announcement away, and calls off the ones to come', async () => {
  const { a, sent, timers, fire, pass } = setup();
  a.made('room1', '1.2.3.4', () => room());
  await fire();
  pass(ANNOUNCE_GAP);
  a.made('room2', '5.6.7.8', () => room({ id: 'room2' }));
  await a.end();
  assert.equal(timers[0].off, true);
  assert.deepEqual(sent.map(s => s.method), ['POST', 'DELETE']);
});

test('without a webhook there is no announcer, and what is not a webhook\'s address is not posted to', () => {
  assert.equal(createAnnouncer({}), null);
  assert.equal(createAnnouncer({ webhook: '' }), null);
  const logged = [];
  for (const bad of ['https://example.com/api/webhooks/1/x', 'http://discord.com/api/webhooks/1/x', 'https://discord.com/api/webhooks/1/x?wait=true', 'https://discord.com.evil.example/api/webhooks/1/x'])
    assert.equal(createAnnouncer({ webhook: bad, log: s => logged.push(s) }), null);
  assert.equal(logged.length, 4);
  assert.equal(logged.some(l => l.includes('http')), false);
  assert.notEqual(createAnnouncer({ webhook: 'https://discordapp.com/api/webhooks/1/x' }), null);
});
