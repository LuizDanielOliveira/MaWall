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
import { BillingService } from './billing.service';
import { FakeBillingChargeProvider } from './fake-billing-charge.provider';
import {
  DUNNING_SUSPENSION_DAY,
  SubscriptionLifecycleService,
  chargeIdempotencyKey,
} from './subscription-lifecycle.service';

/**
 * BILL-SAAS-001 — REPLAY, CONCORRENCIA e FALHA no dinheiro da assinatura,
 * contra Postgres real.
 *
 * O spec de porta (billing-charge-port.adapter-proof.spec.ts) prova o
 * contrato do adapter em memoria. Aqui o que esta em jogo e o LEDGER: o
 * callback do provider chega repetido (retry do parceiro), chega dez vezes ao
 * mesmo tempo (fila do parceiro sem ordem) e chega quebrado. Em toda
 * serializacao possivel do Postgres o desfecho tem de ser o mesmo:
 *
 *   - um unico BillingPayment por callback, nao importa quantas copias;
 *   - callback malformado nao deixa recibo, fatura nem pagamento;
 *   - falha de transporte ao COBRAR nunca marca a fatura como paga, e a
 *     retentativa reusa a MESMA idempotencyKey (nunca cobra duas vezes);
 *   - depois de um desfecho DESCONHECIDO o tick CONSULTA antes de recobrar:
 *     chave vencida no provider reconcilia em vez de cobrar de novo;
 *   - falha que nunca vai dar certo queima a tentativa e acaba SUSPENDENDO a
 *     conta, em vez de deixar a fatura OPEN para sempre.
 *
 * Cada contendor da prova de concorrencia tem o proprio PrismaService (pool
 * proprio): a disputa acontece no banco, nao dentro de um pool serializado
 * pelo cliente.
 */

const T0 = new Date('2026-08-01T12:00:00.000Z');
const PROVIDER = 'manual-sandbox';
const CONTENDERS = 10;
const PRICE_CENTS = 9_900;

describe('BILL-SAAS-001 callbacks de cobranca (replay, corrida e falha)', () => {
  let prisma: PrismaService;
  let billing: BillingService;
  let contenders: Array<{ prisma: PrismaService; billing: BillingService }>;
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
    contenders = [];
    for (let index = 0; index < CONTENDERS; index += 1) {
      const contenderPrisma = fixture.createPrisma(
        configService(connectionString),
      );
      await contenderPrisma.onModuleInit();
      contenders.push({
        prisma: contenderPrisma,
        billing: new BillingService(
          contenderPrisma,
          new AuditLogService(contenderPrisma),
        ),
      });
    }
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Conta com callback repetido',
        slug: `callback-idempotency-${randomUUID()}`,
      },
    });
    billing = new BillingService(prisma, new AuditLogService(prisma));
  });

  /*
   * CADA CASO LIMPA O QUE SEMEOU — e a razao de isso passar a fazer falta e o
   * proprio conserto da regua.
   *
   * Ate 26/08/2026 a varredura do `tick` rodava sob o contexto do teste, e o
   * guard INJETAVA `tenantId` em cada consulta: sem querer, ela enxergava
   * apenas o tenant do caso em execucao. Os tenants dos casos anteriores
   * ficavam no banco descartavel sem atrapalhar ninguem — a suite era isolada
   * por ACIDENTE, pelo mesmo defeito que fazia a regua inteira morrer em
   * producao (o timer dispara sem sessao, e a consulta estourava).
   *
   * Com a varredura correta — escopo de sistema, como em producao — ela passa a
   * enxergar TODOS os assinantes, que e exatamente o que se espera dela. Sem
   * esta limpeza, um caso herda as assinaturas VENCIDAS dos anteriores e o
   * `fake.charges` (que e um gravador global) conta cobranca que nao e dele:
   * `toHaveLength(1)` recebe 2, com `tenantId` diferente na segunda.
   *
   * A ordem respeita as FKs: pagamentos, depois faturas, depois a assinatura.
   * O `Tenant` em si NAO e apagado, pela mesma razao da suite irma: quem
   * confunde a varredura e a ASSINATURA, e persegui-lo exigiria cacar toda
   * tabela que o referencia para limpar dado que nao muda resultado nenhum num
   * banco que e destruido ao fim da bateria.
   */
  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.billingPayment.deleteMany({ where: { tenantId } });
      await prisma.billingInvoice.deleteMany({ where: { tenantId } });
      await prisma.tenantSubscription.deleteMany({ where: { tenantId } });
    });
  });

  afterAll(async () => {
    for (const contender of contenders ?? []) {
      await contender.prisma.onModuleDestroy();
    }
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'REPLAY_IDEMPOTENCY/REAL_DATABASE: o mesmo callback PAID cinco vezes gera um unico lancamento',
    async () => {
      const subscription = await seedSubscription(SubscriptionStatus.ACTIVE);
      const invoice = await openInvoice(subscription.id);
      const eventId = `event-${randomUUID()}`;
      const body = paidCallback(subscription.id, invoice.externalInvoiceId);

      const results = [];
      for (let attempt = 0; attempt < 5; attempt += 1) {
        results.push(
          await billing.ingest(PROVIDER, eventId, body, 'actor-1', T0),
        );
      }

      expect(results[0].duplicate).toBe(false);
      expect(results.slice(1).map((result) => result.duplicate)).toEqual([
        true,
        true,
        true,
        true,
      ]);
      // Um recibo, um pagamento, o valor exato — em centavos inteiros.
      const payments = await prisma.billingPayment.findMany({
        where: { tenantId, invoiceId: invoice.id },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(PRICE_CENTS);
      expect(payments[0].status).toBe('SUCCEEDED');
      await expect(
        prisma.billingEventReceipt.count({ where: { tenantId, eventId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.billingInvoice.findUniqueOrThrow({ where: { id: invoice.id } }),
      ).resolves.toMatchObject({ status: 'PAID' });
    },
  );

  ti(
    'REPLAY_IDEMPOTENCY/REAL_DATABASE: reusar o eventId com outro payload e recusado sem efeito',
    async () => {
      const subscription = await seedSubscription(SubscriptionStatus.ACTIVE);
      const invoice = await openInvoice(subscription.id);
      const eventId = `event-${randomUUID()}`;
      await billing.ingest(
        PROVIDER,
        eventId,
        paidCallback(subscription.id, invoice.externalInvoiceId),
        'actor-1',
        T0,
      );

      await expect(
        billing.ingest(
          PROVIDER,
          eventId,
          paidCallback(subscription.id, invoice.externalInvoiceId, {
            amountCents: 1,
          }),
          'actor-1',
          T0,
        ),
      ).rejects.toMatchObject({
        response: { code: 'BILLING_EVENT_ID_REUSED' },
      });

      const payments = await prisma.billingPayment.findMany({
        where: { tenantId, invoiceId: invoice.id },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(PRICE_CENTS);
    },
  );

  ti(
    'CONCURRENCY/REAL_DATABASE: dez callbacks PAID identicos e concorrentes geram um unico lancamento',
    async () => {
      const subscription = await seedSubscription(SubscriptionStatus.ACTIVE);
      const invoice = await openInvoice(subscription.id);
      const eventId = `event-${randomUUID()}`;
      const body = paidCallback(subscription.id, invoice.externalInvoiceId);

      const results: PromiseSettledResult<{ duplicate: boolean }>[] =
        await Promise.allSettled(
          contenders.map((contender) =>
            contender.billing.ingest(PROVIDER, eventId, body, 'actor-1', T0),
          ),
        );

      // Motivo de cada rejeicao aparece no diff: corrida que quebra tem de
      // dizer POR QUE, nunca so "esperava 10".
      expect(
        results
          .filter(
            (result): result is PromiseRejectedResult =>
              result.status === 'rejected',
          )
          .map((result) => String(result.reason)),
      ).toEqual([]);
      const fulfilled = results.filter(
        (result): result is PromiseFulfilledResult<{ duplicate: boolean }> =>
          result.status === 'fulfilled',
      );
      expect(fulfilled).toHaveLength(CONTENDERS);
      // Exatamente um contendor processou; os outros nove viram replay.
      expect(
        fulfilled.filter((result) => !result.value.duplicate),
      ).toHaveLength(1);

      const payments = await prisma.billingPayment.findMany({
        where: { tenantId, invoiceId: invoice.id },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(PRICE_CENTS);
      await expect(
        prisma.billingEventReceipt.count({ where: { tenantId, eventId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.billingInvoice.findUniqueOrThrow({ where: { id: invoice.id } }),
      ).resolves.toMatchObject({ status: 'PAID' });
    },
    60_000,
  );

  ti(
    'FAULT_INJECTION/REAL_DATABASE: callback malformado e rejeitado sem recibo, fatura ou pagamento',
    async () => {
      const subscription = await seedSubscription(SubscriptionStatus.ACTIVE);
      const invoice = await openInvoice(subscription.id);
      const malformed: unknown[] = [
        // Sem paymentId: pagamento sem identidade externa.
        {
          type: 'payment.succeeded',
          tenantId,
          subscriptionId: subscription.id,
          invoiceId: invoice.externalInvoiceId,
          amountCents: PRICE_CENTS,
        },
        // Valor negativo.
        paidCallback(subscription.id, invoice.externalInvoiceId, {
          amountCents: -1,
        }),
        // Tipo desconhecido.
        paidCallback(subscription.id, invoice.externalInvoiceId, {
          type: 'payment.exploded',
        }),
        // Nem objeto e.
        'payment.succeeded',
      ];

      for (const body of malformed) {
        await expect(
          billing.ingest(
            PROVIDER,
            `event-${randomUUID()}`,
            body,
            'actor-1',
            T0,
          ),
        ).rejects.toMatchObject({ status: 400 });
      }

      await expect(
        prisma.billingEventReceipt.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.billingPayment.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.billingInvoice.findUniqueOrThrow({ where: { id: invoice.id } }),
      ).resolves.toMatchObject({ status: 'OPEN' });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.ACTIVE });

      // Os corpos acima morrem na NORMALIZACAO, antes da transacao: recibo
      // zero e verdade por construcao. O caso que atravessa o caminho todo e
      // um corpo BEM FORMADO que so quebra dentro da transacao (assinatura
      // inexistente) — ali a rejeicao tem de deixar recibo FAILED para
      // conciliacao e, ainda assim, nenhum centavo.
      const deepEventId = `event-${randomUUID()}`;
      await expect(
        billing.ingest(
          PROVIDER,
          deepEventId,
          paidCallback(randomUUID(), invoice.externalInvoiceId),
          'actor-1',
          T0,
        ),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        prisma.billingEventReceipt.findMany({
          where: { tenantId, eventId: deepEventId },
          select: { status: true, errorCode: true },
        }),
      ).resolves.toMatchObject([{ status: 'FAILED' }]);
      await expect(
        prisma.billingPayment.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.billingInvoice.findUniqueOrThrow({ where: { id: invoice.id } }),
      ).resolves.toMatchObject({ status: 'OPEN' });
    },
  );

  ti(
    'FAULT_INJECTION/REAL_DATABASE: timeout ao criar cobranca nao marca a fatura como paga',
    async () => {
      const { service, fake, subscription } = await seedLifecycle();
      fake.failNextChargeWith(subscription.id, 'TIMEOUT');

      const report = await service.tick();

      expect(report).toMatchObject({
        enabled: true,
        cyclesOpened: 1,
        chargesSucceeded: 0,
        chargesFailed: 0,
      });
      // Desfecho DESCONHECIDO: nada de pagamento, nada de degrau de dunning.
      const invoice = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(invoice).toMatchObject({ status: 'OPEN', chargeAttempts: 0 });
      expect(invoice.payments).toHaveLength(0);
      expect(fake.charges).toHaveLength(0);
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ dunningAttempts: 0 });
    },
  );

  ti(
    'REPLAY_IDEMPOTENCY/REAL_DATABASE: resposta perdida depois do efeito nao vira segunda cobranca',
    async () => {
      // Pior caso do dinheiro: o provider EXECUTOU e a resposta se perdeu.
      const { service, fake, subscription } = await seedLifecycle();
      fake.failNextChargeWith(subscription.id, 'TIMEOUT', true);

      await service.tick();
      const pending = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(pending).toMatchObject({ status: 'OPEN', chargeAttempts: 0 });
      expect(pending.payments).toHaveLength(0);
      // No provider o efeito existe: e exatamente por isso que a retentativa
      // precisa cair na MESMA chave.
      expect(fake.charges).toHaveLength(1);
      expect(fake.charges[0].request.idempotencyKey).toBe(
        chargeIdempotencyKey(pending.externalInvoiceId, 1),
      );
      // Segunda perda: a marca de "chave em voo" tambem se perdeu (processo
      // morreu entre a chamada e a gravacao). Sem a marca o proximo tick NAO
      // consulta — recobra a mesma chave, e so a idempotencia do provider
      // separa uma cobranca de duas.
      await prisma.billingInvoice.update({
        where: { id: pending.id },
        data: { metadata: {} },
      });

      const second = await service.tick();

      expect(second).toMatchObject({ chargesSucceeded: 1, chargesFailed: 0 });
      const settled = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(settled.status).toBe('PAID');
      expect(settled.payments).toHaveLength(1);
      expect(settled.payments[0].amountCents).toBe(PRICE_CENTS);
      // UMA execucao no provider para DUAS tentativas do relogio.
      expect(fake.charges).toHaveLength(1);
      expect(fake.calls).toBe(2);
      expect(fake.lookups).toBe(0);
      await expect(
        prisma.billingInvoice.count({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'REPLAY_IDEMPOTENCY/REAL_DATABASE: chave vencida no provider reconcilia por consulta, nao por segunda cobranca',
    async () => {
      // A protecao da chave nao e eterna: provider real expira a janela de
      // idempotencia (Stripe: 24h) e um POST repetido cobra DE NOVO. Depois de
      // um desfecho DESCONHECIDO o unico caminho seguro e CONSULTAR.
      const { service, fake, subscription } = await seedLifecycle();
      fake.failNextChargeWith(subscription.id, 'TIMEOUT', true);

      await service.tick();
      const pending = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
      });
      expect(pending).toMatchObject({ status: 'OPEN', chargeAttempts: 0 });
      expect(fake.charges).toHaveLength(1);
      fake.expireIdempotencyKey(
        chargeIdempotencyKey(pending.externalInvoiceId, 1),
      );

      const second = await service.tick();

      expect(second).toMatchObject({ chargesSucceeded: 1, chargesFailed: 0 });
      // A consulta resolveu o desfecho; cobrar nem foi tentado.
      expect(fake.lookups).toBe(1);
      expect(fake.calls).toBe(1);
      expect(fake.charges).toHaveLength(1);
      const settled = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(settled.status).toBe('PAID');
      expect(settled.payments).toHaveLength(1);
      expect(settled.payments[0].amountCents).toBe(PRICE_CENTS);
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.ACTIVE });
    },
  );

  ti(
    'FAULT_INJECTION/REAL_DATABASE: consulta sem resposta poe a fatura em quarentena, nunca cobra as cegas',
    async () => {
      const { service, fake, subscription } = await seedLifecycle();
      fake.failNextChargeWith(subscription.id, 'TIMEOUT', true);
      await service.tick();
      expect(fake.charges).toHaveLength(1);

      // Segundo tick: a consulta que deveria resolver o desfecho tambem cai.
      fake.failNextLookupWith('UNAVAILABLE');
      const stalled = await service.tick();

      expect(stalled).toMatchObject({ chargesSucceeded: 0, chargesFailed: 0 });
      expect(fake.lookups).toBe(1);
      // Nao cobrou de novo: com desfecho desconhecido, cobrar seria arriscar
      // dinheiro em dobro. E nao queimou tentativa: a conta nao vira
      // inadimplente por falha do provider.
      expect(fake.calls).toBe(1);
      expect(fake.charges).toHaveLength(1);
      await expect(
        prisma.billingInvoice.findFirstOrThrow({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toMatchObject({ status: 'OPEN', chargeAttempts: 0 });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        dunningAttempts: 0,
      });

      // Provider de volta: o mesmo estado persistido resolve sem cobrar.
      const recovered = await service.tick();

      expect(recovered).toMatchObject({ chargesSucceeded: 1 });
      expect(fake.lookups).toBe(2);
      expect(fake.calls).toBe(1);
      const settled = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(settled.status).toBe('PAID');
      expect(settled.payments).toHaveLength(1);
    },
  );

  ti(
    'REPLAY_IDEMPOTENCY: captura com corpo ilegivel reconcilia a chave em voo e nenhum tick seguinte cobra de novo (REAL_DATABASE)',
    async () => {
      // O provider CAPTUROU em #a1 e respondeu fora do contrato. `retryable =
      // false` so diz que retentar nao aprova — nao prova que o dinheiro ficou
      // parado. Queimar a tentativa aqui gravaria chargeAttempts=1 e o degrau
      // de dunning seguinte cunharia #a2 do zero: o dono pagaria a MESMA
      // fatura duas vezes e a primeira captura nunca seria registrada.
      const { service, fake, clock, subscription } = await seedLifecycle();
      fake.failNextChargeWith(subscription.id, 'MALFORMED', true);

      const first = await service.tick();
      // Os degraus D+1 e D+3 que o comportamento antigo abriria: e neles que a
      // segunda cobranca sairia.
      const graceStart = clock.now();
      const later = [];
      for (const day of [1, 3]) {
        clock.set(addDays(graceStart, day));
        later.push(await service.tick());
      }

      const settled = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      // O DINHEIRO primeiro: uma unica execucao no provider, na chave #a1.
      expect(fake.charges.map((entry) => entry.request.idempotencyKey)).toEqual(
        [chargeIdempotencyKey(settled.externalInvoiceId, 1)],
      );
      expect(fake.calls).toBe(1);
      // Quem resolveu o desfecho foi a CONSULTA da chave ambigua.
      expect(fake.lookups).toBe(1);
      expect(first).toMatchObject({
        cyclesOpened: 1,
        chargesSucceeded: 1,
        chargesFailed: 0,
      });
      expect(later).toMatchObject([
        { chargesSucceeded: 0, chargesFailed: 0 },
        { chargesSucceeded: 0, chargesFailed: 0 },
      ]);
      // A captura perdida na resposta esta REGISTRADA no ledger: dinheiro que
      // entrou no provider nao pode existir so no extrato do parceiro.
      expect(settled.status).toBe('PAID');
      expect(settled.payments).toHaveLength(1);
      expect(settled.payments[0].amountCents).toBe(PRICE_CENTS);
      expect(settled.payments[0].externalPaymentId).toBe(
        `fake-pay:${chargeIdempotencyKey(settled.externalInvoiceId, 1)}`,
      );
      // E a conta nunca foi tratada como inadimplente por uma falha que ja
      // tinha sido paga.
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        dunningAttempts: 0,
      });
      await expect(
        prisma.billingPayment.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      await expect(
        prisma.billingInvoice.count({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toBe(1);
    },
    60_000,
  );

  ti(
    'FAULT_INJECTION/REAL_DATABASE: corpo ilegivel com consulta tambem caida poe a fatura em quarentena, nunca queima a tentativa',
    async () => {
      // Falha ambigua + consulta sem resposta: o pior par. Queimar aqui e o
      // que cunha a chave seguinte sobre um dinheiro que pode ter saido — a
      // fatura tem de PARAR, com a marca em voo, ate alguem responder.
      const { service, fake, subscription } = await seedLifecycle();
      fake.failNextChargeWith(subscription.id, 'MALFORMED', true);
      fake.failNextLookupWith('UNAVAILABLE');

      const stalled = await service.tick();

      expect(stalled).toMatchObject({ chargesSucceeded: 0, chargesFailed: 0 });
      expect(fake.charges).toHaveLength(1);
      expect(fake.lookups).toBe(1);
      // Nem pagamento, nem degrau de dunning: a tentativa continua sendo a #a1.
      await expect(
        prisma.billingInvoice.findFirstOrThrow({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toMatchObject({ status: 'OPEN', chargeAttempts: 0 });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({
        status: SubscriptionStatus.ACTIVE,
        dunningAttempts: 0,
      });

      // Provider de volta: o estado persistido resolve pela MESMA chave, sem
      // cobrar de novo.
      const recovered = await service.tick();

      expect(recovered).toMatchObject({ chargesSucceeded: 1 });
      expect(fake.charges).toHaveLength(1);
      expect(fake.calls).toBe(1);
      expect(fake.lookups).toBe(2);
      const settled = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      expect(settled.status).toBe('PAID');
      expect(settled.payments).toHaveLength(1);
      expect(settled.payments[0].amountCents).toBe(PRICE_CENTS);
    },
  );

  ti(
    'CONTRACT/REAL_DATABASE: falha nao retentavel queima a tentativa e acaba suspendendo, nunca sistema de graca',
    async () => {
      // Resposta fora do contrato em TODA tentativa: retentar nunca vai
      // aprovar. Antes de 23/08/2026 o lifecycle ignorava a classe da falha, a
      // fatura ficava OPEN para sempre com chargeAttempts 0 e a conta usava o
      // sistema sem pagar — uma linha de audit por tick, para sempre.
      const { service, fake, clock, subscription } = await seedLifecycle();
      for (let attempt = 0; attempt < 6; attempt += 1) {
        fake.failNextChargeWith(subscription.id, 'MALFORMED');
      }

      const first = await service.tick();
      expect(first).toMatchObject({
        cyclesOpened: 1,
        chargesSucceeded: 0,
        chargesFailed: 1,
      });
      await expect(
        prisma.billingInvoice.findFirstOrThrow({
          where: { tenantId, subscriptionId: subscription.id },
        }),
      ).resolves.toMatchObject({ status: 'OPEN', chargeAttempts: 1 });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({
        status: SubscriptionStatus.PAST_DUE,
        dunningAttempts: 1,
      });

      // Degraus de dunning D+1/D+3/D+5 medidos do relogio injetado.
      const graceStart = clock.now();
      for (const day of [1, 3, 5]) {
        clock.set(addDays(graceStart, day));
        await service.tick();
      }
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({
        status: SubscriptionStatus.PAST_DUE,
        dunningAttempts: 4,
        nextChargeAt: null,
      });

      // Carencia vencida: a conta perde acesso em vez de seguir de graca.
      //
      // Este 7 era o fim da carencia quando o caso foi escrito. A regua
      // aprovada em 25/08/2026 moveu a suspensao para D+30 e deixou D+7 como
      // alerta — e com esta suite rodando so por workflow_dispatch, o caso
      // continuou perguntando pelo numero antigo. O que ele prova nao mudou
      // (a conta acaba suspensa, e nao usando o sistema de graca); mudou so a
      // data em que a regua promete o corte, e ela agora e lida da regua.
      clock.set(addDays(graceStart, DUNNING_SUSPENSION_DAY));
      const last = await service.tick();

      expect(last).toMatchObject({ suspended: 1 });
      await expect(
        prisma.tenantSubscription.findUniqueOrThrow({
          where: { id: subscription.id },
        }),
      ).resolves.toMatchObject({ status: SubscriptionStatus.SUSPENDED });
      const invoice = await prisma.billingInvoice.findFirstOrThrow({
        where: { tenantId, subscriptionId: subscription.id },
        include: { payments: true },
      });
      // A fatura segue devendo e a numeracao de tentativas andou: nenhuma
      // tentativa reusa chave queimada quando o dono regularizar.
      expect(invoice).toMatchObject({ status: 'OPEN', chargeAttempts: 4 });
      expect(invoice.payments).toHaveLength(0);
      // Nenhum centavo saiu: a falha e de transporte, nao recusa do cartao.
      expect(fake.charges).toHaveLength(0);
      expect(fake.calls).toBe(4);
      // Cada uma das 4 tentativas so foi QUEIMADA depois de a consulta provar
      // que o provider nunca viu a chave (UNKNOWN). Corpo ilegivel nao prova
      // ausencia de efeito por si; sem esta consulta, a tentativa seguinte
      // cunharia uma chave nova sobre um dinheiro possivelmente ja capturado.
      expect(fake.lookups).toBe(4);
    },
    60_000,
  );

  // ── Fixtures ─────────────────────────────────────────────────────────────

  async function seedPlan() {
    const code = `PLAN_${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`;
    const plan = await prisma.plan.create({
      data: {
        code,
        name: `Plano callback ${code}`,
        versions: {
          create: {
            version: 1,
            currency: 'BRL',
            monthlyPriceCents: PRICE_CENTS,
            effectiveAt: addDays(T0, -90),
            entitlements: {
              create: [{ capability: 'pos.core', enabled: true }],
            },
          },
        },
      },
      include: { versions: true },
    });
    return plan.versions[0].id;
  }

  async function seedSubscription(status: SubscriptionStatus) {
    const planVersionId = await seedPlan();
    return prisma.tenantSubscription.create({
      data: {
        tenantId,
        planVersionId,
        status,
        startsAt: addDays(T0, -30),
        currentPeriodStart: addDays(T0, -30),
        currentPeriodEnd: addDays(T0, 30),
      },
    });
  }

  function openInvoice(subscriptionId: string) {
    return prisma.billingInvoice.create({
      data: {
        tenantId,
        subscriptionId,
        provider: PROVIDER,
        externalInvoiceId: `invoice-${randomUUID()}`,
        status: 'OPEN',
        amountCents: PRICE_CENTS,
        currency: 'BRL',
        dueAt: T0,
        periodStart: addDays(T0, -30),
        periodEnd: T0,
      },
    });
  }

  function paidCallback(
    subscriptionId: string,
    externalInvoiceId: string,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      type: 'payment.succeeded',
      tenantId,
      subscriptionId,
      invoiceId: externalInvoiceId,
      // Identidade FIXA dentro do caso (o parceiro reenvia o mesmo corpo) e
      // unica entre casos: dois tenants nao podem disputar o mesmo pagamento
      // externo.
      paymentId: `payment-${externalInvoiceId}`,
      amountCents: PRICE_CENTS,
      currency: 'BRL',
      occurredAt: T0.toISOString(),
      ...overrides,
    };
  }

  /** Assinatura em trial vencido: o proximo tick abre o ciclo e cobra. */
  async function seedLifecycle() {
    const planVersionId = await seedPlan();
    const subscription = await prisma.tenantSubscription.create({
      data: {
        tenantId,
        planVersionId,
        status: SubscriptionStatus.TRIAL,
        startsAt: addDays(T0, -14),
        trialEndsAt: T0,
        currentPeriodStart: addDays(T0, -14),
        currentPeriodEnd: T0,
      },
    });
    const fake = new FakeBillingChargeProvider();
    const clock = new FixedBillingClock(new Date(T0.getTime() + 60 * 60_000));
    const service = new SubscriptionLifecycleService(
      prisma,
      new AuditLogService(prisma),
      lifecycleConfig(),
      clock,
      fake,
      fixture.tenantContext,
      // O aviso e observador do ciclo, nunca participante: estas provas sao
      // sobre idempotencia de callback, e um mailer real so acrescentaria I/O.
      {
        notifyInvoiceIssued: () => Promise.resolve(),
        notifyChargeFailed: () => Promise.resolve(),
        notifySuspensionScheduled: () => Promise.resolve(),
      } as never,
    );
    return { service, fake, clock, subscription };
  }
});

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60_000);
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
