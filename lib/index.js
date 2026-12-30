import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

export const name = 'dsh-status-float';
export const inject = ['webServer'];

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROUTE = '/dsh-status-float/client.js';
const API_PREFIX = '/dsh-status-float';
const LABEL_WIDTH = 64;
const COMPLETED_MS = 5_000;
const ACCOUNT_POLL_MS = 30_000;
const ACCOUNT_TIMEOUT_MS = 12_000;
const BALANCE_AMOUNT_LIMIT = 1_000_000_000;
const IDLE_TEXT = '等待新的输入';
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const DEFAULT_SETTINGS = Object.freeze({
  opacity: 0.82,
  width: 450,
  height: 40,
  showFloat: true,
  showLive: true,
  liveColor: '#ffffff',
  x: null,
  y: null,
});

// Tool activity names and phrase wording mirror DSH's own live process header,
// so the floating window shows the same concrete step the conversation shows.
const ACTIVITY_LABELS = Object.freeze({
  thinking: '正在分析请求',
  read: '正在读取文件',
  readImage: '正在读取图片',
  write: '正在写入文件',
  search: '正在搜索代码',
  edit: '正在编辑文件',
  commands: '正在运行命令',
  code: '正在运行代码',
  webSearch: '正在搜索网页',
  webFetch: '正在访问网页',
  subagents: '正在协调子智能体',
  plan: '正在更新计划',
  questions: '等待你的操作',
  tools: '正在调用工具',
});
const TOOL_DETAIL_KEYS = [
  'title', 'description', 'objective', 'task', 'task_name', 'name', 'question', 'questions',
  'prompt', 'message', 'command', 'cmd', 'queries', 'query', 'pattern', 'url', 'uri',
  'file_path', 'path', 'target', 'action', 'status',
];
const TOOL_DETAIL_MAX_CHARS = 160;

export function toolActivity(name) {
  if (name === 'read') return 'read';
  if (name === 'read_image') return 'readImage';
  if (name === 'grep' || name === 'glob' || String(name).endsWith('_inspect')) return 'search';
  if (name === 'write') return 'write';
  if (name === 'edit' || name === 'apply_patch') return 'edit';
  if (['bash', 'pwsh', 'exec_command', 'write_stdin'].includes(name) || String(name).startsWith('terminal_')) return 'commands';
  if (name === 'run_code' || name === 'cua_run_code') return 'code';
  if (name === 'web_search') return 'webSearch';
  if (name === 'web_fetch') return 'webFetch';
  if (name === 'subagent' || String(name).startsWith('subagent_')) return 'subagents';
  if (['todo_write', 'create_goal', 'update_goal', 'get_goal'].includes(name)) return 'plan';
  if (name === 'ask_user_question' || name === 'request_user_input') return 'questions';
  return 'tools';
}

function normalizeDetail(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > TOOL_DETAIL_MAX_CHARS
    ? `${chars.slice(0, TOOL_DETAIL_MAX_CHARS - 1).join('').trimEnd()}…`
    : text;
}

function detailText(value) {
  if (typeof value === 'string') return normalizeDetail(value);
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item === 'string')) return normalizeDetail(value.join(', '));
    for (const item of value) {
      if (item && typeof item === 'object' && typeof item.question === 'string' && item.question.trim()) {
        return normalizeDetail(item.question);
      }
    }
  }
  return '';
}

export function toolDetail(name, rawArguments) {
  let args = rawArguments;
  if (typeof rawArguments === 'string') {
    try {
      args = JSON.parse(rawArguments);
    } catch {
      args = null;
    }
  }
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    for (const key of TOOL_DETAIL_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(args, key)) continue;
      const detail = detailText(args[key]);
      if (detail) return detail;
    }
  }
  return normalizeDetail(name);
}

function toolPhrase(name, rawArguments) {
  const activity = toolActivity(name);
  const detail = toolDetail(name, rawArguments);
  const label = ACTIVITY_LABELS[activity] ?? ACTIVITY_LABELS.tools;
  return detail ? `${label} · ${detail}` : label;
}

function finiteNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clampInt(value, fallback, min, max) {
  return Math.min(max, Math.max(min, Math.round(finiteNumber(value, fallback))));
}

function normalizeSettings(raw, fallback = DEFAULT_SETTINGS) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_SETTINGS;
  const x = input.x === null || input.x === undefined ? base.x : Math.round(finiteNumber(input.x, base.x ?? 0));
  const y = input.y === null || input.y === undefined ? base.y : Math.round(finiteNumber(input.y, base.y ?? 0));
  const rawOpacity = finiteNumber(input.opacity, finiteNumber(base.opacity, DEFAULT_SETTINGS.opacity));
  const opacity = Math.min(1, Math.max(0.1, rawOpacity > 1 ? rawOpacity / 100 : rawOpacity));
  const rawLiveColor = typeof input.liveColor === 'string' ? input.liveColor.trim() : '';
  const liveColor = /^#[0-9a-fA-F]{6}$/.test(rawLiveColor)
    ? rawLiveColor.toLowerCase()
    : (/^#[0-9a-fA-F]{6}$/.test(base.liveColor) ? base.liveColor : DEFAULT_SETTINGS.liveColor);
  return {
    opacity,
    width: clampInt(input.width, base.width ?? DEFAULT_SETTINGS.width, 240, 2000),
    height: clampInt(input.height, base.height ?? DEFAULT_SETTINGS.height, 40, 160),
    showFloat: typeof input.showFloat === 'boolean' ? input.showFloat : base.showFloat !== false,
    showLive: typeof input.showLive === 'boolean' ? input.showLive : base.showLive !== false,
    liveColor,
    x: Number.isFinite(x) ? x : null,
    y: Number.isFinite(y) ? y : null,
  };
}

function normalizeUsage(raw, current) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const spent = typeof input.spent === 'number' && Number.isFinite(input.spent) && input.spent >= 0 && input.spent <= BALANCE_AMOUNT_LIMIT
    ? Math.round(input.spent * 100) / 100
    : null;
  const currency = typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency) ? input.currency : current.currency;
  return { spent, currency };
}

function summarizeAccountBalance(result) {
  if (result === null || result === undefined) return { amount: null, error: 'signed-out' };
  if (result.ok === false) return { amount: null, error: normalizeDetail(result.reason ?? result.message ?? 'failed') };
  if (result.status !== 'ready') return { amount: null, error: 'balance-unavailable' };
  const wallets = Array.isArray(result.value) ? result.value : [];
  const bonusWallets = Array.isArray(result.bonusWallets) ? result.bonusWallets : [];
  const currency = String(wallets[0]?.currency ?? bonusWallets[0]?.currency ?? 'CNY');
  if (!/^[A-Z]{3}$/.test(currency)) return { amount: null, error: 'balance-unavailable' };
  const sum = (list) => list.reduce((total, wallet) => {
    const value = Number(wallet?.balance);
    if (!Number.isFinite(value) || String(wallet?.currency ?? currency) !== currency) return total;
    return total + value;
  }, 0);
  const amount = Math.round((sum(wallets) + sum(bonusWallets)) * 100) / 100;
  if (!Number.isFinite(amount) || Math.abs(amount) > BALANCE_AMOUNT_LIMIT) return { amount: null, error: 'balance-unavailable' };
  return { amount, currency, error: null };
}

function latestLine(raw) {
  const lines = String(raw ?? '').replace(/\r/g, '\n').split('\n').map((line) => line.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const line = lines.length ? lines[lines.length - 1] : '';
  return line.length > 520 ? line.slice(0, 520) : line;
}

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJson(req, limit = 32 * 1024) {
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('request body too large');
    parts.push(chunk);
  }
  if (!parts.length) return {};
  const parsed = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('JSON object required');
  return parsed;
}

function readPost(res, status, value, extra = {}) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(body);
}

function electronCandidates() {
  if (process.platform === 'win32') {
    const list = [];
    if (process.env.DSH_STATUS_FLOAT_ELECTRON) list.push(process.env.DSH_STATUS_FLOAT_ELECTRON);
    list.push(path.join(os.homedir(), '.dsh', 'electron', 'electron.exe'));
    return list;
  }
  const list = [];
  if (process.env.DSH_STATUS_FLOAT_ELECTRON) list.push(process.env.DSH_STATUS_FLOAT_ELECTRON);
  list.push(path.join(os.homedir(), '.dsh', 'electron', process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron'));
  return list;
}

const ACTIVATE_SCRIPT = String.raw`
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class DsfNative {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
'@
$target = $args[0]
$candidates = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.MainWindowHandle -ne [IntPtr]::Zero -and (
    $_.ProcessName -eq $target -or $_.ProcessName -match 'DeepSeek|dsh-desktop|electron' -or $_.MainWindowTitle -match 'DeepSeek Harness'
  )
} | Sort-Object StartTime)
if ($candidates.Count -eq 0) { exit 3 }
$p = $candidates[0]
$h = $p.MainWindowHandle
if ([DsfNative]::IsIconic($h)) { [void][DsfNative]::ShowWindowAsync($h, 9) }
elseif (-not [DsfNative]::IsWindowVisible($h)) { [void][DsfNative]::ShowWindowAsync($h, 5) }
[DsfNative]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[DsfNative]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
$dummy = [uint32]0
$fgThread = [DsfNative]::GetWindowThreadProcessId([IntPtr]::Zero, [ref]$dummy)
$myThread = [DsfNative]::GetCurrentThreadId()
[void][DsfNative]::AttachThreadInput($myThread, $fgThread, $true)
[void][DsfNative]::BringWindowToTop($h)
$ok = [DsfNative]::SetForegroundWindow($h)
[void][DsfNative]::AttachThreadInput($myThread, $fgThread, $false)
if ($ok) { exit 0 } else { exit 4 }
`;

export function apply(ctx, rawConfig = {}) {
  const configDefaults = normalizeSettings(rawConfig);
  const dataDir = path.join(os.homedir(), '.dsh', 'dsh-status-float');
  const statePath = path.join(dataDir, 'state.json');
  const logPath = path.join(dataDir, 'helper.log');
  const electronUserData = path.join(dataDir, 'electron-user-data');
  fs.mkdirSync(dataDir, { recursive: true });

  let persisted = {};
  try {
    persisted = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch {
    persisted = {};
  }
  let settings = normalizeSettings(persisted.settings, configDefaults);
  let revision = 1;
  // The active session is transient navigation state, not persisted user data.
  let activeSession = '';
  let balance = { amount: null, spent: null, currency: 'CNY', error: null, updatedAt: 0 };
  let dirty = false;
  let saveTimer = null;
  let disposing = false;
  let helper = null;
  let helperRestartTimer = null;
  let electronPath = null;
  let controlPort = 0;
  let accountPollTimer = null;
  let accountLoading = false;
  const sessions = new Map();
  const token = crypto.randomBytes(24).toString('hex');

  const log = (level, message) => {
    try {
      ctx.logger?.[level]?.(`[dsh-status-float] ${message}`);
    } catch {
      // Logging must never disturb the floating window.
    }
  };

  function persistNow() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!dirty) return;
    dirty = false;
    try {
      const tmp = `${statePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, settings }, null, 2), 'utf8');
      try {
        fs.renameSync(tmp, statePath);
      } catch {
        fs.copyFileSync(tmp, statePath);
        fs.unlinkSync(tmp);
      }
    } catch (error) {
      log('warn', `state persist failed: ${String(error?.message ?? error)}`);
    }
  }

  function touch() {
    revision += 1;
    dirty = true;
    if (!saveTimer) saveTimer = setTimeout(persistNow, 120);
  }

  function findState(agent, create = true) {
    const ids = [];
    if (typeof agent?.id === 'string' && agent.id) ids.push(agent.id);
    if (typeof agent?.session?.id === 'string' && agent.session.id) ids.push(agent.session.id);
    if (typeof agent?.sessionId === 'string' && agent.sessionId) ids.push(agent.sessionId);
    if (!ids.length) return undefined;
    let state;
    for (const id of ids) {
      state = sessions.get(id);
      if (state) break;
    }
    if (!state) {
      for (const candidate of sessions.values()) {
        if (ids.some((id) => candidate.aliases.has(id))) {
          state = candidate;
          break;
        }
      }
    }
    if (!state && !create) return undefined;
    if (!state) {
      state = {
        aliases: new Set(), status: 'idle', text: IDLE_TEXT, live: '', reasoning: '', completedAt: null, timer: null,
        tools: new Map(), toolOrder: 0, toolTextActive: false,
      };
    }
    for (const id of ids) {
      state.aliases.add(id);
      sessions.set(id, state);
    }
    return state;
  }

  function activeState() {
    if (!activeSession) return undefined;
    let state = sessions.get(activeSession);
    if (state) return state;
    for (const candidate of sessions.values()) {
      if (candidate.aliases.has(activeSession)) return candidate;
    }
    return undefined;
  }

  function snapshot() {
    const state = activeState();
    return {
      rev: revision,
      settings,
      active: activeSession,
      status: state?.status ?? 'idle',
      text: state?.text ?? IDLE_TEXT,
      balance: { ...balance },
      labelWidth: LABEL_WIDTH,
      updatedAt: Date.now(),
    };
  }

  function onStatus(payload) {
    const state = findState(payload?.agent, true);
    if (!state) return;
    if (payload.status === 'running') {
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      const changed = state.status !== 'working';
      state.status = 'working';
      state.completedAt = null;
      if (changed) {
        state.live = '';
        state.reasoning = '';
        state.tools.clear();
        state.toolTextActive = false;
        state.text = '正在思考…';
        touch();
      } else if (!state.text) {
        state.text = '正在思考…';
        touch();
      }
      return;
    }
    if (payload.status === 'idle' && state.status === 'working') {
      const wasToolText = state.toolTextActive;
      state.tools.clear();
      state.toolTextActive = false;
      state.live = '';
      state.reasoning = '';
      if (wasToolText || state.text === '正在思考…' || state.text === '正在分析请求') {
        state.text = '已完成分析';
      }
      state.status = 'completed';
      state.completedAt = Date.now();
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        state.timer = null;
        if (state.status === 'completed') {
          state.status = 'idle';
          state.completedAt = null;
          state.live = '';
          state.reasoning = '';
          state.tools.clear();
          state.toolTextActive = false;
          state.text = IDLE_TEXT;
          touch();
        }
      }, COMPLETED_MS);
      touch();
    }
  }

  function onStream(payload) {
    const state = findState(payload?.agent, true);
    if (!state) return;
    const frame = payload?.frame ?? {};
    const type = frame.type ?? frame.kind;
    if (type === 'start') {
      state.live = '';
      state.reasoning = '';
      state.toolTextActive = false;
      if (state.text !== '正在思考…') {
        state.text = '正在思考…';
        touch();
      }
      return;
    }
    if (type === 'chunk' || type === 'delta') {
      const delta = frame.delta ?? frame.chunk ?? frame.data ?? frame;
      const kind = delta?.type ?? delta?.kind;
      if (kind === 'reasoning-start' || (kind === 'block-start' && delta.blockType === 'reasoning')) {
        state.reasoning = '';
        state.toolTextActive = false;
        if (state.text !== '正在分析请求') {
          state.text = '正在分析请求';
          touch();
        }
        return;
      }
      if (kind === 'reasoning-delta') {
        const piece = delta.text ?? delta.delta ?? delta.content ?? delta.value ?? '';
        if (typeof piece !== 'string' || !piece) return;
        state.reasoning = (state.reasoning + piece).slice(-24_000);
        const line = latestLine(state.reasoning);
        const next = line ? `${ACTIVITY_LABELS.thinking} · ${line}` : ACTIVITY_LABELS.thinking;
        state.toolTextActive = false;
        if (next !== state.text) {
          state.text = next;
          touch();
        }
        return;
      }
      if (kind === 'text-delta') {
        const piece = delta.text ?? delta.delta ?? delta.content ?? delta.value ?? '';
        if (typeof piece !== 'string' || !piece) return;
        state.live = (state.live + piece).slice(-12_000);
        const line = latestLine(state.live);
        state.toolTextActive = false;
        if (line && line !== state.text) {
          state.text = line;
          touch();
        }
      }
      return;
    }
    if (type === 'end') {
      const finalText = latestLine(frame.text ?? frame.content ?? state.live);
      if (finalText && !state.toolTextActive) state.text = finalText;
      state.live = '';
      state.reasoning = '';
      touch();
    }
  }

  function ensureWorking(state) {
    if (state.status === 'working') return;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    state.status = 'working';
    state.completedAt = null;
    state.live = '';
    state.reasoning = '';
  }

  function refreshToolText(state) {
    let latest = null;
    for (const tool of state.tools.values()) {
      if (!latest || tool.order > latest.order) latest = tool;
    }
    state.toolTextActive = Boolean(latest);
    const next = latest ? latest.phrase : '正在思考…';
    if (state.text !== next) {
      state.text = next;
      touch();
    }
  }

  function addRunningTool(state, callId, name, args) {
    if (!callId || !name) return;
    // A PTC `cua_run_code` call emits one nested `tool/ptc-dispatch-start`
    // event per CUA API method (`getApp`, `listWindows`, `screenshot`, ...).
    // Those are transport operations inside the parent tool, not user-facing
    // steps. Keep the parent's stable description instead of flickering
    // between raw method names such as "cua".
    if (name === 'cua' && args && typeof args === 'object' && typeof args.method === 'string') return;
    state.live = '';
    state.reasoning = '';
    state.tools.set(String(callId), {
      name: String(name), phrase: toolPhrase(String(name), args), order: ++state.toolOrder,
    });
    ensureWorking(state);
    refreshToolText(state);
  }

  function removeRunningTool(state, callId) {
    if (!callId) return;
    if (state.tools.delete(String(callId))) refreshToolText(state);
  }

  // `session/event` carries the durable, structured progress of every
  // conversation: tool/call names and raw arguments, tool/result, and
  // nested PTC dispatches. It is session-scoped, so global:true is needed.
  function onSessionEvent(session, event) {
    const sessionId = typeof session?.id === 'string' ? session.id : '';
    if (!sessionId || !event || typeof event.type !== 'string') return;
    const state = findState({ id: sessionId }, true);
    const data = event.data ?? {};
    if (event.type === 'tool/call') {
      addRunningTool(state, data.callId, data.name, data.arguments);
      return;
    }
    if (event.type === 'tool/result') {
      removeRunningTool(state, data.message?.source?.callId);
      return;
    }
    if (event.type === 'tool/ptc-dispatch-start') {
      addRunningTool(state, data.subCallId, data.name, data.arguments);
      return;
    }
    if (event.type === 'tool/ptc-dispatch') {
      removeRunningTool(state, data.subCallId);
    }
  }

  function activateDsh() {
    const target = path.basename(process.execPath, path.extname(process.execPath));
    execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ACTIVATE_SCRIPT, target], {
      windowsHide: true,
      timeout: 8_000,
    }, (error, stdout, stderr) => {
      if (error) log('warn', `activate DSH failed: ${String(error.message)} ${String(stderr ?? '').trim()}`);
      else log('info', 'DSH window activated');
    });
  }

  function setAccountBalance(next) {
    if (disposing) return;
    const currencyChanged = Boolean(next.currency) && next.currency !== balance.currency;
    if (next.amount !== balance.amount || next.error !== balance.error || currencyChanged) {
      balance = {
        ...balance,
        amount: next.amount,
        currency: next.currency ?? balance.currency,
        spent: currencyChanged ? null : balance.spent,
        error: next.error,
        updatedAt: Date.now(),
      };
      touch();
    }
  }

  async function refreshAccountBalance() {
    if (disposing || accountLoading) return;
    accountLoading = true;
    try {
      const account = typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : undefined;
      if (!account || typeof account.getBalance !== 'function' || typeof account.getState !== 'function') {
        setAccountBalance({ amount: null, error: 'account-unavailable' });
        return;
      }
      const state = await account.getState();
      if (state?.status !== 'credential-stored') {
        setAccountBalance({ amount: null, error: 'signed-out' });
        return;
      }
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ACCOUNT_TIMEOUT_MS);
      });
      try {
        const result = await Promise.race([
          account.getBalance({
            version: VERSION,
            locale: 'zh-CN',
            timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
          }),
          timeout,
        ]);
        setAccountBalance(summarizeAccountBalance(result));
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      setAccountBalance({ amount: null, error: normalizeDetail(error?.message ?? error ?? 'failed') });
    } finally {
      accountLoading = false;
    }
  }

  function stopHelper() {
    if (helper) {
      const child = helper;
      helper = null;
      try {
        child.kill();
      } catch {
        // Already gone.
      }
    }
  }

  function scheduleHelperRestart() {
    if (disposing || helperRestartTimer) return;
    helperRestartTimer = setTimeout(() => {
      helperRestartTimer = null;
      startHelper();
    }, 2_000);
  }

  function startHelper() {
    if (disposing || helper || !controlPort) return;
    if (!electronPath) electronPath = electronCandidates().find((candidate) => {
      try {
        return fs.statSync(candidate).isFile();
      } catch {
        return false;
      }
    });
    if (!electronPath) {
      log('warn', 'Electron runtime not found; set DSH_STATUS_FLOAT_ELECTRON to electron.exe');
      return;
    }
    const helperMain = path.join(HERE, 'helper', 'main.cjs');
    let logFd;
    try {
      logFd = fs.openSync(logPath, 'a');
    } catch {
      logFd = 'ignore';
    }
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      const child = spawn(electronPath, [helperMain, String(controlPort), token, electronUserData], {
        cwd: dataDir,
        env,
        stdio: ['ignore', logFd, logFd],
        windowsHide: false,
      });
      helper = child;
      child.once('error', (error) => log('warn', `helper spawn failed: ${String(error.message)}`));
      child.once('exit', (code, signal) => {
        if (helper === child) helper = null;
        if (logFd !== 'ignore') {
          try { fs.closeSync(logFd); } catch { /* noop */ }
        }
        if (!disposing) {
          log('warn', `helper exited (code=${String(code)}, signal=${String(signal)}); restarting`);
          scheduleHelperRestart();
        }
      });
    } catch (error) {
      if (logFd !== 'ignore') {
        try { fs.closeSync(logFd); } catch { /* noop */ }
      }
      log('warn', `helper launch failed: ${String(error?.message ?? error)}`);
      scheduleHelperRestart();
    }
  }

  const controlServer = http.createServer(async (req, res) => {
    try {
      if (req.headers['x-dsf-token'] !== token) {
        sendJson(res, 403, { ok: false, error: 'forbidden' });
        return;
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/state') {
        sendJson(res, 200, snapshot());
        return;
      }
      if (req.method === 'POST' && url.pathname === '/geometry') {
        const body = await readJson(req, 8 * 1024);
        const x = Math.round(finiteNumber(body.x, NaN));
        const y = Math.round(finiteNumber(body.y, NaN));
        if (Number.isFinite(x) && Number.isFinite(y)) {
          if (settings.x !== x || settings.y !== y) {
            settings.x = x;
            settings.y = y;
            touch();
          }
        }
        sendJson(res, 200, { ok: true, rev: revision });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/activate') {
        if (process.platform === 'win32') activateDsh();
        sendJson(res, 200, { ok: true });
        return;
      }
      sendJson(res, 404, { ok: false, error: 'not found' });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message ?? error) });
    }
  });

  function handleClientScript(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }
    try {
      const body = fs.readFileSync(path.join(HERE, 'client.js'));
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') res.end();
      else res.end(body);
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(error?.message ?? error));
    }
  }

  async function handleClientApi(req, res) {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === `${API_PREFIX}/settings`) {
        sendJson(res, 200, { settings, labelWidth: LABEL_WIDTH, active: activeSession });
        return;
      }
      if (req.method === 'POST' && url.pathname === `${API_PREFIX}/active`) {
        const body = await readJson(req, 8 * 1024);
        const id = typeof body.sessionId === 'string' ? body.sessionId.trim().slice(0, 256) : '';
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'sessionId required' });
          return;
        }
        if (id !== activeSession) {
          activeSession = id;
          touch();
        }
        sendJson(res, 200, { ok: true, active: activeSession });
        return;
      }
      if (req.method === 'POST' && url.pathname === `${API_PREFIX}/usage`) {
        // Today's spend comes from an optional same-origin DSH usage adapter.
        // Wallet balance itself is read by the Host through ctx.deepseekAccount;
        // the browser never supplies or overrides the account balance.
        const next = normalizeUsage(await readJson(req, 8 * 1024), balance);
        if (next.spent !== balance.spent || next.currency !== balance.currency) {
          balance = { ...balance, spent: next.spent, currency: next.currency, updatedAt: Date.now() };
          touch();
        }
        sendJson(res, 200, { ok: true, balance: { ...balance } });
        return;
      }
      if (req.method === 'POST' && url.pathname === `${API_PREFIX}/settings`) {
        const body = await readJson(req, 16 * 1024);
        const next = normalizeSettings(body, settings);
        if (body.resetPosition === true) {
          next.x = null;
          next.y = null;
        } else {
          next.x = settings.x;
          next.y = settings.y;
        }
        settings = next;
        touch();
        sendJson(res, 200, { ok: true, settings, labelWidth: LABEL_WIDTH });
        return;
      }
      if (req.method === 'POST' && url.pathname === `${API_PREFIX}/reset`) {
        settings = { ...configDefaults, x: settings.x, y: settings.y };
        touch();
        sendJson(res, 200, { ok: true, settings, labelWidth: LABEL_WIDTH });
        return;
      }
      sendJson(res, 404, { ok: false, error: 'not found' });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message ?? error) });
    }
  }

  const disposers = [];
  try {
    disposers.push(ctx.webServer.register({ kind: 'exact', path: CLIENT_ROUTE, auth: 'anonymous', handler: handleClientScript }));
    disposers.push(ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, auth: 'anonymous', handler: handleClientApi }));
  } catch (error) {
    log('error', `route registration failed: ${String(error?.message ?? error)}`);
  }

  // Agent events are scope-filtered. `global: true` is required for one plugin
  // instance to observe every conversation, not only a single agent scope.
  ctx.on('agent/status', onStatus, { global: true });
  ctx.on('agent/assistant-stream', onStream, { global: true });
  ctx.on('session/event', onSessionEvent, { global: true });

  controlServer.on('error', (error) => log('error', `control server error: ${String(error?.message ?? error)}`));
  controlServer.listen(0, '127.0.0.1', () => {
    controlPort = controlServer.address()?.port ?? 0;
    startHelper();
  });
  refreshAccountBalance();
  accountPollTimer = setInterval(() => { refreshAccountBalance(); }, ACCOUNT_POLL_MS);

  const disposePlugin = () => {
    disposing = true;
    if (helperRestartTimer) clearTimeout(helperRestartTimer);
    if (saveTimer) clearTimeout(saveTimer);
    if (accountPollTimer) clearInterval(accountPollTimer);
    for (const state of new Set(sessions.values())) {
      if (state.timer) clearTimeout(state.timer);
    }
    persistNow();
    stopHelper();
    try { controlServer.close(); } catch { /* noop */ }
    for (const dispose of disposers.reverse()) {
      try { dispose?.(); } catch { /* noop */ }
    }
  };
  // Cordis owns effects: the returned cleanup runs when the plugin is unloaded
  // or the host shuts down. This also releases the helper's single-instance lock.
  ctx.effect(() => disposePlugin);
}
