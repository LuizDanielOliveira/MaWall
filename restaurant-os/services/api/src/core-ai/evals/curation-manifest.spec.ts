import { createHash } from 'node:crypto';
import {
  inspectCurationManifest,
  type CurationManifest,
} from './curation-manifest';

function setup() {
  const files = new Map<string, { bytes: Buffer; value: unknown }>();
  const put = (path: string, value: unknown) => {
    const bytes = Buffer.from(JSON.stringify(value));
    files.set(path, { bytes, value });
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const fixture = put('fixture.json', {
    id: 'case-a',
    input: { sale: 10, cost: 4 },
    expected: { contribution: 6 },
  });
  const receipt = put('receipt.json', {
    results: [{ id: 'case-a', passed: true, fixtureSha256: fixture.sha256 }],
  });
  const item: CurationManifest['cases'][number] = {
    id: 'case-a',
    fixture,
    sourceGroupDigest: 'a'.repeat(64),
    sourceKind: 'synthetic',
    sourceAuthorizationRef: 'test-only',
    observedAt: '2026-10-01T00:00:00.000Z',
    split: 'development',
    signalRefs: ['feedback-test'],
    correctionRef: 'test-fix',
    review: {
      status: 'approved',
      reviewerRef: 'test-reviewer',
      reviewedAt: '2026-10-02T00:00:00.000Z',
    },
    regressionReceipt: receipt,
  };
  const manifest: CurationManifest = {
    schemaVersion: 1,
    temporalCutoff: '2026-10-10T00:00:00.000Z',
    purpose: 'regression',
    alternativesEvidence: [],
    proposedBudgetReference: null,
    rollbackReference: null,
    cases: [item],
  };
  const load = (path: string) => {
    const file = files.get(path);
    if (!file) throw new Error('Missing');
    return Promise.resolve(file);
  };
  return { manifest, item, files, put, load };
}

describe('curated feedback and conditional post-training gates', () => {
  it('links signal, correction, expected outcome and exact fixture regression without authorizing training', async () => {
    const h = setup();
    const result = await inspectCurationManifest(h.manifest, h.load);
    expect(result).toMatchObject({
      status: 'READY_FOR_INDEPENDENT_REVIEW',
      trainingAuthorized: false,
      deploymentAuthorized: false,
      issues: [],
    });
  });
  it('blocks self-declared approval without a bound passing regression or reviewed case', async () => {
    const h = setup();
    h.item.review.status = 'pending';
    h.item.correctionRef = null;
    h.item.regressionReceipt = h.put('receipt.json', {
      results: [{ id: 'case-a', passed: true }],
    });
    const result = await inspectCurationManifest(h.manifest, h.load);
    expect(result.issues.map((row) => row.code)).toEqual(
      expect.arrayContaining([
        'HUMAN_REVIEW_PENDING',
        'CORRECTION_LINK_REQUIRED',
        'REGRESSION_FIXTURE_NOT_BOUND',
      ]),
    );
  });
  it('detects cross-split source and content leakage even when case IDs differ', async () => {
    const h = setup();
    const fixture = h.put('duplicate.json', {
      id: 'case-b',
      input: { sale: 10, cost: 4 },
      expected: { contribution: 6 },
    });
    const receipt = h.put('second.json', {
      results: [{ id: 'case-b', passed: true, fixtureSha256: fixture.sha256 }],
    });
    h.manifest.cases.push({
      ...h.item,
      id: 'case-b',
      fixture,
      split: 'temporal_holdout',
      regressionReceipt: receipt,
    });
    const result = await inspectCurationManifest(h.manifest, h.load);
    expect(result.issues.map((row) => row.code)).toEqual(
      expect.arrayContaining([
        'SOURCE_GROUP_SPLIT_LEAKAGE',
        'CONTENT_SPLIT_LEAKAGE',
        'TEMPORAL_BOUNDARY_VIOLATION',
      ]),
    );
  });
  it('rejects mutated artifacts and declares missing alternatives, splits, budget and rollback', async () => {
    const h = setup();
    h.manifest.purpose = 'training-readiness';
    h.put('fixture.json', { id: 'case-a', expected: { contribution: 999 } });
    const result = await inspectCurationManifest(h.manifest, h.load);
    expect(result.issues.map((row) => row.code)).toEqual(
      expect.arrayContaining([
        'ARTIFACT_HASH_MISMATCH',
        'TOOLS_RETRIEVAL_PROMPT_BASELINES_REQUIRED',
        'BUDGET_AND_ROLLBACK_PROPOSAL_REQUIRED',
        'MISSING_TRAINING',
        'MISSING_VALIDATION',
        'MISSING_TEMPORAL_HOLDOUT',
      ]),
    );
    expect(result.trainingAuthorized).toBe(false);
  });

  it('detects identical inputs across splits after an expected-outcome correction', async () => {
    const h = setup();
    const fixture = h.put('corrected.json', {
      id: 'corrected-case',
      description: 'A separately labeled case with a corrected answer',
      input: { cost: 4, sale: 10 },
      expected: { contribution: 7 },
    });
    const receipt = h.put('corrected-receipt.json', {
      results: [
        { id: 'corrected-case', passed: true, fixtureSha256: fixture.sha256 },
      ],
    });
    h.manifest.cases.push({
      ...h.item,
      id: 'corrected-case',
      fixture,
      sourceGroupDigest: 'b'.repeat(64),
      observedAt: '2026-10-11T00:00:00.000Z',
      split: 'temporal_holdout',
      regressionReceipt: receipt,
    });
    const report = await inspectCurationManifest(h.manifest, h.load);
    expect(report.status).toBe('BLOCKED_FOR_REVIEW');
    expect(report.issues).toContainEqual({
      caseId: 'corrected-case',
      code: 'CONTENT_SPLIT_LEAKAGE',
    });
  });
});
