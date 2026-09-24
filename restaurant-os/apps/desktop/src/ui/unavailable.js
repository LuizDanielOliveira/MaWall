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
  catch { say('A conexão continua indisponível. Tente novamente após conferir a internet.', 'danger'); }
  finally {
    retrying = false;
    retryButton.disabled = false;
  }
}

retryButton.addEventListener('click', () => { void retry('Conectando ao servidor…'); });
// At most one attempt per "online" event from the browser; ignored while one is running.
window.addEventListener('online', () => { void retry('Conexão de rede voltou. Tentando abrir o MaWall…'); });
document.getElementById('devices').addEventListener('click', async () => {
  try { await window.mawallUnavailable.openSettings(); }
  catch { say('Não foi possível abrir a configuração de dispositivos.', 'danger'); }
});
