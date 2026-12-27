const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const { DatabaseSync } = require('node:sqlite');

const PORT = 17893;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-smoke-'));
const BASE = `http://127.0.0.1:${PORT}`;

async function raw(url, opts = {}) {
  const headers = opts.body instanceof FormData ? { ...(opts.headers || {}) } : { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  return fetch(BASE + url, { ...opts, headers });
}
async function req(url, opts = {}) {
  const res = await raw(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${url} -> ${res.status}: ${JSON.stringify(data)}`);
  return data;
}
const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT: ' + msg); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(port, dataDir) {
  const srv = spawn('node', [path.join(__dirname, '..', 'server', 'index.cjs')], {
    env: { ...process.env, MX_PORT: String(port), MX_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', (d) => { if (!String(d).includes('ExperimentalWarning')) process.stderr.write(d); });
  return srv;
}

(async () => {
  const srv = startServer(PORT, DATA);
  try {
    for (let i = 0; i < 40; i++) {
      try { await req('/api/health'); break; } catch { await wait(150); }
    }

    // 1. 无密码：全部接口直接可用，bootstrap 不再包含任何锁定状态
    const boot = await req('/api/bootstrap');
    assert(!('modelLock' in boot), 'bootstrap has no modelLock field');
    assert(Array.isArray(boot.connections) && boot.connections.length === 0, 'no provider connections initially');
    assert(boot.models.length === 1 && boot.models[0].is_demo === 1, 'only demo model seeded');
    assert(boot.roles.length === 8 && boot.workflows.length >= 1 && boot.skills.length === 39 && boot.knowledgeBases.length === 2, 'seed data');
    const providerIds = boot.providerPresets.map((p) => p.id);
    assert(boot.providerPresets.length >= 18, 'provider templates always available');
    for (const id of ['openai', 'anthropic', 'gemini', 'deepseek', 'qwen', 'zhipu', 'moonshot', 'ark', 'ollama', 'lmstudio', 'custom']) {
      assert(providerIds.includes(id), `template ${id}`);
    }
    for (const p of boot.providerPresets) {
      if (p.id !== 'custom') assert(p.base_url && p.default_model && p.models.includes(p.default_model), `template ${p.id} complete`);
      if (p.requires_key) assert(p.key_url && p.key_placeholder, `template ${p.id} key metadata`);
    }
    assert(boot.providerPresets.find((p) => p.id === 'ollama').requires_key === false, 'local template needs no key');
    // 旧密码接口已移除
    for (const [method, url] of [['POST', '/api/model-lock/setup'], ['POST', '/api/model-lock/unlock'], ['POST', '/api/model-lock/lock'], ['POST', '/api/model-lock/change-password'], ['GET', '/api/model-lock/status']]) {
      const r = await raw(url, { method, body: method === 'GET' ? undefined : JSON.stringify({ password: 'anything' }) });
      assert(r.status === 404, `${method} ${url} should be gone (got ${r.status})`);
    }
    const modelsRes = await raw('/api/models');
    assert(modelsRes.status === 200, 'models API open without any password');
    console.log('✓ no password: app & model APIs open, legacy lock endpoints removed, templates available');

    // 2. 添加供应商校验
    let r = await raw('/api/connections', { method: 'POST', body: JSON.stringify({ provider: 'deepseek', base_url: 'https://api.deepseek.com/v1', model_ids: ['deepseek-chat'] }) });
    let j = await r.json();
    assert(r.status === 400 && j.code === 'API_KEY_REQUIRED', 'template requires api key');
    r = await raw('/api/connections', { method: 'POST', body: JSON.stringify({ provider: 'deepseek', api_key: 'sk-test-1234', model_ids: [] }) });
    j = await r.json();
    assert(r.status === 400 && j.code === 'MODELS_REQUIRED', 'at least one model to enable required');
    r = await raw('/api/connections', { method: 'POST', body: JSON.stringify({ provider: 'custom', model_ids: ['my-model'] }) });
    j = await r.json();
    assert(r.status === 400 && j.code === 'BASE_URL_REQUIRED', 'custom endpoint requires base url');
    console.log('✓ provider create validation (key / models / base url)');

    // 3. 添加 DeepSeek 供应商并勾选两个模型
    const conn = await req('/api/connections', { method: 'POST', body: JSON.stringify({
      provider: 'deepseek', base_url: 'https://api.deepseek.com/v1', api_key: 'sk-test-1234',
      model_ids: ['deepseek-chat', 'deepseek-reasoner'],
    }) });
    assert(conn.id && conn.name === 'DeepSeek 深度求索', 'connection created with template name');
    assert(conn.keyHint === '****1234' && conn.hasKey === true && conn.keyEncrypted === true, 'key masked on response');
    assert(!JSON.stringify(conn).includes('sk-test-1234'), 'plaintext key never returned');
    const enabledNames = conn.models.filter((m) => m.enabled).map((m) => m.model_id).sort();
    assert(enabledNames.join(',') === 'deepseek-chat,deepseek-reasoner', 'two models enabled');
    const disabledNames = conn.models.filter((m) => !m.enabled).map((m) => m.model_id);
    assert(disabledNames.length === 0, 'deepseek template has exactly these two models');

    // 数据库静态检查：连接密钥加密、模型行归属连接、无密码表
    const ro = new DatabaseSync(path.join(DATA, 'agent-studio.sqlite'), { readOnly: true });
    const cRow = ro.prepare('SELECT api_key FROM connections WHERE id = ?').get(conn.id);
    assert(cRow.api_key.startsWith('enc:v1:') && !cRow.api_key.includes('sk-test-1234'), 'api key encrypted at rest (AES-256-GCM)');
    const mRows = ro.prepare('SELECT * FROM models WHERE connection_id = ? ORDER BY model_id').all(conn.id);
    assert(mRows.length === 2 && mRows.every((m) => m.enabled === 1), 'model rows created & linked');
    assert(mRows.map((m) => m.model_id).sort().join(',') === 'deepseek-chat,deepseek-reasoner', 'model rows store selected model ids');
    assert(!mRows.some((m) => JSON.stringify(m).includes('sk-test-1234')), 'key not duplicated in model rows');
    const lockTables = ro.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('model_lock','app_lock')").all();
    assert(lockTables.length === 0, 'no password tables remain');
    ro.close();
    assert(fs.existsSync(path.join(DATA, '.master.key')), 'master key file created');

    let boot2 = await req('/api/bootstrap');
    assert(boot2.connections.length === 1 && boot2.connections[0].models.filter((m) => m.enabled).length === 2, 'bootstrap exposes connection & enabled models');
    assert(boot2.models.filter((m) => !m.is_demo && m.enabled).length === 2, 'bootstrap models include enabled rows');
    assert(!JSON.stringify(boot2).includes('sk-test-1234'), 'bootstrap never leaks plaintext key');
    console.log('✓ add provider + enable multiple models + encrypted storage');

    // 4. 在供应商卡片上勾选 / 停用模型，追加自定义模型
    let updated = await req(`/api/connections/${conn.id}/models`, { method: 'PUT', body: JSON.stringify({ model_ids: ['deepseek-chat'] }) });
    assert(updated.models.find((m) => m.model_id === 'deepseek-reasoner').enabled === false, 'unchecked model disabled');
    boot2 = await req('/api/bootstrap');
    const reasonerRow = boot2.models.find((m) => m.model_id === 'deepseek-reasoner');
    assert(reasonerRow && reasonerRow.enabled === 0, 'disabled model row kept with enabled=0');
    updated = await req(`/api/connections/${conn.id}/models`, { method: 'PUT', body: JSON.stringify({ model_ids: ['deepseek-chat', 'deepseek-v3-custom'] }) });
    assert(updated.models.find((m) => m.model_id === 'deepseek-v3-custom')?.enabled === true, 'custom model enabled');
    assert(updated.models.find((m) => m.model_id === 'deepseek-v3-custom')?.isCustom === true, 'custom model flagged');
    // 全部取消启用（卡片上取消最后一个模型）
    updated = await req(`/api/connections/${conn.id}/models`, { method: 'PUT', body: JSON.stringify({ model_ids: [] }) });
    assert(updated.models.every((m) => !m.enabled), 'all models can be disabled from card');
    updated = await req(`/api/connections/${conn.id}/models`, { method: 'PUT', body: JSON.stringify({ model_ids: ['deepseek-chat', 'deepseek-reasoner'] }) });
    assert(updated.models.filter((m) => m.enabled).length === 2, 're-enable models works');
    console.log('✓ toggle models on card, custom model id, disable all & re-enable');

    // 5. 编辑供应商：掩码沿用原密钥 / 改名同步模型行名 / 清除密钥 / 重新填写
    let edit = await req(`/api/connections/${conn.id}`, { method: 'PUT', body: JSON.stringify({ api_key: '****1234', name: 'DeepSeek 主力', model_ids: ['deepseek-chat', 'deepseek-reasoner'] }) });
    assert(edit.name === 'DeepSeek 主力' && edit.hasKey && edit.keyHint === '****1234', 'masked key preserved on edit');
    edit = await req(`/api/connections/${conn.id}`, { method: 'PUT', body: JSON.stringify({ api_key: '****1234', name: 'DeepSeek 主力' }) });
    assert(edit.models.find((m) => m.model_id === 'deepseek-chat').name === 'DeepSeek 主力 · deepseek-chat', 'model row names follow connection rename');
    edit = await req(`/api/connections/${conn.id}`, { method: 'PUT', body: JSON.stringify({ clear_key: true }) });
    assert(edit.hasKey === false && edit.models.length > 0, 'clear_key removes stored key but keeps models');
    // 已无密钥且未显式 clear_key 时，再保存需要重新填写 Key
    r = await raw(`/api/connections/${conn.id}`, { method: 'PUT', body: JSON.stringify({ name: 'DeepSeek 主力' }) });
    j = await r.json();
    assert(r.status === 400 && j.code === 'API_KEY_REQUIRED', 'saving key-required provider without key is rejected');
    // 保存时启用模型不能为空
    r = await raw(`/api/connections/${conn.id}`, { method: 'PUT', body: JSON.stringify({ api_key: 'sk-restore-5678', model_ids: [] }) });
    j = await r.json();
    assert(r.status === 400 && j.code === 'MODELS_REQUIRED', 'at least one model must stay enabled when editing');
    edit = await req(`/api/connections/${conn.id}`, { method: 'PUT', body: JSON.stringify({ api_key: 'sk-restore-5678' }) });
    assert(edit.hasKey && edit.keyHint === '****5678', 'new key stored encrypted again');
    console.log('✓ edit provider: keep masked key, rename, clear & restore key');

    // 6. 连接测试校验（不发起外网请求）
    let t = await req('/api/connections/test', { method: 'POST', body: JSON.stringify({ provider: 'deepseek', base_url: 'https://api.deepseek.com/v1', model_id: '' }) });
    assert(t.ok === false && /模型/.test(t.message), 'draft test needs a model');
    t = await req('/api/connections/test', { method: 'POST', body: JSON.stringify({ provider: 'deepseek', base_url: 'https://api.deepseek.com/v1', model_id: 'deepseek-chat' }) });
    assert(t.ok === false && /API Key/.test(t.message), 'draft test requires key for template');
    t = await req('/api/connections/test', { method: 'POST', body: JSON.stringify({ provider: 'custom', base_url: '', model_id: 'm1' }) });
    assert(t.ok === false, 'draft test requires base url');
    console.log('✓ connection test parameter validation');

    // 先移除 DeepSeek 连接（后续调度只走本地/演示模型，避免外网请求）
    await req(`/api/connections/${conn.id}`, { method: 'DELETE' });
    let bootGone = await req('/api/bootstrap');
    assert(bootGone.connections.length === 0 && bootGone.models.length === 1, 'delete provider removes its models');
    console.log('✓ delete provider removes its models');

    // 7. 本地供应商（免 Key）与停用模型回退演示模型
    const local = await req('/api/connections', { method: 'POST', body: JSON.stringify({ provider: 'ollama', model_ids: ['qwen3:8b'] }) });
    assert(local.hasKey === false && local.base_url === 'http://127.0.0.1:11434/v1', 'local provider needs no key');
    const localRow = (await req('/api/bootstrap')).models.find((m) => m.connection_id === local.id);
    const role = await req('/api/roles', { method: 'POST', body: JSON.stringify({ name: '本地模型专员', code: 'local-qa', system_prompt: '你是测试岗位', model_id: localRow.id }) });
    await req(`/api/connections/${local.id}/models`, { method: 'PUT', body: JSON.stringify({ model_ids: [] }) });
    const wfId = boot.workflows[0].id;
    const disp = await req(`/api/workflows/${wfId}/dispatch`, { method: 'POST', body: JSON.stringify({ text: '@本地模型专员 你好', mode: 'manual', locale: 'zh' }) });
    assert(disp.outputs.length === 1 && disp.outputs[0].meta.demo === true, 'disabled bound model falls back to demo model');
    assert(/演示模式输出/.test(disp.outputs[0].content), 'fallback output is demo reply');
    // 删除供应商：模型行移除，绑定岗位回退演示模型
    const del = await req(`/api/connections/${local.id}`, { method: 'DELETE' });
    assert(del.ok === true, 'delete connection');
    const roleAfter = (await req('/api/roles')).find((x) => x.id === role.id);
    assert(roleAfter.model_id === 'model_demo', 'roles rebound to demo after provider delete');
    await req(`/api/roles/${role.id}`, { method: 'DELETE' });
    console.log('✓ local provider without key, disabled model fallback & provider delete rebinds roles');

    // 8. Roles CRUD
    const role2 = await req('/api/roles', { method: 'POST', body: JSON.stringify({ name: '安全审计', code: 'security', system_prompt: '你是安全审计员' }) });
    assert(role2.id && role2.enabled === 1, 'role create');
    await req(`/api/roles/${role2.id}`, { method: 'PUT', body: JSON.stringify({ enabled: false }) });
    await req(`/api/roles/${role2.id}`, { method: 'DELETE' });
    console.log('✓ role CRUD');

    // 10. Dispatch auto & @mention & RAG
    const d1 = await req(`/api/workflows/${wfId}/dispatch`, { method: 'POST', body: JSON.stringify({ text: '帮我规划一个待办清单应用，需要前端和测试用例', mode: 'auto', locale: 'zh' }) });
    assert(d1.outputs.length >= 2 && d1.outputs.every((o) => o.content.length > 50), 'auto dispatch outputs');
    const d2 = await req(`/api/workflows/${wfId}/dispatch`, { method: 'POST', body: JSON.stringify({ text: '@文档专员 整理周报', mode: 'manual', locale: 'zh' }) });
    assert(d2.outputs.length === 1 && d2.outputs[0].role.code === 'writer', '@mention dispatch');
    // 10.1 岗位流程图：flow_layout 持久化，按节点纵向位置决定交接顺序，产出后自动 @ 下一岗位
    const pmRole = boot.roles.find((r) => r.code === 'pm');
    const archRole = boot.roles.find((r) => r.code === 'architect');
    // 模拟流程图布局：架构师在 y=20（上方），产品经理在 y=240（下方）→ 交接顺序应为 架构师 → 产品经理
    const layoutPayload = { [pmRole.id]: { x: 30, y: 240 }, [archRole.id]: { x: 30, y: 20 } };
    const wfSaved = await req(`/api/workflows/${wfId}`, { method: 'PUT', body: JSON.stringify({ flow_layout: layoutPayload, role_ids: [pmRole.id, archRole.id] }) });
    assert(JSON.parse(wfSaved.flow_layout)[archRole.id].y === 20 && JSON.parse(wfSaved.role_ids).length === 2, 'flow_layout & role_ids persisted');
    const flowRun = await req(`/api/workflows/${wfId}/dispatch`, {
      method: 'POST', body: JSON.stringify({ text: '梳理登录模块的交接流程', mode: 'manual', locale: 'zh', targetRoleIds: [pmRole.id, archRole.id] }),
    });
    assert(flowRun.outputs.length === 2 && flowRun.outputs[0].role.id === archRole.id && flowRun.outputs[1].role.id === pmRole.id, 'dispatch order follows flowchart top-to-bottom');
    const [f0, f1] = flowRun.outputs;
    assert(f0.meta.handoffTo?.id === pmRole.id && f0.content.includes(`@${pmRole.name}`), 'first role auto-mentions next role');
    assert(f1.meta.handoffFrom?.id === archRole.id && f1.meta.chainDone === true, 'second role records handoff source and chain end');
    assert(f1.meta.handoffTo == null && f1.meta.step === 2 && f1.meta.total === 2, 'handoff meta step/total');
    console.log('✓ flowchart layout order + auto @handoff between roles');
    await req(`/api/workflows/${wfId}`, { method: 'PUT', body: JSON.stringify({ flow_layout: {} }) });

    const msgs = await req(`/api/workflows/${wfId}/messages`);
    assert(msgs.length === 1 + 1 + disp.outputs.length + 1 + d1.outputs.length + 1 + d2.outputs.length + 1 + flowRun.outputs.length, 'message persistence');
    console.log(`✓ dispatch (auto=${d1.outputs.length}, @mention=1) & persistence`);

    // 11. Skills install + import
    const sk = boot.skills.find((s) => !s.installed);
    await req(`/api/skills/${sk.id}`, { method: 'PUT', body: JSON.stringify({ installed: true, enabled: true }) });
    const fd = new FormData();
    fd.append('files', new Blob(['# 自定义技能\n\n## 执行步骤\n1. 检查输入\n'], { type: 'text/markdown' }), 'my-skill.md');
    const imp = await req('/api/skills/import', { method: 'POST', body: fd });
    assert(imp.imported.length === 1, 'skill import');
    console.log('✓ skill install & SKILL.md import');

    // 12. Knowledge base + zip upload + RAG
    const kb = await req('/api/knowledge-bases', { method: 'POST', body: JSON.stringify({ name: '财务报销制度', description: '差旅与发票规范' }) });
    const zip = new AdmZip();
    zip.addFile('报销规范.md', Buffer.from('# 差旅报销\n\n单程超过 500 元需提前审批，发票需在 30 天内提交。', 'utf8'));
    zip.addFile('流程说明.txt', Buffer.from('报销单由部门经理审批后交财务复核。', 'utf8'));
    const fd2 = new FormData();
    fd2.append('files', new Blob([zip.toBuffer()], { type: 'application/zip' }), 'finance-pack.zip');
    const up = await req(`/api/knowledge-bases/${kb.id}/upload`, { method: 'POST', body: fd2 });
    assert(up.added.length === 1 && up.failed.length === 0, 'zip upload parse');
    const docs = await req('/api/knowledge-docs');
    assert(docs.some((d) => d.kb_id === kb.id && d.chunk_count >= 1), 'docs indexed');
    const d3 = await req(`/api/workflows/${wfId}/dispatch`, { method: 'POST', body: JSON.stringify({ text: '差旅发票超过500元怎么报销？', targetRoleIds: [boot.roles[0].id], locale: 'zh' }) });
    assert(d3.outputs[0].meta.sources.length > 0, 'RAG sources injected');
    console.log('✓ knowledge base, zip pack parsing & RAG retrieval');

    // 13. Settings persistence (no password fields)
    await req('/api/settings', { method: 'PUT', body: JSON.stringify({ fontSize: 16, surfaceColor: 'blue', fontColor: 'white', style: 'contrast', locale: 'en' }) });
    const st3 = await req('/api/settings');
    assert(st3.fontSize === 16 && st3.surfaceColor === 'blue' && st3.fontColor === 'white' && st3.style === 'contrast' && st3.locale === 'en', 'settings persistence');
    assert(!JSON.stringify(st3).toLowerCase().includes('password'), 'no password material in settings');
    console.log('✓ settings persistence');

    // 12. 本地日志：界面错误上报写入 server.log，密钥脱敏，服务日志包含启动信息
    await req('/api/logs/client', {
      method: 'POST',
      body: JSON.stringify({ level: 'error', kind: 'window.onerror', message: 'test boom sk-test-1234567890', source: 'app.js:1:1', stack: 'Error: boom\n at app.js:1:1', componentStack: 'in App' }),
    });
    await wait(150);
    const logFile = path.join(DATA, 'logs', 'server.log');
    assert(fs.existsSync(logFile), 'server.log created');
    const logText = fs.readFileSync(logFile, 'utf8');
    assert(logText.includes('[server] HTTP listening on') || logText.includes('PolyCanto API listening'), 'server startup logged');
    assert(logText.includes('[ERROR] [server:ui]') && logText.includes('window.onerror: test boom'), 'client error logged with ui tag');
    assert(logText.includes('componentStack: in App'), 'component stack logged');
    assert(!logText.includes('sk-test-1234567890') && logText.includes('sk-****'), 'secrets redacted in logs');
    console.log('✓ logging: server.log captures startup, client errors & redacts keys');
  } finally {
    srv.kill();
    await wait(300);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  // 14. 旧版数据库迁移：每行一个模型（含明文旧 Key）→ 自动生成供应商连接并加密
  const DATA2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-legacy-'));
  const PORT2 = 17894;
  try {
    const old = new DatabaseSync(path.join(DATA2, 'agent-studio.sqlite'));
    old.exec(`
      CREATE TABLE models (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL DEFAULT 'custom',
        base_url TEXT NOT NULL DEFAULT '', api_key TEXT NOT NULL DEFAULT '', model_id TEXT NOT NULL DEFAULT '',
        temperature REAL NOT NULL DEFAULT 0.7, max_tokens INTEGER NOT NULL DEFAULT 2048,
        is_demo INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO settings(key,value) VALUES ('locale','"zh"');
      INSERT INTO models VALUES ('model_demo','演示大脑 · 本地模拟','demo','local://demo','','demo-reasoner',0.7,2048,1,1,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
      INSERT INTO models VALUES ('m_old1','DeepSeek 深度求索 · deepseek-chat','deepseek','https://api.deepseek.com/v1','sk-legacy-9999','deepseek-chat',0.7,2048,0,1,'2026-01-02T00:00:00.000Z','2026-01-02T00:00:00.000Z');
      INSERT INTO models VALUES ('m_old2','DeepSeek 深度求索 · deepseek-reasoner','deepseek','https://api.deepseek.com/v1','sk-legacy-9999','deepseek-reasoner',0.7,2048,0,0,'2026-01-02T00:00:00.000Z','2026-01-02T00:00:00.000Z');
      CREATE TABLE model_lock (id INTEGER PRIMARY KEY, password_hash TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO model_lock VALUES (1,'scrypt$legacy$hash','2026-01-01T00:00:00.000Z');
      CREATE TABLE app_lock (id INTEGER PRIMARY KEY, password_hash TEXT NOT NULL, updated_at TEXT NOT NULL);
    `);
    old.close();
    const srv2 = startServer(PORT2, DATA2);
    try {
      for (let i = 0; i < 40; i++) {
        try { await fetch(`http://127.0.0.1:${PORT2}/api/health`); break; } catch { await wait(150); }
      }
      const b2 = await (await fetch(`http://127.0.0.1:${PORT2}/api/bootstrap`)).json();
      assert(b2.connections.length === 1, 'legacy model rows grouped into one provider connection');
      const c2 = b2.connections[0];
      assert(c2.name === 'DeepSeek 深度求索' && c2.provider === 'deepseek' && c2.keyHint === '****9999', 'legacy connection name & masked key');
      assert(c2.models.filter((m) => m.enabled).map((m) => m.model_id).join(',') === 'deepseek-chat', 'legacy enabled/disabled state preserved');
      assert(b2.models.filter((m) => !m.is_demo).every((m) => m.connection_id === c2.id), 'legacy rows linked to connection');
      const rb = new DatabaseSync(path.join(DATA2, 'agent-studio.sqlite'), { readOnly: true });
      const stored = rb.prepare('SELECT api_key FROM connections WHERE id = ?').get(c2.id);
      assert(stored.api_key.startsWith('enc:v1:') && !stored.api_key.includes('sk-legacy-9999'), 'legacy plaintext key encrypted during migration');
      const lock2 = rb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('model_lock','app_lock')").all();
      assert(lock2.length === 0, 'legacy password tables dropped on migration');
      rb.close();
      console.log('✓ legacy DB migration: model rows → provider connection, key encrypted, password tables dropped');
    } finally {
      srv2.kill();
      await wait(300);
    }
  } finally {
    try { fs.rmSync(DATA2, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  console.log('\nALL SMOKE TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
