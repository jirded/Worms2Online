// Test helper: Team17's DIR archive and a small theme (the bytes of a Level.dir) made in memory, so no test reads
// the game's folder.  The layout follows web-w2/src/t17.ts's header; the names are padded to 4 bytes as the game's are.

const u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];

/** an archive of these files (name -> bytes); every name hashes to the chain 0 */
export function makeDir(files) {
  const names = Object.keys(files);
  const body = [];                                         // the files, from byte 12
  const place = names.map(n => { const at = 12 + body.length; body.push(...files[n]); return at; });
  const table = 12 + body.length;
  const entries = [];
  const at = [];                                           // each entry's offset from the table's start
  let o = 4 + 1024 * 4;
  const chunks = names.map((n, i) => {
    const raw = [...Buffer.from(n, 'latin1'), 0];
    while (raw.length % 4) raw.push(0);
    at.push(o);
    o += 12 + raw.length;
    return { raw, i };
  });
  for (const { raw, i } of chunks) entries.push(...u32(i + 1 < names.length ? at[i + 1] : 0), ...u32(place[i]), ...u32(files[names[i]].length), ...raw);
  const heads = new Array(1024 * 4).fill(0);
  if (names.length) heads.splice(0, 4, ...u32(at[0]));
  const bytes = [0x44, 0x49, 0x52, 0x1a, ...u32(0), ...u32(table), ...body, ...u32(0), ...heads, ...entries];
  bytes.splice(4, 4, ...u32(bytes.length));
  return new Uint8Array(bytes);
}

/** a picture's file bytes (8 bits, a palette of RGB triplets or none, no text) */
function img(w, h, palette, pixels) {
  const n = palette.length / 3;
  const b = [0x49, 0x4d, 0x47, 0x1a, 0, 0, 0, 0, 0, 8, n ? 0x80 : 0, ...(n ? [n & 255, n >> 8, ...palette] : []), w & 255, w >> 8, h & 255, h >> 8, ...pixels];
  b.splice(4, 4, ...u32(b.length));
  return new Uint8Array(b);
}

/** the texture's colour at (x, y) in the theme of makeTheme */
export const T = (x, y) => [10 * (1 + (x + y) % 5), 0, 0];
export const G1 = [0, 200, 0], G2 = [0, 150, 0], U1 = [0, 0, 200], U2 = [0, 0, 150];

/**
 * a theme (the bytes of a Level.dir): text.img 256 x 256 with 5 colours, grass.img gw x gh.  A pixel is the palette
 * entry's index + 1, 0 = nothing.  With ownPalette the grass has only its own four colours (numbers 1..4).  Every
 * column of a strip is the same: the grass (columns 0..63) from the top empty, G1, G2..., empty; the underside
 * (64..127) empty, U1, U2..., empty.  With holes (meant for gh 8) the strips have holes and loose pixels instead:
 * the grass G1, 0, G2, G2, 0, G1, 0, 0 and the underside 0, U1, 0, U2, 0, U1, 0, 0 (rows 0..7, the rest empty).
 */
export function makeTheme({ gh = 4, gw = 136, ownPalette = false, holes = false } = {}) {
  const tex = [];
  for (let i = 0; i < 5; i++) tex.push(10 * (i + 1), 0, 0);
  const pixels = [];
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) pixels.push(1 + (x + y) % 5);
  const base = ownPalette ? 0 : 5;                         // the grass colours come after the texture's, or alone
  const holed = [[1, 0, 2, 2, 0, 1, 0, 0], [0, 3, 0, 4, 0, 3, 0, 0]];   // G1 G2 U1 U2 = 1 2 3 4 after base
  const grass = [];
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const set = x < 64 ? 0 : x < 128 ? 2 : -1;           // -1: the right part is all G1
      let c = 0;
      if (set < 0) c = base + 1;
      else if (holes) c = holed[set / 2][y] ? base + holed[set / 2][y] : 0;
      else if (y === 1) c = base + 1 + set;
      else if (y >= 2 && y <= gh - 2) c = base + 2 + set;
      grass.push(c);
    }
  }
  const gp = [...G1, ...G2, ...U1, ...U2];
  return makeDir({ 'text.img': img(256, 256, tex, pixels), 'grass.img': img(gw, gh, ownPalette ? gp : [...tex, ...gp], grass) });
}
