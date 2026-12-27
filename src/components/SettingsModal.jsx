import React, { useEffect, useState } from 'react';
import * as Icons from 'lucide-react';
import { api } from '../api';
import { COLOR_CHOICES, normalizeTheme, buildThemeVars } from '../theme';

const STYLES = [
  { key: 'layered', label: 'styleLayered', desc: 'styleLayeredDesc', icon: 'Layers' },
  { key: 'classic', label: 'styleClassic', desc: 'styleClassicDesc', icon: 'Minus' },
  { key: 'contrast', label: 'styleContrast', desc: 'styleContrastDesc', icon: 'Contrast' },
];
const DEFAULT_SHORTCUTS = {
  newTask: 'CommandOrControl+Alt+N',
  send: 'CommandOrControl+Enter',
  settings: 'CommandOrControl+,',
  toggleSidebar: 'CommandOrControl+B',
};
// 兼容历史设置里保存的键名别名（Electron 需要字面符号，如 ","）
const ACCEL_ALIASES = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quotes: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`', Minus: '-', Equal: '=' };
const normalizeAccelerator = (acc) => (typeof acc === 'string' && acc
  ? acc.split('+').map((part) => ACCEL_ALIASES[part] ?? part).join('+')
  : acc);
const normalizeShortcuts = (map = {}) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, normalizeAccelerator(v)]));

function keyToAccelerator(e) {
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let k = e.key;
  const map = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc' };
  k = map[k] || (k.length === 1 ? k.toUpperCase() : k);
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return null;
  parts.push(k);
  return parts.join('+');
}

export default function SettingsModal({ settings, locale, L, onClose, onSave, toast }) {
  const [draft, setDraft] = useState(() => ({ ...settings, ...normalizeTheme(settings) }));
  const [shortcuts, setShortcuts] = useState(() => ({ ...DEFAULT_SHORTCUTS, ...normalizeShortcuts(settings.shortcuts || {}) }));
  const [recording, setRecording] = useState(null);
  const [startup, setStartup] = useState(!!settings.launchAtStartup);
  const [logInfo, setLogInfo] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportedPath, setExportedPath] = useState('');

  useEffect(() => {
    window.desktop?.getStartup?.().then((r) => { if (r) setStartup(!!r.openAtLogin); }).catch(() => {});
    window.desktop?.getLogInfo?.().then((info) => { if (info) setLogInfo(info); }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!recording) return;
    const handler = (e) => {
      e.preventDefault(); e.stopPropagation();
      const acc = keyToAccelerator(e);
      if (acc) { setShortcuts((s) => ({ ...s, [recording]: acc })); setRecording(null); }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [recording]);

  const save = async () => {
    const payload = { ...draft, shortcuts, launchAtStartup: startup };
    try {
      await api.put('/api/settings', payload);
      if (window.desktop?.setStartup) await window.desktop.setStartup(startup);
      if (window.desktop?.registerShortcuts) {
        const res = await window.desktop.registerShortcuts(shortcuts);
        if (res && Object.values(res).includes(false)) toast(L('settingsModal.shortcutConflict'));
      }
      await onSave(payload);
      toast(L('settingsModal.saved'));
      onClose();
    } catch (e) { toast(e.message); }
  };

  const openLogs = async () => {
    if (!window.desktop?.openLogs) return;
    try {
      const r = await window.desktop.openLogs();
      if (r && r.ok === false) toast(L('settingsModal.openLogsFailed') + (r.error ? `: ${r.error}` : ''));
    } catch (e) { toast(e.message); }
  };

  const exportLogs = async () => {
    if (!window.desktop?.exportLogs) return;
    setExporting(true);
    try {
      const r = await window.desktop.exportLogs();
      if (r?.ok) {
        setExportedPath(r.path || '');
        toast(L('settingsModal.logsExported'));
      } else {
        toast(L('settingsModal.logsExportFailed') + (r?.error ? `: ${r.error}` : ''));
      }
    } catch (e) {
      toast(L('settingsModal.logsExportFailed') + `: ${e.message}`);
    } finally {
      setExporting(false);
    }
  };

  const shortcutKeys = ['newTask', 'send', 'settings', 'toggleSidebar'];
  const { surfaceColor, fontColor, style } = normalizeTheme(draft);
  const preview = buildThemeVars(draft);
  const caption = (key) => L('settingsModal.color' + key.charAt(0).toUpperCase() + key.slice(1));

  const colorPicker = (kind, selected, onSelect) => (
    <div className="color-picker">
      {COLOR_CHOICES.map((c) => (
        <button key={c.key} className={`color-choice ${selected === c.key ? 'on' : ''}`}
          title={caption(c.key)} onClick={() => onSelect(c.key)}>
          <span className="color-dot" style={{ background: c.hex }} />
          <span className="color-label">{caption(c.key)}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal">
        <div className="modal-head"><h3 className="modal-title"><Icons.Settings size={18} style={{ verticalAlign: '-3px', marginRight: 8 }} />{L('settingsModal.title')}</h3>
          <button className="icon-btn" onClick={onClose}><Icons.X size={18} /></button></div>
        <div className="modal-body">

          <div className="settings-section card">
            <div className="section-heading"><Icons.Palette size={15} />{L('settingsModal.appearance')}</div>
            <div className="field-row">
              <div className="field"><label>{L('settingsModal.language')}</label>
                <select className="select" value={draft.locale || 'zh'} onChange={(e) => setDraft({ ...draft, locale: e.target.value })}>
                  <option value="zh">简体中文</option><option value="en">English</option>
                </select>
              </div>
              <div className="field"><label>{L('settingsModal.fontSize')} · {draft.fontSize || 14}px</label>
                <div className="range-row"><span className="tiny dim">A</span>
                  <input type="range" min="12" max="20" step="1" value={draft.fontSize || 14} onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) })} />
                  <span className="small">A</span>
                </div>
              </div>
            </div>

            <div className="field"><label><Icons.Layout size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('settingsModal.windowColor')}</label>
              {colorPicker('surface', surfaceColor, (v) => setDraft({ ...draft, surfaceColor: v }))}
            </div>
            <div className="field"><label><Icons.Type size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('settingsModal.fontColor')}</label>
              {colorPicker('font', fontColor, (v) => setDraft({ ...draft, fontColor: v }))}
            </div>

            <div className="combo-preview" style={{
              background: preview.vars['--bg'], borderColor: preview.vars['--border-strong'],
            }}>
              <div className="combo-preview-bar" style={{ background: preview.vars['--surface'], borderColor: preview.vars['--border'] }}>
                <span style={{ color: preview.vars['--text'] }}>PolyCanto · {L('settingsModal.colorPreview')}</span>
                <span className="combo-preview-btn" style={{ background: preview.vars['--accent'], color: preview.vars['--on-accent'] }}>Aa</span>
              </div>
              <div className="combo-preview-card" style={{
                background: preview.vars['--card'], borderColor: preview.vars['--card-border'],
                boxShadow: preview.vars['--card-shadow'],
              }}>
                <div style={{ color: preview.vars['--text'] }}>A PolyCanto Agent · 123</div>
                <div className="tiny" style={{ color: preview.vars['--text-2'] }}>{caption(surfaceColor)} + {caption(fontColor)}</div>
              </div>
            </div>
            {preview.lowContrast && <div className="contrast-warn"><Icons.AlertTriangle size={13} /> {L('settingsModal.contrastHint')}</div>}

            <div className="field" style={{ marginTop: 14, marginBottom: 0 }}><label>{L('settingsModal.cardStyle')}</label>
              <div className="style-grid">
                {STYLES.map((s) => (
                  <button key={s.key} className={`style-option ${style === s.key ? 'on' : ''}`}
                    onClick={() => setDraft({ ...draft, style: s.key })}>
                    <div className="style-preview" style={{
                      background: preview.vars['--pv-canvas'], borderColor: preview.vars['--pv-border'],
                    }}>
                      <div className="pv-panel" style={{
                        background: s.key === 'classic' ? preview.vars['--card'] : preview.vars['--pv-panel'],
                      }} />
                      <div className="pv-card" style={{
                        background: s.key === 'classic' ? preview.vars['--card'] : preview.vars['--pv-card'],
                        borderColor: s.key === 'contrast' ? preview.vars['--text'] : preview.vars['--pv-card-border'],
                        boxShadow: s.key === 'classic' ? 'none' : preview.vars['--pv-shadow'],
                      }} />
                    </div>
                    <div className="style-option-title" style={{ color: preview.vars['--text'] }}>{L('settingsModal.' + s.label)}</div>
                    <div className="style-option-desc" style={{ color: preview.vars['--text-2'] }}>{L('settingsModal.' + s.desc)}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="settings-section card">
            <div className="section-heading"><Icons.Power size={15} />{L('settingsModal.system')}</div>
            <label className="row-between" style={{ padding: '6px 0' }}>
              <div><strong className="small">{L('settingsModal.startup')}</strong><div className="tiny dim">{L('settingsModal.startupHint')}</div></div>
              <input type="checkbox" checked={startup} onChange={(e) => setStartup(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} />
            </label>
          </div>

          <div className="settings-section card">
            <div className="section-heading"><Icons.Keyboard size={15} />{L('settingsModal.shortcuts')}</div>
            <div className="tiny dim" style={{ marginBottom: 10 }}>{L('settingsModal.shortcutHint')}</div>
            {shortcutKeys.map((k) => (
              <div key={k} className="row-between" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)' }}>
                <span className="small">{L('settingsModal.' + (k === 'settings' ? 'openSettings' : k))}</span>
                <button className={`btn sm ${recording === k ? 'primary' : ''}`} style={{ minWidth: 160, fontFamily: 'Consolas, monospace' }}
                  onClick={() => setRecording(k)}>{recording === k ? L('settingsModal.recording') : shortcuts[k]}</button>
              </div>
            ))}
            <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => setShortcuts({ ...DEFAULT_SHORTCUTS })}><Icons.RotateCcw size={13} /> {L('settingsModal.resetDefaults')}</button>
          </div>

          {window.desktop?.isElectron && (
            <div className="settings-section card">
              <div className="section-heading"><Icons.FileText size={15} />{L('settingsModal.logs')}</div>
              <div className="tiny dim" style={{ marginBottom: 8 }}>{L('settingsModal.logsHint')}</div>
              <div className="log-path" title={logInfo?.dir || ''}>{logInfo?.dir || '…'}</div>
              <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <button type="button" className="btn sm" onClick={openLogs}>
                  <Icons.FolderOpen size={13} /> {L('settingsModal.openLogs')}
                </button>
                <button type="button" className="btn sm" disabled={exporting} onClick={exportLogs}>
                  <Icons.Download size={13} /> {exporting ? L('settingsModal.exporting') : L('settingsModal.exportLogs')}
                </button>
              </div>
              {exportedPath && (
                <div className="tiny dim" style={{ marginTop: 8, wordBreak: 'break-all' }}>{L('settingsModal.exportedTo')}{exportedPath}</div>
              )}
            </div>
          )}

          <div className="card" style={{ padding: 12 }}>
            <div className="tiny muted"><Icons.Database size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />{L('settingsModal.storage')} · {L('settingsModal.dataNote')}</div>
          </div>
        </div>
        <div className="modal-foot"><button className="btn" onClick={onClose}>{L('common.cancel')}</button>
          <button className="btn primary" onClick={save}>{L('common.save')}</button></div>
      </div>
    </div>
  );
}
