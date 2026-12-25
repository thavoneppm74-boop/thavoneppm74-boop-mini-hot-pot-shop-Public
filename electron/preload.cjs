'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('desktop:get-info'),
  getBackendConfig: () => ipcRenderer.invoke('desktop:get-backend-config'),
  setBackendConfig: (backendUrl, voiceBackendUrl) =>
    ipcRenderer.invoke('desktop:set-backend-config', backendUrl, voiceBackendUrl),
  setVoiceBackendUrl: (voiceBackendUrl) =>
    ipcRenderer.invoke('desktop:set-voice-backend-url', voiceBackendUrl),
  retryConnect: () => ipcRenderer.invoke('desktop:retry-connect'),
  getMicStatus: () => ipcRenderer.invoke('desktop:get-mic-status'),
  openMicSettings: () => ipcRenderer.invoke('desktop:open-mic-settings'),
  openSoundSettings: () => ipcRenderer.invoke('desktop:open-sound-settings'),
  checkBackendHealth: (origin) => ipcRenderer.invoke('desktop:check-backend-health', origin),
  openDisplayScreen: (mode) => ipcRenderer.invoke('desktop:open-display-screen', mode),
  windowControl: (action) => ipcRenderer.invoke('desktop:window-control', action),
});
