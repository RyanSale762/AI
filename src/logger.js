// 渲染进程异常上报：优先经桌面桥写入主进程日志（main.log），浏览器环境回退到本地服务接口
const recent = new Map();
const WINDOW_MS = 60000;
const MAX_PER_WINDOW = 30;

function isThrottled(key) {
  const now = Date.now();
  const arr = (recent.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (arr.length >= MAX_PER_WINDOW) {
    recent.set(key, arr);
    return true;
  }
  arr.push(now);
  recent.set(key, arr);
  return false;
}

export function logClient(level, message, extra = {}) {
  try {
    const payload = {
      level,
      message: String(message ?? '').slice(0, 2000),
      ...extra,
    };
    if (payload.stack) payload.stack = String(payload.stack).slice(0, 8000);
    if (payload.componentStack) payload.componentStack = String(payload.componentStack).slice(0, 5000);
    if (payload.source) payload.source = String(payload.source).slice(0, 600);
    const key = `${level}:${payload.kind || ''}:${payload.message.slice(0, 100)}`;
    if (isThrottled(key)) return;
    if (window.desktop?.logClient) {
      Promise.resolve(window.desktop.logClient(payload)).catch(() => {});
    } else {
      fetch('/api/logs/client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    /* 日志失败不能影响界面 */
  }
}

export function installGlobalErrorHandlers() {
  // 脚本运行错误与资源加载失败
  window.addEventListener('error', (event) => {
    const target = event.target;
    if (target && target !== window && target.tagName) {
      logClient('warn', `resource failed: <${String(target.tagName).toLowerCase()}> ${target.src || target.href || ''}`, { kind: 'resource' });
      return;
    }
    logClient('error', event.message || 'Unknown script error', {
      kind: 'window.onerror',
      source: `${event.filename || ''}:${event.lineno || 0}:${event.colno || 0}`,
      stack: event.error?.stack || '',
    });
  }, true);
  // 未被捕获的 Promise 异常
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    logClient('error', reason?.message || String(reason || 'Unhandled promise rejection'), {
      kind: 'unhandledrejection',
      source: window.location?.href || '',
      stack: reason?.stack || '',
    });
  });
  // 控制台错误（React 渲染告警等）也落入日志，便于诊断白屏
  const nativeError = console.error.bind(console);
  console.error = (...args) => {
    nativeError(...args);
    const first = args[0];
    const text = typeof first === 'string' ? args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : safeInspect(a))).join(' ') : (first?.message || safeInspect(first));
    logClient('error', text, { kind: 'console.error', stack: first instanceof Error ? first.stack || '' : '' });
  };
}

function safeInspect(value) {
  try {
    if (value instanceof Error) return value.message;
    if (typeof value === 'object' && value !== null) {
      if ('message' in value) return String(value.message);
      return JSON.stringify(value).slice(0, 500);
    }
    return String(value);
  } catch {
    return String(value);
  }
}
