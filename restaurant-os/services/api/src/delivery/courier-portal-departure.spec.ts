import type { DeliveryStatus } from '@prisma/client';
import {
  activeDeparture,
  portalDepartures,
  shownDeparture,
  splitPortalStops,
  type DepartureRunRow,
  type DepartureStopRow,
} from './courier-portal-departure';
import { activeRunOf } from './delivery-run-state';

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

/**
 * A resposta do 5.1 para as mesmas linhas: `activeRunOf` de verdade, com a
 * saida mais recente entre TODAS as corridas (fechadas inclusive), como o
 * leitor do servico faz. O portal nao tem regra propria para "qual corrida".
 */
function canon(
  stops: readonly DepartureStopRow[],
  runs: readonly DepartureRunRow[],
) {
  const latest = runs.reduce<Date | null>(
    (max, row) =>
      max && max.getTime() >= row.dispatchedAt.getTime()
        ? max
        : row.dispatchedAt,
    null,
  );
  return activeRunOf(
    'c1',
    runs.map((row) => ({
      ...row,
      courierId: 'c1',
      stops: stops
        .filter((item) => item.runId === row.id)
        .map((item) => ({ ...item, routeSeq: null })),
    })),
    latest ? new Map([['c1', latest]]) : undefined,
  );
}

const splitOf = (
  stops: readonly DepartureStopRow[],
  runs: readonly DepartureRunRow[],
) => splitPortalStops(stops, runs, canon(stops, runs));

describe('a saida que o portal mostra (3.4)', () => {
  it('V3-RUN01: duas corridas com o MESMO entregador e a MESMA hora de saida ficam separadas — uma na tela, pela id', () => {
    const stops = [
      stop('a1', 'DISPATCHED', { runId: 'run-a' }),
      stop('b1', 'DISPATCHED', { runId: 'run-b' }),
      stop('a2', 'DELIVERED', { runId: 'run-a' }),
    ];
    const runs = [run('run-a'), run('run-b')];
    const split = splitOf(stops, runs);
    // Empate na hora: o id desempata, sempre o mesmo, e nada se mistura.
    expect(split.departure).toMatchObject({ runId: 'run-b', legacy: false });
    expect(ids(split.stops)).toEqual(['b1']);
    // Na ordem inversa das linhas, a MESMA escolha.
    expect(
      splitOf([...stops].reverse(), [...runs].reverse()).departure?.runId,
    ).toBe('run-b');
  });

  it('a corrida ativa e a de saida mais recente, e as paradas da outra nao entram', () => {
    const stops = [
      stop('velha', 'DISPATCHED', { runId: 'run-1' }),
      stop('nova', 'DISPATCHED', { runId: 'run-2' }),
    ];
    const split = splitOf(stops, [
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
    expect(
      activeDeparture(
        portalDepartures(entregue, [volta]),
        canon(entregue, [volta]),
      )?.runId,
    ).toBe('run-1');
    const relatada = run('run-1', { courierReportedReturnAt: T(40) });
    expect(portalDepartures(entregue, [relatada])[0].phase).toBe('AT_STORE');
    expect(
      activeDeparture(
        portalDepartures(entregue, [relatada]),
        canon(entregue, [relatada]),
      ),
    ).toBeNull();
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
    expect(
      shownDeparture(portalDepartures(stops, runs), canon(stops, runs))?.runId,
    ).toBe('run-2');
    expect(ids(splitOf(stops, runs).stops)).toEqual(['z']);
  });

  it('corrida fechada nunca vai para a tela', () => {
    const split = splitOf(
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
    const split = splitOf(stops, [run('run-1')]);
    expect(split.departure?.runId).toBe('run-1');
    expect(ids(split.stops)).toEqual(['na-rua']);
    expect(ids(split.reservation)).toEqual(['proxima', 'de-novo']);
  });

  it('sem saida nenhuma, as atribuidas sao a rota de agora e nao ha reserva', () => {
    const split = splitOf([stop('a', 'ASSIGNED')], []);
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
    const split = splitOf(stops, []);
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
    const split = splitOf(stops, [run('run-1', { dispatchedAt: T(30) })]);
    expect(split.departure?.runId).toBe('run-1');
    expect(ids(split.stops)).toEqual(['agora']);
  });

  it('5.1: corrida SUPERADA por outra saida nao aparece como "voltando" — ele esteve na loja depois dela', () => {
    // run-1: tudo entregue, dinheiro na mao, ninguem registrou a volta. Depois
    // a loja despachou run-2 com ele (ja fechada): ele ESTEVE na loja.
    const stops = [
      stop('velha', 'DELIVERED', { runId: 'run-1' }),
      stop('proxima', 'ASSIGNED'),
    ];
    const runs = [
      run('run-1', { dispatchedAt: T(0) }),
      run('run-2', { dispatchedAt: T(30), closedAt: T(50) }),
    ];
    // Pelas paradas abertas, run-1 "esta voltando" — era a resposta da vista
    // antes do 5.1, e mandava o motoboy "voltar para a loja" parado nela.
    expect(portalDepartures(stops, runs)[0]).toMatchObject({
      runId: 'run-1',
      phase: 'RETURNING',
    });
    expect(canon(stops, runs)).toBeNull();
    const split = splitOf(stops, runs);
    expect(split.departure).toBeNull();
    expect(ids(split.stops)).toEqual(['proxima']);
    expect(split.reservation).toEqual([]);
  });

  it('5.1: a vista usa a corrida e a fase que activeRunOf deu, nunca decide outra', () => {
    const stops = [
      stop('a', 'DISPATCHED', { runId: 'run-1' }),
      stop('b', 'DISPATCHED', { runId: 'run-2' }),
    ];
    const runs = [
      run('run-1', { dispatchedAt: T(0) }),
      run('run-2', { dispatchedAt: T(30) }),
    ];
    const split = splitPortalStops(stops, runs, {
      runId: 'run-1',
      phase: 'RETURNING',
    });
    expect(split.departure).toMatchObject({
      runId: 'run-1',
      phase: 'RETURNING',
    });
    expect(ids(split.stops)).toEqual(['a']);
    // Sem corrida ativa no 5.1, nenhuma saida com `DeliveryRun` e ativa.
    expect(splitPortalStops(stops, runs, null).departure).toBeNull();
  });

  it('5.1: sem corrida ativa com DeliveryRun, o grupo legado continua pela fase das paradas', () => {
    const stops = [stop('l1', 'DISPATCHED', { dispatchedAt: T(5) })];
    expect(splitPortalStops(stops, [], null).departure).toMatchObject({
      legacy: true,
      phase: 'ON_ROUTE',
    });
  });

  it('o portal e o despacho respondem a mesma corrida para as mesmas linhas', () => {
    const fixtures: Array<[DepartureStopRow[], DepartureRunRow[]]> = [
      [
        [
          stop('a1', 'DISPATCHED', { runId: 'run-a' }),
          stop('b1', 'DISPATCHED', { runId: 'run-b' }),
        ],
        [run('run-a'), run('run-b')],
      ],
      [
        [stop('x', 'DELIVERED', { runId: 'run-1' })],
        [run('run-1', { dispatchedAt: T(10) })],
      ],
      [
        [
          stop('x', 'DELIVERED', { runId: 'run-1' }),
          stop('y', 'DISPATCHED', { runId: 'run-2' }),
        ],
        [
          run('run-1', { dispatchedAt: T(0) }),
          run('run-2', { dispatchedAt: T(20) }),
        ],
      ],
    ];
    for (const [stops, runs] of fixtures) {
      expect(splitOf(stops, runs).departure?.runId ?? null).toBe(
        canon(stops, runs)?.runId ?? null,
      );
    }
  });

  it('a corrida que a parada aponta e o retrato nao achou vira legado sem id', () => {
    const split = splitOf(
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
