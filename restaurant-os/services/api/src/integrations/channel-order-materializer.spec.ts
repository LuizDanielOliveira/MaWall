import { OrderChannel, OrderItemStatus, OrderStatus } from '@prisma/client';
import {
  buildChannelItemNotes,
  channelItemOptionsUnitCents,
  composeAddressLine,
  computeChannelFinance,
  describePartnerCancellation,
  extractChannelDelivery,
  extractChannelPartnerCreatedAt,
  groupOrderStatusEventsByOrder,
  latestCancellationMetadata,
  PARTNER_STATUS_BY_EVENT_CODE,
  merchantSponsoredBenefitsCents,
  courierFromTimeline,
  extractChannelDisputeEvents,
  extractChannelLogisticsIdentity,
  extractChannelPaymentContext,
  extractChannelSchedule,
  preparationStartsInFuture,
  extractLogisticsEvents,
  groupLogisticsEventsByOrder,
  MATERIALIZATION_REASONS,
  MAX_LOGISTICS_EVENTS,
  mergeLogisticsTimeline,
  planChannelOrderMaterialization,
  productNameKey,
  readChannelFinanceRates,
  readChannelItemOptions,
  readCommissionBps,
  type ChannelFinanceRates,
  type ChannelLogisticsEvent,
  type ChannelOrderItemPayload,
  type ChannelOrderPayload,
} from './channel-order-materializer';

/** Taxas de teste: tudo desligado por padrao, cada teste liga o que exercita. */
function rates(
  overrides: Partial<ChannelFinanceRates> = {},
): ChannelFinanceRates {
  return {
    commissionBps: null,
    commissionBpsIfoodDelivery: null,
    paymentFeeBps: null,
    ...overrides,
  };
}

/**
 * Este modulo decide se a venda de um marketplace vira venda de verdade aqui.
 * Errar produz conta que nao fecha, item vinculado ao produto errado ou baixa
 * de estoque de algo que ninguem vendeu. Os testes cobrem principalmente os
 * caminhos em que ele SE RECUSA a materializar.
 */
describe('planChannelOrderMaterialization', () => {
  const mappings = new Map([
    ['SKU-PIZZA', 'product-pizza'],
    ['SKU-COLA', 'product-cola'],
  ]);

  function payload(
    overrides: Partial<ChannelOrderPayload> = {},
  ): ChannelOrderPayload {
    return {
      status: 'CONFIRMED',
      displayId: '7352',
      totalCents: 4_800,
      items: [
        {
          externalRef: 'SKU-PIZZA',
          name: 'Pizza Margherita',
          quantity: 1,
          unitPriceCents: 3_800,
        },
        {
          externalRef: 'SKU-COLA',
          name: 'Refrigerante',
          quantity: 2,
          unitPriceCents: 500,
        },
      ],
      ...overrides,
    };
  }

  it('planeja o pedido inteiro quando todo item tem mapeamento', () => {
    const result = planChannelOrderMaterialization(payload(), mappings);

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;

    expect(result.plan.order.channel).toBe(OrderChannel.DELIVERY);
    expect(result.plan.order.status).toBe(OrderStatus.SENT);
    expect(result.plan.order.code).toBe('7352');
    expect(result.plan.items).toHaveLength(2);
    expect(result.plan.items[0]).toMatchObject({
      productId: 'product-pizza',
      quantity: 1,
      unitPriceCents: 3_800,
      status: OrderItemStatus.SENT,
    });
    // 3800 + 2 x 500
    expect(result.plan.order.subtotalCents).toBe(4_800);
    expect(result.plan.totalDivergenceCents).toBe(0);
  });

  /**
   * TAKEOUT e retirada no balcao: materializa-lo como DELIVERY fazia a
   * central exibir semantica de entrega (destino vazio, fluxo de codigo) e o
   * operador esperar um motoboy que nao existe — com o cliente no balcao.
   */
  it('orderType TAKEOUT materializa como TAKEAWAY', () => {
    const result = planChannelOrderMaterialization(
      payload({ orderType: 'TAKEOUT' }),
      mappings,
    );

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.channel).toBe(OrderChannel.TAKEAWAY);
  });

  /**
   * DINE_IN e o "FOOD_SELF_SERVICE" do gerador de testes do iFood (Totem):
   * consumo no salao. Como DELIVERY, ia para a Central de Rotas esperando
   * motoboy para um cliente sentado na mesa — visto no sandbox em 22/08.
   */
  it('orderType DINE_IN (e o legado INDOOR) materializa como DINE_IN', () => {
    for (const orderType of ['DINE_IN', 'dine_in', 'INDOOR']) {
      const result = planChannelOrderMaterialization(
        payload({ orderType }),
        mappings,
      );
      expect(result.kind).toBe('PLANNED');
      if (result.kind !== 'PLANNED') continue;
      expect(result.plan.order.channel).toBe(OrderChannel.DINE_IN);
    }
  });

  it('orderType ausente ou desconhecido segue DELIVERY (comportamento historico)', () => {
    for (const orderType of [undefined, null, 'DELIVERY', 'DRIVE_THRU']) {
      const result = planChannelOrderMaterialization(
        payload({ orderType }),
        mappings,
      );
      expect(result.kind).toBe('PLANNED');
      if (result.kind !== 'PLANNED') continue;
      expect(result.plan.order.channel).toBe(OrderChannel.DELIVERY);
    }
  });

  /**
   * A regra central. Materializar dois de tres itens produz uma conta menor
   * que a venda, e a diferenca so aparece no fechamento do caixa — quando
   * ninguem mais consegue reconstruir o que faltou.
   */
  it('recusa o pedido inteiro quando UM item nao tem mapeamento', () => {
    const result = planChannelOrderMaterialization(
      payload({
        items: [
          {
            externalRef: 'SKU-PIZZA',
            name: 'Pizza',
            quantity: 1,
            unitPriceCents: 3_800,
          },
          {
            externalRef: 'SKU-DESCONHECIDO',
            name: 'Sobremesa nova',
            quantity: 1,
            unitPriceCents: 1_000,
          },
        ],
      }),
      mappings,
    );

    expect(result.kind).toBe('MAPPING_REQUIRED');
    if (result.kind !== 'MAPPING_REQUIRED') return;
    expect(result.missing).toEqual([
      {
        externalRef: 'SKU-DESCONHECIDO',
        name: 'Sobremesa nova',
        quantity: 1,
        // O preco base vai junto: e com ele que o produto nasce sozinho
        // (`channel-auto-products.ts`).
        unitPriceCents: 1_000,
      },
    ]);
  });

  it('reporta TODOS os itens sem mapeamento, nao so o primeiro', () => {
    const result = planChannelOrderMaterialization(
      payload({
        items: [
          { externalRef: 'A', name: 'Um', quantity: 1, unitPriceCents: 100 },
          { externalRef: 'B', name: 'Dois', quantity: 1, unitPriceCents: 100 },
        ],
      }),
      mappings,
    );

    expect(result.kind).toBe('MAPPING_REQUIRED');
    if (result.kind !== 'MAPPING_REQUIRED') return;
    // Resolver um de cada vez transformaria a correcao em varias rodadas de
    // sincronizacao ate o operador descobrir quantos faltavam.
    expect(result.missing.map((entry) => entry.name)).toEqual(['Um', 'Dois']);
  });

  it('trata item sem referencia externa como nao mapeavel', () => {
    const result = planChannelOrderMaterialization(
      payload({
        items: [
          {
            externalRef: null,
            name: 'Item sem SKU',
            quantity: 1,
            unitPriceCents: 100,
          },
        ],
      }),
      mappings,
    );

    expect(result.kind).toBe('MAPPING_REQUIRED');
  });

  /**
   * Cancelado na origem nunca virou venda aqui. Materializar para em seguida
   * cancelar produziria comanda e baixa de estoque que nao deveriam existir.
   */
  it('nao materializa pedido cancelado na origem', () => {
    const result = planChannelOrderMaterialization(
      payload({ status: 'CANCELLED' }),
      mappings,
    );

    expect(result).toEqual({
      kind: 'SKIPPED',
      reason: MATERIALIZATION_REASONS.CANCELLED,
    });
  });

  /**
   * Sem default permissivo: um estado novo do parceiro nao pode virar venda
   * aberta so porque o mapa nao o conhece.
   */
  it('recusa status que nao esta mapeado em vez de presumir', () => {
    const result = planChannelOrderMaterialization(
      payload({ status: 'ESTADO_NOVO_DO_PARCEIRO' }),
      mappings,
    );

    expect(result.kind).toBe('SKIPPED');
    if (result.kind !== 'SKIPPED') return;
    expect(result.reason).toContain('status_unmapped');
  });

  it('marca como entregue o pedido ja concluido no parceiro', () => {
    const result = planChannelOrderMaterialization(
      payload({ status: 'CONCLUDED' }),
      mappings,
    );

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.status).toBe(OrderStatus.DELIVERED);
  });

  /**
   * O pedido recem-colocado chega para DECISAO, nao para producao. Nascer
   * enviado mandaria o item para a cozinha antes de o restaurante dizer se
   * consegue atender — e recusar depois ja teria custado insumo.
   */
  it('entrega pedido recem-colocado aguardando aceite, em rascunho', () => {
    const result = planChannelOrderMaterialization(
      payload({ status: 'PLACED' }),
      mappings,
    );

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.status).toBe(OrderStatus.DRAFT);
    expect(result.plan.awaitingAcceptance).toBe(true);
  });

  it('nao pede aceite de pedido que o parceiro ja confirmou', () => {
    const result = planChannelOrderMaterialization(
      payload({ status: 'CONFIRMED' }),
      mappings,
    );

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.status).toBe(OrderStatus.SENT);
    expect(result.plan.awaitingAcceptance).toBe(false);
  });

  it('carrega endereco, taxa e saldo a receber para a entrega', () => {
    const result = planChannelOrderMaterialization(
      payload({
        deliveredBy: 'MERCHANT',
        deliveryFeeCents: 500,
        pendingCents: 0,
        deliveryObservations: 'Portaria',
        deliveryAddress: {
          formatted: 'Rua TESTE, 999',
          neighborhood: 'Centro',
          complement: 'Ap 12',
          reference: 'Portao azul',
          latitude: -23.5,
          longitude: -46.6,
        },
      }),
      mappings,
    );

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.delivery).toEqual({
      deliveredBy: 'MERCHANT',
      addressLine: 'Rua TESTE, 999',
      neighborhood: 'Centro',
      complement: 'Ap 12',
      // Ponto de referencia era descartado aqui: o entregador saia sem ele.
      reference: 'Portao azul',
      latitude: -23.5,
      longitude: -46.6,
      feeCents: 500,
      // Nao mandou = null; zero seria "mandou e e zero".
      additionalFeesCents: null,
      // Zero e informacao: o marketplace ja recebeu. Distinto de `null`.
      pendingCents: 0,
      observations: 'Portaria',
    });
  });

  /**
   * A nota do pedido chamava a taxa de entrega inteira de "divergencia". O
   * analista da homologacao le "Divergencia de R$ 9,00" como erro de soma —
   * e a conta do parceiro fechava: itens + taxa + taxas adicionais - cupom.
   */
  it('divergencia e LIQUIDA do que o parceiro explica (taxa, taxas adicionais, cupom)', () => {
    const result = planChannelOrderMaterialization(
      payload({
        totalCents: 2_700,
        deliveryFeeCents: 500,
        additionalFeesCents: 100,
        benefitsCents: 0,
        items: [
          {
            externalRef: 'SKU-PIZZA',
            name: 'Pizza',
            quantity: 1,
            unitPriceCents: 2_100,
          },
        ],
      }),
      mappings,
    );
    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.subtotalCents).toBe(2_100);
    expect(result.plan.order.totalCents).toBe(2_700);
    expect(result.plan.totalDivergenceCents).toBe(0);
    expect(result.plan.delivery.additionalFeesCents).toBe(100);
  });

  it('o total da linha declarado pelo parceiro vence quando o optionsPrice nao fecha (customizacao de terceiro nivel)', () => {
    const result = planChannelOrderMaterialization(
      payload({
        totalCents: 1_600,
        items: [
          {
            externalRef: 'SKU-PIZZA',
            name: 'Combo',
            quantity: 1,
            unitPriceCents: 500,
            optionsPriceCents: 800,
            totalPriceCents: 1_600,
            options: [
              { name: 'Complemento 1', quantity: 1, unitPriceCents: 200 },
            ],
          },
        ],
      }),
      mappings,
    );
    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.items[0].unitPriceCents).toBe(1_600);
    expect(result.plan.totalDivergenceCents).toBe(0);
  });

  it('nao inventa entrega quando o pedido nao traz endereco', () => {
    const result = planChannelOrderMaterialization(payload(), mappings);

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.delivery.addressLine).toBeNull();
    expect(result.plan.delivery.latitude).toBeNull();
    expect(result.plan.delivery.pendingCents).toBeNull();
  });

  it('rejeita pedido sem item', () => {
    expect(
      planChannelOrderMaterialization(payload({ items: [] }), mappings),
    ).toEqual({ kind: 'UNUSABLE', reason: MATERIALIZATION_REASONS.NO_ITEMS });
  });

  it.each([
    [
      'quantidade zero',
      { quantity: 0, unitPriceCents: 100 },
      MATERIALIZATION_REASONS.INVALID_QUANTITY,
    ],
    [
      'quantidade fracionaria',
      { quantity: 1.5, unitPriceCents: 100 },
      MATERIALIZATION_REASONS.INVALID_QUANTITY,
    ],
    [
      'preco ausente',
      { quantity: 1, unitPriceCents: null },
      MATERIALIZATION_REASONS.INVALID_PRICE,
    ],
    [
      'preco negativo',
      { quantity: 1, unitPriceCents: -100 },
      MATERIALIZATION_REASONS.INVALID_PRICE,
    ],
  ])('recusa %s em vez de normalizar para zero', (_label, item, reason) => {
    const result = planChannelOrderMaterialization(
      payload({
        items: [
          {
            externalRef: 'SKU-PIZZA',
            name: 'Pizza',
            ...item,
          },
        ],
      }),
      mappings,
    );

    expect(result).toEqual({ kind: 'UNUSABLE', reason });
  });

  /**
   * Taxa de entrega e promocao raramente aparecem como item. Publicar a
   * diferenca preserva a evidencia; forcar o total a igualar a soma dos itens
   * a apagaria, e a conta passaria a divergir do repasse do marketplace sem
   * nenhum registro do porque.
   */
  it('publica a divergencia entre o total do parceiro e a soma dos itens', () => {
    const result = planChannelOrderMaterialization(
      payload({ totalCents: 5_500 }),
      mappings,
    );

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.subtotalCents).toBe(4_800);
    expect(result.plan.order.totalCents).toBe(5_500);
    expect(result.plan.totalDivergenceCents).toBe(700);
  });

  it('cai para a soma dos itens quando o parceiro nao informa total', () => {
    const result = planChannelOrderMaterialization(
      payload({ totalCents: null }),
      mappings,
    );

    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.totalCents).toBe(4_800);
    expect(result.plan.totalDivergenceCents).toBe(0);
  });
});

/**
 * ===== Complementos do pedido =====
 *
 * O buraco que estes testes fecham tinha dois lados no MESMO campo ignorado:
 * a cozinha recebia o item sem a personalizacao que o cliente pediu, e o
 * dinheiro do adicional reaparecia no fim do pedido como "divergencia de
 * total" — indistinguivel de taxa de entrega ou de erro real de preco.
 */
describe('complementos do item (options)', () => {
  const mappings = new Map([['SKU-BURGER', 'product-burger']]);

  function pedido(
    item: Partial<ChannelOrderItemPayload>,
    totalCents: number,
  ): ChannelOrderPayload {
    return {
      status: 'CONFIRMED',
      displayId: '9001',
      totalCents,
      items: [
        {
          externalRef: 'SKU-BURGER',
          name: 'Burger da Casa',
          quantity: 1,
          unitPriceCents: 2_500,
          ...item,
        },
      ],
    };
  }

  function planejado(payload: ChannelOrderPayload) {
    const result = planChannelOrderMaterialization(payload, mappings);
    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') throw new Error('nao planejou');
    return result.plan;
  }

  /**
   * O teste que da nome ao buraco: R$ 25 de burger + R$ 5 de bacon fecham os
   * R$ 30 que o cliente pagou, e o campo de divergencia fica ZERO. Antes,
   * o item entrava por R$ 25 e sobravam R$ 5 acusados como divergencia.
   */
  it('pedido com adicional fecha com divergencia ZERO', () => {
    const plan = planejado(
      pedido(
        {
          optionsPriceCents: 500,
          totalPriceCents: 3_000,
          options: [
            {
              externalRef: 'MOD-BACON',
              name: 'Bacon extra',
              quantity: 1,
              unitPriceCents: 500,
              groupName: 'Adicionais',
            },
          ],
        },
        3_000,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(3_000);
    expect(plan.order.subtotalCents).toBe(3_000);
    expect(plan.totalDivergenceCents).toBe(0);
  });

  it('o complemento chega na comanda em texto legivel', () => {
    const plan = planejado(
      pedido(
        {
          optionsPriceCents: 700,
          options: [
            {
              name: 'Bacon extra',
              quantity: 2,
              unitPriceCents: 250,
              groupName: 'Adicionais',
            },
            { name: 'Sem cebola', quantity: 1, unitPriceCents: 0 },
            {
              name: 'Mal passado',
              quantity: 1,
              unitPriceCents: 200,
              groupName: 'Ponto da carne',
            },
          ],
          observations: 'entregar bem quente',
        },
        3_200,
      ),
    );

    expect(plan.items[0].notes).toBe(
      [
        'Burger da Casa',
        '+ Adicionais: Bacon extra (2x)',
        '- Sem cebola',
        '+ Ponto da carne: Mal passado',
        'Obs.: entregar bem quente',
      ].join('\n'),
    );
  });

  it('item sem o campo options mantem o comportamento de sempre', () => {
    const plan = planejado(pedido({}, 2_500));

    expect(plan.items[0].unitPriceCents).toBe(2_500);
    expect(plan.items[0].notes).toBe('Burger da Casa');
    expect(plan.totalDivergenceCents).toBe(0);
  });

  it('options: [] e o mesmo que nao ter complemento — nao inventa dinheiro', () => {
    const plan = planejado(pedido({ options: [] }, 2_500));

    expect(plan.items[0].unitPriceCents).toBe(2_500);
    expect(plan.items[0].notes).toBe('Burger da Casa');
    expect(plan.totalDivergenceCents).toBe(0);
  });

  /**
   * Zero e um preco VALIDO (cortesia, escolha de ponto da carne). Null e "o
   * parceiro nao informou". Somar null como zero afirmaria cortesia sobre um
   * dado que ninguem mandou — o valor tem de sobrar como divergencia, que e
   * visivel, em vez de sumir dentro do subtotal.
   */
  it('opcao SEM preco nao vira zero: a diferenca sobra como divergencia', () => {
    const plan = planejado(
      pedido(
        {
          options: [
            { name: 'Bacon extra', quantity: 1, unitPriceCents: null },
            { name: 'Cheddar', quantity: 1, unitPriceCents: 300 },
          ],
        },
        3_300,
      ),
    );

    // So o cheddar entrou no preco: 2500 + 300.
    expect(plan.items[0].unitPriceCents).toBe(2_800);
    // Os R$ 5 do bacon que o parceiro nao precificou continuam visiveis.
    expect(plan.totalDivergenceCents).toBe(500);
    // E o texto do bacon chega na cozinha do mesmo jeito: falta o preco,
    // nao o complemento.
    expect(plan.items[0].notes).toContain('+ Bacon extra');
  });

  it('opcao com preco ZERO e cortesia de verdade: soma zero, sem divergencia', () => {
    const plan = planejado(
      pedido(
        { options: [{ name: 'Sem cebola', quantity: 1, unitPriceCents: 0 }] },
        2_500,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(2_500);
    expect(plan.totalDivergenceCents).toBe(0);
  });

  it('quantidade da OPCAO multiplica o preco dela', () => {
    const plan = planejado(
      pedido(
        {
          options: [{ name: 'Bacon extra', quantity: 3, unitPriceCents: 250 }],
        },
        3_250,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(3_250);
    expect(plan.totalDivergenceCents).toBe(0);
  });

  it('quantidade do ITEM multiplica o complemento junto', () => {
    const plan = planejado(
      pedido(
        {
          quantity: 2,
          optionsPriceCents: 500,
          totalPriceCents: 6_000,
          options: [{ name: 'Bacon extra', quantity: 1, unitPriceCents: 500 }],
        },
        6_000,
      ),
    );

    expect(plan.items[0].quantity).toBe(2);
    expect(plan.items[0].unitPriceCents).toBe(3_000);
    expect(plan.order.subtotalCents).toBe(6_000);
    expect(plan.totalDivergenceCents).toBe(0);
  });

  /**
   * A doc nao diz se `optionsPrice` e por unidade ou pela linha. O total da
   * linha declarado pelo parceiro desempata: aqui 2500x2 + 500 = 5500 so fecha
   * lendo o numero como valor da LINHA. Sem este desempate, um pedido de 2
   * unidades cobraria o adicional duas vezes.
   */
  it('usa o total da linha para desempatar optionsPrice por linha', () => {
    const plan = planejado(
      pedido(
        {
          quantity: 2,
          optionsPriceCents: 500,
          totalPriceCents: 5_500,
          options: [{ name: 'Bacon extra', quantity: 1, unitPriceCents: 500 }],
        },
        5_500,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(2_750);
    expect(plan.order.subtotalCents).toBe(5_500);
    expect(plan.totalDivergenceCents).toBe(0);
  });

  it('nao desempata quando o valor por linha nao divide exato — divergencia visivel', () => {
    const plan = planejado(
      pedido(
        {
          quantity: 2,
          optionsPriceCents: 501,
          totalPriceCents: 5_501,
          options: [],
        },
        5_501,
      ),
    );

    // Preferiu manter a leitura por unidade a inventar meio centavo.
    expect(plan.items[0].unitPriceCents).toBe(3_001);
    expect(plan.totalDivergenceCents).toBe(5_501 - 6_002);
  });

  /**
   * Se o total da linha ja fecha so com o preco base, o complemento ja esta
   * dentro do unitario — somar a lista de novo cobraria o adicional duas
   * vezes, e cobranca a mais chega ao extrato do cliente.
   */
  it('nao soma de novo quando o complemento ja esta no preco base', () => {
    const plan = planejado(
      pedido(
        {
          totalPriceCents: 2_500,
          options: [{ name: 'Bacon extra', quantity: 1, unitPriceCents: 500 }],
        },
        2_500,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(2_500);
    expect(plan.totalDivergenceCents).toBe(0);
    // O texto do complemento chega igual: a duvida era de dinheiro, nao de
    // producao.
    expect(plan.items[0].notes).toContain('+ Bacon extra');
  });

  /**
   * A soma declarada pelo parceiro vence a soma das opcoes: e a aritmetica
   * DELE que o total do pedido usa. Quando as duas discordam, seguir a nossa
   * criaria uma divergencia que nao existe no repasse.
   */
  it('optionsPrice declarado vence a soma das opcoes', () => {
    const plan = planejado(
      pedido(
        {
          optionsPriceCents: 800,
          options: [{ name: 'Combo', quantity: 1, unitPriceCents: 500 }],
        },
        3_300,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(3_300);
    expect(plan.totalDivergenceCents).toBe(0);
  });

  /**
   * O teto existe contra payload absurdo, nao para encurtar comanda: nenhuma
   * linha util pode ser cortada, porque a que sobra embaixo pode ser
   * "sem amendoim".
   */
  it('item com MUITAS opcoes leva todas para a comanda, sem corte', () => {
    const options = Array.from({ length: 14 }, (_, index) => ({
      name: `Adicional ${index + 1}`,
      quantity: 1,
      unitPriceCents: 100,
    }));
    options.push({ name: 'Sem amendoim', quantity: 1, unitPriceCents: 0 });

    const plan = planejado(pedido({ options }, 3_900));

    const notes = plan.items[0].notes ?? '';
    expect(notes.split('\n')).toHaveLength(16); // nome + 15 opcoes
    expect(notes).toContain('+ Adicional 14');
    expect(notes.endsWith('- Sem amendoim')).toBe(true);
    expect(plan.items[0].unitPriceCents).toBe(2_500 + 14 * 100);
    expect(plan.totalDivergenceCents).toBe(0);
  });

  it('opcao sem nome ainda conta o dinheiro, sem sujar a comanda', () => {
    const plan = planejado(
      pedido(
        { options: [{ name: null, quantity: 1, unitPriceCents: 300 }] },
        2_800,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(2_800);
    expect(plan.items[0].notes).toBe('Burger da Casa');
    expect(plan.totalDivergenceCents).toBe(0);
  });

  it('entrada sem nome E sem preco nao descreve complemento nenhum', () => {
    const plan = planejado(
      pedido(
        {
          options: [
            { name: '  ', quantity: 1, unitPriceCents: null },
            null as never,
            'texto solto' as never,
          ],
        },
        2_500,
      ),
    );

    expect(plan.items[0].unitPriceCents).toBe(2_500);
    expect(plan.items[0].notes).toBe('Burger da Casa');
  });

  it('so a observacao do item ja chega na comanda', () => {
    const plan = planejado(pedido({ observations: 'sem sal' }, 2_500));

    expect(plan.items[0].notes).toBe('Burger da Casa\nObs.: sem sal');
  });
});

describe('readChannelItemOptions / channelItemOptionsUnitCents', () => {
  const item = (
    overrides: Partial<ChannelOrderItemPayload> = {},
  ): ChannelOrderItemPayload => ({
    externalRef: 'SKU',
    name: 'Item',
    quantity: 1,
    unitPriceCents: 1_000,
    ...overrides,
  });

  it('normaliza quantidade invalida para 1 em vez de descartar a opcao', () => {
    const options = readChannelItemOptions(
      item({
        options: [
          { name: 'A', quantity: 0, unitPriceCents: 100 },
          { name: 'B', quantity: -3, unitPriceCents: 100 },
          { name: 'C', quantity: 2.5, unitPriceCents: 100 },
          { name: 'D', unitPriceCents: 100 },
        ],
      }),
    );

    expect(options.map((option) => option.quantity)).toEqual([1, 1, 1, 1]);
  });

  it('preco fora de formato vira null, nunca zero', () => {
    const options = readChannelItemOptions(
      item({
        options: [
          { name: 'A', unitPriceCents: -100 },
          { name: 'B', unitPriceCents: 12.5 },
          // String vazia e AUSENCIA. `Number('') === 0` a promoveria a
          // cortesia, e cortesia e indistinguivel de valor real depois.
          { name: 'C', unitPriceCents: '   ' as never },
          { name: 'D', unitPriceCents: 0 },
        ],
      }),
    );

    expect(options.map((option) => option.unitPriceCents)).toEqual([
      null,
      null,
      null,
      0,
    ]);
  });

  it('sem complemento nenhum o acrescimo e zero', () => {
    expect(channelItemOptionsUnitCents(item(), [])).toBe(0);
    expect(channelItemOptionsUnitCents(item({ options: [] }), [])).toBe(0);
  });

  it('optionsPriceCents invalido cai para a soma das opcoes', () => {
    const payload = item({
      optionsPriceCents: -50,
      options: [{ name: 'A', quantity: 2, unitPriceCents: 150 }],
    });
    expect(
      channelItemOptionsUnitCents(payload, readChannelItemOptions(payload)),
    ).toBe(300);
  });

  /**
   * Item sem nome, sem opcao legivel e sem observacao nao tem o que dizer a
   * cozinha: `null` deixa o cartao do KDS limpo, string vazia imprimiria uma
   * linha em branco no ticket.
   */
  it('sem nada legivel a nota e null, nao string vazia', () => {
    expect(buildChannelItemNotes(item({ name: '' }), [])).toBeNull();
  });

  it('a marca de remocao olha o NOME da opcao, nunca o grupo', () => {
    const notes = buildChannelItemNotes(item({ name: 'Burger' }), [
      {
        externalRef: null,
        name: 'Cebola',
        quantity: 1,
        unitPriceCents: 0,
        groupName: 'Sem ingredientes',
      },
      {
        externalRef: null,
        name: 'S/ maionese',
        quantity: 1,
        unitPriceCents: null,
        groupName: null,
      },
    ]);

    expect(notes).toBe(
      ['Burger', '+ Sem ingredientes: Cebola', '- S/ maionese'].join('\n'),
    );
  });
});

describe('vinculo por nome quando o codigo do parceiro nao e estavel', () => {
  const payloadWith = (externalRef: string | null, name: string) => ({
    status: 'PLACED',
    totalCents: 1000,
    items: [{ externalRef, name, quantity: 1, unitPriceCents: 1000 }],
  });

  it('materializa pelo NOME quando o codigo sorteado nao esta mapeado', () => {
    const mappings = new Map([[productNameKey('PRODUTO 1'), 'produto-local']]);
    // Mesmo produto, codigo diferente a cada pedido — como o sandbox do iFood
    // faz de verdade.
    for (const codigo of ['7847', '3307', '7827']) {
      const outcome = planChannelOrderMaterialization(
        payloadWith(codigo, 'PRODUTO 1'),
        mappings,
      );
      expect(outcome.kind).toBe('PLANNED');
      if (outcome.kind !== 'PLANNED') throw new Error('esperado PLANNED');
      expect(outcome.plan.items[0].productId).toBe('produto-local');
    }
  });

  it('o CODIGO vence quando existe: renomear item nao troca o produto', () => {
    const mappings = new Map([
      ['sku-estavel', 'pelo-codigo'],
      [productNameKey('Nome antigo'), 'pelo-nome'],
    ]);
    const outcome = planChannelOrderMaterialization(
      payloadWith('sku-estavel', 'Nome antigo'),
      mappings,
    );
    if (outcome.kind !== 'PLANNED') throw new Error('esperado PLANNED');
    expect(outcome.plan.items[0].productId).toBe('pelo-codigo');
  });

  it('ignora caixa, acento e espaco repetido ao casar o nome', () => {
    const mappings = new Map([
      [productNameKey('PÃO DE ALHO'), 'produto-local'],
    ]);
    const outcome = planChannelOrderMaterialization(
      payloadWith('codigo-novo', 'pao  de   alho'),
      mappings,
    );
    if (outcome.kind !== 'PLANNED') throw new Error('esperado PLANNED');
    expect(outcome.plan.items[0].productId).toBe('produto-local');
  });

  it('segue pedindo mapeamento quando nem codigo nem nome batem', () => {
    const outcome = planChannelOrderMaterialization(
      payloadWith('codigo-novo', 'Produto nunca visto'),
      new Map([[productNameKey('Outro produto'), 'x']]),
    );
    expect(outcome.kind).toBe('MAPPING_REQUIRED');
  });

  it('a chave de nome e isolada por prefixo', () => {
    // Sem o prefixo, um parceiro cujo SKU fosse "pizza" colidiria com o
    // vinculo por nome de outro item.
    expect(productNameKey('pizza')).toBe('nome:pizza');
    expect(productNameKey('pizza')).not.toBe('pizza');
  });
});

/**
 * A comissao real do parceiro so existe via Financial v3 homologado (404 no
 * sandbox): tudo aqui e ESTIMATIVA congelada por pedido, formula v2 do Plano
 * Entrega Flex. Errar esta formula mente para o dono sobre a margem — por
 * isso os testes cobrem exatamente os casos em que "quase certo" passaria
 * despercebido: arredondamento, ausencia que nao pode virar zero, comissao
 * que muda conforme QUEM entrega e taxa de pagamento que so existe no pedido
 * prepago.
 */
describe('computeChannelFinance (v2)', () => {
  const base: ChannelOrderPayload = {
    totalCents: 10_000,
    deliveryFeeCents: 1_000,
    pendingCents: 0,
    deliveredBy: 'MERCHANT',
  };
  const FLEX = rates({
    commissionBps: 1_200,
    commissionBpsIfoodDelivery: 2_300,
    paymentFeeBps: 320,
  });

  it('entrega propria: comissao de 12% sobre o BRUTO e taxa de entrega fica na casa', () => {
    const finance = computeChannelFinance(base, FLEX);
    expect(finance.commissionCents).toBe(1_200);
    expect(finance.commissionBpsApplied).toBe(1_200);
    // Prepago: taxa de pagamento 3,2% de 10000 = 320.
    expect(finance.paymentFeeCents).toBe(320);
    expect(finance.paymentFeeBpsApplied).toBe(320);
    // Liquido = 10000 - 1200 - 320 (a taxa de entrega e receita da casa).
    expect(finance.netCents).toBe(8_480);
    expect(finance.grossCents).toBe(10_000);
    expect(finance.deliveryFeeCents).toBe(1_000);
    expect(finance.financeSource).toBe('ESTIMATE');
  });

  it('entrega do parceiro: usa commissionBpsIfoodDelivery e desconta a taxa do liquido', () => {
    const finance = computeChannelFinance(
      { ...base, deliveredBy: 'IFOOD' },
      FLEX,
    );
    // 23% de 10000 = 2300, sobre o BRUTO (formula v2).
    expect(finance.commissionCents).toBe(2_300);
    expect(finance.commissionBpsApplied).toBe(2_300);
    // Liquido = 10000 - 2300 - 320 - 1000 (taxa de entrega e do parceiro).
    expect(finance.netCents).toBe(6_380);
    // A taxa segue registrada como informacao, mesmo nao sendo receita.
    expect(finance.deliveryFeeCents).toBe(1_000);
  });

  it('so a comissao de entrega propria configurada: pedido do parceiro fica sem estimativa', () => {
    // Configurar UM lado nao inventa o outro: a comissao muda de fato.
    const finance = computeChannelFinance(
      { ...base, deliveredBy: 'IFOOD' },
      rates({ commissionBps: 1_200 }),
    );
    expect(finance.commissionCents).toBeNull();
    expect(finance.netCents).toBeNull();
  });

  it('arredonda com Math.round quando os bps nao dividem redondo', () => {
    // 12,5% de R$ 49,99 = 624,875 centavos. Truncar daria 624 e roubaria um
    // centavo de CADA pedido; round da 625.
    const finance = computeChannelFinance(
      { totalCents: 4_999, deliveredBy: 'MERCHANT', pendingCents: 500 },
      rates({ commissionBps: 1_250 }),
    );
    expect(finance.commissionCents).toBe(625);
    // Nao-prepago: taxa de pagamento ZERO real, liquido fecha.
    expect(finance.paymentFeeCents).toBe(0);
    expect(finance.netCents).toBe(4_999 - 625);
  });

  it('comissao NAO configurada vira null, nunca zero', () => {
    const finance = computeChannelFinance(base, rates({ paymentFeeBps: 320 }));
    // Zero diria "canal sem taxa"; null diz "configure a comissao". A
    // diferenca e exatamente a margem que o dono nao esta vendo.
    expect(finance.commissionCents).toBeNull();
    expect(finance.commissionBpsApplied).toBeNull();
    // Liquido sem comissao seria chute apresentado como numero.
    expect(finance.netCents).toBeNull();
    // O que o payload informou continua congelado.
    expect(finance.grossCents).toBe(10_000);
    expect(finance.deliveryFeeCents).toBe(1_000);
    expect(finance.prepaid).toBe(true);
    // A taxa de pagamento configurada segue calculada normalmente.
    expect(finance.paymentFeeCents).toBe(320);
  });

  it('comissao 0% e um valor CONFIGURADO: calcula zero, nao null', () => {
    const finance = computeChannelFinance(
      base,
      rates({ commissionBps: 0, paymentFeeBps: 0 }),
    );
    expect(finance.commissionCents).toBe(0);
    expect(finance.commissionBpsApplied).toBe(0);
    expect(finance.paymentFeeCents).toBe(0);
    expect(finance.netCents).toBe(10_000);
  });

  it('pedido prepago SEM paymentFeeBps configurado: taxa null, nunca zero em silencio', () => {
    const finance = computeChannelFinance(
      base,
      rates({ commissionBps: 1_200 }),
    );
    expect(finance.paymentFeeCents).toBeNull();
    expect(finance.paymentFeeBpsApplied).toBeNull();
    // Liquido exige as TRES parcelas conhecidas: sem a taxa de pagamento o
    // numero sairia maior que o real — melhor nenhum numero que um errado.
    expect(finance.netCents).toBeNull();
    expect(finance.commissionCents).toBe(1_200);
  });

  it('pedido NAO prepago: taxa de pagamento ZERO real mesmo com bps configurado', () => {
    const finance = computeChannelFinance(
      { ...base, pendingCents: 10_000 },
      FLEX,
    );
    // O parceiro so cobra a taxa no pagamento pelo app.
    expect(finance.paymentFeeCents).toBe(0);
    expect(finance.paymentFeeBpsApplied).toBeNull();
    expect(finance.netCents).toBe(10_000 - 1_200);
  });

  it('prepaid desconhecido: taxa de pagamento null e liquido null', () => {
    const finance = computeChannelFinance(
      { totalCents: 10_000, deliveredBy: 'MERCHANT' },
      FLEX,
    );
    // "Nao sei se foi pago no app" nao pode virar nem taxa nem isencao.
    expect(finance.prepaid).toBeNull();
    expect(finance.paymentFeeCents).toBeNull();
    expect(finance.netCents).toBeNull();
    expect(finance.commissionCents).toBe(1_200);
  });

  it('total nao informado: nada de estimar sobre o vazio', () => {
    const finance = computeChannelFinance(
      { deliveredBy: 'MERCHANT', pendingCents: 500 },
      FLEX,
    );
    expect(finance.grossCents).toBeNull();
    expect(finance.commissionCents).toBeNull();
    expect(finance.netCents).toBeNull();
    expect(finance.prepaid).toBe(false);
    // Nao-prepago continua taxa zero real: e fato do pagamento, nao do total.
    expect(finance.paymentFeeCents).toBe(0);
  });

  it('total zero e valido e produz comissao, taxa e liquido zero', () => {
    const finance = computeChannelFinance(
      { totalCents: 0, deliveredBy: 'MERCHANT', pendingCents: 0 },
      FLEX,
    );
    expect(finance.grossCents).toBe(0);
    expect(finance.commissionCents).toBe(0);
    expect(finance.paymentFeeCents).toBe(0);
    expect(finance.netCents).toBe(0);
  });

  it('sonda do Financial v3: comissao e taxa de pagamento incidem sobre a SACOLA, e o liquido bate com o saleBalance do parceiro', () => {
    // Pedido REAL da sonda (sandbox, 22/08/2026): sacola 59,80; cupom de
    // 10,00 do IFOOD; taxa de servico 0,99 (do iFood); cliente pagou 50,79.
    // O parceiro publicou ORDER_COMMISSION -7,18, PAYMENT_TRANSACTION_FEE
    // -1,91 e saleBalance 50,71. Sobre o total PAGO (formula antiga) a
    // comissao daria 6,09 e a taxa 1,63 — 1,36 de divergencia em cada pedido
    // com cupom.
    const finance = computeChannelFinance(
      {
        totalCents: 5_079,
        subTotalCents: 5_980,
        additionalFeesCents: 99,
        benefitsCents: 1_000,
        benefits: [
          { valueCents: 1_000, sponsor: 'IFOOD', description: 'cupom' },
        ],
        deliveryFeeCents: 0,
        pendingCents: 0,
        deliveredBy: 'MERCHANT',
      },
      FLEX,
    );
    expect(finance.grossCents).toBe(5_079);
    expect(finance.commissionCents).toBe(718);
    expect(finance.paymentFeeCents).toBe(191);
    // 5980 - 0 (cupom e do iFood) - 718 - 191 = 5071 = saleBalance.
    expect(finance.netCents).toBe(5_071);
  });

  it('cupom patrocinado pela LOJA sai do liquido; do iFood nao', () => {
    const merchantCoupon = computeChannelFinance(
      {
        totalCents: 4_980,
        subTotalCents: 5_980,
        benefitsCents: 1_000,
        benefits: [
          {
            valueCents: 1_000,
            sponsor: 'MERCHANT',
            description: 'cupom da casa',
          },
        ],
        pendingCents: 0,
        deliveredBy: 'MERCHANT',
      },
      FLEX,
    );
    // Comissao e taxa seguem sobre a sacola cheia (o parceiro comissiona
    // antes do desconto da loja); o cupom da loja e desconto do liquido.
    expect(merchantCoupon.commissionCents).toBe(718);
    expect(merchantCoupon.paymentFeeCents).toBe(191);
    expect(merchantCoupon.netCents).toBe(5_980 - 1_000 - 718 - 191);

    // Dialeto em portugues e caixa baixa tambem sao a loja.
    expect(
      merchantSponsoredBenefitsCents({
        benefits: [
          { valueCents: 300, sponsor: 'loja' },
          { valueCents: 700, sponsor: 'IFOOD' },
          { valueCents: 50, sponsor: null },
        ],
      }),
    ).toBe(300);
    // Sem `benefits[]` no payload: null (nao sabemos), nunca zero afirmado.
    expect(merchantSponsoredBenefitsCents({})).toBeNull();
  });

  it('sem sacola no payload, a base cai para o total pago (fallback explicito)', () => {
    const finance = computeChannelFinance(
      { totalCents: 5_079, pendingCents: 0, deliveredBy: 'MERCHANT' },
      FLEX,
    );
    expect(finance.commissionCents).toBe(Math.round((5_079 * 1_200) / 10_000));
    expect(finance.netCents).toBe(5_079 - 609 - 163);
  });

  it('pendingCents zero = pago no app; positivo = cobrar na entrega', () => {
    expect(
      computeChannelFinance({ ...base, pendingCents: 0 }, rates()).prepaid,
    ).toBe(true);
    expect(
      computeChannelFinance({ ...base, pendingCents: 2_500 }, rates()).prepaid,
    ).toBe(false);
  });

  it('parceiro entregando sem taxa informada: liquido null, nunca "entrega gratis"', () => {
    const finance = computeChannelFinance(
      {
        totalCents: 10_000,
        deliveredBy: 'IFOOD',
        deliveryFeeCents: null,
        pendingCents: 500,
      },
      rates({ commissionBpsIfoodDelivery: 1_000 }),
    );
    // A taxa de entrega do parceiro SAI do liquido. Desconhecida e uma
    // parcela faltando: `?? 0` afirmaria entrega gratis e inflaria o numero
    // que o dono le como margem.
    expect(finance.commissionCents).toBe(1_000);
    expect(finance.netCents).toBeNull();
    expect(finance.deliveryFeeCents).toBeNull();
  });

  it('parceiro entregando com taxa ZERO: valor real, liquido normal', () => {
    const finance = computeChannelFinance(
      {
        totalCents: 10_000,
        deliveredBy: 'IFOOD',
        deliveryFeeCents: 0,
        pendingCents: 500,
      },
      rates({ commissionBpsIfoodDelivery: 1_000 }),
    );
    expect(finance.deliveryFeeCents).toBe(0);
    expect(finance.netCents).toBe(9_000);
  });

  it('bps invalido passado direto e tratado como nao configurado', () => {
    // Guarda dupla: mesmo que um chamador pule readChannelFinanceRates, lixo
    // nao pode virar taxa.
    expect(
      computeChannelFinance(base, rates({ commissionBps: 12.5 }))
        .commissionCents,
    ).toBeNull();
    expect(
      computeChannelFinance(base, rates({ commissionBps: -1 })).commissionCents,
    ).toBeNull();
    expect(
      computeChannelFinance(base, rates({ commissionBps: 5_001 }))
        .commissionCents,
    ).toBeNull();
    expect(
      computeChannelFinance(base, rates({ paymentFeeBps: 12.5 }))
        .paymentFeeCents,
    ).toBeNull();
  });
});

describe('readChannelFinanceRates / readCommissionBps', () => {
  it('le as tres taxas, cada uma falhando para null separadamente', () => {
    expect(
      readChannelFinanceRates({
        commissionBps: 1_200,
        commissionBpsIfoodDelivery: 2_300,
        paymentFeeBps: 320,
      }),
    ).toEqual({
      commissionBps: 1_200,
      commissionBpsIfoodDelivery: 2_300,
      paymentFeeBps: 320,
    });
    expect(readChannelFinanceRates({ commissionBps: 1_200 })).toEqual({
      commissionBps: 1_200,
      commissionBpsIfoodDelivery: null,
      paymentFeeBps: null,
    });
  });

  it('aceita inteiro entre 0 e 5000', () => {
    expect(readCommissionBps({ commissionBps: 1_200 })).toBe(1_200);
    expect(readCommissionBps({ commissionBps: 0 })).toBe(0);
    expect(readCommissionBps({ commissionBps: 5_000 })).toBe(5_000);
  });

  it('rejeita tudo que nao e um bps utilizavel — falhar para null e seguro', () => {
    expect(readCommissionBps({})).toBeNull();
    expect(readCommissionBps(null)).toBeNull();
    expect(readCommissionBps(undefined)).toBeNull();
    expect(readCommissionBps([])).toBeNull();
    expect(readCommissionBps({ commissionBps: '1200' })).toBeNull();
    expect(readCommissionBps({ commissionBps: 12.5 })).toBeNull();
    expect(readCommissionBps({ commissionBps: -1 })).toBeNull();
    // Acima de 50% e erro de digitacao, nao configuracao.
    expect(readCommissionBps({ commissionBps: 5_001 })).toBeNull();
    expect(readCommissionBps({ commissionBps: Number.NaN })).toBeNull();
    expect(
      readChannelFinanceRates({ paymentFeeBps: '320' }).paymentFeeBps,
    ).toBeNull();
  });
});

/**
 * Logistica do pedido de canal: identidade lida do payload e linha do tempo
 * dos eventos DELIVERY. O que os testes protegem: dedupe (o polling reentrega
 * a mesma pagina), teto de 50, case por FULLCODE confirmado e o motoboy vindo
 * do ULTIMO ASSIGN_DRIVER (o parceiro realoca entregador).
 */
describe('extractChannelLogisticsIdentity', () => {
  it('le pickupCode, localizador e deliveredBy do payload canonico', () => {
    expect(
      extractChannelLogisticsIdentity({
        pickupCode: '1234',
        customerPhoneLocalizer: '87654321',
        deliveredBy: 'IFOOD',
      }),
    ).toEqual({
      pickupCode: '1234',
      customerPhoneLocalizer: '87654321',
      deliveredBy: 'IFOOD',
    });
  });

  it('string vazia e ausencia, nao valor', () => {
    expect(
      extractChannelLogisticsIdentity({
        pickupCode: '  ',
        customerPhoneLocalizer: '',
        deliveredBy: undefined,
      }),
    ).toEqual({
      pickupCode: null,
      customerPhoneLocalizer: null,
      deliveredBy: null,
    });
  });
});

describe('extractLogisticsEvents', () => {
  it('aceita logisticsEvents e deliveryEvents, com at ou createdAt', () => {
    const viaLogistics = extractLogisticsEvents({
      logisticsEvents: [
        { fullCode: 'ASSIGN_DRIVER', at: '2026-07-31T12:00:00.000Z' },
      ],
    });
    const viaDelivery = extractLogisticsEvents({
      deliveryEvents: [
        { fullCode: 'COLLECTED', createdAt: '2026-07-31T12:05:00.000Z' },
      ],
    });
    expect(viaLogistics).toEqual([
      { fullCode: 'ASSIGN_DRIVER', at: '2026-07-31T12:00:00.000Z' },
    ]);
    expect(viaDelivery).toEqual([
      { fullCode: 'COLLECTED', at: '2026-07-31T12:05:00.000Z' },
    ]);
  });

  it('descarta fullCode fora do grupo DELIVERY confirmado e entrada sem instante', () => {
    // Case por FULLCODE confirmado: um evento desconhecido do parceiro nao
    // pode entrar na linha do tempo como se fosse entendido.
    expect(
      extractLogisticsEvents({
        logisticsEvents: [
          { fullCode: 'PLACED', at: '2026-07-31T12:00:00.000Z' },
          { fullCode: 'ASSIGN_DRIVER' },
          { fullCode: 'ASSIGN_DRIVER', at: 'nao-e-data' },
        ],
      }),
    ).toEqual([]);
  });

  it('enxuga o metadata para as chaves conhecidas', () => {
    const events = extractLogisticsEvents({
      logisticsEvents: [
        {
          fullCode: 'ASSIGN_DRIVER',
          at: '2026-07-31T12:00:00.000Z',
          metadata: {
            workerName: 'Joao',
            workerVehicleType: 'MOTORCYCLE',
            deliveryId: 'd-1',
            corpoGigante: 'x'.repeat(10_000),
          },
        },
      ],
    });
    expect(events[0].metadata).toEqual({
      workerName: 'Joao',
      workerVehicleType: 'MOTORCYCLE',
      deliveryId: 'd-1',
    });
  });
});

describe('mergeLogisticsTimeline', () => {
  const event = (
    fullCode: string,
    at: string,
    metadata?: Record<string, string>,
  ): ChannelLogisticsEvent => ({
    fullCode,
    at,
    ...(metadata ? { metadata } : {}),
  });

  it('append com dedupe por fullCode+at: reentrega do polling nao dobra a historia', () => {
    const first = mergeLogisticsTimeline(null, [
      event('ASSIGN_DRIVER', '2026-07-31T12:00:00.000Z'),
    ]);
    expect(first.changed).toBe(true);
    const second = mergeLogisticsTimeline(first.timeline, [
      event('ASSIGN_DRIVER', '2026-07-31T12:00:00.000Z'),
    ]);
    expect(second.changed).toBe(false);
    expect(second.timeline).toHaveLength(1);
  });

  it('ordena por instante e corta nos MAIS RECENTES ao passar de 50', () => {
    const many = Array.from({ length: MAX_LOGISTICS_EVENTS + 5 }, (_, i) =>
      event(
        'GOING_TO_ORIGIN',
        new Date(Date.UTC(2026, 6, 31, 12, 0, i)).toISOString(),
      ),
    );
    const merged = mergeLogisticsTimeline(null, many);
    expect(merged.timeline).toHaveLength(MAX_LOGISTICS_EVENTS);
    // O fim da entrega importa mais que o comeco: os cortados sao os antigos.
    expect(merged.timeline[0].at).toBe(
      new Date(Date.UTC(2026, 6, 31, 12, 0, 5)).toISOString(),
    );
  });

  it('tolera Json antigo com formato inesperado sem quebrar', () => {
    const merged = mergeLogisticsTimeline(
      [{ qualquer: 'coisa' }, 'texto', null],
      [event('COLLECTED', '2026-07-31T12:10:00.000Z')],
    );
    expect(merged.timeline).toEqual([
      { fullCode: 'COLLECTED', at: '2026-07-31T12:10:00.000Z' },
    ]);
  });
});

describe('courierFromTimeline', () => {
  it('usa o ULTIMO ASSIGN_DRIVER: realocacao troca o motoboy exibido', () => {
    const courier = courierFromTimeline([
      {
        fullCode: 'ASSIGN_DRIVER',
        at: '2026-07-31T12:00:00.000Z',
        metadata: { workerName: 'Joao', workerVehicleType: 'MOTORCYCLE' },
      },
      {
        fullCode: 'DELIVERY_DRIVER_DEALLOCATED',
        at: '2026-07-31T12:05:00.000Z',
      },
      {
        fullCode: 'ASSIGN_DRIVER',
        at: '2026-07-31T12:10:00.000Z',
        metadata: { workerName: 'Maria', workerPhotoUrl: 'https://cdn/x.jpg' },
      },
    ]);
    expect(courier).toEqual({
      name: 'Maria',
      vehicleType: null,
      photoUrl: 'https://cdn/x.jpg',
    });
  });

  it('sem ASSIGN_DRIVER com nome, sem motoboy — nunca inventa', () => {
    expect(
      courierFromTimeline([
        { fullCode: 'ASSIGN_DRIVER', at: '2026-07-31T12:00:00.000Z' },
      ]),
    ).toBeNull();
    expect(courierFromTimeline([])).toBeNull();
  });

  it('DEALLOCATED sem novo ASSIGN_DRIVER zera o motoboy vigente', () => {
    // Manter o Joao na tela depois da desalocacao entregaria a sacola a quem
    // nao e mais o entregador do pedido.
    expect(
      courierFromTimeline([
        {
          fullCode: 'ASSIGN_DRIVER',
          at: '2026-07-31T12:00:00.000Z',
          metadata: { workerName: 'Joao' },
        },
        {
          fullCode: 'DELIVERY_DRIVER_DEALLOCATED',
          at: '2026-07-31T12:05:00.000Z',
        },
      ]),
    ).toBeNull();
  });
});

describe('groupLogisticsEventsByOrder (ponte polling -> vinculo)', () => {
  it('agrupa os eventos DELIVERY do polling por pedido, ja saneados', () => {
    const grouped = groupLogisticsEventsByOrder([
      // Shape do IfoodPolledEvent: createdAt no lugar de `at`.
      {
        id: 'evt-1',
        code: 'ADR',
        fullCode: 'ASSIGN_DRIVER',
        orderId: 'order-1',
        createdAt: '2026-07-31T12:00:00.000Z',
        metadata: { workerName: 'Maria', workerVehicleType: 'MOTORCYCLE' },
      },
      {
        id: 'evt-2',
        code: 'PLC',
        fullCode: null,
        orderId: 'order-1',
        createdAt: '2026-07-31T11:59:00.000Z',
        metadata: null,
      },
      {
        id: 'evt-3',
        code: '',
        fullCode: 'COLLECTED',
        orderId: 'order-2',
        createdAt: '2026-07-31T12:10:00.000Z',
        metadata: null,
      },
      // Sem orderId nao ha vinculo para alimentar.
      {
        id: 'evt-4',
        code: '',
        fullCode: 'COLLECTED',
        orderId: null,
        createdAt: '2026-07-31T12:11:00.000Z',
        metadata: null,
      },
    ]);
    expect([...grouped.keys()].sort()).toEqual(['order-1', 'order-2']);
    expect(grouped.get('order-1')).toEqual([
      {
        fullCode: 'ASSIGN_DRIVER',
        at: '2026-07-31T12:00:00.000Z',
        metadata: { workerName: 'Maria', workerVehicleType: 'MOTORCYCLE' },
      },
    ]);
    expect(grouped.get('order-2')).toEqual([
      { fullCode: 'COLLECTED', at: '2026-07-31T12:10:00.000Z' },
    ]);
  });

  it('entrada que nao e lista, evento sem instante ou fullCode desconhecido: vazio', () => {
    expect(groupLogisticsEventsByOrder(null).size).toBe(0);
    expect(groupLogisticsEventsByOrder('lixo').size).toBe(0);
    expect(
      groupLogisticsEventsByOrder([
        { fullCode: 'ASSIGN_DRIVER', orderId: 'order-1' },
        {
          fullCode: 'EVENTO_NOVO',
          orderId: 'order-1',
          createdAt: '2026-07-31T12:00:00.000Z',
        },
      ]).size,
    ).toBe(0);
  });
});

/**
 * =====================================================================
 * Homologacao onda 1 — agendamento, exibicao obrigatoria e disputas.
 * =====================================================================
 */
describe('extractChannelSchedule / preparationStartsInFuture', () => {
  it('le orderTiming/scheduledTo/preparationStartAt do payload canonico', () => {
    const schedule = extractChannelSchedule({
      orderTiming: 'SCHEDULED',
      scheduledTo: '2026-08-01T19:00:00.000Z',
      preparationStartAt: '2026-08-01T18:20:00.000Z',
    });
    expect(schedule.orderTiming).toBe('SCHEDULED');
    expect(schedule.scheduledTo?.toISOString()).toBe(
      '2026-08-01T19:00:00.000Z',
    );
    expect(schedule.preparationStartAt?.toISOString()).toBe(
      '2026-08-01T18:20:00.000Z',
    );
  });

  it('campo ausente ou data invalida vira null — nunca inventado', () => {
    const schedule = extractChannelSchedule({
      scheduledTo: 'nao-e-data',
    });
    expect(schedule).toEqual({
      orderTiming: null,
      scheduledTo: null,
      scheduledToEnd: null,
      preparationStartAt: null,
    });
  });

  it('le o FIM da janela (scheduledToEnd) — a comanda imprime a janela inteira', () => {
    const schedule = extractChannelSchedule({
      orderTiming: 'SCHEDULED',
      scheduledTo: '2026-08-01T19:00:00.000Z',
      scheduledToEnd: '2026-08-01T19:30:00.000Z',
    });
    expect(schedule.scheduledToEnd?.toISOString()).toBe(
      '2026-08-01T19:30:00.000Z',
    );
  });

  it('preparationStartsInFuture: futuro true, passado/null false', () => {
    const now = new Date('2026-08-01T18:00:00.000Z');
    expect(
      preparationStartsInFuture(new Date('2026-08-01T18:20:00.000Z'), now),
    ).toBe(true);
    expect(preparationStartsInFuture('2026-08-01T17:59:00.000Z', now)).toBe(
      false,
    );
    // Null = imediato: preparo liberado, o comportamento de sempre.
    expect(preparationStartsInFuture(null, now)).toBe(false);
    expect(preparationStartsInFuture('lixo', now)).toBe(false);
  });
});

describe('extractChannelPaymentContext', () => {
  it('le bandeira, troco, CPF/CNPJ e cupom com patrocinador', () => {
    const detail = extractChannelPaymentContext({
      customerDocument: '12345678901',
      paymentMethodsDetail: [
        {
          method: 'CREDIT',
          brand: 'VISA',
          prepaid: true,
          changeForCents: null,
        },
        { method: 'CASH', brand: null, prepaid: false, changeForCents: 5000 },
      ],
      benefits: [
        { valueCents: 500, sponsor: 'IFOOD', description: 'Cupom' },
        { valueCents: 300, sponsor: 'MERCHANT' },
      ],
    });
    expect(detail.customerDocument).toBe('12345678901');
    expect(detail.paymentContext).toEqual({
      methods: [
        {
          method: 'CREDIT',
          brand: 'VISA',
          prepaid: true,
          changeForCents: null,
        },
        { method: 'CASH', brand: null, prepaid: false, changeForCents: 5000 },
      ],
    });
    expect(detail.benefits).toEqual([
      { valueCents: 500, sponsor: 'IFOOD', description: 'Cupom' },
      { valueCents: 300, sponsor: 'MERCHANT', description: null },
    ]);
  });

  it('payload sem os campos: tudo null — a tela distingue de zero', () => {
    expect(extractChannelPaymentContext({})).toEqual({
      customerDocument: null,
      paymentContext: null,
      benefits: null,
    });
  });

  it('beneficio sem valor e descartado; troco invalido vira null', () => {
    const detail = extractChannelPaymentContext({
      paymentMethodsDetail: [{ method: 'CASH', changeForCents: -1 }],
      benefits: [{ sponsor: 'IFOOD' }, { valueCents: 100, sponsor: 'IFOOD' }],
    });
    expect(detail.paymentContext?.methods[0].changeForCents).toBeNull();
    expect(detail.benefits).toEqual([
      { valueCents: 100, sponsor: 'IFOOD', description: null },
    ]);
  });
});

describe('extractChannelDisputeEvents', () => {
  it('le HANDSHAKE_DISPUTE com metadata integral e prazo', () => {
    const events = extractChannelDisputeEvents([
      {
        id: 'evt-1',
        code: 'HSD',
        fullCode: 'HANDSHAKE_DISPUTE',
        orderId: 'ext-1',
        createdAt: '2026-07-31T12:00:00.000Z',
        metadata: {
          disputeId: 'disp-1',
          action: 'ACCEPT_OR_REJECT',
          expiresAt: '2026-07-31T12:10:00.000Z',
          handshakeType: 'AFTER_DELIVERY',
          extra: { valorMaximo: 1200 },
        },
      },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'DISPUTE',
      externalOrderId: 'ext-1',
      disputeId: 'disp-1',
      action: 'ACCEPT_OR_REJECT',
      scenario: 'AFTER_DELIVERY',
    });
    expect(events[0].expiresAt?.toISOString()).toBe('2026-07-31T12:10:00.000Z');
    // Metadata INTEGRAL: a resposta precisa dos valores permitidos.
    expect(events[0].metadata.extra).toEqual({ valorMaximo: 1200 });
  });

  it('HANDSHAKE_SETTLEMENT vira SETTLEMENT; sem disputeId/orderId descarta', () => {
    const events = extractChannelDisputeEvents([
      {
        fullCode: 'HANDSHAKE_SETTLEMENT',
        orderId: 'ext-1',
        metadata: { disputeId: 'disp-1', status: 'ACCEPTED' },
      },
      { fullCode: 'HANDSHAKE_DISPUTE', orderId: 'ext-2', metadata: {} },
      { fullCode: 'HANDSHAKE_DISPUTE', metadata: { disputeId: 'disp-3' } },
      { fullCode: 'ASSIGN_DRIVER', orderId: 'ext-4', metadata: {} },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('SETTLEMENT');
  });
});

describe('CANCELLATION_REQUEST_FAILED na linha do tempo', () => {
  it('entra na timeline como os eventos DELIVERY (o operador VE a recusa do parceiro)', () => {
    const grouped = groupLogisticsEventsByOrder([
      {
        fullCode: 'CANCELLATION_REQUEST_FAILED',
        orderId: 'order-1',
        createdAt: '2026-07-31T12:00:00.000Z',
        metadata: null,
      },
    ]);
    expect(grouped.get('order-1')).toEqual([
      {
        fullCode: 'CANCELLATION_REQUEST_FAILED',
        at: '2026-07-31T12:00:00.000Z',
      },
    ]);
  });
});

describe('pedidos de cancelamento do polling na linha do tempo', () => {
  it.each([
    'CANCELLATION_REQUESTED',
    'CONSUMER_CANCELLATION_REQUESTED',
    'DELIVERY_CANCELLATION_REQUESTED',
  ])(
    '%s deixa de ser so confirmado: entra na timeline com o motivo do parceiro',
    (fullCode) => {
      const grouped = groupLogisticsEventsByOrder([
        {
          fullCode,
          orderId: 'order-1',
          createdAt: '2026-08-22T12:00:00.000Z',
          metadata: {
            CANCEL_CODE: '501',
            CANCEL_REASON: 'PROBLEMAS DE SISTEMA NA LOJA',
            CANCEL_ORIGIN: 'MERCHANT',
            // Objeto aninhado e descartado: o metadata persistido e ENXUTO.
            CANCELLATION_OCCURRENCE: { restaurant: {} },
          },
        },
      ]);
      expect(grouped.get('order-1')).toEqual([
        {
          fullCode,
          at: '2026-08-22T12:00:00.000Z',
          metadata: {
            CANCEL_CODE: '501',
            CANCEL_REASON: 'PROBLEMAS DE SISTEMA NA LOJA',
            CANCEL_ORIGIN: 'MERCHANT',
          },
        },
      ]);
    },
  );
});

/**
 * A-08: Totem / salao (DINE_IN) nao passa por aceite. Com o PLC isolado na
 * pagina (o CFM do parceiro vem no polling seguinte), o pedido nascia DRAFT
 * com "Aceitar" na fila e a cozinha parada — para um cliente sentado na mesa.
 */
describe('DINE_IN (Totem) nasce confirmado', () => {
  const mappings = new Map([['SKU-PIZZA', 'product-pizza']]);
  const base: ChannelOrderPayload = {
    displayId: '1',
    totalCents: 3_800,
    items: [
      {
        externalRef: 'SKU-PIZZA',
        name: 'Pizza',
        quantity: 1,
        unitPriceCents: 3_800,
      },
    ],
  };

  it('PLC de DINE_IN materializa SENT, sem aguardar aceite', () => {
    const result = planChannelOrderMaterialization(
      { ...base, status: 'PLACED', orderType: 'DINE_IN' },
      mappings,
    );
    expect(result.kind).toBe('PLANNED');
    if (result.kind !== 'PLANNED') return;
    expect(result.plan.order.channel).toBe(OrderChannel.DINE_IN);
    expect(result.plan.order.status).toBe(OrderStatus.SENT);
    expect(result.plan.awaitingAcceptance).toBe(false);
  });

  it('PLC de DELIVERY continua DRAFT aguardando aceite (o gate e SO do DINE_IN)', () => {
    const result = planChannelOrderMaterialization(
      { ...base, status: 'PLACED', orderType: 'DELIVERY' },
      mappings,
    );
    if (result.kind !== 'PLANNED') throw new Error(result.kind);
    expect(result.plan.order.status).toBe(OrderStatus.DRAFT);
    expect(result.plan.awaitingAcceptance).toBe(true);
  });

  it('DINE_IN cancelado na origem continua SKIPPED (nasce morto, nao nasce confirmado)', () => {
    expect(
      planChannelOrderMaterialization(
        { ...base, status: 'CANCELLED', orderType: 'DINE_IN' },
        mappings,
      ),
    ).toEqual({ kind: 'SKIPPED', reason: MATERIALIZATION_REASONS.CANCELLED });
  });
});

/**
 * A-01: a observacao do PEDIDO (extraInfo) chega ao plano em campo proprio,
 * separada da observacao da ENTREGA.
 */
describe('orderObservations no plano', () => {
  const mappings = new Map([['SKU-PIZZA', 'product-pizza']]);
  const base: ChannelOrderPayload = {
    status: 'CONFIRMED',
    items: [
      {
        externalRef: 'SKU-PIZZA',
        name: 'Pizza',
        quantity: 1,
        unitPriceCents: 100,
      },
    ],
  };
  it('copia o texto e separa da observacao da entrega', () => {
    const result = planChannelOrderMaterialization(
      {
        ...base,
        orderObservations: ' Sem talher ',
        deliveryObservations: 'Portao azul',
      },
      mappings,
    );
    if (result.kind !== 'PLANNED') throw new Error(result.kind);
    expect(result.plan.orderObservations).toBe('Sem talher');
    expect(result.plan.delivery.observations).toBe('Portao azul');
  });
  it('ausente/vazio = null', () => {
    const result = planChannelOrderMaterialization(
      { ...base, orderObservations: '  ' },
      mappings,
    );
    if (result.kind !== 'PLANNED') throw new Error(result.kind);
    expect(result.plan.orderObservations).toBeNull();
  });
});

/**
 * A-16: o sandbox ja mandou pedido sem `formattedAddress` e com as partes
 * (rua, numero, cidade) — o pedido nascia sem endereco na nota e na rota.
 */
describe('extractChannelDelivery — endereco montado das partes', () => {
  it('sem formattedAddress monta `rua, numero · complemento · bairro · cidade/UF · CEP`', () => {
    const delivery = extractChannelDelivery({
      deliveryAddress: {
        formatted: null,
        street: 'Rua das Flores',
        number: '123',
        complement: 'Ap 45',
        neighborhood: 'Centro',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01000-000',
      },
    });
    expect(delivery.addressLine).toBe(
      'Rua das Flores, 123 · Ap 45 · Centro · Sao Paulo/SP · 01000-000',
    );
    // Os campos proprios continuam preenchidos (a nota e a rota os usam).
    expect(delivery.complement).toBe('Ap 45');
    expect(delivery.neighborhood).toBe('Centro');
  });

  it('formattedAddress presente VENCE as partes', () => {
    const delivery = extractChannelDelivery({
      deliveryAddress: {
        formatted: 'Rua TESTE, 999',
        street: 'Outra',
        number: '1',
      },
    });
    expect(delivery.addressLine).toBe('Rua TESTE, 999');
  });

  it('parte ausente some com o separador; so a rua ja e linha; nada = null', () => {
    expect(composeAddressLine({ street: 'Rua A', city: 'Cidade' })).toBe(
      'Rua A · Cidade',
    );
    expect(composeAddressLine({ street: 'Rua A' })).toBe('Rua A');
    expect(composeAddressLine({ state: 'SP' })).toBe('SP');
    expect(composeAddressLine({})).toBeNull();
    expect(extractChannelDelivery({}).addressLine).toBeNull();
  });
});

/**
 * A-10: o metadata do CAN (quem cancelou, por que, com que codigo) era
 * descartado no ack. Agora o CANCELLED entra na linha do tempo com o
 * metadata enxuto e o motivo do pedido e composto dele.
 */
describe('CANCELLED na linha do tempo e o motivo composto', () => {
  it('CANCELLED entra na timeline com CANCEL_* e CANCELLATION_OCCURRENCE_TYPE, nada alem', () => {
    const grouped = groupLogisticsEventsByOrder([
      {
        id: 'ev-can',
        code: 'CAN',
        fullCode: 'CANCELLED',
        orderId: 'ext-1',
        createdAt: '2026-08-22T12:00:00Z',
        metadata: {
          CANCEL_ORIGIN: 'CONSUMER',
          CANCEL_CODE: '501',
          CANCEL_REASON: 'Cliente desistiu',
          CANCELLATION_OCCURRENCE_TYPE: 'ORDER_CANCELLED_BY_CONSUMER',
          somethingElse: 'nao entra',
        },
      },
    ]);
    expect(grouped.get('ext-1')).toEqual([
      {
        fullCode: 'CANCELLED',
        at: '2026-08-22T12:00:00.000Z',
        metadata: {
          CANCEL_ORIGIN: 'CONSUMER',
          CANCEL_CODE: '501',
          CANCEL_REASON: 'Cliente desistiu',
          CANCELLATION_OCCURRENCE_TYPE: 'ORDER_CANCELLED_BY_CONSUMER',
        },
      },
    ]);
  });

  it('describePartnerCancellation compoe origem, codigo, ocorrencia e motivo; sem metadata e a frase fixa', () => {
    expect(describePartnerCancellation(null)).toBe(
      'Cancelado no canal pelo parceiro.',
    );
    expect(describePartnerCancellation({})).toBe(
      'Cancelado no canal pelo parceiro.',
    );
    expect(
      describePartnerCancellation({
        CANCEL_ORIGIN: 'CONSUMER',
        CANCEL_CODE: '501',
        CANCEL_REASON: 'Cliente desistiu',
      }),
    ).toBe(
      'Cancelado no canal pelo parceiro (origem: CONSUMER, codigo 501): Cliente desistiu',
    );
    expect(describePartnerCancellation({ CANCEL_ORIGIN: 'IFOOD' })).toBe(
      'Cancelado no canal pelo parceiro (origem: IFOOD).',
    );
  });

  it('latestCancellationMetadata le o ULTIMO CANCELLED da timeline', () => {
    const timeline: ChannelLogisticsEvent[] = [
      { fullCode: 'ASSIGN_DRIVER', at: '2026-08-22T11:00:00.000Z' },
      {
        fullCode: 'CANCELLED',
        at: '2026-08-22T12:00:00.000Z',
        metadata: { CANCEL_ORIGIN: 'MERCHANT' },
      },
    ];
    expect(latestCancellationMetadata(timeline)).toEqual({
      CANCEL_ORIGIN: 'MERCHANT',
    });
    expect(latestCancellationMetadata([])).toBeNull();
  });
});

/**
 * A-05: eventos de STATUS do pedido sem registro — o mais novo por pedido,
 * no mesmo vocabulario de status que o adapter grava no registro.
 */
describe('groupOrderStatusEventsByOrder', () => {
  it('agrupa por pedido e mantem o evento mais NOVO pelo createdAt', () => {
    const grouped = groupOrderStatusEventsByOrder([
      { code: 'CFM', orderId: 'ext-1', createdAt: '2026-08-22T12:05:00Z' },
      { code: 'PLC', orderId: 'ext-1', createdAt: '2026-08-22T12:00:00Z' },
      {
        code: 'CAN',
        orderId: 'ext-2',
        createdAt: '2026-08-22T12:01:00Z',
        metadata: { CANCEL_ORIGIN: 'CONSUMER', other: 'x' },
      },
      { code: 'ADR', fullCode: 'ASSIGN_DRIVER', orderId: 'ext-3' },
      { code: 'KEEPALIVE' },
    ]);
    expect(grouped.get('ext-1')).toEqual({
      code: 'CFM',
      externalStatus: 'CONFIRMED',
      at: '2026-08-22T12:05:00.000Z',
    });
    expect(grouped.get('ext-2')).toEqual({
      code: 'CAN',
      externalStatus: 'CANCELLED',
      at: '2026-08-22T12:01:00.000Z',
      metadata: { CANCEL_ORIGIN: 'CONSUMER' },
    });
    expect(grouped.has('ext-3')).toBe(false);
    expect(grouped.size).toBe(2);
  });

  it('sem createdAt vale a ordem da pagina (o ultimo sobrescreve)', () => {
    const grouped = groupOrderStatusEventsByOrder([
      { code: 'PLC', orderId: 'ext-1' },
      { code: 'CAN', orderId: 'ext-1' },
    ]);
    expect(grouped.get('ext-1')?.externalStatus).toBe('CANCELLED');
    expect(grouped.get('ext-1')?.at).toBeNull();
  });

  it('o vocabulario de status e o MESMO do registro do adapter', () => {
    expect(PARTNER_STATUS_BY_EVENT_CODE).toEqual({
      PLC: 'PLACED',
      CFM: 'CONFIRMED',
      RTP: 'READY',
      DSP: 'DISPATCHED',
      CON: 'CONCLUDED',
      CAN: 'CANCELLED',
    });
    expect(groupOrderStatusEventsByOrder(null).size).toBe(0);
  });
});

/** A-06: relogio do parceiro, nunca inventado. */
describe('extractChannelPartnerCreatedAt', () => {
  it('le o createdAt ISO do payload (com e sem milissegundos)', () => {
    expect(
      extractChannelPartnerCreatedAt({ createdAt: '2026-08-22T12:00:00Z' }),
    ).toEqual(new Date('2026-08-22T12:00:00.000Z'));
  });
  it('ausente ou ilegivel = null', () => {
    expect(extractChannelPartnerCreatedAt({})).toBeNull();
    expect(extractChannelPartnerCreatedAt({ createdAt: 'ontem' })).toBeNull();
    expect(extractChannelPartnerCreatedAt({ createdAt: '' })).toBeNull();
  });
});
