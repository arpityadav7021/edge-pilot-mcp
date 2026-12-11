import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import crypto from 'node:crypto';
import { ExtensionBridge, encodeFrame, decodeFrames } from '../server/ws-bridge.js';

function sendMaskedText(socket, text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x81;
    header[1] = 0x80 | len;
    mask.copy(header, 2);
  } else {
    header = Buffer.alloc(8);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    mask.copy(header, 4);
  }
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) {
    masked[i] ^= mask[i % 4];
  }
  socket.write(Buffer.concat([header, masked]));
}

test('ExtensionBridge handles WebSocket handshake and RPC round-trip', async () => {
  const bridge = new ExtensionBridge({ port: 0, timeoutMs: 3000 });
  const port = await bridge.start();

  const client = net.createConnection({ host: '127.0.0.1', port });
  let handshakeDone = false;
  let rx = Buffer.alloc(0);

  await new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    client.on('connect', () => {
      client.write(
        `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });

    client.on('data', (chunk) => {
      if (!handshakeDone) {
        const str = chunk.toString('utf8');
        if (str.includes('101 Switching Protocols')) {
          handshakeDone = true;
          sendMaskedText(client, JSON.stringify({ type: 'hello', client: 'test-ext' }));
          resolve();
        }
        return;
      }
      rx = Buffer.concat([rx, chunk]);
      const { frames, remaining } = decodeFrames(rx);
      rx = remaining;
      for (const f of frames) {
        if (f.opcode === 0x1) {
          const req = JSON.parse(f.payload.toString('utf8'));
          sendMaskedText(client, JSON.stringify({
            id: req.id,
            result: { ok: true, echoMethod: req.method, params: req.params }
          }));
        }
      }
    });

    client.on('error', reject);
  });

  // Allow hello frame to process
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(bridge.isConnected(), true);

  const res = await bridge.call('drag_drop', { fromX: 10, fromY: 20, toX: 100, toY: 200 });
  assert.equal(res.ok, true);
  assert.equal(res.echoMethod, 'drag_drop');
  assert.deepEqual(res.params, { fromX: 10, fromY: 20, toX: 100, toY: 200 });

  client.destroy();
  await bridge.stop();
});

test('encodeFrame and decodeFrames handle >125 byte payloads', () => {
  const big = Buffer.from('a'.repeat(500), 'utf8');
  const encoded = encodeFrame(0x1, big);
  const { frames, remaining } = decodeFrames(encoded);
  assert.equal(remaining.length, 0);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].payload.toString('utf8'), big.toString('utf8'));
});
