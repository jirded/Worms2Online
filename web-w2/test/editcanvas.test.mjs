// node --test web-w2/test/editcanvas.test.mjs
// The terrain editor's drawing surface (src/editcanvas.ts): its history of shapes.  The surface itself (the
// canvases, the pointer) is built in the page and checked in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { shapeHistory, HISTORY_MAX } = await loadTs('web-w2/src/editcanvas.ts');
/** a shape of one byte: enough to tell shapes apart */
const s = n => Uint8Array.of(n);

test('undo gives the shape before the last change, redo takes it back', () => {
  const h = shapeHistory();
  h.push(s(1));                                            // the shape was 1, then changed to 2
  h.push(s(2));                                            // then to 3
  assert.deepEqual([h.undos(), h.redos()], [2, 0]);
  assert.deepEqual(h.undo(s(3)), s(2));
  assert.deepEqual(h.undo(s(2)), s(1));
  assert.equal(h.undo(s(1)), null);                        // nothing more to undo
  assert.deepEqual([h.undos(), h.redos()], [0, 2]);
  assert.deepEqual(h.redo(s(1)), s(2));
  assert.deepEqual(h.redo(s(2)), s(3));
  assert.equal(h.redo(s(3)), null);
  assert.deepEqual([h.undos(), h.redos()], [2, 0]);
});

test('a new change forgets what could be redone', () => {
  const h = shapeHistory();
  h.push(s(1));
  h.push(s(2));
  assert.deepEqual(h.undo(s(3)), s(2));
  h.push(s(2));                                            // from 2 something else is drawn
  assert.equal(h.redos(), 0);
  assert.equal(h.redo(s(4)), null);
  assert.deepEqual(h.undo(s(4)), s(2));
  assert.deepEqual(h.undo(s(2)), s(1));
});

test(`at most ${HISTORY_MAX} shapes are kept: the oldest go first`, () => {
  assert.equal(HISTORY_MAX, 30);
  const h = shapeHistory();
  for (let i = 0; i < HISTORY_MAX + 5; i++) h.push(s(i));
  assert.equal(h.undos(), HISTORY_MAX);
  let last = null;
  for (let now = s(99), back; (back = h.undo(now)); now = back) last = back;
  assert.deepEqual(last, s(5));                            // 0..4 were forgotten
  assert.equal(h.redos(), HISTORY_MAX);
});

test('clear forgets everything', () => {
  const h = shapeHistory();
  h.push(s(1));
  h.push(s(2));
  h.undo(s(3));
  h.clear();
  assert.deepEqual([h.undos(), h.redos()], [0, 0]);
  assert.equal(h.undo(s(3)), null);
  assert.equal(h.redo(s(3)), null);
});
