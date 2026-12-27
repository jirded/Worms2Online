// The lobby of network matches: the public list of rooms, and in a room its members, their chat, the match the
// host has set up and the host's word to start it.  The game itself does not pass through here: at a start each
// page's game joins a room of the relay (relay.mjs) named in the start.  A pure module (no sockets) but for
// ws(): web-w2/test/lobby.test.mjs.
//
// Messages are JSON objects with a kind `t`.
//   from a page   list                           tell me the rooms, now and whenever they change (until I am in one)
//                 create {name, player, password?, max?, team?, state?}   make a room and be its host; `max`: how
//                                                many players it holds, 2 to 6 (6 when not said); `state`: the
//                                                match it is made with
//                 join {id, player, password?, team?}         `team`: what the player brings of a team (its voices
//                                                and its worms' names)
//                 leave
//                 mine {speech?, worms?}         my team's voices, my worms' names are these now: everybody gets
//                                                `members`
//                 chat {text}
//                 game {mode}                    a game runs on this page now: 'local' or 'online'; null: none any more
//                 ready {ready}                  I am ready for the host's match (true), or not after all
//                 state {state, reset?}          host only: the match as set up now; kept for whoever joins.
//                                                `reset`: it is another match now, nobody is ready any more
//                 start {start}                  host only: everybody plays this; the room counts as playing.
//                                                Refused (error ready) while somebody who joined is not ready
//                 idle                           host only: the match is over: people may join again, and
//                                                nobody is ready any more
//   to a page     rooms {rooms: [{id, name, host, players, max, locked, playing, level}]}   level: the terrain of
//                                                the room's match (the `level` of its state)
//                 joined {room: {id, name, locked, max}, you, host, members: [{id, name, team, ready}], state, playing}
//                 members {members, host, came?, went?}       who is in the room now; `host` a member's id
//                 chat {from, name, text}   state {state}   start {start}   idle
//                 count {local, online}     how many pages play now (with the list, and to whoever asked for it when
//                                                it changes, at most once a second)
//                 error {code, text, say, args}  code: name, password, full, gone, playing, taken, host, ready;
//                                                text: the sentence in English; say, args: the same with {0}
//                                                for a value, and the values (a page in another language)
import crypto from 'node:crypto';
import { acceptWs } from './ws.mjs';

export const MAX_MEMBERS = 6, MAX_ROOMS = 200, MAX_MESSAGE = 65536;
const PLAYER_MAX = 16, ROOM_MAX = 40, PASSWORD_MAX = 64, CHAT_MAX = 300;

/** a player's name as the game can show it and tell it from the others: code page 1252's printable characters */
/** the letters of central Europe's code page (1250) beside Latin-1's: a game folder set up for Czech has them in
 *  its font (the page's gamedat.ts decides what the game's file can hold) */
const MORE_LETTERS = (() => {
  try { return new Set([...new TextDecoder('windows-1250').decode(Uint8Array.from({ length: 128 }, (_, i) => 128 + i))].filter(ch => ch.codePointAt(0) > 0xff && ch !== '\ufffd')); }
  catch { return new Set(); }                             // a Node without that code page: Latin-1 alone
})();
export function cleanPlayer(s) {
  let out = '';
  for (const ch of String(s ?? '').normalize('NFC').trim()) {
    const c = ch.codePointAt(0);
    if ((c >= 0x20 && c <= 0xff && c !== 0x7f && !(c >= 0x80 && c < 0xa0)) || MORE_LETTERS.has(ch)) out += ch;
    if (out.length >= PLAYER_MAX) break;
  }
  return out.trim();
}
const cleanText = (s, max) => [...String(s ?? '')].filter(ch => ch.codePointAt(0) >= 0x20 && ch.codePointAt(0) !== 0x7f).join('').trim().slice(0, max);
/** the team a player brings, cut to what a team can be (the page checks it again: gamedat.ts) */
function cleanTeam(t) {
  if (!t || typeof t !== 'object') return null;
  return { name: cleanText(t.name, 17), worms: (Array.isArray(t.worms) ? t.worms : []).slice(0, 8).map(w => cleanText(w, 17)), speech: cleanText(t.speech, 33) };
}

/** the terrain of a room's match, for the list: the host's state is the page's own business but for its `level`
 *  (a file of the game folder; '' the folder's own) */
const levelOf = state => state && typeof state === 'object' && typeof state.level === 'string' ? state.level.slice(0, 200) : '';

/** `watch`: somebody who wants to know of the rooms (announce.mjs): made(id, who, still) when a room is made, `who`
 *  the address it was made from and still() the room as the list has it now (null when it is gone); gone(id) */
export function createLobby({ log = () => {}, id = () => [...crypto.randomBytes(6)].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 30]).join(''), watch = null } = {}) {
  const rooms = new Map();
  const watchers = new Set();          // connections that asked for the list and are in no room
  let listTimer = null;
  const playing = { local: 0, online: 0 };                // the pages a game runs on, by its kind
  let countTimer = null;

  const listed = r => ({ id: r.id, name: r.name, host: r.members.get(r.host)?.name ?? '', players: r.members.size, max: r.max, locked: !!r.password, playing: r.playing, level: levelOf(r.state) });
  const listing = () => ({ t: 'rooms', rooms: [...rooms.values()].map(listed) });
  function listChanged() {
    if (listTimer) return;
    listTimer = setTimeout(() => { listTimer = null; const m = listing(); for (const w of watchers) w.send(m); }, 100);
    listTimer.unref?.();
  }
  const counted = () => ({ t: 'count', ...playing });
  function countChanged() {
    if (countTimer) return;
    countTimer = setTimeout(() => { countTimer = null; const m = counted(); for (const w of watchers) w.send(m); }, 1000);
    countTimer.unref?.();
  }
  /** nobody is ready any more: everybody in the room is told, if it changes anything */
  function unready(r) {
    let changed = false;
    for (const x of r.members.values()) if (x.ready) { x.ready = false; changed = true; }
    if (changed) { const m = { t: 'members', members: membersOf(r), host: r.host }; for (const x of r.members.values()) x.send(m); }
  }
  const membersOf = r => [...r.members.values()].map(m => ({ id: m.id, name: m.name, team: m.team, ready: m.ready }));

  /** a new connection: give it the way to send it an object and to close it; hand it what comes.  `who`: the
   *  address it comes from (for the watcher alone) */
  function attach(sendObj, close, who = '') {
    const me = { send: sendObj, room: null, id: 0, name: '', team: null, ready: false, chats: [], mode: null };
    // a refusal: the sentence in English (`text`), and for a page in another language the sentence with {0}
    // where a value goes (`say`) and the values (`args`): the page's own table translates it (src/i18n.ts)
    const err = (code, say, ...args) => sendObj({ t: 'error', code, text: say.replace(/\{(\d)\}/g, (m, i) => String(args[+i] ?? m)), say, args });
    const toRoom = (m, butMe = false) => { for (const x of me.room.members.values()) if (!butMe || x !== me) x.send(m); };

    function enter(room, player, team) {
      me.room = room; me.id = room.next++; me.name = player; me.team = cleanTeam(team); me.ready = false;
      room.members.set(me.id, me);
      watchers.delete(me);
      sendObj({ t: 'joined', room: { id: room.id, name: room.name, locked: !!room.password, max: room.max }, you: me.id, host: room.host || me.id,
                members: membersOf(room), state: room.state, playing: room.playing });
    }
    function leave() {
      const room = me.room;
      if (!room) return;
      me.room = null;
      room.members.delete(me.id);
      log(`room ${room.id} "${room.name}": ${me.name} left (${room.members.size} in it)`);
      if (!room.members.size) { rooms.delete(room.id); watch?.gone(room.id); }
      else {
        if (room.host === me.id) { room.host = Math.min(...room.members.keys()); log(`room ${room.id}: ${room.members.get(room.host).name} is the host now`); }
        const m = { t: 'members', members: membersOf(room), host: room.host, went: me.id };
        for (const x of room.members.values()) x.send(m);
      }
      listChanged();
    }

    /** what runs on this page: 'local', 'online', or null (anything else counts as null) */
    function plays(mode) {
      const now = mode === 'local' || mode === 'online' ? mode : null;
      if (now === me.mode) return;
      if (me.mode) playing[me.mode]--;
      if (now) playing[now]++;
      me.mode = now;
      countChanged();
    }

    let tokens = 60, last = Date.now();                   // 30 messages a second, 60 in a burst: more is no page of ours
    function onMessage(m) {
      if (!m || typeof m !== 'object' || typeof m.t !== 'string') return close();
      const now = Date.now();
      tokens = Math.min(60, tokens + (now - last) * 0.03) - 1; last = now;
      if (tokens < 0) return close();
      const room = me.room;
      switch (m.t) {
      case 'list':
        if (!room) { watchers.add(me); sendObj(listing()); sendObj(counted()); }
        return;
      case 'game': plays(m.mode); return;
      case 'create': case 'join': {
        if (room) return err('taken', 'You are in a room already.');
        const player = cleanPlayer(m.player);
        if (!player) return err('name', 'Say your name first.');
        const password = typeof m.password === 'string' ? m.password.slice(0, PASSWORD_MAX) : '';
        if (m.t === 'create') {
          if (rooms.size >= MAX_ROOMS) return err('full', 'There are too many rooms just now.');
          const max = Number.isInteger(m.max) && m.max >= 2 && m.max <= MAX_MEMBERS ? m.max : MAX_MEMBERS;
          const r = { id: id(), name: cleanText(m.name, ROOM_MAX) || `${player}'s room`, password, max, members: new Map(), next: 1, host: 0, state: m.state ?? null, playing: false };
          while (rooms.has(r.id)) r.id = id();
          rooms.set(r.id, r);
          enter(r, player, m.team);
          r.host = me.id;
          log(`room ${r.id} "${r.name}": made by ${player}${password ? ' (with a password)' : ''}`);
          watch?.made(r.id, who, () => rooms.get(r.id) === r ? listed(r) : null);
        } else {
          const r = rooms.get(String(m.id ?? ''));
          if (!r) return err('gone', 'That room is not there any more.');
          if (r.password && r.password !== password) return password ? err('password', 'That is not the room\'s password.') : err('password', 'This room needs a password.');
          if (r.playing) return err('playing', 'A match is being played in that room. Try again when it is over.');
          if (r.members.size >= r.max) return err('full', 'That room is full.');
          if ([...r.members.values()].some(x => x.name.toLowerCase() === player.toLowerCase())) return err('name', 'Somebody in that room is called {0} already: take another name.', player);
          enter(r, player, m.team);
          log(`room ${r.id} "${r.name}": ${player} joined (${r.members.size} in it)`);
          toRoom({ t: 'members', members: membersOf(r), host: r.host, came: me.id }, true);
        }
        return listChanged();
      }
      case 'leave': leave(); return;
      case 'mine': {                                      // what a member sets of their own team: its voices, its worms' names
        if (!room) return;
        const now = cleanTeam({ name: '', worms: Array.isArray(m.worms) ? m.worms : me.team?.worms, speech: typeof m.speech === 'string' ? m.speech : me.team?.speech });
        if (JSON.stringify(now) === JSON.stringify(me.team)) return;
        me.team = now;
        return toRoom({ t: 'members', members: membersOf(room), host: room.host });
      }
      case 'chat': {
        if (!room) return;
        const text = cleanText(m.text, CHAT_MAX), now = Date.now();
        me.chats = me.chats.filter(t => now - t < 3000);
        if (!text || me.chats.length >= 5) return;
        me.chats.push(now);
        return toRoom({ t: 'chat', from: me.id, name: me.name, text });
      }
      case 'ready':                                       // I am ready for the host's match (or not after all)
        if (!room || me.ready === !!m.ready) return;
        me.ready = !!m.ready;
        return toRoom({ t: 'members', members: membersOf(room), host: room.host });
      case 'state': case 'start': case 'idle':
        if (!room) return;
        if (room.host !== me.id) return err('host', 'Only the room\'s host does that.');
        if (m.t === 'state') {
          const was = levelOf(room.state);
          room.state = m.state ?? null;
          if (levelOf(room.state) !== was) listChanged();
          toRoom({ t: 'state', state: room.state }, true);
          if (m.reset) unready(room);                     // another match than the one they said ready to
          return;
        }
        if (m.t === 'start') {
          // a match starts only when everybody who joined has said they are ready (its later rounds just go on)
          const waiting = room.playing ? [] : [...room.members.values()].filter(x => x.id !== room.host && !x.ready);
          if (waiting.length) return err('ready', waiting.length > 1 ? '{0} are not ready yet.' : '{0} is not ready yet.', waiting.map(x => x.name).join(', '));
          if (!room.playing) { room.playing = true; listChanged(); }
          log(`room ${room.id} "${room.name}": a round starts`);
          return toRoom({ t: 'start', start: m.start ?? null });
        }
        if (room.playing) { room.playing = false; listChanged(); }
        toRoom({ t: 'idle' }, true);
        return unready(room);                             // the next match is said ready to anew
      default: return close();
      }
    }
    return { onMessage, onClose() { watchers.delete(me); plays(null); leave(); } };
  }

  /** a WebSocket of the page (an HTTP server's 'upgrade'): each text message is a JSON object */
  function ws(req, socket, head, who = '') {
    let m = null;
    const c = acceptWs(req, socket, head, {
      max: MAX_MESSAGE,
      onMessage: (data, text) => { let o = null; try { o = text ? JSON.parse(data.toString('utf8')) : null; } catch { /* not JSON */ } if (o) m.onMessage(o); else c.close(); },
      onClose: () => m?.onClose(),
    });
    if (c) m = attach(o => c.send(JSON.stringify(o)), () => c.close(), who);
  }
  return { attach, ws, rooms };
}
