const statusBadge = document.getElementById('status-badge');
const portInput = document.getElementById('port-input');
const savePortBtn = document.getElementById('save-port-btn');
const tabIdEl = document.getElementById('tab-id');
const toggleBtn = document.getElementById('toggle-btn');

let isConnected = false;

function render(state) {
  isConnected = Boolean(state.connected);
  statusBadge.textContent = isConnected ? 'Connected' : 'Disconnected';
  statusBadge.className = `badge ${isConnected ? 'connected' : 'disconnected'}`;
  toggleBtn.textContent = isConnected ? 'Disconnect' : 'Connect';
  tabIdEl.textContent = state.attachedTabId !== null && state.attachedTabId !== undefined ? String(state.attachedTabId) : 'None';
  if (state.port) {
    portInput.value = String(state.port);
  }
}

function refreshState() {
  chrome.runtime.sendMessage({ type: 'get_state' }, (res) => {
    if (res) render(res);
  });
}

toggleBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: isConnected ? 'disconnect' : 'connect' }, () => {
    setTimeout(refreshState, 250);
  });
});

savePortBtn.addEventListener('click', () => {
  const port = Number(portInput.value);
  if (port >= 1024 && port <= 65535) {
    chrome.runtime.sendMessage({ type: 'set_port', port }, () => {
      setTimeout(refreshState, 250);
    });
  }
});

refreshState();
