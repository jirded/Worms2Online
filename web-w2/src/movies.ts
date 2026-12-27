// The game's movies: the intro and the short films the original front end played (the game proper never does).
// GOG's install has them as .mp4 (H.264 and AAC) in the game folder's root, which a browser plays by itself, so
// the page only lists them, shows a still of each and plays one, or all in a row, in a dialog.
//
// The stills are taken in the browser, one movie after another with one <video> that is let go again: nothing
// of the game's is in the page's own files, and a row of <video preload="metadata"> elements would each hold a
// connection to the server.
import { t, tn } from './i18n';
import { track } from './track';

export interface Movie {
  /** the file's path in the game folder */
  path: string;
  /** what it is called: a sentence of the page's for a movie it knows, else the file's name */
  title: string;
  /** where its still is taken, as a part of its length */
  at: number;
}

/** the movies this page knows by their file's name: what to call them, and a moment that shows what they are */
const KNOWN: Record<string, { title: string; at: number }> = {
  intro: { title: tn('Intro'), at: 0.75 },
  armag: { title: tn('Armageddon'), at: 0.6 },
  bandit: { title: tn('One-armed bandit'), at: 0.25 },
  baseball: { title: tn('Baseball Bat'), at: 0.7 },
  grenade1: { title: tn('Grenade'), at: 0.42 },
  pingpong: { title: tn('Ping-pong'), at: 0.25 },
  tv: { title: tn('Television'), at: 0.08 },
  vidcam: { title: tn('Video camera'), at: 0.1 },
};

/** the movies of a game folder: the .mp4 files of its root, the intro first, the others by their file's name */
export function moviesOf(paths: string[]): Movie[] {
  const out: (Movie & { key: string })[] = [];
  for (const p of paths) {
    const m = /^([^/]+)\.mp4$/i.exec(p);
    if (!m) continue;
    const key = m[1].toLowerCase(), known = KNOWN[key];
    out.push({ path: p, key, title: known?.title ?? m[1], at: known?.at ?? 0.4 });
  }
  out.sort((a, b) => +(b.key === 'intro') - +(a.key === 'intro') || a.key.localeCompare(b.key));
  return out.map(({ path, title, at }) => ({ path, title, at }));
}

/** 75.1 -> "1:15"; whole seconds as the browser's own player counts them */
export const clock = (seconds: number) => { const s = Math.max(0, Math.floor(seconds)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export interface Movies {
  /** the game folder's movies (moviesOf) */
  set(list: Movie[]): void;
  /** the view is looked at: the stills are taken now, the first time */
  show(): void;
  /** plays movie i in the dialog; `all`: and the ones after it */
  play(i: number, all?: boolean): void;
  /** for scripts: what is shown and played */
  state(): { movies: number; stills: number; open: boolean; index: number; time: number; paused: boolean; error: string };
}

/** `dataUrl`: the address of a file of the game folder */
export function mountMovies(root: HTMLElement, dataUrl: (path: string) => string, log: (s: string) => void): Movies {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const dlg = $<HTMLDialogElement>('moviedlg'), video = $<HTMLVideoElement>('movie-video'), title = $('movie-title');
  const count = $('movie-count'), bad = $('movie-bad'), prev = $<HTMLButtonElement>('movie-prev'), next = $<HTMLButtonElement>('movie-next');
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  let list: Movie[] = [], tiles: { canvas: HTMLCanvasElement; time: HTMLElement }[] = [];
  let stills = 0, asked = false, index = -1, all = false, error = '';

  function render() {
    const head = el('div', 'mhead'), h = el('h2', '', t('movies')), every = el('button', 'small strong', t('Play all'));
    every.type = 'button';
    every.addEventListener('click', () => play(0, true));
    head.append(h, every);
    const grid = el('ul', 'mgrid');
    tiles = list.map((m, i) => {
      const li = el('li'), b = el('button', 'mtile'), canvas = el('canvas'), time = el('span', 'mtime');
      b.type = 'button';
      b.setAttribute('aria-label', t('Play {0}', t(m.title)));
      canvas.width = 480; canvas.height = 300;
      const name = el('span', 'mname', t(m.title));
      const row = el('span', 'mrow');
      row.append(name, time);
      b.append(canvas, row);
      b.addEventListener('click', () => play(i, false));
      li.append(b); grid.append(li);
      return { canvas, time };
    });
    root.replaceChildren(head, grid);
  }

  /** One movie's still and length.  The frame is there at `seeked`; a movie that cannot be read keeps its empty
   *  tile and the next one is tried. */
  function still(v: HTMLVideoElement, m: Movie, tile: { canvas: HTMLCanvasElement; time: HTMLElement }): Promise<void> {
    return new Promise(done => {
      const end = (why?: string) => {
        v.onloadedmetadata = v.onseeked = v.onerror = null;
        clearTimeout(timer);
        if (why) log(`[page] movies: no still of ${m.path}: ${why}`);
        done();
      };
      const timer = window.setTimeout(() => end('it took too long'), 20000);
      v.onerror = () => end(v.error?.message || `error ${v.error?.code}`);
      v.onloadedmetadata = () => {
        if (Number.isFinite(v.duration)) tile.time.textContent = clock(v.duration);
        v.currentTime = (Number.isFinite(v.duration) ? v.duration : 10) * m.at;
      };
      v.onseeked = () => {
        try {
          // the movie's middle, cut to the tile's shape
          const c = tile.canvas, g = c.getContext('2d')!, k = Math.max(c.width / v.videoWidth, c.height / v.videoHeight);
          const w = v.videoWidth * k, h = v.videoHeight * k;
          g.imageSmoothingQuality = 'high';
          g.drawImage(v, (c.width - w) / 2, (c.height - h) / 2, w, h);
          c.classList.add('has');
          stills++;
          end();
        } catch (e) { end(String(e)); }
      };
      v.src = dataUrl(m.path);
    });
  }
  async function takeStills() {
    const v = document.createElement('video');
    v.muted = true; v.preload = 'metadata'; v.playsInline = true;
    const mine = list, t0 = performance.now();
    for (let i = 0; i < mine.length && list === mine; i++) await still(v, mine[i], tiles[i]);
    v.removeAttribute('src'); v.load();                  // lets the last file go
    log(`[page] movies: ${stills} stills of ${mine.length} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }

  function play(i: number, every = false) {
    const m = list[i];
    if (!m) return;
    index = i; all = every; error = '';
    track('movie-play', { movie: m.path.replace(/\.mp4$/i, '').toLowerCase(), row: every ? 'yes' : 'no' });
    title.textContent = t(m.title);
    count.textContent = t('{0} of {1}', i + 1, list.length);
    prev.disabled = i === 0; next.disabled = i === list.length - 1;
    bad.hidden = true;
    if (!dlg.open) dlg.showModal();
    video.src = dataUrl(m.path);
    video.play().then(() => log(`[page] movies: ${m.path}${all ? ' (all in a row)' : ''}`), e => { if (dlg.open && index === i) log(`[page] movies: ${m.path}: ${e}`); });
  }
  video.addEventListener('ended', () => { if (all && index < list.length - 1) play(index + 1, true); });
  video.addEventListener('error', () => {
    if (!video.getAttribute('src')) return;              // the dialog was closed: the file was let go
    error = video.error?.message || `error ${video.error?.code}`;
    log(`[page] movies: ${list[index]?.path} cannot be played (${error})`);
    bad.hidden = false;
  });
  prev.addEventListener('click', () => play(index - 1, all));
  next.addEventListener('click', () => play(index + 1, all));
  $('movie-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });   // a click beside the movie's box
  dlg.addEventListener('close', () => { video.pause(); video.removeAttribute('src'); video.load(); index = -1; all = false; });

  return {
    set(l) {
      if (l.length === list.length && l.every((m, i) => m.path === list[i].path)) return;
      list = l; stills = 0;
      render();
      if (asked && list.length) void takeStills();
    },
    show() {
      if (asked) return;
      asked = true;
      if (list.length) void takeStills();
    },
    play,
    state: () => ({ movies: list.length, stills, open: dlg.open, index, time: video.currentTime, paused: video.paused, error }),
  };
}
