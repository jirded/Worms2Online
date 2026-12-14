// Beside Play: the match's teams listed the way the game lists them at the foot of its screen, a name in the
// team's colour and a bar of it.  It repeats the menu (and follows it as it is changed), so it is hidden from
// screen readers.
import { TEAM_COLOURS, type MenuState } from './menu';
import { tx } from './i18n';

export function renderRoster(root: HTMLElement, s: MenuState): void {
  root.replaceChildren(...s.match.teams.map((t, i) => {
    const row = document.createElement('div'), name = document.createElement('span'), bar = document.createElement('span');
    row.className = 'rteam'; name.className = 'rname'; bar.className = 'rbar';
    row.style.setProperty('--team', TEAM_COLOURS[i] ?? TEAM_COLOURS[0]);
    name.textContent = t.name.trim() || tx('Team {0}', i + 1);
    row.append(name, bar);
    return row;
  }));
}
