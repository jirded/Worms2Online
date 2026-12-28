// node --test: where the game's panels are in its picture and how the magnifier shows them (web-w2/src/lupa.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { panelRect, menuArea, inRect, lupaView, MENU_ROWS, SURE_YES, SURE_NO, sureAnswer, weaponsHeight, WEAPONS_H } = await loadTs('web-w2/src/lupa.ts');

const PHONE = { game: [1040, 480], box: { x: 0, y: 0, w: 832, h: 384 }, view: [832, 384] };
const TABLET = { game: [864, 648], box: { x: 0, y: 0, w: 1080, h: 810 }, view: [1080, 810] };
/** where a rectangle of the picture is in the window under the magnifier */
function shown(r, { game, box }, v) {
  const k = [box.w / game[0], box.h / game[1]];
  return { x: box.x + v.dx + r.x * k[0] * v.scale, y: box.y + v.dy + r.y * k[1] * v.scale, w: r.w * k[0] * v.scale, h: r.h * k[1] * v.scale };
}
/** the rectangle lies in the window with the margin, in its middle both ways */
function fits(s, [w, h], margin = 8) {
  const e = 1e-6;
  assert.ok(s.x >= margin - e && s.y >= margin - e && s.x + s.w <= w - margin + e && s.y + s.h <= h - margin + e, JSON.stringify(s));
  assert.ok(Math.abs(s.x + s.w / 2 - w / 2) < e && Math.abs(s.y + s.h / 2 - h / 2) < e, JSON.stringify(s));
}

test('the panels are where the game draws them', () => {
  assert.deepEqual(panelRect('weapons', 1280, 666), { x: 1120, y: 362, w: 151, h: 283 });
  assert.deepEqual(panelRect('weapons', 1280, 666, 196), { x: 1120, y: 449, w: 151, h: 196 });   // six rows: it stands on its lower edge
  assert.deepEqual(panelRect('menu', 1280, 666), { x: 10, y: 212, w: 339, h: 114 });
  assert.deepEqual(panelRect('sure', 1280, 666), { x: 83, y: 335, w: 192, h: 44 });
  assert.deepEqual(menuArea(1280, 666), { x: 10, y: 212, w: 339, h: 167 });
});

test('the panels lie inside the picture, the menu and its question inside their area, the rows inside their boxes', () => {
  const within = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  for (const [w, h] of [[1040, 480], [864, 648], [1348, 480]]) {
    for (const p of ['weapons', 'menu', 'sure']) assert.ok(within(panelRect(p, w, h), { x: 0, y: 0, w, h }), `${p} in ${w}x${h}`);
    for (const p of ['menu', 'sure']) assert.ok(within(panelRect(p, w, h), menuArea(w, h)), `${p} in its area, ${w}x${h}`);
  }
  assert.ok(MENU_ROWS[0] < 67 && MENU_ROWS[1] > 102 && MENU_ROWS[1] < panelRect('menu', 1040, 480).h);
});

test('the question is answered in its lower half, YES on the left and NO on the right', () => {
  assert.deepEqual([SURE_YES, SURE_NO], [[63, 31], [127, 31]]);
  for (const [x, y] of [[0, 22], [95, 43], [63, 31]]) assert.equal(sureAnswer(x, y), SURE_YES);
  for (const [x, y] of [[96, 22], [191, 43], [127, 31]]) assert.equal(sureAnswer(x, y), SURE_NO);
  for (const [x, y] of [[96, 8], [63, 21], [-1, 31], [192, 31], [63, 44]]) assert.equal(sureAnswer(x, y), null);
});

test('a place is in a rectangle from its first pixel to its last', () => {
  const r = { x: 10, y: 20, w: 30, h: 40 };
  for (const [x, y] of [[10, 20], [39.9, 59.9]]) assert.ok(inRect(r, x, y));
  for (const [x, y] of [[9.9, 20], [10, 19.9], [40, 30], [20, 60]]) assert.ok(!inRect(r, x, y));
});

test('on a phone a weapon\'s cell and a row of the menu are large enough for a finger', () => {
  const css = PHONE.box.w / PHONE.game[0];
  for (const [r, part, least] of [[panelRect('weapons', ...PHONE.game), 28, 36], [panelRect('menu', ...PHONE.game), 17, 30], [menuArea(...PHONE.game), 17, 30]]) {
    const v = lupaView(r, PHONE.game, PHONE.box, PHONE.view);
    fits(shown(r, PHONE, v), PHONE.view);
    assert.ok(v.scale >= 1 && v.scale <= 3, String(v.scale));
    assert.ok(part * css * v.scale >= least, `${part * css * v.scale} CSS px`);
  }
});

test('on a tablet they are magnified too, and stay in the window', () => {
  for (const r of [panelRect('weapons', ...TABLET.game), menuArea(...TABLET.game)]) {
    const v = lupaView(r, TABLET.game, TABLET.box, TABLET.view);
    assert.ok(v.scale >= 1 && v.scale <= 3);
    fits(shown(r, TABLET, v), TABLET.view);
  }
});

test('a picture that does not start at the window\'s corner is brought to the middle as well', () => {
  const at = { game: [864, 648], box: { x: 160, y: 0, w: 512, h: 384 }, view: [832, 384] }, r = panelRect('weapons', 864, 648);
  fits(shown(r, at, lupaView(r, at.game, at.box, at.view)), at.view);
  fits(shown(r, at, lupaView(r, at.game, at.box, at.view, 30)), at.view, 30);
});

test('no more than three times, and never smaller than it is', () => {
  const small = { x: 100, y: 100, w: 20, h: 20 }, large = { x: 0, y: 0, w: 1040, h: 480 };
  assert.equal(lupaView(small, PHONE.game, PHONE.box, PHONE.view).scale, 3);
  assert.equal(lupaView(large, PHONE.game, PHONE.box, [400, 200]).scale, 1);
});

test('the heights a weapon panel can have: 22 pixels and 29 a row', () => {
  for (const h of [51, 196, 254, WEAPONS_H, 399]) assert.ok(weaponsHeight(h), `${h}`);
  for (const h of [0, 22, 141, 200, 282, 284, 428]) assert.ok(!weaponsHeight(h), `${h}`);
});
