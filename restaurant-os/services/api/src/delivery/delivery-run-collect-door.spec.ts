import {
  buildCollectSummary,
  summaryVersionOf,
  toRunStopInput,
  type RunStopInput,
  type RunStopRow,
} from './delivery-run-collect';
import type { RunStopDeclarationInput } from './delivery-run-collect-plan';

/**
 * O RECOLHIMENTO LE A DECLARACAO DA PORTA (Entregas V3 4.3, §1.6).
 *
 * O plano puro, caso a caso: a declaracao da tentativa atual vem antes das
 * colunas legadas, a resolucao do operador continua vencendo, e o
 * `NOT_RECEIVED` declarado vira plano SEM resolucao nenhuma (PAY04). O que o
 * banco faz com o plano (a baixa com as partes, a pendencia) esta em
 * `door-payment-commands.integration.spec.ts`.
 */

const FUNDO = {
  changeFundCents: 3_000,
  collectedAt: null,
  settlementPendingReason: null,
};

function parada(extra: Partial<RunStopInput> = {}): RunStopInput {
  return {
    deliveryId: 'A',
    routeSeq: 1,
    status: 'DELIVERED',
    settledAt: null,
    returnedAt: null,
    courierReportedReturnAt: null,
    returnDueAt: null,
    paymentStatus: 'PENDING',
    paymentMethod: null,
    totalCents: 7_000,
    amountReceivedCents: null,
    changeCents: 0,
    courierDeclaredPaymentMethod: null,
    courierDeclaredTenderedCents: null,
    bill: { totalCents: 7_000, paidCents: 0 },
    ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashTenderedCents: null },
    requiresCode: false,
    partnerPrepaid: false,
    declaration: null,
    ...extra,
  };
}

function declaracao(
  extra: Partial<RunStopDeclarationInput> = {},
): RunStopDeclarationInput {
  return {
    id: 'decl-1',
    revision: 1,
    outcome: 'RECEIVED',
    reasonCode: null,
    parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
    receivedCents: 7_000,
    cashAmountCents: 7_000,
    cashTenderedCents: 10_000,
    changeCents: 3_000,
    ...extra,
  };
}

describe('o recolhimento com a declaracao da porta (Entregas V3 4.3)', () => {
  it('V3-PAY02: o split declarado vira as partes da baixa — dinheiro na especie, debito no eletronico, troco da nota', () => {
    const { collect, plan } = buildCollectSummary(
      [
        parada({
          declaration: declaracao({
            parts: [
              { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
              {
                method: 'DEBIT_MACHINE',
                amountCents: 4_000,
                tenderedCents: null,
              },
            ],
            cashAmountCents: 3_000,
            cashTenderedCents: 5_000,
            changeCents: 2_000,
          }),
        }),
      ],
      FUNDO,
    );
    expect(plan[0]).toMatchObject({
      kind: 'ELECTRONIC',
      declared: true,
      remainingCents: 7_000,
      parts: [
        {
          method: 'CASH',
          amountCents: 3_000,
          tenderedCents: 5_000,
          changeCents: 2_000,
        },
        {
          method: 'DEBIT_MACHINE',
          amountCents: 4_000,
          tenderedCents: 4_000,
          changeCents: 0,
        },
      ],
    });
    expect(collect.cashSalesCents).toBe(3_000);
    expect(collect.electronic).toEqual([
      {
        deliveryId: 'A',
        method: 'DEBIT_MACHINE',
        cents: 4_000,
        declared: true,
      },
    ]);
    // O troco de 20 saiu do fundo e a nota de 50 o devolveu: especie = vendas
    // em dinheiro + fundo, nunca o troco como receita.
    expect(collect.expectedCashCents).toBe(3_000 + 3_000);
    expect(collect.unknown).toEqual([]);
  });

  it('V3-PAY01: cartao na porta sem dizer a bandeira era desconhecido; declarado Pix, e eletronico declarado sem resolucao', () => {
    const sem = buildCollectSummary([parada()], FUNDO);
    expect(sem.plan[0]).toMatchObject({
      kind: 'UNKNOWN',
      unknownReason: 'CARD_BRAND_UNKNOWN',
    });
    const com = buildCollectSummary(
      [
        parada({
          declaration: declaracao({
            parts: [
              {
                method: 'PIX_EXTERNAL',
                amountCents: 7_000,
                tenderedCents: null,
              },
            ],
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          }),
        }),
      ],
      FUNDO,
    );
    expect(com.plan[0]).toMatchObject({ kind: 'ELECTRONIC', declared: true });
    expect(com.collect.electronic).toEqual([
      { deliveryId: 'A', method: 'PIX_EXTERNAL', cents: 7_000, declared: true },
    ]);
    expect(com.collect.expectedCashCents).toBe(3_000);
  });

  it('V3-PAY08: dinheiro 70 com nota 100 — a especie esperada e 70 + o fundo de 30', () => {
    const { collect, plan } = buildCollectSummary(
      [parada({ declaration: declaracao() })],
      FUNDO,
    );
    expect(plan[0]).toMatchObject({
      kind: 'CASH',
      parts: [
        {
          method: 'CASH',
          amountCents: 7_000,
          tenderedCents: 10_000,
          changeCents: 3_000,
        },
      ],
    });
    expect(collect.expectedCashCents).toBe(10_000);
    expect(collect.cashSalesCents).toBe(7_000);
  });

  it('V3-PAY04: NOT_RECEIVED declarado planeja NOT_RECEIVED SEM resolucao — nada recebido, nada inventado, nada desconhecido', () => {
    const { collect, plan } = buildCollectSummary(
      [
        parada({
          declaration: declaracao({
            outcome: 'NOT_RECEIVED',
            reasonCode: 'CUSTOMER_REFUSED',
            parts: [],
            receivedCents: 0,
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          }),
        }),
      ],
      FUNDO,
    );
    expect(plan[0]).toMatchObject({
      kind: 'NOT_RECEIVED',
      remainingCents: 7_000,
      parts: [],
      declared: true,
    });
    expect(collect.unknown).toEqual([]);
    expect(collect.blockers).toEqual([]);
    expect(collect.eligible).toBe(true);
    // So o fundo volta: nenhuma venda em dinheiro.
    expect(collect.expectedCashCents).toBe(3_000);
    expect(collect.cashSalesCents).toBe(0);
    expect(collect.electronic).toEqual([]);
  });

  it('PARTIAL e recebimento em parte (4.5, PAY03); soma curta de RECEIVED e UNDERPAID_DECLARED; METHOD_UNKNOWN e NO_METHOD; soma acima do saldo e DOUBLE_PAID (custodia, 4.4)', () => {
    const partial = buildCollectSummary(
      [
        parada({
          declaration: declaracao({
            outcome: 'PARTIAL',
            reasonCode: 'NO_CHANGE',
            parts: [
              { method: 'CASH', amountCents: 3_000, tenderedCents: null },
            ],
            receivedCents: 3_000,
            cashAmountCents: 3_000,
            cashTenderedCents: null,
            changeCents: 0,
          }),
        }),
      ],
      FUNDO,
    );
    /*
     * MUDOU NO 4.5 (PAY03, mudanca de comportamento financeiro): ate o 4.4 o
     * PARTIAL era `UNKNOWN`/`UNDERPAID_DECLARED` e so o operador podia dizer
     * "nao recebido" — os R$ 30 que entraram ficavam fora do razao. Agora a
     * parte dita e recebimento parcial: soma na especie, e o resto (R$ 40)
     * continua devendo, sem desconto.
     */
    expect(partial.plan[0]).toMatchObject({
      kind: 'PARTIAL',
      unknownReason: null,
      remainingCents: 7_000,
      parts: [
        {
          method: 'CASH',
          amountCents: 3_000,
          tenderedCents: 3_000,
          changeCents: 0,
        },
      ],
    });
    expect(partial.collect.unknown).toEqual([]);
    expect(partial.collect.cashSalesCents).toBe(3_000);
    expect(partial.collect.expectedCashCents).toBe(3_000 + 3_000);
    expect(partial.collect.partial).toEqual([
      { deliveryId: 'A', receivedCents: 3_000, openCents: 4_000 },
    ]);
    expect(partial.collect.blockers).toEqual([]);

    // A conta cresceu depois da porta: o recebido nao cobre mais o saldo.
    const curta = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 8_000, paidCents: 0 },
          declaration: declaracao(),
        }),
      ],
      FUNDO,
    );
    expect(curta.plan[0]).toMatchObject({
      kind: 'UNKNOWN',
      unknownReason: 'UNDERPAID_DECLARED',
      declaredTenderedCents: 10_000,
    });

    // Um pagamento chegou na conta depois da porta: a declaracao passa do
    // saldo. Desde o 4.4 o que a conta ainda deve e baixado com a porta e a
    // sobra vai para a custodia (DOUBLE_PAID) — ninguem precisa decidir no
    // recolhimento, e nada vira desconhecido.
    const acima = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 2_000 },
          declaration: declaracao(),
        }),
      ],
      FUNDO,
    );
    expect(acima.plan[0]).toMatchObject({
      kind: 'DOUBLE_PAID',
      remainingCents: 5_000,
      custodyCents: 2_000,
      unknownReason: null,
    });
    expect(acima.collect.blockers).toEqual([]);
    expect(acima.collect.unknown).toEqual([]);

    const semForma = buildCollectSummary(
      [
        parada({
          declaration: declaracao({
            outcome: 'METHOD_UNKNOWN',
            parts: [],
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          }),
        }),
      ],
      FUNDO,
    );
    expect(semForma.plan[0]).toMatchObject({
      kind: 'UNKNOWN',
      unknownReason: 'NO_METHOD',
    });
  });

  it('a resolucao do operador continua vencendo a declaracao (D2), e o pre-pago comprovado vem antes das duas', () => {
    const resolvida = buildCollectSummary(
      [
        parada({
          declaration: declaracao({
            outcome: 'NOT_RECEIVED',
            parts: [],
            receivedCents: 0,
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          }),
        }),
      ],
      FUNDO,
      {
        resolutions: [{ deliveryId: 'A', paymentMethod: 'CREDIT_MACHINE' }],
      },
    );
    expect(resolvida.plan[0]).toMatchObject({
      kind: 'ELECTRONIC',
      parts: [{ method: 'CREDIT_MACHINE', amountCents: 7_000 }],
    });

    const paga = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 7_000 },
          declaration: declaracao(),
        }),
      ],
      FUNDO,
    );
    // PAY07 (dinheiro declarado + pago online): desde o 4.4 o pre-pago
    // comprovado com dinheiro declarado e DOUBLE_PAID — o dinheiro vai todo
    // para a custodia, e a prova de pagamento continua vindo antes da
    // resolucao do operador.
    expect(paga.plan[0]).toMatchObject({
      kind: 'DOUBLE_PAID',
      remainingCents: 0,
      parts: [],
      custodyCents: 7_000,
    });
  });

  it('a declaracao vem ANTES das colunas legadas: a projecao de compatibilidade nunca decide sozinha', () => {
    const { plan } = buildCollectSummary(
      [
        parada({
          // A projecao da revisao 1 (credito)...
          courierDeclaredPaymentMethod: 'CREDIT_MACHINE',
          // ...e a revisao 2, corrigida para debito.
          declaration: declaracao({
            revision: 2,
            parts: [
              {
                method: 'DEBIT_MACHINE',
                amountCents: 7_000,
                tenderedCents: null,
              },
            ],
            cashAmountCents: 0,
            cashTenderedCents: null,
            changeCents: 0,
          }),
        }),
      ],
      FUNDO,
    );
    expect(plan[0].parts).toEqual([
      {
        method: 'DEBIT_MACHINE',
        amountCents: 7_000,
        tenderedCents: 7_000,
        changeCents: 0,
      },
    ]);
  });

  it('summaryVersion v2: a correcao da declaracao (id ou revisao) muda o hash; sem declaracao ele e estavel', () => {
    const base = summaryVersionOf([parada()], FUNDO);
    expect(summaryVersionOf([parada()], FUNDO)).toBe(base);
    const r1 = summaryVersionOf([parada({ declaration: declaracao() })], FUNDO);
    const r2 = summaryVersionOf(
      [parada({ declaration: declaracao({ revision: 2 }) })],
      FUNDO,
    );
    const outra = summaryVersionOf(
      [parada({ declaration: declaracao({ id: 'decl-2' }) })],
      FUNDO,
    );
    expect(new Set([base, r1, r2, outra]).size).toBe(4);
  });

  it('toRunStopInput: so a declaracao da TENTATIVA ATUAL vale, e uma linha ilegivel e nula', () => {
    const linha = (
      attemptNo: number,
      declarations: RunStopRow['doorDeclarations'],
    ): RunStopRow => ({
      id: 'A',
      routeSeq: 1,
      status: 'DELIVERED',
      settledAt: null,
      returnedAt: null,
      paymentStatus: 'PENDING',
      paymentMethod: null,
      totalCents: 7_000,
      amountReceivedCents: null,
      changeCents: 0,
      attemptNo,
      doorDeclarations: declarations,
      order: { bill: { totalCents: 7_000, paidCents: 0 } },
    });
    const gravada = {
      id: 'decl-1',
      attemptNo: 1,
      revision: 2,
      outcome: 'RECEIVED',
      reasonCode: null,
      parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: null }],
      receivedCents: 7_000,
      cashAmountCents: 7_000,
      cashTenderedCents: null,
      changeCents: 0,
    };
    expect(toRunStopInput(linha(1, [gravada]), null).declaration).toEqual({
      id: 'decl-1',
      revision: 2,
      outcome: 'RECEIVED',
      reasonCode: null,
      parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: null }],
      receivedCents: 7_000,
      cashAmountCents: 7_000,
      cashTenderedCents: null,
      changeCents: 0,
    });
    // A entrega saiu de novo (tentativa 2): a declaracao da 1 e historia.
    expect(toRunStopInput(linha(2, [gravada]), null).declaration).toBeNull();
    // Sem a relacao (leituras antigas) e sem linha: nula.
    expect(toRunStopInput(linha(1, undefined), null).declaration).toBeNull();
    expect(toRunStopInput(linha(1, []), null).declaration).toBeNull();
    // Linha que esta casa nao escreveu (a CHECK impede): nula, nunca chute.
    expect(
      toRunStopInput(
        linha(1, [{ ...gravada, parts: [{ method: 'PIX_ONLINE' }] }]),
        null,
      ).declaration,
    ).toBeNull();
  });
});
