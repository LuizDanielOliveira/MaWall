import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldRefreshMenu } from './menu-refresh.ts';

/**
 * O que estes testes protegem: os GATILHOS da revalidacao do cardapio.
 *
 * A reconciliacao (o que fazer quando o cardapio novo chega) ja tem teste em
 * `cart.test.ts`. O que nao tinha era a decisao de QUANDO buscar — e o modo de
 * quebrar e silencioso nos dois sentidos: revalidar demais transforma cada
 * volta a aba em duas idas a rede; revalidar de menos deixa o cliente montar a
 * sacola sobre um cardapio de uma hora atras e so descobrir no envio.
 */

test('voltar o foco a janela revalida — com a pagina visivel e nada em voo', () => {
  assert.equal(
    shouldRefreshMenu({
      trigger: 'focus',
      step: 'menu',
      visibility: 'visible',
      inFlight: false,
    }),
    true,
  );
  // O evento de foco pode chegar com a aba ainda oculta (alt-tab entre
  // janelas sobrepostas): sem a pagina visivel nao ha o que atualizar.
  assert.equal(
    shouldRefreshMenu({
      trigger: 'focus',
      step: 'menu',
      visibility: 'hidden',
      inFlight: false,
    }),
    false,
  );
  // Foco e visibilidade disparam juntos; a trava de voo evita a ida dupla.
  assert.equal(
    shouldRefreshMenu({
      trigger: 'focus',
      step: 'menu',
      visibility: 'visible',
      inFlight: true,
    }),
    false,
  );
});

test('a aba voltar a ficar visivel revalida; ficar oculta nao', () => {
  assert.equal(
    shouldRefreshMenu({
      trigger: 'visibility',
      step: 'checkout',
      visibility: 'visible',
      inFlight: false,
    }),
    true,
  );
  assert.equal(
    shouldRefreshMenu({
      trigger: 'visibility',
      step: 'checkout',
      visibility: 'hidden',
      inFlight: false,
    }),
    false,
  );
});

test('o pre-checkout revalida SEMPRE — inclusive com leitura de fundo em voo', () => {
  // E o ultimo instante antes de o cliente digitar nome e telefone: uma
  // leitura disparada por foco nao pode engolir a que decide se a sacola
  // ainda vale.
  assert.equal(
    shouldRefreshMenu({
      trigger: 'checkout',
      step: 'menu',
      visibility: 'visible',
      inFlight: true,
    }),
    true,
  );
});

test('no acompanhamento nenhum gatilho revalida', () => {
  // A sacola ja virou pedido: o cardapio novo nao muda nada do que a tela de
  // acompanhamento mostra.
  for (const trigger of ['focus', 'visibility', 'checkout'] as const) {
    assert.equal(
      shouldRefreshMenu({
        trigger,
        step: 'done',
        visibility: 'visible',
        inFlight: false,
      }),
      false,
      trigger,
    );
  }
});
