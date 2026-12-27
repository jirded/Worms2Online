// node --test web-w2/test/landsrc.test.mjs
// A terrain's source (src/landsrc.ts): packed to text and back, the text checked as strictly as text from a
// stranger must be, and the file's sum.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { loadTs } from './load-ts.mjs';

const { packLand, unpackLand, packedBytes, fileSum, cleanName, ONLINE_MAX, NAME_MAX } = await loadTs('web-w2/src/landsrc.ts');
const { SHAPE_BYTES } = await loadTs('web-w2/src/landgen.ts');

function noise(n, seed = 1) {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; a[i] = seed >>> 24; }
  return a;
}
const src = (over = {}) => ({ name: 'Můj terén', theme: 'Forest', water: 'Water', cavern: false, shape: noise(SHAPE_BYTES), ...over });
const text = (o = {}) => JSON.stringify({ w2land: 1, name: 'x', theme: 'Forest', water: 'Water', cavern: false,
  shape: Buffer.from(zlib.deflateRawSync(new Uint8Array(SHAPE_BYTES))).toString('base64'), ...o });
const refused = (t) => assert.rejects(unpackLand(t), (e) => e instanceof Error && e.message.length > 10);

test('pack and unpack give the same terrain back', async () => {
  for (const cavern of [false, true]) {
    const s = src({ cavern });
    const back = await unpackLand(await packLand(s));
    assert.deepEqual({ ...back, shape: [...back.shape] }, { ...s, shape: [...s.shape] });
  }
});

test('the packed text is JSON of the specified fields', async () => {
  const j = JSON.parse(await packLand(src()));
  assert.deepEqual(Object.keys(j), ['w2land', 'name', 'theme', 'water', 'cavern', 'shape']);
  assert.equal(j.w2land, 1);
  assert.equal(typeof j.shape, 'string');
});

test('packedBytes: an empty shape is small, noise is over the online limit, rubbish is 0', async () => {
  assert.ok(packedBytes(await packLand(src({ shape: new Uint8Array(SHAPE_BYTES) }))) < 400);
  assert.ok(packedBytes(await packLand(src())) > ONLINE_MAX);
  assert.equal(packedBytes('not json'), 0);
  assert.equal(packedBytes('{"shape":5}'), 0);
});

test('packedBytes: a text longer than any terrain\'s (from the network) is 0, unread', () => {
  const of = n => JSON.stringify({ shape: 'AAAA'.repeat(n) });
  assert.equal(of(99000).length, 396012);
  assert.equal(packedBytes(of(99000)), 297000);
  assert.equal(of(100000).length, 400012);                     // over the 400 000 characters unpackLand reads
  assert.equal(packedBytes(of(100000)), 0);
  assert.equal(packedBytes(5), 0);
});

test('unpackLand refuses what is not a terrain of this page', async () => {
  await refused('not json');
  await refused('[1,2]');
  await refused(text({ w2land: 2 }));
  await refused(text({ w2land: 0 }));
  await refused(text({ theme: undefined }));
  await refused(text({ cavern: 'yes' }));
  await refused(text({ shape: 5 }));
  await refused(text({ shape: Buffer.from(zlib.deflateRawSync(new Uint8Array(SHAPE_BYTES - 1))).toString('base64') }));
  await refused(text({ shape: '!!!not base64!!!' }));
  await refused(text({ shape: Buffer.from(zlib.deflateRawSync(new Uint8Array(SHAPE_BYTES + 1))).toString('base64') }));
  await refused(text({ theme: '../x' }));
  await refused(text({ theme: 'a\\b' }));
  await refused(text({ theme: '..' }));
  await refused(text({ water: 'x'.repeat(65) }));
  await refused(text({ water: '' }));
  await refused(text({ theme: 'a\u0001b' }));
  await unpackLand(text());                                    // and the plain one is fine
});

test('unpackLand does not inflate a bomb', async () => {
  const bomb = zlib.deflateRawSync(Buffer.alloc(64 * 1024 * 1024), { level: 9 });
  const t0 = Date.now();
  await refused(text({ shape: bomb.toString('base64') }));
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  await refused('x'.repeat(400001));
});

test('cleanName: no control characters, at most 40 characters, never empty', async () => {
  const n = cleanName('a\u0000b' + 'x'.repeat(60));
  assert.equal(n.length, NAME_MAX);
  assert.ok(n.startsWith('abxx') && !n.includes('\u0000'));
  assert.equal(cleanName('  \u0007 '), 'My terrain');
  assert.equal((await unpackLand(text({ name: '' }))).name, 'My terrain');
});

test('fileSum: 16 hex characters, different for different files', async () => {
  const a = await fileSum(new Uint8Array([1, 2, 3])), b = await fileSum(new Uint8Array([1, 2, 4]));
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.notEqual(a, b);
  assert.equal(a, await fileSum(new Uint8Array([1, 2, 3])));
});
