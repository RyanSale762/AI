import { logClient } from './logger';

// 与本地服务通信的轻量封装（全部配置与密钥只保存在本机）
async function request(url, options = {}) {
  const headers = options.body instanceof FormData
    ? { ...(options.headers || {}) }
    : { 'Content-Type': 'application/json', ...(options.headers || {}) };
  let res;
  try {
    res = await fetch(url, { ...options, headers });
  } catch (e) {
    logClient('warn', `network error: ${e?.message || e}`, { kind: 'api-network', source: `${options.method || 'GET'} ${url}` });
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.code = data.code;
    err.status = res.status;
    if (res.status >= 500) {
      logClient('error', `HTTP ${res.status} ${data.error || ''}`.trim(), { kind: 'api', source: `${options.method || 'GET'} ${url}`, stack: '' });
    }
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => request(url),
  post: (url, body) => request(url, { method: 'POST', body: JSON.stringify(body || {}) }),
  put: (url, body) => request(url, { method: 'PUT', body: JSON.stringify(body || {}) }),
  delete: (url) => request(url, { method: 'DELETE' }),
  upload: (url, files) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    return request(url, { method: 'POST', body: fd });
  },
};
