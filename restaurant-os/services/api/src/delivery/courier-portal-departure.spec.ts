import type { DeliveryStatus } from '@prisma/client';
import {
  activeDeparture,
  portalDepartures,
  shownDeparture,
  splitPortalStops,
  type DepartureRunRow,
  type DepartureStopRow,
} from './courier-portal-departure';

/**
 * A SAIDA QUE O PORTAL MOSTRA (Entregas V3 3.4, V3-RUN01): uma saida fisica
 * por vez, nunca paradas de duas saidas como uma viagem, e a proxima saida
 * atribuida como reserva a parte.
 */

const T = (minute: number) => new Date(Date.UTC(2026, 8, 28, 20, minute));

function stop(
  id: string,
  status: DeliveryStatus,
  extra: Partial<DepartureStopRow> = {},
): DepartureStopRow {
  return {
    id,
    status,
    runId: null,
    dispatchedAt: status === 'ASSIGNED' ? null : T(0),
    courierReportedReturnAt: null,
    returnedAt: null,
    ...extra,
  };
}

function run(
  id: string,
  extra: Partial<DepartureRunRow> = {},
): DepartureRunRow {
  return {
    id,
    dispatchedAt: T(0),
    closedAt: null,
    returnedAt: null,
    courierReportedReturnAt: null,
    collectedAt: null,
    ...extra,
  };
}

const ids = (rows: readonly DepartureStopRow[]) => rows.map((row) => row.id);

describe('a saida que o portal mostra (3.4)', () => {
  it('V3-RUN01: duas corridas com o MESMO entregador e a MESMA hora de saida ficam separadas — uma na tela, pela id', () => {
    const stops = [
      stop('a1', 'DISPATCHED', { runId: 'run-a' }),
      stop('b1', 'DISPATCHED', { runId: 'run-b' }),
      stop('a2', 'DELIVERED', { runId: 'run-a' }),
    ];
    const runs = [run('run-a'), run('run-b')];
    const split = splitPortalStops(stops, runs);
    // Empate na hora: o id desempata, sempre o mesmo, e nada se mistura.
    expect(split.departure).toMatchObject({ runId: 'run-b', legacy: false });
    expect(ids(split.stops)).toEqual(['b1']);
    // Na ordem inversa das linhas, a MESMA escolha.
    expect(
      splitPortalStops([...stops].reverse(), [...runs].reverse()).departure
        ?.runId,
    ).toBe('run-b');
  });

  it('a corrida ativa e a de saida mais recente, e as paradas da outra nao entram', () => {
    const stops = [
      stop('velha', 'DISPATCHED', { runId: 'run-1' }),
      stop('nova', 'DISPATCHED', { runId: 'run-2' }),
    ];
    const split = splitPortalStops(stops, [
      run('run-1', { dispatchedAt: T(0) }),
      run('run-2', { dispatchedAt: T(30) }),
    ]);
    expect(split.departure?.runId).toBe('run-2');
    expect(ids(split.stops)).toEqual(['nova']);
  });

  it('RETURNING (tudo entregue, sem volta) ainda e a corrida ativa; AT_STORE nao e ativa', () => {
    const entregue = [stop('x', 'DELIVERED', { runId: 'run-1' })];
    const volta = run('run-1');
    expect(portalDepartures(entregue, [volta])[0].phase).toBe('RETURNING');
    expect(activeDeparture(portalDepartures(entregue, [volta]))?.runId).toBe(
      'run-1',
    );
    const relatada = run('run-1', { courierReportedReturnAt: T(40) });
    expect(portalDepartures(entregue, [relatada])[0].phase).toBe('AT_STORE');
    expect(activeDeparture(portalDepartures(entregue, [relatada]))).toBeNull();
  });

  it('sem corrida ativa, a que relatou a volta e a loja nao conferiu continua na tela — a do relato mais recente', () => {
    const stops = [
      stop('y', 'DELIVERED', { runId: 'run-1' }),
      stop('z', 'DELIVERED', { runId: 'run-2' }),
    ];
    const runs = [
      // A saida antiga tem a hora MAIS NOVA (dado torto): quem decide o
      // AT_STORE e o relato, nao a hora de saida.
      run('run-1', { dispatchedAt: T(50), courierReportedReturnAt: T(20) }),
      run('run-2', { dispatchedAt: T(10), courierReportedReturnAt: T(45) }),
    ];
    expect(shownDeparture(portalDepartures(stops, runs))?.runId).toBe('run-2');
    expect(ids(splitPortalStops(stops, runs).stops)).toEqual(['z']);
  });

  it('corrida fechada nunca vai para a tela', () => {
    const split = splitPortalStops(
      [stop('x', 'DELIVERED', { runId: 'run-1' })],
      [run('run-1', { closedAt: T(50) })],
    );
    expect(split).toEqual({ departure: null, stops: [], reservation: [] });
  });

  it('as atribuidas de quem esta na rua sao a RESERVA, nunca paradas da corrida', () => {
    const stops = [
      stop('proxima', 'ASSIGNED'),
      stop('na-rua', 'DISPATCHED', { runId: 'run-1' }),
      // Uma atribuida que ja teve corrida (voltou para a fila) e reserva do
      // mesmo jeito.
      stop('de-novo', 'ASSIGNED', { runId: 'run-1' }),
    ];
    const split = splitPortalStops(stops, [run('run-1')]);
    expect(split.departure?.runId).toBe('run-1');
    expect(ids(split.stops)).toEqual(['na-rua']);
    expect(ids(split.reservation)).toEqual(['proxima', 'de-novo']);
  });

  it('sem saida nenhuma, as atribuidas sao a rota de agora e nao ha reserva', () => {
    const split = splitPortalStops([stop('a', 'ASSIGNED')], []);
    expect(split.departure).toBeNull();
    expect(ids(split.stops)).toEqual(['a']);
    expect(split.reservation).toEqual([]);
  });

  it('LEGADO: sem corrida, cada hora de saida e uma saida — duas horas nunca viram uma viagem', () => {
    const stops = [
      stop('l1', 'DISPATCHED', { dispatchedAt: T(0) }),
      stop('l2', 'DISPATCHED', { dispatchedAt: T(30) }),
      stop('l3', 'DELIVERED', { dispatchedAt: T(30) }),
    ];
    const split = splitPortalStops(stops, []);
    expect(split.departure).toMatchObject({
      runId: null,
      legacy: true,
      dispatchedAt: T(30),
      phase: 'ON_ROUTE',
    });
    expect(ids(split.stops)).toEqual(['l2', 'l3']);
  });

  it('LEGADO: a volta relatada so conta quando TODA parada do grupo a tem', () => {
    const meia = [
      stop('l1', 'DELIVERED', { courierReportedReturnAt: T(40) }),
      stop('l2', 'DELIVERED'),
    ];
    expect(portalDepartures(meia, [])[0].phase).toBe('RETURNING');
    const toda = [
      stop('l1', 'DELIVERED', { courierReportedReturnAt: T(40) }),
      stop('l2', 'DELIVERED', { courierReportedReturnAt: T(41) }),
    ];
    expect(portalDepartures(toda, [])[0]).toMatchObject({
      phase: 'AT_STORE',
      backAt: T(41),
    });
  });

  it('legado e corrida juntos: vale a saida mais recente, e o legado nao se mistura', () => {
    const stops = [
      stop('esquecida', 'DELIVERED', { dispatchedAt: T(0) }),
      stop('agora', 'DISPATCHED', { runId: 'run-1' }),
    ];
    const split = splitPortalStops(stops, [
      run('run-1', { dispatchedAt: T(30) }),
    ]);
    expect(split.departure?.runId).toBe('run-1');
    expect(ids(split.stops)).toEqual(['agora']);
  });

  it('a corrida que a parada aponta e o retrato nao achou vira legado sem id', () => {
    const split = splitPortalStops(
      [stop('x', 'DISPATCHED', { runId: 'sumiu', dispatchedAt: T(5) })],
      [],
    );
    expect(split.departure).toMatchObject({
      runId: null,
      legacy: true,
      dispatchedAt: T(5),
    });
    expect(ids(split.stops)).toEqual(['x']);
  });
});
