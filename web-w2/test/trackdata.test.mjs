// node --test web-w2/test/*.test.mjs
// What the visit statistics are told of a game (src/trackdata.ts): numbers and kinds, never what a player wrote.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { landKind, fileKind, startData, endData } = await loadTs('web-w2/src/trackdata.ts');

const team = (control, player) => ({ name: 'TAJNE-tym', control, worms: ['TAJNE-cerv'], player });
const state = (over = {}) => ({
  match: { teams: [team('human', 1), team('hard'), team('easy')], wormsPerTeam: 4, energy: 100, turnTime: 45, roundTime: 900, roundsToWin: 2 },
  level: 'levels/import/Hills.dat', rules: 'Options/Pro.opt', weapons: 'Weapons/All.wep', music: 50,
  display: { screen: '1280x720', fullscreen: true, zoom: true, smooth: false, background: 5, fastCpu: true, blood: false }, ...over });

test('landKind: a terrain of the game by its file, one\'s own or a room\'s without its name', () => {
  assert.equal(landKind('levels/import/Hills.dat'), 'import/Hills');
  assert.equal(landKind(''), 'default');
  assert.equal(landKind('my:TAJNE-teren'), 'own');
  assert.equal(landKind('room:'), 'own');
  assert.equal(landKind('some text of a host'), 'other');
  assert.equal(landKind(5), 'other');
});
test('fileKind: a scheme\'s file, nothing else', () => {
  assert.equal(fileKind('Options/Pro.opt'), 'Pro');
  assert.equal(fileKind(''), 'default');
  assert.equal(fileKind('hello, I am Bob'), 'other');
  assert.equal(fileKind(undefined), 'other');
});
test('startData: the match in numbers, no name in it', () => {
  const d = startData(state({ level: 'my:TAJNE-teren' }), { mode: 'local', round: 2, players: 1, host: false, loadSeconds: 1.26, lang: 'cs', touch: false, size: '1280x720' });
  assert.deepEqual(d, { mode: 'local', round: 2, humans: 1, cpus: 2, cpuLevels: 'easy+hard', teams: 3, worms: 4, energy: 100, turnTime: 45, roundTime: 900,
    roundsToWin: 2, terrain: 'own', rules: 'Pro', weapons: 'All', music: 'yes', picture: '1280x720', fullscreen: 'yes', smooth: 'no', blood: 'no', fastCpu: 'yes',
    touch: 'no', size: '1280x720', loadSeconds: 1.3, lang: 'cs' });
  assert.ok(!JSON.stringify(d).includes('TAJNE'));
});
test('startData: an online game says whose page this is', () => {
  const d = startData(state(), { mode: 'online', round: 1, players: 2, host: true, loadSeconds: 0, lang: 'en', touch: false, size: 'original' });
  assert.equal(d.players, 2);
  assert.equal(d.host, 'yes');
});
test('startData: whether it is played by touch, and the picture\'s size', () => {
  const info = { mode: 'local', round: 1, players: 1, host: false, loadSeconds: 0, lang: 'en' };
  const phone = startData(state(), { ...info, touch: true, size: '1040x480' });
  assert.equal(phone.touch, 'yes');
  assert.equal(phone.size, '1040x480');
  const desk = startData(state(), { ...info, touch: false, size: 'original' });
  assert.equal(desk.touch, 'no');
  assert.equal(desk.size, 'original');
});
const worms = (kills, damageDone) => ({ worms: [], alive: 1, kills, damageDone });
const stats = { reason: 3, seconds: 321, teams: [worms(3, 250), worms(1, 90), worms(0, 10)], winner: 0, teamsAlive: 1 };
const teams = state().match.teams;

test('endData: a round played out: who won, how long, how much', () => {
  assert.deepEqual(endData({ mode: 'local', code: 0, kind: 'match', stats, teams, me: 0, host: false, seconds: 400.4, fps: [50, 60] }),
    { mode: 'local', outcome: 'match', seconds: 400, fps: 55, fpsMin: 50, roundSeconds: 321, kills: 4, damage: 350, winner: 'human' });
  assert.equal(endData({ mode: 'local', code: 0, kind: 'round', stats: { ...stats, winner: 1 }, teams, me: 0, host: false, seconds: 1, fps: [] }).winner, 'computer');
});
test('endData: online, whether this page\'s player won', () => {
  const e = { mode: 'online', code: 0, kind: 'match', stats, teams: [team('human', 1), team('human', 2)], host: true, seconds: 1, fps: [] };
  assert.equal(endData({ ...e, me: 1 }).won, 'yes');
  assert.equal(endData({ ...e, me: 2 }).won, 'no');
  assert.equal(endData({ ...e, me: 2 }).host, 'yes');
});
test('endData: stopped, crashed, a draw, nothing written', () => {
  const e = { mode: 'local', kind: null, stats: null, teams, me: 0, host: false, seconds: 5, fps: [] };
  assert.deepEqual(endData({ ...e, code: -1 }), { mode: 'local', outcome: 'stopped', seconds: 5 });
  assert.deepEqual(endData({ ...e, code: 3 }), { mode: 'local', outcome: 'crash', seconds: 5, code: 3 });
  assert.deepEqual(endData({ ...e, code: 0 }), { mode: 'local', outcome: 'unknown', seconds: 5 });
  assert.equal(endData({ ...e, code: 0, kind: 'draw', stats: { ...stats, winner: null, teamsAlive: 0 } }).winner, 'nobody');
  assert.equal(endData({ ...e, code: 0, kind: 'abandoned', stats: { ...stats, winner: null, teamsAlive: 2 } }).winner, undefined);
});
