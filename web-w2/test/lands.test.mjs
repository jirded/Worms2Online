// node --test web-w2/test/lands.test.mjs
// The terrains a player keeps in the browser (src/lands.ts), over a fake OPFS folder in memory; the game folder's
// themes and waters (src/prepare.ts); the rule that says why a terrain cannot be played.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { openLands, themeLoader, landProblem, landsForMenu, keepMade, LAND_PREFIX, ROOM_LAND } = await loadTs('web-w2/src/lands.ts');
const { themesOf, watersOf } = await loadTs('web-w2/src/prepare.ts');
const { SHAPE_BYTES, PLACES_MIN } = await loadTs('web-w2/src/landgen.ts');
const { packLand, ONLINE_MAX } = await loadTs('web-w2/src/landsrc.ts');

const notFound = (n) => Object.assign(new Error(`${n} not found`), { name: 'NotFoundError' });
/** a folder of OPFS in memory, with only what lands.ts may use */
function fakeDir() {
  const dirs = new Map(), files = new Map();
  return {
    dirs, files,
    async getDirectoryHandle(name, { create } = {}) {
      if (!dirs.has(name)) { if (!create) throw notFound(name); dirs.set(name, fakeDir()); }
      return dirs.get(name);
    },
    async getFileHandle(name, { create } = {}) {
      if (!files.has(name)) { if (!create) throw notFound(name); files.set(name, ''); }
      return {
        async getFile() { return { async text() { return files.get(name); } }; },
        async createWritable() {
          let buf = '';
          return { async write(d) { buf += typeof d === 'string' ? d : new TextDecoder().decode(d); }, async close() { files.set(name, buf); } };
        },
      };
    },
    async removeEntry(name) { if (!files.delete(name) && !dirs.delete(name)) throw notFound(name); },
    async *keys() { yield* files.keys(); yield* dirs.keys(); },
    async *entries() { for (const [k, v] of files) yield [k, { kind: 'file', name: k }]; for (const [k, v] of dirs) yield [k, v]; },
  };
}
const shape = (b) => new Uint8Array(SHAPE_BYTES).fill(b);
const src = (name, over = {}) => ({ name, theme: 'Forest', water: 'Water', cavern: false, shape: shape(0), ...over });

test('a saved terrain is listed with the same source; saving over its id replaces it; remove takes it away', async () => {
  const root = fakeDir(), lands = openLands(async () => root);
  assert.deepEqual(await lands.list(), []);
  const a = await lands.save(null, src('One', { shape: shape(7) }));
  assert.match(a.id, /^[a-z0-9]{12}$/);
  const list = await lands.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, a.id);
  assert.equal(list[0].src.name, 'One');
  assert.deepEqual([...list[0].src.shape], [...shape(7)]);
  assert.equal(list[0].text, await packLand(src('One', { shape: shape(7) })));
  assert.ok(list[0].packed > 0);
  assert.ok(root.dirs.get('w2-lands').files.has(`${a.id}.w2land`));
  const b = await lands.save(a.id, src('Two', { cavern: true }));
  assert.equal(b.id, a.id);
  const again = await lands.list();
  assert.equal(again.length, 1);
  assert.equal(again[0].src.name, 'Two');
  assert.equal(again[0].src.cavern, true);
  await lands.remove(a.id);
  assert.deepEqual(await lands.list(), []);
  await lands.remove(a.id);                                  // not there any more: no error
});

test('terrains come sorted by name; a file that cannot be read is skipped', async () => {
  const root = fakeDir(), lands = openLands(async () => root);
  await lands.save(null, src('Zebra'));
  await lands.save(null, src('Alpha'));
  await lands.save(null, src('Mango'));
  const dir = root.dirs.get('w2-lands');
  dir.files.set('broken.w2land', '{ not a terrain');
  dir.files.set('notes.txt', 'ignored');
  assert.deepEqual((await lands.list()).map(l => l.src.name), ['Alpha', 'Mango', 'Zebra']);
});

test('a file whose name is no id of the store is not listed, even with a terrain in it', async () => {
  const root = fakeDir(), lands = openLands(async () => root);
  await lands.save(null, src('Kept'));
  root.dirs.get('w2-lands').files.set('My-Land.w2land', await packLand(src('Stray')));
  assert.deepEqual((await lands.list()).map(l => l.src.name), ['Kept']);
});

test('an id that would be a bad file name is refused', async () => {
  const lands = openLands(async () => fakeDir());
  for (const id of ['', 'short', '../../etc/pass', 'ABCDEFGHIJKL', 'abcdefghijk/']) {
    await assert.rejects(lands.save(id, src('x')), Error);
  }
});

test('when the browser has no storage, list and save reject with its error', async () => {
  const lands = openLands(() => Promise.reject(new Error('no OPFS')));
  await assert.rejects(lands.list(), /no OPFS/);
  await assert.rejects(lands.save(null, src('x')), /no OPFS/);
});

test('the themes of the game folder: any case, the "-" variant beside its theme, only folders with a Level.dir', () => {
  const f = (p) => ({ p, s: 10, m: 0 });
  const m = { files: [f('Data/Level/FOREST/LEVEL.DIR'), f('data/level/-FOREST/Level.dir'), f('Data/Level/readme.txt'),
    f('Data/Level/Art/Level.dir'), { p: 'Data/Level/Empty', d: 1 }, f('Data/Level/Art/other.dat')] };
  assert.deepEqual(themesOf(m), [
    { name: 'Art', path: 'Data/Level/Art/Level.dir' },
    { name: 'FOREST', path: 'Data/Level/FOREST/LEVEL.DIR' },
    { name: '-FOREST', path: 'data/level/-FOREST/Level.dir' },
  ]);
});

test('the waters of the game folder: the folders of Data/Water with a Water.dir, sorted', () => {
  const f = (p) => ({ p, s: 10, m: 0 });
  const m = { files: [f('Data/Water/Water/WATER.DIR'), f('data/water/Acid/water.dir'), f('Data/Water/Lava/lava.bmp'), f('Data/Water/x.dir')] };
  assert.deepEqual(watersOf(m), ['Acid', 'Water']);
});

test('themeLoader fetches a theme once per path and does not keep a failure', async () => {
  const calls = [];
  // the loader gives themeOf of what `load` returns: here the bytes are not a Level.dir, so it must refuse
  const load = async (p) => { calls.push(p); if (calls.length === 1) throw new Error('offline'); return new Uint8Array(4); };
  const get = themeLoader(load);
  await assert.rejects(get('a'), /offline/);
  await assert.rejects(get('a'), Error);                      // tried again (and 4 zero bytes are no Level.dir)
  assert.equal(calls.length, 2);
  const p1 = get('b'), p2 = get('b');
  assert.equal(p1, p2);                                      // the same promise
  await assert.rejects(p1, Error);
  assert.equal(calls.filter(c => c === 'b').length, 1);
});

test('why a terrain cannot be played: its theme, its water, too few places, else nothing', () => {
  const themes = ['FOREST', '-Art'], waters = ['Water'];
  assert.match(landProblem(src('x', { theme: 'Hell' }), 20, themes, waters), /Hell/);
  assert.match(landProblem(src('x', { water: 'Lava' }), 20, themes, waters), /Lava/);
  const few = landProblem(src('x'), PLACES_MIN - 1, themes, waters);
  assert.match(few, /17/);
  assert.match(few, /18/);
  assert.equal(landProblem(src('x', { theme: 'forest', water: 'WATER' }), PLACES_MIN, themes, waters), null);
  assert.equal(landProblem(src('x', { theme: '-art' }), 32, themes, waters), null);
  assert.match(landProblem(src('x', { theme: 'Hell', water: 'Lava' }), 3, themes, waters), /Hell/);   // the first problem
});

test('the menu\'s list of one\'s own terrains: the playable ones by name, keyed my:<id>, online when light enough', () => {
  const land = (id, name, packed) => ({ id, text: `text of ${id}`, src: src(name), packed });
  const list = [land('zzzzzzzzzzzz', 'Zebra', 100), land('bbbbbbbbbbbb', 'Broken', 50), land('aaaaaaaaaaaa', 'Alpha', ONLINE_MAX),
    land('mmmmmmmmmmmm', 'Mango', ONLINE_MAX + 1)];
  const playable = (l) => l.src.name !== 'Broken';
  assert.deepEqual(landsForMenu(list, playable), [
    { key: 'my:aaaaaaaaaaaa', name: 'Alpha', online: true },
    { key: 'my:mmmmmmmmmmmm', name: 'Mango', online: false },
    { key: 'my:zzzzzzzzzzzz', name: 'Zebra', online: true },
  ]);
  assert.deepEqual(landsForMenu([], playable), []);
  assert.deepEqual(landsForMenu(list, () => false), []);
});

test('keepMade: only one\'s own terrains and the room\'s held may stay made; a text that came with a round may not', () => {
  const stored = [{ text: 'own a' }, { text: 'own b' }];
  assert.equal(keepMade('own b', null, stored), true);
  assert.equal(keepMade('held', 'held', stored), true);
  assert.equal(keepMade('own a', 'held', stored), true);
  assert.equal(keepMade('from a start', 'held', stored), false);   // a host can send any number of those
  assert.equal(keepMade('from a start', undefined, []), false);
  assert.equal(keepMade('from a start', null, stored), false);      // nothing held
});

test('the prefixes', () => {
  assert.equal(LAND_PREFIX, 'my:');
  assert.equal(ROOM_LAND, 'room:');
});
