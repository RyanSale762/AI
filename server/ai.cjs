const { all, run, now, uid, log, MODEL_SELECT_SQL } = require('./db.cjs');
const { chunkText, searchChunks } = require('./files.cjs');
const { decryptSecret } = require('./crypto.cjs');

// 模型密钥在数据库中为 AES-256-GCM 密文；调用前解密。_plainKey 仅用于未落库的测试草稿
function resolvePlainKey(model) {
  if (model && typeof model._plainKey === 'string') return model._plainKey;
  return decryptSecret(model?.api_key || '');
}

function safeJson(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}

function getKnowledgeChunks(kbIds, query, limit = 5) {
  let docs;
  if (Array.isArray(kbIds) && kbIds.length) {
    const marks = kbIds.map(() => '?').join(',');
    docs = all(`SELECT d.*, k.name AS kb_name FROM knowledge_docs d JOIN knowledge_bases k ON k.id=d.kb_id WHERE d.kb_id IN (${marks})`, kbIds);
  } else {
    docs = all('SELECT d.*, k.name AS kb_name FROM knowledge_docs d JOIN knowledge_bases k ON k.id=d.kb_id');
  }
  const chunks = [];
  for (const d of docs) {
    for (const [i, content] of chunkText(d.content).entries()) {
      chunks.push({ content, source: `${d.kb_name} / ${d.filename}#${i + 1}`, kb_id: d.kb_id });
    }
  }
  return searchChunks(chunks, query, limit);
}

function buildPrompt(role, skills, chunks, locale, handoffTo) {
  const parts = [role.system_prompt || '你是一个专业的 AI 助手。'];
  if (skills.length) {
    parts.push('\n# 已装载技能（按技能规范执行）\n' + skills.map((s) => `## ${s.name}\n${s.content}`).join('\n\n'));
  }
  if (chunks.length) {
    parts.push('\n# 知识库参考资料（仅依据以下资料回答相关事实，标注来源）\n' +
      chunks.map((c, i) => `[${i + 1}] 来源：${c.source}\n${c.content}`).join('\n\n'));
  }
  if (handoffTo?.name) {
    parts.push(locale === 'en'
      ? `\n# Handoff\nThis step belongs to a multi-role workflow. When you finish, your output is handed over to the next role @${handoffTo.name}. Close with a short handoff note: key results delivered and what the next role should continue with.`
      : `\n# 协作交接\n本环节属于多岗位流程。完成工作后你的产出会自动交接给下一岗位 @${handoffTo.name}；请在结尾用一两句话做好交接说明：已完成的要点、交付物，以及下一岗位需要继续推进的事项。`);
  }
  parts.push(locale === 'en' ? '\nRespond in English unless the user writes in Chinese.' : '\n默认使用简体中文回复，除非用户使用其他语言。');
  return parts.join('\n');
}

// 流程交接顺序：按「岗位流程图」中的位置自上而下（y 升序，其次 x 升序）；未参与布局的岗位排在后面
function roleLabelOf(role, locale) {
  return locale === 'en' ? (role.name_en || role.name) : role.name;
}
function flowSortKey(role, layout) {
  const p = layout && layout[role.id];
  if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
    return [0, Number(p.y), Number(p.x), Number(role.sort_order || 0)];
  }
  return [1, 0, 0, Number(role.sort_order || 0)];
}
function sortByFlow(list, workflow) {
  let layout = {};
  try { layout = JSON.parse(workflow?.flow_layout || '{}') || {}; } catch { layout = {}; }
  return [...list].sort((a, b) => {
    const ka = flowSortKey(a, layout), kb = flowSortKey(b, layout);
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2] || ka[3] - kb[3];
  });
}

function demoReply(role, userText, context) {
  const code = role.code || 'coordinator';
  const topic = String(userText || '').split(/\n\n---\s/)[0].replace(/\s+/g, ' ').trim().slice(0, 120);
  const short = topic.length > 60 ? topic.slice(0, 60) + '…' : topic;
  const refs = context.chunks.length ? `\n\n> 参考知识库：${context.chunks.map((c) => c.source).join('、')}` : '';
  const skillNote = context.skills.length ? `\n> 应用技能：${context.skills.map((s) => s.name).join('、')}` : '';
  const tail = `\n\n_（演示模式输出 · 在「模型配置」接入真实 API 后即可获得真实模型推理）_${skillNote}${refs}`;

  const roleOutputs = {
    coordinator: `### 任务拆解与协作计划\n**目标**：${short}\n\n| 阶段 | 负责岗位 | 交付物 |\n| --- | --- | --- |\n| 1 | 产品经理 | 需求清单与验收标准 |\n| 2 | 系统架构师 | 技术方案与模块划分 |\n| 3 | 前端 / 后端工程师 | 实现方案与关键代码 |\n| 4 | 测试工程师 | 用例与风险清单 |\n\n**协作约定**：先定范围再实现，每个阶段产出需可验收。`,
    pm: `### 需求分析 · ${short}\n\n**核心目标**：明确用户场景与可交付范围。\n\n| 优先级 | 功能项 | 验收标准 |\n| --- | --- | --- |\n| P0 | 主流程可用 | 输入→处理→输出闭环无阻断 |\n| P0 | 数据持久化 | 关闭重开后数据不丢失 |\n| P1 | 异常处理 | 空输入/错误输入有明确提示 |\n| P2 | 多语言与主题 | 中英切换、亮暗主题即时生效 |\n\n**边界条件**：空数据、超长文本、重复提交、网络失败。`,
    architect: `### 技术方案 · ${short}\n\n**分层设计**：\n1. 表现层：组件化 UI + 状态管理，主题变量驱动样式\n2. 应用层：流程调度器，负责岗位编排与上下文传递\n3. 数据层：本地 SQLite（WAL 模式），参数化查询 + 外键约束\n4. 集成层：OpenAI 兼容协议适配，统一超时与错误重试\n\n**关键决策**：数据与密钥全部留在本地；模型调用抽象为统一接口，便于切换供应商。\n\n**风险**：外部 API 限流/不可用 → 提供离线演示模式与重试提示。`,
    frontend: `### 前端实现要点 · ${short}\n\n- 组件拆分：导航侧栏、工作对话区、岗位面板、设置弹窗\n- 交互：消息流式占位、@岗位选择、快捷键触发、即时语言切换\n- 样式：CSS 变量统一字号与主题色，支持亮/暗风格\n- 可访问性：语义化标签、键盘可达、对比度校验\n\n\`\`\`jsx\n// 任务下发示例\nasync function dispatch(text, roleIds) {\n  return api.post('/api/workflows/' + workflowId + '/dispatch', { text, roleIds });\n}\n\`\`\``,
    backend: `### 服务端实现要点 · ${short}\n\n- REST API：资源化路由 + 统一错误码\n- 数据库：所有查询使用参数绑定，避免 SQL 注入\n- 文件：上传大小与类型校验，解压路径防穿越\n- 安全：API Key 仅本地存储、界面掩码展示\n\n\`\`\`js\nconst row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id);\nif (!row) return res.status(404).json({ error: 'NOT_FOUND' });\n\`\`\``,
    tester: `### 测试方案 · ${short}\n\n| 用例 | 步骤 | 预期结果 |\n| --- | --- | --- |\n| P0-01 | 正常下发任务 | 指定岗位产出并持久化 |\n| P0-02 | 关闭重开应用 | 流程与消息完整恢复 |\n| P1-01 | 空内容发送 | 拦截并提示，不产生空消息 |\n| P1-02 | 错误 API Key | 显示明确错误，不崩溃 |\n| P1-03 | 上传损坏 zip | 提示解析失败，保留其他文件 |\n\n**回归范围**：角色绑定、技能开关、知识库检索、双语切换。`,
    analyst: `### 分析视角 · ${short}\n\n**建议指标**：任务完成率、平均响应时长、岗位参与度、知识库命中率。\n\n**口径说明**：\n- 完成率 = 有岗位产出且无错误的任务数 / 总下发任务数\n- 命中率 = 检索到相关知识片段的任务数 / 已绑定知识库的任务数\n\n**下一步**：先采集一周基线数据，再识别高频失败岗位与知识缺口。`,
    writer: `### 文档输出 · ${short}\n\n**摘要**：围绕「${short}」已完成信息归集，形成可交付文档骨架。\n\n**行动项**\n\n| 事项 | 负责人 | 截止 |\n| --- | --- | --- |\n| 确认范围与验收标准 | 产品经理 | T+1 |\n| 输出技术方案 | 架构师 | T+2 |\n| 完成自测与回归 | 测试工程师 | T+4 |\n\n_（演示模式输出 · 接入真实模型后可自动润色为正式文档）_`,
  };
  const body = roleOutputs[code] || `### ${role.name} · 工作产出\n\n针对「${short}」，依据岗位职责给出结构化建议：\n\n1. 明确目标与约束\n2. 拆解可执行步骤\n3. 标注风险与验收标准`;
  return body + (code === 'writer' ? '' : tail);
}

async function callModel(model, { role, userText, history, skills, chunks, locale, handoffTo = null }) {
  const started = Date.now();
  const system = buildPrompt(role, skills, chunks, locale, handoffTo);
  const messages = [
    { role: 'system', content: system },
    ...history.slice(-12).map((m) => ({
      role: m.sender_type === 'user' ? 'user' : 'assistant',
      content: m.content,
    })),
    { role: 'user', content: userText },
  ];

  if (model.is_demo || model.provider === 'demo' || !model.base_url) {
    return {
      content: demoReply(role, userText, { skills, chunks }),
      demo: true,
      latencyMs: 260 + Math.floor(Math.random() * 280),
      tokens: 0,
    };
  }

  let apiKey = '';
  try { apiKey = resolvePlainKey(model); } catch (e) {
    return { content: `> **模型调用失败**：${e.message}\n>\n> 请到「模型配置」重新填写 API Key。`, error: true, latencyMs: Date.now() - started, tokens: 0 };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const url = model.base_url.replace(/\/+$/, '') + '/chat/completions';
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model.model_id,
        messages,
        temperature: model.temperature ?? 0.7,
        max_tokens: model.max_tokens ?? 2048,
      }),
      signal: controller.signal,
    });
    const raw = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 240)}`);
    const data = JSON.parse(raw);
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('模型返回内容为空');
    return {
      content,
      demo: false,
      latencyMs: Date.now() - started,
      tokens: data.usage?.total_tokens || 0,
    };
  } catch (err) {
    return {
      content: `> **模型调用失败**：${err.name === 'AbortError' ? '请求超时（60s）' : err.message}\n>\n> 请检查「模型配置」中的 Base URL、API Key 与模型名称，或切换到演示模式继续体验。`,
      error: true,
      latencyMs: Date.now() - started,
      tokens: 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function testModel(model) {
  if (model.is_demo || model.provider === 'demo') return { ok: true, message: '演示模式可用（本地模拟，无需网络）' };
  if (!model.base_url || !model.model_id) return { ok: false, message: '请填写 Base URL 与模型名称' };
  let apiKey = '';
  try { apiKey = resolvePlainKey(model); } catch (e) { return { ok: false, message: e.message }; }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const url = model.base_url.replace(/\/+$/, '') + '/chat/completions';
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(url, {
      method: 'POST', headers, signal: controller.signal,
      body: JSON.stringify({ model: model.model_id, messages: [{ role: 'user', content: 'Ping. Reply with OK only.' }], max_tokens: 16 }),
    });
    const raw = await res.text();
    if (!res.ok) return { ok: false, message: `HTTP ${res.status}: ${raw.slice(0, 200)}` };
    const data = JSON.parse(raw);
    return { ok: true, message: `连接成功 · ${data.choices?.[0]?.message?.content?.trim().slice(0, 60) || 'OK'} · ${Date.now() - started}ms` };
  } catch (err) {
    return { ok: false, message: err.name === 'AbortError' ? '连接超时（15s）' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

function pickRoles(text, roles) {
  const lower = text.toLowerCase();
  const keywords = {
    coordinator: ['协调', '计划', '分工', '编排', '汇总', 'plan', 'coordinate'],
    pm: ['需求', '产品', '功能', '用户故事', 'prd', 'requirement', 'feature'],
    architect: ['架构', '技术', '设计', '数据库', '接口', 'api', 'architecture', 'design'],
    frontend: ['前端', '界面', '页面', 'ui', 'react', 'vue', '样式', 'frontend'],
    backend: ['后端', '服务', '接口', 'sql', '数据库', 'server', 'backend'],
    tester: ['测试', '用例', '验收', '缺陷', 'test', 'qa', 'bug'],
    analyst: ['数据', '分析', '指标', '统计', 'data', 'analytics', 'metric'],
    writer: ['文档', '周报', '纪要', '邮件', '文案', '总结', 'report', 'doc', 'email'],
  };
  const scored = roles.map((r) => {
    let score = 0;
    for (const kw of keywords[r.code] || []) if (lower.includes(kw)) score += 2;
    if (r.code === 'coordinator') score += 0.5;
    return { r, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const picked = scored.slice(0, 3).map((x) => x.r);
  if (!picked.find((r) => r.code === 'coordinator')) {
    const coord = roles.find((r) => r.code === 'coordinator');
    if (coord) picked.unshift(coord);
  }
  return picked.slice(0, 4);
}

async function dispatch({ workflow, text, targetRoleIds, mode, locale }) {
  const roles = all('SELECT * FROM roles WHERE enabled = 1 ORDER BY sort_order');
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  // 模型行已关联供应商连接（含 Base URL / API Key）；停用的模型不参与调度，自动回退到其它启用模型或演示模型
  const modelRows = all(MODEL_SELECT_SQL + ' ORDER BY m.is_demo ASC, m.created_at ASC');
  const models = new Map(modelRows.map((m) => [m.id, m]));
  const fallbackModel = modelRows.find((m) => m.enabled);
  // 最多装载 16 个已启用技能，并控制总字数，避免提示词过长
  const skills = [];
  let skillBudget = 18000;
  for (const s of all('SELECT * FROM skills WHERE installed = 1 AND enabled = 1')) {
    if (skills.length >= 16) break;
    const len = String(s.content || '').length;
    if (skills.length && len > skillBudget) break;
    skills.push(s);
    skillBudget -= len;
  }
  const chunks = getKnowledgeChunks(safeJson(workflow.kb_ids, []), text, 5);
  const history = all('SELECT * FROM messages WHERE workflow_id = ? ORDER BY created_at DESC LIMIT 16', [workflow.id]).reverse();

  const mentions = [...text.matchAll(/@([^\s@]+)/g)].map((m) => m[1]);
  let selected = [];
  if (mentions.length) {
    selected = roles.filter((r) => mentions.some((m) =>
      r.name.includes(m) || (r.name_en || '').toLowerCase().includes(m.toLowerCase()) || r.code.toLowerCase().includes(m.toLowerCase())));
  }
  if (!selected.length && Array.isArray(targetRoleIds) && targetRoleIds.length) {
    selected = targetRoleIds.map((id) => roleMap.get(id)).filter(Boolean);
  }
  if (!selected.length) {
    selected = mode === 'auto' || workflow.mode === 'auto' ? pickRoles(text, roles) : [roles.find((r) => r.code === 'coordinator') || roles[0]].filter(Boolean);
  }
  if (!selected.length) throw new Error('没有可用的岗位，请先在「岗位分配」启用至少一个岗位');

  // 按岗位流程图的顺序依次处理：前一个岗位产出后自动 @ 下一个岗位交接工作
  selected = sortByFlow(selected, workflow);
  const total = selected.length;
  const outputs = [];
  for (let idx = 0; idx < total; idx += 1) {
    const role = selected[idx];
    const prevRole = idx > 0 ? selected[idx - 1] : null;
    const nextRole = idx < total - 1 ? selected[idx + 1] : null;
    const roleName = roleLabelOf(role, locale);
    const nextName = nextRole ? roleLabelOf(nextRole, locale) : '';
    const prevName = prevRole ? roleLabelOf(prevRole, locale) : '';
    let model = models.get(role.model_id);
    if (!model || !model.enabled) model = fallbackModel;
    if (!model) throw new Error('没有可用的模型，请先在「模型配置」添加模型供应商并启用模型');
    const lastOutput = outputs[outputs.length - 1];
    const contextText = lastOutput
      ? (locale === 'en'
        ? `\n\n--- Handoff from @${prevName} (previous step output below; continue from it) ---\n${outputs.map((o) => `[${roleLabelOf(o.role, locale)}] ${o.content.slice(0, 800)}`).join('\n')}`
        : `\n\n--- 上一岗位 @${prevName} 已完成本环节并向你交接工作（前置产出如下，请在其基础上继续推进）---\n${outputs.map((o) => `[${roleLabelOf(o.role, locale)}] ${o.content.slice(0, 800)}`).join('\n')}`)
      : '';
    const result = await callModel(model, {
      role, userText: text + contextText, history, skills, chunks, locale,
      handoffTo: nextRole ? { name: nextName } : null,
    });
    let content = result.content;
    // 模型若未主动 @ 下一岗位，则自动补上交接说明，确保每次交接都明确 @ 到下一个岗位
    if (nextRole) {
      const mention = `@${nextName}`;
      if (!content.slice(-320).includes(mention)) {
        content += locale === 'en'
          ? `\n\n---\n**${mention}** ${roleName} has finished this step and handed the work over — please take over the next step.`
          : `\n\n---\n**${mention}** 「${roleName}」已完成本环节，请接手下一环节的工作。`;
      }
    }
    const meta = {
      stage: total > 1 ? 'dispatch' : 'single',
      step: idx + 1,
      total,
      modelName: model.name,
      demo: !!result.demo,
      error: !!result.error,
      latencyMs: result.latencyMs,
      tokens: result.tokens,
      sources: chunks.map((c) => c.source),
      skills: skills.map((s) => s.name),
      handoffFrom: prevRole ? { id: prevRole.id, name: prevName } : null,
      handoffTo: nextRole ? { id: nextRole.id, name: nextName } : null,
      chainDone: !nextRole && total > 1,
    };
    const msgId = uid('msg');
    const ts = now();
    run('INSERT INTO messages(id,workflow_id,sender_type,role_id,model_id,content,meta,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [msgId, workflow.id, 'assistant', role.id, model.id, content, JSON.stringify(meta), ts]);
    outputs.push({ id: msgId, role, content, meta });
    log('dispatch', `${role.name} <- ${text.slice(0, 60)}`);
  }
  return outputs;
}

module.exports = { callModel, testModel, dispatch, getKnowledgeChunks, buildPrompt };
