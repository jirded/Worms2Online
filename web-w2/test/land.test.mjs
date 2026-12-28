// node --test: the terrain file's reading (web-w2/src/land.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const l = await loadTs('web-w2/src/land.ts');

/** a terrain file of w x h with these places, palette (RGB triplets) and pixels, laid out as the game's are */
function fake({ w = 4, h = 2, cavern = 1, places = [[1, 2], [3, 4]], palette = [10, 20, 30, 40, 50, 60], pixels = [0, 1, 2, 0, 2, 2, 1, 0], bits = 8, flags = 0x80 } = {}) {
  const img = [0x49, 0x4d, 0x47, 0x1a, 0, 0, 0, 0, 0, bits, flags, palette.length / 3, 0, ...palette, w & 255, w >> 8, h & 255, h >> 8, ...pixels];
  img[4] = img.length & 255; img[5] = img.length >> 8;
  const u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255];
  const head = [0x4c, 0x4e, 0x44, 0x1a, ...u32(0), ...u32(w), ...u32(h), ...u32(cavern), ...u32(places.length), ...places.flatMap(([x, y]) => [...u32(x), ...u32(y)]), ...u32(7)];
  return new Uint8Array([...head, ...img, 0x49, 0x4d, 0x47, 0x1a, 0, 0]);
}

test('a terrain file gives its size, whether it is a cavern, its palette and its pixels', () => {
  const t = l.parseLand(fake());
  assert.deepEqual([t.width, t.height, t.cavern], [4, 2, true]);
  assert.deepEqual([...t.palette], [10, 20, 30, 40, 50, 60]);
  assert.deepEqual([...t.pixels], [0, 1, 2, 0, 2, 2, 1, 0]);
  assert.equal(l.parseLand(fake({ cavern: 0, places: [] })).cavern, false);
});

test('the picture: colour 0 is see-through, colour i the palette\'s entry i-1', () => {
  const rgba = l.landRgba(l.parseLand(fake()));
  assert.deepEqual([...rgba.subarray(0, 12)], [0, 0, 0, 0, 10, 20, 30, 255, 40, 50, 60, 255]);
  assert.equal(rgba.length, 4 * 2 * 4);
});

test('a colour above the palette is left see-through, not read from beyond it', () => {
  const rgba = l.landRgba(l.parseLand(fake({ pixels: [3, 1, 0, 0, 0, 0, 0, 255] })));
  assert.deepEqual([...rgba.subarray(0, 4)], [0, 0, 0, 0]);
  assert.deepEqual([...rgba.subarray(28, 32)], [0, 0, 0, 0]);
});

test('what is not a terrain file this page can show is refused with the reason', () => {
  assert.throws(() => l.parseLand(new Uint8Array(64)), /LND/);
  assert.throws(() => l.parseLand(fake({ bits: 1 })), /1 bits/);
  assert.throws(() => l.parseLand(fake({ flags: 0xc0 })), /flags 0xc0/);
  assert.throws(() => l.parseLand(fake().subarray(0, 60)), /cut short/);      // in its palette
  assert.throws(() => l.parseLand(fake().subarray(0, 70)), /cut short/);      // in its pixels
  assert.throws(() => l.parseLand(fake().subarray(0, 40)), /no picture/);
  const wrong = fake(); wrong[0x18 + 16 + 4 + 13 + 6] = 9;               // the picture's width
  assert.throws(() => l.parseLand(wrong), /size/);
});

/** a terrain file whose end is as the game's: four pictures (here empty ones), then these bytes */
function withEnd(end, { places = [[1, 2]] } = {}) {
  const u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255];
  const img = n => [0x49, 0x4d, 0x47, 0x1a, ...u32(8 + n), ...new Array(n).fill(0)];
  return new Uint8Array([0x4c, 0x4e, 0x44, 0x1a, ...u32(0), ...u32(4), ...u32(2), ...u32(0), ...u32(places.length),
    ...places.flatMap(([x, y]) => [...u32(x), ...u32(y)]), ...u32(7), ...img(5), ...img(0), ...img(3), ...img(9), ...end]);
}
const named = (...names) => names.flatMap(n => [n.length, ...Buffer.from(n, 'latin1')]);

test('a terrain file names its two themes at its end, as the file writes them', () => {
  assert.deepEqual(l.landThemes(withEnd(named('data\\Import\\OW\\Tmap04', 'data\\water\\Purple'))),
    { level: 'data\\Import\\OW\\Tmap04', water: 'data\\water\\Purple' });
  assert.deepEqual(l.landThemes(withEnd(named('c:\\nw2\\data\\level\\FOREST', '.\\data\\water\\Blue'), { places: [] })),
    { level: 'c:\\nw2\\data\\level\\FOREST', water: '.\\data\\water\\Blue' });
});

test('the themes of a terrain whose later pictures have no mark (W2-Plus\'s imported ones) are read too', () => {
  // as Levels/Import's files are: after the first picture nothing starts with "IMG", then the two names
  const file = withEnd([...new Array(300).fill(0), ...named('data\\Import\\OW\\Tmap04', 'data\\water\\Purple')]);
  file.set([0, 0, 0, 0], 0x18 + 8 + 4 + 13);                                          // the second picture's mark is gone
  assert.deepEqual(l.landThemes(file), { level: 'data\\Import\\OW\\Tmap04', water: 'data\\water\\Purple' });
});

test('an end that reads as two names in two ways names no themes', () => {
  // the space of the second name is also the length of what follows it, and the first name's space of what
  // lies between the two
  const end = named('data\\level\\ ' + 'y'.repeat(29), 'xx ' + 'z'.repeat(32));
  assert.equal(l.landThemes(withEnd(end)), null);
});

test('a file whose end is not two names gives no themes, and nothing is read from beyond it', () => {
  assert.equal(l.landThemes(new Uint8Array(64)), null);                              // not a terrain file
  assert.equal(l.landThemes(fake()), null);                                          // its second picture is cut short
  assert.equal(l.landThemes(withEnd([])), null);                                     // no names at all
  assert.equal(l.landThemes(withEnd(named('data\\level\\FOREST'))), null);           // one name only
  assert.equal(l.landThemes(withEnd([...named('data\\level\\FOREST'), 40, 0x61, 0x62])), null);   // the second cut short
  assert.equal(l.landThemes(withEnd(named('data\\level\\FOREST', ''))), null);       // an empty name
  assert.equal(l.landThemes(withEnd(named('data\\level\\\x01', 'data\\water\\Blue'))), null);     // not a name
});
