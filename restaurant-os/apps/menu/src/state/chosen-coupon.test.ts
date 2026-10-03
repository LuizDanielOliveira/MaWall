import assert from 'node:assert/strict';
import test from 'node:test';
import { CHOSEN_COUPON_TTL_MS, EXPIRED_COUPON_NOTICE_MS, forgetExpiredChosenCoupon, readChosenCoupon, readExpiredChosenCoupon, writeChosenCoupon } from './chosen-coupon.ts';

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

/*
 * O CUPOM QUE SAIU POR PRAZO (onda R3, UX m10): passadas 6 h a escolha deixa de
 * voltar — e a sacola passa a DIZER isso uma vez, em vez de sumir calada.
 */
test('m10: escolha vencida apagada pelo App vira aviso de ate 24 h; escolha valida apagada nao vira', () => {
  const storage = tab();
  writeChosenCoupon('design', 'BEMVINDO10', storage, NOW);
  const later = NOW + CHOSEN_COUPON_TTL_MS + 60_000;
  // O App le (vazio: venceu) e grava "" na volta da aba.
  assert.equal(readChosenCoupon('design', storage, later), '');
  writeChosenCoupon('design', '', storage, later);
  assert.equal(storage.rows.has('shop:coupon-choice:v1:design'), false);
  assert.equal(readExpiredChosenCoupon('design', storage, later), 'BEMVINDO10');
  // 24 h depois do vencimento o aviso perdeu o sentido.
  assert.equal(readExpiredChosenCoupon('design', storage, NOW + CHOSEN_COUPON_TTL_MS + EXPIRED_COUPON_NOTICE_MS), '');
  // Dito uma vez: quem mostra apaga.
  forgetExpiredChosenCoupon('design', storage);
  assert.equal(readExpiredChosenCoupon('design', storage, later), '');
  assert.equal(storage.rows.size, 0);

  const fresh = tab();
  writeChosenCoupon('design', 'BEMVINDO10', fresh, NOW);
  writeChosenCoupon('design', '', fresh, NOW + 60_000);
  assert.equal(readExpiredChosenCoupon('design', fresh, NOW + 120_000), '', '"Remover" dentro do prazo nao e vencimento');
  assert.equal(fresh.rows.size, 0);
});

test('m10: uma escolha nova encerra o aviso antigo, e o aviso e da loja', () => {
  const storage = tab();
  writeChosenCoupon('design', 'BEMVINDO10', storage, NOW);
  const later = NOW + CHOSEN_COUPON_TTL_MS + 1;
  writeChosenCoupon('design', '', storage, later);
  assert.equal(readExpiredChosenCoupon('outra-loja', storage, later), '');
  writeChosenCoupon('design', 'FRETE0', storage, later + 1);
  assert.equal(readExpiredChosenCoupon('design', storage, later + 2), '');
  assert.equal(readChosenCoupon('design', storage, later + 2), 'FRETE0');
});

test('m10: aviso adulterado ou com armazenamento negado vira "sem aviso", nunca erro', () => {
  const storage = tab();
  storage.setItem('shop:coupon-expired:v1:design', '{"v":1,"code":"<b>x</b>","at":0}');
  assert.equal(readExpiredChosenCoupon('design', storage, NOW), '');
  storage.setItem('shop:coupon-expired:v1:design', 'nao e json');
  assert.equal(readExpiredChosenCoupon('design', storage, NOW), '');
  const denied = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(readExpiredChosenCoupon('design', denied, NOW), '');
  assert.doesNotThrow(() => forgetExpiredChosenCoupon('design', denied));
  assert.doesNotThrow(() => writeChosenCoupon('design', '', denied, NOW));
});
