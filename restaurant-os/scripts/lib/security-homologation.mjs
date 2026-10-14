import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

// This module validates an explicitly supplied local evidence bundle. It contains no
// credential discovery, provider client, shell execution, HTTP call or mutation.
export const CONTROLS = Object.freeze({
  'key-custody': { source: ['control-plane-export'], expected: { restrictedToServiceIdentity: true, plaintextInLogs: false, purposeSeparated: true } },
  'key-rotation': { source: ['audit-record'], expected: { currentVersionObserved: true, previousVersionPolicyReviewed: true, rotationReceiptPresent: true, plaintextExcluded: true } },
  'bucket-access': { source: ['control-plane-export'], expected: { r2DevEnabled: false, directPublicDomains: 0, workerOnlyPublicRead: true, credentialScopeLimited: true } },
  'private-data-network': { source: ['control-plane-export'], expected: { databasePublicAccess: false, redisPublicAccess: false, serviceIdentitiesReviewed: true, ingressEgressPolicyReviewed: true } },
  'pending-lifecycle-policy': { source: ['control-plane-export'], expected: { prefix: 'pending/', enabled: true, deleteAfterDays: 1 } },
  'pending-access-runtime': { source: ['runtime-observation'], expected: { knownPendingObjectDenied: true, knownConfirmedObjectReadable: true, directBucketAccessDenied: true, cacheDoesNotExposePending: true } },
  'lifecycle-runtime': { source: ['runtime-observation'], expected: { canaryExistedBeforeExpiry: true, removedAfterPolicyWindow: true, authorizationControlPassed: true, deletionLagRecorded: true } },
  'r2-content-length-runtime': { source: ['runtime-observation'], expected: { exactLengthAccepted: true, largerLengthRejected: true, smallerLengthRejected: true, unconfirmedObjectNotPublic: true } },
});
const fail = (code) => { throw new Error(code); };
function keys(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join() !== [...names].sort().join()) fail('INVALID_FIELDS');
}
export function evidenceTemplate() {
  return { schema: 1, environment: 'homologacao', targetFingerprint: null, releaseSha: null, reviewerRole: 'security-owner',
    controls: Object.fromEntries(Object.entries(CONTROLS).map(([id, control]) => [id, { status: 'pending', observedAt: null,
      source: control.source[0], facts: null, evidence: null }])),
  };
}

export async function assessSecurityEvidence(bundle, { directory, now = Date.now() }) {
  keys(bundle, ['schema', 'environment', 'targetFingerprint', 'releaseSha', 'reviewerRole', 'controls']);
  if (bundle.schema !== 1 || bundle.environment !== 'homologacao') fail('HOMOLOGATION_ONLY');
  if (!/^[a-f0-9]{64}$/.test(bundle.targetFingerprint ?? '') || !/^[a-f0-9]{40}$/.test(bundle.releaseSha ?? '') ||
      !['security-owner', 'platform-owner'].includes(bundle.reviewerRole)) fail('EVIDENCE_IDENTITY_REQUIRED');
  keys(bundle.controls, Object.keys(CONTROLS));
  const base = await realpath(directory);
  const rows = [];
  for (const [id, definition] of Object.entries(CONTROLS)) {
    const input = bundle.controls[id];
    keys(input, ['status', 'observedAt', 'source', 'facts', 'evidence']);
    if (input.status === 'pending') { rows.push({ id, status: 'pending', reason: 'NO_EXTERNAL_OBSERVATION' }); continue; }
    if (input.status !== 'observed') fail('INVALID_OBSERVATION_STATUS');
    if (!definition.source.includes(input.source)) fail(`INVALID_SOURCE:${id}`);
    const observed = Date.parse(input.observedAt);
    if (!Number.isFinite(observed) || observed > now || now - observed > 24 * 60 * 60_000) {
      rows.push({ id, status: 'pending', reason: 'STALE_OR_INVALID_OBSERVATION' }); continue;
    }
    keys(input.facts, Object.keys(definition.expected));
    keys(input.evidence, ['file', 'sha256']);
    if (typeof input.evidence.file !== 'string' || !/^[a-f0-9]{64}$/.test(input.evidence.sha256)) fail(`INVALID_EVIDENCE:${id}`);
    const file = await realpath(path.resolve(base, input.evidence.file));
    const relative = path.relative(base, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) fail('EVIDENCE_OUTSIDE_BUNDLE');
    const info = await stat(file);
    if (!info.isFile() || info.size === 0 || info.size > 2 * 1024 * 1024) fail(`INVALID_EVIDENCE_SIZE:${id}`);
    const sha256 = createHash('sha256').update(await readFile(file)).digest('hex');
    if (sha256 !== input.evidence.sha256) fail(`EVIDENCE_HASH_MISMATCH:${id}`);
    const mismatched = Object.keys(definition.expected).filter(key => input.facts[key] !== definition.expected[key]);
    rows.push({ id, status: mismatched.length ? 'fail' : 'recorded', reason: mismatched.length ? 'POLICY_MISMATCH' : null,
      mismatchedFields: mismatched, evidenceSha256: sha256, source: input.source, observedAt: new Date(observed).toISOString() });
  }
  return { schema: 1, status: rows.some(row => row.status === 'fail') ? 'fail' : rows.every(row => row.status === 'recorded') ? 'evidence-complete-await-review' : 'pending-external-evidence',
    evidenceComplete: rows.every(row => row.status === 'recorded'), environment: 'homologacao',
    targetFingerprint: bundle.targetFingerprint, releaseSha: bundle.releaseSha, controls: rows,
    providerContacted: false, configurationChanged: false, independentlyHomologated: false,
    scope: 'local evidence integrity and declared-fact policy comparison; operator must verify provider provenance and actual configuration',
  };
}
