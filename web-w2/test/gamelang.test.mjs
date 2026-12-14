// node --test web-w2/test/*.test.mjs
// The game's own sentences in the page's languages (gamelang/, gamelang.mjs): every language is whole, keeps the
// shapes of the game's sentences, and becomes a file the runtime can read (runtime/w2/w2_lang.c).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLanguage, checkLanguage, parseLanguage, parsePlaces, shapeOf } from '../gamelang.mjs';
import { loadTs } from './load-ts.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../gamelang');
const places = parsePlaces(fs.readFileSync(path.join(dir, 'places.txt'), 'utf8'));
const codes = fs.readdirSync(dir).filter(f => f.endsWith('.txt') && f !== 'places.txt').map(f => f.slice(0, -4));
const { LANGS } = await loadTs('web-w2/src/i18n.ts');

test('the places: every sentence once, its places in the game\'s data', () => {
  assert.equal(places.length, 316);
  assert.equal(new Set(places.map(p => p.n)).size, places.length);
  for (const p of places) for (const a of p.places) assert.ok(a >= 0x470000 && a < 0x499c80 && a % 4 === 0, `sentence ${p.n}: ${a.toString(16)}`);
  const all = places.flatMap(p => p.places);
  assert.equal(new Set(all).size, all.length, 'no place twice');
});

test('a sentence\'s shape', () => {
  assert.equal(shapeOf('Bazooka'), '-');
  assert.equal(shapeOf('!%s ist dran'), '!%s');
  assert.equal(shapeOf('Das erste Team mit %d Siegen gewinnt'), '%d');
});

test('the page\'s languages other than English and Czech have the game\'s sentences here', () => {
  // Czech comes with a game folder set up for it (its font has the letters): W2-Plus's own file
  for (const l of LANGS) if (l.code !== 'en' && l.code !== 'cs') assert.ok(codes.includes(l.code), `gamelang/${l.code}.txt`);
});

for (const code of codes) {
  const lang = parseLanguage(fs.readFileSync(path.join(dir, `${code}.txt`), 'utf8'), `${code}.txt`);
  test(`${code}: whole, in shape, within the lengths, in its code page`, () => {
    assert.deepEqual(checkLanguage(places, lang), []);
  });
  test(`${code}: the file the runtime reads`, () => {
    const d = buildLanguage(places, lang), v = new DataView(d.buffer);
    assert.equal(String.fromCharCode(...d.subarray(0, 7)), 'DW2Lang');
    assert.equal(v.getUint32(7, true), 1);
    assert.equal(v.getUint32(11, true), lang.codePage);
    let o = 15; const n = v.getUint32(o, true); o += 4;
    assert.equal(String.fromCharCode(...d.subarray(o, o + n)), lang.name); o += n;
    assert.equal(v.getUint32(o, true), 316); o += 4;
    for (let r = 0; r < 316; r++) {                        // walked as w2_lang.c walks it
      const k = v.getUint32(o + 4, true); o += 8;
      for (let j = 0; j < k; j++) { assert.equal(v.getUint32(o + 4, true), 0); o += 8; }
      const len = v.getUint32(o, true); o += 4;
      assert.ok(len > 0 && len < 64); o += len;
    }
    assert.equal(o, d.length);
  });
}

test('what is wrong with a language is said', () => {
  const lang = { name: 'Test', codePage: 1252, sentences: new Map(places.map(p => [p.n, p.shape.replace(/^(!?)-$/, '$1x')])) };
  assert.deepEqual(checkLanguage(places, lang), []);
  const of = change => { const l = { ...lang, sentences: new Map(lang.sentences) }; change(l.sentences); return checkLanguage(places, l); };
  assert.match(of(s => s.delete(5))[0], /sentence 5 is missing/);
  assert.match(of(s => s.set(58, 'no value'))[0], /sentence 58 has the shape -/);
  assert.match(of(s => s.set(237, '%s without its mark'))[0], /sentence 237 has the shape %s/);
  assert.match(of(s => s.set(40, 'x'.repeat(200)))[0], /sentence 40 is 200 long/);
  assert.match(of(s => s.set(40, 'Č'))[0], /which code page 1252 lacks/);
  assert.match(of(s => s.set(40, '100 %'))[0], /a % that is no value/);
  assert.match(of(s => s.set(999, 'x'))[0], /sentence 999 is none of the game's/);
});
