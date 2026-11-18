import assert from 'node:assert/strict';
import test from 'node:test';
import { homeStreetLine } from './home-view.ts';
import { shortCategoryName } from './menu-view.ts';

/* Fidelidade ao prototipo v6 (18/11/2026): nomes curtos na barra e nas bolinhas,
   e so a rua com o numero no cartao de receber do Inicio. */

test('o nome curto da categoria tira "pizza(s)" sem partir as outras palavras', () => {
  assert.equal(shortCategoryName('Promoções de Pizzas'), 'Promoções');
  assert.equal(shortCategoryName('Pizzas Salgadas'), 'Salgadas');
  assert.equal(shortCategoryName('Pizzas Doces'), 'Doces');
  assert.equal(shortCategoryName('Bebidas'), 'Bebidas');
  assert.equal(shortCategoryName('Pizzas'), 'Pizzas', 'sem sobra, fica o nome original');
  assert.equal(shortCategoryName('Meia Portuguesa meia Calabresa'), 'Meia Portuguesa meia Calabresa');
  assert.equal(shortCategoryName('Pizzaria da casa'), 'Pizzaria da casa', '"pizzaria" nao e "pizza"');
});

test('o cartao de receber mostra rua e numero; sem numero, o endereco inteiro', () => {
  assert.equal(homeStreetLine('Rua Henrique Carrara Amaral Rogick, 751, Sorocaba - SP, 18070-230, Brasil'), 'Rua Henrique Carrara Amaral Rogick, 751');
  assert.equal(homeStreetLine('Av. Brasil, 12A, Centro, Itu'), 'Av. Brasil, 12A');
  assert.equal(homeStreetLine('Praça da Matriz, Centro, Itu'), 'Praça da Matriz, Centro, Itu');
  assert.equal(homeStreetLine(null), null);
});
