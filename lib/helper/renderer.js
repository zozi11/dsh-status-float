const shell = document.getElementById('shell');
const live = document.getElementById('live');
const balanceEl = document.getElementById('balance');
const spentEl = document.getElementById('spent');
const badge = document.getElementById('badge');

const LABELS = {
  idle: '空闲',
  working: '工作中',
  completed: '已完成',
};

let currentState = null;
let pointerDown = false;
let dragging = false;
let suppressClick = false;
let startX = 0;
let startY = 0;
let activePointerId = null;

function currencySymbol(currency) {
  if (currency === 'USD') return '$';
  if (currency === 'EUR') return '€';
  if (currency === 'GBP') return '£';
  if (currency === 'JPY') return '¥';
  if (currency === 'CNY' || currency === 'RMB') return '¥';
  return currency ? `${currency} ` : '¥';
}

function renderBalance(info) {
  const value = info && typeof info === 'object' ? info : {};
  const symbol = currencySymbol(typeof value.currency === 'string' ? value.currency : 'CNY');
  const hasBalance = typeof value.amount === 'number' && Number.isFinite(value.amount);
  const hasSpent = typeof value.spent === 'number' && Number.isFinite(value.spent);
  balanceEl.textContent = `余额 ${hasBalance ? `${symbol}${value.amount.toFixed(2)}` : '--'}`;
  spentEl.textContent = `今日已用 ${hasSpent ? `${symbol}${value.spent.toFixed(2)}` : '--'}`;
  balanceEl.title = hasBalance ? '当前余额（充值 + 赠送）' : '当前余额暂不可用';
  spentEl.title = hasSpent ? '今日已用' : '今日已用暂不可用';
}

function render(state) {
  if (!state || typeof state !== 'object') return;
  currentState = state;
  const settings = state.settings || {};
  const status = Object.prototype.hasOwnProperty.call(LABELS, state.status) ? state.status : 'idle';
  const opacity = Math.min(1, Math.max(0.1, Number(settings.opacity) || 0.82));
  const showLive = settings.showLive !== false;
  const liveColor = /^#[0-9a-fA-F]{6}$/.test(String(settings.liveColor || '')) ? String(settings.liveColor) : '#ffffff';
  document.documentElement.style.setProperty('--bg-alpha', String(opacity));
  document.documentElement.style.setProperty('--live-fg', liveColor);
  shell.classList.toggle('compact', !showLive);
  shell.dataset.status = status;
  badge.textContent = LABELS[status];
  renderBalance(state.balance);
  let text = '';
  if (showLive) {
    text = typeof state.text === 'string' ? state.text.trim() : '';
    if (!text) {
      text = status === 'working' ? '正在处理中…' : status === 'completed' ? '本轮已完成' : '等待新的输入';
    }
    live.textContent = text;
    live.title = text;
  } else {
    live.textContent = '';
    live.removeAttribute('title');
  }
  document.title = `${LABELS[status]}${showLive && text ? ` · ${text}` : ''}`;
}

window.dsf.onState(render);

shell.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  // A previous gesture can lose its pointerup when the window is moved by a
  // shell hook, remote-desktop switch, or display change. Finish that stale
  // gesture before recording the new one so the next drag never inherits it.
  if (pointerDown || dragging) finishPointer(null);
  pointerDown = true;
  dragging = false;
  suppressClick = false;
  startX = event.clientX;
  startY = event.clientY;
  activePointerId = event.pointerId;
  try {
    shell.setPointerCapture(event.pointerId);
  } catch {
    // Pointer capture is optional; window-level move/up listeners still work.
  }
  window.dsf.dragBegin();
});

window.addEventListener('pointermove', (event) => {
  if (!pointerDown) return;
  // The button state from the browser is the final authority. This also
  // recovers if pointer capture was lost or the pointer id was reissued.
  if ((event.buttons & 1) === 0) {
    finishPointer(event);
    return;
  }
  if (event.pointerId !== activePointerId) activePointerId = event.pointerId;
  if (!dragging && Math.hypot(event.clientX - startX, event.clientY - startY) > 3) {
    dragging = true;
    shell.classList.add('dragging');
  }
  if (dragging) window.dsf.dragMove();
});

function finishPointer(event) {
  if (!pointerDown) return;
  if (event && event.pointerId !== undefined && event.pointerId !== activePointerId) return;
  const pointerId = activePointerId;
  pointerDown = false;
  activePointerId = null;
  if (dragging) {
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 120);
  }
  dragging = false;
  shell.classList.remove('dragging');
  if (pointerId !== null) {
    try {
      if (shell.hasPointerCapture(pointerId)) shell.releasePointerCapture(pointerId);
    } catch {
      // Capture may already have been released by the operating system.
    }
  }
  window.dsf.dragEnd();
}

window.addEventListener('pointerup', finishPointer);
window.addEventListener('pointercancel', finishPointer);
// Mouse events are a fallback for the rare case where Windows swallows the
// matching pointerup during an always-on-top move. finishPointer is idempotent.
window.addEventListener('mouseup', () => finishPointer(null));
window.addEventListener('blur', () => finishPointer(null));
window.addEventListener('pagehide', () => finishPointer(null));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) finishPointer(null);
});

let lastClickAt = 0;
shell.addEventListener('click', () => {
  if (suppressClick) return;
  const now = Date.now();
  if (now - lastClickAt <= 450) {
    lastClickAt = 0;
    window.dsf.activate();
  } else {
    lastClickAt = now;
  }
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && currentState) render(currentState);
});
