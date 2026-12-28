// node --test web-w2/test/*.test.mjs
// The picture's settings: the sizes the game is told, and the two .ini files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const D = await loadTs('web-w2/src/display.ts');

test('the original game: no sizes at all (no module is loaded)', () => {
  assert.equal(D.sizesOf('original', 1920, 1080), null);
});
test('a 1920x1080 screen: what W2-Plus itself recommends, the cavern 1518x854', () => {
  assert.deepEqual(D.sizesOf('screen', 1920, 1080), { w: 1920, h: 1080, cavernW: 1518, cavernH: 854 });
  assert.deepEqual(D.sizesOf('1920x1080', 800, 600), { w: 1920, h: 1080, cavernW: 1518, cavernH: 854 });
});
test('a larger screen keeps its shape and is no larger than 1920x1080', () => {
  assert.deepEqual(D.sizesOf('screen', 3840, 2160), { w: 1920, h: 1080, cavernW: 1518, cavernH: 854 });
  assert.deepEqual(D.sizesOf('screen', 2560, 1600), { w: 1728, h: 1080, cavernW: 1366, cavernH: 854 });
  const wide = D.sizesOf('screen', 3440, 1440);
  assert.equal(wide.w, 1920); assert.equal(wide.h, 804);
  assert.deepEqual([wide.cavernW, wide.cavernH], [1920, 804]);
});
test('a small or upright window: never less than 640x480', () => {
  assert.deepEqual(D.sizesOf('screen', 1280, 720), { w: 1280, h: 720, cavernW: 1280, cavernH: 720 });
  assert.deepEqual(D.sizesOf('screen', 320, 240), { w: 640, h: 480, cavernW: 640, cavernH: 480 });
  const phone = D.sizesOf('screen', 390, 844);
  assert.ok(phone.w >= 640 && phone.h >= 480 && phone.h <= 1080);
});
test('the window, not the screen: a browser window on a 1920x1080 screen is wider for its height, and so is the picture', () => {
  for (const [w, h] of [[1920, 947], [1920, 911], [1264, 705], [2560, 1297], [1707, 838]]) {
    const s = D.sizesOf('screen', w, h);
    assert.ok(Math.abs(s.w / s.h - w / h) < 0.01, `${w}x${h} -> ${s.w}x${s.h}`);
    assert.ok(Math.abs(s.cavernW / s.cavernH - w / h) < 0.01 || s.cavernW === 1920, `${w}x${h} -> a cavern ${s.cavernW}x${s.cavernH}`);
    assert.ok(s.w <= 1920 && s.h <= 1080);
  }
  assert.deepEqual(D.sizesOf('screen', 1264, 705), { w: 1264, h: 706, cavernW: 1264, cavernH: 706 });   // a window that fits: its own pixels (to an even number)
});
test('sizes are even numbers', () => {
  for (const [w, h] of [[1366, 768], [1536, 864], [1440, 900], [1707, 1067], [2256, 1504]]) {
    const s = D.sizesOf('screen', w, h);
    for (const v of Object.values(s)) assert.equal(v % 2, 0, `${w}x${h}: ${JSON.stringify(s)}`);
    assert.ok(s.w <= 1920 && s.h <= 1080 && s.cavernH <= 854 && s.cavernW <= 1920);
  }
});
test('ReSolution.ini: the four sizes, zooming on or off, Windows line ends', () => {
  const ini = D.resolutionIni({ w: 1920, h: 1080, cavernW: 1518, cavernH: 854 }, true);
  assert.match(ini, /^\[Resolution\]\r\nScreenWidth = 1920\r\nScreenHeight = 1080\r\nCavernScreenWidth = 1518\r\nCavernScreenHeight = 854\r\n/);
  assert.match(ini, /\[Zooming\]\r\nEnable = 1\r\nUseMouseWheel = 1\r\nUseKeyboardZoom = 1\r\n/);
  assert.match(D.resolutionIni({ w: 800, h: 600, cavernW: 800, cavernH: 600 }, false), /\[Zooming\]\r\nEnable = 0\r\nUseMouseWheel = 0\r\nUseKeyboardZoom = 0\r\n/);
  assert.ok(!/[^\r]\n/.test(ini));
});
test('ExtendedOptions.ini carries the blood', () => {
  assert.match(D.optionsIni({ ...D.defaultDisplay(), blood: true }), /RedBlood = 1\r\n/);
  assert.match(D.optionsIni(D.defaultDisplay()), /RedBlood = 0\r\nFastCPU = 1\r\n/);
  assert.match(D.optionsIni({ ...D.defaultDisplay(), fastCpu: false }), /FastCPU = 0\r\n/);
});
test('kept settings: anything that is not one becomes the default', () => {
  assert.deepEqual(D.displayFrom(undefined), D.defaultDisplay());
  assert.deepEqual(D.displayFrom({ screen: 'huge', zoom: 'yes', smooth: false, blood: true }), { screen: 'screen', fullscreen: false, zoom: true, smooth: false, background: 5, fastCpu: true, blood: true, touch: 'auto' });
  assert.deepEqual(D.displayFrom({ screen: 'original', fullscreen: true, zoom: false, smooth: true, background: 3, fastCpu: false, blood: false }), { screen: 'original', fullscreen: true, zoom: false, smooth: true, background: 3, fastCpu: false, blood: false, touch: 'auto' });
  assert.equal(D.displayFrom({ background: 9 }).background, 5);
});
test('touch: a phone gets 480 lines whatever its density', () => {
  assert.deepEqual(D.touchSizesOf(832, 384), { w: 1040, h: 480, cavernW: 1040, cavernH: 480 });
  assert.deepEqual(D.touchSizesOf(384, 832), D.touchSizesOf(832, 384));          // started upright: as if turned
});
test('touch: a tablet gets its height / 1.25', () => {
  assert.deepEqual(D.touchSizesOf(1080, 810), { w: 864, h: 648, cavernW: 864, cavernH: 648 });
});
test('touch: never more than 1920x1080, never less than 640x480', () => {
  const big = D.touchSizesOf(2560, 1440); assert.equal(big.h, 1080); assert.equal(big.w, 1920); assert.equal(big.cavernH, 854);
  const thin = D.touchSizesOf(300, 290); assert.ok(thin.w >= 640 && thin.h >= 480);
});
test('touch: wanted by the setting, or by the main pointer when automatic', () => {
  assert.equal(D.touchWanted('auto', true), true); assert.equal(D.touchWanted('auto', false), false);
  assert.equal(D.touchWanted('on', false), true); assert.equal(D.touchWanted('off', true), false);
});
test('touch: only "this window" follows the touch rule', () => {
  const d = { ...D.defaultDisplay(), screen: '1280x720' };
  assert.deepEqual(D.pictureSizes(d, true, [832, 384], [2163, 998]), D.sizesOf('1280x720', 2163, 998));
  assert.deepEqual(D.pictureSizes(D.defaultDisplay(), true, [832, 384], [2163, 998]), D.touchSizesOf(832, 384));
  assert.deepEqual(D.pictureSizes(D.defaultDisplay(), false, [832, 384], [2163, 998]), D.sizesOf('screen', 2163, 998));
});
test('touch: the setting is kept, and unknown values are automatic', () => {
  assert.equal(D.displayFrom({ touch: 'on' }).touch, 'on'); assert.equal(D.displayFrom({ touch: 7 }).touch, 'auto');
});
test('touch: a very long window is no wider than 1920', () => {
  assert.deepEqual(D.touchSizesOf(3440, 1440), { w: 1920, h: 1080, cavernW: 1518, cavernH: 854 });
});
test('touch: both sides are even numbers', () => {
  assert.deepEqual(D.touchSizesOf(1194, 834), { w: 956, h: 668, cavernW: 956, cavernH: 668 });
});
test('touch: full screen stays between the rounds of a match, and only there', () => {
  assert.equal(D.fullscreenStays(true, true), true);
  assert.equal(D.fullscreenStays(true, false), false);     // the match is over, or was abandoned
  assert.equal(D.fullscreenStays(false, true), false);     // a mouse: left after every round, as it always was
  assert.equal(D.fullscreenStays(false, false), false);
});
test('touch: full screen is offered to a game played by touch in the window, where there is full screen', () => {
  const guest = { playing: true, full: false, enabled: true, declined: false };
  assert.equal(D.offersFullscreen(guest), true);
  for (const not of [{ playing: false }, { full: true }, { enabled: false }, { declined: true }]) assert.equal(D.offersFullscreen({ ...guest, ...not }), false, JSON.stringify(not));
});
test('touch: decided at a match\'s first round and kept while the match goes on', () => {
  assert.equal(D.touchForRound(false, false, 'auto', true), true);     // no match yet: as the setting and the pointer say
  assert.equal(D.touchForRound(false, true, 'auto', false), false);    // the match before was played by touch: no matter
  assert.equal(D.touchForRound(true, true, 'auto', false), true);      // a mouse was plugged into the tablet between rounds
  assert.equal(D.touchForRound(true, false, 'auto', true), false);
  assert.equal(D.touchForRound(true, true, 'off', false), true);
});
