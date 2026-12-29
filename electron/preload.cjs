const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('deployStudioDesktop', {
  isDesktop: true,
  platform: process.platform,
});
