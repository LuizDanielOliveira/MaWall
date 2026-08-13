import assert from 'node:assert/strict';
import test from 'node:test';
import { copyText } from './copy-text.ts';

test('clipboard moderno confirma sucesso sem executar fallback', async () => {
  let fallback = 0;
  assert.equal(
    await copyText('pedido', {
      clipboard: { writeText: async () => undefined },
      fallback: () => (++fallback, true),
    }),
    true,
  );
  assert.equal(fallback, 0);
});

test('permissao negada tenta fallback e falha nunca fica silenciosa', async () => {
  assert.equal(
    await copyText('pedido', {
      clipboard: { writeText: async () => { throw new Error('denied'); } },
      fallback: () => true,
    }),
    true,
  );
  assert.equal(await copyText('pedido', { fallback: () => false }), false);
});
