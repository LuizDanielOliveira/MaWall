'use strict';

// Window chrome of the main MaWall window: fixed palette, title bar layout, zoom
// steps, keyboard shortcuts and the printer summary shown in the title bar.
// Everything here is pure so it can be tested without Electron.

const { ROLES } = require('./security.cjs');

const CHROME_HEIGHT = 40;
const ZOOM_MIN = -3;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.5;
const TITLE_LIMIT = 80;

// Copied from the panel tokens (apps/web/src/design-system/v2/tokens.css). The
// panel only chooses dark or light; no color from the page reaches these values.
const PALETTES = Object.freeze({
  dark: Object.freeze({
    canvas: '#171719', canvasSoft: '#1d1d20', surface: '#2c2c31',
    text: '#f5f1eb', textSoft: 'rgba(245,241,235,.78)', textMuted: 'rgba(245,241,235,.66)',
    border: 'rgba(255,255,255,.1)', borderStrong: 'rgba(255,255,255,.16)',
    hover: 'rgba(255,255,255,.06)', press: 'rgba(255,255,255,.1)',
    brand: '#ff6b4a', onBrand: '#1c0d07', focus: '#ff6b4a',
    success: '#55d39a', attention: '#e9b750', danger: '#f36a67',
    categoryPrinters: '#8fb0ff', categoryDrawer: '#b4a0e0', categoryJournal: '#c97f9e',
  }),
  light: Object.freeze({
    canvas: '#f3efe7', canvasSoft: '#faf8f3', surface: '#ffffff',
    text: '#201c18', textSoft: 'rgba(32,28,24,.75)', textMuted: 'rgba(32,28,24,.62)',
    border: 'rgba(40,32,24,.12)', borderStrong: 'rgba(40,32,24,.2)',
    hover: 'rgba(40,32,24,.06)', press: 'rgba(40,32,24,.1)',
    brand: '#c63817', onBrand: '#ffffff', focus: '#c63817',
    success: '#247a55', attention: '#956006', danger: '#c4423e',
    categoryPrinters: '#3557c9', categoryDrawer: '#6f4dc4', categoryJournal: '#a6406b',
  }),
});

const FONT_FACES = [
  "@font-face { font-family: 'Hanken Grotesk Variable'; font-style: normal; font-display: swap; font-weight: 100 900;",
  "  src: url(/fonts/hanken-grotesk-latin-wght-normal.woff2) format('woff2-variations'), url(/fonts/hanken-grotesk-latin-wght-normal.woff2) format('woff2');",
  '  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }',
  "@font-face { font-family: 'Space Grotesk Variable'; font-style: normal; font-display: swap; font-weight: 300 700;",
  "  src: url(/fonts/space-grotesk-latin-wght-normal.woff2) format('woff2-variations'), url(/fonts/space-grotesk-latin-wght-normal.woff2) format('woff2');",
  '  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }',
].join('\n');

const STATIC_TOKENS = [
  "--ml-font-ui: 'Hanken Grotesk Variable', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;",
  "--ml-font-display: 'Space Grotesk Variable', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif;",
  '--ml-duration-fast: 140ms;',
  '--ml-duration-base: 220ms;',
  '--ml-ease: cubic-bezier(0.2, 0, 0, 1);',
  `--ml-chrome-height: ${CHROME_HEIGHT}px;`,
  '--ml-caption-reserve: 150px;',
].join(' ');

function paletteTokens(theme) {
  const p = PALETTES[theme];
  return [`color-scheme: ${theme};`,
    `--ml-canvas: ${p.canvas};`, `--ml-canvas-soft: ${p.canvasSoft};`, `--ml-surface: ${p.surface};`,
    `--ml-text: ${p.text};`, `--ml-text-soft: ${p.textSoft};`, `--ml-text-muted: ${p.textMuted};`,
    `--ml-border: ${p.border};`, `--ml-border-strong: ${p.borderStrong};`,
    `--ml-hover: ${p.hover};`, `--ml-press: ${p.press};`,
    `--ml-brand: ${p.brand};`, `--ml-on-brand: ${p.onBrand};`, `--ml-focus: ${p.focus};`,
    `--ml-success: ${p.success};`, `--ml-attention: ${p.attention};`, `--ml-danger: ${p.danger};`,
    `--ml-category-printers: ${p.categoryPrinters};`, `--ml-category-drawer: ${p.categoryDrawer};`,
    `--ml-category-journal: ${p.categoryJournal};`].join(' ');
}

function buildThemeCss(theme) {
  // The default block follows the current theme; the attribute blocks let the
  // title bar switch live without reloading. Both come from the fixed table.
  return `${FONT_FACES}\n:root { ${STATIC_TOKENS} ${paletteTokens(theme)} }\n` +
    `:root[data-theme="dark"] { ${paletteTokens('dark')} }\n` +
    `:root[data-theme="light"] { ${paletteTokens('light')} }\n`;
}

const THEME_CSS = Object.freeze({ dark: buildThemeCss('dark'), light: buildThemeCss('light') });

// macOS: os três botões do sistema (fechar, minimizar, zoom) ficam à ESQUERDA da barra, e não
// à direita como no Windows. trafficLightPosition é a margem do grupo: com botões de 14 px,
// 13 px acima e abaixo os centram na barra de 40 px. O grupo ocupa 14 + 54 px; a barra reserva
// 76 px, então a face do botão MaWall (8 px depois da reserva) fica a 16 px do botão verde.
const TRAFFIC_LIGHTS = Object.freeze({ x: 14, y: 13 });
const TRAFFIC_RESERVE = 76;
// Acrescentado ao theme.css só no Mac. O Windows recebe exatamente THEME_CSS, byte a byte.
// --ml-os avisa as páginas locais (texto "Mac" no lugar de "Windows"); .os-win/.os-mac
// trocam o nome do sistema no HTML estático sem piscar, antes de qualquer script rodar.
const MAC_CSS = '/* macOS: botões do sistema à esquerda, nada reservado à direita. */\n' +
  `:root { --ml-os: mac; --ml-caption-reserve: 0px; --ml-traffic-reserve: ${TRAFFIC_RESERVE}px; }\n` +
  ':root .os-win { display: none; }\n:root .os-mac[hidden] { display: inline; }\n';

/** Opções de moldura da janela: Windows desenha os botões à direita (overlay), o Mac à esquerda. */
function windowChrome(theme, platform) {
  if (platform === 'darwin') return { titleBarStyle: 'hiddenInset', trafficLightPosition: { ...TRAFFIC_LIGHTS } };
  return { titleBarStyle: 'hidden', titleBarOverlay: overlayFor(theme) };
}

function isTheme(value) {
  return value === 'dark' || value === 'light';
}

/** Only `#rrggbb` is accepted; anything else is ignored (null). */
function themeFromColor(color) {
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) return null;
  const channel = (offset) => {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  // 0.179 is where black and white text have the same contrast on the color.
  return luminance < 0.179 ? 'dark' : 'light';
}

function themeCss(theme, platform) {
  const css = THEME_CSS[isTheme(theme) ? theme : 'dark'];
  return platform === 'darwin' ? css + MAC_CSS : css;
}

function overlayFor(theme) {
  const palette = PALETTES[isTheme(theme) ? theme : 'dark'];
  return { color: palette.canvas, symbolColor: palette.text, height: CHROME_HEIGHT };
}

/** Title from the panel: plain text, no brand suffix, at most 80 characters. */
function cleanTitle(value) {
  if (typeof value !== 'string') return '';
  let title = value.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  title = title.replace(/\s+(?:—|–|\||-|·)\s+(?:MaWall|Restaurant OS)$/u, '').trim();
  if (title === 'MaWall' || title === 'Restaurant OS') return '';
  const characters = Array.from(title);
  return characters.length > TITLE_LIMIT ? `${characters.slice(0, TITLE_LIMIT - 1).join('').trimEnd()}…` : title;
}

function safeSize(value) {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** Bar on top (0–40), panel below it, opening screen over the panel area. */
function layout({ width, height, fullScreen }) {
  const w = safeSize(width);
  const h = safeSize(height);
  const top = fullScreen === true ? 0 : Math.min(CHROME_HEIGHT, h);
  const app = { x: 0, y: top, width: w, height: h - top };
  return { chrome: { x: 0, y: 0, width: w, height: top }, app, boot: { ...app } };
}

function clampZoom(level) {
  if (!Number.isFinite(level)) return 0;
  const stepped = Math.round(level / ZOOM_STEP) * ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, stepped));
}

function nextZoomLevel(current, direction) {
  if (direction === 'reset') return 0;
  const base = clampZoom(current);
  if (direction === 'in') return clampZoom(base + ZOOM_STEP);
  if (direction === 'out') return clampZoom(base - ZOOM_STEP);
  return base;
}

function zoomPercent(level) {
  return Math.round(100 * 1.2 ** (Number.isFinite(level) ? level : 0));
}

/** The MaWall menu opens under its button's face (x = 8) at the bar's bottom; at the top edge in full screen. */
const MENU_ANCHOR_X = 8;
function menuAnchor({ fullScreen, platform } = {}) {
  // No Mac o botão MaWall começa depois dos botões do sistema; em tela cheia a barra some e eles também.
  const inset = platform === 'darwin' && fullScreen !== true ? TRAFFIC_RESERVE : 0;
  return { x: MENU_ANCHOR_X + inset, y: fullScreen === true ? 0 : CHROME_HEIGHT };
}

/** Keyboard shortcuts handled without an application menu. */
function shortcutFor(input) {
  if (!input || input.type !== 'keyDown' || typeof input.key !== 'string') return null;
  const { key } = input;
  if (key === 'F5' || (input.control && key.toLowerCase() === 'r')) return 'reload';
  if (key === 'F11' && !input.control && !input.alt && !input.meta) return 'fullscreen';
  // Bare F10 is Windows' "go to the app menu"; Shift+F10 stays the panel's context-menu key.
  if (key === 'F10' && !input.shift && !input.control && !input.alt && !input.meta) return 'menu';
  if (input.control && !input.alt && !input.meta) {
    if (key === '=' || key === '+') return 'zoom-in';
    if (key === '-' || key === '_') return 'zoom-out';
    if (key === '0') return 'zoom-reset';
  }
  return null;
}

/**
 * Counts only: no printer names, receipt content or customer data. `pending` splits the
 * uncertain attempts by where the operator checks them: a function's receipts, the drawer,
 * or a test page.
 */
function printerSummary(routes, journal) {
  const configured = ROLES.filter((role) => typeof routes?.[role] === 'string' && routes[role].length > 0).length;
  const attempts = Array.isArray(journal) ? journal.filter((attempt) => attempt?.status === 'uncertain') : [];
  const pending = { kitchen: 0, bar: 0, cashier: 0, drawer: 0, test: 0 };
  for (const attempt of attempts) {
    if (attempt.kind === 'drawer') pending.drawer++;
    else if (attempt.kind === 'printer-test') pending.test++;
    else if (ROLES.includes(attempt.role)) pending[attempt.role]++;
  }
  return { configured, total: ROLES.length, uncertain: attempts.length, pending };
}

module.exports = { CHROME_HEIGHT, ZOOM_MIN, ZOOM_MAX, ZOOM_STEP, TITLE_LIMIT, PALETTES, THEME_CSS,
  TRAFFIC_LIGHTS, TRAFFIC_RESERVE, MAC_CSS, windowChrome,
  isTheme, themeFromColor, themeCss, overlayFor, cleanTitle, layout, clampZoom, nextZoomLevel,
  zoomPercent, shortcutFor, printerSummary, MENU_ANCHOR_X, menuAnchor };
