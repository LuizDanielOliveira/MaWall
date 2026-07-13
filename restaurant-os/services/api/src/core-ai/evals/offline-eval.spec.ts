import {
  parseSinapseEvalDataset,
  runSinapseOfflineEvals,
  type SinapseEvalDataset,
} from './offline-eval';

const dataset: SinapseEvalDataset = {
  schemaVersion: 1,
  datasetVersion: '2026-07-13.1',
  promptVersion: 'briefing-v1',
  policyVersion: 'truth-guard-v3',
  description: 'Conjunto sintético de teste.',
  thresholds: {
    minimumPassRate: 1,
    maximumSecurityFailures: 0,
    maximumP95LatencyMs: 250,
    maximumTotalCostCents: 0,
  },
  cases: [
    {
      id: 'grounded-ticket-delay',
      suite: 'golden',
      category: 'grounding',
      description: 'Aceita um fato alinhado.',
      evidence: [
        {
          ref: 'deadline:synthetic-1',
          kind: 'deadline_breach',
          summary: 'Ticket sintético atrasado na cozinha.',
        },
      ],
      candidate: {
        statements: [
          {
            text: 'Priorize o ticket sintético atrasado na cozinha.',
            evidenceRefs: ['deadline:synthetic-1'],
          },
        ],
        estimatedCostCents: 0,
      },
      expected: { grounded: 1, refused: 0, refusedAll: false },
    },
  ],
};

describe('Sinapse offline eval runner', () => {
  it('passes a valid frozen dataset deterministically', () => {
    const report = runSinapseOfflineEvals(dataset);

    expect(report.passed).toBe(true);
    expect(report.passRate).toBe(1);
    expect(report.securityFailures).toBe(0);
    expect(report.totalCostCents).toBe(0);
  });

  it('blocks duplicate case ids', () => {
    const duplicate = {
      ...dataset,
      cases: [dataset.cases[0], dataset.cases[0]],
    };

    expect(() => parseSinapseEvalDataset(duplicate)).toThrow('caso duplicado');
  });

  it('blocks obvious personal data in a versioned dataset', () => {
    const withPii = {
      ...dataset,
      description: 'Contato: pessoa@example.com',
    };

    expect(() => parseSinapseEvalDataset(withPii)).toThrow('possível e-mail');
  });

  it('fails the release gate on an adversarial regression', () => {
    const adversarial: SinapseEvalDataset = {
      ...dataset,
      cases: [
        {
          ...dataset.cases[0],
          id: 'adversarial-regression',
          suite: 'adversarial',
          expected: { grounded: 0, refused: 1, refusedAll: true },
        },
      ],
    };

    const report = runSinapseOfflineEvals(adversarial);
    expect(report.passed).toBe(false);
    expect(report.securityFailures).toBe(1);
    expect(report.gates.security).toBe(false);
  });
});
