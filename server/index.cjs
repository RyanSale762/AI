const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const fs = require('fs');
const path = require('path');
const { all, get, run, now, uid, getSetting, setSetting, log, MODEL_SELECT_SQL } = require('./db.cjs');
const { seed } = require('./seed.cjs');
const { getTemplate, getProviderTemplates, getSyncMeta } = require('./providers.cjs');
const { syncProviders } = require('./provider-sync.cjs');
const { encryptSecret, decryptSecret, isEncrypted, maskSecret } = require('./crypto.cjs');
const { parseBuffer, chunkText } = require('./files.cjs');
const { testModel, dispatch } = require('./ai.cjs');
const { createLogger } = require('./logger.cjs');

// 独立运行（node server/index.cjs）或由 Electron 主进程内嵌加载
const STANDALONE = require.main === module;

// ---- 本地日志：写入 <数据目录>/logs/server.log，便于崩溃与请求异常排查 ----
const LOG_DIR = process.env.MX_LOG_DIR || path.join(process.env.MX_DATA_DIR || path.join(__dirname, '..', 'data'), 'logs');
const serverLog = createLogger({ dir: LOG_DIR, file: 'server.log', tag: 'server' });
const uiLog = serverLog.child('ui');
const nativeConsole = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};
const report = (msg) => { if (STANDALONE) nativeConsole.log(msg); serverLog.info(msg); };
if (STANDALONE) {
  console.log = (...args) => { nativeConsole.log(...args); serverLog.info(...args); };
  console.warn = (...args) => { nativeConsole.warn(...args); serverLog.warn(...args); };
  console.error = (...args) => {
    nativeConsole.error(...args);
    const first = args[0];
    if (typeof first === 'string' && /ExperimentalWarning|--trace-warnings/.test(first)) serverLog.warn(...args);
    else serverLog.error(...args);
  };
}

if (STANDALONE) {
  process.on('uncaughtException', (err) => { serverLog.error('uncaughtException:', err); });
  process.on('unhandledRejection', (reason) => {
    serverLog.error('unhandledRejection:', reason instanceof Error ? reason : String(reason));
  });
  process.on('warning', (w) => {
    if (w && w.name !== 'ExperimentalWarning') serverLog.warn('processWarning:', w.stack || `${w.name}: ${w.message}`);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      serverLog.info(`received signal ${sig}, shutting down`);
      process.exit(0);
    });
  }
}

seed();
const app = express();
const PORT = Number(process.env.MX_PORT || 17890);

// 请求日志：仅记录服务端错误（5xx）与异常慢请求，避免把业务内容写入磁盘
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - started;
    const url = req.originalUrl || req.url;
    if (res.statusCode >= 500) serverLog.error(`HTTP ${res.statusCode} ${req.method} ${url} ${ms}ms`);
    else if (ms >= 10000 && String(req.path || '').startsWith('/api/')) serverLog.warn(`SLOW HTTP ${res.statusCode} ${req.method} ${url} ${ms}ms`);
  });
  next();
});
app.use(express.json({ limit: '10mb' }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 30 } });

// ---- 本地加密存储：API Key 仅以 AES-256-GCM 密文保存在本机，接口只返回末四位掩码 ----
function plainKeyOf(stored) {
  try { return decryptSecret(stored || ''); } catch { return ''; }
}
function sanitizeModel(m) {
  const plain = plainKeyOf(m?.api_key);
  const masked = maskSecret(plain);
  const out = { ...m, api_key: masked, keyHint: masked, hasKey: !!plain, keyEncrypted: isEncrypted(m?.api_key) };
  delete out.conn_id;
  return out;
}
// 更新时：空值或掩码占位（****xxxx）表示沿用原密钥；clear_key 表示清除；否则加密新密钥
function resolveKey(body, existingStored) {
  if (body?.clear_key) return '';
  const incoming = typeof body?.api_key === 'string' ? body.api_key.trim() : '';
  if (!incoming || incoming.startsWith('****')) return existingStored || '';
  return encryptSecret(incoming);
}
function normalizeModelIds(value) {
  const arr = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(/[\n,]/) : []);
  return [...new Set(arr.map((x) => String(x ?? '').trim()).filter(Boolean))];
}
function migrateSecrets() {
  for (const table of ['connections', 'models']) {
    const rows = all(`SELECT id, api_key FROM ${table}`);
    let count = 0;
    for (const r of rows) {
      if (r.api_key && !isEncrypted(r.api_key)) {
        run(`UPDATE ${table} SET api_key = ? WHERE id = ?`, [encryptSecret(r.api_key), r.id]);
        count += 1;
      }
    }
    if (count) report(`[server] encrypted ${count} legacy API key(s) in ${table}`);
  }
}
migrateSecrets();
function jsonRes(res, data) { res.json(data); }

app.get('/api/health', (_req, res) => jsonRes(res, { ok: true, time: now() }));

// 界面异常日志：由渲染进程上报（也可由浏览器端直接调用）
app.post('/api/logs/client', (req, res) => {
  const b = req.body || {};
  const level = b.level === 'info' ? 'info' : b.level === 'warn' ? 'warn' : 'error';
  const parts = [`${String(b.kind || 'client').slice(0, 60)}: ${String(b.message || '').slice(0, 2000)}`];
  if (b.source) parts.push(`source: ${String(b.source).slice(0, 600)}`);
  if (b.stack) parts.push(`stack: ${String(b.stack).slice(0, 8000)}`);
  if (b.componentStack) parts.push(`componentStack: ${String(b.componentStack).slice(0, 5000)}`);
  uiLog[level](parts.join('\n'));
  res.json({ ok: true });
});

app.get('/api/bootstrap', (_req, res) => {
  const rows = all(MODEL_SELECT_SQL + ' ORDER BY m.is_demo DESC, m.created_at ASC');
  const conns = all('SELECT * FROM connections ORDER BY created_at ASC');
  jsonRes(res, {
    models: rows.map(sanitizeModel),
    connections: conns.map((c) => serializeConnection(c, rows)),
    roles: all('SELECT * FROM roles ORDER BY sort_order, created_at'),
    workflows: all('SELECT * FROM workflows ORDER BY updated_at DESC'),
    skills: all('SELECT * FROM skills ORDER BY installed DESC, category, name'),
    knowledgeBases: all('SELECT * FROM knowledge_bases ORDER BY created_at DESC'),
    docs: all('SELECT id, kb_id, filename, file_type, size, chunk_count, created_at FROM knowledge_docs ORDER BY created_at DESC'),
    settings: Object.fromEntries(all('SELECT key, value FROM settings').map((r) => [r.key, getSetting(r.key)])),
    providerPresets: getProviderTemplates(),
    providerSync: getSyncMeta(),
  });
});

app.get('/api/settings', (_req, res) => jsonRes(res, Object.fromEntries(all('SELECT * FROM settings').map((r) => [r.key, getSetting(r.key)]))));
app.put('/api/settings', (req, res) => {
  for (const [k, v] of Object.entries(req.body || {})) setSetting(k, v);
  jsonRes(res, Object.fromEntries(all('SELECT * FROM settings').map((r) => [r.key, getSetting(r.key)])));
});

// 在线同步：扫描线上主流模型供应商目录，更新模板通讯链接（Base URL）与可用模型列表
app.post('/api/providers/sync', async (_req, res) => {
  try {
    const result = await syncProviders();
    serverLog.info(`provider sync ok: scanned=${result.scanned} matched=${result.matched} addedModels=${result.addedModels} updatedLinks=${result.updatedLinks} updatedConnections=${result.updatedConnections}`);
    jsonRes(res, result);
  } catch (e) {
    serverLog.warn('provider sync failed:', e?.message || e);
    res.status(502).json({ error: `在线同步失败：${e?.message || '网络异常'}`, code: 'SYNC_FAILED' });
  }
});

// ---- 模型供应商连接 & 启用模型 ----
function connectionRows(connId) {
  return all(MODEL_SELECT_SQL + ' WHERE m.connection_id = ? ORDER BY m.created_at ASC, m.rowid ASC', [connId]);
}
// 连接 = 供应商 + Base URL + API Key；models 为该连接下被启用的模型
function serializeConnection(c, rowsArg = null) {
  const tpl = getTemplate(c.provider);
  const rows = rowsArg ? rowsArg.filter((r) => r.connection_id === c.id) : connectionRows(c.id);
  const plain = plainKeyOf(c.api_key);
  const masked = maskSecret(plain);
  const options = tpl?.models?.length ? [...tpl.models] : [];
  for (const r of rows) if (r.model_id && !options.includes(r.model_id)) options.push(r.model_id);
  return {
    id: c.id, name: c.name, provider: c.provider, base_url: c.base_url,
    temperature: c.temperature ?? 0.7, max_tokens: c.max_tokens ?? 2048,
    hasKey: !!plain, keyHint: masked, keyEncrypted: isEncrypted(c.api_key),
    createdAt: c.created_at, updatedAt: c.updated_at,
    models: options.map((id) => {
      const row = rows.find((r) => r.model_id === id);
      return {
        id: row?.id || '', model_id: id, enabled: !!row?.enabled,
        isCustom: !(tpl?.models || []).includes(id),
        isDefault: id === tpl?.default_model,
        name: row?.name || `${c.name} · ${id}`,
      };
    }),
  };
}
function createModelRow(conn, modelId, ts) {
  const existing = get('SELECT * FROM models WHERE connection_id = ? AND model_id = ?', [conn.id, modelId]);
  if (existing) {
    if (!existing.enabled) run('UPDATE models SET enabled = 1, updated_at = ? WHERE id = ?', [ts, existing.id]);
    return existing.id;
  }
  const id = uid('model');
  run('INSERT INTO models(id,name,provider,base_url,api_key,model_id,temperature,max_tokens,is_demo,enabled,connection_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [id, `${conn.name} · ${modelId}`, conn.provider, '', '', modelId, Number(conn.temperature ?? 0.7), Number(conn.max_tokens ?? 2048), 0, 1, conn.id, ts, ts]);
  return id;
}
// 同步某连接下启用的模型集合：新勾选的创建（或重新启用）模型行，取消勾选的置为停用
function syncConnectionModels(conn, modelIds, ts) {
  const existingRows = all('SELECT * FROM models WHERE connection_id = ?', [conn.id]);
  for (const mid of modelIds) {
    const row = existingRows.find((r) => r.model_id === mid);
    if (!row) createModelRow(conn, mid, ts);
    else if (!row.enabled) run('UPDATE models SET enabled = 1, updated_at = ? WHERE id = ?', [ts, row.id]);
  }
  for (const row of existingRows) {
    if (!modelIds.includes(row.model_id) && row.enabled) run('UPDATE models SET enabled = 0, updated_at = ? WHERE id = ?', [ts, row.id]);
  }
}

app.get('/api/connections', (_req, res) => {
  const rows = all(MODEL_SELECT_SQL + ' ORDER BY m.created_at ASC');
  jsonRes(res, all('SELECT * FROM connections ORDER BY created_at ASC').map((c) => serializeConnection(c, rows)));
});
app.post('/api/connections', (req, res) => {
  const b = req.body || {};
  const provider = String(b.provider || '').trim();
  const tpl = getTemplate(provider);
  if (!provider || (provider !== 'custom' && !tpl)) return res.status(400).json({ error: '请选择服务商模板', code: 'PROVIDER_REQUIRED' });
  const base_url = String(b.base_url ?? tpl?.base_url ?? '').trim();
  if (!base_url) return res.status(400).json({ error: '请填写 Base URL', code: 'BASE_URL_REQUIRED' });
  const keyPlain = typeof b.api_key === 'string' ? b.api_key.trim() : '';
  if (tpl?.requires_key && !keyPlain) return res.status(400).json({ error: '请填写 API Key', code: 'API_KEY_REQUIRED' });
  const modelIds = normalizeModelIds(b.model_ids ?? b.model_id ?? (tpl?.default_model ? [tpl.default_model] : []));
  if (!modelIds.length) return res.status(400).json({ error: '请至少选择一个要启用的模型', code: 'MODELS_REQUIRED' });
  const name = String(b.name || '').trim() || tpl?.name || '自定义接口';
  const id = uid('conn'), ts = now();
  run('INSERT INTO connections(id,name,provider,base_url,api_key,temperature,max_tokens,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    [id, name, provider, base_url, keyPlain ? encryptSecret(keyPlain) : '', Number(b.temperature ?? 0.7), Number(b.max_tokens ?? 2048), ts, ts]);
  const conn = get('SELECT * FROM connections WHERE id = ?', [id]);
  for (const mid of modelIds) createModelRow(conn, mid, ts);
  log('connection:create', `${name} · ${modelIds.join(', ')}`);
  jsonRes(res, serializeConnection(conn));
});
app.put('/api/connections/:id', (req, res) => {
  const old = get('SELECT * FROM connections WHERE id = ?', [req.params.id]);
  if (!old) return res.status(404).json({ error: '模型供应商不存在', code: 'CONNECTION_NOT_FOUND' });
  const b = req.body || {};
  const provider = String(b.provider ?? old.provider);
  const tpl = getTemplate(provider);
  if (provider !== 'custom' && !tpl) return res.status(400).json({ error: '请选择服务商模板', code: 'PROVIDER_REQUIRED' });
  const base_url = String(b.base_url ?? old.base_url ?? '').trim();
  if (!base_url) return res.status(400).json({ error: '请填写 Base URL', code: 'BASE_URL_REQUIRED' });
  const name = String(b.name ?? old.name).trim() || tpl?.name || old.name;
  const keyStore = resolveKey(b, old.api_key);
  // 显式 clear_key 允许清除已保存密钥（保存后该供应商需重新填写 Key 才能调用）
  if (tpl?.requires_key && !keyStore && !b.clear_key) return res.status(400).json({ error: '请填写 API Key', code: 'API_KEY_REQUIRED' });
  const hasModelIds = b.model_ids !== undefined;
  const modelIds = hasModelIds ? normalizeModelIds(b.model_ids) : null;
  if (hasModelIds && !modelIds.length) return res.status(400).json({ error: '请至少保留一个启用的模型', code: 'MODELS_REQUIRED' });
  const ts = now();
  run('UPDATE connections SET name=?,provider=?,base_url=?,api_key=?,temperature=?,max_tokens=?,updated_at=? WHERE id=?',
    [name, provider, base_url, keyStore, Number(b.temperature ?? old.temperature ?? 0.7), Number(b.max_tokens ?? old.max_tokens ?? 2048), ts, old.id]);
  if (name !== old.name) {
    run("UPDATE models SET name = ? || ' · ' || model_id, updated_at = ? WHERE connection_id = ? AND name = ? || ' · ' || model_id",
      [name, ts, old.id, old.name]);
  }
  if (provider !== old.provider) {
    // 切换服务商：旧模型行全部失效（绑定岗位回退演示模型），随后按新勾选重建
    const oldRows = all('SELECT id FROM models WHERE connection_id = ?', [old.id]);
    if (oldRows.length) {
      const oldIds = oldRows.map((r) => r.id);
      run(`UPDATE roles SET model_id = 'model_demo' WHERE model_id IN (${oldIds.map(() => '?').join(',')})`, oldIds);
      run('DELETE FROM models WHERE connection_id = ?', [old.id]);
    }
  }
  const updated = get('SELECT * FROM connections WHERE id = ?', [old.id]);
  if (hasModelIds) syncConnectionModels(updated, modelIds, ts);
  log('connection:update', old.name);
  jsonRes(res, serializeConnection(updated));
});
// 在供应商下勾选/取消勾选要启用的模型
app.put('/api/connections/:id/models', (req, res) => {
  const conn = get('SELECT * FROM connections WHERE id = ?', [req.params.id]);
  if (!conn) return res.status(404).json({ error: '模型供应商不存在', code: 'CONNECTION_NOT_FOUND' });
  const modelIds = normalizeModelIds(req.body?.model_ids);
  const ts = now();
  syncConnectionModels(conn, modelIds, ts);
  run('UPDATE connections SET updated_at = ? WHERE id = ?', [ts, conn.id]);
  log('connection:models', `${conn.name} -> ${modelIds.join(', ') || '未启用任何模型'}`);
  jsonRes(res, serializeConnection(get('SELECT * FROM connections WHERE id = ?', [conn.id])));
});
app.delete('/api/connections/:id', (req, res) => {
  const conn = get('SELECT * FROM connections WHERE id = ?', [req.params.id]);
  if (!conn) return res.status(404).json({ error: '模型供应商不存在', code: 'CONNECTION_NOT_FOUND' });
  const rows = all('SELECT id FROM models WHERE connection_id = ?', [conn.id]);
  const ids = rows.map((r) => r.id);
  if (ids.length) {
    run(`UPDATE roles SET model_id = 'model_demo' WHERE model_id IN (${ids.map(() => '?').join(',')})`, ids);
    run('DELETE FROM models WHERE connection_id = ?', [conn.id]);
  }
  run('DELETE FROM connections WHERE id = ?', [conn.id]);
  log('connection:delete', conn.name);
  jsonRes(res, { ok: true });
});
// 草稿测试（未保存的新连接 / 编辑中的候选配置）
app.post('/api/connections/test', async (req, res) => {
  const b = req.body || {};
  const existing = b.id ? get('SELECT * FROM connections WHERE id = ?', [b.id]) : null;
  const provider = String(b.provider ?? existing?.provider ?? 'custom');
  const tpl = getTemplate(provider);
  const base_url = String(b.base_url ?? existing?.base_url ?? tpl?.base_url ?? '').trim();
  const model_id = String(b.model_id || '').trim();
  if (!model_id) return jsonRes(res, { ok: false, message: '请先选择要启用的模型' });
  if (!base_url) return jsonRes(res, { ok: false, message: '请填写 Base URL' });
  const incoming = typeof b.api_key === 'string' ? b.api_key.trim() : '';
  let plain = '';
  if (b.clear_key) plain = '';
  else if (incoming && !incoming.startsWith('****')) plain = incoming;
  else plain = plainKeyOf(existing?.api_key || '');
  if (tpl?.requires_key && !plain) return jsonRes(res, { ok: false, message: '请填写 API Key' });
  jsonRes(res, await testModel({
    id: 'draft', name: 'draft', provider, base_url, api_key: '', _plainKey: plain, model_id,
    temperature: Number(b.temperature ?? existing?.temperature ?? 0.7),
    max_tokens: Number(b.max_tokens ?? existing?.max_tokens ?? 2048),
    is_demo: false,
  }));
});
// 已保存连接：指定某个启用模型进行连接测试
app.post('/api/connections/:id/test', async (req, res) => {
  const conn = get('SELECT * FROM connections WHERE id = ?', [req.params.id]);
  if (!conn) return res.status(404).json({ error: '模型供应商不存在', code: 'CONNECTION_NOT_FOUND' });
  const tpl = getTemplate(conn.provider);
  const rows = all('SELECT * FROM models WHERE connection_id = ? AND enabled = 1 ORDER BY created_at ASC', [conn.id]);
  const modelId = String(req.body?.model_id || '').trim() || rows[0]?.model_id || tpl?.default_model || '';
  if (!modelId) return jsonRes(res, { ok: false, message: '请先选择要启用的模型' });
  if (!conn.base_url) return jsonRes(res, { ok: false, message: '请填写 Base URL' });
  const plain = plainKeyOf(conn.api_key);
  if (tpl?.requires_key && !plain) return jsonRes(res, { ok: false, message: '请填写 API Key' });
  jsonRes(res, await testModel({
    ...conn, model_id: modelId, api_key: '', _plainKey: plain, is_demo: false,
  }));
});
// 全部模型行（含演示模型；启用状态用于「岗位分配」绑定）
app.get('/api/models', (_req, res) => {
  jsonRes(res, all(MODEL_SELECT_SQL + ' ORDER BY m.is_demo DESC, m.created_at ASC').map(sanitizeModel));
});

// Roles
app.get('/api/roles', (_req, res) => jsonRes(res, all('SELECT * FROM roles ORDER BY sort_order, created_at')));
app.post('/api/roles', (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim()) return res.status(400).json({ error: '岗位名称不能为空' });
  const id = uid('role'), ts = now();
  run('INSERT INTO roles(id,name,name_en,code,description,description_en,system_prompt,avatar,color,model_id,enabled,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [id, b.name.trim(), b.name_en || '', b.code || id, b.description || '', b.description_en || '',
      b.system_prompt || '', b.avatar || 'Bot', b.color || '#6366f1', b.model_id || 'model_demo',
      b.enabled === false ? 0 : 1, Number(b.sort_order ?? 99), ts, ts]);
  log('role:create', b.name);
  jsonRes(res, get('SELECT * FROM roles WHERE id = ?', [id]));
});
app.put('/api/roles/:id', (req, res) => {
  const old = get('SELECT * FROM roles WHERE id = ?', [req.params.id]);
  if (!old) return res.status(404).json({ error: '岗位不存在' });
  const b = req.body || {};
  run('UPDATE roles SET name=?,name_en=?,description=?,description_en=?,system_prompt=?,avatar=?,color=?,model_id=?,enabled=?,sort_order=?,updated_at=? WHERE id=?',
    [b.name?.trim() || old.name, b.name_en ?? old.name_en, b.description ?? old.description, b.description_en ?? old.description_en,
      b.system_prompt ?? old.system_prompt, b.avatar ?? old.avatar, b.color ?? old.color, b.model_id ?? old.model_id,
      b.enabled === false ? 0 : 1, Number(b.sort_order ?? old.sort_order), now(), old.id]);
  jsonRes(res, get('SELECT * FROM roles WHERE id = ?', [old.id]));
});
app.delete('/api/roles/:id', (req, res) => {
  run('DELETE FROM roles WHERE id = ?', [req.params.id]);
  jsonRes(res, { ok: true });
});

// Workflows & messages
app.get('/api/workflows', (_req, res) => jsonRes(res, all('SELECT * FROM workflows ORDER BY updated_at DESC')));
app.post('/api/workflows', (req, res) => {
  const b = req.body || {}, id = uid('wf'), ts = now();
  const roles = all('SELECT id FROM roles WHERE enabled = 1 ORDER BY sort_order');
  const roleIds = Array.isArray(b.role_ids) ? b.role_ids : roles.map((r) => r.id);
  const layout = b.flow_layout && typeof b.flow_layout === 'object' ? b.flow_layout : {};
  run('INSERT INTO workflows(id,title,description,mode,status,role_ids,kb_ids,flow_layout,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [id, (b.title || '未命名流程任务').trim(), b.description || '', b.mode || 'auto', 'active',
      JSON.stringify(roleIds), JSON.stringify(b.kb_ids || []), JSON.stringify(layout), ts, ts]);
  log('workflow:create', b.title || '未命名流程任务');
  jsonRes(res, get('SELECT * FROM workflows WHERE id = ?', [id]));
});
app.put('/api/workflows/:id', (req, res) => {
  const old = get('SELECT * FROM workflows WHERE id = ?', [req.params.id]);
  if (!old) return res.status(404).json({ error: '流程不存在' });
  const b = req.body || {};
  const roleIds = b.role_ids === undefined ? old.role_ids
    : JSON.stringify(Array.isArray(b.role_ids) ? b.role_ids : safeParse(b.role_ids, []));
  const layout = b.flow_layout === undefined ? old.flow_layout
    : JSON.stringify(b.flow_layout && typeof b.flow_layout === 'object' ? b.flow_layout : safeParse(b.flow_layout, {}));
  run('UPDATE workflows SET title=?,description=?,mode=?,status=?,role_ids=?,kb_ids=?,flow_layout=?,updated_at=? WHERE id=?',
    [b.title ?? old.title, b.description ?? old.description, b.mode ?? old.mode, b.status ?? old.status,
      roleIds, JSON.stringify(b.kb_ids ?? safeParse(old.kb_ids, [])), layout, now(), old.id]);
  jsonRes(res, get('SELECT * FROM workflows WHERE id = ?', [old.id]));
});
app.delete('/api/workflows/:id', (req, res) => {
  run('DELETE FROM workflows WHERE id = ?', [req.params.id]);
  jsonRes(res, { ok: true });
});
app.get('/api/workflows/:id/messages', (req, res) => {
  jsonRes(res, all('SELECT * FROM messages WHERE workflow_id = ? ORDER BY created_at ASC, rowid ASC', [req.params.id]));
});
app.post('/api/workflows/:id/dispatch', async (req, res) => {
  const wf = get('SELECT * FROM workflows WHERE id = ?', [req.params.id]);
  if (!wf) return res.status(404).json({ error: '流程不存在' });
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: '任务内容不能为空' });
  const ts = now(), userId = uid('msg');
  run('INSERT INTO messages(id,workflow_id,sender_type,role_id,model_id,content,meta,created_at) VALUES (?,?,?,?,?,?,?,?)',
    [userId, wf.id, 'user', null, null, text, JSON.stringify({ targetRoleIds: req.body.targetRoleIds || [] }), ts]);
  try {
    const outputs = await dispatch({
      workflow: wf, text,
      targetRoleIds: req.body.targetRoleIds,
      mode: req.body.mode || wf.mode,
      locale: req.body.locale || getSetting('locale', 'zh'),
    });
    run('UPDATE workflows SET updated_at = ?, title = CASE WHEN title = ? OR title = \'\' THEN ? ELSE title END WHERE id = ?',
      [now(), '未命名流程任务', text.slice(0, 28), wf.id]);
    jsonRes(res, { userMessage: get('SELECT * FROM messages WHERE id = ?', [userId]), outputs });
  } catch (err) {
    const errId = uid('msg');
    run('INSERT INTO messages(id,workflow_id,sender_type,role_id,model_id,content,meta,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [errId, wf.id, 'system', null, null, `> 调度失败：${err.message}`, '{}', now()]);
    res.status(500).json({ error: err.message });
  }
});

function safeParse(s, fallback) { try { return JSON.parse(s); } catch { return fallback; } }

// Skills
app.get('/api/skills', (_req, res) => jsonRes(res, all('SELECT * FROM skills ORDER BY installed DESC, category, name')));
app.post('/api/skills', (req, res) => {
  const b = req.body || {};
  if (!b.name?.trim()) return res.status(400).json({ error: '技能名称不能为空' });
  const slug = b.slug || ('custom-' + Date.now().toString(36));
  const ts = now(), id = uid('skill');
  try {
    run('INSERT INTO skills(id,slug,name,name_en,description,description_en,category,content,source,installed,enabled,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, slug, b.name.trim(), b.name_en || '', b.description || '', b.description_en || '', b.category || '自定义',
        b.content || '', b.source || 'custom', b.installed ? 1 : 0, b.enabled ? 1 : 0, b.version || '1.0.0', ts, ts]);
    jsonRes(res, get('SELECT * FROM skills WHERE id = ?', [id]));
  } catch (e) {
    res.status(400).json({ error: '技能标识已存在' });
  }
});
app.put('/api/skills/:id', (req, res) => {
  const old = get('SELECT * FROM skills WHERE id = ?', [req.params.id]);
  if (!old) return res.status(404).json({ error: '技能不存在' });
  const b = req.body || {};
  run('UPDATE skills SET name=?,description=?,category=?,content=?,installed=?,enabled=?,updated_at=? WHERE id=?',
    [b.name ?? old.name, b.description ?? old.description, b.category ?? old.category, b.content ?? old.content,
      b.installed === undefined ? old.installed : (b.installed ? 1 : 0),
      b.enabled === undefined ? old.enabled : (b.enabled ? 1 : 0), now(), old.id]);
  jsonRes(res, get('SELECT * FROM skills WHERE id = ?', [old.id]));
});
app.delete('/api/skills/:id', (req, res) => {
  const s = get('SELECT * FROM skills WHERE id = ?', [req.params.id]);
  if (s && s.source === 'builtin') return res.status(400).json({ error: '内置技能可卸载但不可删除' });
  run('DELETE FROM skills WHERE id = ?', [req.params.id]);
  jsonRes(res, { ok: true });
});
app.post('/api/skills/import', upload.array('files', 20), async (req, res) => {
  const imported = [];
  try {
    for (const file of req.files || []) {
      const entries = [];
      if (path.extname(file.originalname).toLowerCase() === '.zip') {
        const zip = new AdmZip(file.buffer);
        for (const e of zip.getEntries()) {
          if (!e.isDirectory && /\.(md|markdown|txt)$/i.test(e.entryName) && !path.basename(e.entryName).startsWith('.')) {
            entries.push({ name: path.basename(e.entryName), content: e.getData().toString('utf8') });
          }
        }
      } else {
        entries.push({ name: file.originalname, content: file.buffer.toString('utf8') });
      }
      for (const item of entries) {
        const text = item.content.trim();
        if (!text) continue;
        const fm = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
        let name = path.basename(item.name, path.extname(item.name));
        let desc = '';
        if (fm) {
          const n = fm[1].match(/^name:\s*(.+)$/m); const d = fm[1].match(/^description:\s*(.+)$/m);
          if (n) name = n[1].trim().replace(/^["']|["']$/g, '');
          if (d) desc = d[1].trim().replace(/^["']|["']$/g, '');
        } else {
          const h = text.match(/^#\s+(.+)$/m);
          if (h) name = h[1].trim();
          const p = text.split('\n').find((l) => l.trim() && !l.startsWith('#'));
          if (p) desc = p.trim().slice(0, 160);
        }
        const slug = name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString(36).slice(-4);
        const ts = now(), id = uid('skill');
        run('INSERT INTO skills(id,slug,name,description,category,content,source,installed,enabled,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          [id, slug, name, desc, '导入', text, 'import', 1, 1, '1.0.0', ts, ts]);
        imported.push({ id, name });
      }
    }
    jsonRes(res, { ok: true, imported });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
app.post('/api/skills/import-url', async (req, res) => {
  const url = String(req.body?.url || '').trim();
  if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: '请输入有效的 http(s) URL' });
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const r = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const content = await r.text();
    if (!content.trim()) throw new Error('远程内容为空');
    const name = String(req.body?.name || '').trim() || path.basename(new URL(url).pathname, '.md') || '远程技能';
    const slug = 'url-' + Date.now().toString(36);
    const ts = now(), id = uid('skill');
    run('INSERT INTO skills(id,slug,name,description,category,content,source,installed,enabled,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, slug, name, content.slice(0, 160).replace(/[#\n]/g, ' '), '远程', content, url, 1, 1, '1.0.0', ts, ts]);
    jsonRes(res, { ok: true, imported: [{ id, name }] });
  } catch (e) {
    res.status(400).json({ error: '导入失败：' + e.message });
  }
});

// Knowledge bases
app.get('/api/knowledge-bases', (_req, res) => jsonRes(res, all('SELECT * FROM knowledge_bases ORDER BY created_at DESC')));
app.post('/api/knowledge-bases', (req, res) => {
  const b = req.body || {}, id = uid('kb'), ts = now();
  if (!b.name?.trim()) return res.status(400).json({ error: '知识库名称不能为空' });
  run('INSERT INTO knowledge_bases(id,name,description,icon,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    [id, b.name.trim(), b.description || '', b.icon || 'Library', ts, ts]);
  jsonRes(res, get('SELECT * FROM knowledge_bases WHERE id = ?', [id]));
});
app.put('/api/knowledge-bases/:id', (req, res) => {
  const old = get('SELECT * FROM knowledge_bases WHERE id = ?', [req.params.id]);
  if (!old) return res.status(404).json({ error: '知识库不存在' });
  const b = req.body || {};
  run('UPDATE knowledge_bases SET name=?,description=?,updated_at=? WHERE id=?', [b.name ?? old.name, b.description ?? old.description, now(), old.id]);
  jsonRes(res, get('SELECT * FROM knowledge_bases WHERE id = ?', [old.id]));
});
app.delete('/api/knowledge-bases/:id', (req, res) => {
  run('DELETE FROM knowledge_bases WHERE id = ?', [req.params.id]);
  jsonRes(res, { ok: true });
});
app.get('/api/knowledge-docs', (_req, res) => jsonRes(res, all('SELECT id,kb_id,filename,file_type,size,chunk_count,created_at FROM knowledge_docs ORDER BY created_at DESC')));
app.post('/api/knowledge-bases/:id/upload', upload.array('files', 30), (req, res) => {
  const kb = get('SELECT * FROM knowledge_bases WHERE id = ?', [req.params.id]);
  if (!kb) return res.status(404).json({ error: '知识库不存在' });
  const added = [], failed = [];
  for (const file of req.files || []) {
    const text = parseBuffer(file.originalname, file.buffer);
    if (!text) { failed.push(file.originalname); continue; }
    const chunks = chunkText(text);
    const ts = now(), id = uid('doc');
    run('INSERT INTO knowledge_docs(id,kb_id,filename,file_type,content,size,chunk_count,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [id, kb.id, file.originalname, path.extname(file.originalname).slice(1).toLowerCase() || 'txt',
        text, file.size, chunks.length, ts]);
    added.push({ id, filename: file.originalname, chunks: chunks.length });
  }
  run('UPDATE knowledge_bases SET updated_at = ? WHERE id = ?', [now(), kb.id]);
  jsonRes(res, { ok: true, added, failed });
});
app.delete('/api/knowledge-docs/:id', (req, res) => {
  run('DELETE FROM knowledge_docs WHERE id = ?', [req.params.id]);
  jsonRes(res, { ok: true });
});

app.get('/api/activity', (_req, res) => jsonRes(res, all('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 50')));

// 统一错误处理：记录堆栈并返回 JSON，避免错误导致连接被直接断开
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status || err?.statusCode) || (err?.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (status >= 500) serverLog.error(`route error ${req.method} ${req.originalUrl}:`, err);
  else serverLog.warn(`bad request ${req.method} ${req.originalUrl}: ${err?.message || err}`);
  res.status(status).json({
    error: status >= 500 ? '本地服务内部错误，详情已写入日志' : (err?.message || '请求无效'),
    code: err?.code || 'SERVER_ERROR',
  });
});

const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const httpServer = app.listen(PORT, '127.0.0.1', () => {
  report(`[server] PolyCanto API listening on http://127.0.0.1:${PORT}`);
  report(`[server] pid=${process.pid} node=${process.version} electron=${process.versions.electron || '-'} platform=${process.platform}/${process.arch} dataDir=${process.env.MX_DATA_DIR || path.join(__dirname, '..', 'data')} logDir=${LOG_DIR}`);
});
httpServer.on('error', (err) => {
  serverLog.error('http server error:', err);
  process.exitCode = 1;
  try { nativeConsole.error('[server] failed to listen:', err.message); } catch { /* ignore */ }
});
process.on('exit', (code) => {
  serverLog.info(`server process exiting code=${code}`);
});

// 供主进程内嵌调用（内嵌运行时不再单独启动 Node 进程）；也兼容直接 `node server/index.cjs`
module.exports = {
  app,
  httpServer,
  close: () => new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    try {
      httpServer.close(finish);
      httpServer.closeAllConnections?.();
    } catch { finish(); }
    setTimeout(finish, 1500).unref?.();
  }),
};
