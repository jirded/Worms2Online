// A TypeScript module of the page as something Node can import: bundled with esbuild (web/node_modules) into a
// temporary file.  For the unit tests of the page's pure modules and for dev/mkgame.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** rel: the module's path from the repository's root, e.g. 'web-w2/src/gamedat.ts' */
export async function loadTs(rel) {
  const esbuild = createRequire(path.join(root, 'web/package.json'))('esbuild');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'w2ts-')), path.basename(rel).replace(/\.ts$/, '.mjs'));
  await esbuild.build({ entryPoints: [path.join(root, rel)], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' });
  return import(pathToFileURL(out).href);
}
