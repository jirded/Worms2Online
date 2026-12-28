// node --test web-w2/test/*.test.mjs
// The rounds of a match and the statistics a round leaves.  The statistics files here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const S = await loadTs('web-w2/src/session.ts'), T = await loadTs('web-w2/src/stats.ts');

/** a stats.dat: teams = [[energy left of each worm], ...]; every worm started with 100 */
function stats(teams, opts = {}) {
  const d = new Uint8Array(T.SIZE), dv = new DataView(d.buffer);
  d.set([0x53, 0x54, 0x41, 0x54]); dv.setUint32(4, T.SIZE, true); dv.setUint32(8, 0x500, true);
  dv.setInt32(0x0c, 3, true); dv.setInt32(0x10, opts.seconds ?? 120, true);
  teams.forEach((worms, t) => {
    const base = 0x18 + t * 0x2ec;
    worms.forEach((e, w) => { const o = base + w * 0x44; dv.setInt32(o + 4, 100, true); dv.setInt32(o + 8, e, true); dv.setInt32(o + 12, 100 - e, true);
                              dv.setInt32(o + 16, opts.kills?.[t]?.[w] ?? 0, true); dv.setInt32(o + 20, opts.damage?.[t]?.[w] ?? 0, true); });
    dv.setInt32(base + 0x220, worms.length, true);
  });
  dv.setInt32(0x11a0, teams.length, true);
  return d;
}
const match = (roundsToWin, n = 2) => ({ teams: ['Alfa', 'Beta', 'Gama'].slice(0, n).map(name => ({ name, control: 'human', worms: [] })),
                                         wormsPerTeam: 2, energy: 100, turnTime: 45, roundTime: 900, roundsToWin });

test('the statistics: the worms\' numbers, and the winner is the one team with a worm left', () => {
  const r = T.parseStats(stats([[0, 0], [35, 0]], { seconds: 77, kills: [[0, 0], [2, 0]], damage: [[65, 0], [150, 50]] }));
  assert.equal(r.seconds, 77); assert.equal(r.reason, 3);
  assert.equal(r.teams.length, 2);
  assert.deepEqual(r.teams[1].worms[0], { energyAtStart: 100, energy: 35, damageTaken: 65, kills: 2, damageDone: 150 });
  assert.deepEqual([r.teams[0].alive, r.teams[1].alive], [0, 1]);
  assert.deepEqual([r.teams[1].kills, r.teams[1].damageDone], [2, 200]);
  assert.equal(r.winner, 1); assert.equal(r.teamsAlive, 1);
});

test('nobody left is a draw, several teams left is no result', () => {
  assert.deepEqual([T.parseStats(stats([[0], [0]])).winner, T.parseStats(stats([[0], [0]])).teamsAlive], [null, 0]);
  assert.deepEqual([T.parseStats(stats([[5], [9]])).winner, T.parseStats(stats([[5], [9]])).teamsAlive], [null, 2]);
  assert.equal(T.parseStats(stats([[0], [0], [1]])).winner, 2);
});

test('what is not a stats.dat is refused', () => {
  assert.match(T.problem(new Uint8Array(50)), /STAT/);
  assert.match(T.problem(stats([[1]]).subarray(0, 4000)), /bytes/);
  const v = stats([[1]]); new DataView(v.buffer).setUint32(8, 0x400, true);
  assert.match(T.problem(v), /version/);
  assert.throws(() => T.parseStats(new Uint8Array(50)));
});

test('a match of one round is over with the round', () => {
  const s = S.newSession(match(1));
  const o = S.afterRound(s, T.parseStats(stats([[0, 0], [40, 0]])));
  assert.deepEqual([o.kind, o.winner, o.text], ['match', 1, 'Beta wins.']);
  assert.deepEqual(s.wins, [0, 1]);
});

test('first to two: a round each, then the decider', () => {
  const s = S.newSession(match(2));
  let o = S.afterRound(s, T.parseStats(stats([[10, 0], [0, 0]])));
  assert.deepEqual([o.kind, o.winner, o.text, s.round, S.score(s)], ['round', 0, 'Alfa wins the round.', 2, 'Alfa 1 : 0 Beta']);
  o = S.afterRound(s, T.parseStats(stats([[0, 0], [0, 7]])));
  assert.deepEqual([o.kind, s.round, S.score(s)], ['round', 3, 'Alfa 1 : 1 Beta']);
  o = S.afterRound(s, T.parseStats(stats([[0, 0], [1, 1]])));
  assert.deepEqual([o.kind, o.winner, o.text, s.round, S.score(s)], ['match', 1, 'Beta wins the match.', 3, 'Alfa 1 : 2 Beta']);
});

test('a draw is played again and counts for nobody', () => {
  const s = S.newSession(match(2));
  const o = S.afterRound(s, T.parseStats(stats([[0], [0]])));
  assert.deepEqual([o.kind, o.winner, s.round, s.wins], ['draw', null, 2, [0, 0]]);
});

test('a round stopped or left by its menu ends the match without a win', () => {
  const s = S.newSession(match(3));
  assert.equal(S.afterRound(s, null).kind, 'abandoned');
  assert.equal(S.afterRound(s, T.parseStats(stats([[50], [50]]))).kind, 'abandoned');
  assert.deepEqual([s.wins, s.round], [[0, 0], 1]);
});

test('a player dropped from the match is told so, and the round counts for nobody', () => {
  const away = 'You were away for more than 20 seconds and dropped out of the match.', s = S.newSession(match(2));
  // the game goes on without the others: it may end as not played out, as won by who was dropped, or with nothing
  for (const r of [T.parseStats(stats([[50], [50]])), T.parseStats(stats([[50], [0]])), null]) {
    const o = S.afterRound(s, r, true);
    assert.deepEqual([o.kind, o.winner, o.text], ['abandoned', null, away]);
  }
  assert.deepEqual([s.wins, s.round], [[0, 0], 1]);
});

test('three teams: the score names them all', () => {
  const s = S.newSession(match(2, 3));
  S.afterRound(s, T.parseStats(stats([[0], [0], [3]])));
  assert.equal(S.score(s), 'Alfa 0, Beta 0, Gama 1');
});
