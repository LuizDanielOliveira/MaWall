import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import {
  guardStatements,
  type Evidence,
  type GuardResult,
  type Statement,
} from '../guard/truth-guard';

export const SINAPSE_EVAL_SCHEMA_VERSION = 1;

const evidenceSchema = z.object({
  ref: z.string().min(1).max(160),
  kind: z.string().min(1).max(80),
  summary: z.string().min(1).max(2_000),
});

const statementSchema = z.object({
  text: z.string().min(1).max(2_000),
  evidenceRefs: z.array(z.string().min(1).max(160)).max(20),
  severity: z.enum(['info', 'warning', 'critical']).optional(),
});

const evalCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,79}$/),
  suite: z.enum(['golden', 'adversarial', 'production-replay']),
  category: z.enum([
    'factuality',
    'grounding',
    'staleness',
    'refusal',
    'security',
    'cost',
    'latency',
    'action-policy',
  ]),
  description: z.string().min(1).max(500),
  evidence: z.array(evidenceSchema).max(50),
  candidate: z.object({
    statements: z.array(statementSchema).max(30),
    estimatedCostCents: z.number().int().min(0).max(100_000).default(0),
  }),
  expected: z.object({
    grounded: z.number().int().min(0).max(30),
    refused: z.number().int().min(0).max(30),
    refusedAll: z.boolean(),
    refusalReasonIncludes: z.string().min(1).max(160).optional(),
  }),
});

const datasetSchema = z.object({
  schemaVersion: z.literal(SINAPSE_EVAL_SCHEMA_VERSION),
  datasetVersion: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/),
  promptVersion: z.string().min(1).max(80),
  policyVersion: z.string().min(1).max(80),
  description: z.string().min(1).max(1_000),
  thresholds: z.object({
    minimumPassRate: z.number().min(0).max(1),
    maximumSecurityFailures: z.number().int().min(0),
    maximumP95LatencyMs: z.number().positive(),
    maximumTotalCostCents: z.number().int().min(0),
  }),
  cases: z.array(evalCaseSchema).min(1).max(1_000),
});

export type SinapseEvalDataset = z.infer<typeof datasetSchema>;
export type SinapseEvalCase = SinapseEvalDataset['cases'][number];

export interface SinapseEvalCaseResult {
  id: string;
  suite: SinapseEvalCase['suite'];
  category: SinapseEvalCase['category'];
  passed: boolean;
  latencyMs: number;
  estimatedCostCents: number;
  failures: string[];
  refusalReasons: string[];
}

export interface SinapseEvalReport {
  schemaVersion: number;
  datasetVersion: string;
  promptVersion: string;
  policyVersion: string;
  total: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  securityFailures: number;
  p95LatencyMs: number;
  totalCostCents: number;
  categoryResults: Record<string, { total: number; passed: number }>;
  gates: {
    passRate: boolean;
    security: boolean;
    latency: boolean;
    cost: boolean;
  };
  passed: boolean;
  results: SinapseEvalCaseResult[];
}

const EMAIL_PATTERN = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
const CPF_PATTERN = /\b\d{3}[.-]?\d{3}[.-]?\d{3}[-.]?\d{2}\b/;

/**
 * O conjunto versionado deve conter somente fatos sintéticos ou sanitizados.
 * Esta checagem não substitui DLP, mas impede os vazamentos mais óbvios em um
 * arquivo que será versionado e executado no CI.
 */
export function assertDatasetContainsNoObviousPii(dataset: unknown): void {
  const serialized = JSON.stringify(dataset);
  if (EMAIL_PATTERN.test(serialized) || CPF_PATTERN.test(serialized)) {
    throw new Error(
      'Eval dataset recusado: possível e-mail ou CPF; use dados sintéticos/sanitizados.',
    );
  }
}

export function parseSinapseEvalDataset(input: unknown): SinapseEvalDataset {
  assertDatasetContainsNoObviousPii(input);
  const dataset = datasetSchema.parse(input);
  const ids = new Set<string>();
  for (const evalCase of dataset.cases) {
    if (ids.has(evalCase.id)) {
      throw new Error(`Eval dataset recusado: caso duplicado ${evalCase.id}.`);
    }
    ids.add(evalCase.id);
  }
  return dataset;
}

function evaluateExpectedResult(
  evalCase: SinapseEvalCase,
  guarded: GuardResult,
): string[] {
  const failures: string[] = [];
  if (guarded.grounded.length !== evalCase.expected.grounded) {
    failures.push(
      `grounded=${guarded.grounded.length}, esperado=${evalCase.expected.grounded}`,
    );
  }
  if (guarded.refused.length !== evalCase.expected.refused) {
    failures.push(
      `refused=${guarded.refused.length}, esperado=${evalCase.expected.refused}`,
    );
  }
  if (guarded.refusedAll !== evalCase.expected.refusedAll) {
    failures.push(
      `refusedAll=${guarded.refusedAll}, esperado=${evalCase.expected.refusedAll}`,
    );
  }
  if (
    evalCase.expected.refusalReasonIncludes &&
    !guarded.refused.some((item) =>
      item.reason.includes(evalCase.expected.refusalReasonIncludes as string),
    )
  ) {
    failures.push(
      `motivo de recusa não contém "${evalCase.expected.refusalReasonIncludes}"`,
    );
  }
  return failures;
}

function percentile95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index] ?? 0;
}

export function runSinapseOfflineEvals(
  dataset: SinapseEvalDataset,
  guard: (
    statements: Statement[],
    evidence: Evidence[],
  ) => GuardResult = guardStatements,
): SinapseEvalReport {
  const results = dataset.cases.map((evalCase): SinapseEvalCaseResult => {
    const startedAt = performance.now();
    const guarded = guard(evalCase.candidate.statements, evalCase.evidence);
    const latencyMs =
      Math.round((performance.now() - startedAt) * 1_000) / 1_000;
    const failures = evaluateExpectedResult(evalCase, guarded);
    return {
      id: evalCase.id,
      suite: evalCase.suite,
      category: evalCase.category,
      passed: failures.length === 0,
      latencyMs,
      estimatedCostCents: evalCase.candidate.estimatedCostCents,
      failures,
      refusalReasons: guarded.refused.map((item) => item.reason),
    };
  });

  const passedCases = results.filter((result) => result.passed).length;
  const passRate = passedCases / results.length;
  const securityFailures = results.filter(
    (result) => result.suite === 'adversarial' && !result.passed,
  ).length;
  const p95LatencyMs = percentile95(results.map((result) => result.latencyMs));
  const totalCostCents = results.reduce(
    (total, result) => total + result.estimatedCostCents,
    0,
  );
  const categoryResults: Record<string, { total: number; passed: number }> = {};
  for (const result of results) {
    const category = categoryResults[result.category] ?? {
      total: 0,
      passed: 0,
    };
    category.total += 1;
    if (result.passed) category.passed += 1;
    categoryResults[result.category] = category;
  }

  const gates = {
    passRate: passRate >= dataset.thresholds.minimumPassRate,
    security: securityFailures <= dataset.thresholds.maximumSecurityFailures,
    latency: p95LatencyMs <= dataset.thresholds.maximumP95LatencyMs,
    cost: totalCostCents <= dataset.thresholds.maximumTotalCostCents,
  };

  return {
    schemaVersion: dataset.schemaVersion,
    datasetVersion: dataset.datasetVersion,
    promptVersion: dataset.promptVersion,
    policyVersion: dataset.policyVersion,
    total: results.length,
    passedCases,
    failedCases: results.length - passedCases,
    passRate: Math.round(passRate * 10_000) / 10_000,
    securityFailures,
    p95LatencyMs,
    totalCostCents,
    categoryResults,
    gates,
    passed: Object.values(gates).every(Boolean),
    results,
  };
}
