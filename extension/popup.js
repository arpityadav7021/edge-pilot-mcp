const statusBadge = document.getElementById('status-badge');
const statusText = document.getElementById('status-text');
const errorBanner = document.getElementById('error-banner');
const errorText = document.getElementById('error-text');
const wsUrlEl = document.getElementById('ws-url');
const portInput = document.getElementById('port-input');
const savePortBtn = document.getElementById('save-port-btn');
const toggleBtn = document.getElementById('toggle-btn');
const tabIdEl = document.getElementById('tab-id');
const tabTitleEl = document.getElementById('tab-title');
const attachBtn = document.getElementById('attach-btn');
const detachBtn = document.getElementById('detach-btn');
const copyCmdBtn = document.getElementById('copy-cmd-btn');
const startCmdEl = document.getElementById('start-cmd');

let currentStatus = 'disconnected';
let portDirty = false;

function render(state) {
  if (!state) return;
  if (state.error) {
    errorText.textContent = state.error;
    errorBanner.classList.remove('hidden');
    return;
  }

  currentStatus = state.status || (state.connected ? 'connected' : 'disconnected');
  statusBadge.className = `badge ${currentStatus}`;
  statusText.textContent =
    currentStatus === 'connected'
      ? 'Connected'
      : currentStatus === 'connecting'
      ? 'Connecting...'
      : 'Disconnected';

  toggleBtn.textContent = currentStatus === 'connected' ? 'Disconnect' : currentStatus === 'connecting' ? 'Cancel' : 'Connect';

  if (state.lastError && currentStatus !== 'connected') {
    errorText.textContent = `${state.lastError}. Run "npm start" in edge-pilot-mcp or connect your MCP client.`;
    errorBanner.classList.remove('hidden');
  } else {
    errorBanner.classList.add('hidden');
  }

  const port = state.port || 8765;
  wsUrlEl.textContent = `ws://127.0.0.1:${port}`;
  if (!portDirty) {
    portInput.value = String(port);
  }

  if (state.attachedTabId !== null && state.attachedTabId !== undefined) {
    tabIdEl.textContent = `#${state.attachedTabId}`;
    tabTitleEl.textContent = state.attachedTab?.title || state.attachedTab?.url || 'Attached';
    detachBtn.disabled = false;
  } else {
    tabIdEl.textContent = 'None';
    tabTitleEl.textContent = 'No tab attached yet (auto-attaches on first AI command).';
    detachBtn.disabled = true;
  }
}

function refreshState() {
  chrome.runtime.sendMessage({ type: 'get_state' }, (res) => {
    if (!chrome.runtime.lastError && res) render(res);
  });
}

portInput.addEventListener('input', () => {
  portDirty = true;
});

toggleBtn.addEventListener('click', () => {
  const type = currentStatus === 'disconnected' ? 'connect' : 'disconnect';
  chrome.runtime.sendMessage({ type }, render);
});

savePortBtn.addEventListener('click', () => {
  const port = Number(portInput.value);
  if (port >= 1024 && port <= 65535) {
    portDirty = false;
    chrome.runtime.sendMessage({ type: 'set_port', port }, render);
  }
});

attachBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'attach_active_tab' }, render);
});

detachBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'detach_tab' }, render);
});

copyCmdBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText(startCmdEl.textContent.trim()).catch(() => {});
  copyCmdBtn.textContent = 'Copied!';
  setTimeout(() => {
    copyCmdBtn.textContent = 'Copy';
  }, 1200);
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'state_changed' && message.state) {
    render(message.state);
  }
});

refreshState();
setInterval(refreshState, 1500);
