/*
 * Capture deterministic, privacy-safe demo frames with the real helper UI.
 *
 *   <dsh>\electron.exe scripts/capture-demo.cjs
 *
 * Every balance below is fictional demo data. No DSH account or conversation
 * is read; the production renderer is driven only through its normal IPC
 * channel. The generated raw frames are consumed by build-gallery.py.
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const helperDir = path.join(__dirname, '..', 'lib', 'helper');
const rawDir = path.join(__dirname, '..', 'assets', 'raw');
fs.mkdirSync(rawDir, { recursive: true });

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-color-profile', 'srgb');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  ipcMain.on('drag-begin', () => {});
  ipcMain.on('drag-move', () => {});
  ipcMain.on('drag-end', () => {});
  ipcMain.on('activate', () => {});

  const win = new BrowserWindow({
    width: 450,
    height: 40,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    useContentSize: true,
    webPreferences: {
      preload: path.join(helperDir, 'preload.cjs'),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  await win.loadFile(path.join(helperDir, 'index.html'));
  await sleep(350);

  const shot = async (name, state, width = 450, height = 40) => {
    win.setContentSize(width, height);
    win.webContents.send('state', state);
    await sleep(320);
    const image = await win.webContents.capturePage();
    const png = image.toPNG();
    if (!png.length) throw new Error(`Empty capture: ${name}`);
    const target = path.join(rawDir, `${name}.png`);
    fs.writeFileSync(target, png);
    console.log(`captured ${name} ${width}x${height} (${png.length} bytes)`);
  };

  const settings = { opacity: 0.82, width: 450, height: 40, showLive: true, liveColor: '#ffffff' };
  const balance = { currency: 'CNY', amount: 128, spent: 12.5 };
  const state = (status, text, extra = {}) => ({
    status,
    text,
    balance,
    settings: { ...settings, ...(extra.settings || {}) },
  });

  await shot('idle', state('idle', '等待新的输入'));
  await shot('working-read', state('working', '正在读取文件 · README.md'));
  await shot('working-reason', state('working', '正在分析请求 · 设计浮窗样式'));
  await shot('working-command', state('working', '正在运行命令 · npm test'));
  await shot('working-code', state('working', '正在运行代码 · 更新状态机'));
  await shot('working-write', state('working', '正在写入文件 · client.js'));
  await shot('completed', state('completed', '本轮已完成'));
  await shot('idle-again', state('idle', '等待新的输入'));
  await shot('compact', state('working', '正在运行命令 · npm test', { settings: { showLive: false } }), 450, 24);
  await shot('custom-color', state('working', '正在分析请求 · 实时信息字色', { settings: { liveColor: '#ffd166' } }));
  await win.destroy();
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
