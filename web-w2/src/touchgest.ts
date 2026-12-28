// What fingers on the game's picture mean, and where a place in the picture is for the game: plain arithmetic with no
// page in it, so it is tested alone (touch.ts listens to the fingers and passes the result to the game).
//
// One finger that goes further than tapMove from where it landed drags; the move that takes it over that only sets
// the point the drag is counted from, so the picture does not jump.  One lifted soon and near where it landed taps.
// Two fingers zoom and do nothing else, also when one of them is lifted: the gesture is over when both are gone.
// Any more fingers are not counted.  Positions are in the caller's units, times in milliseconds.

export type Act = { t: 'pan'; dx: number; dy: number } | { t: 'tap'; x: number; y: number } | { t: 'zoom'; notches: number };
export interface GestureOptions {
  /** how far a finger may move and still tap */
  tapMove?: number;
  /** how long a tap may last */
  tapMs?: number;
  /** the two fingers' distance multiplied by this is one notch */
  zoomStep?: number;
}
export interface Gestures {
  down(id: number, x: number, y: number, ms: number): Act[];
  move(id: number, x: number, y: number, ms: number): Act[];
  up(id: number, x: number, y: number, ms: number): Act[];
  /** forgets every finger; one still on the picture does nothing more until it lands again */
  cancel(): Act[];
}
/** a finger: where and when it landed, where it is now */
interface Finger { id: number; x0: number; y0: number; ms: number; x: number; y: number; dragging: boolean; gone: boolean }

export function createGestures(o: GestureOptions = {}): Gestures {
  const tapMove = o.tapMove ?? 10, tapMs = o.tapMs ?? 300, zoomStep = o.zoomStep ?? 1.15;
  let first: Finger | null = null, second: Finger | null = null;
  let notchAt = 0;                  // the two fingers' distance at the last notch
  const find = (id: number) => first?.id === id ? first : second?.id === id ? second : null;
  const apart = (a: Finger, b: Finger) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const left = (f: Finger, x: number, y: number) => Math.hypot(x - f.x0, y - f.y0) > tapMove;
  const forget = () => { first = second = null; };

  /** the whole notches since the last one.  The little added keeps a distance that is a notch away exactly from
   *  being lost in the logarithm's last digit */
  function zoomed(): Act[] {
    const d = apart(first!, second!), steps = Math.log(d / notchAt) / Math.log(zoomStep);
    const notches = Math.trunc(steps + Math.sign(steps) * 1e-6);
    if (!notches) return [];
    notchAt *= zoomStep ** notches;
    return [{ t: 'zoom', notches }];
  }
  return {
    down(id, x, y, ms) {
      const f: Finger = { id, x0: x, y0: y, ms, x, y, dragging: false, gone: false };
      if (!first) first = f;
      else if (!second) { second = f; notchAt = apart(first, second); }
      return [];
    },
    move(id, x, y) {
      const f = find(id);
      if (!f || f.gone) return [];
      const dx = x - f.x, dy = y - f.y;
      f.x = x; f.y = y;
      if (second) return first!.gone || second.gone ? [] : zoomed();
      if (f.dragging) return dx || dy ? [{ t: 'pan', dx, dy }] : [];
      f.dragging = left(f, x, y);
      return [];
    },
    up(id, x, y, ms) {
      const f = find(id);
      if (!f) return [];
      if (second) {
        f.gone = true;
        if (first!.gone && second.gone) forget();
        return [];
      }
      forget();
      return f.dragging || left(f, x, y) || ms - f.ms > tapMs ? [] : [{ t: 'tap', x: f.x0, y: f.y0 }];
    },
    cancel() { forget(); return []; },
  };
}

type Pair = [number, number];

/** The travel that takes the aiming cursor to a pixel of the picture.  The cursor and the travel are in the view's
 *  pixels (GameView in web/src/input/index.ts), which the zoom makes fewer than the picture's. */
export function viewTravel(at: Pair, picture: Pair, view: { w: number; h: number; aimX: number; aimY: number }): Pair {
  return [Math.round(at[0] * view.w / picture[0]) - view.aimX, Math.round(at[1] * view.h / picture[1]) - view.aimY];
}
/** A travel in whole pixels cut into parts that each count in full: the game takes less than half a picture between
 *  two looks at the mouse (mouseBy).  No travel is no part. */
export function legs([dx, dy]: Pair, [w, h]: Pair): Pair[] {
  const n = Math.ceil(Math.max(Math.abs(dx) / (w / 2 - 1), Math.abs(dy) / (h / 2 - 1)));
  const upTo = (d: number, i: number) => Math.trunc(d * i / n);
  return Array.from({ length: n }, (_, i) => [upTo(dx, i + 1) - upTo(dx, i), upTo(dy, i + 1) - upTo(dy, i)]);
}
