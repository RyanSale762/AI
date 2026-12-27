import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { logClient, installGlobalErrorHandlers } from './logger';
import './styles.css';

installGlobalErrorHandlers();

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    logClient('error', error?.message || String(error), {
      kind: 'react-error-boundary',
      stack: error?.stack || '',
      componentStack: info?.componentStack || '',
      source: window.location?.href || '',
    });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = String(this.state.error?.message || this.state.error);
    return (
      <div className="crash-screen">
        <div className="crash-card">
          <div className="crash-badge">PolyCanto · 界面异常</div>
          <h2 className="crash-title">界面遇到了一点问题</h2>
          <p className="crash-sub">错误详情已自动写入日志文件，可重新加载界面恢复；若反复出现，请导出诊断日志发给开发者定位。</p>
          <pre className="crash-detail">{message}</pre>
          <div className="crash-actions">
            <button className="btn primary" onClick={() => window.location.reload()}>重新加载界面</button>
            <button className="btn" onClick={() => this.setState({ error: null })}>重试</button>
            <button className="btn ghost" onClick={() => window.desktop?.openLogs?.()}>打开日志目录</button>
          </div>
          <div className="crash-path">{window.desktop?.isElectron ? '日志目录：%APPDATA%\\tianqi-agent-studio\\logs' : '日志写入本地服务日志'}</div>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
