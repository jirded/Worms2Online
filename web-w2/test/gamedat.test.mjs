// node --test web-w2/test/*.test.mjs   (dev/pagetest.sh)
// game.dat as the page writes it.  The files here are made up: the game's own never enter the repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const g = await loadTs('web-w2/src/gamedat.ts');

/** a file of `size` bytes with a valid header and every byte after it its own offset's low byte */
function fake(size) {
  const d = new Uint8Array(size);
  for (let i = 12; i < size; i++) d[i] = i & 0xff;
  d.set([0x47, 0x41, 0x4d, 0x45]);                                   // "GAME"
  new DataView(d.buffer).setUint32(4, size, true);
  new DataView(d.buffer).setUint32(8, 0x500, true);
  return d;
}
const match = () => ({
  teams: [
    { name: 'Alpha', control: 'human', worms: ['Ada', 'Bob'] },
    { name: 'Beta', control: 'hard', worms: ['Xa', 'Yo', 'Zed', 'Q', 'R', 'S', 'T', 'U'] },
  ],
  wormsPerTeam: 3, energy: 150, turnTime: 45, roundTime: 900, roundsToWin: 1,
});

test('a stock file passes through unchanged', () => {
  const f = fake(g.SIZE);
  assert.deepEqual(g.toStock(f), f);
});

test('W2-Plus\'s file becomes the game\'s own layout', () => {
  const f = fake(g.SIZE_W2PLUS), s = g.toStock(f);
  assert.equal(s.length, 0xcd4);
  assert.equal(new DataView(s.buffer).getUint32(4, true), 0xcd4);
  assert.deepEqual(s.subarray(12, 0xc50), f.subarray(12, 0xc50));     // up to the end of the option block: where it was
  assert.equal(s[0xc50], f[0xc51]);                                   // W2-Plus has a byte of its own before this one
  assert.equal(s[0xc51], f[0xc53]);                                   // ... and another before or after the wins
  assert.deepEqual(s.subarray(0xc52, 0xc58), f.subarray(0xc54, 0xc5a));   // artillery, the word, the byte: two later
  assert.deepEqual(s.subarray(0xc58), f.subarray(0xc5c));             // the seed and the paths: four later
});

test('a W2-Plus file with walking allowed still allows it', () => {
  // the end of the option block as W2-Plus wrote it for a scheme without artillery (the user's file)
  const f = fake(g.SIZE_W2PLUS);
  f.set([0x00, 0x0a, 0x05, 0x02, 0x00, 0x00, 0x90, 0x01, 0x00, 0x00, 0x00, 0x00, 0x44, 0x07, 0x97, 0xba], 0xc50);
  const s = g.toStock(f), dv = new DataView(s.buffer);
  assert.equal(s[0xc52], 0);                                          // artillery: off (taking 4 bytes out at 0xc58 gave 5)
  assert.equal(s[0xc50], 0x0a);
  assert.equal(dv.getUint16(0xc54, true), 400);
  assert.equal(s[0xc56], 0);
  assert.equal(dv.getUint32(0xc58, true), 0xba970744);                // the seed
});

test('what is not a game.dat is refused with a reason', () => {
  assert.match(g.problem(new Uint8Array(100)), /GAME/);
  const v = fake(g.SIZE); new DataView(v.buffer).setUint32(8, 0x400, true);
  assert.match(g.problem(v), /version/);
  assert.match(g.problem(fake(3000)), /bytes/);
  assert.match(g.problem(fake(g.SIZE_W2PLUS).subarray(0, 3000)), /cut short/);
  assert.equal(g.problem(fake(g.SIZE)), null);
  assert.throws(() => g.toStock(new Uint8Array(100)));
});

test('a match written is the match read back', () => {
  const d = g.writeMatch(fake(g.SIZE), match(), 0x12345678);
  const m = g.readMatch(d);
  assert.equal(m.teams.length, 2);
  assert.equal(m.teams[0].name, 'Alpha'); assert.equal(m.teams[0].control, 'human');
  assert.equal(m.teams[1].name, 'Beta'); assert.equal(m.teams[1].control, 'hard');
  assert.deepEqual(m.teams[0].worms, ['Ada', 'Bob', 'Worm 3', 'Worm 4', 'Worm 5', 'Worm 6', 'Worm 7', 'Worm 8']);   // unnamed worms get a name
  assert.deepEqual(m.teams[1].worms, ['Xa', 'Yo', 'Zed', 'Q', 'R', 'S', 'T', 'U']);
  assert.deepEqual([m.wormsPerTeam, m.energy, m.turnTime, m.roundTime, m.roundsToWin], [3, 150, 45, 900, 1]);
});

test('the bytes the game reads are where its code reads them', () => {
  const d = g.writeMatch(fake(g.SIZE), match(), 0x12345678), dv = new DataView(d.buffer);
  assert.equal(d[0x467], 2);                                          // teams
  assert.equal(dv.getInt8(0x468), 0);                                 // a person
  assert.equal(dv.getInt8(0x468 + 0x108), -100);                      // the computer, hard
  assert.equal(String.fromCharCode(...d.subarray(0x46a, 0x46f)), 'Alpha');
  assert.equal(dv.getUint16(0x4ce, true), 150);                       // the first worm's energy
  assert.equal(String.fromCharCode(...d.subarray(0x4d0, 0x4d3)), 'Ada');
  assert.equal(d[0x56e], 3);                                          // worms in play
  assert.equal(dv.getUint16(0xc42, true), 45);
  assert.equal(dv.getUint16(0xc40, true), 900);
  assert.equal(d[0xc51], 1);                                          // one round wins the match
  assert.equal(dv.getUint32(0xc58, true), 0x12345678);
  assert.equal(String.fromCharCode(...d.subarray(0xc6e, 0xc7b)), 'data\\land.dat');
  assert.equal(d[0x10c], 0); assert.equal(d[0xc9e], 0);
});

test('the computer\'s three skills', () => {
  for (const [c, v] of [['easy', -1], ['good', -50], ['hard', -100]]) {
    const m = match(); m.teams[1].control = c;
    const d = g.writeMatch(fake(g.SIZE), m, 1);
    assert.equal(new DataView(d.buffer).getInt8(0x468 + 0x108), v);
    assert.equal(g.readMatch(d).teams[1].control, c);
  }
});

test('the scheme and the bytes not understood stay as the template has them', () => {
  const f = fake(g.SIZE), d = g.writeMatch(f, match(), 1);
  assert.deepEqual(d.subarray(0xa98, 0xc40), f.subarray(0xa98, 0xc40));
  assert.deepEqual(d.subarray(0xc44, 0xc51), f.subarray(0xc44, 0xc51));
  assert.deepEqual(d.subarray(0xc52, 0xc58), f.subarray(0xc52, 0xc58));   // artillery and the rest: the scheme's
  for (let t = 0; t < 6; t++)                                         // every team gets the first team's 48 bytes
    assert.deepEqual(d.subarray(0x468 + t * 0x108 + 0x14, 0x468 + t * 0x108 + 0x44), f.subarray(0x468 + 0x14, 0x468 + 0x44));
  assert.deepEqual(f, fake(g.SIZE));                                  // the template itself is not written to
});

test('teams not playing are empty', () => {
  const d = g.writeMatch(fake(g.SIZE), match(), 1);
  const t = 0x468 + 2 * 0x108;
  assert.equal(d[t], 0); assert.equal(d[t + 2], 0); assert.equal(d[t + 0x68], 0);
});

test('names are cut to 17 characters of code page 1252', () => {
  assert.equal(g.cleanName('  A very long team name indeed  '), 'A very long team ');
  assert.equal(g.cleanName('Žluťoučký kůň'), 'luouký k');          // no Latin-2 letters in the game's code page... á, é, í, ý stay
  assert.equal(g.cleanName('Jiří'), 'Jií');
  assert.equal(g.cleanName('Ála\u0001\u007f'), 'Ála');
  const m = match(); m.teams[0].name = 'x'.repeat(40);
  assert.equal(g.readMatch(g.writeMatch(fake(g.SIZE), m, 1)).teams[0].name, 'x'.repeat(17));
});

test('a match the menu does not allow is refused', () => {
  const bad = f => { const m = match(); f(m); return g.checkMatch(m); };
  assert.equal(g.checkMatch(match()), null);
  assert.match(bad(m => { m.teams.pop(); }), /2 to 6 teams/);
  assert.match(bad(m => { m.teams[0].name = '  '; }), /name/);
  assert.match(bad(m => { m.wormsPerTeam = 9; }), /1 to 8/);
  assert.match(bad(m => { m.wormsPerTeam = 8; m.teams.push({ ...m.teams[0] }); }), /18 worms/);
  assert.match(bad(m => { m.energy = 0; }), /energy/);
  assert.match(bad(m => { m.turnTime = 1; }), /turn/);
  assert.throws(() => { const m = match(); m.teams.pop(); g.writeMatch(fake(g.SIZE), m, 1); });
  assert.throws(() => g.writeMatch(fake(g.SIZE_W2PLUS), match(), 1), /stock/);   // the template must be a stock file
  assert.throws(() => g.writeMatch(fake(g.SIZE), match(), 1, 'x'.repeat(48)), /too long/);
});

test('a later round: the wins so far and the rounds to win are where the game reads them', () => {
  const m = match(); m.roundsToWin = 3;
  const d = g.writeMatch(fake(g.SIZE), m, 1, undefined, [2, 1]);
  assert.equal(d[0x469], 2);                                          // the first team's wins (the byte after who plays it)
  assert.equal(d[0x469 + 0x108], 1);
  assert.equal(d[0x469 + 2 * 0x108], 0);
  assert.equal(d[0xc51], 3);
  assert.equal(g.readMatch(d).roundsToWin, 3);
  assert.match(g.checkMatch({ ...match(), roundsToWin: 0 }), /1 to 9 rounds/);
});

test('the background detail: written when given (0 to 5), else as the template has it', () => {
  const f = fake(g.SIZE);
  assert.equal(g.writeMatch(f, match(), 1)[0xccf], f[0xccf]);
  assert.equal(g.writeMatch(f, match(), 1, undefined, [], 5)[0xccf], 5);
  assert.equal(g.writeMatch(f, match(), 1, undefined, [], 0)[0xccf], 0);
  assert.equal(g.writeMatch(f, match(), 1, undefined, [], 99)[0xccf], 5);
});

test('a team\'s voices: a folder of data\\Wav\\Speech at +0x44 of its record, empty for the default', () => {
  const m = match(); m.teams[1].speech = 'Angry Scots';
  const d = g.writeMatch(fake(g.SIZE), m, 1);
  assert.equal(d[0x468 + 0x44], 0);                                   // the first team: the default
  assert.equal(String.fromCharCode(...d.subarray(0x468 + 0x108 + 0x44, 0x468 + 0x108 + 0x44 + 12)), 'Angry Scots\0');
  assert.deepEqual(g.readMatch(d).teams.map(t => t.speech), ['', 'Angry Scots']);
  assert.equal(d[0x468 + 0x108 + 0x66], 150 & 0xff);                  // the worms after it are where they were
});

test('a sound bank is one folder\'s name, never a path', () => {
  assert.equal(g.cleanSpeech('Classic - Director\'s Cut'), 'Classic - Director\'s Cut');
  assert.equal(g.cleanSpeech(undefined), '');
  for (const bad of ['..', '.', 'a/b', 'a\\b', 'C:x', 'x'.repeat(34), 'tab\there', 'Čeština']) assert.equal(g.cleanSpeech(bad), '', bad);
  const m = match(); m.teams[0].speech = '..\\..\\Effects';
  assert.equal(g.readMatch(g.writeMatch(fake(g.SIZE), m, 1)).teams[0].speech, '');
});
