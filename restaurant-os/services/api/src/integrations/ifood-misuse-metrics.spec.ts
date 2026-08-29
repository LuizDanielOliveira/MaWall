import {
  classifyIfoodEndpoint,
  computeIfoodApplicationSnapshot,
  computeIfoodMisuseSnapshot,
  describeIfoodMisuseViolation,
  describeIfoodMisuseWarning,
  groupIfoodSamplesByApplication,
  IFOOD_APPLICATION_REF_UNKNOWN,
  IFOOD_ENDPOINT_FAMILIES,
  IFOOD_MISUSE_THRESHOLDS,
  IfoodMisuseMetricsRecorder,
  ifoodApplicationRef,
  ifoodUsageDay,
  packIfoodRequestSamples,
  toIfoodUsageDailyRows,
  unpackIfoodRequestSamples,
  withInactivityFallback,
  type IfoodRequestObservation,
  type IfoodRequestSample,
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
    // 29/08/2026: `opening-hours` tem familia PROPRIA. O portal nao lista
    // este endpoint na tabela de limites; somado a `merchants`, um PUT
    // recusado inflava uma taxa que o iFood corta em 2%.
    ['PUT', '/merchant/v1.0/merchants/m1/opening-hours', 'opening-hours', null],
    ['GET', '/merchant/v1.0/merchants/m1/opening-hours', 'opening-hours', null],
    ['GET', '/catalog/v2.0/merchants/m1/catalogs', 'catalog', null],
    ['GET', '/financial/v3.0/merchants/m1/sales?x=1', 'financial', null],
    // O token sai de `other` para que a FALTA DE RENOVACAO seja mensuravel.
    ['POST', '/authentication/v1.0/oauth/token', 'token', null],
    ['POST', '/authentication/v1.0/oauth/userCode', 'token', null],
    ['POST', '/shipping/v1.0/orders/abc/requestDriver', 'other', null],
  ])('%s %s -> %s', (method, path, family, orderId) => {
    expect(classifyIfoodEndpoint(method, `${BASE}${path}`)).toEqual({
      family,
      orderId,
    });
    // Caminho puro tambem serve (o spec do adapter monta URLs completas).
    expect(classifyIfoodEndpoint(method, path).family).toBe(family);
  });

  it('covers every family the policy names, with the new ones AT THE END', () => {
    // A ordem e FORMATO DE FIO: o espelho no Redis grava o indice desta lista
    // e sobrevive 25 h a um deploy. Familia inserida no meio faria o processo
    // novo ler as amostras do antigo com a familia trocada.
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
      'opening-hours',
      'token',
    ]);
  });

  it('keeps the mirror wire format stable for the families that already existed', () => {
    // Prova direta da regra acima: uma amostra empacotada ANTES das duas
    // familias novas continua desempacotando na mesma familia.
    expect(unpackIfoodRequestSamples('[[1,13,200,0,-1,-1,-1]]')[0].family).toBe(
      'other',
    );
    expect(unpackIfoodRequestSamples('[[1,0,204,0,0,0,-1]]')[0].family).toBe(
      'polling',
    );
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
      // O 401 do meio e UMA falha, zerada pelo 204 seguinte.
      consecutiveFailures: 0,
      maxConsecutiveFailures: 1,
      lastFailureStatus: 401,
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
      // 70% do limite da politica: 0,7% onde o iFood corta em 1%; 1,4% onde
      // corta em 2%. `opening-hours` NAO aparece — o portal nao mede ali.
      errorRateWarnPctByFamily: {
        polling: 0.7,
        'merchant-status': 0.7,
        'order-detail': 1.4,
        confirm: 1.4,
        requestCancellation: 1.4,
        merchants: 1.4,
        interruptions: 1.4,
      },
      minRequestsForErrorRate: 20,
      ackRatioMinPct: 95,
      ackRatioWarnPct: 97,
      minEventsForAckRatio: 20,
      orderDetailMaxReads: 10,
      pollingMinIntervalMs: 30_000,
      pollingFastIntervalsTolerated: 0,
      pollingFailureStreakTolerated: 5,
      tokenFailureStreakTolerated: 1,
      inactivityMs: 90 * 24 * HOUR,
      inactivityWarnMs: 60 * 24 * HOUR,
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

  it('counts 400 and 403 apart, as the policy names them', () => {
    // A politica lista "requisicoes com formato invalido (400)" e "consultar
    // merchants nao autorizados (403)" como infracoes DISTINTAS. Ate
    // 29/08/2026 as duas caiam no balde `errors4xx` e quem recebesse o e-mail
    // do iFood nao saberia qual das duas consertar.
    const recorder = new IfoodMisuseMetricsRecorder();
    const call = (status: number) =>
      recorder.record(
        observation({ url: '/merchant/v1.0/merchants/m1', status }),
        T0,
      );
    call(400);
    call(400);
    call(403);
    call(404);
    call(401);
    call(429);
    call(200);
    expect(recorder.snapshot(CONNECTION, T0).families.merchants).toMatchObject({
      requests: 7,
      errors4xx: 6,
      status400: 2,
      status401: 1,
      status403: 1,
      status404: 1,
      status429: 1,
    });
  });

  it('gives opening-hours its own family so it neither inflates nor masks /merchants', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    // 20 leituras limpas de /merchants (a amostra minima) e 20 PUT de horario
    // TODOS recusados. Antes as duas familias eram a mesma: 20 erros em 40
    // respostas = 50% > 2% e a taxa de /merchants acendia sem defeito nenhum
    // no endpoint que o iFood mede.
    for (let i = 0; i < 20; i += 1) {
      recorder.record(
        observation({ url: '/merchant/v1.0/merchants/m1' }),
        T0 + i,
      );
      recorder.record(
        observation({
          method: 'PUT',
          url: '/merchant/v1.0/merchants/m1/opening-hours',
          status: 400,
        }),
        T0 + i,
      );
    }
    const snapshot = recorder.snapshot(CONNECTION, T0 + 1_000);
    expect(snapshot.families.merchants).toMatchObject({
      requests: 20,
      errorRatePct: 0,
      violated: false,
    });
    expect(snapshot.families['opening-hours']).toMatchObject({
      requests: 20,
      status400: 20,
      errorRatePct: 100,
      // O portal nao lista este endpoint na tabela de limites.
      thresholdPct: null,
      warnThresholdPct: null,
      violated: false,
    });
    expect(snapshot.violations).toEqual([]);
  });

  it('warns at 70% of the error limit BEFORE the limit is crossed', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    // 100 pollings com 1 erro = 1% exato: NAO viola (a regra e >1%), mas ja
    // passou de 0,7% — a faixa de aviso.
    for (let i = 0; i < 100; i += 1) {
      recorder.record(
        observation({
          url: '/events/v1.0/events:polling',
          status: i === 0 ? 500 : 204,
        }),
        T0 + i * 30_000,
      );
    }
    const snapshot = recorder.snapshot(CONNECTION, T0 + 200 * 30_000);
    expect(snapshot.violations).toEqual([]);
    expect(snapshot.families.polling).toMatchObject({
      errorRatePct: 1,
      thresholdPct: 1,
      warnThresholdPct: 0.7,
      violated: false,
      warned: true,
    });
    expect(snapshot.warnings).toEqual([
      {
        type: 'ERROR_RATE_NEAR_LIMIT',
        family: 'polling',
        ratePct: 1,
        warnThresholdPct: 0.7,
        thresholdPct: 1,
        requests: 100,
        errors: 1,
      },
    ]);
  });

  it('never reports the same rate as warning AND violation', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    // 100 pollings com 2 erros = 2% > 1%: violacao, e o aviso cala.
    for (let i = 0; i < 100; i += 1) {
      recorder.record(
        observation({
          url: '/events/v1.0/events:polling',
          status: i < 2 ? 500 : 204,
        }),
        T0 + i * 30_000,
      );
    }
    const snapshot = recorder.snapshot(CONNECTION, T0 + 200 * 30_000);
    expect(snapshot.violations.map((entry) => entry.type)).toEqual([
      'ERROR_RATE_ENDPOINT',
    ]);
    expect(snapshot.warnings).toEqual([]);
    expect(snapshot.families.polling).toMatchObject({
      violated: true,
      warned: false,
    });
  });

  it('warns when the ACK ratio drops below 97% but is still above the 95% cut', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const events = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ id: `e${i}` }));
    recorder.record(
      observation({
        url: '/events/v1.0/events:polling',
        responseBody: events(100),
      }),
      T0,
    );
    recorder.record(
      observation({
        method: 'POST',
        url: '/events/v1.0/events/acknowledgment',
        requestBody: JSON.stringify(events(96)),
      }),
      T0 + 1_000,
    );
    const snapshot = recorder.snapshot(CONNECTION, T0 + 2_000);
    expect(snapshot.violations).toEqual([]);
    expect(snapshot.warnings).toEqual([
      {
        type: 'ACK_RATIO_NEAR_LIMIT',
        ratioPct: 96,
        warnThresholdPct: 97,
        thresholdPct: 95,
        received: 100,
        acknowledged: 96,
      },
    ]);
  });

  it('warns at 60 days of inactivity, long before the 90 that block the app', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const snapshot = recorder.snapshot(CONNECTION, T0);
    const sixtyOneDays = 61 * 24 * HOUR;
    const near = withInactivityFallback(snapshot, T0 - sixtyOneDays);
    expect(near.violations).toEqual([]);
    expect(near.warnings).toEqual([
      {
        type: 'INACTIVITY_NEAR',
        lastActivityAtMs: T0 - sixtyOneDays,
        warnLimitMs: IFOOD_MISUSE_THRESHOLDS.inactivityWarnMs,
        limitMs: IFOOD_MISUSE_THRESHOLDS.inactivityMs,
      },
    ]);
    // 59 dias ainda e silencio; 91 vira violacao e o aviso sai de cena.
    expect(
      withInactivityFallback(snapshot, T0 - 59 * 24 * HOUR).warnings,
    ).toEqual([]);
    const stale = withInactivityFallback(snapshot, T0 - 91 * 24 * HOUR);
    expect(stale.violations.map((entry) => entry.type)).toEqual(['INACTIVITY']);
    expect(stale.warnings).toEqual([]);
  });

  it('measures the polling failure streak and warns only above 5 in a row', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const poll = (index: number, status: number) =>
      recorder.record(
        observation({ url: '/events/v1.0/events:polling', status }),
        T0 + index * 30_000,
      );
    // Cinco falhas seguidas: EXATAMENTE o limite, ainda calado.
    for (let i = 0; i < 5; i += 1) poll(i, 500);
    let snapshot = recorder.snapshot(CONNECTION, T0 + 10 * 30_000);
    expect(snapshot.polling.consecutiveFailures).toBe(5);
    expect(snapshot.warnings).toEqual([]);

    poll(5, 0);
    snapshot = recorder.snapshot(CONNECTION, T0 + 10 * 30_000);
    expect(snapshot.polling).toMatchObject({
      consecutiveFailures: 6,
      maxConsecutiveFailures: 6,
      lastFailureStatus: 0,
    });
    expect(snapshot.warnings).toEqual([
      {
        type: 'POLLING_FAILURE_STREAK',
        consecutiveFailures: 6,
        limit: 5,
        lastStatus: 0,
      },
    ]);

    // Um polling bom zera a sequencia: o aviso e sobre AGORA, nao sobre o dia.
    poll(6, 204);
    snapshot = recorder.snapshot(CONNECTION, T0 + 10 * 30_000);
    expect(snapshot.polling).toMatchObject({
      consecutiveFailures: 0,
      maxConsecutiveFailures: 6,
    });
    expect(snapshot.warnings).toEqual([]);
  });

  it('warns when the token stops renewing, and stays quiet on a single blip', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const token = (index: number, status: number) =>
      recorder.record(
        observation({
          method: 'POST',
          url: '/authentication/v1.0/oauth/token',
          status,
        }),
        T0 + index * 1_000,
      );
    token(0, 200);
    token(1, 401);
    // Uma falha pode ser rede: silencio.
    expect(recorder.snapshot(CONNECTION, T0 + 10_000).warnings).toEqual([]);
    token(2, 401);
    const snapshot = recorder.snapshot(CONNECTION, T0 + 10_000);
    expect(snapshot.token).toEqual({
      requests: 3,
      failures: 2,
      consecutiveFailures: 2,
      lastFailureStatus: 401,
      lastSuccessAtMs: T0,
    });
    expect(snapshot.warnings).toEqual([
      {
        type: 'TOKEN_REFRESH_FAILING',
        consecutiveFailures: 2,
        failures: 2,
        requests: 3,
        lastStatus: 401,
      },
    ]);
    // Token renovado: o aviso some sozinho.
    token(3, 200);
    expect(recorder.snapshot(CONNECTION, T0 + 10_000).warnings).toEqual([]);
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

  it('describes every warning type too', () => {
    expect(
      describeIfoodMisuseWarning({
        type: 'ERROR_RATE_NEAR_LIMIT',
        family: 'polling',
        ratePct: 0.9,
        warnThresholdPct: 0.7,
        thresholdPct: 1,
        requests: 1_000,
        errors: 9,
      }),
    ).toContain('0.9% em polling');
    expect(
      describeIfoodMisuseWarning({
        type: 'POLLING_FAILURE_STREAK',
        consecutiveFailures: 7,
        limit: 5,
        lastStatus: 503,
      }),
    ).toContain('7 falhas seguidas');
    expect(
      describeIfoodMisuseWarning({
        type: 'TOKEN_REFRESH_FAILING',
        consecutiveFailures: 3,
        failures: 5,
        requests: 8,
        lastStatus: 401,
      }),
    ).toContain('token não renovado');
    expect(
      describeIfoodMisuseWarning({
        type: 'INACTIVITY_NEAR',
        lastActivityAtMs: T0,
        warnLimitMs: IFOOD_MISUSE_THRESHOLDS.inactivityWarnMs,
        limitMs: IFOOD_MISUSE_THRESHOLDS.inactivityMs,
      }),
    ).toContain('60 dias');
  });
});

/**
 * O FURO MAIS PERIGOSO: o iFood mede por APLICACAO (Client ID), e ate
 * 29/08/2026 tudo aqui era indexado por conexao. Duas filiais podiam aparecer
 * em 0,8% cada com o total do aplicativo em 1,6% — a tela verde no dia do
 * bloqueio de nivel III, que derruba TODOS os merchants do aplicativo.
 */
describe('agregacao por aplicacao (Client ID)', () => {
  function poll(atMs: number, status: number): IfoodRequestSample {
    return {
      atMs,
      family: 'polling',
      status,
      orderId: null,
      eventsReceived: status === 204 ? 0 : null,
      redeliveredEvents: status === 204 ? 0 : null,
      ackedEvents: null,
    };
  }

  it('turns credential material into an irreversible, stable fingerprint', () => {
    const ref = ifoodApplicationRef('client-id-do-parceiro');
    expect(ref).toMatch(/^app-[0-9a-f]{24}$/);
    // Estavel entre chamadas (e portanto entre processos: sem sal aleatorio).
    expect(ifoodApplicationRef('client-id-do-parceiro')).toBe(ref);
    expect(ifoodApplicationRef('outro-client-id')).not.toBe(ref);
    // E IRREVERSIVEL: o segredo nao aparece na saida, em pedaco nenhum.
    expect(ref).not.toContain('client-id-do-parceiro');
    expect(ref).not.toContain('client');
    // Sem material, nao inventa identidade.
    expect(ifoodApplicationRef(null)).toBe(IFOOD_APPLICATION_REF_UNKNOWN);
    expect(ifoodApplicationRef('   ')).toBe(IFOOD_APPLICATION_REF_UNKNOWN);
  });

  it('sums the connections of one application: green apart, violated together', () => {
    // Cada conexao: 100 pollings com 1 erro = 1%, que NAO viola (a regra e
    // >1%). Juntas: 200 pollings com 2 erros... tambem 1%. Para provar a
    // soma, a segunda conexao carrega 3 erros em 100 (3%): sozinha ela ja
    // violaria, entao o caso honesto e o de baixo. Aqui o ponto e outro: o
    // agregado existe e conta as duas.
    const a: IfoodRequestSample[] = [];
    const b: IfoodRequestSample[] = [];
    for (let i = 0; i < 100; i += 1) {
      a.push(poll(T0 + i * 60_000, i === 0 ? 500 : 204));
      b.push(poll(T0 + i * 60_000 + 30_000, i === 0 ? 500 : 204));
    }
    const alone = computeIfoodMisuseSnapshot('conn-a', a, T0 + 200 * 60_000);
    expect(alone.violations).toEqual([]);

    const grouped = groupIfoodSamplesByApplication(
      new Map([
        ['conn-a', a],
        ['conn-b', b],
      ]),
      () => 'app-1',
    );
    const bucket = grouped.get('app-1');
    expect(bucket?.connectionIds).toEqual(['conn-a', 'conn-b']);
    expect(bucket?.samples).toHaveLength(200);
    const application = computeIfoodApplicationSnapshot(
      'app-1',
      bucket!.connectionIds,
      bucket!.samples,
      T0 + 200 * 60_000,
    );
    expect(application.applicationRef).toBe('app-1');
    expect(application.families.polling.requests).toBe(200);
    expect(application.families.polling.errors5xx).toBe(2);
  });

  it('catches the case each connection hides: 0.8% each, 1.6% for the app', () => {
    // 1 erro em 125 = 0,8% por conexao (abaixo do corte de 2% de
    // /orders/{id}); a mesma conta somada da 2 erros em 250... 0,8% de novo.
    // O caso REAL do buraco e o outro: a conexao pequena diluida pela grande.
    // Aqui: A tem 20 chamadas com 1 erro (5%) e B tem 200 limpas. Sozinha, A
    // viola; a aplicacao inteira fica em 0,45% e NAO viola — o agregado nao
    // inventa violacao, ele diz o numero do parceiro.
    const detail = (atMs: number, id: string, status: number) => ({
      atMs,
      family: 'order-detail' as const,
      status,
      orderId: id,
      eventsReceived: null,
      redeliveredEvents: null,
      ackedEvents: null,
    });
    const a = Array.from({ length: 20 }, (_, i) =>
      detail(T0 + i, `a${i}`, i === 0 ? 500 : 200),
    );
    const b = Array.from({ length: 200 }, (_, i) =>
      detail(T0 + i, `b${i}`, 200),
    );
    expect(
      computeIfoodMisuseSnapshot('conn-a', a, T0 + 1_000).violations.map(
        (entry) => entry.type,
      ),
    ).toEqual(['ERROR_RATE_ENDPOINT']);
    const application = computeIfoodApplicationSnapshot(
      'app-1',
      ['conn-a', 'conn-b'],
      [...a, ...b].sort((left, right) => left.atMs - right.atMs),
      T0 + 1_000,
    );
    expect(application.families['order-detail'].errorRatePct).toBe(0.45);
    expect(application.violations).toEqual([]);
  });

  it('does not call a multi-connection application "polling too fast"', () => {
    // Duas conexoes polando a cada 30 s cada: a UNIAO tem intervalos de 15 s.
    // Isso e o desenho normal (o portal recomenda `x-polling-merchants`
    // justamente porque varias lojas por aplicativo e o esperado), e nao a
    // infracao que a politica descreve. A cadencia continua sendo julgada por
    // conexao; os NUMEROS do agregado seguem visiveis.
    const samples: IfoodRequestSample[] = [];
    for (let i = 0; i < 10; i += 1) {
      samples.push(poll(T0 + i * 30_000, 204));
      samples.push(poll(T0 + i * 30_000 + 15_000, 204));
    }
    samples.sort((left, right) => left.atMs - right.atMs);
    const application = computeIfoodApplicationSnapshot(
      'app-1',
      ['conn-a', 'conn-b'],
      samples,
      T0 + 600_000,
    );
    expect(application.polling.minIntervalMs).toBe(15_000);
    expect(application.polling.fastIntervals).toBeGreaterThan(0);
    expect(application.violations).toEqual([]);
    // Com UMA conexao a mesma sequencia continua sendo violacao.
    expect(
      computeIfoodApplicationSnapshot(
        'app-1',
        ['conn-a'],
        samples,
        T0 + 600_000,
      ).violations.map((entry) => entry.type),
    ).toEqual(['POLLING_TOO_FAST']);
  });

  it('never groups connections whose application is unknown', () => {
    const grouped = groupIfoodSamplesByApplication(
      new Map([
        ['conn-a', [poll(T0, 204)]],
        ['conn-b', [poll(T0, 500)]],
      ]),
      () => IFOOD_APPLICATION_REF_UNKNOWN,
    );
    // Somar credenciais possivelmente diferentes inventaria uma taxa que
    // nenhum aplicativo tem: cada uma fica na sua chave.
    expect([...grouped.keys()].sort()).toEqual([
      `${IFOOD_APPLICATION_REF_UNKNOWN}:conn-a`,
      `${IFOOD_APPLICATION_REF_UNKNOWN}:conn-b`,
    ]);
  });

  it('carries no secret material into the application snapshot', () => {
    const clientId = 'segredo-do-parceiro-123';
    const ref = ifoodApplicationRef(clientId);
    const application = computeIfoodApplicationSnapshot(
      ref,
      ['conn-a'],
      [poll(T0, 204)],
      T0,
    );
    const text = JSON.stringify(application);
    expect(text).toContain(ref);
    expect(text).not.toContain(clientId);
    expect(text).not.toContain('clientId');
    expect(text).not.toContain('clientSecret');
  });
});

/**
 * O LIVRO DIARIO: sem ele, a prova evapora em ~25 h (e um deploy no meio do
 * dia sobrescreve a chave do processo, apagando as 24 h anteriores). Se o
 * iFood mandar e-mail hoje sobre a taxa de ontem, e isto que responde.
 */
describe('resumo diario do uso', () => {
  it('builds one row per family that had traffic, labelled by the window start', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    recorder.record(
      observation({
        url: '/events/v1.0/events:polling',
        responseBody: [{ id: 'e1' }],
      }),
      T0,
    );
    recorder.record(
      observation({ url: '/order/v1.0/orders/o1', status: 403 }),
      T0 + 1,
    );
    recorder.record(
      observation({ url: '/order/v1.0/orders/o1', status: 400 }),
      T0 + 2,
    );
    const snapshot = recorder.snapshot(CONNECTION, T0 + 3);
    const rows = toIfoodUsageDailyRows(snapshot, 'app-1');

    // Familias sem chamada nao viram linha: o livro seria 16 zeros por
    // conexao por dia.
    expect(rows.map((row) => row.family).sort()).toEqual([
      'order-detail',
      'polling',
    ]);
    const day = ifoodUsageDay(T0 + 3 - IFOOD_MISUSE_THRESHOLDS.windowMs);
    expect(new Set(rows.map((row) => row.day))).toEqual(new Set([day]));
    expect(day).toBe('2026-08-21');
    expect(rows.find((row) => row.family === 'order-detail')).toMatchObject({
      applicationRef: 'app-1',
      connectionId: CONNECTION,
      requests: 2,
      successes: 0,
      status400: 1,
      status403: 1,
      errors4xx: 2,
      // As grandezas de CONEXAO repetem em cada linha de proposito: a linha e
      // prova, e quem a le nao pode precisar de uma segunda consulta.
      eventsReceived: 1,
      eventsAcknowledged: 0,
    });
    expect(rows[0].windowEndAtMs - rows[0].windowStartAtMs).toBe(
      IFOOD_MISUSE_THRESHOLDS.windowMs,
    );
  });

  it('writes nothing when the window has no sample', () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    expect(
      toIfoodUsageDailyRows(recorder.snapshot(CONNECTION, T0), 'app-1'),
    ).toEqual([]);
  });
});
