# EdgePilot MCP

Control **Microsoft Edge** (and any Chromium browser) from AI assistants via the **Model Context Protocol (MCP)** — with real mouse movement, clicking, scrolling, typing, screenshots, DOM snapshots, and smooth multi-step **drag-and-drop**.

Zero external npm dependencies required (`node >= 18`).

---

## Features

- **Real Live Browser Session**: Attaches to your existing Microsoft Edge tabs via `chrome.debugger` (Chrome DevTools Protocol).
- **Mouse & Drag-and-Drop**: `browser_mouse_move`, `browser_click`, `browser_scroll`, and `browser_drag_drop` (supports both `(fromX, fromY) -> (toX, toY)` coordinates and CSS selectors with smooth interpolated `mouseMoved` steps).
- **Visual & DOM Inspection**: `browser_screenshot` (PNG) and `browser_snapshot` (interactive elements with center `(x, y)` coordinates).
- **Keyboard & Navigation**: `browser_type`, `browser_press_key`, `browser_navigate`, `browser_list_tabs`, `browser_select_tab`, and `browser_evaluate`.
- **Zero Dependencies**: Pure Node.js RFC 6455 WebSocket bridge + MCP JSON-RPC 2.0 stdio server.

---

## Setup

### 1. Load the Extension in Microsoft Edge
1. Open Microsoft Edge and go to `edge://extensions`.
2. Enable **Developer mode** (toggle in the left sidebar or top-right).
3. Click **Load unpacked** and select the `extension/` folder from this repository.
4. Click the **EdgePilot MCP** toolbar icon to verify it shows **Connected** once the MCP server is running.

### 2. Configure Your MCP Client
Add `edge-pilot-mcp` to your MCP client configuration (e.g. Antigravity, Claude Desktop, or Cursor):

```json
{
  "mcpServers": {
    "edge-pilot": {
      "command": "node",
      "args": ["C:/path/to/edge-pilot-mcp/server/index.js"],
      "env": {
        "EDGE_PILOT_PORT": "8765"
      }
    }
  }
}
```

Or run it directly to test:
```bash
npm start
```

---

## Available MCP Tools

| Tool | Description |
| :--- | :--- |
| `browser_status` | Check extension connection & active tab |
| `browser_list_tabs` | List open browser tabs |
| `browser_select_tab` | Switch & attach to a tab by ID |
| `browser_navigate` | Open URL or `back` / `forward` / `reload` |
| `browser_screenshot` | Capture PNG screenshot of active tab |
| `browser_snapshot` | List visible interactive elements & `(x, y)` centers |
| `browser_mouse_move` | Move cursor to `(x, y)` |
| `browser_click` | Left/right/middle or double-click by coords or selector |
| `browser_drag_drop` | Smooth multi-step mouse drag-and-drop by coords or selectors |
| `browser_scroll` | Scroll at `(x, y)` by `(deltaX, deltaY)` |
| `browser_type` | Type text (optionally click selector first & press Enter) |
| `browser_press_key` | Press keyboard keys (`Enter`, `Tab`, `Escape`, etc.) |
| `browser_evaluate` | Execute JavaScript in the active tab |

---

## Running Tests

```bash
npm test
```
