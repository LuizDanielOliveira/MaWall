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
import { FixedBillingClock } from './billing-clock';
import { CommercialAdminService } from './commercial-admin.service';
import { EntitlementsService } from './entitlements.service';
import { BillingInvoiceReconcilerMonitor } from './billing-invoice-reconciler.monitor';
import { FakeBillingChargeProvider } from './fake-billing-charge.provider';
import {
  BILLING_CYCLE_DAYS,
  DUNNING_GRACE_DAYS,
  DUNNING_LIMITED_DAY,
  DUNNING_SUSPENSION_DAY,
  DUNNING_SUSPENSION_NOTICE_DAY,
  SubscriptionLifecycleService,
  chargeIdempotencyKey,
  cycleInvoiceExternalId,
  prorationInvoiceExternalId,
} from './subscription-lifecycle.service';

/**
 * BILL-SAAS-001 — prova integrada do lifecycle dirigido por relogio.
 *
 * Todos os cenarios usam FixedBillingClock: o tempo so anda quando o teste
 * manda, entao cada transicao e reproduzivel e as invariantes de dinheiro
 * (uma fatura por periodo, uma cobranca por tentativa) sao verificaveis
 * contando linhas no ledger e execucoes no provider fake.
 */

const T0 = new Date('2026-08-01T12:00:00.000Z');

describe('Subscription lifecycle (clock-driven)', () => {
  let prisma: PrismaService;
  let fake: FakeBillingChargeProvider;
  let clock: FixedBillingClock;
  let service: SubscriptionLifecycleService;
  let entitlements: EntitlementsService;
  let tenantId: string;
  /** Cada aviso que a regua MANDARIA, na ordem em que ela o produziu. */
  let avisos: Array<Record<string, unknown>>;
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
        name: 'Lifecycle tenant',
        slug: `lifecycle-${randomUUID()}`,
      },
    });
    fake = new FakeBillingChargeProvider();
    clock = new FixedBillingClock(T0);
    /*
     * O AVISO AO RESTAURANTE, GRAVADO EM VEZ DE ENVIADO.
     *
     * O dublê nao esta aqui so para calar o mailer: ele e o INSTRUMENTO que
     * torna a costura observavel. Ate esta frente o template `billing-invoice`
     * existia e ninguem o chamava; com o gravador, "a regua avisou" deixa de
     * ser promessa de comentario e vira asserção — e passa a reprovar se
     * alguem, um dia, remover a chamada de dentro do tick.
     */
    avisos = [];
    service = new SubscriptionLifecycleService(
      prisma,
      new AuditLogService(prisma),
      lifecycleConfig(),
      clock,
      fake,
      fixture.tenantContext,
      {
        // O `tenantId` fica de fora do registro de proposito: ele e constante
        // dentro de um caso e so faria ruido nas comparacoes.
        notifyInvoiceIssued: (input: { invoiceId: string }) => {
          avisos.push({
            momento: 'invoice_issued',
            invoiceId: input.invoiceId,
          });
          return Promise.resolve();
        },
        notifyChargeFailed: (input: { invoiceId: string; attempt: number }) => {
          avisos.push({
            momento: 'charge_failed',
            invoiceId: input.invoiceId,
            attempt: input.attempt,
          });
          return Promise.resolve();
        },
        notifySuspensionScheduled: (input: {
          subscriptionId: string;
          scheduledFor: Date;
        }) => {
          avisos.push({
            momento: 'suspension_scheduled',
            subscriptionId: input.subscriptionId,
            scheduledFor: input.scheduledFor,
          });
          return Promise.resolve();
        },
      } as never,
    );
  });

  /*
   * A LIMPEZA QUE ESTE ARQUIVO NAO TINHA — e a razao de ela so passar a fazer
   * falta agora.
   *
   * Enquanto o `tick` varria sob o contexto do teste, o guard INJETAVA
   * `tenantId` em cada consulta e a varredura enxergava, sem querer, apenas o
   * tenant do caso em execucao. Os tenants dos casos anteriores ficavam no
   * banco descartavel e nao atrapalhavam ninguem — a suite era isolada por
   * ACIDENTE, pelo mesmo defeito que este PR conserta.
   *
   * Com a varredura correta (escopo de sistema, como em producao), ela passa a
   * enxergar TODOS os assinantes do banco, que e exatamente o que se espera
   * dela. Sem esta limpeza, um caso herda as assinaturas dos anteriores e os
   * contadores do relatorio (`chargesFailed`, `cyclesOpened`) somam trabalho
   * que nao e dele — e a falha aparece longe de quem a causou.
   *
   * A ordem respeita as FKs: pagamentos, depois faturas, depois a assinatura.
   * `Restrict` em `BillingInvoice_subscription_scope_fkey` recusa qualquer
   * atalho.
   *
   * O `Tenant` em si NAO e apagado, e a omissao e deliberada: quem confunde a
   * varredura e a ASSINATURA, nao a linha do tenant. Apaga-lo exigiria
   * perseguir toda tabela que o referencia (`BillingEventReceipt` e a primeira
   * a recusar) para limpar dado que nao muda o resultado de teste nenhum, num
   * banco que e destruido ao fim da suite de qualquer forma.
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

  /*
   * O TICK RODA SEM DONO — E TODO O RESTO DESTE ARQUIVO ESCONDIA ISSO.
   *
   * Repare que este caso usa `it`, e nao o `ti` de todos os outros. Nao e
   * estilo: `ti` embrulha o corpo em `runInTenant(tenantId, ...)`, ou seja,
   * entrega ao `tick` um contexto de tenant que EM PRODUCAO ele nunca tem — o
   * `SubscriptionLifecycleMonitor` o dispara de um `setTimeout`, sem
   * requisicao, sem usuario, sem tenant.
   *
   * Com o guard em `enforce`, `withTenantScopedWhere` INJETA `tenantId` a
   * partir do contexto. Sem contexto, a primeira varredura da regua estoura — e
   * o `try/catch` do monitor engole a excecao e a transforma numa unica linha
   * de log `billing_lifecycle_tick_failed`. A regua inteira (abrir ciclo,
   * cobrar, retentar, limitar, agendar, suspender) ficaria parada em silencio,
   * com um timer rodando de hora em hora para provar que estava viva.
   *
   * A suite passava verde porque cada caso montava o mundo que o codigo
   * esperava — o mesmo formato de defeito das travas de dupla cobranca: a prova
   * validava a si mesma.
   *
   * E ele prova as DUAS metades do conserto, nao so a primeira. A varredura
   * roda sob escopo de SISTEMA (a pergunta "quem vence hoje?" nao tem dono),
   * mas cada linha encontrada volta para o escopo do SEU tenant antes de ser
   * trabalhada. Sem essa segunda metade, o tick achava assinaturas de todos os
   * tenants e as processava sob o contexto errado — que e violacao de
   * isolamento, nao conserto.
   */
  it('o relogio roda sem contexto de tenant, do jeito que o timer o chama', async () => {
    const semeado = await tenantFixture.runInTenant(() =>
      seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        periodStart: addDays(T0, -14),
        periodEnd: T0,
      }),
    );
    clock.set(addHours(T0, 1));

    // SEM `runInTenant`: e este o ponto do caso.
    const report = await service.tick();

    expect(report).toMatchObject({
      enabled: true,
      cyclesOpened: 1,
      chargesSucceeded: 1,
      chargesFailed: 0,
    });

    // A conferencia tem dono conhecido, entao volta para o escopo dele.
    const updated = await tenantFixture.runInTenant(() =>
      prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: semeado.subscription.id },
      }),
    );
    expect(updated.status).toBe(SubscriptionStatus.ACTIVE);
  });

  ti(
    'converte trial em ativo cobrando a primeira fatura do ciclo',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        periodStart: addDays(T0, -14),
        periodEnd: T0,
      });
      clock.set(addHours(T0, 1));

      const report = await service.tick();
      expect(report).toMatchObject({
        enabled: true,
        cyclesOpened: 1,
        chargesSucceeded: 1,
        chargesFailed: 0,
        cancelled: 0,
        suspended: 0,
      });

      const updated = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(updated).toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        trialEndsAt: null,
        graceEndsAt: null,
        dunningAttempts: 0,
        nextChargeAt: null,
      });
      expect(updated.currentPeriodStart).toEqual(T0);
      expect(updated.currentPeriodEnd).toEqual(addDays(T0, BILLING_CYCLE_DAYS));

      const invoice = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(invoice).toMatchObject({
        provider: 'fake-charge',
        externalInvoiceId: cycleInvoiceExternalId(subscription.id, T0),
        status: 'PAID',
        amountCents: 9_900,
        currency: 'BRL',
      });
      expect(invoice.payments).toHaveLength(1);
      expect(invoice.payments[0]).toMatchObject({
        status: 'SUCCEEDED',
        amountCents: 9_900,
      });
      expect(fake.charges).toHaveLength(1);
    },
  );

  ti(
    'rodar o relogio duas vezes no mesmo instante nao cobra duas vezes',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        periodStart: addDays(T0, -14),
        periodEnd: T0,
      });
      clock.set(addHours(T0, 1));

      await service.tick();
      const second = await service.tick();

      expect(second).toMatchObject({
        cyclesOpened: 0,
        chargesSucceeded: 0,
        chargesFailed: 0,
      });
      // Nenhuma segunda cobranca sequer chegou ao provider.
      expect(fake.charges).toHaveLength(1);
      expect(fake.calls).toBe(1);
      await expect(
        prisma.billingInvoice.count({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toBe(1);
      await expect(
        prisma.billingPayment.count({
          where: { tenantId, invoice: { subscriptionId: subscription.id } },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'dois ticks concorrentes renovam o ciclo e cobram exatamente uma vez',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 12_900,
        status: SubscriptionStatus.ACTIVE,
        startsAt: addDays(T0, -30),
        periodStart: addDays(T0, -30),
        periodEnd: T0,
      });
      clock.set(addHours(T0, 1));

      const [first, second] = await Promise.all([
        service.tick(),
        service.tick(),
      ]);

      expect(first.cyclesOpened + second.cyclesOpened).toBe(1);
      // O provider pode ter recebido replays, mas EXECUTOU uma unica cobranca.
      expect(fake.charges).toHaveLength(1);
      const invoices = await prisma.billingInvoice.findMany({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(invoices).toHaveLength(1);
      expect(invoices[0]).toMatchObject({
        status: 'PAID',
        amountCents: 12_900,
      });
      expect(invoices[0].payments).toHaveLength(1);
      const updated = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(updated).toMatchObject({ status: SubscriptionStatus.ACTIVE });
      expect(updated.currentPeriodStart).toEqual(T0);
      expect(updated.currentPeriodEnd).toEqual(addDays(T0, BILLING_CYCLE_DAYS));
    },
  );

  ti(
    'falha de cobranca abre dunning, degrada entitlements e reativa apos pagar',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        periodStart: addDays(T0, -14),
        periodEnd: T0,
      });
      fake.failNextFor(subscription.id, 'card_declined');
      const tickNow = addHours(T0, 1);
      clock.set(tickNow);

      const report = await service.tick();
      expect(report).toMatchObject({ cyclesOpened: 1, chargesFailed: 1 });

      const pastDue = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(pastDue).toMatchObject({
        status: SubscriptionStatus.PAST_DUE,
        dunningAttempts: 1,
      });
      // Ate 25/08/2026 este numero era 7 e coincidia com a suspensao. A regua
      // aprovada separou os dois: D+7 virou alerta (nao muda estado) e a
      // carencia passou a acompanhar a SUSPENSAO. Lido daqui, e nao copiado,
      // porque foi exatamente a copia que deixou este caso para tras.
      expect(pastDue.graceEndsAt).toEqual(addDays(tickNow, DUNNING_GRACE_DAYS));
      expect(pastDue.nextChargeAt).toEqual(addDays(tickNow, 1));

      // Inadimplente degrada: capability marcada com dunningRestricted desliga,
      // as demais continuam durante a carencia.
      const restricted = await entitlements.resolve(
        tenantId,
        'reports.advanced',
        clock.now(),
      );
      expect(restricted).toMatchObject({ enabled: false, degraded: true });
      const core = await entitlements.resolve(
        tenantId,
        'pos.core',
        clock.now(),
      );
      expect(core).toMatchObject({ enabled: true, source: 'PLAN' });

      // Mesmo instante, segundo tick: degrau ainda no futuro, nada e cobrado.
      await service.tick();
      expect(fake.charges).toHaveLength(1);

      // Degrau D+1 vence e a recobranca aprova: reativa e limpa o dunning.
      clock.set(addHours(addDays(tickNow, 1), 1));
      const retryReport = await service.tick();
      expect(retryReport).toMatchObject({ chargesSucceeded: 1 });
      const reactivated = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(reactivated).toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        graceEndsAt: null,
        dunningAttempts: 0,
        nextChargeAt: null,
      });
      await expect(
        prisma.billingInvoice.findFirstOrThrow({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toMatchObject({ status: 'PAID' });
      const restored = await entitlements.resolve(
        tenantId,
        'reports.advanced',
        clock.now(),
      );
      expect(restored).toMatchObject({ enabled: true, source: 'PLAN' });
      expect(restored.degraded).toBeUndefined();
    },
  );

  ti(
    'esgota os degraus, suspende no fim da carencia e preserva os dados',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        periodStart: addDays(T0, -14),
        periodEnd: T0,
      });
      fake.failAlwaysWith('card_declined');
      const conversionNow = addHours(T0, 1);

      clock.set(conversionNow);
      await service.tick(); // tentativa 1 (abertura do ciclo)
      clock.set(addHours(addDays(conversionNow, 1), 1));
      await service.tick(); // degrau D+1 -> tentativa 2
      clock.set(addHours(addDays(conversionNow, 3), 1));
      await service.tick(); // degrau D+3 -> tentativa 3
      clock.set(addHours(addDays(conversionNow, 5), 1));
      await service.tick(); // degrau D+5 -> tentativa 4 (esgota)

      const exhausted = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(exhausted).toMatchObject({
        status: SubscriptionStatus.PAST_DUE,
        dunningAttempts: 4,
        nextChargeAt: null,
      });
      expect(fake.charges).toHaveLength(4);

      /*
       * DAQUI PARA BAIXO ESTE CASO SO CONHECIA O D+7.
       *
       * Ele foi escrito quando carencia e suspensao eram o mesmo numero: um
       * unico salto para D+7 e a conta caia. A regua aprovada em 25/08/2026
       * separou os dois e enfiou dois degraus no meio — e como esta suite so
       * roda por workflow_dispatch, ninguem viu o caso envelhecer.
       *
       * A resposta nao e trocar 7 por 30 e seguir: o caso se chama "esgota os
       * degraus", entao ele passa a atravessar os degraus que existem. O que
       * ele ganha de verdade e a metade que ninguem estava medindo — que em
       * D+15 e D+25 a operacao continua INTEGRAL. Um bug que fechasse o PDV no
       * D+15 passaria por um salto direto ao D+30 sem deixar rastro.
       */

      // D+15 — LIMITED: bloqueia EXPANSAO administrativa e mais nada. Ninguem
      // esta com fome esperando um cadastro de filial.
      clock.set(addHours(addDays(conversionNow, DUNNING_LIMITED_DAY), 1));
      const limitedReport = await service.tick();
      expect(limitedReport).toMatchObject({ limited: 1, chargesFailed: 0 });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.LIMITED });
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });

      // D+25 — SUSPENSION_SCHEDULED: o restaurante passa a ter data e hora por
      // escrito, e a operacao AINDA e integral. A data prometida sai do mesmo
      // campo que a rede de seguranca usa, entao promessa e execucao nao tem
      // como divergir — e este caso mede isso, nao a existencia da coluna.
      clock.set(
        addHours(addDays(conversionNow, DUNNING_SUSPENSION_NOTICE_DAY), 1),
      );
      const noticeReport = await service.tick();
      expect(noticeReport).toMatchObject({
        suspensionScheduled: 1,
        chargesFailed: 0,
      });
      const notified = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(notified).toMatchObject({
        status: SubscriptionStatus.SUSPENSION_SCHEDULED,
      });
      expect(notified.suspensionScheduledFor).toEqual(notified.graceEndsAt);
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: true, source: 'PLAN' });

      // D+30 — SUSPENDED, na data que foi prometida em D+25.
      clock.set(addHours(addDays(conversionNow, DUNNING_SUSPENSION_DAY), 1));
      const suspensionReport = await service.tick();
      expect(suspensionReport).toMatchObject({
        suspended: 1,
        chargesFailed: 0,
      });
      // A cobranca automatica se esgotou no D+5: nenhum degrau posterior
      // arranca uma tentativa nova, nem mesmo o que suspende.
      expect(fake.charges).toHaveLength(4);

      const suspended = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(suspended).toMatchObject({
        status: SubscriptionStatus.SUSPENDED,
        cancelledAt: null,
      });
      // Suspensao nao apaga nada: fatura continua aberta (divida existe) e o
      // acesso e bloqueado por entitlement, nao por delecao.
      await expect(
        prisma.billingInvoice.count({
          where: { tenantId, subscriptionId: subscription.id, status: 'OPEN' },
        }),
      ).resolves.toBe(1);
      const blocked = await entitlements.resolve(
        tenantId,
        'pos.core',
        clock.now(),
      );
      expect(blocked).toMatchObject({ enabled: false, source: 'NONE' });
    },
  );

  ti(
    'reativacao manual apos suspensao cobra FRESCO no provider, sem replay de recusa',
    async () => {
      // Cenario do achado BILL-SAAS-001: as chaves #a1..#a4 da fatura foram
      // queimadas como FAILED no provider; o super-admin reativa sem quitar a
      // fatura OPEN. A proxima cobranca TEM de chegar ao provider com chave
      // virgem (#a5) — replayar uma recusa antiga suspenderia o tenant em loop
      // eterno mesmo com cartao novo valido.
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        periodStart: addDays(T0, -14),
        periodEnd: T0,
      });
      fake.failAlwaysWith('card_declined');
      const conversionNow = addHours(T0, 1);
      clock.set(conversionNow);
      await service.tick(); // tentativa 1 (abertura do ciclo)
      clock.set(addHours(addDays(conversionNow, 1), 1));
      await service.tick(); // degrau D+1 -> tentativa 2
      clock.set(addHours(addDays(conversionNow, 3), 1));
      await service.tick(); // degrau D+3 -> tentativa 3
      clock.set(addHours(addDays(conversionNow, 5), 1));
      await service.tick(); // degrau D+5 -> tentativa 4 (esgota)
      // Um unico tick no D+30 atravessa PAST_DUE -> LIMITED ->
      // SUSPENSION_SCHEDULED -> SUSPENDED. Nao e atalho de teste: e a
      // propriedade que a regua promete para o tick que ficou parado, e este
      // caso a usa de proposito para montar o cenario em um passo.
      clock.set(addHours(addDays(conversionNow, DUNNING_SUSPENSION_DAY), 1));
      await service.tick(); // carencia expira -> SUSPENDED
      expect(fake.charges).toHaveLength(4);
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.SUSPENDED });

      // Tenant trocou o cartao: cobrancas NOVAS aprovariam. Replays de chave
      // queimada continuam devolvendo a recusa gravada, como num provider real.
      fake.clearDefaultFailure();

      // Super-admin reativa na mao SEM quitar/anular a fatura OPEN.
      // O admin recebe o MESMO relogio fixo do lifecycle: a invariante de
      // reativacao ("status que concede acesso exige periodo vigente") mede o
      // periodo contra o instante do teste, nao contra a data em que o teste
      // roda — senao o caso passaria hoje e reprovaria sozinho depois de T0+30.
      const admin = new CommercialAdminService(
        prisma,
        new AuditLogService(prisma),
        clock,
      );
      // O periodo contratado (T0 -> T0+30) VENCEU antes de a suspensao chegar,
      // porque a carencia nova dura o ciclo inteiro. Com a regua velha a
      // reativacao caia dentro do periodo e nao precisava dizer nada; agora o
      // super-admin tem de informar um periodo vigente, que e exatamente o que
      // a invariante de reativacao exige por escrito. Informar aqui e o
      // cenario ficando honesto, nao a guarda sendo contornada.
      await admin.updateSubscription({
        tenantId,
        actorId: 'super-admin-1',
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: addDays(conversionNow, DUNNING_SUSPENSION_DAY + 30),
      });

      clock.set(
        addHours(addDays(conversionNow, DUNNING_SUSPENSION_DAY + 1), 1),
      );
      const report = await service.tick();
      expect(report).toMatchObject({ chargesSucceeded: 1, chargesFailed: 0 });

      // A quinta tentativa saiu com chave FRESCA por fatura, nao um replay.
      expect(fake.charges).toHaveLength(5);
      const fresh = fake.charges[4];
      expect(fresh.request.idempotencyKey).toBe(
        chargeIdempotencyKey(cycleInvoiceExternalId(subscription.id, T0), 5),
      );
      expect(fresh.outcome.status).toBe('SUCCEEDED');

      const invoice = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(invoice).toMatchObject({ status: 'PAID', amountCents: 9_900 });
      expect(invoice.payments).toHaveLength(1);
      const settled = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(settled).toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        dunningAttempts: 0,
        graceEndsAt: null,
        nextChargeAt: null,
      });

      // E o loop nao volta: novo tick no mesmo estado nao cobra nada.
      const idle = await service.tick();
      expect(idle).toMatchObject({ chargesSucceeded: 0, chargesFailed: 0 });
      expect(fake.charges).toHaveLength(5);
    },
  );

  ti(
    'reset de dunning por sucesso nao rearma chaves queimadas de OUTRA fatura aberta',
    async () => {
      // Variante do achado: recordChargeSuccess zera dunningAttempts da
      // assinatura enquanto OUTRA fatura (ex.: pro-rata antiga) segue OPEN com
      // tentativas ja queimadas no provider. Este teste materializa esse
      // estado final: assinatura ACTIVE com dunningAttempts=0 e fatura OPEN
      // cujas chaves #a1/#a2 ja foram gravadas como recusa. A proxima cobranca
      // deve derivar do contador DA FATURA (#a3, fresca) — nunca do da
      // assinatura (#a1, replay de recusa).
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.ACTIVE,
        startsAt: addDays(T0, -10),
        periodStart: addDays(T0, -10),
        periodEnd: addDays(T0, 20),
      });
      const externalInvoiceId = prorationInvoiceExternalId(
        subscription.id,
        'upgrade-antigo-01',
      );
      fake.failAlwaysWith('card_declined');
      for (const attempt of [1, 2]) {
        await fake.charge({
          tenantId,
          subscriptionId: subscription.id,
          externalInvoiceId,
          amountCents: 5_000,
          currency: 'BRL',
          attempt,
          idempotencyKey: chargeIdempotencyKey(externalInvoiceId, attempt),
        });
      }
      fake.clearDefaultFailure();
      expect(fake.charges).toHaveLength(2);
      await prisma.billingInvoice.create({
        data: {
          tenantId,
          subscriptionId: subscription.id,
          provider: fake.provider,
          externalInvoiceId,
          status: 'OPEN',
          amountCents: 5_000,
          currency: 'BRL',
          chargeAttempts: 2,
          dueAt: addDays(T0, -5),
          periodStart: addDays(T0, -10),
          periodEnd: addDays(T0, 20),
          metadata: { kind: 'proration' },
        },
      });

      clock.set(T0);
      const report = await service.tick();
      expect(report).toMatchObject({ chargesSucceeded: 1, chargesFailed: 0 });

      expect(fake.charges).toHaveLength(3);
      const fresh = fake.charges[2];
      expect(fresh.request.idempotencyKey).toBe(
        chargeIdempotencyKey(externalInvoiceId, 3),
      );
      expect(fresh.outcome.status).toBe('SUCCEEDED');
      await expect(
        prisma.billingInvoice.findFirstOrThrow({
          where: { tenantId, externalInvoiceId },
        }),
      ).resolves.toMatchObject({ status: 'PAID' });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        dunningAttempts: 0,
      });
    },
  );

  ti(
    'cancela no fim do ciclo sem cobrar renovacao e preservando o historico',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.ACTIVE,
        startsAt: addDays(T0, -30),
        periodStart: addDays(T0, -30),
        periodEnd: T0,
      });
      clock.set(addDays(T0, -10));
      await service.requestCancellation({ tenantId, actorId: 'owner-1' });

      // Antes do fim do ciclo: nada muda, o servico continua inteiro.
      const midCycle = await service.tick();
      expect(midCycle).toMatchObject({ cancelled: 0, cyclesOpened: 0 });
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: true });

      clock.set(addHours(T0, 1));
      const report = await service.tick();
      expect(report).toMatchObject({ cancelled: 1, cyclesOpened: 0 });
      expect(fake.charges).toHaveLength(0);

      const cancelled = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
      });
      expect(cancelled).toMatchObject({ status: SubscriptionStatus.CANCELLED });
      expect(cancelled.cancelledAt).toEqual(T0);
      await expect(
        prisma.billingInvoice.count({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toBe(0);
      // Cancelado bloqueia: sem assinatura efetiva, tudo desliga.
      await expect(
        entitlements.resolve(tenantId, 'pos.core', clock.now()),
      ).resolves.toMatchObject({ enabled: false, source: 'NONE' });
      // E nada foi apagado.
      await expect(
        prisma.tenantSubscription.count({ where: { tenantId } }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'revogar o cancelamento antes do fim do ciclo mantem a renovacao',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.ACTIVE,
        startsAt: addDays(T0, -30),
        periodStart: addDays(T0, -30),
        periodEnd: T0,
      });
      clock.set(addDays(T0, -10));
      await service.requestCancellation({ tenantId, actorId: 'owner-1' });
      await service.revokeCancellation({ tenantId, actorId: 'owner-1' });

      clock.set(addHours(T0, 1));
      const report = await service.tick();
      expect(report).toMatchObject({ cancelled: 0, cyclesOpened: 1 });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.ACTIVE });
      expect(fake.charges).toHaveLength(1);
    },
  );

  ti(
    'upgrade no meio do ciclo cobra pro-rata uma unica vez (idempotente)',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 10_000,
        status: SubscriptionStatus.ACTIVE,
        startsAt: T0,
        periodStart: T0,
        periodEnd: addDays(T0, 30),
      });
      const premium = await seedPlan(20_000);
      clock.set(addDays(T0, 15));

      const result = await service.changePlan({
        tenantId,
        actorId: 'owner-1',
        planCode: premium.code,
        idempotencyKey: 'upgrade-0001',
      });
      expect(result).toMatchObject({
        replay: false,
        deltaCents: 5_000,
        amountDueCents: 5_000,
      });
      expect(result.subscription?.planVersionId).toBe(premium.planVersionId);

      const invoice = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(invoice).toMatchObject({
        externalInvoiceId: prorationInvoiceExternalId(
          subscription.id,
          'upgrade-0001',
        ),
        status: 'PAID',
        amountCents: 5_000,
      });
      expect(invoice.payments).toHaveLength(1);
      expect(fake.charges).toHaveLength(1);

      // Replay da mesma chave: nenhum invoice ou cobranca a mais.
      const replay = await service.changePlan({
        tenantId,
        actorId: 'owner-1',
        planCode: premium.code,
        idempotencyKey: 'upgrade-0001',
      });
      expect(replay.replay).toBe(true);
      expect(fake.charges).toHaveLength(1);
      await expect(
        prisma.billingInvoice.count({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toBe(1);

      // Mesma chave com outro payload: conflito, nunca aplicacao dupla.
      await expect(
        service.changePlan({
          tenantId,
          actorId: 'owner-1',
          planCode: 'OUTRO_PLANO',
          idempotencyKey: 'upgrade-0001',
        }),
      ).rejects.toMatchObject({
        response: { code: 'COMMERCIAL_IDEMPOTENCY_KEY_REUSED' },
      });
    },
  );

  ti(
    'downgrade gera credito e a proxima renovacao cobra o valor descontado',
    async () => {
      const { tenantId, subscription } = await seedSubscription({
        priceCents: 20_000,
        status: SubscriptionStatus.ACTIVE,
        startsAt: T0,
        periodStart: T0,
        periodEnd: addDays(T0, 30),
      });
      const basic = await seedPlan(10_000);
      clock.set(addDays(T0, 15));

      const result = await service.changePlan({
        tenantId,
        actorId: 'owner-1',
        planCode: basic.code,
        idempotencyKey: 'downgrade-01',
      });
      expect(result).toMatchObject({
        replay: false,
        deltaCents: -5_000,
        amountDueCents: 0,
      });
      expect(result.subscription?.creditCents).toBe(5_000);
      expect(fake.charges).toHaveLength(0);
      await expect(
        prisma.billingInvoice.count({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toBe(0);

      clock.set(addHours(addDays(T0, 30), 1));
      const report = await service.tick();
      expect(report).toMatchObject({ cyclesOpened: 1, chargesSucceeded: 1 });
      const renewal = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
      });
      expect(renewal).toMatchObject({ status: 'PAID', amountCents: 5_000 });
      expect(renewal.metadata).toMatchObject({
        priceCents: 10_000,
        creditAppliedCents: 5_000,
      });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ creditCents: 0 });
      expect(fake.charges).toHaveLength(1);
      expect(fake.charges[0].request.amountCents).toBe(5_000);
    },
  );

  ti(
    'a regua avisa o restaurante nos tres momentos, e uma vez em cada um',
    async () => {
      /*
       * A COSTURA DO E-MAIL, MEDIDA NO CICLO INTEIRO.
       *
       * O template `billing-invoice` existia completo desde MAIL-001 e NENHUMA
       * linha o chamava — o estado real era um restaurante atravessando D+1,
       * D+15, D+25 e chegando SUSPENSO em D+30 sem receber uma mensagem. Este
       * caso percorre a regua de verdade contra Postgres e exige que os tres
       * avisos existam, com a identidade certa e sem repeticao.
       *
       * Ele reprova nas duas direcoes, que e o que o torna util: some um aviso
       * (alguem remove a chamada do tick) e a lista encolhe; nasce um aviso
       * repetido (a chave de deduplicacao deixa de distinguir o momento ou a
       * tentativa) e a lista cresce.
       */
      const { subscription } = await seedSubscription({
        priceCents: 9_900,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        periodStart: addDays(T0, -14),
        periodEnd: T0,
      });
      fake.failAlwaysWith('card_declined');

      const conversionNow = addHours(T0, 1);
      clock.set(conversionNow);
      await service.tick(); // abre o ciclo e falha a tentativa 1
      clock.set(addHours(addDays(conversionNow, 1), 1));
      await service.tick(); // D+1 -> tentativa 2
      clock.set(addHours(addDays(conversionNow, 3), 1));
      await service.tick(); // D+3 -> tentativa 3
      clock.set(addHours(addDays(conversionNow, 5), 1));
      await service.tick(); // D+5 -> tentativa 4 (esgota os degraus)
      clock.set(
        addHours(addDays(conversionNow, DUNNING_SUSPENSION_NOTICE_DAY), 1),
      );
      await service.tick(); // D+25 -> LIMITED e SUSPENSION_SCHEDULED

      const invoice = await prisma.billingInvoice.findFirstOrThrow({
        where: { subscriptionId: subscription.id },
      });
      const graca = await prisma.tenantSubscription.findUniqueOrThrow({
        where: { id: subscription.id },
        select: { graceEndsAt: true },
      });

      // A fatura nasceu -> UM aviso, e so um, mesmo com cinco ticks passando
      // por cima dela.
      expect(avisos.filter((a) => a.momento === 'invoice_issued')).toEqual([
        { momento: 'invoice_issued', invoiceId: invoice.id },
      ]);

      /*
       * Cada RECUSA e um aviso, e a tentativa entra na identidade. Uma chave
       * por fatura calaria D+3 e D+5 — o cliente sabia da primeira recusa e
       * nunca mais ouvia falar da divida ate ser suspenso.
       */
      expect(avisos.filter((a) => a.momento === 'charge_failed')).toEqual([
        { momento: 'charge_failed', invoiceId: invoice.id, attempt: 1 },
        { momento: 'charge_failed', invoiceId: invoice.id, attempt: 2 },
        { momento: 'charge_failed', invoiceId: invoice.id, attempt: 3 },
        { momento: 'charge_failed', invoiceId: invoice.id, attempt: 4 },
      ]);

      /*
       * D+25 avisa UMA vez, e com a data PROMETIDA — a mesma que a rede de
       * seguranca de `graceEndsAt` vai usar em D+30. Promessa e execucao nao
       * podem divergir, e por isso o aviso carrega o valor do banco, e nao um
       * calculo proprio.
       */
      expect(
        avisos.filter((a) => a.momento === 'suspension_scheduled'),
      ).toEqual([
        {
          momento: 'suspension_scheduled',
          subscriptionId: subscription.id,
          scheduledFor: graca.graceEndsAt,
        },
      ]);

      // E o degrau de D+15 NAO avisa: `LIMITED` nao muda nada que o
      // restaurante sinta, e um e-mail por degrau treina o cliente a ignorar
      // justamente o que vem depois.
      expect(avisos).toHaveLength(6);

      // Reentrancia: um tick a mais no MESMO instante nao produz aviso novo.
      await service.tick();
      expect(avisos).toHaveLength(6);
    },
  );

  /*
   * O CAMINHO QUE RODA EM PRODUCAO NAO TEM TENANT NENHUM NO CONTEXTO — e e por
   * isso que estes casos usam `it` puro em vez de `ti`.
   *
   * O QUE ACONTECEU. Todo o resto deste arquivo roda dentro de `runInTenant`,
   * entao havia TenantScope ativo e o guarda do Prisma ate injetava o
   * `tenantId` no `where` sozinho. O webhook da mensalidade e a varredura
   * horaria nao tem nada disso: o webhook chega antes de existir tenant (o
   * provedor manda um id de cobranca, e descobrir de QUEM ela e e justamente a
   * pergunta), e a varredura e um `setTimeout` que ninguem autenticou. Sob
   * `TENANT_GUARD_MODE=enforce` — o unico modo que producao aceita junto de
   * `canary` — os dois morriam na primeira consulta: o webhook devolvia 5xx e o
   * Mercado Pago reentregava por horas, e a varredura morria na primeira fatura
   * e virava uma linha de log.
   *
   * A DIFERENCA EXATA ENTRE O TESTE E A REALIDADE ERA O `runInTenant`. Estas
   * provas existem para que ela nao possa voltar em silencio.
   */
  describe('sem tenant no contexto — o caminho do webhook e da varredura', () => {
    it('converge uma cobranca sem saber, de antemao, de quem ela e', async () => {
      const emVoo = await fixture.runInTenant(tenantId, () =>
        seedCobrancaEmVoo(),
      );

      // Nenhum escopo aberto aqui. E exatamente o que o controller faz.
      await expect(service.convergePendingCharge(emVoo.chargeId)).resolves.toBe(
        'SETTLED',
      );

      await fixture.runInTenant(tenantId, async () => {
        const fatura = await prisma.billingInvoice.findUniqueOrThrow({
          where: { tenantId_id: { tenantId, id: emVoo.invoiceId } },
          include: { payments: true },
        });
        expect(fatura.status).toBe('PAID');
        expect(fatura.payments).toHaveLength(1);
        expect(fatura.payments[0]).toMatchObject({
          status: 'SUCCEEDED',
          amountCents: 19_900,
          externalPaymentId: `fake-pay:${emVoo.chaveIdempotente}`,
        });
      });
    });

    it('aviso sobre cobranca que nao e nossa continua sendo NOT_FOUND, e nao erro', async () => {
      /*
       * A conta do MaWall recebe outras coisas, e o provedor reenvia avisos de
       * cobrancas ja liquidadas. Sem escopo, "nao achei" tem de continuar
       * sendo uma resposta — se virar excecao, o webhook devolve 5xx sobre um
       * aviso perfeitamente correto e o provedor reentrega por horas.
       */
      await expect(
        service.convergePendingCharge(`charge-de-outra-conta-${randomUUID()}`),
      ).resolves.toBe('NOT_FOUND');
    });

    it('a varredura horaria atravessa os tenants e liquida a cobranca perdida', async () => {
      const emVoo = await fixture.runInTenant(tenantId, () =>
        seedCobrancaEmVoo(),
      );
      const monitor = new BillingInvoiceReconcilerMonitor(
        lifecycleConfig(),
        prisma,
        service,
        fixture.tenantContext,
      );

      // `tick()` de novo sem escopo: em producao ele nasce de um `setTimeout`.
      const relatorio = await monitor.tick();

      /*
       * `failures` e o campo que denuncia a quebra de escopo, porque o
       * `try/catch` do `tick` a transformava num numero em vez de num erro.
       * Exigir zero aqui e o que impede a varredura de voltar a fracassar em
       * silencio.
       */
      expect(relatorio.failures).toBe(0);
      expect(relatorio.settled).toBeGreaterThanOrEqual(1);
      await fixture.runInTenant(tenantId, async () => {
        /*
         * `pendingChargeId` continua preenchido de proposito: a liquidacao nao
         * limpa a trava, e nao precisa. Quem torna a marca inerte e o status —
         * tanto a varredura quanto a resolucao do webhook so olham faturas
         * `OPEN`, entao uma fatura `PAID` nunca mais e reemitida nem
         * reconvergida. Quem limpa e a RECUSA (`releasePendingCharge`), porque
         * la a fatura continua aberta e precisa voltar a ser cobravel.
         */
        await expect(
          prisma.billingInvoice.findUniqueOrThrow({
            where: { tenantId_id: { tenantId, id: emVoo.invoiceId } },
            include: { payments: true },
          }),
        ).resolves.toMatchObject({
          status: 'PAID',
          payments: [{ status: 'SUCCEEDED', amountCents: 19_900 }],
        });
      });
    });
  });

  // ── Fixtures ─────────────────────────────────────────────────────────────

  /*
   * Uma cobranca EM VOO — emitida, com prazo, e ainda sem desfecho.
   *
   * O provider fake so sabe aprovar ou recusar na hora, entao o estado
   * "esperando o pagador" e montado direto na linha e o desfecho e plantado no
   * provider pela MESMA chave idempotente que a fatura guarda. E o que
   * `getCharge` vai reencontrar — a consulta continua sendo quem decide "pago",
   * nunca o aviso.
   */
  async function seedCobrancaEmVoo() {
    const { subscription } = await seedSubscription({
      priceCents: 19_900,
      status: SubscriptionStatus.ACTIVE,
      startsAt: addDays(T0, -30),
      periodStart: addDays(T0, -30),
      periodEnd: addDays(T0, 1),
    });
    const externalInvoiceId = `slc-em-voo-${randomUUID()}`;
    const chaveIdempotente = `${externalInvoiceId}:1`;
    const chargeId = `mp-charge-${randomUUID()}`;
    const fatura = await prisma.billingInvoice.create({
      data: {
        tenantId,
        subscriptionId: subscription.id,
        provider: fake.provider,
        externalInvoiceId,
        status: 'OPEN',
        currency: 'BRL',
        amountCents: 19_900,
        chargeAttempts: 1,
        pendingChargeId: chargeId,
        // Ja vencida: e a cauda, que e onde o aviso se perdeu e onde a
        // varredura tem valor.
        pendingChargeExpiresAt: addHours(T0, -1),
        metadata: { pendingChargeKey: chaveIdempotente },
      },
    });
    await fake.charge({
      tenantId,
      subscriptionId: subscription.id,
      externalInvoiceId,
      amountCents: 19_900,
      currency: 'BRL',
      attempt: 1,
      idempotencyKey: chaveIdempotente,
    });
    return { invoiceId: fatura.id, chargeId, chaveIdempotente };
  }

  async function seedPlan(priceCents: number) {
    const code = `PLAN_${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
    const plan = await prisma.plan.create({
      data: {
        code,
        name: `Plano lifecycle ${code}`,
        versions: {
          create: {
            version: 1,
            currency: 'BRL',
            monthlyPriceCents: priceCents,
            effectiveAt: addDays(T0, -90),
            entitlements: {
              create: [
                { capability: 'pos.core', enabled: true },
                {
                  capability: 'reports.advanced',
                  enabled: true,
                  config: { dunningRestricted: true },
                },
              ],
            },
          },
        },
      },
      include: { versions: true },
    });
    return { code, planVersionId: plan.versions[0].id };
  }

  async function seedSubscription(input: {
    priceCents: number;
    status: SubscriptionStatus;
    startsAt: Date;
    trialEndsAt?: Date;
    periodStart: Date;
    periodEnd: Date;
  }) {
    const plan = await seedPlan(input.priceCents);
    const subscription = await prisma.tenantSubscription.create({
      data: {
        tenantId,
        planVersionId: plan.planVersionId,
        status: input.status,
        startsAt: input.startsAt,
        trialEndsAt: input.trialEndsAt ?? null,
        currentPeriodStart: input.periodStart,
        currentPeriodEnd: input.periodEnd,
      },
    });
    return { tenantId, subscription, plan };
  }
});

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60_000);
}

function addHours(value: Date, hours: number) {
  return new Date(value.getTime() + hours * 60 * 60_000);
}

function lifecycleConfig(): ConfigService {
  return {
    get: <T>(key: string, fallback?: T) => {
      if (key === 'BILLING_LIFECYCLE_ENABLED') return 'true' as T;
      return fallback as T;
    },
  } as ConfigService;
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
