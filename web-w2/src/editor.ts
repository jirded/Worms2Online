// The terrain editor (the view "editor", opened from "My terrains"): a player draws the shape of a terrain's
// ground and sees at once the terrain the game will have, in a theme of the game folder; then saves it among the
// terrains kept in this browser (lands.ts), and may go on to play it at this computer.  The drawing surface (the
// picture, the pointer, the history) is editcanvas.ts's; here are the tools, the terrain's name, theme, water and
// cavern, the line that says what the terrain needs to be played, saving, and the question when the player leaves
// with changes not saved.  Nothing here touches the game or its save folder, and nothing here starts a game.
//
// The places for worms (landgen.ts's placesOf) and the size the terrain would be sent to a room in are worked out
// a moment after the last change: a stroke changes the shape many times a second, they each take a pass over it.
import { BRUSHES, fromRgba, invert as invertShape } from './shapeops';
import { LAND_W, LAND_H, SHAPE_BYTES, PLACES_MIN, placesOf, shapeSeed, type Theme } from './landgen';
import { cleanName, NAME_MAX, ONLINE_MAX, packedBytes, packLand, type LandSource } from './landsrc';
import { landProblem, type LandStore, type StoredLand } from './lands';
import { mountEditCanvas, type Tool } from './editcanvas';
import { coarsePointer } from './menu';
import { t } from './i18n';
import { track } from './track';

/** Which colour of a picture loaded is ground: the dark one.  W2-Plus's own template for this (the game folder's
 *  template.BMP, 1920 x 696, a white field in a black frame with its size written on it) is drawn in black on
 *  white, and a white field taken for ground would leave the terrain no air. */
const GROUND_IS_DARK = true;
/** the places and the packed size are worked out this long after the last change */
const SETTLE_MS = 150;
const TOOLS: Tool[] = ['brush', 'eraser', 'fill'];
/** the size buttons' dots on the page, one for each of BRUSHES */
const DOTS = [4, 8, 13, 20];

/** Whether the terrain has changes not saved after a theme chosen could not be read (the theme shown before comes
 *  back).  `back`: the flag before the choice, and the count of changes just after it.  Only when nothing else has
 *  changed since (drawing goes on while a theme loads) is the flag what it was; else those changes are not saved. */
export function dirtyAfterThemeFailed(back: { changed: boolean; edits: number }, edits: number): boolean {
  return edits === back.edits ? back.changed : true;
}

export interface EditorHost {
  store: LandStore;
  /** the game folder's themes and waters */
  themes(): { name: string; path: string }[];
  waters(): string[];
  /** a theme by its Level.dir's path */
  theme(path: string): Promise<Theme>;
  /** a terrain has been saved; `play`: and it is to be played at this computer now (it can be played) */
  saved(l: StoredLand, play: boolean): void;
  /** the player has answered the question about changes not saved: the page goes where it was going */
  leave(): void;
  log(s: string): void;
}

export interface Editor {
  /** the editor on a terrain kept, or on a new one (null) */
  open(l: StoredLand | null): void;
  /** whether there are changes not saved */
  dirty(): boolean;
  /** what is shown (for scripts too): places is the number worked out last */
  state(): { name: string; theme: string; places: number; playable: boolean; packed: number; undo: number };
  /** a stroke through the points with the tool and the brush's radius, as the pointer draws one (for scripts) */
  paint(tool: Tool, size: number, points: [number, number][]): void;
  set(o: Partial<{ name: string; theme: string; water: string; cavern: boolean }>): void;
  /** saves the terrain; `play`: then plays it at this computer, when it can be played */
  save(play?: boolean): Promise<void>;
  /** the page is about to leave the editor while it is changed: asks Save / Discard / Stay (then host.leave) */
  ask(): void;
  /** for scripts: the editor's buttons */
  undo(): boolean;
  redo(): boolean;
  clear(): void;
  invert(): void;
  /** for scripts: "Load a picture" with this file */
  picture(file: Blob): Promise<void>;
  /** for scripts: resolves when the theme is there and the places and the packed size are worked out */
  settled(): Promise<void>;
}

export function mountEditor(root: HTMLElement, h: EditorHost): Editor {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (text: string, cls = 'small') => { const b = el('button', cls, text); b.type = 'button'; return b; };
  const field = (label: string, input: HTMLElement, cls = 'field') => { const l = el('label', cls); l.append(el('span', '', label), input); return l; };

  // the head: the title, and Save / Save and play
  const head = el('div', 'mhead'), acts = el('div', 'lbuttons');
  const saveBtn = button(t('Save')), playBtn = button(t('Save and play'), 'small strong');
  acts.append(saveBtn, playBtn);
  head.append(el('h2', '', t('terrain editor')), acts);

  // what the terrain is: its name, theme, water and whether it is a cavern
  const fields = el('div', 'fields efields');
  const nameIn = el('input'), themeSel = el('select'), waterSel = el('select'), cave = el('input');
  nameIn.type = 'text'; nameIn.maxLength = NAME_MAX; nameIn.autocomplete = 'off'; nameIn.spellcheck = false;
  cave.type = 'checkbox';
  const caveLabel = el('label', 'echeck');
  caveLabel.append(cave, el('span', '', t('Cavern')));
  fields.append(field(t('Name'), nameIn), field(t('Theme'), themeSel), field(t('Water'), waterSel), caveLabel);

  // the tools: what the left button draws with and how large, then the history and the whole shape
  const bar = el('div', 'etools');
  const group = (label: string | null, ...items: HTMLElement[]) => {
    const d = el('div', 'egroup');
    if (label) { d.setAttribute('role', 'group'); d.setAttribute('aria-label', label); }
    d.append(...items);
    bar.append(d);
  };
  const toolBtns = TOOLS.map(k => button(k === 'brush' ? t('Brush') : k === 'eraser' ? t('Eraser') : t('Fill')));
  const sizeBtns = BRUSHES.map((_, i) => {
    const b = button('', 'small esize'), dot = el('span', 'edot');
    b.title = t('Brush size {0}', i + 1);
    b.setAttribute('aria-label', b.title);
    dot.style.setProperty('--d', `${DOTS[i]}px`);
    b.append(dot);
    return b;
  });
  const undoBtn = button(t('Undo')), redoBtn = button(t('Redo'));
  const clearBtn = button(t('Clear all')), invertBtn = button(t('Invert')), pictureBtn = button(t('Load a picture'));
  const fileIn = el('input');
  fileIn.type = 'file'; fileIn.accept = 'image/*'; fileIn.hidden = true;
  group(t('Tools'), ...toolBtns);
  group(t('Brush size'), ...sizeBtns);
  group(null, undoBtn, redoBtn);
  group(null, clearBtn, invertBtn, pictureBtn, fileIn);

  // the picture, and under it what the terrain needs to be played and what has just happened
  const box = el('div', 'ebox');
  const line = el('p', 'note eline'), only = el('p', 'note eonly', t('Local play only: too detailed to send to a room.'));
  const msg = el('p', 'note emsg');
  only.hidden = true;
  msg.setAttribute('aria-live', 'polite');
  const hint = el('p', 'note ehint', coarsePointer() ? t('Draw with a finger: Brush adds ground, Eraser takes it away, Fill fills a closed space.')
    : t('Left mouse button: the chosen tool. Right button: erase (with Fill, empty the ground under the pointer).'));
  root.replaceChildren(head, fields, bar, box, line, only, msg, hint);

  // leaving with changes not saved asks first
  const dlg = el('dialog'), dtitle = el('h2'), dacts = el('div', 'actions');
  const stayBtn = button(t('Stay'), ''), dropBtn = button(t('Discard'), 'danger'), keepBtn = button(t('Save'), 'strong');
  dlg.id = 'editdlg'; dtitle.id = 'editdlg-title'; dlg.setAttribute('aria-labelledby', dtitle.id);
  dacts.append(stayBtn, dropBtn, keepBtn);
  dlg.append(dtitle, el('p', 'note', t('Changes that are not saved are lost when you leave the editor.')), dacts);
  document.body.append(dlg);

  /** the terrain kept under this id (null: not saved yet); whether it has changes not saved, and how many changes
   *  there have been (a save tells by it whether something changed while it was writing) */
  let id: string | null = null, changed = false, edits = 0, saving = false;
  /** how many times a terrain has been opened: a save still writing when another is opened leaves the editor be */
  let opened = 0;
  let tool: Tool = 'brush', size = BRUSHES[1];
  /** the theme chosen, and the one the picture is made in (null: none yet); whether the chosen one cannot be read */
  let themeName = '', shownTheme: string | null = null, themeBad = false, water = '';
  let loads = 0, loading: Promise<void> = Promise.resolve();
  /** the places worked out last, whether for the shape as it is now; the packed size worked out last */
  let places: [number, number][] = [], fresh = false, packed = 0, timer = 0, packs = 0, packing: Promise<void> = Promise.resolve();

  const canvas = mountEditCanvas(box, { tool: () => ({ tool, size }), changed: shapeChanged });

  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  function say(s: string, bad = false) { msg.textContent = s; msg.classList.toggle('bad', bad); }
  function touch() { changed = true; edits++; }
  function source(): LandSource {
    return { name: cleanName(nameIn.value), theme: themeName, water, cavern: cave.checked, shape: canvas.shape.slice() };
  }

  /** why the terrain cannot be played as it is now, or null; the places worked out last count */
  function problem(): string | null {
    const src = { name: '', theme: themeName, water, cavern: false, shape: canvas.shape };
    const names = h.themes().map(x => x.name), waters = h.waters();
    const missing = landProblem(src, PLACES_MIN, names, waters);           // the game folder's part
    if (missing) return missing;
    if (!canvas.ground()) return themeBad ? t('The theme "{0}" cannot be read.', themeName) : null;
    return landProblem(src, places.length, names, waters);
  }
  function showLine() {
    const why = problem(), waiting = !why && !canvas.ground();
    line.textContent = waiting ? t('Loading…') : why ?? t('{0} places for worms', places.length);
    line.classList.toggle('bad', !!why);
    only.hidden = waiting || packed <= ONLINE_MAX;
  }
  function historyButtons() {
    undoBtn.disabled = !canvas.undos();
    redoBtn.disabled = !canvas.redos();
  }
  function buttons() {
    historyButtons();
    saveBtn.disabled = playBtn.disabled = saving;
    toolBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(TOOLS[i] === tool)));
    sizeBtns.forEach((b, i) => { b.setAttribute('aria-pressed', String(BRUSHES[i] === size)); b.disabled = tool === 'fill'; });
  }

  // ---- the places and the packed size, a moment after the last change
  function shapeChanged() {
    touch();
    fresh = false;
    clearTimeout(timer);
    timer = window.setTimeout(work, SETTLE_MS);
    historyButtons();
  }
  function work() {
    clearTimeout(timer); timer = 0;
    const ground = canvas.ground();
    if (!ground) return;                                   // no theme yet: when it comes
    places = placesOf(ground, shapeSeed(canvas.shape));
    fresh = true;
    canvas.mark(places);
    const n = ++packs;
    packing = packLand(source()).then(text => { if (n === packs) packed = packedBytes(text); },
      e => h.log(`[page] the editor: the terrain cannot be packed: ${e}`)).then(showLine);
    showLine();
  }

  // ---- the theme: the picture keeps the one before while another loads, and drawing goes on meanwhile
  function useTheme(name: string, back: { name: string; changed: boolean; edits: number } | null) {
    themeName = name; themeSel.value = name; themeBad = false;
    const th = h.themes().find(x => x.name === name), n = ++loads;
    showLine();
    if (!th) { loading = Promise.resolve(); return; }
    loading = h.theme(th.path).then(got => {
      if (n !== loads) return;
      shownTheme = name;
      canvas.dressIn(got);
      work();
    }, e => {
      if (n !== loads) return;
      h.log(`[page] the editor: the theme ${th.path} cannot be read: ${e}`);
      say(t('The theme "{0}" cannot be read.', name), true);
      if (back) { themeName = back.name; themeSel.value = back.name; changed = dirtyAfterThemeFailed(back, edits); }   // the one shown
      else themeBad = true;
      showLine();
    });
  }
  function chooseTheme(name: string) {
    const th = h.themes().find(x => same(x.name, name));
    if (!th || th.name === themeName) { themeSel.value = themeName; return; }
    const was = changed;
    touch();
    say('');
    useTheme(th.name, shownTheme !== null ? { name: shownTheme, changed: was, edits } : null);
  }
  function chooseWater(name: string) {
    const w = h.waters().find(x => same(x, name));
    if (!w || w === water) { waterSel.value = water; return; }
    water = w; waterSel.value = w;
    touch();
    showLine();
  }
  const options = (sel: HTMLSelectElement, names: string[]) =>
    sel.replaceChildren(...names.map(n => { const o = el('option', '', n); o.value = n; return o; }));

  // ---- saving, and leaving with changes not saved
  async function save(play = false) {
    if (saving) return;
    saving = true; buttons(); say('');
    const o = opened;
    await loading;                                         // a theme chosen: its places decide whether it plays
    if (o !== opened) return;                              // another terrain was opened meanwhile
    if (!fresh) work();
    const src = source(), at = edits;
    let l: StoredLand;
    try { l = await h.store.save(id, src); }
    catch (e) {
      h.log(`[page] the editor: "${src.name}" not saved: ${e}`);
      if (o !== opened) return;
      saving = false; buttons();
      say(t('The browser did not let the page change your terrains.'), true);
      return;
    }
    track('terrain-save', { theme: src.theme, cavern: src.cavern ? 'yes' : 'no', play: play ? 'yes' : 'no' });
    if (o !== opened) { h.log(`[page] the editor: "${l.src.name}" saved as ${l.id}`); h.saved(l, false); return; }
    id = l.id;
    if (edits === at) { changed = false; nameIn.value = l.src.name; }
    saving = false; buttons();
    const why = problem();
    h.log(`[page] the editor: "${l.src.name}" saved as ${l.id}: ${places.length} places, ${l.packed} bytes packed${why ? `; ${why}` : ''}`);
    if (play && why) say(`${t('Saved.')} ${why}`, true); else say(t('Saved.'));
    h.saved(l, play && !why);
  }
  function ask() {
    if (dlg.open) return;
    dtitle.textContent = t('Save the changes to "{0}"?', cleanName(nameIn.value));
    dlg.showModal();
  }
  stayBtn.addEventListener('click', () => dlg.close());
  dropBtn.addEventListener('click', () => {
    dlg.close();
    changed = false;
    h.log(`[page] the editor: the changes to "${cleanName(nameIn.value)}" are discarded`);
    h.leave();
  });
  keepBtn.addEventListener('click', () => {
    dlg.close();
    void save().then(() => { if (!changed) h.leave(); });     // not saved: the editor stays and says why
  });
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });   // a click beside the dialog's box
  window.addEventListener('beforeunload', e => { if (changed) { e.preventDefault(); e.returnValue = ''; } });

  // ---- the shape as a whole
  function undo() { const ok = canvas.undo(); buttons(); return ok; }
  function redo() { const ok = canvas.redo(); buttons(); return ok; }
  function clear() { canvas.replace(new Uint8Array(SHAPE_BYTES)); buttons(); }
  function invert() { const s = canvas.shape.slice(); invertShape(s); canvas.replace(s); buttons(); }
  /** a picture of any size, stretched to the terrain's, its dark pixels the ground */
  async function picture(file: Blob) {
    say('');
    let bmp: ImageBitmap;
    try { bmp = await createImageBitmap(file); }
    catch (e) { h.log(`[page] the editor: not a picture: ${e}`); say(t('The browser cannot read this file as a picture.'), true); return; }
    const c = document.createElement('canvas');
    c.width = LAND_W; c.height = LAND_H;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0, LAND_W, LAND_H);
    h.log(`[page] the editor: a picture of ${bmp.width}x${bmp.height} loaded`);
    bmp.close();
    canvas.replace(fromRgba(g.getImageData(0, 0, LAND_W, LAND_H).data, GROUND_IS_DARK));
    buttons();
  }

  // ---- the controls
  saveBtn.addEventListener('click', () => void save());
  playBtn.addEventListener('click', () => void save(true));
  toolBtns.forEach((b, i) => b.addEventListener('click', () => { tool = TOOLS[i]; buttons(); }));
  sizeBtns.forEach((b, i) => b.addEventListener('click', () => { size = BRUSHES[i]; buttons(); }));
  undoBtn.addEventListener('click', () => void undo());
  redoBtn.addEventListener('click', () => void redo());
  clearBtn.addEventListener('click', clear);
  invertBtn.addEventListener('click', invert);
  pictureBtn.addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', () => {
    const f = fileIn.files?.[0];
    fileIn.value = '';                                     // the same file can be chosen again
    if (f) void picture(f);
  });
  nameIn.addEventListener('input', touch);
  themeSel.addEventListener('change', () => chooseTheme(themeSel.value));
  waterSel.addEventListener('change', () => chooseWater(waterSel.value));
  cave.addEventListener('change', touch);
  // Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z while the editor is shown, unless a text field has the keys
  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || dlg.open || root.offsetParent === null) return;
    const f = e.target as HTMLElement;
    if ((f instanceof HTMLInputElement && f.type === 'text') || f instanceof HTMLTextAreaElement || f.isContentEditable) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) undo();
    else if (k === 'y' || (k === 'z' && e.shiftKey)) redo();
    else return;
    e.preventDefault();
  });

  function open(l: StoredLand | null) {
    if (dlg.open) dlg.close();
    clearTimeout(timer); timer = 0;
    const src = l?.src ?? { name: t('My terrain'), theme: '', water: '', cavern: false, shape: new Uint8Array(SHAPE_BYTES) };
    const themes = h.themes(), waters = h.waters(), notes: string[] = [];
    id = l?.id ?? null; changed = false; saving = false; opened++;
    options(themeSel, themes.map(x => x.name));
    options(waterSel, waters);
    // a theme or a water the game folder lacks: the folder's first, said so; the terrain is changed by it
    let th = themes.find(x => same(x.name, src.theme))?.name, w = waters.find(x => same(x, src.water));
    if (!th && themes.length) {
      if (l) { notes.push(t('Your game folder has no theme "{0}": the terrain is shown in "{1}".', src.theme, themes[0].name)); changed = true; }
      th = themes[0].name;
    }
    if (!w && waters.length) {
      if (l) { notes.push(t('Your game folder has no water "{0}": the terrain gets "{1}".', src.water, waters[0])); changed = true; }
      w = waters[0];
    }
    water = w ?? src.water; waterSel.value = water;
    nameIn.value = src.name; cave.checked = src.cavern;
    places = []; fresh = false; packed = 0; packs++; shownTheme = null;   // a packing still under way: not for this one
    canvas.dressIn(null);                                  // nothing shown until the terrain's theme is there
    canvas.reset(src.shape);
    canvas.mark([]);
    say(notes.join(' '));
    useTheme(th ?? src.theme, null);
    buttons();
    h.log(`[page] the editor: ${l ? `"${l.src.name}" (${l.id})` : 'a new terrain'} in ${themeName}`);
  }

  buttons();
  return {
    open,
    dirty: () => changed,
    state: () => ({ name: cleanName(nameIn.value), theme: themeName, places: places.length, playable: !!canvas.ground() && !problem(), packed, undo: canvas.undos() }),
    paint(k, r, points) { canvas.paint(k, r, points); buttons(); },
    set(o) {
      if (o.name !== undefined && o.name !== nameIn.value) { nameIn.value = o.name; touch(); }
      if (o.theme !== undefined) chooseTheme(o.theme);
      if (o.water !== undefined) chooseWater(o.water);
      if (o.cavern !== undefined && o.cavern !== cave.checked) { cave.checked = o.cavern; touch(); }
    },
    save,
    ask,
    undo, redo, clear, invert, picture,
    async settled() { await loading; if (!fresh) work(); await packing; },
  };
}
