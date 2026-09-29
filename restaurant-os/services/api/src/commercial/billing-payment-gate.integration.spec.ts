import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { SubscriptionStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BillingService } from './billing.service';
import { CommercialProvisioningService } from './commercial-provisioning.service';
import { EntitlementsService } from './entitlements.service';

/**
 * BILL-SAAS-002 — PAGAR REABRE O PORTAO.
 *
 * Regra de produto ditada pelo dono: suspensao e expiracao nunca destroem a
 * conta nem os dados; pagar devolve acesso de verdade, na hora. Este arquivo
 * prova o lado do DINHEIRO (webhook de pagamento e reconciliacao manual) — a
 * reativacao pelo painel tem prova propria em
 * subscription-reactivation.integration.spec.ts.
 *
 * O desfecho de cada caso e medido pelo MESMO gate que decide capability
 * (EntitlementsService.resolve), nunca pelo rotulo gravado na linha: era
 * exatamente essa diferenca que fazia a conta ficar "ACTIVE" e trancada.
 */

const T0 = new Date('2026-08-01T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60_000;
const PROVIDER = 'manual-sandbox';

describe('Billing settlement gate — pagar devolve acesso', () => {
  let prisma: PrismaService;
  let billing: BillingService;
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
        name: 'Conta que paga',
        slug: `payment-gate-${randomUUID()}`,
      },
    });
    billing = new BillingService(prisma, new AuditLogService(prisma));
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
    'assinatura SUSPENSA que paga volta a ter acesso cobrindo AGORA',
    async () => {
      // O achado: a reativacao filtrava SUSPENDED fora do updateMany, casava
      // zero linhas, e a operacao ainda contava o caso como sucesso.
      const now = addDays(T0, 20);
      const subscription = await seedSubscription({
        status: SubscriptionStatus.SUSPENDED,
        startsAt: addDays(T0, -30),
        periodStart: addDays(T0, -30),
        periodEnd: T0,
        dunningAttempts: 3,
        graceEndsAt: addDays(T0, 7),
      });
      const invoice = await openInvoice({
        subscriptionId: subscription.id,
        amountCents: 9_900,
        periodStart: addDays(T0, -30),
        periodEnd: T0,
        dueAt: T0,
      });
      await expect(
        entitlements.resolve(tenantId, 'pos.core', now),
      ).resolves.toMatchObject({ enabled: false, source: 'NONE' });

      const result = await pay(invoice.externalInvoiceId, 9_900, now);

      expect(result.settlement).toMatchObject({
        statusBefore: SubscriptionStatus.SUSPENDED,
        statusAfter: SubscriptionStatus.ACTIVE,
        reactivated: true,
        accessRestored: true,
        blockedBy: null,
        periodShifted: true,
      });
      const reactivated = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(reactivated).toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        graceEndsAt: null,
        // Reativar sem zerar o dunning tirava a assinatura de collectDueCharges:
        // acesso de volta e nunca mais cobrada.
        dunningAttempts: 0,
        nextChargeAt: null,
      });
      // A janela cobre AGORA — nunca o periodo ja encerrado da fatura.
      expect(reactivated.currentPeriodStart.getTime()).toBeLessThanOrEqual(
        now.getTime(),
      );
      expect(reactivated.currentPeriodEnd).toEqual(addDays(now, 30));
      await expect(
        entitlements.resolve(tenantId, 'pos.core', now),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
      await expect(
        prisma.billingInvoice.findUniqueOrThrow({ where: { id: invoice.id } }),
      ).resolves.toMatchObject({ status: 'PAID' });
    },
  );

  ti('fatura em arrears paga hoje NAO encurta o ciclo vigente', async () => {
    // billing.service:454 copiava periodStart/periodEnd da fatura para a
    // assinatura: quitar a fatura do mes fechado jogava a conta para uma
    // janela vencida e derrubava as capabilities de quem ACABOU de pagar.
    const now = addDays(T0, 5);
    const subscription = await seedSubscription({
      status: SubscriptionStatus.ACTIVE,
      startsAt: addDays(T0, -30),
      periodStart: T0,
      periodEnd: addDays(T0, 30),
    });
    const invoice = await openInvoice({
      subscriptionId: subscription.id,
      amountCents: 9_900,
      periodStart: addDays(T0, -30),
      periodEnd: T0,
      dueAt: addDays(T0, 4),
    });

    const result = await pay(invoice.externalInvoiceId, 9_900, now);

    expect(result.settlement).toMatchObject({
      accessRestored: true,
      periodAdvanced: false,
      periodShifted: false,
    });
    const kept = await prisma.tenantSubscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(kept.currentPeriodStart).toEqual(T0);
    expect(kept.currentPeriodEnd).toEqual(addDays(T0, 30));
    await expect(
      entitlements.resolve(tenantId, 'pos.core', now),
    ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
  });

  ti(
    'pagar o ciclo seguinte adiantado estende o acesso, nao tranca',
    async () => {
      const now = addDays(T0, 5);
      const subscription = await seedSubscription({
        status: SubscriptionStatus.ACTIVE,
        startsAt: T0,
        periodStart: T0,
        periodEnd: addDays(T0, 30),
      });
      const invoice = await openInvoice({
        subscriptionId: subscription.id,
        amountCents: 9_900,
        periodStart: addDays(T0, 30),
        periodEnd: addDays(T0, 60),
        dueAt: addDays(T0, 30),
      });

      await pay(invoice.externalInvoiceId, 9_900, now);

      const extended = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      // Inicio preservado (adotar o inicio futuro da fatura tiraria a
      // assinatura do gate hoje); fim avancado para o ciclo pago.
      expect(extended.currentPeriodStart).toEqual(T0);
      expect(extended.currentPeriodEnd).toEqual(addDays(T0, 60));
      await expect(
        entitlements.resolve(tenantId, 'pos.core', now),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
    },
  );

  ti(
    'quitar UMA fatura nao perdoa a outra vencida; quitar a ultima reabre',
    async () => {
      const now = addDays(T0, 20);
      const subscription = await seedSubscription({
        status: SubscriptionStatus.SUSPENDED,
        startsAt: addDays(T0, -60),
        periodStart: addDays(T0, -30),
        periodEnd: T0,
      });
      const first = await openInvoice({
        subscriptionId: subscription.id,
        amountCents: 9_900,
        periodStart: addDays(T0, -60),
        periodEnd: addDays(T0, -30),
        dueAt: addDays(T0, -30),
      });
      const second = await openInvoice({
        subscriptionId: subscription.id,
        amountCents: 9_900,
        periodStart: addDays(T0, -30),
        periodEnd: T0,
        dueAt: T0,
      });

      const partial = await pay(first.externalInvoiceId, 9_900, now);
      expect(partial.settlement).toMatchObject({
        reactivated: false,
        accessRestored: false,
        blockedBy: 'OPEN_OVERDUE_INVOICE',
      });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.SUSPENDED });
      await expect(
        entitlements.resolve(tenantId, 'pos.core', now),
      ).resolves.toMatchObject({ enabled: false, source: 'NONE' });

      const settled = await pay(second.externalInvoiceId, 9_900, now);
      expect(settled.settlement).toMatchObject({
        reactivated: true,
        accessRestored: true,
        blockedBy: null,
      });
      await expect(
        entitlements.resolve(tenantId, 'pos.core', now),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
    },
  );

  ti(
    'reconciliacao so reporta reativacao quando o acesso voltou de fato',
    async () => {
      const now = addDays(T0, 20);
      const subscription = await seedSubscription({
        status: SubscriptionStatus.SUSPENDED,
        startsAt: addDays(T0, -60),
        periodStart: addDays(T0, -30),
        periodEnd: T0,
      });
      const invoice = await openInvoice({
        subscriptionId: subscription.id,
        amountCents: 9_900,
        periodStart: addDays(T0, -30),
        periodEnd: T0,
        dueAt: T0,
      });
      const pending = await openInvoice({
        subscriptionId: subscription.id,
        amountCents: 4_500,
        periodStart: addDays(T0, -60),
        periodEnd: addDays(T0, -30),
        dueAt: addDays(T0, -30),
      });
      await recordSucceededPayment(invoice.id, 9_900, now);

      // Divida vencida remanescente: o dinheiro entrou e a conta segue
      // trancada. Isso precisa APARECER no relatorio em vez de virar `paid: 1`
      // puro, que era o operador lendo "regularizado" com o cliente parado.
      const blockedReport = await billing.reconcile(tenantId, 'actor-1', now);
      expect(blockedReport).toEqual({
        inspected: 2,
        paid: 1,
        overdue: 1,
        reactivated: 0,
        paidButNotReactivated: 1,
        dunned: 0,
      });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.SUSPENDED });

      // Quitada a ultima fatura, a MESMA reconciliacao devolve o acesso e
      // declara o desfecho.
      await recordSucceededPayment(pending.id, 4_500, now);
      const report = await billing.reconcile(tenantId, 'actor-1', now);
      expect(report).toEqual({
        inspected: 2,
        paid: 1,
        overdue: 0,
        reactivated: 1,
        paidButNotReactivated: 0,
        dunned: 0,
      });
      const reactivated = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(reactivated.status).toBe(SubscriptionStatus.ACTIVE);
      expect(reactivated.currentPeriodEnd.getTime()).toBeGreaterThan(
        now.getTime(),
      );
      await expect(
        entitlements.resolve(tenantId, 'pos.core', now),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
    },
  );

  ti(
    'trial vencido fecha o portao sem destruir nada e pagar devolve a MESMA conta',
    async () => {
      // Trial real (catalogo FOUNDATION_TRIAL usado no provisionamento),
      // envelhecido para depois do vencimento: e o dia 31 da conta nova.
      const catalogStart = await trialCatalogStart();
      const subscription = await prisma.$transaction((tx) =>
        new CommercialProvisioningService().provisionTrialWithin(
          tx,
          tenantId,
          'integration-test',
          catalogStart,
        ),
      );
      const branch = await prisma.branch.create({
        data: {
          tenantId,
          name: 'Filial do cliente',
          slug: `filial-${randomUUID()}`,
        },
      });
      const now = new Date();
      await prisma.tenantSubscription.update({
        where: { tenantId_id: { tenantId, id: subscription.id } },
        data: {
          startsAt: addDays(now, -40),
          currentPeriodStart: addDays(now, -40),
          trialEndsAt: addDays(now, -10),
          currentPeriodEnd: addDays(now, -10),
        },
      });

      // 1. O portao FECHA.
      await expect(
        entitlements.resolve(tenantId, 'users.max', now),
      ).resolves.toMatchObject({ enabled: false, source: 'NONE' });

      // 2. E nada e destruido: conta, filial e a propria assinatura seguem la.
      await expect(
        prisma.tenant.count({ where: { id: tenantId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.branch.count({ where: { id: branch.id } }),
      ).resolves.toBe(1);
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({
        status: SubscriptionStatus.TRIAL,
        cancelledAt: null,
      });

      // 3. Caminho de volta: pagar. Mesma assinatura, mesma conta, mesmos dados.
      const invoice = await openInvoice({
        subscriptionId: subscription.id,
        amountCents: 12_900,
        periodStart: addDays(now, -40),
        periodEnd: addDays(now, -10),
        dueAt: addDays(now, -10),
      });
      const paid = await pay(invoice.externalInvoiceId, 12_900, now);
      expect(paid.settlement).toMatchObject({
        subscriptionId: subscription.id,
        statusBefore: SubscriptionStatus.TRIAL,
        statusAfter: SubscriptionStatus.ACTIVE,
        reactivated: true,
        accessRestored: true,
      });
      await expect(
        entitlements.resolve(tenantId, 'users.max', now),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });
      await expect(
        prisma.tenantSubscription.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.branch.count({ where: { id: branch.id } }),
      ).resolves.toBe(1);
    },
  );

  // ── Fixtures ─────────────────────────────────────────────────────────────

  async function seedPlan(priceCents: number) {
    const code = `PLAN_${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
    const plan = await prisma.plan.create({
      data: {
        code,
        name: `Plano gate ${code}`,
        versions: {
          create: {
            version: 1,
            currency: 'BRL',
            monthlyPriceCents: priceCents,
            effectiveAt: addDays(T0, -365),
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
    periodStart: Date;
    periodEnd: Date;
    trialEndsAt?: Date | null;
    graceEndsAt?: Date | null;
    dunningAttempts?: number;
  }) {
    const plan = await seedPlan(9_900);
    return prisma.tenantSubscription.create({
      data: {
        tenantId,
        planVersionId: plan.planVersionId,
        status: input.status,
        startsAt: input.startsAt,
        trialEndsAt: input.trialEndsAt ?? null,
        graceEndsAt: input.graceEndsAt ?? null,
        dunningAttempts: input.dunningAttempts ?? 0,
        currentPeriodStart: input.periodStart,
        currentPeriodEnd: input.periodEnd,
      },
    });
  }

  function openInvoice(input: {
    subscriptionId: string;
    amountCents: number;
    periodStart: Date;
    periodEnd: Date;
    dueAt: Date;
  }) {
    return prisma.billingInvoice.create({
      data: {
        tenantId,
        subscriptionId: input.subscriptionId,
        provider: PROVIDER,
        externalInvoiceId: `invoice-${randomUUID()}`,
        status: 'OPEN',
        amountCents: input.amountCents,
        currency: 'BRL',
        dueAt: input.dueAt,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
      },
    });
  }

  function recordSucceededPayment(
    invoiceId: string,
    amountCents: number,
    occurredAt: Date,
  ) {
    return prisma.billingPayment.create({
      data: {
        tenantId,
        invoiceId,
        provider: PROVIDER,
        externalPaymentId: `payment-${randomUUID()}`,
        status: 'SUCCEEDED',
        amountCents,
        occurredAt,
      },
    });
  }

  async function pay(
    externalInvoiceId: string,
    amountCents: number,
    now: Date,
  ) {
    const invoice = await prisma.billingInvoice.findFirstOrThrow({
      where: { tenantId, externalInvoiceId },
      select: { subscriptionId: true },
    });
    return billing.ingest(
      PROVIDER,
      `event-${randomUUID()}`,
      {
        type: 'payment.succeeded',
        tenantId,
        subscriptionId: invoice.subscriptionId,
        invoiceId: externalInvoiceId,
        paymentId: `payment-${randomUUID()}`,
        amountCents,
        currency: 'BRL',
        occurredAt: now.toISOString(),
      },
      'actor-1',
      now,
    );
  }

  async function trialCatalogStart() {
    const version = await prisma.planVersion.findFirst({
      where: {
        plan: { code: 'FOUNDATION_TRIAL', isActive: true },
        retiredAt: null,
      },
      orderBy: { version: 'desc' },
      select: { effectiveAt: true },
    });
    if (!version) throw new Error('FOUNDATION_TRIAL catalog seed is required');
    return new Date(version.effectiveAt.getTime() + 1_000);
  }
});

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * DAY_MS);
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
