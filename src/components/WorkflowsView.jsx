import React, { useEffect, useRef, useState } from 'react';
import * as Icons from 'lucide-react';
import { api } from '../api';
import Markdown from './Markdown';

const AVATARS = ['Compass', 'ClipboardList', 'Network', 'Layout', 'Server', 'ShieldCheck', 'BarChart3', 'FileText', 'Bot', 'Sparkles', 'Brain', 'User'];

// 岗位流程图节点尺寸（像素）
const NODE_W = 240;
const NODE_H = 52;
const NODE_GAP = 22;
const NODE_PAD = 8;

function RoleAvatar({ role, system = false }) {
  const Icon = Icons[role?.avatar] || Icons.Bot;
  return <div className="avatar" style={{ background: system ? '#94a3b8' : (role?.color || '#6366f1') }}><Icon size={17} /></div>;
}

export default function WorkflowsView({ data, locale, L, refresh, toast, activeWorkflowId, setActiveWorkflowId, dispatchRef }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [targetRoles, setTargetRoles] = useState([]);
  const [kbPicker, setKbPicker] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [renamingId, setRenamingId] = useState(null); // 任务列表中正在重命名的任务 id
  const [renameDraft, setRenameDraft] = useState('');
  const renamingRef = useRef(null);
  const [positions, setPositions] = useState({});
  const [canvasW, setCanvasW] = useState(312);
  const [dragId, setDragId] = useState(null);
  const scrollRef = useRef(null);
  const textRef = useRef(null);
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const posRef = useRef({});
  posRef.current = positions;

  const workflows = data.workflows || [];
  const roles = (data.roles || []).filter((r) => r.enabled);
  const roleMap = new Map((data.roles || []).map((r) => [r.id, r]));
  const allModelMap = new Map((data.models || []).map((m) => [m.id, m]));
  const kbMap = new Map((data.knowledgeBases || []).map((k) => [k.id, k]));
  const wf = workflows.find((w) => w.id === activeWorkflowId) || workflows[0];
  const rolesKey = roles.map((r) => r.id).join(',');

  useEffect(() => {
    if (!wf) { setMessages([]); return; }
    api.get(`/api/workflows/${wf.id}/messages`).then(setMessages).catch((e) => toast(e.message));
  }, [wf?.id]);

  useEffect(() => {
    try { setTargetRoles(JSON.parse(wf?.role_ids || '[]').filter((id) => roleMap.has(id))); }
    catch { setTargetRoles([]); }
  }, [wf?.id, wf?.role_ids]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages.length, busy]);

  // 监听画布宽度变化，保证节点位置不超出画布
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return undefined;
    const update = () => { if (el.clientWidth) setCanvasW(el.clientWidth); };
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 从工作流保存的 flow_layout 同步节点坐标；新增或未保存过位置的岗位自动排到已保存节点下方，避免重叠
  useEffect(() => {
    let saved = {};
    try { saved = JSON.parse(wf?.flow_layout || '{}') || {}; } catch { saved = {}; }
    const cw = Math.max(NODE_W + 12, canvasRef.current?.clientWidth || canvasW || 312);
    const centered = Math.max(6, Math.round((cw - NODE_W) / 2));
    const next = {};
    let cursorY = NODE_PAD;
    roles.forEach((r) => {
      const p = saved[r.id];
      const px = Number(p?.x); const py = Number(p?.y);
      if (!p || !Number.isFinite(px) || !Number.isFinite(py)) return;
      const pos = { x: Math.max(0, Math.min(px, Math.max(0, cw - NODE_W))), y: Math.max(0, py) };
      next[r.id] = pos;
      cursorY = Math.max(cursorY, pos.y + NODE_H + NODE_GAP);
    });
    roles.forEach((r) => {
      if (next[r.id]) return;
      next[r.id] = { x: centered, y: cursorY };
      cursorY += NODE_H + NODE_GAP;
    });
    setPositions(next);
  }, [wf?.id, wf?.flow_layout, rolesKey, canvasW]);

  const newWorkflow = async () => {
    try {
      const created = await api.post('/api/workflows', { title: L('workflows.untitled'), mode: 'auto' });
      await refresh();
      setActiveWorkflowId(created.id);
      setMessages([]);
      toast(locale === 'zh' ? '已新建流程任务' : 'New workflow created');
    } catch (e) { toast(e.message); }
  };

  const deleteWorkflow = async (id) => {
    if (!window.confirm(L('workflows.deleteConfirm'))) return;
    try {
      await api.delete(`/api/workflows/${id}`);
      await refresh();
      if (activeWorkflowId === id) setActiveWorkflowId(null);
    } catch (e) { toast(e.message); }
  };

  // 任务列表内联重命名
  const startRename = (w) => {
    renamingRef.current = w.id;
    setRenameDraft(w.title || '');
    setRenamingId(w.id);
  };
  const cancelRename = () => {
    renamingRef.current = null;
    setRenamingId(null);
  };
  const commitRename = async (idArg, valueArg) => {
    const id = renamingRef.current || idArg;
    if (!id) return;
    renamingRef.current = null;
    setRenamingId(null);
    const target = workflows.find((w) => w.id === id);
    const title = String(valueArg ?? renameDraft ?? '').trim();
    if (!target || !title || title === target.title) return;
    try {
      await api.put(`/api/workflows/${id}`, { title });
      await refresh();
      toast(L('workflows.renamed'));
    } catch (e) { toast(e.message); }
  };

  const saveMeta = async (patch) => {
    if (!wf) return;
    try { await api.put(`/api/workflows/${wf.id}`, patch); await refresh(); }
    catch (e) { toast(e.message); }
  };

  const send = async () => {
    if (!wf || !text.trim() || busy) return;
    const payload = { text: text.trim(), targetRoleIds: targetRoles, mode: wf.mode, locale };
    setText('');
    setBusy(true);
    try {
      const res = await api.post(`/api/workflows/${wf.id}/dispatch`, payload);
      setMessages((prev) => [...prev, res.userMessage, ...res.outputs.map((o) => ({
        id: o.id, sender_type: 'assistant', role_id: o.role.id, model_id: o.role.model_id,
        content: o.content, meta: JSON.stringify(o.meta || {}), created_at: new Date().toISOString(),
      }))]);
      await refresh();
    } catch (e) {
      toast(e.message);
      const msgs = await api.get(`/api/workflows/${wf.id}/messages`).catch(() => null);
      if (msgs) setMessages(msgs);
    } finally { setBusy(false); }
  };

  useEffect(() => {
    if (dispatchRef) dispatchRef.current = { newTask: newWorkflow, send };
  });

  const persistRoles = (next) => {
    setTargetRoles(next);
    if (wf) saveMeta({ role_ids: next });
  };
  const toggleRole = (id) => {
    const next = targetRoles.includes(id) ? targetRoles.filter((x) => x !== id) : [...targetRoles, id];
    persistRoles(next);
  };
  const toggleAllRoles = () => {
    const allOn = roles.length > 0 && targetRoles.length === roles.length;
    persistRoles(allOn ? [] : roles.map((r) => r.id));
  };
  const resetLayout = () => {
    if (!wf) return;
    saveMeta({ flow_layout: {} });
  };

  // ---- 节点拖动：按下后移动超过 4px 视为拖动，否则视为点击切换参与状态 ----
  const startDrag = (e, role) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button')) return;
    const p = positions[role.id];
    if (!p) return;
    dragRef.current = { id: role.id, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, pointerId: e.pointerId, last: p };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  const moveDrag = (e) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.sx; const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) { d.moved = true; setDragId(d.id); }
    e.preventDefault();
    const cw = canvasRef.current?.clientWidth || canvasW;
    const nx = Math.max(0, Math.min(d.ox + dx, Math.max(0, cw - NODE_W)));
    const ny = Math.max(0, d.oy + dy);
    d.last = { x: nx, y: ny };
    setPositions((prev) => ({ ...prev, [d.id]: { x: nx, y: ny } }));
  };
  const endDrag = (e) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    setDragId(null);
    if (!d.moved) { toggleRole(d.id); return; }
    const latest = { ...posRef.current, [d.id]: d.last };
    if (wf) saveMeta({ flow_layout: latest });
  };

  // 参与本次任务的岗位，按流程图位置自上而下排序（同高时按左右），即交接顺序
  const orderedSelected = roles
    .filter((r) => targetRoles.includes(r.id))
    .sort((a, b) => {
      const pa = positions[a.id] || { x: 0, y: 0 };
      const pb = positions[b.id] || { x: 0, y: 0 };
      return pa.y - pb.y || pa.x - pb.x || (a.sort_order || 0) - (b.sort_order || 0);
    });
  const stepIndex = new Map(orderedSelected.map((r, i) => [r.id, i + 1]));
  const maxY = roles.reduce((m, r) => Math.max(m, positions[r.id]?.y ?? 0), 0);
  const canvasH = Math.max(230, maxY + NODE_H + NODE_PAD + 8);

  const toggleKb = (id) => {
    if (!wf) return;
    let cur = [];
    try { cur = JSON.parse(wf.kb_ids || '[]'); } catch { cur = []; }
    saveMeta({ kb_ids: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };

  const boundKbs = (() => { try { return JSON.parse(wf?.kb_ids || '[]'); } catch { return []; } })();
  const roleDisplayName = (role) => (locale === 'zh' ? role?.name : (role?.name_en || role?.name));

  return (
    <div className="wf-layout">
      <div className="wf-list">
        <div className="wf-list-head">
          <span className="panel-title" style={{ margin: 0 }}>{L('workflows.taskList')}</span>
          <button className="icon-btn" title={L('workflows.newTask')} onClick={newWorkflow}><Icons.Plus size={17} /></button>
        </div>
        <div className="wf-items">
          {workflows.map((w) => (
            <div key={w.id} className={`wf-item ${w.id === wf?.id ? 'active' : ''} ${renamingId === w.id ? 'renaming' : ''}`}>
              <Icons.Workflow size={15} style={{ marginTop: 2, flex: '0 0 auto' }} />
              <div style={{ minWidth: 0, flex: 1 }} onClick={() => setActiveWorkflowId(w.id)}
                onDoubleClick={(e) => { e.stopPropagation(); startRename(w); }}>
                {renamingId === w.id ? (
                  <input
                    className="input input-sm wf-rename-input"
                    value={renameDraft}
                    autoFocus
                    maxLength={80}
                    onClick={(e) => e.stopPropagation()}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); commitRename(w.id, e.currentTarget.value); }
                      else if (e.key === 'Escape') { e.preventDefault(); cancelRename(); }
                    }}
                    onBlur={(e) => { if (renamingRef.current === w.id) commitRename(w.id, e.target.value); }}
                  />
                ) : (
                  <>
                    <div className="wf-item-title" title={w.title}>{w.title}</div>
                    <div className="wf-item-date">{new Date(w.updated_at).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>
                  </>
                )}
              </div>
              <div className="wf-item-actions">
                <button className="wf-act" title={L('workflows.rename')} onClick={(e) => { e.stopPropagation(); setActiveWorkflowId(w.id); startRename(w); }}><Icons.Pencil size={12} /></button>
                <button className="wf-del" title={L('common.delete')} onClick={(e) => { e.stopPropagation(); deleteWorkflow(w.id); }}><Icons.Trash2 size={13} /></button>
              </div>
            </div>
          ))}
          {!workflows.length && <div className="small dim" style={{ padding: 12 }}>{L('workflows.noTasks')}</div>}
        </div>
      </div>

      <div className="wf-center">
        <div className="wf-topbar">
          {renaming ? (
            <input className="input" style={{ maxWidth: 260 }} value={titleDraft} autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { saveMeta({ title: titleDraft }); setRenaming(false); } if (e.key === 'Escape') setRenaming(false); }}
              onBlur={() => { saveMeta({ title: titleDraft }); setRenaming(false); }} />
          ) : (
            <strong style={{ fontSize: 'calc(var(--fs) * 1.02)', cursor: 'pointer' }} onClick={() => { setTitleDraft(wf?.title || ''); setRenaming(true); }}>
              {wf?.title || L('workflows.untitled')}
            </strong>
          )}
          <div className="spacer" />
          <div className="seg">
            <button className={wf?.mode === 'auto' ? 'active' : ''} onClick={() => saveMeta({ mode: 'auto' })} title={L('workflows.autoHint')}>{L('workflows.auto')}</button>
            <button className={wf?.mode === 'manual' ? 'active' : ''} onClick={() => saveMeta({ mode: 'manual' })} title={L('workflows.manualHint')}>{L('workflows.manual')}</button>
          </div>
          <button className="btn sm" onClick={() => setKbPicker(!kbPicker)}><Icons.BookOpen size={14} /> {L('workflows.bindKb')} ({boundKbs.length})</button>
        </div>

        {kbPicker && (
          <div style={{ padding: '10px 18px', background: 'var(--surface-2)', borderBottom: '1px solid var(--border)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="small muted">{L('workflows.bindKb')}:</span>
            {(data.knowledgeBases || []).map((kb) => (
              <button key={kb.id} className={`kb-chip ${boundKbs.includes(kb.id) ? 'on' : ''}`} onClick={() => toggleKb(kb.id)}>
                <Icons.Library size={12} /> {kb.name}
              </button>
            ))}
            {!boundKbs.length && <span className="tiny dim">{L('workflows.noKb')}</span>}
          </div>
        )}

        <div className="messages" ref={scrollRef}>
          {messages.length === 0 && (
            <div className="card" style={{ textAlign: 'center', margin: 'auto', maxWidth: 460, padding: 30 }}>
              <Icons.Sparkles size={30} color="var(--accent)" />
              <h3 style={{ margin: '12px 0 6px' }}>{L('workflows.title')}</h3>
              <p className="muted small" style={{ margin: 0 }}>{L('workflows.welcome')}</p>
            </div>
          )}
          {messages.map((m) => {
            const role = roleMap.get(m.role_id);
            let meta = {};
            try { meta = typeof m.meta === 'string' ? (JSON.parse(m.meta || '{}') || {}) : (m.meta || {}); } catch { meta = {}; }
            const isUser = m.sender_type === 'user';
            const isSystem = m.sender_type === 'system';
            return (
              <div key={m.id} className={`msg ${isUser ? 'user' : isSystem ? 'system' : ''}`}>
                {!isUser && <RoleAvatar role={role} system={isSystem} />}
                <div className="msg-body" style={{ maxWidth: '100%' }}>
                  <div className="msg-head">
                    <span className="msg-name">{isUser ? (locale === 'zh' ? '我' : 'You') : isSystem ? (locale === 'zh' ? '系统提示' : 'System') : (locale === 'zh' ? role?.name : (role?.name_en || role?.name))}</span>
                    {role && <span className="badge" style={{ background: role.color + '20', color: role.color }}>{L('workflows.stage' + (meta.stage === 'dispatch' ? 'Dispatch' : meta.stage === 'single' ? 'Single' : 'Plan'))}</span>}
                    {meta.step && meta.total > 1 && <span className="badge accent">{L('workflows.stepBadge').replace('{n}', meta.step)}</span>}
                    {meta.handoffFrom && <span className="badge green"><Icons.CornerDownRight size={11} />{L('workflows.handoffFrom').replace('{name}', meta.handoffFrom.name)}</span>}
                    {meta.modelName && <span className="badge">{meta.modelName}</span>}
                    {meta.demo && <span className="badge amber">{L('workflows.demo')}</span>}
                  </div>
                  <div className="msg-bubble"><Markdown text={m.content} /></div>
                  {meta.handoffTo && (
                    <div className="handoff-line" title={L('workflows.handoffHint')}>
                      <Icons.AtSign size={12} />{L('workflows.handoffTo').replace('{name}', meta.handoffTo.name)}
                    </div>
                  )}
                  {meta.chainDone && (
                    <div className="handoff-line done"><Icons.CheckCircle2 size={12} />{L('workflows.chainDone')}</div>
                  )}
                  {(meta.latencyMs || meta.sources?.length || meta.skills?.length) && (
                    <div className="msg-meta">
                      {meta.latencyMs != null && <span>{meta.latencyMs}ms</span>}
                      {meta.tokens ? <span>{meta.tokens} tokens</span> : null}
                      {meta.skills?.length ? <span>🛠 {meta.skills.join(' · ')}</span> : null}
                      {meta.sources?.length ? <span>📚 {meta.sources.join(' · ')}</span> : null}
                    </div>
                  )}
                </div>
                {isUser && <RoleAvatar role={{ avatar: 'User', color: 'var(--accent)' }} />}
              </div>
            );
          })}
          {busy && (
            <div className="msg">
              <RoleAvatar role={{ avatar: 'Sparkles', color: 'var(--accent)' }} />
              <div className="msg-body">
                <div className="msg-name">{L('workflows.sending')}</div>
                <div className="msg-bubble small muted"><Icons.Loader2 size={15} className="spin" /> {L('workflows.sending')}…</div>
              </div>
            </div>
          )}
        </div>

        <div className="composer">
          <div className="composer-box">
            <textarea ref={textRef} value={text} placeholder={L('workflows.placeholder')}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
            <div className="composer-foot">
              <span className="composer-hint">{wf?.mode === 'auto' ? L('workflows.autoHint') : L('workflows.manualHint')}</span>
              <button className="btn primary sm" disabled={busy || !text.trim() || !wf} onClick={send}>
                {busy ? <Icons.Loader2 size={14} className="spin" /> : <Icons.Send size={14} />} {L('workflows.send')}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="wf-right">
        <div className="row-between" style={{ marginBottom: 6 }}>
          <h4 className="panel-title" style={{ margin: 0 }}><Icons.GitBranch size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('workflows.flowTitle')}</h4>
          <div className="row" style={{ gap: 2 }}>
            <button className="btn sm ghost" onClick={toggleAllRoles} disabled={!roles.length}>
              {roles.length > 0 && targetRoles.length === roles.length ? L('common.reset') : L('common.selectAll')}
            </button>
            <button className="icon-btn" title={L('workflows.flowReset')} onClick={resetLayout} disabled={!wf}><Icons.RotateCcw size={14} /></button>
          </div>
        </div>
        <p className="tiny dim" style={{ marginTop: 0, marginBottom: 8, lineHeight: 1.55 }}>{L('workflows.flowHint')}</p>
        <div className="row" style={{ gap: 6, marginBottom: 8 }}>
          <span className="badge accent"><Icons.AtSign size={11} />{L('workflows.flowSelected')} {orderedSelected.length}/{roles.length}</span>
          <span className="tiny dim">{L('workflows.handoffHint')}</span>
        </div>

        {roles.length === 0 ? (
          <div className="flow-empty"><Icons.Users size={14} />{L('workflows.flowEmpty')}</div>
        ) : (
          <div className="flow-canvas" ref={canvasRef} style={{ height: canvasH }}>
            <svg className="flow-links" width={canvasW} height={canvasH} viewBox={`0 0 ${canvasW} ${canvasH}`} aria-hidden="true">
              <defs>
                <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--accent)" />
                </marker>
              </defs>
              {orderedSelected.slice(0, -1).map((r, i) => {
                const a = positions[r.id];
                const b = positions[orderedSelected[i + 1].id];
                if (!a || !b) return null;
                const x1 = a.x + NODE_W / 2; const x2 = b.x + NODE_W / 2;
                const down = b.y >= a.y;
                const y1 = down ? a.y + NODE_H : a.y;
                const y2 = down ? b.y : b.y + NODE_H;
                const off = Math.max(16, Math.abs(y2 - y1) * 0.45);
                const d = `M ${x1} ${y1} C ${x1} ${y1 + (down ? off : -off)}, ${x2} ${y2 - (down ? off : -off)}, ${x2} ${y2}`;
                return <path key={r.id} d={d} className="flow-link" markerEnd="url(#flow-arrow)" />;
              })}
            </svg>
            {roles.map((r) => {
              const p = positions[r.id];
              if (!p) return null;
              const on = targetRoles.includes(r.id);
              const step = stepIndex.get(r.id);
              const model = allModelMap.get(r.model_id);
              const label = roleDisplayName(r);
              const AvatarIcon = Icons[r.avatar] || Icons.Bot;
              return (
                <div key={r.id}
                  className={`flow-node ${on ? 'on' : ''} ${dragId === r.id ? 'dragging' : ''}`}
                  style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}
                  onPointerDown={(e) => startDrag(e, r)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}>
                  <span className="flow-node-avatar" style={{ background: r.color || '#6366f1' }}><AvatarIcon size={16} /></span>
                  <div className="flow-node-main">
                    <div className="flow-node-name">{label}</div>
                    <div className="flow-node-model"><Icons.Cpu size={10} />{model?.name || L('roles.demoModel')}</div>
                  </div>
                  <button type="button" className="flow-at" title={`@${label}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); setText((s) => `${s}@${label} `); textRef.current?.focus(); }}>
                    <Icons.AtSign size={12} />
                  </button>
                  {on
                    ? <span className="flow-step" title={L('workflows.flowSelected')}>{step}</span>
                    : <span className="flow-step idle"><Icons.Minus size={11} /></span>}
                </div>
              );
            })}
          </div>
        )}

        <div className="section-heading" style={{ marginTop: 14 }}>{L('workflows.bindKb')}</div>
        {boundKbs.length ? boundKbs.map((id) => kbMap.get(id)).filter(Boolean).map((kb) => (
          <div key={kb.id} className="row small" style={{ padding: '5px 0' }}><Icons.BookOpen size={13} color="var(--accent)" /> {kb.name}</div>
        )) : <div className="tiny dim">{L('workflows.noKb')}</div>}
      </div>
    </div>
  );
}
