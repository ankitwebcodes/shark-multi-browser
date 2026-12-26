'use strict';
const { ipcMain } = require('electron');
const trusted = new Set(); // web contents that show Shark's own interface

function guard(wc) {
  const id = wc.id;
  trusted.add(id);
  wc.once('destroyed', () => trusted.delete(id));
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
}
function serve(api) {
  ipcMain.handle('shark', async (e, name, args) => {
    if (!trusted.has(e.sender.id) || e.senderFrame !== e.sender.mainFrame || !Object.hasOwn(api, name)) return { error: 'Not allowed' };
    try { return { value: await api[name](e, ...args) }; } catch (err) { return { error: err.message }; }
  });
}
module.exports = { guard, serve };
