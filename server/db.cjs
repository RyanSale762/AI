const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.MX_DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'agent-studio.sqlite'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'custom',
  base_url TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL DEFAULT '',
  temperature REAL NOT NULL DEFAULT 0.7,
  max_tokens INTEGER NOT NULL DEFAULT 2048,
  is_demo INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  system_prompt TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT 'Bot',
  color TEXT NOT NULL DEFAULT '#6366f1',
  model_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'active',
  role_ids TEXT NOT NULL DEFAULT '[]',
  kb_ids TEXT NOT NULL DEFAULT '[]',
  flow_layout TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  sender_type TEXT NOT NULL,
  role_id TEXT,
  model_id TEXT,
  content TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_workflow ON messages(workflow_id, created_at);

CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  content TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'builtin',
  installed INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 0,
  version TEXT NOT NULL DEFAULT '1.0.0',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_bases (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'Library',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_docs (
  id TEXT PRIMARY KEY,
  kb_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  file_type TEXT NOT NULL DEFAULT 'txt',
  content TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_docs_kb ON knowledge_docs(kb_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'custom',
  base_url TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  temperature REAL NOT NULL DEFAULT 0.7,
  max_tokens INTEGER NOT NULL DEFAULT 2048,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`);

// 兼容旧库：为 models 增加所属供应商连接字段；为 workflows 增加岗位流程图布局字段
{
  const cols = db.prepare('PRAGMA table_info(models)').all().map((c) => c.name);
  if (!cols.includes('connection_id')) db.exec("ALTER TABLE models ADD COLUMN connection_id TEXT NOT NULL DEFAULT '';");
}
{
  const cols = db.prepare('PRAGMA table_info(workflows)').all().map((c) => c.name);
  if (!cols.includes('flow_layout')) db.exec("ALTER TABLE workflows ADD COLUMN flow_layout TEXT NOT NULL DEFAULT '{}';");
}

// 密码功能已移除：清理历史遗留的密码哈希表（不再保留任何访问密码数据）
db.exec('DROP TABLE IF EXISTS model_lock; DROP TABLE IF EXISTS app_lock;');

function now() { return new Date().toISOString(); }
function uid(prefix = 'id') { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }

function all(sql, params = []) { return db.prepare(sql).all(...params).map((r) => ({ ...r })); }
function get(sql, params = []) { const r = db.prepare(sql).get(...params); return r ? { ...r } : null; }
function run(sql, params = []) { return db.prepare(sql).run(...params); }

function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}
function setSetting(key, value) {
  run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify(value)]);
}
function log(action, detail = '') {
  run('INSERT INTO activity_logs(id, action, detail, created_at) VALUES (?, ?, ?, ?)', [uid('log'), action, detail, now()]);
}

// 模型行 + 所属供应商连接（Base URL / API Key / 温度等统一取自连接；演示模型等无连接的行回退到自身字段）
const MODEL_SELECT_SQL = `SELECT m.id, m.name, m.model_id, m.is_demo, m.enabled, m.created_at, m.updated_at, m.connection_id,
  CASE WHEN c.id IS NOT NULL THEN c.provider ELSE m.provider END AS provider,
  CASE WHEN c.id IS NOT NULL THEN c.base_url ELSE m.base_url END AS base_url,
  CASE WHEN c.id IS NOT NULL THEN c.api_key ELSE m.api_key END AS api_key,
  CASE WHEN c.id IS NOT NULL THEN c.temperature ELSE m.temperature END AS temperature,
  CASE WHEN c.id IS NOT NULL THEN c.max_tokens ELSE m.max_tokens END AS max_tokens,
  c.id AS conn_id
FROM models m LEFT JOIN connections c ON c.id = m.connection_id AND m.connection_id != ''`;

// 旧版每个模型单独一行保存 Base URL / API Key：迁移为「供应商连接 + 模型」结构
(function migrateLegacyConnections() {
  const legacy = db.prepare("SELECT * FROM models WHERE (connection_id IS NULL OR connection_id = '') AND is_demo = 0").all();
  if (!legacy.length) return;
  const groups = new Map();
  for (const r of legacy) {
    const key = [r.provider, r.base_url || '', r.api_key || ''].join('\u0001');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const ts = now();
  for (const rows of groups.values()) {
    const first = rows[0];
    const suffix = first.model_id ? ` · ${first.model_id}` : '';
    const baseName = first.name && suffix && first.name.endsWith(suffix) ? first.name.slice(0, -suffix.length) : (first.name || first.provider);
    const cid = `conn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    db.prepare(`INSERT INTO connections(id,name,provider,base_url,api_key,temperature,max_tokens,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      cid, baseName || first.provider, first.provider || 'custom', first.base_url || '', first.api_key || '',
      Number(first.temperature ?? 0.7), Number(first.max_tokens ?? 2048), first.created_at || ts, first.updated_at || ts
    );
    for (const r of rows) db.prepare('UPDATE models SET connection_id = ? WHERE id = ?').run(cid, r.id);
  }
})();

module.exports = { db, DATA_DIR, UPLOAD_DIR, now, uid, all, get, run, getSetting, setSetting, log, MODEL_SELECT_SQL };
