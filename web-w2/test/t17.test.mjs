// node --test: Team17's archives and pictures (web-w2/src/t17.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
import { makeDir, makeTheme } from './t17-make.mjs';
const t = await loadTs('web-w2/src/t17.ts');

test('writeImg then readImg: an 8 bit picture with a palette comes back as it was', () => {
  const i = { bits: 8, width: 3, height: 2, palette: Uint8Array.of(1, 2, 3, 4, 5, 6), data: Uint8Array.of(0, 1, 2, 2, 1, 0) };
  const bytes = t.writeImg(i);
  const r = t.readImg(bytes);
  assert.deepEqual([r.bits, r.width, r.height, r.end], [8, 3, 2, bytes.length]);
  assert.deepEqual([...r.palette], [...i.palette]);
  assert.deepEqual([...r.data], [...i.data]);
});

test('writeImg then readImg: a 1 bit picture without a palette has rows of ceil(width / 8) bytes', () => {
  const i = { bits: 1, width: 10, height: 2, palette: new Uint8Array(0), data: Uint8Array.of(0xff, 0x03, 0x01, 0x00) };
  const bytes = t.writeImg(i);
  assert.equal(bytes[10], 0, 'no palette: no flag');
  const r = t.readImg(bytes);
  assert.deepEqual([r.bits, r.width, r.height, r.palette.length], [1, 10, 2, 0]);
  assert.deepEqual([...r.data], [...i.data]);
});

test('readImg reads a picture at a place in a bigger file and says where it ends', () => {
  const bytes = t.writeImg({ bits: 8, width: 1, height: 1, palette: new Uint8Array(0), data: Uint8Array.of(7) });
  const file = new Uint8Array([9, 9, 9, ...bytes, 5, 5]);
  const r = t.readImg(file, 3);
  assert.deepEqual([...r.data], [7]);
  assert.equal(r.end, 3 + bytes.length);
});

test('readImg refuses what it cannot read', () => {
  const ok = t.writeImg({ bits: 8, width: 2, height: 2, palette: Uint8Array.of(1, 2, 3), data: Uint8Array.of(1, 1, 1, 1) });
  const packed = ok.slice();
  packed[10] = 0x40;
  assert.throws(() => t.readImg(packed), /flags 0x40/);
  const four = ok.slice();
  four[9] = 4;
  assert.throws(() => t.readImg(four), /4 bits/);
  assert.throws(() => t.readImg(ok.subarray(0, ok.length - 1)), /cut short/);
  assert.throws(() => t.readImg(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9)), /IMG/);
});

test('readDir finds the files by their lower case names, with the same bytes', () => {
  const a = Uint8Array.of(1, 2, 3), b = Uint8Array.of(4, 5, 6, 7, 8);
  const d = t.readDir(makeDir({ 'Text.IMG': a, 'grass.img': b }));
  assert.deepEqual([...d.keys()], ['text.img', 'grass.img']);
  assert.deepEqual([...d.get('text.img')], [...a]);
  assert.deepEqual([...d.get('grass.img')], [...b]);
});

test('readDir refuses what is not an archive, or whose table is beyond its end', () => {
  assert.throws(() => t.readDir(Uint8Array.of(1, 2, 3)), /DIR/);
  const dir = makeDir({ 'a.img': Uint8Array.of(1) });
  const bad = dir.slice();
  bad[8] = 0xff; bad[9] = 0xff;
  assert.throws(() => t.readDir(bad), /table/);
  assert.throws(() => t.readDir(dir.subarray(0, dir.length - 4000)), /table/);
});

test('readDir refuses a chain that never ends', () => {
  const dir = makeDir({ 'a.img': Uint8Array.of(1) });
  const table = dir[8] | dir[9] << 8 | dir[10] << 16;
  const head = dir[table + 4] | dir[table + 5] << 8;
  const loop = dir.slice();
  loop.set([head & 255, head >> 8, 0, 0], table + head);   // the entry's next points at itself
  assert.throws(() => t.readDir(loop), /4096/);
});

test('the theme of makeTheme holds both pictures at the right sizes', () => {
  const d = t.readDir(makeTheme());
  const tex = t.readImg(d.get('text.img')), grass = t.readImg(d.get('grass.img'));
  assert.deepEqual([tex.width, tex.height, tex.palette.length / 3], [256, 256, 5]);
  assert.deepEqual([grass.width, grass.height, grass.palette.length / 3], [136, 4, 9]);
  const own = t.readImg(t.readDir(makeTheme({ gw: 130, gh: 6, ownPalette: true })).get('grass.img'));
  assert.deepEqual([own.width, own.height, own.palette.length / 3], [130, 6, 4]);
});
