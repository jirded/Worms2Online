// The match menu of the start page: the teams (who plays them, their worms' names), a few numbers and the terrain.
// What is chosen stays in this browser (localStorage) and becomes data\game.dat at Play (prepare.ts).
import { MAX_TEAMS, MAX_WORMS_IN_ALL, NAME_MAX, WORMS, checkMatch, cleanSpeech, type Control, type Match, type Team } from './gamedat';
import { defaultDisplay, displayFrom, sizesOf, type DisplayState, type ScreenChoice } from './display';

/** a ready-made terrain of the game folder */
export interface Level { path: string; name: string; group: string }
export interface MenuState {
  match: Match;
  /** a Level's path, or '' for the terrain of the game folder's own data/land.dat */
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
export interface SchemeChoice { path: string; name: string }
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
/** the teams' colours, in the order the game gives them (read off its screen in a match of six teams) */
export const TEAM_COLOURS = ['#ff8585', '#8f8fff', '#84f084', '#f5ef7c', '#ff85ff', '#84f1f1'];
/** the menu's name for the terrain of the game folder's own Data/land.dat: the one the original game made last */
export const LAST_TERRAIN = 'The original game\'s last terrain';
const CONTROLS: [Control, string][] = [['human', 'Human'], ['easy', 'Computer: easy'], ['good', 'Computer: good'], ['hard', 'Computer: hard']];

const newTeam = (i: number): Team => ({ name: TEAM_NAMES[i], control: i === 0 ? 'human' : 'good', worms: NAMES[i].slice() });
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
  /** the schemes the game folder has, whether it has a game.dat of its own to fall back on, and how to learn a rules
   *  file's times (the menu's Turn follows the rules chosen) */
  setSchemes(rules: SchemeChoice[], weapons: SchemeChoice[], hasLast: boolean, times: (path: string) => Promise<{ roundTime: number; turnTime: number; energy: number }>): void;
  /** where the page says what the chosen rules and weapons are, and the button that compares them all
   *  (schemeinfo.ts fills them; the menu keeps them through its redrawing) */
  schemeBoxes: { rules: HTMLElement; weapons: HTMLElement; compare: HTMLButtonElement };
  /** the sound banks the game folder has (the folders of Data/Wav/Speech): a team's voices */
  setVoices(banks: string[], hear: (bank: string) => void): void;
  set(s: MenuState): void;
}

export function mountMenu(root: HTMLElement, onChange: () => void = () => {}): Menu {
  let st = loadState(), levels: Level[] = [];
  let rulesList: SchemeChoice[] = [], weaponsList: SchemeChoice[] = [], hasLast = true, known = false;
  let timesOf: ((path: string) => Promise<{ roundTime: number; turnTime: number; energy: number }>) | null = null;
  const schemeBoxes = { rules: el('div', { className: 'sinfo' }), weapons: el('div', { className: 'sinfo' }),
                        compare: el('button', { type: 'button', className: 'small', textContent: 'Compare all rules and weapons', disabled: true }) };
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
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* private mode: not kept */ } onChange(); };
  const perTeamMax = () => Math.min(WORMS, Math.floor(MAX_WORMS_IN_ALL / st.match.teams.length));

  function teamRow(t: Team, i: number) {
    const name = el('input', { type: 'text', value: t.name, maxLength: NAME_MAX, ariaLabel: `Team ${i + 1}'s name`, className: 'tname', spellcheck: false });
    name.addEventListener('input', () => { t.name = name.value; keep(); });
    const who = select(CONTROLS, t.control, `Who plays team ${i + 1}`, v => { t.control = v as Control; keep(); });
    // the voices: a bank that is chosen but not listed (the list not known yet) stays a choice
    const banks: [string, string][] = [['', 'Voices: default'], ...(voices ?? []).map(b => [b, b] as [string, string])];
    if (t.speech && !banks.some(b => b[0] === t.speech)) banks.push([t.speech, t.speech]);
    const voice = select(banks, t.speech ?? '', `Team ${i + 1}'s voices`, v => { t.speech = v; keep(); });
    voice.className = 'tvoice';
    const hear = el('button', { type: 'button', className: 'small', textContent: '▶', title: 'Hear these voices', ariaLabel: `Hear team ${i + 1}'s voices`, disabled: !hearVoice });
    hear.addEventListener('click', () => hearVoice?.(t.speech ?? ''));
    const worms = el('details', {}, el('summary', { textContent: 'worms' }));
    const grid = el('div', { className: 'worms' });
    for (let w = 0; w < WORMS; w++) {
      const inp = el('input', { type: 'text', value: t.worms[w] ?? '', maxLength: NAME_MAX, ariaLabel: `Team ${i + 1}, worm ${w + 1}`, spellcheck: false, placeholder: `Worm ${w + 1}` });
      inp.addEventListener('input', () => { t.worms[w] = inp.value; keep(); });
      grid.append(inp);
    }
    worms.append(grid);
    const del = el('button', { type: 'button', className: 'small', textContent: 'Remove', ariaLabel: `Remove team ${i + 1}`, disabled: st.match.teams.length <= 2 });
    del.addEventListener('click', () => { st.match.teams.splice(i, 1); render(); keep(); });
    const li = el('li', { className: 'team' }, el('div', { className: 'trow' }, name, who, el('span', { className: 'tvoicebox' }, voice, hear), del), worms);
    li.style.setProperty('--team', TEAM_COLOURS[i] ?? TEAM_COLOURS[0]);
    return li;
  }

  function render() {
    const m = st.match;
    m.wormsPerTeam = Math.min(m.wormsPerTeam, perTeamMax());
    const list = el('ul', { className: 'teams' }, ...m.teams.map(teamRow));
    const add = el('button', { type: 'button', className: 'small', textContent: 'Add a team', disabled: m.teams.length >= MAX_TEAMS });
    add.addEventListener('click', () => { m.teams.push(newTeam(m.teams.length)); render(); keep(); });
    const nums = (from: number, to: number, unit = '') => Array.from({ length: to - from + 1 }, (_, k) => [String(from + k), `${from + k}${unit}`] as [string, string]);
    const pick = (vals: number[], unit: string, cur: number) => [...new Set([...vals, cur])].sort((a, b) => a - b).map(v => [String(v), `${v}${unit}`] as [string, string]);
    const field = (label: string, control: HTMLElement) => el('label', { className: 'field' }, el('span', { textContent: label }), control);
    const levelOpts = el('select', { ariaLabel: 'Terrain' });
    levelOpts.append(el('option', { value: '', textContent: LAST_TERRAIN, selected: !st.level }));
    for (const g of [...new Set(levels.map(l => l.group))]) {
      const og = el('optgroup', { label: g });
      for (const l of levels.filter(x => x.group === g)) og.append(el('option', { value: l.path, textContent: l.name, selected: l.path === st.level }));
      levelOpts.append(og);
    }
    if (st.level && levels.length && !levels.some(l => l.path === st.level)) st.level = '';   // a level that is gone
    levelOpts.addEventListener('change', () => { st.level = levelOpts.value; keep(); });
    root.replaceChildren(el('section', { className: 'panel' },
      el('h2', { textContent: 'match' }), list, add,
      el('div', { className: 'fields' },
        field('Worms per team', select(nums(1, perTeamMax()), String(m.wormsPerTeam), 'Worms per team', v => { m.wormsPerTeam = +v; keep(); })),
        field('Energy', select(pick([50, 100, 150, 200], '', m.energy), String(m.energy), 'Energy of a worm', v => { m.energy = +v; keep(); })),
        field('Turn', select(pick([15, 20, 30, 45, 60, 90], ' s', m.turnTime), String(m.turnTime), 'Turn time', v => { m.turnTime = +v; keep(); })),
        field('Rounds to win', select(nums(1, 9), String(m.roundsToWin), 'Rounds a team must win', v => { m.roundsToWin = +v; keep(); })),
      ),
      el('div', { className: 'fields' },
        field('Terrain', levelOpts),
        field('Music', select([['0', 'Off'], ['25', 'Quiet'], ['50', 'Medium'], ['75', 'Loud'], ['100', 'Full']].map(([v, t]) => [v, t] as [string, string])
          .concat([0, 25, 50, 75, 100].includes(st.music) ? [] : [[String(st.music), `${st.music} %`]]), String(st.music), 'Music volume', v => { st.music = +v; keep(); })),
      ),
      el('div', { className: 'fields' },
        field('Rules', schemeSelect(rulesList, st.rules, 'Rules', v => { st.rules = v; keep(); takeTimes(); })),
        field('Weapons', schemeSelect(weaponsList, st.weapons, 'Weapons', v => { st.weapons = v; keep(); })),
      ),
      el('p', { className: 'note', textContent: !known || (rulesList.length && weaponsList.length)
        ? 'Turn and Energy above start from the rules you choose.'
        : 'Your game folder has no rules (Options/*.opt) or no weapons (Weapons/*.wep) to choose from.' }),
      el('div', { className: 'scheme' }, schemeBoxes.rules, schemeBoxes.weapons),
      schemeBoxes.compare,
      ), el('section', { className: 'panel' }, el('h2', { textContent: 'picture' }),
      el('div', { className: 'fields' },
        field('Size', sizeSelect = select(screenOptions(), st.display.screen, 'Size of the picture', v => { st.display.screen = v as ScreenChoice; render(); keep(); })),
        field('Full screen', select(onOff, st.display.fullscreen ? '1' : '0', 'Full screen while playing', v => { st.display.fullscreen = v === '1'; render(); keep(); })),
        field('Zoom', select(onOff, st.display.zoom && st.display.screen !== 'original' ? '1' : '0', 'Zooming', v => { st.display.zoom = v === '1'; keep(); },
          st.display.screen === 'original')),
        field('Stretched', select([['1', 'Smooth'], ['0', 'Sharp pixels']], st.display.smooth ? '1' : '0', 'How the picture is stretched to the window', v => { st.display.smooth = v === '1'; keep(); })),
        field('Background', select([['5', 'Full'], ['3', 'Sky only'], ['0', 'None']].map(([v, t]) => [v, t] as [string, string])
          .concat([0, 3, 5].includes(st.display.background) ? [] : [[String(st.display.background), `Level ${st.display.background}`]]),
          String(st.display.background), 'How much of the background is drawn', v => { st.display.background = +v; keep(); })),
      ),
      el('p', { className: 'note', textContent: st.display.screen === 'original'
        ? 'The game as it was: 640×480, no zooming.'
        : 'A larger picture shows more of the terrain; "This window" is the size the window has when you press Play. Full screen: hold Esc to leave it (a short Esc is the menu of the game). Zoom: the mouse wheel or + and − on the number pad; End or the middle button shows all of it again.' }),
      ), el('section', { className: 'panel' }, el('h2', { textContent: 'game' }),
      el('div', { className: 'fields' },
        field('Computer', select([['1', 'Fast turns'], ['0', 'Thinks first']], st.display.fastCpu ? '1' : '0', 'How the computer plays its turns', v => { st.display.fastCpu = v === '1'; keep(); })),
        field('Blood', select(onOff, st.display.blood ? '1' : '0', 'Red blood', v => { st.display.blood = v === '1'; keep(); })),
      ),
    ));
  }
  const onOff: [string, string][] = [['1', 'On'], ['0', 'Off']];
  function screenOptions(): [string, string][] {
    return [['screen', windowLabel()], ['1920x1080', '1920×1080'], ['1280x720', '1280×720'], ['original', 'Original (640×480)']];
  }
  /** the first choice names the size the window gives now; it follows the window */
  function windowLabel() {
    const s = sizesOf('screen', ...(st.display.fullscreen ? screenPixels() : viewportPixels()))!;
    return `${st.display.fullscreen ? 'Your screen' : 'This window'} (${s.w}×${s.h})`;
  }
  let sizeSelect: HTMLSelectElement | null = null;
  window.addEventListener('resize', () => { const o = sizeSelect?.querySelector('option[value="screen"]'); if (o) o.textContent = windowLabel(); });
  function schemeSelect(list: SchemeChoice[], value: string, label: string, onChange: (v: string) => void) {
    const opts: [string, string][] = list.map(s => [s.path, s.name]);
    // nothing to choose from: not known yet, or a game folder without such files (then its game.dat's, if it has one)
    if (!list.length) opts.push(['', !known ? 'Loading…' : hasLast ? 'From the game folder\'s game.dat' : 'None in your game folder']);
    return select(opts, value, label, onChange);
  }
  render();
  return {
    lock(on) { root.inert = on; root.classList.toggle('locked', on); },
    state: () => st,
    schemeBoxes,
    problem: () => checkMatch(st.match) ?? (known && !hasLast && !(st.rules && st.weapons) ? 'Your game folder has no rules or no weapons to play with (Options/*.opt, Weapons/*.wep).' : null),
    setSchemes(r, w, last, times) {
      rulesList = r; weaponsList = w; hasLast = last; known = true; timesOf = times;
      // one of the folder's schemes is always chosen: the one kept, else "Worms", else the first
      const pick = (list: SchemeChoice[], now: string) => list.some(s => s.path === now) ? now : (list.find(s => s.name.toLowerCase() === 'worms') ?? list[0])?.path ?? '';
      const rules = pick(r, st.rules), weapons = pick(w, st.weapons), changed = rules !== st.rules || weapons !== st.weapons, newRules = rules !== st.rules;
      st.rules = rules; st.weapons = weapons;
      render();
      if (changed) keep();
      if (newRules) takeTimes();
    },
    setLevels(l) { levels = l; render(); },
    setVoices(b, hear) {
      voices = b; hearVoice = hear;
      for (const t of st.match.teams) if (t.speech && !b.includes(t.speech)) t.speech = '';   // a bank that is gone
      render();
    },
    set(s) { st = { ...s, display: displayFrom(s.display) }; render(); keep(); },
  };
}
