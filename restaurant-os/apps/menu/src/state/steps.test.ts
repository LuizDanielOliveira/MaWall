import assert from 'node:assert/strict';
import test from 'node:test';
import { pathFor, routeFromPath, slugFromPath, type Step } from './steps.ts';

/**
 * O que estes testes protegem: o Voltar do celular volta um PASSO em vez de
 * sair do site, e um endereco colado abre o passo certo.
 *
 * O ponto que quebra em silencio e o casamento do slug: ele tem de parar no
 * primeiro `/`. Um regex ganancioso engoliria `fechar` para dentro do slug, a
 * loja resolveria um endereco que nao existe e o cliente veria "Este link nao
 * existe mais" ao tocar em Continuar.
 */

const PASSOS: Array<{ step: Step; path: string }> = [
  { step: 'menu', path: '/pedir/cantina-do-ze' },
  { step: 'checkout', path: '/pedir/cantina-do-ze/fechar' },
  { step: 'address', path: '/pedir/cantina-do-ze/endereco' },
  { step: 'done', path: '/pedir/cantina-do-ze/enviado' },
];

for (const caso of PASSOS) {
  test(`${caso.path} e o endereco do passo "${caso.step}", nos dois sentidos`, () => {
    assert.deepEqual(routeFromPath(caso.path), { step: caso.step });
    assert.equal(pathFor('cantina-do-ze', { step: caso.step }), caso.path);
  });
}

test('o slug para no primeiro segmento, e nao engole o passo', () => {
  assert.equal(slugFromPath('/pedir/cantina-do-ze/fechar'), 'cantina-do-ze');
  assert.equal(slugFromPath('/pedir/cantina-do-ze'), 'cantina-do-ze');
  assert.equal(slugFromPath('/pedir/cantina-do-ze/'), 'cantina-do-ze');
  assert.equal(slugFromPath('/'), null);
  assert.equal(slugFromPath('/pedir/'), null);
  assert.equal(slugFromPath('/outra-coisa/cantina'), null);
});

test('sufixo desconhecido abre o cardapio, e nao uma tela de erro', () => {
  // Link antigo compartilhado no WhatsApp tem de abrir a loja. Uma tela de
  // "rota nao encontrada" numa pagina sem menu e um beco sem saida.
  for (const path of [
    '/pedir/cantina-do-ze/qualquer',
    '/pedir/cantina-do-ze/fechar/extra',
    '/pedir/cantina-do-ze/p/curto',
  ]) {
    assert.deepEqual(routeFromPath(path), { step: 'menu' }, path);
  }
});

test('barra final nao cria um passo diferente', () => {
  assert.deepEqual(routeFromPath('/pedir/cantina-do-ze/fechar/'), {
    step: 'checkout',
  });
});

test('o acompanhamento por token ja e reconhecido, com a caixa preservada', () => {
  // A TELA e de outra frente; o roteamento e desta. Reconhecer o caminho hoje
  // e o que faz aquela frente ser uma mudanca de render, e nao um segundo
  // roteador ao lado deste.
  const token = 'aB3dEf7hJ9kMnPqRsTuVwXyZ0123456789';
  const route = routeFromPath(`/pedir/cantina-do-ze/p/${token}`);

  assert.equal(route.step, 'done');
  // O token e opaco e sensivel a caixa: baixar a caixa dele o invalidaria no
  // servidor, e o cliente veria o mesmo 404 uniforme de um pedido que nao
  // existe.
  assert.equal(route.token, token);
  assert.equal(
    pathFor('cantina-do-ze', route),
    `/pedir/cantina-do-ze/p/${token}`,
  );
});

test('o passo nao depende da caixa do endereco digitado', () => {
  assert.deepEqual(routeFromPath('/PEDIR/Cantina-Do-Ze/FECHAR'), {
    step: 'checkout',
  });
});
