const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const port = Number(process.argv[2]);
const token = String(process.argv[3] || '');
const userData = String(process.argv[4] || '');
if (!Number.isInteger(port) || port <= 0 || !token || !userData) {
  console.error('dsh-status-float helper: missing arguments');
  app.exit(2);
}

app.setPath('userData', userData);
app.setAppUserModelId('local.dsh.status-float');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let win = null;
let windowReady = false;
let lastState = null;
let lastRev = -1;
let pollTimer = null;
let pollFailures = 0;
let drag = null;
let dragTimer = null;
let geometryInFlight = false;
let topTimer = null;
let quitting = false;
let mouseWatcher = null;
let mouseState = null;
let presentationHidden = false;
const FIRST_ROW_HEIGHT = 24;

function startMouseWatcher() {
  if (process.platform !== 'win32' || mouseWatcher) return;
  const powershell = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const script = [
    "Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class DsfMouse { [DllImport(\"user32.dll\")] public static extern short GetAsyncKeyState(int vKey); }'",
    '$last = $false',
    '$ticks = 0',
    'while ($true) {',
    `  if (($ticks % 60) -eq 0 -and -not (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue)) { break }`,
    '  $ticks += 1',
    '  $down = (([DsfMouse]::GetAsyncKeyState(1) -band 0x8000) -ne 0)',
    '  if ($down -ne $last) {',
    "    [Console]::Out.WriteLine($(if ($down) { 'DOWN' } else { 'UP' }))",
    '    [Console]::Out.Flush()',
    '    $last = $down',
    '  }',
    '  Start-Sleep -Milliseconds 15',
    '}',
  ].join('\n');
  try {
    const watcher = spawn(powershell, [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      script,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    mouseWatcher = watcher;
    let pending = '';
    watcher.stdout.setEncoding('utf8');
    watcher.stdout.on('data', (chunk) => {
      pending += chunk;
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const message = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        newline = pending.indexOf('\n');
        if (message !== 'UP' && message !== 'DOWN') continue;
        mouseState = message === 'DOWN';
        if (!mouseState && drag) {
          console.error('dsh-status-float helper: releasing drag after the global mouse-up signal');
          finishDrag();
        }
      }
    });
    watcher.once('error', () => {
      if (mouseWatcher === watcher) mouseWatcher = null;
      mouseState = null;
    });
    watcher.once('exit', () => {
      if (mouseWatcher === watcher) mouseWatcher = null;
      mouseState = null;
    });
  } catch {
    mouseWatcher = null;
    mouseState = null;
  }
}

function stopMouseWatcher() {
  if (!mouseWatcher) return;
  const watcher = mouseWatcher;
  mouseWatcher = null;
  mouseState = null;
  try { watcher.kill(); } catch { /* already gone */ }
}

function request(method, route, body, timeoutMs = 900) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: route,
      method,
      headers: {
        'x-dsf-token': token,
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
      },
      timeout: timeoutMs,
    }, (res) => {
      const parts = [];
      res.on('data', (chunk) => parts.push(chunk));
      res.on('end', () => {
        try {
          const value = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(value);
          else reject(new Error(`HTTP ${res.statusCode}: ${value.error || 'request failed'}`));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('request timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function desiredSize(state) {
  const settings = state?.settings || {};
  // The first row (balance, today's spend, status) is always 24px. The live
  // line is a second row; turning it off removes that row's height entirely
  // while preserving the configured width and the saved two-row height.
  const width = Math.max(240, Number(settings.width) || 450);
  const configuredHeight = Math.max(40, Number(settings.height) || 40);
  const height = settings.showLive === false ? FIRST_ROW_HEIGHT : configuredHeight;
  return { width: Math.round(width), height: Math.round(height) };
}

function clampToDisplay(x, y, width, height) {
  const displays = screen.getAllDisplays();
  if (!displays.length) return { x, y, width, height };
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  let chosen = displays[0];
  let bestDistance = Infinity;
  for (const display of displays) {
    const area = display.workArea;
    const inside = centerX >= area.x && centerX <= area.x + area.width && centerY >= area.y && centerY <= area.y + area.height;
    const dx = centerX - (area.x + area.width / 2);
    const dy = centerY - (area.y + area.height / 2);
    const distance = inside ? -1 : dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      chosen = display;
    }
  }
  const area = chosen.workArea;
  const clampedX = Math.max(area.x, Math.min(Math.round(x), area.x + Math.max(0, area.width - width)));
  const clampedY = Math.max(area.y, Math.min(Math.round(y), area.y + Math.max(0, area.height - height)));
  return { x: clampedX, y: clampedY, width, height };
}

function postGeometry() {
  if (!win || win.isDestroyed() || geometryInFlight) return;
  geometryInFlight = true;
  const bounds = win.getBounds();
  request('POST', '/geometry', { x: bounds.x, y: bounds.y }).catch(() => {}).finally(() => {
    geometryInFlight = false;
  });
}

function resizeForState(state, resetPosition = false) {
  if (!win || win.isDestroyed() || drag?.active) return;
  const { width, height } = desiredSize(state);
  const bounds = win.getBounds();
  let next = clampToDisplay(bounds.x, bounds.y, width, height);
  if (resetPosition) {
    const area = screen.getPrimaryDisplay().workArea;
    next = clampToDisplay(area.x + area.width - width - 18, area.y + 14, width, height);
  }
  if (bounds.x === next.x && bounds.y === next.y && bounds.width === next.width && bounds.height === next.height) return;
  win.setBounds(next, false);
  postGeometry();
}

function shouldShowWindow(state) {
  return state?.settings?.showFloat !== false;
}

async function applyState(state) {
  const previous = lastState;
  lastRev = state.rev;
  lastState = state;
  if (win && !win.isDestroyed()) {
    const resetPosition = Boolean(previous)
      && (previous.settings?.x !== null || previous.settings?.y !== null)
      && (state.settings?.x === null || state.settings?.x === undefined || state.settings?.y === null || state.settings?.y === undefined);
    const showWindow = shouldShowWindow(state);
    if (!showWindow) finishDrag();
    resizeForState(state, resetPosition);
    win.webContents.send('state', state);
    if (windowReady) {
      if (showWindow) {
        if (presentationHidden) {
          // On Windows a transparent, non-focusable window that goes through
          // native hide()/showInactive() stops delivering pointer events after
          // it is restored. Keep the native window alive while hidden instead,
          // then restore its visible layer and input hit-testing here.
          win.setOpacity(1);
          win.setIgnoreMouseEvents(false);
          presentationHidden = false;
          enforceTopmost();
        } else if (!win.isVisible()) {
          win.showInactive();
          enforceTopmost();
          postGeometry();
        }
      } else if (win.isVisible()) {
        if (process.platform === 'win32') {
          if (!presentationHidden) {
            // Fade the whole window to zero and pass mouse input through to
            // apps below. The renderer stays alive and keeps receiving state,
            // so turning the float back on never re-creates its input surface.
            win.setIgnoreMouseEvents(true, { forward: true });
            win.setOpacity(0);
            presentationHidden = true;
          }
        } else {
          win.hide();
        }
      }
    }
  }
}

async function poll() {
  if (quitting) return;
  try {
    const state = await request('GET', '/state');
    pollFailures = 0;
    if (state.rev !== lastRev) await applyState(state);
  } catch (error) {
    pollFailures += 1;
    if (pollFailures >= 25) {
      console.error('dsh-status-float helper: host heartbeat lost:', error.message);
      quitting = true;
      app.quit();
      return;
    }
  }
  if (!quitting) pollTimer = setTimeout(poll, 150);
}

function stopDragTimer() {
  if (dragTimer) {
    clearInterval(dragTimer);
    dragTimer = null;
  }
}

function finishDrag() {
  const gesture = drag;
  drag = null;
  stopDragTimer();
  if (!gesture) return;
  if (gesture.active && win && !win.isDestroyed()) {
    const current = win.getBounds();
    const size = desiredSize(lastState);
    const next = clampToDisplay(current.x, current.y, size.width, size.height);
    win.setBounds(next, false);
    postGeometry();
  }
}

function dragTick() {
  if (!drag || !win || win.isDestroyed()) {
    finishDrag();
    return;
  }
  // The native watcher is authoritative if Chromium never receives pointerup
  // (focus change, another topmost app, display switch, or a lost capture).
  if (mouseState === false) {
    finishDrag();
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  if (!drag.active) {
    if (Math.hypot(cursor.x - drag.start.x, cursor.y - drag.start.y) <= 3) return;
    drag.active = true;
  }
  const next = clampToDisplay(
    drag.bounds.x + cursor.x - drag.start.x,
    drag.bounds.y + cursor.y - drag.start.y,
    drag.bounds.width,
    drag.bounds.height,
  );
  // Resting the pointer must not call setBounds at all. On a transparent,
  // non-focusable Windows window, repeating setBounds/setPosition on every
  // timer tick made Chromium grow the native frame. Moves happen only when
  // the global cursor position really changes, with a pinned size.
  if (next.x === drag.lastX && next.y === drag.lastY) return;
  drag.lastX = next.x;
  drag.lastY = next.y;
  win.setBounds(next, false);
  const actual = win.getBounds();
  if (actual.width !== next.width || actual.height !== next.height) {
    win.setBounds(next, false);
  }
}

ipcMain.on('drag-begin', () => {
  if (!win || win.isDestroyed()) return;
  finishDrag();
  const current = win.getBounds();
  const size = desiredSize(lastState);
  // Pin the configured dimensions for the whole gesture instead of reading
  // whatever size the native window happens to report during a hold.
  drag = {
    start: screen.getCursorScreenPoint(),
    bounds: { x: current.x, y: current.y, width: size.width, height: size.height },
    active: false,
    lastX: null,
    lastY: null,
  };
  // Wait for a fresh global DOWN/UP sample for this gesture. This avoids
  // cancelling a drag immediately from a stale UP that preceded pointerdown.
  mouseState = null;
  startMouseWatcher();
  dragTimer = setInterval(dragTick, 16);
});

ipcMain.on('drag-move', () => {
  dragTick();
});

ipcMain.on('drag-end', () => {
  finishDrag();
});

ipcMain.on('activate', () => {
  request('POST', '/activate', {}).catch((error) => console.error('activate failed:', error.message));
});

async function waitForInitialState() {
  for (let attempt = 0; attempt < 35; attempt += 1) {
    try {
      return await request('GET', '/state', undefined, 700);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 160));
    }
  }
  throw new Error('host state endpoint unavailable');
}

function enforceTopmost() {
  if (!win || win.isDestroyed() || !windowReady || !win.isVisible() || presentationHidden) return;
  // Re-asserting z-order during a held drag can invalidate the pointer capture
  // on Windows and leave the next gesture unable to move the window.
  if (drag) return;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
}

app.whenReady().then(async () => {
  const initial = await waitForInitialState();
  lastState = initial;
  lastRev = initial.rev;
  const { width, height } = desiredSize(initial);
  const primary = screen.getPrimaryDisplay().workArea;
  const wantedX = Number.isFinite(initial.settings?.x) ? initial.settings.x : primary.x + primary.width - width - 18;
  const wantedY = Number.isFinite(initial.settings?.y) ? initial.settings.y : primary.y + 14;
  const bounds = clampToDisplay(wantedX, wantedY, width, height);
  win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: false,
    show: false,
    thickFrame: false,
    roundedCorners: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.setAlwaysOnTop(true, 'screen-saver');
  try {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // Not supported on every platform.
  }
  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    windowReady = true;
    if (shouldShowWindow(lastState)) {
      win.showInactive();
      enforceTopmost();
      postGeometry();
    }
  });
  win.on('blur', enforceTopmost);
  win.on('closed', () => {
    quitting = true;
    app.quit();
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('renderer gone:', details.reason);
    quitting = true;
    app.quit();
  });
  await win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.send('state', initial);
  topTimer = setInterval(enforceTopmost, 1600);
  poll();
}).catch((error) => {
  console.error('dsh-status-float helper startup failed:', error.message);
  app.exit(1);
});

app.on('before-quit', () => {
  quitting = true;
  stopDragTimer();
  stopMouseWatcher();
  if (pollTimer) clearTimeout(pollTimer);
  if (topTimer) clearInterval(topTimer);
});

app.on('window-all-closed', () => app.quit());
