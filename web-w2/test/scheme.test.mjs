// node --test web-w2/test/*.test.mjs
// A scheme's files into game.dat.  The files here are made up: field n of a made-up file holds a number that says
// where it came from, so a byte in the wrong place shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const S = await loadTs('web-w2/src/scheme.ts'), G = await loadTs('web-w2/src/gamedat.ts');

/** a rules file whose field n is `f(n)` */
function opt(f, fields = 31) {
  const d = new Uint8Array(7 + 4 * fields), dv = new DataView(d.buffer);
  d.set([...'OPTFILE'].map(c => c.charCodeAt(0)));
  for (let n = 0; n < fields; n++) dv.setUint32(7 + 4 * n, f(n), true);
  return d;
}
/** a weapons file whose weapon w has `f(w, k)` as its u32 number k */
function wep(f) {
  const d = new Uint8Array(S.WEP_SIZE), dv = new DataView(d.buffer);
  d.set([...'WEPFILE'].map(c => c.charCodeAt(0)), 0x10);
  for (let w = 0; w < S.WEAPONS; w++) for (let k = 0; k < 35; k++) dv.setUint32(0x18 + w * 0x8c + 4 * k, f(w, k), true);
  return d;
}
const game = () => new Uint8Array(G.SIZE).fill(0xee);

test('the table: 394 stores, every one inside the scheme block and none on another', () => {
  assert.equal(S.TABLE_SIZE.weapons + S.TABLE_SIZE.rules + S.TABLE_SIZE.constants, 394);
  const g = game(), marks = new Uint8Array(G.SIZE);
  S.applyScheme(g, S.parseOpt(opt(() => 0x1234)), S.parseWep(wep(() => 0x5678)));
  for (let o = 0; o < G.SIZE; o++) if (g[o] !== 0xee) marks[o] = 1;
  const written = [...marks.keys()].filter(o => marks[o]);
  assert.ok(written.length > 380, `${written.length} bytes written`);
  const scheme = written.filter(o => o >= 0xa98);
  assert.ok(scheme.length > 380 && scheme[scheme.length - 1] < 0xc58, 'the scheme block');
  assert.ok(written.filter(o => o < 0xa98).every(o => { const r = (o - 0x468) % 0x108; return o >= 0x468 && r >= 0x14 && r < 0x44; }), 'and the teams\' ammunition, nothing else');
  for (const o of [0xa98, 0xa99, 0xa9e, 0xa9f, 0xaa0, 0xaa1, 0xc51]) assert.equal(g[o], 0xee, `0x${o.toString(16)} is left alone`);
});

test('the rules: the fields whose place in the file is known', () => {
  const g = game();
  S.applyScheme(g, S.parseOpt(opt(n => [15, 45][n] ?? n)), null);
  const dv = new DataView(g.buffer);
  assert.equal(dv.getUint16(0xc40, true), 15 * 60);                   // round time: minutes -> seconds
  assert.equal(dv.getUint16(0xc42, true), 45);                        // turn time
  assert.equal(g[0xc52], 29);                                         // field 29: artillery
  assert.equal(g[0xc50], 21); assert.equal(g[0xc34], 19); assert.equal(g[0xc3d], 2); assert.equal(g[0xc48], (26 * 20) & 0xff);
  assert.equal(dv.getUint16(0xc54, true), 400);                       // field 18 is not 0
  assert.equal(g[0xaa2], 0);                                          // field 20 is not 0
  assert.equal(g[0xaa4], 0xee);                                       // no weapons file: the weapons stay
  assert.equal(g[0x468 + 0x14], 0xee);                                // and the teams' ammunition
});

test('the two fields that are a yes or no of an option', () => {
  const g = game();
  S.applyScheme(g, S.parseOpt(opt(() => 0)), null);
  assert.equal(new DataView(g.buffer).getUint16(0xc54, true), 4000);
  assert.equal(g[0xaa2], 1);
});

test('W2-Plus\'s 32nd option goes to 0xc46; a file of 31 leaves 0 there', () => {
  const a = game(), b = game();
  S.applyScheme(a, S.parseOpt(opt(n => n + 100, 32)), null);
  S.applyScheme(b, S.parseOpt(opt(n => n + 100, 31)), null);
  assert.equal(a[0xc46], 131); assert.equal(b[0xc46], 0);
});

test('the weapons: a weapon\'s setting n is the file\'s u32 number n + 1 of that weapon', () => {
  const g = game();
  S.applyScheme(g, null, S.parseWep(wep((w, k) => w * 256 + k)));
  const dv = new DataView(g.buffer);
  assert.equal(g[0xaa4], 1);                                          // W0.0: weapon 0, number 1
  assert.equal(g[0xaa5], 7);                                          // W0.6
  assert.equal(g[0xaae], 1); assert.equal(g[0xaaf], 7);               // weapon 1 (the low byte only)
  assert.equal(dv.getUint16(0xab6, true), 1 * 256 + 11);              // W1.10, 16 bits
  assert.equal(dv.getUint16(0xab8, true), 1 * 256 + 12);              // W1.11
  assert.equal(g[0xaba], 1); assert.equal(dv.getUint16(0xac6, true), 33 * 256 + 16);   // weapon 33 comes third in the file
  assert.equal(g[0xc32], 19);                                         // the last store: W32.18
  assert.equal(g[0xc40], 0xee);                                       // no rules file: the rules stay
});

test('the ammunition goes into every team, by the weapon list\'s slots; 10 in the file is "without end"', () => {
  const g = game();
  // weapon 0 without end, weapon 1 two, weapon 33 none, weapon 37 five, every other weapon three
  S.applyScheme(g, null, S.parseWep(wep((w, k) => k !== 0 ? 0 : w === 0 ? 10 : w === 1 ? 2 : w === 33 ? 0 : w === 37 ? 5 : 3)));
  for (let t = 0; t < 6; t++) {
    const a = 0x468 + t * 0x108 + 0x13;
    assert.equal(g[a + 1], 0xff, 'weapon 0 is slot 1');
    assert.equal(g[a + 2], 2, 'weapon 1 is slot 2');
    assert.equal(g[a + 3], 0, 'weapon 33 is slot 3');
    assert.equal(g[a + 33], 5, 'weapon 37 is slot 33');
    assert.equal(g[a + 42], 3, 'weapon 32 is slot 42');
    for (const slot of [0, 35, 36, 39, 40, 43, 44, 45, 46, 47, 48]) assert.equal(g[a + slot], 0xee, `slot ${slot} has no weapon: left alone`);
    assert.equal(g[a - 0x11], 0xee); assert.equal(g[a + 49], 0xee);   // the name before and the speech after are not touched
  }
  const slots = S.ammoOf(S.parseWep(wep(() => 1)));
  assert.equal(slots.filter(x => x !== null).length, 38);
});

test('a team\'s ammunition survives the match being written over it', () => {
  const g = G.blankGame();
  S.applyScheme(g, null, S.parseWep(wep((w, k) => k === 0 ? (w === 1 ? 7 : 0) : 0)));
  const d = G.writeMatch(g, { teams: [{ name: 'A', control: 'human', worms: [] }, { name: 'B', control: 'good', worms: [] }],
                              wormsPerTeam: 2, energy: 100, turnTime: 45, roundTime: 900, roundsToWin: 1 }, 7);
  for (let t = 0; t < 6; t++) {
    assert.equal(d[0x468 + t * 0x108 + 0x13 + 2], 7, `team ${t}: weapon 1's seven`);
    assert.equal(d[0x468 + t * 0x108 + 0x13 + 1], 0);
    assert.equal(d[0x468 + t * 0x108 + 0x13 + 45], 0xff);             // what a worm can always do
  }
});

test('the constants are written only with a whole scheme', () => {
  const a = game(), b = game();
  S.applyScheme(a, S.parseOpt(opt(() => 1)), S.parseWep(wep(() => 1)));
  S.applyScheme(b, null, S.parseWep(wep(() => 1)));
  assert.deepEqual([a[0xa9b], a[0xa9c], a[0xb75]], [100, 96, 5]);
  assert.deepEqual([b[0xa9b], b[0xa9c], b[0xb75]], [0xee, 0xee, 0xee]);
});

test('what is not a scheme file is refused', () => {
  assert.throws(() => S.parseOpt(new Uint8Array(131)), /rules file/);
  assert.throws(() => S.parseOpt(opt(() => 0).subarray(0, 100)), /rules file/);
  assert.throws(() => S.parseWep(new Uint8Array(S.WEP_SIZE)), /weapons file/);
  assert.throws(() => S.parseWep(wep(() => 0).subarray(0, 5000)), /weapons file/);
  assert.equal(S.parseOpt(opt(n => n, 32)).length, 32);
});

test('a rules file\'s times for the menu', () => {
  assert.deepEqual(S.timesOf(S.parseOpt(opt(n => n === 28 ? 150 : [20, 30][n] ?? 0))), { roundTime: 1200, turnTime: 30, energy: 150 });
});

test('a match from nothing: the blank file is a stock game.dat a scheme and a match can be written into', () => {
  const blank = G.blankGame();
  assert.equal(G.problem(blank), null);
  S.applyScheme(blank, S.parseOpt(opt(n => [15, 45][n] ?? 0)), S.parseWep(wep(() => 3)));
  const d = G.writeMatch(blank, { teams: [{ name: 'A', control: 'human', worms: [] }, { name: 'B', control: 'good', worms: [] }],
                                  wormsPerTeam: 2, energy: 100, turnTime: 45, roundTime: 900, roundsToWin: 1 }, 7);
  assert.equal(G.readMatch(d).teams[1].control, 'good');
  assert.equal(String.fromCharCode(...d.subarray(0xc6e, 0xc7b)), 'data\\land.dat');
  assert.equal(d[0x468 + 0x13 + 1], 3);                               // the teams' ammunition: the weapons file's
  assert.equal(d[0x468 + 0x13 + 45], 0xff);                           // and, where no weapon has the slot, the blank's
  assert.equal(d[0xaa4], 3);                                          // and the weapons
});

test('a weapons file in words: the stock (10 = without end), the delay, the crates', () => {
  const list = S.weaponsOf(S.parseWep(wep((w, k) => k === 0 ? [10, 2, 0, 1][w] ?? 0 : k === 1 ? (w === 3 ? 4 : 0) : k === 7 ? (w === 2 ? 10 : 0) : 0xe0e0e0e0)));
  assert.equal(list.length, 38);
  assert.deepEqual(list.slice(0, 4).map(S.weaponText), ['∞', '×2', 'crates', '×1 after 4 turns']);
  assert.equal(S.weaponText(list[4]), '–');
});

test('a scheme read back from the game.dat it was written into is the scheme of its files', () => {
  const o = S.parseOpt(opt(n => [15, 45, 3, 5, 8, 2, 1, 50, 0, 3, 250, 1, 20, 3, 1, 16, 1, 0, 1, 2, 0, 10, 0, 15, 25, 25, 1, 1, 100, 1, 0, 1][n], 32));
  const w = S.parseWep(wep((x, k) => k === 0 ? (x % 3 === 0 ? 10 : x % 5) : k === 1 ? x % 4 : k === 7 ? (x % 2) * 10 : 1));
  const g = G.blankGame();
  S.applyScheme(g, o, w);
  assert.deepEqual(S.weaponsOfGame(g).map(S.weaponText), S.weaponsOf(w).map(S.weaponText));
  const back = S.rulesOfGame(g);
  for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 12, 15, 16, 18, 19, 23, 24, 25, 26, 27, 29, 31]) assert.equal(back[n], o[n], 'field ' + n);
  assert.equal(back[22], undefined);                       // not in a game.dat
});

test('the rules in words say what the files differ in', () => {
  const rows = r => Object.fromEntries(S.rulesRows(r).map(x => [x.label, x.value]));
  const a = rows([15, 30, 0, 0, 0, 3, 1, 50, 0, 3, 250, 0, 20, 3, 1, 0, 1, 0, 0, 0, 0, 15, 0, 0, 0, 25, 0, 0, 200, 1, 0, 0]);
  assert.equal(a['Round'], '15 min');
  assert.equal(a['Worm energy'], '200');
  assert.equal(a['Retreat after a shot'], '0 s');
  assert.equal(a['Mines'], 'None');
  assert.equal(a['Weapon crates'], 'None');
  assert.equal(a['Sudden death'], 'Energy falls to 1');
  assert.equal(a['Artillery'], 'Worms cannot walk');
  assert.equal(a['Health crate'], undefined);       // no crates: not a line
  const luckless = [10, 60, 4, 3, 8, 3, 0, 50, 3, 3, 250, 1, 20, 3, 0, 16, 0, 0, 0, 2, 0, 10, 0, 10, 25, 25, 1, 1, 100, 0, 0, 1], b = rows(luckless);
  assert.equal(b['Retreat after a shot'], '4 s, 3 s off a rope');
  assert.equal(b['Who picks the worm'], 'You, with Tab');
  assert.equal(b['Mines'], 'Up to 8 oil drums instead, fuse 3 s');
  assert.equal(b['Weapon crates'], 'Chance 10 %, booby traps, secret weapons');
  assert.equal(b['Health crate'], '+25');
  assert.equal(b['Sudden death'], 'The land sinks');
  assert.equal(b['Artillery'], undefined);
  assert.equal(S.rulesRows([], true).length, 0);            // nothing known: nothing said
  assert.ok(S.rulesRows(luckless, true).length > S.rulesRows(luckless).length);
});
