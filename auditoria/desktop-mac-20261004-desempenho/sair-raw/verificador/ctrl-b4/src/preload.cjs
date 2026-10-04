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
    // O painel só usa a impressão nativa quando reconhece a plataforma. No Mac ela é declarada
    // como é ('darwin'): o painel de hoje aceita só 'win32' e segue imprimindo pelo navegador até
    // aceitar o Mac, depois da validação física pela janela Dispositivos.
    const platform = process.platform === 'darwin' ? 'darwin' : 'win32';
    contextBridge.exposeInMainWorld('mawallDesktop', Object.freeze({ version: '1', platform, printing }));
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
      status: () => ipcRenderer.invoke('mawall:unavailable:status'),
    }));
  }
  if (window.location.href === 'mawall-local://desktop/titlebar.html') {
    contextBridge.exposeInMainWorld('mawallChrome', Object.freeze({
      getState: () => ipcRenderer.invoke('mawall:chrome:state'),
      action: (name, anchor) => (anchor === undefined
        ? ipcRenderer.invoke('mawall:chrome:action', name)
        : ipcRenderer.invoke('mawall:chrome:action', name, anchor)),
      // The page receives only the state object, never the IPC event or sender.
      onState: (callback) => {
        if (typeof callback !== 'function') throw new TypeError('Callback inválido.');
        ipcRenderer.on('mawall:chrome:state', (_event, state) => { callback(state); });
      },
    }));
  }
}
