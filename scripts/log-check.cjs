// 日志与诊断功能 UI / 落盘回归：验证 main.log / server.log / 异常上报 / 导出诊断日志 / 正常退出标记
const fs = require('fs');
const path = require('path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const cdpPort = process.env.TQ_CDP_PORT || '9224';
  const dataDir = process.env.TQ_DATA_DIR;
  if (!dataDir) throw new Error('TQ_DATA_DIR required');
  const logDir = path.join(dataDir, 'logs');

  const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const page = list.find((x) => x.type === 'page');
  if (!page) throw new Error('no page target on ' + cdpPort);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  let consoleErrors = [];
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const myId = ++id; pending.set(myId, { resolve, reject });
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value || a.description || '').join(' '));
    }
  };
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (name) => {
    for (const fromSurface of [true, false]) {
      try {
        const s = await Promise.race([
          send('Page.captureScreenshot', { format: 'png', fromSurface }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
        ]);
        if (s?.data) { fs.writeFileSync(path.join(__dirname, '..', name), Buffer.from(s.data, 'base64')); return; }
      } catch { /* try next */ }
    }
    console.warn('[screenshot skipped]', name);
  };
  const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
  await wait(1200);

  // 1. 日志目录与文件已生成
  const info = await evalJs(`window.desktop.getLogInfo()`);
  assert(info && info.dir === logDir, `log dir matches: ${info?.dir} vs ${logDir}`);
  assert(info.files.some((f) => f.name === 'main.log'), 'main.log listed');
  assert(info.files.some((f) => f.name === 'server.log'), 'server.log listed');
  assert(info.crashDumps !== undefined, 'crash dumps dir reported');
  const mainLogPath = path.join(logDir, 'main.log');
  const serverLogPath = path.join(logDir, 'server.log');
  assert(fs.existsSync(mainLogPath) && fs.existsSync(serverLogPath), 'log files exist on disk');
  const mainStart = fs.readFileSync(mainLogPath, 'utf8');
  assert(mainStart.includes('PolyCanto启动') && mainStart.includes('app ready') && mainStart.includes('main window created'), 'startup lifecycle logged');
  assert(mainStart.includes('crashReporter started'), 'crashReporter logged');
  const serverStart = fs.readFileSync(serverLogPath, 'utf8');
  assert(serverStart.includes('PolyCanto API listening'), 'server startup logged');
  console.log('✓ main.log / server.log generated with startup & crashReporter info');

  // 2. 设置面板中的日志与诊断区块
  await evalJs(`document.querySelector('[data-action="settings"]').click()`);
  await wait(500);
  const settingsUi = await evalJs(`(() => {
    const modal = document.querySelector('.modal');
    if (!modal) return null;
    const text = modal.innerText;
    return {
      hasSection: text.includes('日志与诊断'),
      path: modal.querySelector('.log-path')?.innerText || '',
      buttons: [...modal.querySelectorAll('button')].map(b => b.innerText.trim()).filter(Boolean),
    };
  })()`);
  assert(settingsUi && settingsUi.hasSection, 'logs section visible in settings');
  assert(settingsUi.path === logDir, 'settings shows log dir path: ' + settingsUi.path);
  assert(settingsUi.buttons.some((b) => b.includes('打开日志目录')), 'open log dir button present');
  assert(settingsUi.buttons.some((b) => b.includes('导出诊断日志')), 'export diagnostic button present');
  await shot('preview-logs-settings.png');
  // 关闭设置
  await evalJs(`document.querySelector('.modal .icon-btn').click()`);
  await wait(300);
  console.log('✓ settings shows log directory, open & export buttons');

  // 3. 渲染进程异常上报：window.onerror / unhandledrejection / 手动 logClient
  await evalJs(`(() => {
    window.desktop.logClient({ level: 'error', kind: 'ui-test', message: 'probe error sk-probe-1234567890', stack: 'Error: probe\\n at test.js:1:1' });
    setTimeout(() => { throw new Error('renderer-boom-probe'); }, 0);
    Promise.reject(new Error('reject-probe'));
    return true;
  })()`);
  await wait(700);
  let mainNow = fs.readFileSync(mainLogPath, 'utf8');
  assert(mainNow.includes('[ERROR] [main:ui] ui-test: probe error'), 'manual client log written to main.log');
  assert(mainNow.includes('renderer-boom-probe'), 'window.onerror captured');
  assert(mainNow.includes('reject-probe'), 'unhandledrejection captured');
  assert(!mainNow.includes('sk-probe-1234567890') && mainNow.includes('sk-****'), 'secret redacted in main.log');
  console.log('✓ renderer errors (onerror, unhandledrejection, manual) captured & redacted');

  // 4. 导出诊断日志：单文件包含 main.log + server.log
  const exp = await evalJs(`window.desktop.exportLogs()`);
  assert(exp && exp.ok && fs.existsSync(exp.path), 'export returned existing file: ' + JSON.stringify(exp));
  assert(path.basename(exp.path).startsWith('PolyCanto诊断日志-') && exp.path.endsWith('.log'), 'export filename pattern');
  const exported = fs.readFileSync(exp.path, 'utf8');
  assert(exported.includes('PolyCanto 诊断日志') && exported.includes('main.log（最近') && exported.includes('server.log（最近'), 'export contains both logs + header');
  assert(exported.includes('renderer-boom-probe') && exported.includes('PolyCanto API listening'), 'export contains runtime evidence');
  assert(!exported.includes('sk-probe-1234567890'), 'export has no plaintext key');
  await shot('preview-logs.png').catch(() => {});
  console.log('✓ diagnostic export merges main.log + server.log into one file:', path.basename(exp.path));

  // 5. 运行中会话标记 clean=false
  const sessionFile = path.join(logDir, '.last-session.json');
  const sessionRunning = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  assert(sessionRunning.clean === false, 'session marker clean=false while running');

  // 6. 正常关闭：标记应更新为 clean=true，日志记录 before-quit
  await evalJs(`document.querySelector('.win-btn.close').click()`);
  await wait(1800);
  const sessionClosed = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  assert(sessionClosed.clean === true, 'session marker clean=true after graceful quit: ' + JSON.stringify(sessionClosed));
  const mainClosed = fs.readFileSync(mainLogPath, 'utf8');
  assert(mainClosed.includes('before-quit'), 'graceful shutdown logged');
  console.log('✓ graceful shutdown updates session marker & logs before-quit/server exit');

  // 普通控制台错误为预期内的探测错误，忽略
  const unexpected = consoleErrors.filter((e) => !e.includes('renderer-boom-probe') && !e.includes('reject-probe') && !e.includes('probe error'));
  assert(unexpected.length === 0, 'unexpected console errors: ' + unexpected.join(' | '));
  console.log('\nLOG & DIAGNOSTICS UI CHECK PASSED');
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
