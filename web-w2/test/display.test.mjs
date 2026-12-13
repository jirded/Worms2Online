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
  assert.deepEqual(D.displayFrom({ screen: 'huge', zoom: 'yes', smooth: false, blood: true }), { screen: 'screen', fullscreen: false, zoom: true, smooth: false, background: 5, fastCpu: true, blood: true });
  assert.deepEqual(D.displayFrom({ screen: 'original', fullscreen: true, zoom: false, smooth: true, background: 3, fastCpu: false, blood: false }), { screen: 'original', fullscreen: true, zoom: false, smooth: true, background: 3, fastCpu: false, blood: false });
  assert.equal(D.displayFrom({ background: 9 }).background, 5);
});
