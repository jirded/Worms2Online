// What the visit statistics (track.ts) are told of a game: kinds and numbers, never a name somebody wrote.
// A pure module: web-w2/test/trackdata.test.mjs.
import type { MenuState } from './menu';
import type { Team } from './gamedat';
import type { RoundStats } from './stats';
import type { Outcome } from './session';
import type { Mode } from './playing';
import type { TrackData } from './track';
import { LAND_PREFIX, ROOM_LAND } from './lands';

export const yn = (on: unknown) => on ? 'yes' : 'no';
const tenth = (n: number) => Math.round(n * 10) / 10;

/** a file of the game folder without its ending; in a room it comes from the host's page, so anything that is not
 *  such a path is only "other" */
function fileOfGame(path: unknown, ending: RegExp): string {
  if (path === '') return 'default';
  if (typeof path !== 'string' || path.length > 80 || !path.includes('/') || !ending.test(path)) return 'other';
  return path.replace(ending, '');
}
/** the terrain: the game's own by its file, one's own or a room's only as such (its name is the player's) */
export function landKind(level: unknown): string {
  if (typeof level === 'string' && (level.startsWith(LAND_PREFIX) || level.startsWith(ROOM_LAND))) return 'own';
  return fileOfGame(level, /\.dat$/i).replace(/^(data\/)?levels\//i, '');
}
/** a rules or weapons file */
export const fileKind = (path: unknown) => fileOfGame(path, /\.(opt|wep)$/i).replace(/^.*\//, '');

export interface StartInfo {
  mode: Mode; round: number; players: number; host: boolean; loadSeconds: number; lang: string;
  /** played by touch, and the picture's size on an open terrain ('1040x480', or 'original': the game's own) */
  touch: boolean; size: string;
}
export function startData(st: MenuState, i: StartInfo): TrackData {
  const m = st.match, cpus = m.teams.filter(t => t.control !== 'human'), d = st.display;
  return {
    mode: i.mode, round: i.round,
    ...(i.mode === 'online' ? { players: i.players, host: yn(i.host) } : {}),
    humans: m.teams.length - cpus.length, cpus: cpus.length,
    ...(cpus.length ? { cpuLevels: [...new Set(cpus.map(t => t.control))].sort().join('+') } : {}),
    teams: m.teams.length, worms: m.wormsPerTeam, energy: m.energy, turnTime: m.turnTime, roundTime: m.roundTime, roundsToWin: m.roundsToWin,
    terrain: landKind(st.level), rules: fileKind(st.rules), weapons: fileKind(st.weapons), music: yn(st.music),
    picture: d.screen, fullscreen: yn(d.fullscreen), smooth: yn(d.smooth), blood: yn(d.blood), fastCpu: yn(d.fastCpu),
    touch: yn(i.touch), size: i.size, loadSeconds: tenth(i.loadSeconds), lang: i.lang,
  };
}

export interface EndInfo {
  mode: Mode;
  /** the game's exit code, -1 when it was stopped */
  code: number;
  /** what the round came to (session.ts), null when it was not counted */
  kind: Outcome['kind'] | null;
  stats: RoundStats | null;
  /** the match's teams, and this page's number in the room */
  teams: Team[]; me: number; host: boolean;
  /** how long the game ran, and its frame rate now and then */
  seconds: number; fps: number[];
}
export function endData(e: EndInfo): TrackData {
  const out: TrackData = { mode: e.mode, outcome: e.code > 0 ? 'crash' : e.code < 0 ? 'stopped' : e.kind ?? 'unknown', seconds: Math.round(e.seconds) };
  if (e.code > 0) out.code = e.code;
  if (e.mode === 'online') out.host = yn(e.host);
  if (e.fps.length) { out.fps = Math.round(e.fps.reduce((a, b) => a + b, 0) / e.fps.length); out.fpsMin = Math.round(Math.min(...e.fps)); }
  const r = e.code === 0 ? e.stats : null;
  if (!r) return out;
  out.roundSeconds = r.seconds;
  out.kills = r.teams.reduce((s, t) => s + t.kills, 0);
  out.damage = r.teams.reduce((s, t) => s + t.damageDone, 0);
  if (e.kind === 'draw') out.winner = 'nobody';
  const won = r.winner === null ? undefined : e.teams[r.winner];
  if (won) {
    out.winner = won.control === 'human' ? 'human' : 'computer';
    if (e.mode === 'online') out.won = yn(won.player === e.me);
  }
  return out;
}
