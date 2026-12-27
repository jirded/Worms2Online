// The view "My terrains": the terrains a player has drawn, kept in this browser (lands.ts), a card each with the
// generated terrain's small picture, its name and whether it can be played.  From here a terrain is begun or
// edited (the editor), copied, saved to a file, loaded from one or deleted.  Nothing here starts a game.
//
// What needs the game folder comes from the page (main.ts): a terrain's picture (landPicture of the terrain file
// made from it) and the sentence that says why it cannot be played.  Each card is shown at once and filled in when
// those come: making a terrain takes a moment the first time.  A file to load may be anybody's, so its text goes
// through unpackLand, which checks everything, and a file far larger than a terrain is refused unread.
import { landRgba, parseLand } from './land';
import { cleanName, ONLINE_MAX, unpackLand, type LandSource } from './landsrc';
import type { LandStore, StoredLand } from './lands';
import { t } from './i18n';

/** a terrain file of this page is some kilobytes: a larger file is not one */
const FILE_MAX = 1 << 20;
/** the small picture: the size of the game's own small picture of a terrain */
const PIC_W = 240, PIC_H = 87;

/** the name a terrain is saved to a file under: its letters, digits, spaces, - and _; "terrain" when none is left */
export function landFileName(name: string): string {
  return `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'terrain'}.w2land`;
}

/** A terrain file (the one made from a terrain kept here) as the list's small picture, over the page's night sky
 *  as the menu's picture of the terrain has it (terrain.ts). */
export function landPicture(file: Uint8Array): HTMLCanvasElement {
  const land = parseLand(file), full = document.createElement('canvas'), c = document.createElement('canvas');
  full.width = land.width; full.height = land.height;
  full.getContext('2d')!.putImageData(new ImageData(landRgba(land) as Uint8ClampedArray<ArrayBuffer>, land.width, land.height), 0, 0);
  c.width = PIC_W; c.height = PIC_H;
  const g = c.getContext('2d')!, css = getComputedStyle(document.documentElement);
  const sky = ['--night', '--dusk', '--horizon'].map(v => css.getPropertyValue(v).trim() || '#101430');
  const grad = g.createLinearGradient(0, 0, 0, PIC_H);
  grad.addColorStop(0, sky[0]); grad.addColorStop(0.6, sky[1]); grad.addColorStop(1, sky[2]);
  g.fillStyle = grad; g.fillRect(0, 0, PIC_W, PIC_H);
  g.imageSmoothingQuality = 'high';
  g.drawImage(full, 0, 0, PIC_W, PIC_H);
  return c;
}

/** a terrain as made with this game folder: its small picture (landPicture) and how many places for worms it has */
export interface LandPicture { canvas: HTMLCanvasElement; places: number }

export interface LandsHost {
  store: LandStore;
  /** the terrain's small picture and its places, null when it cannot be made with this game folder */
  picture(l: StoredLand): Promise<LandPicture | null>;
  /** why the terrain cannot be played with this game folder, null when it can */
  problem(l: StoredLand): Promise<string | null>;
  /** opens the editor on a terrain kept, or on a new one (null) */
  edit(id: string | null): void;
  /** the store has been changed here (the match menu lists the terrains too) */
  changed(): void;
  log(s: string): void;
}

export interface LandsView {
  /** the view is looked at: the store is listed anew */
  show(): void;
  /** for scripts: what "Save to a file" saves for a terrain listed, and under which name; null for another id */
  exportText(id: string): { name: string; text: string } | null;
  /** for scripts: a file's text loaded as "Load from a file" loads it; the sentence shown when it is refused, else null */
  importText(text: string): Promise<string | null>;
  /** for scripts: what is shown */
  state(): { ids: string[]; names: string[]; lines: string[]; pictures: number; broken: boolean; error: string; asking: string | null };
}

export function mountLands(root: HTMLElement, h: LandsHost): LandsView {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (text: string, cls = 'small') => { const b = el('button', cls, text); b.type = 'button'; return b; };
  /** the terrains as listed last; whether the store could not be read */
  let list: StoredLand[] = [], broken = false, error = '', busy = false, listing = 0, drawn = 0;
  let asking: StoredLand | null = null;
  /** the pictures made, by the terrain's text (it holds everything a picture is made from); one not made is not kept */
  const pictures = new Map<string, Promise<LandPicture | null>>();

  // the head: the title, New terrain and Load from a file (a file input hidden behind the button)
  const head = el('div', 'mhead'), acts = el('div', 'lbuttons');
  const make = button(t('New terrain'), 'small strong'), load = button(t('Load from a file'));
  const input = el('input');
  input.type = 'file'; input.accept = '.w2land'; input.hidden = true;
  acts.append(make, load, input);
  head.append(el('h2', '', t('my terrains')), acts);
  const note = el('p', 'note lnote', t('Your terrains are kept in this browser only: save one to a file to keep a copy.'));
  const bad = el('p', 'note bad');
  bad.hidden = true; bad.setAttribute('aria-live', 'polite');
  const body = el('div');                                  // the list, or the sentence that stands for it
  root.replaceChildren(head, note, bad, body);

  // deleting asks first
  const dlg = el('dialog'), dtitle = el('h2'), keep = button(t('Keep'), ''), del = button(t('Delete'), 'danger');
  const dacts = el('div', 'actions');
  dlg.id = 'landdlg'; dtitle.id = 'landdlg-title'; dlg.setAttribute('aria-labelledby', dtitle.id);
  dacts.append(keep, del);
  dlg.append(dtitle, el('p', 'note', t('A deleted terrain cannot be brought back, unless it was saved to a file.')), dacts);
  document.body.append(dlg);
  keep.addEventListener('click', () => dlg.close());
  del.addEventListener('click', () => {
    const l = asking;
    dlg.close();
    if (l) void act(() => h.store.remove(l.id), `"${l.src.name}" deleted`);
  });
  dlg.addEventListener('close', () => { asking = null; });
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });   // a click beside the dialog's box

  function say(s: string) { error = s; bad.textContent = s; bad.hidden = !s; }

  async function relist() {
    const n = ++listing;
    let got: StoredLand[] | null;
    try { got = await h.store.list(); } catch (e) { h.log(`[page] my terrains cannot be read: ${e}`); got = null; }
    if (n !== listing) return;                             // a later listing is under way
    broken = !got; list = got ?? [];
    for (const k of pictures.keys()) if (!list.some(l => l.text === k)) pictures.delete(k);
    render(n);
  }
  function render(n: number) {
    make.disabled = load.disabled = broken;
    note.hidden = broken;
    drawn = 0;
    if (broken) { body.replaceChildren(el('p', 'lempty', t('Terrains cannot be kept in this browser (a private window, or no storage for pages).'))); return; }
    if (!list.length) { body.replaceChildren(el('p', 'lempty', t('You have no terrains yet. Draw one with "New terrain", or load one from a file.'))); return; }
    const cards = list.map(card), grid = el('ul', 'lgrid');
    grid.append(...cards.map(c => c.li));
    body.replaceChildren(grid);
    void fill(n, cards);
  }
  function card(l: StoredLand) {
    const li = el('li', 'ltile'), pic = el('div', 'lpic'), canvas = el('canvas'), none = el('span', 'lnopic', t('No picture'));
    canvas.width = PIC_W; canvas.height = PIC_H;
    none.hidden = true;
    pic.append(canvas, none);
    const info = el('div', 'linfo'), name = el('h3', 'lname', l.src.name), line = el('p', 'lline');
    name.title = l.src.name;
    info.append(name, line);
    if (l.packed > ONLINE_MAX) info.append(el('p', 'lonly', t('Local play only: too detailed to send to a room.')));
    const row = el('div', 'lbuttons');
    const edit = button(t('Edit')), copy = button(t('Copy')), save = button(t('Save to a file')), remove = button(t('Delete'));
    edit.addEventListener('click', () => h.edit(l.id));
    copy.addEventListener('click', () => void act(() => h.store.save(null, { ...l.src, name: cleanName(l.src.name + ' 2') }), `"${l.src.name}" copied`));
    save.addEventListener('click', () => download(l));
    remove.addEventListener('click', () => ask(l));
    row.append(edit, copy, save, remove);
    info.append(row);
    li.append(pic, info);
    return { l, li, canvas, none, line };
  }
  function pictureOf(l: StoredLand): Promise<LandPicture | null> {
    let p = pictures.get(l.text);
    if (!p) {
      p = h.picture(l).catch(e => { h.log(`[page] my terrain "${l.src.name}" has no picture: ${e}`); return null; });
      pictures.set(l.text, p);
      void p.then(c => { if (!c && pictures.get(l.text) === p) pictures.delete(l.text); });
    }
    return p;
  }
  /** the pictures and the lines under the names, one terrain after another */
  async function fill(n: number, cards: ReturnType<typeof card>[]) {
    for (const c of cards) {
      const why = h.problem(c.l).catch(e => { h.log(`[page] my terrain "${c.l.src.name}": ${e}`); return null; });
      const [pic, problem] = await Promise.all([pictureOf(c.l), why]);
      if (n !== listing) return;                           // listed anew meanwhile: these cards are gone
      if (pic) { c.canvas.getContext('2d')!.drawImage(pic.canvas, 0, 0); drawn++; } else c.none.hidden = false;
      c.line.textContent = problem ?? (pic ? t('{0} places for worms', pic.places) : '');
      c.line.classList.toggle('bad', !!problem);
    }
  }

  /** a change to the store, one at a time: the list is shown anew, and the page is told.  Resolves to the sentence
   *  shown when the browser refused it, else null. */
  async function act(change: () => Promise<unknown>, what: string): Promise<string | null> {
    if (busy) return null;
    busy = true; say('');
    let why: string | null = null;
    try { await change(); h.log(`[page] my terrains: ${what}`); }
    catch (e) { h.log(`[page] my terrains: not ${what}: ${e}`); say(why = t('The browser did not let the page change your terrains.')); }
    busy = false;
    await relist();
    h.changed();
    return why;
  }
  function ask(l: StoredLand) {
    asking = l;
    dtitle.textContent = t('Delete "{0}"?', l.src.name);
    dlg.showModal();
  }
  function download(l: StoredLand) {
    const url = URL.createObjectURL(new Blob([l.text], { type: 'application/octet-stream' })), a = el('a');
    a.href = url; a.download = landFileName(l.src.name);
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);    // the browser has the file by then
    h.log(`[page] my terrains: "${l.src.name}" saved to a file as ${a.download}`);
  }
  async function importText(text: string): Promise<string | null> {
    let src: LandSource;
    try { src = await unpackLand(text); }
    catch (e) {
      const why = e instanceof Error ? e.message : String(e);       // unpackLand's sentences are translated
      h.log(`[page] my terrains: a file not loaded: ${why}`);
      say(why);
      return why;
    }
    return act(() => h.store.save(null, src), `"${src.name}" loaded from a file`);
  }
  async function loadFile(f: File) {
    say('');
    if (f.size > FILE_MAX) { h.log(`[page] my terrains: ${f.name} (${f.size} bytes) is too large for a terrain`); say(t('This is not a terrain file of this page.')); return; }
    let text: string;
    try { text = await f.text(); }
    catch (e) { h.log(`[page] my terrains: ${f.name} cannot be read: ${e}`); say(t('This is not a terrain file of this page.')); return; }
    await importText(text);
  }

  make.addEventListener('click', () => h.edit(null));
  load.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    input.value = '';                                      // the same file can be chosen again
    if (f) void loadFile(f);
  });

  return {
    show() { say(''); void relist(); },
    exportText(id) { const l = list.find(x => x.id === id); return l ? { name: landFileName(l.src.name), text: l.text } : null; },
    importText,
    state: () => ({
      ids: list.map(l => l.id), names: list.map(l => l.src.name),
      lines: [...root.querySelectorAll('.lline')].map(e => e.textContent ?? ''),
      pictures: drawn, broken, error, asking: asking?.src.name ?? null,
    }),
  };
}
