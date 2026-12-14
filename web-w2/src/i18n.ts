// The page's languages.  English is what the code says; another language is a table from the English sentence
// to its own (lang/<code>.ts), so a sentence without a translation shows in English.
//
//   t('Add a team')                      a sentence
//   t('Team {0}\'s name', i + 1)         with values: {0}, {1} ... in the sentence
//   t('Full##background')                the part after ## tells apart two uses of one English word; it is not shown
//   tn('Bazooka')                        only marks a word for translation (a list made once); t(word) is called
//                                        where it is shown
// A table's entry may be a function of the values, for a language whose words follow the number.
// web-w2/test/i18n.test.mjs checks that every sentence the sources mark has an entry in every table.
//
// Which language: ?lang=<code> in the address (not kept), else the one chosen on the page (kept in this
// browser), else the browser's own first language that the page has.  Changing it loads the page anew, so no
// part of the page has to be able to redraw itself in another language.  Node (the unit tests): English.
import { cs } from './lang/cs';
import { de } from './lang/de';

export type Lang = 'en' | 'cs' | 'de';
export type Table = Record<string, string | ((...a: any[]) => string)>;
/** the languages, each under its own name (langpick.ts draws their flags) */
export const LANGS: { code: Lang; name: string }[] = [{ code: 'en', name: 'English' }, { code: 'cs', name: 'Čeština' }, { code: 'de', name: 'Deutsch' }];
const TABLES: Record<Lang, Table | null> = { en: null, cs, de };
const KEY = 'w2.lang';

const known = (v: unknown): v is Lang => LANGS.some(l => l.code === v);
function detect(): Lang {
  if (typeof location === 'undefined' || typeof navigator === 'undefined') return 'en';
  const asked = new URLSearchParams(location.search).get('lang');
  if (known(asked)) return asked;
  try { const kept = localStorage.getItem(KEY); if (known(kept)) return kept; } catch { /* private mode */ }
  for (const l of navigator.languages?.length ? navigator.languages : [navigator.language ?? 'en']) {
    const two = l.toLowerCase().slice(0, 2);
    if (two === 'cs' || two === 'sk') return 'cs';        // Slovak readers read Czech
    if (known(two)) return two;
  }
  return 'en';
}
let lang: Lang = detect();
export const language = (): Lang => lang;
/** for the unit tests */
export function useLanguage(l: Lang) { lang = l; }

const fill = (s: string, a: unknown[]) => a.length ? s.replace(/\{(\d)\}/g, (m, i) => +i < a.length ? String(a[+i]) : m) : s;
export function t(en: string, ...a: unknown[]): string {
  const e = TABLES[lang]?.[en];
  if (typeof e === 'function') return e(...a);
  return fill(e ?? en.replace(/##.*$/, ''), a);
}
/** a sentence in every language the page has (English first) */
export function everyLanguage(en: string, ...a: unknown[]): string[] {
  const was = lang, out: string[] = [];
  for (const l of LANGS) { lang = l.code; out.push(t(en, ...a)); }
  lang = was;
  return out;
}
/** the same under another name, for where `t` is a team */
export const tx = t;
export const tn = (en: string) => en;

/** the page's own language is chosen: kept, and the page is loaded anew in it */
export function chooseLanguage(l: Lang) {
  if (l === lang) return;
  try { localStorage.setItem(KEY, l); } catch { /* private mode: for this visit only, by the address */ }
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  try { if (localStorage.getItem(KEY) !== l) u.searchParams.set('lang', l); } catch { u.searchParams.set('lang', l); }
  location.href = u.href;
}

/** The sentences index.html holds: an element marked data-t has its text translated, one marked data-ta its
 *  aria-label.  Then the page is shown (style.css keeps it out of sight until its language is set). */
export function translatePage(root: ParentNode = document) {
  if (lang !== 'en') {
    for (const e of root.querySelectorAll<HTMLElement>('[data-t]')) e.textContent = t((e.textContent ?? '').replace(/\s+/g, ' ').trim());
    for (const e of root.querySelectorAll<HTMLElement>('[data-ta]')) e.setAttribute('aria-label', t(e.getAttribute('aria-label') ?? ''));
  }
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
}
