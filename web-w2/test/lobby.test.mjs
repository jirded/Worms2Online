// node --test web-w2/test/*.test.mjs
// The lobby's rooms (web-w2/lobby.mjs), without sockets: each "page" is a list of what it was sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLobby, cleanPlayer, MAX_MEMBERS } from '../lobby.mjs';

function setup() {
  let n = 0;
  const lobby = createLobby({ id: () => `room${++n}` });
  const page = () => {
    const got = [], p = { got, closed: false };
    const c = lobby.attach(m => got.push(m), () => { p.closed = true; });
    p.say = m => c.onMessage(m);
    p.close = () => c.onClose();
    p.last = t => got.filter(m => m.t === t).at(-1);
    return p;
  };
  return { lobby, page };
}
const tick = () => new Promise(r => setTimeout(r, 150));     // the list goes out a moment after a change

test('a room is made, listed, joined; everybody knows who is in it', async () => {
  const { page } = setup(), a = page(), b = page(), w = page();
  w.say({ t: 'list' });
  assert.deepEqual(w.last('rooms').rooms, []);
  a.say({ t: 'create', name: 'Friday', player: 'Anna', team: { name: 'Alfa', worms: ['A', 'B'], speech: '' } });
  const ja = a.last('joined');
  assert.deepEqual(ja.room, { id: 'room1', name: 'Friday', locked: false, max: MAX_MEMBERS });
  assert.equal(ja.you, ja.host);
  await tick();
  assert.deepEqual(w.last('rooms').rooms, [{ id: 'room1', name: 'Friday', host: 'Anna', players: 1, max: MAX_MEMBERS, locked: false, playing: false, level: '' }]);
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  const jb = b.last('joined');
  assert.deepEqual(jb.members.map(m => m.name), ['Anna', 'Bob']);
  assert.equal(jb.host, ja.you);
  assert.deepEqual(a.last('members').members.map(m => m.name), ['Anna', 'Bob']);
  assert.equal(a.last('members').came, jb.you);
  assert.deepEqual(a.last('members').members[0].team, { name: 'Alfa', worms: ['A', 'B'], speech: '' });
  await tick();
  assert.equal(w.last('rooms').rooms[0].players, 2);
});

test('a room with a password lets in only who knows it', () => {
  const { page } = setup(), a = page(), b = page();
  a.say({ t: 'create', player: 'Anna', password: 'tajne' });
  assert.equal(a.last('joined').room.locked, true);
  assert.equal(a.last('joined').room.name, 'Anna\'s room');
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  assert.equal(b.last('error').code, 'password');
  b.say({ t: 'join', id: 'room1', player: 'Bob', password: 'spatne' });
  assert.equal(b.last('error').code, 'password');
  assert.equal(b.last('joined'), undefined);
  b.say({ t: 'join', id: 'room1', player: 'Bob', password: 'tajne' });
  assert.equal(b.last('joined').room.id, 'room1');
});

test('names: needed, and no two alike in a room (the game tells its players apart by name)', () => {
  const { page } = setup(), a = page(), b = page();
  a.say({ t: 'create', player: '   ' });
  assert.equal(a.last('error').code, 'name');
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'anna' });
  assert.equal(b.last('error').code, 'name');
  b.say({ t: 'join', id: 'nowhere', player: 'Bob' });
  assert.equal(b.last('error').code, 'gone');
  assert.equal(cleanPlayer('  Žluťoučký kůň\u0001 a jeho dlouhé jméno  '), 'Žluťoučký kůň a');   // Latin-1 and central Europe's letters, 16 characters
  assert.equal(cleanPlayer('Иван 😀 Ivan'), 'Ivan');                // what no font of the game has
});

test('only the host sets the match up and starts it; a newcomer gets the match as it is', () => {
  const { page } = setup(), a = page(), b = page(), c = page();
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  a.say({ t: 'state', state: { level: 'x' } });
  assert.deepEqual(b.last('state').state, { level: 'x' });
  assert.equal(a.last('state'), undefined);                    // not back to the host
  b.say({ t: 'state', state: { level: 'mine' } });
  assert.equal(b.last('error').code, 'host');
  c.say({ t: 'join', id: 'room1', player: 'Cyril' });
  assert.deepEqual(c.last('joined').state, { level: 'x' });
  b.say({ t: 'ready', ready: true }); c.say({ t: 'ready', ready: true });
  a.say({ t: 'start', start: { round: 1 } });
  for (const p of [a, b, c]) assert.deepEqual(p.last('start').start, { round: 1 });   // the host too
});

test('a match starts only when everybody who joined has said they are ready', () => {
  const { page } = setup(), a = page(), b = page(), c = page();
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  c.say({ t: 'join', id: 'room1', player: 'Cyril' });
  assert.deepEqual(c.last('joined').members.map(m => m.ready), [false, false, false]);
  a.say({ t: 'start', start: {} });
  assert.equal(a.last('error').code, 'ready');
  assert.match(a.last('error').text, /Bob, Cyril are not ready/);
  assert.equal(b.last('start'), undefined);
  b.say({ t: 'ready', ready: true });
  assert.deepEqual(a.last('members').members.map(m => m.ready), [false, true, false]);
  a.say({ t: 'start', start: {} });
  assert.match(a.last('error').text, /Cyril is not ready/);
  c.say({ t: 'ready', ready: true });
  b.say({ t: 'ready', ready: false });                                       // not after all
  a.say({ t: 'start', start: {} });
  assert.match(a.last('error').text, /Bob is not ready/);
  b.say({ t: 'ready', ready: true });
  a.say({ t: 'start', start: { round: 1 } });                                // the host itself says nothing
  assert.deepEqual(c.last('start').start, { round: 1 });
  a.say({ t: 'start', start: { round: 2 } });                                // the match's next round just goes on
  assert.deepEqual(c.last('start').start, { round: 2 });
});

test('nobody is ready any more when the match is over, or when the host makes it another match', () => {
  const { page } = setup(), a = page(), b = page();
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  b.say({ t: 'ready', ready: true });
  a.say({ t: 'state', state: { level: 'a' } });                              // e.g. Bob's own voices arriving: still ready
  assert.equal(a.last('members').members[1].ready, true);
  a.say({ t: 'state', state: { level: 'b' }, reset: true });                 // another terrain
  assert.equal(b.last('members').members[1].ready, false);
  a.say({ t: 'start', start: {} });
  assert.equal(a.last('error').code, 'ready');
  b.say({ t: 'ready', ready: true });
  a.say({ t: 'start', start: {} });
  a.say({ t: 'idle' });
  assert.equal(b.last('members').members[1].ready, false);
});

test('while a match is played nobody joins; the host says when it is over', async () => {
  const { page } = setup(), a = page(), b = page(), w = page();
  w.say({ t: 'list' });
  a.say({ t: 'create', player: 'Anna' });
  a.say({ t: 'start', start: {} });
  await tick();
  assert.equal(w.last('rooms').rooms[0].playing, true);
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  assert.equal(b.last('error').code, 'playing');
  a.say({ t: 'idle' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  assert.equal(b.last('joined').playing, false);
});

test('who leaves is told of; the host leaving makes the oldest member the host; an empty room is gone', async () => {
  const { lobby, page } = setup(), a = page(), b = page(), c = page();
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  c.say({ t: 'join', id: 'room1', player: 'Cyril' });
  a.close();                                                     // the host's page is gone
  const m = c.last('members');
  assert.deepEqual(m.members.map(x => x.name), ['Bob', 'Cyril']);
  assert.equal(m.host, b.last('joined').you);
  assert.equal(m.went, a.last('joined').you);
  b.say({ t: 'state', state: 1 });                               // Bob is the host now
  assert.equal(c.last('state').state, 1);
  b.say({ t: 'leave' }); c.say({ t: 'leave' });
  assert.equal(lobby.rooms.size, 0);
});

test('a room holds six; chat goes to everybody in it, cut and not too fast', () => {
  const { page } = setup(), pages = Array.from({ length: 7 }, page);
  pages[0].say({ t: 'create', player: 'P0' });
  for (let i = 1; i < 7; i++) pages[i].say({ t: 'join', id: 'room1', player: `P${i}` });
  assert.equal(pages[5].last('joined').members.length, 6);
  assert.equal(pages[6].last('error').code, 'full');
  pages[1].say({ t: 'chat', text: '  ahoj\u0007 ' + 'x'.repeat(400) });
  const m = pages[3].last('chat');
  assert.equal(m.name, 'P1');
  assert.equal(m.text.length, 300);
  assert.ok(m.text.startsWith('ahoj x'));
  for (let i = 0; i < 10; i++) pages[1].say({ t: 'chat', text: `n${i}` });
  assert.equal(pages[3].got.filter(x => x.t === 'chat').length, 5);
});

test('a room made for fewer players holds that many', async () => {
  const { page } = setup(), a = page(), b = page(), c = page(), w = page();
  w.say({ t: 'list' });
  a.say({ t: 'create', player: 'Anna', max: 2 });
  assert.equal(a.last('joined').room.max, 2);
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  c.say({ t: 'join', id: 'room1', player: 'Cyril' });
  assert.equal(c.last('error').code, 'full');
  await tick();
  assert.deepEqual([w.last('rooms').rooms[0].players, w.last('rooms').rooms[0].max], [2, 2]);
  for (const bad of [1, 7, 2.5, '3', null]) {                       // what is not 2 to 6: the most a room holds
    const p = page(); p.say({ t: 'create', player: 'X', max: bad });
    assert.equal(p.last('joined').room.max, MAX_MEMBERS);
  }
});

test('a room is made with its match; the list names its terrain, also when the host changes it', async () => {
  const { page } = setup(), a = page(), b = page(), w = page();
  w.say({ t: 'list' });
  a.say({ t: 'create', player: 'Anna', state: { level: 'levels/import/Hills.dat', match: { teams: [] } } });
  await tick();
  assert.equal(w.last('rooms').rooms[0].level, 'levels/import/Hills.dat');
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  assert.equal(b.last('joined').state.level, 'levels/import/Hills.dat');     // the match it was made with
  a.say({ t: 'state', state: { level: '' } });
  await tick();
  assert.equal(w.last('rooms').rooms[0].level, '');
});

test('a room on the host\'s own terrain: its text reaches the others as it is, the list names it', async () => {
  const { page } = setup(), a = page(), b = page(), w = page();
  w.say({ t: 'list' });
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  const head = '{"w2land":1,"name":"Ostrov","theme":"Forest","water":"Water","cavern":false,"shape":"';
  const land = head + 'Ab+/'.repeat(10000).slice(0, 40000 - head.length - 2) + '"}';   // a terrain's text of 40 000 characters
  assert.equal(land.length, 40000);
  const state = { match: { teams: [] }, level: 'my:Ostrov', rules: '', weapons: '', land, gen: 1 };
  a.say({ t: 'state', state, reset: true });
  assert.deepEqual(b.last('state').state, state);
  await tick();
  assert.equal(w.last('rooms').rooms[0].level, 'my:Ostrov');
  b.say({ t: 'ready', ready: true });
  const start = { game: 'AAAA', level: 'my:Ostrov', players: [1, 2], fastCpu: true, session: {}, land, sum: '0123456789abcdef' };
  a.say({ t: 'start', start });
  assert.deepEqual(b.last('start').start, start);
});

test('a member\'s own voices and worms\' names reach everybody in the room', () => {
  const { page } = setup(), a = page(), b = page();
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'Bob', team: { name: '', worms: ['Bert'], speech: 'Scots' } });
  assert.equal(a.last('members').members[1].team.speech, 'Scots');
  b.say({ t: 'mine', speech: 'Angry Scots' });
  const m = a.last('members');
  assert.deepEqual(m.members[1].team, { name: '', worms: ['Bert'], speech: 'Angry Scots' });   // the worms stay
  assert.equal(m.came, undefined);                                           // nobody came or went
  assert.equal(b.last('members').members[1].team.speech, 'Angry Scots');
  b.say({ t: 'mine', worms: ['Bert', '  Ernie\u0007 ', 'x'.repeat(30), 1, 2, 3, 4, 5, 6] });
  assert.deepEqual(a.last('members').members[1].team, { name: '', worms: ['Bert', 'Ernie', 'x'.repeat(17), '1', '2', '3', '4', '5'], speech: 'Angry Scots' });
  const n = a.got.length;
  b.say({ t: 'mine', speech: 'Angry Scots' });                               // nothing new: nobody is told
  assert.equal(a.got.length, n);
});

test('what is not a message of the lobby closes the connection', () => {
  const { page } = setup(), a = page();
  a.say({ t: 'nonsense' });
  assert.equal(a.closed, true);
});

test('a watcher hears of a room when it is made and when it is gone, and can ask how it is now', () => {
  const heard = [];
  let n = 0;
  const lobby = createLobby({ id: () => `room${++n}`, watch: { made: (id, who, still) => heard.push({ made: id, who, still }), gone: id => heard.push({ gone: id }) } });
  const page = who => { const c = lobby.attach(() => {}, () => {}, who); return { say: m => c.onMessage(m), close: () => c.onClose() }; };
  const a = page('1.2.3.4'), b = page('5.6.7.8');
  a.say({ t: 'create', name: 'Friday', player: 'Anna', max: 2 });
  assert.equal(heard.length, 1);
  assert.equal(heard[0].made, 'room1');
  assert.equal(heard[0].who, '1.2.3.4');
  assert.deepEqual(heard[0].still(), { id: 'room1', name: 'Friday', host: 'Anna', players: 1, max: 2, locked: false, playing: false, level: '' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  assert.equal(heard.length, 1);                                             // joining is not the watcher's business
  assert.equal(heard[0].still().players, 2);
  a.close();
  assert.equal(heard.length, 1);                                             // Bob is still in it
  assert.equal(heard[0].still().host, 'Bob');
  b.say({ t: 'leave' });
  assert.deepEqual(heard[1], { gone: 'room1' });
  assert.equal(heard[0].still(), null);
  // a room with a password is the watcher's to judge: it is told, and sees the lock
  a.say({ t: 'create', player: 'Anna', password: 'secret' });
  assert.equal(heard[2].still().locked, true);
});

const nextCount = () => new Promise(r => setTimeout(r, 1150));   // the count goes out at most once a second
const count = p => { const m = p.last('count'); return m && [m.local, m.online]; };

test('the count: who asks for the list learns how many play, here and online', async () => {
  const { page } = setup(), a = page(), b = page(), w = page();
  w.say({ t: 'list' });
  assert.deepEqual(count(w), [0, 0]);
  a.say({ t: 'game', mode: 'local' });
  a.say({ t: 'game', mode: 'local' });                    // said twice: still one
  b.say({ t: 'game', mode: 'online' });
  await nextCount();
  assert.deepEqual(count(w), [1, 1]);
  assert.equal(w.got.filter(m => m.t === 'count').length, 2, 'a burst is one message');
  const late = page();
  late.say({ t: 'list' });
  assert.deepEqual(count(late), [1, 1]);
  a.say({ t: 'game', mode: null });
  b.close();                                              // a page closed in the middle of its game
  await nextCount();
  assert.deepEqual(count(w), [0, 0]);
});

test('the count: a mode that is none counts as not playing', () => {
  const { page } = setup(), a = page(), w = page();
  for (const mode of ['chess', 5, {}, 'constructor', undefined]) { a.say({ t: 'game', mode: 'local' }); a.say({ t: 'game', mode }); }
  w.say({ t: 'list' });
  assert.deepEqual(count(w), [0, 0]);
  assert.equal(a.closed, false);
});

test('the count: the members of a room are counted while they play, not while they wait', () => {
  const { page } = setup(), a = page(), b = page(), w = page(), w2 = page();
  a.say({ t: 'create', player: 'Anna' });
  b.say({ t: 'join', id: 'room1', player: 'Bob' });
  w.say({ t: 'list' });
  assert.deepEqual(count(w), [0, 0]);
  a.say({ t: 'game', mode: 'online' });
  b.say({ t: 'game', mode: 'online' });
  b.say({ t: 'leave' });                                  // out of the room, its game still runs
  w2.say({ t: 'list' });
  assert.deepEqual(count(w2), [0, 2]);
});
