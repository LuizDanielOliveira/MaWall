import {
  classifyIfoodEndpoint,
  computeIfoodMisuseSnapshot,
  describeIfoodMisuseViolation,
  IFOOD_ENDPOINT_FAMILIES,
  IFOOD_MISUSE_THRESHOLDS,
  IfoodMisuseMetricsRecorder,
  packIfoodRequestSamples,
  unpackIfoodRequestSamples,
  withInactivityFallback,
  type IfoodRequestObservation,
} from './ifood-misuse-metrics';

const BASE = 'https://merchant-api.ifood.com.br';
const CONNECTION = 'conn-1';
const T0 = Date.parse('2026-08-22T12:00:00.000Z');
const HOUR = 60 * 60 * 1_000;

function observation(
  partial: Partial<IfoodRequestObservation> & { url: string },
): IfoodRequestObservation {
  return {
    connectionId: CONNECTION,
    method: 'GET',
    status: 200,
    ...partial,
    url: partial.url.startsWith('http') ? partial.url : `${BASE}${partial.url}`,
  };
}

/**
 * O que este spec prende: a classificacao de URL (a politica e POR
 * ENDPOINT), a janela de 24 h, cada veredito com o SEU limiar e as duas
 * guardas contra falso positivo (amostra minima e tolerancia de polling).
 */
describe('classifyIfoodEndpoint', () => {
  it.each([
    ['GET', '/events/v1.0/events:polling', 'polling', null],
    ['POST', '/events/v1.0/events/acknowledgment', 'ack', null],
    ['GET', '/order/v1.0/orders/abc-123', 'order-detail', 'abc-123'],
    ['GET', '/order/v1.0/orders/a%20b', 'order-detail', 'a b'],
    ['POST', '/order/v1.0/orders/abc/confirm', 'confirm', null],
    [
      'POST',
      '/order/v1.0/orders/abc/startPreparation',
      'startPreparation',
      null,
    ],
    ['POST', '/order/v1.0/orders/abc/readyToPickup', 'readyToPickup', null],
    ['POST', '/order/v1.0/orders/abc/dispatch', 'dispatch', null],
    [
      'POST',
      '/order/v1.0/orders/abc/requestCancellation',
      'requestCancellation',
      null,
    ],
    ['GET', '/order/v1.0/orders/abc/cancellationReasons', 'other', null],
    ['GET', '/order/v1.0/orders/abc/tracking', 'other', null],
    ['GET', '/merchant/v1.0/merchants', 'merchants', null],
    ['GET', '/merchant/v1.0/merchants?page=1&size=100', 'merchants', null],
    ['GET', '/merchant/v1.0/merchants/m1', 'merchants', null],
    ['GET', '/merchant/v1.0/merchants/m1/status', 'merchant-status', null],
    [
      'POST',
      '/merchant/v1.0/merchants/m1/interruptions',
      'interruptions',
      null,
    ],
    [
      'DELETE',
      '/merchant/v1.0/merchants/m1/interruptions/i1',
      'interruptions',
      null,
    ],
    ['PUT', '/merchant/v1.0/merchants/m1/opening-hours', 'merchants', null],
    ['GET', '/catalog/v2.0/merchants/m1/catalogs', 'catalog', null],
    ['GET', '/financial/v3.0/merchants/m1/sales?x=1', 'financial', null],
    ['POST', '/authentication/v1.0/oauth/token', 'other', null],
    ['POST', '/shipping/v1.0/orders/abc/requestDriver', 'other', null],
  ])('%s %s -> %s', (method, path, family, orderId) => {
    expect(classifyIfoodEndpoint(method, `${BASE}${path}`)).toEqual({
      family,
      orderId,
    });
    // Caminho puro tambem serve (o spec do adapter monta URLs completas).
    expect(classifyIfoodEndpoint(method, path).family).toBe(family);
  });

  it('covers every family the policy names', () => {
    expect(IFOOD_ENDPOINT_FAMILIES).toEqual([
      'polling',
      'ack',
      'order-detail',
      'confirm',
      'startPreparation',
      'readyToPickup',
      'dispatch',
      'requestCancellation',
      'merchants',
      'merchant-status',
      'interruptions',
      'catalog',
      'financial',
      'other',
    ]);
  });
});

describe('IfoodMisuseMetricsRecorder', () => {
  it('counts requests by family and status class, keeping 401/404/429 apart', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const detail = (status: number, id = 'o1') =>
      recorder.record(
        observation({ url: `/order/v1.0/orders/${id}`, status }),
        T0,
      );
    detail(200);
    detail(404);
    detail(401);
    detail(429);
    detail(503);
    recorder.record(
      observation({ url: '/order/v1.0/orders/o1', status: 0 }),
      T0,
    );

    const snapshot = recorder.snapshot(CONNECTION, T0);
    const stats = snapshot.families['order-detail'];
    expect(stats).toMatchObject({
      requests: 6,
      ok: 1,
      errors4xx: 3,
      errors5xx: 1,
      status401: 1,
      status404: 1,
      status429: 1,
      transportFailures: 1,
    });
    // Falha de transporte nao entra no denominador: 4 erros em 5 respostas.
    expect(stats.errorRatePct).toBe(80);
    expect(snapshot.totals).toEqual({
      requests: 6,
      errors4xx: 3,
      errors5xx: 1,
      transportFailures: 1,
    });
    expect(snapshot.sampled).toBe(true);
    expect(snapshot.lastActivityAtMs).toBe(T0);
  });

  it('slides the 24 h window: samples older than the window fall out', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    recorder.record(
      observation({ url: '/events/v1.0/events:polling', status: 204 }),
      T0,
    );
    recorder.record(
      observation({ url: '/events/v1.0/events:polling', status: 204 }),
      T0 + 12 * HOUR,
    );
    expect(recorder.snapshot(CONNECTION, T0 + 12 * HOUR).polling.requests).toBe(
      2,
    );
    // 24 h + 1 ms depois da primeira: so a segunda sobrevive.
    expect(
      recorder.snapshot(CONNECTION, T0 + 24 * HOUR + 1).polling.requests,
    ).toBe(1);
    // Depois das duas: conexao sem amostra e some da lista.
    const empty = recorder.snapshot(CONNECTION, T0 + 48 * HOUR);
    expect(empty.sampled).toBe(false);
    expect(empty.totals.requests).toBe(0);
    expect(empty.violations).toEqual([]);
    expect(recorder.connectionIds()).toEqual([]);
  });

  it('raises ERROR_RATE_ENDPOINT only above the family threshold and the minimum sample', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    // 19 chamadas, 1 erro = 5,26% > 1%, mas abaixo da amostra minima (20).
    for (let i = 0; i < 18; i += 1) {
      recorder.record(
        observation({ url: '/events/v1.0/events:polling', status: 204 }),
        T0 + i * 30_000,
      );
    }
    recorder.record(
      observation({ url: '/events/v1.0/events:polling', status: 500 }),
      T0 + 18 * 30_000,
    );
    expect(recorder.snapshot(CONNECTION, T0 + HOUR).violations).toEqual([]);

    // A 20a chamada completa a amostra: 1/20 = 5% > 1% -> violacao.
    recorder.record(
      observation({ url: '/events/v1.0/events:polling', status: 204 }),
      T0 + 19 * 30_000,
    );
    const snapshot = recorder.snapshot(CONNECTION, T0 + HOUR);
    expect(snapshot.families.polling.violated).toBe(true);
    expect(snapshot.violations).toEqual([
      {
        type: 'ERROR_RATE_ENDPOINT',
        family: 'polling',
        ratePct: 5,
        thresholdPct: 1,
        requests: 20,
        errors: 1,
      },
    ]);
  });

  it('applies 2% to order-detail and measures no rate on families the policy does not name', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    // 100 detalhes, 2 com 404 = exatamente 2%: NAO viola (a regra e >2%).
    for (let i = 0; i < 100; i += 1) {
      recorder.record(
        observation({
          url: `/order/v1.0/orders/o${i}`,
          status: i < 2 ? 404 : 200,
        }),
        T0 + i,
      );
    }
    // Catalogo com 100% de erro: taxa calculada, limiar null, sem violacao.
    for (let i = 0; i < 25; i += 1) {
      recorder.record(
        observation({ url: '/catalog/v2.0/merchants/m/catalogs', status: 403 }),
        T0 + i,
      );
    }
    const snapshot = recorder.snapshot(CONNECTION, T0 + 1_000);
    expect(snapshot.families['order-detail'].errorRatePct).toBe(2);
    expect(snapshot.families['order-detail'].thresholdPct).toBe(2);
    expect(snapshot.families.catalog).toMatchObject({
      errorRatePct: 100,
      thresholdPct: null,
      violated: false,
    });
    expect(snapshot.violations).toEqual([]);

    // O terceiro 404 passa de 2%.
    recorder.record(
      observation({ url: '/order/v1.0/orders/o100', status: 404 }),
      T0 + 200,
    );
    expect(
      recorder.snapshot(CONNECTION, T0 + 1_000).violations.map((v) => v.type),
    ).toEqual(['ERROR_RATE_ENDPOINT']);
  });

  it('derives the ACK ratio from polling bodies and ack request bodies', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const events = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}` }));
    recorder.record(
      observation({
        url: '/events/v1.0/events:polling',
        responseBody: events(20, 'e'),
      }),
      T0,
    );
    recorder.record(
      observation({
        method: 'POST',
        url: '/events/v1.0/events/acknowledgment',
        requestBody: JSON.stringify(events(18, 'e')),
      }),
      T0 + 1_000,
    );
    // Ack recusado nao confirma nada.
    recorder.record(
      observation({
        method: 'POST',
        url: '/events/v1.0/events/acknowledgment',
        status: 400,
        requestBody: JSON.stringify(events(2, 'e')),
      }),
      T0 + 2_000,
    );
    const snapshot = recorder.snapshot(CONNECTION, T0 + 3_000);
    expect(snapshot.ack).toEqual({
      eventsReceived: 20,
      eventsAcknowledged: 18,
      ratioPct: 90,
      redeliveredEvents: 0,
    });
    expect(snapshot.violations).toEqual([
      {
        type: 'ACK_RATIO_LOW',
        ratioPct: 90,
        thresholdPct: 95,
        received: 20,
        acknowledged: 18,
      },
    ]);
  });

  it('does not raise ACK_RATIO_LOW below the minimum event sample and caps the ratio at 100', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    recorder.record(
      observation({
        url: '/events/v1.0/events:polling',
        responseBody: [{ id: 'a' }, { id: 'b' }],
      }),
      T0,
    );
    // 2 recebidos, 0 confirmados: 0% mas amostra de 2 < 20.
    expect(recorder.snapshot(CONNECTION, T0).violations).toEqual([]);
    recorder.record(
      observation({
        method: 'POST',
        url: '/events/v1.0/events/acknowledgment',
        requestBody: JSON.stringify([{ id: 'a' }, { id: 'b' }, { id: 'c' }]),
      }),
      T0 + 1,
    );
    expect(recorder.snapshot(CONNECTION, T0 + 1).ack.ratioPct).toBe(100);
  });

  it('counts redelivered events (the ack strike) when the same id comes back', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    recorder.record(
      observation({
        url: '/events/v1.0/events:polling',
        responseBody: [{ id: 'a' }, { id: 'b' }],
      }),
      T0,
    );
    recorder.record(
      observation({
        url: '/events/v1.0/events:polling',
        responseBody: [{ id: 'b' }, { id: 'c' }],
      }),
      T0 + 30_000,
    );
    expect(recorder.snapshot(CONNECTION, T0 + 30_000).ack).toMatchObject({
      eventsReceived: 4,
      redeliveredEvents: 1,
    });
  });

  it('raises ORDER_DETAIL_OVERREAD when one order is read more than 10 times', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    for (let i = 0; i < 10; i += 1) {
      recorder.record(observation({ url: '/order/v1.0/orders/hot' }), T0 + i);
    }
    recorder.record(observation({ url: '/order/v1.0/orders/cold' }), T0);
    let snapshot = recorder.snapshot(CONNECTION, T0 + 100);
    // Exatamente 10 ainda esta dentro da politica.
    expect(snapshot.orderDetail).toEqual({
      orders: 2,
      reads: 11,
      overReadOrders: 0,
      maxReadsPerOrder: 10,
      topOrders: [
        { orderId: 'hot', reads: 10 },
        { orderId: 'cold', reads: 1 },
      ],
    });
    expect(snapshot.violations).toEqual([]);

    recorder.record(observation({ url: '/order/v1.0/orders/hot' }), T0 + 11);
    snapshot = recorder.snapshot(CONNECTION, T0 + 100);
    expect(snapshot.orderDetail.overReadOrders).toBe(1);
    expect(snapshot.violations).toEqual([
      { type: 'ORDER_DETAIL_OVERREAD', orders: 1, maxReads: 11, limit: 10 },
    ]);
    // Leituras de acao (confirm) nao contam como leitura de detalhe.
    recorder.record(
      observation({ method: 'POST', url: '/order/v1.0/orders/cold/confirm' }),
      T0 + 12,
    );
    expect(recorder.snapshot(CONNECTION, T0 + 100).orderDetail.reads).toBe(12);
  });

  it('measures the polling cadence, ignoring the immediate 401 retry, and tolerates two fast intervals', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const poll = (atMs: number, status = 204) =>
      recorder.record(
        observation({ url: '/events/v1.0/events:polling', status }),
        atMs,
      );
    poll(T0);
    poll(T0 + 30_000);
    // Token revogado: 401 e repoll imediato — nao e cadencia rapida.
    poll(T0 + 60_000, 401);
    poll(T0 + 60_050);
    poll(T0 + 90_050);
    let snapshot = recorder.snapshot(CONNECTION, T0 + 100_000);
    expect(snapshot.polling).toEqual({
      requests: 5,
      lastAtMs: T0 + 90_050,
      minIntervalMs: 30_000,
      fastIntervals: 0,
    });
    expect(snapshot.violations).toEqual([]);

    // Tolerancia ZERO (P1-5): o PRIMEIRO intervalo curto ja e violacao. O
    // "Sincronizar agora" deixou de ser motivo legitimo — ele agenda a
    // execucao para `ultimo + 30 s` em vez de furar a janela.
    poll(T0 + 95_050);
    snapshot = recorder.snapshot(CONNECTION, T0 + 100_050);
    expect(snapshot.polling.fastIntervals).toBe(1);
    expect(snapshot.violations).toEqual([
      {
        type: 'POLLING_TOO_FAST',
        minIntervalMs: 5_000,
        limitMs: 30_000,
        fastIntervals: 1,
      },
    ]);

    // Repetido: a contagem sobe (e o alerta vira CRITICAL no motor).
    poll(T0 + 100_050);
    poll(T0 + 105_050);
    snapshot = recorder.snapshot(CONNECTION, T0 + 110_000);
    expect(snapshot.violations).toEqual([
      {
        type: 'POLLING_TOO_FAST',
        minIntervalMs: 5_000,
        limitMs: 30_000,
        fastIntervals: 3,
      },
    ]);
  });

  it('raises INACTIVITY from the database fallback when the window has no sample', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const snapshot = recorder.snapshot(CONNECTION, T0);
    expect(snapshot.sampled).toBe(false);
    const ninetyOneDays = 91 * 24 * HOUR;
    const stale = withInactivityFallback(snapshot, T0 - ninetyOneDays);
    expect(stale.violations).toEqual([
      {
        type: 'INACTIVITY',
        lastActivityAtMs: T0 - ninetyOneDays,
        limitMs: IFOOD_MISUSE_THRESHOLDS.inactivityMs,
      },
    ]);
    expect(stale.lastActivityAtMs).toBe(T0 - ninetyOneDays);
    // Sync recente: nada.
    expect(withInactivityFallback(snapshot, T0 - HOUR).violations).toEqual([]);
    // Sem sync conhecido: nao inventa.
    expect(withInactivityFallback(snapshot, null).violations).toEqual([]);
    // Com amostra na janela, o fallback nao opina.
    recorder.record(observation({ url: '/merchant/v1.0/merchants' }), T0);
    expect(
      withInactivityFallback(
        recorder.snapshot(CONNECTION, T0),
        T0 - ninetyOneDays,
      ).violations,
    ).toEqual([]);
  });

  it('keeps connections apart and exports the documented thresholds', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    recorder.record(observation({ url: '/merchant/v1.0/merchants' }), T0);
    recorder.record(
      observation({ connectionId: 'conn-2', url: '/merchant/v1.0/merchants' }),
      T0,
    );
    expect(recorder.connectionIds()).toEqual(['conn-1', 'conn-2']);
    expect(recorder.snapshot('conn-2', T0).totals.requests).toBe(1);
    expect(recorder.snapshot(CONNECTION, T0).thresholds).toEqual({
      errorRatePctByFamily: {
        polling: 1,
        'merchant-status': 1,
        'order-detail': 2,
        confirm: 2,
        requestCancellation: 2,
        merchants: 2,
        interruptions: 2,
      },
      minRequestsForErrorRate: 20,
      ackRatioMinPct: 95,
      minEventsForAckRatio: 20,
      orderDetailMaxReads: 10,
      pollingMinIntervalMs: 30_000,
      pollingFastIntervalsTolerated: 0,
      inactivityMs: 90 * 24 * HOUR,
    });
    // Observacao sem conexao e ignorada em silencio.
    recorder.record(observation({ connectionId: '', url: '/x' }), T0);
    expect(recorder.connectionIds()).toEqual(['conn-1', 'conn-2']);
  });

  it('round-trips the compact mirror format and merges peers into one verdict', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    recorder.record(
      observation({
        url: '/events/v1.0/events:polling',
        responseBody: [{ id: 'a' }],
      }),
      T0,
    );
    recorder.record(
      observation({ url: '/order/v1.0/orders/o1', status: 404 }),
      T0 + 1,
    );
    recorder.record(
      observation({
        method: 'POST',
        url: '/events/v1.0/events/acknowledgment',
        requestBody: '[{"id":"a"}]',
      }),
      T0 + 2,
    );
    const exported = recorder.exportSamples(CONNECTION, T0 + 2);
    const packed = packIfoodRequestSamples(exported);
    expect(unpackIfoodRequestSamples(packed)).toEqual(exported);
    expect(unpackIfoodRequestSamples('garbage')).toEqual([]);
    expect(unpackIfoodRequestSamples('[[1,2]]')).toEqual([]);

    // Uniao com amostras de OUTRO processo (mais antigas) na ordem certa.
    const peer = unpackIfoodRequestSamples(
      packIfoodRequestSamples([
        {
          atMs: T0 - 30_000,
          family: 'polling',
          status: 204,
          orderId: null,
          eventsReceived: 0,
          redeliveredEvents: 0,
          ackedEvents: null,
        },
      ]),
    );
    const merged = [...peer, ...exported].sort((a, b) => a.atMs - b.atMs);
    const snapshot = computeIfoodMisuseSnapshot(CONNECTION, merged, T0 + 3);
    expect(snapshot.polling).toMatchObject({
      requests: 2,
      minIntervalMs: 30_000,
      fastIntervals: 0,
    });
    expect(snapshot.ack.ratioPct).toBe(100);
  });

  it('describes every violation type in the operator language', () => {
    expect(
      describeIfoodMisuseViolation({
        type: 'ERROR_RATE_ENDPOINT',
        family: 'polling',
        ratePct: 3.5,
        thresholdPct: 1,
        requests: 200,
        errors: 7,
      }),
    ).toContain('3.5% em polling');
    expect(
      describeIfoodMisuseViolation({
        type: 'POLLING_TOO_FAST',
        minIntervalMs: 5_000,
        limitMs: 30_000,
        fastIntervals: 3,
      }),
    ).toContain('30 s');
    expect(
      describeIfoodMisuseViolation({
        type: 'INACTIVITY',
        lastActivityAtMs: null,
        limitMs: IFOOD_MISUSE_THRESHOLDS.inactivityMs,
      }),
    ).toContain('90 dias');
  });
});
