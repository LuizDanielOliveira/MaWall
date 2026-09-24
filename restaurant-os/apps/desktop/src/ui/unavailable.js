'use strict';

const retryButton = document.getElementById('retry');
const notice = document.getElementById('notice');
let retrying = false;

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
window.mawallUnavailable.status().then(showFacts).catch(() => {});
