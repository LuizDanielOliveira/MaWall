import {
  evaluateInterventionPolicy,
  type InterventionExposureRecord,
} from './offline-policy-eval';

function record(
  overrides: Partial<InterventionExposureRecord>,
): InterventionExposureRecord {
  return {
    metricKey: 'table.mark_clean',
    cohort: 'all',
    eligible: true,
    exposed: true,
    accepted: null,
    executed: false,
    outcomeObserved: true,
    resolved: false,
    ...overrides,
  };
}

describe('A3 — avaliação offline da política de intervenções', () => {
  it('funil e taxas: aceitação, execução e resolução por braço', () => {
    const records = [
      record({ accepted: true, executed: true, resolved: true }),
      record({ accepted: true, executed: true, resolved: true }),
      record({ accepted: true, executed: true, resolved: false }),
      record({ accepted: false, executed: false, resolved: false }),
      record({ accepted: null, executed: false, resolved: true }),
      record({ accepted: null, executed: false, resolved: false }),
    ];

    const report = evaluateInterventionPolicy(records);
    const overall = report.overall;

    expect(overall.nEligible).toBe(6);
    expect(overall.nExposed).toBe(6);
    expect(overall.nAccepted).toBe(3);
    expect(overall.nDismissed).toBe(1);
    expect(overall.nExecuted).toBe(3);
    expect(overall.acceptanceRate).toBe(0.5);
    expect(overall.executionRate).toBe(0.5);
    // Executadas: 2/3 resolvidas; não executadas: 1/3 (baseline ambiente).
    expect(overall.resolvedRateExecuted).toBe(0.667);
    expect(overall.resolvedRateUnexecuted).toBe(0.333);
    expect(overall.naiveUplift).toBe(0.334);
  });

  it('DR com propensity=1 vira baseline + correção observada', () => {
    const records = [
      record({ executed: true, resolved: true }),
      record({ executed: true, resolved: true }),
      record({ executed: false, resolved: false }),
      record({ executed: false, resolved: false }),
    ];
    const report = evaluateInterventionPolicy(records);
    // baseline = 0 (não executadas nunca resolvem); DR médio =
    // (0+1 + 0+1 + 0 + 0)/4 = 0.5.
    expect(report.overall.drValue).toBe(0.5);
    // IPS com propensity 1 = share de execuções resolvidas sobre observadas.
    expect(report.overall.ipsValue).toBe(0.5);
  });

  it('IPS pondera por 1/propensity quando houver randomização', () => {
    const records = [
      record({ executed: true, resolved: true, propensity: 0.5 }),
      record({ executed: false, resolved: false, propensity: 0.5 }),
    ];
    const report = evaluateInterventionPolicy(records);
    // (1/0.5 + 0)/2 = 1.0
    expect(report.overall.ipsValue).toBe(1);
  });

  it('sem desfechos observados, estimativas ficam null (nunca inventa)', () => {
    const records = [
      record({ outcomeObserved: false, resolved: null }),
      record({ outcomeObserved: false, resolved: null, executed: true }),
    ];
    const report = evaluateInterventionPolicy(records);
    expect(report.overall.nOutcomes).toBe(0);
    expect(report.overall.resolvedRateExecuted).toBeNull();
    expect(report.overall.naiveUplift).toBeNull();
    expect(report.overall.ipsValue).toBeNull();
    expect(report.overall.drValue).toBeNull();
  });

  it('agrupa por metricKey e ordena por volume', () => {
    const records = [
      record({ metricKey: 'kitchen.prioritize_ticket' }),
      record({ metricKey: 'kitchen.prioritize_ticket' }),
      record({ metricKey: 'menu.pause_item' }),
    ];
    const report = evaluateInterventionPolicy(records);
    expect(report.perMetric.map((entry) => entry.metricKey)).toEqual([
      'kitchen.prioritize_ticket',
      'menu.pause_item',
    ]);
    expect(report.assumptions.length).toBeGreaterThan(0);
  });
});
