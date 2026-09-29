import { buildCollectSummary, type RunStopInput } from './delivery-run-collect';

/**
 * O DINHEIRO DA PARADA COM OCORRENCIA ABERTA NO RESUMO (Entregas V3 4.8).
 *
 * A parada ainda na rua soma no esperado o que ela receberia; com ocorrencia
 * aberta de mercadoria (cliente ausente, endereco errado...) o Recolher so
 * passa com "Mercadoria voltou" (`GOODS_RETURNED`), e ai esse dinheiro SAI do
 * esperado. O comando confere o numero do botao contra o plano com a mesma
 * resolucao (6.0, D-A); a tela precisa saber QUANTO sai, sem somar dinheiro
 * por conta propria. `incidentOpen[].cashCents` e esse numero, do mesmo plano.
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
    attemptEndedAt: null,
    openIncidents: [],
    ...extra,
  };
}

/** A entregue em dinheiro; B e C ainda na rua com ocorrencia aberta. */
function corrida(): RunStopInput[] {
  return [
    parada({ deliveryId: 'A', routeSeq: 1 }),
    parada({
      deliveryId: 'B',
      routeSeq: 2,
      status: 'DISPATCHED',
      totalCents: 5_000,
      bill: { totalCents: 5_000, paidCents: 0 },
      ticket: { paymentIntent: 'CASH_ON_DELIVERY', cashTenderedCents: 10_000 },
      openIncidents: [
        { id: 'inc-b', kind: 'CUSTOMER_ABSENT', status: 'IN_REVIEW' },
      ],
    }),
    parada({
      deliveryId: 'C',
      routeSeq: 3,
      status: 'DISPATCHED',
      totalCents: 4_000,
      bill: { totalCents: 4_000, paidCents: 0 },
      // Cartao na porta sem dizer credito ou debito: desconhecida.
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashTenderedCents: null },
      openIncidents: [{ id: 'inc-c', kind: 'WRONG_ADDRESS', status: 'OPEN' }],
    }),
  ];
}

describe('a parada com ocorrencia aberta no resumo do Recolher (Entregas V3 4.8)', () => {
  it('cada bloqueio INCIDENT_OPEN tem a linha com as ocorrencias e o dinheiro que a parada soma no esperado', () => {
    const { collect } = buildCollectSummary(corrida(), FUNDO);
    expect(
      collect.blockers
        .filter((blocker) => blocker.code === 'INCIDENT_OPEN')
        .map((blocker) => blocker.deliveryId),
    ).toEqual(['B', 'C']);
    // B soma 50 na venda em dinheiro (a nota de 100 e troco, nao venda); C e
    // desconhecida e nao soma nada — ela esta em `unknown`.
    expect(collect.cashSalesCents).toBe(7_000 + 5_000);
    expect(collect.unknown.map((entry) => entry.deliveryId)).toEqual(['C']);
    expect(collect.incidentOpen).toEqual([
      { deliveryId: 'B', incidentIds: ['inc-b'], cashCents: 5_000 },
      { deliveryId: 'C', incidentIds: ['inc-c'], cashCents: 0 },
    ]);
  });

  it('o numero PROJETADO com "Mercadoria voltou" e o do plano com a mesma resolucao: vendas + fundo + custodia menos o dinheiro de cada parada que voltou', () => {
    const { collect } = buildCollectSummary(corrida(), FUNDO);
    const returned = new Set(['B', 'C']);
    const projected =
      collect.cashSalesCents +
      collect.changeFundCents +
      collect.custodyCents -
      collect.incidentOpen
        .filter((line) => returned.has(line.deliveryId))
        .reduce((total, line) => total + line.cashCents, 0);
    const planned = buildCollectSummary(corrida(), FUNDO, {
      resolutions: [
        { deliveryId: 'B', outcome: 'GOODS_RETURNED' },
        { deliveryId: 'C', outcome: 'GOODS_RETURNED' },
      ],
    });
    expect(planned.collect.expectedCashCents).toBe(7_000 + 3_000);
    expect(projected).toBe(planned.collect.expectedCashCents);
    // Sem nada na rua, o plano nao tem mais linha nem bloqueio.
    expect(planned.collect.incidentOpen).toEqual([]);
    expect(planned.collect.blockers).toEqual([]);
    expect(
      planned.collect.goodsToReturn.map((line) => line.deliveryId),
    ).toEqual(['B', 'C']);
  });

  it('so B voltou e C foi resolvida no cartao: a projecao soma o restante de C e tira o dinheiro de B', () => {
    const { collect } = buildCollectSummary(
      corrida().map((stop) =>
        stop.deliveryId === 'C'
          ? { ...stop, status: 'DELIVERED', openIncidents: [] }
          : stop,
      ),
      FUNDO,
    );
    const b = collect.incidentOpen.find((line) => line.deliveryId === 'B');
    expect(b?.cashCents).toBe(5_000);
    const projected =
      collect.cashSalesCents +
      collect.changeFundCents +
      collect.custodyCents +
      4_000 -
      (b?.cashCents ?? 0);
    const planned = buildCollectSummary(
      corrida().map((stop) =>
        stop.deliveryId === 'C'
          ? { ...stop, status: 'DELIVERED', openIncidents: [] }
          : stop,
      ),
      FUNDO,
      {
        resolutions: [
          { deliveryId: 'B', outcome: 'GOODS_RETURNED' },
          { deliveryId: 'C', paymentMethod: 'CASH', tenderedCents: 4_000 },
        ],
      },
    );
    expect(planned.collect.expectedCashCents).toBe(7_000 + 4_000 + 3_000);
    expect(projected).toBe(planned.collect.expectedCashCents);
  });

  it('ocorrencia de PAGAMENTO aberta nao segura a mercadoria: nem bloqueio INCIDENT_OPEN nem linha', () => {
    const { collect } = buildCollectSummary(
      [
        parada({
          deliveryId: 'B',
          status: 'DISPATCHED',
          openIncidents: [
            { id: 'inc-pay', kind: 'PAYMENT_PROBLEM', status: 'OPEN' },
          ],
        }),
      ],
      FUNDO,
    );
    expect(collect.incidentOpen).toEqual([]);
    expect(collect.blockers.map((blocker) => blocker.code)).toEqual([
      'STOP_PENDING',
    ]);
  });
});
