import assert from 'node:assert/strict';
import test from 'node:test';
import { CHOSEN_COUPON_TTL_MS, readChosenCoupon, writeChosenCoupon } from './chosen-coupon.ts';

/** Um `sessionStorage` de mentira, com o que foi gravado a vista. */
function tab() {
  const rows = new Map<string, string>();
  return {
    rows,
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { rows.set(key, value); },
    removeItem: (key: string) => { rows.delete(key); },
  };
}

const NOW = Date.parse('2026-10-02T12:00:00.000Z');

test('o cupom escolhido volta depois de recarregar a aba (o boas-vindas do aparelho novo)', () => {
  const storage = tab();
  writeChosenCoupon('design', 'BEMVINDO10', storage, NOW);
  assert.equal(readChosenCoupon('design', storage, NOW + 60_000), 'BEMVINDO10');
});

test('guarda o codigo NORMALIZADO e so ele (nada de pessoa, pedido ou pagamento)', () => {
  const storage = tab();
  writeChosenCoupon('design', ' bem vindo10 ', storage, NOW);
  assert.equal(readChosenCoupon('design', storage, NOW), 'BEMVINDO10');
  const [[key, raw]] = [...storage.rows];
  assert.equal(key, 'shop:coupon-choice:v1:design');
  assert.deepEqual(JSON.parse(raw), { v: 1, code: 'BEMVINDO10', at: NOW });
});

test('"Remover", pedido concluido e parede da mesa (codigo vazio) apagam a escolha', () => {
  const storage = tab();
  writeChosenCoupon('design', 'BEMVINDO10', storage, NOW);
  writeChosenCoupon('design', '', storage, NOW + 1);
  assert.equal(storage.rows.size, 0);
  assert.equal(readChosenCoupon('design', storage, NOW + 2), '');
});

test('a escolha e da loja: outra loja na mesma aba nao herda o cupom', () => {
  const storage = tab();
  writeChosenCoupon('design', 'BEMVINDO10', storage, NOW);
  assert.equal(readChosenCoupon('outra-loja', storage, NOW), '');
});

test('escolha velha (aba esquecida) ou muito no futuro (relogio adulterado) nao volta', () => {
  const storage = tab();
  writeChosenCoupon('design', 'BEMVINDO10', storage, NOW);
  assert.equal(readChosenCoupon('design', storage, NOW + CHOSEN_COUPON_TTL_MS), '');
  assert.equal(readChosenCoupon('design', storage, NOW - 11 * 60 * 1000), '');
});

test('o relogio do aparelho voltando uns minutos (NTP) nao apaga a escolha', () => {
  const storage = tab();
  writeChosenCoupon('design', 'BEMVINDO10', storage, NOW);
  assert.equal(readChosenCoupon('design', storage, NOW - 2 * 60 * 1000), 'BEMVINDO10');
});

test('linha adulterada ou de outra versao vira "sem cupom", nunca erro', () => {
  const storage = tab();
  const key = 'shop:coupon-choice:v1:design';
  for (const raw of [
    'nao-e-json',
    JSON.stringify({ v: 2, code: 'BEMVINDO10', at: NOW }),
    JSON.stringify({ v: 1, code: 'bemvindo10', at: NOW }),
    JSON.stringify({ v: 1, code: 'A'.repeat(40), at: NOW }),
    JSON.stringify({ v: 1, code: 42, at: NOW }),
    JSON.stringify({ v: 1, code: 'BEMVINDO10', at: 'ontem' }),
    'x'.repeat(300),
  ]) {
    storage.rows.set(key, raw);
    assert.equal(readChosenCoupon('design', storage, NOW), '', raw.slice(0, 40));
  }
});

test('armazenamento negado (modo privado, cota) nunca derruba a loja', () => {
  const denied = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('SecurityError'); },
  };
  assert.doesNotThrow(() => writeChosenCoupon('design', 'BEMVINDO10', denied, NOW));
  assert.doesNotThrow(() => writeChosenCoupon('design', '', denied, NOW));
  assert.equal(readChosenCoupon('design', denied, NOW), '');
  assert.equal(readChosenCoupon('design', null, NOW), '');
});
