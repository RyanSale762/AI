// 在线同步模型供应商目录：扫描线上主流模型供应商，更新模板中的 OpenAI 兼容通讯链接与可用模型列表
// 数据源：models.dev 公开目录（https://models.dev/api.json），可被环境变量 MX_PROVIDER_SYNC_URL 覆盖
const {
  PROVIDER_TEMPLATES, getSyncRecord, getSyncMeta, getProviderTemplates,
} = require('./providers.cjs');
const { run, now, setSetting, log } = require('./db.cjs');

const SOURCE_NAME = 'models.dev';
const SOURCE_URL = process.env.MX_PROVIDER_SYNC_URL || 'https://models.dev/api.json';
const FETCH_TIMEOUT_MS = Number(process.env.MX_PROVIDER_SYNC_TIMEOUT || 25000);
const MAX_ONLINE_MODELS = 20;

// 本地模板 -> 线上目录 id；compatBase 为对应供应商的 OpenAI 兼容端点（线上目录未给出兼容链接时沿用）
const REMOTE_MAP = {
  openai: { id: 'openai', compatBase: 'https://api.openai.com/v1' },
  anthropic: { id: 'anthropic', compatBase: 'https://api.anthropic.com/v1' },
  gemini: { id: 'google', compatBase: 'https://generativelanguage.googleapis.com/v1beta/openai/' },
  xai: { id: 'xai', compatBase: 'https://api.x.ai/v1' },
  mistral: { id: 'mistral', compatBase: 'https://api.mistral.ai/v1' },
  groq: { id: 'groq', compatBase: 'https://api.groq.com/openai/v1' },
  openrouter: { id: 'openrouter', compatBase: 'https://openrouter.ai/api/v1' },
  deepseek: { id: 'deepseek', compatBase: 'https://api.deepseek.com/v1' },
  qwen: { id: 'alibaba-cn', compatBase: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  zhipu: { id: 'zhipuai', compatBase: 'https://open.bigmodel.cn/api/paas/v4' },
  moonshot: { id: 'moonshotai-cn', compatBase: 'https://api.moonshot.cn/v1' },
  ark: { id: 'volcengine', compatBase: 'https://ark.cn-beijing.volces.com/api/v3' },
  minimax: { id: 'minimax-cn', compatBase: 'https://api.minimax.chat/v1' },
  siliconflow: { id: 'siliconflow-cn', compatBase: 'https://api.siliconflow.cn/v1' },
  lmstudio: { id: 'lmstudio', compatBase: 'http://127.0.0.1:1234/v1' },
};

// 非对话类模型与不适合作为通用对话模型的基础设施模型
const NON_CHAT_TYPES = new Set(['embedding', 'image', 'video', 'reranking', 'speech', 'transcription', 'realtime']);
const SKIP_MODEL_RE = /(embed|whisper|tts|audio|realtime|moderation|transcrib|rerank|image|video|dall-e|sora|healthcare|guard|safeguard|veo|imagen|lyria)/i;

function normalizeBaseUrl(raw, templateId) {
  let url = String(raw || '').trim();
  if (!/^https?:\/\//i.test(url)) return '';
  url = url.replace(/\/+$/, '');
  // DeepSeek 同时支持根路径与 /v1，统一补全 /v1 以保持 OpenAI 兼容路径一致
  if (templateId === 'deepseek' && !/\/v\d+([a-z]+)?$/i.test(new URL(url).pathname.replace(/\/+$/, ''))) {
    url += '/v1';
  }
  return url;
}

function resolveBaseUrl(template, mapping, remoteProvider) {
  const remoteApi = String(remoteProvider?.api || '').trim();
  // 仅采用线上明确标注为 OpenAI 兼容协议的端点，避免把原生协议地址误当兼容地址
  if (remoteApi && remoteProvider?.npm === '@ai-sdk/openai-compatible') {
    const normalized = normalizeBaseUrl(remoteApi, template.id);
    if (normalized) return normalized;
  }
  return mapping.compatBase || template.base_url;
}

function pickOnlineModels(remoteProvider) {
  const entries = Object.values(remoteProvider?.models || {}).filter((m) => {
    if (!m || !m.id) return false;
    if (NON_CHAT_TYPES.has(m.type)) return false;
    if (Array.isArray(m.modalities?.output) && !m.modalities.output.includes('text')) return false;
    const id = String(m.id);
    if (id.startsWith('~')) return false;
    if (SKIP_MODEL_RE.test(id)) return false;
    return true;
  });
  entries.sort((a, b) => String(b.release_date || b.last_updated || '').localeCompare(String(a.release_date || a.last_updated || '')));
  return [...new Set(entries.map((m) => String(m.id)))].slice(0, MAX_ONLINE_MODELS);
}

async function fetchCatalog() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(SOURCE_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'PolyCanto/1.0 (+provider-sync)' },
    });
    if (!res.ok) throw new Error(`线上目录返回 HTTP ${res.status}`);
    const data = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('线上目录数据格式无效');
    return data;
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error('请求超时，请检查网络连接');
    const cause = e?.cause?.code || e?.cause?.message;
    throw new Error(cause ? `${e.message}（${cause}）` : (e?.message || '网络异常'));
  } finally {
    clearTimeout(timer);
  }
}

async function syncProviders() {
  const catalog = await fetchCatalog();
  const remoteIds = Object.keys(catalog);
  const prevRecord = getSyncRecord();
  const ts = now();
  const presets = {};
  const changes = [];
  let addedModels = 0;
  let updatedLinks = 0;

  for (const template of PROVIDER_TEMPLATES) {
    const mapping = REMOTE_MAP[template.id];
    if (!mapping) continue;
    const remote = catalog[mapping.id];
    if (!remote) continue;

    const baseUrl = resolveBaseUrl(template, mapping, remote);
    const onlineModels = pickOnlineModels(remote);
    const builtinModels = template.models || [];
    const mergedModels = [...new Set([template.default_model, ...onlineModels, ...builtinModels].filter(Boolean))];
    // 与上一次同步后（或内置）可用模型比较，避免重复同步时把已有模型算作新增
    const prevBase = prevRecord?.presets?.[template.id]?.base_url || template.base_url;
    const prevModels = new Set([...builtinModels, ...(prevRecord?.presets?.[template.id]?.models || [])]);
    const added = mergedModels.filter((id) => !prevModels.has(id));
    addedModels += added.length;
    const linkChanged = !!baseUrl && baseUrl !== prevBase;
    if (linkChanged) updatedLinks += 1;

    presets[template.id] = {
      base_url: baseUrl || template.base_url,
      models: mergedModels,
      default_model: template.default_model || '',
      onlineModels: onlineModels.length,
      remoteName: remote.name || mapping.id,
      syncedAt: ts,
    };
    changes.push({
      id: template.id,
      name: template.name,
      remoteName: remote.name || mapping.id,
      base_url: baseUrl || template.base_url,
      oldBaseUrl: template.base_url,
      linkChanged,
      addedModels: added.length,
      newModels: added,
      totalModels: mergedModels.length,
    });
  }

  if (!Object.keys(presets).length) throw new Error('未能匹配到任何线上模型供应商');

  // 现有连接若仍使用模板默认通讯链接（未被用户改成自定义地址），一并更新为同步后的链接
  let updatedConnections = 0;
  for (const [id, preset] of Object.entries(presets)) {
    const builtin = PROVIDER_TEMPLATES.find((t) => t.id === id);
    const candidates = new Set([builtin?.base_url, prevRecord?.presets?.[id]?.base_url].filter(Boolean));
    candidates.delete(preset.base_url);
    for (const oldUrl of candidates) {
      const r = run('UPDATE connections SET base_url = ?, updated_at = ? WHERE provider = ? AND base_url = ?', [preset.base_url, ts, id, oldUrl]);
      updatedConnections += Number(r?.changes || 0);
    }
  }

  const record = {
    source: SOURCE_NAME,
    sourceUrl: SOURCE_URL,
    syncedAt: ts,
    scanned: remoteIds.length,
    matched: Object.keys(presets).length,
    addedModels,
    updatedLinks,
    updatedConnections,
    presets,
  };
  setSetting('provider_sync', record);
  log('providers:sync', `${SOURCE_NAME} 扫描 ${record.scanned} 家，匹配 ${record.matched} 家，新增模型 ${addedModels} 个，更新链接 ${updatedLinks} 条`);

  return {
    ok: true,
    source: SOURCE_NAME,
    syncedAt: ts,
    scanned: record.scanned,
    matched: record.matched,
    addedModels,
    updatedLinks,
    updatedConnections,
    changes,
    providerSync: getSyncMeta(),
    providerPresets: getProviderTemplates(),
  };
}

module.exports = { syncProviders, SOURCE_URL, SOURCE_NAME };
