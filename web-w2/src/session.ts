// A match played round by round: the game plays one round and ends; the page counts who won it (stats.ts) and
// starts the next one with the wins so far written into game.dat, until a team has the wins the match asks for.
// (The original front end does this between the rounds.)  A pure module: web-w2/test/session.test.mjs.
import type { Match } from './gamedat';
import type { RoundStats } from './stats';
import { tx } from './i18n';

export interface Session {
  names: string[];
  /** rounds won, by team */
  wins: number[];
  /** the round being played or to be played next, from 1 */
  round: number;
  roundsToWin: number;
}
export const newSession = (m: Match): Session => ({ names: m.teams.map(t => t.name.trim()), wins: m.teams.map(() => 0), round: 1, roundsToWin: m.roundsToWin });

export interface Outcome {
  /** 'round': a team won the round and the match goes on; 'match': it won the match with it; 'draw': nobody was
   *  left, the round is played again; 'abandoned': the round was not played out, the match ends here */
  kind: 'round' | 'match' | 'draw' | 'abandoned';
  /** the team that won the round */
  winner: number | null;
  /** one sentence for the player */
  text: string;
}

/** what a player reads whom the relay took out of the match */
export const awayText = () => tx('You were away for more than 20 seconds and dropped out of the match.');

/** counts a round that has ended: `r` is what the game wrote, null when it wrote nothing (it was stopped);
 *  `dropped`: the relay took this player out of the match, and what the game played on without the others is no result */
export function afterRound(s: Session, r: RoundStats | null, dropped = false): Outcome {
  if (dropped) return { kind: 'abandoned', winner: null, text: awayText() };
  if (!r) return { kind: 'abandoned', winner: null, text: tx('The round was stopped before it ended.') };
  if (r.teamsAlive > 1) return { kind: 'abandoned', winner: null, text: tx('The round was not played out.') };
  if (r.winner === null || r.winner >= s.wins.length) {
    s.round++;
    return { kind: 'draw', winner: null, text: tx('Nobody is left standing: the round is a draw.') };
  }
  const w = r.winner, name = s.names[w] || tx('Team {0}', w + 1);
  s.wins[w]++;
  if (s.wins[w] >= s.roundsToWin)
    return { kind: 'match', winner: w, text: s.roundsToWin > 1 ? tx('{0} wins the match.', name) : tx('{0} wins.', name) };
  s.round++;
  return { kind: 'round', winner: w, text: tx('{0} wins the round.', name) };
}

/** "Alfa 1 : 0 Beta" for two teams, "Alfa 1, Beta 0, Gama 2" for more */
export function score(s: Session): string {
  const n = (i: number) => s.names[i] || tx('Team {0}', i + 1);
  return s.wins.length === 2 ? `${n(0)} ${s.wins[0]} : ${s.wins[1]} ${n(1)}` : s.wins.map((w, i) => `${n(i)} ${w}`).join(', ');
}
