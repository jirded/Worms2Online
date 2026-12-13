// The page's shell: the start page with the match menu and Play, and one game at a time on the stage.
//
// URL options (development):
//   ?env=NAME=value   a runtime variable for the game (repeatable), e.g. COMTRACE=1, NFSU2_KEY_LOG=1
//   ?wasm=/other.wasm another module
// While a game runs: Home opens the page's bar (full screen, frame rate, quit).
// Every log line also goes to the server (POST /log), which appends it to out/web-w2-browser.log.
import { startGame, type RunningGame } from './game';
import { mountMenu, LAST_TERRAIN } from './menu';
import { mountLandscape, mountStars } from './landscape';
import { renderRoster } from './roster';
import { mountTerrain } from './terrain';
import { mountSchemeInfo } from './schemeinfo';
import { toStock } from './gamedat';
import { dataUrl, fetchManifest, fileOf, findFile, hasTemplate, levelsOf, prepareMatch, readRound, rulesTimes, schemesOf, voiceFilesOf, voicesOf, type Manifest } from './prepare';
import { afterRound, newSession, score, type Session } from './session';
import type { RoundStats } from './stats';
import { tracksOf } from './music';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search);
const pageId = Math.random().toString(36).slice(2, 6);

// ---- log: kept in the page (the log dialog) and sent to the server in batches
const lines: string[] = [];
let pending: string[] = [], flushTimer = 0;
function log(s: string) {
  const line = `${(performance.now() / 1000).toFixed(3)} ${s}`;
  lines.push(line); if (lines.length > 5000) lines.splice(0, 1000);
  pending.push(`${pageId} ${line}`);
  if (!flushTimer) flushTimer = window.setTimeout(flush, 500);
}
function flush() {
  flushTimer = 0;
  if (!pending.length) return;
  const body = pending.join('\n'); pending = [];
  void fetch('/log', { method: 'POST', body, keepalive: true }).catch(() => { /* no server log: the page's is enough */ });
}
window.addEventListener('error', e => log(`[page] error: ${e.message} (${e.filename}:${e.lineno})`));
window.addEventListener('unhandledrejection', e => log(`[page] unhandled: ${e.reason}`));

// ---- start page
const playBtn = $<HTMLButtonElement>('play'), status = $('status'), stage = $('stage'), start = $('start');
const canvas = $<HTMLCanvasElement>('screen'), bar = $('bar'), fpsEl = $('fps');
function say(text: string, kind: 'idle' | 'busy' | 'bad' = 'idle') { status.textContent = text; status.dataset.kind = kind; }

function problem(): string | null {
  if (!window.isSecureContext) return 'This page needs a secure address (https or localhost).';
  if (!(window as any).crossOriginIsolated || typeof SharedArrayBuffer === 'undefined')
    return 'This page is not cross-origin isolated, so the game cannot share memory between its threads. Open it from the project\'s server.';
  if (!navigator.storage?.getDirectory) return 'This browser has no private file storage (OPFS), which the saves need.';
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
  $('result-score').textContent = session ? `${score(session)}${session.roundsToWin > 1 ? `  (first to ${session.roundsToWin})` : ''}` : '';
  const rows = $('result-rows');
  rows.replaceChildren();
  if (r && session) r.teams.forEach((t, i) => {
    const tr = document.createElement('tr');
    for (const v of [session!.names[i] || `Team ${i + 1}`, `${t.alive} of ${t.worms.length}`, String(t.kills), String(t.damageDone)]) {
      const td = document.createElement('td'); td.textContent = v; tr.append(td);
    }
    rows.append(tr);
  });
  $('result-table').hidden = !rows.childElementCount;
}
function setSession(s: Session | null) {
  session = s;
  menu.lock(!!s);
  playBtn.textContent = s ? `Play round ${s.round}` : 'Play';
  endBtn.hidden = !s;
}
/** a round has ended with the game's own exit: count it and say what comes next */
async function roundOver() {
  if (!session) return;
  const r = await readRound(log), round = session.round, o = afterRound(session, r);
  log(`[page] round ${round}: ${o.text} ${score(session)}`);
  if (o.kind === 'round' || o.kind === 'draw') { showResult(`round ${round}`, o.text, r); setSession(session); say('Ready for the next round.'); }
  else { showResult(o.kind === 'match' ? 'match over' : `round ${round}`, o.text, r); setSession(null); say(o.kind === 'match' ? 'The match is over.' : 'The match was ended.'); }
}

// ---- the match menu; the game folder's list (for the terrains and the template of game.dat) comes from the server
const roster = $('roster');
const menu = mountMenu($('match'), () => { renderRoster(roster, menu.state()); showTerrain(); schemeInfo.show(menu.state().rules, menu.state().weapons); if (!game && !playBtn.disabled) ready(); });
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
function showTerrain() {
  if (!folder) return;
  const level = menu.state().level, known = folder.levels.find(l => l.path === level);
  terrain.show(known ? known.path : findFile(folder.m, 'data/land.dat'), known ? `${known.group}: ${known.name}` : LAST_TERRAIN);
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
    menu.setVoices(voicesOf(m), hearVoices(voiceFilesOf(m)));
    const s = schemesOf(m);
    menu.setSchemes(s.rules, s.weapons, hasTemplate(m), rulesTimes);
    schemeInfo.setLists({ rules: s.rules, weapons: s.weapons, hasLast: hasTemplate(m) });
    schemeInfo.show(menu.state().rules, menu.state().weapons);
    if (!game && !playBtn.disabled) ready();
    return m;
  }, e => { manifest = null; throw e; });
}
/** the line under Play while nothing runs: what stops a match, or Ready */
function ready() {
  const why = problem() ?? menu.problem();
  if (why) say(why, 'bad'); else say('Ready.');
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

async function play() {
  if (game) return;
  const why = problem() ?? menu.problem();
  if (why) { say(why, 'bad'); return; }
  playBtn.disabled = true;
  // inside the click: the sound may start
  const audio = new AudioContext({ latencyHint: 'interactive' });
  try {
    // inside the click too: the page may go full screen.  First of all, because the picture's size is taken
    // from the viewport (prepareMatch), which is then the screen.
    if (menu.state().display.fullscreen && !document.fullscreenElement) await enterFullscreen();
    if (!module) {
      say('Downloading the game module…', 'busy');
      const url = q.get('wasm') ?? '/game.wasm';
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}. Build it with tools/w2_web_build.sh.`);
      module = await WebAssembly.compileStreaming(res);
    }
    say('Setting up the match…', 'busy');
    const folder = await gameFolder();
    if (!session) setSession(newSession(menu.state().match));
    resultEl.hidden = true;
    await prepareMatch(folder, menu.state(), log, session!.wins);
    say('Starting…', 'busy');
    const env: Record<string, string> = {};
    const display = menu.state().display;
    if (display.screen === 'original') env.W2_MODULES = '0';      // the game as it was: no W2-Plus module is loaded
    canvas.classList.toggle('smooth', display.smooth);
    for (const e of q.getAll('env')) { const i = e.indexOf('='); if (i > 0) env[e.slice(0, i)] = e.slice(i + 1); }
    stage.hidden = false; start.hidden = true;
    const g = game = await startGame({
      module, canvas, audio, env, log,
      tracks: tracksOf(folder.files.map(f => f.p)), musicVolume: menu.state().music / 100,
      onSize: (w, h) => { canvas.style.setProperty('--game-aspect', String(w / h)); log(`[page] the picture is ${w}x${h}`); },
    });
    (window as any).__game = g;
    say('Running.', 'busy');
    void g.exited.then(code => {
      game = null; (window as any).__game = null;
      stage.hidden = true; start.hidden = false; bar.hidden = true;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      say(code === 0 ? 'The game ended.' : code === -1 ? 'The game was stopped.' : `The game ended with code ${code}. See the log.`, code > 0 ? 'bad' : 'idle');
      void (code === 0 ? roundOver() : Promise.resolve(setSession(null))).catch(e => { log(`[page] ${e}`); setSession(null); })
        .finally(() => { playBtn.disabled = false; playBtn.focus(); flush(); });
    });
  } catch (e) {
    log(`[page] ${e}`);
    game = null; stage.hidden = true; start.hidden = false;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    void audio.close().catch(() => {});
    if (session && session.round === 1 && !session.wins.some(w => w)) setSession(null);   // a match that never began
    say(String(e instanceof Error ? e.message : e), 'bad');
    playBtn.disabled = false;
  }
}
playBtn.addEventListener('click', () => void play());
endBtn.addEventListener('click', () => { if (!game) { setSession(null); resultEl.hidden = true; ready(); } });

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
$('quit').addEventListener('click', () => { bar.hidden = true; say('Closing the game…', 'busy'); void game?.quit(); });

// ---- log dialog
const logDlg = $<HTMLDialogElement>('logdlg'), logText = $<HTMLTextAreaElement>('logtext');
$('show-log').addEventListener('click', () => { logText.value = lines.join('\n'); logDlg.showModal(); logText.scrollTop = logText.scrollHeight; });
$('log-close').addEventListener('click', () => logDlg.close());

ready();
void gameFolder().catch(e => { log(`[page] ${e}`); say(String(e instanceof Error ? e.message : e), 'bad'); });
mountLandscape($<HTMLCanvasElement>('land'));
mountStars($('stars'));
log(`[page] loaded: ${navigator.userAgent}`);
(window as any).__shell = { play, log, lines, menu,
  state: () => ({ running: !!game, status: status.textContent, session, result: resultEl.hidden ? null : `${$('result-title').textContent}: ${$('result-text').textContent} ${$('result-score').textContent}` }) };
