// node --test web-w2/test/editor.test.mjs
// The terrain editor (src/editor.ts): whether the terrain still has changes not saved after a theme chosen could
// not be read.  The view itself is built in the page and checked in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { dirtyAfterThemeFailed } = await loadTs('web-w2/src/editor.ts');

test('nothing else changed since the theme was chosen: the flag is what it was before the choice', () => {
  assert.equal(dirtyAfterThemeFailed({ changed: false, edits: 5 }, 5), false);   // a clean terrain stays clean
  assert.equal(dirtyAfterThemeFailed({ changed: true, edits: 5 }, 5), true);     // a changed one stays changed
});

test('anything changed while the theme loaded (a stroke, the name...): the changes are kept as not saved', () => {
  assert.equal(dirtyAfterThemeFailed({ changed: false, edits: 5 }, 6), true);
  assert.equal(dirtyAfterThemeFailed({ changed: false, edits: 5 }, 40), true);
  assert.equal(dirtyAfterThemeFailed({ changed: true, edits: 5 }, 9), true);
});
