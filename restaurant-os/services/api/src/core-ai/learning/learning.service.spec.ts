import {
  LearningService,
  statementKind,
  type LearningProfile,
} from './learning.service';
import type { Statement } from '../guard/truth-guard';

describe('statementKind', () => {
  it('deriva o tipo do prefixo da primeira ref', () => {
    expect(statementKind({ text: 'x', evidenceRefs: ['load:b1'] })).toBe(
      'load',
    );
    expect(statementKind({ text: 'x', evidenceRefs: ['deadline:d1'] })).toBe(
      'deadline_breach',
    );
    expect(statementKind({ text: 'x', evidenceRefs: ['rank:i1'] })).toBe(
      'ranking',
    );
    expect(statementKind({ text: 'x', evidenceRefs: [] })).toBe('other');
  });
});

describe('LearningService.applyLearning', () => {
  const service = new LearningService(null as never);

  const profileWith = (
    kinds: LearningProfile['kinds'],
    resolution: Partial<LearningProfile['resolution']> = {},
  ): LearningProfile => ({
    windowDays: 30,
    decisions: 10,
    feedbacks: kinds.reduce((s, k) => s + k.total, 0),
    memorySize: 10,
    kinds,
    recentNotes: [],
    lastAdjustments: [],
    resolution: {
      observed: 0,
      resolved: 0,
      rate: null,
      avgMinutes: null,
      byKind: {},
      ...resolution,
    },
  });

  it('não ajusta nada sem rejeição consistente (<3 vereditos)', () => {
    const statements: Statement[] = [
      { text: 'a', evidenceRefs: ['rank:i1'], severity: 'warning' },
    ];
    const profile = profileWith([
      {
        kind: 'ranking',
        accepted: 0,
        rejected: 2,
        ignored: 0,
        total: 2,
        acceptanceRate: 0,
      },
    ]);
    const result = service.applyLearning(statements, profile);
    expect(result.adjustments).toHaveLength(0);
    expect(result.statements).toEqual(statements);
  });

  it('despriorizada tipo rejeitado (≥3 vereditos, aceitação <34%): vai pro fim e warning→info', () => {
    const statements: Statement[] = [
      { text: 'ranking', evidenceRefs: ['rank:i1'], severity: 'warning' },
      { text: 'carga', evidenceRefs: ['load:b1'], severity: 'info' },
    ];
    const profile = profileWith([
      {
        kind: 'ranking',
        accepted: 1,
        rejected: 4,
        ignored: 0,
        total: 5,
        acceptanceRate: 0.2,
      },
    ]);
    const result = service.applyLearning(statements, profile);
    expect(result.statements.map((s) => s.text)).toEqual(['carga', 'ranking']);
    expect(result.statements[1].severity).toBe('info');
    expect(result.adjustments).toHaveLength(1);
    expect(result.adjustments[0]).toContain('ranking');
    expect(result.adjustments[0]).toContain('20%');
  });

  it('PROMOVE mesa com alta resolução observada (≥5 desfechos, ≥66%), criticals na frente', () => {
    const statements: Statement[] = [
      { text: 'critico', evidenceRefs: ['deadline:d1'], severity: 'critical' },
      { text: 'ranking', evidenceRefs: ['rank:i1'], severity: 'warning' },
      { text: 'mesa', evidenceRefs: ['table:t1'], severity: 'warning' },
    ];
    const profile = profileWith([], { observed: 6, resolved: 5, rate: 0.83 });
    const result = service.applyLearning(statements, profile);
    expect(result.statements.map((s) => s.text)).toEqual([
      'critico',
      'mesa',
      'ranking',
    ]);
    expect(result.adjustments.some((a) => a.includes('83%'))).toBe(true);
  });

  it('resolução baixa/amostra curta NÃO promove', () => {
    const statements: Statement[] = [
      { text: 'ranking', evidenceRefs: ['rank:i1'], severity: 'warning' },
      { text: 'mesa', evidenceRefs: ['table:t1'], severity: 'warning' },
    ];
    const shortSample = service.applyLearning(
      statements,
      profileWith([], { observed: 3, resolved: 3, rate: 1 }),
    );
    expect(shortSample.statements.map((s) => s.text)).toEqual([
      'ranking',
      'mesa',
    ]);
    const lowRate = service.applyLearning(
      statements,
      profileWith([], { observed: 10, resolved: 3, rate: 0.3 }),
    );
    expect(lowRate.statements.map((s) => s.text)).toEqual(['ranking', 'mesa']);
  });

  it('NUNCA toca em afirmações critical (segurança acima de preferência)', () => {
    const statements: Statement[] = [
      {
        text: 'prazo estourado',
        evidenceRefs: ['deadline:d1'],
        severity: 'critical',
      },
    ];
    const profile = profileWith([
      {
        kind: 'deadline_breach',
        accepted: 0,
        rejected: 5,
        ignored: 0,
        total: 5,
        acceptanceRate: 0,
      },
    ]);
    const result = service.applyLearning(statements, profile);
    expect(result.statements[0].severity).toBe('critical');
    expect(result.statements.map((s) => s.text)).toEqual(['prazo estourado']);
    expect(result.adjustments).toHaveLength(0);
  });
});
