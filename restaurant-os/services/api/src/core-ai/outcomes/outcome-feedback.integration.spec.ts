import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AiFeedbackVerdict, type Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../../testing/tenant-integration-harness';
import { FeedbackService } from '../feedback/feedback.service';
import { OutcomeService } from './outcome.service';

describe('Outcome + granular feedback concurrent database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantId: string;
  let branchId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }

    const config = configService(databaseUrl);
    prismaA = fixture.createPrisma(config);
    prismaB = fixture.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);

    tenantId = randomUUID();
    branchId = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Outcome feedback concurrency tenant',
        slug: `outcome-feedback-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(() =>
      prismaA.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Outcome feedback concurrency branch',
          slug: `outcome-feedback-${randomUUID()}`,
        },
      }),
    );
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'retries and corrected votes keep one row per actor and statement',
    async () => {
      const decision = await prismaA.aiDecisionLog.create({
        data: {
          tenantId,
          branchId,
          decisionType: 'assistant_chat',
          decisionData: { evidence: [] },
        },
      });
      const a = new FeedbackService(prismaA);
      const b = new FeedbackService(prismaB);
      const cast = (service: FeedbackService) =>
        service.record(
          tenantId,
          branchId,
          decision.id,
          AiFeedbackVerdict.REJECTED,
          undefined,
          'reviewer-a',
          undefined,
          'INCOMPLETE',
        );
      const votes = await Promise.all([cast(a), cast(b)]);
      expect(votes[0].id).toBe(votes[1].id);
      await a.record(
        tenantId,
        branchId,
        decision.id,
        AiFeedbackVerdict.ACCEPTED,
        undefined,
        'reviewer-a',
      );
      const rows = await prismaA.aiFeedback.findMany({
        where: { tenantId, branchId, decisionLogId: decision.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ verdict: 'ACCEPTED', reasonCode: null });
      await b.record(
        tenantId,
        branchId,
        decision.id,
        AiFeedbackVerdict.REJECTED,
        undefined,
        'reviewer-b',
        'claim:1',
        'INCORRECT',
      );
      expect(
        await prismaA.aiFeedback.count({
          where: { tenantId, branchId, decisionLogId: decision.id },
        }),
      ).toBe(2);
      const review = await a.reviewQueue(tenantId, branchId);
      expect(review.groups).toEqual([
        expect.objectContaining({
          reasonCode: 'INCORRECT',
          signals: 1,
          distinctKnownRespondents: 1,
        }),
      ]);
      expect(JSON.stringify(review)).not.toContain('reviewer-b');
      expect(JSON.stringify(review)).not.toContain('claim:1');
      expect((await a.reviewQueue(tenantId, randomUUID())).sampleSize).toBe(0);
      const foreignTenant = randomUUID();
      const foreignReview = await fixture.runInTenant(foreignTenant, () =>
        a.reviewQueue(foreignTenant, branchId),
      );
      expect(foreignReview.sampleSize).toBe(0);
      await expect(
        a.record(
          tenantId,
          randomUUID(),
          decision.id,
          AiFeedbackVerdict.ACCEPTED,
          undefined,
          'reviewer-a',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  ti(
    'preserva outcome, metadados e feedbacks sob writers concorrentes',
    async () => {
      const now = new Date('2026-07-14T18:00:00.000Z');
      const decisions = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          prismaA.aiDecisionLog.create({
            data: {
              tenantId,
              branchId,
              decisionType: 'operational_briefing',
              createdAt: new Date(now.getTime() - (60 + index) * 60_000),
              decisionData: {
                evidence: [],
                grounded: [],
                preserved: `metadata-${index}`,
              },
            },
            select: { id: true },
          }),
        ),
      );
      const outcomesA = scopeOutcomeEnumeration(
        new OutcomeService(prismaA),
        prismaA,
        tenantId,
      );
      const outcomesB = scopeOutcomeEnumeration(
        new OutcomeService(prismaB),
        prismaB,
        tenantId,
      );
      const feedback = new FeedbackService(prismaB);

      const [, resultA, resultB] = await Promise.all([
        Promise.all(
          decisions.map(({ id }, index) =>
            feedback.record(
              tenantId,
              branchId,
              id,
              index % 2 === 0
                ? AiFeedbackVerdict.ACCEPTED
                : AiFeedbackVerdict.REJECTED,
              undefined,
              undefined,
              `statement:${index}`,
            ),
          ),
        ),
        outcomesA.evaluatePending(now, { throwOnFailure: true }),
        outcomesB.evaluatePending(now, { throwOnFailure: true }),
      ]);

      expect(resultA.failed).toBe(0);
      expect(resultB.failed).toBe(0);
      const rows = await prismaA.aiDecisionLog.findMany({
        where: {
          id: { in: decisions.map(({ id }) => id) },
          tenantId,
          branchId,
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, decisionData: true },
      });
      expect(rows).toHaveLength(decisions.length);
      for (let index = 0; index < rows.length; index += 1) {
        const data = rows[index]?.decisionData as {
          preserved?: string;
          outcome?: { observed?: number; resolved?: number };
          statementFeedback?: Record<string, string>;
        };
        expect(data.preserved).toBe(`metadata-${index}`);
        expect(data.outcome).toMatchObject({ observed: 0, resolved: 0 });
        expect(data.statementFeedback?.[`statement:${index}`]).toBe(
          index % 2 === 0
            ? AiFeedbackVerdict.ACCEPTED
            : AiFeedbackVerdict.REJECTED,
        );
      }
    },
  );

  ti('não cria feedback quando decisão pertence a outro tenant', async () => {
    const decision = await prismaA.aiDecisionLog.create({
      data: {
        tenantId,
        branchId,
        decisionType: 'operational_briefing',
        decisionData: { evidence: [], grounded: [] },
      },
      select: { id: true },
    });
    const service = new FeedbackService(prismaB);
    const otherTenantId = randomUUID();

    await expect(
      fixture.runInTenant(otherTenantId, () =>
        service.record(
          otherTenantId,
          branchId,
          decision.id,
          AiFeedbackVerdict.ACCEPTED,
          undefined,
          undefined,
          'statement:forbidden',
        ),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      prismaA.aiFeedback.count({ where: { decisionLogId: decision.id } }),
    ).resolves.toBe(0);
  });
});

type ScopedOutcomeCandidate = {
  id: string;
  tenantId: string;
  branchId: string;
  createdAt: Date;
  decisionData: Prisma.JsonValue | null;
};

/**
 * A suíte valida CAS/merge concorrente de um único tenant. A enumeração real do
 * worker é global e roda em SystemScope; aqui ela ganha predicado explícito para
 * manter todo o caso sob TenantScope sem mascarar os writes reais do serviço.
 */
function scopeOutcomeEnumeration(
  service: OutcomeService,
  prisma: PrismaService,
  tenantId: string,
): OutcomeService {
  const internals = service as unknown as {
    pendingCandidates(newest: Date): Promise<ScopedOutcomeCandidate[]>;
  };
  internals.pendingCandidates = (newest) =>
    prisma.$queryRaw<ScopedOutcomeCandidate[]>`
      SELECT
        "id",
        "tenantId",
        "branchId",
        "createdAt",
        "decisionData"
      FROM "AiDecisionLog"
      WHERE "tenantId" = ${tenantId}
        AND "decisionType" = 'operational_briefing'
        AND "createdAt" <= ${newest}
        AND NOT (COALESCE("decisionData", '{}'::jsonb) ? 'outcome')
      ORDER BY "createdAt" ASC, "id" ASC
      LIMIT 200
    `;
  return service;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
