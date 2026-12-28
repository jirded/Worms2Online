// node --test web-w2/test/prepare.test.mjs
// What a round needs of the game folder before it starts (src/prepare.ts): the themes its terrain names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { missingTheme } = await loadTs('web-w2/src/prepare.ts');

/** a terrain file that names these two themes (four empty pictures before them, as the game's files have four) */
function land(level, water) {
  const u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255];
  const img = [0x49, 0x4d, 0x47, 0x1a, ...u32(8)];
  const name = n => [n.length, ...Buffer.from(n, 'latin1')];
  return new Uint8Array([0x4c, 0x4e, 0x44, 0x1a, ...u32(0), ...u32(4), ...u32(2), ...u32(0), ...u32(0), ...u32(7), ...img, ...img, ...img, ...img, ...name(level), ...name(water)]);
}
const folder = (...paths) => ({ files: paths.map(p => ({ p, s: 10, m: 0 })) });
const game = folder('Data/LEVEL/FOREST/Level.dir', 'Data/Water/Blue/Water.dir', 'Data/Import/OW/Tmap04/level.dir', 'Data/Import/WWP/Snow/Level.dir');

test('a terrain whose two themes the game folder has lacks nothing, however the file writes their names', () => {
  assert.equal(missingTheme(game, land('Data\\Level\\Forest', 'Data\\Water\\Blue')), null);
  assert.equal(missingTheme(game, land('c:\\nw2\\data\\level\\FOREST', 'c:\\nw2\\data\\water\\BLUE')), null);   // Team17's own folder
  assert.equal(missingTheme(game, land('data\\Import\\OW\\Tmap04', '.\\data\\water\\Blue')), null);
  assert.equal(missingTheme(game, land('Data\\Import\\WWP\\snow', 'data/water/blue')), null);
});

test('a terrain whose level theme the game folder lacks: the file the game would not find', () => {
  assert.equal(missingTheme(game, land('data\\Import\\OW\\Tmap05', 'data\\water\\Blue')), 'data/Import/OW/Tmap05/Level.dir');
  assert.equal(missingTheme(folder('Data/Water/Blue/Water.dir', 'Data/Import/OW/Tmap04/readme.txt'), land('data\\Import\\OW\\Tmap04', 'data\\water\\Blue')),
    'data/Import/OW/Tmap04/Level.dir');
  assert.equal(missingTheme(game, land('c:\\nw2\\data\\level\\HELL', 'data\\water\\Blue')), 'data/level/HELL/Level.dir');
});

test('a terrain whose water the game folder lacks: the file the game would not find', () => {
  assert.equal(missingTheme(game, land('data\\level\\FOREST', '.\\data\\water\\Purple')), 'data/water/Purple/Water.dir');
});

test('a file whose themes cannot be read is not said to lack any', () => {
  assert.equal(missingTheme(game, new Uint8Array(64)), null);
  assert.equal(missingTheme(folder(), land('data\\level\\FOREST', 'x').subarray(0, 60)), null);
});
