// The start page's picture of the terrain the match is played on: a small one beside the menu, and the same at
// its full size in a dialog when it is clicked.  The picture is the terrain file's own (land.ts reads it) over
// the page's night sky.
import { landRgba, parseLand } from './land';
import { tx } from './i18n';

export interface TerrainView {
  /** shows the terrain of this file of the game folder (null: the folder has none), named so beneath it */
  show(path: string | null, name: string): void;
  /** opens the large picture of another terrain (a room's, in the list of rooms), leaving the small one as it is */
  preview(path: string, name: string): void;
}

export function mountTerrain(load: (path: string) => Promise<Uint8Array>, log: (s: string) => void): TerrainView {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const small = $<HTMLCanvasElement>('terrain-small'), large = $<HTMLCanvasElement>('terrain-large');
  const open = $<HTMLButtonElement>('terrain-open'), dlg = $<HTMLDialogElement>('terraindlg');
  const title = $('terrain-title'), note = $('terrain-name');
  const css = getComputedStyle(document.documentElement);
  const sky = ['--night', '--dusk', '--horizon'].map(v => css.getPropertyValue(v).trim() || '#101430');
  let shown: string | null | undefined, picture: HTMLCanvasElement | null = null;

  /** the sky, and over it the terrain as large as the canvas */
  function paint(c: HTMLCanvasElement, pic: HTMLCanvasElement | null = picture) {
    const g = c.getContext('2d');
    if (!g) return;
    const grad = g.createLinearGradient(0, 0, 0, c.height);
    grad.addColorStop(0, sky[0]); grad.addColorStop(0.6, sky[1]); grad.addColorStop(1, sky[2]);
    g.fillStyle = grad; g.fillRect(0, 0, c.width, c.height);
    if (!pic) return;
    g.imageSmoothingQuality = 'high';
    g.drawImage(pic, 0, 0, c.width, c.height);
  }
  let heading = tx('terrain');
  function set(p: HTMLCanvasElement | null, text: string, head: string) {
    picture = p; heading = head;
    note.textContent = text;
    open.disabled = !p;
    paint(small);
  }
  /** a terrain file as a picture of its own size */
  async function pictureOf(path: string) {
    const land = parseLand(await load(path)), c = document.createElement('canvas');
    c.width = land.width; c.height = land.height;
    c.getContext('2d')!.putImageData(new ImageData(landRgba(land) as Uint8ClampedArray<ArrayBuffer>, land.width, land.height), 0, 0);
    return { c, cavern: land.cavern };
  }
  function large_(pic: HTMLCanvasElement, head: string) {
    title.textContent = head;
    large.width = pic.width; large.height = pic.height; paint(large, pic);
    if (!dlg.open) dlg.showModal();
  }

  open.addEventListener('click', () => { if (picture) large_(picture, heading); });
  $('terrain-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });   // a click beside the picture's box
  paint(small);

  return {
    show(path, name) {
      if (path === shown) return;
      shown = path;
      if (!path) { set(null, tx('Your game folder has no Data/land.dat: choose a terrain in the menu.'), tx('terrain')); return; }
      note.textContent = tx('Loading…');
      void pictureOf(path).then(p => {
        if (shown !== path) return;                        // another one was chosen meanwhile
        set(p.c, p.cavern ? tx('{0} (a cavern)', name) : name, name);
      }).catch(e => {
        if (shown !== path) return;
        log(`[page] the terrain's picture: ${e}`);
        set(null, tx('This terrain cannot be shown: {0}', e instanceof Error ? e.message : e), tx('terrain'));
      });
    },
    preview(path, name) {
      void pictureOf(path).then(p => large_(p.c, p.cavern ? tx('{0} (a cavern)', name) : name), e => log(`[page] the terrain's picture: ${e}`));
    },
  };
}
