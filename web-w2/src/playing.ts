// The start page's count of who plays right now (web-w2/lobby.mjs `count`): the line in each of the two choices.
import { t } from './i18n';
export { useLanguage } from './i18n';                     // for the unit test: the language of this very bundle

export type Mode = 'local' | 'online';
export interface Count { local: number; online: number }

/** the line for `n` games' pages; '' when there is nothing to show (nobody, no connection, no number) */
export function countLine(n: unknown): string {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? t('{0} playing now', n) : '';
}
