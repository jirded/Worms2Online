// The terrain editor's generator: a terrain's ground made from a drawn shape and a theme's two pictures, as the
// original Landgen.exe makes it, the places where the worms start, and the game's terrain file (land.dat) written
// from them.  A pure module (no DOM), integers only and nothing by chance: the same input gives the same bytes on
// every machine, so the players of a room can each make the file from the shape alone (GEN names this version of
// the rules).
// web-w2/test/landgen.test.mjs.
//
// The rules were read off the original's output, pixel for pixel, on all 41 themes of the game.  The shape is
// 1 bit a pixel, 1920 x 696, rows of 240 bytes, the lowest bit of a byte the first pixel, 1 = ground.  A theme's
// text.img (256 x 256) is the texture; grass.img's columns 0..63 are the grass strips, 64..127 the underside
// strips, as high as the picture (GH).  Of every strip column c: first[c] the row of its first coloured pixel from
// the top, last[c] the row of its lowest one (both GH when it is all empty).  For every column x and every run of
// ground y0..y1 in it:
//   1. the texture, laid as tiles from the terrain's corner: text[y mod 256][x mod 256];
//   2. the row b down to which the grass may reach and from which the underside may: a = y0 - 1, but 0 for a run
//      that starts at row 0 (so its underside starts a row lower than half way: the original does that);
//      b = a + 1 + (y1 - a + 1) div 2;
//   3. the grass (not for a run that starts at row 0): rows y0 .. min(y0 + GH, b) - 1, the strip c = x mod 64
//      laid from y0 down.  Above last[c] a coloured pixel is drawn and an empty one takes the ground away (a hole
//      too); from last[c] down the texture stays;
//   4. the underside (not for a run that reaches the last row): rows max(b, y1 - GH + 1) .. y1, the strip
//      c = 64 + x mod 64 laid so that its last row is on y1.  Above first[c] what is there stays; from first[c]
//      to above last[c] a coloured pixel is drawn and an empty one takes the ground away; from last[c] down the
//      ground is taken away.
// The two pictures may have palettes of their own (the older themes), so colours go by their RGB: they are
// numbered the texture's palette first, in its order, then grass.img's colours that are not in it.
// What the original adds by chance (girders, objects) is not made here.  The worms' places, which it throws about
// by chance too, are found by a rule of our own (placesOf), shuffled by a generator of numbers seeded from the
// shape's bytes, so they are the same on every machine as well.

import { readImg, writeImg, readDir, type Img } from './t17';

export const GEN = 1;
export const LAND_W = 1920, LAND_H = 696;
export const SHAPE_ROW = LAND_W / 8, SHAPE_BYTES = SHAPE_ROW * LAND_H;

export interface Theme { text: Img; grass: Img }

export interface Ground {
  /** LAND_W x LAND_H, row by row: the colour's number, 0 = no ground */
  px: Uint8Array;
  /** the colours, RGB: entry k - 1 is the colour number k (the texture's palette, then grass.img's new colours) */
  palette: Uint8Array;
}

/** what dress needs of a theme and does not depend on the shape, worked out once per theme */
interface Prep {
  gh: number;
  palette: Uint8Array;
  /** the colour's number of every texture pixel, 256 x 256 */
  tex: Uint8Array;
  /** of the grass and the underside: per strip column c (0..63) and strip row r, at c * gh + r, -1 take the ground
   * away, 0 leave it, k draw the colour k */
  top: Int16Array;
  under: Int16Array;
}

const preps = new WeakMap<Theme, Prep>();

function prep(theme: Theme): Prep {
  let p = preps.get(theme);
  if (p) return p;
  const { text, grass } = theme, gh = grass.height, gw = grass.width;
  const rgbs: number[] = [], numOf = new Map<number, number>();
  const numbers = (pal: Uint8Array) => {                   // a picture's palette index + 1 -> the colour's number
    const out = [0];
    for (let i = 0; i + 2 < pal.length; i += 3) {
      const rgb = pal[i] << 16 | pal[i + 1] << 8 | pal[i + 2];
      let k = numOf.get(rgb);
      if (!k) { rgbs.push(rgb); k = rgbs.length; numOf.set(rgb, k); }
      out.push(k);
    }
    return out;
  };
  const tnum = numbers(text.palette), gnum = numbers(grass.palette);
  if (rgbs.length > 255) throw new Error(`the theme has ${rgbs.length} colours: a terrain holds 255 at most`);
  const palette = new Uint8Array(rgbs.length * 3);
  rgbs.forEach((rgb, i) => palette.set([rgb >> 16, rgb >> 8 & 255, rgb & 255], i * 3));
  const tex = new Uint8Array(256 * 256);
  for (let i = 0; i < tex.length; i++) tex[i] = tnum[text.data[i]];
  const strip = (c: number, r: number) => gnum[grass.data[r * gw + c]];
  const top = new Int16Array(64 * gh), under = new Int16Array(64 * gh);
  for (let c = 0; c < 64; c++) {
    for (const [acts, sc] of [[top, c], [under, 64 + c]] as [Int16Array, number][]) {
      let first = gh, last = gh;
      for (let r = 0; r < gh; r++) if (strip(sc, r)) { if (first === gh) first = r; last = r; }
      for (let r = 0; r < gh; r++) {
        const v = strip(sc, r), drawn = v || -1;         // above last: a coloured pixel drawn, an empty one a hole
        acts[c * gh + r] = acts === top ? (r < last ? drawn : 0) : r < first ? 0 : r < last ? drawn : -1;
      }
    }
  }
  p = { gh, palette, tex, top, under };
  preps.set(theme, p);
  return p;
}

/** the theme's two pictures out of its Level.dir.  Throws with what is wrong when the generator cannot use it. */
export function themeOf(levelDir: Uint8Array): Theme {
  const files = readDir(levelDir);
  const pic = (name: string) => {
    const f = files.get(name);
    if (!f) throw new Error(`the theme has no ${name}`);
    const { bits, width, height, palette, data } = readImg(f);
    if (bits !== 8) throw new Error(`${name} has ${bits} bits a pixel, not 8`);
    return { bits, width, height, palette, data } as Img;
  };
  const text = pic('text.img'), grass = pic('grass.img');
  if (text.width !== 256 || text.height !== 256) {
    throw new Error(`text.img is ${text.width} x ${text.height}, not 256 x 256`);
  }
  if (grass.width < 128) throw new Error(`grass.img is ${grass.width} wide, less than 128`);
  const check = (name: string, i: Img, w: number) => {    // every pixel of the columns 0..w-1 a colour of the palette
    const n = i.palette.length / 3;
    for (let y = 0; y < i.height; y++) {
      for (let x = 0; x < w; x++) {
        const c = i.data[y * i.width + x];
        if (c > n) throw new Error(`${name} uses the colour ${c} of a palette of ${n}`);
        if (!c && i === text) throw new Error('text.img has pixels of no colour');
      }
    }
  };
  check('text.img', text, 256);
  check('grass.img', grass, 128);
  const theme = { text, grass };
  prep(theme);                                             // refuses a theme of too many colours
  return theme;
}

/** a ground with no ground anywhere yet, in the theme's colours */
export function newGround(theme: Theme): Ground {
  return { px: new Uint8Array(LAND_W * LAND_H), palette: prep(theme).palette.slice() };
}

/** the columns x0..x1 of the ground made anew from the shape by the rules 1-4 */
export function dress(g: Ground, shape: Uint8Array, theme: Theme, x0 = 0, x1 = LAND_W - 1): void {
  const { gh, tex, top, under } = prep(theme), px = g.px;
  for (let x = Math.max(0, x0), end = Math.min(LAND_W - 1, x1); x <= end; x++) {
    const byte = x >> 3, bit = 1 << (x & 7), tx = x & 255, sc = (x & 63) * gh;
    for (let i = x; i < px.length; i += LAND_W) px[i] = 0;
    for (let y = 0; y < LAND_H;) {
      if (!(shape[y * SHAPE_ROW + byte] & bit)) { y++; continue; }
      const y0 = y;
      while (y < LAND_H && shape[y * SHAPE_ROW + byte] & bit) y++;
      const y1 = y - 1;
      for (let r = y0; r <= y1; r++) px[r * LAND_W + x] = tex[(r & 255) << 8 | tx];
      const a = y0 > 0 ? y0 - 1 : 0, b = a + 1 + (y1 - a + 1 >> 1);
      if (y0 > 0) {
        for (let r = y0, stop = Math.min(y0 + gh, b); r < stop; r++) {
          const v = top[sc + r - y0];
          if (v) px[r * LAND_W + x] = v < 0 ? 0 : v;
        }
      }
      if (y1 < LAND_H - 1) {
        const s = y1 - gh + 1;                              // where the strip's row 0 is
        for (let r = Math.max(b, s); r <= y1; r++) {
          const v = under[sc + r - s];
          if (v) px[r * LAND_W + x] = v < 0 ? 0 : v;
        }
      }
    }
  }
}

/**
 * the game's terrain file of the ground: "LND\x1a", u32 the file's size, u32 1920, u32 696, u32 a cavern (0 / 1),
 * u32 the number of places, the places (u32 x, u32 y), u32 0, four pictures (t17.ts's IMG), then the two names
 * (a byte of length, no ending 0).  The pictures: 1 the terrain, 8 bits, its palette only the colours in use, the
 * highest number first (as the original has them; a pixel is the colour's place there + 1), and one black colour
 * when none is in use, so the picture always has a palette (the page's reader wants one); 2 and 3 the same mask
 * of where the ground is, 1 bit; 4 240 x 87, 1 bit, empty (the original leaves it empty).
 */
export function landFile(g: Ground,
  o: { theme: string; water: string; cavern: boolean; places: [number, number][] }): Uint8Array {
  const px = g.px, n = g.palette.length / 3;
  const used = new Uint8Array(n + 1);
  for (let i = 0; i < px.length; i++) used[px[i]] = 1;
  const place = new Uint8Array(n + 1), pal: number[] = [];   // the colour's number -> its place in the file's palette
  for (let k = n; k >= 1; k--) {
    if (!used[k]) continue;
    place[k] = pal.length / 3 + 1;
    pal.push(...g.palette.subarray(k * 3 - 3, k * 3));
  }
  if (!pal.length) pal.push(0, 0, 0);                      // no ground: still a palette, of one black colour
  const pic = new Uint8Array(px.length), mask = new Uint8Array(SHAPE_BYTES);
  for (let i = 0, y = 0; y < LAND_H; y++) {
    for (let x = 0; x < LAND_W; x++, i++) {
      if (!px[i]) continue;
      pic[i] = place[px[i]];
      mask[y * SHAPE_ROW + (x >> 3)] |= 1 << (x & 7);
    }
  }
  const none = new Uint8Array(0);
  const maskImg = writeImg({ bits: 1, width: LAND_W, height: LAND_H, palette: none, data: mask });
  const imgs = [writeImg({ bits: 8, width: LAND_W, height: LAND_H, palette: Uint8Array.from(pal), data: pic }),
    maskImg, maskImg, writeImg({ bits: 1, width: 240, height: 87, palette: none, data: new Uint8Array(30 * 87) })];
  const names = [`data\\level\\${o.theme}`, `data\\water\\${o.water}`];
  for (const s of names) if (s.length > 255) throw new Error(`the name "${s}" is longer than 255 characters`);
  const head = 0x18 + o.places.length * 8 + 4;
  const size = head + imgs.reduce((t, i) => t + i.length, 0) + names.reduce((t, s) => t + 1 + s.length, 0);
  const out = new Uint8Array(size);
  const put32 = (at: number, v: number) => {
    out[at] = v & 255; out[at + 1] = v >> 8 & 255; out[at + 2] = v >> 16 & 255; out[at + 3] = v >>> 24 & 255;
  };
  out.set([0x4c, 0x4e, 0x44, 0x1a]);
  put32(4, size); put32(8, LAND_W); put32(12, LAND_H); put32(16, o.cavern ? 1 : 0); put32(0x14, o.places.length);
  o.places.forEach(([x, y], i) => { put32(0x18 + i * 8, x); put32(0x1c + i * 8, y); });
  let at = head;                                           // the u32 0 after the places is already 0
  for (const i of imgs) { out.set(i, at); at += i.length; }
  for (const s of names) {
    out[at++] = s.length;
    for (let c = 0; c < s.length; c++) out[at++] = s.charCodeAt(c) & 255;
  }
  return out;
}

/** a terrain is playable with PLACES_MIN places at least (the most worms a game holds); PLACES_MAX at most */
export const PLACES_MIN = 18, PLACES_MAX = 32;

/** the seed of the places: the 32 bit FNV-1a of the shape's bytes */
export function shapeSeed(shape: Uint8Array): number {
  let h = 2166136261;
  for (let i = 0; i < shape.length; i++) h = Math.imul(h ^ shape[i], 16777619);
  return h >>> 0;
}

/** mulberry32 seeded with seed: each call the next number of 0 .. 2^32 - 1 */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = a + 0x6d2b79f5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return (t ^ t >>> 14) >>> 0;
  };
}

const PLACE_X0 = 32, PLACE_X1 = 1887, PLACE_DX = 4;      // the columns a place may be in: x0, x0 + dx, ... <= x1
const CLEAR = 40, SIDE = 10;      // the rows over an edge free of ground in its column (and SIDE px either way)
const NEAR = 12, STEP = 14;       // the ground NEAR px either way starts at most STEP rows higher or lower
const OVER = 24, APART_Y = 60;    // a place is OVER rows over its edge; places APART_Y rows apart never crowd
const GAPS = [80, 64, 48, 40, 32, 24, 16];

/** whether the column c by the side of an edge at row e (>= CLEAR) is free of ground in the rows e - CLEAR ..
 * e - STEP - 1: the ground there may start up to STEP rows higher than e (a slope) */
function clearBeside(px: Uint8Array, c: number, e: number): boolean {
  for (let i = (e - CLEAR) * LAND_W + c, end = (e - STEP) * LAND_W; i < end; i += LAND_W) if (px[i]) return false;
  return true;
}

/** whether the column c has a top edge (ground with none right over it) in the rows e - STEP .. e + STEP */
function edgeNear(px: Uint8Array, c: number, e: number): boolean {
  for (let r = Math.max(1, e - STEP), end = Math.min(LAND_H - 1, e + STEP); r <= end; r++) {
    const i = r * LAND_W + c;
    if (px[i] && !px[i - LAND_W]) return true;
  }
  return false;
}

/**
 * where the worms may start on the ground (after dress), by a rule of our own (the original throws them about by
 * chance).  A candidate is the top edge e of a run of ground in a column x (any run: in a cavern or a hole too),
 * x one of 32, 36, .. 1884, when the 40 rows over it are free of ground in its column (so e >= 40), the rows
 * e - 40 .. e - 15 in the columns x - 10 and x + 10 (the ground there may start up to 14 rows higher: a slope),
 * and the columns x - 12 and x + 12 have a top edge in the rows e - 14 .. e + 14 (no cliff and no spike); its
 * place is [x, e - 24].  The candidates, in the order of x then y, are shuffled (Fisher-Yates, mulberry32
 * seeded with seed) and taken in that order when every place taken before is at least gap away in x or 60 rows
 * in y; gap is 80, then smaller down to 16 until PLACES_MIN places are taken (the result for 16 when none gives so
 * many), and of them the first PLACES_MAX.  The editor asks after every stroke: one pass over the columns.
 */
export function placesOf(g: Ground, seed: number): [number, number][] {
  const px = g.px, cx: number[] = [], cy: number[] = [];
  for (let x = PLACE_X0; x <= PLACE_X1; x += PLACE_DX) {
    let last = -1;                                         // the column's lowest row of ground so far, -1 none
    for (let e = 0, i = x; e < LAND_H; e++, i += LAND_W) {
      if (!px[i]) continue;
      if (e - last > CLEAR && clearBeside(px, x - SIDE, e) && clearBeside(px, x + SIDE, e) &&
        edgeNear(px, x - NEAR, e) && edgeNear(px, x + NEAR, e)) {
        cx.push(x);
        cy.push(e - OVER);
      }
      last = e;
    }
  }
  const n = cx.length, order = new Int32Array(n), next = mulberry32(seed);
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = n - 1; i > 0; i--) {
    // floor(u / 2^32 * (i + 1)), exact in a double: u * (i + 1) < 2^53
    const j = Math.floor(next() * (i + 1) / 0x100000000), t = order[i];
    order[i] = order[j];
    order[j] = t;
  }
  let taken: number[] = [];
  for (const gap of GAPS) {
    taken = [];
    for (let k = 0; k < n && taken.length < PLACES_MAX; k++) {
      const c = order[k];
      let free = true;
      for (const t of taken) {
        if (Math.abs(cx[c] - cx[t]) < gap && Math.abs(cy[c] - cy[t]) < APART_Y) { free = false; break; }
      }
      if (free) taken.push(c);
    }
    if (taken.length >= PLACES_MIN) break;
  }
  return taken.map(c => [cx[c], cy[c]] as [number, number]);
}

/** a terrain from its source: the ground dressed from the shape, its places (seeded by the shape) and its file */
export function generate(src: { theme: string; water: string; cavern: boolean; shape: Uint8Array }, theme: Theme):
  { file: Uint8Array; places: [number, number][]; ground: Ground } {
  const ground = newGround(theme);
  dress(ground, src.shape, theme);
  const places = placesOf(ground, shapeSeed(src.shape));
  const file = landFile(ground, { theme: src.theme, water: src.water, cavern: src.cavern, places });
  return { file, places, ground };
}
