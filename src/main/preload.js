'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('shark', {
  call: async (name, ...args) => {
    const r = await ipcRenderer.invoke('shark', name, args);
    if (r.error) throw new Error(r.error);
    return r.value;
  },
  on: (fn) => ipcRenderer.on('shark-event', (_e, name, data) => fn(name, data)),
});
