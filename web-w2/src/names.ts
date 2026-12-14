// Names for worms, drawn at random (the menu's and the room's "Random names").  The page's own list: none of it is
// the game's.  Every name is one the game can show (code page 1252) and fits a worm (17 characters).
// A pure module: web-w2/test/names.test.mjs.
export const WORM_NAMES = [
  // the menu's default teams
  'Ruda', 'Pepa', 'Franta', 'Lojza', 'Venca', 'Tonda', 'Jarda', 'Karel',
  'Bit', 'Byte', 'Chip', 'Pixel', 'Kernel', 'Cache', 'Stack', 'Heap',
  'Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si', 'Octave',
  'North', 'East', 'South', 'West', 'Zenith', 'Nadir', 'Dawn', 'Dusk',
  'Oak', 'Birch', 'Pine', 'Elm', 'Ash', 'Yew', 'Fir', 'Lime',
  'Iron', 'Zinc', 'Tin', 'Lead', 'Gold', 'Neon', 'Argon', 'Boron',
  // what a worm is and does
  'Wriggle', 'Squirm', 'Noodle', 'Digger', 'Tunnel', 'Burrow', 'Compost', 'Slinky',
  'Loam', 'Pebble', 'Gravel', 'Clod', 'Sprout', 'Mulch', 'Topsoil', 'Mudlark',
  // what a worm eats, or would
  'Radish', 'Turnip', 'Parsnip', 'Beetroot', 'Pickle', 'Gherkin', 'Biscuit', 'Crumpet',
  'Muffin', 'Waffle', 'Custard', 'Nugget', 'Dumpling', 'Pretzel', 'Bagel', 'Toffee',
  // what a worm throws
  'Boomer', 'Fuse', 'Kaboom', 'Dynamo', 'Rocket', 'Mortar', 'Banger', 'Sparky',
  'Flint', 'Cinder', 'Ember', 'Soot', 'Ricochet', 'Fizz', 'Whizz', 'Thud',
  // ranks
  'Sarge', 'Major', 'Corporal', 'Captain', 'Admiral', 'Rookie', 'Scout', 'Ranger',
  // more people
  'Jindra', 'Vilda', 'Standa', 'Milda', 'Zdena', 'Béda', 'Otík', 'Míla',
  'Otto', 'Hugo', 'Greta', 'Wilma', 'Edna', 'Mabel', 'Cyril', 'Basil',
];

/** `n` different names from the list, in a random order, none of them one of `taken` (the other teams' worms)
 *  as long as the list has others (`rnd`: Math.random's stand-in for a test) */
export function randomWorms(n = 8, rnd: () => number = Math.random, taken: string[] = []): string[] {
  const used = new Set(taken.map(s => s.trim().toLowerCase())), free = WORM_NAMES.filter(s => !used.has(s.toLowerCase()));
  const pool = free.length >= n ? free : WORM_NAMES.slice(), out: string[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length) % pool.length, 1)[0]);
  return out;
}
