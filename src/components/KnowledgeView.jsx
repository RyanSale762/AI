import React, { useEffect, useRef, useState } from 'react';
import * as Icons from 'lucide-react';
import { api } from '../api';

export default function KnowledgeView({ data, locale, L, refresh, toast }) {
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', description: '' });
  const [renamingKb, setRenamingKb] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);
  const [kbForm, setKbForm] = useState({ name: '', description: '' });
  const [descDraft, setDescDraft] = useState('');
  const [descSaving, setDescSaving] = useState(false);
  const descSavingRef = useRef(null); // 进行中的行内描述保存 Promise，避免与重命名弹窗互相覆盖
  const activeKbIdRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const kbs = data.knowledgeBases || [];
  const docs = data.docs || [];
  const kb = kbs.find((k) => k.id === selected) || kbs[0];
  const kbDocs = docs.filter((d) => d.kb_id === kb?.id);
  const descDirty = kb ? descDraft !== (kb.description || '') : false;
  activeKbIdRef.current = kb?.id || null;

  useEffect(() => { setDescDraft(kb?.description || ''); }, [kb?.id]);

  const create = async () => {
    if (!form.name.trim()) return toast(locale === 'zh' ? '请填写知识库名称' : 'Name is required');
    try {
      const r = await api.post('/api/knowledge-bases', form);
      setCreating(false); setForm({ name: '', description: '' }); setSelected(r.id);
      await refresh(); toast(L('common.save'));
    } catch (e) { toast(e.message); }
  };
  const removeKb = async (target = kb) => {
    if (!target || !window.confirm(L('knowledge.deleteKbConfirm'))) return;
    try {
      await api.delete(`/api/knowledge-bases/${target.id}`);
      if (target.id === (selected || kb?.id)) setSelected(null);
      await refresh();
    } catch (e) { toast(e.message); }
  };
  const startRenameKb = (target = kb) => {
    if (!target) return;
    // 与行内未保存的备注保持同步，避免打开弹窗时显示旧描述
    const description = target.id === kb?.id ? descDraft : (target.description || '');
    setKbForm({ name: target.name || '', description });
    setRenameTarget(target);
    setRenamingKb(true);
  };
  const renameKb = async () => {
    const target = renameTarget || kb;
    if (!target) return;
    const name = kbForm.name.trim();
    if (!name) return toast(L('knowledge.kbNameRequired'));
    try {
      if (descSavingRef.current) await descSavingRef.current.catch(() => {});
      await api.put(`/api/knowledge-bases/${target.id}`, { name, description: kbForm.description || '' });
      if (target.id === kb?.id) setDescDraft(kbForm.description || '');
      setRenamingKb(false); setRenameTarget(null);
      await refresh();
      toast(L('knowledge.renamed'));
    } catch (e) { toast(e.message); }
  };
  const saveDesc = async () => {
    if (!kb) return;
    if (descSavingRef.current) return descSavingRef.current;
    const targetId = kb.id;
    const description = descDraft.trim();
    if (description === (kb.description || '')) return;
    setDescSaving(true);
    const task = (async () => {
      try {
        await api.put(`/api/knowledge-bases/${targetId}`, { description });
        if (activeKbIdRef.current === targetId) setDescDraft(description);
        await refresh();
        toast(L('common.save'));
      } catch (e) { toast(e.message); } finally {
        descSavingRef.current = null;
        setDescSaving(false);
      }
    })();
    descSavingRef.current = task;
    return task;
  };
  const upload = async (files) => {
    if (!kb || !files?.length) return;
    setBusy(true);
    try {
      const r = await api.upload(`/api/knowledge-bases/${kb.id}/upload`, Array.from(files));
      await refresh();
      const msg = locale === 'zh'
        ? `已入库 ${r.added.length} 份资料${r.failed.length ? `，${r.failed.length} 份无法解析` : ''}`
        : `Indexed ${r.added.length} file(s)${r.failed.length ? `, ${r.failed.length} unreadable` : ''}`;
      toast(msg);
    } catch (e) { toast(e.message); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const removeDoc = async (doc) => {
    if (!window.confirm(L('knowledge.deleteDocConfirm'))) return;
    try { await api.delete(`/api/knowledge-docs/${doc.id}`); await refresh(); } catch (e) { toast(e.message); }
  };

  return (
    <>
      <div className="page-head">
        <div><h2 className="page-title">{L('knowledge.title')}</h2><p className="page-sub">{L('knowledge.subtitle')}</p></div>
        <button className="btn primary" onClick={() => setCreating(true)}><Icons.Plus size={16} /> {L('knowledge.newKb')}</button>
      </div>
      <div className="page-content" style={{ display: 'flex', gap: 18, minHeight: 0 }}>
        <div style={{ width: 240, flex: '0 0 240px' }}>
          <div className="panel-title">{L('knowledge.title')}</div>
          {kbs.map((k) => {
            const count = docs.filter((d) => d.kb_id === k.id).length;
            const Icon = Icons[k.icon] || Icons.Library;
            return (
              <div key={k.id} className={`kb-item ${k.id === kb?.id ? 'active' : ''}`}>
                <button className="kb-select" onClick={() => setSelected(k.id)} title={k.name}>
                  <Icon size={17} />
                  <span className="kb-item-name">{k.name}</span>
                  <span className="tiny dim">{count}</span>
                </button>
                <div className="kb-item-actions">
                  <button className="kb-act" title={L('knowledge.renameKb')} onClick={() => startRenameKb(k)}><Icons.Pencil size={13} /></button>
                  <button className="kb-act danger" title={L('common.delete')} onClick={() => removeKb(k)}><Icons.Trash2 size={13} /></button>
                </div>
              </div>
            );
          })}
          <div className="card" style={{ marginTop: 18, padding: 12 }}>
            <div className="tiny muted"><Icons.Brain size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('knowledge.ragHint')}</div>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          {kb ? (
            <>
              <div className="card kb-detail-card">
                <div className="row-between wrap">
                  <div>
                    <h3 style={{ margin: '0 0 4px' }}>{kb.name}</h3>
                    <div className="small muted">{kbDocs.length} {L('knowledge.docs')}</div>
                  </div>
                  <div className="row wrap">
                    <input ref={fileRef} type="file" multiple accept=".md,.markdown,.txt,.pdf,.docx,.csv,.json,.yaml,.yml,.zip,.xml,.sql" style={{ display: 'none' }}
                      onChange={(e) => upload(e.target.files)} />
                    <button className="btn primary" disabled={busy} onClick={() => fileRef.current?.click()}>
                      {busy ? <Icons.Loader2 size={15} className="spin" /> : <Icons.Upload size={15} />} {busy ? L('knowledge.uploading') : L('knowledge.upload')}
                    </button>
                  </div>
                </div>

                <div className="kb-desc-area">
                  <div className="row-between" style={{ marginBottom: 6, gap: 8 }}>
                    <label className="tiny muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 700 }}>
                      <Icons.StickyNote size={13} /> {L('knowledge.notesDesc')}
                    </label>
                    <div className="row" style={{ gap: 6 }}>
                      {descSaving ? <span className="tiny dim">{L('knowledge.saving')}</span>
                        : descDirty ? <button type="button" className="btn sm" onClick={saveDesc}><Icons.Check size={12} />{L('common.save')}</button>
                          : <span className="tiny dim">{L('knowledge.descHint')}</span>}
                    </div>
                  </div>
                  <textarea className="textarea kb-desc-input" rows={3}
                    value={descDraft} placeholder={L('knowledge.notesPlaceholder')}
                    onChange={(e) => setDescDraft(e.target.value)}
                    onBlur={saveDesc}
                    onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); saveDesc(); } }} />
                </div>

                <div className="tiny dim">{L('knowledge.uploadHint')}</div>
              </div>

              <div style={{ marginTop: 16 }} className="grid grid-2">
                {kbDocs.map((d) => (
                  <div key={d.id} className="card row-between">
                    <div className="row" style={{ minWidth: 0 }}>
                      <Icons.FileText size={18} color="var(--accent)" />
                      <div style={{ minWidth: 0 }}>
                        <div className="small" style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.filename}</div>
                        <div className="tiny dim">{(d.size / 1024).toFixed(1)} KB · {d.chunk_count} {L('knowledge.chunks')}</div>
                      </div>
                    </div>
                    <button className="icon-btn danger" onClick={() => removeDoc(d)}><Icons.Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
              {!kbDocs.length && <div className="card" style={{ textAlign: 'center', padding: 36, marginTop: 16, color: 'var(--text-3)' }}>{L('knowledge.noDocs')}</div>}
            </>
          ) : <div className="card" style={{ textAlign: 'center', padding: 40 }}>{L('common.empty')}</div>}
        </div>
      </div>

      {renamingKb && (renameTarget || kb) && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) { setRenamingKb(false); setRenameTarget(null); } }}>
          <div className="modal">
            <div className="modal-head"><h3 className="modal-title">{L('knowledge.renameKb')}</h3>
              <button className="icon-btn" onClick={() => { setRenamingKb(false); setRenameTarget(null); }}><Icons.X size={18} /></button></div>
            <div className="modal-body">
              <div className="field"><label>{L('knowledge.kbName')}</label>
                <input className="input" autoFocus value={kbForm.name} maxLength={80}
                  onChange={(e) => setKbForm({ ...kbForm, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') renameKb(); if (e.key === 'Escape') { setRenamingKb(false); setRenameTarget(null); } }} /></div>
              <div className="field"><label>{L('common.description')}</label><textarea className="textarea" rows={3} value={kbForm.description} onChange={(e) => setKbForm({ ...kbForm, description: e.target.value })} /></div>
            </div>
            <div className="modal-foot"><button className="btn" onClick={() => { setRenamingKb(false); setRenameTarget(null); }}>{L('common.cancel')}</button>
              <button className="btn primary" onClick={renameKb}><Icons.Check size={14} />{L('common.save')}</button></div>
          </div>
        </div>
      )}

      {creating && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setCreating(false); }}>
          <div className="modal">
            <div className="modal-head"><h3 className="modal-title">{L('knowledge.newKb')}</h3>
              <button className="icon-btn" onClick={() => setCreating(false)}><Icons.X size={18} /></button></div>
            <div className="modal-body">
              <div className="field"><label>{L('knowledge.kbName')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="field"><label>{L('common.description')}</label><textarea className="textarea" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            </div>
            <div className="modal-foot"><button className="btn" onClick={() => setCreating(false)}>{L('common.cancel')}</button>
              <button className="btn primary" onClick={create}>{L('common.save')}</button></div>
          </div>
        </div>
      )}
    </>
  );
}
