const { app, BrowserWindow, ipcMain, globalShortcut, dialog, shell, Menu, safeStorage, crashReporter, session } = require('electron');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { createLogger, readTail } = require('../server/logger.cjs');

app.disableHardwareAcceleration();
// 部分 Windows 环境下 GPU 沙箱初始化失败（exit_code=5）会导致 Chromium 反复重启 GPU 进程后直接退出；
// 关闭 GPU 沙箱改用软件渲染，保证桌面快捷方式直接启动时不崩溃
app.commandLine.appendSwitch('disable-gpu-sandbox');
// 资源占用优化：关闭用不到的后台特性；限制 V8 堆上限与新生代大小，降低常驻内存
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,Translate,MediaRouter,OptimizationHints,InterestFeedContentSuggestions');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=512 --max-semi-space-size=4');

const PORT = process.env.MX_PORT || 17890;
const BASE_URL = `http://127.0.0.1:${PORT}`;
let mainWindow = null;
let localServer = null;
let rendererDialogOpen = false;
let fatalHandled = false;

// 软件更名后仍沿用原数据目录，避免历史配置、已加密密钥、知识库与聊天记录丢失
const USERDATA_DIR_NAME = 'tianqi-agent-studio';
try {
  app.setPath('userData', path.join(app.getPath('appData'), USERDATA_DIR_NAME));
} catch {
  const fallbackBase = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  app.setPath('userData', path.join(fallbackBase, USERDATA_DIR_NAME));
}

function getDataDir() {
  return app.isPackaged ? app.getPath('userData') : path.join(__dirname, '..', 'data');
}

// ---- 主进程日志：<数据目录>/logs/main.log（服务输出、界面崩溃、启动信息都会汇总在这里） ----
const LOG_DIR = process.env.MX_LOG_DIR || path.join(getDataDir(), 'logs');
const mainLogger = createLogger({ dir: LOG_DIR, file: 'main.log', tag: 'main' });
const uiLogger = mainLogger.child('ui');
const SESSION_FILE = path.join(LOG_DIR, '.last-session.json');

// 主进程 console 的告警/错误同时写入日志文件
for (const level of ['warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    original(...args);
    // 内置 Node 加载 node:sqlite 的 ExperimentalWarning 属于预期提示，降级为 WARN 避免干扰故障判断
    const text = args.map((a) => (typeof a === 'string' ? a : String(a ?? ''))).join(' ');
    const target = level === 'error' && /ExperimentalWarning|--trace-warnings/.test(text) ? 'warn' : level;
    mainLogger[target](...args);
  };
}

function writeSession(patch) {
  try {
    let cur = {};
    try { cur = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) || {}; } catch { cur = {}; }
    fs.writeFileSync(SESSION_FILE, JSON.stringify({ ...cur, ...patch }, null, 2), 'utf8');
  } catch { /* 忽略会话标记写入失败 */ }
}

// 检查上次运行是否正常退出（用于判断是否发生过崩溃 / 被强制结束）
try {
  const previous = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
  if (previous && previous.clean === false) {
    mainLogger.warn(`检测到上次运行未正常退出：startedAt=${previous.startedAt || '未知'} fatal=${previous.fatal || '无（可能被强制结束或断电）'}`);
    mainLogger.warn('请查看本文件及 server.log 中上次退出前的最后一条 ERROR 记录');
  }
} catch { /* 首次运行没有会话标记 */ }
writeSession({ startedAt: new Date().toISOString(), clean: false, fatal: '' });

mainLogger.info(`===== PolyCanto启动 ===== version=${app.getVersion()} electron=${process.versions.electron} chrome=${process.versions.chrome} node=${process.versions.node}`);
mainLogger.info(`platform=${process.platform}/${process.arch} packaged=${app.isPackaged} port=${PORT} pid=${process.pid}`);
mainLogger.info(`exe=${process.execPath}`);
mainLogger.info(`dataDir=${getDataDir()} logDir=${LOG_DIR}`);
mainLogger.info(`argv=${JSON.stringify(process.argv.slice(1))}`);

// 本地收集原生崩溃转储（不联网上传），便于事后定位
try {
  crashReporter.start({
    productName: 'PolyCanto',
    companyName: '梦晰',
    submitURL: '',
    uploadToServer: false,
    compress: true,
    extra: { appVersion: app.getVersion() },
  });
  mainLogger.info(`crashReporter started, crashDumps=${app.getPath('crashDumps')}`);
} catch (e) {
  mainLogger.warn('crashReporter start failed:', e);
}

function killServer() {
  if (localServer) {
    try {
      localServer.httpServer?.close();
      localServer.httpServer?.closeAllConnections?.();
    } catch { /* ignore */ }
  }
  localServer = null;
}

function reportFatal(kind, err) {
  if (fatalHandled) return;
  fatalHandled = true;
  try { mainLogger.error(`${kind}:`, err); } catch { /* ignore */ }
  writeSession({ clean: false, fatal: `${kind}: ${err?.message || err}`, endedAt: new Date().toISOString() });
  killServer();
  try {
    const opts = {
      type: 'error',
      title: 'PolyCanto - 程序错误',
      message: `PolyCanto遇到未处理的错误（${kind}），已写入日志。`,
      detail: `${err?.stack || err || kind}\n\n日志文件：${mainLogger.file}`,
      buttons: ['打开日志目录', '退出程序'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    };
    const choice = mainWindow && !mainWindow.isDestroyed() ? dialog.showMessageBoxSync(mainWindow, opts) : dialog.showMessageBoxSync(opts);
    if (choice === 0) shell.openPath(LOG_DIR);
  } catch { /* 对话框失败时仍退出 */ }
  app.exit(1);
}

process.on('uncaughtException', (err) => reportFatal('uncaughtException', err));
process.on('unhandledRejection', (reason) => {
  mainLogger.error('unhandledRejection:', reason instanceof Error ? reason : String(reason));
});

if (!app.requestSingleInstanceLock()) {
  mainLogger.warn('检测到已有PolyCanto实例在运行，本次启动直接退出');
  app.quit();
  process.exit(0);
}

app.on('second-instance', (_e, argv) => {
  mainLogger.info(`second-instance invoked, focusing existing window, argv=${JSON.stringify(argv.slice(1))}`);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

function waitForServer(timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const srv = localServer && localServer.httpServer;
    if (!srv) return reject(new Error('Local server instance missing'));
    if (srv.listening) return resolve();
    const timer = setTimeout(() => reject(new Error('Local server did not start in time')), timeoutMs);
    srv.once('listening', () => { clearTimeout(timer); resolve(); });
    srv.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

// 主密钥（32 字节 hex）：加密 API Key 的根密钥。落盘时优先用系统安全存储（Windows DPAPI）包裹
function loadMasterKey() {
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  const keyFile = path.join(dataDir, '.master.key');
  let keyHex = '';
  if (fs.existsSync(keyFile)) {
    try {
      const raw = fs.readFileSync(keyFile, 'utf8').trim();
      if (raw.startsWith('dpapi:')) {
        keyHex = safeStorage.decryptString(Buffer.from(raw.slice(6), 'base64'));
      } else {
        keyHex = raw;
      }
    } catch (e) {
      console.error('[secret] failed to read master key:', e.message);
    }
  }
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) keyHex = crypto.randomBytes(32).toString('hex');
  try {
    if (safeStorage.isEncryptionAvailable()) {
      fs.writeFileSync(keyFile, 'dpapi:' + safeStorage.encryptString(keyHex).toString('base64'), { mode: 0o600 });
    } else {
      fs.writeFileSync(keyFile, keyHex, { mode: 0o600 });
    }
    try { fs.chmodSync(keyFile, 0o600); } catch { /* Windows 忽略 */ }
  } catch (e) {
    console.error('[secret] failed to persist master key:', e.message);
  }
  return keyHex;
}

function startServer() {
  const serverEntry = path.join(__dirname, '..', 'server', 'index.cjs');
  const dataDir = getDataDir();
  mainLogger.info(`starting local server in-process: entry=${serverEntry} electron=${process.versions.electron} node=${process.versions.node}`);
  // 服务与主进程共用同一进程，无需额外分发 Node 运行时或派生独立进程；
  // Electron 35 内置 Node 22.14 已直接支持 node:sqlite，环境变量在加载服务模块前注入
  process.env.MX_PORT = String(PORT);
  process.env.MX_DATA_DIR = dataDir;
  process.env.MX_LOG_DIR = LOG_DIR;
  process.env.MX_MASTER_KEY = loadMasterKey();
  try {
    localServer = require(serverEntry);
  } catch (e) {
    mainLogger.error('local server failed to load:', e);
    throw e;
  }
  localServer.httpServer?.on('error', (err) => mainLogger.error('local server http error:', err));
  return localServer;
}

// Electron 快捷键使用字面符号（如 ","），兼容历史设置中保存的键名别名
const ACCEL_ALIASES = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quotes: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`', Minus: '-', Equal: '=' };
function normalizeAccelerator(acc) {
  if (typeof acc !== 'string' || !acc) return acc;
  return acc.split('+').map((part) => ACCEL_ALIASES[part] ?? part).join('+');
}

function registerShortcuts(map) {
  globalShortcut.unregisterAll();
  const results = {};
  for (const [action, accelerator] of Object.entries(map || {})) {
    if (!accelerator) continue;
    try {
      const accel = normalizeAccelerator(accelerator);
      const ok = globalShortcut.register(accel, () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
          mainWindow.webContents.send('shortcut:trigger', action);
        }
      });
      results[action] = ok;
    } catch (e) {
      results[action] = false;
      mainLogger.warn(`shortcut register failed action=${action} accelerator=${accelerator}:`, e);
    }
  }
  return results;
}

// ---- 全局崩溃 / 异常事件记录 ----
app.on('child-process-gone', (_e, details) => {
  mainLogger.error(`child-process-gone type=${details.type} reason=${details.reason} exitCode=${details.exitCode} name=${details.name || ''} serviceName=${details.serviceName || ''}`);
});
app.on('render-process-gone', (_e, webContents, details) => {
  mainLogger.error(`app render-process-gone reason=${details.reason} exitCode=${details.exitCode}`);
});
app.on('web-contents-created', (_e, contents) => {
  contents.on('did-fail-load', (_ev, code, description, validatedURL, isMainFrame) => {
    mainLogger.error(`did-fail-load code=${code} desc=${description} url=${validatedURL} mainFrame=${isMainFrame}`);
  });
  contents.on('preload-error', (_ev, preloadPath, error) => {
    mainLogger.error(`preload-error path=${preloadPath}:`, error);
  });
  contents.on('unresponsive', () => mainLogger.error('webContents unresponsive（界面无响应）'));
  contents.on('responsive', () => mainLogger.info('webContents responsive again'));
  contents.on('render-process-gone', (_ev, details) => {
    mainLogger.error(`webContents render-process-gone reason=${details.reason} exitCode=${details.exitCode}`);
  });
  // Electron 35+ 传入单个 console message 事件对象（level 为 'info'/'warning'/'error' 字符串），兼容旧参数
  contents.on('console-message', (event, legacyLevel, legacyMessage, legacyLine, legacySource) => {
    const level = event?.level ?? legacyLevel;
    const message = event?.message ?? legacyMessage;
    const line = event?.lineNumber ?? legacyLine;
    const sourceId = event?.sourceId ?? legacySource;
    if (!message) return;
    const isError = level === 'error' || level >= 3;
    const isWarn = level === 'warning' || level === 2;
    if (isError) mainLogger.error(`[console] ${message} (${sourceId || '?'}:${line || 0})`);
    else if (isWarn) mainLogger.warn(`[console] ${message} (${sourceId || '?'}:${line || 0})`);
  });
});

async function handleRendererGone(details) {
  mainLogger.error(`界面渲染进程退出：reason=${details.reason} exitCode=${details.exitCode}`);
  if (app.isQuitting || fatalHandled || details.reason === 'clean-exit' || rendererDialogOpen) return;
  rendererDialogOpen = true;
  mainLogger.error(`main.log 末尾：\n${readTail(mainLogger.file, 3000) || '(无)'}`);
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'PolyCanto - 界面进程崩溃',
      message: '界面进程意外退出，已记录日志。',
      detail: `原因：${details.reason}，退出码：${details.exitCode}\n日志目录：${LOG_DIR}`,
      buttons: ['重新加载界面', '打开日志目录', '退出程序'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (response === 0) {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
    } else if (response === 1) {
      await shell.openPath(LOG_DIR);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
    } else {
      app.quit();
    }
  } catch (e) {
    mainLogger.error('renderer crash dialog error:', e);
  } finally {
    rendererDialogOpen = false;
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    title: 'PolyCanto Agent Studio',
    icon: path.join(__dirname, '..', 'public', 'icon.ico'),
    backgroundColor: '#f6f7fb',
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => { handleRendererGone(details); });
  mainWindow.webContents.on('did-finish-load', () => mainLogger.info('main window finished loading'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainLogger.info('main window closed');
    mainWindow = null;
  });
  mainWindow.loadURL(BASE_URL).catch((e) => mainLogger.error('main window load failed:', e));
  Menu.setApplicationMenu(null);
  // 全局快捷键由渲染进程根据设置调用 desktop:register-shortcuts 注册
}

// ---- 日志与诊断 IPC ----
ipcMain.handle('desktop:log-client', (_e, payload) => {
  const p = payload || {};
  const level = p.level === 'info' ? 'info' : p.level === 'warn' ? 'warn' : 'error';
  const parts = [`${String(p.kind || 'client').slice(0, 60)}: ${String(p.message || '').slice(0, 2000)}`];
  if (p.source) parts.push(`source: ${String(p.source).slice(0, 600)}`);
  if (p.stack) parts.push(`stack: ${String(p.stack).slice(0, 8000)}`);
  if (p.componentStack) parts.push(`componentStack: ${String(p.componentStack).slice(0, 5000)}`);
  uiLogger[level](parts.join('\n'));
  return { ok: true };
});

ipcMain.handle('desktop:open-logs', async () => {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const err = await shell.openPath(LOG_DIR);
    return { ok: !err, path: LOG_DIR, error: err || '' };
  } catch (e) {
    mainLogger.error('open logs dir failed:', e);
    return { ok: false, path: LOG_DIR, error: e.message };
  }
});

ipcMain.handle('desktop:get-log-info', () => {
  let files = [];
  try {
    files = fs.readdirSync(LOG_DIR)
      .filter((f) => f.endsWith('.log'))
      .map((name) => {
        try {
          const st = fs.statSync(path.join(LOG_DIR, name));
          return { name, size: st.size, updatedAt: st.mtime.toISOString() };
        } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch { /* 目录尚未生成 */ }
  let crashDumps = [];
  try {
    const cd = app.getPath('crashDumps');
    if (fs.existsSync(cd)) {
      crashDumps = fs.readdirSync(cd).filter((f) => /\.dmp$/i.test(f)).map((f) => {
        try {
          const st = fs.statSync(path.join(cd, f));
          return { name: f, size: st.size, updatedAt: st.mtime.toISOString() };
        } catch { return null; }
      }).filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 10);
    }
  } catch { /* ignore */ }
  return { dir: LOG_DIR, mainFile: mainLogger.file, serverFile: path.join(LOG_DIR, 'server.log'), files, crashDumps };
});

ipcMain.handle('desktop:export-logs', async () => {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
    const outFile = path.join(LOG_DIR, `PolyCanto诊断日志-${stamp}.log`);
    const info = (() => {
      const list = [];
      try { list.push(`应用版本: ${app.getVersion()}  Electron ${process.versions.electron}  Chrome ${process.versions.chrome}  Node ${process.versions.node}`); } catch { }
      list.push(`系统: ${process.platform} ${process.arch}  运行模式: ${app.isPackaged ? '打包版' : '开发版'}`);
      list.push(`数据目录: ${getDataDir()}`);
      list.push(`日志目录: ${LOG_DIR}`);
      try { list.push(`崩溃转储目录: ${app.getPath('crashDumps')}`); } catch { }
      return list.join('\n');
    })();
    const session = (() => {
      try { return fs.readFileSync(SESSION_FILE, 'utf8'); } catch { return '(无)'; }
    })();
    const sections = [
      '==================== PolyCanto 诊断日志 ====================',
      `导出时间: ${now.toLocaleString('zh-CN')}`,
      info,
      `会话标记: ${session.replace(/\s+/g, ' ')}`,
      '',
      '==================== main.log（最近 512KB） ====================',
      readTail(path.join(LOG_DIR, 'main.log'), 512 * 1024) || '(暂无记录)',
      '',
      '==================== server.log（最近 512KB） ====================',
      readTail(path.join(LOG_DIR, 'server.log'), 512 * 1024) || '(暂无记录)',
      '',
    ];
    fs.writeFileSync(outFile, sections.join('\n'), 'utf8');
    mainLogger.info(`diagnostic log exported: ${outFile}`);
    if (!process.env.MX_NO_REVEAL) shell.showItemInFolder(outFile);
    return { ok: true, path: outFile };
  } catch (e) {
    mainLogger.error('export logs failed:', e);
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('desktop:get-startup', () => {
  const s = app.getLoginItemSettings();
  return { openAtLogin: s.openAtLogin };
});

ipcMain.handle('desktop:set-startup', (_e, enabled) => {
  app.setLoginItemSettings({ openAtLogin: !!enabled, path: app.getPath('exe'), args: [] });
  return app.getLoginItemSettings().openAtLogin;
});

ipcMain.handle('desktop:register-shortcuts', (_e, map) => registerShortcuts(map));

ipcMain.handle('desktop:open-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Documents & Archives', extensions: ['md', 'txt', 'pdf', 'docx', 'csv', 'json', 'zip', 'yaml', 'yml'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return result.canceled ? [] : result.filePaths;
});

ipcMain.handle('desktop:open-external', (_e, url) => {
  if (/^https?:\/\//i.test(url)) {
    uiLogger.info(`open-external ${url}`);
    return shell.openExternal(url);
  }
  return false;
});

ipcMain.handle('desktop:window-action', (_e, action) => {
  if (!mainWindow) return;
  if (action === 'minimize') mainWindow.minimize();
  else if (action === 'maximize') mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
  else if (action === 'close') mainWindow.close();
});

ipcMain.handle('desktop:is-maximized', () => !!mainWindow && mainWindow.isMaximized());

app.whenReady().then(async () => {
  mainLogger.info('app ready');
  try {
    // 不使用拼写检查，避免加载系统词典常驻内存
    try { session.defaultSession.setSpellCheckerEnabled(false); } catch { /* ignore */ }
    startServer();
    await waitForServer();
    mainLogger.info('local server is ready');
    await createWindow();
    mainLogger.info('main window created');
  } catch (e) {
    mainLogger.error('startup failed:', e);
    writeSession({ clean: false, fatal: `startup failed: ${e?.message || e}`, endedAt: new Date().toISOString() });
    dialog.showErrorBox('PolyCanto启动失败', `本地服务未能启动：${e?.message || e}\n\n日志目录：${LOG_DIR}`);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  mainLogger.info('all windows closed');
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  mainLogger.info('before-quit: shutting down');
  globalShortcut.unregisterAll();
  killServer();
  writeSession({ clean: true, endedAt: new Date().toISOString() });
});

app.on('will-quit', () => {
  killServer();
});
