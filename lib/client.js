window.__ModuleLoader__.load({
  id: 'dsh-status-float',
  factory: () => {
    var module = { exports: {} };
    var exports = module.exports;

    function apply(ctx) {
      'use strict';

      if (window.top !== window.self || window.__dshStatusFloatClient) return;
      window.__dshStatusFloatClient = true;

  const API = '/dsh-status-float';
  let lastActiveId = '';
  let lastActiveSentAt = 0;
  let saving = false;
  let saveQueued = false;
  let saveTimer = null;
  let cachedSettings = { opacity: 0.82, width: 450, height: 40, showFloat: true, showLive: true, liveColor: '#ffffff' };
  let panelOpen = false;
  let feedbackTimer = null;

  async function requestJson(url, options) {
    const response = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    });
    let payload = {};
    try {
      payload = await response.json();
    } catch {
      // Keep the HTTP status as the failure signal.
    }
    if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
    return payload;
  }

  function isVisible(element) {
    if (!(element instanceof Element)) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  }

  function sessionIdOf(element) {
    if (!(element instanceof Element)) return '';
    const value = element.getAttribute('data-composer-session') || element.getAttribute('data-conversation-session') || '';
    return value.trim();
  }

  function detectActiveSession() {
    const focused = document.activeElement;
    if (focused instanceof Element) {
      const owner = focused.closest('[data-composer-session], [data-conversation-session]');
      const id = sessionIdOf(owner);
      if (id && owner && isVisible(owner)) return id;
    }

    let bestId = '';
    let bestArea = 0;
    let fallbackId = '';
    const nodes = document.querySelectorAll('[data-composer-session], [data-conversation-session]');
    for (const node of nodes) {
      const id = sessionIdOf(node);
      if (!id) continue;
      fallbackId = fallbackId || id;
      if (!isVisible(node)) continue;
      const rect = node.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        bestId = id;
      }
    }
    return bestId || fallbackId;
  }

  function reportActive() {
    const id = detectActiveSession();
    if (!id || id === lastActiveId) return;
    if (Date.now() - lastActiveSentAt < 250) return;
    lastActiveSentAt = Date.now();
    requestJson(`${API}/active`, {
      method: 'POST',
      body: JSON.stringify({ sessionId: id }),
    }).then(() => {
      lastActiveId = id;
    }).catch(() => {
      lastActiveSentAt = 0;
    });
  }

  function startSessionWatcher() {
    reportActive();
    const timer = setInterval(reportActive, 450);
    const onVisible = () => { if (!document.hidden) reportActive(); };
    window.addEventListener('focus', reportActive);
    window.addEventListener('popstate', reportActive);
    window.addEventListener('hashchange', reportActive);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', reportActive);
      window.removeEventListener('popstate', reportActive);
      window.removeEventListener('hashchange', reportActive);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }

  // Optional same-origin usage adapter. Wallet balance is read by the Host
  // through DSH's account service; the plugin never receives an API key/token.
  const USAGE_ENDPOINT = '/dsh-deepseek-balance-panel/balance';
  const USAGE_POLL_MS = 15_000;

  function roundMoney(value) {
    return Math.round(value * 100) / 100;
  }

  function summarizeUsage(data) {
    const input = data && typeof data === 'object' ? data : {};
    const usage = input.usage && typeof input.usage === 'object' ? input.usage : null;
    if (!usage || usage.available !== true) return null;
    const spent = Number(usage.cost);
    if (!Number.isFinite(spent) || spent < 0) return null;
    const currency = String(usage?.currency ?? 'CNY');
    return {
      spent: roundMoney(spent),
      currency: /^[A-Z]{3}$/.test(currency) ? currency : 'CNY',
    };
  }

  function startUsageWatcher() {
    let stopped = false;
    let loading = false;
    let timer = null;
    let retryTimer = null;
    let retryCount = 0;
    let lastAttemptAt = 0;
    let lastPayload = '';
    let lastSentAt = 0;
    let lastKnown = null;
    let lastKnownAt = 0;

    async function sendUsage(summary) {
      const body = JSON.stringify(summary);
      // Re-send the same value periodically so a Host reload can recover the
      // last sample without waiting for the number itself to change.
      if (body === lastPayload && Date.now() - lastSentAt < 60_000) return;
      await requestJson(`${API}/usage`, { method: 'POST', body });
      lastPayload = body;
      lastSentAt = Date.now();
    }

    async function refresh(force = false) {
      if (stopped || loading) return;
      const now = Date.now();
      if (!force && now - lastAttemptAt < 3_000) return;
      lastAttemptAt = now;
      loading = true;
      try {
        const tz = String(new Date().getTimezoneOffset());
        const response = await fetch(`${USAGE_ENDPOINT}?locale=zh-CN&tz=${encodeURIComponent(tz)}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        });
        let data = null;
        try {
          data = await response.json();
        } catch {
          // The status and error below describe the unusable response.
        }
        if (!response.ok || !data) throw new Error(`HTTP ${response.status}`);
        const summary = summarizeUsage(data);
        if (!summary) throw new Error('usage-not-ready');
        lastKnown = summary;
        lastKnownAt = Date.now();
        await sendUsage(summary);
        retryCount = 0;
      } catch {
        // Usage computation can briefly report unavailable while the DSH
        // balance panel refreshes, or a poll can race a host restart. Never
        // overwrite a fresh sample because of a transient miss: keep it for
        // up to three poll intervals and retry shortly. A sustained outage
        // still falls back to "--" instead of presenting stale data as live.
        try {
          if (!lastKnown || Date.now() - lastKnownAt > 45_000) {
            lastKnown = null;
            await sendUsage({ spent: null, currency: 'CNY' });
          }
        } catch {
          // Host may be restarting; the next poll retries the report.
        }
        if (!stopped && !retryTimer && retryCount < 3) {
          retryCount += 1;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            refresh(true);
          }, 2_500 * retryCount);
        }
      } finally {
        loading = false;
      }
    }

    const onFocus = () => { refresh(false); };
    const onVisible = () => { if (!document.hidden) refresh(false); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    refresh(true);
    timer = setInterval(() => { refresh(false); }, USAGE_POLL_MS);
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }

  const host = document.createElement('div');
  host.id = 'dsh-status-float-controls';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;width:100vw;height:100vh;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      button, input { font: inherit; }
      .trigger {
        position: fixed; right: var(--sf-dock-right, 18px); bottom: var(--sf-dock-bottom, 10px);
        min-width: 78px; height: 24px;
        display: inline-flex; align-items: center; justify-content: center; gap: 4px;
        padding: 0 10px; border-radius: 8px; pointer-events: auto;
        border: 1px solid rgba(147,197,253,.28); background: #10243e; color: #e6f0ff;
        box-shadow: 0 2px 8px rgba(0,0,0,.28); cursor: pointer;
        font: 600 11.5px/1 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif;
        transition: background .14s ease, border-color .14s ease, box-shadow .14s ease;
      }
      .trigger:hover { background: #1d4ed8; border-color: rgba(147,197,253,.6); box-shadow: 0 3px 11px rgba(29,78,216,.32); }
      .trigger:focus-visible, .panel button:focus-visible, .panel input:focus-visible { outline: 2px solid #7cb7ff; outline-offset: 2px; }
      .panel {
        position: fixed; right: var(--sf-dock-right, 18px); bottom: calc(var(--sf-dock-bottom, 10px) + 32px); width: 326px; max-width: calc(100vw - 24px);
        max-height: calc(100vh - 58px); overflow: auto;
        pointer-events: auto;
        color: #eceef2; background: #1f2024; border: 1px solid #393b42; border-radius: 12px;
        box-shadow: 0 18px 48px rgba(0,0,0,.48);
        font-family: "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif;
      }
      .panel[hidden] { display: none; }
      .panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 15px 16px 12px; border-bottom: 1px solid #33353b; }
      .title { margin: 0; font-size: 15px; font-weight: 650; line-height: 1.3; letter-spacing: .2px; }
      .subtitle { margin: 4px 0 0; color: #9da3ae; font-size: 11.5px; line-height: 1.4; }
      .icon-btn { flex: 0 0 auto; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: #b9bec9; cursor: pointer; font-size: 20px; line-height: 22px; }
      .icon-btn:hover { background: #32343a; color: #fff; }
      .body { display: grid; gap: 15px; padding: 14px 16px 15px; }
      .field { display: grid; gap: 8px; }
      .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .label { color: #e6e9ee; font-size: 12.5px; font-weight: 600; }
      .value { color: #8fc4ff; font-size: 12px; font-variant-numeric: tabular-nums; }
      .hint { margin: 0; color: #9399a5; font-size: 11px; line-height: 1.5; }
      input[type="range"] { width: 100%; height: 18px; margin: 0; accent-color: #4f9cff; cursor: pointer; }
      .sizes { display: flex; align-items: center; gap: 8px; color: #9da3ae; font-size: 12px; }
      .size-field { display: flex; flex: 1 1 0; align-items: center; gap: 6px; }
      input[type="number"] {
        width: 100%; min-width: 0; height: 31px; padding: 0 8px; color: #f2f4f7;
        background: #2a2c31; border: 1px solid #454851; border-radius: 6px; font-size: 12px;
        font-variant-numeric: tabular-nums;
      }
      input[type="number"]::-webkit-inner-spin-button { opacity: .55; }
      .color-field { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
      .color-copy { display: grid; gap: 5px; }
      .color-control { display: flex; flex: 0 0 auto; align-items: center; gap: 8px; }
      input[type="color"] {
        width: 38px; height: 28px; padding: 2px; border: 1px solid #454851; border-radius: 6px;
        background: #2a2c31; cursor: pointer;
      }
      input[type="color"]::-webkit-color-swatch-wrapper { padding: 0; }
      input[type="color"]::-webkit-color-swatch { border: 0; border-radius: 3px; }
      .color-value { min-width: 62px; color: #8fc4ff; font-size: 11.5px; font-variant-numeric: tabular-nums; text-align: right; }
      .switch-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding-top: 2px; }
      .switch-copy { display: grid; gap: 4px; }
      .visibility-row { margin: -1px 0; padding: 10px 11px; border: 1px solid #3a3e47; border-radius: 8px; background: #26282d; }
      .visibility-row .hint { max-width: 218px; }
      .switch { position: relative; flex: 0 0 auto; width: 38px; height: 22px; margin-top: 1px; cursor: pointer; }
      .switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
      .track { position: absolute; inset: 0; border-radius: 22px; background: #4a4d56; transition: background .16s ease; pointer-events: none; }
      .track::after { content: ""; position: absolute; left: 3px; top: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.35); transition: transform .16s ease; }
      .switch input:checked + .track { background: #2f8f55; }
      .switch input:checked + .track::after { transform: translateX(16px); }
      .switch input:focus-visible + .track { outline: 2px solid #7cb7ff; outline-offset: 2px; }
      .panel-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 11px 16px 13px; border-top: 1px solid #33353b; }
      .foot-btn { padding: 5px 0; border: 0; background: transparent; color: #a9b8cd; cursor: pointer; font-size: 11.5px; line-height: 1.4; }
      .foot-btn:hover { color: #fff; text-decoration: underline; }
      .feedback { min-height: 17px; padding: 0 16px 10px; color: #8fd8a8; font-size: 11px; line-height: 1.4; }
      .feedback.error { color: #ff9c9c; }
      .feedback[hidden] { display: none; }
    </style>
    <button class="trigger" id="trigger" type="button" title="浮窗设置" aria-label="打开浮窗设置" aria-expanded="false">⚙ 浮窗</button>
    <section class="panel" id="panel" role="dialog" aria-label="浮窗设置" hidden>
      <header class="panel-head">
        <div>
          <h2 class="title">浮窗设置</h2>
          <p class="subtitle">全局生效 · 跟随当前激活的对话</p>
        </div>
        <button class="icon-btn" id="close" type="button" aria-label="关闭设置">×</button>
      </header>
      <div class="body">
        <div class="switch-row visibility-row">
          <div class="switch-copy">
            <label class="label" for="showFloat">显示浮窗</label>
            <p class="hint" id="floatHint">关闭后隐藏独立浮窗；设置与位置仍会保留，重新开启即可恢复显示。</p>
          </div>
          <label class="switch" title="显示浮窗">
            <input id="showFloat" type="checkbox" aria-describedby="floatHint" checked>
            <span class="track"></span>
          </label>
        </div>
        <div class="field">
          <div class="row"><label class="label" for="opacity">背景透明度</label><output class="value" id="opacityOut" for="opacity">82%</output></div>
          <input id="opacity" type="range" min="10" max="100" step="1" value="82" aria-describedby="opacityHint">
          <p class="hint" id="opacityHint">只改变浮窗底色；文字和状态标签始终保持不透明。</p>
        </div>
        <div class="field">
          <span class="label" id="sizeLabel">浮窗尺寸</span>
          <div class="sizes" role="group" aria-labelledby="sizeLabel">
            <label class="size-field">宽 <input id="width" type="number" min="240" max="2000" step="10" inputmode="numeric" aria-label="浮窗宽度（像素）"></label>
            <span>×</span>
            <label class="size-field">高 <input id="height" type="number" min="40" max="160" step="1" inputmode="numeric" aria-label="浮窗高度（像素）"></label>
          </div>
          <p class="hint">单位：像素。高度 40–160；关闭实时信息后自动收起第二行，仅保留余额、今日已用和状态，重新开启恢复所设高度。</p>
        </div>
        <div class="field">
          <div class="color-field">
            <div class="color-copy">
              <label class="label" for="liveColor">实时信息字色</label>
              <p class="hint" id="liveColorHint">只改变第二行实时信息的文字颜色，不影响余额和状态标签。</p>
            </div>
            <div class="color-control">
              <input id="liveColor" type="color" value="#ffffff" aria-describedby="liveColorHint">
              <output class="color-value" id="liveColorOut" for="liveColor">#FFFFFF</output>
            </div>
          </div>
        </div>
        <div class="switch-row">
          <div class="switch-copy">
            <label class="label" for="showLive">显示实时信息</label>
            <p class="hint" id="liveHint">第二行显示当前步骤、余额与今日已用。关闭后自动收起第二行，仅保留首行的余额、今日已用和右侧状态。</p>
          </div>
          <label class="switch" title="显示实时信息">
            <input id="showLive" type="checkbox" aria-describedby="liveHint">
            <span class="track"></span>
          </label>
        </div>
      </div>
      <footer class="panel-foot">
        <button class="foot-btn" id="resetPos" type="button">定位到主屏右上角</button>
        <button class="foot-btn" id="resetDefaults" type="button">恢复默认设置</button>
      </footer>
      <div class="feedback" id="feedback" role="status" aria-live="polite" hidden></div>
    </section>
  `;

  document.documentElement.appendChild(host);

  const byId = (id) => shadow.getElementById(id);
  const trigger = byId('trigger');
  const panel = byId('panel');
  const opacityInput = byId('opacity');
  const opacityOut = byId('opacityOut');
  const widthInput = byId('width');
  const heightInput = byId('height');
  const liveColorInput = byId('liveColor');
  const liveColorOut = byId('liveColorOut');
  const showFloatInput = byId('showFloat');
  const showLiveInput = byId('showLive');
  const feedback = byId('feedback');

  // Keep the settings pill docked to the composer's lower-right corner. The
  // second row under the composer is the stats line; the pill sits on that
  // row without covering the send button or changing the composer layout.
  let dockFrame = 0;
  let dockRight = -1;
  let dockBottom = -1;
  let observedCard = null;
  const dockResize = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleDock) : null;

  function visibleComposerCard() {
    let best = null;
    let bestArea = 0;
    for (const node of document.querySelectorAll('[data-composer-card]')) {
      if (!(node instanceof Element)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 220 || rect.height < 30 || rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = node;
      }
    }
    return best;
  }

  function syncDock() {
    const card = visibleComposerCard();
    if (dockResize && card !== observedCard) {
      dockResize.disconnect();
      if (card) dockResize.observe(card);
      observedCard = card;
    }
    let right = 18;
    let bottom = 10;
    if (card) {
      const rect = card.getBoundingClientRect();
      right = Math.max(8, Math.round(window.innerWidth - rect.right));
      // 24px pill + 8px gap below the composer card, centered on the stats row.
      bottom = Math.max(3, Math.round(window.innerHeight - rect.bottom - 32));
    }
    if (right === dockRight && bottom === dockBottom) return;
    dockRight = right;
    dockBottom = bottom;
    host.style.setProperty('--sf-dock-right', `${right}px`);
    host.style.setProperty('--sf-dock-bottom', `${bottom}px`);
  }

  function scheduleDock() {
    if (dockFrame) return;
    dockFrame = requestAnimationFrame(() => {
      dockFrame = 0;
      syncDock();
    });
  }

  function startDockWatcher() {
    const onLayoutChange = () => scheduleDock();
    const onVisibility = () => { if (!document.hidden) scheduleDock(); };
    window.addEventListener('resize', onLayoutChange);
    window.addEventListener('focus', onLayoutChange);
    window.visualViewport?.addEventListener('resize', onLayoutChange);
    document.addEventListener('visibilitychange', onVisibility);
    // The composer can be remounted when switching conversations. A light
    // interval picks up that case; ResizeObserver handles live layout changes.
    const timer = setInterval(syncDock, 350);
    return () => {
      clearInterval(timer);
      if (dockFrame) cancelAnimationFrame(dockFrame);
      dockFrame = 0;
      dockResize?.disconnect();
      observedCard = null;
      window.removeEventListener('resize', onLayoutChange);
      window.removeEventListener('focus', onLayoutChange);
      window.visualViewport?.removeEventListener('resize', onLayoutChange);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }

  function clamp(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
  }

  function showFeedback(message, isError = false) {
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedback.textContent = message;
    feedback.classList.toggle('error', isError);
    feedback.hidden = !message;
    if (message) {
      feedbackTimer = setTimeout(() => {
        feedback.hidden = true;
        feedback.textContent = '';
      }, isError ? 5000 : 2200);
    }
  }

  function applySettingsToControls(settings) {
    cachedSettings = {
      opacity: Number(settings.opacity) || 0.82,
      width: Number(settings.width) || 450,
      height: Number(settings.height) || 40,
      showFloat: settings.showFloat !== false,
      showLive: settings.showLive !== false,
      liveColor: /^#[0-9a-fA-F]{6}$/.test(String(settings.liveColor || '')) ? String(settings.liveColor).toLowerCase() : '#ffffff',
    };
    const percent = Math.round(cachedSettings.opacity * 100);
    opacityInput.value = String(percent);
    opacityOut.textContent = `${percent}%`;
    widthInput.value = String(cachedSettings.width);
    heightInput.value = String(cachedSettings.height);
    liveColorInput.value = cachedSettings.liveColor;
    liveColorOut.textContent = cachedSettings.liveColor.toUpperCase();
    showFloatInput.checked = cachedSettings.showFloat;
    showLiveInput.checked = cachedSettings.showLive;
    widthInput.disabled = false;
    heightInput.disabled = false;
  }

  function readControls() {
    const percent = clamp(opacityInput.value, 10, 100, 82);
    return {
      opacity: percent / 100,
      width: clamp(widthInput.value, 240, 2000, 450),
      height: clamp(heightInput.value, 40, 160, 40),
      showFloat: showFloatInput.checked,
      showLive: showLiveInput.checked,
      liveColor: /^#[0-9a-fA-F]{6}$/.test(liveColorInput.value) ? liveColorInput.value.toLowerCase() : '#ffffff',
    };
  }

  async function flushSave() {
    if (saving) {
      saveQueued = true;
      return;
    }
    saving = true;
    try {
      const payload = await requestJson(`${API}/settings`, {
        method: 'POST',
        body: JSON.stringify(readControls()),
      });
      if (payload.settings) cachedSettings = { ...cachedSettings, ...payload.settings };
    } catch (error) {
      showFeedback(`保存失败：${error.message}`, true);
    } finally {
      saving = false;
      if (saveQueued) {
        saveQueued = false;
        flushSave();
      }
    }
  }

  function queueSave(delay = 100) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushSave();
    }, delay);
  }

  async function loadSettings(showError = true) {
    try {
      const payload = await requestJson(`${API}/settings`);
      if (payload.settings) applySettingsToControls(payload.settings);
      return true;
    } catch (error) {
      if (showError) showFeedback(`读取设置失败：${error.message}`, true);
      return false;
    }
  }

  function setPanelOpen(open) {
    panelOpen = open;
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    trigger.title = open ? '收起浮窗设置' : '浮窗设置';
    if (open) {
      applySettingsToControls(cachedSettings);
      loadSettings();
      feedback.hidden = true;
    }
  }

  trigger.addEventListener('click', () => setPanelOpen(!panelOpen));
  byId('close').addEventListener('click', () => setPanelOpen(false));
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panelOpen) setPanelOpen(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!panelOpen) return;
    const path = event.composedPath ? event.composedPath() : [];
    if (!path.includes(host)) setPanelOpen(false);
  }, true);

  opacityInput.addEventListener('input', () => {
    opacityOut.textContent = `${clamp(opacityInput.value, 10, 100, 82)}%`;
    queueSave(45);
  });
  opacityInput.addEventListener('change', () => queueSave(0));
  liveColorInput.addEventListener('input', () => {
    liveColorOut.textContent = liveColorInput.value.toUpperCase();
    queueSave(60);
  });
  liveColorInput.addEventListener('change', () => queueSave(0));

  for (const input of [widthInput, heightInput]) {
    input.addEventListener('input', () => queueSave(140));
    input.addEventListener('change', () => {
      const next = readControls();
      widthInput.value = String(next.width);
      heightInput.value = String(next.height);
      queueSave(0);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
        queueSave(0);
      }
    });
  }

  showLiveInput.addEventListener('change', () => {
    widthInput.disabled = false;
    queueSave(0);
  });
  showFloatInput.addEventListener('change', () => queueSave(0));

  byId('resetPos').addEventListener('click', async () => {
    try {
      const payload = await requestJson(`${API}/settings`, {
        method: 'POST',
        body: JSON.stringify({ resetPosition: true }),
      });
      if (payload.settings) applySettingsToControls(payload.settings);
    } catch (error) {
      showFeedback(`定位失败：${error.message}`, true);
    }
  });

  byId('resetDefaults').addEventListener('click', async () => {
    try {
      const payload = await requestJson(`${API}/reset`, { method: 'POST', body: '{}' });
      if (payload.settings) applySettingsToControls(payload.settings);
    } catch (error) {
      showFeedback(`恢复失败：${error.message}`, true);
    }
  });

      loadSettings(false);
      syncDock();
      const stopDockWatcher = startDockWatcher();
      const stopSessionWatcher = startSessionWatcher();
      const stopUsageWatcher = startUsageWatcher();
      ctx.effect(() => () => {
        stopDockWatcher();
        stopSessionWatcher();
        stopUsageWatcher();
        if (feedbackTimer) clearTimeout(feedbackTimer);
        if (saveTimer) clearTimeout(saveTimer);
        host.remove();
        panelOpen = false;
        delete window.__dshStatusFloatClient;
      }, 'dsh-status-float: controls and watchers');
    }

    exports.apply = apply;
    exports.inject = [];
    return module.exports;
  },
});
