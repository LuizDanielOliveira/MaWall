import {
  buildCollectSummary,
  type CollectBlockerCode,
  type RunStopInput,
  type StopPlanKind,
} from './delivery-run-collect';
import {
  COLLECT_RESOLUTION_OUTCOMES,
  COLLECT_SUMMARY_VERSION_V2,
  COURIER_RELEASE_ON_PENDING_SETTLEMENT,
  DELIVERY_CUSTODY_REASON,
  DOOR_STOP_PLAN_KINDS,
  INCIDENT_OPEN_BLOCKER,
  NOT_RECEIVED_SOURCES,
  SETTLEMENT_PENDING_REASONS_V2,
  type CollectBlockerCodeV2,
  type DeliveryRunCollectBlockV2,
  type RunStopDoorFields,
  type StopPlanKindV2,
} from './delivery-run-collect-plan';

/**
 * O VOCABULARIO DO RECOLHIMENTO COM PORTA E OCORRENCIA (incremento 4, 4.0).
 *
 * So tipos e constantes: o plano de `delivery-run-collect.ts` nao muda neste
 * passo. Os casos provam que o vocabulario novo ESTENDE o de hoje sem colidir
 * com ele, e que o bloco de hoje continua cabendo no bloco novo.
 */

/*
 * Os `Record` abaixo sao exaustivos por construcao: um tipo novo no plano de
 * hoje sem entrar aqui e erro de compilacao, e o teste de disjuncao volta a
 * valer sozinho.
 */
const TODAY_KINDS: Record<StopPlanKind, true> = {
  SETTLED: true,
  CANCELLED: true,
  PREPAID: true,
  CASH: true,
  ELECTRONIC: true,
  UNKNOWN: true,
  NOT_RECEIVED: true,
};
const TODAY_BLOCKERS: Record<CollectBlockerCode, true> = {
  STOP_PENDING: true,
  CODE_PENDING: true,
  ALREADY_COLLECTED: true,
  PAYMENT_UNKNOWN: true,
};

describe('o plano do recolhimento com porta e ocorrencia (§1.6) — so vocabulario', () => {
  it('os tres tipos novos de parada nao colidem com os de hoje', () => {
    expect([...DOOR_STOP_PLAN_KINDS]).toEqual([
      'GOODS_RETURN',
      'DOUBLE_PAID',
      'PARTIAL',
    ]);
    for (const kind of DOOR_STOP_PLAN_KINDS) {
      expect(Object.keys(TODAY_KINDS)).not.toContain(kind);
    }
    // O NOT_RECEIVED automatico e o mesmo tipo, com outra origem.
    expect(Object.keys(TODAY_KINDS)).toContain('NOT_RECEIVED');
    expect([...NOT_RECEIVED_SOURCES]).toEqual(['OPERATOR', 'DECLARATION']);
    const every: StopPlanKindV2[] = [
      ...(Object.keys(TODAY_KINDS) as StopPlanKind[]),
      ...DOOR_STOP_PLAN_KINDS,
    ];
    expect(new Set(every).size).toBe(10);
  });

  it('o bloqueio INCIDENT_OPEN e novo e se resolve no proprio recolhimento', () => {
    expect(INCIDENT_OPEN_BLOCKER).toBe('INCIDENT_OPEN');
    expect(Object.keys(TODAY_BLOCKERS)).not.toContain(INCIDENT_OPEN_BLOCKER);
    const code: CollectBlockerCodeV2 = INCIDENT_OPEN_BLOCKER;
    expect(code).toBe('INCIDENT_OPEN');
    expect([...COLLECT_RESOLUTION_OUTCOMES]).toEqual([
      'NOT_RECEIVED',
      'GOODS_RETURNED',
    ]);
  });

  it('a precedencia do acerto pendente estende a de hoje sem reordenar', () => {
    expect([...SETTLEMENT_PENDING_REASONS_V2]).toEqual([
      'CASH_REGISTER_CLOSED',
      'STOP_NOT_RECEIVED',
      'STOP_PARTIALLY_RECEIVED',
      'STOP_PAYMENT_CONFLICT_OPEN',
    ]);
  });

  it('D3, D7 e a versao do resumo', () => {
    expect(DELIVERY_CUSTODY_REASON).toBe('DELIVERY_DOUBLE_PAYMENT_CUSTODY');
    expect(COURIER_RELEASE_ON_PENDING_SETTLEMENT).toBe('RELEASE');
    expect(COLLECT_SUMMARY_VERSION_V2).toBe(2);
  });

  it('o bloco de hoje cabe no bloco novo, e a especie soma vendas + fundo + custodia', () => {
    const stop: RunStopInput = {
      deliveryId: 'A',
      routeSeq: 1,
      status: 'DELIVERED',
      settledAt: null,
      returnedAt: null,
      courierReportedReturnAt: null,
      returnDueAt: null,
      paymentStatus: 'PENDING',
      paymentMethod: 'CASH',
      totalCents: 7_000,
      amountReceivedCents: null,
      changeCents: 0,
      courierDeclaredPaymentMethod: 'CASH',
      courierDeclaredTenderedCents: 10_000,
      bill: { totalCents: 7_000, paidCents: 0 },
      ticket: null,
      requiresCode: false,
      partnerPrepaid: false,
    };
    const door: RunStopDoorFields = {
      declaration: {
        id: 'decl-1',
        revision: 1,
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
        receivedCents: 7_000,
        cashAmountCents: 7_000,
        cashTenderedCents: 10_000,
        changeCents: 3_000,
      },
      attemptEndedAt: null,
      openIncidents: [],
    };
    const { collect } = buildCollectSummary([stop], {
      changeFundCents: 3_000,
      collectedAt: null,
      settlementPendingReason: null,
    });
    const v2: DeliveryRunCollectBlockV2 = {
      ...collect,
      custodyCents: 0,
      custody: [],
      partial: [],
      notReceived: [],
      goodsToReturn: [],
    };
    expect(v2.expectedCashCents).toBe(
      v2.cashSalesCents + v2.changeFundCents + v2.custodyCents,
    );
    expect(v2.cashSalesCents).toBe(door.declaration?.cashAmountCents);
  });
});
