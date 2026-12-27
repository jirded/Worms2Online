// A terrain's source: what a player's drawn terrain is kept as, written to a .w2land file and sent to the other
// players of an online room.  It is a small JSON text (the shape is deflated and written in base64).  The text
// may come from another player or from a file made to do harm, so unpackLand checks everything and never inflates
// more than a shape can be: a deflated 64 MB of zeros must not cost the page 64 MB.
import { SHAPE_BYTES } from './landgen';
import { tx } from './i18n';

export interface LandSource { name: string; theme: string; water: string; cavern: boolean; shape: Uint8Array }

export const NAME_MAX = 40;
/** the most a terrain may weigh (packed shape, bytes) to be sent to a room */
export const ONLINE_MAX = 30000;
/** a correct packed terrain is far shorter than this: a longer text is refused unread */
export const TEXT_MAX = 400000;

/** a name without control characters, cut to NAME_MAX characters; never refused, an empty one is "My terrain" */
export function cleanName(s: string): string {
  const n = [...String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim()].slice(0, NAME_MAX).join('').trim();
  return n || tx('My terrain');
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** inflated in pieces; null as soon as more than `limit` bytes have come out (the rest is never inflated) */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array | null> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
function fromBase64(s: string): Uint8Array | null {
  if (!BASE64.test(s)) return null;
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function packLand(s: LandSource): Promise<string> {
  return JSON.stringify({ w2land: 1, name: cleanName(s.name), theme: s.theme, water: s.water, cavern: s.cavern,
    shape: toBase64(await deflate(s.shape)) });
}

/** the number of bytes the packed shape of a packed text takes (from the base64's length); 0 for a text that is none
 *  (one longer than any terrain's text is not read: it may come from the network) */
export function packedBytes(text: string): number {
  if (typeof text !== 'string' || text.length > TEXT_MAX) return 0;
  let j: any;
  try { j = JSON.parse(text); } catch { return 0; }
  const s = j && typeof j === 'object' ? j.shape : null;
  if (typeof s !== 'string' || s.length % 4) return 0;
  return s.length / 4 * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);
}

/** a folder name of the game's data */
const isFolder = (s: unknown): s is string =>
  typeof s === 'string' && s.length >= 1 && s.length <= 64 && s !== '.' && s !== '..' && !/[\u0000-\u001f\u007f-\u009f/\\]/.test(s);

export async function unpackLand(text: string): Promise<LandSource> {
  if (typeof text !== 'string' || text.length > TEXT_MAX) throw new Error(tx('This is not a terrain file of this page.'));
  let j: any;
  try { j = JSON.parse(text); } catch { throw new Error(tx('This is not a terrain file of this page.')); }
  if (!j || typeof j !== 'object' || typeof j.w2land !== 'number') throw new Error(tx('This is not a terrain file of this page.'));
  if (j.w2land > 1) throw new Error(tx('This terrain was made by a newer version of the page.'));
  const damaged = () => new Error(tx('This terrain file is damaged.'));
  if (j.w2land !== 1 || !isFolder(j.theme) || !isFolder(j.water) || typeof j.cavern !== 'boolean'
      || typeof j.name !== 'string' || typeof j.shape !== 'string') throw damaged();
  const packed = fromBase64(j.shape);
  if (!packed) throw damaged();
  let shape: Uint8Array | null;
  try { shape = await inflate(packed, SHAPE_BYTES); } catch { throw damaged(); }
  if (!shape || shape.length !== SHAPE_BYTES) throw damaged();
  return { name: cleanName(j.name), theme: j.theme, water: j.water, cavern: j.cavern, shape };
}

/** the file's sum: the first 16 hex characters of its SHA-256 */
export async function fileSum(file: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', file as BufferSource));
  return [...d.subarray(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('');
}
