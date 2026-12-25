const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('localWindow', {
  action: (cmd, value) => ipcRenderer.invoke('native-action', cmd, value),
  onActive: callback => ipcRenderer.on('active', () => callback()),
});
