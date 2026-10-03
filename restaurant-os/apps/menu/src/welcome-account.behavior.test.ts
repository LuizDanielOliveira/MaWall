import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { React, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

/*
 * R3, UX m6 e m30 (03/10/2026): o pop-up de boas-vindas nao promete a conta
 * que ja pediu, e as condicoes cabem numa frase de ate duas linhas sob o codigo.
 */
type Coupon = { code: string; eligibility?: string };
function popup(read: (slug: string, token: string, options?: { signal?: AbortSignal }) => Promise<{ coupons: Coupon[] }>, shell: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const module = loadComponent(fileURLToPath(new URL('./components/WelcomeCouponPopup.tsx', import.meta.url)), {
    '../api-catalog': { apiCatalog: { couponsForAccount: (slug: string, token: string, options?: { signal?: AbortSignal }) => { calls.push(`${slug}:${token}`); return read(slug, token, options); } } },
    '../state/shop-shell': { useShopShell: () => shell },
    './Sheet': { Sheet: ({ title, children }: { title: string; children: unknown }) => React.createElement('section', { 'data-sheet': title }, children) },
  });
  return { module, calls };
}

test('m6: visitante ve o pop-up sem consulta; conta com o 1o pedido feito ou limite batido nao ve', async () => {
  const lists: Record<string, Coupon[]> = {
    used: [{ code: 'BEMVINDO', eligibility: 'FIRST_ORDER_USED' }],
    limit: [{ code: 'BEMVINDO', eligibility: 'LIMIT_REACHED' }],
    fresh: [{ code: 'BEMVINDO', eligibility: 'ELIGIBLE' }],
    other: [{ code: 'OUTRO', eligibility: 'FIRST_ORDER_USED' }],
  };
  const { module, calls } = popup(async (_slug, token) => ({ coupons: lists[token] }));
  assert.equal(await module.welcomeCouponVerdict('loja', null, 'BEMVINDO'), 'show');
  assert.deepEqual(calls, [], 'visitante nao gasta consulta');
  assert.equal(await module.welcomeCouponVerdict('loja', 'used', 'BEMVINDO'), 'used');
  assert.equal(await module.welcomeCouponVerdict('loja', 'limit', 'BEMVINDO'), 'used');
  assert.equal(await module.welcomeCouponVerdict('loja', 'fresh', 'BEMVINDO'), 'show');
  // Sem prova de que nao vale (o codigo nao veio na lista), fica o de antes.
  assert.equal(await module.welcomeCouponVerdict('loja', 'other', 'BEMVINDO'), 'show');
});

test('m6: falha ou demora nao mostram o pop-up (melhor perder que prometer)', async () => {
  const failing = popup(async () => { throw new Error('rede'); });
  assert.equal(await failing.module.welcomeCouponVerdict('loja', 'tok', 'BEMVINDO'), 'unknown');
  const slow = popup((_slug, _token, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('abortado')));
  }));
  const started = Date.now();
  assert.equal(await slow.module.welcomeCouponVerdict('loja', 'tok', 'BEMVINDO', 30), 'unknown');
  assert.ok(Date.now() - started < 1_000, 'o teto aborta a leitura em vez de esperar a rede');
});

/*
 * O CUPOM SEM APERTO (pedido do dono, 03/10/2026): o codigo em linha propria e
 * as condicoes numa frase so, com a largura inteira do cupom. "Só no 1º pedido"
 * entra quando o titulo da loja (texto livre) nao diz isso; o gate de navegador
 * mede que a frase cabe em ate duas linhas a 360 e 390 px.
 */
test('m30: codigo na propria linha e condicoes numa frase so, com o 1o pedido so quando o titulo cala', async () => {
  const store = {
    name: 'Peixaria', locale: 'pt-BR', timezone: 'America/Sao_Paulo', currency: 'BRL',
    capabilities: { coupon: true },
    welcomeCoupon: { code: 'BEMVINDO', headline: '10% no 1º pedido', percentOff: 10, amountOffCents: null, minSubtotalCents: 4000, endsAt: '2026-10-31T23:00:00.000Z', firstOrderOnly: true },
  };
  const { module } = popup(async () => ({ coupons: [] }), { store, setCouponCode() {}, toast() {} });
  const screen = await mount(module.WelcomeCouponPopup, { dismiss() {} });
  try {
    const terms = screen.element.querySelectorAll('.shop-welcome__terms');
    assert.equal(terms.length, 1);
    assert.equal(terms[0].tagName, 'P');
    assert.equal(terms[0].querySelectorAll('br').length, 0, 'uma frase, sem quebra forcada');
    assert.match(terms[0].textContent ?? '', /^mínimo\sR\$\s?40,00 · até\s31\/10$/);
    // Cada condicao nao quebra por dentro (espacos sem quebra); so o " · "
    // entre elas tem espaco comum, o unico lugar onde a linha vira (revisao de
    // UX da R3, m5).
    assert.deepEqual((terms[0].textContent ?? '').split(' · '), ['mínimo\u00a0R$\u00a040,00', 'até\u00a031/10']);
    assert.doesNotMatch(terms[0].textContent ?? '', /1º pedido/i, 'o titulo ja diz o 1o pedido');
    // O codigo e filho direto do cupom, na propria linha (nao numa coluna).
    const code = screen.element.querySelector('.shop-welcome__ticket > .shop-welcome__code');
    assert.equal(code?.textContent, 'BEMVINDO');
  } finally { await screen.unmount(); }
  // Titulo livre que nao fala do 1o pedido: a condicao aparece na frase.
  const silent = popup(async () => ({ coupons: [] }), { store: { ...store, welcomeCoupon: { ...store.welcomeCoupon, headline: 'Presente da casa' } }, setCouponCode() {}, toast() {} });
  const told = await mount(silent.module.WelcomeCouponPopup, { dismiss() {} });
  try { assert.match(told.element.querySelector('.shop-welcome__terms')?.textContent ?? '', /^mínimo\sR\$\s?40,00 · 1º\spedido · até\s31\/10$/); }
  finally { await told.unmount(); }
  // Sem prazo, sem minimo e sem regra de 1o pedido: nada de paragrafo vazio.
  const bare = popup(async () => ({ coupons: [] }), { store: { ...store, welcomeCoupon: { ...store.welcomeCoupon, minSubtotalCents: 0, endsAt: null, firstOrderOnly: false } }, setCouponCode() {}, toast() {} });
  const plain = await mount(bare.module.WelcomeCouponPopup, { dismiss() {} });
  try { assert.equal(plain.element.querySelectorAll('.shop-welcome__terms').length, 0); }
  finally { await plain.unmount(); }
});
