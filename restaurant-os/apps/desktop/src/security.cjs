'use strict';

const APP_ORIGIN = 'https://restaurant-os.up.railway.app';
const APP_URL = `${APP_ORIGIN}/`;
const LOCAL_ORIGIN = 'mawall-local://desktop';
const SETTINGS_URL = `${LOCAL_ORIGIN}/settings.html`;
const UNAVAILABLE_URL = `${LOCAL_ORIGIN}/unavailable.html`;
const ROLES = Object.freeze(['kitchen', 'bar', 'cashier']);
const MAX_PRINT_BYTES = 256 * 1024;

function isAppUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === APP_ORIGIN && !url.username && !url.password;
  } catch { return false; }
}

function isExternalHttps(value) {
  try {
    const url = new URL(value);
    return value.length <= 4096 && url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

/** Both the owning WebContents and its actual top frame must match. */
function authorizeSender(event, windows, allowed) {
  for (const kind of allowed) {
    const win = windows[kind]?.();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) continue;
    const contents = win.webContents;
    if (!event.senderFrame || event.senderFrame !== contents.mainFrame) continue;
    const frameUrl = event.senderFrame.url;
    const contentsUrl = contents.getURL();
    if (kind === 'app' && isAppUrl(frameUrl) && isAppUrl(contentsUrl)) return;
    const required = kind === 'settings' ? SETTINGS_URL : UNAVAILABLE_URL;
    if (kind !== 'app' && frameUrl === required && contentsUrl === required) return;
  }
  throw new Error('Origem da solicitação nativa não autorizada.');
}

function requireArgs(args, count) {
  if (args.length !== count) throw new Error('Argumentos nativos inválidos.');
}

function validateRole(role) {
  if (!ROLES.includes(role)) throw new Error('Função de impressora inválida.');
  return role;
}

function validatePrinterName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 256 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new Error('Nome de impressora inválido.');
  }
  return name;
}

function validateRoutes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Configuração de impressoras inválida.');
  const routes = {};
  for (const [role, name] of Object.entries(value)) {
    validateRole(role);
    routes[role] = validatePrinterName(name);
  }
  return routes;
}

/** Only the ESC/POS vocabulary emitted by the existing server encoder. */
function decodeEscPos(base64, role) {
  validateRole(role);
  if (typeof base64 !== 'string' || !base64 || base64.length > Math.ceil(MAX_PRINT_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
    throw new Error('Documento ESC/POS inválido ou acima de 256 KiB.');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > MAX_PRINT_BYTES || bytes.toString('base64') !== base64) {
    throw new Error('Documento ESC/POS inválido.');
  }
  let printable = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte === 0x1b) {
      const command = bytes[++i];
      if (command === 0x40) continue;
      const parameter = bytes[++i];
      if (command === 0x74 && parameter === 3) continue;
      if (command === 0x45 && (parameter === 0 || parameter === 1)) continue;
      if (command === 0x61 && parameter <= 2) continue;
      if (command === 0x64 && parameter <= 12) continue;
      // No current production document calls drawerPulse(). A raw bridge cannot prove
      // cash authorization, so all drawer commands stay disabled in this first client.
      throw new Error('Comando ESC/POS não permitido.');
    }
    if (byte === 0x1d) {
      const command = bytes[++i];
      const parameter = bytes[++i];
      if (command === 0x21 && (parameter === 0 || parameter === 0x11)) continue;
      if (command === 0x56 && parameter === 0x42 && bytes[++i] === 0) continue;
      throw new Error('Comando ESC/POS não permitido.');
    }
    if (byte === 0x0a || byte === 0x0d || byte === 0x09) continue;
    if (byte < 0x20 || byte === 0x7f) throw new Error('Controle ESC/POS não permitido.');
    printable++;
  }
  if (!printable) throw new Error('Documento sem conteúdo imprimível.');
  return bytes;
}

module.exports = { APP_ORIGIN, APP_URL, LOCAL_ORIGIN, SETTINGS_URL, UNAVAILABLE_URL, ROLES,
  MAX_PRINT_BYTES, isAppUrl, isExternalHttps, authorizeSender, requireArgs,
  validateRole, validatePrinterName, validateRoutes, decodeEscPos };
