// A site with a Discord server can tell a channel of it that a room waits for players: the lobby (lobby.mjs)
// says when a room is made and when it is gone, and this posts to the channel's webhook and takes the message
// away again, so the channel holds the rooms that are there now.  A pure module but for sendJson():
// web-w2/test/announce.test.mjs.
//
// What is announced: a room without a password that after ANNOUNCE_AFTER is still there, not full and not being
// played in (a room made by mistake is gone before anybody is called to it).  Not more than one room in
// ANNOUNCE_GAP, and one of an address in ANNOUNCE_EACH: the names in it are whatever a visitor typed, and the
// channel is not theirs to fill.  The names go in code spans, where Discord makes no link and no mention of them.
//
// The webhook's address is a secret (whoever has it can post to the channel): the server takes it from the
// environment (W2_DISCORD_WEBHOOK), never from the repository, and it is never written to the log.
export const ANNOUNCE_AFTER = 15000, ANNOUNCE_GAP = 60000, ANNOUNCE_EACH = 600000;
const HOOK = /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/;
/** Discord's flag of a message whose links get no preview */
const NO_PREVIEW = 4;

/** a name a visitor typed, as a code span: Discord shows it as it is */
const quoted = s => '`' + (String(s ?? '').replace(/`/g, '\'').replace(/\s+/g, ' ').trim() || '?') + '`';

/** the words of a room's announcement; `site` the site's host name ('' when it has none: then no link) */
export function roomMessage(room, site) {
  const link = site ? `\nJoin: <https://${site}/?room=${encodeURIComponent(room.id)}>` : '';
  return `A room is waiting for players: ${quoted(room.name)}, made by ${quoted(room.host)} (${room.players} of ${room.max} in it).${link}`;
}

/** POST or DELETE at Discord; what it answers as an object (null when it answers nothing) */
async function sendJson(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${method} answered ${r.status}`);
  return r.status === 204 ? null : r.json();
}

/** The lobby's watcher of rooms: {made(id, who, still), gone(id), end()}; null when there is no webhook to post to.
 *  `still()` gives the room as the list has it ({id, name, host, players, max, locked, playing}) or null when it
 *  is gone; `who` the address the room was made from. */
export function createAnnouncer({ webhook = '', site = '', log = () => {}, send = sendJson, now = Date.now,
                                  later = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancel = clearTimeout } = {}) {
  if (!webhook) return null;
  if (!HOOK.test(webhook)) { log('Discord: what was given is not a webhook\'s address, rooms are not announced'); return null; }
  const waiting = new Map();           // room id -> the timer of its announcement
  const posted = new Map();            // room id -> a promise of its message's id (null when the post failed)
  const each = new Map();              // address -> when a room of it was announced last
  let last = -Infinity;

  function announce(id, who, still) {
    waiting.delete(id);
    const room = still();
    if (!room || room.locked || room.playing || room.players >= room.max) return;
    const t = now();
    for (const [a, at] of each) if (t - at >= ANNOUNCE_EACH) each.delete(a);
    if (t - last < ANNOUNCE_GAP || each.has(who)) return log(`room ${id}: not announced on Discord (another was a moment ago)`);
    last = t; each.set(who, t);
    posted.set(id, Promise.resolve()
      .then(() => send('POST', `${webhook}?wait=true`, { content: roomMessage(room, site), allowed_mentions: { parse: [] }, flags: NO_PREVIEW }))
      .then(m => { log(`room ${id}: announced on Discord`); return typeof m?.id === 'string' ? m.id : null; },
            e => { log(`Discord: the announcement of room ${id} failed (${e?.message ?? e})`); return null; }));
  }
  function made(id, who, still) {
    if (waiting.has(id) || posted.has(id)) return;
    waiting.set(id, later(() => announce(id, who, still), ANNOUNCE_AFTER));
  }
  /** the room is gone: its announcement is not made, or is taken away */
  function gone(id) {
    const timer = waiting.get(id);
    if (timer !== undefined) { cancel(timer); waiting.delete(id); }
    const p = posted.get(id);
    if (!p) return Promise.resolve();
    posted.delete(id);
    return p.then(message => message ? send('DELETE', `${webhook}/messages/${message}`) : null)
            .then(() => {}, e => log(`Discord: the announcement of room ${id} could not be taken away (${e?.message ?? e})`));
  }
  /** the server stops: no room is there any more */
  const end = () => Promise.all([...new Set([...waiting.keys(), ...posted.keys()])].map(gone));
  return { made, gone, end };
}
