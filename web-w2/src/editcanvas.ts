// The terrain editor's drawing surface (editor.ts holds the rest of the view): the shape being drawn, the terrain
// made of it as the game will have it (landgen.ts's dress, in the chosen theme), the pointer that draws, and the
// history.  Two canvases of the terrain's own size lie one over the other in a box that has the page's night sky
// (style.css): the lower holds the terrain, see-through where there is no ground; the upper the places where worms
// start and the brush's outline under the pointer, and takes no pointer events.
//
// Drawing must keep up with the pointer, so every step of a stroke changes the shape (shapeops.ts), dresses only
// the columns that changed (a column of the terrain depends on its own column of the shape alone) and puts only
// those on the canvas.  The history keeps a copy of the shape as it was before each change: a stroke, a fill, or
// the shape replaced as a whole (cleared, inverted, made from a picture).
import { disc, flood, stroke, type ColumnRange } from './shapeops';
import { dress, newGround, LAND_W, LAND_H, SHAPE_BYTES, type Ground, type Theme } from './landgen';

export type Tool = 'brush' | 'eraser' | 'fill';

/** the most changes that can be undone */
export const HISTORY_MAX = 30;

/** Shapes before changes (undo) and after undone ones (redo).  `push` is given the shape as it is before a change
 *  is made, `undo` and `redo` the shape as it is now; they return the shape to put in its place, or null. */
export function shapeHistory(max = HISTORY_MAX) {
  const back: Uint8Array[] = [], ahead: Uint8Array[] = [];
  return {
    push(before: Uint8Array) {
      back.push(before);
      if (back.length > max) back.shift();
      ahead.length = 0;                                    // a new change: what was undone cannot come back
    },
    undo(now: Uint8Array): Uint8Array | null {
      const s = back.pop();
      if (!s) return null;
      ahead.push(now);
      return s;
    },
    redo(now: Uint8Array): Uint8Array | null {
      const s = ahead.pop();
      if (!s) return null;
      back.push(now);
      return s;
    },
    clear() { back.length = 0; ahead.length = 0; },
    undos: () => back.length,
    redos: () => ahead.length,
  };
}

export interface EditCanvas {
  /** the shape drawn (1 = ground): changed in place, so whoever keeps it takes a copy */
  readonly shape: Uint8Array;
  /** the terrain made of the shape in the theme; null while there is no theme (nothing is shown then) */
  ground(): Ground | null;
  /** another shape to edit, with no history */
  reset(shape: Uint8Array): void;
  /** the theme the terrain is made in: the whole terrain anew; null shows nothing */
  dressIn(theme: Theme | null): void;
  /** one stroke through the points, as the pointer draws it (a fill at each point with 'fill'); one change of the
   *  history.  `erase`: as the right button (the brush erases, a fill empties) */
  paint(tool: Tool, size: number, points: [number, number][], erase?: boolean): void;
  /** the shape replaced as a whole: one change of the history; false when it is the same shape */
  replace(next: Uint8Array): boolean;
  undo(): boolean;
  redo(): boolean;
  undos(): number;
  redos(): number;
  /** the places for worms to mark on the picture */
  mark(places: [number, number][]): void;
}

export interface EditCanvasHost {
  /** the tool the left button draws with, and the brush's radius */
  tool(): { tool: Tool; size: number };
  /** the shape has changed (a step of a stroke, a fill, an undo...) */
  changed(): void;
}

const ALL: [number, number] = [0, LAND_W - 1];
const join = (a: ColumnRange, b: ColumnRange): ColumnRange => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.max(a[1], b[1])];

/** a stroke being drawn: whether it adds ground, the brush's radius, the last point, the shape before it */
interface Stroke { on: boolean; r: number; last: [number, number] | null; before: Uint8Array; changed: boolean }

export function mountEditCanvas(box: HTMLElement, h: EditCanvasHost): EditCanvas {
  const land = document.createElement('canvas'), over = document.createElement('canvas');
  for (const c of [land, over]) { c.width = LAND_W; c.height = LAND_H; }
  land.className = 'eland'; over.className = 'eover';
  over.setAttribute('aria-hidden', 'true');
  box.replaceChildren(land, over);
  const g = land.getContext('2d')!, o = over.getContext('2d')!;
  const img = g.createImageData(LAND_W, LAND_H), pix = new Uint32Array(img.data.buffer);
  /** a colour's number -> its pixel in the ImageData (RGBA in memory: a little-endian word is 0xAABBGGRR) */
  const lut = new Uint32Array(256);
  const gold = getComputedStyle(document.documentElement).getPropertyValue('--gold').trim() || '#f2c14e';
  const shape = new Uint8Array(SHAPE_BYTES), history = shapeHistory();
  let theme: Theme | null = null, ground: Ground | null = null;
  let places: [number, number][] = [], pointer: [number, number] | null = null;
  let drawing: (Stroke & { id: number }) | null = null;

  /** the columns x0..x1 of the terrain made anew from the shape and put on the canvas */
  function show(range: ColumnRange) {
    if (!range) return;
    if (!ground || !theme) { g.clearRect(0, 0, LAND_W, LAND_H); return; }
    const [x0, x1] = range, px = ground.px;
    dress(ground, shape, theme, x0, x1);
    for (let row = 0; row < px.length; row += LAND_W) {
      for (let i = row + x0, end = row + x1; i <= end; i++) pix[i] = lut[px[i]];
    }
    g.putImageData(img, 0, 0, x0, 0, x1 - x0 + 1, LAND_H);
  }

  /** the places, and the brush's outline under the pointer: drawn about as large on the page at any width */
  function drawOver() {
    o.clearRect(0, 0, LAND_W, LAND_H);
    const k = LAND_W / Math.max(1, over.clientWidth);     // the canvas's pixels per pixel of the page
    o.lineWidth = 1.5 * k;
    o.fillStyle = gold; o.strokeStyle = 'rgb(0 0 0 / 0.75)';
    for (const [x, y] of places) {
      o.beginPath(); o.arc(x, y, 3.5 * k, 0, 2 * Math.PI); o.fill(); o.stroke();
    }
    if (!pointer) return;
    const { tool, size } = h.tool(), [x, y] = pointer;
    o.beginPath();
    if (tool === 'fill') { const a = 7 * k; o.moveTo(x - a, y); o.lineTo(x + a, y); o.moveTo(x, y - a); o.lineTo(x, y + a); }
    else o.arc(x, y, size, 0, 2 * Math.PI);
    o.lineWidth = 3 * k; o.strokeStyle = 'rgb(0 0 0 / 0.55)'; o.stroke();     // dark under light: seen on any ground
    o.lineWidth = 1.5 * k; o.strokeStyle = 'rgb(255 255 255 / 0.9)'; o.stroke();
  }

  const begin = (on: boolean, r: number): Stroke => ({ on, r, last: null, before: shape.slice(), changed: false });
  /** a step of a stroke to (x, y): the shape, then the terrain's columns that changed */
  function step(s: Stroke, x: number, y: number): ColumnRange {
    const r = s.last ? stroke(shape, s.last[0], s.last[1], x, y, s.r, s.on) : disc(shape, x, y, s.r, s.on);
    s.last = [x, y];
    if (r) s.changed = true;
    return r;
  }
  function end(s: Stroke) {
    if (!s.changed) return;
    history.push(s.before);
    h.changed();
  }
  function fill(x: number, y: number, on: boolean) {
    const before = shape.slice(), r = flood(shape, x, y, on);
    if (!r) return;
    history.push(before);
    show(r);
    h.changed();
  }
  function whole(next: Uint8Array) { shape.set(next); show(ALL); h.changed(); }

  // ---- the pointer: the left button draws with the tool, the right one erases (a fill empties)
  /** the pointer's place on the terrain's pixels (outside the picture too: a stroke may begin there) */
  const at = (e: PointerEvent, b: DOMRect): [number, number] =>
    [Math.round((e.clientX - b.left) * LAND_W / b.width), Math.round((e.clientY - b.top) * LAND_H / b.height)];
  land.addEventListener('pointerdown', e => {
    if (drawing || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault();
    const { tool, size } = h.tool(), [x, y] = pointer = at(e, land.getBoundingClientRect()), erase = e.button === 2;
    if (tool === 'fill') { fill(x, y, !erase); drawOver(); return; }
    land.setPointerCapture(e.pointerId);
    drawing = { ...begin(tool === 'brush' && !erase, size), id: e.pointerId };
    const r = step(drawing, x, y);
    if (r) { show(r); h.changed(); }
    drawOver();
  });
  land.addEventListener('pointermove', e => {
    const b = land.getBoundingClientRect();
    pointer = at(e, b);
    if (drawing && e.pointerId === drawing.id) {
      const all = e.getCoalescedEvents?.() ?? [];
      let r: ColumnRange = null;
      for (const c of all.length ? all : [e]) { const [x, y] = at(c, b); r = join(r, step(drawing, x, y)); }
      if (r) { show(r); h.changed(); }
    }
    drawOver();
  });
  const stop = (e: PointerEvent) => {
    if (!drawing || e.pointerId !== drawing.id) return;
    const s = drawing;
    drawing = null;
    end(s);
  };
  land.addEventListener('pointerup', stop);
  land.addEventListener('pointercancel', stop);
  land.addEventListener('pointerleave', () => { pointer = null; drawOver(); });
  land.addEventListener('contextmenu', e => e.preventDefault());
  // A finger's stroke is no gesture of the browser's either: Chrome takes a quick one for a fling, although nothing
  // scrolls here, and the next tap (on a tool, say) only stops that fling and gives no click.
  land.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  new ResizeObserver(drawOver).observe(box);              // the marks keep their size on the page

  return {
    shape,
    ground: () => ground,
    reset(next) {
      drawing = null;
      history.clear();
      shape.set(next);
      show(ALL);
    },
    dressIn(th) {
      theme = th;
      ground = th ? newGround(th) : null;
      lut.fill(0);                                         // 0: no ground, see-through
      if (ground) {
        const p = ground.palette;
        for (let k = 1; k * 3 <= p.length; k++) lut[k] = (0xff000000 | p[k * 3 - 1] << 16 | p[k * 3 - 2] << 8 | p[k * 3 - 3]) >>> 0;
      }
      show(ALL);
    },
    paint(tool, size, points, erase = false) {
      if (drawing || !points.length) return;
      if (tool === 'fill') { for (const [x, y] of points) fill(Math.round(x), Math.round(y), !erase); return; }
      const s = begin(tool === 'brush' && !erase, size);
      for (const [x, y] of points) {
        const r = step(s, Math.round(x), Math.round(y));
        if (r) { show(r); h.changed(); }
      }
      end(s);
    },
    replace(next) {
      if (drawing || next.length !== SHAPE_BYTES || next.every((v, i) => v === shape[i])) return false;
      history.push(shape.slice());
      whole(next);
      return true;
    },
    undo() {
      const s = drawing ? null : history.undo(shape.slice());
      if (s) whole(s);
      return !!s;
    },
    redo() {
      const s = drawing ? null : history.redo(shape.slice());
      if (s) whole(s);
      return !!s;
    },
    undos: history.undos,
    redos: history.redos,
    mark(p) { places = p; drawOver(); },
  };
}
