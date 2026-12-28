// node --test: the touch layer (web-w2/src/touch.ts) on a made-up canvas and a model of the game's mouse: it takes
// what was sent once a frame, moves the aiming cursor by the travel (at most to the picture's edge from its middle).
// After the aimed shot (`follows` false) the aimed place stays where it was in the world, and travel moves the camera.
// An open panel (the weapon panel, the menu, the menu's question) keeps the cursor inside itself instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { mountTouch } = await loadTs('web-w2/src/touch.ts');
const { panelRect } = await loadTs('web-w2/src/lupa.ts');

/** every listener it is given is counted, so a test sees whether one is left */
class FakeTarget extends EventTarget {
  listeners = 0; hidden = false;
  addEventListener(...a) { this.listeners++; super.addEventListener(...a); }
  removeEventListener(...a) { this.listeners--; super.removeEventListener(...a); }
}
class FakeCanvas extends FakeTarget {
  width = 1280; height = 666; style = { transform: '' }; focused = 0;
  /** shown at half its size, away from the window's corner */
  offsetLeft = 20; offsetTop = 10; offsetWidth = 640; offsetHeight = 333;
  getBoundingClientRect() {
    const [dx, dy, k] = this.style.transform ? this.style.transform.match(/-?[\d.]+(?:e-?\d+)?/g).map(Number) : [0, 0, 1];
    return { left: this.offsetLeft + dx, top: this.offsetTop + dy, width: this.offsetWidth * k, height: this.offsetHeight * k };
  }
  focus() { this.focused++; }
}
/** a button (all of them at one place: only the cross looks at its own, whose middle is 100,200) */
class FakeButton extends FakeTarget {
  captured = []; children = []; dataset = {}; box = { left: 25, top: 125, width: 150, height: 150 };
  setPointerCapture(id) { this.captured.push(id); }
  getBoundingClientRect() { return { ...this.box, right: this.box.left + this.box.width, bottom: this.box.top + this.box.height }; }
}
/** the stage with the buttons of index.html */
function fakeStage() {
  const names = ['touch', 't-cross', 't-fire', 't-jump', 't-flip', 't-weapons', 't-worm', 't-fuse', 't-fuse-row', 't-menu', 't-close',
    'sheet', 's-continue', 's-menu', 's-full', 's-quit'];
  const parts = Object.fromEntries(names.map(n => [n, new FakeButton()])), classes = new Set();
  parts['t-fuse-row'].children = Array.from({ length: 5 }, () => new FakeButton());
  parts.touch.hidden = parts['t-fuse-row'].hidden = parts['t-close'].hidden = parts.sheet.hidden = true;
  parts.touch.box = { left: 0, top: 0, width: 680, height: 353 };
  parts['t-close'].box = { left: 580, top: 10, width: 88, height: 44 };
  parts.touch.classList = { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) };
  return Object.assign(new FakeTarget(), { parts, querySelector: q => parts[q.slice(1)] ?? null });
}

/** the layer on a game whose view is `view`; `asleep`: the aiming cursor shows only after the first travel; `late`:
 *  the mouse's travel shows so many frames after the first new one (a click may overtake it); `raf`: the page's frames, instead of the game's here; `size`: the picture's;
 *  `follows`: the aiming cursor goes with the mouse */
function mount(t, { view = {}, asleep = false, late = 0, raf, size, follows = true } = {}) {
  const v = { frame: 1, menu: false, w: 1280, h: 666, panelX: 0, panelY: 0, aiming: false, aimX: 0, aimY: 0, ...view };
  const sent = [], clicks = [], frames = [], keys = [], logs = [], canvas = new FakeCanvas(), stage = fakeStage();
  if (size) [canvas.width, canvas.height] = size;
  const doc = globalThis.document = Object.assign(new FakeTarget(), { hidden: false }), win = globalThis.window = new FakeTarget();
  let way = [0, 0], shown = true;
  const under = Array.from({ length: late }, () => [0, 0]);          // the travel on its way
  /** the game's panels: which is open, whether the weapon panel can open now, whether the menu can, and the left
   *  clicks as the game got them: [the panel, the cursor in it] */
  const game = { camera: [0, 0], panel: null, weapons: true, menu: true, hits: [], over: false, quit: false, stalled: false, weaponsH: 283 };
  const pressed = [], at = { weapons: [40, 60], menu: [170, 57], sure: [96, 22] };
  Object.assign(v, { panelX: view.panelX ?? 40, panelY: view.panelY ?? 60 });
  function open(panel) { game.panel = panel; v.menu = panel === 'menu'; }
  function press(what) {
    const [x, y] = at[game.panel] ?? [];
    if (what === 'right') { if (game.panel === 'weapons') open(null); else if (!game.panel && game.weapons) open('weapons'); }
    else if (what === 'Escape') { if (game.panel === 'menu') open(null); else if (game.panel === 'sure' || !game.panel && game.menu) open('menu'); }
    else {
      game.hits.push([game.panel, x, y]);
      if (game.panel === 'weapons') { if (x < 120) open(null); }              // its last column is empty
      else if (game.panel === 'menu') { if (y >= 58 && y <= 111) { open('sure'); game.quit = y >= 93; } }
      else if (game.panel === 'sure' && y > 20) { if (x < 95) { open(null); game.over = game.quit; } else open('menu'); }
    }
  }
  /** the travel in play: the aiming cursor's, inside the view, or the camera's */
  function aim(dx, dy) {
    if (asleep) { v.aiming = true; asleep = false; }
    if (v.aiming && follows) {
      v.aimX = Math.max(0, Math.min(v.w - 1, v.aimX + dx)); v.aimY = Math.max(0, Math.min(v.h - 1, v.aimY + dy));
      return;
    }
    game.camera[0] += dx; game.camera[1] += dy;
    if (v.aiming) { v.aimX -= dx; v.aimY -= dy; }
  }
  const input = {
    view: () => shown ? { ...v } : null,
    mouseBy(dx, dy) { sent.push(['by', dx, dy]); if (raf) aim(dx, dy); else { way[0] += dx; way[1] += dy; } },
    mouseButton(b, down) { sent.push(['button', b, down]); frames.push(v.frame); if (!down) return; pressed.push(b ? 'right' : 'left'); if (!b) clicks.push([v.aimX, v.aimY]); },
    wheel(n) { sent.push(['wheel', n]); },
    key(code, down) { keys.push((down ? '+' : '-') + code); if (down && code === 'Escape') pressed.push(code); },
  };
  globalThis.cancelAnimationFrame = raf?.cancel ?? clearTimeout;
  globalThis.requestAnimationFrame = raf?.request ?? (f => setTimeout(() => {
    if (game.stalled) { f(); return; }
    v.frame++;
    under.push(way); way = [0, 0];
    const now = under.shift();
    const most = (d, half) => Math.max(-half, Math.min(half - 1, d));
    const [dx, dy] = [most(now[0], canvas.width / 2), most(now[1], canvas.height / 2)];
    if (game.panel) {
      const box = panelRect(game.panel, canvas.width, canvas.height, game.weaponsH), c = at[game.panel];
      const edge = game.panel === 'weapons' ? 0 : 1;        // the weapon panel's cursor goes as far as its size (measured: 151, 283)
      c[0] = Math.max(0, Math.min(box.w - edge, c[0] + dx)); c[1] = Math.max(0, Math.min(box.h - edge, c[1] + dy));
      if (game.panel === 'weapons') [v.panelX, v.panelY] = c;
    } else if (dx || dy) aim(dx, dy);
    pressed.splice(0).forEach(press);
    f();
  }, 1));
  const touch = mountTouch({ stage, canvas, input, onQuit() { logs.push('quit'); }, onFullscreen() { logs.push('full screen'); }, log: s => logs.push(s) });
  t.after(() => touch.detach());
  let ms = 0;
  /** a finger's event on an element, then on the stage, which it bubbles to */
  const on = (target, type, id, clientX = 0, clientY = 0, o = {}) => {
    ms += 10;
    for (const at of [target, stage]) at.dispatchEvent(
      Object.defineProperty(Object.assign(new Event(type), { pointerType: 'touch', pointerId: id, clientX, clientY, ...o }), 'timeStamp', { value: ms }));
  };
  const finger = (...a) => on(canvas, ...a);
  /** the same on a button, by its id in index.html */
  const button = (name, ...a) => on(stage.parts[name], ...a);
  /** a tap on a pixel of the picture */
  const tap = (x, y) => {
    const r = canvas.getBoundingClientRect(), to = [r.left + x * r.width / canvas.width, r.top + y * r.height / canvas.height];
    finger('pointerdown', 9, ...to); finger('pointerup', 9, ...to);
  };
  const push = name => { button(name, 'pointerdown', 8); button(name, 'pointerup', 8); };
  const click = name => stage.parts[name].dispatchEvent(new Event('click'));
  /** a tap on a pixel of one of the game's panels */
  const tapIn = (panel, x, y) => { const r = panelRect(panel, canvas.width, canvas.height, game.weaponsH); tap(r.x + x + 0.5, r.y + y + 0.5); };
  return { game, open, logs, push, click, tapIn, v, input, sent, clicks, frames, keys, canvas, stage, parts: stage.parts, doc, win, touch, on, finger, button, tap, hide: () => { shown = false; } };
}
const rest = (ms = 150) => new Promise(r => setTimeout(r, ms));

test('a drag moves the camera against the finger, in the view\'s pixels', t => {
  const g = mount(t, { view: { w: 960, h: 500 } });
  g.finger('pointerdown', 1, 100, 100); g.finger('pointermove', 1, 120, 100); g.finger('pointermove', 1, 140, 110);
  assert.deepEqual(g.sent, [['by', -30, -15]]);            // 20, 10 CSS px at 1.5 of the view's pixels each
  g.hide();
  g.finger('pointermove', 1, 141, 110);
  assert.deepEqual(g.sent.at(-1).slice(0, 2), ['by', -2]);  // no view: the picture's pixels
});

test('fingers moving apart turn the wheel away from the player (closer), together back', t => {
  const g = mount(t);
  g.finger('pointerdown', 1, 100, 100); g.finger('pointerdown', 2, 200, 100);
  g.finger('pointermove', 2, 216, 100); g.finger('pointermove', 2, 200, 100);
  assert.deepEqual(g.sent, [['wheel', 1], ['wheel', -1]]);
});

test('a tap brings the aiming cursor there and clicks', async t => {
  const g = mount(t, { view: { w: 920, h: 478, aiming: true, aimX: 400, aimY: 200 } });
  g.tap(640, 333);
  await rest();
  assert.deepEqual(g.sent, [['by', 1, 0], ['by', 59, 39], ['button', 0, true], ['button', 0, false]]);
  assert.deepEqual(g.clicks, [[460, 239]]);
});

test('a tap far from the cursor gets there too', async t => {
  const g = mount(t, { view: { aiming: true, aimX: 1250, aimY: 640 } });
  g.tap(20, 30);
  await rest();
  assert.deepEqual(g.clicks, [[20, 30]]);
});

test('a weapon just picked is woken by a pixel there and back; with nothing to aim a tap clicks nothing', async t => {
  const g = mount(t, { asleep: true, view: { aimX: 640, aimY: 333 } });
  g.tap(700, 300);
  await rest();
  assert.deepEqual(g.sent.slice(0, 3), [['by', 1, 0], ['by', -1, 0], ['by', 60, -33]]);
  assert.deepEqual(g.clicks, [[700, 300]]);
  const n = mount(t);
  n.tap(700, 300);
  await rest(900);
  assert.deepEqual(n.sent, [['by', 1, 0], ['by', -1, 0]]);
});

test('after the aimed shot the game still says it aims: a tap then clicks nothing and leaves the camera', async t => {
  const g = mount(t, { follows: false, view: { aiming: true, aimX: 640, aimY: 333 } });
  g.tap(100, 100);
  await rest(1200);
  assert.deepEqual([g.sent, g.game.camera], [[['by', 1, 0], ['by', -1, 0]], [0, 0]]);
});

test('an aiming cursor at the right edge of the view is found by the pixel back', async t => {
  const g = mount(t, { view: { aiming: true, aimX: 1279, aimY: 333 } });
  g.tap(700, 300);
  await rest(900);
  assert.deepEqual([g.sent.slice(0, 2), g.clicks], [[['by', 1, 0], ['by', -1, 0]], [[700, 300]]]);
});

test('a tap whose cursor does not get there clicks nothing', async t => {
  const g = mount(t, { view: { aiming: true, aimX: 640, aimY: 333 } }), by = g.input.mouseBy;
  g.input.mouseBy = (dx, dy) => by(dx > 1 ? dx - 9 : dx, dy);
  g.tap(700, 300);
  await rest(1200);
  assert.deepEqual([g.clicks, g.v.aimX < 700], [[], true]);
  assert.ok(g.logs.some(l => l.includes('no click')));
});

test('while a tap is carried out, another one and a drag are dropped; afterwards they count', async t => {
  const g = mount(t, { view: { aiming: true, aimX: 640, aimY: 333 } });
  g.tap(700, 300);
  g.tap(100, 100);
  g.finger('pointerdown', 1, 100, 100); g.finger('pointermove', 1, 120, 100); g.finger('pointermove', 1, 140, 100);
  g.finger('pointerup', 1, 140, 100);
  await rest();
  assert.deepEqual(g.clicks, [[700, 300]]);
  g.tap(100, 100);
  await rest();
  assert.deepEqual(g.clicks, [[700, 300], [100, 100]]);
});

for (const late of [0, 1, 2, 3]) {
  test(`travel that shows ${late} frames late is waited for before the click, and the button is down for four frames`, async t => {
    const g = mount(t, { late, view: { aiming: true, aimX: 1250, aimY: 640 } });
    g.tap(20, 30);
    await rest(400);
    assert.deepEqual(g.clicks, [[20, 30]]);
    assert.equal(g.frames[1] - g.frames[0], 4);
    assert.equal(g.sent.filter(s => s[0] === 'by').length, 3);   // the probe and two legs: nothing was sent twice
  });
}

test('travel that got lost on the way to the tap is made up for once', async t => {
  const g = mount(t, { view: { aiming: true, aimX: 640, aimY: 333 } }), by = g.input.mouseBy;
  let n = 0;
  g.input.mouseBy = (dx, dy) => by(++n === 2 ? dx - 20 : dx, dy);
  g.tap(700, 300);
  await rest(900);
  assert.deepEqual([g.clicks, g.sent.filter(s => s[0] === 'by')], [[[700, 300]], [['by', 1, 0], ['by', 39, -33], ['by', 20, 0]]]);
});

/** the page's frames by hand: `waiting` are the callbacks asked for and neither called nor cancelled */
function handFrames() {
  const waiting = new Map();
  let n = 0;
  return { waiting, request: f => { waiting.set(++n, f); return n; }, cancel: id => { waiting.delete(id); },
    run() { const now = [...waiting.values()]; waiting.clear(); for (const f of now) f(); } };
}
/** setTimeout by hand (node's own mock prints a warning): tick(ms) lets that much time pass; `waiting` as above */
function handTimers(t) {
  const { setTimeout, clearTimeout } = globalThis, waiting = new Map();
  let n = 0, now = 0;
  t.after(() => Object.assign(globalThis, { setTimeout, clearTimeout }));
  globalThis.setTimeout = (f, ms) => { waiting.set(++n, { f, at: now + ms }); return n; };
  globalThis.clearTimeout = id => { waiting.delete(id); };
  return { waiting, tick(ms) { now += ms; for (const [id, w] of [...waiting]) if (w.at <= now && waiting.has(id)) { waiting.delete(id); w.f(); } } };
}
const settle = () => new Promise(r => setImmediate(r));

for (const [what, shown] of [['the game shows no new frame', true], ['the page is hidden and has no frames', false]]) {
  test(`a tap ends although ${what}`, async t => {
    const timers = handTimers(t), raf = handFrames(), g = mount(t, { raf, view: { aiming: true, aimX: 640, aimY: 333 } });
    const pass = async ms => { timers.tick(ms); if (shown) raf.run(); await settle(); };
    const probe = ['by', 1, 0], by = ['by', 59, -33], down = ['button', 0, true], up = ['button', 0, false];
    g.tap(700, 300); await settle();                       // the cursor is seen to follow; the button cannot be
    assert.deepEqual(g.sent, [probe, by, down]);
    await pass(499);
    assert.deepEqual(g.sent, [probe, by, down]);
    await pass(1);
    assert.deepEqual(g.sent, [probe, by, down, up]);
    await pass(500);
    assert.deepEqual([raf.waiting.size, timers.waiting.size], [0, 1]);   // nothing of it is left (one: the buttons' fading)
    g.tap(700, 300); await settle();                       // and the next tap is taken
    assert.ok(g.sent.length > 4);
    for (let i = 0; i < 4; i++) await pass(500);
  });
}

test('frames that come in time leave no timer behind', async t => {
  const timers = handTimers(t), raf = handFrames(), g = mount(t, { raf, view: { aiming: true, aimX: 640, aimY: 333 } });
  g.tap(700, 300);
  await settle();
  for (let i = 0; i < 8; i++) { g.v.frame++; raf.run(); await settle(); }
  assert.deepEqual(g.sent, [['by', 1, 0], ['by', 59, -33], ['button', 0, true], ['button', 0, false]]);
  assert.deepEqual([raf.waiting.size, timers.waiting.size], [0, 1]);       // one: the buttons' fading
});

test('the button is let go also when something fails while it is down', async t => {
  const g = mount(t, { view: { aiming: true, aimX: 640, aimY: 333 } }), press = g.input.mouseButton;
  g.input.mouseButton = (b, down) => { press(b, down); if (down) g.input.view = () => { throw new Error('gone'); }; };
  g.tap(700, 300);
  await rest();
  assert.deepEqual(g.sent.slice(2), [['button', 0, true], ['button', 0, false]]);
});

const everything = g => [g.canvas, g.stage, g.doc, g.win, ...Object.values(g.parts), ...g.parts['t-fuse-row'].children];
test('a mouse is not the layer\'s, a cancelled touch is forgotten, and no listener stays', t => {
  const g = mount(t);
  g.finger('pointerdown', 1, 100, 100, { pointerType: 'mouse' }); g.finger('pointermove', 1, 200, 100, { pointerType: 'mouse' }); g.finger('pointermove', 1, 300, 100, { pointerType: 'mouse' });
  g.finger('pointerdown', 2, 100, 100); g.finger('pointermove', 2, 150, 100); g.finger('pointercancel', 2, 150, 100); g.finger('pointermove', 2, 200, 100);
  assert.deepEqual(g.sent, []);
  assert.deepEqual(g.touch.state(), { held: [], lupa: null, faded: false });
  const all = everything(g);
  assert.ok(g.canvas.listeners > 0 && g.stage.listeners > 0);
  g.touch.detach();
  assert.deepEqual(all.filter(x => x.listeners), []);
});

test('the buttons are there while the layer is', t => {
  const g = mount(t);
  assert.equal(g.parts.touch.hidden, false);
  g.touch.detach();
  assert.equal(g.parts.touch.hidden, true);
});

test('fire, jump, backflip and next worm are down while their finger is', t => {
  const g = mount(t);
  for (const [name, code] of [['t-fire', 'Space'], ['t-jump', 'Enter'], ['t-flip', 'Backspace'], ['t-worm', 'Tab']]) {
    g.button(name, 'pointerdown', 1);
    g.button(name, 'pointermove', 1, 500, 500);              // it may slide off: the button has the finger
    assert.deepEqual(g.touch.state().held, [code]);
    assert.deepEqual(g.parts[name].captured, [1]);
    g.button(name, 'pointerup', 1);
    g.button(name, 'lostpointercapture', 1);
    assert.deepEqual(g.keys.splice(0), ['+' + code, '-' + code]);
  }
  assert.deepEqual(g.sent, []);
});

test('a button that loses its finger without a lift lets its key go', t => {
  const g = mount(t);
  g.button('t-fire', 'pointerdown', 1);
  g.button('t-fire', 'lostpointercapture', 1);
  g.button('t-fire', 'pointermove', 1);
  assert.deepEqual(g.keys, ['+Space', '-Space']);
  assert.deepEqual(g.touch.state().held, []);
});

test('the cross holds the arrow its finger is on, whatever other fingers do', t => {
  const g = mount(t);
  g.button('t-cross', 'pointermove', 1, 50, 200);            // passing over it without a press (a mouse)
  assert.deepEqual(g.keys, []);
  g.button('t-cross', 'pointerdown', 1, 50, 200);
  g.finger('pointerdown', 2, 300, 100); g.finger('pointermove', 2, 320, 100); g.finger('pointermove', 2, 340, 110);
  assert.deepEqual(g.sent, [['by', -40, -20]]);                // the camera goes meanwhile
  g.button('t-fire', 'pointerdown', 3);
  g.button('t-cross', 'pointermove', 1, 105, 150);
  assert.deepEqual(g.touch.state().held.sort(), ['ArrowUp', 'Space']);
  g.button('t-cross', 'pointermove', 1, 102, 199);           // its middle
  g.button('t-cross', 'pointerup', 1, 102, 199);
  g.button('t-fire', 'pointerup', 3);
  assert.deepEqual(g.keys, ['+ArrowLeft', '+Space', '-ArrowLeft', '+ArrowUp', '-ArrowUp', '-Space']);
});

test('the fuse unfolds its row; a digit is down for 80 ms and folds it', t => {
  const timers = handTimers(t), g = mount(t), row = g.parts['t-fuse-row'];
  const press = target => { g.on(target, 'pointerdown', 1); g.on(target, 'pointerup', 1); };
  press(g.parts['t-fuse']); assert.equal(row.hidden, false);
  press(g.parts['t-fuse']); assert.equal(row.hidden, true);
  press(g.parts['t-fuse']); press(row.children[2]);
  assert.equal(row.hidden, true);
  timers.tick(79); assert.deepEqual(g.keys, ['+Digit3']);
  timers.tick(1); assert.deepEqual(g.keys, ['+Digit3', '-Digit3']);
  press(row.children[0]); timers.tick(50); press(row.children[4]); timers.tick(50);     // another one meanwhile
  assert.deepEqual(g.keys.slice(2), ['+Digit1', '-Digit1', '+Digit5']);
  timers.tick(30); assert.deepEqual(g.keys.slice(5), ['-Digit5']);
});

for (const [what, happen] of [
  ['a cancelled touch', g => g.finger('pointercancel', 5)],
  ['a page that gets hidden', g => { g.doc.hidden = true; g.doc.dispatchEvent(new Event('visibilitychange')); }],
  ['a page that is left', g => g.win.dispatchEvent(new Event('pagehide'))],
  ['a window that loses the focus', g => g.win.dispatchEvent(new Event('blur'))],
  ['a picture that loses the focus', g => g.canvas.dispatchEvent(new Event('blur'))],
  ['the end of full screen', g => g.doc.dispatchEvent(new Event('fullscreenchange'))],
  ['the end of the layer', g => g.touch.detach()],
]) {
  test(`${what} lets every key go, and a finger still there presses none until it lands again`, t => {
    const g = mount(t);
    g.button('t-cross', 'pointerdown', 1, 50, 200); g.button('t-fire', 'pointerdown', 2);
    g.on(g.parts['t-fuse-row'].children[0], 'pointerdown', 3);
    happen(g);
    assert.deepEqual(g.keys, ['+ArrowLeft', '+Space', '+Digit1', '-ArrowLeft', '-Space', '-Digit1']);
    assert.deepEqual(g.touch.state().held, []);
    g.button('t-cross', 'pointermove', 1, 150, 200);
    assert.equal(g.keys.length, 6);
  });
}

test('a page that is seen again, or goes full screen, keeps the keys', t => {
  const g = mount(t);
  g.button('t-fire', 'pointerdown', 1);
  g.doc.dispatchEvent(new Event('visibilitychange'));
  g.doc.fullscreenElement = g.stage; g.doc.dispatchEvent(new Event('fullscreenchange'));
  assert.deepEqual(g.touch.state().held, ['Space']);
});

test('the buttons fade 4 s after the last touch, not under a finger, and any touch brings them back', t => {
  const timers = handTimers(t), g = mount(t), faded = () => g.touch.state().faded;
  timers.tick(3999); assert.equal(faded(), false);
  timers.tick(1); assert.equal(faded(), true);
  g.finger('pointerdown', 1, 100, 100); assert.equal(faded(), false);
  g.button('t-fire', 'pointerdown', 2);
  g.finger('pointerup', 1, 100, 100);
  timers.tick(9000); assert.equal(faded(), false);           // the shot's power is still being held
  g.button('t-fire', 'pointerup', 2);
  timers.tick(3999); assert.equal(faded(), false);
  timers.tick(1); assert.equal(faded(), true);
  g.touch.detach();
  assert.deepEqual([faded(), timers.waiting.size], [false, 0]);
});

test('the buttons fade after a digit is picked, also where a hidden button hears nothing of its finger', t => {
  const timers = handTimers(t), g = mount(t), row = g.parts['t-fuse-row'], digit = row.children[1];
  g.button('t-fuse', 'pointerdown', 1); g.button('t-fuse', 'pointerup', 1);
  g.on(digit, 'pointerdown', 2);
  assert.deepEqual(digit.captured, [2]);                     // its lift comes here wherever the finger is
  if (!row.hidden) g.on(digit, 'pointerup', 2);
  assert.equal(row.hidden, true);
  timers.tick(4000);
  assert.deepEqual([g.touch.state().faded, g.touch.state().held], [true, []]);
});

test('a press on a button does not take the keyboard from the picture', t => {
  const g = mount(t);
  for (const type of ['touchstart', 'mousedown']) {
    const e = new Event(type, { cancelable: true });
    g.parts.touch.dispatchEvent(e);
    assert.ok(e.defaultPrevented, type);
  }
});

// ---- the magnifier over the game's own panels, and the page's menu.  Time goes by hand, a frame of the game a millisecond
function lupaMount(t, o) {
  const timers = handTimers(t), g = mount(t, o);
  const pass = async (ms = 1000) => { for (let i = 0; i < ms; i++) { timers.tick(1); await settle(); } };
  /** what the player sees: [the magnifier, the game's open panel] */
  const now = () => [g.touch.state().lupa, g.game.panel];
  const lefts = () => g.sent.filter(([what, b, down]) => what === 'button' && b === 0 && down).length;
  const toMenu = async () => { g.push('t-menu'); g.click('s-menu'); await pass(); };
  return { ...g, timers, pass, now, lefts, toMenu };
}
const AIMS = { view: { aiming: true, aimX: 640, aimY: 333 } };
/** the magnifier is off and a tap in the picture is an ordinary one */
async function ordinary(g) {
  assert.equal(g.touch.state().lupa, null);
  assert.deepEqual([g.canvas.style.transform, g.parts['t-close'].hidden, 'lupa' in g.parts.touch.dataset], ['', true, false]);
  const n = g.game.hits.length;
  g.v.aiming = true;
  g.tap(700, 300);
  await g.pass();
  assert.deepEqual(g.game.hits.slice(n).map(h => h[0]), [null]);
  assert.deepEqual(g.clicks.at(-1), [700, 300]);
}

test('Weapons opens the panel and enlarges it in the middle; only Close is there, and no key stays down', async t => {
  const g = lupaMount(t);
  g.button('t-cross', 'pointerdown', 1, 50, 200);
  g.push('t-weapons');
  assert.deepEqual(g.keys, ['+ArrowLeft', '-ArrowLeft']);
  await g.pass();
  assert.deepEqual(g.now(), ['weapons', 'weapons']);
  assert.deepEqual([g.parts['t-close'].hidden, g.parts.touch.dataset.lupa], [false, 'weapons']);
  const c = g.canvas.getBoundingClientRect(), r = panelRect('weapons', 1280, 666), k = c.width / 1280;
  assert.ok(k > 0.5);
  assert.ok(Math.abs(c.left + (r.x + r.w / 2) * k - 340) < 0.01 && Math.abs(c.top + (r.y + r.h / 2) * k - 176.5) < 0.01);
  assert.equal(g.lefts(), 0);
});

for (const rows of [6, 8, 9, 11]) {
  test(`a weapon panel of ${rows} rows (the game leaves out a row with no weapon): it is measured, enlarged and hit where it is`, async t => {
    const g = lupaMount(t, { size: [1040, 480] }), h = 22 + 29 * rows;
    g.game.weaponsH = h;
    g.push('t-weapons'); await g.pass();
    assert.deepEqual(g.now(), ['weapons', 'weapons']);
    const c = g.canvas.getBoundingClientRect(), r = panelRect('weapons', 1040, 480, h), k = c.height / 480;
    assert.ok(Math.abs(c.top + (r.y + r.h / 2) * k - 176.5) < 0.01, 'the panel as it is stands in the middle');
    g.tapIn('weapons', 46, 22 + 29 * (rows - 1) + 10); await g.pass();          // its last row
    assert.deepEqual(g.game.hits, [['weapons', 46, 22 + 29 * (rows - 1) + 10]]);
    g.push('t-weapons'); await g.pass();
    g.tapIn('weapons', 46, 30); await g.pass();                                  // and its first
    assert.deepEqual(g.game.hits.slice(1), [['weapons', 46, 30]]);
  });
}

test('a cursor that stops where no panel ends is not believed: the height stays', async t => {
  const g = lupaMount(t, { size: [1040, 480] });
  g.game.weaponsH = 200;                                                         // no 22 + 29 n
  g.push('t-weapons'); await g.pass();
  assert.deepEqual(g.now(), ['weapons', 'weapons']);
  assert.ok(g.logs.some(l => /no height of a panel/.test(l)));
});

test('a key pressed while the panel is opening is let go when it is there', async t => {
  const g = lupaMount(t);
  g.push('t-weapons');
  g.button('t-fire', 'pointerdown', 1);
  await g.pass();
  assert.deepEqual([g.now(), g.touch.state().held], [['weapons', 'weapons'], []]);
});

for (const size of [[1280, 666], [1040, 480]]) for (const [x, y] of [[0, 0], [33, 47], [110, 280]]) {
  test(`a tap on a weapon at ${x},${y} of the panel clicks just there, in a picture of ${size}`, async t => {
    const g = lupaMount(t, { size });
    g.push('t-weapons'); await g.pass();
    g.tapIn('weapons', 100, 282); await g.pass(3);           // more taps than one: the first picks, the others are over
    g.tapIn('weapons', x, y); await g.pass();
    assert.deepEqual(g.game.hits, [['weapons', 100, 282]]);
    assert.deepEqual(g.now(), [null, null]);
    g.push('t-weapons'); await g.pass();
    g.tapIn('weapons', x, y); await g.pass();
    assert.deepEqual(g.game.hits.slice(1), [['weapons', x, y]]);
  });
}

test('a tap on an empty cell leaves the panel and the magnifier', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); await g.pass();
  g.tapIn('weapons', 140, 50); await g.pass();
  assert.deepEqual([g.now(), g.game.hits], [['weapons', 'weapons'], [['weapons', 140, 50]]]);
  g.tapIn('weapons', 60, 50); await g.pass();
  assert.deepEqual(g.now(), [null, null]);
});

for (const [what, end] of [['Close', g => g.push('t-close')], ['a tap beside the panel', g => g.tap(1000, 400)]]) {
  test(`${what} closes the weapon panel without a click in it`, async t => {
    const g = lupaMount(t);
    g.push('t-weapons'); await g.pass();
    end(g); await g.pass();
    assert.deepEqual([g.now(), g.lefts()], [[null, null], 0]);
    await ordinary(g);
  });
  test(`${what} leaves the panel closed also when the game has closed it just before`, async t => {
    const g = lupaMount(t);
    g.push('t-weapons'); await g.pass();
    g.open(null);
    end(g); await g.pass();
    assert.deepEqual([g.now(), g.lefts()], [[null, null], 0]);
    await ordinary(g);
  });
}

test('Close pressed while the page looks whether the panel is open is not lost', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); await g.pass();
  for (let i = 0, n = g.sent.length; g.sent.length === n && i < 1100; i++) await g.pass(1);     // the look has begun
  g.push('t-close'); await g.pass();
  assert.deepEqual(g.now(), [null, null]);
});

test('no magnifier where the panel does not open (the computer\'s turn)', async t => {
  const g = lupaMount(t);
  g.game.weapons = false;
  g.push('t-weapons'); await g.pass();
  assert.deepEqual(g.now(), [null, null]);
  await ordinary(g);
});

test('Weapons ends with the panel open also when it was open already', async t => {
  const g = lupaMount(t);
  g.open('weapons');
  g.push('t-weapons'); await g.pass();
  assert.deepEqual(g.now(), ['weapons', 'weapons']);
});

test('the magnifier ends within about a second after the game has closed the panel', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); await g.pass(5000);
  assert.deepEqual(g.now(), ['weapons', 'weapons']);          // looking whether it is open leaves it open
  g.open(null); await g.pass(1400);
  await ordinary(g);
});

for (const [what, cursor] of [['', [40, 60]], [', its cursor left in the corner', [0, 0]]]) {
  test(`a tap on a panel the game has just closed clicks nothing in the game${what}`, async t => {
    const g = lupaMount(t);
    g.push('t-weapons'); await g.pass();
    g.open(null); [g.v.panelX, g.v.panelY] = cursor;
    g.tapIn('weapons', 60, 50); await g.pass();
    assert.deepEqual([g.now(), g.lefts(), g.game.camera], [[null, null], 0, [0, 0]]);
    await ordinary(g);
  });
}

test('under the magnifier there is no drag and no zoom', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); await g.pass();
  const n = g.sent.length;
  g.finger('pointerdown', 1, 100, 100); g.finger('pointermove', 1, 130, 100); g.finger('pointermove', 1, 160, 100);
  g.finger('pointerdown', 2, 300, 100); g.finger('pointermove', 2, 500, 100);
  g.finger('pointerup', 1, 160, 100); g.finger('pointerup', 2, 500, 100);
  assert.equal(g.sent.length, n);
  assert.deepEqual(g.now(), ['weapons', 'weapons']);
});

test('15 s without a touch close the panel; a touch starts them anew', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); await g.pass(10000);
  g.tapIn('weapons', 140, 50); await g.pass(14900);
  assert.deepEqual(g.now(), ['weapons', 'weapons']);
  await g.pass(1000);
  assert.deepEqual(g.now(), [null, null]);
  await g.toMenu(); await g.pass(15100);
  assert.deepEqual(g.now(), [null, null]);
});

test('a window of another size gets the panel in its middle again', async t => {
  const g = lupaMount(t);
  g.win.dispatchEvent(new Event('resize'));
  assert.equal(g.canvas.style.transform, '');
  g.push('t-weapons'); await g.pass();
  const was = g.canvas.style.transform;
  g.parts.touch.box = { left: 0, top: 0, width: 500, height: 353 };
  g.win.dispatchEvent(new Event('resize'));
  assert.notEqual(g.canvas.style.transform, was);
});

test('the menu button opens the page\'s own menu and lets every key go; Continue closes it', t => {
  const g = mount(t), sheet = g.parts.sheet;
  g.button('t-fire', 'pointerdown', 1);
  g.push('t-menu');
  assert.deepEqual([sheet.hidden, g.keys], [false, ['+Space', '-Space']]);
  g.click('s-continue');
  assert.deepEqual([sheet.hidden, g.canvas.focused, g.sent, g.logs], [true, 1, [], []]);
});

test('Full screen and Quit game are the page\'s, and full screen is offered only where there is one', async t => {
  const g = mount(t), { sheet } = g.parts, full = g.parts['s-full'];
  await settle(); g.push('t-menu'); assert.equal(full.hidden, true);
  g.click('s-continue');
  g.doc.fullscreenEnabled = true;
  await settle(); g.push('t-menu'); assert.equal(full.hidden, false);
  g.click('s-full'); assert.deepEqual([g.logs, sheet.hidden], [['full screen'], true]);
  await settle(); g.push('t-menu'); g.click('s-quit'); assert.deepEqual([g.logs, sheet.hidden], [['full screen', 'quit'], true]);
  await settle(); g.push('t-menu'); g.touch.detach();
  assert.equal(sheet.hidden, true);
});

test('Game\'s menu opens the game\'s menu under the magnifier, beside Close', async t => {
  const g = lupaMount(t);
  await g.toMenu();
  assert.deepEqual([g.now(), g.parts.sheet.hidden, g.keys], [['menu', 'menu'], true, ['+Escape', '-Escape']]);
  const c = g.canvas.getBoundingClientRect(), r = panelRect('menu', 1280, 666), k = c.width / 1280;
  assert.ok(k > 0.5 && c.left + r.x * k >= 7.99 && c.left + (r.x + r.w) * k <= 572.01);
});

test('a tap on no row leaves the menu', async t => {
  const g = lupaMount(t);
  await g.toMenu();
  g.tapIn('menu', 200, 20); await g.pass();
  assert.deepEqual([g.now(), g.game.hits], [['menu', 'menu'], [['menu', 200, 20]]]);
});

for (const [row, y] of [['Force Sudden Death', 67], ['Draw This Round', 84]]) {
  test(`${row} asks too: NO goes back to the menu, YES ends the magnifier and the game goes on`, async t => {
    const g = lupaMount(t);
    await g.toMenu();
    g.tapIn('menu', 338, y); await g.pass(2000);
    assert.deepEqual(g.now(), ['menu', 'sure']);
    g.tapIn('sure', 180, 40); await g.pass();
    assert.deepEqual([g.now(), g.game.hits.at(-1)], [['menu', 'menu'], ['sure', 127, 31]]);
    g.tapIn('menu', 5, y); await g.pass();
    g.tapIn('sure', 10, 24); await g.pass();
    assert.deepEqual([g.now(), g.game.hits.at(-1), g.game.over], [[null, null], ['sure', 63, 31], false]);
    await ordinary(g);
  });
}

test('a tap on neither answer leaves the question and the magnifier, and clicks nothing', async t => {
  const g = lupaMount(t);
  await g.toMenu();
  g.tapIn('menu', 170, 102); await g.pass();
  for (const [panel, x, y] of [['sure', 96, 8], ['sure', 30, 21], ['menu', 170, 84], ['sure', 250, 31]]) { g.tapIn(panel, x, y); await g.pass(); }
  assert.deepEqual([g.now(), g.lefts()], [['menu', 'sure'], 1]);
});

test('NO that has no effect leaves the question under the magnifier', async t => {
  const g = lupaMount(t), press = g.input.mouseButton;
  await g.toMenu();
  g.tapIn('menu', 170, 102); await g.pass();
  g.input.mouseButton = () => {};
  g.tapIn('sure', 127, 31); await g.pass();
  assert.deepEqual(g.now(), ['menu', 'sure']);
  g.input.mouseButton = press;
  g.tapIn('sure', 127, 31); await g.pass();
  assert.deepEqual(g.now(), ['menu', 'menu']);
});

test('Quit The Game asks under the same magnifier: NO goes back to the menu, YES ends the game and the layer', async t => {
  const g = lupaMount(t);
  await g.toMenu();
  const was = g.canvas.style.transform;
  g.tapIn('menu', 170, 102); await g.pass();
  assert.deepEqual([g.now(), g.canvas.style.transform], [['menu', 'sure'], was]);
  await g.pass(1500);                                         // view().menu is false all the time, which is right here
  assert.deepEqual(g.now(), ['menu', 'sure']);
  g.tapIn('sure', 127, 31); await g.pass();
  assert.deepEqual(g.now(), ['menu', 'menu']);
  g.tapIn('menu', 170, 102); await g.pass();
  g.tapIn('sure', 63, 31); await g.pass(20);
  assert.deepEqual([g.game.over, g.game.hits.at(-1)], [true, ['sure', 63, 31]]);
  g.touch.detach(); await settle();                           // as main.ts does, while the page still waits for the menu
  assert.deepEqual([g.timers.waiting.size, everything(g).filter(x => x.listeners), g.logs], [0, [], []]);
  assert.deepEqual([g.touch.state().lupa, g.canvas.style.transform, 'lupa' in g.parts.touch.dataset], [null, '', false]);
});

for (const [what, end] of [['Close', g => g.push('t-close')], ['a tap beside the menu', g => g.tap(300, 450)]]) {
  test(`${what} closes the menu, and the question before it by Escape, without a click`, async t => {
    const g = lupaMount(t);
    await g.toMenu();
    end(g); await g.pass();
    assert.deepEqual([g.now(), g.lefts()], [[null, null], 0]);
    await g.toMenu();
    g.tapIn('menu', 170, 102); await g.pass();
    end(g); await g.pass();
    assert.deepEqual([g.now(), g.game.over, g.lefts()], [[null, null], false, 1]);
    await ordinary(g);
  });
}

test('the magnifier ends when something else has closed the menu, and a tap then clicks nothing in the game', async t => {
  const g = lupaMount(t);
  await g.toMenu();
  g.open(null); await g.pass(600);
  await ordinary(g);
  await g.toMenu();
  const n = g.lefts();
  g.open(null); g.tapIn('menu', 170, 102); await g.pass();
  assert.deepEqual([g.now(), g.lefts()], [[null, null], n]);
});

test('15 s without a touch close the question and the menu', async t => {
  const g = lupaMount(t);
  await g.toMenu();
  g.tapIn('menu', 170, 102); await g.pass(16000);
  assert.deepEqual([g.now(), g.game.over], [[null, null], false]);
});

test('the menu button pressed while Weapons is opening: the sheet waits, and Game\'s menu closes the weapon panel first', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); g.push('t-menu');
  assert.equal(g.parts.sheet.hidden, true);
  await g.pass();
  assert.deepEqual([g.now(), g.parts.sheet.hidden], [['weapons', 'weapons'], false]);
  g.click('s-menu'); await g.pass(2000);
  assert.deepEqual([g.now(), g.parts.touch.dataset.lupa], [['menu', 'menu'], 'menu']);
});

test('a game that stands still is not taken for one that has closed the panel', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); await g.pass();
  g.game.stalled = true; await g.pass(2000);
  g.game.stalled = false; await g.pass(1500);
  assert.deepEqual([g.now(), g.logs], [['weapons', 'weapons'], []]);
  g.game.stalled = true; await g.pass(6000);                 // so long that the look gives up
  g.game.stalled = false; await g.pass(3000);
  assert.deepEqual(g.now(), ['weapons', 'weapons']);
  assert.ok(g.logs.some(l => l.includes('no frames')));
});

test('no magnifier where the menu does not open; one that was open already ends open', async t => {
  const g = lupaMount(t);
  g.game.menu = false;
  await g.toMenu(); await g.pass(1200);
  assert.deepEqual([g.now(), g.keys], [[null, null], ['+Escape', '-Escape', '+Escape', '-Escape']]);
  await ordinary(g);
  g.game.menu = true; g.open('menu');
  await g.toMenu(); await g.pass(600);
  assert.deepEqual(g.now(), ['menu', 'menu']);
});

test('the end of the layer in the middle of a press lets the button go and leaves nothing waiting', async t => {
  const g = lupaMount(t);
  g.push('t-weapons'); g.push('t-weapons');                   // one runs, another waits its turn
  await g.pass(1);
  g.touch.detach(); await settle();
  assert.deepEqual(g.sent, [['button', 1, true], ['button', 1, false]]);
  assert.deepEqual([g.timers.waiting.size, everything(g).filter(x => x.listeners), g.logs], [0, [], []]);
});

for (const late of [0, 1, 2, 3]) {
  test(`travel that shows ${late} frames late: the panel is seen open, the pick is exact, Close closes, and so in the menu`, async t => {
    const g = lupaMount(t, { late, size: [1040, 480] });
    g.push('t-weapons'); await g.pass(6000);                 // several looks whether it is open
    assert.deepEqual([g.now(), g.v.panelX, g.v.panelY], [['weapons', 'weapons'], 40, 60]);   // measured (its cursor went to the foot) and put back
    g.tapIn('weapons', 110, 280); await g.pass();
    assert.deepEqual([g.now(), g.game.hits], [[null, null], [['weapons', 110, 280]]]);
    g.push('t-weapons'); await g.pass();
    g.tapIn('weapons', 0, 0); await g.pass(1500);            // from the panel's foot to its corner
    assert.deepEqual([g.now(), g.game.hits.slice(1)], [[null, null], [['weapons', 0, 0]]]);
    g.push('t-weapons'); await g.pass();
    g.push('t-close'); await g.pass();
    assert.deepEqual([g.now(), g.game.hits.length], [[null, null], 2]);
    await g.toMenu();
    g.tapIn('menu', 170, 102); await g.pass(); g.tapIn('sure', 127, 31); await g.pass();
    assert.deepEqual([g.now(), g.game.hits.slice(2)], [['menu', 'menu'], [['menu', 170, 102], ['sure', 127, 31]]]);
  });
}

test('a look whose pixel shows only in the third frame still finds the panel open', async t => {
  const g = lupaMount(t, { late: 2 });
  g.push('t-weapons'); await g.pass(100);
  const n = g.sent.length, from = () => g.v.frame;
  for (let i = 0; g.sent.length === n && i < 1100; i++) await g.pass(1);
  const f = from();
  for (let i = 0; from() < f + 2 && i < 50; i++) await g.pass(1);
  assert.equal(g.v.panelX, 40);                               // two frames have passed, and nothing is to be seen
  await g.pass(100);
  assert.deepEqual([g.now(), g.v.panelX, g.sent.slice(n)], [['weapons', 'weapons'], 40, [['by', -1, 0], ['by', 1, 0]]]);
});

test('a cell the cursor does not get to exactly is not clicked', async t => {
  const g = lupaMount(t), by = g.input.mouseBy;
  g.push('t-weapons'); await g.pass();
  g.input.mouseBy = (dx, dy) => by(dx > 1 ? dx - 1 : dx, dy);   // every travel to the right falls a pixel short
  g.game.weapons = false;
  g.tapIn('weapons', 60, 50); await g.pass(500);
  assert.equal(g.v.panelX, 60);                               // the difference sent once more, a single pixel, got it there
  assert.equal(g.lefts(), 1);
  g.game.weapons = true; g.input.mouseBy = by;
  g.push('t-weapons'); await g.pass();
  g.input.mouseBy = (dx, dy) => by(dx > 1 ? dx - 9 : dx, dy);
  g.tapIn('weapons', 60, 50); await g.pass(1500);
  assert.deepEqual([g.now(), g.lefts()], [['weapons', 'weapons'], 1]);
  assert.ok(g.logs.some(l => l.includes('no click')));
});
