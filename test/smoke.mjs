import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const packageManifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-status-float-test-'));
const originalHome = process.env.USERPROFILE;
const originalPosixHome = process.env.HOME;
const originalElectron = process.env.DSH_STATUS_FLOAT_ELECTRON;
process.env.USERPROFILE = tempHome;
process.env.HOME = tempHome;
process.env.DSH_STATUS_FLOAT_ELECTRON = path.join(tempHome, 'no-electron-here.exe');

const tokenBytes = Buffer.alloc(24, 7);
const token = tokenBytes.toString('hex');
const originalRandomBytes = crypto.randomBytes;
crypto.randomBytes = () => Buffer.from(tokenBytes);

let controlServer;
const originalCreateServer = http.createServer;
const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function captureListen(...args) {
  if (!controlServer) controlServer = this;
  return originalListen.apply(this, args);
};

const { apply, toolActivity, toolDetail } = await import('../lib/index.js');

const listeners = new Map();
const callbacks = new Map();
const cleanups = [];
const apiServer = originalCreateServer((req, res) => {
  if (req.url?.startsWith('/dsh-status-float/client.js')) {
    callbacks.get('script')(req, res);
    return;
  }
  callbacks.get('api')(req, res);
});

const ctx = {
  webServer: {
    register(entry) {
      const key = entry.kind === 'exact' ? 'script' : 'api';
      callbacks.set(key, entry.handler);
      return () => callbacks.delete(key);
    },
    tapIndex(callback) {
      callbacks.set('tap', callback);
      return () => callbacks.delete('tap');
    },
  },
  on(event, callback, options) {
    const marker = { callback, options };
    listeners.set(event, marker);
    return () => listeners.delete(event);
  },
  effect(factory) {
    const cleanup = factory();
    if (typeof cleanup === 'function') cleanups.push(cleanup);
    return () => {};
  },
};
let accountCalls = 0;
let accountClient = null;
let accountState = { status: 'credential-stored' };
let accountResult = {
  status: 'ready',
  value: [{ currency: 'CNY', balance: '30.50' }],
  bonusWallets: [{ currency: 'CNY', balance: '20.25' }],
};
ctx.get = (name) => {
  if (name !== 'deepseekAccount') return undefined;
  return {
    async getState() { return accountState; },
    async getBalance(client) {
      accountCalls += 1;
      accountClient = client;
      return accountResult;
    },
  };
};

function emit(event, payload) {
  listeners.get(event).callback(payload);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error('timed out waiting for condition');
}

function jsonRequest(url, method = 'GET', body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(url, {
      method,
      headers: { ...extraHeaders, ...(text ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } : {}) },
    }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(parts).toString('utf8') || '{}') });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    if (text) req.write(text);
    req.end();
  });
}

let apiOrigin;
let controlOrigin;
const control = (route, method = 'GET', body) => jsonRequest(`${controlOrigin}${route}`, method, body, { 'x-dsf-token': token });
const api = (route, method = 'GET', body) => jsonRequest(`${apiOrigin}${route}`, method, body);
try {
  apply(ctx, { opacity: 0.82, width: 450, height: 40, showLive: true });
  net.Server.prototype.listen = originalListen;
  if (!controlServer) throw new Error('test harness did not capture the control server');
  await waitFor(() => controlServer?.listening);
  apiOrigin = await new Promise((resolve) => {
    apiServer.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${apiServer.address().port}`));
  });
  controlOrigin = `http://127.0.0.1:${controlServer.address().port}`;

  assert.equal(listeners.get('agent/status').options?.global, true, 'agent/status must be global');
  assert.equal(listeners.get('agent/assistant-stream').options?.global, true, 'assistant stream must be global');
  assert.equal(listeners.get('session/event').options?.global, true, 'session/event must be global');
  await waitFor(() => accountCalls >= 1);
  await sleep(20);
  assert.equal(accountClient.version, packageManifest.version);
  assert.equal(accountClient.locale, 'zh-CN');
  assert.equal(Number.isInteger(accountClient.timezoneOffsetSeconds), true);

  // Activity wording and detail extraction follow DSH's own live step header.
  assert.equal(toolActivity('pwsh'), 'commands');
  assert.equal(toolActivity('read'), 'read');
  assert.equal(toolActivity('web_search'), 'webSearch');
  assert.equal(toolActivity('subagent_fork'), 'subagents');
  assert.equal(toolActivity('todo_write'), 'plan');
  assert.equal(toolActivity('unknown_tool'), 'tools');
  assert.equal(toolDetail('pwsh', JSON.stringify({ description: '运行冒烟测试', command: 'node test.mjs' })), '运行冒烟测试');
  assert.equal(toolDetail('read', JSON.stringify({ file_path: 'demo.js', description: '读取说明文件' })), '读取说明文件');
  assert.equal(toolDetail('read', JSON.stringify({ file_path: 'demo.js' })), 'demo.js');
  assert.equal(toolDetail('ask_user_question', JSON.stringify({ questions: [{ question: '选哪一个？' }] })), '选哪一个？');
  assert.equal(toolDetail('web_search', '{bad json'), 'web_search');
  const longDetail = toolDetail('pwsh', JSON.stringify({ command: 'x'.repeat(200) }));
  assert.equal(Array.from(longDetail).length, 160);
  assert.equal(longDetail.endsWith('…'), true);

  let state = (await control('/state')).body;
  assert.equal(state.status, 'idle');
  assert.equal(state.text, '等待新的输入');
  assert.equal(state.settings.width, 450);
  assert.equal(state.settings.height, 40);
  assert.equal(state.settings.opacity, 0.82);
  assert.equal(state.settings.showFloat, true);
  assert.equal(state.settings.liveColor, '#ffffff');
  assert.equal(state.labelWidth, 64);
  // Wallet balance comes from DSH's own account service, not from a key in
  // this plugin or a number supplied by the browser.
  assert.equal(state.balance.amount, 50.75, 'recharge + bonus wallets are summed');
  assert.equal(state.balance.spent, null);

  const manifest = packageManifest;
  assert.equal(manifest.exports['./client'], './lib/client.js');
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.notEqual(manifest.private, true, 'package must be publishable');
  for (const asset of ['README.md', 'LICENSE', 'screenshots.json', 'settings-panel.webp', 'assets/demo.gif', 'assets/icon-180.png', 'assets/screenshots']) {
    assert.equal(manifest.files.includes(asset), true, `${asset} must ship with README and storefront`);
  }
  const packDir = new URL('../', import.meta.url);
  const screenshots = JSON.parse(fs.readFileSync(new URL('screenshots.json', packDir), 'utf8'));
  assert.equal(Array.isArray(screenshots), true);
  assert.equal(screenshots.length >= 1 && screenshots.length <= 8, true, 'the storefront accepts 1–8 screenshots');
  for (const path of screenshots) {
    assert.equal(path.startsWith('/') || path.includes('..'), false, `${path} must be relative to the plugin directory`);
    assert.equal(fs.existsSync(new URL(path, packDir)), true, `${path} must exist`);
  }
  const readme = fs.readFileSync(new URL('README.md', packDir), 'utf8');
  assert.equal(readme.includes('assets/demo.gif'), true, 'README must include the animated demo');
  assert.equal(readme.includes('float-working.png') || readme.includes('float-compact.png'), false, 'real-balance drafts must not be referenced');

  let response = await api('/dsh-status-float/settings');
  assert.equal(response.status, 200);
  assert.equal(response.body.settings.opacity, 0.82);
  assert.equal(response.body.settings.showFloat, true);
  response = await api('/dsh-status-float/active', 'POST', { sessionId: 'session-a' });
  assert.equal(response.status, 200);
  assert.equal(response.body.active, 'session-a');

  const agentA = { id: 'session-a' };
  emit('agent/status', { agent: agentA, status: 'running' });
  state = (await control('/state')).body;
  assert.equal(state.status, 'working');
  assert.equal(state.text, '正在思考…');

  emit('agent/assistant-stream', { agent: agentA, frame: { type: 'chunk', chunk: { type: 'reasoning-delta', text: '内部推理不应显示' } } });
  state = (await control('/state')).body;
  assert.equal(state.text, '正在分析请求 · 内部推理不应显示');

  // Structured session events turn the live line into the concrete step,
  // using DSH's activity label and best available argument detail.
  const sessionEvent = (id, type, data) => listeners.get('session/event').callback({ id }, { type, data });
  sessionEvent('session-a', 'tool/call', {
    callId: 'call-1',
    name: 'pwsh',
    arguments: JSON.stringify({ description: '运行冒烟测试', command: 'node test/smoke.mjs' }),
  });
  state = (await control('/state')).body;
  assert.equal(state.status, 'working');
  assert.equal(state.text, '正在运行命令 · 运行冒烟测试');
  sessionEvent('session-a', 'tool/ptc-dispatch-start', {
    subCallId: 'sub-2',
    parentCallId: 'call-1',
    name: 'read',
    arguments: { file_path: 'README.md' },
  });
  state = (await control('/state')).body;
  assert.equal(state.text, '正在读取文件 · README.md');
  sessionEvent('session-a', 'tool/ptc-dispatch', { subCallId: 'sub-2' });
  state = (await control('/state')).body;
  assert.equal(state.text, '正在运行命令 · 运行冒烟测试');
  sessionEvent('session-a', 'tool/call', {
    callId: 'call-code',
    name: 'cua_run_code',
    arguments: JSON.stringify({ code: 'await cua.getApps()', description: '检查浮窗截图' }),
  });
  sessionEvent('session-a', 'tool/ptc-dispatch-start', {
    subCallId: 'cua-sub-1',
    parentCallId: 'call-code',
    name: 'cua',
    arguments: { method: 'getApp', params: { selector: 'electron.exe' } },
  });
  state = (await control('/state')).body;
  assert.equal(state.text, '正在运行代码 · 检查浮窗截图');
  sessionEvent('session-a', 'tool/ptc-dispatch', { subCallId: 'cua-sub-1' });
  state = (await control('/state')).body;
  assert.equal(state.text, '正在运行代码 · 检查浮窗截图');
  sessionEvent('session-a', 'tool/result', { message: { source: { callId: 'call-code' } } });
  state = (await control('/state')).body;
  assert.equal(state.text, '正在运行命令 · 运行冒烟测试');
  sessionEvent('session-a', 'tool/result', { message: { source: { callId: 'call-1' } } });
  state = (await control('/state')).body;
  assert.equal(state.text, '正在思考…');

  emit('agent/assistant-stream', { agent: agentA, frame: { type: 'chunk', chunk: { type: 'text-delta', text: '第一行内容\n第二行正在生成' } } });
  state = (await control('/state')).body;
  assert.equal(state.text, '第二行正在生成');
  emit('agent/assistant-stream', { agent: agentA, frame: { type: 'chunk', chunk: { type: 'text-delta', text: '\n第三行' } } });
  state = (await control('/state')).body;
  assert.equal(state.text, '第三行');

  // Switching conversations must immediately follow the newly active one.
  emit('agent/status', { agent: { id: 'session-b' }, status: 'running' });
  await api('/dsh-status-float/active', 'POST', { sessionId: 'session-b' });
  state = (await control('/state')).body;
  assert.equal(state.active, 'session-b');
  assert.equal(state.status, 'working');
  await api('/dsh-status-float/active', 'POST', { sessionId: 'session-a' });
  state = (await control('/state')).body;
  assert.equal(state.status, 'working');
  assert.equal(state.text, '第三行');

  // Finishing a turn shows completed for five seconds, then returns to idle.
  emit('agent/status', { agent: agentA, status: 'idle' });
  state = (await control('/state')).body;
  assert.equal(state.status, 'completed');
  assert.equal(state.text, '第三行');
  await sleep(4700);
  state = (await control('/state')).body;
  assert.equal(state.status, 'completed');
  await sleep(500);
  state = (await control('/state')).body;
  assert.equal(state.status, 'idle');
  assert.equal(state.text, '等待新的输入');

  // A new turn cancels a pending completed→idle transition.
  emit('agent/status', { agent: agentA, status: 'running' });
  emit('agent/status', { agent: agentA, status: 'idle' });
  emit('agent/status', { agent: agentA, status: 'running' });
  await sleep(5200);
  state = (await control('/state')).body;
  assert.equal(state.status, 'working');

  // Today's spend arrives from the optional same-origin usage adapter. The
  // browser cannot replace the wallet balance read through DSH's account.
  response = await api('/dsh-status-float/usage', 'POST', { balance: 9999, spent: 24.545, currency: 'CNY' });
  assert.equal(response.status, 200);
  assert.equal(response.body.balance.amount, 50.75);
  assert.equal(response.body.balance.spent, 24.55);
  state = (await control('/state')).body;
  assert.equal(state.balance.amount, 50.75);
  assert.equal(state.balance.spent, 24.55);
  assert.equal(state.balance.currency, 'CNY');
  assert.equal(state.balance.error, null);
  response = await api('/dsh-status-float/usage', 'POST', { spent: 30, currency: 'USD' });
  assert.equal(response.body.balance.amount, 50.75);
  assert.equal(response.body.balance.spent, 30);
  assert.equal(response.body.balance.currency, 'USD');
  response = await api('/dsh-status-float/usage', 'POST', { spent: -4, currency: 'bad' });
  assert.equal(response.body.balance.spent, null);
  assert.equal(response.body.balance.currency, 'USD');

  // Settings accept fractional or whole-percent opacity and persist to disk.
  response = await api('/dsh-status-float/settings', 'POST', { opacity: 60, width: 600, height: 44, showLive: true, liveColor: '#12ABcd' });
  assert.equal(response.body.settings.opacity, 0.6);
  assert.equal(response.body.settings.liveColor, '#12abcd');
  response = await api('/dsh-status-float/settings', 'POST', { liveColor: 'red' });
  assert.equal(response.body.settings.liveColor, '#12abcd', 'invalid colours keep the previous valid value');
  response = await api('/dsh-status-float/settings', 'POST', { opacity: 0.75 });
  assert.equal(response.body.settings.opacity, 0.75);
  response = await api('/dsh-status-float/settings', 'POST', { showLive: false });
  assert.equal(response.body.settings.showLive, false);
  response = await api('/dsh-status-float/settings', 'POST', { showFloat: false });
  assert.equal(response.body.settings.showFloat, false);
  response = await api('/dsh-status-float/settings', 'POST', { showFloat: 'no' });
  assert.equal(response.body.settings.showFloat, false, 'invalid visibility values keep the previous valid value');
  assert.equal(response.body.labelWidth, 64);
  response = await api('/dsh-status-float/settings', 'POST', { resetPosition: true });
  assert.equal(response.body.settings.x, null);
  assert.equal(response.body.settings.y, null);
  await sleep(250);
  const persisted = JSON.parse(fs.readFileSync(path.join(tempHome, '.dsh', 'dsh-status-float', 'state.json'), 'utf8'));
  assert.equal(persisted.settings.opacity, 0.75);
  assert.equal(persisted.settings.width, 600);
  assert.equal(persisted.settings.height, 44);
  assert.equal(persisted.settings.showFloat, false);
  assert.equal(persisted.settings.showLive, false);
  assert.equal(persisted.settings.liveColor, '#12abcd');
  assert.equal('activeSession' in persisted, false, 'navigation state is not persisted as user data');
  response = await api('/dsh-status-float/reset', 'POST', {});
  assert.equal(response.body.settings.opacity, 0.82);
  assert.equal(response.body.settings.width, 450);
  assert.equal(response.body.settings.height, 40);
  assert.equal(response.body.settings.showFloat, true);
  assert.equal(response.body.settings.showLive, true);
  assert.equal(response.body.settings.liveColor, '#ffffff');

  response = await api('/dsh-status-float/active', 'POST', { sessionId: '' });
  assert.equal(response.status, 400);
  response = await jsonRequest(`${apiOrigin}/dsh-status-float/unknown`);
  assert.equal(response.status, 404);
  const script = await fetch(`${apiOrigin}/dsh-status-float/client.js`).then((res) => res.text());
  assert.match(script, /API}\/active/);
  assert.match(script, /背景透明度/);
  assert.match(script, /实时信息字色/);
  assert.match(script, /显示浮窗/);
  assert.match(script, /showFloatInput\.checked = cachedSettings\.showFloat/);
  assert.match(script, /__ModuleLoader__\.load/);
  assert.match(script, /summarizeUsage/);
  assert.doesNotMatch(script, /summarizeBalance|BALANCE_ENDPOINT/);
  // Settings entry: compact blue-black pill docked to the composer's lower
  // right edge, deep blue on hover, and silent persistence (no layout jump).
  assert.match(script, /height: 24px/);
  assert.match(script, /background: #10243e/);
  assert.match(script, /\.trigger:hover \{ background: #1d4ed8/);
  assert.match(script, /right: var\(--sf-dock-right, 18px\); bottom: var\(--sf-dock-bottom, 10px\)/);
  assert.match(script, /data-composer-card/);
  assert.match(script, /window\.innerWidth - rect\.right/);
  assert.match(script, /window\.innerHeight - rect\.bottom - 32/);
  assert.match(script, /ResizeObserver/);
  assert.doesNotMatch(script, /showFeedback\(['"]已保存/);
  assert.doesNotMatch(script, /showFeedback\(['"]已恢复默认/);
  assert.doesNotMatch(script, /showFeedback\(['"]浮窗已定位/);
  assert.match(script, /showFeedback\(`保存失败/);
  assert.match(script, /showFeedback\(`恢复失败/);
  // Optional usage updates survive transient endpoint misses and still clear
  // to "--" after a sustained outage; a known value is also re-sent after a
  // Host reload even when the number has not changed.
  assert.match(script, /if \(!usage \|\| usage\.available !== true\) return null/);
  assert.match(script, /lastKnown = summary/);
  assert.match(script, /if \(!lastKnown \|\| Date\.now\(\) - lastKnownAt > 45_000\)/);
  assert.match(script, /Date\.now\(\) - lastSentAt < 60_000/);
  assert.match(script, /2_500 \* retryCount/);
  assert.doesNotMatch(script, /catch \{\s*await sendUsage\(\{ spent: null, currency: 'CNY' \}\)/, 'a transient miss must not erase a fresh known value');

  // The two-row layout and removal of the second row's height are part of
  // the shipped artifact, not only of the renderer's in-memory state.
  const helperDir = new URL('../lib/helper/', import.meta.url);
  const html = fs.readFileSync(new URL('index.html', helperDir), 'utf8');
  const css = fs.readFileSync(new URL('style.css', helperDir), 'utf8');
  const helperMain = fs.readFileSync(new URL('main.cjs', helperDir), 'utf8');
  assert.match(html, /id="topRow"[\s\S]*id="metrics"[\s\S]*id="balance"[\s\S]*id="spent"[\s\S]*id="badge"[\s\S]*<\/div>[\s\S]*id="live"/);
  assert.match(css, /\.shell\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(css, /\.top-row\s*\{[^}]*justify-content:\s*space-between/s);
  assert.match(css, /\.shell\.compact \.live\s*\{[^}]*display:\s*none/s);
  assert.match(css, /--live-fg:\s*#ffffff/s);
  assert.match(css, /\.live\s*\{[^}]*color:\s*var\(--live-fg\)/s);
  const renderer = fs.readFileSync(new URL('renderer.js', helperDir), 'utf8');
  assert.match(renderer, /--live-fg/);
  assert.match(renderer, /等待新的输入/);
  assert.match(html, />等待新的输入</);
  assert.match(helperMain, /const FIRST_ROW_HEIGHT = 24;/);
  assert.match(helperMain, /settings\.showLive === false \? FIRST_ROW_HEIGHT : configuredHeight/);
  assert.match(helperMain, /state\?\.settings\?\.showFloat !== false/);
  assert.match(helperMain, /win\.hide\(\)/);
  assert.match(helperMain, /if \(shouldShowWindow\(lastState\)\)/);
  // Windows keeps the native window alive while the visibility switch is off.
  // A hide/show cycle drops pointer delivery on transparent, non-focusable
  // windows; fading to opacity 0 and making it click-through preserves input
  // routing when it is shown again.
  assert.match(helperMain, /let presentationHidden = false;/);
  assert.match(helperMain, /if \(presentationHidden\)\s*\{[\s\S]*?win\.setOpacity\(1\);[\s\S]*?win\.setIgnoreMouseEvents\(false\);[\s\S]*?presentationHidden = false;/);
  assert.match(helperMain, /win\.setIgnoreMouseEvents\(true, \{ forward: true \}\);[\s\S]*?win\.setOpacity\(0\);[\s\S]*?presentationHidden = true;/);
  assert.doesNotMatch(helperMain, /dsh-status-float-debug/);
  // A held drag is driven from the main process at a tiny cadence and stops
  // from the global mouse-up signal; focus/blur must not cancel a live drag.
  assert.match(helperMain, /function dragTick\(\)/);
  assert.match(helperMain, /setInterval\(dragTick, 16\)/);
  assert.match(helperMain, /mouseState === false/);
  assert.match(helperMain, /if \(drag\) return;/);
  assert.match(renderer, /window\.addEventListener\('pointercancel', finishPointer\)/);
  assert.doesNotMatch(renderer, /addEventListener\('blur',\s*\(\)\s*=>\s*finishPointer/);

  // Publishable source audit: no local username, credentials file, API key,
  // cookie, localStorage or non-loopback network call in runtime source.
  const sourceFiles = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      if (entry.isDirectory()) walk(target);
      else sourceFiles.push(target);
    }
  };
  walk(new URL('../lib/', import.meta.url));
  const runtimeSource = (await Promise.all(sourceFiles.map((file) => fs.promises.readFile(file, 'utf8')))).join('\n');
  const configText = fs.readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  const shippedText = `${runtimeSource}\n${configText}`;
  assert.doesNotMatch(shippedText, /\b(?:49294|Users[\\/][^\\/\s]+)\b/i, 'no local username/home path');
  assert.doesNotMatch(shippedText, /sk-[A-Za-z0-9_-]{12,}/, 'no API key literal');
  assert.doesNotMatch(shippedText, /DEEPSEEK_API_KEY\s*[:=]\s*['"]/, 'no API key assignment');
  assert.doesNotMatch(shippedText, /\.credentials\.yaml/, 'plugin does not read DSH credential files');
  assert.doesNotMatch(shippedText, /localStorage|sessionStorage|document\.cookie/, 'no browser credential storage');
  assert.doesNotMatch(shippedText, /https?:\/\/(?!127\.0\.0\.1)/, 'no non-loopback endpoint in plugin source');
  assert.match(runtimeSource, /ctx\.get\('deepseekAccount'\)/, 'wallet balance reuses DSH account service');
  assert.match(runtimeSource, /credentials:\s*'same-origin'/, 'usage adapter uses the DSH session only');

  for (const cleanup of cleanups.reverse()) cleanup();
  await sleep(80);
  assert.equal(controlServer.listening, false);
  console.log('PASS: idle text reset, live colour, DSH account balance reuse, usage adapter, two-row/compact layout, settings/persistence, privacy audit, packaging, and disposal');
} finally {
  net.Server.prototype.listen = originalListen;
  crypto.randomBytes = originalRandomBytes;
  if (originalHome === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = originalHome;
  if (originalPosixHome === undefined) delete process.env.HOME; else process.env.HOME = originalPosixHome;
  if (originalElectron === undefined) delete process.env.DSH_STATUS_FLOAT_ELECTRON; else process.env.DSH_STATUS_FLOAT_ELECTRON = originalElectron;
  try { apiServer.close(); } catch { /* already closed */ }
  try { controlServer?.close(); } catch { /* already closed */ }
  try { fs.rmSync(tempHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best effort */ }
}
