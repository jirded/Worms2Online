// node --test web-w2/test/*.test.mjs
// The original front end's Default scheme out of a program's resources (fescheme.mjs), tried on a program made
// here: nothing of the game's is in the repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { peResource, defaultScheme, DEFAULT_FILES } from '../fescheme.mjs';
import { loadTs } from './load-ts.mjs';

/** A Windows program of one section that holds only resources.  `res`: [type (a name or a number), id, bytes][] */
function program(res) {
  const RVA = 0x3000, RAW = 0x400;
  // the three levels: types, then each type's ids, then each id's one language, then the data entries, names, data
  const types = [...new Map(res.map(r => [String(r[0]), r[0]])).values()];
  const dirSize = n => 16 + 8 * n;
  let at = dirSize(types.length);
  const typeDir = types.map(t => { const o = at; at += dirSize(res.filter(r => r[0] === t).length); return o; });
  const langDir = res.map(() => { const o = at; at += dirSize(1); return o; });
  const leaf = res.map(() => { const o = at; at += 16; return o; });
  const nameAt = new Map();
  for (const t of types) if (typeof t === 'string') { nameAt.set(t, at); at += 2 + 2 * t.length; }
  at = (at + 3) & ~3;
  const dataAt = res.map(r => { const o = at; at = (at + r[2].length + 3) & ~3; return o; });
  const rs = Buffer.alloc(at);
  const dir = (o, entries) => {
    rs.writeUInt16LE(entries.filter(e => typeof e[0] === 'string').length, o + 12);
    rs.writeUInt16LE(entries.filter(e => typeof e[0] !== 'string').length, o + 14);
    entries.forEach(([name, to], i) => {
      rs.writeUInt32LE(typeof name === 'string' ? (0x80000000 | nameAt.get(name)) >>> 0 : name, o + 16 + 8 * i);
      rs.writeUInt32LE(to >>> 0, o + 20 + 8 * i);
    });
  };
  dir(0, types.map((t, i) => [t, 0x80000000 | typeDir[i]]));
  types.forEach((t, i) => dir(typeDir[i], res.map((r, k) => [r, k]).filter(([r]) => r[0] === t).map(([r, k]) => [r[1], 0x80000000 | langDir[k]])));
  res.forEach((r, k) => {
    dir(langDir[k], [[2057, leaf[k]]]);
    rs.writeUInt32LE(RVA + dataAt[k], leaf[k]); rs.writeUInt32LE(r[2].length, leaf[k] + 4);
    r[2].copy(rs, dataAt[k]);
  });
  for (const [t, o] of nameAt) { rs.writeUInt16LE(t.length, o); rs.write(t, o + 2, 'utf16le'); }
  // the headers: DOS, PE, the file header (one section), a PE32 optional header with 16 directories, the section
  const head = Buffer.alloc(RAW), pe = 0x80, opt = pe + 24, sec = opt + 224;
  head.writeUInt16LE(0x5a4d, 0); head.writeUInt32LE(pe, 0x3c);
  head.writeUInt32LE(0x4550, pe); head.writeUInt16LE(0x14c, pe + 4); head.writeUInt16LE(1, pe + 6); head.writeUInt16LE(224, pe + 20);
  head.writeUInt16LE(0x10b, opt); head.writeUInt32LE(16, opt + 92);
  head.writeUInt32LE(RVA, opt + 96 + 2 * 8); head.writeUInt32LE(rs.length, opt + 96 + 2 * 8 + 4);
  head.write('.rsrc', sec, 'latin1');
  head.writeUInt32LE(rs.length, sec + 8); head.writeUInt32LE(RVA, sec + 12); head.writeUInt32LE(rs.length, sec + 16); head.writeUInt32LE(RAW, sec + 20);
  return Buffer.concat([head, rs]);
}
/** a rules file of n fields, and a weapons file, with made-up values */
const opt = (n, first) => { const b = Buffer.alloc(7 + 4 * n); b.write('OPTFILE', 'latin1'); for (let i = 0; i < n; i++) b.writeUInt32LE(first + i, 7 + 4 * i); return b; };
const wep = () => { const b = Buffer.alloc(0x18 + 38 * 35 * 4, 0xe0); b.fill(0, 0, 0x18); b.write('WEPFILE', 0x10, 'latin1'); b.writeUInt32LE(10, 0x18); return b; };

test('a resource by its type and number: a type by name, whatever its case, or by number', () => {
  const a = Buffer.from('first'), b = Buffer.from('the second one'), c = Buffer.from('icon');
  const exe = program([['DAT', 133, a], ['DAT', 289, b], [3, 1, c]]);
  assert.deepEqual(peResource(exe, 'DAT', 133), a);
  assert.deepEqual(peResource(exe, 'dat', 289), b);
  assert.deepEqual(peResource(exe, 3, 1), c);
  assert.equal(peResource(exe, 'DAT', 1), null);
  assert.equal(peResource(exe, 'OTHER', 133), null);
  assert.equal(peResource(exe, 4, 1), null);
});

test('what is not a program, or is cut short, gives nothing and does not throw', () => {
  const exe = program([['DAT', 133, Buffer.alloc(64, 7)]]);
  assert.equal(peResource(Buffer.from('not a program at all'), 'DAT', 133), null);
  assert.equal(peResource(Buffer.alloc(0), 'DAT', 133), null);
  for (const n of [0x40, 0x100, 0x3ff, 0x410, exe.length - 1]) assert.equal(peResource(exe.subarray(0, n), 'DAT', 133), null, `cut at ${n}`);
});

test('the Default scheme: resource 289 the rules, 133 the weapons', () => {
  const rules = opt(32, 10), weapons = wep();
  const s = defaultScheme(program([['DAT', 133, weapons], ['DAT', 289, rules], ['DAT', 290, opt(31, 99)]]));
  assert.deepEqual(s.opt, rules);
  assert.deepEqual(s.wep, weapons);
});

test('a resource of that number that is no such file is not taken', () => {
  const s = defaultScheme(program([['DAT', 133, opt(32, 1)], ['DAT', 289, Buffer.from('OPTFILE too short')]]));
  assert.deepEqual(s, { opt: null, wep: null });
  assert.deepEqual(defaultScheme(program([[3, 1, Buffer.from('icon')]])), { opt: null, wep: null });
});

test('the page reads the rules the front end carries, and lists the scheme first under its own word', async () => {
  const { parseOpt, parseWep } = await loadTs('web-w2/src/scheme.ts');
  const s = defaultScheme(program([['DAT', 133, wep()], ['DAT', 289, opt(32, 10)]]));
  assert.doesNotThrow(() => parseOpt(new Uint8Array(s.opt)));
  assert.doesNotThrow(() => parseWep(new Uint8Array(s.wep)));
  const { schemesOf } = await loadTs('web-w2/src/prepare.ts');
  const files = ['Options/Worms.opt', 'Options/Bazookas & Grenades.opt', `${DEFAULT_FILES.opt.join('/')}`, 'Weapons/Worms.wep', `${DEFAULT_FILES.wep.join('/')}`, 'Weapons/readme.txt']
    .map(p => ({ p, s: 1, m: 1 }));
  const lists = schemesOf({ files: [{ p: 'Options', d: 1 }, ...files] });
  assert.deepEqual(lists.rules, [{ path: 'Options/Default.opt', name: 'Default', builtIn: true }, { path: 'Options/Bazookas & Grenades.opt', name: 'Bazookas & Grenades' }, { path: 'Options/Worms.opt', name: 'Worms' }]);
  assert.deepEqual(lists.weapons, [{ path: 'Weapons/Default.wep', name: 'Default', builtIn: true }, { path: 'Weapons/Worms.wep', name: 'Worms' }]);
});
