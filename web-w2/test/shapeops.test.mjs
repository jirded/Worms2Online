// node --test: drawing into a terrain's shape (web-w2/src/shapeops.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const s = await loadTs('web-w2/src/shapeops.ts');
const g = await loadTs('web-w2/src/landgen.ts');
const { LAND_W, LAND_H, SHAPE_BYTES } = g;

const empty = () => new Uint8Array(SHAPE_BYTES);
const count = shape => { let n = 0; for (let y = 0; y < LAND_H; y++) for (let x = 0; x < LAND_W; x++) n += s.getBit(shape, x, y) ? 1 : 0; return n; };
/** a one pixel thick rectangular frame, corners inclusive */
function frame(shape, x0, y0, x1, y1) {
  s.stroke(shape, x0, y0, x1, y0, 0, true); s.stroke(shape, x0, y1, x1, y1, 0, true);
  s.stroke(shape, x0, y0, x0, y1, 0, true); s.stroke(shape, x1, y0, x1, y1, 0, true);
}

test('the brushes', () => assert.deepEqual([...s.BRUSHES], [6, 14, 30, 60]));

test('disc sets the pixels within the radius and returns the changed columns', () => {
  const sh = empty();
  assert.deepEqual(s.disc(sh, 100, 100, 6, true), [94, 106]);
  assert.ok(s.getBit(sh, 100, 100) && s.getBit(sh, 105, 100) && s.getBit(sh, 106, 100));
  assert.ok(!s.getBit(sh, 107, 100) && !s.getBit(sh, 93, 100) && !s.getBit(sh, 100, 107));
  assert.ok(!s.getBit(sh, 105, 105), '(5, 5) is 50 > 36 away');
  let n = 0; for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) if (x * x + y * y <= 36) n++;
  assert.equal(count(sh), n);
});

test('disc at the corner stays inside the picture, and also at the far corner', () => {
  const sh = empty();
  assert.deepEqual(s.disc(sh, 0, 0, 6, true), [0, 6]);
  assert.ok(s.getBit(sh, 0, 0) && s.getBit(sh, 6, 0) && s.getBit(sh, 0, 6));
  assert.deepEqual(s.disc(sh, LAND_W - 1, LAND_H - 1, 6, true), [LAND_W - 7, LAND_W - 1]);
  assert.ok(s.getBit(sh, LAND_W - 1, LAND_H - 1));
  assert.equal(s.disc(sh, -50, 100, 6, true), null, 'wholly outside');
});

test('disc with on false clears; a disc that changes nothing gives null', () => {
  const sh = empty();
  s.disc(sh, 100, 100, 10, true);
  assert.equal(s.disc(sh, 100, 100, 6, true), null);
  assert.deepEqual(s.disc(sh, 100, 100, 10, false), [90, 110]);
  assert.equal(count(sh), 0);
  assert.equal(s.disc(sh, 100, 100, 10, false), null);
});

test('the range holds only the columns that really changed', () => {
  const sh = empty();
  s.disc(sh, 100, 100, 6, true);
  const before = sh.slice();
  const got = s.disc(sh, 103, 100, 6, true);
  const cols = [];
  for (let x = 0; x < LAND_W; x++) for (let y = 0; y < LAND_H; y++) if (s.getBit(sh, x, y) !== s.getBit(before, x, y)) { cols.push(x); break; }
  assert.deepEqual(got, [cols[0], cols[cols.length - 1]]);
  assert.ok(got[0] > 94 && got[1] === 109, 'not the whole width of the brush');
});

test('stroke sets a capsule between two points', () => {
  const sh = empty();
  assert.deepEqual(s.stroke(sh, 10, 50, 200, 50, 6, true), [4, 206]);
  assert.ok(s.getBit(sh, 100, 50) && s.getBit(sh, 100, 55) && s.getBit(sh, 100, 45));
  assert.ok(!s.getBit(sh, 100, 57) && !s.getBit(sh, 3, 50) && !s.getBit(sh, 207, 50));
  assert.equal(s.stroke(sh, 10, 50, 200, 50, 6, true), null);
});

test('stroke: a diagonal, a point (a disc) and ends outside the picture', () => {
  const sh = empty();
  s.stroke(sh, 10, 10, 110, 110, 3, true);
  assert.ok(s.getBit(sh, 60, 60) && s.getBit(sh, 62, 60) && !s.getBit(sh, 70, 60));
  const a = empty(), b = empty();
  s.stroke(a, 300, 300, 300, 300, 14, true); s.disc(b, 300, 300, 14, true);
  assert.deepEqual(a, b);
  const c = empty();
  assert.deepEqual(s.stroke(c, -100, 20, 50, 20, 4, true), [0, 54]);
  assert.ok(s.getBit(c, 0, 20) && s.getBit(c, 54, 20) && !s.getBit(c, 55, 20));
  assert.equal(s.stroke(c, -100, -100, -50, -50, 4, true), null);
});

test('stroke matches the brute force capsule', () => {
  const sh = empty();
  const [ax, ay, bx, by, r] = [30, 40, 90, 75, 9];
  s.stroke(sh, ax, ay, bx, by, r, true);
  const dx = bx - ax, dy = by - ay;
  for (let y = 20; y < 100; y++) for (let x = 10; x < 120; x++) {
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const d2 = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
    if (Math.abs(d2 - r * r) < 1e-6) continue;
    assert.equal(s.getBit(sh, x, y), d2 < r * r, `(${x}, ${y})`);
  }
});

test('flood fills the inside of a frame and does not leak', () => {
  const sh = empty();
  frame(sh, 100, 100, 150, 130);
  const before = count(sh);
  assert.deepEqual(s.flood(sh, 120, 110, true), [101, 149]);
  assert.equal(count(sh), 51 * 31, 'the whole box is ground now');
  assert.ok(!s.getBit(sh, 99, 110) && !s.getBit(sh, 151, 110) && !s.getBit(sh, 120, 99) && !s.getBit(sh, 120, 131));
  assert.ok(before < count(sh));
});

test('flood does not pass a diagonal gap (4-connected)', () => {
  const sh = empty();
  // a diamond ring |dx| + |dy| = 5 touches itself only diagonally
  for (let y = -5; y <= 5; y++) { const dx = 5 - Math.abs(y); s.disc(sh, 100 + dx, 100 + y, 0, true); s.disc(sh, 100 - dx, 100 + y, 0, true); }
  s.flood(sh, 100, 100, true);
  assert.ok(s.getBit(sh, 100, 100) && s.getBit(sh, 103, 101));
  assert.ok(!s.getBit(sh, 100, 90) && !s.getBit(sh, 94, 100) && !s.getBit(sh, 96, 96), 'nothing leaked out of the ring');
});

test('flood with on false clears a connected piece of ground only', () => {
  const sh = empty();
  s.disc(sh, 100, 100, 20, true); s.disc(sh, 300, 100, 20, true);
  assert.deepEqual(s.flood(sh, 100, 100, false), [80, 120]);
  assert.ok(!s.getBit(sh, 100, 100) && s.getBit(sh, 300, 100));
});

test('flood on a pixel that already has the value, or outside, gives null', () => {
  const sh = empty();
  s.disc(sh, 100, 100, 5, true);
  assert.equal(s.flood(sh, 100, 100, true), null);
  assert.equal(s.flood(sh, 10, 10, false), null);
  assert.equal(s.flood(sh, -1, 10, true), null);
  assert.equal(s.flood(sh, 10, LAND_H, true), null);
  assert.equal(s.flood(sh, LAND_W, 0, true), null);
});

test('flood of the whole empty picture is whole and fast', () => {
  const sh = empty();
  const t0 = performance.now();
  assert.deepEqual(s.flood(sh, 5, 5, true), [0, LAND_W - 1]);
  const ms = performance.now() - t0;
  assert.equal(count(sh), LAND_W * LAND_H);
  // measured about 50 ms; the bound only guards against a pathological implementation, not a slow machine
  assert.ok(ms < 2000, `${ms} ms`);
  const t1 = performance.now();
  assert.deepEqual(s.flood(sh, 0, 0, false), [0, LAND_W - 1]);
  assert.ok(performance.now() - t1 < 2000);
  assert.equal(count(sh), 0);
});

test('flood of a serpentine (a long thin region) works without recursion', () => {
  const sh = empty();
  // walls on even rows, each with a gap at one end, the ends alternating
  for (let y = 0; y < LAND_H; y += 2) {
    if (y % 4 === 0) s.stroke(sh, 0, y, LAND_W - 2, y, 0, true); else s.stroke(sh, 1, y, LAND_W - 1, y, 0, true);
  }
  assert.deepEqual(s.flood(sh, 0, 1, true), [0, LAND_W - 1]);
  assert.equal(count(sh), LAND_W * LAND_H, 'every row was reached through the gaps');
});

test('invert twice gives the original; once flips the picture', () => {
  const sh = empty();
  s.disc(sh, 100, 100, 6, true);
  const orig = sh.slice();
  s.invert(sh);
  assert.ok(!s.getBit(sh, 100, 100) && s.getBit(sh, 0, 0));
  assert.equal(count(sh), LAND_W * LAND_H - count(orig));
  s.invert(sh);
  assert.deepEqual(sh, orig);
});

test('getBit: the lowest bit of a byte is the leftmost pixel', () => {
  const sh = empty();
  sh[240 * 3 + 2] = 0b00000101;
  assert.ok(s.getBit(sh, 16, 3) && !s.getBit(sh, 17, 3) && s.getBit(sh, 18, 3));
  assert.ok(!s.getBit(sh, -1, 3) && !s.getBit(sh, LAND_W, 3) && !s.getBit(sh, 0, LAND_H));
});

test('fromRgba: dark or light is ground, a see-through pixel never', () => {
  const rgba = new Uint8ClampedArray(LAND_W * LAND_H * 4);
  const put = (x, r, gr, b, a) => rgba.set([r, gr, b, a], x * 4);
  put(0, 0, 0, 0, 255); put(1, 255, 255, 255, 255); put(2, 0, 0, 0, 0); put(3, 255, 255, 255, 127);
  put(4, 127, 127, 127, 255); put(5, 128, 128, 128, 255); put(6, 0, 0, 0, 128);
  put(7, 255, 0, 0, 255); // brightness 76.2: dark
  put(8, 0, 255, 0, 255); // 149.7: light
  const dark = s.fromRgba(rgba, true), light = s.fromRgba(rgba, false);
  assert.equal(dark.length, SHAPE_BYTES);
  const bits = sh => [...Array(9).keys()].map(x => s.getBit(sh, x, 0));
  assert.deepEqual(bits(dark), [true, false, false, false, true, false, true, true, false]);
  assert.deepEqual(bits(light), [false, true, false, false, false, true, false, false, true]);
  assert.ok(!s.getBit(dark, 9, 0), 'transparent black beyond is air');
});

test('fromRgba: a wrong length throws', () => {
  assert.throws(() => s.fromRgba(new Uint8ClampedArray(16), true), Error);
});
