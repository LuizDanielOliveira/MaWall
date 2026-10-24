import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { SubscriptionStatus, TenantLifecycleStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantsService } from '../tenants/tenants.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { FixedBillingClock } from './billing-clock';
import { CommercialAdminService } from './commercial-admin.service';
import { EntitlementsService } from './entitlements.service';

/**
 * REATIVACAO PELO PAINEL — prova de que o portao reabre de verdade.
 *
 * Regra de produto ditada pelo dono: a conta do cliente CONTINUA la depois do
 * trial vencer, de suspender ou de cancelar; pagar (ou reativar pelo painel)
 * devolve o acesso na hora. Suspensao e expiracao sao um PORTAO, nunca uma
 * exclusao.
 *
 * O que cada caso fecha:
 *
 * 1. Reativar devolve acesso MEDIDO pela mesma regra que decide capability —
 *    nao um rotulo "Ativo" sobre um periodo vencido, que era o defeito: o
 *    PATCH de status nao tocava no periodo, a UI comemorava e o cliente
 *    continuava trancado.
 * 2. Idempotencia sem chave: com o portao ja aberto a operacao nao escreve.
 * 3. Nunca encurta a janela que o cliente ja tinha.
 * 4. A carencia so e zerada DEPOIS de garantido periodo futuro (era ela que
 *    sustentava o acesso em PAST_DUE).
 * 5. O painel enxerga contas suspensas e canceladas, com o estado explicito —
 *    sumir da listagem e perder o caminho de volta.
 * 6. Cancelar preserva TUDO (conta, usuarios, filiais, faturas, historico de
 *    assinatura), e reativar depois disso emite assinatura nova sem tocar em
 *    um unico dado do cliente.
 *
 * Relogio fixo em todos os casos: as invariantes de vigencia sao medidas
 * contra o instante do teste, nunca contra a data em que o teste roda.
 */

const T0 = new Date('2026-08-15T12:00:00.000Z');

describe('Reativacao de assinatura pelo painel da plataforma', () => {
  let prisma: PrismaService;
  let clock: FixedBillingClock;
  let admin: CommercialAdminService;
  let entitlements: EntitlementsService;
  let tenantId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = fixture.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
    entitlements = new EntitlementsService(prisma);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Conta com portao',
        slug: `reactivation-${randomUUID()}`,
      },
    });
    clock = new FixedBillingClock(T0);
    admin = new CommercialAdminService(
      prisma,
      new AuditLogService(prisma),
      clock,
    );
  });

  /*
   * A LIMPEZA QUE A SUITE IRMA JA FAZ (27/09/2026).
   *
   * O `tick` da regua (`subscription-lifecycle.integration.spec.ts`) varre
   * TODOS os assinantes do banco descartavel, sob escopo de sistema, como em
   * producao. Sem esta limpeza, as assinaturas SUSPENSAS e vencidas que este
   * arquivo cria ficavam no banco partilhado e, quando ele rodava antes da
   * regua (ordem alfabetica, por exemplo), o `tick` delas somava cobrancas nos
   * contadores do relatorio da outra suite (`chargesFailed: 1` a mais,
   * `chargesSucceeded: 2` em vez de 1). A ordem respeita as FKs: pagamentos,
   * depois faturas, depois a assinatura; o `Tenant` fica, pela mesma razao
   * da suite irma.
   */
  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.billingPayment.deleteMany({ where: { tenantId } });
      await prisma.billingInvoice.deleteMany({ where: { tenantId } });
      await prisma.tenantSubscription.deleteMany({ where: { tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'suspensa com periodo vencido: reativar devolve acesso de verdade, nao um rotulo',
    async () => {
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.SUSPENDED,
        startsAt: addDays(T0, -60),
        periodStart: addDays(T0, -60),
        periodEnd: addDays(T0, -10),
      });
      // Precondicao: o portao esta fechado para o cliente.
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: false, source: 'NONE' });

      const result = await admin.reactivateSubscription({
        tenantId,
        actorId: 'super-admin-1',
        reason: 'cliente pagou por fora',
      });

      expect(result).toMatchObject({ reactivated: true, created: false });
      expect(result.subscription.id).toBe(subscription.id);
      expect(result.access).toMatchObject({ effective: true, state: 'ACTIVE' });

      const stored = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(stored.status).toBe(SubscriptionStatus.ACTIVE);
      // A prova que o defeito original nao tinha: o periodo cobre AGORA.
      expect(stored.currentPeriodEnd.getTime()).toBeGreaterThan(T0.getTime());
      expect(stored.currentPeriodStart.getTime()).toBeLessThanOrEqual(
        T0.getTime(),
      );

      // E o efeito que interessa ao cliente: capability de volta e o resumo
      // do painel deixando de mentir que nao ha plano.
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
      const summary = await entitlements.subscriptionSummary(
        tenantId,
        clock.now(),
      );
      expect(summary.subscription).not.toBeNull();
      expect(summary.access).toMatchObject({ effective: true });

      // Auditoria nomeia o desfecho em vez de contar sucesso cego.
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'commercial.subscription.reactivated' },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'reativar duas vezes nao empilha periodo nem escreve de novo',
    async () => {
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.SUSPENDED,
        startsAt: addDays(T0, -60),
        periodStart: addDays(T0, -60),
        periodEnd: addDays(T0, -10),
      });

      const first = await admin.reactivateSubscription({
        tenantId,
        actorId: 'super-admin-1',
      });
      // Segundo clique alguns minutos depois: o relogio andou, o portao nao.
      clock.set(addHours(T0, 1));
      const second = await admin.reactivateSubscription({
        tenantId,
        actorId: 'super-admin-1',
      });

      expect(first.reactivated).toBe(true);
      expect(second).toMatchObject({ reactivated: false, created: false });
      expect(second.subscription.id).toBe(first.subscription.id);
      // Idempotente onde importa: a janela NAO virou 30 + 30 dias.
      expect(second.subscription.currentPeriodEnd).toEqual(
        first.subscription.currentPeriodEnd,
      );
      await expect(
        prisma.tenantSubscription.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'commercial.subscription.reactivated' },
        }),
      ).resolves.toBe(1);
      expect(subscription.id).toBe(first.subscription.id);
    },
  );

  ti('reativar NUNCA encurta a janela que a conta ja tinha', async () => {
    // Suspensa por decisao manual, mas com periodo pago ate +90 dias: a
    // janela padrao de reativacao nao pode cortar 60 dias do cliente.
    const { subscription } = await seedSubscription({
      status: SubscriptionStatus.SUSPENDED,
      startsAt: addDays(T0, -10),
      periodStart: addDays(T0, -10),
      periodEnd: addDays(T0, 90),
    });

    const result = await admin.reactivateSubscription({
      tenantId,
      actorId: 'super-admin-1',
      currentPeriodEnd: addDays(T0, 5),
    });

    expect(result.subscription.currentPeriodEnd).toEqual(addDays(T0, 90));
    await expect(
      prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      }),
    ).resolves.toMatchObject({
      status: SubscriptionStatus.ACTIVE,
      currentPeriodEnd: addDays(T0, 90),
    });
  });

  ti(
    'inadimplente com carencia vencida: limpar a carencia nao pode tirar o acesso',
    async () => {
      // A ordem importa: era graceEndsAt que sustentava o acesso em PAST_DUE.
      // Zerar a carencia sem garantir periodo futuro faria da transacao de
      // "reativar" a transacao que REMOVE o acesso.
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.PAST_DUE,
        startsAt: addDays(T0, -40),
        periodStart: addDays(T0, -40),
        periodEnd: addDays(T0, -10),
        graceEndsAt: addDays(T0, -1),
      });

      const result = await admin.reactivateSubscription({
        tenantId,
        actorId: 'super-admin-1',
      });

      expect(result.access.effective).toBe(true);
      const stored = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(stored.graceEndsAt).toBeNull();
      expect(stored.status).toBe(SubscriptionStatus.ACTIVE);
      expect(stored.currentPeriodEnd.getTime()).toBeGreaterThan(T0.getTime());
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: true });
    },
  );

  ti(
    'trial vencido reabre na MESMA conta, sem recriar nada do cliente',
    async () => {
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -40),
        trialEndsAt: addDays(T0, -10),
        periodStart: addDays(T0, -40),
        periodEnd: addDays(T0, -10),
      });
      const seeded = await seedTenantData();

      const result = await admin.reactivateSubscription({
        tenantId,
        actorId: 'super-admin-1',
      });

      expect(result.subscription.id).toBe(subscription.id);
      expect(result.subscription.status).toBe(SubscriptionStatus.ACTIVE);
      expect(result.subscription.trialEndsAt).toBeNull();
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: true });
      // "trial tem que ter a conta do cliente la": usuario e filial intactos.
      await expect(
        prisma.user.count({ where: { tenantId, id: seeded.userId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.branch.count({ where: { tenantId, id: seeded.branchId } }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'PATCH de status recusa marcar ACTIVE sobre periodo vencido, e a reativacao resolve',
    async () => {
      // Cenario exato do achado: PAST_DUE com carencia vencida. Antes, o PATCH
      // gravava ACTIVE, escrevia auditoria de sucesso, a UI fechava o editor —
      // e o acesso continuava morto.
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.PAST_DUE,
        startsAt: addDays(T0, -40),
        periodStart: addDays(T0, -40),
        periodEnd: addDays(T0, -5),
        graceEndsAt: addDays(T0, -1),
      });

      await expect(
        admin.updateSubscription({
          tenantId,
          actorId: 'super-admin-1',
          status: SubscriptionStatus.ACTIVE,
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Recusou E nao gravou: a assinatura continua como estava.
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.PAST_DUE });

      // Com periodo novo explicito, o mesmo PATCH e aceito...
      const updated = await admin.updateSubscription({
        tenantId,
        actorId: 'super-admin-1',
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: addDays(T0, 30),
      });
      expect(updated.status).toBe(SubscriptionStatus.ACTIVE);
      // ...e a segunda assercao, a que o rotulo sozinho nao prova:
      const summary = await entitlements.subscriptionSummary(
        tenantId,
        clock.now(),
      );
      expect(summary.subscription).not.toBeNull();
      expect(summary.access.effective).toBe(true);
    },
  );

  ti(
    'o resumo do painel mostra suspensa e cancelada com o estado explicito',
    async () => {
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.SUSPENDED,
        startsAt: addDays(T0, -60),
        periodStart: addDays(T0, -60),
        periodEnd: addDays(T0, -10),
      });

      const suspended = await entitlements.subscriptionSummary(
        tenantId,
        clock.now(),
      );
      // Contrato antigo preservado: `subscription` continua sendo a EFETIVA.
      expect(suspended.subscription).toBeNull();
      // E o painel nao perde mais a conta de vista.
      expect(suspended.current).not.toBeNull();
      expect(suspended.current).toMatchObject({
        id: subscription.id,
        status: SubscriptionStatus.SUSPENDED,
      });
      expect(suspended.access).toMatchObject({
        effective: false,
        state: 'SUSPENDED',
        blockedBy: 'status',
        repairable: true,
        hasSubscription: true,
      });
      // Autoridade intocada: exibir nao concede nada.
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: false, source: 'NONE' });

      await admin.updateSubscription({
        tenantId,
        actorId: 'super-admin-1',
        status: SubscriptionStatus.CANCELLED,
      });
      const cancelled = await entitlements.subscriptionSummary(
        tenantId,
        clock.now(),
      );
      expect(cancelled.current).toMatchObject({
        id: subscription.id,
        status: SubscriptionStatus.CANCELLED,
      });
      expect(cancelled.access).toMatchObject({
        effective: false,
        state: 'CANCELLED',
        // Terminal: o caminho de volta e assinatura nova, e a tela precisa
        // poder dizer isso em vez de oferecer um botao que devolve 400.
        repairable: false,
      });
    },
  );

  ti(
    'cancelar preserva conta, usuarios, filiais, faturas e historico',
    async () => {
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.ACTIVE,
        startsAt: addDays(T0, -30),
        periodStart: addDays(T0, -30),
        periodEnd: addDays(T0, 10),
      });
      const seeded = await seedTenantData();
      await prisma.billingInvoice.create({
        data: {
          tenantId,
          subscriptionId: subscription.id,
          provider: 'fake-charge',
          externalInvoiceId: `inv-${randomUUID()}`,
          status: 'OPEN',
          amountCents: 9_900,
          currency: 'BRL',
          dueAt: addDays(T0, -1),
        },
      });

      await admin.updateSubscription({
        tenantId,
        actorId: 'super-admin-1',
        status: SubscriptionStatus.CANCELLED,
      });

      // Cancelar FECHA o portao...
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: false, source: 'NONE' });
      // ...e nao apaga NADA.
      await expect(
        prisma.tenant.count({ where: { id: tenantId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.user.count({ where: { tenantId, id: seeded.userId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.branch.count({ where: { tenantId, id: seeded.branchId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.billingInvoice.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      const stored = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(stored.status).toBe(SubscriptionStatus.CANCELLED);
      expect(stored.cancelledAt).not.toBeNull();
      await expect(
        prisma.tenantSubscription.count({ where: { tenantId } }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'reativar conta cancelada emite assinatura nova e preserva a antiga',
    async () => {
      const { subscription } = await seedSubscription({
        status: SubscriptionStatus.ACTIVE,
        startsAt: addDays(T0, -30),
        periodStart: addDays(T0, -30),
        periodEnd: addDays(T0, 10),
      });
      const seeded = await seedTenantData();
      await admin.updateSubscription({
        tenantId,
        actorId: 'super-admin-1',
        status: SubscriptionStatus.CANCELLED,
      });

      const result = await admin.reactivateSubscription({
        tenantId,
        actorId: 'super-admin-1',
        reason: 'cliente voltou',
      });

      expect(result).toMatchObject({ reactivated: true, created: true });
      expect(result.subscription.id).not.toBe(subscription.id);
      expect(result.access.effective).toBe(true);
      // Historico preservado: a cancelada continua la, do lado da nova.
      const rows = await prisma.tenantSubscription.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        id: subscription.id,
        status: SubscriptionStatus.CANCELLED,
      });
      expect(rows[1].planVersionId).toBe(rows[0].planVersionId);
      // Acesso de volta na hora, com os dados do cliente onde sempre estiveram.
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
      await expect(
        prisma.user.count({ where: { tenantId, id: seeded.userId } }),
      ).resolves.toBe(1);

      // E continua idempotente: o segundo clique nao abre uma terceira.
      const again = await admin.reactivateSubscription({
        tenantId,
        actorId: 'super-admin-1',
      });
      expect(again.reactivated).toBe(false);
      await expect(
        prisma.tenantSubscription.count({ where: { tenantId } }),
      ).resolves.toBe(2);
    },
  );

  ti(
    'conta sem assinatura alguma recusa reativar e diz o que fazer',
    async () => {
      await expect(
        admin.reactivateSubscription({ tenantId, actorId: 'super-admin-1' }),
      ).rejects.toMatchObject({ status: 400 });
      const summary = await entitlements.subscriptionSummary(
        tenantId,
        clock.now(),
      );
      expect(summary.current).toBeNull();
      expect(summary.access).toMatchObject({
        effective: false,
        state: 'NONE',
        hasSubscription: false,
      });
    },
  );

  it('a listagem do painel inclui conta suspensa e cancelada com estado', async () => {
    // Duas contas bloqueadas por caminhos diferentes: nenhuma pode sumir da
    // lista que o super-admin usa para achar quem reativar.
    const suspendedTenant = randomUUID();
    const cancelledTenant = randomUUID();
    for (const [id, name] of [
      [suspendedTenant, 'Suspensa'],
      [cancelledTenant, 'Cancelada'],
    ] as const) {
      await fixture.createTenant(prisma, {
        data: {
          id,
          name,
          slug: `listing-${randomUUID()}`,
          lifecycleStatus:
            id === cancelledTenant
              ? TenantLifecycleStatus.INACTIVE
              : TenantLifecycleStatus.ACTIVE,
          lifecycleChangedAt: id === cancelledTenant ? T0 : null,
        },
      });
    }
    await fixture.runInTenant(suspendedTenant, async () => {
      const plan = await seedPlan();
      await prisma.tenantSubscription.create({
        data: {
          tenantId: suspendedTenant,
          planVersionId: plan.planVersionId,
          status: SubscriptionStatus.SUSPENDED,
          startsAt: addDays(T0, -60),
          currentPeriodStart: addDays(T0, -60),
          currentPeriodEnd: addDays(T0, -10),
        },
      });
    });
    await fixture.runInTenant(cancelledTenant, async () => {
      const plan = await seedPlan();
      await prisma.tenantSubscription.create({
        data: {
          tenantId: cancelledTenant,
          planVersionId: plan.planVersionId,
          status: SubscriptionStatus.CANCELLED,
          startsAt: addDays(T0, -60),
          currentPeriodStart: addDays(T0, -60),
          currentPeriodEnd: addDays(T0, -10),
          cancelledAt: addDays(T0, -10),
        },
      });
    });

    const tenants = new TenantsService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const listed = await fixture.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Listar contas da plataforma na fixture descartavel',
      },
      () => tenants.listAll(),
    );

    const suspended = listed.find((row) => row.id === suspendedTenant);
    const cancelled = listed.find((row) => row.id === cancelledTenant);
    expect(suspended?.subscription).toMatchObject({
      status: SubscriptionStatus.SUSPENDED,
      effective: false,
      state: 'SUSPENDED',
      repairable: true,
    });
    expect(cancelled?.subscription).toMatchObject({
      status: SubscriptionStatus.CANCELLED,
      effective: false,
      state: 'CANCELLED',
      repairable: false,
    });
    expect(suspended).toMatchObject({
      lifecycleStatus: TenantLifecycleStatus.ACTIVE,
      lifecycleChangedAt: null,
      anonymizedAt: null,
      account: {
        state: 'BILLING_BLOCKED',
        canOperate: false,
        decidedBy: 'SUBSCRIPTION',
        terminal: false,
        subscriptionState: 'SUSPENDED',
      },
    });
    expect(cancelled).toMatchObject({
      lifecycleStatus: TenantLifecycleStatus.INACTIVE,
      lifecycleChangedAt: T0,
      anonymizedAt: null,
      account: {
        state: 'INACTIVE',
        canOperate: false,
        decidedBy: 'PLATFORM',
        terminal: false,
        subscriptionState: 'CANCELLED',
      },
    });
  });

  // ── Fixtures ─────────────────────────────────────────────────────────────

  async function seedPlan() {
    const code = `PLAN_${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
    const plan = await prisma.plan.create({
      data: {
        code,
        name: `Plano reativacao ${code}`,
        versions: {
          create: {
            version: 1,
            currency: 'BRL',
            monthlyPriceCents: 9_900,
            effectiveAt: addDays(T0, -180),
            entitlements: {
              create: [{ capability: 'pos.core', enabled: true }],
            },
          },
        },
      },
      include: { versions: true },
    });
    return { code, planVersionId: plan.versions[0].id };
  }

  async function seedSubscription(input: {
    status: SubscriptionStatus;
    startsAt: Date;
    trialEndsAt?: Date;
    periodStart: Date;
    periodEnd: Date;
    graceEndsAt?: Date;
  }) {
    const plan = await seedPlan();
    const subscription = await prisma.tenantSubscription.create({
      data: {
        tenantId,
        planVersionId: plan.planVersionId,
        status: input.status,
        startsAt: input.startsAt,
        trialEndsAt: input.trialEndsAt ?? null,
        currentPeriodStart: input.periodStart,
        currentPeriodEnd: input.periodEnd,
        graceEndsAt: input.graceEndsAt ?? null,
      },
    });
    return { subscription, plan };
  }

  /** Dado real do cliente: e ele que nunca pode ser tocado pelo portao. */
  async function seedTenantData() {
    const branch = await prisma.branch.create({
      data: { tenantId, name: 'Principal', slug: `branch-${randomUUID()}` },
    });
    const user = await prisma.user.create({
      data: {
        tenantId,
        branchId: branch.id,
        name: 'Dono da conta',
        email: `dono-${randomUUID()}@example.test`,
        passwordHash: 'hash-de-fixture',
      },
    });
    return { branchId: branch.id, userId: user.id };
  }
});

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60_000);
}

function addHours(value: Date, hours: number) {
  return new Date(value.getTime() + hours * 60 * 60_000);
}

function configService(databaseUrl: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return databaseUrl as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
