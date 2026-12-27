// node --test web-w2/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const m = await loadTs('web-w2/src/movies.ts');

test('the movies of a game folder: the .mp4 files of its root, the intro first, whatever the case', () => {
  const list = m.moviesOf(['worms2.exe', 'VIDCAM.mp4', 'ARMAG.mp4', 'Intro.mp4', 'tv.MP4', 'Intro.wmv', 'music/Track03.ogg',
                           'VideoPlayer/Intro.mp4', 'Data/x.mp4', 'BASEBALL.mp4']);
  assert.deepEqual(list.map(x => x.path), ['Intro.mp4', 'ARMAG.mp4', 'BASEBALL.mp4', 'tv.MP4', 'VIDCAM.mp4']);
  assert.deepEqual(list.map(x => x.title), ['Intro', 'Armageddon', 'Baseball Bat', 'Television', 'Video camera']);
});

test('a movie the page does not know is called by its file, and has a still from its middle', () => {
  const [x] = m.moviesOf(['Outro 2.mp4']);
  assert.deepEqual(x, { path: 'Outro 2.mp4', title: 'Outro 2', at: 0.4 });
});

test('the eight movies of GOG\'s install: each has a name of the page\'s, and a still from inside it', () => {
  const list = m.moviesOf(['ARMAG.mp4', 'BANDIT.mp4', 'BASEBALL.mp4', 'GRENADE1.mp4', 'Intro.mp4', 'PINGPONG.mp4', 'TV.mp4', 'VIDCAM.mp4']);
  assert.deepEqual(list.map(x => x.title), ['Intro', 'Armageddon', 'One-armed bandit', 'Baseball Bat', 'Grenade', 'Ping-pong', 'Television', 'Video camera']);
  for (const x of list) assert.ok(x.at > 0 && x.at < 1, x.path);
});

test('no .mp4 in the folder, no movies', () => {
  assert.deepEqual(m.moviesOf(['worms2.exe', 'Data/land.dat', 'Intro.wmv']), []);
});

test('a length as minutes and seconds', () => {
  assert.equal(m.clock(75.12), '1:15');
  assert.equal(m.clock(15.76), '0:15');
  assert.equal(m.clock(0), '0:00');
});
