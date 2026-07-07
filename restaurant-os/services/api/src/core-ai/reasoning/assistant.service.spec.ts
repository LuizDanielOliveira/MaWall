import { composeStatements } from './assistant.service';
import { guardStatements, type Evidence } from '../guard/truth-guard';

const loadEv = (risk: string): Evidence => ({
  ref: 'load:b1',
  kind: 'load',
  summary: `Risco ${risk}: 12 em preparo, 4 atrasados, 1 estourado`,
});

describe('composeStatements (reasoning grounded)', () => {
  it('em OVERLOAD + prazo estourado → recomenda priorizar, tudo fundamentado', () => {
    const evidence: Evidence[] = [
      loadEv('OVERLOAD'),
      {
        ref: 'deadline:1',
        kind: 'deadline_breach',
        summary: 'Prazo estourado no item X',
      },
      { ref: 'rank:z', kind: 'ranking', summary: 'Prato (score 90)' },
    ];
    const statements = composeStatements(evidence, 'OVERLOAD');
    const guarded = guardStatements(statements, evidence);

    expect(guarded.refusedAll).toBe(false);
    expect(guarded.refused).toHaveLength(0); // nada inventado
    expect(statements.some((s) => s.severity === 'critical')).toBe(true);
    // toda recomendação cita evidência existente
    const refs = new Set(evidence.map((e) => e.ref));
    expect(
      guarded.grounded.every((s) => s.evidenceRefs.every((r) => refs.has(r))),
    ).toBe(true);
  });

  it('operação NORMAL sem sinais → afirmação única "sob controle" fundamentada', () => {
    const evidence: Evidence[] = [loadEv('NORMAL')];
    const statements = composeStatements(evidence, 'NORMAL');
    const guarded = guardStatements(statements, evidence);
    expect(guarded.grounded).toHaveLength(1);
    expect(guarded.grounded[0].text).toContain('sob controle');
  });

  it('sem NENHUMA evidência → não compõe nada (a IA se cala)', () => {
    const statements = composeStatements([], 'NORMAL');
    expect(statements).toHaveLength(0);
    const guarded = guardStatements(statements, []);
    expect(guarded.grounded).toHaveLength(0);
  });
});
