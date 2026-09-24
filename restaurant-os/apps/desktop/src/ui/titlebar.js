'use strict';

const bridge = window.mawallChrome;
const root = document.documentElement;
const bar = document.getElementById('bar');
const title = document.getElementById('title');
const connection = document.getElementById('connection');
const connectionLabel = document.getElementById('connection-label');
const printers = document.getElementById('printers');
const printersLabel = document.getElementById('printers-label');
const zoom = document.getElementById('zoom');
const zoomLabel = document.getElementById('zoom-label');
const menu = document.getElementById('menu');
const live = document.getElementById('live');
const NETWORK_HINT = 'O Windows informa conexão de rede. O estado do servidor aparece no próprio painel.';

let current = null;
let pushed = false;
let busy = false;
let announced = '';

function count(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function connectionView(state) {
  if (state.connection === 'unavailable' || !navigator.onLine) {
    return { text: 'Sem conexão', tone: 'danger', actionable: state.connection === 'unavailable' };
  }
  if (state.connection === 'loading') return { text: 'Conectando…', tone: 'attention', actionable: false };
  return { text: 'Online', tone: 'success', actionable: false };
}

function printersView(summary) {
  const uncertain = count(summary?.uncertain);
  const configured = count(summary?.configured);
  const total = count(summary?.total) || 3;
  if (uncertain === 1) return { text: '1 impressão incerta', tone: 'attention' };
  if (uncertain > 1) return { text: `${uncertain} impressões incertas`, tone: 'attention' };
  if (configured === 0) return { text: 'Configurar impressoras', tone: 'neutral' };
  return { text: `Impressoras ${Math.min(configured, total)}/${total}`, tone: 'neutral' };
}

function render(state) {
  if (!state || typeof state !== 'object') return;
  current = state;
  if (state.theme === 'dark' || state.theme === 'light') root.dataset.theme = state.theme;
  bar.dataset.focused = state.focused === false ? 'false' : 'true';
  title.textContent = typeof state.title === 'string' ? state.title : '';
  title.title = title.textContent;

  const network = connectionView(state);
  connectionLabel.textContent = network.text;
  connection.dataset.tone = network.tone;
  connection.setAttribute('aria-disabled', network.actionable && !busy ? 'false' : 'true');
  connection.title = network.actionable ? `${NETWORK_HINT} Clique para tentar abrir o MaWall de novo.` : NETWORK_HINT;
  if (network.text !== announced) {
    announced = network.text;
    live.textContent = `Conexão: ${network.text}`;
  }

  const printer = printersView(state.printers);
  printersLabel.textContent = printer.text;
  printers.dataset.tone = printer.tone;

  const percent = Number.isSafeInteger(state.zoomPercent) ? state.zoomPercent : 100;
  zoom.hidden = percent === 100;
  zoomLabel.textContent = `${percent}%`;
  zoom.setAttribute('aria-label', `Zoom em ${percent}%. Voltar ao tamanho original`);
}

async function act(name, anchor) {
  try { await (anchor ? bridge.action(name, anchor) : bridge.action(name)); }
  catch { /* The main process refused or the window is closing; nothing to repeat. */ }
}

connection.addEventListener('click', async () => {
  if (busy || connection.getAttribute('aria-disabled') === 'true') return;
  busy = true;
  connection.setAttribute('aria-disabled', 'true');
  try { await act('retry'); }
  finally {
    busy = false;
    if (current) render(current);
  }
});
printers.addEventListener('click', () => { void act('devices'); });
zoom.addEventListener('click', () => { void act('zoom-reset'); });
menu.addEventListener('click', () => {
  const rect = menu.getBoundingClientRect();
  const x = Math.min(Math.max(0, Math.round(rect.left)), window.innerWidth);
  const y = Math.min(Math.max(0, Math.round(rect.bottom)), window.innerHeight);
  void act('menu', { x, y });
});

// The bar never zooms: the main process locks it and Ctrl+wheel is ignored here too.
window.addEventListener('wheel', (event) => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });
window.addEventListener('online', () => { if (current) render(current); });
window.addEventListener('offline', () => { if (current) render(current); });

bridge.onState((state) => { pushed = true; render(state); });
bridge.getState().then((state) => { if (!pushed) render(state); }).catch(() => {});
