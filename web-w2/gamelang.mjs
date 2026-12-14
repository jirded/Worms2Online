// The game's own sentences in a language, as the file the game's runtime reads (runtime/w2/w2_lang.c: the format
// of W2-Plus's language files): made from gamelang/places.txt (where the game keeps each sentence, and its shape)
// and gamelang/<code>.txt (the sentences in that language, our own translation).  Nothing of the game's text is
// in either.  Used by build.mjs (dist/gamelang/<code>.dw2lang) and by test/gamelang.test.mjs.
//
//   places.txt   <number> <address>[,<address>] <shape> <longest>      # a comment
//   <code>.txt   @name <the language's name>   @codepage <1250 | 1252 ...>   <number><tab><sentence>

/** places.txt -> [{ n, places: [address], shape, limit }] */
export function parsePlaces(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const m = /^(\d+) ([0-9a-f]{8}(?:,[0-9a-f]{8})*) (!?(?:-|(?:%[sdu])+)) (\d+)$/.exec(line);
    if (!m) throw new Error(`places.txt: not a line of it: ${line}`);
    out.push({ n: +m[1], places: m[2].split(',').map(a => parseInt(a, 16)), shape: m[3], limit: +m[4] });
  }
  return out;
}
/** a sentence's shape: "!" when it starts with one, then its printf values in order ("-": none) */
export const shapeOf = s => (s.startsWith('!') ? '!' : '') + ((s.match(/%[sdu]/g) ?? []).join('') || '-');

/** <code>.txt -> { name, codePage, sentences: Map(number -> sentence) } */
export function parseLanguage(text, file = 'the language') {
  let name = '', codePage = 0;
  const sentences = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    let m;
    if ((m = /^@name (.+)$/.exec(line))) name = m[1].trim();
    else if ((m = /^@codepage (\d+)$/.exec(line))) codePage = +m[1];
    else if ((m = /^(\d+)\t(.*)$/.exec(line))) {
      if (sentences.has(+m[1])) throw new Error(`${file}: sentence ${m[1]} is there twice`);
      sentences.set(+m[1], m[2]);
    } else throw new Error(`${file}: not a line of it: ${line}`);
  }
  if (!name || !codePage) throw new Error(`${file}: it needs @name and @codepage`);
  return { name, codePage, sentences };
}

/** what is wrong with a language against the places, as sentences ([]: nothing) */
export function checkLanguage(places, lang) {
  const bad = [], enc = encoder(lang.codePage);
  for (const p of places) {
    const s = lang.sentences.get(p.n);
    if (s === undefined) { bad.push(`sentence ${p.n} is missing`); continue; }
    if (!s) bad.push(`sentence ${p.n} is empty`);
    if (shapeOf(s) !== p.shape) bad.push(`sentence ${p.n} has the shape ${shapeOf(s)}, the game's has ${p.shape}: ${s}`);
    if (/%(?![sdu])/.test(s)) bad.push(`sentence ${p.n} has a % that is no value of the game's: ${s}`);
    if (s.length > p.limit) bad.push(`sentence ${p.n} is ${s.length} long, at most ${p.limit}: ${s}`);
    if (s !== s.trim()) bad.push(`sentence ${p.n} has a space at an end`);
    for (const ch of s) if (enc(ch) < 0) bad.push(`sentence ${p.n} has "${ch}", which code page ${lang.codePage} lacks: ${s}`);
  }
  for (const n of lang.sentences.keys()) if (!places.some(p => p.n === n)) bad.push(`sentence ${n} is none of the game's`);
  return bad;
}

/** a character's byte in a code page, -1 when it has none */
function encoder(codePage) {
  const chars = new TextDecoder(`windows-${codePage}`).decode(Uint8Array.from({ length: 128 }, (_, i) => 128 + i));
  const map = new Map([...chars].map((ch, i) => [ch, 128 + i]).filter(([ch]) => ch.codePointAt(0) >= 0xa0 && ch !== '�'));
  return ch => { const c = ch.codePointAt(0); return c >= 0x20 && c < 0x7f ? c : map.get(ch) ?? -1; };
}

/** the language file: throws with what is wrong when something is */
export function buildLanguage(places, lang) {
  const bad = checkLanguage(places, lang);
  if (bad.length) throw new Error(`the game's sentences in ${lang.name}:\n  ${bad.join('\n  ')}`);
  const enc = encoder(lang.codePage), bytes = [];
  const u32 = v => bytes.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  const str = s => { u32(s.length); for (const ch of s) bytes.push(enc(ch)); };
  for (const ch of 'DW2Lang') bytes.push(ch.charCodeAt(0));
  u32(1); u32(lang.codePage); str(lang.name); u32(places.length);
  for (const p of places) {
    u32(p.n); u32(p.places.length);
    for (const a of p.places) { u32(a); u32(0); }
    str(lang.sentences.get(p.n));
  }
  return Uint8Array.from(bytes);
}
