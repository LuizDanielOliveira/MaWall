import { buildCollectSummary, type RunStopInput } from './delivery-run-collect';
import type { RunStopDeclarationInput } from './delivery-run-collect-plan';

/**
 * A CUSTODIA NO PLANO DO RECOLHIMENTO (Entregas V3 4.4, PAY07, D3).
 *
 * O motoboy recebeu dinheiro na porta e a conta, depois, foi paga online. O
 * plano puro diz, antes do clique, o que a gaveta recebe: a venda que a conta
 * ainda devia (com as partes da porta, eletronico primeiro) e a CUSTODIA — o
 * dinheiro que sobrou, que entra na especie esperada e nunca na venda. O que o
 * banco faz com o plano (movimento de caixa, ocorrencia) esta em
 * `door-payment-conflict.integration.spec.ts`.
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
    ticket: { paymentIntent: 'CASH_ON_DELIVERY', cashTenderedCents: null },
    requiresCode: false,
    partnerPrepaid: false,
    declaration: null,
    ...extra,
  };
}

function dinheiro70nota100(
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

describe('a custodia no plano do recolhimento (Entregas V3 4.4)', () => {
  it('V3-PAY07 (a): dinheiro declarado e conta paga online depois — DOUBLE_PAID, tudo em custodia, a venda em dinheiro continua zero', () => {
    const { plan, collect } = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 7_000 },
          declaration: dinheiro70nota100(),
        }),
      ],
      FUNDO,
    );
    expect(plan[0]).toMatchObject({
      kind: 'DOUBLE_PAID',
      remainingCents: 0,
      parts: [],
      declared: true,
      custodyCents: 7_000,
      electronicExcessCents: 0,
    });
    expect(collect).toMatchObject({
      eligible: true,
      blockers: [],
      unknown: [],
      cashSalesCents: 0,
      changeFundCents: 3_000,
      prepaidCents: 7_000,
      custodyCents: 7_000,
      custody: [{ deliveryId: 'A', incidentId: null, amountCents: 7_000 }],
      // Na mao do motoboy: a nota de 100 menos o troco de 30 (que saiu do
      // fundo) mais o fundo = 70 de custodia + 30 de fundo. Nunca 70 de venda.
      expectedCashCents: 10_000,
    });
  });

  it('V3-PAY07 (a): a resolucao do operador nao transforma em venda o dinheiro de uma conta ja paga', () => {
    const { plan, collect } = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 7_000 },
          declaration: dinheiro70nota100(),
        }),
      ],
      FUNDO,
      { resolutions: [{ deliveryId: 'A', paymentMethod: 'CASH' }] },
    );
    expect(plan[0]).toMatchObject({ kind: 'DOUBLE_PAID', custodyCents: 7_000 });
    expect(collect.cashSalesCents).toBe(0);
  });

  it('pagamento online PARCIAL no meio: a conta que ainda deve 50 e baixada em dinheiro com o troco da nota; 20 vao para a custodia', () => {
    const { plan, collect } = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 2_000 },
          declaration: dinheiro70nota100(),
        }),
      ],
      FUNDO,
    );
    expect(plan[0]).toMatchObject({
      kind: 'DOUBLE_PAID',
      remainingCents: 5_000,
      parts: [
        {
          method: 'CASH',
          amountCents: 5_000,
          // A nota de 100 menos a custodia de 20; o troco de 30 continua o
          // que saiu do fundo.
          tenderedCents: 8_000,
          changeCents: 3_000,
        },
      ],
      custodyCents: 2_000,
    });
    expect(collect).toMatchObject({
      cashSalesCents: 5_000,
      custodyCents: 2_000,
      // Nada de pre-pago: a conta ainda devia; o online e o que ja estava la.
      prepaidCents: 0,
      expectedCashCents: 5_000 + 3_000 + 2_000,
    });
  });

  it('split com pagamento online no meio: o eletronico cobre a conta primeiro (ja esta na adquirente), o dinheiro que sobra e custodia', () => {
    const { plan, collect } = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 2_000 },
          declaration: dinheiro70nota100({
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
      kind: 'DOUBLE_PAID',
      remainingCents: 5_000,
      parts: [
        {
          method: 'DEBIT_MACHINE',
          amountCents: 4_000,
          tenderedCents: 4_000,
          changeCents: 0,
        },
        {
          method: 'CASH',
          amountCents: 1_000,
          tenderedCents: 3_000,
          changeCents: 2_000,
        },
      ],
      custodyCents: 2_000,
      electronicExcessCents: 0,
    });
    // Nota de 50 recebida e 20 de troco tirados do fundo: o motoboy volta com
    // 30 - 20 + 50 = 60 = 10 de venda + 30 de fundo + 20 de custodia.
    expect(collect).toMatchObject({
      cashSalesCents: 1_000,
      electronic: [
        {
          deliveryId: 'A',
          method: 'DEBIT_MACHINE',
          cents: 4_000,
          declared: true,
        },
      ],
      custodyCents: 2_000,
      expectedCashCents: 1_000 + 3_000 + 2_000,
    });
  });

  it('so eletronico declarado numa conta ja paga: nenhuma custodia (nao esta na gaveta), o excesso fica para o conflito', () => {
    const { plan, collect } = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 7_000 },
          declaration: dinheiro70nota100({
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
    expect(plan[0]).toMatchObject({
      kind: 'DOUBLE_PAID',
      parts: [],
      custodyCents: 0,
      electronicExcessCents: 7_000,
    });
    expect(collect).toMatchObject({
      custodyCents: 0,
      custody: [],
      expectedCashCents: 3_000,
    });
  });

  it('PARTIAL que agora cobre o saldo exato (o resto chegou online): baixa com as partes ditas, sem custodia', () => {
    const { plan } = buildCollectSummary(
      [
        parada({
          bill: { totalCents: 7_000, paidCents: 4_000 },
          declaration: dinheiro70nota100({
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
    expect(plan[0]).toMatchObject({
      kind: 'CASH',
      parts: [{ method: 'CASH', amountCents: 3_000, tenderedCents: 3_000 }],
      custodyCents: 0,
    });
  });

  it('a porta ja registrada no razao (PARTIAL_AT_DOOR) nunca vira custodia de novo: conta paga e o pre-pago de sempre', () => {
    const { plan, collect } = buildCollectSummary(
      [
        parada({
          paymentStatus: 'PARTIAL_AT_DOOR',
          bill: { totalCents: 7_000, paidCents: 7_000 },
          declaration: dinheiro70nota100({
            outcome: 'PARTIAL',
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
    expect(plan[0]).toMatchObject({ kind: 'PREPAID', custodyCents: 0 });
    expect(collect.custodyCents).toBe(0);
  });
});
