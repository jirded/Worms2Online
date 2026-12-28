// The keys behind the buttons over the picture, and who holds them: plain arithmetic with no page in it, so it is
// tested alone (touch.ts listens to the buttons and passes the result to the game).
//
// Several fingers may be on the buttons at once, and two of them may mean one key.  So a key belongs to its owners
// (fingers): it goes down with the first one and up when the last one leaves, and an owner holds one key at a time.

/** the game's keys for a player's turn, by KeyboardEvent.code */
export const TOUCH_KEYS = {
  left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown',
  fire: 'Space', jump: 'Enter', flip: 'Backspace', worm: 'Tab',
} as const;
/** the fuse of a grenade, 1 to 5 seconds */
export const FUSE_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'] as const;

/** The arrow of the cross a finger is on, from its distance to the cross's middle in CSS pixels: the longer axis
 *  decides (on the diagonal the sideways one), and closer to the middle than `dead` it is none. */
export function crossKey(dx: number, dy: number, dead = 12): 'left' | 'right' | 'up' | 'down' | null {
  if (Math.hypot(dx, dy) < dead) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'up' : 'down';
}

export interface Held {
  /** the owner holds this key now and no other; null: none */
  set(owner: number, code: string | null): void;
  drop(owner: number): void;
  dropAll(): void;
  /** the keys that are down */
  held(): string[];
}
/** `press` is told of every key that goes down or up, once each */
export function createHeld(press: (code: string, down: boolean) => void): Held {
  const owners = new Map<number, string>();
  const isHeld = (code: string) => [...owners.values()].includes(code);
  function set(owner: number, code: string | null) {
    const was = owners.get(owner) ?? null;
    if (was === code) return;
    owners.delete(owner);
    if (was !== null && !isHeld(was)) press(was, false);
    if (code === null) return;
    const already = isHeld(code);
    owners.set(owner, code);
    if (!already) press(code, true);
  }
  return {
    set,
    drop(owner) { set(owner, null); },
    dropAll() { for (const owner of [...owners.keys()]) set(owner, null); },
    held: () => [...new Set(owners.values())],
  };
}
