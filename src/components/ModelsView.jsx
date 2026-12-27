import React, { useState } from 'react';
import * as Icons from 'lucide-react';
import { api } from '../api';

const blankForm = () => ({
  provider: '', name: '', base_url: '', api_key: '', temperature: 0.7, max_tokens: 2048,
  extra_ids: [], model_ids: [], clear_key: false,
});

const GROUPS = [
  { key: 'all', label: 'groupAll' },
  { key: 'intl', label: 'groupIntl' },
  { key: 'cn', label: 'groupCn' },
  { key: 'local', label: 'groupLocal' },
  { key: 'custom', label: 'groupCustom' },
];

const splitIds = (raw) => String(raw || '').split(/[\n,，]/).map((s) => s.trim()).filter(Boolean);

// 模型配置：供应商连接（API Key 加密保存在本机）+ 供应商下按需勾选启用模型
export default function ModelsView({ data, locale, L, refresh, toast }) {
  const connections = data.connections || [];
  const presets = data.providerPresets || [];
  const models = data.models || [];
  const demoModel = models.find((m) => m.is_demo);

  const [editing, setEditing] = useState(null); // null | 'new' | connection.id
  const [form, setForm] = useState(blankForm());
  const [extraInput, setExtraInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [group, setGroup] = useState('all');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(null); // 形如 connId 或 connId:modelId
  const [checkResults, setCheckResults] = useState({}); // connId -> { ok, message }
  const [customDrafts, setCustomDrafts] = useState({}); // connId -> 输入中的自定义模型 ID
  const [busyKey, setBusyKey] = useState(null); // connId 或 connId:modelId（启用/停用中）
  const [syncing, setSyncing] = useState(false); // 在线同步供应商目录中

  const current = editing && editing !== 'new' ? connections.find((c) => c.id === editing) : null;
  const tpl = presets.find((p) => p.id === form.provider) || null;
  const filtered = group === 'all' ? presets : presets.filter((p) => (p.group || 'custom') === group);

  const errText = (e) => {
    const map = {
      API_KEY_REQUIRED: 'models.keyRequired',
      BASE_URL_REQUIRED: 'models.baseUrlRequired',
      MODEL_ID_REQUIRED: 'models.modelIdRequired',
      NAME_REQUIRED: 'models.nameRequired',
      PROVIDER_REQUIRED: 'models.chooseTemplateFirst',
      MODELS_REQUIRED: 'models.selectModelsFirst',
      CONNECTION_NOT_FOUND: 'models.chooseTemplateFirst',
    };
    return map[e.code] ? L(map[e.code]) : (e.message || '');
  };
  const hostOf = (url) => { try { return new URL(url).host; } catch { return url || ''; } };
  // 外部链接统一交给桌面端用系统默认浏览器打开，网页环境回退到新标签页
  const openLink = (url) => {
    if (!url) return;
    if (window.desktop?.openExternal) window.desktop.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  };
  const providerOf = (c) => presets.find((p) => p.id === c.provider);
  const providerLabel = (p, fallback) => (p ? (locale === 'en' && p.name_en ? p.name_en : p.name) : fallback);

  // 弹窗里可勾选的模型：模板预置模型 + 手动添加的自定义模型 ID
  const options = tpl ? [...new Set([...(tpl.models || []), ...form.extra_ids])] : [];

  const open = (c) => {
    setEditing(c?.id || 'new');
    setTestResult(null);
    setShowKey(false);
    setGroup('all');
    setSaving(false);
    setTesting(false);
    setExtraInput('');
    setAdvanced(false);
    if (c) {
      const knownProvider = presets.some((p) => p.id === c.provider) ? c.provider : 'custom';
      const connModels = c.models || [];
      setForm({
        ...blankForm(),
        provider: knownProvider,
        name: c.name || '',
        base_url: c.base_url || '',
        temperature: c.temperature ?? 0.7,
        max_tokens: c.max_tokens ?? 2048,
        extra_ids: connModels.filter((m) => m.isCustom).map((m) => m.model_id),
        model_ids: connModels.filter((m) => m.enabled).map((m) => m.model_id),
      });
    } else {
      setForm(blankForm());
    }
  };

  const applyTemplate = (p) => {
    const presetModel = p.default_model || p.models?.[0] || '';
    setForm((f) => ({
      ...blankForm(),
      provider: p.id,
      base_url: p.base_url || '',
      temperature: f.temperature,
      max_tokens: f.max_tokens,
      model_ids: presetModel ? [presetModel] : [],
    }));
    setExtraInput('');
    setAdvanced(false);
    setShowKey(false);
    setTestResult(null);
  };

  const toggleModelId = (id) => setForm((f) => ({
    ...f,
    model_ids: f.model_ids.includes(id) ? f.model_ids.filter((x) => x !== id) : [...f.model_ids, id],
  }));

  const addExtraModel = () => {
    const ids = splitIds(extraInput);
    if (!ids.length) return;
    setForm((f) => ({
      ...f,
      extra_ids: [...new Set([...f.extra_ids, ...ids])],
      model_ids: [...new Set([...f.model_ids, ...ids])],
    }));
    setExtraInput('');
  };

  const storedKeyUsable = !!(current?.hasKey && current.provider === form.provider && !form.clear_key);

  const validate = () => {
    if (!tpl) return L('models.chooseTemplateFirst');
    if (!form.base_url?.trim()) return L('models.baseUrlRequired');
    if (tpl.requires_key && !form.api_key?.trim() && !storedKeyUsable) return L('models.keyRequired');
    if (!form.model_ids.length) return L('models.selectModelsFirst');
    return '';
  };

  const save = async () => {
    const err = validate();
    if (err) return toast(err);
    const payload = {
      provider: tpl.id,
      name: form.name?.trim() || tpl.name,
      base_url: form.base_url.trim(),
      api_key: form.api_key.trim(),
      clear_key: !!form.clear_key || (!!current && current.provider !== tpl.id),
      temperature: Number(form.temperature ?? 0.7),
      max_tokens: Number(form.max_tokens ?? 2048),
      model_ids: form.model_ids,
    };
    setSaving(true);
    try {
      if (editing === 'new') await api.post('/api/connections', payload);
      else await api.put(`/api/connections/${editing}`, payload);
      setEditing(null);
      await refresh();
      toast(L('models.saved'));
    } catch (e) { toast(errText(e)); }
    finally { setSaving(false); }
  };

  const testDraft = async () => {
    const err = validate();
    if (err) return toast(err);
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.post('/api/connections/test', {
        id: current?.id,
        provider: tpl.id,
        base_url: form.base_url.trim(),
        model_id: form.model_ids[0],
        api_key: form.api_key.trim(),
        clear_key: !!form.clear_key || (!!current && current.provider !== tpl.id),
        temperature: Number(form.temperature ?? 0.7),
        max_tokens: Number(form.max_tokens ?? 2048),
      });
      setTestResult(r);
      toast(r.message);
    } catch (e) {
      const msg = errText(e);
      setTestResult({ ok: false, message: msg });
      toast(msg);
    } finally { setTesting(false); }
  };

  const remove = async (conn) => {
    if (!window.confirm(L('models.deleteConfirm'))) return;
    try { await api.delete(`/api/connections/${conn.id}`); await refresh(); } catch (e) { toast(errText(e)); }
  };

  // 卡片上直接勾选 / 取消勾选启用模型
  const toggleModel = async (conn, m) => {
    const enabledIds = (conn.models || []).filter((x) => x.enabled).map((x) => x.model_id);
    const nextIds = m.enabled ? enabledIds.filter((x) => x !== m.model_id) : [...enabledIds, m.model_id];
    const key = `${conn.id}:${m.model_id}`;
    setBusyKey(key);
    try {
      await api.put(`/api/connections/${conn.id}/models`, { model_ids: nextIds });
      await refresh();
      toast(m.enabled ? (nextIds.length ? L('models.modelDisabledToast') : L('models.allDisabledToast')) : L('models.modelEnabledToast'));
    } catch (e) { toast(errText(e)); }
    finally { setBusyKey(null); }
  };

  // 卡片上追加自定义模型 ID 并启用
  const addCustomOnCard = async (conn) => {
    const ids = splitIds(customDrafts[conn.id]);
    if (!ids.length) return;
    const enabledIds = (conn.models || []).filter((x) => x.enabled).map((x) => x.model_id);
    const nextIds = [...new Set([...enabledIds, ...ids])];
    setBusyKey(conn.id);
    try {
      await api.put(`/api/connections/${conn.id}/models`, { model_ids: nextIds });
      setCustomDrafts((d) => ({ ...d, [conn.id]: '' }));
      await refresh();
      toast(L('models.modelEnabledToast'));
    } catch (e) { toast(errText(e)); }
    finally { setBusyKey(null); }
  };

  const testCard = async (conn, modelId) => {
    const key = modelId ? `${conn.id}:${modelId}` : conn.id;
    setChecking(key);
    try {
      const r = await api.post(`/api/connections/${conn.id}/test`, modelId ? { model_id: modelId } : {});
      setCheckResults((prev) => ({ ...prev, [conn.id]: r }));
      toast(r.message);
    } catch (e) {
      const msg = errText(e);
      setCheckResults((prev) => ({ ...prev, [conn.id]: { ok: false, message: msg } }));
      toast(msg);
    } finally { setChecking(null); }
  };

  const keptKeyHint = current?.hasKey && current.provider === tpl?.id
    ? L('models.keyKeepPlaceholder').replace('{hint}', current.keyHint)
    : null;

  const syncMeta = data.providerSync || null;
  const syncTime = syncMeta?.syncedAt
    ? new Date(syncMeta.syncedAt).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '';
  const syncHint = syncing
    ? L('models.syncingHint')
    : (syncMeta?.syncedAt
      ? `${L('models.lastSynced').replace('{time}', syncTime).replace('{n}', syncMeta.matched)}`
      : L('models.onlineSyncHint'));

  // 在线同步：扫描线上主流供应商，更新模板通讯链接（Base URL）与可用模型列表
  const onlineSync = async () => {
    if (syncing) return;
    const oldTpl = tpl;
    setSyncing(true);
    try {
      const r = await api.post('/api/providers/sync', {});
      const d = await refresh();
      const nextPresets = d?.providerPresets || [];
      const nextTpl = nextPresets.find((p) => p.id === oldTpl?.id) || null;
      // 正在新建且 Base URL 仍为模板原值时，同步后自动换成最新通讯链接
      if (editing === 'new' && oldTpl && nextTpl && form.provider === oldTpl.id && form.base_url === oldTpl.base_url) {
        setForm((f) => ({ ...f, base_url: nextTpl.base_url || f.base_url }));
      }
      setTestResult(null);
      const linkUpdates = (r.updatedLinks || 0) + (r.updatedConnections || 0);
      let msg = L('models.syncUpToDate').replace('{n}', r.matched);
      if (linkUpdates) msg = L('models.syncDone').replace('{n}', r.matched).replace('{m}', r.addedModels || 0).replace('{l}', linkUpdates);
      else if (r.addedModels) msg = L('models.syncLinksFresh').replace('{n}', r.matched).replace('{m}', r.addedModels);
      toast(msg);
    } catch (e) {
      toast(e.message || L('models.syncFailed'));
    } finally { setSyncing(false); }
  };

  return (
    <>
      <div className="page-head">
        <div><h2 className="page-title">{L('models.title')}</h2><p className="page-sub">{L('models.subtitle')}</p></div>
        <button className="btn primary" onClick={() => open(null)}><Icons.Plus size={16} /> {L('models.addModel')}</button>
      </div>
      <div className="page-content">
        <div className="enc-banner">
          <span className="enc-banner-icon"><Icons.ShieldCheck size={16} /></span>
          <div>
            <strong>{L('models.securityTitle')}</strong>
            <span>{L('models.hint')}</span>
          </div>
        </div>

        <div className="grid grid-2">
          {connections.map((conn) => {
            const p = providerOf(conn);
            const connModels = conn.models || [];
            const enabledModels = connModels.filter((m) => m.enabled);
            const r = checkResults[conn.id];
            const isTesting = !!checking && checking.startsWith(conn.id);
            return (
              <div key={conn.id} className="card model-card">
                <div className="row-between" style={{ alignItems: 'flex-start' }}>
                  <div className="row" style={{ minWidth: 0 }}>
                    <div className="avatar model-avatar" style={{ background: p?.color || '#64748b' }}>
                      {p?.mark || <Icons.Cpu size={17} />}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="row model-title-row" style={{ gap: 6 }}>
                        <strong className="model-name">{conn.name}</strong>
                        <span className={`badge ${enabledModels.length ? 'green' : ''}`}>
                          {L('models.enabledCount').replace('{n}', enabledModels.length)}
                        </span>
                      </div>
                      <div className="tiny dim" style={{ marginTop: 2 }}>
                        {providerLabel(p, conn.provider)} · {hostOf(conn.base_url)}
                      </div>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 2 }}>
                    <button className="icon-btn" title={L('common.test')} disabled={isTesting || !enabledModels.length}
                      onClick={() => testCard(conn)}>
                      {isTesting ? <Icons.Loader2 size={15} className="spin" /> : <Icons.Activity size={15} />}
                    </button>
                    <button className="icon-btn" title={L('common.edit')} onClick={() => open(conn)}><Icons.Pencil size={15} /></button>
                    <button className="icon-btn danger" title={L('common.delete')} onClick={() => remove(conn)}><Icons.Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="model-sep" />
                <div className="small model-info">
                  <div className="row" style={{ gap: 6, minWidth: 0 }}>
                    <Icons.Link2 size={12} className="dim" />
                    <span className="dim" style={{ flex: '0 0 auto' }}>Base URL</span>
                    <span className="model-value" title={conn.base_url}>{conn.base_url || '—'}</span>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <Icons.KeyRound size={12} className="dim" />
                    <span className="dim">API Key</span>
                    {conn.hasKey
                      ? <span className="badge green key-badge"><Icons.Lock size={11} /> {L('models.keyEncrypted')} · {conn.keyHint}</span>
                      : <span className="badge">{L('models.noKey')}</span>}
                  </div>
                </div>

                <div className="model-enable">
                  <div className="row-between" style={{ marginBottom: 6, gap: 8 }}>
                    <span className="tiny model-enable-title"><Icons.ListChecks size={13} /> {L('models.enableModelsCard')}</span>
                    <span className="tiny dim">{L('models.manageModelsHint')}</span>
                  </div>
                  <div className="model-pick-grid">
                    {connModels.map((m) => {
                      const key = `${conn.id}:${m.model_id}`;
                      return (
                        <div key={m.model_id} className={`model-pick ${m.enabled ? 'on' : ''}`}>
                          <button type="button" className="model-pick-main" disabled={busyKey === key}
                            title={m.enabled ? L('models.removeModel') : L('models.modelEnabledToast')}
                            onClick={() => toggleModel(conn, m)}>
                            {m.enabled ? <Icons.CheckSquare size={14} /> : <Icons.Square size={14} />}
                            <span className="model-pick-id">{m.model_id}</span>
                            {m.isDefault && <span className="badge accent tiny-badge">{L('models.recommended')}</span>}
                            {m.isCustom && <span className="badge tiny-badge">{L('models.customTag')}</span>}
                          </button>
                          {m.enabled && (
                            <button type="button" className="icon-btn xs" title={L('models.testDraft')}
                              disabled={isTesting} onClick={() => testCard(conn, m.model_id)}>
                              {checking === key ? <Icons.Loader2 size={12} className="spin" /> : <Icons.Activity size={12} />}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {!enabledModels.length && <div className="tiny dim" style={{ marginTop: 6 }}>{L('models.noEnabledModels')}</div>}
                  <div className="row model-add-row">
                    <input className="input input-sm" placeholder={L('models.addModelIdPlaceholder')}
                      value={customDrafts[conn.id] || ''}
                      onChange={(e) => setCustomDrafts((d) => ({ ...d, [conn.id]: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomOnCard(conn); } }} />
                    <button type="button" className="btn sm" disabled={busyKey === conn.id} onClick={() => addCustomOnCard(conn)}>
                      <Icons.Plus size={13} />{L('models.addModelId')}
                    </button>
                  </div>
                </div>

                {r && (
                  <div className={`test-line small ${r.ok ? 'ok' : 'fail'}`}>
                    {r.ok ? <Icons.CheckCircle2 size={14} /> : <Icons.AlertCircle size={14} />}
                    <span>{r.message}</span>
                  </div>
                )}
              </div>
            );
          })}

          {demoModel && (
            <div className="card model-card demo-card">
              <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
                <div className="avatar model-avatar" style={{ background: '#8b5cf6' }}><Icons.Cpu size={17} /></div>
                <div style={{ minWidth: 0 }}>
                  <div className="row model-title-row" style={{ gap: 6 }}>
                    <strong className="model-name">{L('models.demoCardName')}</strong>
                    <span className="badge accent">{L('models.demoBadge')}</span>
                  </div>
                  <div className="tiny dim" style={{ marginTop: 3, lineHeight: 1.5 }}>{L('models.demoCardHint')}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {editing && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(null); }}>
          <div className="modal wide">
            <div className="modal-head">
              <h3 className="modal-title">{editing === 'new' ? L('models.addModel') : L('models.editModel')}</h3>
              <button className="icon-btn" onClick={() => setEditing(null)}><Icons.X size={18} /></button>
            </div>
            <div className="modal-body">
              <div className="field">
                <div className="row-between wrap" style={{ marginBottom: 6, gap: 8 }}>
                  <label style={{ margin: 0 }}><Icons.Layers size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('models.providerPreset')}</label>
                  <button type="button" className="btn sm" disabled={syncing} onClick={onlineSync} title={L('models.onlineSyncHint')}>
                    {syncing ? <Icons.Loader2 size={13} className="spin" /> : <Icons.RefreshCw size={13} />}
                    {syncing ? L('models.syncing') : L('models.onlineSync')}
                  </button>
                </div>
                <div className="sync-hint tiny dim" style={{ marginBottom: 8 }}>
                  {syncMeta?.syncedAt && !syncing && <Icons.CheckCircle2 size={12} />}
                  <span>{syncHint}</span>
                </div>
                <div className="group-tabs">
                  {GROUPS.map((g) => (
                    <button key={g.key} type="button" className={`group-tab ${group === g.key ? 'on' : ''}`} onClick={() => setGroup(g.key)}>
                      {L('models.' + g.label)}
                    </button>
                  ))}
                </div>
                <div className="provider-grid">
                  {filtered.map((p) => (
                    <button key={p.id} type="button" className={`provider-card ${form.provider === p.id ? 'on' : ''}`}
                      onClick={() => applyTemplate(p)} title={p.base_url || L('models.customHost')}>
                      <span className="provider-logo" style={{ background: p.color }}>{p.mark}</span>
                      <span className="provider-info">
                        <strong>{locale === 'en' && p.name_en ? p.name_en : p.name}</strong>
                        <span className="tiny dim">{p.base_url ? hostOf(p.base_url) : L('models.customHost')}</span>
                      </span>
                      {form.provider === p.id && <Icons.Check size={14} className="provider-check" />}
                    </button>
                  ))}
                </div>
              </div>

              {!tpl && editing === 'new' && (
                <div className="template-empty"><Icons.ChevronRight size={15} /><span>{L('models.templateEmpty')}</span></div>
              )}

              {tpl && (
                <div className="template-config card">
                  <div className="template-config-head">
                    <span className="provider-logo sm" style={{ background: tpl.color }}>{tpl.mark}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row" style={{ gap: 7 }}>
                        <strong>{locale === 'en' && tpl.name_en ? tpl.name_en : tpl.name}</strong>
                        {!tpl.requires_key && <span className="badge green">{L('models.noKeyNeededBadge')}</span>}
                      </div>
                      <div className="tiny dim" style={{ wordBreak: 'break-all' }}>
                        {tpl.base_url || L('models.customHost')}
                      </div>
                      {tpl.plaza_url ? (
                        <button type="button" className="plaza-link"
                          title={`${providerLabel(tpl, '')} ${L('models.aiPlaza')} · ${tpl.plaza_url}`}
                          onClick={() => openLink(tpl.plaza_url)}>
                          <Icons.Compass size={12} />
                          <span>{L('models.aiPlaza')}</span>
                          <Icons.ExternalLink size={11} />
                        </button>
                      ) : tpl.note ? (
                        <div className="tiny dim" style={{ wordBreak: 'break-word' }}>
                          {locale === 'en' && tpl.note_en ? tpl.note_en : tpl.note}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="field" style={{ marginTop: 12 }}>
                    <div className="row-between" style={{ marginBottom: 5 }}>
                      <label style={{ margin: 0 }}><Icons.KeyRound size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('models.apiKey')}</label>
                      {tpl.key_url ? (
                        <button type="button" className="link-btn" onClick={() => openLink(tpl.key_url)}>{L('models.getKey')} <Icons.ExternalLink size={12} /></button>
                      ) : null}
                    </div>
                    <div className="key-input-wrap">
                      <input className="input" type={showKey ? 'text' : 'password'} autoComplete="off"
                        placeholder={keptKeyHint || tpl.key_placeholder || ''}
                        value={form.api_key}
                        onChange={(e) => setForm({ ...form, api_key: e.target.value, clear_key: false })} />
                      <button type="button" className="icon-btn key-eye" tabIndex={-1}
                        title={showKey ? L('models.hidePassword') : L('models.showPassword')}
                        onClick={() => setShowKey((v) => !v)}>
                        {showKey ? <Icons.EyeOff size={15} /> : <Icons.Eye size={15} />}
                      </button>
                    </div>
                    <div className="row-between" style={{ marginTop: 6, gap: 8, flexWrap: 'wrap' }}>
                      <span className="tiny dim">{tpl.requires_key ? L('models.keyStorageHint') : L('models.noKeyNeeded')}</span>
                      {current?.hasKey && current.provider === tpl.id && (
                        <button type="button" className="link-btn danger"
                          onClick={() => setForm((f) => ({ ...f, clear_key: !f.clear_key, api_key: '' }))}>
                          {form.clear_key ? L('models.keyClearUndo') : L('models.keyClear')}
                        </button>
                      )}
                    </div>
                    {form.clear_key && <div className="tiny" style={{ color: '#ef4444', marginTop: 4 }}>{L('models.keyWillClear')}</div>}
                  </div>

                  {(tpl.custom || !tpl.models?.length) && (
                    <div className="field">
                      <label>{L('models.baseUrl')}</label>
                      <input className="input" placeholder="https://api.example.com/v1" value={form.base_url || ''}
                        onChange={(e) => setForm({ ...form, base_url: e.target.value })} />
                    </div>
                  )}

                  <div className="field" style={{ marginTop: 12 }}>
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <label style={{ margin: 0 }}><Icons.ListChecks size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('models.enableModelsTitle')}</label>
                      <span className="tiny dim">{form.model_ids.length ? L('models.enabledCount').replace('{n}', form.model_ids.length) : ''}</span>
                    </div>
                    <div className="model-pick-grid modal-picks">
                      {!options.length && <div className="tiny dim">{L('models.noModelsYet')}</div>}
                      {options.map((id) => {
                        const on = form.model_ids.includes(id);
                        const isCustom = !(tpl.models || []).includes(id);
                        return (
                          <button type="button" key={id} className={`model-pick-item ${on ? 'on' : ''}`}
                            onClick={() => toggleModelId(id)}>
                            {on ? <Icons.CheckSquare size={14} /> : <Icons.Square size={14} />}
                            <span className="model-pick-id">{id}</span>
                            {id === tpl.default_model && <span className="badge accent tiny-badge">{L('models.recommended')}</span>}
                            {isCustom && <span className="badge tiny-badge">{L('models.customTag')}</span>}
                          </button>
                        );
                      })}
                    </div>
                    <div className="row" style={{ gap: 8, marginTop: 8 }}>
                      <input className="input" placeholder={L('models.addModelIdPlaceholder')} value={extraInput}
                        onChange={(e) => setExtraInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addExtraModel(); } }} />
                      <button type="button" className="btn" onClick={addExtraModel}><Icons.Plus size={14} />{L('models.addModelId')}</button>
                    </div>
                    <div className="tiny dim" style={{ marginTop: 7 }}>{L('models.enableModelsHint')}</div>
                  </div>

                  <div className="field-row">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>{L('models.connName')}</label>
                      <input className="input" value={form.name}
                        placeholder={providerLabel(tpl, L('models.connNamePlaceholder'))}
                        onChange={(e) => setForm({ ...form, name: e.target.value })} />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>&nbsp;</label>
                      <button type="button" className="btn" style={{ width: '100%' }} onClick={() => setAdvanced((v) => !v)}>
                        <Icons.SlidersHorizontal size={14} /> {L('models.advanced')}
                        {advanced ? <Icons.ChevronUp size={14} /> : <Icons.ChevronDown size={14} />}
                      </button>
                    </div>
                  </div>

                  {advanced && (
                    <div className="advanced-panel">
                      {!tpl.custom && tpl.models?.length > 0 && (
                        <div className="field"><label>{L('models.baseUrl')}</label>
                          <input className="input" value={form.base_url || ''}
                            onChange={(e) => setForm({ ...form, base_url: e.target.value })} /></div>
                      )}
                      <div className="field-row">
                        <div className="field"><label>{L('models.temperature')}</label>
                          <input className="input" type="number" step="0.1" min="0" max="2" value={form.temperature}
                            onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })} /></div>
                        <div className="field"><label>{L('models.maxTokens')}</label>
                          <input className="input" type="number" min="64" max="128000" value={form.max_tokens}
                            onChange={(e) => setForm({ ...form, max_tokens: Number(e.target.value) })} /></div>
                      </div>
                    </div>
                  )}

                  {testResult && (
                    <div className={`test-line small ${testResult.ok ? 'ok' : 'fail'}`}>
                      {testResult.ok ? <Icons.CheckCircle2 size={14} /> : <Icons.AlertCircle size={14} />}
                      <span>{testResult.message}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="modal-foot">
              {tpl && (
                <button className="btn" disabled={testing || saving} onClick={testDraft}>
                  {testing ? <Icons.Loader2 size={14} className="spin" /> : <Icons.Activity size={14} />}
                  {testing ? L('models.testing') : L('models.testDraft')}
                </button>
              )}
              <div className="spacer" />
              <button className="btn" onClick={() => setEditing(null)}>{L('common.cancel')}</button>
              <button className="btn primary" disabled={saving || testing || !tpl} onClick={save}>
                {saving ? <Icons.Loader2 size={14} className="spin" /> : <Icons.Check size={14} />}
                {L('models.connectSave')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
