// A terrain file (data\land.dat, Levels\Import\**.dat) read for its picture: the menu's preview of the terrain.
// A pure module (no DOM): web-w2/test/land.test.mjs.  Worked out from the files themselves:
//
//   0x00  "LND\x1a", u32 the file's size
//   0x08  u32 width, u32 height (1920 x 696)
//   0x10  u32 not 0: a cavern (the top is closed)
//   0x14  u32 n, then n pairs of u32 (places in the terrain), one more u32
//   then four pictures, each "IMG\x1a", u32 its size from the "IMG", a text ending in 0 (empty), u8 bits per
//   pixel, u8 flags (0x80: a palette follows: u16 count, count x RGB), u16 width, u16 height, the rows:
//     1  the terrain as it is drawn: 8 bits, colour 0 = nothing there, colour i = the palette's entry i-1
//     2, 3  one bit per pixel: where the ground is
//     4  a small picture of 2, 240 x 87
//   then the names of its themes (c:\nw2\data\level\..., ...\water\...)
// No picture in the game's own files is packed; one that is (a flag other than 0x80) is refused.

export interface Land {
  width: number; height: number; cavern: boolean;
  /** the terrain's picture, a colour number per pixel, row by row; 0 = nothing there */
  pixels: Uint8Array;
  /** the colours 1 and up, three bytes each (red, green, blue) */
  palette: Uint8Array;
}

const u16 = (d: Uint8Array, o: number) => d[o] | d[o + 1] << 8;
const u32 = (d: Uint8Array, o: number) => (u16(d, o) | u16(d, o + 2) << 16) >>> 0;
const isMark = (d: Uint8Array, o: number, m: string) => d[o] === m.charCodeAt(0) && d[o + 1] === m.charCodeAt(1) && d[o + 2] === m.charCodeAt(2) && d[o + 3] === 0x1a;

/** the terrain a file holds.  Throws with what is wrong with it. */
export function parseLand(file: Uint8Array): Land {
  if (file.length < 0x20 || !isMark(file, 0, 'LND')) throw new Error('not a terrain file (it does not start with "LND")');
  const width = u32(file, 8), height = u32(file, 12), cavern = u32(file, 16) !== 0, places = u32(file, 20);
  if (!(width > 0 && width <= 8192 && height > 0 && height <= 8192)) throw new Error(`a terrain of ${width} x ${height}`);
  let o = 0x18 + places * 8 + 4;
  if (o + 16 > file.length || !isMark(file, o, 'IMG')) throw new Error('the terrain file has no picture where one is expected');
  const end = o + u32(file, o + 4);
  o += 8;
  while (o < end && file[o]) o++;                          // the picture's text
  o++;
  const bits = file[o], flags = file[o + 1];
  o += 2;
  if (bits !== 8 || flags !== 0x80) throw new Error(`the terrain's picture has ${bits} bits and the flags 0x${flags.toString(16)}: not one this page can show`);
  const colours = u16(file, o);
  o += 2;
  const palette = file.subarray(o, o + colours * 3);
  o += colours * 3;
  if (o + 4 > file.length) throw new Error('the terrain file is cut short');
  if (u16(file, o) !== width || u16(file, o + 2) !== height) throw new Error('the terrain\'s picture is not of the terrain\'s size');
  o += 4;
  if (o + width * height > file.length || o + width * height > end) throw new Error('the terrain file is cut short');
  return { width, height, cavern, pixels: file.subarray(o, o + width * height), palette };
}

/** the picture as RGBA, see-through where there is no ground */
export function landRgba(l: Land): Uint8ClampedArray {
  const out = new Uint8ClampedArray(l.width * l.height * 4), n = l.palette.length / 3;
  for (let i = 0, p = 0; i < l.pixels.length; i++, p += 4) {
    const c = l.pixels[i];
    if (!c || c > n) continue;
    out[p] = l.palette[c * 3 - 3]; out[p + 1] = l.palette[c * 3 - 2]; out[p + 2] = l.palette[c * 3 - 1]; out[p + 3] = 255;
  }
  return out;
}
