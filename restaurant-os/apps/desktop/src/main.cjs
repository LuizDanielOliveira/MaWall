'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { APP_URL, SETTINGS_URL, UNAVAILABLE_URL, isAppUrl, isExternalHttps } = require('./security.cjs');
const { DesktopStore } = require('./store.cjs');
const { PrintService } = require('./printing.cjs');
const { createRawSubmitter, unpackedScriptPath } = require('./spooler.cjs');
const { registerIpc } = require('./ipc.cjs');
const { installPermissions } = require('./permissions.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: 'mawall-local', privileges: { standard: true, secure: true } }]);
app.enableSandbox();
app.setAppUserModelId('com.mawall.desktop');

let mainWindow;
let settingsWindow;
let printing;
let exiting = false;
let externalPromptOpen = false;
let unavailableLoading;
const auxiliaryWindows = new Set();
const icon = path.join(__dirname, '..', 'assets', 'icon.ico');
const localCsp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function configureSession(ses, allowDownloads = false) {
  installPermissions(ses, { getMainWindow: () => mainWindow, prompt: async (permission) => {
    const label = permission === 'notifications' ? 'mostrar notificações' : 'acessar a localização deste computador';
    return (await dialog.showMessageBox(mainWindow, { type: 'question', title: 'Permissão do MaWall',
      message: `Permitir que o MaWall possa ${label}?`,
      detail: 'A permissão vale somente nesta sessão do cliente, para o sistema oficial do MaWall.',
      buttons: ['Não permitir', 'Permitir nesta sessão'], defaultId: 0, cancelId: 0, noLink: true })).response === 1;
  } });
  ses.on('will-download', (event, item, contents) => {
    const trusted = contents && (contents === mainWindow?.webContents || [...auxiliaryWindows].some((win) => win.webContents === contents));
    const filename = path.basename(item.getFilename());
    const extension = path.extname(filename).slice(1).toLowerCase();
    const allowedExtensions = ['pdf', 'csv', 'xlsx', 'json', 'txt', 'zip'];
    const safeSource = (url) => isExternalHttps(url) || url.startsWith(`blob:${APP_URL}`);
    if (!allowDownloads || !trusted || !isAppUrl(contents.getURL()) ||
        !allowedExtensions.includes(extension) || !item.getURLChain().every(safeSource)) {
      event.preventDefault();
      return;
    }
    // Electron displays this dialog; no forced save path and no automatic opening/execution.
    item.setSaveDialogOptions({ title: 'Salvar documento do MaWall', buttonLabel: 'Salvar',
      defaultPath: path.join(app.getPath('downloads'), filename),
      filters: [{ name: `Documento ${extension.toUpperCase()}`, extensions: [extension] }] });
  });
  const files = new Map([
    ['/settings.html', ['settings.html', 'text/html; charset=utf-8']],
    ['/unavailable.html', ['unavailable.html', 'text/html; charset=utf-8']],
    ['/settings.js', ['settings.js', 'text/javascript; charset=utf-8']],
    ['/unavailable.js', ['unavailable.js', 'text/javascript; charset=utf-8']],
    ['/local.css', ['local.css', 'text/css; charset=utf-8']],
  ]);
  ses.protocol.handle('mawall-local', async (request) => {
    const url = new URL(request.url);
    const entry = files.get(url.pathname);
    if (request.method !== 'GET' || url.hostname !== 'desktop' || url.port || url.username || url.password || url.search || !entry) {
      return new Response('Not found', { status: 404 });
    }
    return new Response(await fs.readFile(path.join(__dirname, 'ui', entry[0])), {
      headers: { 'Content-Type': entry[1], 'Content-Security-Policy': localCsp,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    });
  });
}

function preferences(partition, nativeBridge = true) {
  return { ...(nativeBridge ? { preload: path.join(__dirname, 'preload.cjs') } : {}), partition,
    contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false, sandbox: true, webSecurity: true,
    allowRunningInsecureContent: false, webviewTag: false, spellcheck: false,
    navigateOnDragDrop: false };
}

async function openExternal(url) {
  if (!isExternalHttps(url) || externalPromptOpen || !mainWindow || mainWindow.isDestroyed()) return;
  externalPromptOpen = true;
  try {
    const choice = await dialog.showMessageBox(mainWindow, { type: 'question', title: 'Abrir link externo',
      message: 'Abrir este endereço no navegador padrão?', detail: url,
      buttons: ['Cancelar', 'Abrir navegador'], defaultId: 0, cancelId: 0, noLink: true });
    if (choice.response === 1) await shell.openExternal(new URL(url).href, { activate: true });
  } finally { externalPromptOpen = false; }
}

function protectWindow(win, kind) {
  const isRemote = kind === 'app' || kind === 'auxiliary';
  const allowedNavigation = (url) => isRemote ? isAppUrl(url) : url === SETTINGS_URL;
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('will-navigate', (event, url) => {
    if (!allowedNavigation(url)) {
      event.preventDefault();
      if (isRemote) void openExternal(url).catch(() => {});
    }
  });
  win.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && (!isRemote || !isSafeFrameUrl(event.url))) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event) => {
    if (event.isMainFrame ? !allowedNavigation(event.url) : !isRemote || !isSafeFrameUrl(event.url)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (kind === 'app' && isAppUrl(url) && auxiliaryWindows.size < 2) {
      return { action: 'allow', outlivesOpener: false, createWindow: (options) => {
        const child = new BrowserWindow({ ...options, width: 1100, height: 800, icon,
          webPreferences: preferences('persist:mawall', false) });
        auxiliaryWindows.add(child);
        protectWindow(child, 'auxiliary');
        child.on('closed', () => auxiliaryWindows.delete(child));
        return child.webContents;
      } };
    }
    if (isRemote && !isAppUrl(url)) void openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) {
      event.preventDefault();
      if (kind === 'app') void confirmReload();
    }
  });
}

function isSafeFrameUrl(url) {
  return isExternalHttps(url) || url === 'about:blank' || url === 'about:srcdoc' || url.startsWith(`blob:${APP_URL}`);
}

async function showUnavailable() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.getURL() === UNAVAILABLE_URL) return;
  if (!unavailableLoading) unavailableLoading = mainWindow.loadURL(UNAVAILABLE_URL).finally(() => { unavailableLoading = null; });
  await unavailableLoading;
}

async function loadApp() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try { await mainWindow.loadURL(APP_URL); }
  catch { await showUnavailable(); }
}

async function confirmReload() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.webContents.getURL() === UNAVAILABLE_URL) return loadApp();
  const choice = await dialog.showMessageBox(mainWindow, { type: 'question', title: 'Recarregar MaWall',
    message: 'Recarregar a tela atual?', detail: 'Alterações não salvas podem ser perdidas. Nenhuma impressão será repetida automaticamente.',
    buttons: ['Continuar trabalhando', 'Recarregar'], defaultId: 0, cancelId: 0, noLink: true });
  if (choice.response === 1) mainWindow.webContents.reload();
}

async function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) { settingsWindow.focus(); return; }
  settingsWindow = new BrowserWindow({ title: 'Dispositivos — MaWall', width: 880, height: 760,
    minWidth: 620, minHeight: 540, parent: mainWindow, autoHideMenuBar: true,
    backgroundColor: '#141416', icon, webPreferences: preferences('persist:mawall-local') });
  settingsWindow.setMenu(null);
  protectWindow(settingsWindow, 'settings');
  settingsWindow.on('closed', () => { settingsWindow = null; });
  await settingsWindow.loadURL(SETTINGS_URL);
}

function createMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'MaWall', submenu: [
      { label: 'Dispositivos…', click: () => { void openSettings(); } },
      { label: 'Recarregar tela…', accelerator: 'Ctrl+R', click: () => { void confirmReload(); } },
      { type: 'separator' },
      { label: 'Sobre o MaWall', click: () => { void dialog.showMessageBox(mainWindow, {
        type: 'info', title: 'Sobre o MaWall', message: `MaWall para Windows ${app.getVersion()}`,
        detail: 'Cliente online. A operação exige conexão com o servidor.\nImpressão nativa usa as impressoras instaladas neste Windows.\nA aceitação pelo Windows não confirma a saída física do papel.\nAtualizações deste cliente são instaladas manualmente, fora da operação.',
      }); } },
      { type: 'separator' }, { label: 'Sair', role: 'quit' },
    ] },
    { label: 'Editar', submenu: [{ role: 'undo', label: 'Desfazer' }, { role: 'redo', label: 'Refazer' },
      { type: 'separator' }, { role: 'cut', label: 'Recortar' }, { role: 'copy', label: 'Copiar' },
      { role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' }] },
    { label: 'Exibir', submenu: [{ role: 'resetZoom', label: 'Tamanho original' },
      { role: 'zoomIn', label: 'Ampliar' }, { role: 'zoomOut', label: 'Reduzir' },
      { role: 'togglefullscreen', label: 'Tela cheia' }] },
  ]));
}

async function start() {
  if (process.platform !== 'win32') throw new Error('Esta versão do MaWall Desktop é destinada ao Windows.');
  configureSession(session.fromPartition('persist:mawall'), true);
  configureSession(session.fromPartition('persist:mawall-local'));
  const store = new DesktopStore(path.join(app.getPath('userData'), 'devices'));
  mainWindow = new BrowserWindow({ title: 'MaWall', width: 1440, height: 960, minWidth: 960, minHeight: 640,
    show: false, backgroundColor: '#141416', icon, webPreferences: preferences('persist:mawall') });
  protectWindow(mainWindow, 'app');
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.on('did-fail-load', (_event, code, _description, failedUrl, isMainFrame) => {
    if (isMainFrame && code !== -3 && isAppUrl(failedUrl)) void showUnavailable().catch(() => {});
  });
  mainWindow.webContents.on('render-process-gone', () => { void showUnavailable().catch(() => {}); });
  mainWindow.on('closed', () => { mainWindow = null; });
  printing = new PrintService({ store,
    listPrinters: () => mainWindow.webContents.getPrintersAsync(),
    submitRaw: createRawSubmitter({ scriptPath: unpackedScriptPath(__dirname),
      powershellPath: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') }),
  });
  registerIpc({ ipcMain, printing, openSettings, retry: loadApp,
    windows: { app: () => mainWindow, unavailable: () => mainWindow, settings: () => settingsWindow },
    confirmTest: async () => (await dialog.showMessageBox(settingsWindow, { type: 'question', title: 'Teste de impressora',
      message: 'Enviar uma folha de teste à impressora escolhida?', detail: 'O teste consome papel. Ele não abre a gaveta nem altera vendas ou pagamentos.',
      buttons: ['Cancelar', 'Enviar teste'], defaultId: 0, cancelId: 0, noLink: true })).response === 1,
    confirmDrawer: async (printerName) => (await dialog.showMessageBox(settingsWindow, { type: 'warning', title: 'Abrir gaveta física',
      message: 'Essa ação abre a gaveta ligada à impressora de caixa; não registra venda/retirada.',
      detail: `Impressora: ${printerName}\nConfirme que você pode operar este equipamento. A gaveta precisa ser compatível com o pulso ESC/POS padrão.`,
      buttons: ['Cancelar', 'Abrir gaveta'], defaultId: 0, cancelId: 0, noLink: true })).response === 1,
    confirmAcknowledge: async () => (await dialog.showMessageBox(settingsWindow, { type: 'warning', title: 'Conferir tentativa incerta',
      message: 'Você conferiu o papel e a fila de impressão do Windows?',
      detail: 'Confirmar libera um novo envio manual da mesma operação. Um envio anterior ainda pode sair ou abrir a gaveta. Esta conferência não executa o dispositivo e não muda vendas ou pagamentos.',
      buttons: ['Voltar e conferir', 'Conferi; liberar novo envio manual'], defaultId: 0, cancelId: 0, noLink: true })).response === 1,
  });
  createMenu();
  await loadApp();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (exiting || !printing?.inflight.size || !mainWindow || mainWindow.isDestroyed()) return;
    event.preventDefault();
    void dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Impressão em andamento',
      message: 'Há um envio em andamento. Sair agora pode deixar o resultado incerto.',
      buttons: ['Aguardar', 'Sair mesmo assim'], defaultId: 0, cancelId: 0 }).then(({ response }) => {
      if (response === 1) { exiting = true; app.quit(); }
    });
  });
  app.whenReady().then(start).catch(() => {
    dialog.showErrorBox('MaWall não pôde iniciar', 'Não foi possível abrir o cliente ou ler os dados locais de dispositivos. Os dados foram preservados. Procure o suporte antes de limpar a configuração para evitar repetir impressões.');
    app.quit();
  });
}
