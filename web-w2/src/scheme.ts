// A scheme: the rules (Options/<name>.opt) and the weapons (Weapons/<name>.wep) of the game folder, and how they
// become the scheme block of game.dat (0xa98..0xc57).  The original front end does this when it starts a match;
// the table below is its writer (frontend.exe 0x42882f) read out mechanically by dev/fewriter.py: 394 stores.
// A pure module: web-w2/test/scheme.test.mjs.
//
//   .opt  "OPTFILE", then 31 u32 fields (32 in W2-Plus's)
//   .wep  16 bytes, "WEPFILE\0", then 38 weapons of 0x8c bytes: 35 u32 each (0xe0e0e0e0 where a weapon has no
//         such setting)
//
// The table: `<file offset, hex>[w]=<source>`, `w` for a 16-bit field (else one byte, the value's low byte).
// Sources: W<weapon>.<n> = the weapon's u32 number n + 1 (number 0 is not used by the writer); O<n> = option
// field n; O<n>*<k> = that times k; Z<n> = 1 when option n is 0, else 0; Q<n> = 400 when option n is not 0,
// else 4000; a plain number = that constant.
// What is known of the fields: O0 round time in minutes (-> 0xc40, seconds), O1 turn time in seconds (-> 0xc42),
// O29 "artillery" (worms cannot walk, -> 0xc52), O28 the worms' energy (the front end puts it into the teams,
// not here).  A weapon's first bytes are its ammunition and delay; the rest differs by weapon.
// THE AMMUNITION is not in the scheme block: every team carries its own, 48 bytes at +0x14 of its record, one
// per slot of the game's weapon list (1 to 48; 0xff = without end).  The front end fills them from each weapon's
// u32 number 0 (10 there means without end) through the table SLOT below (its 0x517f68; the code at 0x428948).
// The slots no weapon of the file has (35, 36, 39, 40, 43 to 48: among them the two a worm always has, "skip
// go" and "surrender" presumably, 0xff in the file seen) are left as they are.
// Not set by this writer and left as they are: 0xa9e and 0xaa0 (two u16 the front end starts at 200 and 120;
// a file W2-Plus wrote for a 1920x1080 screen had 420 and 180), 0xc51 (rounds to win).

import { tx } from './i18n';

export const OPT_FIELDS = 31, WEAPONS = 38, WEP_HEADER = 0x18, WEP_RECORD = 0x8c, WEP_SIZE = WEP_HEADER + WEAPONS * WEP_RECORD;

/** the slot of the game's weapon list each weapon of a .wep file fills */
export const SLOT = [1, 2, 5, 6, 7, 34, 8, 37, 9, 10, 11, 12, 13, 14, 15, 17, 18, 38, 21, 22, 23, 24, 27, 26, 28, 16, 32, 29, 30, 31, 19, 41, 42, 3, 25, 4, 20, 33];
const OFF_TEAMS = 0x468, TEAM_SIZE = 0x108, TEAMS = 6, T_AMMO = 0x13;

const TABLE = [
  'a9a=O7 a9b=100 a9c=96 aa2=Z20 aa4=W0.0 aa5=W0.6 aa6=W0.4 aa7=W0.2 aa8=W0.1 aa9=W0.7 aaa=W0.8 aab=W0.9 aac=W0.12',
  'aae=W1.0 aaf=W1.6 ab0=W1.4 ab1=0 ab2=W1.1 ab3=W1.7 ab4=W1.8 ab5=W1.9 ab6w=W1.10 ab8w=W1.11 aba=W33.0 abb=W33.6',
  'abc=W33.4 abd=W33.2 abe=W33.1 abf=W33.7 ac0=W33.8 ac1=W33.9 ac2=W33.12 ac4=W33.14 ac6w=W33.15 ac8=W33.16 ac9=W33.17',
  'aca=W35.0 acb=W35.6 acc=W35.4 acd=0 ace=W35.1 acf=W35.7 ad0=W35.8 ad1=W35.9 ad2w=W35.10 ad4w=W35.11 ad6=W2.0 ad7=W2.6',
  'ad8=W2.4 ad9=W2.2 ada=W2.1 adb=W2.7 adc=W2.8 add=W2.9 ade=W2.18 adf=W2.12 ae0=W3.0 ae1=W3.6 ae2=W3.4 ae3=W3.2 ae4=W3.1',
  'ae5=W3.7 ae6=W3.8 ae7=W3.9 ae8=W3.18 ae9=W3.12 aea=W3.14 aecw=W3.15 aee=W3.16 aef=W3.17 af0=W4.0 af1=W4.6 af2=W4.4',
  'af3=W4.2 af4=W4.1 af5=W4.7 af6=W4.8 af7=W4.9 af8=W4.18 af9=W4.12 afa=W4.14 afcw=W4.15 afe=W4.16 aff=W4.17 b00=W6.0',
  'b01=W6.6 b02=W6.4 b03=0 b04=W6.1 b05=W6.7 b06=W6.8 b07=W6.9 b08=W6.18 b0aw=W6.10 b0cw=W6.11 b0e=W6.14 b10w=W6.15',
  'b12=W6.16 b13=W6.17 b14=W8.0 b15=W8.6 b16=W8.4 b17=W8.2 b18=W8.1 b19=W8.7 b1a=W8.8 b1b=W8.9 b1c=W8.5 b1d=W8.33',
  'b1e=W9.0 b1f=W9.6 b20=W9.4 b21=W9.2 b22=W9.1 b23=W9.7 b24=W9.8 b25=W9.9 b26=W9.5 b27=W9.33 b28=W10.0 b29=W10.6',
  'b2a=W10.4 b2b=W10.2 b2c=W10.1 b2d=W10.7 b2e=W10.8 b2f=W10.9 b30=W10.5 b31=W10.33 b32=W11.0 b33=W11.6 b34=W11.4',
  'b35=W11.2 b36=W11.1 b37=W11.7 b38=W11.8 b39=W11.9 b3a=W11.5 b3b=W11.33 b3c=W12.0 b3d=W12.6 b3e=W12.4 b3f=W12.2',
  'b40=W12.1 b41=W12.22 b42=W12.23 b43=W12.24 b44=W12.25 b46=W13.0 b47=W13.6 b48=W13.4 b49=W13.2 b4a=W13.1 b4b=W13.27',
  'b4c=W13.28 b4d=W13.26 b4ew=W13.29 b50=W14.0 b51=W14.6 b52=W14.4 b53=W14.2 b54=W14.1 b55=W14.22 b56=W14.23 b57=W14.24',
  'b58w=W14.30 b5a=W14.7 b5c=W25.0 b5d=W25.6 b5e=W25.4 b5f=W25.2 b60=W25.1 b61=W25.22 b62=W25.23 b63=W25.24 b64=W15.0',
  'b65=W15.6 b66=W15.4 b67=W15.2 b68=W15.1 b69=W15.7 b6a=W15.8 b6b=W15.9 b6c=W15.18 b6d=W16.0 b6e=W16.6 b6f=W16.4',
  'b70=W16.2 b71=W16.1 b72=W16.7 b73=W16.8 b74=W16.9 b75=5 b76=W30.0 b77=W30.6 b78=W30.4 b79=W30.2 b7a=W30.1 b7b=W30.7',
  'b7c=W30.8 b7d=W30.9 b7e=W30.18 b7f=W36.0 b80=W36.6 b81=W36.4 b82=W36.2 b83=W36.1 b84=W36.7 b85=W36.8 b86=W36.9',
  'b87=W36.18 b88=W18.0 b89=W18.6 b8a=W18.4 b8b=0 b8c=W18.1 b8d=W18.32 b8e=W18.8 b8f=W18.9 b90=W18.31 b92=W19.0 b93=W19.6',
  'b94=W19.4 b95=0 b96=W19.1 b97=W19.32 b98=W19.8 b99=W19.9 b9a=W19.31 b9cw=W19.10 b9ew=W19.11 ba0=W20.0 ba1=W20.6',
  'ba2=W20.4 ba3=0 ba4=W20.1 ba5=W20.32 ba6=W20.8 ba7=W20.9 ba8=W20.31 ba9=W20.19 baa=W20.21 bab=W20.20 bac=W21.0',
  'bad=W21.6 bae=W21.4 baf=0 bb0=W21.1 bb1=W21.32 bb2=W21.8 bb3=W21.9 bb4=W21.31 bb6=W34.0 bb7=W34.6 bb8=W34.4 bb9=W34.2',
  'bba=W34.1 bbb=W34.22 bbc=W34.23 bbd=W34.24 bbew=W34.30 bc0=W23.0 bc1=W23.6 bc2=W23.4 bc3=W23.2 bc4=W23.1 bc5=W23.22',
  'bc6=W23.23 bc7=W23.24 bc8w=W23.30 bca=W22.0 bcb=W22.6 bcc=W22.4 bcd=0 bce=W22.1 bcf=W24.0 bd0=W24.6 bd1=W24.4',
  'bd2=W24.2 bd3=W24.1 bd4=W24.22 bd5=W24.24 bd6=W27.0 bd7=W27.6 bd8=W27.4 bd9=W27.2 bda=W27.1 bdb=W28.0 bdc=W28.6',
  'bdd=W28.4 bde=W28.2 bdf=W28.1 be0=W29.0 be1=W29.6 be2=W29.4 be3=W29.2 be4=W29.1 be5=W29.12 be6=W26.0 be7=W26.6',
  'be8=W26.4 be9=0 bea=W26.1 bec=W37.0 bed=W37.6 bee=W37.4 bef=W37.2 bf0=W37.1 bf1=W37.7 bf2=W37.8 bf3=W37.9 bf4=W37.12',
  'bf6=W37.14 bf8w=W37.15 bfa=W37.16 bfb=W37.17 bfc=W5.0 bfd=W5.6 bfe=W5.4 bff=W5.2 c00=W5.1 c01=W5.7 c02=W5.8 c03=W5.9',
  'c04=W5.18 c05=W5.12 c06=W7.0 c07=W7.6 c08=W7.4 c09=W7.2 c0a=W7.1 c0b=W7.7 c0c=W7.8 c0d=W7.9 c0e=W7.19 c0f=W7.21',
  'c10=W7.20 c12=W17.0 c13=W17.6 c14=W17.4 c15=W17.2 c16=W17.1 c17=W17.7 c18=W17.8 c19=W17.9 c1a=W17.18 c1c=W17.14',
  'c1ew=W17.15 c20=W17.16 c21=W17.17 c22=W31.0 c23=W31.6 c24=W31.4 c25=W31.2 c26=W31.1 c27=W31.7 c28=W31.8 c29=W31.9',
  'c2a=W32.0 c2b=W32.6 c2c=W32.4 c2d=W32.2 c2e=W32.1 c2f=W32.7 c30=W32.8 c31=W32.9 c32=W32.18 c34=O19 c35=O12 c36=O13',
  'c37=O14 c38=O6 c39=O11 c3aw=O10 c3c=O9 c3d=O2 c3e=O3 c40w=O0*60 c42w=O1 c44=O5 c45=O4 c46=O31 c47=O23 c48=O26*20',
  'c49=O25 c4a=O24 c4b=O27 c4c=O15 c4d=O16 c4e=O30 c4f=O17 c50=O21 c52=O29 c54w=Q18',
].join(' ');

interface Store { off: number; word: boolean; kind: 'W' | 'O' | 'Z' | 'Q' | 'C'; a: number; b: number }
const STORES: Store[] = TABLE.split(' ').map(t => {
  const m = /^([0-9a-f]+)(w?)=(?:W(\d+)\.(\d+)|O(\d+)(?:\*(\d+))?|Z(\d+)|Q(\d+)|(\d+))$/.exec(t);
  if (!m) throw new Error(`scheme table: ${t}`);
  const off = parseInt(m[1], 16), word = !!m[2];
  if (m[3] !== undefined) return { off, word, kind: 'W', a: +m[3], b: +m[4] };
  if (m[5] !== undefined) return { off, word, kind: 'O', a: +m[5], b: m[6] ? +m[6] : 1 };
  if (m[7] !== undefined) return { off, word, kind: 'Z', a: +m[7], b: 0 };
  if (m[8] !== undefined) return { off, word, kind: 'Q', a: +m[8], b: 0 };
  return { off, word, kind: 'C', a: +m[9], b: 0 };
});
/** how many of the table's stores are the weapons', the rules', constants */
export const TABLE_SIZE = { weapons: STORES.filter(s => s.kind === 'W').length, rules: STORES.filter(s => 'OZQ'.includes(s.kind)).length, constants: STORES.filter(s => s.kind === 'C').length };

const u32 = (d: Uint8Array, o: number) => (d[o] | d[o + 1] << 8 | d[o + 2] << 16 | d[o + 3] << 24) >>> 0;
const ascii = (d: Uint8Array, o: number, n: number) => String.fromCharCode(...d.subarray(o, o + n));

/** a rules file's fields (31, or W2-Plus's 32).  Throws when it is not one. */
export function parseOpt(file: Uint8Array): number[] {
  if (file.length < 7 + 4 * OPT_FIELDS || ascii(file, 0, 7) !== 'OPTFILE') throw new Error('not a rules file (.opt)');
  const out: number[] = [];
  for (let o = 7; o + 4 <= file.length && out.length < 64; o += 4) out.push(u32(file, o));
  return out;
}
/** checks a weapons file.  Throws when it is not one. */
export function parseWep(file: Uint8Array): Uint8Array {
  if (file.length < WEP_SIZE || ascii(file, 0x10, 7) !== 'WEPFILE') throw new Error('not a weapons file (.wep)');
  return file;
}

/** the rules' round time (seconds), turn time (seconds) and worm energy, which the menu shows and may change */
export const timesOf = (opt: number[]) => ({ roundTime: opt[0] * 60, turnTime: opt[1], energy: opt[28] ?? 0 });

/** the ammunition a weapons file gives a team, by slot: 0 none, 0xff without end; null for a slot no weapon has */
export function ammoOf(wep: Uint8Array): (number | null)[] {
  const out: (number | null)[] = new Array(49).fill(null);
  for (let w = 0; w < WEAPONS; w++) { const v = u32(wep, WEP_HEADER + w * WEP_RECORD); out[SLOT[w]] = v === 10 ? 0xff : v & 0xff; }
  return out;
}

/** writes a scheme into a (stock) game.dat, in place: the rules' part of the table when `opt` is given; the
 *  weapons' part and every team's ammunition when `wep` is; the constants when both are */
export function applyScheme(game: Uint8Array, opt: number[] | null, wep: Uint8Array | null): void {
  if (wep) {
    const ammo = ammoOf(wep);
    for (let t = 0; t < TEAMS; t++) ammo.forEach((a, slot) => { if (a !== null) game[OFF_TEAMS + t * TEAM_SIZE + T_AMMO + slot] = a; });
  }
  for (const s of STORES) {
    let v: number;
    if (s.kind === 'W') { if (!wep) continue; v = u32(wep, WEP_HEADER + s.a * WEP_RECORD + 4 * (s.b + 1)); }
    else if (s.kind === 'C') { if (!opt || !wep) continue; v = s.a; }
    else {
      if (!opt) continue;
      const f = opt[s.a] ?? 0;
      v = s.kind === 'O' ? f * s.b : s.kind === 'Z' ? (f === 0 ? 1 : 0) : (f !== 0 ? 400 : 4000);
    }
    game[s.off] = v & 0xff;
    if (s.word) game[s.off + 1] = (v >>> 8) & 0xff;
  }
}

// ---- what a scheme is, in words: for the menu (schemeinfo.ts).
// The weapons of a .wep file, in its order: the names are the game's own for them (the front end's string table
// has them at 4900 + the weapon's number, its weapon editor's pages are the dialogs of the same numbers).  A
// weapon's u32 number k is the editor's control 5000 + 5k: 0 the stock at the start (10 = without end), 1 the
// delay in turns before it can be used, 5 how many a crate gives, 7 how often it comes in a crate.
// The rules' fields: the front end's options screen fills its controls from them at 0x43bbf6 (a field, then the
// control's name and help text by their numbers in the string table); what each means is that help text.
//   0 round time (min)  1 turn time (s)  2 retreat time (s)  3 the same off a rope  4 mines at the start (most)
//   5 a mine's fuse (0 to 3 s; above: by chance)  6 dud mines  7 wind strength  8 friction  9, 10, 11 the replay
//   (kills, damage, on)  12 fall damage (most)  13 skips in a row  14 the round clock is shown  15 how fast the
//   land sinks in sudden death  16 sudden death takes every worm's energy to 1  17 a border that cannot be
//   destroyed  18 girders only near the worm  19 who picks the worm (0 in order, 1 the computer, 2 the player)
//   20 (the chat's editing)  21 the pause between turns (s)  22 weapons not used are kept for the next round
//   23 how often a weapon crate drops (%)  24 how much crates favour the losing team  25 what a health crate
//   gives  26 booby-trapped crates  27 secret weapons in crates  28 a worm's energy  29 worms cannot walk
//   30 no picking of worms in sudden death  31 oil drums in place of mines (W2-Plus's 32nd field)
export const WEAPON_NAMES = ['Bazooka', 'Homing Missile', 'Grenade', 'Cluster Bomb', 'Banana Bomb', 'Holy Hand Grenade', 'Homing Cluster Bomb',
  'Petrol Bomb', 'Shotgun', 'Handgun', 'Uzi', 'Minigun', 'Fire Punch', 'Dragon Ball', 'Kamikaze', 'Dynamite', 'Mine', 'Ming Vase', 'Air Strike',
  'Homing Air Strike', 'Napalm Strike', 'Mail Strike', 'Girder', 'Pneumatic Drill', 'Baseball Bat', 'Prod', 'Teleport', 'Ninja Rope', 'Bungee',
  'Parachute', 'Sheep', 'Mad Cow', 'Old Woman', 'Mortar', 'Blow Torch', 'Homing Pigeon', 'Super Sheep', 'Super Banana Bomb'];

export interface WeaponInfo {
  name: string;
  /** how many a team has at the start; Infinity: without end */
  stock: number;
  /** turns before it can be used */
  delay: number;
  /** how often it comes in a weapon crate (0: never) */
  crate: number;
}
/** a rules file's fields, or as many of them as a game.dat holds */
export type Rules = (number | undefined)[];

const NO_SETTING = 0xe0e0e0e0, W_STOCK = 0, W_DELAY = 1, W_CRATE = 7, T_ENERGY = 0x66;
const wepField = (wep: Uint8Array, w: number, k: number) => { const v = u32(wep, WEP_HEADER + w * WEP_RECORD + 4 * k); return v === NO_SETTING ? 0 : v; };

/** the weapons a weapons file gives */
export function weaponsOf(wep: Uint8Array): WeaponInfo[] {
  return WEAPON_NAMES.map((name, w) => {
    const s = wepField(wep, w, W_STOCK);
    return { name, stock: s === 10 ? Infinity : s, delay: wepField(wep, w, W_DELAY), crate: wepField(wep, w, W_CRATE) };
  });
}
const stored = (game: Uint8Array, s: Store | undefined) => s ? (s.word ? game[s.off] | game[s.off + 1] << 8 : game[s.off]) : 0;
/** the same of the scheme a (stock) game.dat holds */
export function weaponsOfGame(game: Uint8Array): WeaponInfo[] {
  const at = (w: number, k: number) => stored(game, STORES.find(s => s.kind === 'W' && s.a === w && s.b === k - 1));
  return WEAPON_NAMES.map((name, w) => {
    const s = game[OFF_TEAMS + T_AMMO + SLOT[w]];
    return { name, stock: s === 0xff ? Infinity : s, delay: at(w, W_DELAY), crate: at(w, W_CRATE) };
  });
}
/** the rules a (stock) game.dat holds, as far as its scheme block has them */
export function rulesOfGame(game: Uint8Array): Rules {
  const out: Rules = new Array(32).fill(undefined);
  for (const s of STORES) {
    const v = stored(game, s);
    if (s.kind === 'O') out[s.a] = Math.round(v / s.b);
    else if (s.kind === 'Z') out[s.a] = v ? 0 : 1;
    else if (s.kind === 'Q') out[s.a] = v === 400 ? 1 : 0;
  }
  out[28] = game[OFF_TEAMS + T_ENERGY] | game[OFF_TEAMS + T_ENERGY + 1] << 8;
  return out;
}

/** the rules as lines for a player: what differs between the game's schemes first; `all`: every line, also
 *  those that only say "off" */
export function rulesRows(r: Rules, all = false): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const row = (label: string, value: string | null, show = true) => { if (value !== null && (all || show)) out.push({ label, value }); };
  const n = (i: number) => r[i] ?? 0, has = (...f: number[]) => f.every(i => r[i] !== undefined);
  const onOff = (i: number, on: string) => has(i) ? (n(i) ? on : tx('Off')) : null;
  row(tx('Round'), has(0) ? (n(0) ? `${n(0)} min` : tx('No clock')) : null);
  row(tx('Turn'), has(1) ? `${n(1)} s` : null);
  row(tx('Worm energy'), has(28) ? String(n(28)) : null);
  row(tx('Retreat after a shot'), has(2, 3) ? `${n(2)} s${n(3) !== n(2) ? tx(', {0} s off a rope', n(3)) : ''}` : null);
  row(tx('Who picks the worm'), has(19) ? ([tx('In turn'), tx('The computer'), tx('You, with Tab')][n(19)] ?? String(n(19))) : null);
  row(tx('Sudden death'), has(15, 16) ? ([n(16) ? tx('energy falls to 1') : '', n(15) ? tx('the land sinks') : ''].filter(Boolean).join(', ').replace(/^./, c => c.toUpperCase()) || tx('Changes nothing')) : null);
  row(tx('Mines'), has(4, 5, 6) ? (n(4) ? `${tx('Up to {0}', n(4))}${n(31) ? tx(' oil drums instead') : ''}${tx(', fuse {0}', n(5) <= 3 ? `${n(5)} s` : tx('by chance'))}${n(6) ? tx(', some duds') : ''}` : tx('None')) : null);
  row(tx('Fall damage'), has(12) ? (n(12) ? tx('Up to {0}', n(12)) : tx('None')) : null);
  row(tx('Weapon crates'), has(23) ? (n(23) ? `${tx('Chance {0} %', n(23))}${n(26) ? tx(', booby traps') : ''}${n(27) ? tx(', secret weapons') : ''}` : tx('None')) : null);
  row(tx('Health crate'), has(25) ? `+${n(25)}` : null, n(23) > 0);
  row(tx('Crates help the losing team'), has(24) ? (n(24) ? tx('Yes') : tx('No')) : null, n(24) > 0);
  row(tx('Artillery'), onOff(29, tx('Worms cannot walk')), n(29) > 0);
  row(tx('Unused weapons kept for the next round'), onOff(22, tx('On')), n(22) > 0);
  row(tx('Girders'), has(18) ? (n(18) ? tx('Only near the worm') : tx('Anywhere')) : null, n(18) > 0);
  row(tx('Pause between turns'), has(21) ? `${n(21)} s` : null, false);
  row(tx('Wind'), has(7) ? tx('Strength {0}', n(7)) : null, false);
  row(tx('Indestructible border'), onOff(17, tx('On')), false);
  return out;
}

/** a weapon's share of a scheme in a few characters, for a table */
export function weaponText(w: WeaponInfo): string {
  const have = w.stock === Infinity ? '∞' : w.stock > 0 ? `×${w.stock}` : '';
  const when = have && w.delay ? ` ${tx('after {0} turns', w.delay)}` : '';
  return [have + when, w.crate ? tx('crates') : ''].filter(Boolean).join(', ') || '–';
}
