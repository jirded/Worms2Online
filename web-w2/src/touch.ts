// The page's touch layer, there while a game played by touch runs: fingers on the picture move the camera (one,
// dragging), zoom (two) and click (a tap), and the buttons over it (#touch in index.html) stand in for the keyboard.
// What the fingers mean is touchgest.ts's, which keys the buttons hold touchmap.ts's; here it goes to the game.
//
// The game knows no place of a finger, only the mouse's travel.  A drag is travel against the finger, so the terrain
// goes with it.  A tap is a click at that place only while the game aims with a cursor (a teleport, an air strike):
// the cursor is brought there and the button pressed.  At any other time a click has no place, and none is sent.
// The game's word for it (view().aiming) is not enough: it is true from the first travel after such a weapon is picked,
// and stays true after the shot, with the old place.  So only a cursor that follows the mouse is one.
//
// What the mouse is told shows in view() some frames later, and not always after the same number (page, the input's
// thread, a window message, the game's tick, the end of its frame).  So a step whose effect view() shows is waited for
// by that effect, and one without it (a click, the menu's cursor) by a number of frames that is surely enough.
//
// A button has the finger that landed on it until it is lifted, wherever it goes, and its key is down that long.  A
// key left down would walk a worm into the sea, so whenever fingers may be lost (a cancelled touch, a page hidden or
// left, the focus lost, the layer's end) every key is let go, and a finger still there presses nothing until it lands again.
//
// The game's weapon panel and its menu (Escape) are too small for a finger.  Under the magnifier (`lupa`; lupa.ts has the
// places) the picture is enlarged onto them, only Close is over it, and a tap is a click at that place of the panel.  An
// open panel keeps the game's cursor inside itself, so a long travel up and left puts it in the panel's corner, from
// where the way to the tap is exact.  The game does not say whether the weapon panel is open.  So the page never relies on
// having opened it: it asks with a pixel of travel, which moves the panel's cursor only while the panel is open, after each
// step that opens or closes it and once a second.  A panel the game has closed by itself must not leave the player with
// an enlarged picture, nor turn a tap into a shot.
//
// What takes several frames is one operation; they run one after another, as each needs the mouse for itself.
import type { GameView, InputHandle } from '../../web/src/input/index';
import { inRect, lupaView, menuArea, MENU_ROWS, panelRect, sureAnswer, SURE_YES, weaponsHeight, WEAPONS_H, type Panel, type Rect } from './lupa';
import { createGestures, legs, viewTravel, type Act } from './touchgest';
import { createHeld, crossKey, FUSE_KEYS, TOUCH_KEYS } from './touchmap';

export interface TouchOptions {
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  input: InputHandle;
  onQuit(): void;
  onFullscreen(): void;
  log(s: string): void;
}
export interface TouchHandle {
  detach(): void;
  state(): { held: string[]; lupa: 'weapons' | 'menu' | null; faded: boolean };
}

/** how long after the last touch the buttons fade */
const FADE_MS = 4000;
/** how long a digit of the fuse is down: long enough for the game to see it in one of its frames */
const DIGIT_MS = 80;
/** the owner of a digit's key, which outlasts its finger: a pointerId no finger has */
const DIGIT_OWNER = -1;
/** how long to wait for the game's next frames, or for its menu, before going on without them */
const WAIT_MS = 500;
/** how long to wait until the travel sent shows in view(); after that it had no effect */
const EFFECT_MS = 300;
/** how much longer to wait for the frames of a game that stands still: without them no effect is no answer */
const STALL_MS = 2000;
/** in how many frames the game has surely taken what does not show in view() */
const TAKEN_FRAMES = 4;
/** how often the page looks whether the enlarged panel is still open */
const LOOK_MS = { weapons: 1000, menu: 500 };
/** how long after the last touch the magnifier closes by itself */
const IDLE_MS = 15000;
/** Waits until something is so, looking once a frame, for `ms` at most, and says whether it is.  The end of the wait is a
 *  timer's: a hidden page gets no frames to look at.  `life` ending ends the wait at once, by an error */
function until(ok: () => boolean, ms: number, life?: AbortSignal): Promise<boolean> {
  return new Promise((done, fail) => {
    if (life?.aborted) { fail(life.reason); return; }
    if (ok()) { done(true); return; }
    const end = () => { clearTimeout(timer); cancelAnimationFrame(raf); life?.removeEventListener('abort', over); };
    const over = () => { end(); fail(life!.reason); };
    const look = () => { raf = requestAnimationFrame(look); if (ok()) { end(); done(true); } };
    const timer = setTimeout(() => { end(); done(ok()); }, ms);
    let raf = requestAnimationFrame(look);
    life?.addEventListener('abort', over);
  });
}
/** Waits until the game has surely taken what it was told, where view() does not show it */
export async function mouseTaken(input: InputHandle, life?: AbortSignal): Promise<void> {
  const from = input.view()?.frame ?? 0;
  await until(() => (input.view()?.frame ?? 0) >= from + TAKEN_FRAMES, WAIT_MS, life);
}
/** Moves the game's cursor by a travel in whole pixels, however long, then clicks the left button.  `picture` is the
 *  picture's size.  The button is let go whatever happens while it is down. */
export async function clickBy(input: InputHandle, travel: [number, number], picture: [number, number], life?: AbortSignal): Promise<void> {
  for (const [dx, dy] of legs(travel, picture)) { input.mouseBy(dx, dy); await mouseTaken(input, life); }
  input.mouseButton(0, true);
  try { await mouseTaken(input, life); } finally { input.mouseButton(0, false); }
  await mouseTaken(input, life);
}

export function mountTouch(o: TouchOptions): TouchHandle {
  const { stage, canvas, input, log } = o;
  const gestures = createGestures();
  let lupa: Panel | null = null;    // the panel under the magnifier ('sure': the menu's question)
  let weaponsH = WEAPONS_H;         // the weapon panel's height as it was when it opened last (measureWeapons)
  const life = new AbortController();                      // ends with the layer, and every wait with it
  const taken = () => mouseTaken(input, life.signal);
  /** Waits until view() shows the effect of what was sent.  False: it had none, though the game has shown frames enough
   *  since; a game that shows none ends the operation by an error */
  async function effect(ok: (v: GameView) => boolean, ms = EFFECT_MS): Promise<boolean> {
    const frame = () => input.view()?.frame ?? 0, from = frame();
    const shows = () => { const v = input.view(); return !!v && ok(v); };
    if (await until(shows, ms, life.signal)) return true;
    if (!await until(() => shows() || frame() >= from + TAKEN_FRAMES, STALL_MS, life.signal)) throw new Error('given up: the game shows no frames');
    return shows();
  }
  const picture = (): [number, number] => [canvas.width, canvas.height];
  const attached: (() => void)[] = [];                     // how to take every listener off again
  function listen(at: EventTarget, type: string, f: (e: any) => void, options?: AddEventListenerOptions) {
    at.addEventListener(type, f, options);
    attached.push(() => at.removeEventListener(type, f));
  }

  // ---- one operation at a time
  let busy = false;
  const queue: (() => Promise<void>)[] = [];
  /** carries an operation out, after those before it */
  function run(op: () => Promise<void>) { queue.push(op); if (!busy) void work(); }
  async function work() {
    busy = true;
    for (let op; (op = queue.shift());) {
      try { await op(); } catch (e) { if (!life.signal.aborted) log(`[touch] ${e}`); }
    }
    busy = false;
  }

  /** Brings a cursor that view() shows to a place, at most `near` pixels off; what is missing is sent once more.  False:
   *  it did not get there */
  async function bring(at: (v: GameView) => [number, number], to: [number, number], near: number): Promise<boolean> {
    const isAt = ([x, y]: [number, number]) => (v: GameView) => { const c = at(v); return Math.abs(c[0] - x) <= near && Math.abs(c[1] - y) <= near; };
    for (let i = 0; i < 2; i++) {
      const v = input.view();
      if (!v) return false;
      let [x, y] = at(v);
      for (const [dx, dy] of legs([to[0] - x, to[1] - y], picture())) {
        x += dx; y += dy;
        input.mouseBy(dx, dy); await effect(isAt([x, y]));
      }
      const now = input.view();
      if (now && isAt(to)(now)) return true;
    }
    return false;
  }
  /** Whether an aiming cursor follows the mouse: a pixel of travel must take it along.  If it does not, the pixel back
   *  undoes that one and is the second try: the cursor may be at the view's edge, or a weapon just picked has only now
   *  begun to aim.  With nothing aimed the camera moves, and the old place in the view the other way */
  async function aimed(): Promise<boolean> {
    for (const step of [1, -1]) {
      const was = input.view();
      input.mouseBy(step, 0);
      if (was?.aiming) { if (await effect(v => v.aiming && v.aimX === was.aimX + step)) return true; }
      else if (step > 0) await effect(v => v.aiming);
      else await taken();
    }
    return false;
  }
  /** a click at a pixel of the picture, when the game aims with a cursor that follows the mouse */
  async function tapAt(x: number, y: number) {
    if (!input.view()) return;
    if (!await aimed()) { log('[touch] a tap: nothing is aimed now'); return; }
    const v = input.view();
    if (!v) return;
    const travel = viewTravel([x, y], picture(), v);
    log(`[touch] a tap at ${Math.round(x)},${Math.round(y)}: the cursor from ${v.aimX},${v.aimY} by ${travel}, the view ${v.w}x${v.h}`);
    if (!await bring(c => [c.aimX, c.aimY], [v.aimX + travel[0], v.aimY + travel[1]], 1)) {
      log('[touch] the aiming cursor did not get there: no click');      // a shot at a wrong place would cost the turn
      return;
    }
    await clickBy(input, [0, 0], picture(), life.signal);
  }
  function act(a: Act) {
    // under the magnifier a tap waits its turn: the page may just be looking whether the panel is open
    if (lupa ? a.t !== 'tap' : busy) return;               // any other travel now would take the click elsewhere
    const rect = canvas.getBoundingClientRect();           // as it is shown, the magnifier included
    if (a.t === 'pan') {
      const m = (input.view()?.w ?? canvas.width) / Math.max(1, rect.width);
      input.mouseBy(-a.dx * m, -a.dy * m);
    } else if (a.t === 'zoom') input.wheel(a.notches);      // away from the player is closer, and so is + here
    else {
      const x = (a.x - rect.left) / Math.max(1, rect.width) * canvas.width, y = (a.y - rect.top) / Math.max(1, rect.height) * canvas.height;
      const under = lupa;
      run(() => under ? tapUnder(x, y) : tapAt(x, y));
    }
  }

  const listeners: [string, (e: PointerEvent) => Act[]][] = [
    ['pointerdown', e => gestures.down(e.pointerId, e.clientX, e.clientY, e.timeStamp)],
    ['pointermove', e => gestures.move(e.pointerId, e.clientX, e.clientY, e.timeStamp)],
    ['pointerup', e => gestures.up(e.pointerId, e.clientX, e.clientY, e.timeStamp)],
    ['pointercancel', () => gestures.cancel()],
  ];
  for (const [type, f] of listeners) listen(canvas, type, (e: PointerEvent) => { if (e.pointerType === 'touch') f(e).forEach(act); });

  // ---- the buttons
  const part = (id: string) => stage.querySelector<HTMLElement>('#' + id)!;
  const layer = part('touch'), cross = part('t-cross'), fuseRow = part('t-fuse-row');
  const held = createHeld((code, down) => input.key(code, down));
  const owners = new Set<number>();                        // the fingers that have a button which holds a key
  let digitUp: ReturnType<typeof setTimeout> | undefined;

  const take = (button: Element, e: PointerEvent) => { try { button.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ } };
  /** the button has the finger, also when it slides off, and holds the key it is on */
  function holds(button: HTMLElement, keyAt: (e: PointerEvent) => string | null) {
    listen(button, 'pointerdown', (e: PointerEvent) => {
      take(button, e);
      owners.add(e.pointerId);
      held.set(e.pointerId, keyAt(e));
    });
    listen(button, 'pointermove', (e: PointerEvent) => { if (owners.has(e.pointerId)) held.set(e.pointerId, keyAt(e)); });
    const gone = (e: PointerEvent) => { owners.delete(e.pointerId); held.drop(e.pointerId); };
    listen(button, 'pointerup', gone);
    listen(button, 'lostpointercapture', gone);
  }
  function dropAll() { clearTimeout(digitUp); owners.clear(); held.dropAll(); }

  holds(cross, e => {
    const r = cross.getBoundingClientRect(), arrow = crossKey(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    return arrow && TOUCH_KEYS[arrow];
  });
  for (const key of ['fire', 'jump', 'flip', 'worm'] as const) holds(part('t-' + key), () => TOUCH_KEYS[key]);
  listen(part('t-fuse'), 'pointerdown', () => { fuseRow.hidden = !fuseRow.hidden; });
  // The row folds when the finger leaves the digit, not before: a button hidden under its finger might never hear of
  // the lift, and neither would the stage, which counts the fingers for the fading.
  [...fuseRow.children].forEach((digit, i) => {
    listen(digit, 'pointerdown', (e: PointerEvent) => {
      take(digit, e);
      clearTimeout(digitUp);
      held.set(DIGIT_OWNER, FUSE_KEYS[i]);
      digitUp = setTimeout(() => held.drop(DIGIT_OWNER), DIGIT_MS);
    });
    for (const type of ['pointerup', 'pointercancel']) listen(digit, type, () => { fuseRow.hidden = true; });
  });
  // What a browser does after a press by itself would move the keyboard's focus off the canvas, at which the input
  // lets go of every key (web/src/input/index.ts): one finger's tap would end another one's walk.
  for (const type of ['touchstart', 'mousedown']) listen(layer, type, e => e.preventDefault(), { passive: false });

  // ---- the magnifier
  const closeButton = part('t-close');
  let looking: ReturnType<typeof setTimeout> | undefined, idle: ReturnType<typeof setTimeout> | undefined;

  /** enlarges the picture onto the panel, in the middle of the room there is: out of the notch, for the wide menu also
   *  left of Close */
  function place() {
    if (!lupa) return;
    const room = layer.getBoundingClientRect(), right = lupa === 'weapons' ? room.right : closeButton.getBoundingClientRect().left;
    const box = { x: canvas.offsetLeft - room.left, y: canvas.offsetTop - room.top, w: canvas.offsetWidth, h: canvas.offsetHeight };
    const v = lupaView(lupa === 'weapons' ? panelRect(lupa, ...picture(), weaponsH) : menuArea(...picture()), picture(), box, [right - room.left, room.height]);
    canvas.style.transform = `translate(${v.dx}px, ${v.dy}px) scale(${v.scale})`;
  }
  function lupaOn(p: 'weapons' | 'menu') {
    dropAll();                                             // a key pressed meanwhile: its button goes now
    fuseRow.hidden = true;
    lupa = layer.dataset.lupa = p;
    closeButton.hidden = false;
    place(); lookLater(); idleLater();
  }
  function lupaOff() {
    clearTimeout(looking); clearTimeout(idle);
    lupa = null;
    delete layer.dataset.lupa;
    closeButton.hidden = true;
    canvas.style.transform = '';
  }
  function lookLater() {
    looking = setTimeout(() => {
      lookLater();
      if (!busy && !document.hidden) run(look);            // a hidden page sees no frames, so no answer
    }, lupa === 'weapons' ? LOOK_MS.weapons : LOOK_MS.menu);
  }
  function idleLater() {
    clearTimeout(idle);
    if (lupa && !down.size) idle = setTimeout(() => run(closePanel), IDLE_MS);
  }
  /** the magnifier ends when its panel is not open any more; that the question is open cannot be seen */
  async function look() {
    if (lupa === 'weapons' && !await weaponsOpen() || lupa === 'menu' && !input.view()?.menu) closedByGame();
  }
  function closedByGame() { log(`[touch] the game has closed the panel (${lupa})`); lupaOff(); }

  /** Whether the weapon panel is open: then a pixel of travel moves its cursor (away from the edge it may be at).  With
   *  the panel closed the camera goes a pixel there and back */
  async function weaponsOpen(): Promise<boolean> {
    const at = input.view()?.panelX ?? 0, step = at === 0 ? 1 : -1;
    input.mouseBy(step, 0);
    const open = await effect(v => v.panelX !== at);
    input.mouseBy(-step, 0);
    if (open) await effect(v => v.panelX === at); else await taken();
    return open;
  }
  async function rightClick() {
    input.mouseButton(1, true);
    try { await taken(); } finally { input.mouseButton(1, false); }
    await taken();
  }
  async function escape() {
    input.key('Escape', true);
    try { await taken(); } finally { input.key('Escape', false); }
    await taken();
  }
  const menuIs = (open: boolean) => effect(v => v.menu === open, WAIT_MS);
  /** puts the menu's or the question's cursor in its corner; as many times as the box needs (InputHandle.mouseBy: half a
   *  picture) */
  async function pin(r: Rect) {
    for (const _ of legs([r.w, r.h], picture())) { input.mouseBy(-2000, -2000); await taken(); }
  }

  /** The weapon panel's height, measured: the game leaves out a row that has no weapon, and the panel stands on its
   *  lower edge.  Its cursor, sent far down, stops at that edge (and is then put back); a height the panel cannot
   *  have is not believed */
  async function measureWeapons() {
    const was = input.view(), start = was?.panelY;
    input.mouseBy(0, 2000);
    await effect(v => v.panelY !== start);                 // none when the cursor was at the edge already
    let y = input.view()?.panelY ?? -1;
    for (let i = 0; i < 6; i++) {                          // a travel is half a picture at most: until it stands
      input.mouseBy(0, 2000);
      await taken();
      const now = input.view()?.panelY ?? -1;
      if (now === y) break;
      y = now;
    }
    if (weaponsHeight(y)) weaponsH = y;
    else log(`[touch] the weapon panel's cursor stops at ${y}: no height of a panel; taken as ${weaponsH}`);
    // back where it was: at the foot it would light the last row's weapon up (Surrender, in most schemes)
    if (was) await bring(v => [v.panelX, v.panelY], [was.panelX, was.panelY], 0);
  }
  async function openWeapons() {
    if (lupa) return;
    for (let i = 0; i < 2; i++) {                          // the first click may have closed a panel that was open
      await rightClick();
      if (await weaponsOpen()) { await measureWeapons(); lupaOn('weapons'); return; }
    }
    log('[touch] the weapon panel does not open now');
  }
  async function openMenu() {
    if (lupa === 'weapons') await closePanel();
    if (lupa) return;
    for (let i = 0; i < 2; i++) {
      await escape();
      if (await menuIs(true)) { lupaOn('menu'); return; }
    }
    log('[touch] the game\'s menu does not open now');
  }
  async function closePanel() {
    if (!lupa) return;
    try {
      if (lupa === 'weapons') {
        await rightClick();
        if (await weaponsOpen()) await rightClick();       // it was closed already, and the click has opened it
        return;
      }
      if (lupa === 'sure') { await escape(); await menuIs(true); }      // Escape takes the question back to the menu
      let open = !!input.view()?.menu;
      for (let i = 0; i < 3 && open; i++) { await escape(); open = !await menuIs(false); }
      if (open) log('[touch] the game\'s menu does not close');
    } finally { lupaOff(); }
  }

  /** a tap at a pixel of the picture under the magnifier: a click in the panel, or beside it the panel's end */
  async function tapUnder(x: number, y: number) {
    if (!lupa) return;                                     // the tap before this one has closed it
    const r = panelRect(lupa, ...picture(), weaponsH), way: [number, number] = [Math.floor(x - r.x), Math.floor(y - r.y)];
    if (!inRect(lupa === 'weapons' ? r : menuArea(...picture()), x, y)) await closePanel();
    else if (lupa === 'weapons') await pick(way);
    else if (lupa === 'sure') await answer(r, sureAnswer(...way));
    else if (inRect(r, x, y)) {
      if (!input.view()?.menu) { closedByGame(); return; }
      await pin(r);
      await clickBy(input, way, picture(), life.signal);
      if (!await menuIs(false)) return;
      if (way[1] >= MENU_ROWS[0] && way[1] <= MENU_ROWS[1]) lupa = 'sure'; else closedByGame();
    }
  }
  /** Answers the menu's question; a tap on neither answer (null) does nothing.  After YES the game ends, and the layer
   *  with it, or goes on without the menu; NO goes back to the menu */
  async function answer(r: Rect, to: [number, number] | null) {
    if (!to) return;
    await pin(r);
    await clickBy(input, to, picture(), life.signal);
    if (await menuIs(true)) lupa = 'menu';
    else if (to === SURE_YES) lupaOff();
    else log('[touch] NO did not bring the game\'s menu back');
  }
  /** puts the open weapon panel's cursor in its corner; false: it is not there */
  async function pinWeapons(): Promise<boolean> {
    const inCorner = (v: GameView) => v.panelX === 0 && v.panelY === 0;
    for (let i = 0; i < 4; i++) {
      const was = input.view();
      if (!was) return false;
      if (inCorner(was)) return true;
      input.mouseBy(-2000, -2000);
      if (await effect(inCorner)) return true;
      const now = input.view();
      if (now?.panelX === was.panelX && now.panelY === was.panelY) return false;
    }
    return false;
  }
  /** Clicks in the weapon panel, when its cursor is exactly at the place: beside it is another weapon.  The game may have
   *  closed the panel a moment ago: the way to the corner would then move the camera, and the click would be a shot */
  async function pick(way: [number, number]) {
    if (!await weaponsOpen()) { closedByGame(); return; }
    if (await pinWeapons() && await bring(v => [v.panelX, v.panelY], way, 0)) await clickBy(input, [0, 0], picture(), life.signal);
    else log(`[touch] the weapon panel's cursor did not get to ${way}: no click`);
    if (!await weaponsOpen()) lupaOff();                   // a weapon was picked; an empty cell leaves the panel open
  }

  // These act when the finger leaves them: a button hidden under its finger might never hear of the lift.
  listen(part('t-weapons'), 'pointerup', () => { dropAll(); run(openWeapons); });
  listen(closeButton, 'pointerup', () => run(closePanel));
  listen(window, 'resize', place);

  // ---- the page's own menu.  It is not in #touch, so its buttons get clicks: full screen needs a real one
  const sheet = part('sheet');
  listen(part('t-menu'), 'pointerup', () => {
    dropAll();
    run(async () => {                                      // Weapons may still be opening: after it, not under it
      dropAll();
      part('s-full').hidden = !document.fullscreenEnabled;
      sheet.hidden = false;
    });
  });
  const choices: [string, () => void][] = [
    ['s-continue', () => {}], ['s-menu', () => run(openMenu)], ['s-full', () => o.onFullscreen()], ['s-quit', () => o.onQuit()],
  ];
  for (const [id, f] of choices) listen(part(id), 'click', () => { sheet.hidden = true; canvas.focus({ preventScroll: true }); f(); });

  // ---- fading: the buttons are in the way of whoever only watches
  const down = new Set<number>();                          // every finger on the stage, on a button or not
  let fading: ReturnType<typeof setTimeout> | undefined;
  function fadeLater() {
    clearTimeout(fading);
    if (!down.size) fading = setTimeout(() => layer.classList.add('faded'), FADE_MS);
    idleLater();
  }
  listen(stage, 'pointerdown', (e: PointerEvent) => { down.add(e.pointerId); clearTimeout(fading); clearTimeout(idle); layer.classList.remove('faded'); });
  listen(stage, 'pointerup', (e: PointerEvent) => { down.delete(e.pointerId); fadeLater(); });
  listen(stage, 'pointercancel', (e: PointerEvent) => { dropAll(); down.delete(e.pointerId); fadeLater(); });
  const lost = () => { dropAll(); down.clear(); fadeLater(); };
  listen(document, 'visibilitychange', () => { if (document.hidden) lost(); });
  listen(window, 'pagehide', lost);
  // at these the input lets go of every key by itself: what is held here must not say otherwise
  listen(window, 'blur', lost);
  listen(canvas, 'blur', lost);
  listen(document, 'fullscreenchange', () => { if (!document.fullscreenElement) lost(); });

  layer.hidden = false;
  fadeLater();
  return {
    detach() {
      for (const off of attached.splice(0)) off();
      queue.length = 0; life.abort();
      gestures.cancel(); dropAll(); lupaOff(); clearTimeout(fading);
      layer.classList.remove('faded');
      layer.hidden = fuseRow.hidden = sheet.hidden = true;
    },
    state: () => ({ held: held.held(), lupa: lupa === 'sure' ? 'menu' : lupa, faded: layer.classList.contains('faded') }),
  };
}
