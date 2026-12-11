import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpRequest, TOOLS } from '../server/mcp-server.js';

function createMockBridge(connected = true) {
  return {
    port: 8765,
    isConnected: () => connected,
    async call(method, params) {
      if (method === 'screenshot') {
        return { data: 'ZmFrZQ==', mimeType: 'image/png', title: 'Example' };
      }
      return { ok: true, method, params };
    }
  };
}

test('MCP initialize and tools/list return expected tools including browser_drag_drop', async () => {
  const bridge = createMockBridge();

  const initRes = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, bridge);
  assert.equal(initRes.result.serverInfo.name, 'edge-pilot-mcp');

  const listRes = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, bridge);
  assert.equal(listRes.result.tools.length, TOOLS.length);
  assert.ok(listRes.result.tools.some((t) => t.name === 'browser_drag_drop'));
});

test('MCP tools/call forwards browser_drag_drop and formats browser_screenshot', async () => {
  const bridge = createMockBridge(true);

  const dragRes = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'browser_drag_drop',
      arguments: { fromX: 50, fromY: 60, toX: 250, toY: 360 }
    }
  }, bridge);
  const parsed = JSON.parse(dragRes.result.content[0].text);
  assert.equal(parsed.method, 'drag_drop');
  assert.equal(parsed.params.toX, 250);

  const shotRes = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'browser_screenshot', arguments: {} }
  }, bridge);
  assert.equal(shotRes.result.content[0].type, 'image');
  assert.equal(shotRes.result.content[0].data, 'ZmFrZQ==');
});
