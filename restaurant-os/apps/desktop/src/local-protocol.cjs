'use strict';

// `mawall-local://desktop/<file>`: a fixed list of packaged files plus the
// generated theme stylesheet. Nothing else is reachable through the scheme.

const fs = require('node:fs/promises');
const path = require('node:path');
const { themeCss } = require('./chrome.cjs');

const LOCAL_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HTML = 'text/html; charset=utf-8';
const SCRIPT = 'text/javascript; charset=utf-8';
const STYLE = 'text/css; charset=utf-8';
const FONT = 'font/woff2';

const LOCAL_FILES = new Map([
  ['/settings.html', ['settings.html', HTML]],
  ['/unavailable.html', ['unavailable.html', HTML]],
  ['/titlebar.html', ['titlebar.html', HTML]],
  ['/boot.html', ['boot.html', HTML]],
  ['/settings.js', ['settings.js', SCRIPT]],
  ['/unavailable.js', ['unavailable.js', SCRIPT]],
  ['/titlebar.js', ['titlebar.js', SCRIPT]],
  ['/local.css', ['local.css', STYLE]],
  ['/titlebar.css', ['titlebar.css', STYLE]],
  ['/boot.css', ['boot.css', STYLE]],
  ['/fonts/hanken-grotesk-latin-wght-normal.woff2', ['fonts/hanken-grotesk-latin-wght-normal.woff2', FONT]],
  ['/fonts/space-grotesk-latin-wght-normal.woff2', ['fonts/space-grotesk-latin-wght-normal.woff2', FONT]],
]);
const THEME_PATH = '/theme.css';

function localHeaders(type) {
  return { 'Content-Type': type, 'Content-Security-Policy': LOCAL_CSP,
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
}

function notFound() {
  return new Response('Not found', { status: 404 });
}

// `platform` só acrescenta o bloco do Mac ao theme.css; no Windows a folha é a mesma de sempre.
function createLocalProtocolHandler({ uiDirectory, getTheme, platform, readFile = fs.readFile }) {
  return async (request) => {
    let url;
    try { url = new URL(request.url); } catch { return notFound(); }
    const entry = LOCAL_FILES.get(url.pathname);
    if (request.method !== 'GET' || url.protocol !== 'mawall-local:' || url.hostname !== 'desktop' ||
        url.port || url.username || url.password || url.search || request.url.includes('?') ||
        (!entry && url.pathname !== THEME_PATH)) {
      return notFound();
    }
    if (url.pathname === THEME_PATH) return new Response(themeCss(getTheme(), platform), { headers: localHeaders(STYLE) });
    return new Response(await readFile(path.join(uiDirectory, entry[0])), { headers: localHeaders(entry[1]) });
  };
}

module.exports = { LOCAL_CSP, LOCAL_FILES, THEME_PATH, createLocalProtocolHandler };
