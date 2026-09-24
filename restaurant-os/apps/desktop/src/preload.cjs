'use strict';

const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  const printing = Object.freeze({
    listPrinters: () => ipcRenderer.invoke('mawall:printers:list'),
    getRoutes: () => ipcRenderer.invoke('mawall:routes:get'),
    setRoute: (role, printerName) => ipcRenderer.invoke('mawall:routes:set', role, printerName),
    printEscPos: (base64, role) => ipcRenderer.invoke('mawall:print:escpos', base64, role),
    openSettings: () => ipcRenderer.invoke('mawall:settings:open'),
  });
  if (window.location.origin === 'https://restaurant-os.up.railway.app') {
    contextBridge.exposeInMainWorld('mawallDesktop', Object.freeze({ version: '1', platform: 'win32', printing }));
  }
  if (window.location.href === 'mawall-local://desktop/settings.html') {
    contextBridge.exposeInMainWorld('mawallDevices', Object.freeze({
      listPrinters: printing.listPrinters, getRoutes: printing.getRoutes, setRoute: printing.setRoute,
      testPrinter: (role) => ipcRenderer.invoke('mawall:printer:test', role),
      openDrawer: () => ipcRenderer.invoke('mawall:drawer:open'),
      getJournal: () => ipcRenderer.invoke('mawall:journal:get'),
      acknowledge: (attemptId) => ipcRenderer.invoke('mawall:journal:acknowledge', attemptId),
    }));
  }
  if (window.location.href === 'mawall-local://desktop/unavailable.html') {
    contextBridge.exposeInMainWorld('mawallUnavailable', Object.freeze({
      retry: () => ipcRenderer.invoke('mawall:retry'), openSettings: printing.openSettings,
    }));
  }
}
