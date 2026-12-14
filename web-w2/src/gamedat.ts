// data\game.dat: what the game is to play (the original front end writes it, here the page's menu does).
// Worked out from worms2.exe: its loader (0x433ca0: "GAME", the size 0xcd4, the version 0x500), the function
// that fills in a default game when the file is refused (0x4348e0) and the replay code (0x4402c0).
// A pure module (no DOM): web-w2/test/gamedat.test.mjs.
//
//   0x000  "GAME", u32 size (0xcd4), u32 version (0x500)
//   0x00c  char[17] the network session's name: "NoPirates:Worms2" always (a joiner looks for a session so named)
//   0x10c  u8   the players of a network game, 0: a game at this computer alone.  Not 0: the loader (0x433de6)
//               makes the game's network object (0x429820), which hosts or joins a DirectPlay session
//   0x10d  the players, 0x42 bytes each (room for 13): char name[17] (what the player's DirectPlay player is
//               called: the others find it BY THIS NAME, so the names must differ), char address[49] (player 0's
//               is the session's address: the host makes it there, the others join it there)
//   0x467  u8   number of teams (2 to 6)
//   0x468  6 teams of 0x108 bytes:
//            +0x00  i8   who plays it: below 0 the computer with that skill (-1 easy, -50 good, -100 hard: the
//                        front end's three computer teams), else the number of the player (0 in a game at this
//                        computer alone; in a network game a team is this machine's when the number is 0xc5c's:
//                        0x445720)
//            +0x01  u8   rounds this team has won so far (the game shows them in its Escape menu, 0x4475c1)
//            +0x02  char name[18]
//            +0x14  48 bytes: the team's ammunition, one byte per slot of the weapon list (scheme.ts); kept
//                   from the template unless a weapons file is chosen
//            +0x44  char speech[34]: a folder of data\Wav\Speech, empty for the voices in that folder itself
//            +0x66  8 worms of 20 bytes: u16 energy, char name[18]
//            +0x106 u8   worms in play
//   0xa98  the scheme: options and every weapon's settings, as bytes and words (kept from the template but for)
//            0xc40  u16  round time, seconds
//            0xc42  u16  turn time, seconds
//            0xc51  u8   rounds a team must win ("First Team to N Wins")
//            0xc52  u8   not 0: worms turn but cannot walk (the "artillery" rule; the walk function 0x41c840)
//          The original front end fills it from a scheme's .opt and .wep files: scheme.ts.
//   0xc58  u32  random seed
//   0xc5c  i8   which of the network players this machine is (0: the host).  The one byte of a network game's
//               file that differs between the machines
//   0xc6e  char land[48]: the terrain file ("data\land.dat")
//   0xc9e  i8   below 0: replay the recording named at 0xc9f (left 0)
//   0xccf  u8   how much of the background is drawn, 0 to 5 (the game's globals +0x9db7 -> +0x8fb8; the drawing
//               code 0x45ab93: from 2 the far hills, from 3 the sky's gradient, 5 everything).  The original
//               front end writes 5; a file with 0 here plays on a black sky.
//   0xcd2  u8   1 in a file the front end wrote (read at 0x443367; what it does is not known; kept)
//
// The W2-Plus patch's game.dat is 4 bytes longer (size 0xcd8) and its modules patch the game in memory to read
// it.  A recompiled game has the original loader, which refuses that file and plays a default match; toStock()
// makes the original layout of it.  The difference is at the end of the option block: W2-Plus has two more
// one-byte options there, and with the alignment of what follows that makes four bytes:
//     the game's:   0xc50 a  0xc51 wins  0xc52 artillery  0xc53 -  0xc54 u16  0xc56 u8  0xc57 -  0xc58 seed ...
//     W2-Plus's:    0xc50 ?  0xc51 a     0xc52 ?|wins     0xc53 wins|?  0xc54 artillery  0xc55 -  0xc56 u16
//                   0xc58 u8  0xc59 - - -  0xc5c seed ...
// Worked out from the front end's writer (0xc54 is 400 or 4000, 0xc48 a multiple of 20, 0xc56 is 0) against a
// file W2-Plus wrote.  Which of 0xc52 and 0xc53 is the wins is not settled; it does not matter here, because
// the page writes that byte itself.  (The first attempt took the four bytes out at 0xc58: every option from
// 0xc50 on was then read from the wrong byte, "artillery" was 5, and the worms would turn but not walk.)

import { tx } from './i18n';

export const SIZE = 0xcd4, SIZE_W2PLUS = 0xcd8, VERSION = 0x500;
export const MAX_TEAMS = 6, WORMS = 8, NAME_MAX = 17;
/** the most worms a match has in all (the original front end's limit, as remembered: not checked in the game) */
export const MAX_WORMS_IN_ALL = 18;
const OFF_NET_COUNT = 0x10c, OFF_NET_PLAYERS = 0x10d, NET_PLAYER_SIZE = 0x42, NET_PLAYER_ROOM = 13, NET_ADDRESS = 0x11, NET_ADDRESS_SIZE = 0x31;
const OFF_TEAM_COUNT = 0x467, OFF_TEAMS = 0x468, TEAM_SIZE = 0x108;
const T_CONTROL = 0x00, T_WINS = 0x01, T_NAME = 0x02, T_AMMO = 0x14, T_SPEECH = 0x44, T_WORMS = 0x66, T_WORM_COUNT = 0x106;
const WORM_SIZE = 20, SPEECH_MAX = 33;
const OFF_DETAIL = 0xccf;
export const DETAIL_MAX = 5;
const OFF_ROUND_TIME = 0xc40, OFF_TURN_TIME = 0xc42, OFF_WINS = 0xc51, OFF_SEED = 0xc58, OFF_ME = 0xc5c, OFF_LAND = 0xc6e, LAND_MAX = 47, OFF_REPLAY = 0xc9e;

export type Control = 'human' | 'easy' | 'good' | 'hard';
const SKILL: Record<Exclude<Control, 'human'>, number> = { easy: -1, good: -50, hard: -100 };

/** the most players a network game has here (the file has room for 13; a match has at most 6 teams) */
export const MAX_NET_PLAYERS = 6;
/** a network game: its players (the first is the host) and which of them this machine is */
export interface Net {
  players: { name: string; /** player 0's: where the session is (here: the relay's room) */ address?: string }[];
  me: number;
}

export interface Team {
  name: string; control: Control; worms: string[];
  /** in a network game: which of its players plays this team (a person's team; left out: the host) */
  player?: number;
  /** the team's voices: a folder of data\Wav\Speech (the original's "sound bank"); '' or not there: the voices
   *  in that folder itself, which the original front end calls the default */
  speech?: string;
}
export interface Match {
  teams: Team[];
  /** worms each team plays with, 1 to 8 */
  wormsPerTeam: number;
  /** each worm's energy */
  energy: number;
  /** seconds */
  turnTime: number;
  /** seconds; 0: no round clock */
  roundTime: number;
  /** rounds a team must win to win the match, 1 to 9 */
  roundsToWin: number;
  /** a network game (left out: a game at this computer alone) */
  net?: Net;
}

const u16 = (d: Uint8Array, o: number) => d[o] | d[o + 1] << 8;
const putU16 = (d: Uint8Array, o: number, v: number) => { d[o] = v & 0xff; d[o + 1] = (v >> 8) & 0xff; };
const putU32 = (d: Uint8Array, o: number, v: number) => { putU16(d, o, v & 0xffff); putU16(d, o + 2, v >>> 16); };
const u32 = (d: Uint8Array, o: number) => (u16(d, o) | u16(d, o + 2) << 16) >>> 0;

/** The letters a name can have are the game's font's, one byte each.  The font is the game folder's (the letters'
 *  pictures of Gfx.dir): the game as Team17 made it has western Europe's (code page 1252: a letter's byte is its
 *  Latin-1 code, which is how this module wrote names from the start); a game folder set up for another language
 *  by W2-Plus has that language's letters in the same places (a Czech one: code page 1250, so 0xe8 is "č", not
 *  "è").  setNameCodePage says which the folder has (the page reads the folder's language.txt: main.ts). */
let toByte: Map<string, number> | null = null;            // null: Latin-1
let fromByte: string[] = [];
export function setNameCodePage(cp: number): boolean {
  toByte = null; fromByte = [];
  if (cp === 1252 || !cp) return true;
  try {
    const chars = new TextDecoder(`windows-${cp}`, { fatal: false }).decode(Uint8Array.from({ length: 128 }, (_, i) => 128 + i));
    if (chars.length !== 128) return false;
    const m = new Map<string, number>();
    for (let i = 0; i < 128; i++) {
      const c = chars.codePointAt(i)!;
      fromByte[128 + i] = chars[i];
      if (c >= 0xa0 && c !== 0xfffd) m.set(chars[i], 128 + i);      // not the code page's gaps and controls
    }
    toByte = m;
    return true;
  } catch { fromByte = []; return false; }                // a code page this browser does not know: Latin-1
}
const byteOf = (ch: string): number => {
  const c = ch.codePointAt(0)!;
  if (c >= 0x20 && c < 0x7f) return c;
  if (toByte) return toByte.get(ch) ?? -1;
  return c >= 0xa0 && c <= 0xff ? c : -1;
};
/** a name as the game shows it: the printable characters its font has (above), at most `max` */
export function cleanName(s: string, max = NAME_MAX): string {
  let out = '';
  for (const ch of s.normalize('NFC').trim()) {
    if (byteOf(ch) >= 0) out += ch;
    if (out.length >= max) break;
  }
  return out;
}
/** `said` when the game's font has all its letters (a word of the page's language), else `otherwise` */
export const nameOr = (said: string, otherwise: string) => cleanName(said, said.length) === said ? said : otherwise;
/** a sound bank's folder name as the team record can hold it: one folder, no path ('' when it is not that) */
export function cleanSpeech(s: string | undefined): string {
  if (typeof s !== 'string' || s.length > SPEECH_MAX || /[\\/:*?"<>|]/.test(s) || s === '.' || s === '..') return '';
  return cleanName(s, SPEECH_MAX) === s ? s : '';
}
function getStr(d: Uint8Array, o: number, max: number): string {
  let s = '';
  for (let i = 0; i < max && d[o + i]; i++) s += fromByte[d[o + i]] ?? String.fromCharCode(d[o + i]);
  return s;
}
function putStr(d: Uint8Array, o: number, room: number, s: string) {
  d.fill(0, o, o + room);
  for (let i = 0; i < s.length && i < room - 1; i++) { const b = byteOf(s[i]); d[o + i] = b >= 0 ? b : s.charCodeAt(i) & 0xff; }
}

/** what is wrong with a game.dat, or null */
export function problem(file: Uint8Array): string | null {
  if (file.length < 12 || getStr(file, 0, 4) !== 'GAME') return 'not a game.dat (it does not start with "GAME")';
  const size = u32(file, 4);
  if (u32(file, 8) !== VERSION) return `a game.dat of version 0x${u32(file, 8).toString(16)}, not 0x500`;
  if (size !== SIZE && size !== SIZE_W2PLUS) return `a game.dat of ${size} bytes: neither the game's (${SIZE}) nor W2-Plus's (${SIZE_W2PLUS})`;
  if (file.length < size) return `a game.dat cut short (${file.length} of ${size} bytes)`;
  return null;
}

/** the file as the game's own loader takes it: W2-Plus's four bytes taken out.  Throws on anything else. */
export function toStock(file: Uint8Array): Uint8Array {
  const why = problem(file);
  if (why) throw new Error(why);
  const out = new Uint8Array(SIZE);
  if (u32(file, 4) === SIZE_W2PLUS) {
    out.set(file.subarray(0, 0xc50));                     // the same up to here
    out[0xc50] = file[0xc51];
    out[0xc51] = file[0xc53];                             // the wins (or W2-Plus's second option: see above)
    out.set(file.subarray(0xc54, 0xc5a), 0xc52);          // artillery, the word, the byte
    out.set(file.subarray(0xc5c, SIZE_W2PLUS), 0xc58);    // the seed and everything after
    putU32(out, 4, SIZE);
  } else out.set(file.subarray(0, SIZE));
  return out;
}

/** a game.dat with nothing chosen yet, for a game folder that has none to take as the template: the header and
 *  the bytes the original front end was seen to write whatever the match (a file W2-Plus wrote, made stock): its
 *  mark at 0xc, the nine bytes at 0xc5d and the one at 0xc6d, the two u16 at 0xa9e and 0xaa0 as its constructor
 *  sets them, and each team's ammunition as that file had it (a weapons file overwrites the slots its weapons
 *  have; the others stay: two of them are 0xff, what a worm can always do).  The scheme block is empty:
 *  scheme.ts fills it. */
export function blankGame(): Uint8Array {
  const d = new Uint8Array(SIZE);
  putStr(d, 0, 5, 'GAME'); putU32(d, 4, SIZE); putU32(d, 8, VERSION);
  putStr(d, 0x0c, 17, 'NoPirates:Worms2');
  const team = [0xff, 0x02, 0xff, 0x00, 0xff, 0x05, 0x00, 0x00, 0xff, 0xff, 0xff, 0x00, 0xff, 0xff, 0xff, 0xff, 0x01, 0x02, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
                0x03, 0x05, 0x03, 0x01, 0x03, 0x04, 0x02, 0x02, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00];
  for (let i = 0; i < MAX_TEAMS; i++) d.set(team, OFF_TEAMS + i * TEAM_SIZE + T_AMMO);
  putU16(d, 0xa9e, 200); putU16(d, 0xaa0, 120);
  d.set([3, 4, 5, 6, 7, 8, 9, 10, 11], 0xc5d);
  d[0xc6d] = 9;
  putStr(d, OFF_LAND, LAND_MAX + 1, 'data\\land.dat');
  return d;
}

const teamAt = (i: number) => OFF_TEAMS + i * TEAM_SIZE;
function controlOf(v: number): Control {
  const s = v << 24 >> 24;   // signed
  return s >= 0 ? 'human' : s >= -25 ? 'easy' : s >= -75 ? 'good' : 'hard';
}

/** the match a (stock) game.dat describes */
export function readMatch(stock: Uint8Array): Match {
  const n = Math.max(0, Math.min(MAX_TEAMS, stock[OFF_TEAM_COUNT]));
  const teams: Team[] = [];
  for (let i = 0; i < n; i++) {
    const t = teamAt(i), worms: string[] = [];
    for (let w = 0; w < WORMS; w++) worms.push(getStr(stock, t + T_WORMS + w * WORM_SIZE + 2, NAME_MAX));
    const team: Team = { name: getStr(stock, t + T_NAME, NAME_MAX), control: controlOf(stock[t + T_CONTROL]), worms, speech: getStr(stock, t + T_SPEECH, SPEECH_MAX) };
    if (stock[OFF_NET_COUNT] && team.control === 'human') team.player = stock[t + T_CONTROL];
    teams.push(team);
  }
  const t0 = teamAt(0);
  let net: Net | undefined;
  if (stock[OFF_NET_COUNT]) {
    net = { players: [], me: stock[OFF_ME] << 24 >> 24 };
    for (let i = 0; i < Math.min(NET_PLAYER_ROOM, stock[OFF_NET_COUNT]); i++) {
      const p = OFF_NET_PLAYERS + i * NET_PLAYER_SIZE;
      net.players.push({ name: getStr(stock, p, NAME_MAX), address: getStr(stock, p + NET_ADDRESS, NET_ADDRESS_SIZE - 1) });
    }
  }
  return {
    ...(net ? { net } : {}),
    teams,
    wormsPerTeam: Math.max(1, Math.min(WORMS, stock[t0 + T_WORM_COUNT] || 4)),
    energy: u16(stock, t0 + T_WORMS) || 100,
    turnTime: u16(stock, OFF_TURN_TIME),
    roundTime: u16(stock, OFF_ROUND_TIME),
    roundsToWin: Math.max(1, Math.min(9, stock[OFF_WINS] || 1)),
  };
}

/** what the page's menu allows of a match (the numbers the game was seen to take) */
export function checkMatch(m: Match): string | null {
  if (m.teams.length < 2 || m.teams.length > MAX_TEAMS) return tx('A match has 2 to {0} teams.', MAX_TEAMS);
  if (m.teams.some(t => !cleanName(t.name))) return tx('Every team needs a name.');
  if (!(m.wormsPerTeam >= 1 && m.wormsPerTeam <= WORMS)) return tx('A team plays with 1 to {0} worms.', WORMS);
  if (m.wormsPerTeam * m.teams.length > MAX_WORMS_IN_ALL) return tx('A match has at most {0} worms in all: {1} teams can have {2} each.', MAX_WORMS_IN_ALL, m.teams.length, Math.floor(MAX_WORMS_IN_ALL / m.teams.length));
  if (!(m.energy >= 1 && m.energy <= 500)) return tx('A worm\'s energy is 1 to 500.');
  if (!(m.turnTime >= 5 && m.turnTime <= 600)) return tx('A turn is 5 to 600 seconds.');
  if (!(m.roundTime >= 0 && m.roundTime <= 3600)) return tx('A round is at most 60 minutes.');
  if (!(m.roundsToWin >= 1 && m.roundsToWin <= 9)) return tx('A match is won with 1 to 9 rounds.');
  if (m.net) {
    const names = m.net.players.map(p => cleanName(p.name, NAME_MAX - 1));
    if (names.length < 2 || names.length > MAX_NET_PLAYERS) return tx('A network game has 2 to {0} players.', MAX_NET_PLAYERS);
    if (names.some(n => !n)) return tx('Every player needs a name.');
    if (new Set(names).size !== names.length) return tx('The players need different names (the game tells them apart by name).');
    if (!(Number.isInteger(m.net.me) && m.net.me >= 0 && m.net.me < names.length)) return tx('This machine is none of the players.');
    if (m.net.players.some(p => (p.address ?? '').length >= NET_ADDRESS_SIZE)) return tx('A player\'s address is too long.');
    for (const t of m.teams) {
      const p = t.player ?? 0;
      if (t.control === 'human' && !(Number.isInteger(p) && p >= 0 && p < names.length)) return tx('The team {0} belongs to no player.', t.name);
    }
    for (let i = 0; i < names.length; i++)
      if (!m.teams.some(t => t.control === 'human' && (t.player ?? 0) === i)) return tx('The player {0} has no team.', names[i]);
  }
  return null;
}

/** a network game's file for another of its machines: the same but for which player the machine is */
export function withMe(stock: Uint8Array, me: number): Uint8Array {
  if (stock.length !== SIZE || problem(stock)) throw new Error('not a stock game.dat');
  if (!(Number.isInteger(me) && me >= 0 && me < stock[OFF_NET_COUNT])) throw new Error('this machine is none of the game\'s players');
  const d = stock.slice();
  d[OFF_ME] = me;
  return d;
}

/** a game.dat for one round of the match: the template (a stock file: its scheme and everything not understood
 *  is kept) with the teams, the rounds each has won so far, the times, a seed and the terrain's path written in.
 *  Throws if the match is not allowed. */
export function writeMatch(template: Uint8Array, m: Match, seed: number, land = 'data\\land.dat', wins: number[] = [], detail?: number): Uint8Array {
  if (template.length !== SIZE || problem(template)) throw new Error('the template is not a stock game.dat');
  const why = checkMatch(m);
  if (why) throw new Error(why);
  if (land.length > LAND_MAX) throw new Error('the terrain file\'s path is too long');
  const d = template.slice();
  const ammo = template.slice(teamAt(0) + T_AMMO, teamAt(0) + T_SPEECH);   // the scheme's: the same for every team
  d.fill(0, OFF_NET_COUNT, OFF_NET_PLAYERS + NET_PLAYER_ROOM * NET_PLAYER_SIZE);
  if (m.net) {
    d[OFF_NET_COUNT] = m.net.players.length;
    m.net.players.forEach((p, i) => {
      const o = OFF_NET_PLAYERS + i * NET_PLAYER_SIZE;
      putStr(d, o, NET_ADDRESS, cleanName(p.name, NAME_MAX - 1));
      putStr(d, o + NET_ADDRESS, NET_ADDRESS_SIZE, p.address ?? '');
    });
  }
  d[OFF_TEAM_COUNT] = m.teams.length;
  for (let i = 0; i < MAX_TEAMS; i++) {
    const t = teamAt(i), team = m.teams[i];
    d.fill(0, t, t + TEAM_SIZE);
    d.set(ammo, t + T_AMMO);
    for (let w = 0; w < WORMS; w++) putU16(d, t + T_WORMS + w * WORM_SIZE, m.energy);
    d[t + T_WORM_COUNT] = m.wormsPerTeam;
    if (!team) continue;
    d[t + T_CONTROL] = team.control === 'human' ? (m.net ? team.player ?? 0 : 0) : SKILL[team.control] & 0xff;
    d[t + T_WINS] = Math.max(0, Math.min(255, wins[i] ?? 0));
    putStr(d, t + T_NAME, NAME_MAX + 1, cleanName(team.name));
    putStr(d, t + T_SPEECH, SPEECH_MAX + 1, cleanSpeech(team.speech));
    for (let w = 0; w < WORMS; w++)
      putStr(d, t + T_WORMS + w * WORM_SIZE + 2, NAME_MAX + 1, cleanName(team.worms[w] ?? '') || nameOr(tx('Worm {0}', w + 1), `Worm ${w + 1}`));
  }
  putU16(d, OFF_ROUND_TIME, m.roundTime);
  putU16(d, OFF_TURN_TIME, m.turnTime);
  d[OFF_WINS] = m.roundsToWin;
  putU32(d, OFF_SEED, seed >>> 0);
  d[OFF_ME] = m.net ? m.net.me : 0;
  putStr(d, OFF_LAND, LAND_MAX + 1, land);
  d[OFF_REPLAY] = 0;
  if (detail !== undefined) d[OFF_DETAIL] = Math.max(0, Math.min(DETAIL_MAX, detail | 0));
  return d;
}
