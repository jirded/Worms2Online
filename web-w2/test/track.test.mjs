// node --test web-w2/test/*.test.mjs
// The visit statistics (Umami, stats.jiridedic.eu): the page tells them of its events, and never fails for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const T = await loadTs('web-w2/src/track.ts');

test('track without umami (blocked or not loaded): nothing happens', () => {
  delete globalThis.umami;
  assert.doesNotThrow(() => T.track('game-start'));
  T.flushTracks();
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
test('what is said before the statistics are there is kept and told when they come, in order', () => {
  delete globalThis.umami;
  T.flushTracks();                                        // whatever the tests above left
  T.track('view', { view: 'rooms' });
  T.track('view', { view: 'new' });
  const calls = [];
  globalThis.umami = { track: (n, d) => calls.push(d.view) };
  T.track('view', { view: 'room' });
  assert.deepEqual(calls, ['rooms', 'new', 'room']);
  T.flushTracks();
  assert.equal(calls.length, 3, 'told once');
  delete globalThis.umami;
});
test('without the statistics what is kept does not grow for ever, and is dropped once they will not come', () => {
  for (let i = 0; i < 500; i++) T.track('view', { view: String(i) });
  const calls = [];
  globalThis.umami = { track: n => calls.push(n) };
  T.flushTracks();
  assert.ok(calls.length <= 30, `${calls.length}`);
  delete globalThis.umami;
  T.track('view'); T.flushTracks();
  globalThis.umami = { track: n => calls.push('late') };
  T.flushTracks();
  assert.ok(!calls.includes('late'));
  delete globalThis.umami;
});
