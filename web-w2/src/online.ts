// Online play (the start page's "Online game"; the server's side is web-w2/lobby.mjs, whose head has the
// messages).  Three views in the panel #online, as the user asked for them (2026-12-14):
//   rooms   only the public list of rooms (name, who made it, how many players, private or public, the terrain
//           with a look at it) and the button for a new room; and one's name, which the game needs
//   new     everything a room and its match can be set to; "Make the room" makes it with that
//   room    in a room: who is in it, their chat, the invitation.  The host can still change the match; whoever
//           joined can set only their own team's voices, which the host's match takes
//
// Online play has its own settings, apart from the local game's: while this panel is shown the page's menu
// (menu.ts) is the match of one's own room, kept in localStorage "w2.online.v1"; the local game's menu is put
// aside and put back unchanged.
//
// In a room the host's menu is everybody's match: the host's page sends it at every change and the others'
// menus show it (menu.ts setRoom).  People play each other there (no team of the computer's): every team is a
// member's.  The host's own team is the one set up with the room; a joiner's is made by the host's page, under
// the player's name, with the voices the joiner chose.  At Play the host's page makes the round's game.dat and
// sends it; every page then starts its game, whose DirectPlay joins a room of the relay named in the start
// (runtime/w2/dplay.c).
//
// The host's own terrain (lands.ts) travels as its small text: in the state (with the version of the generator that
// makes it; the level is then my:<its name>, which the list of rooms shows) and in the start (with the sum of the
// file it makes).  The lobby only passes it on.  Every page makes the terrain itself; whatever comes from the room is
// another player's data and is checked first (main.ts).  A guest holds the room's terrain in memory only (the
// menu's room:), as a new host does when the author leaves: it goes on in the state until that host chooses another.
import { MAX_TEAMS, cleanName, nameOr, type Match, type Team } from './gamedat';
import { defaultWorms, type Menu, type MenuState } from './menu';
import { randomWorms } from './names';
import type { Session } from './session';
import { tx } from './i18n';
import { track } from './track';
import { yn } from './trackdata';
import type { Count, Mode } from './playing';
import { LAND_PREFIX, ROOM_LAND } from './lands';
import { ONLINE_MAX, TEXT_MAX, packedBytes } from './landsrc';

/** a round, as the host sends it to every page of the room (its own too) */
export interface Start {
  /** the round's game.dat as the host has it (player 0), base64 */
  game: string;
  /** the terrain: a file of the game folder, '' for the folder's own Data/land.dat, or my:<name> for the host's own */
  level: string;
  /** the room's members who play, in the order of the game's players (the host first) */
  players: number[];
  /** how the computer plays its turns: the host's setting for all */
  fastCpu: boolean;
  /** the match so far: the teams' names, the rounds won, which round this is */
  session: Session;
  /** the host's own terrain: its text (landsrc.ts packLand), exactly the one of the last state sent */
  land?: string;
  /** the sum of the terrain file the host made of it (landsrc.ts fileSum): every page's must be the same */
  sum?: string;
}
type Brought = { name: string; worms: string[]; speech: string };
interface Member { id: number; name: string; team: Brought | null; ready?: boolean }
interface RoomInfo { id: string; name: string; host: string; players: number; max: number; locked: boolean; playing: boolean; level: string }
/** what of the host's menu is everybody's; with the host's own terrain also its text and the generator's version */
export interface Shared { match: Match; level: string; rules: string; weapons: string; land?: string; gen?: number }
/** what the panel shows: nothing (the local game, or the page's first choice), the list, the new room, a room */
export type OnlineView = 'off' | 'rooms' | 'new' | 'room';

export interface Online {
  view(): OnlineView;
  /** false: not now (from a room one leaves it first) */
  show(v: 'off' | 'rooms' | 'new'): boolean;
  inRoom(): boolean;
  isHost(): boolean;
  /** this page's number in the room */
  me(): number;
  /** whoever joined a room says when they are ready for the host's match: the host can start only when all are */
  ready(): boolean;
  setReady(on: boolean): void;
  /** the link to pass on, '' when in no room */
  invitation(): string;
  /** the members who play, the host first: a network match's players in order */
  players(): { id: number; name: string }[];
  /** the name of the relay's room for a round's game */
  gameRoom(): string;
  /** why Play cannot start a match now, or null (always null while the panel is off) */
  problem(): string | null;
  /** the menu has changed: kept for online play, and in a room the host's is sent to the others */
  menuChanged(): void;
  /** the sound banks of the game folder, and how to hear one (a joiner chooses their team's voices) */
  setVoices(banks: string[], hear: (bank: string) => void): void;
  /** the names of the terrains are known now: the list shows them */
  refresh(): void;
  start(s: Start): void;
  /** the host's match is over: the room is open to newcomers again */
  idle(): void;
  /** the room's terrain this page holds was made, refused or let go: the menu names it, the status line follows,
   *  and a host's state carries it (or no more) */
  landChanged(): void;
  /** a game runs on this page now (null: none any more): the server counts who plays */
  playing(mode: Mode | null): void;
}
export interface OnlineHooks {
  menu: Menu;
  log(s: string): void;
  /** a round starts, on every page of the room */
  onStart(s: Start): void;
  /** the host has ended the match (or the room is left): no round is coming */
  onIdle(): void;
  /** the view, host or not, who is in the room: the page's layout, Play and the status line follow */
  onChange(): void;
  /** how many play right now; null: not known (no connection) */
  onCount(c: Count | null): void;
  /** what a terrain is called (its file in the game folder, '' the folder's own) */
  terrainName(level: string): string;
  /** show that terrain's picture large */
  preview(level: string): void;
  /** the version of the terrain generator this page has (landgen.ts GEN; ?gen=N in the address for a test) */
  gen: number;
  /** a terrain of one's own (my:<id>) or the room's this page holds (room:): its name and its text as it is sent;
   *  null for any other level, and for the room's while it is not unpacked (or was refused) */
  landOf(level: string): { name: string; text: string } | null;
  /** the room's terrain as its host sent it is to be held (null: let go); returns the menu's level for it:
   *  ROOM_LAND, or with null '' when the menu stood on it */
  takeLand(l: { name: string; text: string } | null): string;
  /** why this page cannot play the room's terrain it holds (the sentence), null when it can, undefined while it is
   *  being made */
  roomLandProblem(): string | null | undefined;
}

/** What of the host's menu is everybody's.  A terrain of one's own (or the room's, held since its author left) goes
 *  with its text, the version of the generator that makes it and a level that names it for the list of rooms; one
 *  too heavy for a room's messages never goes (the menu does not offer it there, and hostStart refuses it). */
export function sharedOf(s: Pick<MenuState, 'match' | 'level' | 'rules' | 'weapons'>, land: { name: string; text: string } | null, gen: number): Shared {
  const shared: Shared = { match: s.match, level: s.level, rules: s.rules, weapons: s.weapons };
  if (!land) return shared;
  const bytes = packedBytes(land.text);
  shared.level = LAND_PREFIX + land.name;
  if (bytes > 0 && bytes <= ONLINE_MAX) { shared.land = land.text; shared.gen = gen; }
  return shared;
}
/** The terrain a host's state carries, as a guest is to hold it (null: it carries none).  The state is another
 *  player's data: what is not a text, or is longer than any terrain's text, is held as '' (refused unread where it
 *  is unpacked).  The name is the level's; the menu shows the one inside the terrain once it is unpacked. */
export function landIn(s: { level?: unknown; land?: unknown }): { name: string; text: string } | null {
  if (!s.land) return null;
  const name = typeof s.level === 'string' && s.level.startsWith(LAND_PREFIX) ? s.level.slice(LAND_PREFIX.length) : '';
  return { name, text: typeof s.land === 'string' && s.land.length <= TEXT_MAX ? s.land : '' };
}
/** the level a guest's menu shows for the host's state: the room's terrain held, or the state's own level (and the
 *  terrain held before is let go) */
export function guestLevel(s: Shared, takeLand: OnlineHooks['takeLand']): string {
  const l = landIn(s);
  return l ? takeLand(l) : (takeLand(null), s.level);
}
/** Why a guest cannot say Ready to the room's match as far as its terrain goes, or null.  `gen` is this page's
 *  version of the generator; `made` what this page made of the terrain held (roomLandProblem). */
export function terrainProblem(s: { land?: unknown; gen?: unknown } | null, gen: number, made: string | null | undefined): string | null {
  if (!s || !s.land) return null;                        // a terrain of the game folder: nothing to make here
  if (s.gen !== gen) return tx('This room\'s terrain needs another version of the page: load the page again.');
  return made === undefined ? tx('The room\'s terrain is being made…') : made;
}
/** what of the room's match the others said ready to: when it is another, they say so again (one's own terrain by
 *  its text: another one, even of the same name, is another match) */
export function matchKeyOf(s: Shared): string {
  const m = s.match;
  return JSON.stringify([m.wormsPerTeam, m.energy, m.turnTime, m.roundTime, m.roundsToWin, s.level, s.rules, s.weapons, s.land ?? '']);
}

const NAME_KEY = 'w2.player';
/** What this browser keeps for online play, apart from the menu of the local game (menu.ts keeps that one, and
 *  nothing online touches it): how many players a room of one's own holds, the match set up for it with one's
 *  own team, and the voices one's team has in somebody else's room. */
const ONLINE_KEY = 'w2.online.v1';
interface OnlineKept { players: number; wormsPerTeam: number; energy: number; turnTime: number; roundTime: number; roundsToWin: number; level: string; rules: string; weapons: string; team: Brought; speech: string }
function loadOnline(): Partial<OnlineKept> {
  try { const s = JSON.parse(localStorage.getItem(ONLINE_KEY) ?? 'null'); return s && typeof s === 'object' ? s : {}; } catch { return {}; }
}
function keepOnline(part: Partial<OnlineKept>) {
  try { localStorage.setItem(ONLINE_KEY, JSON.stringify({ ...loadOnline(), ...part })); } catch { /* private mode: not kept */ }
}
const within = (v: unknown, lo: number, hi: number, otherwise: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : otherwise;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
/** the number a team of one's own has before there is a room (a room's members count from 1) */
const DRAFT = 0;

export function mountOnline(root: HTMLElement, h: OnlineHooks): Online {
  const { menu, log } = h;
  const invited = new URLSearchParams(location.search).get('room');   // an invitation: ?room=<id>#<password>
  let invitePassword = '';
  try { invitePassword = decodeURIComponent(location.hash.slice(1)); } catch { /* not ours */ }
  let inviteTried = false;
  let shown: 'off' | 'rooms' | 'new' = 'off';
  let ws: WebSocket | null = null, link: 'connecting' | 'open' | 'none' = 'connecting', retry = 1000;
  let rooms: RoomInfo[] = [];
  let room: { id: string; name: string; locked: boolean; max: number; password: string } | null = null;
  let members: Member[] = [], host = 0, you = 0, playing = false;
  let mode: Mode | null = null;                           // the game that runs on this page, as the server is told
  let cameIn = 0, waitFrom = 0, matches = 0;              // for the statistics: when into the room, since when no match, how many played
  let made = false;                                       // the room is one this page made: its match is the one kept for online play
  let local: MenuState | null = null;                     // the local game's menu, put aside while this panel is shown
  let asking: RoomInfo | null = null, pendingPassword = '', note = '', noteBad = false;
  let banks: string[] = [], hearBank: ((bank: string) => void) | null = null;
  const chat: { name: string; text: string }[] = [];
  if (invited) track('invite-open');

  const send = (m: object) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
  const isHost = () => !!room && host === you;
  const say = (text: string, bad = false) => { note = text; noteBad = bad; render(); };
  const voicePref = () => { const k = loadOnline(); return typeof k.speech === 'string' ? k.speech : typeof k.team?.speech === 'string' ? k.team.speech : ''; };
  /** one's own worms' names as kept for online play ([] when none were ever set) */
  const wormPref = (): string[] => { const w = loadOnline().team?.worms; return Array.isArray(w) ? w.slice(0, 8).map(String) : []; };

  // ---- the panel: its three views, each made once (what is typed in them stays through every update)
  const text = (props: Partial<HTMLInputElement>) => el('input', { type: 'text', spellcheck: false, autocomplete: 'off', ...props });
  const button = (label: string, cls = 'small') => el('button', { type: 'button', className: cls, textContent: label });
  const title = el('h2', { textContent: tx('Online game') }), noteBox = el('p', { className: 'note' });
  // the list
  const nameInput = text({ maxLength: 16, placeholder: tx('Your name'), ariaLabel: tx('Your name'), value: localStorage.getItem(NAME_KEY) ?? '' });
  const listBox = el('div', { className: 'roomlist' });
  const joinPass = text({ maxLength: 64, placeholder: tx('Password'), ariaLabel: tx('The room\'s password') });
  const passLabel = el('span'), passCancel = button(tx('Not now'));
  const passForm = el('form', { className: 'oform opass' }, passLabel, joinPass, el('button', { type: 'submit', className: 'small', textContent: tx('Join') }), passCancel);
  const newBtn = button(tx('Make a new room'), 'small strong newroom');
  // where to find somebody to play with: the page's own link (index.html), nothing when the page has none
  const meetUrl = document.querySelector<HTMLAnchorElement>('#discord')?.href ?? '';
  const meetNote = el('p', { className: 'note meetnote', hidden: !meetUrl }, tx('Nobody to play with? Arrange a match on Discord:'), ' ',
    el('a', { href: meetUrl, target: '_blank', rel: 'noopener noreferrer', textContent: tx('Join the Discord server') }));
  const listView = el('div', {}, el('div', { className: 'ohead' }, el('label', { className: 'field oname' }, el('span', { textContent: tx('Your name') }), nameInput), newBtn), listBox, passForm, meetNote);
  // the new room
  const roomName = text({ maxLength: 40, placeholder: tx('The room\'s name'), ariaLabel: tx('The room\'s name') });
  const roomPass = text({ maxLength: 64, placeholder: tx('None: a public room'), ariaLabel: tx('The room\'s password, for a private room') });
  const roomSize = el('select', { ariaLabel: tx('How many players the room holds') });
  for (let n = 2; n <= MAX_TEAMS; n++) roomSize.append(el('option', { value: String(n), textContent: String(n), selected: n === within(loadOnline().players, 2, MAX_TEAMS, MAX_TEAMS) }));
  const makeBtn = el('button', { type: 'submit', className: 'small strong', textContent: tx('Make the room') }), backBtn = button(tx('Back to the rooms'));
  const field = (label: string, control: HTMLElement) => el('label', { className: 'field' }, el('span', { textContent: label }), control);
  const makeForm = el('form', { className: 'omake' },
    el('div', { className: 'fields' }, field(tx('Name'), roomName), field(tx('Password (a private room)'), roomPass), field(tx('Players'), roomSize)),
    el('p', { className: 'note', textContent: tx('The match of the room is below: your team, the worms, the terrain, the rules and weapons. Whoever joins plays it as you set it; you can still change it in the room until you press Play.') }),
    el('div', { className: 'obuttons' }, makeBtn, backBtn));
  // a room
  const memberBox = el('ul', { className: 'chips members' }), chatBox = el('div', { className: 'chat' });
  chatBox.setAttribute('role', 'log');
  const chatInput = text({ maxLength: 300, placeholder: tx('Say something to the room'), ariaLabel: tx('Message to the room') });
  const chatForm = el('form', { className: 'chatform' }, chatInput, el('button', { type: 'submit', className: 'small', textContent: tx('Send') }));
  const inviteBtn = button(tx('Copy the invitation')), leaveBtn = button(tx('Leave the room'));
  const voiceSelect = el('select', { ariaLabel: tx('Your team\'s voices') }), voiceHear = button('▶');
  voiceHear.title = tx('Hear these voices');
  // what a joiner sets: their own team's voices and worms' names, nothing else
  const wormInputs = Array.from({ length: 8 }, (_, i) => text({ maxLength: 17, placeholder: nameOr(tx('Worm {0}', i + 1), `Worm ${i + 1}`), ariaLabel: tx('Your worm {0}', i + 1) }));
  const wormDice = button(tx('Random names'));
  const voiceBox = el('div', { className: 'omine' },
    el('div', { className: 'ovoice' }, el('label', { className: 'field' }, el('span', { textContent: tx('Your team\'s voices') }), voiceSelect), voiceHear),
    el('div', { className: 'field' }, el('span', { textContent: tx('Your worms\' names') }), el('div', { className: 'worms' }, ...wormInputs), el('p', { className: 'dice' }, wormDice)));
  const roomView = el('div', {}, el('div', { className: 'ohead' }, memberBox, el('span', { className: 'obuttons' }, inviteBtn, leaveBtn)), chatBox, chatForm, voiceBox);
  root.replaceChildren(title, listView, makeForm, roomView, noteBox);

  const player = () => cleanName(nameInput.value, 16);
  function needName(): boolean {
    if (player()) return false;
    if (shown === 'new') show('rooms');
    say(tx('Say your name first: the others see it, and the game tells the players apart by it.'), true);
    nameInput.focus();
    return true;
  }
  nameInput.addEventListener('input', () => { try { localStorage.setItem(NAME_KEY, nameInput.value); } catch { /* not kept */ } if (note && noteBad) { note = ''; render(); } });
  nameInput.addEventListener('keydown', e => {            // Enter after the name: on to the room one was invited to
    if (e.key !== 'Enter' || !invited || inviteTried || room) return;
    const r = rooms.find(r => r.id === invited);
    if (r && player()) { inviteTried = true; join(r, invitePassword); }
  });
  newBtn.addEventListener('click', () => { if (!needName()) show('new'); });
  backBtn.addEventListener('click', () => show('rooms'));
  makeForm.addEventListener('submit', e => {
    e.preventDefault();
    if (needName()) return;
    pendingPassword = roomPass.value; made = true;
    keepOnline({ players: +roomSize.value });
    const own = menu.state().match.teams[0];
    send({ t: 'create', name: roomName.value || tx('{0}\'s room', player()), player: player(), password: roomPass.value, max: +roomSize.value,
           team: own ? { name: own.name, worms: own.worms, speech: own.speech ?? '' } : null, state: shared() });
  });
  passForm.addEventListener('submit', e => { e.preventDefault(); if (asking) join(asking, joinPass.value); });
  passCancel.addEventListener('click', () => { asking = null; render(); });
  function join(r: RoomInfo, password = '') {
    if (needName()) return;
    if (r.locked && !password) { asking = r; note = ''; render(); joinPass.focus(); return; }
    pendingPassword = password; made = false;
    send({ t: 'join', id: r.id, player: player(), password, team: { name: '', worms: wormPref(), speech: voicePref() } });
  }
  chatForm.addEventListener('submit', e => { e.preventDefault(); const said = chatInput.value.trim(); if (said) send({ t: 'chat', text: said }); chatInput.value = ''; });
  leaveBtn.addEventListener('click', () => { send({ t: 'leave' }); left(''); send({ t: 'list' }); });
  /** a joiner's own team as set in the room's panel: kept for the next room, and told to the room */
  let mineTimer = 0;
  function mineChanged(now = false) {
    const worms = wormInputs.map(i => i.value);
    keepOnline({ speech: voiceSelect.value, team: { name: player(), worms, speech: voiceSelect.value } });
    clearTimeout(mineTimer);
    mineTimer = window.setTimeout(() => send({ t: 'mine', speech: voiceSelect.value, worms }), now ? 0 : 400);
  }
  voiceSelect.addEventListener('change', () => mineChanged(true));
  for (const i of wormInputs) i.addEventListener('input', () => mineChanged());
  wormDice.addEventListener('click', () => {            // other names for all eight, none of them another team's worm
    const others = menu.state().match.teams.filter(t => t.player !== you).flatMap(t => t.worms);
    randomWorms(8, Math.random, others).forEach((name, i) => { wormInputs[i].value = name; });
    mineChanged(true);
  });
  voiceHear.addEventListener('click', () => hearBank?.(voiceSelect.value));
  /** the link that brings somebody into this room: its password, if it has one, rides in the part after #,
   *  which a browser keeps to itself (it is not sent to the server with the page's address) */
  const invitation = () => room ? `${location.origin}${location.pathname}?room=${room.id}${room.password ? '#' + encodeURIComponent(room.password) : ''}` : '';
  inviteBtn.addEventListener('click', () => {
    if (!room) return;
    const url = invitation();
    track('invite-copy', { private: yn(room.locked) });
    void navigator.clipboard.writeText(url).then(
      () => say(room?.password ? tx('The invitation is copied. It carries the room\'s password: whoever has the link gets in.') : tx('The invitation is copied: send the link to whoever is to join.')),
      () => say(tx('Copy this link: {0}', url)));
  });
  function voiceOptions() {
    const mine = voicePref(), all: [string, string][] = [['', tx('Default')], ...banks.map(b => [b, b] as [string, string])];
    if (mine && !banks.includes(mine)) all.push([mine, mine]);
    voiceSelect.replaceChildren(...all.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === mine })));
    voiceHear.disabled = !hearBank;
  }

  function render() {
    const v: OnlineView = room ? 'room' : shown;
    root.hidden = v === 'off';
    listView.hidden = v !== 'rooms'; makeForm.hidden = v !== 'new'; roomView.hidden = v !== 'room';
    title.textContent = room ? tx('room: {0} ({1} of {2}, {3})', room.name, members.length, room.max, room.locked ? tx('private') : tx('public')) : v === 'new' ? tx('a new room') : tx('online game: the rooms');
    noteBox.textContent = note || (room ? (isHost() ? tx('You are the host: the room\'s match below is yours to set up, and Play starts it for everyone.')
                                                    : tx('The host sets up the room\'s match and starts it. Yours to set are your team\'s voices and your worms\' names.'))
      : v === 'rooms' && link === 'none' ? tx('This server has no online play.') : '');
    noteBox.classList.toggle('bad', !!note && noteBad);
    noteBox.hidden = !noteBox.textContent;
    if (room) {
      memberBox.replaceChildren(...members.map(m => el('li', { className: m.id === host || m.ready ? 'isready' : 'notready' }, m.name,
        ...(m.id === you ? [el('small', { textContent: tx('you') })] : []),
        el('small', { className: 'state', textContent: m.id === host ? tx('host') : m.ready ? tx('ready') : tx('not ready') }))));
      chatBox.replaceChildren(...chat.map(c => el('p', { className: c.name ? '' : 'sys' }, ...(c.name ? [el('b', { textContent: c.name }), ' '] : []), c.text)));
      chatBox.scrollTop = chatBox.scrollHeight;
      voiceBox.hidden = isHost();                         // the host's own team is in the match below
      return;
    }
    makeBtn.disabled = newBtn.disabled = link !== 'open';
    passForm.hidden = !asking;
    if (asking) passLabel.textContent = tx('{0} is private. Its password:', asking.name);
    if (!rooms.length) { listBox.replaceChildren(el('p', { className: 'none', textContent: link === 'open' ? tx('No rooms yet. Make the first one.') : link === 'none' ? tx('No list: this server has no online play.') : tx('Looking for rooms…') })); return; }
    const head = el('tr', {}, ...[tx('Room'), tx('Made by'), tx('Players'), '', tx('Terrain'), ''].map(h => el('th', { textContent: h })));
    listBox.replaceChildren(el('table', { className: 'rooms' }, el('thead', {}, head), el('tbody', {}, ...rooms.map(r => {
      const joinBtn = el('button', { type: 'button', className: 'small', textContent: r.playing ? tx('Playing') : r.players >= r.max ? tx('Full##room') : tx('Join'), disabled: r.playing || r.players >= r.max });
      joinBtn.addEventListener('click', () => join(r));
      // the host's own terrain is only in the room: nothing to look at from here
      const theirs = r.level.startsWith(LAND_PREFIX) || r.level === ROOM_LAND, look = button(tx('Look'));
      look.title = tx('Show this terrain');
      look.addEventListener('click', () => h.preview(r.level));
      return el('tr', {}, el('td', { className: 'roomname', textContent: r.name }), el('td', { textContent: r.host }),
                el('td', { className: 'roomcount', textContent: tx('{0} of {1}', r.players, r.max) }),
                el('td', { className: r.locked ? 'roomtag private' : 'roomtag', textContent: r.locked ? tx('private') : tx('public') }),
                el('td', { className: 'roomland' }, el('span', { textContent: h.terrainName(r.level) }), ...(theirs ? [] : [look])), el('td', {}, joinBtn));
    }))));
  }

  // ---- the menu while the panel is shown: the match of one's own room before there is one, the room's match in a room
  const shared = (): Shared => { const s = menu.state(); return sharedOf(s, h.landOf(s.level), h.gen); };
  /** the host's state as this page (a guest) took it last: what its terrain needs (problem, setReady) */
  let taken: Shared | null = null;
  const landWhy = () => terrainProblem(taken, h.gen, h.roomLandProblem());
  /** how the menu is to show itself (in a room with the room's terrain, when this page holds it: viewLand) */
  let viewLand: string | undefined;
  const view = () => menu.setRoom(
    room ? { players: members.map(m => ({ id: m.id, name: m.name })), me: you, host: isHost(), title: tx('the room\'s match'), land: viewLand = h.landOf(ROOM_LAND)?.name }
    : shown !== 'off' ? { players: [{ id: DRAFT, name: player() || tx('You') }], me: DRAFT, host: true, title: tx('the match of the room'), draft: true }
    : null);
  /** The menu outside a room: what is kept for online play (the first time: the numbers, terrain and scheme of
   *  the local game's match, and the first team a person plays there), with one's own team alone. */
  function draft() {
    if (!local) return;
    const st = structuredClone(local), m = st.match, k = loadOnline();
    m.wormsPerTeam = within(k.wormsPerTeam, 1, 8, m.wormsPerTeam); m.energy = within(k.energy, 1, 500, m.energy);
    m.turnTime = within(k.turnTime, 5, 600, m.turnTime); m.roundTime = within(k.roundTime, 0, 3600, m.roundTime);
    m.roundsToWin = within(k.roundsToWin, 1, 9, m.roundsToWin);
    if (typeof k.level === 'string') st.level = k.level;
    if (typeof k.rules === 'string' && k.rules) st.rules = k.rules;
    if (typeof k.weapons === 'string' && k.weapons) st.weapons = k.weapons;
    // one's own team: under one's name, with the worms' names and the voices kept for online play
    const first = m.teams.find(t => t.control === 'human') ?? m.teams[0];
    const worms = k.team && Array.isArray(k.team.worms) ? k.team.worms : first.worms;
    m.teams = [{ name: player() || tx('You'), control: 'human', player: DRAFT, worms: worms.slice(0, 8).map(String), speech: typeof k.speech === 'string' || k.team ? voicePref() : first.speech ?? '' }];
    view();
    menu.set(st);
  }
  /** The host's teams follow the room (the user, 2026-12-14).  People play each other there: every member has
   *  ONE team, under the PLAYER'S NAME; nobody who is gone has one, none is the computer's.  A team's VOICES AND
   *  ITS WORMS' NAMES ARE ITS PLAYER'S ALONE TO SET: the host's own in the host's menu, every other member's as
   *  that member says ('mine'); the host's menu shows those and cannot change them.  A worm its player has not
   *  named has the menu's default name for that team. */
  function syncTeams() {
    const st = menu.state(), was = st.match.teams;
    st.match.teams = members.slice(0, MAX_TEAMS).map((m, i): Team => {
      const t = was.find(t => t.control === 'human' && t.player === m.id), def = defaultWorms(i), theirs = m.team?.worms ?? [];
      return m.id === you
        ? { name: m.name, control: 'human', player: m.id, worms: t ? t.worms : def.map((d, k) => wormPref()[k]?.trim() || d), speech: t?.speech ?? voicePref() }
        : { name: m.name, control: 'human', player: m.id, worms: def.map((d, k) => String(theirs[k] ?? '').trim() || d), speech: m.team?.speech ?? '' };
    });
    menu.set(st);                                                         // draws it; menuChanged() then tells the others
  }
  let stateTimer = 0, sentMatch = '';
  function menuChanged() {
    if (shown === 'off' || (room && !isHost())) return;
    const s = menu.state(), m = s.match;
    if (!room || made)                                    // the match of one's own room, there or not yet: kept (the room's terrain never)
      keepOnline({ wormsPerTeam: m.wormsPerTeam, energy: m.energy, turnTime: m.turnTime, roundTime: m.roundTime, roundsToWin: m.roundsToWin, level: s.level === ROOM_LAND ? '' : s.level, rules: s.rules, weapons: s.weapons });
    const mine = m.teams.find(t => t.player === (room ? you : DRAFT));
    if (mine && (!room || made)) keepOnline({ team: { name: mine.name, worms: mine.worms, speech: mine.speech ?? '' }, speech: mine.speech ?? '' });
    if (!room || stateTimer) return;
    stateTimer = window.setTimeout(() => {
      stateTimer = 0;
      if (!isHost()) return;
      const state = shared(), key = matchKeyOf(state);
      send({ t: 'state', state, reset: key !== sentMatch });
      sentMatch = key;
    }, 150);
  }
  function takeState(s: Shared | null) {
    if (!s || !Array.isArray(s.match?.teams)) return;
    taken = s;
    const level = guestLevel(s, h.takeLand);
    if (h.landOf(ROOM_LAND)?.name !== viewLand) view();  // the terrain held was let go, or another is being made
    menu.set({ ...menu.state(), match: s.match, level, rules: s.rules, weapons: s.weapons });
    // a worm one has not named: what the host's match calls it
    const mine = s.match.teams.find(t => t.player === you);
    wormInputs.forEach((inp, i) => { inp.placeholder = mine?.worms[i] || nameOr(tx('Worm {0}', i + 1), `Worm ${i + 1}`); });
  }
  /** out of the room: back to the list */
  function left(why: string) {
    if (!room) return;
    track('room-leave', { host: yn(isHost()), members: members.length, seconds: Math.round((performance.now() - cameIn) / 1000), matches, why: why ? 'lost' : 'left' });
    room = null; members = []; chat.length = 0; playing = false; asking = null; made = false;
    taken = null; h.takeLand(null);                       // nothing of the room's terrain stays
    shown = 'rooms';
    note = why; noteBad = !!why;
    draft();
    render();
    h.onIdle(); h.onChange();
  }
  function show(v: 'off' | 'rooms' | 'new'): boolean {
    if (room) return false;
    if (v === shown) return true;
    const was = shown;
    shown = v;
    if (was === 'off') { local = structuredClone(menu.state()); draft(); }
    else if (v === 'off') { const mine = local; local = null; view(); if (mine) menu.set(mine); }
    else draft();                                         // the name may have been said since: one's team has it
    note = '';
    render(); h.onChange();
    if (v === 'new') { if (!roomName.value) roomName.value = tx('{0}\'s room', player()); roomName.focus(); roomName.select(); }
    return true;
  }

  function onMessage(m: any) {
    switch (m.t) {
    case 'rooms': rooms = m.rooms ?? []; if (asking && !rooms.some(r => r.id === asking!.id)) asking = null;
      if (invited && !inviteTried && !room && shown !== 'off') {   // came by an invitation: that room, once the name is there
        const r = rooms.find(r => r.id === invited);
        if (!r) { inviteTried = true; say(tx('The room you were invited to is not there any more.'), true); }
        else if (!player()) { note = tx('You are invited to {0}: say your name and press Enter.', r.name); noteBad = false; nameInput.focus(); }
        else { inviteTried = true; join(r, invitePassword); }
      }
      render(); break;
    case 'count': h.onCount({ local: m.local, online: m.online }); break;
    case 'joined':
      if (shown === 'off') show('rooms');
      room = { ...m.room, password: pendingPassword }; you = m.you; host = m.host; members = m.members ?? []; playing = !!m.playing;
      asking = null; note = ''; inviteTried = true; chat.length = 0;
      made = made && isHost();
      sentMatch = ''; taken = null;
      log(`[online] in the room "${room!.name}" (${room!.id}) as ${members.find(x => x.id === you)?.name}${isHost() ? ', its host' : ''}`);
      cameIn = waitFrom = performance.now(); matches = 0;
      if (isHost()) track('room-create', { private: yn(room!.locked), size: room!.max });
      track('lobby-join', { host: yn(isHost()), private: yn(room!.locked), size: room!.max, members: members.length, invited: yn(!!invited && room!.id === invited) });
      for (const t of menu.state().match.teams) if (t.player === DRAFT) t.player = you;     // one's own team has its number now
      view();
      if (isHost()) syncTeams();
      else { const kept = wormPref(); wormInputs.forEach((inp, i) => { inp.value = kept[i] ?? ''; }); takeState(m.state); voiceOptions(); }
      render(); h.onChange(); break;
    case 'members': {
      const came = members.length && m.came ? (m.members as Member[]).find(x => x.id === m.came) : null, went = members.find(x => x.id === m.went);
      const wasHost = isHost();
      members = m.members ?? []; host = m.host;
      if (came) chat.push({ name: '', text: tx('{0} came in.', came.name) });
      if (went) chat.push({ name: '', text: tx('{0} left.', went.name) });
      if (isHost() && !wasHost) { chat.push({ name: '', text: tx('You are the host now.') }); log('[online] this page is the room\'s host now'); }
      view();
      if (isHost()) syncTeams();
      render(); h.onChange(); break;
    }
    case 'chat': chat.push({ name: m.name, text: m.text }); if (chat.length > 200) chat.splice(0, 50); render(); break;
    case 'state': if (!isHost()) takeState(m.state); break;
    case 'start':
      if (!playing) { matches++; track('room-match', { host: yn(isHost()), members: members.length, waitSeconds: Math.round((performance.now() - waitFrom) / 1000) }); }
      playing = true; if (m.start) h.onStart(m.start as Start); break;
    case 'idle': playing = false; waitFrom = performance.now(); h.onIdle(); break;
    case 'error':
      track('room-refused', { code: String(m.code) });
      if (m.code === 'password' && !asking) asking = rooms.find(r => r.id === invited) ?? null;
      if (shown === 'new' && m.code === 'name') show('rooms');
      // the lobby's sentence in the page's language: its English and its values come with it
      say(typeof m.say === 'string' ? tx(m.say, ...(Array.isArray(m.args) ? m.args : [])) : String(m.text ?? tx('That did not work.')), true);
      if (m.code === 'name') nameInput.focus(); else if (m.code === 'password') joinPass.focus();
      break;
    }
  }
  function connect() {
    let sock: WebSocket;
    try { sock = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/lobby`); }
    catch { link = 'none'; render(); return; }
    let opened = false;
    sock.onopen = () => { opened = true; link = 'open'; retry = 1000; send({ t: 'list' }); if (mode) send({ t: 'game', mode }); render(); };
    sock.onmessage = e => { let m: any = null; try { m = JSON.parse(String(e.data)); } catch { /* not ours */ } if (m && typeof m.t === 'string') onMessage(m); };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null; rooms = [];
      if (opened) track('connection-lost', { room: yn(room), playing: mode ?? 'no' });
      h.onCount(null);
      left(tx('The connection to the room was lost.'));
      // a server without a lobby refuses at once: say so and look again only now and then
      link = opened ? 'connecting' : 'none';
      render();
      setTimeout(connect, opened ? retry : 30000);
      retry = Math.min(retry * 2, 15000);
    };
  }
  voiceOptions();
  render();
  connect();

  return {
    view: () => room ? 'room' : shown, show,
    playing(now) { mode = now; send({ t: 'game', mode }); },
    inRoom: () => !!room, isHost, me: () => you, invitation,
    ready: () => !!members.find(m => m.id === you)?.ready,
    setReady(on) { if (room && !isHost() && !(on && landWhy())) send({ t: 'ready', ready: on }); },   // not to a terrain it cannot play
    players: () => [...members].sort((a, b) => (a.id === host ? -1 : b.id === host ? 1 : a.id - b.id)).map(m => ({ id: m.id, name: m.name })),
    gameRoom: () => `w2-${room?.id ?? ''}-${[...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('')}`,
    problem() {
      if (!room) return shown === 'off' ? null : link === 'none' ? tx('This server has no online play.') : tx('Make a room, or join one.');
      if (!isHost()) return landWhy() ?? (members.find(m => m.id === you)?.ready ? tx('You are ready. The host starts the match.') : tx('Press Ready when you are: the host can start only when everybody is.'));
      if (members.length < 2) return tx('Nobody else is in the room yet: copy the invitation and send it, or wait for somebody from the list.');
      const teams = menu.state().match.teams;
      const without = members.find(m => !teams.some(t => t.control === 'human' && t.player === m.id));
      if (without) return tx('{0} has no team: give them one of the teams.', without.name);
      const waiting = playing ? [] : members.filter(m => m.id !== host && !m.ready).map(m => m.name);
      return waiting.length ? tx('Waiting for {0} to be ready.', waiting.join(', ')) : null;
    },
    menuChanged,
    setVoices(b, hear) { banks = b; hearBank = hear; voiceOptions(); },
    refresh: render,
    start(s) { send({ t: 'start', start: s }); },
    idle() { if (isHost() && playing) { playing = false; waitFrom = performance.now(); send({ t: 'idle' }); } },
    landChanged() { if (room) { view(); menuChanged(); } h.onChange(); },
  };
}

/** the room's match as the game takes it: the players in order, each team's player by its place among them */
export function netMatch(match: Match, players: { id: number; name: string }[], gameRoom: string): Match {
  return {
    ...match,
    teams: match.teams.map(t => t.control === 'human' ? { ...t, player: players.findIndex(p => p.id === t.player) } : { ...t }),
    net: { players: players.map((p, i) => ({ name: p.name, address: i ? '' : gameRoom })), me: 0 },
  };
}
export const toBase64 = (d: Uint8Array) => { let s = ''; for (const b of d) s += String.fromCharCode(b); return btoa(s); };
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
