import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRIVACY_NOTICE_VERSION,
  controllerIdentity,
  privacyNoticeLines,
} from './privacy-notice.ts';
import type { Store } from './api.ts';

/**
 * O QUE ESTES TESTES PROTEGEM (achado LGPD-05, 02/09/2026).
 *
 * O aviso de privacidade desta loja nao pode voltar a ser uma frase solta: ele
 * precisa DIZER quem e o controlador, para que os dados servem, por quanto
 * tempo ficam e por onde a pessoa reclama — e precisa ter VERSAO, porque e ela
 * que fica gravada no ticket e prova QUAL texto esteve na tela.
 *
 * O controlador vem do perfil publico da filial, e nao de uma constante: o
 * responsavel pelo dado e o restaurante que recebe o pedido, e um aviso que
 * diz "a loja" nao identifica ninguem.
 */

const LOJA: Store = {
  name: 'Cantina do Bairro',
  addressLabel: 'Rua das Flores, 120 - Centro',
  contactPhone: '(11) 4002-8922',
} as unknown as Store;

test('a versao do aviso e uma data, no formato que o servidor aceita', () => {
  // O servidor recusa qualquer outro formato (`CreatePublicOrderDto`). Um
  // texto livre aqui viraria 400 no envio, depois do formulario inteiro.
  assert.match(PRIVACY_NOTICE_VERSION, /^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/);
});

test('o controlador e o restaurante, com nome e endereco do perfil publico', () => {
  const controller = controllerIdentity(LOJA);
  assert.deepEqual(controller, {
    name: 'Cantina do Bairro',
    address: 'Rua das Flores, 120 - Centro',
    contactPhone: '(11) 4002-8922',
  });
});

test('perfil ainda carregando nao vira controlador inventado', () => {
  // `null` e melhor do que um nome generico: um aviso que identifica o
  // controlador como "a loja" nao identifica ninguem.
  assert.equal(controllerIdentity(null), null);
  assert.equal(controllerIdentity({ name: '   ' } as unknown as Store), null);
});

test('endereco e telefone ausentes nao viram string vazia no aviso', () => {
  const controller = controllerIdentity({
    name: 'Cantina do Bairro',
    addressLabel: null,
    contactPhone: null,
  } as unknown as Store);
  assert.deepEqual(controller, {
    name: 'Cantina do Bairro',
    address: null,
    contactPhone: null,
  });
});

test('o aviso responde as quatro perguntas e termina na versao', () => {
  const controller = controllerIdentity(LOJA);
  assert.ok(controller);
  const linhas = privacyNoticeLines(controller);

  // Quem trata: o nome E o endereco do restaurante, ditos por extenso.
  assert.match(linhas[0], /Cantina do Bairro/);
  assert.match(linhas[0], /Rua das Flores, 120 - Centro/);
  // Para que, e o limite: sem venda e sem propaganda.
  assert.match(linhas[1], /entregar este pedido/);
  // Por quanto tempo.
  assert.match(linhas[2], /prazo/);
  // Por onde reclamar: o telefone publicado pela propria filial.
  assert.match(linhas[3], /\(11\) 4002-8922/);
  // A versao fecha a lista — e e a MESMA que viaja no corpo do pedido.
  assert.equal(linhas.at(-1), `Versão deste aviso: ${PRIVACY_NOTICE_VERSION}.`);
});

test('sem telefone publicado, o canal do titular ainda existe na frase', () => {
  const controller = controllerIdentity({
    name: 'Cantina do Bairro',
    addressLabel: null,
    contactPhone: null,
  } as unknown as Store);
  assert.ok(controller);
  const linhas = privacyNoticeLines(controller);
  // Nunca uma linha vazia nem um "undefined" no meio do aviso: a frase troca
  // o numero pelo caminho generico, e continua dizendo o que fazer.
  assert.match(linhas[3], /canal de atendimento/);
  for (const linha of linhas) {
    assert.ok(linha.trim().length > 0);
    assert.doesNotMatch(linha, /undefined|null/);
  }
});
