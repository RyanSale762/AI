import React, { useRef, useState } from 'react';
import * as Icons from 'lucide-react';
import { api } from '../api';

export default function SkillsView({ data, locale, L, refresh, toast }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: '', description: '', category: '自定义', content: '' });
  const [importUrlOpen, setImportUrlOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const skills = data.skills || [];
  const installedCount = skills.filter((s) => s.installed && s.enabled).length;
  const categories = [...new Set(skills.map((s) => s.category))];
  const visible = skills.filter((s) => {
    if (filter === 'installed' && !s.installed) return false;
    if (filter === 'market' && s.installed) return false;
    if (filter !== 'all' && filter !== 'installed' && filter !== 'market' && s.category !== filter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [s.name, s.name_en, s.description, s.description_en, s.category].some((x) => (x || '').toLowerCase().includes(q));
  });

  const setFlags = async (s, patch) => {
    try { await api.put(`/api/skills/${s.id}`, patch); await refresh(); } catch (e) { toast(e.message); }
  };
  const remove = async (s) => {
    if (!window.confirm(L('skills.deleteConfirm'))) return;
    try { await api.delete(`/api/skills/${s.id}`); await refresh(); } catch (e) { toast(e.message); }
  };
  const importFiles = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const r = await api.upload('/api/skills/import', Array.from(files));
      await refresh();
      toast(locale === 'zh' ? `已导入 ${r.imported.length} 个技能` : `Imported ${r.imported.length} skill(s)`);
    } catch (e) { toast(e.message); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const importFromUrl = async () => {
    if (!url.trim()) return;
    setBusy(true);
    try {
      const r = await api.post('/api/skills/import-url', { url });
      await refresh(); setImportUrlOpen(false); setUrl('');
      toast(locale === 'zh' ? `已导入技能：${r.imported[0].name}` : `Imported: ${r.imported[0].name}`);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const saveSkill = async () => {
    if (!form.name.trim()) return toast(locale === 'zh' ? '请填写技能名称' : 'Skill name is required');
    try {
      await api.post('/api/skills', { ...form, installed: true, enabled: true, source: 'custom' });
      setEditing(null); await refresh(); toast(L('common.save'));
    } catch (e) { toast(e.message); }
  };

  return (
    <>
      <div className="page-head">
        <div><h2 className="page-title">{L('skills.title')}</h2><p className="page-sub">{L('skills.subtitle')}</p></div>
        <div className="row wrap">
          <input ref={fileRef} type="file" multiple accept=".md,.markdown,.txt,.zip" style={{ display: 'none' }}
            onChange={(e) => importFiles(e.target.files)} />
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}><Icons.Upload size={15} /> {L('skills.importFile')}</button>
          <button className="btn" onClick={() => setImportUrlOpen(!importUrlOpen)}><Icons.Link size={15} /> {L('skills.importUrl')}</button>
          <button className="btn primary" onClick={() => setEditing(true)}><Icons.Plus size={15} /> {L('skills.addSkill')}</button>
        </div>
      </div>
      <div className="page-content">
        <div className="row wrap-between" style={{ marginBottom: 14 }}>
          <div className="row wrap">
            <button className={`btn sm ${filter === 'all' ? 'primary' : ''}`} onClick={() => setFilter('all')}>{L('common.all') || '全部'} ({skills.length})</button>
            <button className={`btn sm ${filter === 'installed' ? 'primary' : ''}`} onClick={() => setFilter('installed')}>{L('skills.installed')} ({installedCount})</button>
            <button className={`btn sm ${filter === 'market' ? 'primary' : ''}`} onClick={() => setFilter('market')}>{L('skills.market')} ({skills.filter((s) => !s.installed).length})</button>
            {categories.map((c) => <button key={c} className={`btn sm ${filter === c ? 'primary' : ''}`} onClick={() => setFilter(c)}>{c} ({skills.filter((s) => s.category === c).length})</button>)}
          </div>
          <div className="input" style={{ maxWidth: 220, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Icons.Search size={14} color="var(--text-3)" />
            <input style={{ border: 'none', background: 'transparent', outline: 'none', width: '100%' }} placeholder={L('common.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
        <div className="small muted" style={{ marginBottom: 14 }}><Icons.Sparkles size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('skills.enabledHint')}</div>

        {importUrlOpen && (
          <div className="card" style={{ marginBottom: 14 }}>
            <div className="row"><input className="input" placeholder={L('skills.urlPlaceholder')} value={url} onChange={(e) => setUrl(e.target.value)} />
              <button className="btn primary" disabled={busy} onClick={importFromUrl}>{L('common.import')}</button></div>
          </div>
        )}

        <div className="grid grid-3">
          {visible.map((s) => (
            <div key={s.id} className="card" style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="row-between">
                <div className="row" style={{ gap: 8 }}>
                  <div className="avatar" style={{ background: s.installed ? 'var(--accent)' : 'var(--surface-3)', color: s.installed ? '#fff' : 'var(--text-2)' }}><Icons.Wand2 size={17} /></div>
                  <div><strong>{locale === 'zh' ? s.name : (s.name_en || s.name)}</strong>
                    <div className="tiny dim">{s.category} · v{s.version}</div></div>
                </div>
                <span className={`badge ${s.installed ? (s.enabled ? 'green' : 'amber') : ''}`}>
                  {s.installed ? (s.enabled ? L('skills.installed') : L('common.disabled')) : L('skills.notInstalled')}
                </span>
              </div>
              <p className="small muted" style={{ flex: 1, minHeight: 38, margin: '12px 0' }}>{locale === 'zh' ? s.description : (s.description_en || s.description)}</p>
              <div className="row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <button className="btn sm ghost" onClick={() => setViewing(s)}><Icons.FileCode2 size={14} /> {L('skills.view')}</button>
                <div className="row" style={{ gap: 4 }}>
                  {!s.installed ? (
                    <button className="btn sm primary" onClick={() => setFlags(s, { installed: true, enabled: true })}>{L('skills.install')}</button>
                  ) : (
                    <>
                      <button className="btn sm" onClick={() => setFlags(s, { enabled: s.enabled ? false : true })}>{s.enabled ? L('common.disable') : L('common.enable')}</button>
                      <button className="btn sm" onClick={() => setFlags(s, { installed: false, enabled: false })}>{L('skills.uninstall')}</button>
                      {s.source !== 'builtin' && <button className="icon-btn danger" onClick={() => remove(s)}><Icons.Trash2 size={14} /></button>}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {viewing && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setViewing(null); }}>
          <div className="modal wide">
            <div className="modal-head"><h3 className="modal-title">SKILL.md · {viewing.name}</h3>
              <button className="icon-btn" onClick={() => setViewing(null)}><Icons.X size={18} /></button></div>
            <div className="modal-body"><pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'Consolas, monospace', fontSize: 'calc(var(--fs) * .86)', lineHeight: 1.6 }}>{viewing.content}</pre></div>
          </div>
        </div>
      )}
      {editing && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(null); }}>
          <div className="modal wide">
            <div className="modal-head"><h3 className="modal-title">{L('skills.addSkill')}</h3>
              <button className="icon-btn" onClick={() => setEditing(null)}><Icons.X size={18} /></button></div>
            <div className="modal-body">
              <div className="field-row">
                <div className="field"><label>{L('common.name')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                <div className="field"><label>{L('skills.category')}</label><input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></div>
              </div>
              <div className="field"><label>{L('common.description')}</label><input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
              <div className="field"><label>SKILL.md</label><textarea className="textarea" rows={12} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="# 技能标题&#10;&#10;## 执行步骤&#10;1. ..." /></div>
            </div>
            <div className="modal-foot"><button className="btn" onClick={() => setEditing(null)}>{L('common.cancel')}</button>
              <button className="btn primary" onClick={saveSkill}>{L('common.save')}</button></div>
          </div>
        </div>
      )}
    </>
  );
}
