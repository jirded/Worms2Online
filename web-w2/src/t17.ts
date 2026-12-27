// Team17's two container formats, as the terrain editor needs them: the DIR archive (Levels\*.dir, a theme's
// Level.dir) and the IMG picture (inside archives and inside terrain files).  A pure module (no DOM):
// web-w2/test/t17.test.mjs.  Worked out from the game's own files:
//
//   DIR  "DIR\x1a", u32 the file's size, u32 where the table is.  The table: one u32, then 1024 u32 chain heads
//        (offsets from the table's start, 0 = end of the chain), then the entries.  An entry: u32 next (the same
//        kind of offset), u32 the file's place (from the archive's start), u32 its length, the name ending in 0
//        (the game pads it to a multiple of 4 bytes; this reader does not depend on that).
//   IMG  "IMG\x1a", u32 its length counted from the "IMG", a text ending in 0 (empty: one 0 byte), u8 bits per
//        pixel (1 or 8), u8 flags (0x80: a palette follows: u16 count, count x RGB), u16 width, u16 height, the
//        rows.  A 1 bit row is ceil(width / 8) bytes, the lowest bit being the leftmost pixel.
// No picture in the game's own files is packed; one that is (a flag other than 0 or 0x80) is refused.

export interface Img {
  bits: 1 | 8; width: number; height: number;
  /** red, green, blue per colour; empty = no palette */
  palette: Uint8Array;
  /** the rows as they are in the file (8 bits: width * height bytes; 1 bit: ceil(width / 8) * height bytes) */
  data: Uint8Array;
}

const u16 = (d: Uint8Array, o: number) => d[o] | d[o + 1] << 8;
const u32 = (d: Uint8Array, o: number) => (u16(d, o) | u16(d, o + 2) << 16) >>> 0;
const isMark = (d: Uint8Array, o: number, m: string) =>
  d[o] === m.charCodeAt(0) && d[o + 1] === m.charCodeAt(1) && d[o + 2] === m.charCodeAt(2) && d[o + 3] === 0x1a;

/** the picture that starts at `at`, and where it ends.  Throws with what is wrong with it. */
export function readImg(d: Uint8Array, at = 0): Img & { end: number } {
  if (at < 0 || at + 8 > d.length || !isMark(d, at, 'IMG')) throw new Error('not a picture (it does not start with "IMG")');
  const end = at + u32(d, at + 4);
  if (end > d.length) throw new Error('the picture is cut short');
  let o = at + 8;
  while (o < end && d[o]) o++;                             // the picture's text
  o++;
  if (o + 2 > end) throw new Error('the picture is cut short');
  const bits = d[o], flags = d[o + 1];
  o += 2;
  if (bits !== 1 && bits !== 8) throw new Error(`a picture of ${bits} bits per pixel`);
  if (flags !== 0 && flags !== 0x80) throw new Error(`a picture with the flags 0x${flags.toString(16)}: packed pictures are not read`);
  let palette = new Uint8Array(0);
  if (flags === 0x80) {
    if (o + 2 > end) throw new Error('the picture is cut short');
    const n = u16(d, o) * 3;
    o += 2;
    if (o + n > end) throw new Error('the picture is cut short');
    palette = d.slice(o, o + n);
    o += n;
  }
  if (o + 4 > end) throw new Error('the picture is cut short');
  const width = u16(d, o), height = u16(d, o + 2);
  o += 4;
  const size = (bits === 1 ? Math.ceil(width / 8) : width) * height;
  if (o + size > end) throw new Error('the picture is cut short');
  return { bits, width, height, palette, data: d.slice(o, o + size), end };
}

/** the picture as a file's bytes: an empty text, the flag 0x80 exactly when it has a palette */
export function writeImg(i: Img): Uint8Array {
  const n = i.palette.length / 3;
  const out = new Uint8Array(8 + 1 + 2 + (n ? 2 + n * 3 : 0) + 4 + i.data.length);
  out.set([0x49, 0x4d, 0x47, 0x1a]);
  let o = 8 + 1;                                           // the empty text is its ending 0
  out[o++] = i.bits;
  out[o++] = n ? 0x80 : 0;
  if (n) {
    out[o++] = n & 255; out[o++] = n >> 8;
    out.set(i.palette, o);
    o += n * 3;
  }
  out[o++] = i.width & 255; out[o++] = i.width >> 8;
  out[o++] = i.height & 255; out[o++] = i.height >> 8;
  out.set(i.data, o);
  const len = out.length;
  out[4] = len & 255; out[5] = len >> 8 & 255; out[6] = len >> 16 & 255; out[7] = len >>> 24;
  return out;
}

/** the files of an archive by name (lower case).  Throws with what is wrong with it. */
export function readDir(d: Uint8Array): Map<string, Uint8Array> {
  if (d.length < 12 || !isMark(d, 0, 'DIR')) throw new Error('not an archive (it does not start with "DIR")');
  const table = u32(d, 8);
  if (table + 4 + 1024 * 4 > d.length) throw new Error('the archive\'s table is beyond its end');
  const files = new Map<string, Uint8Array>();
  for (let k = 0; k < 1024; k++) {
    let at = u32(d, table + 4 + 4 * k);
    for (let n = 0; at; n++) {
      if (n >= 4096) throw new Error('an archive chain of more than 4096 entries');
      const e = table + at;
      if (e + 13 > d.length) throw new Error('an archive entry is beyond the archive\'s end');
      const next = u32(d, e + 0), pos = u32(d, e + 4), len = u32(d, e + 8);
      let o = e + 12;
      while (o < d.length && d[o]) o++;
      if (o >= d.length) throw new Error('an archive entry\'s name is cut short');
      if (pos + len > d.length) throw new Error('an archive file is beyond the archive\'s end');
      let name = '';
      for (let c = e + 12; c < o; c++) name += String.fromCharCode(d[c]);
      files.set(name.toLowerCase(), d.slice(pos, pos + len));
      at = next;
    }
  }
  return files;
}
