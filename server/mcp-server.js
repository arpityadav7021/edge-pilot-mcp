export const TOOLS = [
  {
    name: 'browser_status',
    description: 'Check whether the EdgePilot extension is connected and inspect the active browser tab.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'browser_list_tabs',
    description: 'List open tabs in Microsoft Edge / Chrome.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'browser_select_tab',
    description: 'Activate and attach to a specific browser tab by its tab ID.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'Tab ID from browser_list_tabs' }
      },
      required: ['tabId']
    }
  },
  {
    name: 'browser_navigate',
    description: 'Navigate the active tab to a URL or trigger back, forward, or reload.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Destination URL' },
        action: { type: 'string', enum: ['back', 'forward', 'reload'], description: 'History or reload action' },
        tabId: { type: 'number', description: 'Optional target tab ID' }
      }
    }
  },
  {
    name: 'browser_screenshot',
    description: 'Capture a PNG screenshot of the active browser tab.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'Optional target tab ID' }
      }
    }
  },
  {
    name: 'browser_snapshot',
    description: 'Extract visible interactive elements and their center coordinates (x, y) for clicking or dragging.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max number of elements to return (default 80)' },
        tabId: { type: 'number', description: 'Optional target tab ID' }
      }
    }
  },
  {
    name: 'browser_mouse_move',
    description: 'Move the mouse cursor to viewport coordinates (x, y).',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        tabId: { type: 'number' }
      },
      required: ['x', 'y']
    }
  },
  {
    name: 'browser_click',
    description: 'Click at viewport coordinates (x, y) or on a CSS selector.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        selector: { type: 'string', description: 'CSS selector to click instead of coordinates' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' },
        doubleClick: { type: 'boolean', default: false },
        tabId: { type: 'number' }
      }
    }
  },
  {
    name: 'browser_drag_drop',
    description: 'Drag and drop with smooth mouse steps from (fromX, fromY) to (toX, toY), or between CSS selectors.',
    inputSchema: {
      type: 'object',
      properties: {
        fromX: { type: 'number' },
        fromY: { type: 'number' },
        toX: { type: 'number' },
        toY: { type: 'number' },
        fromSelector: { type: 'string', description: 'Source CSS selector' },
        toSelector: { type: 'string', description: 'Target CSS selector' },
        steps: { type: 'number', description: 'Number of intermediate mousemove steps (default 16)' },
        stepDelayMs: { type: 'number', description: 'Delay in ms per step (default 15)' },
        tabId: { type: 'number' }
      }
    }
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page at (x, y) by (deltaX, deltaY).',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', default: 400 },
        y: { type: 'number', default: 300 },
        deltaX: { type: 'number', default: 0 },
        deltaY: { type: 'number', default: 300 },
        tabId: { type: 'number' }
      }
    }
  },
  {
    name: 'browser_type',
    description: 'Type text into the focused element or click a CSS selector first.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        selector: { type: 'string', description: 'Optional CSS selector to focus before typing' },
        submit: { type: 'boolean', description: 'Press Enter after typing', default: false },
        tabId: { type: 'number' }
      },
      required: ['text']
    }
  },
  {
    name: 'browser_press_key',
    description: 'Press a keyboard key such as Enter, Tab, Escape, or Backspace.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        modifiers: { type: 'number', description: 'CDP modifier bitmask (1=Alt, 2=Ctrl, 4=Meta, 8=Shift)' },
        tabId: { type: 'number' }
      },
      required: ['key']
    }
  },
  {
    name: 'browser_evaluate',
    description: 'Evaluate JavaScript in the active browser tab and return the result.',
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string' },
        tabId: { type: 'number' }
      },
      required: ['expression']
    }
  }
];

const TOOL_TO_METHOD = {
  browser_status: 'status',
  browser_list_tabs: 'list_tabs',
  browser_select_tab: 'select_tab',
  browser_navigate: 'navigate',
  browser_screenshot: 'screenshot',
  browser_snapshot: 'snapshot',
  browser_mouse_move: 'mouse_move',
  browser_click: 'click',
  browser_drag_drop: 'drag_drop',
  browser_scroll: 'scroll',
  browser_type: 'type',
  browser_press_key: 'press_key',
  browser_evaluate: 'evaluate'
};

export async function handleMcpRequest(msg, bridge) {
  if (!msg || typeof msg !== 'object') return null;
  const { id, method, params } = msg;

  // Notifications have no id and expect no response.
  if (typeof id === 'undefined') {
    return null;
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'edge-pilot-mcp', version: '1.0.0' }
        }
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const args = params?.arguments || {};
      const extMethod = TOOL_TO_METHOD[toolName];

      if (!extMethod) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` }
        };
      }

      if (toolName === 'browser_status' && !bridge.isConnected()) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  connected: false,
                  bridgePort: bridge.port,
                  message: 'Waiting for EdgePilot extension to connect.'
                }, null, 2)
              }
            ]
          }
        };
      }

      const result = await bridge.call(extMethod, args);

      if (toolName === 'browser_screenshot' && result?.data) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              { type: 'image', data: result.data, mimeType: result.mimeType || 'image/png' },
              { type: 'text', text: `Captured screenshot of ${result.title || result.url || 'active tab'}` }
            ]
          }
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
        }
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        isError: true,
        content: [{ type: 'text', text: err?.message || String(err) }]
      }
    };
  }
}

export function startStdioLoop(bridge, input = process.stdin, output = process.stdout) {
  let buffer = '';
  input.setEncoding('utf8');

  input.on('data', async (chunk) => {
    buffer += chunk;
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line) continue;

      let req;
      try {
        req = JSON.parse(line);
      } catch {
        output.write(JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' }
        }) + '\n');
        continue;
      }

      const res = await handleMcpRequest(req, bridge);
      if (res) {
        output.write(JSON.stringify(res) + '\n');
      }
    }
  });
}
