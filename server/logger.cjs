'use strict';
// 本地日志工具：写入 <数据目录>/logs，按大小滚动；所有日志写入前做密钥脱敏
const fs = require('fs');
const path = require('path');
const util = require('util');

function redact(text) {
  let out = String(text ?? '');
  out = out.replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-****');
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1****');
  out = out.replace(/((?:api[_-]?key|password|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1****');
  return out;
}

function formatLocalTime(date = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}.${p(date.getMilliseconds(), 3)}`;
}

function readTail(filePath, bytes = 65536) {
  try {
    const st = fs.statSync(filePath);
    const start = Math.max(0, st.size - bytes);
    const len = st.size - start;
    if (!len) return '';
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, start);
      return buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function createLogger({ dir, file = 'app.log', tag = 'app', maxBytes = 2 * 1024 * 1024, backups = 3 } = {}) {
  if (!dir) throw new Error('logger dir required');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, file);

  const rotate = () => {
    try {
      const st = fs.statSync(filePath);
      if (st.size < maxBytes) return;
      for (let i = backups; i >= 1; i -= 1) {
        const from = i === 1 ? filePath : `${filePath}.${i - 1}`;
        const to = `${filePath}.${i}`;
        if (!fs.existsSync(from)) continue;
        if (i === backups && fs.existsSync(to)) fs.unlinkSync(to);
        fs.renameSync(from, to);
      }
    } catch {
      /* 首次写入或文件不存在 */
    }
  };

  const stringify = (value) => {
    if (value instanceof Error) return redact(value.stack || `${value.name}: ${value.message}`);
    if (typeof value === 'string') return redact(value);
    if (value === undefined) return 'undefined';
    try {
      return redact(util.inspect(value, { depth: 4, breakLength: 160, maxStringLength: 4000 }));
    } catch {
      return redact(String(value));
    }
  };

  const build = (targetTag, level, args) => {
    const body = args.map(stringify).join(' ');
    if (!body.trim()) return '';
    return `[${formatLocalTime()}] [${level}] [${targetTag}] ${body}\n`;
  };

  const writeRaw = (text) => {
    if (!text) return;
    try {
      rotate();
      fs.appendFileSync(filePath, text, 'utf8');
    } catch {
      /* 日志写入失败不影响业务流程 */
    }
  };

  const make = (targetTag) => ({
    file: filePath,
    dir,
    tag: targetTag,
    info: (...args) => writeRaw(build(targetTag, 'INFO', args)),
    warn: (...args) => writeRaw(build(targetTag, 'WARN', args)),
    error: (...args) => writeRaw(build(targetTag, 'ERROR', args)),
    debug: (...args) => {
      if (process.env.MX_DEBUG) writeRaw(build(targetTag, 'DEBUG', args));
    },
    writeRaw: (text) => writeRaw(redact(text)),
    child: (childTag) => make(`${targetTag}:${childTag}`),
    tail: (bytes) => readTail(filePath, bytes),
  });

  return make(tag);
}

module.exports = { createLogger, readTail, redact, formatLocalTime };
