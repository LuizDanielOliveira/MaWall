import {
  riskIndicator,
  type QualityObservation,
  type QualityProfile,
  type RiskIndicatorInput,
} from './arrival-quality';

const NOW = '2026-09-26T12:00:00.000Z';
const at = (minutes: number): string =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

const pizza40: QualityProfile = {
  categoryId: 'pizza',
  maxMinutesAfterReady: 40,
  incompatibleWith: [],
};
const sorvete20: QualityProfile = {
  categoryId: 'sorvete',
  maxMinutesAfterReady: 20,
  incompatibleWith: ['pizza'],
};

function stop(
  minutesAfterReady: number | null,
  extra: Partial<RiskIndicatorInput['stop']> = {},
): RiskIndicatorInput['stop'] {
  return {
    readyAt: minutesAfterReady === null ? null : NOW,
    arriveAtP50: minutesAfterReady === null ? null : at(minutesAfterReady),
    categoryIds: ['pizza'],
    packagingIds: [],
    ...extra,
  };
}

/** 20 observacoes de pizza na faixa 10-20 min, `issues` delas com ISSUE. */
function band10to20(
  issues: number,
  categoryId = 'pizza',
): QualityObservation[] {
  return Array.from({ length: 20 }, (_, i) => ({
    categoryId,
    minutesAfterReady: 11 + (i % 9),
    outcome: i < issues ? 'ISSUE' : 'OK',
  }));
}

describe('qualidade na chegada — sem base, sem chute', () => {
  it('sem perfil e sem amostra: UNKNOWN / NONE / INSUFFICIENT, sampleSize 0, nenhuma porcentagem', () => {
    const out = riskIndicator({ stop: stop(12), profiles: [], observed: [] });
    expect(out.level).toBe('UNKNOWN');
    expect(out.source).toBe('NONE');
    expect(out.confidence).toBe('INSUFFICIENT');
    expect(out.sampleSize).toBe(0);
    expect(out.observedIssueRate).toBeNull();
    expect(out.limitMinutes).toBeNull();
    expect(out.minutesAfterReady).toBe(12);
    expect(out.incompatibilities).toEqual([]);
  });

  it('sem readyAt/arriveAtP50: minutos desconhecidos e nivel UNKNOWN mesmo com perfil', () => {
    const out = riskIndicator({
      stop: stop(null),
      profiles: [pizza40],
      observed: [],
    });
    expect(out.minutesAfterReady).toBeNull();
    expect(out.level).toBe('UNKNOWN');
    expect(out.limitMinutes).toBe(40);
    expect(out.source).toBe('CONFIG');
    expect(out.confidence).toBe('INSUFFICIENT');
  });

  it('chegada estimada antes do pronto e inconsistencia: minutos viram null com nota', () => {
    const out = riskIndicator({
      stop: { ...stop(0), readyAt: at(10), arriveAtP50: at(5) },
      profiles: [pizza40],
      observed: [],
    });
    expect(out.minutesAfterReady).toBeNull();
    expect(out.level).toBe('UNKNOWN');
    expect(out.notes.some((n) => n.includes('inconsistentes'))).toBe(true);
  });
});

describe('qualidade na chegada — regra configurada (CONFIG)', () => {
  it('limite 20: 25 min -> HIGH; 17 min (>= 80%) -> ATTENTION; 5 min -> LOW', () => {
    const base = {
      profiles: [sorvete20],
      observed: [],
    };
    const carrying = { categoryIds: ['sorvete'] };
    const high = riskIndicator({ ...base, stop: stop(25, carrying) });
    expect(high.level).toBe('HIGH');
    expect(high.source).toBe('CONFIG');
    expect(high.confidence).toBe('RULE');
    expect(high.limitMinutes).toBe(20);
    expect(high.sampleSize).toBe(0);

    expect(riskIndicator({ ...base, stop: stop(17, carrying) }).level).toBe(
      'ATTENTION',
    );
    expect(riskIndicator({ ...base, stop: stop(16, carrying) }).level).toBe(
      'ATTENTION',
    );
    expect(riskIndicator({ ...base, stop: stop(5, carrying) }).level).toBe(
      'LOW',
    );
  });

  it('varios perfis casando (categoria e embalagem): vale o mais restritivo', () => {
    const out = riskIndicator({
      stop: stop(18, { categoryIds: ['pizza'], packagingIds: ['caixa-fina'] }),
      profiles: [
        pizza40,
        {
          packagingId: 'caixa-fina',
          maxMinutesAfterReady: 15,
          incompatibleWith: [],
        },
      ],
      observed: [],
    });
    expect(out.limitMinutes).toBe(15);
    expect(out.level).toBe('HIGH');
  });

  it('incompatibilidade configurada e fato: pizza e sorvete na mesma parada -> pelo menos ATTENTION, mesmo sem horas', () => {
    const out = riskIndicator({
      stop: stop(null, { categoryIds: ['pizza', 'sorvete'] }),
      profiles: [pizza40, sorvete20],
      observed: [],
    });
    expect(out.incompatibilities).toEqual(['pizza<>sorvete']);
    expect(out.level).toBe('ATTENTION');
    expect(out.source).toBe('CONFIG');
    expect(out.confidence).toBe('RULE');
    expect(out.minutesAfterReady).toBeNull();
  });

  it('incompatibilidade nao rebaixa um HIGH por tempo, e o par sai uma vez so', () => {
    const out = riskIndicator({
      stop: stop(30, { categoryIds: ['pizza', 'sorvete'] }),
      profiles: [
        pizza40,
        sorvete20,
        {
          categoryId: 'pizza',
          maxMinutesAfterReady: 40,
          incompatibleWith: ['sorvete'],
        },
      ],
      observed: [],
    });
    expect(out.level).toBe('HIGH');
    expect(out.incompatibilities).toEqual(['pizza<>sorvete']);
  });

  it('perfil de item que a parada nao carrega nao conta', () => {
    const out = riskIndicator({
      stop: stop(30),
      profiles: [sorvete20],
      observed: [],
    });
    expect(out.limitMinutes).toBeNull();
    expect(out.level).toBe('UNKNOWN');
    expect(out.source).toBe('NONE');
  });
});

describe('qualidade na chegada — complemento observado (OBSERVED)', () => {
  it('20 observacoes na mesma faixa com 30% de ISSUE elevam LOW (regra) para HIGH, com sampleSize e taxa expostos', () => {
    const out = riskIndicator({
      stop: stop(12),
      profiles: [pizza40],
      observed: band10to20(6),
    });
    expect(out.level).toBe('HIGH');
    expect(out.source).toBe('OBSERVED');
    expect(out.confidence).toBe('OBSERVED');
    expect(out.sampleSize).toBe(20);
    expect(out.observedIssueRate).toBe(0.3);
    expect(out.limitMinutes).toBe(40);
    expect(
      out.notes.some((n) => n.startsWith('faixa 10-20 min: 6 ocorrencia(s)')),
    ).toBe(true);
  });

  it('taxa entre 10% e 25% -> ATTENTION; abaixo de 10% -> LOW', () => {
    expect(
      riskIndicator({
        stop: stop(12),
        profiles: [pizza40],
        observed: band10to20(3),
      }).level,
    ).toBe('ATTENTION');
    expect(
      riskIndicator({
        stop: stop(12),
        profiles: [pizza40],
        observed: band10to20(1),
      }).level,
    ).toBe('LOW');
  });

  it('abaixo de minSamples a taxa NAO e usada, mas sampleSize e exposto', () => {
    const out = riskIndicator({
      stop: stop(12),
      profiles: [pizza40],
      observed: band10to20(5).slice(0, 5),
    });
    expect(out.level).toBe('LOW');
    expect(out.source).toBe('CONFIG');
    expect(out.confidence).toBe('RULE');
    expect(out.sampleSize).toBe(5);
    expect(out.observedIssueRate).toBeNull();
    expect(out.notes.some((n) => n.includes('abaixo do minimo de 20'))).toBe(
      true,
    );
  });

  it('minSamples configuravel: com 5, cinco observacoes bastam', () => {
    const out = riskIndicator({
      stop: stop(12),
      profiles: [pizza40],
      observed: band10to20(5).slice(0, 5),
      config: { minSamples: 5 },
    });
    expect(out.source).toBe('OBSERVED');
    expect(out.observedIssueRate).toBe(1);
    expect(out.level).toBe('HIGH');
  });

  it('observado complementa, nunca afrouxa: regra HIGH continua HIGH com 20 observacoes todas OK', () => {
    const out = riskIndicator({
      stop: stop(45),
      profiles: [pizza40],
      observed: Array.from({ length: 20 }, () => ({
        categoryId: 'pizza',
        minutesAfterReady: 44,
        outcome: 'OK' as const,
      })),
    });
    expect(out.level).toBe('HIGH');
    expect(out.source).toBe('OBSERVED');
    expect(out.observedIssueRate).toBe(0);
  });

  it('observacoes de outra faixa ou de outra categoria nao contam', () => {
    const otherBand = riskIndicator({
      stop: stop(12),
      profiles: [pizza40],
      observed: Array.from({ length: 20 }, () => ({
        categoryId: 'pizza',
        minutesAfterReady: 35,
        outcome: 'ISSUE' as const,
      })),
    });
    expect(otherBand.sampleSize).toBe(0);
    expect(otherBand.level).toBe('LOW');

    const otherCategory = riskIndicator({
      stop: stop(12),
      profiles: [pizza40],
      observed: band10to20(20, 'bebida'),
    });
    expect(otherCategory.sampleSize).toBe(0);
    expect(otherCategory.level).toBe('LOW');
  });

  it('sem perfil mas com amostra suficiente: o indicador vem so da observacao, com limitMinutes null', () => {
    const out = riskIndicator({
      stop: stop(12),
      profiles: [],
      observed: band10to20(0),
    });
    expect(out.level).toBe('LOW');
    expect(out.source).toBe('OBSERVED');
    expect(out.confidence).toBe('OBSERVED');
    expect(out.limitMinutes).toBeNull();
    expect(out.sampleSize).toBe(20);
  });
});
