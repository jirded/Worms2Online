// Before a game starts: the files that say what it is to play, written into the save folder (OPFS, which the
// game sees laid over its read-only game folder, so its data\game.dat is ours).
//   data/game.dat  the match of the menu, on the template of the game folder's own game.dat (gamedat.ts)
//   data/land.dat  the chosen ready-made terrain; removed for the game folder's own ("the original game's last terrain")
// The game folder comes from the server: /data-manifest lists it, /data/<path> is a file.
import { SAVE_DIR } from './game';
import { blankGame, cleanSpeech, toStock, writeMatch } from './gamedat';
import { applyScheme, parseOpt, parseWep, timesOf } from './scheme';
import { parseStats, type RoundStats } from './stats';
import { optionsIni, resolutionIni, sizesOf, type DisplayState } from './display';
import { viewportPixels, type Level, type MenuState } from './menu';
import { tn, tx } from './i18n';

export interface Manifest { files: ({ p: string; s: number; m: number } | { p: string; d: 1 })[] }

export async function fetchManifest(): Promise<Manifest> {
  const r = await fetch('/data-manifest');
  if (!r.ok) throw new Error(tx('The server did not list the game folder ({0}).', r.status));
  return await r.json() as Manifest;
}
/** a file of the game folder by its path, whatever case the folder writes it in */
export function findFile(m: Manifest, path: string): string | null {
  const want = path.toLowerCase();
  for (const f of m.files) if (!('d' in f) && f.p.toLowerCase() === want) return f.p;
  return null;
}
/** The schemes of the game folder: the rules (Options/<name>.opt) and the weapons (Weapons/<name>.wep).  The one
 *  called "Default" is the original front end's own scheme, which is no file of an install: the server lists it
 *  from frontend.exe (fescheme.mjs).  It comes first, under that word in the page's language, marked `builtIn`:
 *  the menu's first choice (menu.ts). */
export interface SchemeFile { path: string; name: string; builtIn?: boolean }
export function schemesOf(m: Manifest): { rules: SchemeFile[]; weapons: SchemeFile[] } {
  const builtIn = (s: { file: string }) => s.file.toLowerCase() === 'default';
  const pick = (re: RegExp) => m.files.filter(f => !('d' in f)).map(f => ({ path: f.p, mm: re.exec(f.p) })).filter(x => x.mm)
    .map(x => ({ path: x.path, file: x.mm![1] })).sort((a, b) => +builtIn(b) - +builtIn(a) || a.file.localeCompare(b.file))
    .map(x => builtIn(x) ? { path: x.path, name: tx('Default'), builtIn: true } : { path: x.path, name: x.file });
  return { rules: pick(/^options\/([^/]+)\.opt$/i), weapons: pick(/^weapons\/([^/]+)\.wep$/i) };
}
/** the sound banks: the folders of Data/Wav/Speech that hold voices (the voices in that folder itself are the
 *  default, and what the game plays for a sample a bank does not have: its loader 0x449440) */
export function voicesOf(m: Manifest): string[] {
  return [...voiceFilesOf(m).keys()].filter(b => b).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
/** each bank's own samples (their paths in the game folder); '' is the default bank */
export function voiceFilesOf(m: Manifest): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of m.files) {
    const mm = 'd' in f ? null : /^data\/wav\/speech\/(?:([^/]+)\/)?[^/]+\.wav$/i.exec(f.p);
    if (!mm || (mm[1] !== undefined && !cleanSpeech(mm[1]))) continue;
    const k = mm[1] ?? '';
    out.set(k, [...(out.get(k) ?? []), f.p]);
  }
  return out;
}
/** The game folder's own language, when W2-Plus set it up for one: language.txt holds its code ("cs") and
 *  <code>.dw2lang the game's sentences in it (runtime/w2/w2_lang.c reads that file), whose head names the code
 *  page of its letters.  A folder so set up has a font with that code page's letters, which is what a name can
 *  be written in (gamedat.ts setNameCodePage).  null: the game as Team17 made it. */
export async function folderLanguage(m: Manifest): Promise<{ code: string; codePage: number } | null> {
  const txt = findFile(m, 'language.txt');
  if (!txt) return null;
  const code = String.fromCharCode(...(await fileOf(txt)).subarray(0, 16)).trim();
  const file = /^[A-Za-z][A-Za-z0-9_-]{1,15}$/.test(code) ? languageFile(m, code) : null;
  if (!file) return null;
  const d = await fileOf(file);
  if (d.length < 19 || String.fromCharCode(...d.subarray(0, 7)) !== 'DW2Lang') return null;
  return { code, codePage: (d[11] | d[12] << 8 | d[13] << 16 | d[14] << 24) >>> 0 };
}
/** the game folder's file of the game's sentences in a language, or null */
export const languageFile = (m: Manifest, code: string) => findFile(m, `${code}.dw2lang`);
/** The game's own sentences in the page's language (runtime/w2/w2_lang.c reads <code>.dw2lang when W2_LANG says
 *  so).  The game folder's own file when it has one (a folder W2-Plus set up for that language: it has the
 *  letters too); else the page's (web-w2/gamelang, built into /gamelang/<code>.dw2lang), put into the save
 *  folder, which the game reads before the game folder.  false: neither has it, the game speaks English. */
export async function gameLanguage(m: Manifest, code: string, log: (s: string) => void): Promise<boolean> {
  const file = `${code}.dw2lang`;
  if (languageFile(m, code)) { await removeSave(file); return true; }      // nothing of ours in its way
  try {
    const r = await fetch(`/gamelang/${file}`);
    if (!r.ok) { log(`[page] the game has no sentences in "${code}": ${r.status}`); return false; }
    const d = new Uint8Array(await r.arrayBuffer());
    if (String.fromCharCode(...d.subarray(0, 7)) !== 'DW2Lang') { log(`[page] /gamelang/${file} is not a language file`); return false; }
    await writeSave(file, d);
    return true;
  } catch (e) { log(`[page] the game's sentences in "${code}": ${e}`); return false; }
}
/** where the server has a file of the game folder */
export const dataUrl = (path: string) => '/data/' + path.split('/').map(encodeURIComponent).join('/');
/** whether the game folder has a game.dat of its own to take the weapons and rules from */
export const hasTemplate = (m: Manifest) => findFile(m, 'data/game.dat') !== null;
/** a rules file's round and turn time, for the menu */
export async function rulesTimes(path: string) { return timesOf(parseOpt(await fileOf(path))); }

/** the ready-made terrains: Levels/Import/**.dat of the size a terrain has (the folder's other .dat files are pictures) */
export function levelsOf(m: Manifest): Level[] {
  const out: Level[] = [];
  for (const f of m.files) {
    if ('d' in f || f.s < 1_000_000) continue;
    const mm = /^levels\/import\/(?:(.+)\/)?([^/]+)\.dat$/i.exec(f.p);
    if (mm) out.push({ path: f.p, group: mm[1] ?? tn('Other'), name: mm[2] });
  }
  return out.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** a file of the game folder, from the server */
export async function fileOf(path: string): Promise<Uint8Array> {
  const r = await fetch(dataUrl(path));
  if (!r.ok) throw new Error(`${path}: ${r.status} ${r.statusText}`);
  return new Uint8Array(await r.arrayBuffer());
}
async function saveDir(path: string[], create: boolean) {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(SAVE_DIR, { create });
  for (const p of path) d = await d.getDirectoryHandle(p, { create });
  return d;
}
async function writeSave(path: string, data: Uint8Array) {
  const parts = path.split('/'), d = await saveDir(parts.slice(0, -1), true);
  const w = await (await d.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
  try { await w.write(data as unknown as FileSystemWriteChunkType); await w.close(); }
  catch (e) { try { await w.abort(); } catch { /* closed already */ } throw e; }
}
async function removeSave(path: string) {
  const parts = path.split('/');
  try { await (await saveDir(parts.slice(0, -1), false)).removeEntry(parts[parts.length - 1]); }
  catch (e) { if ((e as DOMException).name !== 'NotFoundError') throw e; }
}

/** what the game wrote at the end of the round it has just played (data/stats.dat of the save folder), or null
 *  when it wrote none (it was stopped) */
export async function readRound(log: (s: string) => void): Promise<RoundStats | null> {
  try {
    const f = await (await (await saveDir(['data'], false)).getFileHandle('stats.dat')).getFile();
    return parseStats(new Uint8Array(await f.arrayBuffer()));
  } catch (e) {
    if ((e as DOMException).name !== 'NotFoundError') log(`[page] the round's statistics: ${e}`);
    return null;
  }
}

/** the game.dat of one round of the menu's match: the scheme's files over the game folder's game.dat (or over
 *  nothing, when it has none), then the match.  Throws with a sentence for the player when it cannot. */
export async function buildGame(m: Manifest, s: MenuState, wins: number[], seed: number): Promise<Uint8Array> {
  const tpl = findFile(m, 'data/game.dat');
  if (!tpl && !(s.rules && s.weapons)) throw new Error(tx('Your game folder has no rules or no weapons to play with (Options/*.opt, Weapons/*.wep), and no Data/game.dat to take them from.'));
  const stock = tpl ? toStock(await fileOf(tpl)) : blankGame();
  applyScheme(stock, s.rules ? parseOpt(await fileOf(s.rules)) : null, s.weapons ? parseWep(await fileOf(s.weapons)) : null);
  return writeMatch(stock, s.match, seed, undefined, wins, s.display.background);
}
/** writes a round's files into the save folder: its game.dat, the terrain (`level`: a file of the game folder,
 *  '' for the folder's own Data/land.dat) and this machine's picture settings.  In a network match the game.dat
 *  and the level are the host's, and `display.fastCpu` too (how the computer plays must not differ). */
export async function writeRound(game: Uint8Array, level: string, display: DisplayState, log: (s: string) => void): Promise<void> {
  await writeSave('data/game.dat', game);
  await removeSave('data/stats.dat');                    // the last round's: this round writes its own
  if (level) {
    const land = await fileOf(level);
    if (!(land[0] === 0x4c && land[1] === 0x4e && land[2] === 0x44 && land[3] === 0x1a)) throw new Error(tx('{0} is not a terrain file.', level));
    await writeSave('data/land.dat', land);
  } else await removeSave('data/land.dat');
  // the picture: the modules' settings (the save folder's files are read before the game folder's)
  const ascii = (t: string) => Uint8Array.from(t, ch => ch.charCodeAt(0));
  const sizes = sizesOf(display.screen, ...viewportPixels());
  if (sizes) await writeSave('ReSolution.ini', ascii(resolutionIni(sizes, display.zoom))); else await removeSave('ReSolution.ini');
  await writeSave('ExtendedOptions.ini', ascii(optionsIni(display)));
  log(`[page] picture: ${sizes ? `${sizes.w}x${sizes.h}, a cavern ${sizes.cavernW}x${sizes.cavernH}, zooming ${display.zoom ? 'on' : 'off'}` : 'the original 640x480'}, background ${game[0xccf]}, blood ${display.blood ? 'on' : 'off'}, the computer ${display.fastCpu ? 'fast' : 'as it was'}`);
}

/** writes what the game is to play: one round of the match, `wins` being the rounds each team has won so far.
 *  `seed`: the random seed, for a network match (every machine's file must have the same); else one is drawn.
 *  Throws with a sentence for the player when it cannot. */
export async function prepareMatch(m: Manifest, s: MenuState, log: (s: string) => void, wins: number[] = [], seed = crypto.getRandomValues(new Uint32Array(1))[0]): Promise<void> {
  await writeRound(await buildGame(m, s, wins, seed), s.level, s.display, log);
  if (s.match.net) log(`[page] a network match: ${s.match.net.players.map((p, i) => `${p.name}${i === s.match.net!.me ? ' (this machine)' : ''}`).join(', ')}; the room "${s.match.net.players[0].address ?? ''}", seed ${seed}`);
  log(`[page] match written:${s.match.teams.map(t => `${t.name} (${t.control}${s.match.net && t.control === 'human' ? ` of player ${t.player ?? 0}` : ''}${t.speech ? `, voices ${t.speech}` : ''})`).join(' v ')}, ${s.match.wormsPerTeam} worms of ${s.match.energy}, turns of ${s.match.turnTime} s, terrain ${s.level || 'the game folder\'s own'}, rules ${s.rules || 'the game.dat\'s'}, weapons ${s.weapons || 'the game.dat\'s'}`);
}
