import type { Statement } from '../guard/truth-guard';
import {
  evidenceForProvider,
  restoreProviderEvidenceRefs,
} from './anthropic-composer';

describe('AnthropicComposer privacy boundary', () => {
  it('aliases internal refs and redacts PII before serialization', () => {
    const bundle = evidenceForProvider([
      {
        ref: 'customer:internal-uuid',
        kind: 'customer',
        summary:
          'Cliente Marina Alves chega na Rua Augusta, 2100. Contato marina@example.com',
      },
    ]);

    expect(bundle.evidence).toHaveLength(1);
    expect(bundle.evidence[0].ref).toBe('evidence:1');
    expect(bundle.evidence[0].summary).not.toContain('Marina Alves');
    expect(bundle.evidence[0].summary).not.toContain('Rua Augusta');
    expect(bundle.evidence[0].summary).not.toContain('marina@example.com');
    expect(JSON.stringify(bundle.evidence)).not.toContain('internal-uuid');
  });

  it('restores only the internal refs after the provider response returns', () => {
    const statements: Statement[] = [
      {
        text: 'Prepare a recepção (evidence:1).',
        evidenceRefs: ['evidence:1'],
      },
    ];
    const restored = restoreProviderEvidenceRefs(
      statements,
      new Map([['evidence:1', 'customer:internal-uuid']]),
    );

    expect(restored).toEqual([
      {
        text: 'Prepare a recepção (customer:internal-uuid).',
        evidenceRefs: ['customer:internal-uuid'],
      },
    ]);
  });
});
