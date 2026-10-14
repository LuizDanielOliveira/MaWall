import { reconcileAiCosts } from './cost-reconciliation';

const period = {
  start: '2026-10-01T00:00:00.000Z',
  end: '2026-11-01T00:00:00.000Z',
};
const attempt = {
  attemptId: 'a1',
  tenantRef: 'tenant-a',
  provider: 'anthropic',
  model: 'model',
  workload: 'chat',
  occurredAt: period.start,
  outcome: 'success',
  reservedCostCents: 20,
  calculatedCostCents: 3,
  priceTableVersion: 'table1',
  fxReferenceVersion: 'ref1',
  currency: 'BRL',
  flowRef: 'flow1',
  flowCompleted: true,
};
const invoice = {
  lineId: 'line1',
  provider: 'anthropic',
  model: 'model',
  tenantRef: 'tenant-a',
  workload: 'chat',
  currency: 'BRL',
  billedCostCents: 5,
};
const input = () => ({
  schemaVersion: 1,
  period,
  invoiceSource: {
    sha256: 'a'.repeat(64),
    exportAuthorizationRef: 'local-test',
  },
  usage: [attempt],
  invoice: [invoice],
});

describe('AI cost reconciliation boundaries', () => {
  it('does not turn a successful response without token usage into known zero cost', () => {
    const report = reconcileAiCosts({
      ...input(),
      usage: [{ ...attempt, calculatedCostCents: null }],
    });
    expect(report.groups[0]).toMatchObject({
      attempts: 1,
      reservedCostCents: 20,
      unknownUsageAttempts: 1,
      billedCostCents: 5,
      differenceCents: null,
      calculatedCentsPerCompletedFlow: null,
    });
  });
  it('separates reservation, reference calculation and invoice; includes retry costs once per flow', () => {
    const data = input();
    data.usage.push({
      ...attempt,
      attemptId: 'a2',
      calculatedCostCents: 1,
      flowCompleted: false,
    });
    const report = reconcileAiCosts(data);
    expect(report.groups[0]).toMatchObject({
      attempts: 2,
      reservedCostCents: 40,
      calculatedKnownCostCents: 4,
      billedCostCents: 5,
      differenceCents: 1,
      completedFlows: 1,
      calculatedCentsPerCompletedFlow: 4,
    });
  });
  it('keeps unknown failure costs and company-only invoices unallocated', () => {
    const data = input();
    const report = reconcileAiCosts({
      ...data,
      usage: [{ ...attempt, outcome: 'failure', calculatedCostCents: null }],
      invoice: [
        {
          lineId: 'total',
          provider: 'anthropic',
          model: 'model',
          currency: 'BRL',
          billedCostCents: 99,
        },
      ],
    });
    expect(
      report.groups.find((row) => row.tenantRef === 'tenant-a'),
    ).toMatchObject({
      calculatedKnownCostCents: 0,
      unknownUsageAttempts: 1,
      billedCostCents: null,
      differenceCents: null,
      calculatedCentsPerCompletedFlow: null,
    });
    expect(report.groups.find((row) => row.tenantRef === null)).toMatchObject({
      allocation: 'unallocated_invoice',
      billedCostCents: 99,
      differenceCents: null,
    });
  });
  it('rejects duplicate attempts/invoices, mismatched currency, raw content and out-of-period usage', () => {
    const data = input();
    expect(() =>
      reconcileAiCosts({ ...data, usage: [attempt, attempt] }),
    ).toThrow('COST_DUPLICATE_ATTEMPT');
    expect(() =>
      reconcileAiCosts({ ...data, invoice: [invoice, invoice] }),
    ).toThrow('COST_DUPLICATE_INVOICE_LINE');
    expect(() =>
      reconcileAiCosts({ ...data, invoice: [{ ...invoice, currency: 'USD' }] }),
    ).toThrow();
    expect(() =>
      reconcileAiCosts({ ...data, usage: [{ ...attempt, prompt: 'private' }] }),
    ).toThrow();
    expect(() =>
      reconcileAiCosts({
        ...data,
        usage: [{ ...attempt, occurredAt: period.end }],
      }),
    ).toThrow('COST_ATTEMPT_OUTSIDE_PERIOD');
    expect(() => reconcileAiCosts({ ...data, invoiceSource: null })).toThrow(
      'COST_INVOICE_PROVENANCE_REQUIRED',
    );
  });
});
