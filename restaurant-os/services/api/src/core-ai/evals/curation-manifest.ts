import { createHash } from 'node:crypto';
import { z } from 'zod';

const token = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9_.:-]+$/);
const reference = z
  .object({
    path: z.string().min(1).max(400),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const curationManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    temporalCutoff: z.string().datetime(),
    purpose: z.enum(['regression', 'training-readiness']),
    // Manifests describe proposals and attestations by their editor. They never
    // grant permission to send customer data, spend money or promote a model.
    alternativesEvidence: z.array(reference).max(20),
    proposedBudgetReference: token.nullable(),
    rollbackReference: token.nullable(),
    cases: z
      .array(
        z
          .object({
            id: token,
            fixture: reference,
            sourceGroupDigest: z.string().regex(/^[a-f0-9]{64}$/),
            sourceKind: z.enum(['synthetic', 'consented_sanitized']),
            sourceAuthorizationRef: token,
            observedAt: z.string().datetime(),
            split: z.enum([
              'development',
              'training',
              'validation',
              'temporal_holdout',
            ]),
            signalRefs: z.array(token).max(20),
            correctionRef: token.nullable(),
            review: z
              .object({
                status: z.enum(['pending', 'approved']),
                reviewerRef: token.nullable(),
                reviewedAt: z.string().datetime().nullable(),
              })
              .strict(),
            regressionReceipt: reference.nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();
export type CurationManifest = z.infer<typeof curationManifestSchema>;
export type LoadedCurationArtifact = { bytes: Buffer; value: unknown };
const hash = (value: Buffer | string) =>
  createHash('sha256').update(value).digest('hex');
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = object(value);
  if (record)
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

export async function inspectCurationManifest(
  raw: unknown,
  load: (path: string) => Promise<LoadedCurationArtifact>,
) {
  const manifest = curationManifestSchema.parse(raw);
  const issues: Array<{ caseId: string | null; code: string }> = [];
  const add = (caseId: string | null, code: string) =>
    issues.push({ caseId, code });
  const read = async (
    ref: z.infer<typeof reference>,
    caseId: string | null,
  ) => {
    const file = await load(ref.path);
    if (hash(file.bytes) !== ref.sha256) {
      add(caseId, 'ARTIFACT_HASH_MISMATCH');
      return null;
    }
    return file.value;
  };
  const ids = new Set<string>();
  const sourceSplits = new Map<string, string>();
  const contentSplits = new Map<string, string>();
  const counts: Record<string, number> = {};
  for (const item of manifest.cases) {
    if (ids.has(item.id)) add(item.id, 'DUPLICATE_CASE');
    ids.add(item.id);
    counts[item.split] = (counts[item.split] ?? 0) + 1;
    if (
      item.review.status !== 'approved' ||
      !item.review.reviewerRef ||
      !item.review.reviewedAt
    )
      add(item.id, 'HUMAN_REVIEW_PENDING');
    const previousSplit = sourceSplits.get(item.sourceGroupDigest);
    if (previousSplit && previousSplit !== item.split)
      add(item.id, 'SOURCE_GROUP_SPLIT_LEAKAGE');
    sourceSplits.set(item.sourceGroupDigest, item.split);
    const observedAt = Date.parse(item.observedAt),
      cutoff = Date.parse(manifest.temporalCutoff);
    if (
      item.split === 'temporal_holdout'
        ? observedAt < cutoff
        : observedAt >= cutoff
    )
      add(item.id, 'TEMPORAL_BOUNDARY_VIOLATION');
    const file = object(await read(item.fixture, item.id));
    const fixture = Array.isArray(file?.cases)
      ? object(file.cases.find((row) => object(row)?.id === item.id))
      : file;
    if (
      !fixture ||
      fixture.id !== item.id ||
      !Object.keys(object(fixture.expected) ?? {}).length
    )
      add(item.id, 'EXPECTED_OUTCOME_REQUIRED');
    if (fixture) {
      // ID/descriptive labels are not an adequate split boundary. Compare
      // substantive payload as well as the source-group provenance supplied.
      const payload = { ...fixture };
      delete payload.id;
      delete payload.description;
      // A corrected target does not create a new unseen input. Including the
      // answer here lets the same prompt leak into holdout under a new label.
      delete payload.expected;
      const contentDigest = hash(canonical(payload));
      const seen = contentSplits.get(contentDigest);
      if (seen && seen !== item.split) add(item.id, 'CONTENT_SPLIT_LEAKAGE');
      contentSplits.set(contentDigest, item.split);
    }
    if (item.signalRefs.length && !item.correctionRef)
      add(item.id, 'CORRECTION_LINK_REQUIRED');
    if (!item.regressionReceipt) add(item.id, 'REGRESSION_NOT_RUN');
    else {
      const receipt = object(await read(item.regressionReceipt, item.id));
      const result: unknown = Array.isArray(receipt?.results)
        ? receipt.results.find((row) => object(row)?.id === item.id)
        : null;
      if (object(result)?.passed !== true)
        add(item.id, 'REGRESSION_NOT_PASSED');
      if (object(result)?.fixtureSha256 !== item.fixture.sha256)
        add(item.id, 'REGRESSION_FIXTURE_NOT_BOUND');
    }
  }
  for (const ref of manifest.alternativesEvidence) await read(ref, null);
  if (manifest.purpose === 'training-readiness') {
    if (!manifest.alternativesEvidence.length)
      add(null, 'TOOLS_RETRIEVAL_PROMPT_BASELINES_REQUIRED');
    if (!manifest.proposedBudgetReference || !manifest.rollbackReference)
      add(null, 'BUDGET_AND_ROLLBACK_PROPOSAL_REQUIRED');
    for (const split of ['training', 'validation', 'temporal_holdout'])
      if (!counts[split]) add(null, `MISSING_${split.toUpperCase()}`);
  }
  return {
    schemaVersion: 1,
    status: issues.length
      ? 'BLOCKED_FOR_REVIEW'
      : 'READY_FOR_INDEPENDENT_REVIEW',
    counts,
    issues,
    trainingAuthorized: false,
    deploymentAuthorized: false,
    limits: [
      'Human review and source authorization fields are assertions, not independently authenticated approvals.',
      'No data upload, paid training, model promotion or dataset export is performed.',
      'Hash and group checks catch exact/reported leakage; they do not prove absence of semantic duplicates or personal data.',
      'Regression evidence must be bound to the exact fixture and independently reviewed; a passing manifest does not demonstrate model improvement.',
    ],
  };
}
