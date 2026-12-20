'use strict';
/* BuffloBrowser v16 (Chromium/Electron) preload.
   Exposes the same small __TAURI__-shaped API the existing shell /
   settings / new-tab pages already use, so their code did not need a
   rewrite. Only local file:// pages get the API: remote web pages
   loaded in a tab get nothing (no Node, no IPC). */
const { contextBridge, ipcRenderer } = require('electron');

if (window.location.protocol === 'file:') {
  const labelArg = process.argv.find(a => a.startsWith('--bb-label='));
  const label = labelArg ? labelArg.slice('--bb-label='.length) : '';
  contextBridge.exposeInMainWorld('__TAURI__', {
    core: {
      invoke: (cmd, args) => ipcRenderer.invoke('bb-command', cmd, args || {}),
    },
    event: {
      listen: (name, handler) => {
        const fn = (_event, payload) => handler({ payload });
        ipcRenderer.on(name, fn);
        return Promise.resolve(() => ipcRenderer.removeListener(name, fn));
      },
    },
    webview: {
      getCurrentWebview: () => ({ label }),
    },
  });
}
