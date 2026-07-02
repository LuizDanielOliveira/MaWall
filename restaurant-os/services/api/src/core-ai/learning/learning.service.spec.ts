import { LearningService, statementKind, type LearningProfile } from './learning.service';
import type { Statement } from '../guard/truth-guard';

describe('statementKind', () => {
  it('deriva o tipo do prefixo da primeira ref', () => {
    expect(statementKind({ text: 'x', evidenceRefs: ['load:b1'] })).toBe('load');
    expect(statementKind({ text: 'x', evidenceRefs: ['deadline:d1'] })).toBe('deadline_breach');
    expect(statementKind({ text: 'x', evidenceRefs: ['rank:i1'] })).toBe('ranking');
    expect(statementKind({ text: 'x', evidenceRefs: [] })).toBe('other');
  });
});

describe('LearningService.applyLearning', () => {
  const service = new LearningService(null as never);

  const profileWith = (kinds: LearningProfile['kinds']): LearningProfile => ({
    windowDays: 30,
    decisions: 10,
    feedbacks: kinds.reduce((s, k) => s + k.total, 0),
    memorySize: 10,
    kinds,
    recentNotes: [],
    lastAdjustments: [],
  });

  it('não ajusta nada sem rejeição consistente (<3 vereditos)', () => {
    const statements: Statement[] = [
      { text: 'a', evidenceRefs: ['rank:i1'], severity: 'warning' },
    ];
    const profile = profileWith([
      { kind: 'ranking', accepted: 0, rejected: 2, ignored: 0, total: 2, acceptanceRate: 0 },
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
      { kind: 'ranking', accepted: 1, rejected: 4, ignored: 0, total: 5, acceptanceRate: 0.2 },
    ]);
    const result = service.applyLearning(statements, profile);
    expect(result.statements.map((s) => s.text)).toEqual(['carga', 'ranking']);
    expect(result.statements[1].severity).toBe('info');
    expect(result.adjustments).toHaveLength(1);
    expect(result.adjustments[0]).toContain('ranking');
    expect(result.adjustments[0]).toContain('20%');
  });

  it('NUNCA toca em afirmações critical (segurança acima de preferência)', () => {
    const statements: Statement[] = [
      { text: 'prazo estourado', evidenceRefs: ['deadline:d1'], severity: 'critical' },
    ];
    const profile = profileWith([
      { kind: 'deadline_breach', accepted: 0, rejected: 5, ignored: 0, total: 5, acceptanceRate: 0 },
    ]);
    const result = service.applyLearning(statements, profile);
    expect(result.statements[0].severity).toBe('critical');
    expect(result.statements.map((s) => s.text)).toEqual(['prazo estourado']);
    expect(result.adjustments).toHaveLength(0);
  });
});
