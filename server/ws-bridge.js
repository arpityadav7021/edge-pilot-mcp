import http from 'node:http';
import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function encodeFrame(opcode, payloadBuffer) {
  const len = payloadBuffer.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuffer]);
}

export function decodeFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const fin = (firstByte & 0x80) !== 0;
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;

    let maskKey = null;
    if (masked) {
      maskKey = buffer.subarray(cursor, cursor + 4);
      cursor += 4;
    }

    const payload = Buffer.from(buffer.subarray(cursor, cursor + payloadLen));
    if (masked && maskKey) {
      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= maskKey[i % 4];
      }
    }

    frames.push({ fin, opcode, payload });
    offset = cursor + payloadLen;
  }

  return { frames, remaining: buffer.subarray(offset) };
}

export class ExtensionBridge {
  constructor({ host = '127.0.0.1', port = 8765, timeoutMs = 20000 } = {}) {
    this.host = host;
    this.port = port;
    this.timeoutMs = timeoutMs;
    this.server = null;
    this.activeSocket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.clientInfo = null;
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('EdgePilot MCP WebSocket Bridge\n');
      });

      this.server.on('upgrade', (req, socket) => {
        const key = req.headers['sec-websocket-key'];
        if (!key) {
          socket.destroy();
          return;
        }
        const accept = crypto
          .createHash('sha1')
          .update(key + WS_GUID)
          .digest('base64');

        socket.write(
          [
            'HTTP/1.1 101 Switching Protocols',
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Accept: ${accept}`,
            '\r\n'
          ].join('\r\n')
        );

        if (this.activeSocket && this.activeSocket !== socket) {
          this.activeSocket.destroy();
        }
        this.activeSocket = socket;
        this._attachSocket(socket);
      });

      this.server.on('error', reject);
      this.server.listen(this.port, this.host, () => {
        const addr = this.server.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        resolve(this.port);
      });
    });
  }

  _attachSocket(socket) {
    let rxBuffer = Buffer.alloc(0);
    let fragmentedChunks = [];

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);
      const { frames, remaining } = decodeFrames(rxBuffer);
      rxBuffer = remaining;

      for (const frame of frames) {
        if (frame.opcode === 0x8) {
          socket.end(encodeFrame(0x8, Buffer.alloc(0)));
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeFrame(0xA, frame.payload));
          continue;
        }
        if (frame.opcode === 0xA) {
          continue;
        }
        if (frame.opcode === 0x1 || frame.opcode === 0x0) {
          fragmentedChunks.push(frame.payload);
          if (frame.fin) {
            const fullText = Buffer.concat(fragmentedChunks).toString('utf8');
            fragmentedChunks = [];
            this._handleMessage(fullText);
          }
        }
      }
    });

    const cleanup = () => {
      if (this.activeSocket === socket) {
        this.activeSocket = null;
        this.clientInfo = null;
      }
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Edge extension disconnected.'));
        this.pending.delete(id);
      }
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  _handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === 'hello') {
      this.clientInfo = msg;
      return;
    }

    if (typeof msg.id !== 'undefined' && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || 'Extension error'));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  isConnected() {
    return Boolean(this.activeSocket && !this.activeSocket.destroyed);
  }

  call(method, params = {}) {
    if (!this.isConnected()) {
      return Promise.reject(
        new Error('Edge extension is not connected. Open Microsoft Edge, load the unpacked extension, and ensure it is connected.')
      );
    }

    const id = this.nextId++;
    const payload = Buffer.from(JSON.stringify({ id, method, params }), 'utf8');

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for Edge extension response (${method}).`));
      }, this.timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.activeSocket.write(encodeFrame(0x1, payload));
    });
  }

  stop() {
    if (this.activeSocket) {
      this.activeSocket.destroy();
      this.activeSocket = null;
    }
    if (this.server) {
      return new Promise((resolve) => this.server.close(() => resolve()));
    }
    return Promise.resolve();
  }
}
