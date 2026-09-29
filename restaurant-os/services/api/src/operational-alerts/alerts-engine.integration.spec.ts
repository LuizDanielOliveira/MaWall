import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  AlertSeverity,
  AlertStatus,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationReconciliationStatus,
  ReservationStatus,
  TableStatus,
  WaitlistStatus,
  type Prisma,
} from '@prisma/client';
import {
  AuditLogService,
  type CreateAuditLogInput,
} from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { ifoodCredentialFingerprint } from '../integrations/ifood-production-policy';
import type { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { OperationalAlertsService } from './operational-alerts.service';
import {
  AlertsEngineScanError,
  AlertsEngineService,
} from './alerts-engine.service';

const scheduledAt = new Date('2026-07-14T02:00:00.000Z');
const staleAt = new Date(scheduledAt.getTime() - 7 * 60 * 60_000);
/** A chave do grant do iFood e a credencial selada, como o console as ve. */
const IFOOD_GRANT_KEY = Buffer.alloc(32, 7).toString('base64');
const IFOOD_CREDENTIAL = {
  clientId: 'app-aprovado',
  clientSecret: 'segredo-do-app',
};

type ReservationSettings = {
  reservationArrivalToleranceMinutes: number;
  reservationNoShowAfterMinutes: number;
};

type TestSettingsService = {
  ensureBranchSettings: jest.Mock;
};

type TestBranchScanClaim = {
  tenantId: string;
  branchId: string;
  scheduledAt: Date;
  ownerToken: string;
  fence: bigint;
  leaseName: string;
  lockIdentity: string;
};

type AlertsEngineInternals = {
  claimBranchScan(
    tenantId: string,
    branchId: string,
    scheduledAt: Date,
  ): Promise<TestBranchScanClaim | null>;
  abandonBranchScan(claim: TestBranchScanClaim): Promise<void>;
  checkReservations(
    ctx: { tenantId: string; branchId: string },
    settings: ReservationSettings,
    now: Date,
    claim: TestBranchScanClaim,
  ): Promise<void>;
  checkWaitlist(
    ctx: { tenantId: string; branchId: string },
    settings: unknown,
    now: Date,
    claim: TestBranchScanClaim,
  ): Promise<void>;
};

describe('AlertsEngine transactional database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let auditA: AuditLogService;
  let auditB: AuditLogService;
  let tenantId: string;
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
    auditA = new AuditLogService(prismaA);
    auditB = new AuditLogService(prismaB);

    tenantId = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Alerts transaction tenant',
        slug: `alerts-transaction-${randomUUID()}`,
      },
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'rolls reservation and inserted audit back, then commits one retry',
    async () => {
      const branchId = await createBranch();
      const reservation = await prismaA.reservation.create({
        data: {
          tenantId,
          branchId,
          name: 'Reservation rollback proof',
          partySize: 2,
          status: ReservationStatus.CONFIRMED,
          startsAt: staleAt,
        },
      });
      const failingEngine = buildEngine(
        prismaA,
        auditThatThrowsAfterInsert(auditA, 'reservation.auto_no_show'),
        branchId,
      );
      const failingClaim = await claimOrThrow(
        failingEngine,
        branchId,
        scheduledAt,
      );

      await expect(
        internals(failingEngine).checkReservations(
          { tenantId, branchId },
          reservationSettings(),
          scheduledAt,
          failingClaim,
        ),
      ).rejects.toThrow('SIMULATED_AUDIT_FAILURE_AFTER_INSERT');
      await expect(
        prismaA.reservation.findUniqueOrThrow({
          where: { id: reservation.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: ReservationStatus.CONFIRMED });
      await expect(
        auditCount('reservation.auto_no_show', reservation.id),
      ).resolves.toBe(0);

      await internals(failingEngine).abandonBranchScan(failingClaim);
      const retryEngine = buildEngine(prismaB, auditB, branchId);
      const retryClaim = await claimOrThrow(retryEngine, branchId, scheduledAt);
      await internals(retryEngine).checkReservations(
        { tenantId, branchId },
        reservationSettings(),
        scheduledAt,
        retryClaim,
      );
      await internals(retryEngine).checkReservations(
        { tenantId, branchId },
        reservationSettings(),
        scheduledAt,
        retryClaim,
      );

      await expect(
        prismaA.reservation.findUniqueOrThrow({
          where: { id: reservation.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: ReservationStatus.NO_SHOW });
      await expect(
        auditCount('reservation.auto_no_show', reservation.id),
      ).resolves.toBe(1);
    },
  );

  ti(
    'rolls waitlist status and inserted audit back, then commits one retry',
    async () => {
      const branchId = await createBranch();
      const entry = await prismaA.waitlistEntry.create({
        data: {
          tenantId,
          branchId,
          name: 'Waitlist rollback proof',
          partySize: 3,
          status: WaitlistStatus.WAITING,
          quotedWaitMinutes: 30,
          createdAt: staleAt,
        },
      });
      const failingEngine = buildEngine(
        prismaA,
        auditThatThrowsAfterInsert(auditA, 'waitlist.auto_expired'),
        branchId,
      );
      const failingClaim = await claimOrThrow(
        failingEngine,
        branchId,
        scheduledAt,
      );

      await expect(
        internals(failingEngine).checkWaitlist(
          { tenantId, branchId },
          {},
          scheduledAt,
          failingClaim,
        ),
      ).rejects.toThrow('SIMULATED_AUDIT_FAILURE_AFTER_INSERT');
      await expect(
        prismaA.waitlistEntry.findUniqueOrThrow({
          where: { id: entry.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: WaitlistStatus.WAITING });
      await expect(auditCount('waitlist.auto_expired', entry.id)).resolves.toBe(
        0,
      );

      await internals(failingEngine).abandonBranchScan(failingClaim);
      const retryEngine = buildEngine(prismaB, auditB, branchId);
      const retryClaim = await claimOrThrow(retryEngine, branchId, scheduledAt);
      await internals(retryEngine).checkWaitlist(
        { tenantId, branchId },
        {},
        scheduledAt,
        retryClaim,
      );
      await internals(retryEngine).checkWaitlist(
        { tenantId, branchId },
        {},
        scheduledAt,
        retryClaim,
      );

      await expect(
        prismaA.waitlistEntry.findUniqueOrThrow({
          where: { id: entry.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: WaitlistStatus.EXPIRED });
      await expect(auditCount('waitlist.auto_expired', entry.id)).resolves.toBe(
        1,
      );
    },
  );

  ti('fences an old failed slot after a newer replica completes', async () => {
    const branchId = await createBranch();
    const t1 = new Date('2026-07-14T03:00:00.000Z');
    const t2 = new Date('2026-07-14T03:10:00.000Z');
    const reservation = await prismaA.reservation.create({
      data: {
        tenantId,
        branchId,
        name: 'Alert scan fencing proof',
        partySize: 2,
        status: ReservationStatus.CONFIRMED,
        startsAt: new Date(t1.getTime() - 7 * 60 * 60_000),
      },
    });
    const engineA = buildEngine(
      prismaA,
      auditThatThrowsAfterInsert(auditA, 'reservation.auto_no_show'),
      branchId,
    );
    const engineB = buildEngine(prismaB, auditB, branchId);

    await expect(
      engineA.runAllChecks({ throwOnFailure: true, now: t1 }),
    ).rejects.toBeInstanceOf(AlertsEngineScanError);
    await expect(
      prismaA.reservation.findUniqueOrThrow({
        where: { id: reservation.id },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: ReservationStatus.CONFIRMED });

    await expect(
      engineB.runAllChecks({ throwOnFailure: true, now: t2 }),
    ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });

    const sentinel = await prismaA.operationalAlert.create({
      data: {
        tenantId,
        branchId,
        severity: AlertSeverity.WARNING,
        status: AlertStatus.OPEN,
        type: 'LOW_STOCK',
        title: 'Old retry must not touch this alert',
        message: 'Fencing sentinel',
        entity: 'Ingredient',
        entityId: randomUUID(),
      },
    });
    const alertsA = alertsOf(engineA);
    const createSpy = jest.spyOn(alertsA, 'createOrUpdate');
    const resolveSpy = jest.spyOn(alertsA, 'resolveStale');

    await expect(
      engineA.runAllChecks({ throwOnFailure: true, now: t1 }),
    ).resolves.toMatchObject({ checked: 0, failed: 0, superseded: 1 });
    expect(createSpy).not.toHaveBeenCalled();
    expect(resolveSpy).not.toHaveBeenCalled();
    await expect(
      prismaA.operationalAlert.findUniqueOrThrow({
        where: { id: sentinel.id },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: AlertStatus.OPEN });
    await expect(
      prismaA.reservation.findUniqueOrThrow({
        where: { id: reservation.id },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: ReservationStatus.NO_SHOW });
    await expect(
      auditCount('reservation.auto_no_show', reservation.id),
    ).resolves.toBe(1);
  });

  ti(
    'makes the same slot exclusive and fences an overlapping older owner',
    async () => {
      const branchId = await createBranch();
      const t1 = new Date('2026-07-14T04:00:00.000Z');
      const t2 = new Date('2026-07-14T04:10:00.000Z');
      const table = await prismaA.restaurantTable.create({
        data: {
          tenantId,
          branchId,
          code: `FENCE-${randomUUID()}`,
          capacity: 4,
          status: TableStatus.DIRTY,
          updatedAt: new Date(t1.getTime() - 30 * 60_000),
        },
      });
      const firstEntered = deferred<void>();
      const releaseFirst = deferred<void>();
      const firstSettings: TestSettingsService = {
        ensureBranchSettings: jest.fn(async () => {
          firstEntered.resolve();
          await releaseFirst.promise;
          return operationalSettings();
        }),
      };
      const secondSettings: TestSettingsService = {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue(operationalSettings()),
      };
      const engineA = buildEngine(prismaA, auditA, branchId, firstSettings);
      const engineB = buildEngine(prismaB, auditB, branchId, secondSettings);

      const olderActive = engineA.runAllChecks({
        throwOnFailure: true,
        now: t1,
      });
      await firstEntered.promise;

      await expect(
        engineB.runAllChecks({ throwOnFailure: true, now: t1 }),
      ).resolves.toMatchObject({ checked: 0, failed: 0, superseded: 1 });
      expect(secondSettings.ensureBranchSettings).not.toHaveBeenCalled();

      await expect(
        engineB.runAllChecks({ throwOnFailure: true, now: t2 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const winner = await prismaA.operationalAlert.findFirstOrThrow({
        where: {
          tenantId,
          branchId,
          type: 'TABLE_DIRTY_TOO_LONG',
          entity: 'RestaurantTable',
          entityId: table.id,
          status: AlertStatus.OPEN,
        },
        select: { id: true, message: true, updatedAt: true },
      });
      expect(winner.message).toContain('40 min');

      releaseFirst.resolve();
      await expect(olderActive).resolves.toMatchObject({
        checked: 0,
        failed: 0,
        superseded: 1,
      });
      await expect(
        prismaA.operationalAlert.findUniqueOrThrow({
          where: { id: winner.id },
          select: { message: true, updatedAt: true },
        }),
      ).resolves.toEqual({
        message: winner.message,
        updatedAt: winner.updatedAt,
      });
      await expect(
        prismaA.operationalAlert.count({
          where: {
            tenantId,
            branchId,
            type: 'TABLE_DIRTY_TOO_LONG',
            entityId: table.id,
          },
        }),
      ).resolves.toBe(1);
    },
  );

  /*
   * PEDIDO DO IFOOD RETIDO, CONTRA O BANCO REAL: um ciclo do motor abre o
   * alerta, o ciclo seguinte ATUALIZA a mesma linha quando chega outro item, e
   * o ciclo depois do vinculo o fecha sozinho. O ruido ao lado (revisao velha,
   * visto ha uma hora, ja resolvido, pendencia de pedido, outra regra, conexao
   * em configuracao) prova que o motor le exatamente a pendencia certa.
   */
  ti(
    'pedido do iFood retido: abre, atualiza e resolve pelo motor',
    async () => {
      const branchId = await createBranch();
      const t1 = new Date('2026-07-14T05:00:00.000Z');
      const t2 = new Date('2026-07-14T05:10:00.000Z');
      const t3 = new Date('2026-07-14T05:20:00.000Z');
      const connection = await prismaA.integrationConnection.create({
        data: {
          tenantId,
          branchId,
          provider: 'ifood',
          displayName: 'iFood Centro',
          status: IntegrationConnectionStatus.ACTIVE,
          executionRevision: 1,
        },
      });
      const draft = await prismaA.integrationConnection.create({
        data: {
          tenantId,
          branchId,
          provider: 'ifood',
          displayName: 'iFood em configuracao',
          status: IntegrationConnectionStatus.DRAFT,
          executionRevision: 1,
        },
      });
      const issue = (
        key: string,
        name: string,
        overrides: Partial<Prisma.IntegrationReconciliationIssueUncheckedCreateInput> = {},
      ) =>
        prismaA.integrationReconciliationIssue.create({
          data: {
            tenantId,
            branchId,
            connectionId: connection.id,
            executionRevision: 2,
            issueKey: `PRODUCT_MAPPING_MISSING:${key}`,
            issueType: 'MAPPING_MISSING',
            severity: 'WARNING',
            entityType: IntegrationEntityType.PRODUCT,
            externalId: key,
            expected: { productName: name },
            actual: { externalOrderId: `pedido-${key}` },
            lastSeenAt: new Date(t1.getTime() - 2 * 60_000),
            ...overrides,
          },
        });
      // O banco so aceita pendencia na revisao corrente da conexao: a velha
      // nasce na revisao 1, e a conexao sobe para a 2 (reconexao) depois.
      await issue('velho', 'Da revisao anterior', { executionRevision: 1 });
      await prismaA.integrationConnection.update({
        where: { id: connection.id },
        data: { executionRevision: 2 },
      });
      await issue('antigo', 'Visto ha uma hora', {
        lastSeenAt: new Date(t1.getTime() - 60 * 60_000),
      });
      await issue('resolvido', 'Ja vinculado', {
        status: IntegrationReconciliationStatus.RESOLVED,
        resolvedAt: t1,
      });
      await issue('pedido', 'Pendencia de pedido', {
        entityType: IntegrationEntityType.ORDER,
      });
      await issue('preco', 'Outra regra', { issueType: 'PRICE_MISMATCH' });
      await issue('rascunho', 'Da conexao em configuracao', {
        connectionId: draft.id,
        executionRevision: 1,
      });
      const coca = await issue('coca', 'Coca Lata 350');
      const engine = buildEngine(prismaA, auditA, branchId);
      const heldAlerts = () =>
        prismaA.operationalAlert.findMany({
          where: { tenantId, branchId, type: 'CHANNEL_ORDER_HELD' },
        });

      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t1 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const [opened, ...others] = await heldAlerts();
      expect(others).toEqual([]);
      expect(opened).toMatchObject({
        status: AlertStatus.OPEN,
        severity: AlertSeverity.CRITICAL,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        title: 'Pedido do iFood retido: “Coca Lata 350”',
      });
      expect(opened.message).toContain('iFood Centro: “Coca Lata 350” sem');
      expect(opened.metadata).toMatchObject({
        module: 'SYSTEM',
        heldItems: 1,
        items: ['Coca Lata 350'],
        orders: ['pedido-coca'],
      });

      // Outro pedido chega com mais um item sem produto.
      const burger = await issue('burger', 'X-Burger', {
        lastSeenAt: new Date(t2.getTime() - 30_000),
      });
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t2 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const updated = await heldAlerts();
      expect(updated).toHaveLength(1);
      expect(updated[0]).toMatchObject({
        id: opened.id,
        status: AlertStatus.OPEN,
        title: 'Pedido do iFood retido: “X-Burger” e mais 1',
      });
      expect(updated[0].message).toContain(
        'iFood Centro: “X-Burger” e “Coca Lata 350” sem produto daqui.',
      );

      // O vinculo resolve as pendencias dos dois itens.
      await prismaA.integrationReconciliationIssue.updateMany({
        where: { tenantId, branchId, id: { in: [coca.id, burger.id] } },
        data: {
          status: IntegrationReconciliationStatus.RESOLVED,
          resolvedAt: t3,
        },
      });
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t3 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const closed = await heldAlerts();
      expect(closed).toHaveLength(1);
      expect(closed[0]).toMatchObject({
        id: opened.id,
        status: AlertStatus.RESOLVED,
        autoResolved: true,
      });
    },
  );

  ti(
    'grant do iFood: avisa a cinco dias, vira vencido e some ao renovar',
    async () => {
      const branchId = await createBranch();
      // 14/07 02:00 em Brasilia; o grant vence no fim de 16/07 em Brasilia
      // (como o console grava), ou seja, faltam 2 dias inteiros.
      const t1 = new Date('2026-07-14T05:00:00.000Z');
      const t2 = new Date('2026-07-14T06:00:00.000Z');
      const t3 = new Date('2026-07-17T05:00:00.000Z');
      const t4 = new Date('2026-07-17T06:00:00.000Z');
      const vence = new Date('2026-07-16T23:59:00.000-03:00');
      const connection = await prismaA.integrationConnection.create({
        data: {
          tenantId,
          branchId,
          provider: 'ifood',
          displayName: 'iFood Centro',
          status: IntegrationConnectionStatus.ACTIVE,
          executionRevision: 1,
        },
      });
      // Conexao em configuracao com grant ja vencido: nao e viva, nao alerta.
      const draft = await prismaA.integrationConnection.create({
        data: {
          tenantId,
          branchId,
          provider: 'ifood',
          displayName: 'iFood em configuracao',
          status: IntegrationConnectionStatus.DRAFT,
          executionRevision: 1,
        },
      });
      // `grantedAt` explicito: o banco exige `expiresAt > grantedAt`, e o
      // relogio destes casos e o de julho, nao o de agora.
      const grantFor = (connectionId: string, expiresAt: Date) =>
        prismaA.integrationProductionGrant.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            provider: 'ifood',
            grantedAt: new Date(expiresAt.getTime() - 20 * 86_400_000),
            clientId: 'app-1',
            merchantId: 'loja-1',
            adapterVersion: 1,
            executionRevision: 1,
            credentialFingerprint: 'fp-1',
            applicationApprovalEvidence: 'Aprovacao do app registrada',
            merchantAuthorizationEvidence: 'Loja autorizou no Portal',
            reason: 'Piloto de pedidos reais',
            grantedBy: 'super-admin',
            expiresAt,
          },
        });
      const grant = await grantFor(connection.id, vence);
      await grantFor(draft.id, new Date('2026-07-01T02:59:00.000Z'));
      const engine = buildEngine(
        prismaA,
        auditA,
        branchId,
        undefined,
        productionConfig(),
      );
      const grantAlerts = () =>
        prismaA.operationalAlert.findMany({
          where: {
            tenantId,
            branchId,
            type: { in: ['CHANNEL_GRANT_EXPIRING', 'CHANNEL_GRANT_EXPIRED'] },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t1 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const [aviso, ...outros] = await grantAlerts();
      expect(outros).toEqual([]);
      expect(aviso).toMatchObject({
        type: 'CHANNEL_GRANT_EXPIRING',
        status: AlertStatus.OPEN,
        severity: AlertSeverity.WARNING,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        title: 'Autorização do iFood vence em 2 dias',
      });
      expect(aviso.message).toContain('iFood Centro');
      expect(aviso.message).toContain('vence em 16/07/2026 (2 dias)');
      expect(aviso.message).toContain('Renove em Pedidos do iFood');
      expect(aviso.metadata).toMatchObject({
        module: 'SYSTEM',
        grantId: grant.id,
        daysLeft: 2,
      });

      // Uma hora depois, a mesma varredura: a MESMA linha, nao uma segunda.
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t2 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const repetido = await grantAlerts();
      expect(repetido).toHaveLength(1);
      expect(repetido[0]).toMatchObject({
        id: aviso.id,
        status: AlertStatus.OPEN,
      });

      // Venceu: o aviso se resolve sozinho e o vencido nasce, critico.
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t3 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const [avisoFechado, vencido, ...demais] = await grantAlerts();
      expect(demais).toEqual([]);
      expect(avisoFechado).toMatchObject({
        id: aviso.id,
        status: AlertStatus.RESOLVED,
        autoResolved: true,
      });
      expect(vencido).toMatchObject({
        type: 'CHANNEL_GRANT_EXPIRED',
        status: AlertStatus.OPEN,
        severity: AlertSeverity.CRITICAL,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        title: 'Autorização do iFood vencida',
      });
      expect(vencido.message).toContain('venceu em 16/07/2026');
      expect(vencido.metadata).toMatchObject({
        module: 'SYSTEM',
        reason: 'EXPIRED',
        grantId: grant.id,
      });

      // Renovado no console (mesma identidade: a linha e atualizada, como em
      // `IfoodProductionGrantsService.issue`): o vencido some no ciclo seguinte.
      await prismaA.integrationProductionGrant.update({
        where: { id: grant.id, tenantId, branchId },
        data: { expiresAt: new Date(t4.getTime() + 20 * 86_400_000) },
      });
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t4 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const renovado = await grantAlerts();
      expect(renovado).toHaveLength(2);
      expect(renovado[1]).toMatchObject({
        id: vencido.id,
        status: AlertStatus.RESOLVED,
        autoResolved: true,
      });
    },
  );

  /*
   * D3 (26/09/2026): o grant vivo que ja nao descreve a fonte. O agendador
   * o ignora em silencio (`hasGrant` exige revisao, adapter, aplicativo, loja
   * e credencial iguais); o motor passou a ler a identidade com o cofre —
   * uma vez por revisao, nao por varredura — e a abrir o vencido com
   * `reason: 'STALE'`. Reemitir o grant na revisao nova (como `issue` faz:
   * revoga o velho, cria o novo) resolve sozinho no ciclo seguinte.
   */
  ti(
    'grant do iFood com identidade mudada vira vencido (STALE) e some ao reemitir',
    async () => {
      const branchId = await createBranch();
      const t1 = new Date('2026-07-14T05:00:00.000Z');
      const t2 = new Date('2026-07-14T06:00:00.000Z');
      const t3 = new Date('2026-07-14T07:00:00.000Z');
      const t4 = new Date('2026-07-14T08:00:00.000Z');
      const vence = new Date(t1.getTime() + 20 * 86_400_000);
      const secretRef = 'scoped:v1:abcdefghijklmnopqrstuv:credencial-selada';
      const connection = await prismaA.integrationConnection.create({
        data: {
          tenantId,
          branchId,
          provider: 'ifood',
          displayName: 'iFood Centro',
          status: IntegrationConnectionStatus.ACTIVE,
          adapterVersion: 1,
          executionRevision: 1,
          secretRef,
          config: { merchantId: 'loja-1' },
        },
      });
      const grantFor = (executionRevision: number, grantedAt: Date) =>
        prismaA.integrationProductionGrant.create({
          data: {
            tenantId,
            branchId,
            connectionId: connection.id,
            provider: 'ifood',
            grantedAt,
            clientId: IFOOD_CREDENTIAL.clientId,
            merchantId: 'loja-1',
            adapterVersion: 1,
            executionRevision,
            credentialFingerprint: ifoodCredentialFingerprint(
              IFOOD_CREDENTIAL,
              IFOOD_GRANT_KEY,
            ),
            applicationApprovalEvidence: 'Aprovacao do app registrada',
            merchantAuthorizationEvidence: 'Loja autorizou no Portal',
            reason: 'Piloto de pedidos reais',
            grantedBy: 'super-admin',
            expiresAt: vence,
          },
        });
      const grant = await grantFor(1, new Date(t1.getTime() - 86_400_000));
      // O cofre visto pelo motor: devolve a credencial selada da conexao.
      const secrets = {
        resolve: jest.fn(() =>
          Promise.resolve(JSON.stringify(IFOOD_CREDENTIAL)),
        ),
      };
      const engine = buildEngine(
        prismaA,
        auditA,
        branchId,
        undefined,
        productionConfig(),
        secrets,
      );
      const grantAlerts = () =>
        prismaA.operationalAlert.findMany({
          where: {
            tenantId,
            branchId,
            type: { in: ['CHANNEL_GRANT_EXPIRING', 'CHANNEL_GRANT_EXPIRED'] },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

      // Identidade batendo, 20 dias de validade: silencio.
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t1 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      expect(await grantAlerts()).toEqual([]);
      expect(secrets.resolve).toHaveBeenCalledTimes(1);
      expect(secrets.resolve).toHaveBeenCalledWith(secretRef, {
        tenantId,
        branchId,
        provider: 'ifood',
      });

      // A conexao mudou de revisao sem derrubar o status: o grant vivo ja
      // nao a descreve, e o agendador a pularia em silencio.
      await prismaA.integrationConnection.update({
        where: { id: connection.id, tenantId, branchId },
        data: { executionRevision: 2 },
      });
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t2 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const [stale, ...outros] = await grantAlerts();
      expect(outros).toEqual([]);
      expect(stale).toMatchObject({
        type: 'CHANNEL_GRANT_EXPIRED',
        status: AlertStatus.OPEN,
        severity: AlertSeverity.CRITICAL,
        entity: 'IntegrationConnection',
        entityId: connection.id,
        title: 'Autorização do iFood não vale mais',
      });
      expect(stale.message).toContain('iFood Centro');
      expect(stale.message).toContain('não vale mais');
      expect(stale.message).toContain('a revisão da conexão mudou');
      expect(stale.message).toContain('Emita uma nova autorização');
      expect(stale.metadata).toMatchObject({
        module: 'SYSTEM',
        reason: 'STALE',
        changed: ['executionRevision'],
        grantId: grant.id,
        grantExecutionRevision: 1,
        connectionExecutionRevision: 2,
      });
      expect(JSON.stringify(stale)).not.toContain(
        IFOOD_CREDENTIAL.clientSecret,
      );
      expect(JSON.stringify(stale)).not.toContain('credentialFingerprint');

      // Uma hora depois, a mesma varredura: a MESMA linha, nao uma segunda.
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t3 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const repetido = await grantAlerts();
      expect(repetido).toHaveLength(1);
      expect(repetido[0]).toMatchObject({
        id: stale.id,
        status: AlertStatus.OPEN,
      });

      // Reemitido no console para a revisao nova (como `issue` faz com fonte
      // diferente: revoga o velho e cria o novo): some no ciclo seguinte.
      await prismaA.integrationProductionGrant.update({
        where: { id: grant.id, tenantId, branchId },
        data: {
          revokedAt: t3,
          revokedBy: 'super-admin',
          revocationReason: 'Substituido por novo grant explicito.',
        },
      });
      await grantFor(2, t3);
      await expect(
        engine.runAllChecks({ throwOnFailure: true, now: t4 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const resolvido = await grantAlerts();
      expect(resolvido).toHaveLength(1);
      expect(resolvido[0]).toMatchObject({
        id: stale.id,
        status: AlertStatus.RESOLVED,
        autoResolved: true,
      });
      // Quatro varreduras reais, duas revisoes: o cofre foi aberto duas vezes.
      expect(secrets.resolve).toHaveBeenCalledTimes(2);
    },
  );

  function buildEngine(
    prisma: PrismaService,
    audit: Pick<AuditLogService, 'createWithin'>,
    branchId: string,
    settingsOverride?: TestSettingsService,
    // So o caso do grant do iFood passa um: a checagem do vencimento usa o
    // MESMO teste de producao do agendador do polling, e fora dela nao le nada.
    configOverride?: ConfigService,
    // So o caso do grant STALE passa um: sem o cofre, o motor le o calendario
    // do grant e nunca a identidade (os outros casos continuam sem ele).
    secretsOverride?: Pick<SecretResolverService, 'resolve'>,
  ): AlertsEngineService {
    const scopedPrisma = scopeBranchEnumeration(prisma, tenantId, branchId);
    const realtime = { emitToBranch: jest.fn() };
    const settings =
      settingsOverride ??
      ({
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue(operationalSettings()),
      } satisfies TestSettingsService);
    const alerts = new OperationalAlertsService(
      prisma,
      audit as AuditLogService,
      realtime as never,
      settings as never,
    );
    const engine = new AlertsEngineService(
      configOverride ?? ({ get: jest.fn() } as unknown as ConfigService),
      scopedPrisma,
      settings as never,
      alerts,
      audit as AuditLogService,
      // Conta sem pressao de comandos ambiguos: este arquivo julga a FRONTEIRA
      // TRANSACIONAL da varredura (rollback, cerca, exclusividade de slot), e um
      // alerta a mais nascendo no meio mudaria o que cada teste conta.
      // `checkIdempotencyPressure` tem prova propria no spec unitario.
      {
        ambiguousLoad: jest.fn(() =>
          Promise.resolve({ count: 0, limit: 10_000, ratio: 0 }),
        ),
      } as never,
      undefined,
      undefined,
      // 9a posicao e a sala (RealtimeService) desde a V3; o cofre e a 10a.
      undefined,
      secretsOverride as SecretResolverService | undefined,
    );
    Object.defineProperty(engine, '__integrationAlerts', { value: alerts });
    return engine;
  }

  async function createBranch(): Promise<string> {
    const branchId = randomUUID();
    await prismaA.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Alerts transaction branch',
        slug: `alerts-transaction-${randomUUID()}`,
      },
    });
    return branchId;
  }

  function auditCount(action: string, entityId: string) {
    return prismaA.auditLog.count({
      where: { tenantId, action, entityId },
    });
  }

  async function claimOrThrow(
    engine: AlertsEngineService,
    branchId: string,
    now: Date,
  ): Promise<TestBranchScanClaim> {
    const claim = await internals(engine).claimBranchScan(
      tenantId,
      branchId,
      now,
    );
    if (!claim) throw new Error('Expected integration scan claim');
    return claim;
  }
});

function internals(service: AlertsEngineService): AlertsEngineInternals {
  return service as unknown as AlertsEngineInternals;
}

function alertsOf(service: AlertsEngineService): OperationalAlertsService {
  return (
    service as unknown as { __integrationAlerts: OperationalAlertsService }
  ).__integrationAlerts;
}

function reservationSettings(): ReservationSettings {
  return {
    reservationArrivalToleranceMinutes: 15,
    reservationNoShowAfterMinutes: 30,
  };
}

function operationalSettings() {
  return {
    enableOperationalAlerts: true,
    lateOrderThresholdMinutes: 20,
    criticalOrderThresholdMinutes: 35,
    occupiedTableAlertMinutes: 120,
    waitingPaymentAlertMinutes: 15,
    dirtyTableAlertMinutes: 10,
    lowStockAlertEnabled: true,
    ...reservationSettings(),
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function auditThatThrowsAfterInsert(
  audit: AuditLogService,
  actionToFail: string,
): Pick<AuditLogService, 'createWithin'> {
  let pendingFailure = true;
  return {
    createWithin: async (
      tx: Prisma.TransactionClient | PrismaService,
      input: CreateAuditLogInput,
    ) => {
      const inserted = await audit.createWithin(tx, input);
      if (pendingFailure && input.action === actionToFail) {
        pendingFailure = false;
        throw new Error('SIMULATED_AUDIT_FAILURE_AFTER_INSERT');
      }
      return inserted;
    },
  };
}

function scopeBranchEnumeration(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property === 'branch') {
        return {
          findMany: jest.fn().mockResolvedValue([{ id: branchId, tenantId }]),
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== 'function') return value;
      const callable = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]): unknown =>
        Reflect.apply(callable, target, args);
    },
  });
}

/**
 * O motor visto como em producao com o piloto ligado — `NODE_ENV` e a
 * capability `IFOOD_ORDERS_ENABLED` (que so resolve ligada com
 * `INTEGRATION_SYNC_ENABLED=true`), mais a chave com que o grant sela a
 * impressao digital da credencial. Sao os unicos ajustes que a checagem do
 * grant do iFood le, e ela le pelo mesmo caminho do agendador.
 */
function productionConfig(): ConfigService {
  const values: Record<string, string> = {
    NODE_ENV: 'production',
    INTEGRATION_SYNC_ENABLED: 'true',
    IFOOD_ORDERS_ENABLED: 'true',
    IFOOD_PRODUCTION_GRANT_KEY: IFOOD_GRANT_KEY,
  };
  return {
    get: jest.fn((key: string, fallback?: unknown) => values[key] ?? fallback),
  } as unknown as ConfigService;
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
