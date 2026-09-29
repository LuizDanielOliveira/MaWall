import type { DeliveryStatus } from '@prisma/client';
import { buildDeliveryRunDto, type RunStopInput } from './delivery-run-collect';
import {
  activeRunOf,
  cancelledOnTheRoad,
  physicalPhaseOf,
  type RunStateRun,
  type RunStateStop,
} from './delivery-run-state';

/**
 * O ESTADO FISICO DA CORRIDA (Entregas V3, 5.1) — o modulo puro que o
 * despacho, a Sinapse, a liberacao do entregador e o painel perguntam.
 */

const SAIDA = new Date('2026-09-27T20:00:00.000Z');
const minutos = (n: number) => new Date(SAIDA.getTime() + n * 60_000);

function stop(
  id: string,
  status: DeliveryStatus,
  extra: Partial<RunStateStop> = {},
): RunStateStop {
  return {
    id,
    status,
    routeSeq: null,
    dispatchedAt: SAIDA,
    returnedAt: null,
    courierReportedReturnAt: null,
    ...extra,
  };
}

function run(
  id: string,
  stops: RunStateStop[],
  extra: Partial<RunStateRun> = {},
): RunStateRun {
  return {
    id,
    courierId: 'k-1',
    dispatchedAt: SAIDA,
    closedAt: null,
    returnedAt: null,
    courierReportedReturnAt: null,
    collectedAt: null,
    stops,
    ...extra,
  };
}

describe('physicalPhaseOf', () => {
  it('parada DISPATCHED: ON_ROUTE, mesmo com presenca ou saida posterior (legado de duas corridas)', () => {
    const naRua = run('r', [stop('a', 'DELIVERED'), stop('b', 'DISPATCHED')], {
      courierReportedReturnAt: minutos(30),
    });
    expect(physicalPhaseOf(naRua, false)).toBe('ON_ROUTE');
    expect(physicalPhaseOf(naRua, true)).toBe('ON_ROUTE');
  });

  it('tudo entregue e ninguem viu a pessoa: RETURNING', () => {
    expect(physicalPhaseOf(run('r', [stop('a', 'DELIVERED')]), false)).toBe(
      'RETURNING',
    );
  });

  it('V3-RUN07b: tudo cancelado DEPOIS da saida continua RETURNING — a mercadoria esta na moto', () => {
    const cancelada = run('r', [
      stop('a', 'CANCELLED'),
      stop('b', 'CANCELLED'),
    ]);
    expect(physicalPhaseOf(cancelada, false)).toBe('RETURNING');
    expect(cancelledOnTheRoad(cancelada.stops[0])).toBe(true);
  });

  it('presenca em qualquer forma tira da rua: linha, relato, recolhimento, ou retorno em TODA parada entregue', () => {
    const entregue = [stop('a', 'DELIVERED'), stop('b', 'CANCELLED')];
    expect(
      physicalPhaseOf(run('r', entregue, { returnedAt: minutos(40) }), false),
    ).toBeNull();
    expect(
      physicalPhaseOf(
        run('r', entregue, { courierReportedReturnAt: minutos(40) }),
        false,
      ),
    ).toBeNull();
    expect(
      physicalPhaseOf(run('r', entregue, { collectedAt: minutos(40) }), false),
    ).toBeNull();
    expect(
      physicalPhaseOf(
        run('r', [
          stop('a', 'DELIVERED', { returnedAt: minutos(40) }),
          stop('b', 'CANCELLED'),
        ]),
        false,
      ),
    ).toBeNull();
    // Retorno em UMA das entregues nao e presenca da corrida.
    expect(
      physicalPhaseOf(
        run('r', [
          stop('a', 'DELIVERED', { returnedAt: minutos(40) }),
          stop('c', 'DELIVERED'),
        ]),
        false,
      ),
    ).toBe('RETURNING');
  });

  it('fechada, vazia (toda parada retirada) ou superada por saida posterior: fora da rua', () => {
    expect(
      physicalPhaseOf(
        run('r', [stop('a', 'DELIVERED')], { closedAt: minutos(50) }),
        false,
      ),
    ).toBeNull();
    expect(physicalPhaseOf(run('r', []), false)).toBeNull();
    // Cancelada ANTES de sair nao deixou nada na moto.
    expect(
      physicalPhaseOf(
        run('r', [stop('a', 'CANCELLED', { dispatchedAt: null })]),
        false,
      ),
    ).toBeNull();
    expect(
      physicalPhaseOf(run('r', [stop('a', 'DELIVERED')]), true),
    ).toBeNull();
  });

  it('a mesma presenca derivada do DTO: fase fisica ativa <=> fase do painel ON_ROUTE/RETURNING', () => {
    const casos: RunStateRun[] = [
      run('r1', [stop('a', 'DISPATCHED')]),
      run('r2', [stop('a', 'DELIVERED')]),
      run('r3', [stop('a', 'DELIVERED', { returnedAt: minutos(9) })]),
      run('r4', [
        stop('a', 'DELIVERED', { courierReportedReturnAt: minutos(9) }),
      ]),
      run('r5', [stop('a', 'DELIVERED')], { collectedAt: minutos(9) }),
      run('r6', [stop('a', 'CANCELLED'), stop('b', 'DELIVERED')]),
      run('r7', [stop('a', 'CANCELLED')], { returnedAt: minutos(9) }),
    ];
    for (const caso of casos) {
      const dto = buildDeliveryRunDto(
        {
          id: caso.id,
          version: 0,
          courierId: caso.courierId,
          dispatchedAt: caso.dispatchedAt,
          changeFundCents: null,
          returnDueAt: null,
          courierReportedReturnAt: caso.courierReportedReturnAt,
          returnedAt: caso.returnedAt,
          collectedAt: caso.collectedAt,
          collectionReceiptId: caso.collectedAt ? 'recibo' : null,
          settlementPendingReason: null,
          closedAt: caso.closedAt,
        },
        caso.stops.map(asRunStopInput),
      );
      const fisica = physicalPhaseOf(caso, false);
      expect([caso.id, fisica ?? 'FORA']).toEqual([
        caso.id,
        dto.phase === 'ON_ROUTE' || dto.phase === 'RETURNING'
          ? dto.phase
          : 'FORA',
      ]);
    }
  });
});

describe('activeRunOf', () => {
  it('sem corrida aberta, ou so de outro entregador: null', () => {
    expect(activeRunOf('k-1', [])).toBeNull();
    expect(
      activeRunOf('k-1', [
        run('r', [stop('a', 'DISPATCHED')], { courierId: 'k-2' }),
      ]),
    ).toBeNull();
  });

  it('ON_ROUTE: as paradas abertas na ordem da rua, e a mercadoria a bordo', () => {
    const ativa = activeRunOf('k-1', [
      run('r', [
        stop('c', 'DISPATCHED', { routeSeq: 3 }),
        stop('b', 'CANCELLED', { routeSeq: 2 }),
        stop('a', 'DISPATCHED', { routeSeq: 1 }),
        stop('d', 'DELIVERED', { routeSeq: null }),
      ]),
    ]);
    expect(ativa).toEqual({
      runId: 'r',
      courierId: 'k-1',
      dispatchedAt: SAIDA,
      phase: 'ON_ROUTE',
      openStopIds: ['a', 'c'],
      goodsOnBoardStopIds: ['b'],
      concurrentRunIds: [],
    });
  });

  it('a corrida entregue e nunca recolhida de ANTES de uma saida posterior nao prende a pessoa', () => {
    const velha = run('velha', [stop('a', 'DELIVERED')]);
    // A posterior ja fechou: so a saida mais recente do entregador prova
    // que ele passou pela loja.
    expect(
      activeRunOf('k-1', [velha], new Map([['k-1', minutos(60)]])),
    ).toBeNull();
    // Sem saida posterior, ela e a corrida VOLTANDO.
    expect(activeRunOf('k-1', [velha], new Map([['k-1', SAIDA]]))?.phase).toBe(
      'RETURNING',
    );
    expect(activeRunOf('k-1', [velha])?.phase).toBe('RETURNING');
  });

  it('legado de duas na rua: a saida mais recente vence e a outra e denunciada', () => {
    const antiga = run('antiga', [stop('a', 'DISPATCHED')]);
    const nova = run('nova', [stop('b', 'DISPATCHED')], {
      dispatchedAt: minutos(20),
    });
    const ativa = activeRunOf('k-1', [antiga, nova]);
    expect(ativa).toMatchObject({
      runId: 'nova',
      phase: 'ON_ROUTE',
      concurrentRunIds: ['antiga'],
    });
  });

  it('V3-RUN01: duas corridas com a MESMA saida — o id desempata, sem fundir', () => {
    const r1 = run('r-1', [stop('a', 'DISPATCHED')]);
    const r2 = run('r-2', [stop('b', 'DISPATCHED')]);
    expect(activeRunOf('k-1', [r1, r2])).toMatchObject({
      runId: 'r-2',
      openStopIds: ['b'],
      concurrentRunIds: ['r-1'],
    });
    expect(activeRunOf('k-1', [r2, r1])?.runId).toBe('r-2');
  });

  it('corrida recolhida com acerto pendente (sem closedAt) nao e a atual', () => {
    const naLoja = run('loja', [stop('a', 'DELIVERED')], {
      dispatchedAt: minutos(30),
      returnedAt: minutos(50),
      collectedAt: minutos(50),
    });
    const naRua = run('rua', [stop('b', 'DISPATCHED')]);
    expect(activeRunOf('k-1', [naLoja, naRua])?.runId).toBe('rua');
  });
});

function asRunStopInput(row: RunStateStop): RunStopInput {
  return {
    deliveryId: row.id,
    routeSeq: row.routeSeq,
    status: row.status,
    settledAt: null,
    returnedAt: row.returnedAt,
    courierReportedReturnAt: row.courierReportedReturnAt,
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
  };
}
