import assert from 'node:assert/strict';
import test from 'node:test';
import { bindName, productNameParts } from './product-name.ts';

const NB = '\u00a0';

test('o detalhe depois de " - " vira linha propria, e o que importa nao se parte', () => {
  assert.deepEqual(
    productNameParts('Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores'),
    {
      main: `Pizza Tradicional Grande (8${NB}pedaços)`,
      detail: `1${NB}ou 2${NB}sabores`,
    },
  );
});

test('nome sem detalhe fica inteiro, so com as juncoes', () => {
  assert.deepEqual(productNameParts('Coca-Cola Zero lata 350 ml'), {
    main: `Coca-Cola Zero lata 350${NB}ml`,
    detail: null,
  });
  assert.deepEqual(productNameParts('X-Burguer'), {
    main: 'X-Burguer',
    detail: null,
  });
});

test('hifen colado (X-Egg) e travessao no inicio nao viram detalhe', () => {
  assert.equal(productNameParts('X-Egg').detail, null);
  assert.equal(productNameParts(' - Promo').detail, null);
});

test('espacos repetidos e detalhe vazio nao deixam lixo', () => {
  assert.deepEqual(productNameParts('  Pizza   Doce  -  '), {
    main: 'Pizza Doce',
    detail: null,
  });
});

test('parentese curto fica inteiro; o longo quebra entre palavras', () => {
  assert.equal(bindName('Pizza (8 pedaços)'), `Pizza (8${NB}pedaços)`);
  assert.equal(
    bindName('Calabresa com cebola (promoção de terça)'),
    'Calabresa com cebola (promoção de terça)',
  );
});
