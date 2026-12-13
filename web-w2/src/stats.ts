// data\stats.dat: what the game writes when a round is over (the original front end shows it and counts the wins).
// Worked out from the code that fills it (the game object's method 0x442500 and the team manager's 0x4161a0) and
// from two rounds whose outcome was known.  A pure module: web-w2/test/stats.test.mjs.
//
//   0x000  "STAT", u32 size (0x11dc), u32 version (0x500)
//   0x00c  i32  how the round ended, as the game's end message has it (3 in every finished round seen)
//   0x010  i32  the round's length, seconds
//   0x018  6 teams of 0x2ec bytes:
//            +0x000  8 worms of 0x44 bytes, 17 i32 each: [1] energy at the start, [2] energy left,
//                    [3] damage taken, [4] kills, [5] damage done to others, [6] own worms killed,
//                    [7] damage done to its own side
//            +0x220  i32  worms the team played with
//            +0x224  49 i32 of the team's totals (not read here)
//   0x11a0 i32  teams in the round
//
// Who won is not written down as such: the winner is the one team that still has a worm with energy.

export const SIZE = 0x11dc;
const OFF_REASON = 0x0c, OFF_SECONDS = 0x10, OFF_TEAMS = 0x18, TEAM_SIZE = 0x2ec, WORM_SIZE = 0x44, T_WORM_COUNT = 0x220, OFF_TEAM_COUNT = 0x11a0;

export interface WormStats { energyAtStart: number; energy: number; damageTaken: number; kills: number; damageDone: number }
export interface TeamStats { worms: WormStats[]; alive: number; kills: number; damageDone: number }
export interface RoundStats {
  reason: number;
  seconds: number;
  teams: TeamStats[];
  /** the index of the only team with a worm left; null when none is left (a draw) or more than one (not played out) */
  winner: number | null;
  /** how many teams still have a worm */
  teamsAlive: number;
}

/** what is wrong with a stats.dat, or null */
export function problem(file: Uint8Array): string | null {
  if (file.length < 12 || String.fromCharCode(file[0], file[1], file[2], file[3]) !== 'STAT') return 'not a stats.dat (it does not start with "STAT")';
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (dv.getUint32(8, true) !== 0x500) return `a stats.dat of version 0x${dv.getUint32(8, true).toString(16)}, not 0x500`;
  if (dv.getUint32(4, true) !== SIZE || file.length < SIZE) return `a stats.dat of ${file.length} bytes, not ${SIZE}`;
  return null;
}

export function parseStats(file: Uint8Array): RoundStats {
  const why = problem(file);
  if (why) throw new Error(why);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const i32 = (o: number) => dv.getInt32(o, true);
  const n = Math.max(0, Math.min(6, i32(OFF_TEAM_COUNT)));
  const teams: TeamStats[] = [];
  for (let t = 0; t < n; t++) {
    const base = OFF_TEAMS + t * TEAM_SIZE, count = Math.max(0, Math.min(8, i32(base + T_WORM_COUNT)));
    const worms: WormStats[] = [];
    for (let w = 0; w < count; w++) {
      const o = base + w * WORM_SIZE;
      worms.push({ energyAtStart: i32(o + 4), energy: i32(o + 8), damageTaken: i32(o + 12), kills: i32(o + 16), damageDone: i32(o + 20) });
    }
    teams.push({
      worms, alive: worms.filter(w => w.energy > 0).length,
      kills: worms.reduce((s, w) => s + w.kills, 0), damageDone: worms.reduce((s, w) => s + w.damageDone, 0),
    });
  }
  const alive = teams.map((t, i) => (t.alive ? i : -1)).filter(i => i >= 0);
  return { reason: i32(OFF_REASON), seconds: i32(OFF_SECONDS), teams, winner: alive.length === 1 ? alive[0] : null, teamsAlive: alive.length };
}
