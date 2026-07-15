import {
  IMPACT_METRIC_DEFINITIONS,
  aiAcceptanceObservation,
  assessQuality,
  buildImpactMetric,
  cancellationObservation,
  cashDivergenceObservation,
  deliveryDelayObservation,
  productionDelayObservation,
  sinapseValueObservation,
  stockoutObservation,
  tableTurnoverObservation,
} from './impact-metrics';
import { resolveImpactWindows } from './impact-window';

describe('Impact metric contracts', () => {
  it('calcula atraso de produção e cancelamento sobre denominadores explícitos', () => {
    expect(
      productionDelayObservation([
        { breachedAt: new Date() },
        { breachedAt: null },
      ]),
    ).toMatchObject({ value: 50, numerator: 1, denominator: 2 });
    expect(
      cancellationObservation([
        { status: 'CANCELLED', channel: 'DELIVERY', cancelReason: 'Atraso' },
        { status: 'SENT', channel: 'DINE_IN', cancelReason: null },
      ]),
    ).toMatchObject({ value: 50, numerator: 1, denominator: 2 });
  });

  it('calcula giro com percentis e caixa por soma absoluta', () => {
    const started = new Date('2026-07-14T12:00:00.000Z');
    const turnover = tableTurnoverObservation([
      { openedAt: started, closedAt: new Date('2026-07-14T13:00:00.000Z') },
      { openedAt: started, closedAt: new Date('2026-07-14T14:00:00.000Z') },
    ]);
    expect(turnover).toMatchObject({
      value: 90,
      evidence: { p50Minutes: 60, p95Minutes: 120 },
    });

    expect(
      cashDivergenceObservation([
        { expectedCashCents: 10_000, differenceCents: -100 },
        { expectedCashCents: 10_000, differenceCents: 300 },
      ]),
    ).toMatchObject({ value: 2, numerator: 400, denominator: 20_000 });
  });

  it('usa promessa congelada no delivery e explicita fallback legado', () => {
    const observation = deliveryDelayObservation([
      {
        deliveredAt: new Date('2026-07-14T13:10:00.000Z'),
        promisedDeadlineAt: new Date('2026-07-14T13:00:00.000Z'),
        dispatchedAt: null,
        etaMinutes: null,
      },
      {
        deliveredAt: new Date('2026-07-14T13:50:00.000Z'),
        promisedDeadlineAt: null,
        dispatchedAt: new Date('2026-07-14T13:00:00.000Z'),
        etaMinutes: 60,
      },
    ]);
    expect(observation.value).toBe(50);
    expect(observation.qualityCeiling).toBe('GOOD');
    expect(observation.issues?.[0]).toContain('ETA legado');
  });

  it('mede o funil de exposição e limita o fallback de feedback', () => {
    const instrumented = aiAcceptanceObservation(
      [
        { exposed: true, accepted: true },
        { exposed: true, accepted: false },
        { exposed: true, accepted: null },
      ],
      [],
    );
    expect(instrumented).toMatchObject({
      value: 50,
      denominator: 2,
      coverage: 0.6667,
      attributionMethod: 'EXPOSURE_FUNNEL',
    });

    const fallback = aiAcceptanceObservation(
      [],
      [{ verdict: 'ACCEPTED' }, { verdict: 'REJECTED' }],
    );
    expect(fallback).toMatchObject({
      value: 50,
      qualityCeiling: 'LIMITED',
      attributionMethod: 'HUMAN_FEEDBACK_ONLY',
    });
  });

  it('rotula estoque como fotografia e valor Sinapse como heurística não causal', () => {
    expect(
      stockoutObservation([
        { name: 'Tomate', currentStock: 0 },
        { name: 'Arroz', currentStock: 4 },
      ]),
    ).toMatchObject({ value: 1, qualityCeiling: 'LIMITED' });

    const value = sinapseValueObservation({
      decisions: [
        {
          outcome: {
            perRef: [{ kind: 'table_payment', resolved: true }],
          },
        },
      ],
      avgTicketCents: 4_000,
      aiCostCents: 100,
      windowDays: 7,
    });
    expect(value.value).toBe(900);
    expect(value.attributionMethod).toBe('OBSERVATIONAL_HEURISTIC_NOT_CAUSAL');
    expect(value.issues?.[0]).toContain('não representa causalidade');
  });

  it('falha fechado quando uma fonte foi truncada', () => {
    const observation = productionDelayObservation(
      [{ breachedAt: new Date() }],
      false,
    );
    expect(assessQuality(observation)).toMatchObject({
      grade: 'INSUFFICIENT',
      score: 0,
    });
  });

  it('compara com baseline respeitando se menor é melhor', () => {
    const windows = resolveImpactWindows({
      from: '2026-07-08',
      to: '2026-07-14',
      timezone: 'America/Sao_Paulo',
    });
    const definition = IMPACT_METRIC_DEFINITIONS.find(
      (item) => item.key === 'production_delay_rate',
    );
    if (!definition) throw new Error('definition missing');
    const metric = buildImpactMetric({
      definition,
      current: productionDelayObservation([
        { breachedAt: new Date() },
        { breachedAt: null },
        { breachedAt: null },
        { breachedAt: null },
      ]),
      baseline: productionDelayObservation([
        { breachedAt: new Date() },
        { breachedAt: new Date() },
        { breachedAt: null },
        { breachedAt: null },
      ]),
      windows,
    });
    expect(metric.comparison).toMatchObject({
      absoluteDelta: -25,
      direction: 'IMPROVED',
    });
  });
});
