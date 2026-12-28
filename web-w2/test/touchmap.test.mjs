// node --test: the touch buttons' arithmetic (web-w2/src/touchmap.ts): which arrow of the cross a finger is on, and
// which keys are down while several fingers hold them
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { TOUCH_KEYS, FUSE_KEYS, crossKey, createHeld } = await loadTs('web-w2/src/touchmap.ts');
const { CODES } = await loadTs('web/src/input/keymap.ts');

/** the keys held, and every press and release sent, as '+code' and '-code' */
function make() {
  const sent = [];
  return { sent, keys: createHeld((code, down) => sent.push((down ? '+' : '-') + code)) };
}

test('the cross: the longer axis decides, the middle is nothing', () => {
  assert.equal(crossKey(-30, 5), 'left');
  assert.equal(crossKey(30, 5), 'right');
  assert.equal(crossKey(4, 40), 'down');
  assert.equal(crossKey(4, -40), 'up');
  assert.equal(crossKey(3, -3), null);
  assert.equal(crossKey(30, 5, 40), null);
});

test('the cross: on the diagonal it is always the same axis', () => {
  for (const [dx, dy, key] of [[20, -20, 'right'], [20, 20, 'right'], [-20, -20, 'left'], [-20, 20, 'left']]) assert.equal(crossKey(dx, dy), key);
});

test('a key is down until its last finger leaves', () => {
  const { sent, keys } = make();
  keys.set(1, 'Space'); keys.set(2, 'Space');
  assert.deepEqual(sent, ['+Space']);
  assert.deepEqual(keys.held(), ['Space']);
  keys.drop(1);
  assert.deepEqual(sent, ['+Space']);
  keys.drop(2);
  assert.deepEqual(sent, ['+Space', '-Space']);
  assert.deepEqual(keys.held(), []);
});

test('a finger that slides to another key lets the first one go, then presses the other', () => {
  const { sent, keys } = make();
  keys.set(1, 'ArrowLeft'); keys.set(1, 'ArrowLeft'); keys.set(1, 'ArrowUp');
  assert.deepEqual(sent, ['+ArrowLeft', '-ArrowLeft', '+ArrowUp']);
  keys.set(1, null);
  assert.deepEqual(sent.slice(3), ['-ArrowUp']);
  assert.deepEqual(keys.held(), []);
});

test('dropAll lets every key go once; an owner nobody knows changes nothing', () => {
  const { sent, keys } = make();
  keys.drop(7);
  assert.deepEqual(sent, []);
  keys.set(1, 'ArrowLeft'); keys.set(2, 'Space'); keys.set(3, 'Space');
  keys.dropAll();
  assert.deepEqual(sent, ['+ArrowLeft', '+Space', '-ArrowLeft', '-Space']);
  assert.deepEqual(keys.held(), []);
  keys.drop(1); keys.dropAll();
  assert.equal(sent.length, 4);
});

test('the keys are codes the input knows', () => {
  for (const code of [...Object.values(TOUCH_KEYS), ...FUSE_KEYS]) assert.ok(code in CODES, code);
  assert.equal(FUSE_KEYS.length, 5);
});
