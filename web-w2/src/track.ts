// The visit statistics: Umami (~/umami, https://stats.jiridedic.eu), whose script index.html loads from this
// site's own /u/ (Caddy passes it on), so the page's CSP and isolation stay as they are.  No cookies.  When the
// script is not there (blocked, the statistics down) or fails, the page does not notice.
//
// Told are kinds and numbers (trackdata.ts), never what a player wrote: no names of players, teams, worms, rooms
// or terrains, no chat, no password.  The address goes without its part after # (index.html's
// data-exclude-hash), where an invitation carries the room's password.
export type TrackData = Record<string, string | number>;
type Umami = { track(name: string, data?: TrackData): unknown };

/** the page's events.  view: another view of the page; game-*: one round's game on this page; room-*, lobby-join,
 *  invite-*: online play */
export type TrackName = 'view' | 'link' | 'language' | 'movie-play' | 'terrain-save'
  | 'unsupported' | 'load-fail' | 'game-start' | 'game-end' | 'game-leave' | 'game-fail'
  | 'lobby-join' | 'room-create' | 'room-refused' | 'room-match' | 'room-leave' | 'connection-lost' | 'invite-open' | 'invite-copy';

/** said before the statistics' script has come: a few, the oldest go first */
const KEEP = 30;
let kept: [TrackName, TrackData | undefined][] = [];
const umami = () => (globalThis as { umami?: Umami }).umami;
function tell(name: TrackName, data?: TrackData) {
  try { umami()?.track(name, data); } catch { /* the statistics are not the game */ }
}

export function track(name: TrackName, data?: TrackData): void {
  if (!umami()) { kept.push([name, data]); if (kept.length > KEEP) kept.shift(); return; }
  flushTracks();
  tell(name, data);
}
/** the page has loaded: what was kept is told, or dropped when the statistics' script is not there */
export function flushTracks(): void {
  const all = kept;
  kept = [];
  for (const [name, data] of all) tell(name, data);
}
