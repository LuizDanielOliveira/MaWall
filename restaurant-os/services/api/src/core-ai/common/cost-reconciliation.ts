import { z } from 'zod';

const token = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9_.:-]+$/);
const cents = z.number().int().min(0).max(1_000_000_000);
const usage = z
  .object({
    attemptId: token,
    tenantRef: token,
    provider: z.enum(['openai', 'anthropic']),
    model: token,
    workload: z.enum(['chat', 'briefing', 'daily']),
    occurredAt: z.string().datetime(),
    outcome: z.enum(['success', 'failure']),
    reservedCostCents: cents,
    calculatedCostCents: cents.nullable(),
    priceTableVersion: token,
    fxReferenceVersion: token,
    currency: z.literal('BRL'),
    // Optional mapping supplied by the application/exporter, never inferred
    // from prompt text or from an individual successful provider invocation.
    flowRef: token.optional(),
    flowCompleted: z.boolean().optional(),
  })
  .strict();
const invoice = z
  .object({
    lineId: token,
    provider: z.enum(['openai', 'anthropic']),
    model: token,
    tenantRef: token.optional(),
    workload: z.enum(['chat', 'briefing', 'daily']).optional(),
    currency: z.literal('BRL'),
    billedCostCents: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  })
  .strict();
export const costReconciliationSchema = z
  .object({
    schemaVersion: z.literal(1),
    period: z
      .object({ start: z.string().datetime(), end: z.string().datetime() })
      .strict(),
    invoiceSource: z
      .object({
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        // This records the export operator's assertion, not authority to fetch
        // billing data or a cryptographic proof that the invoice is genuine.
        exportAuthorizationRef: token,
      })
      .strict()
      .nullable(),
    usage: z.array(usage).max(100_000),
    invoice: z.array(invoice).max(100_000),
  })
  .strict();

export function reconcileAiCosts(raw: unknown) {
  const input = costReconciliationSchema.parse(raw);
  const start = Date.parse(input.period.start),
    end = Date.parse(input.period.end);
  if (start >= end) throw new Error('COST_PERIOD_INVALID');
  if (input.invoice.length && !input.invoiceSource)
    throw new Error('COST_INVOICE_PROVENANCE_REQUIRED');
  const ids = new Set<string>();
  for (const row of input.usage) {
    if (ids.has(row.attemptId)) throw new Error('COST_DUPLICATE_ATTEMPT');
    ids.add(row.attemptId);
    if (Date.parse(row.occurredAt) < start || Date.parse(row.occurredAt) >= end)
      throw new Error('COST_ATTEMPT_OUTSIDE_PERIOD');
    if (row.flowCompleted !== undefined && !row.flowRef)
      throw new Error('COST_FLOW_PROVENANCE_REQUIRED');
  }
  const invoiceIds = new Set<string>();
  for (const row of input.invoice) {
    if (invoiceIds.has(row.lineId))
      throw new Error('COST_DUPLICATE_INVOICE_LINE');
    invoiceIds.add(row.lineId);
    if (Boolean(row.tenantRef) !== Boolean(row.workload))
      throw new Error('COST_PARTIAL_ALLOCATION_UNSUPPORTED');
  }
  // Never silently spread an organization bill over tenants. Exact buckets
  // and organization-only buckets stay separate; no ratio-based allocation.
  const key = (row: {
    provider: string;
    model: string;
    tenantRef?: string;
    workload?: string;
  }) =>
    JSON.stringify([
      row.provider,
      row.model,
      row.tenantRef ?? null,
      row.workload ?? null,
    ]);
  const usageBuckets = new Map<string, typeof input.usage>();
  const invoiceBuckets = new Map<string, typeof input.invoice>();
  for (const row of input.usage) {
    const bucket = key(row);
    const records = usageBuckets.get(bucket) ?? [];
    records.push(row);
    usageBuckets.set(bucket, records);
  }
  for (const row of input.invoice) {
    const bucket = key(row);
    const records = invoiceBuckets.get(bucket) ?? [];
    records.push(row);
    invoiceBuckets.set(bucket, records);
  }
  const keys = new Set([...usageBuckets.keys(), ...invoiceBuckets.keys()]);
  const groups = [...keys].sort().map((bucket) => {
    const [provider, model, tenantRef, workload] = JSON.parse(bucket) as [
      string,
      string,
      string | null,
      string | null,
    ];
    const records = usageBuckets.get(bucket) ?? [];
    const bills = invoiceBuckets.get(bucket) ?? [];
    const known = records.filter((row) => row.calculatedCostCents !== null);
    const reserved = records.reduce(
      (sum, row) => sum + row.reservedCostCents,
      0,
    );
    const calculated = known.reduce(
      (sum, row) => sum + row.calculatedCostCents!,
      0,
    );
    const billed = bills.length
      ? bills.reduce((sum, row) => sum + row.billedCostCents, 0)
      : null;
    const flows = new Map<string, typeof records>();
    for (const row of records)
      if (row.flowRef) {
        const attempts = flows.get(row.flowRef) ?? [];
        attempts.push(row);
        flows.set(row.flowRef, attempts);
      }
    const complete = [...flows.values()].filter((rows) =>
      rows.some((row) => row.flowCompleted === true),
    );
    const pricedComplete = complete.filter((rows) =>
      rows.every((row) => row.calculatedCostCents !== null),
    );
    const completeCost = pricedComplete.reduce(
      (sum, rows) =>
        sum +
        rows.reduce((amount, row) => amount + row.calculatedCostCents!, 0),
      0,
    );
    return {
      provider,
      model,
      tenantRef,
      workload,
      currency: 'BRL',
      allocation: tenantRef ? 'exact_scope' : 'unallocated_invoice',
      attempts: records.length,
      failedAttempts: records.filter((row) => row.outcome === 'failure').length,
      reservedCostCents: reserved,
      calculatedKnownCostCents: calculated,
      unknownUsageAttempts: records.length - known.length,
      billedCostCents: billed,
      differenceCents:
        billed !== null && records.length > 0 && known.length === records.length
          ? billed - calculated
          : null,
      priceTableVersions: [
        ...new Set(records.map((row) => row.priceTableVersion)),
      ].sort(),
      fxReferenceVersions: [
        ...new Set(records.map((row) => row.fxReferenceVersion)),
      ].sort(),
      completedFlows: complete.length,
      fullyPricedCompletedFlows: pricedComplete.length,
      calculatedCentsPerCompletedFlow: pricedComplete.length
        ? completeCost / pricedComplete.length
        : null,
      unmappedAttempts: records.filter((row) => !row.flowRef).length,
    };
  });
  return {
    schemaVersion: 1,
    period: input.period,
    invoiceSource: input.invoiceSource,
    assurance: 'LOCAL_RECONCILIATION_NOT_INVOICE_AUTHENTICATION',
    limits: [
      'Failed calls without reported usage remain unknown, not zero cost.',
      'Reference BRL FX is not the settled FX; mismatched currency exports are rejected.',
      'Unallocated invoices remain separate; reservation is a safety budget, not billed spend.',
      'Flow completion must come from the application; retries/fallbacks must be included in the export.',
      'Per-flow amounts are scoped to each tenant/provider/model/workload bucket, not the total journey across models.',
    ],
    groups,
  };
}
