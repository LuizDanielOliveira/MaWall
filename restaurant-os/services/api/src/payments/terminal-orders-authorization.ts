import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TERMINAL_ORDERS_SOFTWARE_READY } from './terminal-orders-software-readiness';

export const TERMINAL_CERTIFICATION_CASES = [
  'sale',
  'cancellation',
  'interruption',
  'resume',
  'settlement',
  'providerApproval',
] as const;

/** Evidence is attested by a platform administrator with MFA, never by the device UI. */
export type TerminalOrdersEvidence = {
  version: 1;
  environment: 'production';
  accountRef: string;
  testedAt: string;
  cases: Record<(typeof TERMINAL_CERTIFICATION_CASES)[number], string>;
};

export type TerminalOrdersScope = {
  tenantId: string;
  branchId: string;
  environment: string;
  accountRef: string | null;
};

export class TerminalOrdersAuthorizationError extends ConflictException {
  constructor(reason: string) {
    super({
      code: 'TERMINAL_ORDERS_NOT_RELEASED',
      reason,
      message:
        'A liberacao da maquininha precisa ser conferida pela equipe do MaWall.',
    });
  }
}

export function assertTerminalOrdersProductionCeiling(
  scope: TerminalOrdersScope,
  getValue?: (key: string) => unknown,
): void {
  if (scope.environment === 'sandbox') return;
  if (!TERMINAL_ORDERS_SOFTWARE_READY)
    throw new TerminalOrdersAuthorizationError('SOFTWARE_NOT_READY');
  if (scope.environment !== 'production' || !scope.accountRef)
    throw new TerminalOrdersAuthorizationError('ENVIRONMENT_INVALID');
  if (
    getValue?.('TERMINAL_ORDERS') !== 'true' ||
    getValue('TERMINAL_ORDERS_CERTIFICATION_STATE') !== 'PRODUCTION_CERTIFIED'
  ) {
    throw new TerminalOrdersAuthorizationError(
      'PRODUCTION_CERTIFICATION_REQUIRED',
    );
  }
}

export function parseTerminalOrdersEvidence(
  value: unknown,
  now: Date,
): TerminalOrdersEvidence | null {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    record.environment !== 'production' ||
    typeof record.accountRef !== 'string' ||
    !/^[0-9]{1,64}$/.test(record.accountRef) ||
    typeof record.testedAt !== 'string'
  )
    return null;
  const testedAt = new Date(record.testedAt).getTime();
  if (!Number.isFinite(testedAt) || testedAt > now.getTime()) return null;
  const cases = record.cases;
  if (!cases || typeof cases !== 'object' || Array.isArray(cases)) return null;
  if (
    !TERMINAL_CERTIFICATION_CASES.every((key) => {
      const reference = (cases as Record<string, unknown>)[key];
      return (
        typeof reference === 'string' &&
        reference.trim().length >= 12 &&
        reference.length <= 1000
      );
    })
  )
    return null;
  // Keep only the bounded contract. Unknown nested fields cannot inflate an
  // administrative evidence record or accidentally persist client secrets.
  return {
    version: 1,
    environment: 'production',
    accountRef: record.accountRef,
    testedAt: new Date(testedAt).toISOString(),
    cases: Object.fromEntries(
      TERMINAL_CERTIFICATION_CASES.map((key) => [
        key,
        (cases as Record<string, string>)[key].trim(),
      ]),
    ) as TerminalOrdersEvidence['cases'],
  };
}

/** Production credentials always require a live branch grant, including on test/dev hosts. */
export async function assertTerminalOrdersGrantWithin(
  db: Pick<Prisma.TransactionClient, 'terminalOrdersGrant'>,
  scope: TerminalOrdersScope,
  now = new Date(),
): Promise<string | null> {
  if (scope.environment === 'sandbox') return null;
  if (scope.environment !== 'production' || !scope.accountRef) {
    throw new TerminalOrdersAuthorizationError('ENVIRONMENT_INVALID');
  }
  const grants = await db.terminalOrdersGrant.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      revokedAt: null,
      grantedAt: { lte: now },
      expiresAt: { gt: now },
    },
    orderBy: { grantedAt: 'desc' },
    take: 10,
  });
  for (const grant of grants) {
    const evidence = parseTerminalOrdersEvidence(grant.evidenceRef, now);
    if (evidence && evidence.accountRef === scope.accountRef) return grant.id;
  }
  throw new TerminalOrdersAuthorizationError('LIVE_BRANCH_GRANT_REQUIRED');
}
