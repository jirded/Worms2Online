// node --test web-w2/test/*.test.mjs
// The page's languages (src/i18n.ts): every sentence the sources mark for translation has an entry in every
// table, no table has an entry nothing asks for, and a sentence's values survive the translation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTs } from './load-ts.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { t, useLanguage, language } = await loadTs('web-w2/src/i18n.ts');
const { cs } = await loadTs('web-w2/src/lang/cs.ts');
const { de } = await loadTs('web-w2/src/lang/de.ts');
const { WEAPON_NAMES } = await loadTs('web-w2/src/scheme.ts');
const tables = { cs, de };

/** a string literal's text: 'a\'b' -> a'b */
const unquote = s => s.replace(/\\(['"\\`])/g, '$1').replace(/\\n/g, '\n');
/** the sentences a script marks: t('…'), tx('…'), tn('…'), and the lobby's err(code, '…') */
function marked(file) {
  const src = fs.readFileSync(file, 'utf8'), out = [];
  for (const m of src.matchAll(/\b(?:t|tx|tn)\(\s*'((?:[^'\\\n]|\\.)*)'/g)) out.push(unquote(m[1]));
  for (const m of src.matchAll(/\b(?:t|tx|tn)\(\s*"((?:[^"\\\n]|\\.)*)"/g)) out.push(unquote(m[1]));
  for (const m of src.matchAll(/\berr\('\w+',\s*(?:[^,'?]*\?\s*)?'((?:[^'\\\n]|\\.)*)'(?:\s*:\s*'((?:[^'\\\n]|\\.)*)')?/g)) { out.push(unquote(m[1])); if (m[2] !== undefined) out.push(unquote(m[2])); }
  return out;
}
/** the sentences index.html holds: the text of an element marked data-t, the aria-label of one marked data-ta */
function markedHtml(file) {
  const src = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, ''), out = [];
  for (const m of src.matchAll(/<(\w+)\b[^>]*\sdata-t(?=[\s>])[^>]*>([^<]*)<\/\1>/g)) out.push(m[2].replace(/\s+/g, ' ').trim());
  for (const m of src.matchAll(/<\w+\b[^>]*\sdata-ta(?=[\s>])[^>]*>/g)) out.push(/aria-label="([^"]*)"/.exec(m[0])[1]);
  return out;
}
const sources = fs.readdirSync(path.join(dir, 'src')).filter(f => f.endsWith('.ts') && f !== 'i18n.ts').map(f => path.join(dir, 'src', f));
const wanted = new Set([...sources.flatMap(marked), ...marked(path.join(dir, 'lobby.mjs')), ...markedHtml(path.join(dir, 'index.html')), ...WEAPON_NAMES]);

test('the sources mark sentences, index.html too', () => {
  assert.ok(wanted.size > 200, `${wanted.size} sentences found`);
  assert.ok(wanted.has('Add a team') && wanted.has('Local game') && wanted.has('What to play') && wanted.has('That room is full.') && wanted.has('{0} are not ready yet.') && wanted.has('This room needs a password.'));
  assert.ok(markedHtml(path.join(dir, 'index.html')).every(s => s), 'an element marked data-t holds text of its own');
});

for (const [code, table] of Object.entries(tables)) {
  test(`${code}: every sentence has a translation`, () => {
    assert.deepEqual([...wanted].filter(s => !(s in table)), []);
  });
  test(`${code}: no translation is left over`, () => {
    assert.deepEqual(Object.keys(table).filter(s => !wanted.has(s)), []);
  });
  test(`${code}: a translation keeps the sentence's values`, () => {
    for (const [en, to] of Object.entries(table)) {
      const places = [...en.matchAll(/\{(\d)\}/g)].map(m => m[1]).sort();
      if (typeof to === 'function') {
        const said = to(...places.map((_, i) => 7 + i));
        for (let i = 0; i < places.length; i++) assert.ok(said.includes(String(7 + i)), `${en} -> ${said}`);
      } else assert.deepEqual([...to.matchAll(/\{(\d)\}/g)].map(m => m[1]).sort(), places, en);
      assert.ok(typeof to === 'function' || to.trim(), en);
    }
  });
}

test('t: English as it is written, another language from its table', () => {
  assert.equal(language(), 'en');                         // Node has no browser to ask
  assert.equal(t('Team {0}', 3), 'Team 3');
  assert.equal(t('Full##room'), 'Full');                  // what tells two uses apart is not shown
  assert.equal(t('No such sentence {0}', 'x'), 'No such sentence x');
  useLanguage('cs');
  try {
    assert.equal(t('Team {0}', 3), 'Tým 3');
    assert.equal(t('{0} of {1}', 2, 6), '2 z 6');
    assert.equal(t('Full##room'), 'Plná');
    assert.equal(t('Full##music'), 'Naplno');
    assert.equal(t('after {0} turns', 1), 'po 1 tahu');
    assert.equal(t('after {0} turns', 4), 'po 4 tazích');
    assert.equal(t('  (first to {0})', 2), '  (na 2 vítězná kola)');
    assert.equal(t('  (first to {0})', 5), '  (na 5 vítězných kol)');
    assert.equal(t('No such sentence {0}', 'x'), 'No such sentence x');
    useLanguage('de');
    assert.equal(t('Team {0}', 3), 'Team 3');
    assert.equal(t('{0} of {1}', 2, 6), '2 von 6');
    assert.equal(t('after {0} turns', 1), 'nach 1 Zug');
    assert.equal(t('after {0} turns', 4), 'nach 4 Zügen');
  } finally { useLanguage('en'); }
});
