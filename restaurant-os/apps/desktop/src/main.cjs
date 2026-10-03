'use strict';

const { app, BaseWindow, BrowserWindow, Menu, Notification, Tray, WebContentsView, dialog, ipcMain,
  nativeImage, nativeTheme, protocol, screen, session, shell } = require('electron');
const path = require('node:path');
const { APP_URL, SETTINGS_URL, UNAVAILABLE_URL, TITLEBAR_URL, BOOT_URL, isAppUrl, isExternalHttps } = require('./security.cjs');
const { DesktopStore } = require('./store.cjs');
const { PrintService } = require('./printing.cjs');
const { createRawSubmitter, unpackedScriptPath } = require('./spooler.cjs');
const { createCupsSubmitter, isCupsQueueName } = require('./cups.cjs');
const { registerIpc } = require('./ipc.cjs');
const { installPermissions } = require('./permissions.cjs');
const { createLocalProtocolHandler } = require('./local-protocol.cjs');
const { PALETTES, isTheme, themeFromColor, overlayFor, cleanTitle, layout, nextZoomLevel, zoomPercent,
  shortcutFor, printerSummary, menuAnchor, windowChrome } = require('./chrome.cjs');
const { WINDOW_STATE_FILE, MIN_WIDTH, MIN_HEIGHT, readWindowState, placeWindow, createWindowStateSaver } = require('./window-state.cjs');
const { UNCERTAIN_BADGE_DESCRIPTION, createTray, notifyStillRunning, requestsDevices, requestsQuit,
  userTasks } = require('./tray.cjs');
const { MAC_CLOSE_NOTICE, isMac, systemName, acceleratorsFor, macAppMenuTemplate, dockMenuTemplate } = require('./mac.cjs');

// Tudo o que é só do Mac fica atrás desta constante; o Windows segue pelo caminho de sempre.
const MAC = isMac(process.platform);
const SYSTEM = systemName(process.platform);
const KEYS = acceleratorsFor(process.platform);

protocol.registerSchemesAsPrivileged([{ scheme: 'mawall-local', privileges: { standard: true, secure: true } }]);
app.enableSandbox();
// Identidade da barra de tarefas e das notificações do Windows; a API nem existe no Mac.
if (!MAC) app.setAppUserModelId('com.mawall.desktop');

const assets = path.join(__dirname, '..', 'assets');
const icon = path.join(assets, 'icon.ico');
const uncertainBadge = path.join(assets, 'overlay-uncertain.png');
// Barra de menus do Mac: imagem modelo (preto + transparência) que o macOS pinta no tema do sistema.
// O sufixo "Template" e o par @2x são lidos pelo próprio nativeImage.
const trayTemplate = path.join(assets, 'trayTemplate.png');
const LOCAL_PAGE_OF = Object.freeze({ settings: SETTINGS_URL, chrome: TITLEBAR_URL, boot: BOOT_URL });
// After Windows asks whether the session may end, a close request in this window of
// time really closes (Restart Manager, shutdown). It expires or clears on show/focus.
const SESSION_ENDING_MS = 10_000;
// A panel that never answers its beforeunload cannot hold the exit forever.
const UNLOAD_ANSWER_MS = 10_000;
const auxiliaryWindows = new Set();

let mainWindow;
let appView;
let chromeView;
let bootView;
let settingsWindow;
let store;
let printing;
let tray = null;
let trayNotice = null;
let windowState;
let stateSaver;
let theme = 'dark';
let quitting = false;
let sessionEnded = false;
let sessionEnding = null;
let exitPrintConfirmed = false;
let panelReleased = false;
let panelRelease = null;
let quitPromptOpen = false;
let externalPromptOpen = false;
let uncertainCount = -1;
// Mac: o Dock pode pedir a janela ("activate") antes de ela aparecer pela primeira vez.
let revealed = false;
let unavailableLoading;
let appLoading;
let attemptSerial = 0;
let currentAttempt = null;
let countedAttempt = null;
// What the unavailable page may show after it is loaded again: only a reason, times and a count.
const unavailableFacts = { reason: 'load-failed', failedAttempts: 0, lastFailedAt: null, crashedAt: null };
const chromeFields = { title: '', connection: 'loading',
  printers: { configured: 0, total: 3, uncertain: 0, pending: { kitchen: 0, bar: 0, cashier: 0, drawer: 0, test: 0 } },
  zoomPercent: 100, focused: true, fullScreen: false };

// The rest of the app sees each view as a "window": destroyed when either the
// main window or the view's WebContents is gone (a View itself has no isDestroyed).
function viewFacade(getView) {
  return {
    get webContents() { return getView()?.webContents; },
    isDestroyed() {
      const view = getView();
      return !mainWindow || mainWindow.isDestroyed() || !view || view.webContents.isDestroyed();
    },
  };
}
const appWindow = viewFacade(() => appView);
const chromeWindow = viewFacade(() => chromeView);
const appContents = () => (appWindow.isDestroyed() ? null : appWindow.webContents);

function delay(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms)?.unref?.(); });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  applyTaskbarBadge();
}

/** Dialogs attach to the main window, which is brought back first if it is in the tray. */
function showMessage(options) {
  if (!mainWindow || mainWindow.isDestroyed()) return dialog.showMessageBox(options);
  if (!mainWindow.isVisible() || mainWindow.isMinimized()) showMainWindow();
  return dialog.showMessageBox(mainWindow, options);
}

function configureSession(ses, allowDownloads = false) {
  installPermissions(ses, { getMainWindow: () => appWindow, prompt: async (permission) => {
    const label = permission === 'notifications' ? 'mostrar notificações' : 'acessar a localização deste computador';
    return (await showMessage({ type: 'question', title: 'Permissão do MaWall',
      message: `Permitir que o MaWall possa ${label}?`,
      detail: 'A permissão vale somente nesta sessão do cliente, para o sistema oficial do MaWall.',
      buttons: ['Não permitir', 'Permitir nesta sessão'], defaultId: 0, cancelId: 0, noLink: true })).response === 1;
  } });
  ses.on('will-download', (event, item, contents) => {
    const trusted = contents && ((!appWindow.isDestroyed() && contents === appWindow.webContents) ||
      [...auxiliaryWindows].some((win) => win.webContents === contents));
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
  ses.protocol.handle('mawall-local', createLocalProtocolHandler({ uiDirectory: path.join(__dirname, 'ui'),
    getTheme: () => theme, platform: process.platform }));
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
    const choice = await showMessage({ type: 'question', title: 'Abrir link externo',
      message: 'Abrir este endereço no navegador padrão?', detail: url,
      buttons: ['Cancelar', 'Abrir navegador'], defaultId: 0, cancelId: 0, noLink: true });
    if (choice.response === 1) await shell.openExternal(new URL(url).href, { activate: true });
  } finally { externalPromptOpen = false; }
}

function isSafeFrameUrl(url) {
  return isExternalHttps(url) || url === 'about:blank' || url === 'about:srcdoc' || url.startsWith(`blob:${APP_URL}`);
}

/** Navigation, popups and shortcuts for every WebContents the app creates. */
function protectContents(contents, kind) {
  const isRemote = kind === 'app' || kind === 'auxiliary';
  const ownsShortcuts = kind === 'app' || kind === 'chrome';
  const allowedNavigation = (url) => (isRemote ? isAppUrl(url) : url === LOCAL_PAGE_OF[kind]);
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-navigate', (event, url) => {
    if (!allowedNavigation(url)) {
      event.preventDefault();
      if (isRemote) void openExternal(url).catch(() => {});
    }
  });
  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && (!isRemote || !isSafeFrameUrl(event.url))) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame ? !allowedNavigation(event.url) : !isRemote || !isSafeFrameUrl(event.url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (kind === 'app' && isAppUrl(url) && auxiliaryWindows.size < 2) {
      return { action: 'allow', outlivesOpener: false, createWindow: (options) => {
        const child = new BrowserWindow({ ...options, width: 1100, height: 800, icon,
          backgroundColor: PALETTES[theme].canvas, webPreferences: preferences('persist:mawall', false) });
        auxiliaryWindows.add(child);
        protectContents(child.webContents, 'auxiliary');
        child.on('closed', () => auxiliaryWindows.delete(child));
        return child.webContents;
      } };
    }
    if (isRemote && !isAppUrl(url)) void openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  contents.on('before-input-event', (event, input) => {
    const shortcut = shortcutFor(input);
    if (!shortcut) return;
    if (shortcut === 'reload') {
      event.preventDefault();
      if (ownsShortcuts && !input.isAutoRepeat) void confirmReload();
      return;
    }
    if (!ownsShortcuts) return;
    event.preventDefault();
    if (shortcut === 'fullscreen') {
      if (!input.isAutoRepeat) toggleFullScreen();
      return;
    }
    if (shortcut === 'menu') {
      if (!input.isAutoRepeat) popupAppMenu(currentMenuAnchor());
      return;
    }
    zoomApp({ 'zoom-in': 'in', 'zoom-out': 'out', 'zoom-reset': 'reset' }[shortcut]);
  });
}

function chromeState() {
  return { theme, title: chromeFields.title, connection: chromeFields.connection,
    printers: { ...chromeFields.printers, pending: { ...chromeFields.printers.pending } }, zoomPercent: chromeFields.zoomPercent,
    focused: chromeFields.focused, fullScreen: chromeFields.fullScreen };
}

function pushChromeState() {
  if (chromeWindow.isDestroyed()) return;
  const contents = chromeWindow.webContents;
  if (contents.getURL() === TITLEBAR_URL) contents.send('mawall:chrome:state', chromeState());
}

function updateChrome(patch) {
  const changed = Object.entries(patch).some(([key, value]) => JSON.stringify(chromeFields[key]) !== JSON.stringify(value));
  if (!changed) return;
  Object.assign(chromeFields, patch);
  pushChromeState();
}

function focusApp() {
  // Keyboard input (including barcode scanners) belongs to the panel, not to the bar.
  appContents()?.focus();
}

function zoomApp(direction) {
  const contents = appContents();
  if (!contents) return;
  const level = nextZoomLevel(contents.getZoomLevel(), direction);
  contents.setZoomLevel(level);
  updateChrome({ zoomPercent: zoomPercent(level) });
}

function refreshZoom() {
  const contents = appContents();
  if (contents) updateChrome({ zoomPercent: zoomPercent(contents.getZoomLevel()) });
}

function toggleFullScreen() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setFullScreen(!mainWindow.isFullScreen());
}

function relayout() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { width, height } = mainWindow.getContentBounds();
  const fullScreen = mainWindow.isFullScreen();
  const next = layout({ width, height, fullScreen });
  chromeView?.setBounds(next.chrome);
  chromeView?.setVisible(!fullScreen);
  appView?.setBounds(next.app);
  bootView?.setBounds(next.boot);
}

function onGeometryChanged() {
  relayout();
  updateChrome({ fullScreen: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()) });
  stateSaver?.schedule();
}

function applyTheme(next) {
  if (!isTheme(next)) return;
  if (windowState.theme !== next) {
    windowState.theme = next;
    stateSaver?.schedule();
  }
  if (next === theme) return;
  theme = next;
  const palette = PALETTES[next];
  if (mainWindow && !mainWindow.isDestroyed()) {
    // No Mac não há overlay: os botões do sistema já acompanham o tema do próprio macOS.
    if (!MAC) mainWindow.setTitleBarOverlay(overlayFor(next));
    mainWindow.setBackgroundColor(palette.canvas);
  }
  for (const view of [appView, chromeView, bootView]) view?.setBackgroundColor(palette.canvas);
  pushChromeState();
}

function setPanelTitle(raw) {
  // BaseWindow never takes the page <title>; the taskbar reads "<tela> — MaWall".
  const title = cleanTitle(raw);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(title ? `${title} — MaWall` : 'MaWall');
  updateChrome({ title });
}

function dismissBoot() {
  if (!bootView) return;
  const view = bootView;
  bootView = null;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view);
  // Removing a view does not destroy its WebContents; close it so no renderer is left behind.
  if (!view.webContents.isDestroyed()) view.webContents.close();
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) focusApp();
}

/**
 * Windows drops an overlay set before the first show or while the window is hidden,
 * so the badge is applied on every count change and again whenever the window shows.
 */
function applyTaskbarBadge() {
  if (!mainWindow || mainWindow.isDestroyed() || uncertainCount < 0) return;
  const show = uncertainCount > 0;
  if (MAC) {
    // O Dock não tem selo sobreposto como a barra de tarefas; o "!" no ícone faz o mesmo papel.
    try { app.dock?.setBadge(show ? '!' : ''); } catch { /* Só um sinal; Dispositivos guarda o registro. */ }
    return;
  }
  try {
    mainWindow.setOverlayIcon(show ? nativeImage.createFromPath(uncertainBadge) : null, show ? UNCERTAIN_BADGE_DESCRIPTION : '');
  } catch { /* The badge is only a hint; Dispositivos keeps the record. */ }
}

function refreshPrinterSummary() {
  if (!store) return;
  const summary = printerSummary(store.getRoutes(), store.getJournal());
  updateChrome({ printers: summary });
  if (summary.uncertain !== uncertainCount) {
    uncertainCount = summary.uncertain;
    applyTaskbarBadge();
  }
}

function noteUnavailable(reason, contents) {
  if (reason === 'crashed') {
    unavailableFacts.reason = 'crashed';
    unavailableFacts.crashedAt = Date.now();
    return;
  }
  // One failure per opening attempt, however many events report it.
  if (currentAttempt !== null) {
    if (countedAttempt === currentAttempt) return;
    countedAttempt = currentAttempt;
  } else if (unavailableLoading || contents.getURL() === UNAVAILABLE_URL) return;
  unavailableFacts.reason = 'load-failed';
  unavailableFacts.failedAttempts += 1;
  unavailableFacts.lastFailedAt = Date.now();
}

function unavailableStatus() {
  return { ...unavailableFacts };
}

async function showUnavailable(reason = 'load-failed') {
  const contents = appContents();
  if (!contents) return;
  noteUnavailable(reason, contents);
  updateChrome({ connection: unavailableFacts.reason === 'crashed' ? 'crashed' : 'unavailable' });
  if (contents.getURL() === UNAVAILABLE_URL) return;
  if (!unavailableLoading) unavailableLoading = contents.loadURL(UNAVAILABLE_URL).finally(() => { unavailableLoading = null; });
  await unavailableLoading;
}

function openingState() {
  return ['crashed', 'reopening'].includes(chromeFields.connection) ? 'reopening' : 'loading';
}

async function loadAppOnce() {
  const contents = appContents();
  if (!contents) return;
  currentAttempt = ++attemptSerial;
  updateChrome({ connection: openingState() });
  try { await contents.loadURL(APP_URL); }
  catch { await showUnavailable().catch(() => {}); }
  finally { currentAttempt = null; }
}

/** One opening attempt at a time: a second request joins the first instead of aborting it. */
function loadApp() {
  if (!appLoading) appLoading = loadAppOnce().finally(() => { appLoading = null; });
  return appLoading;
}

/**
 * For the unavailable page. A failed attempt normally replaces the page (error page, then a
 * fresh unavailable page that reads unavailableStatus); when the page survives, it gets this error.
 */
async function retryFromUnavailable() {
  await loadApp();
  if (!isAppUrl(appContents()?.getURL() ?? '')) throw new Error('A conexão continua indisponível.');
}

async function confirmReload() {
  const contents = appContents();
  if (!contents) return;
  if (contents.getURL() === UNAVAILABLE_URL) return loadApp();
  const choice = await showMessage({ type: 'question', title: 'Recarregar MaWall',
    message: 'Recarregar a tela atual?', detail: 'Alterações não salvas podem ser perdidas. Nenhuma impressão será repetida automaticamente.',
    buttons: ['Continuar trabalhando', 'Recarregar'], defaultId: 0, cancelId: 0, noLink: true });
  if (choice.response === 1) appContents()?.reload();
}

async function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (settingsWindow.isMinimized()) settingsWindow.restore();
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Dispositivos keeps the theme of the moment it opens; its page is never reloaded mid-operation.
  settingsWindow = new BrowserWindow({ title: 'Dispositivos — MaWall', width: 880, height: 760,
    minWidth: 620, minHeight: 540, parent: mainWindow, autoHideMenuBar: true,
    backgroundColor: PALETTES[theme].canvas, icon, ...windowChrome(theme, process.platform),
    webPreferences: preferences('persist:mawall-local') });
  // O Mac não tem menu por janela: o menu do aplicativo vale para todas.
  if (!MAC) settingsWindow.setMenu(null);
  protectContents(settingsWindow.webContents, 'settings');
  settingsWindow.on('closed', () => { settingsWindow = null; });
  await settingsWindow.loadURL(SETTINGS_URL);
}

function showAbout() {
  return showMessage({ type: 'info', title: 'Sobre o MaWall', message: `MaWall para ${SYSTEM} ${app.getVersion()}`,
    detail: `Cliente online. A operação exige conexão com o servidor.\nImpressão nativa usa as impressoras instaladas neste ${SYSTEM}.\nA aceitação pelo ${SYSTEM} não confirma a saída física do papel.\nAtualizações deste cliente são instaladas manualmente, fora da operação.` });
}

/** `handOff` marks items that open another window or a dialog, which keeps the focus. */
function appMenuTemplate(handOff = () => {}) {
  const away = (action) => () => { handOff(); action(); };
  // No Mac o menu da barra mostra os atalhos com ⌘ do menu do aplicativo; no Windows, os de sempre.
  return [
    { label: 'Dispositivos…', ...(KEYS.devices ? { accelerator: KEYS.devices } : {}), click: away(() => { void openSettings(); }) },
    { label: 'Recarregar tela…', accelerator: KEYS.reload, click: away(() => { void confirmReload(); }) },
    { type: 'separator' },
    { label: 'Ampliar', accelerator: KEYS.zoomIn, click: () => zoomApp('in') },
    { label: 'Reduzir', accelerator: KEYS.zoomOut, click: () => zoomApp('out') },
    { label: 'Tamanho original', accelerator: KEYS.zoomReset, enabled: chromeFields.zoomPercent !== 100,
      click: () => zoomApp('reset') },
    { label: 'Tela cheia', accelerator: KEYS.fullScreen, type: 'checkbox',
      checked: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()),
      click: () => toggleFullScreen() },
    { type: 'separator' },
    { label: 'Sobre o MaWall', click: away(() => { void showAbout(); }) },
    { type: 'separator' },
    { label: 'Sair do MaWall', ...(KEYS.quit ? { accelerator: KEYS.quit } : {}), click: away(() => app.quit()) },
  ];
}

/** Menu Dispositivos vindo de fora da janela (Dock, barra de menus): a janela principal volta antes. */
function openDevicesFromShell() {
  showMainWindow();
  void openSettings().catch(() => {});
}

function popupAppMenu(anchor) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  let handedOff = false;
  // The click may arrive just after the menu closes: decide on the next turn, and give the
  // keyboard back to the panel only when nothing else (Dispositivos, a dialog) took it.
  const callback = () => setImmediate(() => { if (!handedOff) focusApp(); });
  const options = { window: mainWindow, callback };
  Menu.buildFromTemplate(appMenuTemplate(() => { handedOff = true; }))
    .popup(anchor ? { ...options, x: anchor.x, y: anchor.y } : options);
}

function barSize() {
  if (chromeWindow.isDestroyed()) return { width: 0, height: 0 };
  const { width, height } = chromeView.getBounds();
  return { width, height };
}

async function chromeAction(name, anchor) {
  if (name === 'devices') return openSettings();
  if (name === 'menu') return popupAppMenu(anchor);
  if (name === 'zoom-reset') zoomApp('reset');
  focusApp();
}

/** F10 opens the menu under the MaWall button; at the top edge in full screen. */
function currentMenuAnchor() {
  return menuAnchor({ fullScreen: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()),
    platform: process.platform });
}

function watchApp(contents) {
  contents.on('did-start-navigation', (details) => {
    if (details?.isMainFrame && !details.isSameDocument && isAppUrl(details.url)) updateChrome({ connection: openingState() });
  });
  contents.on('did-finish-load', () => {
    const url = contents.getURL();
    if (isAppUrl(url)) {
      Object.assign(unavailableFacts, { reason: 'load-failed', failedAttempts: 0, lastFailedAt: null, crashedAt: null });
      updateChrome({ connection: 'ready' });
      dismissBoot();
    } else if (url === UNAVAILABLE_URL) {
      updateChrome({ connection: unavailableFacts.reason === 'crashed' ? 'crashed' : 'unavailable' });
      dismissBoot();
    }
    refreshZoom();
  });
  contents.on('did-fail-load', (_event, code, _description, failedUrl, isMainFrame) => {
    if (isMainFrame && code !== -3 && isAppUrl(failedUrl)) void showUnavailable().catch(() => {});
  });
  // The panel's own process stopped: not a network problem, and the bar says so.
  contents.on('render-process-gone', () => { void showUnavailable('crashed').catch(() => {}); });
  contents.on('page-title-updated', (_event, title) => setPanelTitle(title));
  contents.on('did-change-theme-color', (_event, color) => {
    // Only the official panel chooses the theme, and only as dark or light.
    if (!isAppUrl(contents.getURL())) return;
    const next = themeFromColor(color);
    if (next) applyTheme(next);
  });
  contents.on('zoom-changed', (_event, direction) => zoomApp(direction === 'in' ? 'in' : 'out'));
}

function watchChrome(contents) {
  // The bar stays at 100%: no page zoom, no pinch zoom.
  Promise.resolve().then(() => contents.setVisualZoomLevelLimits(1, 1)).catch(() => {});
  contents.on('zoom-changed', () => contents.setZoomLevel(0));
  contents.on('did-finish-load', () => {
    contents.setZoomLevel(0);
    pushChromeState();
  });
}

function windowSnapshot() {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFullScreen()) {
    windowState.bounds = mainWindow.getNormalBounds();
    if (!mainWindow.isMinimized()) windowState.maximized = mainWindow.isMaximized();
  }
  return { ...windowState };
}

function clearSessionEnding() {
  clearTimeout(sessionEnding);
  sessionEnding = null;
}

function onMainClose(event) {
  if (quitting || sessionEnding) {
    // Leaving, or Windows is ending the session: close for real, never hide or ask.
    stateSaver?.flush();
    return;
  }
  event.preventDefault();
  // No Mac o ícone do Dock sempre traz a janela de volta, com ou sem ícone na barra de menus.
  if (!tray && !MAC) {
    // Without a tray icon, hiding would strand an invisible app: leave through the normal quit path.
    setImmediate(() => app.quit());
    return;
  }
  hideMainWindow();
  if (!windowState.trayNoticeShown) {
    windowState.trayNoticeShown = true;
    stateSaver?.flush();
    trayNotice = MAC
      ? notifyStillRunning({ Notification, tray, onClick: showMainWindow, notice: MAC_CLOSE_NOTICE })
      : notifyStillRunning({ Notification, tray, icon, onClick: showMainWindow });
  }
}

function hideMainWindow() {
  // Mac: esconder uma janela em tela cheia deixa o espaço dela preto. Sai da tela cheia antes.
  if (MAC && mainWindow.isFullScreen()) {
    mainWindow.once('leave-full-screen', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide(); });
    mainWindow.setFullScreen(false);
    return;
  }
  mainWindow.hide();
}

function onMainClosed() {
  // WebContentsView contents outlive their window unless closed explicitly.
  for (const view of [bootView, chromeView, appView]) {
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
  }
  bootView = null;
  chromeView = null;
  appView = null;
  mainWindow = null;
  trayNotice = null;
}

function createMainWindow() {
  const palette = PALETTES[theme];
  const bounds = placeWindow(windowState.bounds, { displays: screen.getAllDisplays(), primary: screen.getPrimaryDisplay() });
  mainWindow = new BaseWindow({ title: 'MaWall', ...bounds, minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT,
    show: false, icon, backgroundColor: palette.canvas, ...windowChrome(theme, process.platform) });
  // In the tray the panel must keep polling and printing: without this Chromium
  // marks the page hidden, throttles its timers and the auto-print query stops.
  // Only the panel opts out; the bar and the opening screen keep the default.
  appView = new WebContentsView({ webPreferences: { ...preferences('persist:mawall'), backgroundThrottling: false } });
  chromeView = new WebContentsView({ webPreferences: preferences('persist:mawall-local') });
  bootView = new WebContentsView({ webPreferences: preferences('persist:mawall-local', false) });
  // Later children are drawn on top: panel, then bar, then the opening screen over the panel area.
  for (const view of [appView, chromeView, bootView]) {
    view.setBackgroundColor(palette.canvas);
    mainWindow.contentView.addChildView(view);
  }
  protectContents(appView.webContents, 'app');
  protectContents(chromeView.webContents, 'chrome');
  protectContents(bootView.webContents, 'boot');
  watchApp(appView.webContents);
  watchChrome(chromeView.webContents);
  relayout();
  for (const name of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) {
    mainWindow.on(name, onGeometryChanged);
  }
  mainWindow.on('move', () => stateSaver?.schedule());
  mainWindow.on('focus', () => {
    clearSessionEnding();
    updateChrome({ focused: true });
  });
  mainWindow.on('show', () => {
    clearSessionEnding();
    applyTaskbarBadge();
  });
  mainWindow.on('restore', applyTaskbarBadge);
  mainWindow.on('blur', () => updateChrome({ focused: false }));
  mainWindow.on('close', onMainClose);
  // Never hold a Windows shutdown or log-off. The query can still be cancelled (another
  // app vetoes it), so it only lets a close through for a short while; session-end is final.
  mainWindow.on('query-session-end', () => {
    clearSessionEnding();
    sessionEnding = setTimeout(() => { sessionEnding = null; }, SESSION_ENDING_MS);
    sessionEnding?.unref?.();
  });
  mainWindow.on('session-end', () => {
    clearSessionEnding();
    sessionEnded = true;
    quitting = true;
    stateSaver?.flush();
  });
  mainWindow.on('closed', onMainClosed);
}

function createTrayIcon() {
  if (MAC) {
    try {
      const image = nativeImage.createFromPath(trayTemplate);
      image.setTemplateImage?.(true);
      tray = createTray({ Tray, Menu, image, onOpen: showMainWindow, onDevices: openDevicesFromShell,
        onQuit: () => app.quit(), openOnClick: false });
    } catch { tray = null; }
    return;
  }
  try {
    tray = createTray({ Tray, Menu, image: nativeImage.createFromPath(icon), onOpen: showMainWindow,
      onDevices: () => { showMainWindow(); void openSettings().catch(() => {}); }, onQuit: () => app.quit() });
  } catch { tray = null; }
}

/**
 * Mac: o macOS exige um menu de aplicativo (sem ele, ⌘C/⌘V/⌘Q não funcionam) e o Dock ganha
 * "Dispositivos…" no lugar da lista de atalhos do Windows. Sair (⌘Q, Dock ou barra de menus)
 * passa pelo mesmo before-quit de "Sair do MaWall".
 */
function installMacMenus() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(macAppMenuTemplate({
    onAbout: () => { void showAbout(); },
    onDevices: openDevicesFromShell,
    onReload: () => { void confirmReload(); },
    onZoom: (direction) => zoomApp(direction),
    onQuit: () => app.quit(),
  })));
  try { app.dock?.setMenu(Menu.buildFromTemplate(dockMenuTemplate({ onDevices: openDevicesFromShell }))); }
  catch { /* O menu do Dock é opcional, como a lista de atalhos do Windows. */ }
}

/**
 * Mac: sair da conta, reiniciar ou desligar nunca espera o MaWall (mesma regra do session-end
 * do Windows). Sem perguntas: uma impressão em andamento fica registrada como incerta no
 * histórico durável, e o painel não recebe beforeunload.
 */
function onSystemShutdown() {
  clearSessionEnding();
  sessionEnded = true;
  quitting = true;
  stateSaver?.flush();
  app.quit();
}

function revealMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  revealed = true;
  if (windowState.maximized) mainWindow.maximize();
  mainWindow.show();
  mainWindow.focus();
  applyTaskbarBadge();
  updateChrome({ focused: mainWindow.isFocused() });
}

/**
 * Real exit only: gives the panel its beforeunload, as closing a BrowserWindow did.
 * Resolves true when the panel is gone and the exit may continue.
 */
function releasePanel() {
  const contents = appContents();
  if (!contents) return Promise.resolve(true);
  if (panelRelease) return panelRelease;
  let resolveRelease;
  let timer = null;
  let settled = false;
  const release = new Promise((resolve) => { resolveRelease = resolve; });
  panelRelease = release;
  const finish = (released) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    contents.removeListener('destroyed', onDestroyed);
    contents.removeListener('will-prevent-unload', onPrevent);
    panelRelease = null;
    resolveRelease(released);
  };
  // No answer at all (hung renderer): nothing it still holds can be saved anymore.
  const armTimeout = () => {
    clearTimeout(timer);
    timer = setTimeout(() => finish(true), UNLOAD_ANSWER_MS);
    timer?.unref?.();
  };
  function onDestroyed() { finish(true); }
  function onPrevent(event) {
    clearTimeout(timer);
    // Synchronous on purpose: preventDefault only counts inside this handler.
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    if (parent && (!parent.isVisible() || parent.isMinimized())) showMainWindow();
    const options = { type: 'warning', title: 'Alterações não salvas',
      message: 'O painel tem alterações não salvas. Sair mesmo assim?',
      detail: 'Sair agora descarta o que o painel ainda não salvou. Nenhuma impressão será repetida automaticamente.',
      buttons: ['Continuar no MaWall', 'Sair sem salvar'], defaultId: 0, cancelId: 0, noLink: true };
    const choice = parent ? dialog.showMessageBoxSync(parent, options) : dialog.showMessageBoxSync(options);
    if (choice !== 1) {
      finish(false);
      return;
    }
    event.preventDefault(); // The page unloads; 'destroyed' finishes the exit.
    armTimeout();
  }
  contents.on('destroyed', onDestroyed);
  contents.on('will-prevent-unload', onPrevent);
  armTimeout();
  contents.close({ waitForBeforeUnload: true });
  return release;
}

async function start() {
  if (process.platform !== 'win32' && !MAC) throw new Error('Esta versão do MaWall Desktop é destinada ao Windows e ao Mac.');
  if (MAC) installMacMenus();
  else Menu.setApplicationMenu(null);
  const userData = app.getPath('userData');
  const stateFile = path.join(userData, WINDOW_STATE_FILE);
  windowState = readWindowState(stateFile);
  theme = windowState.theme ?? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  stateSaver = createWindowStateSaver({ file: stateFile, snapshot: windowSnapshot });
  configureSession(session.fromPartition('persist:mawall'), true);
  configureSession(session.fromPartition('persist:mawall-local'));
  store = new DesktopStore(path.join(userData, 'devices'), { onChange: refreshPrinterSummary });
  printing = new PrintService({ store,
    listPrinters: () => {
      const contents = appContents();
      if (!contents) throw new Error('A janela do MaWall não está disponível.');
      // Mac: só filas que o lp aceita como destino; uma fila com nome fora da regra do CUPS nem aparece.
      if (MAC) return contents.getPrintersAsync().then((printers) => printers.filter((printer) => isCupsQueueName(printer?.name)));
      return contents.getPrintersAsync();
    },
    // Mac: lp do CUPS com -o raw; Windows: o script fixo do spooler. Mesmas regras de resultado.
    submitRaw: MAC ? createCupsSubmitter() : createRawSubmitter({ scriptPath: unpackedScriptPath(__dirname),
      powershellPath: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') }),
    ...(MAC ? { systemName: SYSTEM } : {}),
  });
  registerIpc({ ipcMain, printing, openSettings, retry: retryFromUnavailable, unavailableStatus,
    windows: { app: () => appWindow, unavailable: () => appWindow, settings: () => settingsWindow, chrome: () => chromeWindow },
    chrome: { getState: chromeState, action: chromeAction, barSize },
    confirmTest: async () => (await dialog.showMessageBox(settingsWindow, { type: 'question', title: 'Teste de impressora',
      message: 'Enviar uma folha de teste à impressora escolhida?', detail: 'O teste consome papel. Ele não abre a gaveta nem altera vendas ou pagamentos.',
      buttons: ['Cancelar', 'Enviar teste'], defaultId: 0, cancelId: 0, noLink: true })).response === 1,
    confirmDrawer: async (printerName) => (await dialog.showMessageBox(settingsWindow, { type: 'warning', title: 'Abrir gaveta física',
      message: 'Essa ação abre a gaveta ligada à impressora de caixa; não registra venda/retirada.',
      detail: `Impressora: ${printerName}\nConfirme que você pode operar este equipamento. A gaveta precisa ser compatível com o pulso ESC/POS padrão.`,
      buttons: ['Cancelar', 'Abrir gaveta'], defaultId: 0, cancelId: 0, noLink: true })).response === 1,
    confirmAcknowledge: async () => (await dialog.showMessageBox(settingsWindow, { type: 'warning', title: 'Conferir tentativa incerta',
      message: `Você conferiu o papel e a fila de impressão do ${SYSTEM}?`,
      detail: 'Confirmar libera um novo envio manual da mesma operação. Um envio anterior ainda pode sair ou abrir a gaveta. Esta conferência não executa o dispositivo e não muda vendas ou pagamentos.',
      buttons: ['Voltar e conferir', 'Conferi; liberar novo envio manual'], defaultId: 0, cancelId: 0, noLink: true })).response === 1,
  });
  createMainWindow();
  createTrayIcon();
  // A lista de atalhos é do Windows; no Mac o menu do Dock faz esse papel (installMacMenus).
  if (app.isPackaged && !MAC) {
    try { app.setUserTasks(userTasks(process.execPath)); } catch { /* The jump list is optional. */ }
  }
  if (MAC) {
    try { require('electron').powerMonitor.on('shutdown', onSystemShutdown); }
    catch { /* Sem o aviso do sistema, o before-quit continua sendo o caminho. */ }
  }
  refreshPrinterSummary();
  const opening = loadApp();
  // Local pages come from the package; the window appears with the bar and the opening screen.
  await Promise.race([Promise.allSettled([chromeView.webContents.loadURL(TITLEBAR_URL),
    bootView ? bootView.webContents.loadURL(BOOT_URL) : null]), delay(1500)]);
  revealMainWindow();
  if (requestsDevices(process.argv)) void openSettings().catch(() => {});
  await opening;
}

// O pedido de saída vem do instalador NSIS, que só existe no Windows; no Mac o argumento não significa nada.
const installerQuit = (argv) => !MAC && requestsQuit(argv);

if (!app.requestSingleInstanceLock()) app.quit();
// The installer's request with nothing running: there is nothing to close, and it never opens MaWall.
else if (installerQuit(process.argv)) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    // The installer asks MaWall to leave before replacing its files. Same path as "Sair do
    // MaWall": prints in progress and unsaved changes are still asked about, and the window
    // comes back only when there is something to ask.
    if (installerQuit(argv)) {
      app.quit();
      return;
    }
    showMainWindow();
    if (requestsDevices(argv)) void openSettings().catch(() => {});
  });
  // Mac: clicar no ícone do Dock traz de volta a janela escondida pelo fechar.
  if (MAC) app.on('activate', () => { if (revealed) showMainWindow(); });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (quitting) return;
    // Windows is ending the session (WM_ENDSESSION): never ask anything.
    if (sessionEnded) {
      quitting = true;
      stateSaver?.flush();
      return;
    }
    if (quitPromptOpen || panelRelease) {
      event.preventDefault();
      return;
    }
    if (!exitPrintConfirmed && printing?.inflight.size && mainWindow && !mainWindow.isDestroyed()) {
      event.preventDefault();
      quitPromptOpen = true;
      void showMessage({ type: 'warning', title: 'Impressão em andamento',
        message: 'Há um envio em andamento. Sair agora pode deixar o resultado incerto.',
        buttons: ['Aguardar', 'Sair mesmo assim'], defaultId: 0, cancelId: 0 }).then(({ response }) => {
        quitPromptOpen = false;
        if (response === 1) { exitPrintConfirmed = true; app.quit(); }
      }).catch(() => { quitPromptOpen = false; });
      return;
    }
    if (!panelReleased && appContents()) {
      event.preventDefault();
      void releasePanel().then((released) => {
        if (released) { panelReleased = true; app.quit(); }
        else exitPrintConfirmed = false; // Staying: a later exit asks about prints again.
      });
      return;
    }
    // Only after these checks does closing the main window really close it.
    quitting = true;
    stateSaver?.flush();
  });
  app.whenReady().then(start).catch(() => {
    dialog.showErrorBox('MaWall não pôde iniciar', 'Não foi possível abrir o cliente ou ler os dados locais de dispositivos. Os dados foram preservados. Procure o suporte antes de limpar a configuração para evitar repetir impressões.');
    app.quit();
  });
}
