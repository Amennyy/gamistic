import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { once } from 'node:events';

import { WebSocketServer } from '../server/websocket.js';

/**
 * Direct tests of the built-in RFC 6455 server, using a raw TCP client instead
 * of a library, so the framing rules (masking, fragmentation, control frames,
 * payload limits) are exercised on both the send and the receive side.
 */

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const server = http.createServer((req, res) => res.writeHead(404).end());
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
const received = [];
wss.on('connection', (socket) => {
  socket.on('message', (data) => {
    received.push(data);
    socket.send(`echo:${data}`);
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

test.after(() => {
  wss.close();
  server.close();
});

/** Client-side frame builder (masked, as the spec requires). */
function frame(opcode, payload, { fin = true, mask = true } = {}) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const maskKey = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const masked = body.map((byte, index) => byte ^ maskKey[index % 4]);

  let header;
  if (body.length < 126) {
    header = Buffer.alloc(2);
    header[1] = body.length;
  } else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  header[0] = (fin ? 0x80 : 0) | opcode;
  header[1] |= mask ? 0x80 : 0;
  return Buffer.concat([header, mask ? maskKey : Buffer.alloc(0), masked]);
}

/** Minimal frame reader for server → client traffic. */
function makeReader(socket) {
  let buffer = Buffer.alloc(0);
  const frames = [];
  const waiters = [];

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (buffer.length < 2) break;
      const opcode = buffer[0] & 0x0f;
      const masked = (buffer[1] & 0x80) !== 0;
      let length = buffer[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) break;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) break;
        length = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
      if (masked) offset += 4;
      if (buffer.length < offset + length) break;
      const payload = Buffer.from(buffer.subarray(offset, offset + length));
      if (maskKey) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
      buffer = buffer.subarray(offset + length);
      frames.push({ opcode, payload });
      for (const waiter of waiters.splice(0)) waiter();
    }
  });

  return async function next(timeout = 2000) {
    const deadline = Date.now() + timeout;
    while (!frames.length) {
      if (Date.now() > deadline) throw new Error('timed out waiting for a frame');
      await new Promise((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, 25);
      });
    }
    return frames.shift();
  };
}

async function connect(path = '/ws') {
  const socket = net.connect(port, '127.0.0.1');
  await once(socket, 'connect');
  const key = Buffer.from('frontline-test-key').toString('base64');
  socket.write(
    `GET ${path} HTTP/1.1\r\n` +
      'Host: 127.0.0.1\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Key: ${key}\r\n` +
      'Sec-WebSocket-Version: 13\r\n\r\n'
  );

  const head = [];
  let handshake = '';
  const collector = (chunk) => {
    handshake += chunk.toString('latin1');
    if (handshake.includes('\r\n\r\n')) {
      socket.off('data', collector);
      // Anything after the headers belongs to the frame reader.
      const rest = handshake.slice(handshake.indexOf('\r\n\r\n') + 4);
      if (rest) socket.emit('data', Buffer.from(rest, 'latin1'));
    }
  };
  socket.on('data', collector);
  void head;

  const deadline = Date.now() + 2000;
  while (!handshake.includes('\r\n\r\n')) {
    if (Date.now() > deadline) throw new Error('handshake timed out');
    await new Promise((r) => setTimeout(r, 10));
  }

  return { socket, key, handshake, next: makeReader(socket) };
}

test('completes the handshake with the correct accept key', async () => {
  const { socket, key, handshake } = await connect();
  assert.ok(
    handshake.includes('HTTP/1.1 101 Switching Protocols'),
    `unexpected handshake: ${JSON.stringify(handshake.slice(0, 120))}`
  );
  const expected = createHash('sha1').update(key + GUID).digest('base64');
  // Base64 contains + and /, so compare literally rather than via RegExp.
  assert.ok(handshake.includes(`Sec-WebSocket-Accept: ${expected}`), 'accept key must match RFC 6455');
  socket.destroy();
});

test('rejects an upgrade on the wrong path', async () => {
  const socket = net.connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(
    'GET /not-ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Key: ZnJvbnRsaW5lLXRlc3Qta2V5\r\nSec-WebSocket-Version: 13\r\n\r\n'
  );
  let response = '';
  socket.on('data', (chunk) => (response += chunk.toString()));
  await new Promise((r) => setTimeout(r, 100));
  assert.match(response, /404 Not Found/);
  socket.destroy();
});

test('echoes a masked text frame', async () => {
  const { socket, next } = await connect();
  socket.write(frame(0x1, 'hello'));
  const reply = await next();
  assert.equal(reply.opcode, 0x1);
  assert.equal(reply.payload.toString(), 'echo:hello');
  socket.destroy();
});

test('reassembles a fragmented message', async () => {
  const { socket, next } = await connect();
  socket.write(frame(0x1, 'frag', { fin: false }));
  socket.write(frame(0x0, 'ment', { fin: false }));
  socket.write(frame(0x0, 'ed', { fin: true }));
  const reply = await next();
  assert.equal(reply.payload.toString(), 'echo:fragmented');
  socket.destroy();
});

test('answers ping with a pong carrying the same payload', async () => {
  const { socket, next } = await connect();
  socket.write(frame(0x9, 'beat'));
  const reply = await next();
  assert.equal(reply.opcode, 0xa);
  assert.equal(reply.payload.toString(), 'beat');
  socket.destroy();
});

test('sends a 16-bit length frame for larger payloads', async () => {
  const { socket, next } = await connect();
  const big = 'x'.repeat(300);
  socket.write(frame(0x1, big));
  const reply = await next();
  assert.equal(reply.payload.toString(), `echo:${big}`);
  socket.destroy();
});

test('closes the connection when a client frame is not masked', async () => {
  const { socket } = await connect();
  let closed = false;
  socket.on('close', () => (closed = true));
  socket.write(frame(0x1, 'unmasked', { mask: false }));
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(closed || socket.destroyed, 'server must drop an unmasked frame');
  socket.destroy();
});

test('closes the connection when a message exceeds the payload cap', async () => {
  const { socket } = await connect();
  let closed = false;
  socket.on('close', () => (closed = true));
  socket.write(frame(0x1, 'y'.repeat(4000)));
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(closed || socket.destroyed, 'oversized frame must be rejected');
  socket.destroy();
});
