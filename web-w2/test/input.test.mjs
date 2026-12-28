// The page's own mouse (mouseBy, mouseButton, wheel), the game's view and the option `fingers` of the shared input
// (web/src/input/index.ts), on a made-up page and mailbox.  The game's side here is a MODEL of mouse_move in
// runtime/web/input_web.c (the travel between two positions, whole pixels taken, the rest kept), not the C itself:
// if that function changes, change the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

class FakeCanvas extends EventTarget {
  style = {}; tabIndex = 0; focused = 0;
  constructor(w, h) { super(); this.width = w; this.height = h; }
  /** shown at half its size: 1 CSS px is 2 of the game's */
  getBoundingClientRect() { return { left: 0, top: 0, width: this.width / 2, height: this.height / 2 }; }
  focus() { this.focused++; }
  setPointerCapture() {}
  releasePointerCapture() {}
}
const win = new EventTarget();
const doc = Object.assign(new EventTarget(), {
  hidden: false, hasFocus: () => true, pointerLockElement: null, activeElement: null, querySelector: () => null });
Object.assign(globalThis, {
  window: win, document: doc, HTMLElement: FakeCanvas, HTMLCanvasElement: FakeCanvas,
  requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win),
});
const P = await loadTs('web/src/input/proto.ts');
const { attachInput } = await loadTs('web/src/input/index.ts');

/** the input attached to a picture of w x h; taken() is what the game got since the last call: the travel in whole
 *  pixels and the other events as [type, a] */
async function attach(t, w, h, opts = {}) {
  doc.pointerLockElement = null;
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }), ptr = 64;
  const words = new Int32Array(memory.buffer), bytes = new Uint8Array(memory.buffer);
  const mb = new Int32Array(memory.buffer, ptr, P.IM_HDR_WORDS);
  mb[P.IM_MAGIC] = P.INPUT_MAGIC; mb[P.IM_VERSION] = P.INPUT_VERSION;
  const canvas = new FakeCanvas(w, h);
  const input = attachInput({ registered: async () => ({ ptr }), memory }, canvas, { log() {}, gamepads: false, ...opts });
  t.after(() => input.detach());
  await new Promise(r => setImmediate(r));
  assert.equal(input.status().attached, true);
  let last = null, fx = 0, fy = 0, r = 0;
  const taken = () => {
    const got = { dx: 0, dy: 0, events: [] };
    for (; r !== mb[P.IM_EV_W]; r++) {
      const at = ptr + P.IM_OFF_EV + (r & (P.INPUT_EV_N - 1)) * 16, a = words[(at + 8) >> 2], b = words[(at + 12) >> 2];
      if (bytes[at] !== P.IEV_MOUSE_MOVE) { got.events.push([bytes[at], a]); continue; }
      const x = a / 65536, y = b / 65536;
      if (last) {
        fx += (x - last[0]) * w; fy += (y - last[1]) * h;
        const dx = Math.trunc(fx), dy = Math.trunc(fy);
        fx -= dx; fy -= dy; got.dx += dx; got.dy += dy;
      }
      last = [x, y];
    }
    mb[P.IM_EV_R] = r;
    return got;
  };
  const pointer = (type, o) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { pointerType: 'mouse', pointerId: 1, isPrimary: true,
      buttons: 0, clientX: 0, clientY: 0, movementX: 0, movementY: 0 }, o);
    canvas.dispatchEvent(e);
    return e;
  };
  taken();
  return { input, canvas, mb, taken, pointer };
}
const near = (got, want) => assert.ok(Math.abs(got - want) <= 1, `${got}, not ${want}`);

for (const [w, h] of [[1280, 666], [844, 480], [1040, 480], [1066, 480], [1068, 480], [854, 640], [1920, 1080], [901, 517]]) {
  test(`mouseBy moves by exactly the pixels asked for, ${w}x${h}`, async t => {
    const g = await attach(t, w, h);
    const by = (dx, dy) => { g.input.mouseBy(dx, dy); const m = g.taken(); assert.deepEqual([m.dx, m.dy], [dx, dy]); };
    // the first travel counts; one pixel there and back; a pin far outside the picture, then an exact travel
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [50, 30], [-1300, -400], [138, 186]]) by(dx, dy);
    for (let i = 0, k = 7; i < 2000; i++) {
      k = (k * 1103515245 + 12345) % 2147483648;
      by((k >> 8) % 41 - 20, (k >> 16) % 41 - 20);
    }
  });
}

for (const [w, h] of [[1066, 480], [1298, 480], [1040, 480]]) for (const part of [0.5, -0.5, 0.37, 0.99]) {
  // seen on a phone: after the camera was dragged by a finger (travel in parts of a pixel), a pixel there and back
  // moved nothing and 100 gave 99: the weapon panel was taken for closed, and closed by the second click
  test(`after travel of ${part} of a pixel, whole pixels still arrive whole, ${w}x${h}`, async t => {
    const g = await attach(t, w, h);
    g.input.mouseBy(part, -part); g.taken();
    const by = (dx, dy) => { g.input.mouseBy(dx, dy); const m = g.taken(); assert.deepEqual([m.dx, m.dy], [dx, dy], `by ${dx},${dy}`); };
    for (const [dx, dy] of [[1, 0], [-1, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [100, 0], [-50, -50], [-1, 0], [1, 0]]) by(dx, dy);
    for (let i = 0; i < 10; i++) by(1, 0);
    for (let i = 0; i < 10; i++) by(-1, 0);
  });
}

test('travel in parts of a pixel adds up: nothing is lost and nothing comes twice', async t => {
  const g = await attach(t, 1066, 480);
  let dx = 0, dy = 0;
  for (let i = 0; i < 400; i++) { g.input.mouseBy(0.3, -0.7); const m = g.taken(); dx += m.dx; dy += m.dy; }
  assert.ok(Math.abs(dx - 120) <= 1 && Math.abs(dy + 280) <= 1, `${dx},${dy}`);   // 400 times 0.3 and -0.7, but for the last part of a pixel
  for (let i = 0; i < 400; i++) { g.input.mouseBy(-0.3, 0.7); const m = g.taken(); dx += m.dx; dy += m.dy; }
  assert.ok(Math.abs(dx) <= 1 && Math.abs(dy) <= 1, `${dx},${dy}`);
});

test('a real mouse and mouseBy do not undo each other, the pointer free or locked', async t => {
  const g = await attach(t, 1280, 640);
  g.pointer('pointermove', { clientX: 100, clientY: 100 });
  g.taken();
  g.input.mouseBy(200, 0);
  near(g.taken().dx, 200);
  g.pointer('pointermove', { clientX: 110, clientY: 100 });
  near(g.taken().dx, 20);
  doc.pointerLockElement = g.canvas;
  g.pointer('pointermove', { movementX: 5 });
  near(g.taken().dx, 10);
  g.input.mouseBy(-30, 0);
  near(g.taken().dx, -30);
});

test('mouseButton and wheel; a real mouse that moves lets go of no button the page holds', async t => {
  const g = await attach(t, 1280, 640);
  g.input.mouseButton(1, true);
  g.pointer('pointermove', { clientX: 5 });
  g.input.mouseButton(1, false);
  g.input.wheel(1);
  g.input.wheel(-0.5);
  g.input.wheel(0);
  assert.deepEqual(g.taken().events, [[P.IEV_MOUSE_DOWN, 1], [P.IEV_MOUSE_UP, 1], [P.IEV_WHEEL, 120], [P.IEV_WHEEL, -60]]);
});

test('view() is null until the game has shown its view and after detach()', async t => {
  const g = await attach(t, 1280, 640);
  g.mb[P.IM_VIEW_FRAME] = 8;
  assert.equal(g.input.view(), null);
  g.mb.set([9, 1, 1160, 603, 3, -4, 1, 672, -167], P.IM_VIEW_FRAME);
  assert.deepEqual(g.input.view(),
    { frame: 9, menu: true, w: 1160, h: 603, panelX: 3, panelY: -4, aiming: true, aimX: 672, aimY: -167 });
  g.input.detach();
  assert.equal(g.input.view(), null);
  const n = g.mb[P.IM_EV_W];
  g.input.mouseBy(5, 5); g.input.mouseButton(0, true); g.input.wheel(1);
  assert.equal(g.mb[P.IM_EV_W], n);
});

for (const fingers of [undefined, 'mouse', 'none']) {
  test(`fingers: ${fingers ?? 'not given'}`, async t => {
    const g = await attach(t, 1280, 640, fingers ? { fingers } : {});
    const at = { pointerType: 'touch', clientX: 10, clientY: 10 };
    const down = g.pointer('pointerdown', { ...at, buttons: 1 });
    g.pointer('pointermove', { ...at, buttons: 1 });
    g.pointer('pointerup', at);
    const mouse = fingers !== 'none';
    assert.deepEqual(g.taken().events, mouse ? [[P.IEV_MOUSE_DOWN, 0], [P.IEV_MOUSE_UP, 0]] : []);
    assert.equal(down.defaultPrevented, mouse);
    assert.equal(g.canvas.focused, mouse ? 1 : 0);
    // a pen is a mouse either way
    g.pointer('pointerdown', { pointerType: 'pen', buttons: 1 });
    assert.deepEqual(g.taken().events, [[P.IEV_MOUSE_DOWN, 0]]);
  });
}

/** the input attached to a mailbox of the given magic, version and owner of its event ring; what it logged */
async function attachTo(t, { magic = P.INPUT_MAGIC, version = P.INPUT_VERSION, owner = 0 }, opts = {}) {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }), ptr = 64, lines = [];
  const mb = new Int32Array(memory.buffer, ptr, P.IM_HDR_WORDS);
  mb[P.IM_MAGIC] = magic; mb[P.IM_VERSION] = version; mb[P.IM_ATTACHED] = owner;
  const input = attachInput({ registered: async () => ({ ptr }), memory }, new FakeCanvas(640, 480), { log: s => lines.push(s), gamepads: false, ...opts });
  t.after(() => input.detach());
  await new Promise(r => setImmediate(r));
  return { input, mb, lines };
}
test('a mailbox of another version is refused, and the caller that asks is told once', async t => {
  for (const other of [{ version: P.INPUT_VERSION - 1 }, { version: P.INPUT_VERSION + 1 }, { magic: 1 }]) {
    let told = 0;
    const g = await attachTo(t, other, { onRefused: () => { told++; } });
    assert.equal(told, 1, JSON.stringify(other));
    assert.equal(g.input.canQuit(), false);
    assert.equal(g.mb[P.IM_ATTACHED], 0);
  }
});
test('a refusal changes nothing for a caller that does not ask; the page\'s own version is not refused', async t => {
  const g = await attachTo(t, { version: P.INPUT_VERSION + 1 });
  assert.equal(g.input.status().attached, false);
  assert.match(g.lines.join('\n'), /not ours: no input/);
  // nor is it told of an event ring that somebody else writes: that says nothing of the page's age
  for (const owner of [0, 2]) {
    let told = 0;
    await attachTo(t, { owner }, { onRefused: () => { told++; } });
    assert.equal(told, 0, `owner ${owner}`);
  }
});
