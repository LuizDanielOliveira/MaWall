import { guardStatements, type Evidence, type Statement } from './truth-guard';

const evidence: Evidence[] = [
  { ref: 'deadline:1', kind: 'deadline_breach', summary: 'item X estourou' },
  { ref: 'load:branch-1', kind: 'load', summary: 'OVERLOAD' },
];

describe('guardStatements (truth hierarchy)', () => {
  it('accepts a statement with valid and aligned evidence', () => {
    const s: Statement[] = [
      { text: 'Priorize o item X', evidenceRefs: ['deadline:1'] },
    ];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(1);
    expect(r.refused).toHaveLength(0);
    expect(r.refusedAll).toBe(false);
  });

  it('refuses a statement without cited evidence', () => {
    const s: Statement[] = [
      { text: 'A cozinha vai melhorar', evidenceRefs: [] },
    ];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(0);
    expect(r.refused[0].reason).toContain('sem evid');
    expect(r.refusedAll).toBe(true);
  });

  it('refuses a statement with non-existent evidence', () => {
    const s: Statement[] = [
      { text: 'Mesa 9 esta sem garcom', evidenceRefs: ['fantasma:99'] },
    ];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(0);
    expect(r.refused[0].reason).toContain('inexistente');
  });

  it('refuses a statement that cites a real ref without anchoring to it', () => {
    const s: Statement[] = [
      { text: 'Feche o caixa imediatamente', evidenceRefs: ['deadline:1'] },
    ];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(0);
    expect(r.refused[0].reason).toContain('alinhamento textual');
  });

  it('keeps grounded statements and refuses the rest', () => {
    const s: Statement[] = [
      { text: 'Priorize X', evidenceRefs: ['deadline:1'] },
      { text: 'Contrate mais gente', evidenceRefs: [] },
    ];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(1);
    expect(r.refused).toHaveLength(1);
    expect(r.refusedAll).toBe(false);
  });
});
