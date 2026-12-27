// 本地加密模块：AES-256-GCM 加密本机保存的 API Key
// 主密钥来源优先级：MX_MASTER_KEY 环境变量（由桌面主进程通过 safeStorage 解出）> 数据目录 .master.key
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./db.cjs');

const SECRET_PREFIX = 'enc:v1:';
// AAD 为历史加密兼容标识，改名后必须保持不变，否则已保存的 API Key 无法解密
const AAD = Buffer.from('tianqi:secret:v1', 'utf8');

let masterKeyCache = null;

function getMasterKey() {
  if (masterKeyCache) return masterKeyCache;
  const envKey = (process.env.MX_MASTER_KEY || '').trim();
  if (envKey) {
    const buf = Buffer.from(envKey, 'hex');
    if (buf.length !== 32) throw new Error('MX_MASTER_KEY 必须为 64 位十六进制字符串');
    masterKeyCache = buf;
    return masterKeyCache;
  }
  const keyFile = path.join(DATA_DIR, '.master.key');
  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, 'utf8').trim();
    if (raw.startsWith('dpapi:')) {
      throw new Error('主密钥受桌面系统保护，请通过 PolyCanto 桌面应用启动');
    }
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) {
      masterKeyCache = buf;
      return masterKeyCache;
    }
  }
  const buf = crypto.randomBytes(32);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(keyFile, buf.toString('hex'), { mode: 0o600 });
  try { fs.chmodSync(keyFile, 0o600); } catch { /* Windows 上忽略 */ }
  masterKeyCache = buf;
  return masterKeyCache;
}

function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(SECRET_PREFIX);
}

function encryptSecret(plain) {
  const text = plain === undefined || plain === null ? '' : String(plain);
  if (!text) return '';
  if (isEncrypted(text)) return text;
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return SECRET_PREFIX + [iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join('.');
}

function decryptSecret(stored) {
  if (!stored) return '';
  if (!isEncrypted(stored)) return String(stored);
  const parts = stored.slice(SECRET_PREFIX.length).split('.');
  if (parts.length !== 3) throw new Error('密钥密文格式无效');
  const key = getMasterKey();
  const iv = Buffer.from(parts[0], 'base64');
  const tag = Buffer.from(parts[1], 'base64');
  const data = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function maskSecret(plain) {
  if (!plain) return '';
  return plain.length <= 4 ? '****' : `****${plain.slice(-4)}`;
}

module.exports = {
  SECRET_PREFIX,
  getMasterKey,
  isEncrypted,
  encryptSecret,
  decryptSecret,
  maskSecret,
};
