// The visit statistics: Umami (~/umami, https://stats.jiridedic.eu), whose script index.html loads from this
// site's own /u/ (Caddy passes it on), so the page's CSP and isolation stay as they are.  No cookies.  When the
// script is not there (blocked, the statistics down) or fails, the page does not notice.
type Umami = { track(name: string, data?: Record<string, string>): unknown };

/** an event of the page: a game started (mode: local or online), a room of the lobby joined (host: yes or no) */
export function track(name: 'game-start' | 'lobby-join', data?: Record<string, string>): void {
  try { (globalThis as { umami?: Umami }).umami?.track(name, data); } catch { /* the statistics are not the game */ }
}
