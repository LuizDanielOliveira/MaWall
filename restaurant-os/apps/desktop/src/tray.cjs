'use strict';

// Windows shell integration: notification area icon, first-close notice,
// taskbar jump list and the explicit command line arguments the app understands.

const DEVICES_ARGUMENT = '--mawall-open=devices';
// Support: open a temporary copy without registering its path in the Windows Jump List.
const NO_USER_TASKS_ARGUMENT = '--mawall-no-user-tasks';
// Sent by the installer to a running MaWall before it replaces the files.
const QUIT_ARGUMENT = '--mawall-quit=installer';
const TRAY_NOTICE = Object.freeze({
  title: 'O MaWall continua aberto',
  body: 'Ele fica na bandeja do Windows e segue conectado enquanto houver rede. A impressão automática só continua se a tela de Pedidos estiver aberta com ela ligada. Para sair, use Sair do MaWall no menu da bandeja.',
});
const UNCERTAIN_BADGE_DESCRIPTION = 'Impressão incerta — confira em Dispositivos';

/** Exact element equality only: no prefix, no pattern, anything else is ignored. */
function requestsDevices(argv) {
  return Array.isArray(argv) && argv.some((argument) => argument === DEVICES_ARGUMENT);
}

/** Exact element equality only, like requestsDevices. */
function requestsQuit(argv) {
  return Array.isArray(argv) && argv.some((argument) => argument === QUIT_ARGUMENT);
}

/** Skip only persistent task registration; lifecycle and window identity stay normal. */
function requestsNoUserTasks(argv) {
  return Array.isArray(argv) && argv.some((argument) => argument === NO_USER_TASKS_ARGUMENT);
}

function trayMenuTemplate({ onOpen, onDevices, onQuit }) {
  return [
    { label: 'Abrir o MaWall', click: () => onOpen() },
    { label: 'Dispositivos…', click: () => onDevices() },
    { type: 'separator' },
    { label: 'Sair do MaWall', click: () => onQuit() },
  ];
}

function createTray({ Tray, Menu, image, onOpen, onDevices, onQuit, openOnClick = true }) {
  const tray = new Tray(image);
  tray.setToolTip('MaWall');
  tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate({ onOpen, onDevices, onQuit })));
  // No Mac um clique no ícone da barra de menus já abre o menu; abrir a janela junto
  // atropelaria a convenção. Lá "Abrir o MaWall" é o primeiro item do menu.
  if (openOnClick) {
    tray.on('click', () => onOpen());
    tray.on('double-click', () => onOpen());
  }
  return tray;
}

/**
 * Tells the operator, once, that closing keeps the app in the tray. Returns the
 * Notification so the caller can keep a reference while it is on screen.
 */
// `notice` existe para o Mac, que fala do Dock e do ⌘Q; o Windows usa sempre TRAY_NOTICE.
function notifyStillRunning({ Notification, tray, icon, onClick, notice = TRAY_NOTICE }) {
  try {
    if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
      const notification = new Notification({ title: notice.title, body: notice.body, icon, silent: true });
      if (onClick) notification.on('click', onClick);
      notification.show();
      return notification;
    }
  } catch { /* Fall back to the tray balloon below. */ }
  try { tray?.displayBalloon({ title: notice.title, content: notice.body, iconType: 'info' }); } catch { /* Best effort. */ }
  return null;
}

function userTasks(executable) {
  return [{ program: executable, arguments: DEVICES_ARGUMENT, iconPath: executable, iconIndex: 0,
    title: 'Dispositivos', description: 'Abrir Dispositivos do MaWall' }];
}

module.exports = { DEVICES_ARGUMENT, QUIT_ARGUMENT, TRAY_NOTICE, UNCERTAIN_BADGE_DESCRIPTION, requestsDevices,
  requestsQuit, NO_USER_TASKS_ARGUMENT, requestsNoUserTasks, trayMenuTemplate, createTray, notifyStillRunning, userTasks };
