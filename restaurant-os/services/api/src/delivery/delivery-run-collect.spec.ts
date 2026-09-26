// `delivery.dto.ts` usa decoradores do class-validator: sem isto o import
// morre em `Reflect.getMetadata is not a function` antes do primeiro caso.
import 'reflect-metadata';
import {
  buildCollectSummary,
  buildDeliveryRunDto,
  deriveRunPhase,
  legacyRunHead,
  legacyRunKey,
  parseRunKey,
  RUN_SETTLEMENT_METHODS,
  summaryVersionOf,
  type RunHeadInput,
  type RunStopInput,
} from './delivery-run-collect';
import { DELIVERY_PAYMENT_METHODS } from './delivery.dto';

/**
 * O RESUMO DO RECOLHIMENTO, provado sem banco.
 *
 * A conta que este arquivo fixa e a que o operador ve no botao "Recolher" e a
 * que o comando recomputa sob trava antes de gravar um centavo. Cada caso aqui
 * e uma decisao do produto escrita como numero: o fundo de troco volta na
 * especie e nunca vira receita; cartao e pix nao entram na gaveta; o que o
 * sistema nao sabe e `null`, nao zero; parada cancelada nao cobra; parada ja
 * acertada nao se repete.
 */

const SAIDA = new Date('2026-09-26T18:00:00.000Z');

function stop(
  overrides: Partial<RunStopInput> & { deliveryId: string },
): RunStopInput {
  return {
    routeSeq: null,
    status: 'DELIVERED',
    settledAt: null,
    returnedAt: null,
    courierReportedReturnAt: null,
    returnDueAt: null,
    paymentStatus: 'PENDING',
    paymentMethod: null,
    totalCents: 0,
    amountReceivedCents: null,
    changeCents: 0,
    courierDeclaredPaymentMethod: null,
    courierDeclaredTenderedCents: null,
    bill: null,
    ticket: null,
    requiresCode: false,
    partnerPrepaid: false,
    ...overrides,
  };
}

function head(overrides: Partial<RunHeadInput> = {}): RunHeadInput {
  return {
    id: 'run-1',
    version: 3,
    courierId: 'courier-1',
    dispatchedAt: SAIDA,
    changeFundCents: null,
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    ...overrides,
  };
}

/** A em dinheiro: conta de R$ 70, nota de R$ 100 combinada no pedido publico. */
const A_DINHEIRO = stop({
  deliveryId: 'a',
  routeSeq: 1,
  totalCents: 7_000,
  bill: { totalCents: 7_000, paidCents: 0 },
  ticket: { paymentIntent: 'CASH_ON_DELIVERY', cashTenderedCents: 10_000 },
});
/** B paga online, comprovada pela conta sem saldo. */
const B_ONLINE = stop({
  deliveryId: 'b',
  routeSeq: 2,
  totalCents: 5_000,
  paymentStatus: 'PREPAID',
  bill: { totalCents: 5_000, paidCents: 5_000 },
  ticket: { paymentIntent: 'PIX_ONLINE', cashTenderedCents: null },
});

describe('a especie esperada no retorno', () => {
  it('fundo 30 + A dinheiro 70 com nota 100 + B 50 online = 100 na mao do motoboy', () => {
    const { collect, plan } = buildCollectSummary(
      [A_DINHEIRO, B_ONLINE],
      head({ changeFundCents: 3_000 }),
    );

    // O exemplo obrigatorio da frente, numero a numero.
    expect(collect.expectedCashCents).toBe(10_000);
    expect(collect.cashSalesCents).toBe(7_000);
    expect(collect.changeFundCents).toBe(3_000);
    expect(collect.prepaidCents).toBe(5_000);
    expect(collect.electronic).toEqual([]);
    expect(collect.unknown).toEqual([]);
    expect(collect.alreadySettledCents).toBe(0);
    expect(collect.eligible).toBe(true);
    expect(collect.blockers).toEqual([]);

    // A parcela que vira `ExternalPaymentRecord`: 70 recebidos, nota de 100,
    // troco de 30 — e o troco saiu do fundo, por isso o fundo volta inteiro.
    expect(plan.find((item) => item.deliveryId === 'a')).toMatchObject({
      kind: 'CASH',
      remainingCents: 7_000,
      parts: [
        {
          method: 'CASH',
          amountCents: 7_000,
          tenderedCents: 10_000,
          changeCents: 3_000,
        },
      ],
    });
    expect(plan.find((item) => item.deliveryId === 'b')).toMatchObject({
      kind: 'PREPAID',
      remainingCents: 0,
      parts: [],
    });
  });

  it('sem fundo registrado a especie e so a receita — e o fundo devolvido e zero, nao nulo', () => {
    const { collect } = buildCollectSummary([A_DINHEIRO, B_ONLINE], head());
    expect(collect.expectedCashCents).toBe(7_000);
    expect(collect.changeFundCents).toBe(0);
  });

  it('a nota DECLARADA pelo motoboy vence a combinada no pedido', () => {
    const { plan } = buildCollectSummary(
      [{ ...A_DINHEIRO, courierDeclaredTenderedCents: 8_000 }],
      head(),
    );
    expect(plan[0].parts[0]).toEqual({
      method: 'CASH',
      amountCents: 7_000,
      tenderedCents: 8_000,
      changeCents: 1_000,
    });
  });

  it('nota menor que o saldo nao e aceita como nota: a parcela trava no saldo, sem troco', () => {
    const { plan, collect } = buildCollectSummary(
      [{ ...A_DINHEIRO, courierDeclaredTenderedCents: 5_000 }],
      head(),
    );
    expect(plan[0].parts[0]).toEqual({
      method: 'CASH',
      amountCents: 7_000,
      tenderedCents: 7_000,
      changeCents: 0,
    });
    expect(collect.expectedCashCents).toBe(7_000);
  });

  it('pagamento parcial na conta durante a viagem reduz o esperado', () => {
    const { collect } = buildCollectSummary(
      [{ ...A_DINHEIRO, bill: { totalCents: 7_000, paidCents: 3_000 } }],
      head({ changeFundCents: 3_000 }),
    );
    expect(collect.cashSalesCents).toBe(4_000);
    expect(collect.expectedCashCents).toBe(7_000);
  });
});

describe('o que nao e especie', () => {
  it('cartao/pix/vale entram em electronic e nunca somam na especie', () => {
    const pix = stop({
      deliveryId: 'p',
      totalCents: 4_000,
      bill: { totalCents: 4_000, paidCents: 0 },
      ticket: { paymentIntent: 'PIX_ON_DELIVERY', cashTenderedCents: null },
    });
    const vale = stop({
      deliveryId: 'v',
      totalCents: 3_000,
      bill: { totalCents: 3_000, paidCents: 0 },
      paymentMethod: 'VOUCHER',
    });
    const { collect } = buildCollectSummary(
      [A_DINHEIRO, pix, vale],
      head({ changeFundCents: 1_000 }),
    );
    expect(collect.electronic).toEqual([
      {
        deliveryId: 'p',
        method: 'PIX_EXTERNAL',
        cents: 4_000,
        declared: false,
      },
      { deliveryId: 'v', method: 'VOUCHER', cents: 3_000, declared: false },
    ]);
    expect(collect.expectedCashCents).toBe(8_000);
  });

  it('cartao na porta sem dizer credito ou debito e DESCONHECIDO: especie nula e blocker', () => {
    const cartao = stop({
      deliveryId: 'c',
      totalCents: 9_000,
      bill: { totalCents: 9_000, paidCents: 0 },
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashTenderedCents: null },
    });
    const { collect } = buildCollectSummary([A_DINHEIRO, cartao], head());

    // NULO E NULO: o sistema nao afirma um numero que nao sabe, nem para a
    // parte que sabe — o total da gaveta depende da parada desconhecida.
    expect(collect.expectedCashCents).toBeNull();
    expect(collect.cashSalesCents).toBe(7_000);
    expect(collect.unknown).toEqual([
      { deliveryId: 'c', remainingCents: 9_000 },
    ]);
    expect(collect.blockers).toEqual([
      expect.objectContaining({ code: 'PAYMENT_UNKNOWN', deliveryId: 'c' }),
    ]);
    // Desconhecido NAO tira a elegibilidade: e a excecao que o proprio
    // recolhimento resolve, com `resolutions`.
    expect(collect.eligible).toBe(true);
  });

  it('a declaracao do motoboy resolve o cartao, e fica marcada como declarada', () => {
    const cartao = stop({
      deliveryId: 'c',
      totalCents: 9_000,
      bill: { totalCents: 9_000, paidCents: 0 },
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashTenderedCents: null },
      courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
    });
    const { collect } = buildCollectSummary([cartao], head());
    expect(collect.unknown).toEqual([]);
    expect(collect.electronic).toEqual([
      {
        deliveryId: 'c',
        method: 'DEBIT_MACHINE',
        cents: 9_000,
        declared: true,
      },
    ]);
    expect(collect.expectedCashCents).toBe(0);
  });

  it('a resolucao do operador entra por cima, mas NAO muda o summaryVersion', () => {
    const cartao = stop({
      deliveryId: 'c',
      totalCents: 9_000,
      bill: { totalCents: 9_000, paidCents: 0 },
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashTenderedCents: null },
    });
    const base = buildCollectSummary([cartao], head());
    const resolved = buildCollectSummary([cartao], head(), {
      resolutions: [
        { deliveryId: 'c', paymentMethod: 'CASH', tenderedCents: 10_000 },
      ],
    });
    expect(resolved.collect.unknown).toEqual([]);
    expect(resolved.collect.expectedCashCents).toBe(9_000);
    expect(resolved.plan[0].parts).toEqual([
      {
        method: 'CASH',
        amountCents: 9_000,
        tenderedCents: 10_000,
        changeCents: 1_000,
      },
    ]);
    // A versao e do que o operador VIU; a resolucao e o que ele decidiu.
    expect(resolved.collect.summaryVersion).toBe(base.collect.summaryVersion);
  });

  it('saldo na porta sem conta e excecao nomeada (NO_ACCOUNT), nunca receita inventada', () => {
    const semConta = stop({
      deliveryId: 's',
      totalCents: 3_000,
      paymentMethod: 'CASH',
    });
    const { collect, plan } = buildCollectSummary([semConta], head());
    expect(plan[0]).toMatchObject({
      kind: 'UNKNOWN',
      unknownReason: 'NO_ACCOUNT',
    });
    expect(collect.expectedCashCents).toBeNull();
  });

  it('pedido de parceiro pago no aplicativo sem conta e pre-pago comprovado', () => {
    const parceiro = stop({
      deliveryId: 'i',
      totalCents: 6_000,
      partnerPrepaid: true,
    });
    const { collect, plan } = buildCollectSummary([parceiro], head());
    expect(plan[0].kind).toBe('PREPAID');
    expect(collect.prepaidCents).toBe(6_000);
    expect(collect.expectedCashCents).toBe(0);
  });

  it('PREPAID com conta em aberto e contradicao, nao dinheiro ignorado', () => {
    const contradicao = stop({
      deliveryId: 'x',
      totalCents: 5_000,
      paymentStatus: 'PREPAID',
      bill: { totalCents: 5_000, paidCents: 0 },
      ticket: { paymentIntent: 'PIX_ONLINE', cashTenderedCents: null },
    });
    const { plan } = buildCollectSummary([contradicao], head());
    expect(plan[0]).toMatchObject({
      kind: 'UNKNOWN',
      unknownReason: 'ONLINE_NOT_CONFIRMED',
    });
  });
});

describe('o que nao entra na conta', () => {
  it('cancelada nao cobra e nao devolve nada', () => {
    const cancelada = stop({
      ...A_DINHEIRO,
      deliveryId: 'z',
      status: 'CANCELLED',
    });
    const { collect, plan } = buildCollectSummary(
      [cancelada],
      head({ changeFundCents: 500 }),
    );
    expect(plan[0].kind).toBe('CANCELLED');
    expect(collect.cashSalesCents).toBe(0);
    expect(collect.expectedCashCents).toBe(500);
    expect(collect.eligible).toBe(true);
  });

  it('ja acertada pelo caminho legado entra em alreadySettledCents e nao se repete', () => {
    const acertada = stop({
      ...A_DINHEIRO,
      deliveryId: 'y',
      settledAt: new Date('2026-09-26T19:00:00.000Z'),
      paymentStatus: 'PAID_AT_DOOR',
      paymentMethod: 'CASH',
      amountReceivedCents: 7_000,
      changeCents: 3_000,
      bill: { totalCents: 7_000, paidCents: 7_000 },
    });
    const { collect, plan } = buildCollectSummary([acertada, B_ONLINE], head());
    expect(plan[0].kind).toBe('SETTLED');
    expect(collect.alreadySettledCents).toBe(7_000);
    expect(collect.cashSalesCents).toBe(0);
    expect(collect.expectedCashCents).toBe(0);
  });
});

describe('o que impede o recolhimento', () => {
  it('parada DISPATCHED e STOP_PENDING: o dinheiro dela ja aparece, a corrida nao fecha', () => {
    const naRua = { ...A_DINHEIRO, status: 'DISPATCHED' as const };
    const { collect, plan } = buildCollectSummary(
      [naRua, B_ONLINE],
      head({ changeFundCents: 3_000 }),
    );
    expect(collect.eligible).toBe(false);
    expect(collect.blockers).toEqual([
      expect.objectContaining({ code: 'STOP_PENDING', deliveryId: 'a' }),
    ]);
    // O operador ve o que vai receber quando a corrida fechar.
    expect(collect.expectedCashCents).toBe(10_000);
    expect(plan[0]).toMatchObject({ kind: 'CASH', pending: true });
  });

  it('entregue com o codigo da porta pendente e CODE_PENDING', () => {
    const semCodigo = { ...A_DINHEIRO, requiresCode: true };
    const { collect } = buildCollectSummary([semCodigo], head());
    expect(collect.eligible).toBe(false);
    expect(collect.blockers).toEqual([
      expect.objectContaining({ code: 'CODE_PENDING', deliveryId: 'a' }),
    ]);
  });

  it('corrida ja recolhida e acertada e ALREADY_COLLECTED; recolhida com acerto PENDENTE continua elegivel', () => {
    const recolhida = buildCollectSummary(
      [B_ONLINE],
      head({ collectedAt: new Date('2026-09-26T20:00:00.000Z') }),
    );
    expect(recolhida.collect.eligible).toBe(false);
    expect(recolhida.collect.blockers).toEqual([
      expect.objectContaining({ code: 'ALREADY_COLLECTED' }),
    ]);

    // Caixa fechado na primeira chamada: o retorno foi registrado e o acerto
    // ficou pendente. A segunda chamada, com o caixa aberto, e a que acerta.
    const pendente = buildCollectSummary(
      [A_DINHEIRO],
      head({
        collectedAt: new Date('2026-09-26T20:00:00.000Z'),
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
      }),
    );
    expect(pendente.collect.eligible).toBe(true);
    expect(pendente.collect.blockers).toEqual([]);
  });
});

describe('summaryVersion: o hash do que o operador viu', () => {
  it('nao depende da ordem das paradas, e muda quando a conta muda', () => {
    const v1 = summaryVersionOf(
      [A_DINHEIRO, B_ONLINE],
      head({ changeFundCents: 3_000 }),
    );
    const v2 = summaryVersionOf(
      [B_ONLINE, A_DINHEIRO],
      head({ changeFundCents: 3_000 }),
    );
    expect(v1).toBe(v2);
    expect(v1).toMatch(/^[0-9a-f]{64}$/u);

    const pagoParcial = summaryVersionOf(
      [
        { ...A_DINHEIRO, bill: { totalCents: 7_000, paidCents: 3_000 } },
        B_ONLINE,
      ],
      head({ changeFundCents: 3_000 }),
    );
    expect(pagoParcial).not.toBe(v1);

    const declarou = summaryVersionOf(
      [{ ...A_DINHEIRO, courierDeclaredTenderedCents: 8_000 }, B_ONLINE],
      head({ changeFundCents: 3_000 }),
    );
    expect(declarou).not.toBe(v1);

    const fundoDiferente = summaryVersionOf(
      [A_DINHEIRO, B_ONLINE],
      head({ changeFundCents: 0 }),
    );
    expect(fundoDiferente).not.toBe(v1);
  });
});

describe('a fase da corrida', () => {
  it('deriva do fechamento, das paradas e da presenca, nesta ordem', () => {
    const paradas = [A_DINHEIRO, B_ONLINE];
    expect(
      deriveRunPhase(head(), [
        { ...A_DINHEIRO, status: 'DISPATCHED' },
        B_ONLINE,
      ]),
    ).toBe('ON_ROUTE');
    expect(deriveRunPhase(head(), paradas)).toBe('RETURNING');
    expect(
      deriveRunPhase(head({ courierReportedReturnAt: SAIDA }), paradas),
    ).toBe('AT_STORE');
    expect(deriveRunPhase(head({ returnedAt: SAIDA }), paradas)).toBe(
      'AT_STORE',
    );
    // Recolhida com acerto pendente: o motoboy esta na loja, falta o caixa.
    expect(
      deriveRunPhase(
        head({
          collectedAt: SAIDA,
          settlementPendingReason: 'CASH_REGISTER_CLOSED',
        }),
        paradas,
      ),
    ).toBe('AT_STORE');
    expect(
      deriveRunPhase(head({ closedAt: SAIDA, returnedAt: SAIDA }), paradas),
    ).toBe('CLOSED');
  });
});

describe('o DTO da corrida', () => {
  it('a corrida legada tem chave `legacy:`, versao zero e tudo derivado das paradas', () => {
    const voltou = new Date('2026-09-26T19:30:00.000Z');
    const dto = buildDeliveryRunDto(legacyRunHead('courier-1', SAIDA), [
      { ...B_ONLINE, returnedAt: voltou, courierReportedReturnAt: voltou },
      { ...A_DINHEIRO, returnDueAt: new Date('2026-09-26T19:00:00.000Z') },
    ]);
    expect(dto.id).toBe(legacyRunKey('courier-1', SAIDA));
    expect(dto.legacy).toBe(true);
    expect(dto.version).toBe(0);
    expect(dto.stopIds).toEqual(['a', 'b']);
    expect(dto.changeFundCents).toBeNull();
    // A presenca e o relato so falam pela corrida quando TODA parada entregue
    // os tem: uma voltou, a outra nao — a corrida nao voltou.
    expect(dto.returnedAt).toBeNull();
    expect(dto.courierReportedReturnAt).toBeNull();
    expect(dto.returnDueAt).toBe('2026-09-26T19:00:00.000Z');
    expect(dto.phase).toBe('RETURNING');
    expect(dto.collect.expectedCashCents).toBe(7_000);
  });

  it('a corrida legada cujo motoboy disse que voltou em TODAS as paradas esta na loja', () => {
    // A cabeca legada e sintetica (carimbos nulos); o relato vem das paradas.
    // A fase tem de ler o MESMO carimbo que o DTO publica — senao a doca ve
    // "voltou · recolher" e a fase diz RETURNING (assimetria de 26/09/2026).
    const voltou = new Date('2026-09-26T19:30:00.000Z');
    const dto = buildDeliveryRunDto(legacyRunHead('courier-1', SAIDA), [
      { ...B_ONLINE, courierReportedReturnAt: voltou },
      { ...A_DINHEIRO, courierReportedReturnAt: voltou },
    ]);
    expect(dto.legacy).toBe(true);
    expect(dto.courierReportedReturnAt).toBe(voltou.toISOString());
    expect(dto.returnedAt).toBeNull();
    expect(dto.phase).toBe('AT_STORE');
  });

  it('a corrida persistida le os fatos da linha dela', () => {
    const dto = buildDeliveryRunDto(
      head({
        changeFundCents: 3_000,
        collectedAt: SAIDA,
        collectionReceiptId: 'cmd-1',
        returnedAt: SAIDA,
        closedAt: SAIDA,
      }),
      [A_DINHEIRO, B_ONLINE],
    );
    expect(dto).toMatchObject({
      id: 'run-1',
      legacy: false,
      version: 3,
      changeFundCents: 3_000,
      collectionReceiptId: 'cmd-1',
      phase: 'CLOSED',
    });
    expect(dto.collect.blockers).toEqual([
      expect.objectContaining({ code: 'ALREADY_COLLECTED' }),
    ]);
  });
});

describe('a chave da corrida', () => {
  it('reconhece o id persistido e a chave legada, e recusa o resto', () => {
    expect(parseRunKey('7e1c3f2a-0b8d-4c2e-9f1a-1234567890ab')).toEqual({
      kind: 'PERSISTED',
      runId: '7e1c3f2a-0b8d-4c2e-9f1a-1234567890ab',
    });
    const legacy = parseRunKey(legacyRunKey('courier-1', SAIDA));
    expect(legacy).toEqual({
      kind: 'LEGACY',
      courierId: 'courier-1',
      dispatchedAt: SAIDA,
    });
    expect(parseRunKey('legacy:courier-1@ontem')).toBeNull();
    expect(parseRunKey('')).toBeNull();
    expect(parseRunKey('id com espaco')).toBeNull();
  });
});

describe('as formas aceitas na porta', () => {
  it('o modulo puro repete exatamente a lista do DTO da baixa', () => {
    expect([...RUN_SETTLEMENT_METHODS].sort()).toEqual(
      [...DELIVERY_PAYMENT_METHODS].sort(),
    );
  });
});
