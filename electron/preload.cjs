const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deployStudioDesktop', {
  isDesktop: true,
  platform: process.platform,
  getApiToken: () => ipcRenderer.invoke('deploy-studio:get-api-token'),
});
