import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bootRoute,
  enforceAddressBoot,
  pathFor,
  restoredFulfillment,
  routeFromPath,
  slugFromPath,
  type Step,
} from './steps.ts';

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
  { step: 'cart', path: '/pedir/cantina-do-ze/sacola' },
  { step: 'card', path: '/pedir/cantina-do-ze/cartao' },
  { step: 'orders', path: '/pedir/cantina-do-ze/pedidos' },
  { step: 'coupons', path: '/pedir/cantina-do-ze/cupons' },
  { step: 'account', path: '/pedir/cantina-do-ze/conta' },
  { step: 'login', path: '/pedir/cantina-do-ze/entrar' },
];

test('produto e montador preservam ids opacos e não disputam a rota de tracking', () => {
  for (const step of ['product', 'builder'] as const) {
    for (const param of ['Prod_Az-19', 'f8a54b20-391c-4c62-a5b7-a31c80dc8981', 'Salmão']) {
      const route = { step, param };
      assert.deepEqual(routeFromPath(pathFor('cantina-do-ze', route)), route);
    }
  }
  for (const suffix of ['/produto/a%2Fb', '/produto/a%23b', '/produto/%', '/montar/a%20b', '/produto/']) {
    assert.deepEqual(routeFromPath(`/pedir/cantina-do-ze${suffix}`), { step: 'menu' });
  }
});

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

test('recarregar `/p/:token` abre o ACOMPANHAMENTO, e nao o cardapio', () => {
  // Esta e a frente inteira do comprovante que sobrevive ao F5, e o gate de
  // navegador do repositorio nao a alcanca (ele sobe `apps/web`, nao esta
  // loja). Entao a prova e aqui: a mesma decisao que o boot da tela toma.
  const token = 'aB3dEf7hJ9kMnPqRsTuVwXyZ0123456789';
  assert.deepEqual(bootRoute(`/pedir/cantina-do-ze/p/${token}`), {
    step: 'done',
    token,
  });
});

test('recarregar `/enviado` cai no cardapio, porque a confirmacao morreu com a aba', () => {
  // O passo `done` sem token depende de um pedido em MEMORIA. Abrir esse
  // endereco numa aba nova mostraria uma confirmacao sem pedido nenhum — a
  // mentira mais cara que esta pagina pode contar.
  assert.deepEqual(bootRoute('/pedir/cantina-do-ze/enviado'), { step: 'menu' });
  assert.deepEqual(bootRoute('/pedir/cantina-do-ze/fechar'), {
    step: 'checkout',
  });
  assert.deepEqual(bootRoute('/pedir/cantina-do-ze'), { step: 'menu' });
});

test('o passo nao depende da caixa do endereco digitado', () => {
  assert.deepEqual(routeFromPath('/PEDIR/Cantina-Do-Ze/FECHAR'), {
    step: 'checkout',
  });
});

test('/endereco IMPOE a entrega, inclusive sobre memoria em retirada', () => {
  // Deep link (ou Voltar/Avancar) em `/endereco` com a memoria em PICKUP: a
  // tela de endereco cotaria uma entrega que o cliente nao escolheu. O caminho
  // manda — a modalidade vira DELIVERY, venha o historico com o que vier.
  assert.equal(restoredFulfillment('address', 'PICKUP', 'PICKUP'), 'DELIVERY');
  assert.equal(restoredFulfillment('address', undefined, 'PICKUP'), 'DELIVERY');
  assert.equal(
    restoredFulfillment('address', 'DELIVERY', 'DELIVERY'),
    'DELIVERY',
  );
});

test('fora de /endereco, o historico restaura e lixo mantem o atual', () => {
  assert.equal(restoredFulfillment('checkout', 'PICKUP', 'DELIVERY'), 'PICKUP');
  assert.equal(
    restoredFulfillment('menu', 'DELIVERY', 'PICKUP'),
    'DELIVERY',
  );
  // `event.state` e o que alguem gravou no historico do navegador — lixo nao
  // pode virar modalidade.
  assert.equal(restoredFulfillment('checkout', 'RETIRADA', 'PICKUP'), 'PICKUP');
  assert.equal(restoredFulfillment('menu', undefined, 'DELIVERY'), 'DELIVERY');
});

test('boot em /endereco: com entrega vira DELIVERY, sem entrega degrada ao checkout', () => {
  assert.deepEqual(enforceAddressBoot('address', true), {
    step: 'address',
    fulfillment: 'DELIVERY',
  });
  // Loja que so retira: abrir o formulario de CEP terminaria em recusa. O
  // passo degrada para o checkout e a modalidade padrao (retirada) fica.
  assert.deepEqual(enforceAddressBoot('address', false), {
    step: 'checkout',
    fulfillment: null,
  });
});

test('boot fora de /endereco nao mexe em passo nem modalidade', () => {
  for (const step of ['menu', 'checkout', 'done'] as const) {
    assert.deepEqual(
      enforceAddressBoot(step, true),
      { step, fulfillment: null },
      step,
    );
  }
});

test('v7: o link curto do convite do meio a meio a dois abre o montador e volta ao mesmo caminho', () => {
  assert.deepEqual(routeFromPath('/pedir/dom-vitorio/m/7BD2NN3E'), { step: 'builder', param: 'c.7BD2NN3E' });
  // O WhatsApp as vezes minuscula o link: o codigo volta a caixa alta.
  assert.deepEqual(routeFromPath('/pedir/dom-vitorio/m/7bd2nn3e/'), { step: 'builder', param: 'c.7BD2NN3E' });
  assert.equal(pathFor('dom-vitorio', { step: 'builder', param: 'c.7BD2NN3E' }), '/pedir/dom-vitorio/m/7BD2NN3E');
  // Codigo fora do formato (ou com 0/1/I/O) cai no cardapio, como todo link quebrado.
  assert.deepEqual(routeFromPath('/pedir/dom-vitorio/m/abc'), { step: 'menu' });
  assert.deepEqual(routeFromPath('/pedir/dom-vitorio/m/7BD2NN30'), { step: 'menu' });
});
