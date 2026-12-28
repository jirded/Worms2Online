// The match menu of the start page: the teams (who plays them, their worms' names), a few numbers and the terrain.
// What is chosen stays in this browser (localStorage) and becomes data\game.dat at Play (prepare.ts).
import { MAX_TEAMS, MAX_WORMS_IN_ALL, NAME_MAX, WORMS, checkMatch, cleanSpeech, nameOr, type Control, type Match, type Team } from './gamedat';
import { defaultDisplay, displayFrom, pictureSizes, touchWanted, type DisplayState, type ScreenChoice, type TouchChoice } from './display';
import { randomWorms } from './names';
import { everyLanguage, tn, tx } from './i18n';
import { LAND_PREFIX, ROOM_LAND } from './lands';

/** a ready-made terrain of the game folder */
export interface Level { path: string; name: string; group: string }
/** one of the player's own terrains kept in this browser (lands.ts landsForMenu): its key my:<id>, its name, and
 *  whether it is light enough to be sent to an online room */
export interface OwnLand { key: string; name: string; online: boolean }
export interface MenuState {
  match: Match;
  /** a Level's path, an OwnLand's key, '' for the terrain of the game folder's own data/land.dat, or in a room
   *  ROOM_LAND for the room's terrain this page holds (RoomView.land) */
  level: string;
  /** how loud the music is, 0 (none) to 100 */
  music: number;
  /** the scheme: a rules file (Options/x.opt) and a weapons file (Weapons/x.wep) of the game folder, or '' for
   *  those the game folder's own Data/game.dat holds (only what a folder without such files is left with) */
  rules: string;
  weapons: string;
  /** the picture: its size, zooming, smoothing, blood (display.ts) */
  display: DisplayState;
}
export interface SchemeChoice { path: string; name: string; /** the original front end's own "Default" scheme */ builtIn?: boolean }
/** The page's viewport in device pixels, as it is now: what the picture fills when the game starts (the stage
 *  covers the viewport), so a picture of this shape has no bars beside it.  Not the screen: a browser window
 *  is wider for its height than the screen it is on. */
export const screenPixels = (): [number, number] => {
  const r = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return [Math.round(screen.width * r), Math.round(screen.height * r)];
};
export const viewportPixels = (): [number, number] => {
  const r = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return [Math.round(window.innerWidth * r), Math.round(window.innerHeight * r)];
};
/** The same in CSS pixels: what the picture is sized by when it is played by touch (display.ts) */
export const viewportCss = (): [number, number] => [window.innerWidth, window.innerHeight];
/** whether the device's main pointer is a finger */
export const coarsePointer = () => matchMedia('(pointer: coarse)').matches;

const KEY = 'w2.menu.v1';
const NAMES = [
  ['Ruda', 'Pepa', 'Franta', 'Lojza', 'Venca', 'Tonda', 'Jarda', 'Karel'],
  ['Bit', 'Byte', 'Chip', 'Pixel', 'Kernel', 'Cache', 'Stack', 'Heap'],
  ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si', 'Octave'],
  ['North', 'East', 'South', 'West', 'Zenith', 'Nadir', 'Dawn', 'Dusk'],
  ['Oak', 'Birch', 'Pine', 'Elm', 'Ash', 'Yew', 'Fir', 'Lime'],
  ['Iron', 'Zinc', 'Tin', 'Lead', 'Gold', 'Neon', 'Argon', 'Boron'],
];
const TEAM_NAMES = ['Player 1', 'Computer', 'Team 3', 'Team 4', 'Team 5', 'Team 6'];
/** A new team's name in the page's language, when the game's font has its letters (gamedat.ts); else English.
 *  Team i's name in every language: what localizeDefaults takes for a name nobody chose. */
const teamNameIn = (i: number): [string, ...unknown[]] => i === 0 ? [tn('Player {0}'), 1] : i === 1 ? [tn('Computer##team')] : [tn('Team {0}'), i + 1];
const teamName = (i: number) => nameOr(tx(...teamNameIn(i)), TEAM_NAMES[i]);
/** the teams' colours, in the order the game gives them (read off its screen in a match of six teams) */
export const TEAM_COLOURS = ['#ff8585', '#8f8fff', '#84f084', '#f5ef7c', '#ff85ff', '#84f1f1'];
/** the menu's name for the terrain of the game folder's own Data/land.dat: the one the original game made last */
export const LAST_TERRAIN = tn('The original game\'s last terrain');
const CONTROLS: [Control, string][] = [['human', tn('Human')], ['easy', tn('Computer: easy')], ['good', tn('Computer: good')], ['hard', tn('Computer: hard')]];

/** the worms' names a new team number i (from 0) starts with */
export const defaultWorms = (i: number): string[] => NAMES[i % NAMES.length].slice();
const newTeam = (i: number): Team => ({ name: teamName(i), control: i === 0 ? 'human' : 'good', worms: NAMES[i].slice() });
export function defaultState(): MenuState {
  return { match: { teams: [newTeam(0), newTeam(1)], wormsPerTeam: 4, energy: 100, turnTime: 45, roundTime: 900, roundsToWin: 1 }, level: '', music: 50, rules: '', weapons: '',
           display: defaultDisplay() };
}
/** what was kept, as far as it is still a match the menu can show */
export function loadState(): MenuState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as MenuState | null;
    if (s && Array.isArray(s.match?.teams) && s.match.teams.length >= 2 && s.match.teams.length <= MAX_TEAMS
        && s.match.teams.every(t => typeof t.name === 'string' && Array.isArray(t.worms) && CONTROLS.some(c => c[0] === t.control))) {
      const d = defaultState().match;
      for (const k of ['wormsPerTeam', 'energy', 'turnTime', 'roundTime', 'roundsToWin'] as const) if (typeof s.match[k] !== 'number') s.match[k] = d[k];
      for (const t of s.match.teams) t.speech = cleanSpeech(t.speech);
      return { match: s.match, level: typeof s.level === 'string' ? s.level : '', music: typeof s.music === 'number' && s.music >= 0 && s.music <= 100 ? s.music : 50,
               rules: typeof s.rules === 'string' ? s.rules : '', weapons: typeof s.weapons === 'string' ? s.weapons : '',
               display: displayFrom(s.display) };
    }
  } catch { /* nothing kept, or not ours */ }
  return defaultState();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
function select(options: [string, string][], value: string, label: string, onChange: (v: string) => void, disabled = false) {
  const s = el('select', { ariaLabel: label, disabled });
  for (const [v, text] of options) s.append(el('option', { value: v, textContent: text, selected: v === value }));
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

export interface Menu {
  /** while a match is being played round by round nothing of it can be changed */
  lock(on: boolean): void;
  state(): MenuState;
  /** the reason Play cannot start this match, or null */
  problem(): string | null;
  setLevels(levels: Level[]): void;
  /** the player's own terrains that can be played (in a room and its draft only those that can be sent there): a
   *  group of the Terrain choice after the ready-made ones */
  setLands(list: OwnLand[]): void;
  /** the schemes the game folder has, whether it has a game.dat of its own to fall back on, and how to learn a rules
   *  file's times (the menu's Turn follows the rules chosen) */
  setSchemes(rules: SchemeChoice[], weapons: SchemeChoice[], hasLast: boolean, times: (path: string) => Promise<{ roundTime: number; turnTime: number; energy: number }>): void;
  /** where the page says what the chosen rules and weapons are, and the button that compares them all
   *  (schemeinfo.ts fills them; the menu keeps them through its redrawing) */
  schemeBoxes: { rules: HTMLElement; weapons: HTMLElement; compare: HTMLButtonElement };
  /** the sound banks the game folder has (the folders of Data/Wav/Speech): a team's voices */
  setVoices(banks: string[], hear: (bank: string) => void): void;
  set(s: MenuState): void;
  /** In a room of the lobby (online.ts), or null when in none.  Every team is then one of the room's players'
   *  (people play each other there: no team of the computer's): its `player` is that member's number in the
   *  room, and the host chooses among them.  Whoever is not the host sees the match and cannot change it (the
   *  picture's settings stay their own).  Nothing of a room is kept in this browser: the menu kept is the one
   *  from before the room. */
  setRoom(r: RoomView | null): void;
  /** which letters the game's font has is known now (gamedat.ts setNameCodePage): a team still called what a new
   *  team is called, in any language, gets the name in the page's language */
  localizeDefaults(): void;
}
/** the room's members, this page's number among them, whether it is the host, and what the match's panel is
 *  called.  Before there is a room (the Online tab's match of one's own room) the one "member" is oneself. */
export interface RoomView {
  players: { id: number; name: string }[]; me: number; host: boolean; title?: string;
  /** no room yet: the one team is one's own, and there is nobody to give a team to or to add one for */
  draft?: boolean;
  /** the name of the room's terrain this page holds (its host's own: a guest's, or a new host's since the author
   *  left): one choice of "My terrains", ROOM_LAND, beside the host's own terrains, a guest's only one */
  land?: string;
}

export function mountMenu(root: HTMLElement, onChange: () => void = () => {}): Menu {
  let st = loadState(), levels: Level[] = [];
  /** null until the store of one's own terrains has been read (the kept menu may name one of them before that) */
  let lands: OwnLand[] | null = null;
  let rulesList: SchemeChoice[] = [], weaponsList: SchemeChoice[] = [], hasLast = true, known = false;
  let timesOf: ((path: string) => Promise<{ roundTime: number; turnTime: number; energy: number }>) | null = null;
  const schemeBoxes = { rules: el('div', { className: 'sinfo' }), weapons: el('div', { className: 'sinfo' }),
                        compare: el('button', { type: 'button', className: 'small', textContent: tx('Compare all rules and weapons'), disabled: true }) };
  let room: RoomView | null = null;
  let voices: string[] | null = null;   // null: not known yet
  let hearVoice: ((bank: string) => void) | null = null;
  /** the chosen rules' times and worm energy into the match (the menu's fields show them; they can still be
   *  changed after) */
  function takeTimes() {
    if (!st.rules || !timesOf) return;
    const path = st.rules;
    void timesOf(path).then(t => {
      if (st.rules !== path) return;
      if (t.turnTime >= 5 && t.turnTime <= 600) st.match.turnTime = t.turnTime;
      if (t.roundTime >= 0 && t.roundTime <= 3600) st.match.roundTime = t.roundTime;
      if (t.energy >= 1 && t.energy <= 500) st.match.energy = t.energy;
      render(); keep();
    }, () => { /* the file cannot be read: Play will say so */ });
  }
  /** one of the folder's schemes is always chosen: the one named, else the original front end's own "Default"
   *  (what its menus start from), else "Worms", else the first */
  const pick = (list: SchemeChoice[], now: string) => list.some(s => s.path === now) ? now
    : (list.find(s => s.builtIn) ?? list.find(s => s.name.toLowerCase() === 'worms') ?? list[0])?.path ?? '';
  const keep = () => { if (!room) try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* private mode: not kept */ } onChange(); };
  const perTeamMax = () => Math.min(WORMS, Math.floor(MAX_WORMS_IN_ALL / st.match.teams.length));

  function teamRow(t: Team, i: number) {
    // In a room (the user, 2026-12-14) a team is its player's: it has the player's name, one team each, and its
    // voices and its worms' names are that player's alone to set: the others see them but cannot change them.
    const name = room ? el('span', { className: 'tname fixed', textContent: t.name })
      : el('input', { type: 'text', value: t.name, maxLength: NAME_MAX, ariaLabel: tx('Team {0}\'s name', i + 1), className: 'tname', spellcheck: false });
    if (name instanceof HTMLInputElement) name.addEventListener('input', () => { t.name = name.value; keep(); });
    // who plays it at this computer: a person or the computer
    const who = select(CONTROLS.map(([v, w]) => [v, tx(w)] as [string, string]), t.control, tx('Who plays team {0}', i + 1), v => { t.control = v as Control; keep(); });
    // the voices: a bank that is chosen but not listed (the list not known yet) stays a choice
    const banks: [string, string][] = [['', tx('Voices: default')], ...(voices ?? []).map(b => [b, b] as [string, string])];
    if (t.speech && !banks.some(b => b[0] === t.speech)) banks.push([t.speech, t.speech]);
    const voice = select(banks, t.speech ?? '', tx('Team {0}\'s voices', i + 1), v => { t.speech = v; keep(); }, !!room && t.player !== room.me);
    voice.className = 'tvoice';
    const hear = el('button', { type: 'button', className: 'small', textContent: '▶', title: tx('Hear these voices'), ariaLabel: tx('Hear team {0}\'s voices', i + 1), disabled: !hearVoice });
    hear.addEventListener('click', () => hearVoice?.(t.speech ?? ''));
    const worms = el('details', {}, el('summary', { textContent: tx('worms') }));
    const grid = el('div', { className: 'worms' });
    for (let w = 0; w < WORMS; w++) {
      const inp = el('input', { type: 'text', value: t.worms[w] ?? '', maxLength: NAME_MAX, ariaLabel: tx('Team {0}, worm {1}', i + 1, w + 1), spellcheck: false, placeholder: nameOr(tx('Worm {0}', w + 1), `Worm ${w + 1}`),
                                disabled: !!room && t.player !== room.me });   // in a room: its player's alone to name
      inp.addEventListener('input', () => { t.worms[w] = inp.value; keep(); });
      grid.append(inp);
    }
    // other names for all eight, drawn at random, none of them another team's worm
    const dice = el('button', { type: 'button', className: 'small', textContent: tx('Random names'), ariaLabel: tx('Random names for team {0}\'s worms', i + 1), disabled: !!room && t.player !== room.me });
    dice.addEventListener('click', () => { t.worms = randomWorms(WORMS, Math.random, st.match.teams.filter(o => o !== t).flatMap(o => o.worms)); render(); keep(); });
    worms.append(grid, el('p', { className: 'dice' }, dice));
    const del = el('button', { type: 'button', className: 'small', textContent: tx('Remove'), ariaLabel: tx('Remove team {0}', i + 1), disabled: st.match.teams.length <= 2 });
    del.addEventListener('click', () => { st.match.teams.splice(i, 1); render(); keep(); });
    if (room) { who.hidden = true; del.hidden = true; }
    const li = el('li', { className: 'team' }, el('div', { className: room ? 'trow own' : 'trow' }, name, who, el('span', { className: 'tvoicebox' }, voice, hear), del), worms);
    li.style.setProperty('--team', TEAM_COLOURS[i] ?? TEAM_COLOURS[0]);
    return li;
  }

  function render() {
    const m = st.match;
    // The menu is made anew each time, also when somebody else changed something (in a room: another player's
    // voices or worms): whoever is typing in one of its fields keeps the cursor.  A field is known again by
    // its label.
    const at = document.activeElement instanceof HTMLElement && root.contains(document.activeElement) ? document.activeElement : null;
    const label = at?.getAttribute('aria-label') ?? null;
    const caret = at instanceof HTMLInputElement ? [at.selectionStart, at.selectionEnd, at.selectionDirection] as const : null;
    const opened = [...root.querySelectorAll<HTMLDetailsElement>('.team details')].map(d => d.open);   // the worms' boxes that are open
    m.wormsPerTeam = Math.min(m.wormsPerTeam, perTeamMax());
    const list = el('ul', { className: 'teams' }, ...m.teams.map(teamRow));
    const add = el('button', { type: 'button', className: 'small', textContent: tx('Add a team'), disabled: m.teams.length >= MAX_TEAMS });
    add.addEventListener('click', () => { m.teams.push(newTeam(m.teams.length)); render(); keep(); });
    const nums = (from: number, to: number, unit = '') => Array.from({ length: to - from + 1 }, (_, k) => [String(from + k), `${from + k}${unit}`] as [string, string]);
    const pick = (vals: number[], unit: string, cur: number) => [...new Set([...vals, cur])].sort((a, b) => a - b).map(v => [String(v), `${v}${unit}`] as [string, string]);
    const field = (label: string, control: HTMLElement) => el('label', { className: 'field' }, el('span', { textContent: label }), control);
    const levelOpts = el('select', { ariaLabel: tx('Terrain') });
    levelOpts.append(el('option', { value: '', textContent: tx(LAST_TERRAIN), selected: !st.level }));
    for (const g of [...new Set(levels.map(l => l.group))]) {
      const og = el('optgroup', { label: tx(g) });
      for (const l of levels.filter(x => x.group === g)) og.append(el('option', { value: l.path, textContent: l.name, selected: l.path === st.level }));
      levelOpts.append(og);
    }
    // one's own terrains after them: a room (and its draft) gets only those that can be sent to it, whoever joined
    // a room none (the match is the host's).  The room's terrain this page holds is one choice more there, in a
    // room only; until it is unpacked (or when it was refused) it has no name of its own.
    const inRoom = !!room && !room.draft, mine = (lands ?? []).filter(l => !room || (room.host && l.online)), own = st.level.startsWith(LAND_PREFIX);
    const held = inRoom && (room!.land !== undefined || st.level === ROOM_LAND) ? room!.land ?? tx('The room\'s terrain') : null;
    if (mine.length || held !== null) {
      const og = el('optgroup', { label: tx('My terrains') });
      for (const l of mine) og.append(el('option', { value: l.key, textContent: l.name, selected: l.key === st.level }));
      if (held !== null) og.append(el('option', { value: ROOM_LAND, textContent: held, selected: st.level === ROOM_LAND }));
      levelOpts.append(og);
    }
    if (st.level === ROOM_LAND && !inRoom) st.level = '';                                   // gone with the room
    if (st.level && !own && st.level !== ROOM_LAND && levels.length && !levels.some(l => l.path === st.level)) st.level = '';   // a level that is gone
    if (own && lands && !mine.some(l => l.key === st.level)) st.level = '';                 // one's own that is gone
    levelOpts.addEventListener('change', () => { st.level = levelOpts.value; keep(); });
    add.hidden = !!room;                                 // a room's teams are its players: one each
    const matchPanel = el('section', { className: 'panel' },
      el('h2', { textContent: room ? room.title ?? tx('the room\'s match') : tx('match') }),
      ...(room ? [el('p', { className: 'note yours', textContent: room.draft ? tx('Your team has your name; choose its voices and its worms\' names. Whoever joins gets a team under their own name and chooses their own voices.')
        : tx('Every player has a team under their name, and sets its voices and its worms\' names themselves.') })] : []), list, add,
      el('div', { className: 'fields' },
        field(tx('Worms per team'), select(nums(1, perTeamMax()), String(m.wormsPerTeam), tx('Worms per team'), v => { m.wormsPerTeam = +v; keep(); })),
        field(tx('Energy'), select(pick([50, 100, 150, 200], '', m.energy), String(m.energy), tx('Energy of a worm'), v => { m.energy = +v; keep(); })),
        field(tx('Turn'), select(pick([15, 20, 30, 45, 60, 90], ' s', m.turnTime), String(m.turnTime), tx('Turn time'), v => { m.turnTime = +v; keep(); })),
        field(tx('Rounds to win'), select(nums(1, 9), String(m.roundsToWin), tx('Rounds a team must win'), v => { m.roundsToWin = +v; keep(); })),
      ),
      el('div', { className: 'fields' },
        field(tx('Terrain'), levelOpts),
        field(tx('Music'), select([['0', tx('Off')], ['25', tx('Quiet')], ['50', tx('Medium')], ['75', tx('Loud')], ['100', tx('Full##music')]].map(([v, t]) => [v, t] as [string, string])
          .concat([0, 25, 50, 75, 100].includes(st.music) ? [] : [[String(st.music), `${st.music} %`]]), String(st.music), tx('Music volume'), v => { st.music = +v; keep(); })),
      ),
      el('div', { className: 'fields' },
        field(tx('Rules'), schemeSelect(rulesList, st.rules, tx('Rules'), v => { st.rules = v; keep(); takeTimes(); })),
        field(tx('Weapons'), schemeSelect(weaponsList, st.weapons, tx('Weapons'), v => { st.weapons = v; keep(); })),
      ),
      el('p', { className: 'note', textContent: !known || (rulesList.length && weaponsList.length)
        ? tx('Turn and Energy above start from the rules you choose.')
        : tx('Your game folder has no rules (Options/*.opt) or no weapons (Weapons/*.wep) to choose from.') }),
      el('div', { className: 'scheme' }, schemeBoxes.rules, schemeBoxes.weapons),
      schemeBoxes.compare,
      );
    // a guest of a room sees the host's match and cannot change it
    matchPanel.inert = !!room && !room.host;
    matchPanel.classList.toggle('guest', matchPanel.inert);
    root.replaceChildren(matchPanel, el('section', { className: 'panel' }, el('h2', { textContent: tx('picture') }),
      el('div', { className: 'fields' },
        field(tx('Size'), sizeSelect = select(screenOptions(), st.display.screen, tx('Size of the picture'), v => { st.display.screen = v as ScreenChoice; render(); keep(); })),
        // not where the browser has no full screen for a page (Safari on a phone)
        ...(document.fullscreenEnabled ? [field(tx('Full screen'), select(onOff, st.display.fullscreen ? '1' : '0', tx('Full screen while playing'), v => { st.display.fullscreen = v === '1'; render(); keep(); }))] : []),
        field(tx('Zoom'), select(onOff, st.display.zoom && st.display.screen !== 'original' ? '1' : '0', tx('Zooming'), v => { st.display.zoom = v === '1'; keep(); },
          st.display.screen === 'original')),
        field(tx('Stretched'), select([['1', tx('Smooth')], ['0', tx('Sharp pixels')]], st.display.smooth ? '1' : '0', tx('How the picture is stretched to the window'), v => { st.display.smooth = v === '1'; keep(); })),
        field(tx('Background'), select([['5', tx('Full##background')], ['3', tx('Sky only')], ['0', tx('None')]].map(([v, t]) => [v, t] as [string, string])
          .concat([0, 3, 5].includes(st.display.background) ? [] : [[String(st.display.background), tx('Level {0}', st.display.background)]]),
          String(st.display.background), tx('How much of the background is drawn'), v => { st.display.background = +v; keep(); })),
        field(tx('Touch controls'), select([['auto', tx('Automatic')], ['on', tx('Always')], ['off', tx('Never')]], st.display.touch, tx('Touch controls'),
          v => { st.display.touch = v as TouchChoice; render(); keep(); })),
      ),
      el('p', { className: 'note', textContent: st.display.screen === 'original'
        ? tx('The game as it was: 640×480, no zooming.')
        : [tx('A larger picture shows more of the terrain; "This window" is the size the window has when you press Play.'),
          ...(document.fullscreenEnabled ? [tx('Full screen: hold Esc to leave it (a short Esc is the menu of the game).')] : []),
          tx('Zoom: the mouse wheel or + and − on the number pad; End or the middle button shows all of it again.')].join(' ') }),
      ), el('section', { className: 'panel' }, el('h2', { textContent: tx('game') }),
      el('div', { className: 'fields' },
        field(tx('Computer'), select([['1', tx('Fast turns')], ['0', tx('Thinks first')]], st.display.fastCpu ? '1' : '0', tx('How the computer plays its turns'), v => { st.display.fastCpu = v === '1'; keep(); })),
        field(tx('Blood'), select(onOff, st.display.blood ? '1' : '0', tx('Red blood'), v => { st.display.blood = v === '1'; keep(); })),
      ),
    ));
    // whoever joined a room sets nothing there but their team's voices (online.ts): the picture's and the game's
    // panels are not shown, and what they hold stays as the local game has it
    if (matchPanel.inert) for (const p of [...root.children].slice(1)) (p as HTMLElement).hidden = true;
    root.querySelectorAll<HTMLDetailsElement>('.team details').forEach((d, i) => { if (opened[i]) d.open = true; });
    if (label) {
      const again = [...root.querySelectorAll<HTMLElement>('[aria-label]')].find(e => e.getAttribute('aria-label') === label);
      if (again && !(again as HTMLInputElement).disabled && !again.closest('[inert]')) {
        const box = again.closest('details');
        if (box) box.open = true;                         // the worms' names are in a box that opens
        again.focus({ preventScroll: true });
        if (caret && again instanceof HTMLInputElement) try { again.setSelectionRange(caret[0], caret[1], caret[2] ?? undefined); } catch { /* not a text field */ }
      }
    }
  }
  const onOff: [string, string][] = [['1', tx('On')], ['0', tx('Off')]];
  function screenOptions(): [string, string][] {
    return [['screen', windowLabel()], ['1920x1080', '1920×1080'], ['1280x720', '1280×720'], ['original', tx('Original (640×480)')]];
  }
  /** the first choice names the size the window gives now (it follows the window), or the screen when the game will be
   *  full screen: as chosen, and always when it is played by touch, where the browser can do it (main.ts run) */
  function windowLabel() {
    const touch = touchWanted(st.display.touch, coarsePointer()), full = st.display.fullscreen || (touch && !!document.fullscreenEnabled);
    const css: [number, number] = full ? [screen.width, screen.height] : viewportCss();
    const s = pictureSizes({ ...st.display, screen: 'screen' }, touch, css, full ? screenPixels() : viewportPixels())!;
    return `${full ? tx('Your screen') : tx('This window')} (${s.w}×${s.h})`;
  }
  let sizeSelect: HTMLSelectElement | null = null;
  window.addEventListener('resize', () => { const o = sizeSelect?.querySelector('option[value="screen"]'); if (o) o.textContent = windowLabel(); });
  function schemeSelect(list: SchemeChoice[], value: string, label: string, onChange: (v: string) => void) {
    const opts: [string, string][] = list.map(s => [s.path, s.name]);
    // nothing to choose from: not known yet, or a game folder without such files (then its game.dat's, if it has one)
    if (!list.length) opts.push(['', !known ? tx('Loading…') : hasLast ? tx('From the game folder\'s game.dat') : tx('None in your game folder')]);
    return select(opts, value, label, onChange);
  }
  render();
  return {
    lock(on) { root.inert = on; root.classList.toggle('locked', on); },
    state: () => st,
    schemeBoxes,
    problem: () => checkMatch(st.match) ?? (known && !hasLast && !(st.rules && st.weapons) ? tx('Your game folder has no rules or no weapons to play with (Options/*.opt, Weapons/*.wep).') : null),
    setSchemes(r, w, last, times) {
      rulesList = r; weaponsList = w; hasLast = last; known = true; timesOf = times;
      const rules = pick(r, st.rules), weapons = pick(w, st.weapons), changed = rules !== st.rules || weapons !== st.weapons, newRules = rules !== st.rules;
      st.rules = rules; st.weapons = weapons;
      render();
      if (changed) keep();
      if (newRules) takeTimes();
    },
    setLevels(l) { levels = l; render(); },
    setLands(l) {
      lands = l;
      const was = st.level;
      render();
      if (st.level !== was) keep();
    },
    setVoices(b, hear) {
      voices = b; hearVoice = hear;
      for (const t of st.match.teams) if (t.speech && !b.includes(t.speech)) t.speech = '';   // a bank that is gone
      render();
    },
    set(s) {
      st = { ...s, display: displayFrom(s.display) };
      // a state from elsewhere (the room's host, what was kept for online play) may name a scheme this folder lacks
      const chosen = st.rules;
      if (known) { st.rules = pick(rulesList, st.rules); st.weapons = pick(weaponsList, st.weapons); }
      render(); keep();
      if (!chosen && st.rules) takeTimes();              // a state from before the folder's schemes were known
    },
    setRoom(r) { room = r; render(); },
    localizeDefaults() {
      if (room) return;
      let changed = false;
      st.match.teams.forEach((t, i) => {
        const now = teamName(i);
        if (t.name !== now && (t.name === TEAM_NAMES[i] || everyLanguage(...teamNameIn(i)).includes(t.name))) { t.name = now; changed = true; }
      });
      render();
      if (changed) keep();
    },
  };
}
