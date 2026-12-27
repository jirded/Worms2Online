// node --test web-w2/test/online.test.mjs
// A room's match on the host's own terrain (src/online.ts): what the host's state carries, what a guest makes of
// a state it is sent (another player's data: checked before anything is made of it), and when a guest cannot say
// it is ready.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { sharedOf, landIn, guestLevel, terrainProblem, matchKeyOf } = await loadTs('web-w2/src/online.ts');
const { packLand, packedBytes, ONLINE_MAX } = await loadTs('web-w2/src/landsrc.ts');
const { SHAPE_BYTES } = await loadTs('web-w2/src/landgen.ts');

const menu = { match: { teams: [], wormsPerTeam: 4, energy: 100, turnTime: 45, roundTime: 900, roundsToWin: 1 }, level: 'my:abcdefghijkl', rules: 'Options/a.opt', weapons: 'Weapons/b.wep', music: 50, display: {} };
const flat = await packLand({ name: 'Ostrov', theme: 'Forest', water: 'Water', cavern: false, shape: new Uint8Array(SHAPE_BYTES).fill(255, 400 * 240) });
function noise(n, seed = 1) {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; a[i] = seed >>> 24; }
  return a;
}
const heavy = await packLand({ name: 'Šum', theme: 'Forest', water: 'Water', cavern: false, shape: noise(SHAPE_BYTES) });
const GEN_SAYS = 'This room\'s terrain needs another version of the page: load the page again.';

test('sharedOf: a terrain of the game folder is shared as before', () => {
  const s = sharedOf({ ...menu, level: 'levels/import/Hills.dat' }, null, 1);
  assert.deepEqual(s, { match: menu.match, level: 'levels/import/Hills.dat', rules: 'Options/a.opt', weapons: 'Weapons/b.wep' });
});

test('sharedOf: one\'s own terrain goes with its text, the generator\'s version, and a level that names it', () => {
  const s = sharedOf(menu, { name: 'Ostrov', text: flat }, 1);
  assert.deepEqual(s, { match: menu.match, level: 'my:Ostrov', rules: 'Options/a.opt', weapons: 'Weapons/b.wep', land: flat, gen: 1 });
  assert.equal(sharedOf({ ...menu, level: 'room:' }, { name: 'Ostrov', text: flat }, 7).gen, 7);
});

test('sharedOf: a terrain too heavy for a room is never put into the state', () => {
  assert.ok(packedBytes(heavy) > ONLINE_MAX);
  const s = sharedOf(menu, { name: 'Šum', text: heavy }, 1);
  assert.equal(s.land, undefined);
  assert.equal(s.gen, undefined);
  assert.equal(s.level, 'my:Šum');
});

test('landIn: what a guest holds of the host\'s state; what is no terrain\'s text is held as nothing to read', () => {
  assert.equal(landIn({ level: 'levels/import/Hills.dat' }), null);
  assert.equal(landIn({ level: 'my:Ostrov', land: '' }), null);
  assert.equal(landIn({ level: 'my:Ostrov', land: null }), null);
  assert.deepEqual(landIn({ level: 'my:Ostrov', land: flat }), { name: 'Ostrov', text: flat });
  assert.deepEqual(landIn({ level: 'my:Ostrov', land: 5 }), { name: 'Ostrov', text: '' });
  assert.deepEqual(landIn({ level: 'my:Ostrov', land: { shape: 'x' } }), { name: 'Ostrov', text: '' });
  assert.deepEqual(landIn({ level: 'my:Ostrov', land: 'x'.repeat(400001) }), { name: 'Ostrov', text: '' });
  assert.equal(landIn({ level: 'my:Ostrov', land: 'x'.repeat(400000) }).text.length, 400000);
  assert.deepEqual(landIn({ level: 7, land: flat }), { name: '', text: flat });
});

test('guestLevel: a state with a terrain puts the menu on the terrain held, one without lets the held one go', () => {
  const calls = [], takeLand = l => { calls.push(l); return l ? 'room:' : ''; };
  assert.equal(guestLevel({ level: 'my:Ostrov', land: flat }, takeLand), 'room:');
  assert.equal(guestLevel({ level: 'levels/import/Hills.dat' }, takeLand), 'levels/import/Hills.dat');
  assert.deepEqual(calls, [{ name: 'Ostrov', text: flat }, null]);
});

test('terrainProblem: a guest cannot say Ready to a terrain made by another generator, refused, or not made yet', () => {
  assert.equal(terrainProblem(null, 1, null), null);
  assert.equal(terrainProblem({ level: 'levels/import/Hills.dat' }, 2, undefined), null);   // no terrain: no version to match
  assert.equal(terrainProblem({ level: 'my:Ostrov', land: flat, gen: 1 }, 1, null), null);
  assert.equal(terrainProblem({ level: 'my:Ostrov', land: flat, gen: 1 }, 2, null), GEN_SAYS);
  assert.equal(terrainProblem({ level: 'my:Ostrov', land: flat }, 1, null), GEN_SAYS);
  assert.equal(terrainProblem({ level: 'my:Ostrov', land: flat, gen: '1' }, 1, null), GEN_SAYS);
  assert.equal(terrainProblem({ level: 'my:Ostrov', land: flat, gen: 2 }, 2, null), null);
  assert.equal(terrainProblem({ level: 'my:Ostrov', land: flat, gen: 1 }, 1, 'This terrain file is damaged.'), 'This terrain file is damaged.');
  assert.equal(terrainProblem({ level: 'my:Ostrov', land: flat, gen: 1 }, 1, undefined), 'The room\'s terrain is being made…');
});

test('matchKeyOf: another terrain of one\'s own, even of the same name, is another match', () => {
  const a = sharedOf(menu, { name: 'Ostrov', text: flat }, 1);
  const b = sharedOf(menu, { name: 'Ostrov', text: flat.replace('"cavern":false', '"cavern":true') }, 1);
  assert.equal(a.level, b.level);
  assert.notEqual(matchKeyOf(a), matchKeyOf(b));
  assert.equal(matchKeyOf(a), matchKeyOf(sharedOf(menu, { name: 'Ostrov', text: flat }, 1)));
  const game = sharedOf({ ...menu, level: '' }, null, 1);
  assert.notEqual(matchKeyOf(a), matchKeyOf(game));
  assert.equal(matchKeyOf(game), matchKeyOf({ ...game, match: { ...game.match, teams: [{ name: 'x' }] } }));   // the teams are not the key
});
