'use strict';
// Bancada do "erro ao sair" (04/10/2026). Electron 44.4.4 real + main.cjs de uma versão
// (beta.3 = 72113d9f, igual ao app.asar instalado; beta.4 = c5dbbc63; árvore atual). O Mac é
// emulado só dentro do main.cjs (process.platform), como a bancada de desempenho.
// Nada chega à tela do dono: janelas aparecem sem foco (showInactive) quase inteiras fora da
// área de trabalho, diálogos e menus são respondidos aqui, notificações não saem, e o gancho
// (hook.cjs, carregado antes de tudo) impede a caixa nativa de exceção do Electron.
require('./hook.cjs');
const { write } = globalThis.__sairHook;
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const electron = require('electron');
const { app, BaseWindow, BrowserWindow, WebContentsView, Tray, Menu, session, screen } = electron;

const env = (name, fallback) => process.env[`SAIR_${name}`] ?? fallback;
const MAIN = env('MAIN');
const PLATFORM = env('PLATFORM', process.platform);
const SCENARIO = env('PATH', 'tray');
const PANEL = env('PANEL', 'ok');
const ROLE = env('ROLE', 'first');
const USERDATA = env('USERDATA');
const NOHOOK = env('NOHOOK', '0') === '1';
const INJECT = env('INJECT', '');
const ORIGIN = 'https://restaurant-os.up.railway.app';
const UNAVAILABLE_URL = 'mawall-local://desktop/unavailable.html';
const mark = (name, extra = {}) => write({ kind: 'mark', name, ...extra });

// Prova da proteção: sem os ouvintes da bancada, só o main.cjs decide (a caixa padrão do Electron
// continua interceptada por dialog.showErrorBox abaixo, então nada aparece na tela).
if (NOHOOK) {
  // Tira exatamente os ouvintes do gancho (o --require roda ANTES do init do Electron, então a ordem
  // não diz quem é quem); fica o ouvinte padrão do Electron, o que abre a caixa nativa.
  for (const [name, listener] of Object.entries(globalThis.__sairHook.listeners)) process.removeListener(name, listener);
  mark('sem-gancho', { uncaught: process.listenerCount('uncaughtException'), rejection: process.listenerCount('unhandledRejection') });
}

fs.mkdirSync(USERDATA, { recursive: true });
app.setPath('userData', USERDATA);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// Impressão que nunca chega a uma impressora de verdade: fila falsa e envio que só responde
// quando a janela fecha (o spooler respondendo bem no meio do encerramento).
const FAKE_PRINTERS = [{ name: 'MaWall_Teste', displayName: 'MaWall_Teste', isDefault: false, status: 0 },
  { name: 'MaWall_Cozinha', displayName: 'MaWall_Cozinha', isDefault: false, status: 0 }];
const pendingPrints = [];
const fakeSubmit = (request) => new Promise((resolve) => {
  mark('envio-falso-pendente', { printer: request.printerName });
  pendingPrints.push(() => resolve({ status: 'submitted' }));
});
const resolvePrints = (why) => {
  while (pendingPrints.length) { mark('envio-falso-responde', { why }); pendingPrints.shift()(); }
};

if (ROLE === 'first' && SCENARIO === 'print') {
  const dir = path.join(USERDATA, 'devices');
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(dir, 'devices-v1.json'), JSON.stringify({ version: 1,
    routes: { cashier: 'MaWall_Teste', kitchen: 'MaWall_Cozinha' },
    journal: [{ attemptId: randomUUID(), fingerprint: randomBytes(32).toString('hex'), role: 'kitchen', kind: 'receipt',
      printerName: 'MaWall_Cozinha', status: 'uncertain', createdAt: now - 60000, updatedAt: now - 60000 }] }));
}

// ---- Electron instrumentado que o main.cjs recebe ----
const windows = [];
const views = [];
let trayMenu = null;
let lastPopup = null;
let corner = null;
const unloadAnswers = JSON.parse(env('UNLOAD_ANSWERS', '[1]'));

function hookWindow(win, kind) {
  for (const name of ['close', 'closed', 'query-session-end', 'session-end', 'hide', 'show']) {
    win.on(name, () => mark(`${kind}:${name}`));
  }
}
class SairBaseWindow extends BaseWindow {
  constructor(options) {
    super({ ...options, ...(corner ?? {}) });
    windows.push({ win: this, kind: 'principal' });
    hookWindow(this, 'principal');
  }
  show() { return this.showInactive(); }
  focus() { /* sem roubar o foco do dono */ }
}
class SairBrowserWindow extends BrowserWindow {
  constructor(options) {
    super({ ...options, show: false, ...(corner ?? {}) });
    const kind = String(options?.title ?? '').startsWith('Dispositivos') ? 'dispositivos' : 'auxiliar';
    windows.push({ win: this, kind });
    hookWindow(this, kind);
    this.showInactive();
  }
  show() { return this.showInactive(); }
  focus() { /* sem roubar o foco do dono */ }
}
class SairView extends WebContentsView {
  constructor(options) {
    super(options);
    const prefs = options?.webPreferences ?? {};
    const kind = prefs.partition === 'persist:mawall' ? 'painel' : (prefs.preload ? 'barra' : 'abertura');
    const contents = this.webContents;
    views.push({ view: this, kind, contents });
    contents.on('destroyed', () => mark(`destroyed:${kind}`));
    contents.on('will-prevent-unload', () => mark(`will-prevent-unload:${kind}`));
    if (kind === 'painel') contents.getPrintersAsync = async () => FAKE_PRINTERS.map((p) => ({ ...p }));
  }
}
// O Tray nativo não aceita subclasse (o gin devolve o próprio objeto): embrulha a instância.
function SairTray(image) {
  const tray = new Tray(image);
  const setContextMenu = tray.setContextMenu.bind(tray);
  tray.setContextMenu = (menu) => { trayMenu = menu; return setContextMenu(menu); };
  return tray;
}
class SairNotification {
  static isSupported() { return true; }
  constructor(options) { this.options = options; }
  on() { return this; }
  show() { mark('notificacao-suprimida', { title: this.options?.title }); }
}
const SairMenu = new Proxy(Menu, {
  get(target, key) {
    if (key === 'buildFromTemplate') {
      return (template) => {
        const menu = target.buildFromTemplate(template);
        // O menu suspenso nativo não aparece: a bancada clica no item como o dono clicaria.
        menu.popup = (options) => { lastPopup = { menu, options }; mark('menu-suspenso'); };
        return menu;
      };
    }
    const value = Reflect.get(target, key);
    return typeof value === 'function' ? value.bind(target) : value;
  },
});
const traced = new Proxy(electron, {
  get(target, key) {
    if (key === 'BaseWindow') return SairBaseWindow;
    if (key === 'BrowserWindow') return SairBrowserWindow;
    if (key === 'WebContentsView') return SairView;
    if (key === 'Tray') return SairTray;
    if (key === 'Menu') return SairMenu;
    if (key === 'Notification') return SairNotification;
    return Reflect.get(target, key);
  },
});

const optionsOf = (args) => (args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : args[1]) ?? {};
function answerFor(options) {
  const message = String(options.message ?? '');
  let response = 0;
  if (message.includes('envio em andamento')) response = Number(env('PRINT_ANSWER', '1'));
  else if (message.includes('alterações não salvas')) response = unloadAnswers.length > 1 ? unloadAnswers.shift() : unloadAnswers[0];
  mark('dialogo', { title: options.title, message, response });
  return response;
}
electron.dialog.showMessageBox = async (...args) => ({ response: answerFor(optionsOf(args)), checkboxChecked: false });
electron.dialog.showMessageBoxSync = (...args) => answerFor(optionsOf(args));
electron.dialog.showErrorBox = (title, content) => {
  write({ kind: 'errorBox', title, content });
  globalThis.__sairHook.state.errors++;
};
electron.shell.openExternal = async () => {};
electron.clipboard.writeText = () => {};

// ---- painel: página local na origem oficial (só nesta sessão de teste), ou a produção ----
const STUB = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Painel de teste</title></head>' +
  '<body style="background:#171719;color:#f5f1eb;font:16px sans-serif">Painel de teste (bancada sair)</body></html>';
app.on('ready', () => {
  let logsDir = null;
  try { logsDir = app.getPath('logs'); } catch (error) { logsDir = 'erro: ' + error.message; }
  mark('ready', { logsDir });
  if (ROLE !== 'first') return;
  const area = screen.getPrimaryDisplay().workArea;
  // Só uma faixa de 170 x 22 px fica dentro da área de trabalho (o mínimo que placeWindow aceita).
  corner = { x: area.x + area.width - 170, y: area.y + area.height - 22 };
  fs.writeFileSync(path.join(USERDATA, 'window-state.json'), JSON.stringify({ version: 1,
    bounds: { ...corner, width: 960, height: 640 }, maximized: false, theme: 'dark', trayNoticeShown: true, rosettaNoticeShown: true }));
  if (PANEL === 'prod') return;
  session.fromPartition('persist:mawall').protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (url.origin !== ORIGIN) return new Response('', { status: 404 });
    if (PANEL === 'hold') return new Promise(() => {});
    if (PANEL === 'offline') return Response.error();
    return new Response(STUB, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  });
});
app.on('before-quit', () => mark('before-quit'));
// Com exceção registrada, o processo sai com 99 (o log tem a pilha); sem ela, segue o caminho normal.
app.on('will-quit', (event) => {
  mark('will-quit');
  if (globalThis.__sairHook.state.errors && !NOHOOK) { event.preventDefault(); write({ kind: 'exit-99' }); app.exit(99); }
});
app.on('quit', (_event, code) => mark('quit', { code }));
app.on('window-all-closed', () => mark('window-all-closed'));

// ---- main.cjs da versão escolhida ----
function loadMain() {
  const source = fs.readFileSync(MAIN, 'utf8');
  const fn = vm.runInThisContext(`(function (exports, require, module, __filename, __dirname, process) {${source}\n})`,
    { filename: MAIN });
  const fakeProcess = PLATFORM === process.platform ? process : new Proxy(process, {
    get(target, key) {
      if (key === 'platform') return PLATFORM;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const realRequire = Module.createRequire(MAIN);
  const fakeRequire = (id) => {
    if (id === 'electron') return traced;
    if (id === './spooler.cjs') return { ...realRequire(id), createRawSubmitter: () => fakeSubmit };
    if (id === './cups.cjs') return { ...realRequire(id), createCupsSubmitter: () => fakeSubmit };
    return realRequire(id);
  };
  fakeRequire.resolve = realRequire.resolve;
  const mod = { exports: {} };
  fn.call(mod.exports, mod.exports, fakeRequire, mod, MAIN, path.dirname(MAIN), fakeProcess);
}

// ---- roteiro ----
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
async function waitFor(predicate, timeoutMs, everyMs = 50) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if (await predicate()) return true; } catch { /* ainda não */ }
    await sleep(everyMs);
  }
  return false;
}
const principal = () => windows.find((entry) => entry.kind === 'principal')?.win;
const viewOf = (kind) => views.find((entry) => entry.kind === kind)?.contents;
const alive = (contents) => contents && !contents.isDestroyed();

function clickItem(menu, label) {
  const stack = [...(menu?.items ?? [])];
  while (stack.length) {
    const item = stack.shift();
    if (item.label === label && typeof item.click === 'function') { item.click(); return true; }
    if (item.submenu) stack.push(...item.submenu.items);
  }
  return false;
}
function trayQuit(tag = 'bandeja') {
  mark(`acao:${tag}:sair`);
  if (!clickItem(trayMenu, 'Sair do MaWall')) mark('sem-menu-da-bandeja');
}
async function barMenuQuit() {
  mark('acao:barra:menu');
  const bar = viewOf('barra');
  lastPopup = null;
  await bar.executeJavaScript("window.mawallChrome.action('menu', { x: 8, y: 40 })", true);
  await waitFor(() => lastPopup, 3000, 10);
  mark('acao:barra:sair');
  const { menu, options } = lastPopup;
  clickItem(menu, 'Sair do MaWall');
  setImmediate(() => options?.callback?.());
}
function appMenuQuit() {
  mark('acao:cmd-q');
  if (!clickItem(Menu.getApplicationMenu(), 'Sair do MaWall')) mark('sem-item-no-menu-do-app');
}
function sendSessionMessages(hwnd, messages) {
  // WM_QUERYENDSESSION / WM_ENDSESSION / WM_CLOSE enviados à janela de verdade (só a mensagem: a
  // sessão do Windows não termina). lParam ENDSESSION_LOGOFF.
  const lines = messages.map(([msg, wParam, lParam, post]) =>
    `$r = [W.U]::${post ? 'PostMessage' : 'SendMessage'}([IntPtr]${hwnd}, ${msg}, [IntPtr]${wParam}, [IntPtr]${lParam}); "${msg}=$r"`);
  const script = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'\n${lines.join('\n')}`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, (error, stdout, stderr) => {
      mark('mensagens-de-sessao', { stdout: String(stdout).trim(), stderr: String(stderr).trim(), error: error ? String(error) : null });
      resolve();
    });
  });
}

async function ready() {
  const loaded = await waitFor(() => {
    const win = principal();
    if (!win || win.isDestroyed() || !win.isVisible()) return false;
    const panel = viewOf('painel');
    if (PANEL === 'hold') return true;
    if (!alive(panel) || panel.isLoading()) return false;
    const url = panel.getURL();
    if (PANEL === 'offline') return url === UNAVAILABLE_URL;
    const boot = viewOf('abertura');
    return url.startsWith(ORIGIN) && !alive(boot);
  }, 30000);
  mark('pronto', { loaded, panelUrl: alive(viewOf('painel')) ? viewOf('painel').getURL() : null });
  if (PANEL === 'hold') await sleep(800);
  if (env('DEVICES', '0') === '1') {
    const ok = await waitFor(() => windows.some((entry) => entry.kind === 'dispositivos' && !entry.win.isDestroyed() &&
      !entry.win.webContents.isLoading()), 10000);
    mark('dispositivos-aberto', { ok });
  }
}

// O manipulador padrão do Electron abre a caixa com import('electron').dialog: só injeta uma exceção
// se esse objeto for o mesmo já interceptado aqui (senão a caixa nativa apareceria na tela do dono).
async function sameDialog() {
  const { dialog } = await import('electron');
  const same = dialog === electron.dialog && dialog.showErrorBox === electron.dialog.showErrorBox;
  mark('caixa-interceptada', { same });
  return same;
}

async function drive() {
  if (SCENARIO === 'early') {
    // Saída pedida durante a abertura (no Windows a janela ainda está escondida e o painel carrega).
    await waitFor(() => trayMenu, 10000, 2);
    const panel = viewOf('painel');
    mark('acao:cedo', { visible: principal()?.isVisible() ?? null, loading: alive(panel) ? panel.isLoading() : null });
    trayQuit();
    return;
  }
  await ready();
  const panel = viewOf('painel');
  switch (SCENARIO) {
    case 'installer':
      // Quem pede a saída é a segunda instância (abaixo), como o instalador faz.
      break;
    case 'tray':
    case 'loading':
    case 'offline':
    case 'devices':
      trayQuit();
      break;
    case 'menu':
      await barMenuQuit();
      break;
    case 'cmd-q':
      appMenuQuit();
      break;
    case 'ctrl-q': {
      // Windows: Ctrl+Q de verdade no painel (sendInputEvent passa pelo before-input-event).
      mark('acao:ctrl-q');
      panel.sendInputEvent({ type: 'keyDown', keyCode: 'Q', modifiers: ['control'] });
      panel.sendInputEvent({ type: 'keyUp', keyCode: 'Q', modifiers: ['control'] });
      await sleep(1000);
      mark('depois-do-ctrl-q', { janelaViva: Boolean(principal() && !principal().isDestroyed()) });
      trayQuit();
      break;
    }
    case 'double':
      trayQuit('bandeja-1');
      trayQuit('bandeja-2');
      setTimeout(() => trayQuit('bandeja-3'), 30);
      setTimeout(() => trayQuit('bandeja-4'), 250);
      break;
    case 'tray-hidden': {
      mark('acao:fechar-janela');
      principal().close();
      await sleep(600);
      mark('escondida', { visible: principal() && !principal().isDestroyed() ? principal().isVisible() : null });
      if (env('QUIT_VIA', 'tray') === 'cmd-q') appMenuQuit();
      else trayQuit();
      break;
    }
    case 'beforeunload': {
      const armed = await panel.executeJavaScript(
        "window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; }); navigator.userActivation.hasBeenActive", true);
      mark('beforeunload-armado', { activated: armed });
      trayQuit('bandeja-1');
      if (unloadAnswers.length > 1) {
        await sleep(1200);
        trayQuit('bandeja-2');
      }
      break;
    }
    case 'print': {
      // Recibo mínimo válido (ESC @ + texto) para a impressora de caixa falsa, pela ponte do painel.
      const b64 = Buffer.concat([Buffer.from([0x1b, 0x40]), Buffer.from('TESTE BANCADA\n', 'ascii')]).toString('base64');
      void panel.executeJavaScript(`window.mawallDesktop.printing.printEscPos('${b64}', 'cashier').then((r) => JSON.stringify(r), (e) => 'erro: ' + e.message)`, true)
        .then((result) => mark('impressao-resultado', { result }), (error) => mark('impressao-rejeitada', { error: String(error) }));
      await waitFor(() => pendingPrints.length > 0, 5000, 10);
      principal().once('closed', () => setImmediate(() => resolvePrints('janela-fechada')));
      trayQuit();
      break;
    }
    case 'session-end': {
      const hwnd = principal().getNativeWindowHandle().readBigUInt64LE(0).toString();
      mark('acao:sessao', { hwnd });
      await sendSessionMessages(hwnd, [[0x11, 0, 0x80000000], [0x16, 1, 0x80000000]]);
      await sleep(3000);
      mark('depois-do-endsession', { vivo: true, windowAlive: Boolean(principal() && !principal().isDestroyed()) });
      // Depois do WM_ENDSESSION o Windows encerra o processo; aqui o MaWall sai pelo app.quit, que
      // é o que o restante do desligamento (e o Restart Manager) pede.
      electron.app.quit();
      break;
    }
    case 'restart-manager': {
      const hwnd = principal().getNativeWindowHandle().readBigUInt64LE(0).toString();
      mark('acao:restart-manager', { hwnd });
      await sendSessionMessages(hwnd, [[0x11, 0, 0x80000000], [0x10, 0, 0, true]]);
      break;
    }
    case 'mac-shutdown':
      mark('acao:powerMonitor-shutdown');
      electron.powerMonitor.emit('shutdown', { preventDefault() {} });
      break;
    case 'inject-quit':
      if (!(await sameDialog())) { trayQuit(); break; }
      // Prova da proteção: uma exceção qualquer durante o encerramento.
      // No mesmo lugar do defeito real (o 'closed' da janela), no will-quit e como promessa rejeitada.
      principal().once('closed', () => { throw new TypeError('exceção de teste no closed da janela'); });
      app.once('will-quit', () => {
        void Promise.reject(new Error('rejeição de teste no will-quit'));
        throw new Error('exceção de teste no will-quit');
      });
      trayQuit();
      break;
    case 'inject-normal':
      if (!(await sameDialog())) { trayQuit(); break; }
      // Prova de que a proteção NÃO esconde erro na operação normal: a caixa padrão tem de vir.
      setImmediate(() => { throw new Error('exceção de teste na operação normal'); });
      await sleep(800);
      trayQuit();
      break;
    default:
      mark('cenario-desconhecido');
      trayQuit();
  }
}

const watchdog = setTimeout(() => {
  write({ kind: 'timeout' });
  app.exit(98);
}, Number(env('WATCHDOG_MS', '30000')));
watchdog.unref?.();

if (ROLE === 'second') {
  mark('segunda-instancia', { argv: process.argv.slice(1) });
  loadMain();
} else {
  loadMain();
  app.whenReady().then(() => drive()).catch((error) => write({ kind: 'driver-error', stack: String(error?.stack ?? error) }));
  if (SCENARIO === 'installer') {
    app.whenReady().then(async () => {
      await waitFor(() => trayMenu && principal()?.isVisible(), 30000);
      await sleep(Number(env('INSTALLER_DELAY_MS', '1500')));
      mark('acao:instalador');
      const child = spawn(process.execPath, [path.join(__dirname), '--mawall-quit=installer'], {
        env: { ...process.env, SAIR_ROLE: 'second', SAIR_LOG: env('LOG2') }, stdio: 'ignore', windowsHide: true });
      child.on('exit', (code) => mark('instalador-saiu', { code }));
    });
  }
}
