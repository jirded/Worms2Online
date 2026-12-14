// A WebSocket's server side, as much of RFC 6455 as the relay and the lobby need: whole messages (also sent in
// pieces), text or binary, ping, close.  No package.
//
//   server.on('upgrade', (req, socket, head) => { const c = acceptWs(req, socket, head, { onMessage, onClose }); })
//   c.send(Buffer | string)   c.close()
import crypto from 'node:crypto';

/** Answers the upgrade and returns the connection, or null when the request is not a WebSocket's.
 *  onMessage(data: Buffer, isText), onClose() once; `max`: the largest message taken (a larger one closes). */
export function acceptWs(req, socket, head, { max = 65536, onMessage, onClose, keepAlive = 30 }) {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') { socket.destroy(); return null; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0), open = true, parts = [], size = 0, kind = 2;
  const put = (op, payload) => {
    const n = payload.length;
    let h;
    if (n < 126) h = Buffer.from([0x80 | op, n]);
    else if (n < 65536) h = Buffer.from([0x80 | op, 126, n >> 8, n & 0xff]);
    else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeUInt32BE(n, 6); }
    socket.write(Buffer.concat([h, payload]));
  };
  const close = () => { if (open) { open = false; try { put(8, Buffer.alloc(0)); } catch { /* gone already */ } socket.end(); } };
  // A page that vanished without a word (a laptop's lid, a train's tunnel) is still "there" for hours: a ping
  // every `keepAlive` seconds, which a browser answers by itself, and out with whoever was silent for 2.5 of them.
  let heard = Date.now();
  const beat = keepAlive > 0 ? setInterval(() => {
    if (Date.now() - heard > 2500 * keepAlive) { open = false; socket.destroy(); }
    else if (open) try { put(9, Buffer.alloc(0)); } catch { /* gone already */ }
  }, 1000 * keepAlive) : null;
  beat?.unref?.();
  socket.on('data', d => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    heard = Date.now();
    while (open && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let n = buf[1] & 0x7f, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (buf.length < 10) return; if (buf.readUInt32BE(2)) return close(); n = buf.readUInt32BE(6); at = 10; }
      if (!masked || n > max) return close();                    // a browser always masks
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), p = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) p[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      if (op === 8) return close();
      if (op === 9) { put(10, p); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2) kind = op;                       // 0: another piece of the message begun
      parts.push(p); size += n;
      if (size > max) return close();
      if (fin) { const m = parts.length === 1 ? p : Buffer.concat(parts); parts = []; size = 0; onMessage(m, kind === 1); }
    }
  });
  socket.on('error', () => {});
  socket.on('end', () => socket.destroy());        // an HTTP server's sockets stay half open: the other side has gone
  socket.on('close', () => { open = false; if (beat) clearInterval(beat); onClose(); });
  return { send(data) { if (open) typeof data === 'string' ? put(1, Buffer.from(data, 'utf8')) : put(2, data); }, close };
}
