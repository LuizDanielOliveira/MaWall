import {
  computeRunProgress,
  type ProgressRunHead,
  type ProgressStop,
} from './run-progress';

/**
 * O PONTO DE REFERENCIA OPERACIONAL (Entregas V3 5.3), com os horarios do
 * roteiro (§2.4 do projeto do inc. 5): loja->A 10 min, A->B 6 min, volta de B
 * 9 min, saida as 20:00. A promessa (A 20:10, B 20:16) nunca e reescrita aqui.
 */
const DIA = '2026-09-28';
const t = (hhmm: string, ss = '00') => new Date(`${DIA}T${hhmm}:${ss}.000Z`);

function run(over: Partial<ProgressRunHead> = {}): ProgressRunHead {
  return {
    dispatchedAt: t('20:00'),
    planRevision: 1,
    planAppliedAt: null,
    planStartState: null,
    returnedAt: null,
    courierReportedReturnAt: null,
    closedAt: null,
    ...over,
  };
}

function stop(
  id: string,
  seq: number,
  over: Partial<ProgressStop> = {},
): ProgressStop {
  return {
    id,
    code: `#${id.toUpperCase()}`,
    status: 'DISPATCHED',
    routeSeq: seq,
    attemptNo: 1,
    latitude: -23.5 - seq / 100,
    longitude: -46.63,
    dispatchedAt: t('20:00'),
    arrivedAt: null,
    deliveredAt: null,
    courierReportedDeliveredAt: null,
    cancelledAt: null,
    returnedAt: null,
    legFromKind: null,
    legFromDeliveryId: null,
    legTargetLatitude: null,
    legTargetLongitude: null,
    hasRouteGeometry: true,
    routeSource: 'osrm',
    routeDurationSec: 600,
    hasReturnGeometry: false,
    returnRouteSource: null,
    returnRouteDurationSec: null,
    ...over,
  };
}

/** Loja->A (10 min), A->B (6 min), volta de B (9 min): o plano do despacho. */
function planoAB() {
  const a = stop('a', 1, {
    legFromKind: 'STORE',
    legTargetLatitude: -23.51,
    legTargetLongitude: -46.63,
    routeDurationSec: 600,
  });
  const b = stop('b', 2, {
    legFromKind: 'STOP',
    legFromDeliveryId: 'a',
    legTargetLatitude: -23.52,
    legTargetLongitude: -46.63,
    routeDurationSec: 360,
    hasReturnGeometry: true,
    returnRouteSource: 'osrm',
    returnRouteDurationSec: 540,
  });
  return { a, b };
}

function entregue(s: ProgressStop, at: Date): ProgressStop {
  return {
    ...s,
    status: 'DELIVERED',
    deliveredAt: at,
    courierReportedDeliveredAt: at,
  };
}

describe('RUN04 — a perna seguinte nasce do fato', () => {
  it('20:00 despacho: loja->A a partir da saida', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({ run: run(), stops: [a, b] });
    expect(p.reference).toEqual({
      kind: 'STORE_DEPARTURE',
      at: t('20:00').toISOString(),
    });
    expect(p.next).toEqual({ kind: 'STOP', deliveryId: 'a' });
    expect(p.activeLeg).toMatchObject({
      kind: 'TO_STOP',
      toDeliveryId: 'a',
      from: { kind: 'STORE' },
      startsAt: t('20:00').toISOString(),
      startsAtBasis: 'DEPARTURE',
      geometry: { deliveryId: 'a', column: 'route' },
      geometryQuality: 'ROUTED',
      durationSec: 600,
      positionState: 'ON_PLAN',
    });
    expect(p.divergence).toEqual([]);
    expect(p.needsReview).toBe(false);
  });

  it.each([
    ['20:07', 'cedo'],
    ['20:18', 'tarde'],
  ])(
    'A entregue as %s (%s): A->B comeca no fato, nunca no horario planejado',
    (hora) => {
      const { a, b } = planoAB();
      const p = computeRunProgress({
        run: run(),
        stops: [entregue(a, t(hora)), b],
      });
      expect(p.reference).toEqual({
        kind: 'STOP_COMPLETED',
        deliveryId: 'a',
        at: t(hora).toISOString(),
      });
      expect(p.next).toEqual({ kind: 'STOP', deliveryId: 'b' });
      expect(p.activeLeg).toMatchObject({
        from: { kind: 'STOP', deliveryId: 'a' },
        startsAt: t(hora).toISOString(),
        startsAtBasis: 'STOP_COMPLETED',
        geometry: { deliveryId: 'b', column: 'route' },
        durationSec: 360,
        positionState: 'ON_PLAN',
      });
      // B nunca e marcada por relogio: continua a proxima, aberta.
      expect(p.returnEstimate).toBeNull();
    },
  );

  it('20:25 B entregue: a volta sai de B e returnDueAt = 20:34', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [entregue(a, t('20:07')), entregue(b, t('20:25'))],
    });
    expect(p.next).toEqual({ kind: 'RETURN' });
    expect(p.activeLeg).toMatchObject({
      kind: 'RETURN',
      from: { kind: 'STOP', deliveryId: 'b' },
      startsAt: t('20:25').toISOString(),
      geometry: { deliveryId: 'b', column: 'return' },
      geometryQuality: 'ROUTED',
      durationSec: 540,
      positionState: 'ON_PLAN',
    });
    expect(p.returnEstimate).toEqual({
      fromDeliveryId: 'b',
      dueAt: t('20:34').toISOString(),
      basis: 'ROUTER',
    });
  });

  it('com a presenca registrada nao ha proxima nem perna', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run({ returnedAt: t('20:36') }),
      stops: [entregue(a, t('20:07')), entregue(b, t('20:25'))],
    });
    expect(p.next).toBeNull();
    expect(p.activeLeg).toBeNull();
    expect(p.needsReview).toBe(false);
  });

  it('a conclusao e a mais cedo entre a baixa e o relato; o dinheiro nao conta', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [
        {
          ...a,
          status: 'DELIVERED',
          courierReportedDeliveredAt: t('20:07'),
          deliveredAt: t('20:09'),
        },
        b,
      ],
    });
    expect(p.activeLeg?.startsAt).toBe(t('20:07').toISOString());
  });
});

describe('RUN05 — B entregue antes de A', () => {
  it('20:09 B entregue: A fica sem geometria (loja->A nao sai de B), ORDER_DIFFERS', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [a, entregue(b, t('20:09'))],
    });
    expect(p.reference).toMatchObject({
      kind: 'STOP_COMPLETED',
      deliveryId: 'b',
    });
    expect(p.next).toEqual({ kind: 'STOP', deliveryId: 'a' });
    expect(p.activeLeg).toMatchObject({
      toDeliveryId: 'a',
      from: { kind: 'STOP', deliveryId: 'b' },
      geometry: null,
      geometryQuality: 'NONE',
      durationSec: null,
      positionState: 'UNCERTAIN',
    });
    expect(p.divergence).toContain('ORDER_DIFFERS');
    expect(p.needsReview).toBe(true);
  });

  it('20:30 A entregue sem replanejar: a volta de B NUNCA e usada; pendente ate derivar de A', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [entregue(a, t('20:30')), entregue(b, t('20:09'))],
    });
    expect(p.next).toEqual({ kind: 'RETURN' });
    expect(p.activeLeg).toMatchObject({
      kind: 'RETURN',
      from: { kind: 'STOP', deliveryId: 'a' },
      geometry: null,
      geometryQuality: 'NONE',
    });
    expect(p.returnEstimate).toEqual({
      fromDeliveryId: 'a',
      dueAt: null,
      basis: 'PENDING',
    });
    expect(p.divergence).toContain('RETURN_ORIGIN_CHANGED');
  });

  it('volta derivada de A (roteada): returnDueAt = 20:30 + d(A->loja)', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [
        {
          ...entregue(a, t('20:30')),
          hasReturnGeometry: true,
          returnRouteSource: 'mapbox',
          returnRouteDurationSec: 720,
        },
        entregue(b, t('20:09')),
      ],
    });
    expect(p.activeLeg).toMatchObject({
      geometry: { deliveryId: 'a', column: 'return' },
      positionState: 'ON_PLAN',
      startsAt: t('20:30').toISOString(),
    });
    expect(p.returnEstimate).toEqual({
      fromDeliveryId: 'a',
      dueAt: t('20:42').toISOString(),
      basis: 'ROUTER',
    });
  });

  it('volta em linha reta nunca da returnDueAt (D4)', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [
        entregue(a, t('20:07')),
        { ...entregue(b, t('20:25')), returnRouteSource: 'straight' },
      ],
    });
    expect(p.activeLeg).toMatchObject({ geometryQuality: 'STRAIGHT' });
    expect(p.returnEstimate).toEqual({
      fromDeliveryId: 'b',
      dueAt: null,
      basis: 'PENDING',
    });
  });
});

describe('RUN06 — cancelar B em loja->A->B->C', () => {
  function planoABC() {
    const { a, b } = planoAB();
    const c = stop('c', 3, {
      legFromKind: 'STOP',
      legFromDeliveryId: 'b',
      legTargetLatitude: -23.53,
      legTargetLongitude: -46.63,
      hasReturnGeometry: true,
      returnRouteSource: 'osrm',
      returnRouteDurationSec: 540,
    });
    return {
      a,
      b: {
        ...b,
        hasReturnGeometry: false,
        returnRouteSource: null,
        returnRouteDurationSec: null,
      },
      c,
    };
  }

  it('A 20:07, B cancelada 20:09: proxima C, B->C recusada, STOP_REMOVED, relogio da mudanca', () => {
    const { a, b, c } = planoABC();
    const p = computeRunProgress({
      run: run(),
      stops: [
        entregue(a, t('20:07')),
        { ...b, status: 'CANCELLED', cancelledAt: t('20:09') },
        c,
      ],
    });
    expect(p.reference).toMatchObject({
      kind: 'STOP_COMPLETED',
      deliveryId: 'a',
    });
    expect(p.next).toEqual({ kind: 'STOP', deliveryId: 'c' });
    expect(p.activeLeg).toMatchObject({
      from: { kind: 'STOP', deliveryId: 'a' },
      geometry: null,
      positionState: 'UNCERTAIN',
      startsAt: t('20:09').toISOString(),
      startsAtBasis: 'PLAN_CHANGED',
    });
    expect(p.removed).toEqual([
      {
        deliveryId: 'b',
        reason: 'CANCELLED',
        visited: false,
        goodsOnBoard: true,
      },
    ]);
    expect(p.divergence).toContain('STOP_REMOVED');
  });

  it('replanejado a partir de A (revisao 2, sem GPS): A->C UNCERTAIN desde a aplicacao', () => {
    const { a, b, c } = planoABC();
    const p = computeRunProgress({
      run: run({
        planRevision: 2,
        planAppliedAt: t('20:10'),
        planStartState: 'UNCERTAIN',
      }),
      startPoint: {
        kind: 'STOP',
        deliveryId: 'a',
        at: t('20:07').toISOString(),
      },
      stops: [
        entregue(a, t('20:07')),
        { ...b, status: 'CANCELLED', cancelledAt: t('20:09') },
        { ...c, routeSeq: 2, legFromDeliveryId: 'a' },
      ],
    });
    expect(p.planRevision).toBe(2);
    expect(p.reference).toMatchObject({
      kind: 'REPLAN_START',
      deliveryId: 'a',
    });
    expect(p.activeLeg).toMatchObject({
      geometry: { deliveryId: 'c', column: 'route' },
      positionState: 'UNCERTAIN',
      startsAt: t('20:10').toISOString(),
      startsAtBasis: 'REPLAN_APPLIED',
    });
  });

  it('replanejado do GPS fresco: perna do ponto ON_PLAN desde a hora do GPS', () => {
    const { a, b, c } = planoABC();
    const p = computeRunProgress({
      run: run({
        planRevision: 2,
        planAppliedAt: t('20:10'),
        planStartState: 'ON_PLAN',
      }),
      startPoint: { kind: 'POINT', at: t('20:09', '50').toISOString() },
      stops: [
        entregue(a, t('20:07')),
        { ...b, status: 'CANCELLED', cancelledAt: t('20:09') },
        { ...c, routeSeq: 2, legFromKind: 'POINT', legFromDeliveryId: null },
      ],
    });
    expect(p.activeLeg).toMatchObject({
      from: { kind: 'POINT' },
      geometry: { deliveryId: 'c', column: 'route' },
      positionState: 'ON_PLAN',
      startsAt: t('20:09', '50').toISOString(),
      startsAtBasis: 'GPS_OBSERVED',
    });
  });
});

describe('RUN07 — cancelar a ultima, cancelar tudo', () => {
  it('RUN07a: B entregue 20:15, C cancelada 20:16: volta de B, UNCERTAIN desde 20:16', () => {
    const { a, b } = planoAB();
    const c = stop('c', 3, { legFromKind: 'STOP', legFromDeliveryId: 'b' });
    const p = computeRunProgress({
      run: run(),
      stops: [
        entregue(a, t('20:07')),
        entregue(b, t('20:15')),
        { ...c, status: 'CANCELLED', cancelledAt: t('20:16') },
      ],
    });
    expect(p.next).toEqual({ kind: 'RETURN' });
    expect(p.activeLeg).toMatchObject({
      kind: 'RETURN',
      from: { kind: 'STOP', deliveryId: 'b' },
      positionState: 'UNCERTAIN',
      startsAt: t('20:16').toISOString(),
    });
    expect(p.removed).toEqual([
      {
        deliveryId: 'c',
        reason: 'CANCELLED',
        visited: false,
        goodsOnBoard: true,
      },
    ]);
  });

  it('RUN07b: tudo cancelado na rua: referencia a saida, origem da volta desconhecida, sem returnDueAt', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [
        { ...a, status: 'CANCELLED', cancelledAt: t('20:05') },
        { ...b, status: 'CANCELLED', cancelledAt: t('20:06') },
      ],
    });
    expect(p.reference.kind).toBe('STORE_DEPARTURE');
    expect(p.next).toEqual({ kind: 'RETURN' });
    expect(p.activeLeg).toMatchObject({
      geometry: null,
      from: { kind: 'STORE' },
    });
    expect(p.returnEstimate).toEqual({
      fromDeliveryId: null,
      dueAt: null,
      basis: 'UNKNOWN_ORIGIN',
    });
    expect(p.removed.map((item) => item.goodsOnBoard)).toEqual([true, true]);
  });

  it('parada cancelada visitada (chegou e nao entregou) fica visitada, com a mercadoria', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [
        entregue(a, t('20:07')),
        {
          ...b,
          status: 'CANCELLED',
          arrivedAt: t('20:14'),
          cancelledAt: t('20:16'),
        },
      ],
    });
    expect(p.removed[0]).toMatchObject({ visited: true, goodsOnBoard: true });
    // Chegar nao e concluir: a referencia continua sendo A.
    expect(p.reference).toMatchObject({
      kind: 'STOP_COMPLETED',
      deliveryId: 'a',
    });
  });
});

describe('divergencias restantes', () => {
  it('ADDRESS_CHANGED: a perna medida chega a mais de 50 m da casa de agora e nao e desenhada', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [{ ...a, latitude: -23.515 }, b],
    });
    expect(p.divergence).toContain('ADDRESS_CHANGED');
    expect(p.activeLeg?.geometry).toBeNull();
  });

  it('LEG_ORIGIN_UNKNOWN e UNASSIGNED: a perna sai de uma parada que saiu da corrida', () => {
    // A foi desatribuida: saiu da corrida (runId nulo) e so a revisao a lista.
    const { b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      planStopIds: ['a', 'b'],
      stops: [b],
    });
    expect(p.divergence).toEqual(
      expect.arrayContaining(['LEG_ORIGIN_UNKNOWN', 'STOP_REMOVED']),
    );
    expect(p.removed).toEqual([
      {
        deliveryId: 'a',
        reason: 'UNASSIGNED',
        visited: false,
        goodsOnBoard: false,
      },
    ]);
    expect(p.activeLeg?.geometry).toBeNull();
  });

  it('STOP_REMOVED vale enquanto o plano em vigor ainda espera a tirada; depois da revisao que a deixou de fora, so `removed` fica', () => {
    const { a, b } = planoAB();
    const cancelada: ProgressStop = {
      ...a,
      status: 'CANCELLED',
      cancelledAt: t('20:03'),
    };
    // O plano da saida (revisao 1) ainda tinha A: divergencia.
    const antes = computeRunProgress({
      run: run(),
      planStopIds: ['a', 'b'],
      stops: [cancelada, b],
    });
    expect(antes.divergence).toContain('STOP_REMOVED');
    expect(antes.needsReview).toBe(true);
    // A revisao 2 ja so tem B: A continua tirada (a sacola), sem divergencia.
    const depois = computeRunProgress({
      run: run({ planRevision: 2 }),
      planStopIds: ['b'],
      stops: [cancelada, b],
    });
    expect(depois.divergence).not.toContain('STOP_REMOVED');
    expect(depois.removed).toEqual([
      {
        deliveryId: 'a',
        reason: 'CANCELLED',
        visited: false,
        goodsOnBoard: true,
      },
    ]);
  });

  it('linha legada (sem proveniencia) infere a cadeia pela ordem, com as canceladas no lugar', () => {
    const a = stop('a', 1);
    const b = stop('b', 2);
    const p = computeRunProgress({
      run: run(),
      stops: [entregue(a, t('20:07')), b],
    });
    expect(p.activeLeg).toMatchObject({
      geometry: { deliveryId: 'b', column: 'route' },
      positionState: 'ON_PLAN',
    });
  });

  it('duas entregas no mesmo instante: a referencia e a mais adiante no plano', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [entregue(b, t('20:12')), entregue(a, t('20:12'))],
    });
    expect(p.reference).toMatchObject({ deliveryId: 'b' });
    expect(p.returnEstimate?.dueAt).toBe(t('20:21').toISOString());
  });

  it('concluir prova ter saido: saida carimbada depois da entrega nao volta a referencia para a loja', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run({ dispatchedAt: t('20:30') }),
      stops: [entregue(a, t('20:07')), entregue(b, t('20:12'))],
    });
    expect(p.reference).toMatchObject({
      kind: 'STOP_COMPLETED',
      deliveryId: 'b',
    });
    expect(p.returnEstimate?.fromDeliveryId).toBe('b');
  });

  it('e deterministico: a ordem da entrada nao muda o resultado (F5)', () => {
    const { a, b } = planoAB();
    const stops = [entregue(a, t('20:07')), b];
    expect(computeRunProgress({ run: run(), stops })).toEqual(
      computeRunProgress({ run: run(), stops: [...stops].reverse() }),
    );
  });

  it('retorno legado por parada nao muda a referencia (V3-RUN09)', () => {
    const { a, b } = planoAB();
    const semRetorno = computeRunProgress({
      run: run(),
      stops: [entregue(a, t('20:07')), b],
    });
    const comRetorno = computeRunProgress({
      run: run(),
      stops: [{ ...entregue(a, t('20:07')), returnedAt: t('20:08') }, b],
    });
    expect(comRetorno).toEqual(semRetorno);
  });
});

/**
 * A JUNCAO DO 4.5 COM O 5.3 (28/09/2026). A loja encerra a tentativa numa
 * parada (`RETURN_TO_STORE`): ela continua DISPATCHED, com a comida na moto,
 * mas nao e mais destino. Antes da juncao o "sobrou alguem na rua?" do 4.5
 * (no "Entreguei") ignorava essa parada e a referencia do 5.3 nao — a mesma
 * corrida tinha duas respostas, e a previsao de volta nunca nascia.
 */
describe('juncao 4.5 x 5.3 — a tentativa encerrada nao e destino', () => {
  it('A encerrada as 20:05: a proxima e B, e o relogio conta da mudanca', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [{ ...a, attemptEndedAt: t('20:05') }, b],
    });
    expect(p.next).toEqual({ kind: 'STOP', deliveryId: 'b' });
    // A perna ate B saia de A: sem ela, sem geometria, posicao incerta desde
    // que a loja encerrou a tentativa — como na parada cancelada no caminho.
    expect(p.activeLeg).toMatchObject({
      kind: 'TO_STOP',
      toDeliveryId: 'b',
      from: { kind: 'STORE' },
      startsAt: t('20:05').toISOString(),
      startsAtBasis: 'PLAN_CHANGED',
      geometry: null,
      positionState: 'UNCERTAIN',
    });
    // Nada a mais na forma: a parada que volta nao vira "tirada pela loja"
    // (o portal a mostra como `returningGoods`, pela ocorrencia).
    expect(p.removed).toEqual([]);
  });

  it('B entregue as 20:20 com A encerrada: a volta sai de B e returnDueAt = 20:29', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [{ ...a, attemptEndedAt: t('20:05') }, entregue(b, t('20:20'))],
    });
    expect(p.next).toEqual({ kind: 'RETURN' });
    expect(p.returnEstimate).toEqual({
      fromDeliveryId: 'b',
      dueAt: t('20:29').toISOString(),
      basis: 'ROUTER',
    });
    expect(p.activeLeg).toMatchObject({
      kind: 'RETURN',
      from: { kind: 'STOP', deliveryId: 'b' },
      positionState: 'ON_PLAN',
    });
  });

  it('A entregue e B (a ultima) encerrada: volta de A, pendente e a revisar', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [entregue(a, t('20:10')), { ...b, attemptEndedAt: t('20:12') }],
    });
    expect(p.next).toEqual({ kind: 'RETURN' });
    expect(p.returnEstimate).toEqual({
      fromDeliveryId: 'a',
      dueAt: null,
      basis: 'PENDING',
    });
    expect(p.divergence).toContain('RETURN_ORIGIN_CHANGED');
    expect(p.needsReview).toBe(true);
  });

  it('D9: o cliente apareceu e o "Entreguei" limpou a marca — e fato, nao destino', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [{ ...entregue(a, t('20:12')), attemptEndedAt: null }, b],
    });
    expect(p.reference).toMatchObject({
      kind: 'STOP_COMPLETED',
      deliveryId: 'a',
    });
    expect(p.next).toEqual({ kind: 'STOP', deliveryId: 'b' });
  });

  /*
   * DECISAO DO 4.8 (o projeto do 4.8 e o do replanejamento nao decidem): a
   * tentativa encerrada NO MEIO da corrida nao acusa "Rota a revisar". O
   * portal ja a mostra voltando com a comida (`returningGoods`, pela
   * ocorrencia) e a Central mostra o chip da mercadoria voltando; acusar a
   * revisao levaria a um plano novo cujo aviso ("B foi cancelada — nao va
   * ate la") repetiria o mesmo fato no celular. O replanejamento continua
   * possivel pelo inspetor, com o motivo `GOODS_RETURN`. So a ULTIMA parada
   * encerrada acusa, e pelo que mudou de verdade na rota: a origem da volta
   * (`RETURN_ORIGIN_CHANGED`, teste acima).
   */
  it('decisao 4.8: a tentativa encerrada no meio nao acusa revisao — nenhuma divergencia nova, nenhum motivo de tentativa', () => {
    const { a, b } = planoAB();
    const p = computeRunProgress({
      run: run(),
      stops: [{ ...a, attemptEndedAt: t('20:05') }, b],
    });
    expect(p.divergence).toEqual([]);
    expect(p.needsReview).toBe(false);
    const comA = computeRunProgress({
      run: run(),
      stops: [entregue(a, t('20:10')), b],
    });
    expect(comA.needsReview).toBe(false);
  });

  it('sem a marca (linha anterior ao 4.5) nada muda', () => {
    const { a, b } = planoAB();
    const semCampo = computeRunProgress({ run: run(), stops: [a, b] });
    const nula = computeRunProgress({
      run: run(),
      stops: [
        { ...a, attemptEndedAt: null },
        { ...b, attemptEndedAt: null },
      ],
    });
    expect(nula).toEqual(semCampo);
  });
});
