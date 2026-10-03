import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { act, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

/*
 * O TOAST SEGUE O FOCO DA PESSOA, NAO O DO SCRIPT (revisao de UX da R1, M1).
 *
 * Medido na revisao: "Sua conta foi excluida" e "Senha nova salva" sumiam
 * antes de pintar — o titulo da tela seguinte (`tabIndex={-1}`, focado por
 * codigo quando o pedaco preguicoso montava) contava como "a pessoa foi para
 * outro controle" e expirava o aviso.
 */
test('foco programatico num titulo tabIndex=-1 nao dispensa o toast; um controle de verdade dispensa', async () => {
  const { Toast } = loadComponent(fileURLToPath(new URL('./components/Toast.tsx', import.meta.url)));
  let expired = 0;
  const screen = await mount(Toast, { variant: 'ok', message: 'Sua conta foi excluída.', onExpire: () => { expired += 1; } });
  const heading = document.createElement('h1'); heading.tabIndex = -1; heading.textContent = 'Cardápio';
  const control = document.createElement('button'); control.textContent = 'Ver sacola';
  document.body.append(heading, control);
  try {
    await act(async () => { heading.focus(); });
    assert.equal(expired, 0, 'o titulo focado pela tela nova nao mata o aviso');
    assert.match(document.body.textContent!, /Sua conta foi excluída\./);
    await act(async () => { control.focus(); });
    assert.equal(expired, 1, 'tocar num controle de verdade dispensa o aviso');
  } finally { heading.remove(); control.remove(); await screen.unmount(); }
});
