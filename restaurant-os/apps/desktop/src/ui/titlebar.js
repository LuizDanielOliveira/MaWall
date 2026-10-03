'use strict';

// The bar shows only what nothing else on screen shows. Connection lives in the panel's
// own signals, on the opening screen and on the unavailable page; the page title is the
// panel's H1 (the window title keeps it for the taskbar). What stays here: the MaWall
// menu, the printers (the desktop app's own feature) and local exceptions.
const bridge = window.mawallChrome;
const root = document.documentElement;
const bar = document.getElementById('bar');
const menu = document.getElementById('menu');
const menuFace = menu.querySelector ? menu.querySelector('.face') : null;
const printers = document.getElementById('printers');
const printersLabel = document.getElementById('printers-label');
const zoom = document.getElementById('zoom');
const zoomLabel = document.getElementById('zoom-label');
const zoomPlus = document.getElementById('zoom-plus');
const live = document.getElementById('live');
const STATIONS = { kitchen: 'Cozinha', bar: 'Bar', cashier: 'Caixa' };
const GROUPS = ['kitchen', 'bar', 'cashier', 'drawer', 'test'];
const NONE_LEFT = 'Nenhuma impressão a conferir.';
// O processo principal marca o Mac no theme.css (--ml-os: mac), carregado antes deste script.
// Sem a marca, o texto é o do Windows de sempre.
const SYSTEM = (() => {
  try { return window.getComputedStyle?.(root).getPropertyValue('--ml-os').trim() === 'mac' ? 'Mac' : 'Windows'; }
  catch { return 'Windows'; }
})();

let announced = '';

function count(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** Where to check and what: one station's receipts, the drawer, a test page, or a mix. */
function uncertainView(summary) {
  const n = count(summary?.uncertain);
  const pending = summary?.pending ?? {};
  const groups = GROUPS.filter((group) => count(pending[group]) > 0);
  let text;
  let hint;
  if (groups.length === 1 && count(pending[groups[0]]) === n) {
    const group = groups[0];
    if (group === 'drawer') {
      text = n === 1 ? 'Gaveta: conferir abertura' : `Gaveta: conferir ${n} aberturas`;
      hint = 'A gaveta pode ter aberto ou não. Até a conferência em Dispositivos, o MaWall não envia outra abertura.';
    } else if (group === 'test') {
      text = n === 1 ? 'Teste: conferir impressão' : `Teste: conferir ${n} impressões`;
      hint = 'A folha de teste pode não ter saído. Confira em Dispositivos; isso não bloqueia outras impressões.';
    } else {
      text = n === 1 ? `${STATIONS[group]}: conferir impressão` : `${STATIONS[group]}: conferir ${n} impressões`;
      hint = `A entrega à fila do ${SYSTEM} não confirmou o papel. Até a conferência em Dispositivos, essa impressora não recebe novas impressões do painel.`;
    }
  } else {
    text = count(pending.drawer) > 0 ? `Conferir ${n} envios` : (n === 1 ? 'Conferir 1 impressão' : `Conferir ${n} impressões`);
    hint = 'Há envios que podem não ter saído. Confira cada um em Dispositivos.';
  }
  return { kind: 'uncertain', text, hint, label: `${text}. Abrir Dispositivos para conferir.` };
}

function printersView(summary) {
  if (count(summary?.uncertain) > 0) return uncertainView(summary);
  const configured = Math.min(count(summary?.configured), count(summary?.total) || 3);
  if (configured === 0) {
    return { kind: 'setup', text: 'Configurar impressoras', label: 'Configurar impressoras em Dispositivos',
      hint: 'Nenhuma função tem impressora neste computador. Clique para abrir Dispositivos.' };
  }
  return { kind: 'icon', text: '', label: `Dispositivos: ${configured} de 3 funções com impressora`,
    hint: `Dispositivos: impressoras e gaveta. ${configured} de 3 funções com impressora. A entrega à fila do ${SYSTEM} não confirma o papel.` };
}

function announce(text) {
  if (text === announced) return;
  announced = text;
  live.textContent = text;
}

/** A control that appears or changes kind fades in once; removal is instant. */
function reveal(control, kind) {
  const changed = control.hidden || control.dataset.kind !== kind;
  control.hidden = false;
  control.dataset.kind = kind;
  if (!changed || !control.classList) return;
  control.classList.remove('appearing');
  void control.offsetWidth;
  control.classList.add('appearing');
}

function switchTheme(theme) {
  if (root.dataset.theme === theme) return;
  root.dataset.switching = '';
  root.dataset.theme = theme;
  const done = () => { delete root.dataset.switching; };
  if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => window.requestAnimationFrame(done));
  else done();
}

function render(state) {
  if (!state || typeof state !== 'object') return;
  if (state.theme === 'dark' || state.theme === 'light') switchTheme(state.theme);
  bar.dataset.focused = state.focused === false ? 'false' : 'true';

  const view = printersView(state.printers);
  reveal(printers, view.kind);
  printersLabel.textContent = view.text;
  printers.title = view.hint;
  printers.setAttribute('aria-label', view.label);
  // The live region speaks only for prints to check, and once when none is left.
  if (view.kind === 'uncertain') announce(`Atenção: ${view.text}. Confira em Dispositivos.`);
  else if (announced) announce(NONE_LEFT);

  const percent = Number.isSafeInteger(state.zoomPercent) ? state.zoomPercent : 100;
  if (percent === 100) zoom.hidden = true;
  else reveal(zoom, 'mode');
  zoomLabel.textContent = `${percent}%`;
  zoomPlus.setAttribute('visibility', percent > 100 ? 'visible' : 'hidden');
  zoom.setAttribute('aria-label', `Zoom da tela em ${percent}%. Voltar para 100%`);
  zoom.title = `Zoom da tela: ${percent}%. Clique para voltar a 100% (${SYSTEM === 'Mac' ? '⌘0' : 'Ctrl+0'}).`;
}

async function act(name, anchor) {
  try { await (anchor ? bridge.action(name, anchor) : bridge.action(name)); }
  catch { /* The main process refused or the window is closing; nothing to repeat. */ }
}

// The menu drops from the left edge of the button's face, flush with the bottom of the bar.
menu.addEventListener('click', () => {
  const rect = (menuFace ?? menu).getBoundingClientRect();
  const x = Math.min(Math.max(0, Math.round(rect.left)), window.innerWidth);
  void act('menu', { x, y: window.innerHeight });
});
printers.addEventListener('click', () => { void act('devices'); });
zoom.addEventListener('click', () => { void act('zoom-reset'); });

// The bar never zooms: the main process locks it and Ctrl+wheel is ignored here too.
window.addEventListener('wheel', (event) => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });

// No Mac o F10 é tecla de volume; o menu do aplicativo, na barra de menus, tem os mesmos itens.
if (SYSTEM === 'Mac') menu.title = 'Menu do MaWall';

let pushed = false;
bridge.onState((state) => { pushed = true; render(state); });
bridge.getState().then((state) => { if (!pushed) render(state); }).catch(() => {});
