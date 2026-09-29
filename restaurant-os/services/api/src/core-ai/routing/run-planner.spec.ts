import {
  arcDurationSec,
  fromHaversineEstimate,
  fromProviderMatrix,
  type DirectionalMatrix,
} from './directional-matrix';
import {
  enumerateOptimal,
  evaluateAssignment,
  planRuns,
  replanRemaining,
  type PlanCourierInput,
  type PlanInput,
  type PlanStopInput,
} from './run-planner';

const NOW = '2026-09-26T12:00:00.000Z';
const ORIGIN = { lat: -23.5613, lng: -46.656 };

const at = (minutes: number): string =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

/** Matriz em MINUTOS (legivel no spec); metros ficticios proporcionais. */
function matrixMin(rows: (number | null)[][]): DirectionalMatrix {
  return fromProviderMatrix({
    durations: rows.map((r) => r.map((v) => (v === null ? null : v * 60))),
    distances: rows.map((r) => r.map((v) => (v === null ? null : v * 300))),
    computedAt: NOW,
  });
}

function stop(id: string, extra: Partial<PlanStopInput> = {}): PlanStopInput {
  return {
    id,
    readyAt: null,
    promisedAt: null,
    serviceSec: 120,
    units: 1,
    ...extra,
  };
}

function courier(
  id: string,
  extra: Partial<PlanCourierInput> = {},
): PlanCourierInput {
  return { id, availableAt: NOW, capacityUnits: 10, maxStops: 10, ...extra };
}

function input(
  partial: Partial<PlanInput> & Pick<PlanInput, 'stops' | 'matrix'>,
): PlanInput {
  return {
    now: NOW,
    origin: ORIGIN,
    couriers: [courier('c1')],
    config: {
      timeBudgetMs: 5_000,
      waitAtStoreForReadyMaxSec: 600,
      returnToStore: false,
      seed: 7,
    },
    ...partial,
  };
}

const ids = (plan: { runs: { stops: { id: string }[] }[] }): string[][] =>
  plan.runs.map((r) => r.stops.map((s) => s.id));

describe('planejador de corridas — E01 matriz direcional (mao unica)', () => {
  /*
   * O -> A 5, O -> B 5, A -> B 2, B -> A 12. A unica diferenca entre as duas
   * ordens e o sentido do arco entre A e B: 7 min contra 17.
   */
  const oneWay = matrixMin([
    [0, 5, 5],
    [5, 0, 2],
    [5, 12, 0],
  ]);

  it('escolhe a ordem barata da mao unica e o oraculo confirma', () => {
    const plan = planRuns(
      input({ stops: [stop('A'), stop('B')], matrix: oneWay }),
    );
    expect(plan.status).toBe('FEASIBLE');
    expect(ids(plan)).toEqual([['A', 'B']]);
    expect(plan.objective.totalTravelSec).toBe(7 * 60);
    expect(plan.objective.hardViolations).toBe(0);
    const optimal = enumerateOptimal(
      input({ stops: [stop('A'), stop('B')], matrix: oneWay }),
    );
    expect(optimal?.objective.totalTravelSec).toBe(7 * 60);
    expect(optimal?.runs.map((r) => r.stops.map((s) => s.id))).toEqual([
      ['A', 'B'],
    ]);
  });

  /*
   * O caso em que o delta simetrico do 2-opt MENTE. Rota a -> b -> c custa
   * 10 + 2 + 2 = 14. Reverter o segmento inteiro (c -> b -> a) troca a borda
   * O->a (10) por O->c (5): o delta simetrico ve -5 e aceita, porque assume
   * que o miolo (a->b, b->c) custa o mesmo ao contrario. Nao custa: b->a e
   * c->b sao 12 cada, e a rota "melhorada" custa 5 + 12 + 12 = 29.
   */
  const trap = matrixMin([
    [0, 10, 9, 5],
    [10, 0, 2, 6],
    [9, 12, 0, 2],
    [5, 12, 12, 0],
  ]);
  const trapStops = [stop('a'), stop('b'), stop('c')];

  it('o delta simetrico aceitaria a reversao pior; o planejador nao aceita', () => {
    // O que um 2-opt simetrico (so bordas) calcularia para reverter [a,b,c]:
    const symmetricDelta =
      (arcDurationSec(trap, 0, 3) as number) -
      (arcDurationSec(trap, 0, 1) as number);
    expect(symmetricDelta).toBeLessThan(0); // "melhoria" de -5 min

    const reversedCost = evaluateAssignment(
      input({ stops: trapStops, matrix: trap }),
      [{ courierId: 'c1', stopIds: ['c', 'b', 'a'] }],
    ).objective.totalTravelSec;
    expect(reversedCost).toBe(29 * 60); // o custo REAL da reversao

    const plan = planRuns(input({ stops: trapStops, matrix: trap }));
    expect(ids(plan)).toEqual([['a', 'b', 'c']]);
    expect(plan.objective.totalTravelSec).toBe(14 * 60);
    const optimal = enumerateOptimal(input({ stops: trapStops, matrix: trap }));
    expect(optimal?.objective.totalTravelSec).toBe(14 * 60);
  });

  it('com volta a loja, o retorno usa o arco na direcao certa (ultima parada -> loja)', () => {
    const asym = matrixMin([
      [0, 5, 5],
      [1, 0, 2],
      [20, 12, 0],
    ]);
    // Sem volta: A->B (7). Com volta: A,B volta por B->O (20) = 27; B,A volta
    // por A->O (1) = 5 + 12 + 1 = 18. A volta muda a resposta certa.
    const semVolta = planRuns(
      input({ stops: [stop('A'), stop('B')], matrix: asym }),
    );
    expect(ids(semVolta)).toEqual([['A', 'B']]);
    const base = input({ stops: [stop('A'), stop('B')], matrix: asym });
    const comVolta = planRuns({
      ...base,
      config: { ...base.config, returnToStore: true },
    });
    expect(ids(comVolta)).toEqual([['B', 'A']]);
    expect(comVolta.runs[0].returnSec).toBe(60);
    expect(comVolta.runs[0].returnAt).toBe(at(5 + 2 + 12 + 2 + 1));
    expect(comVolta.objective.totalTravelSec).toBe(18 * 60);
  });
});

describe('planejador de corridas — objetivo lexicografico e prontidao', () => {
  it('atraso vence viagem: aceita rodar mais para nao atrasar ninguem', () => {
    // N perto (2 min), F longe (10 min); N<->F 10 min. Promessa de F e curta.
    const matrix = matrixMin([
      [0, 2, 10],
      [2, 0, 10],
      [10, 10, 0],
    ]);
    const stops = [
      stop('N', { promisedAt: at(60) }),
      stop('F', { promisedAt: at(12) }),
    ];
    const plan = planRuns(input({ stops, matrix }));
    // [N,F] viaja 12 min mas chega em F aos 14 (2 min de atraso);
    // [F,N] viaja 20 min e nao atrasa ninguem. Zero atraso vem antes.
    expect(ids(plan)).toEqual([['F', 'N']]);
    expect(plan.objective.totalLateSec).toBe(0);
    expect(plan.objective.totalTravelSec).toBe(20 * 60);
    expect(plan.runs[0].stops[0].arriveAt).toBe(at(10));
    expect(plan.runs[0].stops[1].arriveAt).toBe(at(22));
  });

  it('sem promessa nao conta atraso; com promessa estourada conta e segue FEASIBLE', () => {
    const matrix = matrixMin([
      [0, 30],
      [30, 0],
    ]);
    const semPromessa = planRuns(input({ stops: [stop('S')], matrix }));
    expect(semPromessa.objective.totalLateSec).toBe(0);
    expect(semPromessa.dataQuality.stopsWithoutPromise).toBe(1);
    const atrasada = planRuns(
      input({ stops: [stop('S', { promisedAt: at(20) })], matrix }),
    );
    expect(atrasada.status).toBe('FEASIBLE');
    expect(atrasada.runs[0].stops[0].lateSec).toBe(10 * 60);
    expect(atrasada.objective.totalLateSec).toBe(10 * 60);
  });

  it('a corrida so sai quando todas as paradas estao prontas; a espera aparece como idle e waitSec', () => {
    const matrix = matrixMin([
      [0, 3, 3],
      [3, 0, 1],
      [3, 1, 0],
    ]);
    const stops = [stop('pronta'), stop('forno', { readyAt: at(5) })];
    const plan = planRuns(input({ stops, matrix }));
    expect(plan.status).toBe('FEASIBLE');
    expect(plan.runs).toHaveLength(1);
    expect(plan.runs[0].departAt).toBe(at(5));
    expect(plan.objective.totalIdleSec).toBe(5 * 60);
    const forno = plan.runs[0].stops.find((s) => s.id === 'forno');
    const pronta = plan.runs[0].stops.find((s) => s.id === 'pronta');
    expect(forno?.waitSec).toBe(5 * 60);
    expect(pronta?.waitSec).toBe(0);
    expect(plan.runs[0].reasons.join(' ')).toMatch(/saida adiada 5 min.*forno/);
  });

  it('readyAt ausente nao vira "pronta agora" por conta propria: e contado na qualidade, sem espera inventada', () => {
    const matrix = matrixMin([
      [0, 3],
      [3, 0],
    ]);
    const plan = planRuns(
      input({ stops: [stop('x', { readyAt: null })], matrix }),
    );
    expect(plan.dataQuality.stopsWithoutReadyAt).toBe(1);
    expect(plan.runs[0].stops[0].waitSec).toBe(0);
    expect(plan.objective.totalIdleSec).toBe(0);
  });

  it('M2 (26/09/2026): as horas dos motivos saem no fuso da filial; sem fuso (ou fuso invalido) continuam em UTC; o fuso nao muda id nem inputsVersion', () => {
    const matrix = matrixMin([
      [0, 3, 3],
      [3, 0, 1],
      [3, 1, 0],
    ]);
    const stops = [stop('pronta'), stop('forno', { readyAt: at(5) })];
    const base = input({ stops, matrix });
    const utc = planRuns(base);
    // 12:05Z e 09:05 em Sao Paulo (UTC-3, sem horario de verao em 2026).
    expect(utc.runs[0].reasons.join(' ')).toContain('(12:05)');
    const sp = planRuns({
      ...base,
      config: { ...base.config, timeZone: 'America/Sao_Paulo' },
    });
    expect(sp.runs[0].reasons.join(' ')).toContain('(09:05)');
    expect(sp.runs[0].reasons.join(' ')).not.toContain('(12:05)');
    // Manaus (UTC-4): 08:05. O fuso e da filial, nao do servidor.
    const manaus = planRuns({
      ...base,
      config: { ...base.config, timeZone: 'America/Manaus' },
    });
    expect(manaus.runs[0].reasons.join(' ')).toContain('(08:05)');
    // Fuso que o runtime nao reconhece: UTC, sem excecao.
    const invalido = planRuns({
      ...base,
      config: { ...base.config, timeZone: 'Marte/Olympus' },
    });
    expect(invalido.runs[0].reasons.join(' ')).toContain('(12:05)');
    // Apresentacao nao e entrada: mesmo plano, mesmo id, mesma versao.
    expect(sp.id).toBe(utc.id);
    expect(sp.inputsVersion).toBe(utc.inputsVersion);
    expect(sp.runs[0].departAt).toBe(utc.runs[0].departAt);
    // E o NOT_READY (detalhe da violacao) segue o mesmo fuso.
    const tarde = planRuns({
      ...base,
      stops: [stop('pronta'), stop('forno', { readyAt: at(30) })],
      config: { ...base.config, timeZone: 'America/Sao_Paulo' },
    });
    const notReady = tarde.violations.find((v) => v.code === 'NOT_READY');
    expect(notReady?.detail).toContain('pronta as 09:30');
  });

  it('M1 (26/09/2026): retorno previsto ja vencido nao vira "disponivel agora": a saida e calculada de agora e a corrida diz que a previsao venceu, sem inventar atraso', () => {
    const matrix = matrixMin([
      [0, 3],
      [3, 0],
    ]);
    const stops = [stop('a')];
    const naRua = planRuns(
      input({
        stops,
        matrix,
        couriers: [
          courier('c1', { availableAt: at(-7), availableBasis: 'returnDue' }),
        ],
        config: {
          timeBudgetMs: 5_000,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: false,
          seed: 7,
          timeZone: 'America/Sao_Paulo',
        },
      }),
    );
    expect(naRua.status).toBe('FEASIBLE');
    expect(naRua.runs[0].departAt).toBe(NOW);
    expect(naRua.runs[0].reasons).toContain(
      'retorno previsto de c1 (08:53) vencido; entregador ainda em rota, saida calculada a partir de 09:00',
    );
    // Nao ha atraso inventado nem espera: a parada esta pronta e a saida e agora.
    expect(naRua.objective.totalIdleSec).toBe(0);
    expect(naRua.runs[0].stops[0].arriveAt).toBe(at(3));
    // O mesmo `availableAt` passado como FATO (basis omitida ou 'now') nao
    // ganha motivo nenhum: o contrato anterior continua valendo.
    const fato = planRuns(
      input({
        stops,
        matrix,
        couriers: [courier('c1', { availableAt: at(-7) })],
      }),
    );
    expect(fato.runs[0].reasons).toEqual([]);
    expect(fato.runs[0].departAt).toBe(NOW);
    // Previsao ainda no futuro: a saida espera por ela, sem motivo de vencida.
    const futura = planRuns(
      input({
        stops,
        matrix,
        couriers: [
          courier('c1', { availableAt: at(8), availableBasis: 'returnDue' }),
        ],
      }),
    );
    expect(futura.runs[0].departAt).toBe(at(8));
    expect(futura.runs[0].reasons.join(' ')).not.toContain('vencido');
  });

  it('entregador que volta mais tarde pode levar a parada que sai do forno mais tarde', () => {
    const matrix = matrixMin([
      [0, 3, 3],
      [3, 0, 1],
      [3, 1, 0],
    ]);
    const stops = [stop('agora'), stop('depois', { readyAt: at(25) })];
    const plan = planRuns(
      input({
        stops,
        matrix,
        couriers: [courier('c1'), courier('c2', { availableAt: at(20) })],
      }),
    );
    expect(plan.status).toBe('FEASIBLE');
    const depois = plan.runs.find((r) =>
      r.stops.some((s) => s.id === 'depois'),
    );
    expect(depois?.courierId).toBe('c2');
    expect(depois?.departAt).toBe(at(25));
  });
});

describe('planejador de corridas — E02 restricoes duras nunca sao silenciosas', () => {
  const two = matrixMin([
    [0, 3],
    [3, 0],
  ]);

  it('capacidade: parada maior que o bau fica de fora com codigo e detalhe legivel', () => {
    const plan = planRuns(
      input({
        stops: [stop('grande', { units: 5 })],
        matrix: two,
        couriers: [courier('c1', { capacityUnits: 4 })],
      }),
    );
    expect(plan.status).toBe('INFEASIBLE');
    expect(plan.runs).toEqual([]);
    expect(plan.unassigned.map((u) => u.id)).toEqual(['grande']);
    expect(plan.unassigned[0].reason).toContain('capacidade 4 unidades');
    expect(plan.violations).toHaveLength(1);
    expect(plan.violations[0]).toMatchObject({
      code: 'CAPACITY',
      stopId: 'grande',
    });
    expect(plan.violations[0].detail).toContain('corrida ficaria com 5');
  });

  it('maxStops: a terceira parada nao entra em silencio', () => {
    const matrix = matrixMin([
      [0, 3, 3, 3],
      [3, 0, 1, 1],
      [3, 1, 0, 1],
      [3, 1, 1, 0],
    ]);
    const plan = planRuns(
      input({
        stops: [stop('s1'), stop('s2'), stop('s3')],
        matrix,
        couriers: [courier('c1', { maxStops: 2 })],
      }),
    );
    expect(plan.status).toBe('INFEASIBLE');
    expect(plan.runs[0].stops).toHaveLength(2);
    expect(plan.unassigned).toHaveLength(1);
    const violation = plan.violations.find((v) => v.code === 'MAX_STOPS');
    expect(violation?.stopId).toBe(plan.unassigned[0].id);
    expect(violation?.detail).toMatch(
      /maximo 2 paradas por corrida, corrida ficaria com 3/,
    );
  });

  it('prontidao: esperar alem do maximo e NOT_READY, com os minutos no texto', () => {
    const matrix = matrixMin([
      [0, 3, 3],
      [3, 0, 1],
      [3, 1, 0],
    ]);
    const plan = planRuns(
      input({
        stops: [stop('pronta'), stop('tarde', { readyAt: at(20) })],
        matrix,
      }),
    );
    expect(plan.status).toBe('INFEASIBLE');
    expect(ids(plan)).toEqual([['pronta']]);
    expect(plan.runs[0].departAt).toBe(NOW);
    expect(plan.unassigned.map((u) => u.id)).toEqual(['tarde']);
    expect(plan.unassigned[0].reason).toContain('esperaria 20 min na loja');
    expect(plan.violations[0]).toMatchObject({
      code: 'NOT_READY',
      stopId: 'tarde',
    });
    expect(plan.violations[0].detail).toContain('acima do maximo de 10 min');
  });

  it('sem entregador: NO_COURIER e nenhuma parada sumida', () => {
    const plan = planRuns(
      input({ stops: [stop('s1')], matrix: two, couriers: [] }),
    );
    expect(plan.status).toBe('INFEASIBLE');
    expect(plan.violations).toHaveLength(1);
    expect(plan.violations[0]).toMatchObject({
      code: 'NO_COURIER',
      stopId: 's1',
    });
    expect(plan.violations[0].detail).toContain('nenhum entregador disponivel');
  });

  it('maxPlanRuns limita corridas abertas e explica quem ficou de fora', () => {
    const matrix = matrixMin([
      [0, 3, 3, 3],
      [3, 0, 1, 1],
      [3, 1, 0, 1],
      [3, 1, 1, 0],
    ]);
    const base = input({
      stops: [stop('s1'), stop('s2'), stop('s3')],
      matrix,
      couriers: [
        courier('c1', { maxStops: 2 }),
        courier('c2', { maxStops: 2 }),
      ],
    });
    const plan = planRuns({
      ...base,
      config: { ...base.config, maxPlanRuns: 1 },
    });
    expect(plan.runs).toHaveLength(1);
    expect(plan.unassigned).toHaveLength(1);
    // c1 barra por maxStops, c2 por limite de corridas: motivos divergem -> NO_COURIER com a lista.
    expect(plan.violations[0].code).toBe('NO_COURIER');
    expect(plan.violations[0].detail).toMatch(/limite de 1 corrida/);
    expect(plan.violations[0].detail).toMatch(/maximo 2 paradas/);
  });

  it('mustGoWith mantem o grupo na mesma corrida mesmo quando separar rodaria menos', () => {
    // a e c sao vizinhas de c1; b e longe. a+b precisam ir juntas.
    const matrix = matrixMin([
      [0, 2, 20, 2],
      [2, 0, 20, 1],
      [20, 20, 0, 20],
      [2, 1, 20, 0],
    ]);
    const plan = planRuns(
      input({
        stops: [stop('a', { mustGoWith: ['b'] }), stop('b'), stop('c')],
        matrix,
        couriers: [
          courier('c1', { maxStops: 2 }),
          courier('c2', { maxStops: 2 }),
        ],
      }),
    );
    expect(plan.status).toBe('FEASIBLE');
    const runOfA = plan.runs.find((r) => r.stops.some((s) => s.id === 'a'));
    expect(runOfA?.stops.map((s) => s.id).sort()).toEqual(['a', 'b']);
  });

  it('mustGoWith para id desconhecido e erro do chamador, nao plano silencioso', () => {
    expect(() =>
      planRuns(
        input({
          stops: [stop('a', { mustGoWith: ['fantasma'] })],
          matrix: two,
        }),
      ),
    ).toThrow(/fantasma/);
  });

  it('matriz de tamanho errado e id duplicado sao erros explicitos', () => {
    expect(() =>
      planRuns(input({ stops: [stop('a'), stop('b')], matrix: two })),
    ).toThrow(/matriz de 2 pontos para 2 paradas/);
    const three = matrixMin([
      [0, 1, 1],
      [1, 0, 1],
      [1, 1, 0],
    ]);
    expect(() =>
      planRuns(input({ stops: [stop('a'), stop('a')], matrix: three })),
    ).toThrow(/duplicada/);
  });
});

describe('planejador de corridas — E03 replan preserva o prefixo executado', () => {
  const points = [
    ORIGIN,
    { lat: -23.5613, lng: -46.646 }, // s1: 1 km leste
    { lat: -23.5613, lng: -46.636 }, // s2: 2 km leste
    { lat: -23.5703, lng: -46.656 }, // s3: 1 km sul
    { lat: -23.5793, lng: -46.656 }, // s4: 2 km sul
  ];
  const estimate = (pts: typeof points) =>
    fromHaversineEstimate(pts, {
      speedKmh: 18,
      detourFactor: 1.3,
      computedAt: NOW,
    });
  const baseInput = (): PlanInput =>
    input({
      stops: [stop('s1'), stop('s2'), stop('s3'), stop('s4')],
      matrix: estimate(points),
      couriers: [
        courier('c1', { maxStops: 4 }),
        courier('c2', { maxStops: 4 }),
      ],
    });

  it('copia o prefixo intacto, mantem a bordo o restante da corrida e replaneja o resto', () => {
    const first = planRuns(baseInput());
    expect(first.status).toBe('FEASIBLE');
    const run = first.runs.find((r) => r.stops.length >= 2);
    expect(run).toBeDefined();
    const executedStop = run!.stops[0];
    const remainder = run!.stops.slice(1).map((s) => s.id);
    const executedMatrixIndex = points.findIndex(
      (_, i) => i > 0 && baseInput().stops[i - 1].id === executedStop.id,
    );

    // Entra um pedido novo (s5) enquanto o entregador esta na rua.
    const extended = baseInput();
    extended.stops.push(stop('s5'));
    extended.matrix = estimate([...points, { lat: -23.5523, lng: -46.656 }]);

    const replanned = replanRemaining(extended, first, {
      courierId: run!.courierId,
      executedStopIds: [executedStop.id],
      currentPositionIndex: executedMatrixIndex,
      nowIso: at(8),
    });

    expect(replanned.executedPrefixLocked).toBe(true);
    expect(replanned.basedOnNow).toBe(at(8));
    const locked = replanned.runs.find((r) => r.courierId === run!.courierId);
    expect(locked).toBeDefined();
    // Prefixo executado: MESMO objeto de horarios do plano anterior.
    expect(locked!.stops[0]).toEqual(executedStop);
    expect(locked!.departAt).toBe(run!.departAt);
    // O restante da corrida continua a bordo (mesmo conjunto), sequencia continua.
    expect(
      locked!.stops
        .slice(1)
        .map((s) => s.id)
        .sort(),
    ).toEqual([...remainder].sort());
    expect(locked!.stops.map((s) => s.sequence)).toEqual(
      locked!.stops.map((_, i) => i + 1),
    );
    // A primeira parada restante parte de onde o entregador esta, as 12:08.
    const arc = arcDurationSec(
      extended.matrix,
      executedMatrixIndex,
      extended.stops.findIndex((s) => s.id === locked!.stops[1].id) + 1,
    ) as number;
    // A estimativa geodesica tem fracao de segundo; o horario nao e arredondado
    // para o minuto nem para o segundo (seria inventar precisao ou perde-la).
    expect(Date.parse(locked!.stops[1].arriveAt)).toBe(
      Math.round(Date.parse(at(8)) + arc * 1000),
    );
    expect(locked!.reasons[0]).toMatch(
      /prefixo executado \(1 parada\(s\)\) copiado do plano/,
    );
    // s5 nao pode ir para quem ja esta na rua: vai para o outro entregador.
    const withS5 = replanned.runs.find((r) =>
      r.stops.some((s) => s.id === 's5'),
    );
    expect(withS5?.courierId).not.toBe(run!.courierId);
    expect(replanned.unassigned).toEqual([]);
    expect(replanned.status).toBe('FEASIBLE');
    // Ninguem some: executada + a bordo + novas = todas as 5 paradas, uma vez cada.
    const all = replanned.runs.flatMap((r) => r.stops.map((s) => s.id)).sort();
    expect(all).toEqual(['s1', 's2', 's3', 's4', 's5']);
  });

  it('nunca reordena o executado: o prefixo sai na ordem em que aconteceu', () => {
    const first = planRuns({
      ...baseInput(),
      couriers: [courier('c1', { maxStops: 4 })],
    });
    expect(first.runs[0].stops).toHaveLength(4);
    const [p1, p2, p3] = first.runs[0].stops;
    // O motoboy entregou p2 antes de p1 (fato observado), e esta em p1 agora.
    const idx = (id: string) =>
      baseInput().stops.findIndex((s) => s.id === id) + 1;
    const replanned = replanRemaining(
      { ...baseInput(), couriers: [courier('c1', { maxStops: 4 })] },
      first,
      {
        courierId: 'c1',
        executedStopIds: [p2.id, p1.id],
        currentPositionIndex: idx(p1.id),
        nowIso: at(15),
      },
    );
    const run = replanned.runs[0];
    expect(run.stops.slice(0, 2).map((s) => s.id)).toEqual([p2.id, p1.id]);
    expect(run.stops[0]).toEqual({ ...p2, sequence: 1 });
    expect(run.stops[1]).toEqual({ ...p1, sequence: 2 });
    expect(
      run.stops
        .slice(2)
        .map((s) => s.id)
        .sort(),
    ).toEqual([p3.id, first.runs[0].stops[3].id].sort());
  });

  it('entregador ainda na loja sem nada executado devolve suas paradas ao conjunto livre', () => {
    const first = planRuns(baseInput());
    const target = first.runs[0];
    const replanned = replanRemaining(baseInput(), first, {
      courierId: target.courierId,
      executedStopIds: [],
      currentPositionIndex: 'origin',
      nowIso: at(2),
    });
    expect(replanned.executedPrefixLocked).toBe(true);
    const all = replanned.runs.flatMap((r) => r.stops.map((s) => s.id)).sort();
    expect(all).toEqual(['s1', 's2', 's3', 's4']);
    // Nao ha prefixo copiado: todos os horarios sao recalculados a partir de 12:02.
    for (const run of replanned.runs) {
      expect(Date.parse(run.departAt)).toBeGreaterThanOrEqual(
        Date.parse(at(2)),
      );
    }
  });

  it('prefixo com parada que nao era da corrida, ou entregador sem corrida, e erro explicito', () => {
    const first = planRuns(baseInput());
    const run = first.runs[0];
    expect(() =>
      replanRemaining(baseInput(), first, {
        courierId: run.courierId,
        executedStopIds: ['nao-existe'],
        currentPositionIndex: 'origin',
        nowIso: at(1),
      }),
    ).toThrow(/nao pertence a corrida/);
    expect(() =>
      replanRemaining(baseInput(), first, {
        courierId: 'c9',
        executedStopIds: [],
        currentPositionIndex: 'origin',
        nowIso: at(1),
      }),
    ).toThrow(/nao tem corrida no plano/);
  });
});

describe('planejador de corridas — E04 arco ausente nao vira custo inventado', () => {
  it('parada inalcancavel fica de fora como MISSING_ARC e o plano e PARTIAL', () => {
    // Ninguem chega em s2: todos os arcos que entram nela sao null.
    const matrix = matrixMin([
      [0, 3, null, 3],
      [3, 0, null, 1],
      [3, 1, 0, 1],
      [3, 1, null, 0],
    ]);
    const plan = planRuns(
      input({ stops: [stop('s1'), stop('s2'), stop('s3')], matrix }),
    );
    expect(plan.status).toBe('PARTIAL');
    expect(plan.unassigned.map((u) => u.id)).toEqual(['s2']);
    expect(plan.unassigned[0].reason).toContain(
      'sem tempo de viagem na matriz',
    );
    expect(plan.violations).toHaveLength(1);
    expect(plan.violations[0]).toMatchObject({
      code: 'MISSING_ARC',
      stopId: 's2',
    });
    expect(plan.violations[0].detail).toContain('-> s2');
    expect(ids(plan)[0].sort()).toEqual(['s1', 's3']);
    // Custo real das duas que sairam: O->s1 3 + s1->s3 1 (ou o inverso), nada de s2 somado.
    expect(plan.objective.totalTravelSec).toBe(4 * 60);
    expect(plan.dataQuality.missingArcs).toBe(3);
    expect(plan.dataQuality.matrixSource).toBe('provider');
  });

  it('um arco ausente e contornado quando existe ordem que nao passa por ele', () => {
    // Nao existe loja -> s2, mas existe s1 -> s2: s2 pode sair, so nao em primeiro.
    const matrix = matrixMin([
      [0, 3, null],
      [3, 0, 1],
      [3, 1, 0],
    ]);
    const plan = planRuns(input({ stops: [stop('s1'), stop('s2')], matrix }));
    expect(plan.status).toBe('FEASIBLE');
    expect(ids(plan)).toEqual([['s1', 's2']]);
    expect(plan.violations).toEqual([]);
  });

  it('metros ausentes no arco ficam null na parada, nunca 0', () => {
    const matrix = fromProviderMatrix({
      durations: [
        [0, 180],
        [180, 0],
      ],
      computedAt: NOW,
    });
    const plan = planRuns(input({ stops: [stop('s1')], matrix }));
    expect(plan.runs[0].stops[0].travelSecFromPrev).toBe(180);
    expect(plan.runs[0].stops[0].metersFromPrev).toBeNull();
  });

  it('retorno a loja sem arco e MISSING_ARC: a parada nao sai com volta inventada', () => {
    const matrix = matrixMin([
      [0, 3],
      [null, 0],
    ]);
    const base = input({ stops: [stop('s1')], matrix });
    const plan = planRuns({
      ...base,
      config: { ...base.config, returnToStore: true },
    });
    expect(plan.status).toBe('PARTIAL');
    expect(plan.runs).toEqual([]);
    expect(plan.violations[0]).toMatchObject({
      code: 'MISSING_ARC',
      stopId: 's1',
    });
    expect(plan.violations[0].detail).toContain('loja (retorno)');
  });
});

describe('planejador de corridas — determinismo e contrato do documento', () => {
  const matrix = matrixMin([
    [0, 4, 6, 5],
    [4, 0, 3, 7],
    [6, 5, 0, 2],
    [5, 7, 2, 0],
  ]);
  const build = (): PlanInput =>
    input({
      stops: [
        stop('s1', { promisedAt: at(30) }),
        stop('s2'),
        stop('s3', { units: 2 }),
      ],
      matrix,
      couriers: [courier('c1'), courier('c2', { availableAt: at(4) })],
    });

  it('mesma entrada -> mesmo id, mesma inputsVersion, mesmas corridas', () => {
    const a = planRuns(build());
    const b = planRuns(build());
    expect(a.id).toBe(b.id);
    expect(a.id).toMatch(/^plan_[0-9a-f]{32}$/);
    expect(a.inputsVersion).toBe(b.inputsVersion);
    expect(a.inputsVersion).toMatch(/^[0-9a-f]{64}$/);
    expect(a.runs).toEqual(b.runs);
    expect(a.unassigned).toEqual(b.unassigned);
    expect(a.alternatives).toEqual(b.alternatives);
    expect(a.objective).toEqual(b.objective);
  });

  it('a chave canonica ignora a ordem das propriedades, mas ve mudanca de dado e de semente', () => {
    const reference = planRuns(build());
    const reordered = build();
    reordered.stops = reordered.stops.map((s) => ({
      units: s.units,
      serviceSec: s.serviceSec,
      promisedAt: s.promisedAt,
      readyAt: s.readyAt,
      id: s.id,
    }));
    expect(planRuns(reordered).inputsVersion).toBe(reference.inputsVersion);
    const changed = build();
    changed.stops[1] = { ...changed.stops[1], units: 3 };
    expect(planRuns(changed).inputsVersion).not.toBe(reference.inputsVersion);
    const reseeded = build();
    reseeded.config = { ...reseeded.config, seed: 8 };
    expect(planRuns(reseeded).id).not.toBe(reference.id);
  });

  it('o documento carrega versao, base temporal, validade, qualidade e prefixo nao bloqueado', () => {
    const plan = planRuns(build());
    expect(plan.version).toBe(1);
    expect(plan.basedOnNow).toBe(NOW);
    expect(plan.expiresAt).toBe(at(2));
    expect(plan.executedPrefixLocked).toBe(false);
    expect(plan.dataQuality).toEqual({
      matrixSource: 'provider',
      missingArcs: 0,
      stopsWithoutReadyAt: 3,
      stopsWithoutPromise: 2,
    });
    expect(plan.alternatives.length).toBeLessThanOrEqual(3);
    for (const alt of plan.alternatives) {
      expect(alt.label).toMatch(
        /^(insercao-mais-barata|promessa-primeiro|ordem-semeada)$/,
      );
      // Alternativa nunca e melhor que o plano principal nem repete a mesma ordem.
      expect(alt.objective.hardViolations).toBe(0);
      expect(alt.runs.map((r) => r.stops.map((s) => s.id))).not.toEqual(
        ids(plan),
      );
    }
    for (const run of plan.runs) {
      expect(run.stops.map((s) => s.sequence)).toEqual(
        run.stops.map((_, i) => i + 1),
      );
      expect(run.returnAt).toBeNull();
      expect(run.returnSec).toBeNull();
    }
  });

  it('sem paradas: plano FEASIBLE vazio, sem erro', () => {
    const plan = planRuns(input({ stops: [], matrix: matrixMin([[0]]) }));
    expect(plan.status).toBe('FEASIBLE');
    expect(plan.runs).toEqual([]);
    expect(plan.objective).toEqual({
      hardViolations: 0,
      totalLateSec: 0,
      totalTravelSec: 0,
      totalIdleSec: 0,
    });
  });
});

describe('planejador de corridas — R2-B6 motivos como codigo (27/09/2026)', () => {
  const matrix = matrixMin([
    [0, 3, 3],
    [3, 0, 1],
    [3, 1, 0],
  ]);

  it('WAIT_READY e COURIER_RETURN_OVERDUE: codigo paralelo a cada frase, hora em ISO (nao no fuso)', () => {
    const plan = planRuns(
      input({
        stops: [stop('pronta'), stop('forno', { readyAt: at(5) })],
        matrix,
        couriers: [
          courier('c1', { availableAt: at(-7), availableBasis: 'returnDue' }),
        ],
        config: {
          timeBudgetMs: 5_000,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: false,
          seed: 7,
          timeZone: 'America/Sao_Paulo',
        },
      }),
    );
    const run = plan.runs[0];
    // Paralelos: mesmo tamanho, mesma ordem.
    expect(run.reasonCodes).toHaveLength(run.reasons.length);
    expect(run.reasonCodes).toEqual([
      {
        code: 'COURIER_RETURN_OVERDUE',
        params: { courierId: 'c1', returnDueAt: at(-7) },
      },
      { code: 'WAIT_READY', params: { stopId: 'forno', readyAt: at(5) } },
    ]);
    // A frase continua no fuso da filial; o codigo leva o instante cru.
    expect(run.reasons[0]).toContain('(08:53)');
    expect(run.reasons[1]).toContain('(09:05)');
  });

  it('sem motivo, sem codigo: corrida pronta com entregador na loja tem as duas listas vazias', () => {
    const plan = planRuns(input({ stops: [stop('a'), stop('b')], matrix }));
    expect(plan.runs[0].reasons).toEqual([]);
    expect(plan.runs[0].reasonCodes).toEqual([]);
  });

  it('ARC_MISSING nomeia o arco (origin -> parada) na ordem que o operador pediu', () => {
    const semLojaParaS2 = matrixMin([
      [0, 3, null],
      [3, 0, 1],
      [3, 1, 0],
    ]);
    const out = evaluateAssignment(
      input({ stops: [stop('s1'), stop('s2')], matrix: semLojaParaS2 }),
      [{ courierId: 'c1', stopIds: ['s2', 's1'] }],
    );
    expect(out.runs[0].reasonCodes).toEqual([
      { code: 'ARC_MISSING', params: { fromStopId: 'origin', stopId: 's2' } },
    ]);
    expect(out.runs[0].reasons[0]).toContain('arco loja -> s2 ausente');
  });

  it('PREFIX_LOCKED no replan: o codigo entra na mesma posicao da frase (primeira)', () => {
    const points = [
      ORIGIN,
      { lat: -23.5613, lng: -46.646 },
      { lat: -23.5613, lng: -46.636 },
    ];
    const estimated = fromHaversineEstimate(points, {
      speedKmh: 18,
      detourFactor: 1.3,
      computedAt: NOW,
    });
    const base = input({ stops: [stop('s1'), stop('s2')], matrix: estimated });
    const first = planRuns(base);
    const run = first.runs[0];
    const replanned = replanRemaining(base, first, {
      courierId: run.courierId,
      executedStopIds: [run.stops[0].id],
      currentPositionIndex:
        base.stops.findIndex((s) => s.id === run.stops[0].id) + 1,
      nowIso: at(8),
    });
    const locked = replanned.runs[0];
    expect(locked.reasonCodes[0]).toEqual({
      code: 'PREFIX_LOCKED',
      params: { count: 1 },
    });
    expect(locked.reasons[0]).toMatch(/prefixo executado \(1 parada\(s\)\)/);
    expect(locked.reasonCodes).toHaveLength(locked.reasons.length);
  });
});
