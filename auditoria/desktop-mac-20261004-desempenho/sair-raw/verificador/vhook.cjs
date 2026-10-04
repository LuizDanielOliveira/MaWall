'use strict';
// VERIFICADOR independente do "erro ao sair" (04/10/2026). Não reaproveita a bancada de quem
// corrigiu (sair-raw/app): outro gancho e outro jeito de carregar o MaWall.
//
// - Vem por NODE_OPTIONS=--require, ANTES do init do Electron: o primeiro ouvinte de
//   'uncaughtException' do processo é este. O manipulador padrão do Electron só abre a caixa nativa
//   quando é o ÚNICO ouvinte, então nada aparece na tela do dono. Cada exceção ou rejeição vai com a
//   pilha inteira para V_LOG e o processo sai com 99.
// - O MaWall roda pela entrada de verdade (package.json -> src/main.cjs), sem vm. Só o require de
//   'electron' feito pelos arquivos de src/ recebe um Electron com janelas sem foco num canto da
//   tela, menus que não abrem e diálogos respondidos aqui. Mac emulado: TODOS os arquivos de src/
//   veem process.platform = 'darwin' (o resto do Electron segue no Windows de verdade).
// - V_NOHOOK=1: sem os ouvintes acima, para ver o comportamento real (a caixa padrão do Electron
//   fica interceptada em dialog.showErrorBox, conferida antes de qualquer injeção).
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { spawn, execFile } = require('node:child_process');
const { randomUUID, randomBytes } = require('node:crypto');

const T0 = Date.now();
const env = (name, fallback) => process.env[`V_${name}`] ?? fallback;
const LOG = env('LOG');
const ROLE = env('ROLE', 'first');
const SCEN = env('SCEN', 'tray');
const PANEL = env('PANEL', 'ok');
const PLATFORM = env('PLATFORM', process.platform);
const APP = path.resolve(env('APP', '.'));
const USERDATA = env('USERDATA');
const NOHOOK = env('NOHOOK', '0') === '1';
const LABEL = env('LABEL', 'sem-rotulo');
const ORIGIN = 'https://restaurant-os.up.railway.app';
const UNAVAILABLE_URL = 'mawall-local://desktop/unavailable.html';
const SRC = (path.join(APP, 'src') + path.sep).toLowerCase();
const inApp = (file) => typeof file === 'string' && file.toLowerCase().startsWith(SRC);

const st = { uncaught: 0, rejection: 0, box: 0, rejectionWarnings: 0 };
function w(entry) {
  if (!LOG) return;
  try { fs.appendFileSync(LOG, `${JSON.stringify({ t: Date.now() - T0, pid: process.pid, role: ROLE, ...entry })}\n`); } catch { /* sem disco */ }
}
const mark = (name, extra = {}) => w({ k: 'mark', name, ...extra });
let E = null; // o módulo electron de verdade, assim que o app o pede
let dying = false;
function exit99() {
  if (dying) return;
  dying = true;
  setTimeout(() => { w({ k: 'exit-99' }); try { E?.app.exit(99); } catch { /* ainda sem app */ } process.exit(99); }, 300);
}
const listenerCounts = () => ({ uncaughtL: process.listenerCount('uncaughtException'), rejectionL: process.listenerCount('unhandledRejection') });

if (!NOHOOK) {
  process.on('uncaughtException', (error, origin) => {
    st.uncaught++;
    w({ k: 'uncaughtException', origin, name: error?.name ?? null, message: String(error?.message ?? error), stack: String(error?.stack ?? error), ...listenerCounts() });
    exit99();
  });
  process.on('unhandledRejection', (reason) => {
    st.rejection++;
    w({ k: 'unhandledRejection', message: String(reason?.message ?? reason), stack: String(reason?.stack ?? reason), ...listenerCounts() });
    exit99();
  });
}
// Sem ouvinte de rejeição (V_NOHOOK), o Electron só avisa; o aviso também conta.
process.on('warning', (warning) => {
  if (/Unhandled/i.test(`${warning?.name} ${warning?.message}`)) st.rejectionWarnings++;
  w({ k: 'warning', name: warning?.name, message: String(warning?.message ?? warning) });
});
process.on('exit', (code) => w({ k: 'process-exit', code, ...st }));
w({ k: 'start', argv: process.argv.slice(1), scen: SCEN, panel: PANEL, platform: PLATFORM, nohook: NOHOOK, ...listenerCounts() });

// ---- Mac emulado: os arquivos de src/ veem 'darwin' (troca só o identificador process do módulo) ----
if (PLATFORM !== process.platform) {
  globalThis.__vFakeProcess = new Proxy(process, {
    get(target, key) {
      if (key === 'platform') return PLATFORM;
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const compile = Module.prototype._compile;
  const HEAD = "'use strict';";
  Module.prototype._compile = function compileAsMac(content, filename, ...rest) {
    if (inApp(filename) && typeof content === 'string' && content.startsWith(HEAD)) {
      // Mesma linha 1: as pilhas continuam com as linhas do arquivo.
      content = `${HEAD} const process = globalThis.__vFakeProcess;${content.slice(HEAD.length)}`;
      mark('mac-emulado', { file: path.basename(filename) });
    }
    return compile.call(this, content, filename, ...rest);
  };
}

// ---- impressão falsa: fila que nunca chega a uma impressora ----
const FAKE_PRINTERS = [{ name: 'MaWall_Teste', displayName: 'MaWall_Teste', isDefault: false, status: 0 },
  { name: 'MaWall_Cozinha', displayName: 'MaWall_Cozinha', isDefault: false, status: 0 }];
const pendingPrints = [];
const fakeSubmit = (request) => new Promise((resolve) => {
  mark('envio-pendente', { printer: request?.printerName });
  pendingPrints.push(() => resolve({ status: 'submitted' }));
});
const releasePrints = (why) => { while (pendingPrints.length) { mark('envio-responde', { why }); pendingPrints.shift()(); } };

if (ROLE === 'first' && USERDATA) {
  fs.mkdirSync(USERDATA, { recursive: true });
  if (['print', 'print-wait', 'uncertain', 'inject-print-wait'].includes(SCEN)) {
    const dir = path.join(USERDATA, 'devices');
    fs.mkdirSync(dir, { recursive: true });
    const old = Date.now() - 120000;
    fs.writeFileSync(path.join(dir, 'devices-v1.json'), JSON.stringify({ version: 1,
      routes: { cashier: 'MaWall_Teste', kitchen: 'MaWall_Cozinha' },
      journal: [{ attemptId: randomUUID(), fingerprint: randomBytes(32).toString('hex'), role: 'kitchen', kind: 'receipt',
        printerName: 'MaWall_Cozinha', status: 'uncertain', createdAt: old, updatedAt: old }] }));
  }
}

// ---- o Electron que os arquivos do app recebem ----
const R = { windows: [], contents: [], trayMenu: null, popup: null, corner: null };
const unloadAnswers = JSON.parse(env('UNLOAD', '[1]'));
const printAnswers = JSON.parse(env('PRINT', '[1]'));
let proxy = null;

function setupElectron(electron) {
  E = electron;
  const { app, BaseWindow, BrowserWindow, Tray, Menu, dialog, session, screen } = electron;
  if (USERDATA) app.setPath('userData', USERDATA);
  const watchWindow = (win, kind) => {
    for (const name of ['close', 'closed', 'query-session-end', 'session-end', 'hide']) win.on(name, () => mark(`${kind}:${name}`, listenerCounts()));
  };
  class VBaseWindow extends BaseWindow {
    constructor(options = {}) {
      super({ ...options, show: false });
      R.windows.push({ win: this, kind: 'principal' });
      watchWindow(this, 'principal');
    }
    show() { return this.showInactive(); }
    focus() { /* nunca roubar o foco do dono */ }
  }
  class VBrowserWindow extends BrowserWindow {
    constructor(options = {}) {
      const wantsShow = options.show !== false;
      super({ ...options, show: false, ...(R.corner ?? {}) });
      const kind = String(options.title ?? '').startsWith('Dispositivos') ? 'dispositivos' : 'auxiliar';
      R.windows.push({ win: this, kind });
      watchWindow(this, kind);
      if (wantsShow) this.showInactive();
    }
    show() { return this.showInactive(); }
    focus() { /* nunca roubar o foco do dono */ }
  }
  class VNotification {
    static isSupported() { return true; }
    constructor(options) { this.options = options; }
    on() { return this; }
    show() { mark('notificacao-suprimida', { title: this.options?.title }); }
  }
  // Menus: o da bandeja é guardado para "clicar" como o dono; menus suspensos não abrem na tela.
  const setContextMenu = Tray.prototype.setContextMenu;
  Tray.prototype.setContextMenu = function captureTrayMenu(menu) { R.trayMenu = menu; return setContextMenu.call(this, menu); };
  Menu.prototype.popup = function capturePopup(options) { R.popup = { menu: this, options }; mark('menu-suspenso'); };
  const optionsOf = (args) => args.find((a) => a && typeof a === 'object' && 'message' in a) ?? {};
  const answer = (options) => {
    const message = String(options.message ?? '');
    let response = 0;
    if (message.includes('envio em andamento')) response = printAnswers.length > 1 ? printAnswers.shift() : printAnswers[0];
    else if (message.includes('alterações não salvas')) response = unloadAnswers.length > 1 ? unloadAnswers.shift() : unloadAnswers[0];
    mark('dialogo', { title: options.title, message, response });
    return response;
  };
  dialog.showMessageBox = async (...args) => ({ response: answer(optionsOf(args)), checkboxChecked: false });
  dialog.showMessageBoxSync = (...args) => answer(optionsOf(args));
  dialog.showErrorBox = (title, content) => { st.box++; w({ k: 'errorBox', title, content }); };
  electron.shell.openExternal = async () => {};
  electron.clipboard.writeText = () => {};
  const overrides = { BaseWindow: VBaseWindow, BrowserWindow: VBrowserWindow, Notification: VNotification };
  proxy = new Proxy(electron, { get: (target, key) => (key in overrides ? overrides[key] : Reflect.get(target, key)) });

  app.on('web-contents-created', (_event, contents) => {
    const partition = contents.session === session.fromPartition('persist:mawall') ? 'mawall' : 'local';
    // createMainWindow cria painel, barra e abertura nesta ordem; o que vier depois é janela.
    const views = R.contents.filter((entry) => entry.view).length;
    const kind = views < 3 ? ['painel', 'barra', 'abertura'][views] : (partition === 'mawall' ? 'auxiliar' : 'dispositivos');
    R.contents.push({ contents, kind, view: views < 3 });
    contents.on('destroyed', () => mark(`destroyed:${kind}`));
    if (kind === 'painel') contents.getPrintersAsync = async () => FAKE_PRINTERS.map((printer) => ({ ...printer }));
  });
  app.on('before-quit', () => mark('before-quit', listenerCounts()));
  app.on('will-quit', (event) => {
    mark('will-quit', listenerCounts());
    if (!NOHOOK && (st.uncaught || st.rejection)) { event.preventDefault(); w({ k: 'exit-99' }); app.exit(99); }
  });
  app.on('quit', (_event, code) => mark('quit', { code, ...listenerCounts() }));
  app.on('window-all-closed', () => mark('window-all-closed'));
  app.on('second-instance', (_event, argv) => mark('second-instance', { argv: argv.slice(1) }));
  app.on('ready', () => {
    let logs = null;
    try { logs = app.getPath('logs'); } catch (error) { logs = `erro: ${error.message}`; }
    mark('ready', { userData: app.getPath('userData'), logs, ...listenerCounts() });
    if (ROLE !== 'first') return;
    const area = screen.getPrimaryDisplay().workArea;
    // Só uma faixa de 162 x 21 px fica dentro da área de trabalho (o mínimo que placeWindow aceita).
    R.corner = { x: area.x + area.width - 162, y: area.y + area.height - 21 };
    fs.writeFileSync(path.join(USERDATA, 'window-state.json'), JSON.stringify({ version: 1,
      bounds: { ...R.corner, width: 960, height: 640 }, maximized: false, theme: 'dark', trayNoticeShown: true, rosettaNoticeShown: true }));
    if (PANEL === 'prod') return;
    const page = (title, extra = '') => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title}</title></head><body style="background:#171719;color:#eee">${title}${extra}</body></html>`;
    session.fromPartition('persist:mawall').protocol.handle('https', async (request) => {
      const url = new URL(request.url);
      if (url.origin !== ORIGIN) return new Response('', { status: 404 });
      if (PANEL === 'hold') return new Promise(() => {});
      if (PANEL === 'offline') return Response.error();
      return new Response(page(url.pathname === '/aux' ? 'Janela auxiliar (verificador)' : 'Painel (verificador)'),
        { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    });
  });
  if (ROLE === 'first') app.whenReady().then(drive).catch((error) => w({ k: 'driver-error', stack: String(error?.stack ?? error) }));
  else mark('segunda-instancia');
}

const load = Module._load;
Module._load = function vLoad(request, parent, isMain) {
  if (request === 'electron') {
    const real = load.apply(this, arguments);
    if (!E) setupElectron(real);
    return parent && inApp(parent.filename) ? proxy : real;
  }
  if (parent && inApp(parent.filename) && request === './spooler.cjs') return { ...load.apply(this, arguments), createRawSubmitter: () => fakeSubmit };
  if (parent && inApp(parent.filename) && request === './cups.cjs') return { ...load.apply(this, arguments), createCupsSubmitter: () => fakeSubmit };
  return load.apply(this, arguments);
};

// ---- roteiro ----
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
async function waitFor(predicate, timeoutMs, everyMs = 40) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if (await predicate()) return true; } catch { /* ainda não */ }
    await sleep(everyMs);
  }
  return false;
}
const principal = () => R.windows.find((entry) => entry.kind === 'principal')?.win;
const contentsOf = (kind) => R.contents.find((entry) => entry.kind === kind)?.contents;
const alive = (contents) => Boolean(contents) && !contents.isDestroyed();

function clickIn(menu, label) {
  const queue = [...(menu?.items ?? [])];
  while (queue.length) {
    const item = queue.shift();
    if (item.label === label && typeof item.click === 'function') { item.click(); return true; }
    if (item.submenu) queue.push(...item.submenu.items);
  }
  return false;
}
function trayClick(label = 'Sair do MaWall', tag = 'bandeja') {
  mark(`acao:${tag}`, { label, ...listenerCounts() });
  if (!clickIn(R.trayMenu, label)) mark('sem-item-na-bandeja', { label });
}
function appMenuClick(label = 'Sair do MaWall') {
  mark('acao:menu-do-app', { label, ...listenerCounts() });
  if (!clickIn(E.Menu.getApplicationMenu(), label)) mark('sem-item-no-menu-do-app', { label });
}
async function barMenuQuit() {
  const bar = contentsOf('barra');
  await waitFor(() => alive(bar) && !bar.isLoading() && bar.getURL().endsWith('titlebar.html'), 10000);
  R.popup = null;
  mark('acao:barra-menu');
  await bar.executeJavaScript("window.mawallChrome.action('menu', { x: 10, y: 30 })", true);
  await waitFor(() => R.popup, 3000, 10);
  const { menu, options } = R.popup;
  mark('acao:barra-sair', listenerCounts());
  clickIn(menu, 'Sair do MaWall');
  // O menu nativo fecha depois do clique: o callback vem em seguida, como no Electron.
  setImmediate(() => options?.callback?.());
}
function sessionMessages(hwnd, messages) {
  const lines = messages.map(([msg, wParam, lParam, post]) =>
    `$r = [V.U]::${post ? 'PostMessage' : 'SendMessage'}([IntPtr]${hwnd}, ${msg}, [IntPtr]${wParam}, [IntPtr]${lParam}); "${msg}=$r"`);
  const script = `Add-Type -Namespace V -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'\n${lines.join('\n')}`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, (error, stdout, stderr) => {
      mark('mensagens-de-sessao', { stdout: String(stdout).trim(), stderr: String(stderr).trim().slice(0, 300), error: error ? String(error) : null });
      resolve();
    });
  });
}
const hwndOf = (win) => win.getNativeWindowHandle().readBigUInt64LE(0).toString();

async function ready() {
  const ok = await waitFor(() => {
    const win = principal();
    if (!win || win.isDestroyed() || !win.isVisible()) return false;
    if (PANEL === 'hold') return true;
    const panel = contentsOf('painel');
    if (!alive(panel) || panel.isLoading()) return false;
    if (PANEL === 'offline') return panel.getURL() === UNAVAILABLE_URL;
    return panel.getURL().startsWith(ORIGIN) && !alive(contentsOf('abertura'));
  }, 30000);
  const panel = contentsOf('painel');
  mark('pronto', { ok, url: alive(panel) ? panel.getURL() : null, ...listenerCounts() });
  if (PANEL === 'hold') await sleep(800);
  return ok;
}
// A caixa padrão do Electron sai por import('electron').dialog: só injeta exceção sem gancho se for
// o mesmo objeto já interceptado (senão a caixa de verdade apareceria na tela do dono).
async function boxIsIntercepted() {
  const { dialog } = await import('electron');
  const same = dialog === E.dialog && String(dialog.showErrorBox).includes('st.box++');
  mark('caixa-interceptada', { same, ...listenerCounts() });
  return same;
}
async function injectNormal(tag) {
  if (!NOHOOK || !(await boxIsIntercepted())) { mark('injecao-pulada', { tag }); return; }
  const before = st.box;
  mark('injeta', { tag, ...listenerCounts() });
  setImmediate(() => { throw new Error(`V: exceção injetada (${tag})`); });
  await waitFor(() => st.box > before, 3000, 20);
  mark('injecao-resultado', { tag, caixa: st.box > before, ...listenerCounts() });
}
async function armUnload(panel) {
  const activated = await panel.executeJavaScript(
    "window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; }); navigator.userActivation.hasBeenActive", true);
  mark('beforeunload-armado', { activated });
}
async function startPrint(panel) {
  const b64 = Buffer.concat([Buffer.from([0x1b, 0x40]), Buffer.from('VERIFICADOR\n', 'ascii')]).toString('base64');
  void panel.executeJavaScript(`window.mawallDesktop.printing.printEscPos('${b64}', 'cashier').then((r) => JSON.stringify(r), (e) => 'erro: ' + e.message)`, true)
    .then((result) => mark('impressao-resultado', { result }), (error) => mark('impressao-rejeitada', { error: String(error) }));
  const ok = await waitFor(() => pendingPrints.length > 0, 5000, 10);
  mark('impressao-em-andamento', { ok });
}

async function drive() {
  // Sem gancho, uma exceção de verdade abriria a caixa: se a interceptação não pegar, volta um
  // ouvinte (que também impede a caixa) antes de qualquer saída.
  if (NOHOOK && !(await boxIsIntercepted())) {
    process.on('uncaughtException', (error) => { st.uncaught++; w({ k: 'uncaughtException', origin: 'salvaguarda', stack: String(error?.stack ?? error) }); });
    mark('salvaguarda-ligada');
  }
  if (SCEN === 'early' || SCEN === 'rapid') {
    await waitFor(() => R.trayMenu, 15000, 2);
    if (SCEN === 'rapid') await sleep(Number(env('DELAY', '0')));
    const panel = contentsOf('painel');
    mark('acao:cedo', { visible: principal()?.isVisible() ?? null, loading: alive(panel) ? panel.isLoading() : null, url: alive(panel) ? panel.getURL() : null });
    trayClick();
    return;
  }
  if (SCEN === 'installer-alone') return;
  await ready();
  const panel = contentsOf('painel');
  const main = principal();
  // Extras do verificador: outra janela aberta na hora da saída do sistema (V_OPEN=aux|devices).
  const auxOpen = async () => {
    await panel.executeJavaScript(`window.open('${ORIGIN}/aux', '_blank', 'width=400,height=300'); true`, true);
    const ok = await waitFor(() => R.windows.some((e) => e.kind === 'auxiliar' && !e.win.isDestroyed() && !e.win.webContents.isLoading()), 8000);
    mark('janela-auxiliar', { ok });
  };
  if (env('OPEN', '') === 'aux') await auxOpen();
  if (env('OPEN', '') === 'devices') {
    const ok = await waitFor(() => R.windows.some((e) => e.kind === 'dispositivos' && !e.win.isDestroyed() && !e.win.webContents.isLoading()), 10000);
    mark('dispositivos-aberto', { ok });
  }
  if (SCEN === 'aux-unload') {
    // Janela auxiliar do painel com alterações não salvas: o que acontece com a saída e com a guarda.
    await auxOpen();
    const aux = R.contents.find((entry) => entry.kind === 'auxiliar')?.contents;
    aux.on('will-prevent-unload', () => mark('will-prevent-unload:auxiliar'));
    const activated = await aux.executeJavaScript(
      "window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; }); navigator.userActivation.hasBeenActive", true);
    mark('beforeunload-auxiliar', { activated });
    trayClick();
    await sleep(3000);
    const auxWin = R.windows.find((e) => e.kind === 'auxiliar')?.win;
    mark('estado-depois-de-sair', { principal: Boolean(main && !main.isDestroyed()), auxiliar: Boolean(auxWin && !auxWin.isDestroyed()), ...listenerCounts() });
    if (auxWin && !auxWin.isDestroyed()) { auxWin.destroy(); await sleep(1500); mark('depois-de-destruir-auxiliar', listenerCounts()); }
    return;
  }
  switch (SCEN) {
    case 'tray': case 'loading': case 'offline': case 'prod': case 'uncertain':
      trayClick();
      break;
    case 'menu':
      await barMenuQuit();
      break;
    case 'cmdq':
      appMenuClick();
      break;
    case 'ctrlq': {
      mark('acao:ctrl-q');
      panel.sendInputEvent({ type: 'keyDown', keyCode: 'Q', modifiers: ['control'] });
      panel.sendInputEvent({ type: 'keyUp', keyCode: 'Q', modifiers: ['control'] });
      await sleep(1200);
      mark('depois-do-ctrl-q', { janela: Boolean(principal() && !principal().isDestroyed()), ...listenerCounts() });
      trayClick();
      break;
    }
    case 'installer': {
      await sleep(1000);
      mark('acao:instalador');
      const child = spawn(process.execPath, [APP, `--v-run=${LABEL}-2`, '--mawall-quit=installer'], {
        env: { ...process.env, V_ROLE: 'second', V_LOG: env('LOG2') }, stdio: 'ignore', windowsHide: true });
      child.on('exit', (code) => mark('instalador-saiu', { code }));
      break;
    }
    case 'session-end': {
      const hwnd = hwndOf(main);
      mark('acao:sessao', { hwnd });
      // WM_QUERYENDSESSION e WM_ENDSESSION(TRUE) reais na janela, lParam ENDSESSION_LOGOFF.
      await sessionMessages(hwnd, [[0x11, 0, 0x80000000], [0x16, 1, 0x80000000]]);
      await sleep(4000);
      mark('ainda-vivo-depois-do-endsession', { janela: Boolean(principal() && !principal().isDestroyed()) });
      E.app.quit();
      break;
    }
    case 'restart-manager': case 'inject-restart-manager': {
      if (SCEN === 'inject-restart-manager') {
        if (!NOHOOK || !(await boxIsIntercepted())) { mark('injecao-pulada'); break; }
        main.once('closed', () => { throw new TypeError('V: exceção injetada no closed (Restart Manager)'); });
      }
      const hwnd = hwndOf(main);
      mark('acao:restart-manager', { hwnd });
      // ENDSESSION_CLOSEAPP: o pedido do Restart Manager; depois o WM_CLOSE.
      await sessionMessages(hwnd, [[0x11, 0, 0x1], [0x10, 0, 0, true]]);
      await sleep(3000);
      // Só chega aqui se o processo continuou vivo depois do WM_CLOSE.
      mark('vivo-depois-do-restart-manager', { principal: !main.isDestroyed(), janelas: R.windows.filter((e) => !e.win.isDestroyed()).map((e) => e.kind), ...listenerCounts() });
      break;
    }
    case 'mac-shutdown': case 'inject-mac-shutdown':
      if (SCEN === 'inject-mac-shutdown') {
        if (!NOHOOK || !(await boxIsIntercepted())) { mark('injecao-pulada'); break; }
        main.once('closed', () => { throw new TypeError('V: exceção injetada no closed (desligar o Mac)'); });
      }
      mark('acao:desligar-mac');
      E.powerMonitor.emit('shutdown', { preventDefault() {} });
      break;
    case 'devices': {
      const ok = await waitFor(() => R.windows.some((e) => e.kind === 'dispositivos' && !e.win.isDestroyed() && !e.win.webContents.isLoading()), 10000);
      mark('dispositivos-aberto', { ok });
      trayClick();
      break;
    }
    case 'devices-menu': {
      // Pelo menu (bandeja no Windows, menu do aplicativo no Mac), não pelo argumento.
      if (PLATFORM === 'darwin') appMenuClick('Dispositivos…'); else trayClick('Dispositivos…', 'bandeja-dispositivos');
      const ok = await waitFor(() => R.windows.some((e) => e.kind === 'dispositivos' && !e.win.isDestroyed() && !e.win.webContents.isLoading()), 10000);
      mark('dispositivos-aberto', { ok });
      if (PLATFORM === 'darwin') appMenuClick(); else trayClick();
      break;
    }
    case 'print': {
      await startPrint(panel);
      main.once('closed', () => setImmediate(() => releasePrints('janela-fechada')));
      trayClick();
      break;
    }
    case 'print-wait': case 'inject-print-wait': {
      await startPrint(panel);
      trayClick('Sair do MaWall', 'bandeja-1');
      await sleep(800);
      mark('depois-de-aguardar', { janela: Boolean(principal() && !principal().isDestroyed()), ...listenerCounts() });
      if (SCEN === 'inject-print-wait') await injectNormal('depois de Aguardar a impressão');
      releasePrints('aguardou');
      await sleep(400);
      trayClick('Sair do MaWall', 'bandeja-2');
      break;
    }
    case 'beforeunload': case 'inject-stay': {
      await armUnload(panel);
      trayClick('Sair do MaWall', 'bandeja-1');
      if (unloadAnswers.length > 1 || SCEN === 'inject-stay') {
        await sleep(1500);
        mark('depois-de-continuar', { janela: Boolean(principal() && !principal().isDestroyed()), painel: alive(panel), ...listenerCounts() });
        if (SCEN === 'inject-stay') { await injectNormal('depois de Continuar no MaWall'); unloadAnswers.splice(0, unloadAnswers.length, 1); }
        trayClick('Sair do MaWall', 'bandeja-2');
      }
      break;
    }
    case 'hidden': case 'inject-hidden': {
      mark('acao:fechar-janela');
      main.close();
      await sleep(700);
      mark('escondida', { visible: main.isDestroyed() ? null : main.isVisible(), ...listenerCounts() });
      if (SCEN === 'inject-hidden') await injectNormal('depois de fechar para a bandeja');
      if (PLATFORM === 'darwin') appMenuClick(); else trayClick();
      break;
    }
    case 'double':
      trayClick('Sair do MaWall', 'bandeja-1');
      trayClick('Sair do MaWall', 'bandeja-2');
      setTimeout(() => trayClick('Sair do MaWall', 'bandeja-3'), 30);
      setTimeout(() => (PLATFORM === 'darwin' ? appMenuClick() : trayClick('Sair do MaWall', 'bandeja-4')), 250);
      break;
    case 'aux': {
      await panel.executeJavaScript(`window.open('${ORIGIN}/aux', '_blank', 'width=400,height=300'); true`, true);
      const ok = await waitFor(() => R.windows.some((e) => e.kind === 'auxiliar' && !e.win.isDestroyed() && !e.win.webContents.isLoading()), 8000);
      mark('janela-auxiliar', { ok });
      trayClick();
      break;
    }
    case 'inject-normal':
      await injectNormal('operação normal');
      await sleep(300);
      trayClick();
      break;
    case 'inject-quit':
      if (!NOHOOK || !(await boxIsIntercepted())) { mark('injecao-pulada'); trayClick(); break; }
      main.once('closed', () => { throw new TypeError('V: exceção injetada no closed da janela'); });
      E.app.once('will-quit', () => {
        void Promise.reject(new Error('V: rejeição injetada no will-quit'));
        throw new Error('V: exceção injetada no will-quit');
      });
      trayClick();
      break;
    default:
      mark('cenario-desconhecido');
      trayClick();
  }
}

// Nada desta bancada pode ficar aberto: sem saída em 40 s, sai com 98.
setTimeout(() => { w({ k: 'timeout' }); try { E?.app.exit(98); } catch { /* */ } process.exit(98); }, Number(env('WATCHDOG', '40000'))).unref();
