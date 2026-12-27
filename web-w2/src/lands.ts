// The terrains a player draws, kept in the browser (OPFS, the folder "w2-lands"): one file <id>.w2land each, whose
// content is exactly the text packLand gives (landsrc.ts), the same text a player can save to disk and that travels
// to an online room.  The store takes its root as a function so a test can give an in-memory folder, and so that a
// browser without OPFS (private mode) fails where the caller can show it instead of here.  Also here: the loader of
// the game's themes, the rule that says why a terrain cannot be played with this game folder, and the match menu's
// list of the terrains kept.
import { PLACES_MIN, themeOf, type Theme } from './landgen';
import { ONLINE_MAX, packedBytes, packLand, unpackLand, type LandSource } from './landsrc';
import { tx } from './i18n';

/** a terrain kept here is chosen in the menu as my:<id>; a terrain sent by a room's host as room: */
export const LAND_PREFIX = 'my:';
export const ROOM_LAND = 'room:';

export interface StoredLand { id: string; text: string; src: LandSource; packed: number }
export interface LandStore {
  /** every terrain kept, by name; a file that cannot be read is skipped */
  list(): Promise<StoredLand[]>;
  /** id null: a new terrain with a new id; else writes over that id */
  save(id: string | null, src: LandSource): Promise<StoredLand>;
  /** an id that is not there is no error */
  remove(id: string): Promise<void>;
}

const DIR = 'w2-lands', EXT = '.w2land', ID_RE = /^[a-z0-9]{12}$/;

function newId(): string {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(a, b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
}

export function openLands(root: () => Promise<FileSystemDirectoryHandle> = () => navigator.storage.getDirectory()): LandStore {
  const dir = async (create: boolean) => (await root()).getDirectoryHandle(DIR, { create });
  const isMissing = (e: unknown) => (e as DOMException).name === 'NotFoundError';
  return {
    async list() {
      let d: FileSystemDirectoryHandle;
      try { d = await dir(false); } catch (e) { if (isMissing(e)) return []; throw e; }
      const out: StoredLand[] = [];
      for await (const name of (d as any).keys() as AsyncIterable<string>) {
        const id = name.endsWith(EXT) ? name.slice(0, -EXT.length) : '';
        if (!ID_RE.test(id)) continue;                     // not one of ours: save and remove could not reach it
        try {
          const text = await (await (await d.getFileHandle(name)).getFile()).text();
          out.push({ id, text, src: await unpackLand(text), packed: packedBytes(text) });
        } catch { /* damaged, or gone meanwhile: not listed */ }
      }
      return out.sort((a, b) => a.src.name.localeCompare(b.src.name) || a.id.localeCompare(b.id));
    },
    async save(id, src) {
      if (id !== null && !ID_RE.test(id)) throw new Error(`not a terrain id: ${id}`);   // it becomes a file name
      const text = await packLand(src), d = await dir(true), own = id ?? newId();
      const w = await (await d.getFileHandle(own + EXT, { create: true })).createWritable();
      try { await w.write(text); await w.close(); }
      catch (e) { try { await w.abort(); } catch { /* closed already */ } throw e; }
      return { id: own, text, src: await unpackLand(text), packed: packedBytes(text) };
    },
    async remove(id) {
      if (!ID_RE.test(id)) return;
      let d: FileSystemDirectoryHandle;
      try { d = await dir(false); } catch (e) { if (isMissing(e)) return; throw e; }
      try { await d.removeEntry(id + EXT); } catch (e) { if (!isMissing(e)) throw e; }
    },
  };
}

/** loads a theme's Level.dir (by its path) with `load` and reads it once per path; a failure is not kept */
export function themeLoader(load: (path: string) => Promise<Uint8Array>): (path: string) => Promise<Theme> {
  const kept = new Map<string, Promise<Theme>>();
  return (path) => {
    let p = kept.get(path);
    if (!p) {
      p = load(path).then(themeOf);
      kept.set(path, p);
      p.catch(() => { if (kept.get(path) === p) kept.delete(path); });
    }
    return p;
  };
}

/** the sentence that says why a terrain cannot be played with this game folder, or null.  `themes` and `waters` are
 *  the names the game folder has; `places` how many places for worms the terrain's shape has. */
export function landProblem(src: LandSource, places: number, themes: string[], waters: string[]): string | null {
  const has = (names: string[], n: string) => names.some(x => x.toLowerCase() === n.toLowerCase());
  if (!has(themes, src.theme)) return tx('Your game folder has no theme "{0}".', src.theme);
  if (!has(waters, src.water)) return tx('Your game folder has no water "{0}".', src.water);
  if (places < PLACES_MIN) return tx('This terrain has only {0} places for worms; {1} are needed.', places, PLACES_MIN);
  return null;
}

/** whether the terrain file made of this text may stay in the page's memory: only one's own terrains' (`stored`) and
 *  the room's held one (`held`).  A text that came with a round of the room is made and forgotten: a host can send any
 *  number of them, and must not fill a guest's memory. */
export function keepMade(text: string, held: string | null | undefined, stored: { text: string }[]): boolean {
  return (held != null && text === held) || stored.some(l => l.text === text);
}

/** the match menu's choices of one's own terrains: those `playable` says can be played, by name, each under its key
 *  my:<id>, and whether it is light enough to be sent to an online room */
export function landsForMenu(list: StoredLand[], playable: (l: StoredLand) => boolean): { key: string; name: string; online: boolean }[] {
  return list.filter(playable)
    .sort((a, b) => a.src.name.localeCompare(b.src.name) || a.id.localeCompare(b.id))
    .map(l => ({ key: LAND_PREFIX + l.id, name: l.src.name, online: l.packed <= ONLINE_MAX }));
}
