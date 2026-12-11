#!/usr/bin/env node
import { ExtensionBridge } from './ws-bridge.js';
import { startStdioLoop } from './mcp-server.js';

const port = Number(process.env.EDGE_PILOT_PORT || 8765);
const bridge = new ExtensionBridge({ port });

await bridge.start();
console.error(`[edge-pilot-mcp] WebSocket bridge listening on ws://127.0.0.1:${bridge.port}`);

startStdioLoop(bridge);

process.on('SIGINT', async () => {
  await bridge.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await bridge.stop();
  process.exit(0);
});
