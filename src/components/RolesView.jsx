import React, { useState } from 'react';
import * as Icons from 'lucide-react';
import { api } from '../api';

const AVATARS = ['Compass', 'ClipboardList', 'Network', 'Layout', 'Server', 'ShieldCheck', 'BarChart3', 'FileText', 'Bot', 'Sparkles', 'Brain', 'User'];
const COLORS = ['#6366f1', '#0ea5e9', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#14b8a6', '#f97316'];

const emptyRole = () => ({
  name: '', name_en: '', description: '', description_en: '', system_prompt: '',
  avatar: 'Bot', color: '#6366f1', model_id: 'model_demo', enabled: true, sort_order: 99,
});

export default function RolesView({ data, locale, L, refresh, toast }) {
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyRole());
  const roles = data.roles || [];
  const modelMap = new Map((data.models || []).map((m) => [m.id, m]));

  const open = (role) => {
    setEditing(role?.id || 'new');
    setForm(role ? { ...role, enabled: !!role.enabled } : emptyRole());
  };

  const save = async () => {
    if (!form.name?.trim()) return toast(locale === 'zh' ? '请填写岗位名称' : 'Role name is required');
    try {
      if (editing === 'new') await api.post('/api/roles', form);
      else await api.put(`/api/roles/${editing}`, form);
      setEditing(null);
      await refresh();
      toast(L('common.save'));
    } catch (e) { toast(e.message); }
  };

  const remove = async (id) => {
    if (!window.confirm(L('roles.deleteConfirm'))) return;
    try { await api.delete(`/api/roles/${id}`); await refresh(); } catch (e) { toast(e.message); }
  };

  const toggle = async (role) => {
    try { await api.put(`/api/roles/${role.id}`, { enabled: role.enabled ? false : true }); await refresh(); }
    catch (e) { toast(e.message); }
  };

  return (
    <>
      <div className="page-head">
        <div><h2 className="page-title">{L('roles.title')}</h2><p className="page-sub">{L('roles.subtitle')}</p></div>
        <button className="btn primary" onClick={() => open(null)}><Icons.Plus size={16} /> {L('roles.addRole')}</button>
      </div>
      <div className="page-content">
        <div className="small muted" style={{ marginBottom: 14 }}><Icons.Info size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('roles.hint')}</div>
        <div className="grid grid-3">
          {roles.map((r) => {
            const Icon = Icons[r.avatar] || Icons.Bot;
            const model = modelMap.get(r.model_id);
            return (
              <div key={r.id} className="card" style={{ opacity: r.enabled ? 1 : .65 }}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div className="avatar" style={{ background: r.color, width: 38, height: 38, flexBasis: 38 }}><Icon size={19} /></div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row-between">
                      <strong style={{ fontSize: 'calc(var(--fs) * 1.02)' }}>{locale === 'zh' ? r.name : (r.name_en || r.name)}</strong>
                      <span className={`badge ${r.enabled ? 'green' : ''}`}>{r.enabled ? L('common.enabled') : L('common.disabled')}</span>
                    </div>
                    <div className="tiny dim" style={{ marginTop: 2 }}>{r.code} · {locale === 'zh' ? r.name_en : r.name}</div>
                  </div>
                </div>
                <p className="small muted" style={{ minHeight: 36, margin: '12px 0' }}>{locale === 'zh' ? r.description : (r.description_en || r.description)}</p>
                <div className="row-between small" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  <span className="row" style={{ gap: 5 }}><Icons.Cpu size={13} color="var(--accent)" /> {model?.name || L('roles.demoModel')}{model && !model.enabled ? ` · ${L('common.disabled')}` : ''}</span>
                  <div className="row" style={{ gap: 2 }}>
                    <button className="icon-btn" title={L('common.edit')} onClick={() => open(r)}><Icons.Pencil size={15} /></button>
                    <button className="icon-btn" title={r.enabled ? L('common.disable') : L('common.enable')} onClick={() => toggle(r)}>
                      {r.enabled ? <Icons.Power size={15} /> : <Icons.PowerOff size={15} />}
                    </button>
                    <button className="icon-btn danger" title={L('common.delete')} onClick={() => remove(r.id)}><Icons.Trash2 size={15} /></button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {editing && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(null); }}>
          <div className="modal">
            <div className="modal-head"><h3 className="modal-title">{editing === 'new' ? L('roles.addRole') : L('roles.editRole')}</h3>
              <button className="icon-btn" onClick={() => setEditing(null)}><Icons.X size={18} /></button></div>
            <div className="modal-body">
              <div className="field-row">
                <div className="field"><label>{L('roles.roleName')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                <div className="field"><label>{L('roles.roleNameEn')}</label><input className="input" value={form.name_en || ''} onChange={(e) => setForm({ ...form, name_en: e.target.value })} /></div>
              </div>
              <div className="field-row">
                <div className="field"><label>{L('roles.code')}</label><input className="input" value={form.code || ''} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
                <div className="field"><label>{L('roles.model')}</label>
                  <select className="select" value={form.model_id || ''} onChange={(e) => setForm({ ...form, model_id: e.target.value })}>
                    {(data.models || []).filter((m) => m.enabled || m.id === form.model_id).map((m) => (
                      <option key={m.id} value={m.id}>{m.name} ({m.model_id || 'demo'}){m.enabled ? '' : ` · ${L('common.disabled')}`}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field"><label>{L('roles.duty')}</label><input className="input" value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
              <div className="field"><label>{L('common.description')} (EN)</label><input className="input" value={form.description_en || ''} onChange={(e) => setForm({ ...form, description_en: e.target.value })} /></div>
              <div className="field"><label>{L('roles.prompt')}</label><textarea className="textarea" rows={6} value={form.system_prompt || ''} onChange={(e) => setForm({ ...form, system_prompt: e.target.value })} /></div>
              <div className="field-row">
                <div className="field"><label>{L('roles.avatar')}</label>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {AVATARS.map((a) => { const I = Icons[a] || Icons.Bot;
                      return <button key={a} className={`icon-btn ${form.avatar === a ? 'active' : ''}`} style={form.avatar === a ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : { border: '1px solid var(--border)' }}
                        onClick={() => setForm({ ...form, avatar: a })}><I size={16} /></button>;
                    })}
                  </div>
                </div>
                <div className="field"><label>{L('roles.color')}</label>
                  <div className="row wrap" style={{ gap: 7 }}>
                    {COLORS.map((c) => <button key={c} className={`swatch ${form.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setForm({ ...form, color: c })} />)}
                  </div>
                </div>
              </div>
              <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={!!form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> {L('common.enabled')}</label>
            </div>
            <div className="modal-foot"><button className="btn" onClick={() => setEditing(null)}>{L('common.cancel')}</button>
              <button className="btn primary" onClick={save}>{L('common.save')}</button></div>
          </div>
        </div>
      )}
    </>
  );
}
