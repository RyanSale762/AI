import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as Icons from 'lucide-react';
import { api } from './api';
import { t } from './i18n';
import { applyTheme } from './theme';
import WorkflowsView from './components/WorkflowsView';
import RolesView from './components/RolesView';
import ModelsView from './components/ModelsView';
import SkillsView from './components/SkillsView';
import KnowledgeView from './components/KnowledgeView';
import SettingsModal from './components/SettingsModal';

const NAV = [
  { key: 'workflows', icon: 'Workflow' },
  { key: 'roles', icon: 'Users' },
  { key: 'models', icon: 'Cpu' },
  { key: 'skills', icon: 'Wand2' },
  { key: 'knowledge', icon: 'Library' },
];

export default function App() {
  const [data, setData] = useState({});
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState('workflows');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeWorkflowId, setActiveWorkflowId] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const dispatchRef = useRef(null);
  const toastTimer = useRef(null);

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 3200);
  }, []);

  const refresh = useCallback(async () => {
    const d = await api.get('/api/bootstrap');
    setData(d);
    setActiveWorkflowId((cur) => cur || d.workflows?.[0]?.id || null);
    setReady(true);
    return d;
  }, []);

  useEffect(() => { refresh().catch((e) => { setReady(true); toast(e.message); }); }, [refresh, toast]);

  const settings = data.settings || {};
  const locale = settings.locale === 'en' ? 'en' : 'zh';
  const L = (path) => t(locale, path);

  useEffect(() => {
    applyTheme(settings);
    document.documentElement.style.setProperty('--fs', `${settings.fontSize || 14}px`);
    document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN';
  }, [settings.surfaceColor, settings.fontColor, settings.style, settings.fontSize, locale]);

  // 启动后注册全局快捷键
  useEffect(() => {
    if (!ready) return;
    const map = data.settings?.shortcuts;
    if (!map || !window.desktop?.registerShortcuts) return;
    try {
      Promise.resolve(window.desktop.registerShortcuts(map)).catch(() => {});
    } catch { /* ignore */ }
  }, [ready, data.settings?.shortcuts]);

  const go = useCallback((key) => setPage(key), []);

  useEffect(() => {
    const off = window.desktop?.onShortcut?.((action) => {
      if (action === 'newTask') { go('workflows'); dispatchRef.current?.newTask?.(); }
      else if (action === 'settings') setSettingsOpen(true);
      else if (action === 'toggleSidebar') setSidebarCollapsed((v) => !v);
      else if (action === 'send') dispatchRef.current?.send?.();
    });
    return off;
  }, [go]);

  const switchLocale = async () => {
    const next = locale === 'zh' ? 'en' : 'zh';
    await api.put('/api/settings', { locale: next });
    await refresh();
  };

  const win = (action) => window.desktop?.windowAction?.(action);

  return (
    <div className="app">
      <div className="titlebar">
        <div className="titlebar-left">
          <img className="brand-mark" src="./logo.svg" alt="PolyCanto" />
          <span className="brand-name">{L('appName')}</span>
          <span className="version-tag">{L('appSub')}</span>
        </div>
        <div className="titlebar-right">
          {ready && (
            <>
              <button className="btn sm ghost" onClick={switchLocale} title="Language / 语言">
                <Icons.Globe size={14} /> {locale === 'zh' ? 'EN' : '中文'}
              </button>
              <button className="icon-btn" data-action="settings" title={L('settings')} onClick={() => setSettingsOpen(true)}><Icons.Settings size={17} /></button>
            </>
          )}
          {window.desktop?.isElectron && (
            <>
              <button className="win-btn" title="Minimize" onClick={() => win('minimize')}><Icons.Minus size={14} /></button>
              <button className="win-btn" title="Maximize" onClick={() => win('maximize')}><Icons.Square size={12} /></button>
              <button className="win-btn close" title="Close" onClick={() => win('close')}><Icons.X size={16} /></button>
            </>
          )}
        </div>
      </div>

      {!ready && (
        <div className="lock-wrap">
          <Icons.Loader2 size={26} className="spin" style={{ color: 'var(--accent)' }} />
        </div>
      )}

      {ready && (
        <div className="body">
          <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
            <div className="nav-label"><span className="version-dot" />{L('appSub')}</div>
            {NAV.map((n) => {
              const Icon = Icons[n.icon] || Icons.Box;
              return (
                <button key={n.key} className={`nav-item ${page === n.key ? 'active' : ''}`} onClick={() => go(n.key)} title={L('nav.' + n.key)}>
                  <Icon size={18} /><span>{L('nav.' + n.key)}</span>
                </button>
              );
            })}
            <div className="sidebar-foot">
              <div className="by-line"><span className="dot" /><span>{L('byLine')}</span></div>
            </div>
          </aside>

          <main className="main">
            {page === 'workflows' && (
              <WorkflowsView data={data} locale={locale} L={L} refresh={refresh} toast={toast}
                activeWorkflowId={activeWorkflowId} setActiveWorkflowId={setActiveWorkflowId} dispatchRef={dispatchRef} />
            )}
            {page === 'roles' && <RolesView data={data} locale={locale} L={L} refresh={refresh} toast={toast} />}
            {page === 'models' && <ModelsView data={data} locale={locale} L={L} refresh={refresh} toast={toast} />}
            {page === 'skills' && <SkillsView data={data} locale={locale} L={L} refresh={refresh} toast={toast} />}
            {page === 'knowledge' && <KnowledgeView data={data} locale={locale} L={L} refresh={refresh} toast={toast} />}
          </main>
        </div>
      )}

      {settingsOpen && ready && <SettingsModal settings={settings} locale={locale} L={L}
        onClose={() => setSettingsOpen(false)}
        onSave={async () => { await refresh(); }}
        toast={toast} />}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}
