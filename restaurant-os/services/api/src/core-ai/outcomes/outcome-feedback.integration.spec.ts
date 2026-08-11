import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AiFeedbackVerdict } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { FeedbackService } from '../feedback/feedback.service';
import { OutcomeService } from './outcome.service';

describe('Outcome + granular feedback concurrent database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantId: string;
  let branchId: string;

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
    prismaA = new PrismaService(config);
    prismaB = new PrismaService(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);

    tenantId = randomUUID();
    branchId = randomUUID();
    await prismaA.tenant.create({
      data: {
        id: tenantId,
        name: 'Outcome feedback concurrency tenant',
        slug: `outcome-feedback-${randomUUID()}`,
      },
    });
    await prismaA.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Outcome feedback concurrency branch',
        slug: `outcome-feedback-${randomUUID()}`,
      },
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  it('preserva outcome, metadados e feedbacks sob writers concorrentes', async () => {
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
    const outcomesA = new OutcomeService(prismaA);
    const outcomesB = new OutcomeService(prismaB);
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
      where: { id: { in: decisions.map(({ id }) => id) }, tenantId, branchId },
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
  });

  it('não cria feedback quando decisão pertence a outro tenant', async () => {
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

    await expect(
      service.record(
        randomUUID(),
        branchId,
        decision.id,
        AiFeedbackVerdict.ACCEPTED,
        undefined,
        undefined,
        'statement:forbidden',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      prismaA.aiFeedback.count({ where: { decisionLogId: decision.id } }),
    ).resolves.toBe(0);
  });
});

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
