// 主流模型服务商模板：选中模板后仅需填写 API Key（本地模型免填）即可连接
// 所有接口均为 OpenAI Chat Completions 兼容协议，便于统一调度
// plaza_url：对应供应商的 AI 广场 / 模型广场入口，前端以高亮链接展示，点击用默认浏览器打开
const PROVIDER_TEMPLATES = [
  // ---- 国际主流 ----
  {
    id: 'openai', name: 'OpenAI', name_en: 'OpenAI', group: 'intl', color: '#10a37f', mark: 'OA',
    base_url: 'https://api.openai.com/v1',
    default_model: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-5', 'gpt-5-mini', 'o3', 'o4-mini'],
    key_placeholder: 'sk-proj-...', key_url: 'https://platform.openai.com/api-keys', requires_key: true,
    plaza_url: 'https://platform.openai.com/docs/models',
  },
  {
    id: 'anthropic', name: 'Anthropic Claude', name_en: 'Anthropic Claude', group: 'intl', color: '#d97757', mark: 'AI',
    base_url: 'https://api.anthropic.com/v1',
    default_model: 'claude-sonnet-4-5',
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    key_placeholder: 'sk-ant-...', key_url: 'https://console.anthropic.com/settings/keys', requires_key: true,
    plaza_url: 'https://console.anthropic.com/',
    note: 'Anthropic 的 OpenAI 兼容端点', note_en: 'Anthropic OpenAI-compatible endpoint',
  },
  {
    id: 'gemini', name: 'Google Gemini', name_en: 'Google Gemini', group: 'intl', color: '#4285f4', mark: 'G',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    default_model: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'],
    key_placeholder: 'AIza...', key_url: 'https://aistudio.google.com/apikey', requires_key: true,
    plaza_url: 'https://aistudio.google.com/',
  },
  {
    id: 'xai', name: 'xAI Grok', name_en: 'xAI Grok', group: 'intl', color: '#111827', mark: 'X',
    base_url: 'https://api.x.ai/v1',
    default_model: 'grok-4',
    models: ['grok-4', 'grok-4-fast-reasoning', 'grok-3', 'grok-3-mini', 'grok-code-fast-1'],
    key_placeholder: 'xai-...', key_url: 'https://console.x.ai', requires_key: true,
    plaza_url: 'https://console.x.ai/',
  },
  {
    id: 'mistral', name: 'Mistral AI', name_en: 'Mistral AI', group: 'intl', color: '#ff7000', mark: 'M',
    base_url: 'https://api.mistral.ai/v1',
    default_model: 'mistral-small-latest',
    models: ['mistral-small-latest', 'mistral-large-latest', 'codestral-latest', 'open-mistral-nemo', 'ministral-8b-latest'],
    key_placeholder: '...', key_url: 'https://console.mistral.ai/api-keys', requires_key: true,
    plaza_url: 'https://console.mistral.ai/',
  },
  {
    id: 'groq', name: 'Groq', name_en: 'Groq', group: 'intl', color: '#f55036', mark: 'GQ',
    base_url: 'https://api.groq.com/openai/v1',
    default_model: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'qwen/qwen3-32b', 'deepseek-r1-distill-llama-70b'],
    key_placeholder: 'gsk_...', key_url: 'https://console.groq.com/keys', requires_key: true,
    plaza_url: 'https://console.groq.com/',
  },
  {
    id: 'openrouter', name: 'OpenRouter', name_en: 'OpenRouter', group: 'intl', color: '#6366f1', mark: 'OR',
    base_url: 'https://openrouter.ai/api/v1',
    default_model: 'openai/gpt-4o-mini',
    models: [
      'openai/gpt-4o-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-flash',
      'deepseek/deepseek-chat', 'meta-llama/llama-3.3-70b-instruct', 'qwen/qwen3-235b-a22b',
    ],
    key_placeholder: 'sk-or-...', key_url: 'https://openrouter.ai/keys', requires_key: true,
    plaza_url: 'https://openrouter.ai/models',
    note: '一个 Key 聚合调用多家模型', note_en: 'One key to call many providers',
  },

  // ---- 国内主流 ----
  {
    id: 'deepseek', name: 'DeepSeek 深度求索', name_en: 'DeepSeek', group: 'cn', color: '#4d6bfe', mark: 'DS',
    base_url: 'https://api.deepseek.com/v1',
    default_model: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    key_placeholder: 'sk-...', key_url: 'https://platform.deepseek.com/api_keys', requires_key: true,
    plaza_url: 'https://platform.deepseek.com/',
  },
  {
    id: 'qwen', name: '通义千问 Qwen', name_en: 'Qwen (DashScope)', group: 'cn', color: '#615ced', mark: 'Q',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    default_model: 'qwen-plus',
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo', 'qwen-long', 'qwen-coder-plus', 'qwen3-max'],
    key_placeholder: 'sk-...', key_url: 'https://bailian.console.aliyun.com/?apiKey=1', requires_key: true,
    plaza_url: 'https://bailian.console.aliyun.com/',
  },
  {
    id: 'zhipu', name: '智谱 GLM', name_en: 'Zhipu GLM', group: 'cn', color: '#3859ff', mark: 'GLM',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    default_model: 'glm-4-flash',
    models: ['glm-4-plus', 'glm-4-flash', 'glm-4-flashx', 'glm-4-air', 'glm-4-long', 'glm-z1-air'],
    key_placeholder: '...', key_url: 'https://open.bigmodel.cn/usercenter/apikeys', requires_key: true,
    plaza_url: 'https://open.bigmodel.cn/',
  },
  {
    id: 'moonshot', name: 'Moonshot Kimi', name_en: 'Moonshot Kimi', group: 'cn', color: '#1f2937', mark: 'K',
    base_url: 'https://api.moonshot.cn/v1',
    default_model: 'kimi-latest',
    models: ['kimi-latest', 'kimi-k2-turbo-preview', 'kimi-k2-0905-preview', 'moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
    key_placeholder: 'sk-...', key_url: 'https://platform.moonshot.cn/console/api-keys', requires_key: true,
    plaza_url: 'https://platform.moonshot.cn/',
  },
  {
    id: 'ark', name: '火山引擎方舟 · 豆包', name_en: 'Volcengine Ark (Doubao)', group: 'cn', color: '#1664ff', mark: '火山',
    base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    default_model: 'doubao-seed-1-6-250615',
    models: [
      'doubao-seed-1-6-250615', 'doubao-seed-1-6-thinking-250715', 'doubao-seed-1-6-flash-250615',
      'doubao-1-5-pro-32k-250115', 'doubao-1-5-lite-32k-250115', 'doubao-pro-32k-241215',
      'deepseek-v3-250324', 'deepseek-r1-250120',
    ],
    key_placeholder: '火山引擎方舟 API Key', key_url: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey', requires_key: true,
    plaza_url: 'https://console.volcengine.com/ark/region:ark+cn-beijing/model',
    note: '火山引擎方舟平台，覆盖豆包 Seed / Pro / Lite；模型 ID 也可填推理接入点 ep-xxx', note_en: 'Volcengine Ark platform (Doubao Seed/Pro/Lite); model ID can also be an endpoint id (ep-xxx)',
  },
  {
    id: 'hunyuan', name: '腾讯混元', name_en: 'Tencent Hunyuan', group: 'cn', color: '#0052d9', mark: 'HY',
    base_url: 'https://api.hunyuan.cloud.tencent.com/v1',
    default_model: 'hunyuan-turbos-latest',
    models: ['hunyuan-turbos-latest', 'hunyuan-turbo-latest', 'hunyuan-large', 'hunyuan-standard'],
    key_placeholder: '...', key_url: 'https://console.cloud.tencent.com/hunyuan/api-key', requires_key: true,
    plaza_url: 'https://console.cloud.tencent.com/hunyuan',
  },
  {
    id: 'qianfan', name: '百度千帆 · 文心', name_en: 'Baidu Qianfan (ERNIE)', group: 'cn', color: '#2932e1', mark: 'BD',
    base_url: 'https://qianfan.baidubce.com/v2',
    default_model: 'ernie-4.5-turbo-32k',
    models: ['ernie-4.5-turbo-128k', 'ernie-4.5-turbo-32k', 'ernie-4.0-8k', 'ernie-speed-128k', 'ernie-lite-8k'],
    key_placeholder: 'bce-v3/...', key_url: 'https://console.bce.baidu.com/qianfan/ais/console/apiKey', requires_key: true,
    plaza_url: 'https://console.bce.baidu.com/qianfan/',
  },
  {
    id: 'minimax', name: 'MiniMax 稀宇', name_en: 'MiniMax', group: 'cn', color: '#e2166a', mark: 'MM',
    base_url: 'https://api.minimax.chat/v1',
    default_model: 'MiniMax-Text-01',
    models: ['MiniMax-M2', 'MiniMax-M1', 'MiniMax-Text-01', 'abab6.5s-chat'],
    key_placeholder: '...', key_url: 'https://platform.minimaxi.com/user-center/basic-information/interface-key', requires_key: true,
    plaza_url: 'https://platform.minimaxi.com/',
  },
  {
    id: 'spark', name: '讯飞星火', name_en: 'iFlytek Spark', group: 'cn', color: '#1677ff', mark: 'XH',
    base_url: 'https://spark-api-open.xf-yun.com/v1',
    default_model: 'generalv3.5',
    models: ['4.0Ultra', 'generalv3.5', 'max-32k', 'generalv3', 'lite'],
    key_placeholder: '...', key_url: 'https://console.xfyun.cn/services/cbm', requires_key: true,
    plaza_url: 'https://console.xfyun.cn/',
  },
  {
    id: 'siliconflow', name: '硅基流动 SiliconFlow', name_en: 'SiliconFlow', group: 'cn', color: '#7c3aed', mark: 'SF',
    base_url: 'https://api.siliconflow.cn/v1',
    default_model: 'deepseek-ai/DeepSeek-V3',
    models: [
      'deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-72B-Instruct',
      'Qwen/Qwen3-32B', 'meta-llama/Llama-3.3-70B-Instruct',
    ],
    key_placeholder: 'sk-...', key_url: 'https://cloud.siliconflow.cn/account/ak', requires_key: true,
    plaza_url: 'https://cloud.siliconflow.cn/models',
    note: '聚合大量开源模型，按量计费', note_en: 'Hosts many open-source models',
  },

  // ---- 本地部署 ----
  {
    id: 'ollama', name: 'Ollama 本地', name_en: 'Ollama (Local)', group: 'local', color: '#334155', mark: 'OL',
    base_url: 'http://127.0.0.1:11434/v1',
    default_model: 'qwen3:8b',
    models: ['qwen3:8b', 'qwen2.5:7b', 'llama3.1:8b', 'deepseek-r1:8b', 'gemma3:4b'],
    key_placeholder: '本地模型无需 API Key', key_url: '', requires_key: false,
    plaza_url: 'https://ollama.com/library',
    note: '数据不出本机，模型名需与 ollama list 一致', note_en: 'Runs locally; model name must match ollama list',
  },
  {
    id: 'lmstudio', name: 'LM Studio 本地', name_en: 'LM Studio (Local)', group: 'local', color: '#0ea5e9', mark: 'LM',
    base_url: 'http://127.0.0.1:1234/v1',
    default_model: 'qwen2.5-7b-instruct',
    models: ['qwen2.5-7b-instruct', 'llama-3.1-8b-instruct', 'deepseek-r1-distill-qwen-7b'],
    key_placeholder: '本地模型无需 API Key', key_url: '', requires_key: false,
    plaza_url: 'https://lmstudio.ai/models',
    note: '需在 LM Studio 中开启本地服务器', note_en: 'Enable the local server in LM Studio first',
  },

  // ---- 自定义 ----
  {
    id: 'custom', name: '自定义接口', name_en: 'Custom Endpoint', group: 'custom', color: '#64748b', mark: '{}',
    base_url: '', default_model: '', models: [],
    key_placeholder: 'API Key（如无需鉴权可留空）', key_url: '', requires_key: false, custom: true,
    plaza_url: '',
    note: '任意 OpenAI 兼容接口，手动填写 Base URL 与模型 ID', note_en: 'Any OpenAI-compatible endpoint; enter Base URL and model ID',
  },
];

const TEMPLATE_MAP = new Map(PROVIDER_TEMPLATES.map((t) => [t.id, t]));

// 在线同步缓存（保存在 settings.provider_sync）：只保存线上补充的通讯链接与模型列表
function getSyncRecord() {
  try {
    const rec = require('./db.cjs').getSetting('provider_sync', null);
    return rec && typeof rec === 'object' && rec.presets ? rec : null;
  } catch { return null; }
}

// 合并内置模板与在线同步结果：线上通讯链接优先，模型列表保留内置模型并追加线上新增模型
function buildTemplates() {
  const record = getSyncRecord();
  const overrides = record?.presets || {};
  return PROVIDER_TEMPLATES.map((t) => {
    const o = overrides[t.id];
    if (!o) return t;
    const online = Array.isArray(o.models) ? o.models.filter(Boolean) : [];
    const base = t.models || [];
    const models = [...new Set([t.default_model, ...online, ...base].filter(Boolean))];
    return {
      ...t,
      base_url: (typeof o.base_url === 'string' && o.base_url.trim()) ? o.base_url.trim() : t.base_url,
      models,
      syncedAt: o.syncedAt || record.syncedAt || null,
    };
  });
}

function getProviderTemplates() {
  return buildTemplates();
}

function getTemplate(id) {
  return buildTemplates().find((t) => t.id === id) || null;
}

// 供前端展示的同步状态（不含体积较大的模型明细）
function getSyncMeta() {
  const rec = getSyncRecord();
  if (!rec) return null;
  return {
    source: rec.source || 'models.dev',
    syncedAt: rec.syncedAt || null,
    scanned: rec.scanned || 0,
    matched: rec.matched || Object.keys(rec.presets || {}).length,
    addedModels: rec.addedModels || 0,
    updatedLinks: rec.updatedLinks || 0,
    updatedConnections: rec.updatedConnections || 0,
  };
}

module.exports = { PROVIDER_TEMPLATES, TEMPLATE_MAP, getTemplate, getProviderTemplates, getSyncRecord, getSyncMeta };
