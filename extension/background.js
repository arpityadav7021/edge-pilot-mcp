const DEFAULT_PORT = 8765;
const RECONNECT_ALARM = 'edgepilot-reconnect';

let ws = null;
let status = 'disconnected'; // 'disconnected' | 'connecting' | 'connected'
let lastError = null;
let attachedTabId = null;
let manualDisconnect = false;
let reconnectTimer = null;
let reconnectAttempts = 0;

async function getConfig() {
  return chrome.storage.local.get({ port: DEFAULT_PORT, autoConnect: true });
}

function updateBadge(nextStatus) {
  if (nextStatus === 'connected') {
    chrome.action.setBadgeText({ text: 'ON' });
    chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
  } else if (nextStatus === 'connecting') {
    chrome.action.setBadgeText({ text: '...' });
    chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  } else {
    chrome.action.setBadgeText({ text: 'OFF' });
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
  }
}

function broadcastState() {
  getStatePayload().then((payload) => {
    chrome.runtime.sendMessage({ type: 'state_changed', state: payload }).catch(() => {});
  });
}

function setStatus(nextStatus, errorMsg = null) {
  status = nextStatus;
  lastError = errorMsg;
  updateBadge(nextStatus);
  broadcastState();
}

async function getStatePayload() {
  const cfg = await getConfig();
  let attachedTab = null;
  if (attachedTabId !== null) {
    try {
      const t = await chrome.tabs.get(attachedTabId);
      attachedTab = { id: t.id, title: t.title, url: t.url };
    } catch {
      attachedTabId = null;
    }
  }
  return {
    connected: status === 'connected',
    status,
    lastError,
    attachedTabId,
    attachedTab,
    port: cfg.port
  };
}

function clearReconnectTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  chrome.alarms.clear(RECONNECT_ALARM);
}

function scheduleReconnect() {
  if (manualDisconnect) return;
  clearReconnectTimers();
  reconnectAttempts += 1;
  const delayMs = Math.min(15000, 1500 * Math.pow(1.5, Math.min(reconnectAttempts, 5)));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, delayMs);
  // Fallback alarm in case the MV3 service worker suspends
  chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 });
}

async function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  clearReconnectTimers();
  const { port } = await getConfig();
  manualDisconnect = false;
  setStatus('connecting', null);

  let socket;
  try {
    socket = new WebSocket(`ws://127.0.0.1:${port}`);
    ws = socket;
  } catch (err) {
    ws = null;
    setStatus('disconnected', err?.message || 'Failed to create WebSocket');
    scheduleReconnect();
    return;
  }

  socket.onopen = () => {
    if (ws !== socket) return;
    reconnectAttempts = 0;
    setStatus('connected', null);
    sendHello();
  };

  socket.onmessage = async (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (!msg || typeof msg.id === 'undefined' || !msg.method) return;

    try {
      const result = await handleCommand(msg.method, msg.params || {});
      if (ws === socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ id: msg.id, result }));
      }
    } catch (err) {
      if (ws === socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({
          id: msg.id,
          error: { message: err?.message || String(err) }
        }));
      }
    }
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    const msg = manualDisconnect
      ? null
      : `Bridge not reachable on ws://127.0.0.1:${port}`;
    setStatus('disconnected', msg);
    if (!manualDisconnect) {
      scheduleReconnect();
    }
  };

  socket.onerror = () => {
    if (ws !== socket) return;
    lastError = `Cannot connect to ws://127.0.0.1:${port}`;
  };
}

function disconnectWebSocket() {
  manualDisconnect = true;
  clearReconnectTimers();
  if (ws) {
    const old = ws;
    ws = null;
    old.close();
  }
  setStatus('disconnected', null);
}

async function sendHello() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const tab = await getTargetTab().catch(() => null);
  ws.send(JSON.stringify({
    type: 'hello',
    client: 'edge-pilot-extension',
    version: '1.0.0',
    activeTab: tab ? { id: tab.id, url: tab.url, title: tab.title } : null
  }));
}

async function getTargetTab(tabId) {
  if (typeof tabId === 'number') {
    return chrome.tabs.get(tabId);
  }
  if (attachedTabId !== null) {
    try {
      return await chrome.tabs.get(attachedTabId);
    } catch {
      attachedTabId = null;
    }
  }
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab) {
    throw new Error('No active browser tab found.');
  }
  return activeTab;
}

async function ensureDebugger(tabId) {
  if (attachedTabId === tabId) return;
  if (attachedTabId !== null) {
    await chrome.debugger.detach({ tabId: attachedTabId }).catch(() => {});
    attachedTabId = null;
  }
  await chrome.debugger.attach({ tabId }, '1.3');
  attachedTabId = tabId;
  broadcastState();
}

async function detachDebugger() {
  if (attachedTabId !== null) {
    const id = attachedTabId;
    attachedTabId = null;
    await chrome.debugger.detach({ tabId: id }).catch(() => {});
    broadcastState();
  }
}

function sendCdp(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveElementCenter(tabId, selector) {
  const evalResult = await sendCdp(tabId, 'Runtime.evaluate', {
    expression: `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        width: rect.width,
        height: rect.height
      };
    })()`,
    returnByValue: true
  });

  const value = evalResult?.result?.value;
  if (!value) {
    throw new Error(`Element not found for selector: ${selector}`);
  }
  return value;
}

async function dispatchMouseDrag(tabId, fromX, fromY, toX, toY, steps = 16, stepDelayMs = 15) {
  await sendCdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: fromX,
    y: fromY,
    button: 'none'
  });
  await sleep(30);

  await sendCdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: fromX,
    y: fromY,
    button: 'left',
    buttons: 1,
    clickCount: 1
  });
  await sleep(40);

  const count = Math.max(2, Math.min(60, steps));
  for (let i = 1; i <= count; i++) {
    const progress = i / count;
    const x = fromX + (toX - fromX) * progress;
    const y = fromY + (toY - fromY) * progress;
    await sendCdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'left',
      buttons: 1
    });
    await sleep(stepDelayMs);
  }

  await sendCdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: toX,
    y: toY,
    button: 'left',
    buttons: 0,
    clickCount: 1
  });
}

async function handleCommand(method, params) {
  switch (method) {
    case 'status': {
      const tab = await getTargetTab(params.tabId).catch(() => null);
      return {
        connected: status === 'connected',
        attachedTabId,
        activeTab: tab ? { id: tab.id, url: tab.url, title: tab.title, width: tab.width, height: tab.height } : null
      };
    }

    case 'list_tabs': {
      const tabs = await chrome.tabs.query({});
      return {
        tabs: tabs.map((t) => ({
          id: t.id,
          windowId: t.windowId,
          active: t.active,
          title: t.title,
          url: t.url
        }))
      };
    }

    case 'select_tab': {
      const tab = await chrome.tabs.update(params.tabId, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      await ensureDebugger(tab.id);
      return { id: tab.id, title: tab.title, url: tab.url };
    }

    case 'navigate': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      if (params.action === 'back') {
        await chrome.tabs.goBack(tab.id);
      } else if (params.action === 'forward') {
        await chrome.tabs.goForward(tab.id);
      } else if (params.action === 'reload') {
        await chrome.tabs.reload(tab.id);
      } else if (params.url) {
        await chrome.tabs.update(tab.id, { url: params.url });
      } else {
        throw new Error('Provide either url or action (back, forward, reload).');
      }
      await sleep(500);
      const updated = await chrome.tabs.get(tab.id);
      return { id: updated.id, url: updated.url, title: updated.title };
    }

    case 'screenshot': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      const result = await sendCdp(tab.id, 'Page.captureScreenshot', {
        format: 'png',
        fromSurface: true
      });
      return { data: result.data, mimeType: 'image/png', url: tab.url, title: tab.title };
    }

    case 'snapshot': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      const limit = typeof params.limit === 'number' ? params.limit : 80;
      const evalResult = await sendCdp(tab.id, 'Runtime.evaluate', {
        expression: `(() => {
          const selectors = 'a, button, input, textarea, select, [role="button"], [role="link"], [draggable="true"], [tabindex]';
          const nodes = Array.from(document.querySelectorAll(selectors));
          const elements = [];
          for (const el of nodes) {
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
            const text = (el.innerText || el.value || el.getAttribute('aria-label') || el.placeholder || '').trim().slice(0, 80);
            elements.push({
              tag: el.tagName.toLowerCase(),
              id: el.id || undefined,
              role: el.getAttribute('role') || undefined,
              draggable: el.draggable || undefined,
              text,
              x: Math.round(rect.left + rect.width / 2),
              y: Math.round(rect.top + rect.height / 2),
              width: Math.round(rect.width),
              height: Math.round(rect.height)
            });
            if (elements.length >= ${limit}) break;
          }
          return {
            url: location.href,
            title: document.title,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            elements
          };
        })()`,
        returnByValue: true
      });
      return evalResult?.result?.value || { elements: [] };
    }

    case 'mouse_move': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      await sendCdp(tab.id, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: params.x,
        y: params.y,
        button: 'none'
      });
      return { ok: true, x: params.x, y: params.y };
    }

    case 'click': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      let x = params.x;
      let y = params.y;
      if (params.selector) {
        const center = await resolveElementCenter(tab.id, params.selector);
        x = center.x;
        y = center.y;
      }
      if (typeof x !== 'number' || typeof y !== 'number') {
        throw new Error('Provide x and y coordinates or a CSS selector.');
      }
      const button = params.button || 'left';
      const clickCount = params.doubleClick ? 2 : 1;

      await sendCdp(tab.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
      for (let i = 1; i <= clickCount; i++) {
        await sendCdp(tab.id, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button,
          buttons: button === 'left' ? 1 : button === 'right' ? 2 : 4,
          clickCount: i
        });
        await sendCdp(tab.id, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button,
          buttons: 0,
          clickCount: i
        });
      }
      return { ok: true, x, y, button, clickCount };
    }

    case 'drag_drop': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);

      let fromX = params.fromX;
      let fromY = params.fromY;
      let toX = params.toX;
      let toY = params.toY;

      if (params.fromSelector) {
        const fromCenter = await resolveElementCenter(tab.id, params.fromSelector);
        fromX = fromCenter.x;
        fromY = fromCenter.y;
      }
      if (params.toSelector) {
        const toCenter = await resolveElementCenter(tab.id, params.toSelector);
        toX = toCenter.x;
        toY = toCenter.y;
      }

      if ([fromX, fromY, toX, toY].some((v) => typeof v !== 'number')) {
        throw new Error('Provide fromX/fromY/toX/toY coordinates or fromSelector/toSelector.');
      }

      await dispatchMouseDrag(tab.id, fromX, fromY, toX, toY, params.steps ?? 16, params.stepDelayMs ?? 15);
      return { ok: true, from: { x: fromX, y: fromY }, to: { x: toX, y: toY } };
    }

    case 'scroll': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      const x = typeof params.x === 'number' ? params.x : 400;
      const y = typeof params.y === 'number' ? params.y : 300;
      await sendCdp(tab.id, 'Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x,
        y,
        deltaX: params.deltaX ?? 0,
        deltaY: params.deltaY ?? 300
      });
      return { ok: true, x, y, deltaX: params.deltaX ?? 0, deltaY: params.deltaY ?? 300 };
    }

    case 'type': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      if (params.selector) {
        const center = await resolveElementCenter(tab.id, params.selector);
        await sendCdp(tab.id, 'Input.dispatchMouseEvent', {
          type: 'mousePressed', x: center.x, y: center.y, button: 'left', buttons: 1, clickCount: 1
        });
        await sendCdp(tab.id, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased', x: center.x, y: center.y, button: 'left', buttons: 0, clickCount: 1
        });
      }
      await sendCdp(tab.id, 'Input.insertText', { text: params.text || '' });
      if (params.submit) {
        await sendCdp(tab.id, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await sendCdp(tab.id, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      }
      return { ok: true, typedLength: (params.text || '').length };
    }

    case 'press_key': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      const key = params.key || 'Enter';
      const modifiers = params.modifiers || 0;
      await sendCdp(tab.id, 'Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers });
      await sendCdp(tab.id, 'Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers });
      return { ok: true, key, modifiers };
    }

    case 'evaluate': {
      const tab = await getTargetTab(params.tabId);
      await ensureDebugger(tab.id);
      const evalResult = await sendCdp(tab.id, 'Runtime.evaluate', {
        expression: params.expression,
        awaitPromise: true,
        returnByValue: true
      });
      if (evalResult.exceptionDetails) {
        throw new Error(evalResult.exceptionDetails.text || 'Evaluation failed');
      }
      return { value: evalResult?.result?.value };
    }

    default:
      throw new Error(`Unknown command: ${method}`);
  }
}

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId === attachedTabId) {
    attachedTabId = null;
    broadcastState();
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM && !manualDisconnect) {
    connectWebSocket();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'get_state') {
    getStatePayload().then(sendResponse);
    return true;
  }
  if (message?.type === 'connect') {
    reconnectAttempts = 0;
    connectWebSocket().then(() => getStatePayload().then(sendResponse));
    return true;
  }
  if (message?.type === 'disconnect') {
    disconnectWebSocket();
    getStatePayload().then(sendResponse);
    return true;
  }
  if (message?.type === 'attach_active_tab') {
    getTargetTab()
      .then((tab) => ensureDebugger(tab.id))
      .then(() => getStatePayload())
      .then(sendResponse)
      .catch((err) => sendResponse({ error: err?.message || String(err) }));
    return true;
  }
  if (message?.type === 'detach_tab') {
    detachDebugger().then(() => getStatePayload().then(sendResponse));
    return true;
  }
  if (message?.type === 'set_port') {
    chrome.storage.local.set({ port: Number(message.port) || DEFAULT_PORT }).then(() => {
      disconnectWebSocket();
      reconnectAttempts = 0;
      connectWebSocket().then(() => getStatePayload().then(sendResponse));
    });
    return true;
  }
});

chrome.runtime.onInstalled.addListener(() => {
  connectWebSocket();
});

chrome.runtime.onStartup.addListener(() => {
  connectWebSocket();
});

connectWebSocket();
