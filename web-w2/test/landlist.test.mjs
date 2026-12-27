// node --test web-w2/test/landlist.test.mjs
// The view "My terrains" (src/landlist.ts): the name a terrain is saved to a file under.  The view itself is
// built in the page and checked in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { landFileName } = await loadTs('web-w2/src/landlist.ts');

test('a terrain is saved under its name, made safe for a file name', () => {
  assert.equal(landFileName('Island'), 'Island.w2land');
  assert.equal(landFileName('Mein Gelände 2'), 'Mein Gelände 2.w2land');      // letters of any language stay
  assert.equal(landFileName('Můj_terén-3'), 'Můj_terén-3.w2land');
  assert.equal(landFileName('a/b\\c:d*e?"<>|.f'), 'abcdef.w2land');           // what a file system refuses goes
  assert.equal(landFileName('  ../Hills  '), 'Hills.w2land');
});

test('a name with nothing safe left is "terrain"', () => {
  assert.equal(landFileName(''), 'terrain.w2land');
  assert.equal(landFileName('...///'), 'terrain.w2land');
  assert.equal(landFileName('   '), 'terrain.w2land');
});
