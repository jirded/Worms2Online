// node --test web-w2/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const m = await loadTs('web-w2/src/music.ts');

test('the tracks of a game folder: by number, .ogg before .flac, whatever the case', () => {
  const t = m.tracksOf(['music/Track03.flac', 'music/Track03.ogg', 'Music/TRACK04.FLAC', 'music/Track11.ogg', 'music/readme.txt',
                        'music/sub/Track05.ogg', 'Data/Wav/Track06.ogg', 'music/Track00.ogg', 'music/Track99.ogg']);
  assert.deepEqual([...t.entries()].sort((a, b) => a[0] - b[0]), [[3, 'music/Track03.ogg'], [4, 'Music/TRACK04.FLAC'], [11, 'music/Track11.ogg']]);
});

test('.ogg wins whichever comes first', () => {
  assert.equal(m.tracksOf(['music/Track07.ogg', 'music/Track07.flac']).get(7), 'music/Track07.ogg');
  assert.equal(m.tracksOf(['music/Track07.flac', 'music/Track07.ogg']).get(7), 'music/Track07.ogg');
});

test('no music folder, no tracks', () => {
  assert.equal(m.tracksOf(['Data/game.dat', 'worms2.exe']).size, 0);
});
