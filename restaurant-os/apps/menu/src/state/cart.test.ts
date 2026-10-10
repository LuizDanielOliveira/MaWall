import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuItem, ModifierGroup } from '../api.ts';
import { MAX_PUBLIC_ORDER_CENTS } from '../format.ts';
import {
  CART_TTL_MS,
  addCartLine,
  cartSubtotalCents,
  decodeCartEnvelope,
  encodeCartEnvelope,
  reconcileLines,
  replaceCartLine,
  sanitizeCartLines,
  setCartLineQuantity,
  type CartLine,
} from './cart.ts';

/**
 * O que estes testes protegem: o total do botao e o total confirmado sao o
 * MESMO numero.
 *
 * A reconciliacao roda toda vez que o cardapio chega — inclusive quando o
 * cliente reabre a aba com a sacola de ontem. Ela e a unica coisa entre "o que
 * o cliente somou" e "o que o servidor vai cobrar", e o modo de quebrar e
 * silencioso: comparar o preco da LINHA (que ja inclui complemento pago) com o
 * preco BASE do produto. Nesse mundo todo lanche com bacon nasce marcado como
 * "mudou de preco", cai para o base, e a divergencia so aparece na tela de
 * confirmacao — onde o total vem do servidor e nao da conta do cliente.
 *
 * A LOJA DE MENTIRA abaixo copia o formato do cardapio publico: preco base no
 * item, preco do complemento na opcao. Se ela e o servidor discordarem, e a
 * sacola que engana o cliente.
 */

function grupo(
  id: string,
  options: Array<{ id: string; name: string; priceCents: number }>,
): ModifierGroup {
  return {
    id,
    name: id,
    description: null,
    minSelected: 0,
    maxSelected: 0,
    required: false,
    rule: 'Escolha a vontade',
    options: options.map((option) => ({ ...option, available: true })),
  };
}

const BACON = { id: 'bacon', name: 'Bacon', priceCents: 600 };
const CHEDDAR = { id: 'cheddar', name: 'Cheddar', priceCents: 400 };

const LANCHE: MenuItem = {
  id: 'lanche',
  name: 'Lanche da casa',
  description: null,
  priceCents: 3200,
  imageUrl: null,
  available: true,
  modifierGroups: [grupo('extras', [BACON, CHEDDAR])],
};

const REFRI: MenuItem = {
  id: 'refri',
  name: 'Refrigerante',
  description: null,
  priceCents: 800,
  imageUrl: null,
  available: true,
  modifierGroups: [],
};

/** Uma linha ja montada pelo configurador: preco base + o que foi escolhido. */
function linhaComBacon(): CartLine {
  return {
    productId: LANCHE.id,
    name: LANCHE.name,
    priceCents: LANCHE.priceCents + BACON.priceCents,
    quantity: 1,
    note: null,
    modifiers: [{ modifierId: BACON.id, quantity: 1 }],
    modifierSummary: 'Bacon',
  };
}

function cardapio(...items: MenuItem[]): Map<string, MenuItem> {
  return new Map(items.map((item) => [item.id, item] as const));
}

test('cardapio inalterado nao inventa mudanca em linha com complemento pago', () => {
  const antes = linhaComBacon();

  const { lines, changes } = reconcileLines([antes], cardapio(LANCHE, REFRI));

  // Nada mudou na loja: nada pode ser anunciado ao cliente. Este era o alerta
  // falso — "passou de R$ 38,00 para R$ 32,00", uma queda que a loja nunca fez.
  assert.deepEqual(changes, []);
  // E, principalmente, o preco da linha NAO pode ser rebaixado ao base: e o
  // rebaixamento que fazia a sacola somar menos do que o servidor cobra.
  assert.equal(lines[0].priceCents, 3800);
});

test('linha com dois complementos e quantidade guarda o preco da configuracao', () => {
  const linha: CartLine = {
    productId: LANCHE.id,
    name: LANCHE.name,
    priceCents: LANCHE.priceCents + BACON.priceCents * 2 + CHEDDAR.priceCents,
    quantity: 3,
    note: 'sem cebola',
    modifiers: [
      { modifierId: BACON.id, quantity: 2 },
      { modifierId: CHEDDAR.id, quantity: 1 },
    ],
    modifierSummary: '2× Bacon · Cheddar',
  };

  const { lines, changes } = reconcileLines([linha], cardapio(LANCHE));

  assert.deepEqual(changes, []);
  assert.equal(lines[0].priceCents, 3200 + 1200 + 400);
  assert.equal(lines[0].quantity, 3, 'a reconciliacao nao mexe na quantidade');
});

test('preco do complemento que subiu vira mudanca REAL, com os dois valores', () => {
  const antes = linhaComBacon();
  const maisCaro: MenuItem = {
    ...LANCHE,
    modifierGroups: [grupo('extras', [{ ...BACON, priceCents: 900 }, CHEDDAR])],
  };

  const { lines, changes } = reconcileLines([antes], cardapio(maisCaro));

  // O cliente precisa LER a diferenca antes de pagar: aqui ela existe de
  // verdade, e os dois numeros sao os que ele viu e o que ele vai pagar.
  assert.deepEqual(changes, [
    {
      kind: 'repriced',
      name: 'Lanche da casa',
      fromCents: 3800,
      toCents: 4100,
    },
  ]);
  assert.equal(lines[0].priceCents, 4100);
});

test('preco do produto que subiu continua sendo anunciado', () => {
  const linha: CartLine = {
    productId: REFRI.id,
    name: REFRI.name,
    priceCents: 800,
    quantity: 2,
    note: null,
  };

  const { lines, changes } = reconcileLines(
    [linha],
    cardapio({ ...REFRI, priceCents: 950 }),
  );

  assert.deepEqual(changes, [
    { kind: 'repriced', name: 'Refrigerante', fromCents: 800, toCents: 950 },
  ]);
  assert.equal(lines[0].priceCents, 950);
});

test('complemento que saiu do cardapio remove a configuracao e AVISA', () => {
  const antes = linhaComBacon();
  const semBacon: MenuItem = {
    ...LANCHE,
    modifierGroups: [grupo('extras', [CHEDDAR])],
  };

  const { lines, changes } = reconcileLines([antes], cardapio(semBacon));

  assert.deepEqual(changes, [{ kind: 'invalid', name: 'Lanche da casa' }]);
  assert.deepEqual(lines, []);
});

test('grupo que virou obrigatorio invalida linha antiga antes do submit', () => {
  const required: MenuItem = {
    ...LANCHE,
    modifierGroups: [
      {
        ...grupo('ponto', [{ id: 'bem', name: 'Bem passado', priceCents: 0 }]),
        required: true,
        minSelected: 1,
        maxSelected: 1,
      },
    ],
  };
  const line: CartLine = {
    productId: LANCHE.id,
    name: LANCHE.name,
    priceCents: LANCHE.priceCents,
    quantity: 1,
    note: null,
  };
  assert.deepEqual(reconcileLines([line], cardapio(required)), {
    lines: [],
    changes: [{ kind: 'invalid', name: 'Lanche da casa' }],
  });
});

test('linha do reorder em revisao so entra na sacola depois de satisfazer o grupo', () => {
  // O "pedir de novo" nao soma sozinho uma linha cujo grupo virou obrigatorio:
  // ela passa pelo configurador. Este teste prova a outra metade — a sacola
  // continua recusando o rascunho sem escolha e aceitando o confirmado, entao
  // nenhum caminho de UI consegue contrabandear a configuracao invalida.
  const required: MenuItem = {
    ...LANCHE,
    modifierGroups: [
      {
        ...grupo('ponto', [{ id: 'bem', name: 'Bem passado', priceCents: 0 }]),
        required: true,
        minSelected: 1,
        maxSelected: 1,
      },
    ],
  };
  const rascunhoSemEscolha: CartLine = {
    productId: LANCHE.id,
    name: LANCHE.name,
    priceCents: LANCHE.priceCents,
    quantity: 2,
    note: null,
    modifiers: [],
  };
  assert.deepEqual(reconcileLines([rascunhoSemEscolha], cardapio(required)), {
    lines: [],
    changes: [{ kind: 'invalid', name: 'Lanche da casa' }],
  });

  const confirmada: CartLine = {
    ...rascunhoSemEscolha,
    modifiers: [{ modifierId: 'bem', quantity: 1 }],
  };
  const { lines, changes } = reconcileLines([confirmada], cardapio(required));
  assert.deepEqual(changes, []);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].quantity, 2);
});

test('storage descarta negativos, fracionarios, enormes e modifiers duplicados', () => {
  const valid = linhaComBacon();
  assert.deepEqual(
    sanitizeCartLines([
      valid,
      { ...valid, quantity: -1 },
      { ...valid, quantity: 1.5 },
      { ...valid, priceCents: Number.MAX_SAFE_INTEGER },
      {
        ...valid,
        modifiers: [
          { modifierId: 'bacon', quantity: 1 },
          { modifierId: 'bacon', quantity: 1 },
        ],
      },
    ]),
    [valid],
  );
});

test('handlers repetem limites mesmo sem atributo disabled ou input numerico', () => {
  const valid = linhaComBacon();
  const { quantity: _quantity, ...withoutQuantity } = valid;
  assert.deepEqual(addCartLine([], withoutQuantity, 0), []);
  assert.deepEqual(addCartLine([], withoutQuantity, 1.5), []);
  assert.deepEqual(
    addCartLine([], { ...withoutQuantity, priceCents: -1 }, 1),
    [],
  );

  const cart = [valid];
  assert.equal(setCartLineQuantity(cart, 0, 1.5), cart);
  assert.equal(setCartLineQuantity(cart, 0, 21), cart);
  assert.equal(replaceCartLine(cart, 0, withoutQuantity, 0), cart);
  assert.equal(
    replaceCartLine(
      cart,
      0,
      { ...withoutQuantity, priceCents: Number.NaN },
      1,
    ),
    cart,
  );
  assert.equal(addCartLine(cart, withoutQuantity, 20)[0].quantity, 20);
});

/*
 * O TETO DE 20 UNIDADES POR LINHA, NAS TRES PORTAS (auditoria de testes, item
 * 12, fase 5). O teto mora em dois lugares de proposito — `validQuantity` nos
 * handlers e o filtro de `sanitizeCartLines` — e por isso afrouxar um so dos
 * dois nao muda nada (o mutante M4 sozinho e equivalente). O que faltava era
 * prender o numero: o unico caso de teto acima media 9.999, e um teto de 200
 * nos dois lugares passava em tudo.
 */
test('21 unidades nao entram por nenhuma porta: adicionar, trocar ou restaurar do storage', () => {
  const valid = linhaComBacon();
  const { quantity: _quantity, ...withoutQuantity } = valid;
  assert.deepEqual(addCartLine([], withoutQuantity, 21), []);
  const cart = [valid];
  assert.equal(replaceCartLine(cart, 0, withoutQuantity, 21), cart);
  assert.deepEqual(sanitizeCartLines([{ ...valid, quantity: 21 }]), []);
  assert.equal(sanitizeCartLines([{ ...valid, quantity: 20 }]).length, 1);
  assert.equal(replaceCartLine(cart, 0, withoutQuantity, 20)[0].quantity, 20);
});

test('subtotal e handlers falham fechado no teto monetario publico', () => {
  const expensive: CartLine = {
    productId: 'banquete',
    name: 'Banquete',
    priceCents: MAX_PUBLIC_ORDER_CENTS,
    quantity: 1,
    note: null,
  };
  const cart = [expensive];
  assert.equal(cartSubtotalCents([expensive]), MAX_PUBLIC_ORDER_CENTS);
  assert.equal(setCartLineQuantity(cart, 0, 2), cart);
  assert.equal(
    addCartLine(cart, {
      productId: 'cafe',
      name: 'Cafe',
      priceCents: 1,
      note: null,
    }),
    cart,
  );
  assert.deepEqual(sanitizeCartLines([expensive, { ...expensive }]), []);
});

test('item que sumiu do cardapio sai da sacola e e anunciado pelo nome', () => {
  const { lines, changes } = reconcileLines([linhaComBacon()], cardapio(REFRI));

  assert.deepEqual(changes, [{ kind: 'removed', name: 'Lanche da casa' }]);
  assert.deepEqual(lines, []);
});

test('sacola vazia nao produz nem mudanca nem linha', () => {
  const { lines, changes } = reconcileLines([], cardapio(LANCHE));
  assert.deepEqual(changes, []);
  assert.deepEqual(lines, []);
});

/*
 * O TTL DO ENVELOPE (§29.8): a sacola vale 24 horas contadas da ultima
 * escrita, e a expiracao acontece NA LEITURA — nao ha timer nem varredura.
 * O modo de quebrar e silencioso nos dois sentidos: expirar cedo demais apaga
 * a sacola de quem fechou a aba para jantar; nao expirar nunca ressuscita uma
 * sacola de semanas atras cheia de precos que a reconciliacao vai reescrever.
 */

test('a sacola dentro do prazo volta inteira, e a vencida volta vazia', () => {
  const agora = 1_754_000_000_000;
  const gravada = JSON.parse(encodeCartEnvelope([linhaComBacon()], agora));

  // Um minuto antes de vencer: tudo de pe.
  assert.deepEqual(
    decodeCartEnvelope(gravada, agora + CART_TTL_MS - 60_000),
    [linhaComBacon()],
  );
  // NO instante do vencimento (e depois dele): vazia, sem erro.
  assert.deepEqual(decodeCartEnvelope(gravada, agora + CART_TTL_MS), []);
  assert.deepEqual(
    decodeCartEnvelope(gravada, agora + CART_TTL_MS + 1),
    [],
  );
});

test('a escrita carimba savedAt e expiresAt de 24 horas', () => {
  const agora = 1_754_000_000_000;
  const envelope = JSON.parse(encodeCartEnvelope([linhaComBacon()], agora));
  assert.equal(envelope.savedAt, agora);
  assert.equal(envelope.expiresAt, agora + CART_TTL_MS);
  assert.equal(CART_TTL_MS, 24 * 60 * 60 * 1000);
});

test('o formato antigo (array cru) e aceito ate a proxima escrita carimbar', () => {
  // Tratar o array antigo como lixo apagaria a sacola de todo mundo no dia do
  // deploy. Ele entra UMA vez — e a primeira escrita do hook ja o envelopa.
  const legado = [linhaComBacon()];
  assert.deepEqual(decodeCartEnvelope(legado, Date.now()), legado);
});

test('envelope sem carimbo legivel nao e formato conhecido', () => {
  const agora = Date.now();
  // Objeto sem expiresAt, carimbo corrompido e lixo puro: sacola vazia, nunca
  // uma excecao no meio da montagem da tela.
  assert.deepEqual(decodeCartEnvelope({ lines: [linhaComBacon()] }, agora), []);
  assert.deepEqual(
    decodeCartEnvelope(
      { lines: [linhaComBacon()], savedAt: agora, expiresAt: 'amanha' },
      agora,
    ),
    [],
  );
  assert.deepEqual(
    decodeCartEnvelope(
      { lines: [linhaComBacon()], savedAt: agora, expiresAt: Number.NaN },
      agora,
    ),
    [],
  );
  assert.deepEqual(decodeCartEnvelope('nao e json valido', agora), []);
  assert.deepEqual(decodeCartEnvelope(null, agora), []);
});

test('linhas adulteradas dentro de um envelope valido continuam sendo saneadas', () => {
  const agora = Date.now();
  const envelope = {
    lines: [linhaComBacon(), { ...linhaComBacon(), quantity: 9_999 }],
    savedAt: agora,
    expiresAt: agora + CART_TTL_MS,
  };
  // O TTL nao substitui a leitura defensiva: as duas camadas valem juntas.
  assert.deepEqual(decodeCartEnvelope(envelope, agora), [linhaComBacon()]);
});
