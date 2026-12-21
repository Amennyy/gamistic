/**
 * Minimal RFC 6455 WebSocket server.
 *
 * There is one reason this exists: PROJECT FRONTLINE must boot on a freshly
 * cloned machine with **zero `npm install`**. The original implementation pulled
 * `ws`, which meant a deployment that only ran `npm start` crashed before it
 * could listen - the hosting proxy then answers with its own "page not found".
 *
 * Scope: exactly what this game needs and nothing more.
 *   - text and binary frames, fragmented messages, 16-bit and 64-bit lengths
 *   - ping / pong / close control frames, client masking (required by spec)
 *   - max payload enforcement, so a hostile frame cannot exhaust memory
 *   - the same small surface `ws` exposed: `clients`, `on('connection')`,
 *     `send`, `close`, `ping`, `terminate`, `readyState`, `EventEmitter` events
 *
 * It is not a general-purpose library: no permessage-deflate, no subprotocols,
 * no HTTP fallbacks. The protocol layer above it (shared/protocol.js) validates
 * everything that arrives.
 */

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export const CONNECTING = 0;
export const OPEN = 1;
export const CLOSING = 2;
export const CLOSED = 3;

const OPCODE = {
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
};

const EMPTY = Buffer.alloc(0);

export class WebSocketConnection extends EventEmitter {
  /**
   * @param {import('node:net').Socket} socket
   * @param {{ maxPayload?: number }} [options]
   */
  constructor(socket, { maxPayload = 32 * 1024 } = {}) {
    super();
    this.socket = socket;
    this.maxPayload = maxPayload;
    this.readyState = OPEN;
    this.isAlive = true;
    this.playerId = undefined;

    this._buffer = EMPTY;
    this._fragments = [];
    this._fragmentOpcode = null;
    this._closed = false;

    socket.setNoDelay?.(true);
    socket.on('data', (chunk) => this._receive(chunk));
    socket.on('error', (err) => {
      if (!this._closed) this.emit('error', err);
      this._finish();
    });
    socket.on('close', () => this._finish());
    socket.on('end', () => this._finish());
  }

  /* ------------------------------------------------------------------ */
  /* Sending                                                            */
  /* ------------------------------------------------------------------ */
  send(data, callback) {
    if (this.readyState !== OPEN) {
      callback?.(new Error('socket is not open'));
      return false;
    }
    let opcode = OPCODE.TEXT;
    let payload;
    if (typeof data === 'string') {
      payload = Buffer.from(data, 'utf8');
    } else if (Buffer.isBuffer(data)) {
      payload = data;
      opcode = OPCODE.BINARY;
    } else if (ArrayBuffer.isView(data)) {
      payload = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      opcode = OPCODE.BINARY;
    } else {
      payload = Buffer.from(String(data), 'utf8');
    }
    return this._writeFrame(opcode, payload, callback);
  }

  ping(payload = EMPTY) {
    return this._writeFrame(OPCODE.PING, Buffer.isBuffer(payload) ? payload : Buffer.from(payload));
  }

  close(code = 1000, reason = '') {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSING;
    const body = Buffer.alloc(2 + Buffer.byteLength(reason));
    body.writeUInt16BE(code, 0);
    body.write(reason, 2);
    this._writeFrame(OPCODE.CLOSE, body);
    this.socket.end();
    // If the peer never closes the TCP connection, do not leak the socket.
    setTimeout(() => this.terminate(), 2000).unref?.();
    this._finish();
  }

  terminate() {
    if (this.readyState === CLOSED && this.socket.destroyed) return;
    this.readyState = CLOSED;
    this.socket.destroy();
    this._finish();
  }

  _writeFrame(opcode, payload, callback) {
    if (this.socket.destroyed) {
      callback?.(new Error('socket destroyed'));
      return false;
    }
    const length = payload.length;
    let header;
    if (length < 126) {
      header = Buffer.alloc(2);
      header[1] = length;
    } else if (length < 65536) {
      header = Buffer.alloc(4);
      header[1] = 126;
      header.writeUInt16BE(length, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(length), 2);
    }
    header[0] = 0x80 | opcode; // FIN + opcode, server frames are never masked
    this.socket.write(Buffer.concat([header, payload]), callback);
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Receiving                                                          */
  /* ------------------------------------------------------------------ */
  _receive(chunk) {
    this._buffer = this._buffer.length === 0 ? chunk : Buffer.concat([this._buffer, chunk]);

    while (this.readyState !== CLOSED) {
      const frame = this._readFrame();
      if (!frame) break;

      const { fin, opcode, payload } = frame;

      if (opcode === OPCODE.PING) {
        this._writeFrame(OPCODE.PONG, payload);
        continue;
      }
      if (opcode === OPCODE.PONG) {
        this.emit('pong', payload);
        continue;
      }
      if (opcode === OPCODE.CLOSE) {
        if (this.readyState === OPEN) {
          this.readyState = CLOSING;
          this._writeFrame(OPCODE.CLOSE, payload.subarray(0, 125));
        }
        this.socket.end();
        this._finish();
        break;
      }

      if (opcode === OPCODE.CONTINUATION) {
        if (this._fragmentOpcode === null) {
          this.close(1002, 'unexpected continuation');
          break;
        }
        this._fragments.push(payload);
        if (this._totalFragmentBytes() > this.maxPayload) {
          this.close(1009, 'message too big');
          break;
        }
        if (fin) this._deliverFragments();
        continue;
      }

      if (opcode === OPCODE.TEXT || opcode === OPCODE.BINARY) {
        if (fin) {
          this._deliver(opcode, payload);
        } else {
          this._fragmentOpcode = opcode;
          this._fragments = [payload];
        }
        continue;
      }

      this.close(1002, `unknown opcode ${opcode}`);
      break;
    }
  }

  _readFrame() {
    const buffer = this._buffer;
    if (buffer.length < 2) return null;

    const first = buffer[0];
    const second = buffer[1];
    const fin = (first & 0x80) !== 0;
    const rsv = first & 0x70;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;

    if (rsv !== 0) {
      this.close(1002, 'reserved bits set');
      return null;
    }
    if (!masked) {
      // Clients must mask; an unmasked client frame is a protocol violation.
      this.close(1002, 'client frames must be masked');
      return null;
    }

    if (length === 126) {
      if (buffer.length < offset + 2) return null;
      length = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (buffer.length < offset + 8) return null;
      const big = buffer.readBigUInt64BE(offset);
      if (big > BigInt(this.maxPayload)) {
        this.close(1009, 'message too big');
        return null;
      }
      length = Number(big);
      offset += 8;
    }

    if (length > this.maxPayload) {
      this.close(1009, 'message too big');
      return null;
    }

    if (buffer.length < offset + 4 + length) return null;

    const maskKey = buffer.subarray(offset, offset + 4);
    offset += 4;
    const payload = Buffer.allocUnsafe(length);
    for (let i = 0; i < length; i++) {
      payload[i] = buffer[offset + i] ^ maskKey[i & 3];
    }
    this._buffer = buffer.subarray(offset + length);
    return { fin, opcode, payload };
  }

  _totalFragmentBytes() {
    return this._fragments.reduce((sum, part) => sum + part.length, 0);
  }

  _deliverFragments() {
    const opcode = this._fragmentOpcode;
    const payload = Buffer.concat(this._fragments);
    this._fragments = [];
    this._fragmentOpcode = null;
    this._deliver(opcode, payload);
  }

  _deliver(opcode, payload) {
    this.emit('message', opcode === OPCODE.TEXT ? payload.toString('utf8') : payload);
  }

  _finish() {
    if (this._closed) return;
    this._closed = true;
    this.readyState = CLOSED;
    this.emit('close');
  }
}

export class WebSocketServer extends EventEmitter {
  /**
   * @param {{ server: import('node:http').Server, path?: string, maxPayload?: number }} options
   */
  constructor({ server, path = '/', maxPayload = 32 * 1024 }) {
    super();
    this.clients = new Set();
    this.maxPayload = maxPayload;
    this.path = path;
    this._server = server;

    this._onUpgrade = (req, socket, head) => this._handleUpgrade(req, socket, head);
    server.on('upgrade', this._onUpgrade);
    server.on('close', () => this.close());
  }

  _handleUpgrade(req, socket, head) {
    const url = (req.url || '/').split('?')[0];
    if (this.path !== '*' && url !== this.path) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    const upgrade = (req.headers.upgrade || '').toLowerCase();
    if (upgrade !== 'websocket' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = createHash('sha1').update(key + GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const client = new WebSocketConnection(socket, { maxPayload: this.maxPayload });
    this.clients.add(client);
    client.on('close', () => this.clients.delete(client));
    client.on('error', () => this.clients.delete(client));

    if (head && head.length) socket.unshift(head);
    this.emit('connection', client, req);
  }

  close(callback) {
    if (this._server) this._server.off('upgrade', this._onUpgrade);
    for (const client of [...this.clients]) client.close(1001, 'server shutting down');
    this.clients.clear();
    callback?.();
    this.emit('close');
  }
}

export default WebSocketServer;
