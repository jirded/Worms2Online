// The magnifier (touch.ts): the game's weapon panel and its menu are too small for a finger, so the picture is enlarged
// onto them.  Here is where they are and how the picture has to be moved: plain arithmetic, tested alone.
//
// The places were measured in the running game and are in the picture's own pixels: W2-Plus's zoom leaves the panels
// alone, and their size is the same in every picture.  But the weapon panel has a row less for every class of
// weapons that has none (a scheme without them, or the last one used up) and stands on its lower edge: its height is
// 22 pixels and 29 for each row, and touch.ts measures it each time the panel opens.

export interface Rect { x: number; y: number; w: number; h: number }
/** the weapon panel, the game's menu (Escape), and the "Are You Sure?" that each of its rows asks, under it */
export type Panel = 'weapons' | 'menu' | 'sure';

/** the menu's rows (Force Sudden Death, Draw This Round, Quit The Game): from and to, in pixels from the menu's top */
export const MENU_ROWS = [58, 111] as const;
/** the question's answers, from its top left corner */
export const SURE_YES: [number, number] = [63, 31], SURE_NO: [number, number] = [127, 31];
/** The answer a tap at a pixel of the question's box means: its lower half is YES and NO, a half each; above is only
 *  the question itself */
export function sureAnswer(x: number, y: number): [number, number] | null {
  return y < 22 || y >= 44 || x < 0 || x >= 192 ? null : x < 96 ? SURE_YES : SURE_NO;
}

/** the weapon panel's height with all nine rows of the usual schemes, and whether a height is one the panel can have */
export const WEAPONS_H = 283;
export const weaponsHeight = (h: number) => h >= 22 + 29 && h <= 22 + 29 * 13 && (h - 22) % 29 === 0;

export function panelRect(p: Panel, gameW: number, gameH: number, weaponsH = WEAPONS_H): Rect {
  const middle = Math.floor(gameH / 2);
  if (p === 'weapons') return { x: gameW - 9 - 151, y: gameH - 21 - weaponsH, w: 151, h: weaponsH };
  return p === 'menu' ? { x: 10, y: middle - 121, w: 339, h: 114 } : { x: 83, y: middle + 2, w: 192, h: 44 };
}
/** the menu and its question together: the magnifier does not move between the two */
export function menuArea(gameW: number, gameH: number): Rect {
  return { ...panelRect('menu', gameW, gameH), h: 167 };
}
export const inRect = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/** The CSS transform `translate(dx px, dy px) scale(scale)`, from the top left corner, that shows a rectangle of the
 *  picture in the middle of the window and as large as fits with the margin, 1 to 3 times.  `game` is the picture's
 *  size in its own pixels, `box` where it is in the window without the transform, `view` the window's size. */
export function lupaView(r: Rect, game: [number, number], box: Rect, view: [number, number], margin = 8): { scale: number; dx: number; dy: number } {
  const kx = box.w / game[0], ky = box.h / game[1];        // CSS pixels for one of the picture's
  const fit = Math.min((view[0] - 2 * margin) / (r.w * kx), (view[1] - 2 * margin) / (r.h * ky));
  const scale = Math.max(1, Math.min(3, fit));
  return { scale, dx: view[0] / 2 - box.x - (r.x + r.w / 2) * kx * scale, dy: view[1] / 2 - box.y - (r.y + r.h / 2) * ky * scale };
}
