'use strict';

const retryButton = document.getElementById('retry');
const notice = document.getElementById('notice');
const network = document.getElementById('network');
let retrying = false;
let crashed = false;
// O processo principal marca o Mac no theme.css (--ml-os: mac), carregado antes deste script.
// Sem a marca, o texto é o do Windows de sempre.
const SYSTEM = (() => {
  try { return window.getComputedStyle?.(document.documentElement).getPropertyValue('--ml-os').trim() === 'mac' ? 'Mac' : 'Windows'; }
  catch { return 'Windows'; }
})();

// The title bar no longer speaks about the connection: this page says what Windows reports.
// Not a live region, so #notice stays the only announcer.
function showNetwork() {
  if (crashed) {
    network.hidden = true;
    return;
  }
  network.hidden = false;
  if (navigator.onLine) {
    network.textContent = `O ${SYSTEM} informa rede, mas o painel não abriu.`;
    network.dataset.tone = 'attention';
  } else {
    network.textContent = `O ${SYSTEM} informa que este computador está sem rede.`;
    network.dataset.tone = 'danger';
  }
}

function say(text, tone) {
  notice.textContent = text;
  if (tone) notice.dataset.tone = tone;
  else delete notice.dataset.tone;
}

// One attempt at a time. A successful attempt replaces this page with the panel.
async function retry(message) {
  if (retrying) return;
  retrying = true;
  retryButton.disabled = true;
  say(message, 'attention');
  try { await window.mawallUnavailable.retry(); }
  catch { say('A tentativa não abriu o painel. Confira a internet e tente novamente.', 'danger'); }
  finally {
    retrying = false;
    retryButton.disabled = false;
  }
}

function time(ms) {
  return new Date(ms).toLocaleTimeString('pt-BR');
}

// After a failed attempt this page is loaded again; the main process kept only when and how often.
function showFacts(facts) {
  if (retrying || !facts || typeof facts !== 'object') return;
  if (facts.reason === 'crashed' && Number.isFinite(facts.crashedAt)) {
    // Not a network problem: say what stopped, here and in the taskbar title.
    crashed = true;
    document.getElementById('headline').textContent = 'O painel do MaWall parou';
    document.getElementById('intro').textContent =
      'Não é um problema de internet: o processo do painel parou neste computador. Use Tentar novamente para reabrir.';
    document.title = 'O painel parou — MaWall';
    showNetwork();
    say(`O painel parou neste computador às ${time(facts.crashedAt)}. Use Tentar novamente para reabrir e confira no painel o que estava em andamento.`, 'danger');
    return;
  }
  const count = Number.isSafeInteger(facts.failedAttempts) ? facts.failedAttempts : 0;
  if (count < 1 || !Number.isFinite(facts.lastFailedAt)) return;
  say(count === 1 ? `A tentativa das ${time(facts.lastFailedAt)} não abriu o painel.`
    : `A tentativa das ${time(facts.lastFailedAt)} não abriu o painel. Foram ${count} tentativas sem sucesso.`, 'attention');
}

retryButton.addEventListener('click', () => { void retry('Conectando ao servidor…'); });
// At most one attempt per "online" event from the browser; ignored while one is running.
window.addEventListener('online', () => { void retry('Conexão de rede voltou. Tentando abrir o MaWall…'); });
document.getElementById('devices').addEventListener('click', async () => {
  try { await window.mawallUnavailable.openSettings(); }
  catch { say('Não foi possível abrir a configuração de dispositivos.', 'danger'); }
});
window.addEventListener('online', showNetwork);
window.addEventListener('offline', showNetwork);
showNetwork();
window.mawallUnavailable.status().then(showFacts).catch(() => {});
