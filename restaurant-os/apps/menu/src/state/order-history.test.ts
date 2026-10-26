import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItem } from '../api.ts';
import {
  HISTORY_TTL_MS,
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
  options: {
    disponivel?: boolean;
    baconDisponivel?: boolean;
    /** Simula o grupo obrigatorio que a loja criou DEPOIS do pedido guardado. */
    pontoObrigatorio?: boolean;
  } = {},
): Map<string, MenuItem> {
  const modifierGroups: MenuItem['modifierGroups'] = [
    {
      id: 'extras',
      name: 'Extras',
      description: null,
      minSelected: 0,
      maxSelected: 0,
      required: false,
      rule: 'Escolha a vontade',
      options: [
        {
          id: 'bacon',
          name: 'Bacon',
          priceCents: 400,
          available: options.baconDisponivel !== false,
        },
      ],
    },
  ];
  if (options.pontoObrigatorio) {
    modifierGroups.push({
      id: 'ponto',
      name: 'Ponto da carne',
      description: null,
      minSelected: 1,
      maxSelected: 1,
      required: true,
      rule: 'Escolha 1 opcao',
      options: [
        { id: 'bem', name: 'Bem passado', priceCents: 0, available: true },
      ],
    });
  }
  return new Map([
    [
      'burger',
      {
        id: 'burger',
        name: 'Hamburguer Artesanal',
        description: null,
        imageUrl: null,
        // O preco SUBIU desde o pedido guardado. E o numero que precisa
        // aparecer na sacola.
        priceCents: 3_200,
        available: options.disponivel !== false,
        modifierGroups,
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
  const { lines, missing, review } = rebuildCart(pedido(), cardapio());

  assert.deepEqual(missing, []);
  assert.deepEqual(review, []);
  assert.equal(lines.length, 1);
  // R$ 32,00 do produto + R$ 4,00 do bacon = R$ 36,00. O pedido guardado dizia
  // R$ 90,00 no total; nada disso volta.
  assert.equal(lines[0].priceCents, 3_600);
  assert.equal(lines[0].name, 'Hamburguer Artesanal');
  assert.equal(lines[0].quantity, 2);
  assert.equal(lines[0].note, 'sem cebola');
});

test('repetir travessa cobra só a metade mais cara com multiplicador do tamanho atual e adicionais fixos', () => {
  const item: MenuItem = { id: 'tray', name: 'Travessa atual', priceCents: 6990, description: null, imageUrl: null, available: true, builderKind: 'HALF_AND_HALF', modifierGroups: [
    { id: 'halves', name: 'Metades', description: null, rule: 'Escolha duas', required: true, minSelected: 2, maxSelected: 2, builderRole: 'HALVES', pricingMode: 'MAX_OF_SELECTED', options: [
      { id: 'salmon', name: 'Salmão', priceCents: 1800, available: true }, { id: 'fish', name: 'Peixe', priceCents: 600, available: true },
    ] },
    { id: 'size', name: 'Tamanho', description: null, rule: 'Escolha um', required: true, minSelected: 1, maxSelected: 1, builderRole: 'SIZE', pricingMode: 'ADDITIVE', options: [{ id: 'large', name: 'Grande', priceCents: 5000, priceMultiplierBps: 16000, available: true }] },
    { id: 'side', name: 'Extras', description: null, rule: 'Opcional', required: false, minSelected: 0, maxSelected: 1, options: [{ id: 'rice', name: 'Arroz', priceCents: 600, available: true }] },
  ] };
  const old = pedido({ totalCents: 1, lines: [{ productId: 'tray', name: 'Nome antigo', quantity: 2, note: null, modifiers: ['salmon', 'fish', 'large', 'rice'].map(modifierId => ({ modifierId, quantity: 1 })) }] });
  const result = rebuildCart(old, new Map([[item.id, item]]));
  assert.deepEqual(result.missing, []); assert.deepEqual(result.review, []);
  assert.equal(result.lines[0].priceCents, 15470); assert.equal(result.lines[0].quantity, 2); assert.equal(result.lines[0].name, 'Travessa atual');
  const legacy = { ...item, modifierGroups: item.modifierGroups.map(group => ({ ...group, builderRole: undefined })) };
  assert.equal(rebuildCart(old, new Map([[item.id, legacy]])).lines[0].priceCents, 14390);
  const unavailable = { ...item, modifierGroups: item.modifierGroups.map(group => ({ ...group, options: group.options.map(option => option.id === 'salmon' ? { ...option, available: false } : option) })) };
  const changed = rebuildCart(old, new Map([[item.id, unavailable]]));
  assert.equal(changed.lines.length, 0); assert.equal(changed.review.length, 1);
  assert.equal(changed.review[0].modifiers.some(choice => choice.modifierId === 'salmon'), false);
});

test('item que saiu do cardapio nao volta, e a tela sabe o nome dele', () => {
  const { lines, missing, review } = rebuildCart(
    pedido(),
    cardapio({ disponivel: false }),
  );
  assert.deepEqual(lines, []);
  assert.deepEqual(review, []);
  // Sumir em silencio e como o cliente confere o total, acha estranho, e nao
  // tem como descobrir o que mudou.
  assert.deepEqual(missing, ['Hamburguer']);
});

test('complemento aposentado poe a linha em REVISAO, nao mudada na sacola', () => {
  const { lines, missing, review } = rebuildCart(
    pedido(),
    cardapio({ baconDisponivel: false }),
  );
  assert.deepEqual(missing, []);
  // A linha NAO entra sozinha: entrar sem o bacon seria vender um lanche
  // diferente do que o cliente acha que somou — o comportamento antigo
  // descartava a opcao em silencio e seguia com a linha de pe.
  assert.deepEqual(lines, []);
  // O rascunho leva o que SOBREVIVEU, para o configurador abrir preenchido e
  // o cliente confirmar o resto.
  assert.deepEqual(review, [
    {
      productId: 'burger',
      name: 'Hamburguer Artesanal',
      quantity: 2,
      note: 'sem cebola',
      modifiers: [],
    },
  ]);
});

test('grupo que virou obrigatorio exige confirmacao, preservando o que vale', () => {
  const { lines, missing, review } = rebuildCart(
    pedido(),
    cardapio({ pontoObrigatorio: true }),
  );
  assert.deepEqual(lines, []);
  assert.deepEqual(missing, []);
  assert.equal(review.length, 1);
  // O bacon continua no rascunho: a unica coisa que falta e o ponto da carne,
  // e e exatamente isso que o configurador vai pedir.
  assert.deepEqual(review[0].modifiers, [{ modifierId: 'bacon', quantity: 1 }]);
});

test('produto que nunca existiu neste cardapio nao vira linha', () => {
  const { lines, missing, review } = rebuildCart(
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
  assert.deepEqual(review, []);
  assert.deepEqual(missing, ['Pizza']);
});

/*
 * O TTL DO ENVELOPE (§29.8): noventa dias contados da ultima escrita, expirado
 * NA LEITURA. O historico carrega tokens de acompanhamento — um aparelho
 * vendido ou emprestado nao pode entregar os comprovantes de um ano atras.
 */

test('o historico dentro do prazo volta, e o vencido volta vazio — na leitura', () => {
  const agora = 1_754_000_000_000;
  const store = fakeStore();
  rememberOrder(pedido(), store, agora);

  const envelope = JSON.parse(String(store.dump()));
  assert.equal(envelope.savedAt, agora);
  assert.equal(envelope.expiresAt, agora + HISTORY_TTL_MS);
  assert.equal(HISTORY_TTL_MS, 90 * 24 * 60 * 60 * 1000);

  assert.equal(
    readOrders('cantina', store, agora + HISTORY_TTL_MS - 1).length,
    1,
  );
  assert.deepEqual(readOrders('cantina', store, agora + HISTORY_TTL_MS), []);
  assert.equal(store.dump(), null, 'tokens vencidos saem tambem do disco');
});

test('cada pedido novo renova o carimbo dos noventa dias', () => {
  const agora = 1_754_000_000_000;
  const store = fakeStore();
  rememberOrder(pedido({ token: 'a', placedAt: 1 }), store, agora);
  const depois = agora + 80 * 24 * 60 * 60 * 1000;
  rememberOrder(pedido({ token: 'b', placedAt: 2 }), store, depois);

  // O pedido antigo sobrevive alem do prazo ORIGINAL dele: o carimbo e do
  // envelope, e quem continua pedindo o renova sem perceber.
  assert.equal(
    readOrders('cantina', store, agora + HISTORY_TTL_MS + 1).length,
    2,
  );
  assert.deepEqual(readOrders('cantina', store, depois + HISTORY_TTL_MS), []);
});

test('o formato antigo recebe prazo na leitura sem renovar em visitas posteriores', () => {
  // Tratar o array antigo como lixo apagaria acompanhamentos de pedidos ainda
  // na cozinha no dia do deploy.
  const legado = fakeStore(JSON.stringify([pedido({ token: 'legado' })]));
  const agora = 1_754_000_000_000;
  assert.equal(readOrders('cantina', legado, agora).length, 1);
  const envelope = JSON.parse(String(legado.dump()));
  assert.equal(envelope.orders.length, 1);
  assert.equal(envelope.expiresAt, agora + HISTORY_TTL_MS);
  assert.equal(readOrders('cantina', legado, agora + HISTORY_TTL_MS - 1).length, 1);
  assert.equal(JSON.parse(String(legado.dump())).expiresAt, envelope.expiresAt);
  assert.deepEqual(readOrders('cantina', legado, agora + HISTORY_TTL_MS), []);
  assert.equal(legado.dump(), null);
});

test('envelope sem carimbo legivel e tratado como vazio', () => {
  for (const expiresAt of [undefined, null, 'nunca']) {
    const store = fakeStore(JSON.stringify({ orders: [pedido()], savedAt: 1, expiresAt }));
    assert.deepEqual(readOrders(undefined, store), []);
    assert.equal(store.dump(), null);
  }
});

test('migrar ao consultar uma loja preserva pedidos das outras lojas', () => {
  const store = fakeStore(JSON.stringify([
    pedido({ slug: 'cantina', token: 'a' }),
    pedido({ slug: 'pizzaria', token: 'b' }),
  ]));
  assert.deepEqual(readOrders('cantina', store).map(order => order.token), ['a']);
  assert.deepEqual(readOrders('pizzaria', store).map(order => order.token), ['b']);
});

test('migracao guarda so os cinco pedidos validos mais recentes sem renovar o prazo', () => {
  const now = 1_754_000_000_000;
  const store = fakeStore(JSON.stringify([
    null,
    pedido({ token: '' }),
    ...[1, 7, 2, 6, 0, 5, 4, 3].map((index) => pedido({
      token: String(index),
      slug: index % 2 ? 'pizzaria' : 'cantina',
      placedAt: index,
    })),
  ]));
  assert.deepEqual(readOrders('cantina', store, now).map(order => order.token), ['6', '4']);
  const saved = store.dump();
  const envelope = JSON.parse(String(saved));
  assert.deepEqual(envelope.orders.map((order: PastOrder) => order.token), ['7', '6', '5', '4', '3']);
  assert.equal(envelope.expiresAt, now + HISTORY_TTL_MS);
  assert.deepEqual(readOrders('pizzaria', store, now + HISTORY_TTL_MS - 1).map(order => order.token), ['7', '5', '3']);
  assert.equal(store.dump(), saved, 'leituras nao regravam nem renovam o prazo');
  assert.deepEqual(readOrders(undefined, store, now + HISTORY_TTL_MS), []);
  assert.equal(store.dump(), null);
});

test('se o prazo nao puder ser gravado, o legado com tokens e removido', () => {
  const store = fakeStore(JSON.stringify([pedido()]));
  store.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.deepEqual(readOrders(undefined, store), []);
  assert.equal(store.dump(), null);
});
