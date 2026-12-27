const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isElectron: true,
  getStartup: () => ipcRenderer.invoke('desktop:get-startup'),
  setStartup: (enabled) => ipcRenderer.invoke('desktop:set-startup', enabled),
  registerShortcuts: (map) => ipcRenderer.invoke('desktop:register-shortcuts', map),
  openFiles: () => ipcRenderer.invoke('desktop:open-files'),
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
  windowAction: (action) => ipcRenderer.invoke('desktop:window-action', action),
  isMaximized: () => ipcRenderer.invoke('desktop:is-maximized'),
  logClient: (payload) => ipcRenderer.invoke('desktop:log-client', payload),
  openLogs: () => ipcRenderer.invoke('desktop:open-logs'),
  getLogInfo: () => ipcRenderer.invoke('desktop:get-log-info'),
  exportLogs: () => ipcRenderer.invoke('desktop:export-logs'),
  onShortcut: (callback) => {
    const handler = (_e, action) => callback(action);
    ipcRenderer.on('shortcut:trigger', handler);
    return () => ipcRenderer.removeListener('shortcut:trigger', handler);
  },
});
