'use strict';

document.getElementById('retry').addEventListener('click', async () => {
  const button = document.getElementById('retry');
  button.disabled = true;
  document.getElementById('notice').textContent = 'Conectando ao servidor…';
  try { await window.mawallUnavailable.retry(); }
  catch { document.getElementById('notice').textContent = 'A conexão continua indisponível. Tente novamente após conferir a internet.'; }
  finally { button.disabled = false; }
});
document.getElementById('devices').addEventListener('click', async () => {
  try { await window.mawallUnavailable.openSettings(); }
  catch { document.getElementById('notice').textContent = 'Não foi possível abrir a configuração de dispositivos.'; }
});
