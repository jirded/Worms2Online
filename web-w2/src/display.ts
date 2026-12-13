// The picture's settings of the menu, and the files that carry them to the game.  The original game draws
// 640x480; W2-Plus's module wkReSolution.dll (lifted with the game and loaded like it, runtime/w2/w2_modules.c)
// makes it any size and lets the player zoom, and reads what to do from ReSolution.ini; wkExtendedOptions.dll's
// settings are ExtendedOptions.ini.  The page writes its own of both into the save folder, which the game reads
// before its game folder.  A pure module: web-w2/test/display.test.mjs.

/** what the menu offers: the game's own 640x480 (no module), the size of the page's viewport ('screen': the
 *  name it was kept under when it meant the screen), or a fixed one */
export type ScreenChoice = 'original' | 'screen' | '1280x720' | '1920x1080';
export interface DisplayState {
  screen: ScreenChoice;
  /** the page goes full screen at Play (and the picture is then the screen's size, for 'screen') */
  fullscreen: boolean;
  /** zooming with the wheel and the keypad's + and - (End or the middle button: back to all of it) */
  zoom: boolean;
  /** the picture is smoothed when it is stretched to the window (off: its pixels stay sharp) */
  smooth: boolean;
  /** how much of the background the game draws, 0 (a black sky) to 5 (all of it): game.dat's detail byte */
  background: number;
  /** the computer plays its turns without its thinking pauses (W2-Plus's FastCPU) */
  fastCpu: boolean;
  /** red blood where a worm is hit (W2-Plus's RedBlood) */
  blood: boolean;
}
export const defaultDisplay = (): DisplayState => ({ screen: 'screen', fullscreen: false, zoom: true, smooth: true, background: 5, fastCpu: true, blood: false });
export const SCREEN_CHOICES: ScreenChoice[] = ['screen', '1920x1080', '1280x720', 'original'];

/** The largest picture: a terrain is 1920 wide, and W2-Plus's own settings offer no more than the screen. */
export const MAX_W = 1920, MAX_H = 1080;
/** A cavern is 854 high with its water and roof: the game shows no more of it. */
export const CAVERN_MAX_H = 854;

export interface Sizes { w: number; h: number; cavernW: number; cavernH: number }
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** The picture's size on an open terrain and in a cavern, or null for the game's own 640x480.
 *  `viewW` x `viewH`: what the picture is to fill, in device pixels (for 'screen': the page's viewport as it is
 *  when Play is pressed, so the picture has the window's shape and no bars beside it). */
export function sizesOf(choice: ScreenChoice, viewW: number, viewH: number): Sizes | null {
  if (choice === 'original') return null;
  let w: number, h: number;
  if (choice === 'screen') {
    w = Math.max(1, viewW); h = Math.max(1, viewH);
    const up = Math.max(1, 640 / w, 480 / h);                                // a small window: the same shape, larger
    w *= up; h *= up;
  } else { const m = /^(\d+)x(\d+)$/.exec(choice)!; w = +m[1]; h = +m[2]; }
  const k = Math.min(1, MAX_W / w, MAX_H / h);                               // a large one: the same shape, smaller
  w = Math.max(640, even(w * k)); h = Math.max(480, even(h * k));            // (a very long or tall one: not its shape)
  const cavernH = Math.min(h, CAVERN_MAX_H);
  const cavernW = Math.min(MAX_W, even(cavernH * w / h));
  return { w, h, cavernW, cavernH };
}

/** ReSolution.ini as wkReSolution.dll reads it */
export function resolutionIni(s: Sizes, zoom: boolean): string {
  const z = zoom ? 1 : 0;
  return ['[Resolution]', `ScreenWidth = ${s.w}`, `ScreenHeight = ${s.h}`, `CavernScreenWidth = ${s.cavernW}`, `CavernScreenHeight = ${s.cavernH}`, '',
    '[Resizing]', 'Enable = 0', 'ProgressiveUpdate = 0', 'AltEnter = 0', '',
    '[Zooming]', `Enable = ${z}`, `UseMouseWheel = ${z}`, `UseKeyboardZoom = ${z}`, 'UseTouchscreenZoom = 0', ''].join('\r\n');
}
/** ExtendedOptions.ini: what the runtime does of wkExtendedOptions.dll's settings */
export function optionsIni(d: DisplayState): string {
  return ['[Settings]', 'ExtendedChat = 0', `RedBlood = ${d.blood ? 1 : 0}`, `FastCPU = ${d.fastCpu ? 1 : 0}`, ''].join('\r\n');
}

/** what was kept of the settings, as far as it is one */
export function displayFrom(v: unknown): DisplayState {
  const d = defaultDisplay(), s = (v && typeof v === 'object' ? v : {}) as Partial<DisplayState>;
  return {
    screen: SCREEN_CHOICES.includes(s.screen as ScreenChoice) ? s.screen as ScreenChoice : d.screen,
    fullscreen: typeof s.fullscreen === 'boolean' ? s.fullscreen : d.fullscreen,
    zoom: typeof s.zoom === 'boolean' ? s.zoom : d.zoom,
    smooth: typeof s.smooth === 'boolean' ? s.smooth : d.smooth,
    background: typeof s.background === 'number' && s.background >= 0 && s.background <= 5 ? Math.round(s.background) : d.background,
    fastCpu: typeof s.fastCpu === 'boolean' ? s.fastCpu : d.fastCpu,
    blood: typeof s.blood === 'boolean' ? s.blood : d.blood,
  };
}
