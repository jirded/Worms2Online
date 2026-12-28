// The page's shell: the start page with the match menu and Play, and one game at a time on the stage.
//
// URL options (development):
//   ?env=NAME=value   a runtime variable for the game (repeatable), e.g. COMTRACE=1, NFSU2_KEY_LOG=1
//   ?wasm=/other.wasm another module
//   ?net=room:me:Anna,Bob   a network match without a lobby: the relay's room, which of the players this page
//                     is (0: the host), the players' names in order.  Every page must have the same menu; team i
//                     is a person's, played by player i modulo the players; the seed comes from the room's name.
//                     Two pages of ONE browser profile share the save folder (OPFS) and would write over each
//                     other's game.dat: use two profiles (dev/chrome_test.mjs makes its own each time).
//   ?gen=N            the page acts as if its terrain generator were version N (landgen.ts GEN): in a room on the
//                     host's own terrain made by another version it cannot say Ready (a test of that refusal)
// While a game runs: Home opens the page's bar (full screen, frame rate, quit).
// Every log line also goes to the server (POST /log), which appends it to out/web-w2-browser.log.
import { OtherVersion, startGame, type RunningGame } from './game';
import { flushTracks, track } from './track';
import { endData, startData } from './trackdata';
import { countLine, type Count } from './playing';
import { coarsePointer, mountMenu, LAST_TERRAIN } from './menu';
import { fullscreenStays, offersFullscreen, touchForRound, type Sizes } from './display';
import { mountTouch, type TouchHandle } from './touch';
import { mountLandscape, mountStars } from './landscape';
import { renderRoster } from './roster';
import { mountTerrain } from './terrain';
import { mountSchemeInfo } from './schemeinfo';
import { setNameCodePage, toStock, withMe, type Match } from './gamedat';
import { buildGame, dataUrl, fetchManifest, fileOf, findFile, folderLanguage, gameLanguage, hasTemplate, levelFile, levelsOf, prepareMatch, readRound, removeRoomFile, rulesTimes, schemesOf, themeProblem, themesOf, voiceFilesOf, voicesOf, watersOf, writeRound, type Manifest } from './prepare';
import { LAND_PREFIX, ROOM_LAND, keepMade, landProblem, landsForMenu, openLands, themeLoader, type StoredLand } from './lands';
import { GEN, generate, PLACES_MIN } from './landgen';
import { fileSum, NAME_MAX, ONLINE_MAX, packedBytes, unpackLand, type LandSource } from './landsrc';
import { fromBase64, mountOnline, netMatch, toBase64, type Online, type Start } from './online';
import { afterRound, awayText, newSession, score, type Outcome, type Session } from './session';
import type { RoundStats } from './stats';
import { dropMusic, keepMusic, takeMusic, tracksOf } from './music';
import { language, t, translatePage } from './i18n';
import { mountLanguagePicker } from './langpick';
import { mountMovies, moviesOf } from './movies';
import { landPicture, mountLands } from './landlist';
import { mountEditor } from './editor';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search);
const pageId = Math.random().toString(36).slice(2, 6);
/** the version of the terrain generator this page says it has in a room (?gen=N for a test, else landgen.ts GEN) */
const genVersion = /^\d+$/.test(q.get('gen') ?? '') ? +q.get('gen')! : GEN;
translatePage();                                        // index.html's own sentences, before anything is shown

// ---- log: kept in the page (the log dialog) and sent to the server in batches
const lines: string[] = [];
let pending: string[] = [], flushTimer = 0;
function log(s: string) {
  const line = `${(performance.now() / 1000).toFixed(3)} ${s}`;
  lines.push(line); if (lines.length > 5000) lines.splice(0, 1000);
  pending.push(`${pageId} ${line}`);
  if (!flushTimer) flushTimer = window.setTimeout(flush, 500);
}
/** whether the server takes the page's log lines: the local one does (it says so in /server.json), the public
 *  site's does not, and there no line leaves the browser (the log dialog still has them).  Not known yet: kept. */
let serverLog: boolean | null = null;
/** whether the server's relay knows a page's sign of life (/server.json too): an old one closes the link for it.
 *  Not known (no answer yet, or none came): null, and a network round asks again before it starts (run) */
let serverAlive: boolean | null = null;
function flush() {
  flushTimer = 0;
  if (serverLog === false) { pending = []; return; }
  if (serverLog === null) { if (pending.length > 3000) pending.splice(0, 1000); return; }
  if (!pending.length) return;
  const body = pending.join('\n'); pending = [];
  void fetch('/log', { method: 'POST', body, keepalive: true }).catch(() => { /* no server log: the page's is enough */ });
}
const askServer = () => fetch('/server.json').then(r => r.ok ? r.json() : null).catch(() => null).then((s: { log?: boolean; contact?: string; alive?: boolean } | null) => {
  if (s) { serverLog = !!s.log; serverAlive = !!s.alive; } else serverLog ??= false;
  flush();
  // where rights holders write to, when the server names an address.  An address is a link to write to it;
  // anything else (one written out of a harvester's reach, like legal[at]worms.example) is shown as it is.
  const contact = typeof s?.contact === 'string' ? s.contact.trim() : '';
  if (contact) {
    const a = document.getElementById('rights-contact') as HTMLAnchorElement;
    a.textContent = contact;
    if (/^[^@\s]+@[^@\s]+$/.test(contact)) a.href = `mailto:${contact}`; else a.removeAttribute('href');
    document.getElementById('rights')!.hidden = false;
  }
});
void askServer();
window.addEventListener('error', e => log(`[page] error: ${e.message} (${e.filename}:${e.lineno})`));
window.addEventListener('unhandledrejection', e => log(`[page] unhandled: ${e.reason}`));
document.addEventListener('securitypolicyviolation', e => log(`[page] not allowed by the page's policy: ${e.violatedDirective} ${e.blockedURI} (${e.sourceFile ?? ''}:${e.lineNumber})`));

// ---- start page
const playBtn = $<HTMLButtonElement>('play'), status = $('status'), stage = $('stage'), start = $('start');
const canvas = $<HTMLCanvasElement>('screen'), bar = $('bar'), fpsEl = $('fps');
function say(text: string, kind: 'idle' | 'busy' | 'bad' = 'idle') { status.textContent = text; status.dataset.kind = kind; }

/** a game has refused this page's input (game.ts OtherVersion): nothing can be played until the page is loaded again */
let outdated = false;
function problem(): string | null {
  if (!window.isSecureContext) return t('This page needs a secure address (https or localhost).');
  if (!(window as any).crossOriginIsolated || typeof SharedArrayBuffer === 'undefined')
    return t('This browser cannot run the game. It is most likely the browser built into an app (Facebook, Messenger, Instagram): open the page in Chrome, Safari or another full browser.');
  if (!navigator.storage?.getDirectory) return t('This browser has no private file storage (OPFS), which the saves need.');
  if (outdated) return t('This page and the game are of different versions: load the page again.');
  return null;
}

let game: RunningGame | null = null, module: WebAssembly.Module | null = null;
/** the game that is being started or runs is played by touch: decided in run(), false when it is over */
let touchNow = false;
/** the same for the match: decided at its first round (display.ts touchForRound), until the match is over (setSession) */
let touchMatch = false;
/** lets the screen sleep again (keepAwake); null while it is not held awake.  Held from the first round of a match played
 *  by touch until the match is over (setSession): a guest waits for the next round without touching the screen */
let letSleep: (() => void) | null = null;
/** the player has sent the offer of full screen away (#fsask-x): not shown again until the match is over */
let fsDeclined = false;
/** the touch layer of the game that runs (touch.ts); null when it is not played by touch */
let touchLayer: TouchHandle | null = null;
function setTouchLayer(l: TouchHandle | null) { touchLayer?.detach(); (window as any).__touch = touchLayer = l; }

// ---- a match of several rounds: the game plays one round and ends; between rounds the start page shows who won
// and Play is "Next round" (session.ts).  The menu cannot be changed while a match is on.
let session: Session | null = null;
const resultEl = $('result'), endBtn = $<HTMLButtonElement>('end-match');
function showResult(title: string, text: string, r: RoundStats | null) {
  resultEl.hidden = false;
  $('result-title').textContent = title;
  $('result-text').textContent = text;
  $('result-score').textContent = session ? `${score(session)}${session.roundsToWin > 1 ? t('  (first to {0})', session.roundsToWin) : ''}` : '';
  const rows = $('result-rows');
  rows.replaceChildren();
  if (r && session) r.teams.forEach((team, i) => {
    const tr = document.createElement('tr');
    for (const v of [session!.names[i] || t('Team {0}', i + 1), t('{0} of {1}', team.alive, team.worms.length), String(team.kills), String(team.damageDone)]) {
      const td = document.createElement('td'); td.textContent = v; tr.append(td);
    }
    rows.append(tr);
  });
  $('result-table').hidden = !rows.childElementCount;
}
/** a game is being started or runs: Play is not to be pressed */
let busy = false;
/** What the start page shows (the user, 2026-12-14): first the choice of a local or an online game; then the
 *  local game's menu as it always was, or online: the list of rooms alone, from it a new room with everything
 *  it can be set to, or a room joined (online.ts has those three).  Beside the two, when the game folder has
 *  them: the game's movies (movies.ts), and one's own terrains (landlist.ts), from whose list the terrain editor
 *  is opened (editor.ts).  style.css shows what belongs to each by body[data-view]: home, local, rooms, new, room,
 *  movies, lands, editor. */
type Place = 'home' | 'local' | 'online' | 'movies' | 'lands' | 'editor';
let place: Place = 'home';
/** where the page goes when the player has answered the editor's question about changes not saved */
let afterEditor: Place = 'lands';
const backBtn = $<HTMLButtonElement>('back');
const movies = mountMovies($('movies'), dataUrl, log);
/** the page's languages (i18n.ts, langpick.ts): choosing another loads the page anew, so not in a room or a match */
const langPick = mountLanguagePicker($('lang'));
const viewNow = () => place === 'online' ? online?.view() ?? 'rooms' : place;
function go(to: Place): boolean {
  if (busy || session || !online) return false;
  // out of the editor with changes not saved: it asks first, and its answer goes on (editor's leave)
  if (place === 'editor' && to !== 'editor' && editor.dirty()) { afterEditor = to; editor.ask(); return false; }
  if (!online.show(to === 'online' ? 'rooms' : 'off')) return false;      // in a room: it is left first
  place = to;
  if (to === 'movies') movies.show();
  if (to === 'lands') landList.show();
  refresh(); ready();
  window.scrollTo({ top: 0 });
  return true;
}
/** The page's view and the big button as things are now.  Online, Play is the host's of a room alone; whoever
 *  joined has "Ready" there instead (the host can start only when everybody has pressed it: online.ts), and
 *  takes it back with the same button. */
function refresh() {
  const v = viewNow(), inRoom = place === 'online' && !!online?.inRoom(), guest = inRoom && !online!.isHost();
  if (v !== document.body.dataset.view) track('view', { view: v });
  document.body.dataset.view = v;
  const saysReady = guest && !session;
  playBtn.disabled = busy || place === 'home' || place === 'movies' || place === 'lands' || place === 'editor' || (place === 'online' && !inRoom) || (guest && !!session);
  playBtn.textContent = saysReady ? (online!.ready() ? t('Not ready') : t('Ready')) : session ? t('Play round {0}', session.round) : t('Play');
  playBtn.classList.toggle('isready', saysReady && online!.ready());
  endBtn.hidden = !session || place === 'online' && !(inRoom && !guest);
  backBtn.disabled = busy || !!session;
  backBtn.textContent = v === 'new' ? t('← Back to the rooms') : t('← Back');
  document.body.toggleAttribute('data-between', keepFullscreen() && session!.round > 1);     // the result and Play on a phone
  langPick.disable(busy || !!session || inRoom || place === 'lands' || place === 'editor');    // it loads the page anew
}
$('go-local').addEventListener('click', () => go('local'));
$('go-online').addEventListener('click', () => go('online'));
$('go-movies').addEventListener('click', () => go('movies'));
$('go-lands').addEventListener('click', () => go('lands'));
backBtn.addEventListener('click', () => { if (viewNow() === 'new') online?.show('rooms'); else go(place === 'editor' ? 'lands' : 'home'); });
function setSession(s: Session | null) {
  session = s;
  menu.lock(!!s);
  if (!s) {                                              // the match is over, or abandoned, or its room was left
    fsDeclined = false;
    dropMusic();
    letSleep?.(); letSleep = null;
    if (touchMatch) { touchMatch = false; leaveFullscreen(); }
  }
  refresh();
}
/** a round has ended with the game's own exit: count it and say what comes next (`dropped`: session.ts afterRound) */
async function roundOver(dropped: boolean): Promise<{ kind: Outcome['kind']; stats: RoundStats | null } | null> {
  if (!session) return null;
  const r = await readRound(log), round = session.round, o = afterRound(session, r, dropped);
  log(`[page] round ${round}: ${o.text} ${score(session)}`);
  if (o.kind === 'round' || o.kind === 'draw') { showResult(t('round {0}', round), o.text, r); setSession(session); say(t('Ready for the next round.')); }
  else { showResult(o.kind === 'match' ? t('match over') : t('round {0}', round), o.text, r); setSession(null); say(o.kind === 'match' ? t('The match is over.') : t('The match was ended.')); }
  return { kind: o.kind, stats: r };
}

// ---- the match menu; the game folder's list (for the terrains and the template of game.dat) comes from the server
const roster = $('roster');
let online: Online | null = null;      // mounted below, once the menu is there
const menu = mountMenu($('match'), () => {
  // the room's host has chosen another terrain than the room's: the room's is gone for good (only a guest's menu is
  // put on it, by the room)
  if (roomLand && menu.state().level !== ROOM_LAND && online?.isHost()) { dropRoomLand(); online.landChanged(); }
  renderRoster(roster, menu.state()); showTerrain(); schemeInfo.show(menu.state().rules, menu.state().weapons); online?.menuChanged(); if (!game && !busy) ready();
});
renderRoster(roster, menu.state());
/** The menu's "hear these voices": plays one of the bank's own samples, another one each time (the one before
 *  is stopped).  The page plays the game folder's .wav file itself; the game is not running. */
function hearVoices(files: Map<string, string[]>) {
  let playing: HTMLAudioElement | null = null, last = '';
  return (bank: string) => {
    const own = files.get(bank) ?? [];
    if (!own.length) { log(`[page] voices ${bank || 'default'}: no samples in the game folder`); return; }
    const pick = own.length > 1 ? own.filter(p => p !== last) : own;
    last = pick[Math.floor(Math.random() * pick.length)];
    playing?.pause();
    const a = playing = new Audio(dataUrl(last)), path = last;
    a.addEventListener('error', () => log(`[page] voices: ${path} cannot be played (${a.error?.message || a.error?.code})`));
    a.play().then(() => log(`[page] voices ${bank || 'default'}: ${path}`), e => log(`[page] voices: ${path}: ${e}`));
  };
}
/** The picture of the terrain the menu has chosen: a ready-made one, the game folder's own Data/land.dat, one's own,
 *  whose key is my:<id>#<the generated file's sum> (so it is drawn anew when the terrain was changed), or the room's
 *  held (room:#<sum>, or room:#<why> when it was refused: the picture then says why). */
const terrain = mountTerrain(path => !path.startsWith(LAND_PREFIX) && !path.startsWith(ROOM_LAND) ? fileOf(path)
  : landFor(path.replace(/#.*$/, '')).then(l => {
    if (!l) throw new Error(path.startsWith(ROOM_LAND) ? roomLand?.problem ?? t('The room\'s terrain is being made…') : t('This terrain is not among your terrains any more.'));
    return l.file;
  }), log);
let folder: { m: Manifest; levels: ReturnType<typeof levelsOf> } | null = null;
/** what a terrain is called: a ready-made one by its group and name, one's own by its name, '' the game folder's own;
 *  the room's held by the name inside it; in the list of rooms a host's own (my:<its name>) as the host's own */
function terrainName(level: string): string {
  if (level === ROOM_LAND) return roomLand?.src?.name ?? t('The room\'s terrain');
  const known = folder?.levels.find(l => l.path === level), own = storedLand(level);
  if (!known && !own && level.startsWith(LAND_PREFIX)) return t('Own terrain: {0}', [...level.slice(LAND_PREFIX.length)].slice(0, NAME_MAX).join(''));
  return known ? `${t(known.group)}: ${known.name}` : own ? own.src.name : level ? level.replace(/^.*\//, '').replace(/\.dat$/i, '') : t(LAST_TERRAIN);
}
function showTerrain() {
  if (!folder) return;
  const level = menu.state().level, known = folder.levels.find(l => l.path === level), m = folder.m;
  if (!level.startsWith(LAND_PREFIX) && level !== ROOM_LAND) { terrain.show(known ? known.path : findFile(m, 'data/land.dat'), terrainName(known ? level : '')); return; }
  if (level === ROOM_LAND && roomLand && roomLand.problem === undefined) return;   // being made: shown when it is
  // one's own: until the store is read (or when it cannot be made) the menu shows the folder's own, and so does this
  void (async () => {
    const land = await landFor(level), key = land ? `${level}#${await sumOf(land.file)}` : null;
    if (menu.state().level !== level) return;                // another one was chosen meanwhile
    if (key) terrain.show(key, terrainName(level));
    else if (level === ROOM_LAND && roomLand?.problem) terrain.show(`${ROOM_LAND}#${roomLand.problem}`, terrainName(level));
    else terrain.show(findFile(m, 'data/land.dat'), terrainName(''));
  })().catch(e => log(`[page] the terrain's picture: ${e}`));
}

// ---- one's own terrains (lands.ts): kept in this browser, made into terrain files here (landgen.ts) when needed
const lands = openLands();
/** the terrains kept, as last listed */
let stored: StoredLand[] = [];
const storedLand = (level: string) => level.startsWith(LAND_PREFIX) ? stored.find(l => LAND_PREFIX + l.id === level) ?? null : null;
const loadTheme = themeLoader(fileOf);
/** The terrain of the room this page is in, as its host sent it (online.ts takeLand): a guest's, or a new host's
 *  since the author left.  Held in memory only: gone when the room is left, the page is loaded anew, or the room's
 *  host chooses another; never kept, nor listed among one's own.  `src` once unpacked (null until then, and for a
 *  text refused); `problem` the sentence that says why this page cannot play it (refused, or not playable with this
 *  game folder), null when it can, undefined while it is being made. */
let roomLand: { text: string; src: LandSource | null; problem: string | null | undefined } | null = null;
/** the terrains made, by their text: each once per page load; one that could not be made is not kept, and of the texts
 *  from the room only the held one is (lands.ts keepMade) */
const generated = new Map<string, Promise<{ file: Uint8Array; places: number } | null>>();
const sums = new WeakMap<Uint8Array, Promise<string>>();
const sumOf = (file: Uint8Array) => { let s = sums.get(file); if (!s) sums.set(file, s = fileSum(file)); return s; };
/** a terrain made into its file; `keep` false: made and forgotten (it does not enter the memo) */
function generatedOf(land: { text: string; src: LandSource }, keep = true): Promise<{ file: Uint8Array; places: number } | null> {
  let p = generated.get(land.text);
  if (p) return p;
  const m = folder?.m;
  if (!m) return Promise.resolve(null);
  const theme = themesOf(m).find(x => x.name.toLowerCase() === land.src.theme.toLowerCase());
  if (!theme) return Promise.resolve(null);                  // not in this game folder: landProblem says so
  p = loadTheme(theme.path).then(th => { const g = generate(land.src, th); return { file: g.file, places: g.places.length }; })
    .catch(e => { log(`[page] my terrain "${land.src.name}" cannot be made in the theme ${theme.path}: ${e}`); return null; });
  if (!keep) return p;
  generated.set(land.text, p);
  void p.then(r => { if (!r && generated.get(land.text) === p) generated.delete(land.text); });
  return p;
}
/** one's own terrain (my:<id>), or the room's held (room:), made into a terrain file, with the number of its places;
 *  null when the level is neither or the terrain cannot be made with this game folder */
async function landFor(level: string): Promise<{ file: Uint8Array; places: number } | null> {
  if (level === ROOM_LAND) return roomLand?.src ? generatedOf({ text: roomLand.text, src: roomLand.src }) : null;
  const land = storedLand(level);
  return land ? generatedOf(land) : null;
}
/** the sentence that says why the game folder's themes and waters cannot play one of one's terrains, or null */
const problemOf = (land: { src: LandSource }, places: number, m: Manifest) => landProblem(land.src, places, themesOf(m).map(x => x.name), watersOf(m));
/** A terrain's text as a room has it, made into its terrain file here: unpacked (it may be another player's: it is
 *  checked), made in its theme, and refused when this game folder cannot play it.  Throws the sentence that says why.
 *  Unless it is one's own or the room's held, the file is not kept once made (a host may send any number of texts). */
async function landOfText(text: string, m: Manifest): Promise<{ src: LandSource; file: Uint8Array }> {
  const src = await unpackLand(text), land = await generatedOf({ text, src }, keepMade(text, roomLand?.text, stored));
  const why = problemOf({ src }, land ? land.places : PLACES_MIN, m) ?? (land ? null : t('The theme "{0}" cannot be read.', src.theme));
  if (why || !land) throw new Error(why ?? '');
  return { src, file: land.file };
}
/** For a room (online.ts landOf): one's own terrain or the room's held, by its name and its text as it is sent */
function landOf(level: string): { name: string; text: string } | null {
  if (level === ROOM_LAND) return roomLand?.src ? { name: roomLand.src.name, text: roomLand.text } : null;
  const own = storedLand(level);
  return own ? { name: own.src.name, text: own.text } : null;
}
/** The room's terrain as its host sent it is held (online.ts takeLand), or let go (null); the menu's level for it.
 *  It is made here at once, as everything from the room, checked first: the menu and the status line follow. */
function takeLand(l: { name: string; text: string } | null): string {
  const on = menu.state().level === ROOM_LAND;
  if (!l) { dropRoomLand(); return on ? '' : menu.state().level; }
  if (roomLand?.text !== l.text) {
    dropRoomLand();
    const held = roomLand = { text: l.text, src: null, problem: undefined };
    log(`[page] the room's terrain "${l.name.slice(0, NAME_MAX)}": held (${l.text.length} characters)`);
    void makeRoomLand(held);
  }
  return ROOM_LAND;
}
/** the room's terrain let go, and the terrain file made of it unless it is one of one's own */
function dropRoomLand() {
  if (roomLand && !keepMade(roomLand.text, null, stored)) generated.delete(roomLand.text);
  roomLand = null;
}
async function makeRoomLand(held: NonNullable<typeof roomLand>) {
  let problem: string | null;
  try {
    const m = await gameFolder(), src = held.src = await unpackLand(held.text);
    const land = roomLand === held ? await generatedOf({ text: held.text, src }) : null;
    problem = problemOf({ src }, land ? land.places : PLACES_MIN, m) ?? (land ? null : t('The theme "{0}" cannot be read.', src.theme));
  } catch (e) { problem = e instanceof Error ? e.message : String(e); }
  if (roomLand !== held) return;                           // let go meanwhile
  held.problem = problem;
  log(`[page] the room's terrain${held.src ? ` "${held.src.name}"` : ''}: ${problem ?? 'can be played here'}`);
  online?.landChanged();
  showTerrain();
}
let refreshes = 0, refreshing: Promise<void> = Promise.resolve();
/** Lists the store anew and gives the menu the terrains that can be played, then the picture.  Once the game
 *  folder's list is known (that calls it), and whenever the store has changed.  A store that cannot be opened (no
 *  OPFS, private mode) is an empty list.  Only the themes the terrains use are loaded. */
function refreshLands(): Promise<void> {
  const n = ++refreshes;
  return refreshing = (async () => {
    const m = folder?.m;
    if (!m) return;                                          // the game folder's list calls this when it comes
    let list: StoredLand[] = [];
    try { list = await lands.list(); } catch (e) { log(`[page] my terrains cannot be read: ${e}`); }
    if (n !== refreshes) return;                             // a later listing is under way
    stored = list;
    for (const k of generated.keys()) if (!keepMade(k, roomLand?.text, list)) generated.delete(k);   // gone or changed
    const playable = new Set<string>();
    for (const l of list) {
      await new Promise(r => setTimeout(r));                 // one terrain at a time: the page goes on meanwhile
      const land = await generatedOf(l);
      if (land && !problemOf(l, land.places, m)) playable.add(l.id);
    }
    if (n !== refreshes) return;
    menu.setLands(landsForMenu(list, l => playable.has(l.id)));
    online?.menuChanged();                                   // a room's state carries one's own terrain once it is listed
    showTerrain();
    log(`[page] my terrains: ${list.length} kept, ${playable.size} can be played`);
  })();
}
/** one's own terrain ready to play: its terrain file, or the sentence that says why it cannot be played */
async function ownLand(level: string): Promise<Uint8Array | string> {
  const m = await gameFolder();
  for (let r = refreshing; ; r = refreshing) { await r; if (r === refreshing) break; }   // the store as listed last
  const own = storedLand(level);
  if (!own) return t('This terrain is not among your terrains any more.');
  const land = await landFor(level);
  return problemOf(own, land ? land.places : PLACES_MIN, m) ?? (land ? land.file : t('The theme "{0}" cannot be read.', own.src.theme));
}
/** The view "My terrains" (landlist.ts).  It is given a terrain as it lists it, so it is made with generatedOf
 *  and not landFor (which knows only the terrains of the last refreshLands: not yet one just copied or loaded). */
const landList = mountLands($('lands'), {
  store: lands, log,
  picture: async l => { await gameFolder(); const land = await generatedOf(l); return land && { canvas: landPicture(land.file), places: land.places }; },
  problem: async l => {
    const m = await gameFolder(), land = await generatedOf(l);
    return problemOf(l, land ? land.places : PLACES_MIN, m) ?? (land ? null : t('The theme "{0}" cannot be read.', l.src.theme));
  },
  edit: id => void openEditor(id),
  changed: () => void refreshLands(),
});
/** The terrain editor (editor.ts), opened from the list.  Saved, the terrains are listed anew; "Save and play" then
 *  chooses the terrain in the local game's menu and goes there, where the player presses Play. */
const editor = mountEditor($('editor'), {
  store: lands, log,
  themes: () => folder ? themesOf(folder.m) : [],
  waters: () => folder ? watersOf(folder.m) : [],
  theme: loadTheme,
  saved: (l, play) => void editorSaved(l, play).catch(e => log(`[page] the editor: ${e}`)),
  leave: () => { const to = afterEditor; afterEditor = 'lands'; go(to); },
});
/** the editor on a terrain kept (the store read anew: the list's may be older), or on a new one (null) */
async function openEditor(id: string | null) {
  await gameFolder();                                    // the folder's themes are what the editor draws in
  let l: StoredLand | null = null;
  if (id) {
    try { l = (await lands.list()).find(x => x.id === id) ?? null; } catch (e) { log(`[page] my terrains cannot be read: ${e}`); }
    if (!l) { log(`[page] the editor: the terrain ${id} is not kept any more`); landList.show(); return; }
  }
  if (place !== 'lands') return;                         // the list was left meanwhile
  editor.open(l);
  go('editor');
}
async function editorSaved(l: StoredLand, play: boolean) {
  await refreshLands();
  for (let r = refreshing; ; r = refreshing) { await r; if (r === refreshing) break; }   // the menu has the terrain
  if (!play || place !== 'editor' || editor.dirty()) return;
  menu.set({ ...menu.state(), level: LAND_PREFIX + l.id });
  go('local');
}
/** what the chosen rules and weapons are, in words (the game folder's game.dat is read only when the folder has
 *  no rules or weapons files to choose from) */
let lastGame: Promise<Uint8Array | null> | null = null;
const schemeInfo = mountSchemeInfo(menu.schemeBoxes, {
  load: fileOf,
  lastGame: () => lastGame ??= gameFolder().then(async m => { const f = findFile(m, 'data/game.dat'); return f ? toStock(await fileOf(f)) : null; }),
}, log);
schemeInfo.show(menu.state().rules, menu.state().weapons);
let manifest: Promise<Manifest> | null = null;
function gameFolder(): Promise<Manifest> {
  return manifest ??= fetchManifest().then(m => {
    folder = { m, levels: levelsOf(m) };
    menu.setLevels(folder.levels);
    showTerrain();
    void refreshLands();                                  // one's own terrains, as far as this folder can play them
    const hear = hearVoices(voiceFilesOf(m));
    menu.setVoices(voicesOf(m), hear);
    online?.setVoices(voicesOf(m), hear);
    online?.refresh();                                    // the list of rooms names their terrains
    const s = schemesOf(m);
    menu.setSchemes(s.rules, s.weapons, hasTemplate(m), rulesTimes);
    schemeInfo.setLists({ rules: s.rules, weapons: s.weapons, hasLast: hasTemplate(m) });
    schemeInfo.show(menu.state().rules, menu.state().weapons);
    // the game's movies, when the folder has them: the start page's third choice
    const films = moviesOf(m.files.filter(f => !('d' in f)).map(f => f.p));
    movies.set(films);
    $('go-movies').hidden = !films.length;
    // one's own terrains, when the folder has a theme to make them in: the fourth choice
    $('go-lands').hidden = !themesOf(m).length;
    if (!game && !busy) ready();
    // which letters a name can have: those of the folder's font (a folder W2-Plus set up for a language)
    void folderLanguage(m).then(l => {
      if (!l) return;
      const ok = setNameCodePage(l.codePage);
      log(`[page] the game folder is set up for "${l.code}": names in code page ${l.codePage}${ok ? '' : ' (which this browser does not know: Latin-1)'}`);
      menu.localizeDefaults();
    }, e => log(`[page] the game folder's language: ${e}`));
    return m;
  }, e => { manifest = null; throw e; });
}
/** the line under Play while nothing runs: what stops a match, or Ready */
function ready() {
  // in a room, what the room waits for comes before what the match lacks (alone in it, the host has one team); a
  // round of the room that did not start here says so until the next one
  const page = problem(), room = online?.problem() ?? null, match = menu.problem();
  if (page) say(page, 'bad'); else if (roundRefused) say(roundRefused, 'bad'); else if (room) say(room); else if (match) say(match, 'bad');
  else say(session ? t('Ready for the next round.') : t('Ready.'));
}

/** ?net=room:me:names (development): the menu's match as a network match, and its seed */
function devNet(match: Match): { match: Match; seed: number } | null {
  const v = q.get('net');
  if (!v) return null;
  const [room = '', me = '0', names = ''] = v.split(':');
  const players = names.split(',').filter(Boolean).map((name, i) => ({ name, address: i ? '' : room }));
  let seed = 2166136261;
  for (const ch of room) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  return { seed: seed >>> 0, match: { ...match, teams: match.teams.map((t, i) => ({ ...t, control: 'human' as const, player: i % Math.max(1, players.length) })), net: { players, me: +me } } };
}

/** The whole page full screen (the stage covers the viewport, so the game does).  Escape is asked for the page
 *  (the Keyboard Lock API, Chrome): a short press is then the game's own menu and only a long one ends full
 *  screen; without it the browser ends full screen at the first Escape.  Returns when the viewport has its new
 *  size.  Never throws: a refusal is logged and the game plays in the window.  Played by touch (`touch`) the
 *  screen is also turned on its side, and a browser without full screen (Safari on a phone) is no fault. */
async function enterFullscreen(touch: boolean) {
  if (touch && !document.documentElement.requestFullscreen) { log('[page] full screen: not in this browser'); return; }
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    try { await (navigator as any).keyboard?.lock?.(['Escape']); } catch { /* not there: Escape ends full screen */ }
    if (touch) await holdSideways();
    let w = 0, h = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => requestAnimationFrame(r));
      if (i > 1 && innerWidth === w && innerHeight === h) break;
      w = innerWidth; h = innerHeight;
    }
    log(`[page] full screen: the viewport is ${innerWidth}x${innerHeight}`);
  } catch (e) { log(`[page] full screen: ${e}`); }
}
/** whether full screen lasts now that a round is over: a match played by touch goes on */
function keepFullscreen(): boolean { return fullscreenStays(touchMatch, !!session); }
function leaveFullscreen() { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); }
/** The button over the picture that makes the page full screen (#fsask) as things are now: there while a game played by
 *  touch is not (a guest's round starts without a tap, or full screen was refused or left). */
const fsAsk = $<HTMLButtonElement>('fsask'), fsAskX = $<HTMLButtonElement>('fsask-x');
function offerFullscreen() {
  fsAsk.hidden = fsAskX.hidden = !offersFullscreen({ playing: touchNow && !!game, full: !!document.fullscreenElement, enabled: !!document.fullscreenEnabled, declined: fsDeclined });
}
document.addEventListener('fullscreenchange', offerFullscreen);
/** full screen asked for over a game played by touch; the match may be over by the time the browser has done it */
async function fullscreenInGame() {
  await enterFullscreen(true);
  if (!fullscreenStays(touchMatch, !!game || busy || !!session)) leaveFullscreen();
  offerFullscreen();                                     // refused: offered again
}
fsAsk.addEventListener('click', () => {
  fsAsk.hidden = fsAskX.hidden = true;
  void fullscreenInGame();
  canvas.focus({ preventScroll: true });
});
fsAskX.addEventListener('click', () => { fsDeclined = true; offerFullscreen(); canvas.focus({ preventScroll: true }); });
/** Asks for the screen to stay on its side while the page is full screen (leaving that ends it).  Resolves when it
 *  has turned, was refused (then #rotate asks the player), or has not answered for a while: Play does not wait
 *  for it for ever.  The picture's size is the same upright (display.ts touchSizesOf). */
async function holdSideways() {
  const o = screen.orientation as (ScreenOrientation & { lock?(to: string): Promise<void> }) | undefined;
  if (!o?.lock) { log('[page] the screen cannot be held sideways in this browser'); return; }
  const ask = async () => { try { await o.lock!('landscape'); } catch (e) { log(`[page] the screen is not held sideways: ${e}`); } };
  await Promise.race([ask(), new Promise(r => setTimeout(r, 2000))]);
}
/** Keeps the screen awake while a match is played by touch (nobody touches it during the others' turns, nor while the
 *  host has yet to start the next round).  The browser takes that back when the page is hidden, so it is asked for
 *  again when the page is seen.  Returns how to let the screen sleep again.  Never throws; what fails is logged once. */
function keepAwake(): () => void {
  if (!navigator.wakeLock) { log('[page] the screen cannot be kept awake in this browser'); return () => {}; }
  let on = true, said = false, held: WakeLockSentinel | null = null;
  const failed = (e: unknown) => { if (!said) log(`[page] the screen is not kept awake: ${e}`); said = true; };
  const letGo = (l: WakeLockSentinel | null) => void l?.release().catch(failed);
  const ask = () => {
    if (document.hidden) return;
    navigator.wakeLock.request('screen').then(l => { if (on) held = l; else letGo(l); }, failed);
  };
  document.addEventListener('visibilitychange', ask);
  ask();
  return () => { on = false; document.removeEventListener('visibilitychange', ask); letGo(held); };
}

/** Play: a match at this computer, or in a room of the lobby the host's word that everybody plays */
async function play() {
  if (game || busy) return;
  if (place === 'online' && online?.inRoom() && !online.isHost()) {       // whoever joined: ready, or not after all
    if (session) return;
    if (!online.ready()) keepMusic();                    // the last tap before the round, which starts with a message
    online.setReady(!online.ready());
    return;
  }
  const why = problem() ?? online?.problem() ?? menu.problem();
  if (why) { say(why, 'bad'); return; }
  if (place === 'online') { keepMusic(); return hostStart(); }            // the round comes back from the lobby, not in this tap
  await run(async folder => {
    // the menu as it is now (it may have changed since the click, while the game module came) is the round, its
    // terrain too; from here on the match locks it.  A copy: what the page changes in the menu later is not this.
    const st = { ...menu.state() };
    if (!session) setSession(newSession(st.match));
    // one's own terrain is made here, and a terrain the game would fall on never reaches it (run says why)
    let land: Uint8Array | undefined;
    if (st.level.startsWith(LAND_PREFIX)) {
      const own = await ownLand(st.level);
      if (typeof own === 'string') throw new Error(own);
      land = own;
    }
    const net = devNet(st.match);
    return prepareMatch(folder, net ? { ...st, match: net.match } : st, touchNow, log, session!.wins, net?.seed, land);
  }, q.has('net'));
}

// ---- a round in a room of the lobby (online.ts).  The host's page makes the round's game.dat and sends it; the
// lobby hands it to every page of the room, the host's too, and each starts its game with it.
let startTimer = 0;
/** resolves when the page is done with the game before (its result read and shown) */
let settled: Promise<void> = Promise.resolve();
/** why the room's last round did not start on this page (roomRound): said until the next round, the end of the
 *  host's match, or leaving the room */
let roundRefused: string | null = null;
async function hostStart() {
  if (!online) return;
  const failed = (why: string) => { if (!keepFullscreen()) leaveFullscreen(); say(why, 'bad'); busy = false; refresh(); afterGame(); };   // as when a round is over
  busy = true; refresh();
  say(t('Setting up the match…'), 'busy');
  try {
    const folder = await gameFolder(), st = menu.state(), players = online.players();
    // one's own terrain (or the room's held) goes to every page as its text, with the sum of the file it makes here
    const own = st.level.startsWith(LAND_PREFIX) || st.level === ROOM_LAND ? await landStart(st.level, folder) : null;
    // a terrain of the game folder whose theme the folder lacks: no round is sent (every page's game would end
    // while loading it)
    if (!own) {
      const file = await levelFile(folder, st.level), why = file && themeProblem(folder, file);
      if (why) throw new Error(why);
    }
    const s = session ?? newSession(st.match);
    const dat = await buildGame(folder, { ...st, match: netMatch(st.match, players, online.gameRoom()) }, s.wins, crypto.getRandomValues(new Uint32Array(1))[0]);
    const round: Start = { game: toBase64(dat), level: st.level, players: players.map(p => p.id), fastCpu: st.display.fastCpu, session: s };
    if (own) { round.level = own.level; round.land = own.land; round.sum = own.sum; }
    online.start(round);
    startTimer = window.setTimeout(() => { if (busy && !game) failed(t('The room did not answer. Try again.')); }, 8000);
  } catch (e) {
    log(`[page] ${e}`);
    failed(String(e instanceof Error ? e.message : e));
  }
}
/** What a room's round on one's own terrain (or the room's held) carries: the terrain's text as the room's state has
 *  it, the sum of the file it makes, and the level that names it.  Throws the sentence that says why it cannot be
 *  played in a room. */
async function landStart(level: string, m: Manifest): Promise<{ land: string; sum: string; level: string }> {
  const l = landOf(level);
  if (!l) throw new Error(level !== ROOM_LAND || !roomLand ? t('This terrain is not among your terrains any more.') : roomLand.problem ?? t('The room\'s terrain is being made…'));
  if (packedBytes(l.text) > ONLINE_MAX) throw new Error(t('This terrain is too detailed to send to a room: play it in a local game.'));
  const made = await landOfText(l.text, m), sum = await sumOf(made.file);
  log(`[page] the round's terrain "${made.src.name}" (${l.text.length} characters): sum ${sum}`);
  return { land: l.text, sum, level: LAND_PREFIX + l.name };
}
/** a round of the room is being started on this page (roomRound, until its game runs or it is refused) */
let roundStarting = false;
async function roomRound(start: Start) {
  if (!online) return;
  clearTimeout(startTimer);
  await settled;
  // one round at a time: a start that comes while this page's round runs or is being started is left alone, and
  // nothing is made of it (the next round's start, which may come before this page is done, waited for `settled`)
  if (game || roundStarting) { log('[page] a round of the room came while one is being played or started here: left alone'); return; }
  roundStarting = true;
  try { await startRound(start); } finally { roundStarting = false; }
}
/** a round of the room on this page, let through by roomRound: its terrain made and checked, then its game */
async function startRound(start: Start) {
  roundRefused = null;
  const me = start.players.indexOf(online!.me());
  if (me < 0) { say(t('A round is being played without you: you have no team in it.')); return; }
  // The host's own terrain: made here from its text (another player's data: checked), and played only when it came
  // out as the host's did.  Otherwise this round does not start here; nobody else is told (their games miss a player).
  let land: Uint8Array | undefined;
  if (start.land != null) {
    try {
      const made = await landOfText(start.land, await gameFolder()), sum = await sumOf(made.file);
      log(`[page] the round's terrain "${made.src.name}": sum ${sum} here, ${String(start.sum).slice(0, 16)} at the host`);
      if (sum !== start.sum) throw new Error('the sums differ');
      land = made.file;
    } catch (e) {
      log(`[page] the round's terrain cannot be played here: ${e instanceof Error ? e.message : e}`);
      track('game-fail', { mode: 'online', stage: 'terrain', error: 'differs' });
      roundRefused = t('This terrain came out differently here: load the page again.');
      if (!game) { busy = false; refresh(); }
      leaveFullscreen();
      say(roundRefused, 'bad');
      return;
    }
  }
  log(`[page] a round of the room: this page is player ${me} of ${start.players.length}`);
  // a terrain that is none of one's own does not stay in the save folder once the round is over (afterGame)
  const fromRoom = land !== undefined && !keepMade(start.land!, null, stored);
  await run(async folder => {
    setSession(structuredClone(start.session));
    return writeRound(folder, withMe(fromBase64(start.game), me), start.level, { ...menu.state().display, fastCpu: start.fastCpu }, touchNow, log, land, fromRoom);
  }, true);
}
/** the host has ended the room's match, or the room is left: no round is coming */
let idleAsked = false;
function roomIdle() {
  idleAsked = true;
  if (roundRefused) { roundRefused = null; if (!game && !busy) ready(); }
  if (game || busy) return;                       // a round still runs here: when it is over
  idleAsked = false;
  removeRoomFile(log);                            // a room's terrain, if it is still in the save folder (left room)
  if (session) { setSession(null); ready(); }
}

/** starts the game; `prepare` writes what it is to play into the save folder (it may throw a sentence for the
 *  player) and returns the picture's size (null: the game's own) */
async function run(prepare: (folder: Manifest) => Promise<Sizes | null>, network = false) {
  if (game) return;
  busy = true; refresh();
  const mode = network ? 'online' : 'local', pressed = performance.now();
  let reached = 'module';                                  // how far the start came, for the statistics
  // inside the click (when there was one): the sound may start, and the music later (a room's round: keepMusic)
  const audio = new AudioContext({ latencyHint: 'interactive' }), music = takeMusic();
  const touch = touchNow = touchMatch = touchForRound(!!session, touchMatch, menu.state().display.touch, coarsePointer());
  try {
    // inside the click too: the page may go full screen.  First of all, because the picture's size is taken
    // from the viewport (prepareMatch), which is then the screen.
    if ((touch || menu.state().display.fullscreen) && !document.fullscreenElement) await enterFullscreen(touch);
    if (!module) {
      say(t('Downloading the game module…'), 'busy');
      const url = q.get('wasm') ?? '/game.wasm';
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}. Build it with tools/w2_web_build.sh.`);
      module = await WebAssembly.compileStreaming(res);
    }
    say(t('Setting up the match…'), 'busy');
    reached = 'folder';
    const folder = await gameFolder();
    reached = 'match';
    const sizes = await prepare(folder);
    resultEl.hidden = true;
    say(t('Starting…'), 'busy');
    const env: Record<string, string> = {};
    const display = menu.state().display;
    if (display.screen === 'original') env.W2_MODULES = '0';      // the game as it was: no W2-Plus module is loaded
    // the game's own sentences in the page's language: the game folder's, else the page's (prepare.ts)
    if (language() !== 'en' && await gameLanguage(folder, language(), log)) env.W2_LANG = language();
    canvas.classList.toggle('smooth', display.smooth);
    for (const e of q.getAll('env')) { const i = e.indexOf('='); if (i > 0) env[e.slice(0, i)] = e.slice(i + 1); }
    // the server has not said yet what its relay knows: asked once more, for three seconds at most
    if (network && serverAlive === null) await Promise.race([askServer(), new Promise(r => setTimeout(r, 3000))]);
    if (touch) document.body.dataset.touch = '1';
    stage.hidden = false; start.hidden = true;
    reached = 'game';
    let dropped = false;                                 // the relay took this page out of the match (it was away)
    const g = game = await startGame({
      module, canvas, audio, music, env, log, network, touch,
      alive: !!serverAlive, onDropped: () => { dropped = true; },
      tracks: tracksOf(folder.files.map(f => f.p)), musicVolume: menu.state().music / 100,
      onSize: (w, h) => { canvas.style.setProperty('--game-aspect', String(w / h)); log(`[page] the picture is ${w}x${h}`); },
    });
    (window as any).__game = g;
    if (touch) setTouchLayer(mountTouch({ stage, canvas, input: g.input, onQuit: quitGame, onFullscreen: toggleFullscreen, log }));
    offerFullscreen();
    // the next round's music, unlocked by a touch in this one.  At the finger's lift: its landing is no gesture to a browser
    if (touch) stage.addEventListener('touchend', keepMusic);
    // the match as it is played: the menu's, which the match locks (in a room the host's, which a guest's menu shows)
    const played = structuredClone(menu.state()), me = online?.me() ?? 0, host = !!online?.isHost(), began = performance.now(), fps: number[] = [];
    track('game-start', startData(played, { mode, round: session?.round ?? 1, players: online?.players().length ?? 0, host, loadSeconds: (began - pressed) / 1000, lang: language(),
      touch, size: sizes ? `${sizes.w}x${sizes.h}` : 'original' }));
    // the frame rate now and then, while the page is looked at (a hidden one shows no frames)
    const sampling = setInterval(() => { if (!document.hidden && performance.now() - began > 10000) fps.push(g.fps()); if (fps.length > 1000) fps.shift(); }, 5000);
    // the page closed in the middle of the game
    const leaving = () => track('game-leave', { mode, seconds: Math.round((performance.now() - began) / 1000) });
    window.addEventListener('pagehide', leaving, { once: true });
    online?.playing(mode);
    say(t('Running.'), 'busy');
    let settle!: () => void;
    settled = new Promise(r => { settle = r; });
    if (touch) letSleep ??= keepAwake();
    void g.exited.then(code => {
      game = null; (window as any).__game = null;
      setTouchLayer(null);
      stage.removeEventListener('touchend', keepMusic);
      online?.playing(null);
      clearInterval(sampling); window.removeEventListener('pagehide', leaving);
      const seconds = (performance.now() - began) / 1000;
      stage.hidden = true; start.hidden = false; bar.hidden = true;
      touchNow = false; delete document.body.dataset.touch;
      offerFullscreen();
      if (!keepFullscreen()) leaveFullscreen();          // else when the match is over (setSession)
      say(code === 0 ? t('The game ended.') : code === -1 ? t('The game was stopped.') : t('The game ended with code {0}.', code), code > 0 ? 'bad' : 'idle');
      void (code === 0 ? roundOver(dropped) : Promise.resolve(setSession(null)).then(() => null)).catch(e => { log(`[page] ${e}`); setSession(null); return null; })
        .then(r => track('game-end', endData({ mode, code, kind: r?.kind ?? null, stats: r?.stats ?? null, teams: played.match.teams, me, host, seconds, fps })))
        .finally(() => { busy = false; refresh(); afterGame(); if (dropped) say(awayText(), 'bad'); if (!playBtn.disabled) playBtn.focus(); if (keepFullscreen()) resultEl.scrollIntoView({ block: 'start' }); flush(); settle(); });
    });
  } catch (e) {
    log(`[page] ${e}`);
    if (e instanceof OtherVersion) outdated = true;
    track('game-fail', { mode, stage: reached, error: e instanceof Error ? e.name : typeof e });   // not its sentence: it may name a terrain
    game = null; stage.hidden = true; start.hidden = false;
    setTouchLayer(null);
    touchNow = false; delete document.body.dataset.touch;
    offerFullscreen();
    leaveFullscreen();
    void audio.close().catch(() => {});
    if (session && session.round === 1 && !session.wins.some(w => w)) setSession(null);   // a match that never began
    say(outdated ? problem()! : String(e instanceof Error ? e.message : e), 'bad');
    busy = false; refresh(); afterGame();
  }
}
/** a game is over, or never started: what the room is owed.  The host's match being over, the room is open to
 *  newcomers again; a guest whose host has ended the match meanwhile is out of it now. */
function afterGame() {
  removeRoomFile(log);                            // a room's terrain played here does not stay in the save folder
  if (online?.isHost() && !session) online.idle();
  if (idleAsked) roomIdle();
  if (online?.inRoom() && !online.isHost() && session && !outdated) say(t('The host starts the next round.'));
}
playBtn.addEventListener('click', () => void play());
endBtn.addEventListener('click', () => { if (!game && !busy) { setSession(null); resultEl.hidden = true; online?.idle(); ready(); } });

/** how many play right now, in the two choices of the start page; nobody, or not known: no line */
function showCount(c: Count | null) {
  for (const kind of ['local', 'online'] as const) {
    const e = $(`playing-${kind}`), line = countLine(c?.[kind]);
    e.textContent = line; e.hidden = !line;
  }
}
// ---- online play: the list of rooms, a room (online.ts)
online = mountOnline($('online'), {
  menu, log,
  onStart: s => void roomRound(s),
  onIdle: roomIdle,
  onCount: showCount,
  onChange: () => { refresh(); if (!game && !busy) ready(); },
  terrainName,
  preview: level => { const f = level || (folder ? findFile(folder.m, 'data/land.dat') : null); if (f) terrain.preview(f, terrainName(level)); },
  gen: genVersion,
  landOf, takeLand,
  roomLandProblem: () => roomLand?.problem,
});
refresh();
if (q.has('room')) go('online');                        // an invitation: straight to the rooms, where it is taken up
else if (q.has('net')) go('local');                     // the test hook of a network match without the lobby

// ---- the page's bar while a game runs
setInterval(() => { if (game && !bar.hidden) fpsEl.textContent = `${game.fps().toFixed(0)} fps`; }, 500);
window.addEventListener('keydown', e => {
  if (!game || e.code !== 'Home') return;
  e.preventDefault(); e.stopImmediatePropagation();
  bar.hidden = !bar.hidden;
  if (bar.hidden) canvas.focus(); else game.releasePointer();
}, true);
/** the bar's button and the touch menu's.  Played by touch the page itself goes full screen, as at Play: held sideways, and
 *  still full screen between the rounds, when the stage is hidden */
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen(); else if (touchNow) void fullscreenInGame(); else void stage.requestFullscreen().catch(e => log(`[page] full screen: ${e}`));
  canvas.focus();
}
function quitGame() { bar.hidden = true; say(t('Closing the game…'), 'busy'); void game?.quit(); }
$('full').addEventListener('click', toggleFullscreen);
$('full').hidden = !document.fullscreenEnabled;         // not where the browser has none for a page (Safari on a phone)
$('quit').addEventListener('click', quitGame);

ready();
void gameFolder().catch(e => { log(`[page] ${e}`); track('load-fail', { error: e instanceof Error ? e.name : typeof e }); say(String(e instanceof Error ? e.message : e), 'bad'); });
mountLandscape($<HTMLCanvasElement>('land'));
mountStars($('stars'));
log(`[page] loaded: ${navigator.userAgent}`);
// A browser that cannot run the game is told so above the page's choices, not only under Play.  On a phone it is
// nearly always an app's built-in browser (the statistics: 16 of 18 such Android visits came through Facebook's link
// page), and Android can be asked to open the page in Chrome itself.  The address's part after # does not travel in
// such a link (an invitation's password has to be typed again).
{
  const why = problem(), noMemory = window.isSecureContext && (!(window as any).crossOriginIsolated || typeof SharedArrayBuffer === 'undefined');
  if (why) {
    $('cannot-why').textContent = why;
    $('cannot').hidden = false;
    if (noMemory && /Android/.test(navigator.userAgent)) {
      const a = $<HTMLAnchorElement>('open-chrome');
      a.href = `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end`;
      a.hidden = false;
      a.addEventListener('click', () => track('open-chrome'));
    }
  }
}
if (problem()) track('unsupported', { missing: !window.isSecureContext ? 'https' : !(window as any).crossOriginIsolated || typeof SharedArrayBuffer === 'undefined' ? 'shared memory' : 'file storage' });
// the links out of the page, wherever they are shown
document.addEventListener('click', e => {
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href^="https://"]') : null;
  if (a && a.host !== location.host) track('link', { to: a.host, view: viewNow() });
});
if (document.readyState === 'complete') flushTracks(); else window.addEventListener('load', flushTracks, { once: true });
(window as any).__shell = { play, log, lines, menu, online, movies, go, view: viewNow, editor,
  lands: { store: lands, refresh: refreshLands, view: landList, themes: () => folder ? themesOf(folder.m).map(x => x.name) : [], waters: () => folder ? watersOf(folder.m) : [],
           made: (text?: string) => text === undefined ? generated.size : generated.has(text) },   // the memo of terrains made: how many, or whether this one
  state: () => ({ running: !!game, touch: touchNow, status: status.textContent, session, result: resultEl.hidden ? null : `${$('result-title').textContent}: ${$('result-text').textContent} ${$('result-score').textContent}` }) };
