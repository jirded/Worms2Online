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
// While a game runs: Home opens the page's bar (full screen, frame rate, quit).
// Every log line also goes to the server (POST /log), which appends it to out/web-w2-browser.log.
import { startGame, type RunningGame } from './game';
import { track } from './track';
import { mountMenu, LAST_TERRAIN } from './menu';
import { mountLandscape, mountStars } from './landscape';
import { renderRoster } from './roster';
import { mountTerrain } from './terrain';
import { mountSchemeInfo } from './schemeinfo';
import { setNameCodePage, toStock, withMe, type Match } from './gamedat';
import { buildGame, dataUrl, fetchManifest, fileOf, findFile, folderLanguage, gameLanguage, hasTemplate, levelsOf, prepareMatch, readRound, rulesTimes, schemesOf, voiceFilesOf, voicesOf, writeRound, type Manifest } from './prepare';
import { fromBase64, mountOnline, netMatch, toBase64, type Online, type Start } from './online';
import { afterRound, newSession, score, type Session } from './session';
import type { RoundStats } from './stats';
import { tracksOf } from './music';
import { language, t, translatePage } from './i18n';
import { mountLanguagePicker } from './langpick';
import { mountMovies, moviesOf } from './movies';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search);
const pageId = Math.random().toString(36).slice(2, 6);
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
function flush() {
  flushTimer = 0;
  if (serverLog === false) { pending = []; return; }
  if (serverLog === null) { if (pending.length > 3000) pending.splice(0, 1000); return; }
  if (!pending.length) return;
  const body = pending.join('\n'); pending = [];
  void fetch('/log', { method: 'POST', body, keepalive: true }).catch(() => { /* no server log: the page's is enough */ });
}
void fetch('/server.json').then(r => r.ok ? r.json() : null).catch(() => null).then((s: { log?: boolean; contact?: string } | null) => {
  serverLog = !!s?.log;
  flush();
  // where rights holders write to, when the server names an address
  const contact = typeof s?.contact === 'string' ? s.contact.trim() : '';
  if (contact) {
    const a = document.getElementById('rights-contact') as HTMLAnchorElement;
    a.textContent = contact;
    a.href = /^[^@\s]+@[^@\s]+$/.test(contact) ? `mailto:${contact}` : '#';
    document.getElementById('rights')!.hidden = false;
  }
});
window.addEventListener('error', e => log(`[page] error: ${e.message} (${e.filename}:${e.lineno})`));
window.addEventListener('unhandledrejection', e => log(`[page] unhandled: ${e.reason}`));
document.addEventListener('securitypolicyviolation', e => log(`[page] not allowed by the page's policy: ${e.violatedDirective} ${e.blockedURI} (${e.sourceFile ?? ''}:${e.lineNumber})`));

// ---- start page
const playBtn = $<HTMLButtonElement>('play'), status = $('status'), stage = $('stage'), start = $('start');
const canvas = $<HTMLCanvasElement>('screen'), bar = $('bar'), fpsEl = $('fps');
function say(text: string, kind: 'idle' | 'busy' | 'bad' = 'idle') { status.textContent = text; status.dataset.kind = kind; }

function problem(): string | null {
  if (!window.isSecureContext) return t('This page needs a secure address (https or localhost).');
  if (!(window as any).crossOriginIsolated || typeof SharedArrayBuffer === 'undefined')
    return t('This page is not cross-origin isolated, so the game cannot share memory between its threads. Open it from the project\'s server.');
  if (!navigator.storage?.getDirectory) return t('This browser has no private file storage (OPFS), which the saves need.');
  return null;
}

let game: RunningGame | null = null, module: WebAssembly.Module | null = null;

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
 *  them: the game's movies (movies.ts).  style.css shows what belongs to each by body[data-view]: home, local,
 *  rooms, new, room, movies. */
let place: 'home' | 'local' | 'online' | 'movies' = 'home';
const backBtn = $<HTMLButtonElement>('back');
const movies = mountMovies($('movies'), dataUrl, log);
/** the page's languages (i18n.ts, langpick.ts): choosing another loads the page anew, so not in a room or a match */
const langPick = mountLanguagePicker($('lang'));
const viewNow = () => place === 'online' ? online?.view() ?? 'rooms' : place;
function go(to: 'home' | 'local' | 'online' | 'movies'): boolean {
  if (busy || session || !online) return false;
  if (!online.show(to === 'online' ? 'rooms' : 'off')) return false;      // in a room: it is left first
  place = to;
  if (to === 'movies') movies.show();
  refresh(); ready();
  window.scrollTo({ top: 0 });
  return true;
}
/** The page's view and the big button as things are now.  Online, Play is the host's of a room alone; whoever
 *  joined has "Ready" there instead (the host can start only when everybody has pressed it: online.ts), and
 *  takes it back with the same button. */
function refresh() {
  const v = viewNow(), inRoom = place === 'online' && !!online?.inRoom(), guest = inRoom && !online!.isHost();
  document.body.dataset.view = v;
  const saysReady = guest && !session;
  playBtn.disabled = busy || place === 'home' || place === 'movies' || (place === 'online' && !inRoom) || (guest && !!session);
  playBtn.textContent = saysReady ? (online!.ready() ? t('Not ready') : t('Ready')) : session ? t('Play round {0}', session.round) : t('Play');
  playBtn.classList.toggle('isready', saysReady && online!.ready());
  endBtn.hidden = !session || place === 'online' && !(inRoom && !guest);
  backBtn.disabled = busy || !!session;
  backBtn.textContent = v === 'new' ? t('← Back to the rooms') : t('← Back');
  langPick.disable(busy || !!session || inRoom);        // it loads the page anew
}
$('go-local').addEventListener('click', () => go('local'));
$('go-online').addEventListener('click', () => go('online'));
$('go-movies').addEventListener('click', () => go('movies'));
backBtn.addEventListener('click', () => { if (viewNow() === 'new') online?.show('rooms'); else go('home'); });
function setSession(s: Session | null) {
  session = s;
  menu.lock(!!s);
  refresh();
}
/** a round has ended with the game's own exit: count it and say what comes next */
async function roundOver() {
  if (!session) return;
  const r = await readRound(log), round = session.round, o = afterRound(session, r);
  log(`[page] round ${round}: ${o.text} ${score(session)}`);
  if (o.kind === 'round' || o.kind === 'draw') { showResult(t('round {0}', round), o.text, r); setSession(session); say(t('Ready for the next round.')); }
  else { showResult(o.kind === 'match' ? t('match over') : t('round {0}', round), o.text, r); setSession(null); say(o.kind === 'match' ? t('The match is over.') : t('The match was ended.')); }
}

// ---- the match menu; the game folder's list (for the terrains and the template of game.dat) comes from the server
const roster = $('roster');
let online: Online | null = null;      // mounted below, once the menu is there
const menu = mountMenu($('match'), () => { renderRoster(roster, menu.state()); showTerrain(); schemeInfo.show(menu.state().rules, menu.state().weapons); online?.menuChanged(); if (!game && !busy) ready(); });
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
/** the picture of the terrain the menu has chosen: a ready-made one, or the game folder's own Data/land.dat */
const terrain = mountTerrain(fileOf, log);
let folder: { m: Manifest; levels: ReturnType<typeof levelsOf> } | null = null;
/** what a terrain is called: a ready-made one by its group and name, '' the game folder's own */
function terrainName(level: string): string {
  const known = folder?.levels.find(l => l.path === level);
  return known ? `${t(known.group)}: ${known.name}` : level ? level.replace(/^.*\//, '').replace(/\.dat$/i, '') : t(LAST_TERRAIN);
}
function showTerrain() {
  if (!folder) return;
  const level = menu.state().level, known = folder.levels.find(l => l.path === level);
  terrain.show(known ? known.path : findFile(folder.m, 'data/land.dat'), terrainName(known ? level : ''));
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
  // in a room, what the room waits for comes before what the match lacks (alone in it, the host has one team)
  const page = problem(), room = online?.problem() ?? null, match = menu.problem();
  if (page) say(page, 'bad'); else if (room) say(room); else if (match) say(match, 'bad'); else say(session ? t('Ready for the next round.') : t('Ready.'));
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
 *  size.  Never throws: a refusal is logged and the game plays in the window. */
async function enterFullscreen() {
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    try { await (navigator as any).keyboard?.lock?.(['Escape']); } catch { /* not there: Escape ends full screen */ }
    let w = 0, h = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => requestAnimationFrame(r));
      if (i > 1 && innerWidth === w && innerHeight === h) break;
      w = innerWidth; h = innerHeight;
    }
    log(`[page] full screen: the viewport is ${innerWidth}x${innerHeight}`);
  } catch (e) { log(`[page] full screen: ${e}`); }
}

/** Play: a match at this computer, or in a room of the lobby the host's word that everybody plays */
async function play() {
  if (game || busy) return;
  if (place === 'online' && online?.inRoom() && !online.isHost()) {       // whoever joined: ready, or not after all
    if (!session) online.setReady(!online.ready());
    return;
  }
  const why = problem() ?? online?.problem() ?? menu.problem();
  if (why) { say(why, 'bad'); return; }
  if (place === 'online') return hostStart();
  await run(async folder => {
    if (!session) setSession(newSession(menu.state().match));
    const net = devNet(menu.state().match);
    await prepareMatch(folder, net ? { ...menu.state(), match: net.match } : menu.state(), log, session!.wins, net?.seed);
  }, q.has('net'));
}

// ---- a round in a room of the lobby (online.ts).  The host's page makes the round's game.dat and sends it; the
// lobby hands it to every page of the room, the host's too, and each starts its game with it.
let startTimer = 0;
/** resolves when the page is done with the game before (its result read and shown) */
let settled: Promise<void> = Promise.resolve();
async function hostStart() {
  if (!online) return;
  busy = true; refresh();
  say(t('Setting up the match…'), 'busy');
  try {
    const folder = await gameFolder(), st = menu.state(), players = online.players();
    const s = session ?? newSession(st.match);
    const game = await buildGame(folder, { ...st, match: netMatch(st.match, players, online.gameRoom()) }, s.wins, crypto.getRandomValues(new Uint32Array(1))[0]);
    online.start({ game: toBase64(game), level: st.level, players: players.map(p => p.id), fastCpu: st.display.fastCpu, session: s });
    startTimer = window.setTimeout(() => { if (busy && !game) { busy = false; refresh(); say(t('The room did not answer. Try again.'), 'bad'); } }, 8000);
  } catch (e) {
    log(`[page] ${e}`);
    busy = false; refresh();
    say(String(e instanceof Error ? e.message : e), 'bad');
  }
}
async function roomRound(start: Start) {
  if (!online) return;
  clearTimeout(startTimer);
  await settled;
  const me = start.players.indexOf(online.me());
  if (me < 0) { say(t('A round is being played without you: you have no team in it.')); return; }
  log(`[page] a round of the room: this page is player ${me} of ${start.players.length}`);
  await run(async () => {
    setSession(structuredClone(start.session));
    await writeRound(withMe(fromBase64(start.game), me), start.level, { ...menu.state().display, fastCpu: start.fastCpu }, log);
  }, true);
}
/** the host has ended the room's match, or the room is left: no round is coming */
let idleAsked = false;
function roomIdle() {
  idleAsked = true;
  if (game || busy) return;                       // a round still runs here: when it is over
  idleAsked = false;
  if (session) { setSession(null); ready(); }
}

/** starts the game; `prepare` writes what it is to play into the save folder (it may throw a sentence for the
 *  player) */
async function run(prepare: (folder: Manifest) => Promise<void>, network = false) {
  if (game) return;
  busy = true; refresh();
  // inside the click (when there was one): the sound may start
  const audio = new AudioContext({ latencyHint: 'interactive' });
  try {
    // inside the click too: the page may go full screen.  First of all, because the picture's size is taken
    // from the viewport (prepareMatch), which is then the screen.
    if (menu.state().display.fullscreen && !document.fullscreenElement) await enterFullscreen();
    if (!module) {
      say(t('Downloading the game module…'), 'busy');
      const url = q.get('wasm') ?? '/game.wasm';
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}. Build it with tools/w2_web_build.sh.`);
      module = await WebAssembly.compileStreaming(res);
    }
    say(t('Setting up the match…'), 'busy');
    const folder = await gameFolder();
    await prepare(folder);
    resultEl.hidden = true;
    say(t('Starting…'), 'busy');
    const env: Record<string, string> = {};
    const display = menu.state().display;
    if (display.screen === 'original') env.W2_MODULES = '0';      // the game as it was: no W2-Plus module is loaded
    // the game's own sentences in the page's language: the game folder's, else the page's (prepare.ts)
    if (language() !== 'en' && await gameLanguage(folder, language(), log)) env.W2_LANG = language();
    canvas.classList.toggle('smooth', display.smooth);
    for (const e of q.getAll('env')) { const i = e.indexOf('='); if (i > 0) env[e.slice(0, i)] = e.slice(i + 1); }
    stage.hidden = false; start.hidden = true;
    const g = game = await startGame({
      module, canvas, audio, env, log, network,
      tracks: tracksOf(folder.files.map(f => f.p)), musicVolume: menu.state().music / 100,
      onSize: (w, h) => { canvas.style.setProperty('--game-aspect', String(w / h)); log(`[page] the picture is ${w}x${h}`); },
    });
    (window as any).__game = g;
    track('game-start', { mode: network ? 'online' : 'local' });
    say(t('Running.'), 'busy');
    let settle!: () => void;
    settled = new Promise(r => { settle = r; });
    void g.exited.then(code => {
      game = null; (window as any).__game = null;
      stage.hidden = true; start.hidden = false; bar.hidden = true;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      say(code === 0 ? t('The game ended.') : code === -1 ? t('The game was stopped.') : t('The game ended with code {0}.', code), code > 0 ? 'bad' : 'idle');
      void (code === 0 ? roundOver() : Promise.resolve(setSession(null))).catch(e => { log(`[page] ${e}`); setSession(null); })
        .finally(() => { busy = false; refresh(); afterGame(); if (!playBtn.disabled) playBtn.focus(); flush(); settle(); });
    });
  } catch (e) {
    log(`[page] ${e}`);
    game = null; stage.hidden = true; start.hidden = false;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    void audio.close().catch(() => {});
    if (session && session.round === 1 && !session.wins.some(w => w)) setSession(null);   // a match that never began
    say(String(e instanceof Error ? e.message : e), 'bad');
    busy = false; refresh(); afterGame();
  }
}
/** a game is over, or never started: what the room is owed.  The host's match being over, the room is open to
 *  newcomers again; a guest whose host has ended the match meanwhile is out of it now. */
function afterGame() {
  if (online?.isHost() && !session) online.idle();
  if (idleAsked) roomIdle();
  if (online?.inRoom() && !online.isHost() && session) say(t('The host starts the next round.'));
}
playBtn.addEventListener('click', () => void play());
endBtn.addEventListener('click', () => { if (!game && !busy) { setSession(null); resultEl.hidden = true; online?.idle(); ready(); } });

// ---- online play: the list of rooms, a room (online.ts)
online = mountOnline($('online'), {
  menu, log,
  onStart: s => void roomRound(s),
  onIdle: roomIdle,
  onChange: () => { refresh(); if (!game && !busy) ready(); },
  terrainName,
  preview: level => { const f = level || (folder ? findFile(folder.m, 'data/land.dat') : null); if (f) terrain.preview(f, terrainName(level)); },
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
$('full').addEventListener('click', () => {
  if (document.fullscreenElement) void document.exitFullscreen(); else void stage.requestFullscreen().catch(e => log(`[page] full screen: ${e}`));
  canvas.focus();
});
$('quit').addEventListener('click', () => { bar.hidden = true; say(t('Closing the game…'), 'busy'); void game?.quit(); });

ready();
void gameFolder().catch(e => { log(`[page] ${e}`); say(String(e instanceof Error ? e.message : e), 'bad'); });
mountLandscape($<HTMLCanvasElement>('land'));
mountStars($('stars'));
log(`[page] loaded: ${navigator.userAgent}`);
(window as any).__shell = { play, log, lines, menu, online, movies, go, view: viewNow,
  state: () => ({ running: !!game, status: status.textContent, session, result: resultEl.hidden ? null : `${$('result-title').textContent}: ${$('result-text').textContent} ${$('result-score').textContent}` }) };
