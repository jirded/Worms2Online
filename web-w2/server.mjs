// The server of Worms 2 in the browser: a local tool as it is, and with --public the site's server behind a
// reverse proxy that does HTTPS (deploy/README.md).
//
//   node web-w2/server.mjs --data "<Worms 2 folder>" [--port 8095] [--host 127.0.0.1] [--relay-tcp 8096]
//        [--public] [--behind-proxy] [--site worms.example] [--contact legal@worms.example]
//
// Serves the page (web-w2/dist), the game module (/game.wasm = out/web/w2.wasm) and the game
// folder the way the host's I/O worker reads it (web/src/host/datacache.ts):
//   /data-manifest           every file and folder: {files: [{p, s, m} | {p, d: 1}], blocks}
//   /data-blocks/<path>?b=&n= blocks b .. b+n-1 of 1 MiB of a file
//   /data/<path>             the file, with byte ranges
//   /server.json             what the page asks of the server: {log, contact}
// and, as WebSockets from its own pages only, /lobby (lobby.mjs: the rooms) and /relay (relay.mjs: the games'
// messages).  Every answer is cross-origin isolated (COOP/COEP), which SharedArrayBuffer needs.  The game folder
// is read only, and ALL OF IT IS SERVED: a public server gets a clean copy (deploy/game_copy.sh).
//
// --public        the server anyone reaches: the pages' log lines are not taken (locally POST /log appends them to
//                 a file), a client has a limit of connections, the relay makes only the rooms the lobby's pages
//                 name, the module is sent compressed, a folder's dot files are not served.
// --behind-proxy  the client's address is the proxy's X-Forwarded-For (only then: anyone can send that header)
// --site <name>   answer only for this host name (another gets 421)
// --contact <a>   where rights holders write to: the page shows it
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRelay } from './relay.mjs';
import { createLobby } from './lobby.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def; };
const DATA = path.resolve(arg('--data', process.env.W2_DATA ?? ''));
const DIST = path.resolve(arg('--dist', path.join(here, 'dist')));
const WASM = path.resolve(arg('--wasm', path.join(here, '../out/web/w2.wasm')));
const PORT = +arg('--port', '8095'), HOST = arg('--host', '127.0.0.1');
const PUBLIC = argv.includes('--public'), PROXIED = argv.includes('--behind-proxy');
const SITE = arg('--site', '').toLowerCase(), CONTACT = arg('--contact', '');
const BLOCK = 1 << 20, MAX_RUN = 8;
const LOGFILE = path.resolve(arg('--log', path.join(here, '../out/web-w2-browser.log')));
/** WebSockets one address may hold at once (a player has two: the lobby and a game), and all of them together */
const MAX_SOCKETS_EACH = 12, MAX_SOCKETS = 800;
if (!DATA || !fs.existsSync(path.join(DATA, 'worms2.exe'))) {
  console.error('usage: node web-w2/server.mjs --data "<folder with worms2.exe>"'); process.exit(2);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.map': 'application/json',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };
// What the page may do: its own scripts, styles, workers, files and sockets, and the game module (WebAssembly).
const CSP = ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:",
  "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');
const ISO = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

async function manifest() {
  const files = [];
  async function walk(dir, rel) {
    const ents = (await fsp.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of ents) {
      if (PUBLIC && e.name.startsWith('.')) continue;
      const p = rel ? `${rel}/${e.name}` : e.name, full = path.join(dir, e.name);
      if (e.isDirectory()) { files.push({ p, d: 1 }); await walk(full, p); }
      else if (e.isFile()) { const st = await fsp.stat(full); files.push({ p, s: st.size, m: Math.floor(st.mtimeMs / 1000) }); }
    }
  }
  await walk(DATA, '');
  return { v: 1, files, blocks: { url: '/data-blocks/', size: BLOCK, max: MAX_RUN } };
}
// The walk takes seconds on a slow disk (14 s for Worms 2's 4800 files on WSL's /mnt/c), and the page waits for it
// before the game starts: it is made when the server starts and kept.  An answer older than 30 s (the public
// server: 10 minutes, its folder changes at a release) is still sent at once and renewed behind it, so a file
// changed in the game folder is seen by the load after the next.
let manifestJson = null, manifestAt = 0, manifestBusy = false;
function manifestCached() {
  const renew = () => {
    manifestBusy = true;
    const p = manifest().then(m => JSON.stringify(m));
    p.then(() => { manifestJson = p; manifestAt = Date.now(); }, e => console.error(`manifest: ${e}`)).finally(() => { manifestBusy = false; });
    return p;
  };
  if (!manifestJson) return manifestJson = renew();
  if (!manifestBusy && Date.now() - manifestAt > (PUBLIC ? 600000 : 30000)) renew();
  return manifestJson;
}
/** a path below `root` from URL segments, or null when it would leave it (the public server: or names a dot file) */
function inside(root, urlPath) {
  let parts;
  try { parts = urlPath.split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
  if (PUBLIC && parts.some(s => s.startsWith('.'))) return null;
  const full = path.resolve(root, parts.join(path.sep));
  return full === root || full.startsWith(root + path.sep) ? full : null;
}
async function readRange(file, start, len) {
  const fh = await fsp.open(file, 'r');
  try { const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, start); return b.subarray(0, bytesRead); }
  finally { await fh.close(); }
}
function send(res, code, headers, body) {
  res.writeHead(code, { ...ISO, ...headers });
  res.end(body);
}
/** A file that is sent whole and asked for again at every load (the module, the page's files): kept in memory
 *  with a mark of what it holds, so a browser that has it is told "the same" (304); the module also compressed
 *  (brotli: 6.9 MB -> about a third), once, for whoever takes that.  Read again when the file has changed. */
const kept = new Map();
async function whole(file, compress) {
  const st = await fsp.stat(file), k = kept.get(file);
  if (k && k.m === st.mtimeMs && k.s === st.size) return k;
  const body = await fsp.readFile(file);
  const e = { m: st.mtimeMs, s: st.size, body, tag: `"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`, br: null };
  kept.set(file, e);
  if (compress) zlib.brotliCompress(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } },
    (err, out) => { if (!err && kept.get(file) === e) { e.br = out; console.log(`${path.basename(file)}: ${body.length} bytes, ${out.length} compressed`); } });
  return e;
}
function sendWhole(req, res, e, type) {
  const h = { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: e.tag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === e.tag) return send(res, 304, h, '');
  const br = e.br && /\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const body = br ? e.br : e.body;
  if (br) h['Content-Encoding'] = 'br';
  return send(res, 200, { ...h, 'Content-Length': body.length }, req.method === 'HEAD' ? '' : body);
}
/** who asks: the proxy's word for it when there is a proxy, else the connection's other end */
const clientOf = req => (PROXIED && String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim()) || req.socket.remoteAddress || '?';
/** whether the request is for this site (--site), when one is named */
const forUs = req => !SITE || String(req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '') === SITE;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const p = url.pathname;
  try {
    if (!forUs(req)) return send(res, 421, {}, 'not this site');
    if (!PUBLIC && req.method === 'POST' && p === '/log') {   // the page's log lines, for whoever debugs on this machine
      const chunks = []; for await (const c of req) chunks.push(c);
      await fsp.appendFile(LOGFILE, Buffer.concat(chunks).toString('utf8') + '\n');
      return send(res, 204, {}, '');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { Allow: 'GET, HEAD' }, '');
    if (p === '/server.json') return send(res, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }, JSON.stringify({ log: !PUBLIC, contact: CONTACT }));
    if (p === '/robots.txt') return send(res, 200, { 'Content-Type': MIME['.txt'] }, 'User-agent: *\nDisallow: /data/\nDisallow: /data-blocks/\nDisallow: /data-manifest\nDisallow: /game.wasm\n');
    if (p === '/data-manifest') {
      return send(res, 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }, await manifestCached());
    }
    if (p.startsWith('/data-blocks/')) {
      const f = inside(DATA, p.slice('/data-blocks/'.length));
      if (!f || !fs.existsSync(f)) return send(res, 404, {}, 'not found');
      const size = (await fsp.stat(f)).size, b = +(url.searchParams.get('b') ?? 0), n = +(url.searchParams.get('n') ?? 1);
      const start = b * BLOCK, end = Math.min(size, (b + n) * BLOCK);
      if (!(Number.isInteger(b) && b >= 0 && Number.isInteger(n) && n >= 1 && n <= MAX_RUN) || start >= size) return send(res, 416, {}, '');
      const body = await readRange(f, start, end - start);
      return send(res, 200, { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-cache' }, req.method === 'HEAD' ? '' : body);
    }
    if (p.startsWith('/data/')) {
      const f = inside(DATA, p.slice('/data/'.length));
      if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, {}, 'not found');
      const size = (await fsp.stat(f)).size, m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      if (m) {
        const start = +m[1], end = Math.min(size - 1, m[2] ? +m[2] : size - 1);
        if (start > end) return send(res, 416, { 'Content-Range': `bytes */${size}` }, '');
        const body = await readRange(f, start, end - start + 1);
        return send(res, 206, { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': body.length, 'Accept-Ranges': 'bytes' }, req.method === 'HEAD' ? '' : body);
      }
      // a whole file (the menu's terrain picture, a voice to hear, the music): streamed, not read into memory
      res.writeHead(200, { ...ISO, 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
    }
    if (p === '/game.wasm') return sendWhole(req, res, await whole(WASM, PUBLIC), 'application/wasm');
    const f = inside(DIST, p === '/' ? 'index.html' : p);
    if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory() || (PUBLIC && f.endsWith('.map'))) return send(res, 404, {}, 'not found');
    res.setHeader('Content-Security-Policy', CSP);
    return sendWhole(req, res, await whole(f, false), MIME[path.extname(f)] ?? 'application/octet-stream');
  } catch (e) {
    console.error(`${req.method} ${p}: ${e}`);
    if (!res.headersSent) send(res, 500, {}, PUBLIC ? 'error' : String(e)); else res.end();
  }
});
// The relay of network matches (relay.mjs): the pages' games reach it as a WebSocket at /relay, from this
// server's own pages only; --relay-tcp <port> also lets native builds on this machine into the same rooms.
// The lobby (lobby.mjs: the list of rooms, a room's members and chat, the host's start) is a WebSocket at /lobby.
// The public server: the relay makes only the rooms the lobby's pages name (w2-<room>-<12 hex>: online.ts
// gameRoom), and an address has a limit of sockets.
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const relay = createRelay({ log: s => console.log(`${stamp()} [relay] ${s}`), roomOk: name => !PUBLIC || /^w2-[a-z0-9]{6}-[0-9a-f]{12}$/.test(name) });
const lobby = createLobby({ log: s => console.log(`${stamp()} [lobby] ${s}`) });
const sockets = new Map();           // address -> how many WebSockets it holds
let socketsInAll = 0;
server.on('upgrade', (req, socket, head) => {
  let path = '', own = false;
  try { path = new URL(req.url ?? '/', 'http://x').pathname; own = new URL(req.headers.origin ?? '').host === req.headers.host; } catch { /* no origin: not a page of ours */ }
  const who = clientOf(req), has = sockets.get(who) ?? 0;
  if (!own || !forUs(req) || (path !== '/relay' && path !== '/lobby') || (PUBLIC && (has >= MAX_SOCKETS_EACH || socketsInAll >= MAX_SOCKETS))) {
    if (own && PUBLIC && has >= MAX_SOCKETS_EACH) console.log(`${stamp()} ${who}: too many connections`);
    socket.destroy(); return;
  }
  sockets.set(who, has + 1); socketsInAll++;
  socket.once('close', () => { const n = (sockets.get(who) ?? 1) - 1; if (n > 0) sockets.set(who, n); else sockets.delete(who); socketsInAll--; });
  (path === '/relay' ? relay : lobby).ws(req, socket, head);
});
const RELAY_TCP = +arg('--relay-tcp', '0');
if (RELAY_TCP && !PUBLIC) net.createServer(s => relay.tcp(s)).listen(RELAY_TCP, '127.0.0.1', () => console.log(`relay for native builds: tcp://127.0.0.1:${RELAY_TCP}`));
const t0 = Date.now();
manifestCached().then(j => console.log(`game folder listed in ${((Date.now() - t0) / 1000).toFixed(1)} s (${(j.length / 1024).toFixed(0)} KiB)`), () => {});
if (PUBLIC) void whole(WASM, true).catch(e => console.error(`module: ${e}`));
server.requestTimeout = 60000; server.headersTimeout = 20000;
server.listen(PORT, HOST, () => {
  console.log(`Worms 2: http://localhost:${PORT}/  (${PUBLIC ? `public${SITE ? `, the site ${SITE}` : ''}${PROXIED ? ', behind a proxy' : ''}` : 'local'}; game folder ${DATA}, module ${WASM})`);
});
