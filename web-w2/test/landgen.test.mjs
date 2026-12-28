// node --test: the terrain editor's generator, the ground and the terrain file (web-w2/src/landgen.ts).  The themes
// are made in memory (t17-make.mjs, whose head says what their strips hold).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
import { makeDir, makeTheme, T, G1, G2, U1, U2 } from './t17-make.mjs';
const lg = await loadTs('web-w2/src/landgen.ts');
const t17 = await loadTs('web-w2/src/t17.ts');
const land = await loadTs('web-w2/src/land.ts');
const landsrc = await loadTs('web-w2/src/landsrc.ts');

/** the shape's column x made ground from row y0 to row y1 */
const put = (shape, x, y0, y1) => {
  for (let y = y0; y <= y1; y++) shape[y * lg.SHAPE_ROW + (x >> 3)] |= 1 << (x & 7);
};
/** the colour number c of a ground as [r, g, b] */
const rgb = (g, c) => [...g.palette.subarray(c * 3 - 3, c * 3)];
/** the ground's colour at (x, y) as [r, g, b], or null where there is no ground */
const at = (g, x, y) => { const c = g.px[y * lg.LAND_W + x]; return c ? rgb(g, c) : null; };
/** the texture's colour at the terrain's pixel (x, y): text.img (256 x 256) is laid as tiles from the corner */
const tex = (x, y) => T(x % 256, y % 256);
/** the colours of column x from row y0 to row y1 */
const col = (g, x, y0, y1) => Array.from({ length: y1 - y0 + 1 }, (_, i) => at(g, x, y0 + i));
/** what makeTheme() (strips 4 high) makes of a run y0..y1 of 8 rows or more in column x, from row y0 to row y1 */
const run = (x, y0, y1) => Array.from({ length: y1 - y0 + 1 }, (_, i) => {
  const y = y0 + i;
  return y === y0 || y >= y1 - 1 ? null : y === y0 + 1 ? G1 : y === y1 - 2 ? U1 : tex(x, y);
});
/** an empty shape with these runs ([x, y0, y1]) */
function shapeOf(runs) {
  const shape = new Uint8Array(lg.SHAPE_BYTES);
  for (const [x, y0, y1] of runs) put(shape, x, y0, y1);
  return shape;
}
/** a ground of makeTheme(opts) dressed for these runs */
function dressed(runs, opts) {
  const theme = lg.themeOf(makeTheme(opts)), g = lg.newGround(theme);
  lg.dress(g, shapeOf(runs), theme);
  return g;
}

test('the sizes', () => {
  assert.deepEqual([lg.GEN, lg.LAND_W, lg.LAND_H, lg.SHAPE_ROW, lg.SHAPE_BYTES], [1, 1920, 696, 240, 167040]);
});

test('a run of 10 rows: the grass at its top, the texture, the underside at its bottom', () => {
  const g = dressed([[300, 100, 109]]);
  // 100: the strip's empty top takes the ground away; 102: G2 over the strip's empty last row is not drawn;
  // 107: U1 over U2; 108: U2 over the empty last row is taken away; 109: the empty last row takes it away
  assert.deepEqual(col(g, 300, 99, 110), [null, null, G1, tex(300, 102), tex(300, 103), tex(300, 104), tex(300, 105),
    tex(300, 106), U1, null, null, null]);
});

test('a run of 5 rows: the grass and the underside each reach only half way', () => {
  const g = dressed([[300, 100, 104]]);
  assert.deepEqual(col(g, 300, 100, 104), [null, G1, tex(300, 102), null, null]);
});

test('a run from the top row: no grass, and the underside starts a row lower (as the original has it)', () => {
  const g = dressed([[300, 0, 5]]);
  assert.deepEqual(col(g, 300, 0, 6), [tex(300, 0), tex(300, 1), tex(300, 2), tex(300, 3), null, null, null]);
});

test('a run down to the terrain\'s bottom row: no underside', () => {
  const g = dressed([[300, 690, 695]]);
  assert.deepEqual(col(g, 300, 689, 695),
    [null, null, G1, tex(300, 692), tex(300, 693), tex(300, 694), tex(300, 695)]);
});

test('two runs in one column have each its grass and its underside', () => {
  const g = dressed([[300, 50, 60], [300, 200, 210]]);
  assert.deepEqual(col(g, 300, 50, 60), run(300, 50, 60));
  assert.deepEqual(col(g, 300, 200, 210), run(300, 200, 210));
  assert.ok(col(g, 300, 61, 199).every(c => c === null));
});

test('the column 364 is the column 300 but for the texture', () => {
  const g = dressed([[300, 100, 109], [364, 100, 109]]);
  assert.deepEqual(col(g, 300, 100, 109), run(300, 100, 109));
  assert.deepEqual(col(g, 364, 100, 109), run(364, 100, 109));
  assert.notDeepEqual(tex(300, 102), tex(364, 102));
});

test('strips 64 high: the grass and the underside are the strip\'s rows', () => {
  const g = dressed([[300, 100, 399]], { gh: 64, gw: 144 });
  const want = [];
  for (let y = 100; y <= 399; y++) {
    want.push(y === 100 || y >= 398 ? null : y === 101 ? G1 : y <= 161 ? G2 : y === 337 ? U1 : y >= 338 ? U2
      : tex(300, y));
  }
  assert.deepEqual(col(g, 300, 100, 399), want);
});

test('a grass picture with a palette of its own gives the same colours (they are matched by their RGB)', () => {
  const shared = dressed([[300, 100, 109]]), own = dressed([[300, 100, 109]], { ownPalette: true });
  assert.deepEqual(col(own, 300, 99, 110), col(shared, 300, 99, 110));
  assert.equal(shared.palette.length, 9 * 3, 'the texture\'s 5 colours and the grass\'s 4 new ones, none twice');
  assert.equal(own.palette.length, 9 * 3);
});

test('strips with holes: the lowest coloured pixel decides', () => {
  const g = dressed([[300, 100, 199]], { gh: 8, holes: true });
  // the grass G1, 0, G2, G2, 0, G1, 0, 0: above its lowest coloured pixel (row 5) a hole takes the ground away
  assert.deepEqual(col(g, 300, 100, 107), [G1, null, G2, G2, null, tex(300, 105), tex(300, 106), tex(300, 107)]);
  assert.deepEqual(at(g, 300, 150), tex(300, 150));
  // the underside 0, U1, 0, U2, 0, U1, 0, 0 on the rows 192..199: above its first coloured pixel what is there
  // stays; from its lowest coloured pixel down the ground is taken away
  assert.deepEqual(col(g, 300, 192, 199), [tex(300, 192), U1, null, U2, null, null, null, null]);
});

test('an all empty strip column: the grass takes its rows away, the underside leaves them', () => {
  const tdir = t17.readDir(makeTheme()), grass = t17.readImg(tdir.get('grass.img'));
  const data = grass.data.slice();
  for (let y = 0; y < grass.height; y++) data.fill(0, y * grass.width, y * grass.width + 128);
  const theme = lg.themeOf(makeDir({ 'text.img': tdir.get('text.img'),
    'grass.img': t17.writeImg({ ...grass, data }) }));
  const g = lg.newGround(theme);
  lg.dress(g, shapeOf([[300, 100, 109]]), theme);
  assert.deepEqual(col(g, 300, 99, 110), [null, null, null, null, null, tex(300, 104), tex(300, 105), tex(300, 106),
    tex(300, 107), tex(300, 108), tex(300, 109), null]);
});

test('dress of one column changes only that column', () => {
  const theme = lg.themeOf(makeTheme()), g = lg.newGround(theme);
  lg.dress(g, shapeOf([[300, 100, 109], [301, 100, 109]]), theme);
  const before = g.px.slice();
  lg.dress(g, shapeOf([[300, 200, 220], [301, 200, 220]]), theme, 300, 300);
  assert.deepEqual(col(g, 300, 200, 220), run(300, 200, 220));
  assert.ok(col(g, 300, 100, 109).every(c => c === null));
  assert.deepEqual(col(g, 301, 100, 109), run(301, 100, 109));
  for (let i = 0; i < g.px.length; i++) {
    if (g.px[i] !== before[i]) assert.equal(i % lg.LAND_W, 300, `pixel ${i} changed`);
  }
});

test('themeOf refuses a theme the generator cannot use, saying why', () => {
  const good = t17.readDir(makeTheme()), text = good.get('text.img'), grass = good.get('grass.img');
  const pic = (width, height, fill = 1) => t17.writeImg({ bits: 8, width, height, palette: Uint8Array.of(10, 0, 0),
    data: new Uint8Array(width * height).fill(fill) });
  assert.throws(() => lg.themeOf(makeDir({ 'text.img': pic(128, 128), 'grass.img': grass })), /text\.img.*128/);
  assert.throws(() => lg.themeOf(makeDir({ 'text.img': text, 'grass.img': pic(100, 16) })), /grass\.img.*100/);
  assert.throws(() => lg.themeOf(makeDir({ 'text.img': text })), /grass\.img/);
  assert.throws(() => lg.themeOf(makeDir({ 'text.img': pic(256, 256, 2), 'grass.img': grass })), /colour 2/);
  assert.doesNotThrow(() => lg.themeOf(makeTheme()));
});

/** a ground with something of every kind in it: a slope of runs over the whole width and a short run */
function sample() {
  const theme = lg.themeOf(makeTheme()), g = lg.newGround(theme), shape = new Uint8Array(lg.SHAPE_BYTES);
  for (let x = 0; x < lg.LAND_W; x++) put(shape, x, 400 + x % 50, 600);
  put(shape, 300, 100, 109);
  lg.dress(g, shape, theme);
  return g;
}

test('landFile, read back by parseLand: the terrain\'s size, the cavern and every pixel by its colour', () => {
  const g = sample();
  const used = [...new Set(g.px)].filter(c => c).sort((a, b) => b - a);
  for (const cavern of [false, true]) {
    const file = lg.landFile(g, { theme: 'FOREST', water: 'Green', cavern, places: [[10, 20], [30, 40]] });
    const l = land.parseLand(file);
    assert.deepEqual([l.width, l.height, l.cavern], [1920, 696, cavern]);
    assert.deepEqual([...l.palette], used.flatMap(c => rgb(g, c)),
      'only the colours in use, the highest number first');
    const rgba = land.landRgba(l);
    let bad = -1;
    for (let i = 0; i < g.px.length && bad < 0; i++) {
      const c = g.px[i], want = c ? [...rgb(g, c), 255] : [0, 0, 0, 0];
      if (want.some((v, k) => rgba[i * 4 + k] !== v)) bad = i;
    }
    assert.equal(bad, -1, `the first pixel of another colour (x ${bad % 1920}, y ${Math.floor(bad / 1920)})`);
  }
});

test('landFile with no ground at all: still a file parseLand reads (a palette of one black colour)', () => {
  const theme = lg.themeOf(makeTheme()), g = lg.newGround(theme);
  lg.dress(g, new Uint8Array(lg.SHAPE_BYTES), theme);
  const file = lg.landFile(g, { theme: 'FOREST', water: 'Green', cavern: false, places: [] });
  const l = land.parseLand(file);
  assert.deepEqual([l.width, l.height, [...l.palette]], [1920, 696, [0, 0, 0]]);
  assert.ok(l.pixels.every(c => c === 0));
  const p1 = t17.readImg(file, 0x1c), p2 = t17.readImg(file, p1.end), p3 = t17.readImg(file, p2.end);
  assert.ok(p2.data.every(b => b === 0) && p3.data.every(b => b === 0), 'the masks are empty');
});

test('landFile: the head, the four pictures and the two names, laid out as the game\'s', () => {
  const g = sample();
  const file = lg.landFile(g, { theme: 'FOREST', water: 'Green', cavern: true, places: [[10, 20], [30, 40]] });
  const u32 = o => (file[o] | file[o + 1] << 8 | file[o + 2] << 16 | file[o + 3] << 24) >>> 0;
  assert.deepEqual([...file.subarray(0, 4)], [0x4c, 0x4e, 0x44, 0x1a]);
  assert.deepEqual([u32(4), u32(8), u32(12), u32(16), u32(0x14)], [file.length, 1920, 696, 1, 2]);
  assert.deepEqual([u32(0x18), u32(0x1c), u32(0x20), u32(0x24), u32(0x28)], [10, 20, 30, 40, 0]);
  const p1 = t17.readImg(file, 0x2c), p2 = t17.readImg(file, p1.end), p3 = t17.readImg(file, p2.end);
  const p4 = t17.readImg(file, p3.end);
  assert.deepEqual([p1.bits, p1.width, p1.height], [8, 1920, 696]);
  for (const m of [p2, p3]) assert.deepEqual([m.bits, m.width, m.height, m.palette.length], [1, 1920, 696, 0]);
  assert.deepEqual(p3.data, p2.data, 'the pictures 2 and 3 are the same mask');
  let bad = -1;
  for (let i = 0; i < g.px.length && bad < 0; i++) {
    const x = i % 1920, y = Math.floor(i / 1920);
    if ((p2.data[y * 240 + (x >> 3)] >> (x & 7) & 1) !== (g.px[i] ? 1 : 0)) bad = i;
  }
  assert.equal(bad, -1, `the mask is not where the ground is (x ${bad % 1920}, y ${Math.floor(bad / 1920)})`);
  assert.equal(p2.data[101 * 240 + (300 >> 3)], 1 << (300 & 7), 'the lowest bit is the first pixel');
  assert.deepEqual([p4.bits, p4.width, p4.height, p4.data.length], [1, 240, 87, 30 * 87]);
  assert.ok(p4.data.every(b => b === 0), 'the small picture is empty');
  assert.deepEqual([...file.subarray(p4.end)],
    [...Buffer.from('\x11data\\level\\FOREST\x10data\\water\\Green', 'latin1')]);
  assert.deepEqual(land.landThemes(file), { level: 'data\\level\\FOREST', water: 'data\\water\\Green' }, 'read back as the page reads a terrain\'s themes');
});

/** the shape made ground in the columns x0..x1 from row y0 to row y1 (the terrain's last row when not given) */
function block(shape, x0, x1, y0, y1 = lg.LAND_H - 1) {
  for (let x = x0; x <= x1; x++) put(shape, x, y0, y1);
  return shape;
}
/** a plain: the columns x0..x1 ground from row 400 down (makeTheme()'s empty grass row leaves its top at 401) */
const plain = (x0, x1) => block(new Uint8Array(lg.SHAPE_BYTES), x0, x1, 400);
/** the ground of the shape dressed in makeTheme() */
function groundOf(shape) {
  const theme = lg.themeOf(makeTheme()), g = lg.newGround(theme);
  lg.dress(g, shape, theme);
  return g;
}
const placesIn = (shape, seed = 1) => lg.placesOf(groundOf(shape), seed);

test('places on a plain over the whole width: 18 to 32, 24 rows over its top, no two closer than 16', () => {
  assert.deepEqual([lg.PLACES_MIN, lg.PLACES_MAX], [18, 32]);
  const p = placesIn(plain(0, lg.LAND_W - 1));
  assert.ok(p.length >= 18 && p.length <= 32, `${p.length} places`);
  for (const [x, y] of p) {
    assert.equal(y, 377, 'the top is 401');
    assert.ok(x >= 32 && x <= 1887 && x % 4 === 0, `x ${x}`);
  }
  const xs = p.map(([x]) => x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 16, `x ${xs[i - 1]} and ${xs[i]}`);
});

test('the same ground and seed give the same places, another seed others', () => {
  const shape = plain(0, lg.LAND_W - 1);
  assert.deepEqual(placesIn(shape, 1), placesIn(shape.slice(), 1));
  const g = groundOf(shape);
  assert.notDeepEqual(lg.placesOf(g, 1), lg.placesOf(g, 2));
});

test('a plain 600 px wide holds 18 places, one 200 px wide fewer', () => {
  assert.ok(placesIn(plain(600, 1199)).length >= 18);
  const few = placesIn(plain(900, 1099)).length;
  assert.ok(few > 0 && few < 18, `${few} places`);
});

test('no places in an empty shape nor in a shape all ground, and nothing throws', () => {
  assert.deepEqual(placesIn(new Uint8Array(lg.SHAPE_BYTES)), []);
  assert.deepEqual(placesIn(new Uint8Array(lg.SHAPE_BYTES).fill(255)), []);
  const theme = lg.themeOf(makeTheme());
  const r = lg.generate({ theme: 'FOREST', water: 'Green', cavern: false, shape: new Uint8Array(lg.SHAPE_BYTES) },
    theme);
  assert.deepEqual(r.places, []);
  assert.deepEqual([land.parseLand(r.file).width, land.parseLand(r.file).height], [1920, 696]);
});

test('no place under a ceiling 19 rows over the ground', () => {
  assert.deepEqual(placesIn(block(plain(0, lg.LAND_W - 1), 0, lg.LAND_W - 1, 0, 380)), []);
});

test('no place on top of a pillar 4 px wide (a cliff on both sides)', () => {
  assert.deepEqual(placesIn(block(new Uint8Array(lg.SHAPE_BYTES), 500, 503, 300)), []);
});

/** the shape made ground in the columns x0..x1 from the row top(x) down */
function slope(top, x0 = 0, x1 = lg.LAND_W - 1) {
  const shape = new Uint8Array(lg.SHAPE_BYTES);
  for (let x = x0; x <= x1; x++) put(shape, x, top(x), lg.LAND_H - 1);
  return shape;
}

test('a ramp of a row in 8 px over the whole width: 18 places at least, not all at one height', () => {
  const p = placesIn(slope(x => 300 + Math.floor(x / 8)));
  assert.ok(p.length >= 18, `${p.length} places`);
  assert.ok(new Set(p.map(([, y]) => y)).size > 1, 'all at one height');
});

test('a slope of a row a pixel has places, one of two rows a pixel none', () => {
  assert.ok(placesIn(slope(x => 100 + x, 0, 499)).length >= 1);
  assert.deepEqual(placesIn(slope(x => 100 + 2 * x, 0, 249)), []);
});

test('two floors: places on both', () => {
  const shape = block(block(new Uint8Array(lg.SHAPE_BYTES), 0, lg.LAND_W - 1, 300, 330), 0, lg.LAND_W - 1, 500);
  const ys = [...new Set(placesIn(shape).map(([, y]) => y))].sort((a, b) => a - b);
  assert.deepEqual(ys, [277, 477], 'the floors\' tops are 301 and 501');
});

test('shapeSeed is FNV-1a: stable, and another when one bit changes', () => {
  assert.equal(lg.shapeSeed(Buffer.from('foobar')), 0xbf9cf968, 'the standard 32 bit FNV-1a');
  const shape = plain(600, 1199), s = lg.shapeSeed(shape);
  assert.ok(Number.isInteger(s) && s >= 0 && s < 2 ** 32);
  assert.equal(lg.shapeSeed(shape.slice()), s);
  const other = shape.slice();
  other[1000] ^= 1;
  assert.notEqual(lg.shapeSeed(other), s);
});

test('generate: the dressed ground, its file and the places placesOf finds with shapeSeed', () => {
  const theme = lg.themeOf(makeTheme()), shape = plain(600, 1199);
  const r = lg.generate({ theme: 'FOREST', water: 'Green', cavern: true, shape }, theme);
  assert.deepEqual(r.ground.px, groundOf(shape).px);
  assert.deepEqual(r.places, lg.placesOf(r.ground, lg.shapeSeed(shape)));
  assert.ok(r.places.length >= 18);
  const l = land.parseLand(r.file);
  assert.deepEqual([l.width, l.height, l.cavern], [1920, 696, true]);
  assert.deepEqual(r.file,
    lg.landFile(r.ground, { theme: 'FOREST', water: 'Green', cavern: true, places: r.places }));
});

/** a shape with something of every kind: a slope down to the last row (no underside there), a block in the air (its
 *  grass and its underside) and a block from the top row (no grass) */
function fixedShape() {
  const shape = slope(x => 420 + Math.floor(x / 10), 0, 1199);
  block(shape, 1300, 1699, 300, 340);
  block(shape, 1750, 1849, 0, 60);
  return shape;
}

test('the generator\'s output belongs to its version: version 1 makes this file and these places of a fixed shape',
  async () => {
    // When this fails because the generator was changed on purpose, raise GEN in landgen.ts (players' pages of
    // different versions must not start a round together: each makes the room's terrain itself), then write the new
    // version, sum and number of places here.
    const r = lg.generate({ theme: 'FOREST', water: 'Green', cavern: false, shape: fixedShape() },
      lg.themeOf(makeTheme()));
    assert.deepEqual(col(r.ground, 1500, 300, 340), run(1500, 300, 340), 'the block in the air: grass and underside');
    assert.ok(at(r.ground, 1800, 0) && at(r.ground, 600, lg.LAND_H - 1), 'ground on the top row and on the last');
    assert.deepEqual([lg.GEN, r.places.length, await landsrc.fileSum(r.file)], [1, 19, '3efb390f48048afc']);
  });
