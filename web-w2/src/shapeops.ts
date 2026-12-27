// Drawing into a terrain's shape (a 1-bit picture, 1920 x 696, the lowest bit of a byte is the leftmost pixel,
// 1 = ground): a brush disc, a stroke, a flood fill, inverting, and a shape made from a picture.  The editor calls
// these at every pointer move, so a stroke works on its bounding box row by row and sets runs of bits, and the
// flood fill is a scanline fill with an explicit stack (the region can be the whole picture).  Every drawing
// function changes the shape in place and returns the columns [x0, x1] in which a pixel really changed (the caller
// redraws only those), or null when nothing changed.
import { LAND_W, LAND_H, SHAPE_ROW, SHAPE_BYTES } from './landgen';

/** the brush radii the editor offers */
export const BRUSHES = [6, 14, 30, 60];

export type ColumnRange = [number, number] | null;

export function getBit(shape: Uint8Array, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= LAND_W || y >= LAND_H) return false;
  return (shape[y * SHAPE_ROW + (x >> 3)] >> (x & 7) & 1) === 1;
}

/** the columns changed so far */
type Span = { lo: number; hi: number };

/** sets the pixels x0..x1 (inside the picture) of row y to `on`, and widens `span` by the columns that changed */
function setRun(shape: Uint8Array, y: number, x0: number, x1: number, on: boolean, span: Span): void {
  const row = y * SHAPE_ROW;
  const b0 = x0 >> 3, b1 = x1 >> 3;
  for (let b = b0; b <= b1; b++) {
    let mask = 0xff;
    if (b === b0) mask &= 0xff << (x0 & 7);
    if (b === b1) mask &= 0xff >> (7 - (x1 & 7));
    const old = shape[row + b];
    const changed = on ? ~old & mask & 0xff : old & mask;
    if (!changed) continue;
    shape[row + b] = on ? old | mask : old & ~mask;
    const lo = (b << 3) + 31 - Math.clz32(changed & -changed);
    const hi = (b << 3) + 31 - Math.clz32(changed);
    if (lo < span.lo) span.lo = lo;
    if (hi > span.hi) span.hi = hi;
  }
}

const result = (span: Span): ColumnRange => (span.lo > span.hi ? null : [span.lo, span.hi]);

/** the pixels of row y that lie within r of the segment a-b, as one interval [lo, hi] (convex), or null */
function capsuleRow(ax: number, ay: number, bx: number, by: number, r: number, y: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  const disc = (cx: number, cy: number) => {
    const dy = y - cy, rest = r * r - dy * dy;
    if (rest < 0) return;
    let w = Math.floor(Math.sqrt(rest));
    while (w * w > rest) w--;
    while ((w + 1) * (w + 1) <= rest) w++;
    if (cx - w < lo) lo = cx - w;
    if (cx + w > hi) hi = cx + w;
  };
  disc(ax, ay);
  if (ax === bx && ay === by) return lo > hi ? null : [lo, hi];
  disc(bx, by);
  // the strip between the two discs: the rectangle a +- n r, b +- n r, cut by the row
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
  const nx = -dy / len * r, ny = dx / len * r;
  const px = [ax + nx, bx + nx, bx - nx, ax - nx], py = [ay + ny, by + ny, by - ny, ay - ny];
  let slo = Infinity, shi = -Infinity;
  for (let i = 0; i < 4; i++) {
    const x1 = px[i], y1 = py[i], x2 = px[(i + 1) & 3], y2 = py[(i + 1) & 3];
    if (y1 === y2) {
      if (y === y1) { slo = Math.min(slo, x1, x2); shi = Math.max(shi, x1, x2); }
    } else if ((y - y1) * (y - y2) <= 0) {
      const x = x1 + (y - y1) * (x2 - x1) / (y2 - y1);
      if (x < slo) slo = x;
      if (x > shi) shi = x;
    }
  }
  if (slo <= shi) {
    const a = Math.ceil(slo - 1e-9), b = Math.floor(shi + 1e-9);
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  return lo > hi ? null : [lo, hi];
}

/** every pixel within r of the segment a-b (a capsule; a and b may lie outside the picture; a = b is a disc) */
export function stroke(shape: Uint8Array, ax: number, ay: number, bx: number, by: number, r: number,
  on: boolean): ColumnRange {
  const span: Span = { lo: Infinity, hi: -Infinity };
  const y0 = Math.max(0, Math.min(ay, by) - r), y1 = Math.min(LAND_H - 1, Math.max(ay, by) + r);
  for (let y = y0; y <= y1; y++) {
    const iv = capsuleRow(ax, ay, bx, by, r, y);
    if (!iv) continue;
    const x0 = Math.max(0, iv[0]), x1 = Math.min(LAND_W - 1, iv[1]);
    if (x0 <= x1) setRun(shape, y, x0, x1, on, span);
  }
  return result(span);
}

/** the pixels with (x - cx)^2 + (y - cy)^2 <= r^2 */
export function disc(shape: Uint8Array, cx: number, cy: number, r: number, on: boolean): ColumnRange {
  return stroke(shape, cx, cy, cx, cy, r, on);
}

/** the 4-connected region of pixels of the value opposite to `on` that holds (x, y) is set to `on` */
export function flood(shape: Uint8Array, x: number, y: number, on: boolean): ColumnRange {
  if (x < 0 || y < 0 || x >= LAND_W || y >= LAND_H || getBit(shape, x, y) === on) return null;
  const span: Span = { lo: Infinity, hi: -Infinity };
  const target = !on;
  /** getBit without the bounds checks, for the inner loops (the callers stay inside the picture) */
  const is = (px: number, py: number) => ((shape[py * SHAPE_ROW + (px >> 3)] >> (px & 7) & 1) === 1) === target;
  let stack = new Int32Array(4096), top = 0;
  const push = (px: number, py: number) => {
    if (top + 2 > stack.length) { const bigger = new Int32Array(stack.length * 2); bigger.set(stack); stack = bigger; }
    stack[top++] = px; stack[top++] = py;
  };
  /** seeds one point for each run of target pixels in row ny between l and r */
  const seed = (ny: number, l: number, r: number) => {
    if (ny < 0 || ny >= LAND_H) return;
    let inRun = false;
    for (let px = l; px <= r; px++) {
      const t = is(px, ny);
      if (t && !inRun) push(px, ny);
      inRun = t;
    }
  };
  push(x, y);
  while (top > 0) {
    const sy = stack[--top], sx = stack[--top];
    if (!is(sx, sy)) continue; // filled meanwhile through another seed
    let l = sx, r = sx;
    while (l > 0 && is(l - 1, sy)) l--;
    while (r < LAND_W - 1 && is(r + 1, sy)) r++;
    setRun(shape, sy, l, r, on, span);
    seed(sy - 1, l, r);
    seed(sy + 1, l, r);
  }
  return result(span);
}

export function invert(shape: Uint8Array): void {
  for (let i = 0; i < shape.length; i++) shape[i] ^= 0xff;
}

/** a shape from the data of an ImageData of 1920 x 696: ground is dark (or light) and not see-through */
export function fromRgba(rgba: Uint8ClampedArray, groundIsDark: boolean): Uint8Array {
  if (rgba.length !== LAND_W * LAND_H * 4) throw new Error('fromRgba: the picture must be 1920 x 696');
  const shape = new Uint8Array(SHAPE_BYTES);
  for (let y = 0; y < LAND_H; y++) {
    for (let x = 0; x < LAND_W; x++) {
      const i = (y * LAND_W + x) * 4;
      if (rgba[i + 3] < 128) continue;
      const light = (299 * rgba[i] + 587 * rgba[i + 1] + 114 * rgba[i + 2]) / 1000 >= 128;
      if (light !== groundIsDark) shape[y * SHAPE_ROW + (x >> 3)] |= 1 << (x & 7);
    }
  }
  return shape;
}
