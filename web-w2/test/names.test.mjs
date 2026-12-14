// node --test web-w2/test/*.test.mjs   (dev/pagetest.sh)
// The random names of worms (web-w2/src/names.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const n = await loadTs('web-w2/src/names.ts'), g = await loadTs('web-w2/src/gamedat.ts');

test('every name is one the game can show and a worm can have, and no two are alike', () => {
  for (const name of n.WORM_NAMES) assert.equal(g.cleanName(name), name, name);     // code page 1252, at most 17, no spaces around
  assert.equal(new Set(n.WORM_NAMES.map(s => s.toLowerCase())).size, n.WORM_NAMES.length);
  assert.ok(n.WORM_NAMES.length >= 100);
});

test('eight different names, others each time', () => {
  const a = n.randomWorms(), b = n.randomWorms();
  assert.equal(a.length, 8);
  assert.equal(new Set(a).size, 8);
  for (const name of a) assert.ok(n.WORM_NAMES.includes(name));
  assert.notDeepEqual(a, b);                                   // 8 of 120 in order: the same twice is as good as never
});

test('the draw follows the random numbers it is given, to their ends', () => {
  assert.deepEqual(n.randomWorms(3, () => 0), n.WORM_NAMES.slice(0, 3));
  assert.deepEqual(n.randomWorms(2, () => 0.999999), [n.WORM_NAMES.at(-1), n.WORM_NAMES.at(-2)]);
  assert.equal(n.randomWorms(8, () => 1).length, 8);          // a generator that says 1 does not break it
  assert.equal(n.randomWorms(500).length, n.WORM_NAMES.length);   // no more names than there are
});
