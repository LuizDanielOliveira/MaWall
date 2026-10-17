'use strict';

const { authorizeSender, requireArgs, validateRole, validateChromeAction } = require('./security.cjs');

function registerIpc({ ipcMain, windows, printing, openSettings, retry, unavailableStatus, confirmTest, confirmDrawer,
  confirmAcknowledge, chrome, panel }) {
  const handle = (channel, allowed, count, callback) => {
    ipcMain.handle(channel, async (event, ...args) => {
      authorizeSender(event, windows, allowed);
      requireArgs(args, count);
      return callback(...args);
    });
  };
  handle('mawall:printers:list', ['app', 'settings'], 0, () => printing.listPrinters());
  handle('mawall:routes:get', ['app', 'settings'], 0, () => printing.getRoutes());
  handle('mawall:routes:set', ['app', 'settings'], 2, (role, name) => printing.setRoute(role, name));
  handle('mawall:print:escpos', ['app'], 2, (base64, role) => printing.printEscPos(base64, role));
  handle('mawall:print:escpos-to', ['app'], 3, (base64, role, printerName) => printing.printEscPosTo(base64, role, printerName));
  handle('mawall:settings:open', ['app', 'unavailable'], 0, openSettings);
  handle('mawall:retry', ['unavailable'], 0, retry);
  // Reason, times and a count of failed openings only; survives the page being loaded again.
  handle('mawall:unavailable:status', ['unavailable'], 0, () => unavailableStatus());
  handle('mawall:journal:get', ['settings'], 0, () => printing.getJournal());
  handle('mawall:journal:acknowledge', ['settings'], 1, async (attemptId) => {
    if (typeof attemptId !== 'string' || !/^[a-f0-9-]{36}$/.test(attemptId)) throw new Error('Tentativa inválida.');
    if (await confirmAcknowledge()) printing.acknowledge(attemptId);
  });
  handle('mawall:printer:test', ['settings'], 1, async (role) => {
    validateRole(role);
    if (!(await confirmTest(role))) return null;
    const label = { kitchen: 'COZINHA', bar: 'BAR', cashier: 'CAIXA' }[role];
    // Fixed test slip, intentionally no drawer pulse and no financial mutation.
    const bytes = Buffer.concat([Buffer.from([0x1b, 0x40, 0x1b, 0x74, 3]),
      Buffer.from(`MAWALL - TESTE DE IMPRESSORA\nDestino: ${label}\nSem valor fiscal ou financeiro.\nConfira o papel na impressora.\n`, 'ascii'),
      Buffer.from([0x1b, 0x64, 4, 0x1d, 0x56, 0x42, 0])]);
    return printing.printTest(bytes.toString('base64'), role);
  });
  // Title bar: state snapshot and a closed list of actions, only from the bar's own view.
  handle('mawall:chrome:state', ['chrome'], 0, () => chrome.getState());
  ipcMain.handle('mawall:chrome:action', async (event, ...args) => {
    authorizeSender(event, windows, ['chrome']);
    const { name, anchor } = validateChromeAction(args, chrome.barSize());
    await chrome.action(name, anchor);
  });
  // Mac: o painel avisa só se a impressão automática de Pedidos está ligada (um booleano), para
  // o processo principal decidir se o painel pode ser pausado com a janela escondida.
  handle('mawall:panel:auto-print', ['app'], 1, (enabled) => {
    if (typeof enabled !== 'boolean') throw new Error('Estado da impressão automática inválido.');
    panel?.setAutoPrint(enabled);
  });
  handle('mawall:drawer:open', ['settings'], 0, async () => {
    const printerName = printing.getRoutes().cashier;
    if (!printerName) throw new Error('Configure e salve a impressora de caixa antes de abrir a gaveta.');
    if (!(await confirmDrawer(printerName))) return null;
    return printing.openDrawer(printerName);
  });
}

module.exports = { registerIpc };
