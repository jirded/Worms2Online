// node --test web-w2/test/*.test.mjs
// The visit statistics (Umami, stats.jiridedic.eu): the page tells them of its events, and never fails for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const T = await loadTs('web-w2/src/track.ts');

test('track without umami (blocked or not loaded): nothing happens', () => {
  delete globalThis.umami;
  assert.doesNotThrow(() => T.track('game-start'));
});
test('track passes the name and the data to umami', () => {
  const calls = [];
  globalThis.umami = { track: (n, d) => calls.push([n, d]) };
  T.track('game-start', { mode: 'online' });
  assert.deepEqual(calls, [['game-start', { mode: 'online' }]]);
  delete globalThis.umami;
});
test('track swallows the errors of umami', () => {
  globalThis.umami = { track: () => { throw new Error('down'); } };
  assert.doesNotThrow(() => T.track('lobby-join', { host: 'yes' }));
  delete globalThis.umami;
});
