import {
  assertTerminalOrdersGrantWithin,
  assertTerminalOrdersProductionCeiling,
  parseTerminalOrdersEvidence,
  TERMINAL_CERTIFICATION_CASES,
  type TerminalOrdersEvidence,
} from './terminal-orders-authorization';
import {
  CardTerminalOrdersService,
  type CardTerminalOrdersDeps,
} from './card-terminal-orders.service';
import type { PaymentCharge } from '@prisma/client';
import type {
  CreatePointOrder,
  PointOrdersProvider,
} from './point-orders.port';

// Exercise the shipped manual capability and its independent production grant.

const now = new Date('2026-10-21T12:00:00Z');
const scope = {
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  accountRef: '123456',
  environment: 'production',
};
const evidence: TerminalOrdersEvidence = {
  version: 1,
  environment: 'production',
  accountRef: '123456',
  testedAt: '2026-10-20T12:00:00.000Z',
  cases: Object.fromEntries(
    TERMINAL_CERTIFICATION_CASES.map((key) => [
      key,
      `evidence/hardware/${key}`,
    ]),
  ) as TerminalOrdersEvidence['cases'],
};

function database(rows: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  return { db: { terminalOrdersGrant: { findMany } }, findMany };
}

describe('Terminal Orders live branch authorization', () => {
  it('requires complete attributable production evidence, not legacy free text', () => {
    expect(parseTerminalOrdersEvidence('approved by owner', now)).toBeNull();
    expect(
      parseTerminalOrdersEvidence({ ...evidence, cases: {} }, now),
    ).toBeNull();
    expect(
      parseTerminalOrdersEvidence({ ...evidence, testedAt: '2099-01-01' }, now),
    ).toBeNull();
    expect(parseTerminalOrdersEvidence(JSON.stringify(evidence), now)).toEqual(
      evidence,
    );
  });

  it.each([undefined, 'UNVERIFIED', 'HOMOLOGATION_CERTIFIED'])(
    'production does not bypass certification on a test host (%s)',
    (certification) => {
      expect(() =>
        assertTerminalOrdersProductionCeiling(
          scope,
          (key) =>
            ({
              NODE_ENV: 'test',
              TERMINAL_ORDERS: 'true',
              TERMINAL_ORDERS_CERTIFICATION_STATE: certification,
            })[key],
        ),
      ).toThrow('liberacao');
    },
  );

  it('global off wins even with certification', () => {
    expect(() =>
      assertTerminalOrdersProductionCeiling(scope, (key) =>
        key === 'TERMINAL_ORDERS_CERTIFICATION_STATE'
          ? 'PRODUCTION_CERTIFIED'
          : 'false',
      ),
    ).toThrow();
  });

  it.each(['', 'PRODUCTION', 'unknown'])(
    'denies unknown environment %s',
    async (environment) => {
      const { db, findMany } = database([]);
      await expect(
        assertTerminalOrdersGrantWithin(
          db as never,
          { ...scope, environment },
          now,
        ),
      ).rejects.toThrow();
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('sandbox does not use a production grant', async () => {
    const { db, findMany } = database([]);
    await expect(
      assertTerminalOrdersGrantWithin(
        db as never,
        { ...scope, environment: 'sandbox' },
        now,
      ),
    ).resolves.toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('query binds tenant, branch and expiry/revocation, independently from UI', async () => {
    const { db, findMany } = database([
      { id: 'grant-a', evidenceRef: JSON.stringify(evidence) },
    ]);
    await expect(
      assertTerminalOrdersGrantWithin(db as never, scope, now),
    ).resolves.toBe('grant-a');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-a',
          branchId: 'branch-a',
          revokedAt: null,
          grantedAt: { lte: now },
          expiresAt: { gt: now },
        },
      }),
    );
  });

  it.each([
    { rows: [] },
    {
      rows: [
        {
          id: 'foreign-account',
          evidenceRef: JSON.stringify({ ...evidence, accountRef: '999' }),
        },
      ],
    },
    { rows: [{ id: 'legacy', evidenceRef: 'manual ticket #2026' }] },
  ])('denies missing/stale-account/legacy grants %j', async ({ rows }) => {
    const { db } = database(rows);
    await expect(
      assertTerminalOrdersGrantWithin(db as never, scope, now),
    ).rejects.toThrow('liberacao');
  });

  it.each([1, 2, 3])(
    'rechecks grant immediately before network attempt %d after a concurrent revocation',
    async (attempt) => {
      const { db, findMany } = database([
        { id: 'grant-a', evidenceRef: JSON.stringify(evidence) },
      ]);
      await assertTerminalOrdersGrantWithin(db as never, scope, now); // Reservation was allowed.
      findMany.mockResolvedValue([]); // Administrator revoked while the credential/request was prepared.
      const updateMany = jest.fn().mockResolvedValue({ count: 0 });
      const createOrder = jest.fn();
      const config: Record<string, string> = {
        TERMINAL_ORDERS: 'true',
        TERMINAL_ORDERS_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
      };
      const core = new CardTerminalOrdersService({
        prisma: { ...db, paymentCharge: { updateMany } },
        getConfig: (key: string) => config[key],
        logger: { warn: jest.fn() },
        now: () => now,
      } as unknown as CardTerminalOrdersDeps);
      const internal = core as unknown as {
        enviar(
          line: PaymentCharge,
          client: PointOrdersProvider,
          request: CreatePointOrder,
          attempt: number,
        ): Promise<void>;
      };
      await internal.enviar(
        { ...scope, id: 'charge-a' } as PaymentCharge,
        { createOrder } as unknown as PointOrdersProvider,
        {} as CreatePointOrder,
        attempt,
      );
      expect(createOrder).not.toHaveBeenCalled();
      expect(findMany).toHaveBeenCalledTimes(2);
      const updates = updateMany.mock.calls as unknown as Array<
        [{ where: Record<string, unknown>; data: Record<string, unknown> }]
      >;
      expect(updates[0]?.[0].where).toMatchObject({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        id: 'charge-a',
      });
      expect(updates[0]?.[0].data).toMatchObject({
        status: 'EXPIRED',
        settleError: 'TERMINAL_EXPIRED:UNCONFIRMED',
      });
      expect(updates[0]?.[0].data.terminalWatchUntil).toBeInstanceOf(Date);
    },
  );
});
