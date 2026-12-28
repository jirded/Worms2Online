// node --test: what fingers on the picture mean (web-w2/src/touchgest.ts) and where a tap is in the game
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
const { createGestures, viewTravel, legs } = await loadTs('web-w2/src/touchgest.ts');

const sum = (acts, t, k) => acts.filter(a => a.t === t).reduce((s, a) => s + a[k], 0);
const kinds = acts => [...new Set(acts.map(a => a.t))];

test('a short touch on one place is a tap there', () => {
  const g = createGestures();
  assert.deepEqual(g.down(1, 200, 100, 1000), []);
  assert.deepEqual(g.up(1, 200, 100, 1120), [{ t: 'tap', x: 200, y: 100 }]);
  // a finger that trembles: the tap is where it landed
  g.down(2, 50, 60, 2000);
  assert.deepEqual(g.move(2, 56, 64, 2050), []);
  assert.deepEqual(g.up(2, 56, 64, 2100), [{ t: 'tap', x: 50, y: 60 }]);
});

test('a slow touch, and a finger lifted elsewhere, are no tap', () => {
  const g = createGestures();
  g.down(1, 200, 100, 1000);
  assert.deepEqual(g.up(1, 200, 100, 1400), []);
  g.down(2, 200, 100, 2000);
  assert.deepEqual(g.up(2, 230, 100, 2100), []);
});

test('a drag pans from the point where it became one, and is no tap', () => {
  const g = createGestures(), acts = [...g.down(1, 100, 100, 0)];
  for (let i = 1; i <= 4; i++) acts.push(...g.move(1, 100 + 10 * i, 100, 10 * i));
  acts.push(...g.up(1, 140, 100, 50));
  assert.equal(sum(acts, 'pan', 'dx'), 20);
  assert.equal(sum(acts, 'pan', 'dy'), 0);
  assert.deepEqual(kinds(acts), ['pan']);
});

test('a drag back to where it began is no tap', () => {
  const g = createGestures();
  g.down(1, 100, 100, 0); g.move(1, 130, 100, 20);
  assert.deepEqual(g.move(1, 100, 95, 40), [{ t: 'pan', dx: -30, dy: -5 }]);
  assert.deepEqual(g.up(1, 100, 95, 60), []);
});

test('two fingers zoom by whole notches, there and back', () => {
  const g = createGestures();
  g.down(1, 100, 100, 0); g.down(2, 200, 100, 20);
  assert.equal(sum(g.move(2, 233, 100, 40), 'zoom', 'notches'), 2);
  const back = g.move(2, 200, 100, 60);
  assert.equal(sum(back, 'zoom', 'notches'), -2);
  assert.deepEqual(kinds(back), ['zoom']);
});

test('small moves of two fingers add up to a notch; less than one gives nothing', () => {
  const g = createGestures(), acts = [];
  g.down(1, 100, 100, 0); g.down(2, 200, 100, 20);
  for (let d = 101; d <= 114; d++) acts.push(...g.move(2, 100 + d, 100, d));
  assert.deepEqual(acts, []);
  assert.deepEqual(g.move(2, 216, 100, 200), [{ t: 'zoom', notches: 1 }]);
  assert.deepEqual(g.move(2, 205, 100, 210), []);
});

test('a second finger soon after the first: neither a tap nor a pan', () => {
  const g = createGestures();
  const acts = [...g.down(1, 100, 100, 0), ...g.down(2, 200, 100, 50), ...g.up(1, 100, 100, 100), ...g.up(2, 200, 100, 110)];
  assert.deepEqual(acts, []);
  g.down(3, 10, 10, 500);                                  // both gone: the next finger begins anew
  assert.deepEqual(g.up(3, 10, 10, 600), [{ t: 'tap', x: 10, y: 10 }]);
});

test('a second finger ends a drag', () => {
  const g = createGestures();
  g.down(1, 100, 100, 0); g.move(1, 120, 100, 10);
  g.down(2, 220, 100, 20);
  assert.deepEqual(g.move(1, 117, 100, 30), []);
});

test('the finger left of two does nothing until it is gone too', () => {
  const g = createGestures();
  g.down(1, 100, 100, 0); g.down(2, 200, 100, 10); g.up(2, 200, 100, 20);
  assert.deepEqual([...g.move(1, 150, 100, 30), ...g.move(1, 250, 100, 40), ...g.up(1, 250, 100, 50)], []);
});

test('a third finger changes nothing', () => {
  const g = createGestures();
  g.down(1, 100, 100, 0); g.down(2, 200, 100, 10);
  assert.deepEqual([...g.down(3, 400, 300, 20), ...g.move(3, 500, 10, 30)], []);
  assert.equal(sum(g.move(2, 233, 100, 40), 'zoom', 'notches'), 2);
  assert.deepEqual(g.up(3, 500, 10, 50), []);
  assert.equal(sum(g.move(2, 200, 100, 60), 'zoom', 'notches'), -2);
});

test('cancel forgets everything', () => {
  const g = createGestures();
  g.down(1, 100, 100, 0); g.move(1, 130, 100, 10);
  assert.deepEqual(g.cancel(), []);
  assert.deepEqual([...g.move(1, 160, 100, 20), ...g.up(1, 160, 100, 30)], []);
  g.down(2, 5, 5, 100);
  assert.deepEqual(g.up(2, 5, 5, 150), [{ t: 'tap', x: 5, y: 5 }]);
});

test('the travel of the aiming cursor to a tap, in the view\'s pixels', () => {
  assert.deepEqual(viewTravel([700, 300], [1280, 666], { w: 1280, h: 666, aimX: 640, aimY: 333 }), [60, -33]);
  assert.deepEqual(viewTravel([640, 333], [1280, 666], { w: 920, h: 478, aimX: 400, aimY: 200 }), [60, 39]);
});

test('a long travel goes in legs of less than half a picture, which add up to it', () => {
  assert.deepEqual(legs([60, -33], [1280, 666]), [[60, -33]]);
  assert.deepEqual(legs([0, 0], [1280, 666]), []);
  for (const [dx, dy] of [[1200, 100], [-900, 470], [3, -479], [519, 239], [520, 0]]) {
    const l = legs([dx, dy], [1040, 480]);
    assert.deepEqual([l.reduce((s, v) => s + v[0], 0), l.reduce((s, v) => s + v[1], 0)], [dx, dy]);
    for (const [x, y] of l) assert.ok(Number.isInteger(x) && Number.isInteger(y) && Math.abs(x) < 520 && Math.abs(y) < 240, `${x},${y}`);
  }
  assert.equal(legs([519, 239], [1040, 480]).length, 1);
});
