// The choice of the page's language, at the title's right: a button that shows the language in use (its flag
// and its own name) and opens a list of them all.  A list of the page's own, not a <select>: a browser draws no
// pictures in a select's options.  The flags are drawn here (no image is downloaded).
// Keys: Enter, Space or an arrow opens it; the arrows, Home and End move; Enter or Space chooses; Escape closes.
import { track } from './track';
import { LANGS, chooseLanguage, language, tx, type Lang } from './i18n';

/** the flags, 3 wide to 2 high.  English has the United Kingdom's: the game is from there. */
const FLAGS: Record<Lang, string> = {
  en: '<path fill="#012169" d="M0 0h60v40H0z"/><path stroke="#fff" stroke-width="8" d="M0 0l60 40M60 0L0 40"/><path stroke="#c8102e" stroke-width="3" d="M0 0l60 40M60 0L0 40"/>'
    + '<path stroke="#fff" stroke-width="13" d="M30 0v40M0 20h60"/><path stroke="#c8102e" stroke-width="7" d="M30 0v40M0 20h60"/>',
  cs: '<path fill="#fff" d="M0 0h60v20H0z"/><path fill="#d7141a" d="M0 20h60v20H0z"/><path fill="#11457e" d="M0 0l30 20L0 40z"/>',
  de: '<path fill="#000" d="M0 0h60v14H0z"/><path fill="#dd0000" d="M0 13.3h60v14H0z"/><path fill="#ffce00" d="M0 26.6h60V40H0z"/>',
};
const SVG = 'http://www.w3.org/2000/svg';
function flag(code: Lang): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 60 40'); s.setAttribute('class', 'flag'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = FLAGS[code];
  return s;
}
function chevron(): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 12 8'); s.setAttribute('class', 'chev'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<path d="M1.5 1.5L6 6l4.5-4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
  return s;
}

export interface LanguagePicker {
  /** choosing a language loads the page anew: not while that would lose something (a room, a match) */
  disable(on: boolean): void;
}

export function mountLanguagePicker(root: HTMLElement): LanguagePicker {
  const now = LANGS.find(l => l.code === language()) ?? LANGS[0];
  const button = document.createElement('button'), list = document.createElement('ul'), name = document.createElement('span');
  button.type = 'button'; button.className = 'langbtn';
  button.setAttribute('aria-haspopup', 'listbox'); button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-label', `${tx('Language')}: ${now.name}`);
  name.textContent = now.name;
  button.append(flag(now.code), name, chevron());
  list.className = 'langlist'; list.hidden = true;
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', tx('Language'));
  const options = LANGS.map(l => {
    const li = document.createElement('li'), n = document.createElement('span');
    li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(l.code === now.code));
    li.tabIndex = -1; li.lang = l.code;
    n.textContent = l.name;
    li.append(flag(l.code), n);
    li.addEventListener('click', () => choose(l.code));
    return li;
  });
  list.append(...options);
  root.replaceChildren(button, list);

  const isOpen = () => !list.hidden;
  function open(at = LANGS.findIndex(l => l.code === now.code)) {
    if (button.disabled) return;
    list.hidden = false; button.setAttribute('aria-expanded', 'true');
    options[Math.max(0, at)].focus();
  }
  function close(back = false) {
    if (!isOpen()) return;
    list.hidden = true; button.setAttribute('aria-expanded', 'false');
    if (back) button.focus();
  }
  function choose(code: Lang) { close(true); if (code !== now.code) track('language', { from: now.code, to: code }); chooseLanguage(code); }

  button.addEventListener('click', () => { if (isOpen()) close(); else open(); });
  button.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
  });
  list.addEventListener('keydown', e => {
    const i = options.indexOf(document.activeElement as HTMLLIElement), n = options.length;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); options[(i + 1) % n].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); options[(i - 1 + n) % n].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); options[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); options[n - 1].focus(); }
    else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); choose(LANGS[i].code); }
    else if (e.key === 'Tab') close();
  });
  // a click or the focus going elsewhere closes it
  document.addEventListener('pointerdown', e => { if (isOpen() && !root.contains(e.target as Node)) close(); });
  root.addEventListener('focusout', e => { if (isOpen() && !root.contains(e.relatedTarget as Node | null)) close(); });

  return { disable(on) { button.disabled = on; if (on) close(); } };
}
