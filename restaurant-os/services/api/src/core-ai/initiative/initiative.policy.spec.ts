import {
  applyGovernance,
  detectNudges,
  DEFAULT_INITIATIVE_CONFIG,
  type InitiativeSignals,
  type Nudge,
} from './initiative.policy';

function baseSignals(over: Partial<InitiativeSignals> = {}): InitiativeSignals {
  return {
    branchId: 'b1',
    hour: 20,
    riskLevel: 'NORMAL',
    forecast: null,
    kitchenPending: 0,
    recall: null,
    drift: null,
    blindDomains: [],
    ...over,
  };
}

describe('initiative.policy — detectNudges (percepção pura)', () => {
  it('surge: lotação próxima + cozinha cheia vira nudge CRÍTICO com refs', () => {
    const nudges = detectNudges(
      baseSignals({
        forecast: { fillsInMin: 20, confidence: 0.7, freeingBeforeFill: 1 },
        kitchenPending: 8,
      }),
    );
    const surge = nudges.find((n) => n.category === 'surge');
    expect(surge).toBeTruthy();
    expect(surge!.severity).toBe('CRITICAL');
    expect(surge!.refs).toEqual(['forecast:b1', 'load:b1']);
    expect(surge!.message).toContain('20min');
  });

  it('surge não dispara com previsão distante (>45min)', () => {
    const nudges = detectNudges(
      baseSignals({
        forecast: { fillsInMin: 90, confidence: 0.7, freeingBeforeFill: 0 },
      }),
    );
    expect(nudges.find((n) => n.category === 'surge')).toBeFalsy();
  });

  it('memory: só recorda caso PARECIDO e RUIM', () => {
    const bad = detectNudges(
      baseSignals({
        recall: {
          similarity: 0.8,
          verdict: 'bad',
          note: 'fila estourou',
          ref: 'episode:e1',
          when: '20/06',
        },
      }),
    );
    expect(bad.find((n) => n.category === 'memory')).toBeTruthy();

    const good = detectNudges(
      baseSignals({
        recall: {
          similarity: 0.9,
          verdict: 'good',
          note: 'correu bem',
          ref: 'episode:e2',
          when: '21/06',
        },
      }),
    );
    expect(good.find((n) => n.category === 'memory')).toBeFalsy();
  });

  it('drift: só abaixo de -30% com movimento esperado relevante', () => {
    const drift = detectNudges(
      baseSignals({ drift: { deviationPct: -45, active: 3, expected: 8 } }),
    );
    expect(drift.find((n) => n.category === 'drift')).toBeTruthy();

    const mild = detectNudges(
      baseSignals({ drift: { deviationPct: -10, active: 7, expected: 8 } }),
    );
    expect(mild.find((n) => n.category === 'drift')).toBeFalsy();
  });

  it('ordena por prioridade (mais urgente primeiro)', () => {
    const nudges = detectNudges(
      baseSignals({
        riskLevel: 'CRITICAL',
        kitchenPending: 6,
        drift: { deviationPct: -40, active: 2, expected: 6 },
      }),
    );
    expect(nudges[0].category).toBe('risk');
    for (let i = 1; i < nudges.length; i++) {
      expect(nudges[i - 1].priority).toBeGreaterThanOrEqual(nudges[i].priority);
    }
  });
});

describe('initiative.policy — applyGovernance ("não incomodar")', () => {
  const surge: Nudge = {
    category: 'surge',
    priority: 70,
    severity: 'WARNING',
    title: 't',
    message: 'm',
    refs: ['forecast:b1'],
  };

  it('silêncio: engole warning na madrugada, deixa passar crítico', () => {
    const critical: Nudge = { ...surge, severity: 'CRITICAL', priority: 95 };
    const res = applyGovernance([surge, critical], DEFAULT_INITIATIVE_CONFIG, {
      hour: 3,
      recentCount: 0,
      dismissStreak: {},
    });
    expect(res.fired).toEqual([critical]);
    expect(res.suppressed[0].reason).toBe('quiet');
  });

  it('teto por hora: para de nudgar depois do limite', () => {
    const res = applyGovernance(
      [surge, { ...surge, category: 'drift' }],
      DEFAULT_INITIATIVE_CONFIG,
      {
        hour: 20,
        recentCount: 3, // já bateu o maxPerHour padrão
        dismissStreak: {},
      },
    );
    expect(res.fired).toHaveLength(0);
    expect(res.suppressed.every((s) => s.reason === 'rate-limit')).toBe(true);
  });

  it('opt-out por categoria e limiar mínimo', () => {
    const low: Nudge = { ...surge, priority: 40 };
    const res = applyGovernance([low], DEFAULT_INITIATIVE_CONFIG, {
      hour: 20,
      recentCount: 0,
      dismissStreak: {},
    });
    expect(res.fired).toHaveLength(0);
    expect(res.suppressed[0].reason).toBe('min-priority');

    const muted = applyGovernance(
      [surge],
      { ...DEFAULT_INITIATIVE_CONFIG, mutedCategories: ['surge'] },
      {
        hour: 20,
        recentCount: 0,
        dismissStreak: {},
      },
    );
    expect(muted.suppressed[0].reason).toBe('muted');
  });

  it('aprende-com-descarte: 3 descartes seguidos exigem prioridade bem maior', () => {
    const res = applyGovernance([surge], DEFAULT_INITIATIVE_CONFIG, {
      hour: 20,
      recentCount: 0,
      dismissStreak: { surge: 3 },
    });
    expect(res.fired).toHaveLength(0);
    expect(res.suppressed[0].reason).toBe('dismiss-learned');

    // um nudge forte ainda fura o desinteresse
    const strong = applyGovernance(
      [{ ...surge, priority: 90 }],
      DEFAULT_INITIATIVE_CONFIG,
      {
        hour: 20,
        recentCount: 0,
        dismissStreak: { surge: 3 },
      },
    );
    expect(strong.fired).toHaveLength(1);
  });

  it('confiança (Salto 4): domínio cego bloqueia o nudge', () => {
    const res = applyGovernance(
      [surge],
      DEFAULT_INITIATIVE_CONFIG,
      { hour: 20, recentCount: 0, dismissStreak: {} },
      ['forecast'],
    );
    expect(res.fired).toHaveLength(0);
    expect(res.suppressed[0].reason).toBe('low-confidence');
  });

  it('kill-switch: enabled=false engole tudo', () => {
    const res = applyGovernance(
      [surge],
      { ...DEFAULT_INITIATIVE_CONFIG, enabled: false },
      {
        hour: 20,
        recentCount: 0,
        dismissStreak: {},
      },
    );
    expect(res.fired).toHaveLength(0);
  });
});
