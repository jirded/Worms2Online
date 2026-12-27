// The original front end's own scheme, "Default": the rules and weapons its menus start from, and the one
// scheme it lets nobody overwrite.  It is no file of the game folder: frontend.exe carries it as two resources
// of the type "DAT" and loads them by number: 289 the rules (an .opt file), 133 the weapons (a .wep file).  This
// reads them out, so that the page can offer the scheme beside the folder's own (Options/*.opt, Weapons/*.wep):
// the server does it for a game folder that has the front end (server.mjs), and a clean copy for a public
// server, which has no frontend.exe, gets them as two files of those folders (deploy/game_copy.sh):
//
//   node web-w2/fescheme.mjs <frontend.exe> <game folder>     writes <game folder>/Options/Default.opt and
//                                                             Weapons/Default.wep (not over a file that is there)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** what the scheme's two files are called, as files of the folders the page lists (prepare.ts schemesOf knows
 *  the name) */
export const DEFAULT_FILES = { opt: ['Options', 'Default.opt'], wep: ['Weapons', 'Default.wep'] };
const TYPE = 'DAT', RULES = 289, WEAPONS = 133;

/** A resource of a Windows program by its type and number (the first language it is there in), or null: not a
 *  program, or no such resource.  `type`: a name ('DAT') or a number. */
export function peResource(buf, type, id) {
  try {
    const pe = buf.readUInt32LE(0x3c);
    if (buf.readUInt16LE(0) !== 0x5a4d || buf.readUInt32LE(pe) !== 0x4550) return null;
    const nsec = buf.readUInt16LE(pe + 6), opt = pe + 24, optSize = buf.readUInt16LE(pe + 20);
    const dirs = opt + (buf.readUInt16LE(opt) === 0x20b ? 112 : 96);       // PE32+ : PE32
    const rsrc = buf.readUInt32LE(dirs + 2 * 8);
    if (!rsrc) return null;
    const off = rva => {
      for (let i = 0; i < nsec; i++) {
        const s = opt + optSize + i * 40, va = buf.readUInt32LE(s + 12), raw = buf.readUInt32LE(s + 16);
        if (rva >= va && rva < va + raw) return buf.readUInt32LE(s + 20) + rva - va;
      }
      throw new RangeError('not in a section');
    };
    const root = off(rsrc);
    /** the entry of a directory that is named or numbered so: where it leads (the top bit: a directory) */
    const entry = (dir, want) => {
      const n = buf.readUInt16LE(dir + 12) + buf.readUInt16LE(dir + 14);
      for (let i = 0; i < n; i++) {
        const e = dir + 16 + i * 8, name = buf.readUInt32LE(e);
        let is;
        if (name & 0x80000000) {
          const s = root + (name & 0x7fffffff), len = buf.readUInt16LE(s);
          is = typeof want === 'string' && buf.toString('utf16le', s + 2, s + 2 + 2 * len).toLowerCase() === want.toLowerCase();
        } else is = name === want;
        if (is) return buf.readUInt32LE(e + 4);
      }
      return null;
    };
    const sub = v => v !== null && v & 0x80000000 ? root + (v & 0x7fffffff) : null;
    const names = sub(entry(root, type)), langs = names === null ? null : sub(entry(names, id));
    if (langs === null || !(buf.readUInt16LE(langs + 12) + buf.readUInt16LE(langs + 14))) return null;
    const leaf = buf.readUInt32LE(langs + 16 + 4);
    if (leaf & 0x80000000) return null;
    const data = off(buf.readUInt32LE(root + leaf)), size = buf.readUInt32LE(root + leaf + 4);
    return data + size <= buf.length ? buf.subarray(data, data + size) : null;
  } catch { return null; }                               // a read beyond the file: not what this knows
}

/** The front end's Default scheme: its rules file and its weapons file, each null when this front end has no
 *  such resource or it is not such a file. */
export function defaultScheme(frontend) {
  const opt = peResource(frontend, TYPE, RULES), wep = peResource(frontend, TYPE, WEAPONS);
  return {
    opt: opt && opt.length >= 7 + 31 * 4 && opt.toString('latin1', 0, 7) === 'OPTFILE' ? opt : null,
    wep: wep && wep.length >= 0x18 + 38 * 35 * 4 && wep.toString('latin1', 0x10, 0x17) === 'WEPFILE' ? wep : null,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [exe, folder] = process.argv.slice(2);
  if (!exe || !folder) { console.error('usage: node web-w2/fescheme.mjs <frontend.exe> <game folder>'); process.exit(2); }
  const scheme = defaultScheme(fs.readFileSync(exe)), when = fs.statSync(exe).mtime;
  /** a folder's entry by its name, whatever its case */
  const inFolder = (dir, name) => fs.readdirSync(dir).find(n => n.toLowerCase() === name.toLowerCase());
  let made = 0;
  for (const kind of ['opt', 'wep']) {
    const [sub, name] = DEFAULT_FILES[kind], body = scheme[kind];
    if (!body) { console.log(`the front end's Default scheme: no ${kind === 'opt' ? 'rules' : 'weapons'} in ${exe}`); continue; }
    const dir = path.join(folder, inFolder(folder, sub) ?? sub);
    fs.mkdirSync(dir, { recursive: true });
    const there = inFolder(dir, name);
    if (there) { console.log(`the front end's Default scheme: ${path.join(dir, there)} is there already, left as it is`); continue; }
    fs.writeFileSync(path.join(dir, name), body);
    fs.utimesSync(path.join(dir, name), when, when);     // the page's cache knows a file by its size and time
    made++;
    console.log(`the front end's Default scheme: ${path.join(dir, name)} (${body.length} bytes)`);
  }
  process.exit(made || (scheme.opt && scheme.wep) ? 0 : 1);
}
