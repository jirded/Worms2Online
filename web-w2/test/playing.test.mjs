// node --test web-w2/test/*.test.mjs
// The start page's "N playing now" (src/playing.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

// one bundle for both: the language set is the one the line is made in
const { countLine, useLanguage } = await loadTs('web-w2/src/playing.ts');

test('countLine: the number in the page\'s language', () => {
  const said = {
    en: ['1 playing now', '3 playing now', '5 playing now'],
    cs: ['právě hraje 1', 'právě hrají 3', 'právě hraje 5'],
    de: ['1 spielt gerade', '3 spielen gerade', '5 spielen gerade'],
  };
  for (const [lang, lines] of Object.entries(said)) {
    useLanguage(lang);
    assert.deepEqual([1, 3, 5].map(n => countLine(n)), lines);
  }
  useLanguage('en');
});
test('countLine: nothing to show for zero, no connection, or what is no number', () => {
  for (const n of [0, -1, 1.5, NaN, Infinity, null, undefined, '3', {}]) assert.equal(countLine(n), '');
});
