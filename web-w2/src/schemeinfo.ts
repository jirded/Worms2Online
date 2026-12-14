// What the chosen rules and weapons are, in words, under the menu's two choices; and all of the game folder's
// schemes side by side in a dialog, so that a player sees what they differ in.  The words come from the files
// themselves (scheme.ts reads them).  A game folder without rules or weapons files is left with those its own
// game.dat holds (the path ''): they are read out of that file.
import { tx } from './i18n';
import { parseOpt, parseWep, rulesOfGame, rulesRows, weaponText, weaponsOf, weaponsOfGame, type Rules, type WeaponInfo } from './scheme';

export interface SchemeFiles {
  /** a file of the game folder */
  load(path: string): Promise<Uint8Array>;
  /** the game folder's game.dat as the game's own loader takes it, or null when it has none */
  lastGame(): Promise<Uint8Array | null>;
}
export interface SchemeLists { rules: { path: string; name: string }[]; weapons: { path: string; name: string }[]; hasLast: boolean }
export interface SchemeInfo {
  /** the schemes there are to choose from */
  setLists(l: SchemeLists): void;
  /** the two chosen: a file's path, or '' for those of the game folder's game.dat */
  show(rules: string, weapons: string): void;
}

const LAST = 'game.dat';
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function mountSchemeInfo(boxes: { rules: HTMLElement; weapons: HTMLElement; compare: HTMLButtonElement }, files: SchemeFiles, log: (s: string) => void): SchemeInfo {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const dlg = $<HTMLDialogElement>('schemedlg'), rulesTable = $<HTMLTableElement>('rules-table'), weaponsTable = $<HTMLTableElement>('weapons-table');
  const rulesOf = new Map<string, Promise<Rules>>(), weaponsIn = new Map<string, Promise<WeaponInfo[]>>();
  let lists: SchemeLists = { rules: [], weapons: [], hasLast: false }, chosen = { rules: '', weapons: '' }, known = false;

  const last = () => files.lastGame().then(g => { if (!g) throw new Error('the game folder has no game.dat'); return g; });
  /** whether '' (the game.dat's) is what there is of this kind: only when the folder has no files of it */
  const lastOnly = (list: { path: string }[]) => lists.hasLast && !list.length;
  function rules(path: string): Promise<Rules> {
    let p = rulesOf.get(path);
    if (!p) rulesOf.set(path, p = path ? files.load(path).then(parseOpt) : last().then(rulesOfGame));
    return p;
  }
  function weapons(path: string): Promise<WeaponInfo[]> {
    let p = weaponsIn.get(path);
    if (!p) weaponsIn.set(path, p = path ? files.load(path).then(f => weaponsOf(parseWep(f))) : last().then(weaponsOfGame));
    return p;
  }
  const nameOf = (list: { path: string; name: string }[], path: string) => path ? list.find(s => s.path === path)?.name ?? path : LAST;
  const failed = (box: HTMLElement, what: 'rules' | 'weapons', e: unknown) => {
    log(`[page] ${what}: ${e}`);
    const why = e instanceof Error ? e.message : e;
    box.replaceChildren(el('p', 'note', what === 'rules' ? tx('These rules cannot be read: {0}', why) : tx('These weapons cannot be read: {0}', why)));
  };

  function showRules(path: string) {
    if (!path && !lastOnly(lists.rules)) { boxes.rules.replaceChildren(); return; }
    void rules(path).then(r => {
      if (chosen.rules !== path) return;                   // another was chosen meanwhile
      const dl = el('dl', 'stats');
      for (const row of rulesRows(r)) { const cell = el('div'); cell.append(el('dt', '', row.label), el('dd', '', row.value)); dl.append(cell); }
      boxes.rules.replaceChildren(el('h3', '', path ? tx('Rules: {0}', nameOf(lists.rules, path)) : tx('The rules in your game folder\'s game.dat')), dl);
    }, e => { if (chosen.rules === path) failed(boxes.rules, 'rules', e); });
  }
  function showWeapons(path: string) {
    if (!path && !lastOnly(lists.weapons)) { boxes.weapons.replaceChildren(); return; }
    void weapons(path).then(list => {
      if (chosen.weapons !== path) return;
      const dl = el('dl', 'wgroups');
      /** a group of weapons as tags: the name, how many, and from when */
      const group = (label: string, ws: WeaponInfo[], count: boolean) => {
        if (!ws.length) return;
        const ul = el('ul', 'chips');
        for (const w of ws) {
          const li = el('li', '', tx(w.name));
          if (count) li.append(el('b', '', w.stock === Infinity ? '∞' : `×${w.stock}`));
          if (count && w.delay) li.append(el('small', '', tx('after {0} turns', w.delay)));
          ul.append(li);
        }
        const cell = el('div'), dd = el('dd');
        dd.append(ul); cell.append(el('dt', '', label), dd); dl.append(cell);
      };
      group(tx('From the first turn'), list.filter(w => w.stock > 0 && !w.delay), true);
      group(tx('Later'), list.filter(w => w.stock > 0 && w.delay > 0), true);
      group(tx('Only from crates'), list.filter(w => w.crate > 0 && !w.stock), false);
      if (!list.some(w => w.stock > 0)) { const cell = el('div'); cell.append(el('dt', '', tx('From the first turn')), el('dd', '', tx('Nothing'))); dl.prepend(cell); }
      boxes.weapons.replaceChildren(el('h3', '', path ? tx('Weapons: {0}', nameOf(lists.weapons, path)) : tx('The weapons in your game folder\'s game.dat')), dl);
    }, e => { if (chosen.weapons === path) failed(boxes.weapons, 'weapons', e); });
  }

  /** a table of one line per `rows` label and one column per scheme; lines in which the schemes differ stand out */
  function table(t: HTMLTableElement, heads: { name: string; chosen: boolean }[], rows: { label: string; cells: string[] }[]) {
    const head = el('tr');
    head.append(el('th'));
    for (const h of heads) head.append(el('th', h.chosen ? 'chosen' : '', h.name));
    const body = rows.map(r => {
      const tr = el('tr', r.cells.every(c => c === r.cells[0]) ? 'same' : '');
      tr.append(el('th', '', r.label));
      r.cells.forEach((c, i) => tr.append(el('td', heads[i].chosen ? 'chosen' : '', c)));
      return tr;
    });
    const thead = el('thead'), tbody = el('tbody');
    thead.append(head); tbody.append(...body);
    t.replaceChildren(thead, tbody);
  }
  async function compare() {
    const rPaths = lastOnly(lists.rules) ? [''] : lists.rules.map(s => s.path), wPaths = lastOnly(lists.weapons) ? [''] : lists.weapons.map(s => s.path);
    const settle = async <T>(p: Promise<T>) => { try { return await p; } catch (e) { log(`[page] a scheme: ${e}`); return null; } };
    const rs = await Promise.all(rPaths.map(p => settle(rules(p)))), ws = await Promise.all(wPaths.map(p => settle(weapons(p))));
    const rRows = rs.map(r => r ? new Map(rulesRows(r, true).map(x => [x.label, x.value])) : new Map<string, string>());
    const labels = [...new Set(rRows.flatMap(m => [...m.keys()]))];
    table(rulesTable, rPaths.map(p => ({ name: nameOf(lists.rules, p), chosen: p === chosen.rules })), labels.map(label => ({ label, cells: rRows.map(m => m.get(label) ?? '–') })));
    const names = ws.find(w => w)?.map(w => tx(w.name)) ?? [];
    table(weaponsTable, wPaths.map(p => ({ name: nameOf(lists.weapons, p), chosen: p === chosen.weapons })), names.map((label, i) => ({ label, cells: ws.map(w => w ? weaponText(w[i]) : '–') })));
    dlg.showModal();
    dlg.scrollTop = 0;
  }
  boxes.compare.addEventListener('click', () => { void compare().catch(e => log(`[page] the schemes compared: ${e}`)); });
  $('scheme-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

  return {
    setLists(l) { lists = l; known = true; boxes.compare.disabled = !(l.rules.length || l.weapons.length); showRules(chosen.rules); showWeapons(chosen.weapons); },
    show(r, w) {
      const again = { rules: r !== chosen.rules, weapons: w !== chosen.weapons };
      chosen = { rules: r, weapons: w };
      if (!known) return;
      if (again.rules) showRules(r);
      if (again.weapons) showWeapons(w);
    },
  };
}
