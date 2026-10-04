'use strict';

const { APP_ORIGIN, isAppUrl } = require('./security.cjs');
const ALLOWED_PERMISSIONS = new Set(['geolocation', 'geolocation-approximate', 'notifications']);
const APP_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock']);

function installPermissions(ses, { getMainWindow, prompt }) {
  const decisions = new Map();
  const pending = new Map();
  const trusted = (contents, details) => {
    const win = getMainWindow();
    return Boolean(win && !win.isDestroyed() && contents === win.webContents &&
      details?.isMainFrame === true && isAppUrl(details.requestingUrl) &&
      isAppUrl(contents.getURL()) && isAppUrl(contents.mainFrame.url));
  };
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    (ALLOWED_PERMISSIONS.has(permission) || APP_PERMISSIONS.has(permission)) && requestingOrigin === APP_ORIGIN &&
    trusted(contents, details) && (APP_PERMISSIONS.has(permission) || decisions.get(permission) === true));
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!trusted(contents, details)) { callback(false); return; }
    if (APP_PERMISSIONS.has(permission)) { callback(true); return; }
    if (!ALLOWED_PERMISSIONS.has(permission)) { callback(false); return; }
    if (decisions.has(permission)) { callback(decisions.get(permission)); return; }
    const frame = contents.mainFrame;
    if (!pending.has(permission)) {
      pending.set(permission, Promise.resolve().then(() => prompt(permission)).then((allowed) => {
        decisions.set(permission, allowed === true);
        return allowed === true;
      }).catch(() => false).finally(() => pending.delete(permission)));
    }
    pending.get(permission).then((allowed) => callback(allowed && trusted(contents, details) && contents.mainFrame === frame));
  });
  ses.setDevicePermissionHandler(() => false);
}

module.exports = { installPermissions };
