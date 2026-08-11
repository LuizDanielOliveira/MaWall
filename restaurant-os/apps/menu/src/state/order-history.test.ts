import assert from 'node:assert/strict';
import test from 'node:test';
import {
  forgetOrders,
  readOrders,
  rebuildCart,
  rememberOrder,
  type MemoryStore,
  type PastOrder,
} from './order-history.ts';

/**
 * D3 — "pedir de novo" sem criar conta.
 *
 * O que estes casos protegem, em ordem de quanto custa errar:
 *
 *   1. o preco NAO volta do historico. Um "pedir de novo" que restaura o preco
 *      de marco mostra uma sacola de marco e recebe a conta de agosto;
 *   2. o que saiu do cardapio nao volta em silencio — nem reaparece na sacola;
 *   3. o armazenamento pode estar bloqueado (aba anonima) ou corrompido, e nos
 *      dois casos o cliente continua conseguindo pedir;
 *   4. a lista nao cresce sem limite. Ela divide a cota com a SACOLA, e uma
 *      cota estourada faz perder o pedido que esta sendo montado agora.
 */

function fakeStore(seed?: string): MemoryStore & { dump: () => string | null } {
  let value = seed ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
    removeItem: () => {
      value = null;
    },
    dump: () => value,
  };
}

/** Aba anonima: toda operacao levanta, inclusive a leitura. */
const blockedStore: MemoryStore = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
  removeItem: () => {
    throw new Error('SecurityError');
  },
};

function pedido(patch: Partial<PastOrder> = {}): PastOrder {
  return {
    slug: 'cantina',
    token: 'token-abc',
    placedAt: 1_754_000_000_000,
    totalCents: 9_000,
    lines: [
      {
        productId: 'burger',
        name: 'Hamburguer',
        quantity: 2,
        note: 'sem cebola',
        modifiers: [{ modifierId: 'bacon', quantity: 1 }],
      },
    ],
    ...patch,
  };
}

function cardapio(
  options: { disponivel?: boolean; baconDisponivel?: boolean } = {},
) {
  return new Map([
    [
      'burger',
      {
        id: 'burger',
        name: 'Hamburguer Artesanal',
        // O preco SUBIU desde o pedido guardado. E o numero que precisa
        // aparecer na sacola.
        priceCents: 3_200,
        available: options.disponivel !== false,
        modifierGroups: [
          {
            options: [
              {
                id: 'bacon',
                priceCents: 400,
                available: options.baconDisponivel !== false,
              },
            ],
          },
        ],
      },
    ],
  ]);
}

test('guarda o pedido e devolve o mais novo primeiro', () => {
  const store = fakeStore();
  rememberOrder(pedido({ token: 'antigo', placedAt: 1 }), store);
  rememberOrder(pedido({ token: 'novo', placedAt: 2 }), store);

  const lista = readOrders('cantina', store);
  assert.equal(lista.length, 2);
  assert.equal(lista[0].token, 'novo');
});

test('o mesmo token nao ocupa duas vagas', () => {
  const store = fakeStore();
  // Retry de rede que na verdade chegou, ou `popstate` voltando para a
  // confirmacao. Sem deduplicar, um toque duplo expulsaria um pedido real da
  // lista de cinco.
  rememberOrder(pedido({ token: 'mesmo' }), store);
  rememberOrder(pedido({ token: 'mesmo' }), store);

  assert.equal(readOrders('cantina', store).length, 1);
});

test('guarda no maximo cinco pedidos', () => {
  const store = fakeStore();
  for (let i = 0; i < 8; i += 1) {
    rememberOrder(pedido({ token: `t-${i}`, placedAt: i }), store);
  }
  const lista = readOrders('cantina', store);
  // O teto existe porque a cota do `localStorage` e COMPARTILHADA com a sacola:
  // um historico sem limite faz o `setItem` da sacola levantar e o cliente
  // perde o pedido que esta montando agora.
  assert.equal(lista.length, 5);
  assert.equal(lista[0].token, 't-7');
});

test('pedido de outra loja nao aparece nesta', () => {
  const store = fakeStore();
  rememberOrder(pedido({ slug: 'cantina', token: 'a' }), store);
  rememberOrder(pedido({ slug: 'pizzaria', token: 'b' }), store);

  assert.deepEqual(
    readOrders('cantina', store).map((order) => order.token),
    ['a'],
  );
  assert.equal(readOrders(undefined, store).length, 2);
});

test('entrada sem token ou sem slug e descartada', () => {
  // Nao reabre acompanhamento nenhum e nao sabe de qual loja e a sacola: uma
  // linha assim so serviria para renderizar um cartao que nao faz nada.
  const store = fakeStore(
    JSON.stringify([
      { slug: 'cantina', placedAt: 1, totalCents: 100, lines: [] },
      { token: 'orfao', placedAt: 1, totalCents: 100, lines: [] },
    ]),
  );
  assert.deepEqual(readOrders(undefined, store), []);
});

test('conteudo corrompido nao derruba a tela', () => {
  assert.deepEqual(readOrders(undefined, fakeStore('nao e json')), []);
  assert.deepEqual(readOrders(undefined, fakeStore('{"nao":"array"}')), []);
  assert.deepEqual(readOrders(undefined, fakeStore('[1,2,3]')), []);
});

test('quantidade absurda e cortada antes de virar pedido', () => {
  const store = fakeStore();
  rememberOrder(
    pedido({
      lines: [
        {
          productId: 'burger',
          name: 'Hamburguer',
          quantity: 9_999,
          note: null,
          modifiers: [],
        },
      ],
    }),
    store,
  );
  // O servidor recusa quantidade fora do limite. Sem o corte AQUI, "pedir de
  // novo" reconstroi uma sacola que leva 400 no fim do formulario, sem nada na
  // tela explicando de onde veio o numero.
  assert.equal(readOrders('cantina', store)[0].lines[0].quantity, 20);
});

test('aba anonima: nada quebra e nada e lembrado', () => {
  assert.deepEqual(readOrders(undefined, blockedStore), []);
  assert.doesNotThrow(() => rememberOrder(pedido(), blockedStore));
  assert.doesNotThrow(() => forgetOrders(blockedStore));
});

test('esquecer apaga a lista inteira', () => {
  const store = fakeStore();
  rememberOrder(pedido(), store);
  forgetOrders(store);
  assert.deepEqual(readOrders(undefined, store), []);
});

test('pedir de novo usa o preco de HOJE, nunca o guardado', () => {
  const { lines, missing } = rebuildCart(pedido(), cardapio());

  assert.deepEqual(missing, []);
  assert.equal(lines.length, 1);
  // R$ 32,00 do produto + R$ 4,00 do bacon = R$ 36,00. O pedido guardado dizia
  // R$ 90,00 no total; nada disso volta.
  assert.equal(lines[0].priceCents, 3_600);
  assert.equal(lines[0].name, 'Hamburguer Artesanal');
  assert.equal(lines[0].quantity, 2);
  assert.equal(lines[0].note, 'sem cebola');
});

test('item que saiu do cardapio nao volta, e a tela sabe o nome dele', () => {
  const { lines, missing } = rebuildCart(
    pedido(),
    cardapio({ disponivel: false }),
  );
  assert.deepEqual(lines, []);
  // Sumir em silencio e como o cliente confere o total, acha estranho, e nao
  // tem como descobrir o que mudou.
  assert.deepEqual(missing, ['Hamburguer']);
});

test('complemento aposentado sai, mas a linha continua de pe', () => {
  const { lines, missing } = rebuildCart(
    pedido(),
    cardapio({ baconDisponivel: false }),
  );
  assert.deepEqual(missing, []);
  assert.deepEqual(lines[0].modifiers, []);
  // Sem o bacon: so o preco do produto. Recusar a linha inteira por causa de
  // uma opcao aposentada seria perder a venda.
  assert.equal(lines[0].priceCents, 3_200);
});

test('produto que nunca existiu neste cardapio nao vira linha', () => {
  const { lines, missing } = rebuildCart(
    pedido({
      lines: [
        {
          productId: 'de-outra-loja',
          name: 'Pizza',
          quantity: 1,
          note: null,
          modifiers: [],
        },
      ],
    }),
    cardapio(),
  );
  assert.deepEqual(lines, []);
  assert.deepEqual(missing, ['Pizza']);
});
