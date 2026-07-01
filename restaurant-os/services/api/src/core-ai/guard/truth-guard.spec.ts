import {
  guardStatements,
  type Evidence,
  type Statement,
} from './truth-guard';

const evidence: Evidence[] = [
  { ref: 'deadline:1', kind: 'deadline_breach', summary: 'item X estourou' },
  { ref: 'load:branch-1', kind: 'load', summary: 'OVERLOAD' },
];

describe('guardStatements (hierarquia da verdade)', () => {
  it('aceita afirmação com evidência válida', () => {
    const s: Statement[] = [
      { text: 'Priorize o item X', evidenceRefs: ['deadline:1'] },
    ];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(1);
    expect(r.refused).toHaveLength(0);
    expect(r.refusedAll).toBe(false);
  });

  it('RECUSA afirmação sem evidência citada', () => {
    const s: Statement[] = [{ text: 'A cozinha vai melhorar', evidenceRefs: [] }];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(0);
    expect(r.refused[0].reason).toContain('sem evidência');
    expect(r.refusedAll).toBe(true);
  });

  it('RECUSA afirmação que cita evidência inexistente (alucinação)', () => {
    const s: Statement[] = [
      { text: 'Mesa 9 está sem garçom', evidenceRefs: ['fantasma:99'] },
    ];
    const r = guardStatements(s, evidence);
    expect(r.grounded).toHaveLength(0);
    expect(r.refused[0].reason).toContain('inexistente');
  });

  it('mantém as fundamentadas e recusa as demais (mistura)', () => {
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
