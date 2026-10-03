import assert from 'node:assert/strict';
import test from 'node:test';
import { dismissToast, readToasts, showToast } from './toasts.ts';

/**
 * A FILA DE AVISOS NAO REPETE O MESMO CARTAO (m21, 02/10/2026): igual ao que
 * esta na tela ou ao ultimo da fila e ignorado; o resto continua na ordem.
 */
test('o mesmo aviso nao entra duas vezes seguidas, e avisos diferentes continuam na ordem', () => {
  for (const toast of readToasts()) dismissToast(toast.id);
  showToast('ok', 'Endereço salvo.');
  showToast('ok', 'Endereço salvo.');
  assert.equal(readToasts().length, 1, 'repetido na cabeca');
  showToast('bad', 'Não foi possível salvar.');
  showToast('bad', 'Não foi possível salvar.');
  assert.equal(readToasts().length, 2, 'repetido na cauda');
  // Mesma frase com outra voz (ok x bad) nao e o mesmo aviso.
  showToast('ok', 'Não foi possível salvar.');
  assert.deepEqual(readToasts().map((toast) => [toast.kind, toast.message]), [
    ['ok', 'Endereço salvo.'],
    ['bad', 'Não foi possível salvar.'],
    ['ok', 'Não foi possível salvar.'],
  ]);
  // Depois de sair da tela, o mesmo aviso pode voltar.
  for (const toast of readToasts()) dismissToast(toast.id);
  showToast('ok', 'Endereço salvo.');
  assert.equal(readToasts().length, 1);
  for (const toast of readToasts()) dismissToast(toast.id);
});
