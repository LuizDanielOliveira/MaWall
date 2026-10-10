import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import {
  AlertSeverity,
  AlertStatus,
  OutboxEventStatus,
  RefundIntentOutcome,
  RefundIntentStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type {
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { PAYMENT_REFUND_DEAD_LETTER } from '../operational-alerts/alert.constants';
import { MercadoPagoPixClient } from './mercadopago.client';
import {
  pixOnlineUnavailable,
  type PixOnlineProviderRegistry,
} from './pix-online-provider.port';
import { RefundDeadLetterDisposition } from './refund-dead-letter-disposition';
import {
  readOnlyProviderTransport,
  runRefundDispositionCli,
} from './refund-dead-letter-disposition.cli';
import { RefundIntentService } from './refund-intent.service';
import { RefundPaymentVerification } from './refund-payment-verification';

jest.setTimeout(90_000);

const RECEIVER = '516844801';
const OLD_RECEIVER = '999000111';

/**
 * A DISPOSICAO DOS ESTORNOS MORTOS contra PostgreSQL de verdade, com o adapter
 * REAL do Mercado Pago e so o HTTP falso — e esse HTTP passa pelo mesmo
 * transporte somente-leitura que a CLI usa em producao.
 *
 * A fixture reproduz, com dados sinteticos, as classes medidas nos dez
 * estornos mortos de producao (recibo de 23/09/2026): Pix cancelado/expirado,
 * cartao sem id com busca vazia, credencial original ausente e recebedor
 * trocado — mais as tres que ainda nao apareceram e precisam de prova:
 * devolvido no PSP, capturado sem devolucao e busca incompleta.
 */
describe('Disposicao dos estornos mortos (GET no PSP, conciliacao auditada)', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let tenantContext: TenantContextService;
  const tenantIds = new Set<string>();

  const tenantIt = (
    name: string,
    callback: () => Promise<void>,
    timeout?: number,
  ) =>
    it(
      name,
      () => tenantContext.runWithTenant(randomUUID(), callback),
      timeout,
    );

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
    tenantContext = new TenantContextService();
    prisma = new PrismaService(config, tenantContext);
    prismaControl = new PrismaService(config, tenantContext);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
  });

  afterEach(async () => {
    for (const id of tenantIds) {
      await tenantContext.runWithTenant(id, async () => {
        await prismaControl.outboxEvent.deleteMany({ where: { tenantId: id } });
        await prismaControl.operationalAlert.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.auditLog.deleteMany({ where: { tenantId: id } });
        await prismaControl.refundIntent.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.paymentCharge.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.publicOrderTicket.deleteMany({
          where: { tenantId: id },
        });
      });
      await tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Remover tenant da fixture de disposicao de estornos',
        },
        () => prismaControl.tenant.deleteMany({ where: { id } }),
      );
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  tenantIt(
    'DRY-RUN (padrao): classifica as sete formas, so faz GET e nao escreve nada',
    async () => {
      const world = await seedWorld();
      const before = await snapshot(world.tenantId);

      const report = await world.disposition.run({
        mode: 'dry-run',
        intentIds: null,
        tenantId: world.tenantId,
        operator: 'cli-dry-run',
        reason: 'leitura de disposicao',
      });

      expect(report.summary).toEqual({
        ALREADY_REFUNDED_AT_PSP: 1,
        NEVER_CHARGED: 2,
        NOT_REFUNDED: 1,
        UNKNOWN: 3,
      });
      const byIntent = Object.fromEntries(
        report.items.map((item) => [item.refundIntentId, item]),
      );
      expect(byIntent[world.ids.pixExpired]).toMatchObject({
        classification: 'NEVER_CHARGED',
        reason: 'PROVIDER_TERMINAL_WITHOUT_CAPTURE',
        applicable: true,
        action: 'NONE',
      });
      expect(byIntent[world.ids.cardSearchEmpty]).toMatchObject({
        classification: 'NEVER_CHARGED',
        reason: 'PROVIDER_NO_PAYMENT_FOR_REFERENCE',
        applicable: true,
      });
      expect(byIntent[world.ids.cardCredentialGone]).toMatchObject({
        classification: 'UNKNOWN',
        reason: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
        applicable: false,
      });
      expect(byIntent[world.ids.cardOtherReceiver]).toMatchObject({
        classification: 'UNKNOWN',
        reason: 'ORIGINAL_RECEIVER_OR_ENVIRONMENT_UNAVAILABLE',
      });
      expect(byIntent[world.ids.pixRefunded]).toMatchObject({
        classification: 'ALREADY_REFUNDED_AT_PSP',
        applicable: true,
      });
      expect(byIntent[world.ids.cardCaptured]).toMatchObject({
        classification: 'NOT_REFUNDED',
        applicable: false,
        blockedReason: 'HUMAN_DECISION_REQUIRED',
      });
      expect(byIntent[world.ids.cardSearchIncomplete]).toMatchObject({
        classification: 'UNKNOWN',
        reason: 'PROVIDER_SEARCH_INCOMPLETE',
      });
      // Os avisos velhos aparecem ligados ao estorno, so como leitura.
      expect(
        byIntent[world.ids.pixExpired].outbox.map((event) => event.status),
      ).toEqual(['DEAD_LETTER', 'PENDING']);
      expect(report.unpublishedRefundOutbox).toHaveLength(2);

      expect(world.calls.every((call) => call.method === 'GET')).toBe(true);
      expect(world.calls.length).toBeGreaterThan(0);
      expect(await snapshot(world.tenantId)).toEqual(before);
    },
  );

  tenantIt(
    'APPLY: concilia so os escolhidos que o PSP sustenta, audita e e idempotente',
    async () => {
      const world = await seedWorld();
      const chosen = [
        world.ids.pixExpired,
        world.ids.cardSearchEmpty,
        world.ids.pixRefunded,
        world.ids.cardCaptured,
      ];
      const report = await world.disposition.run({
        mode: 'apply',
        intentIds: chosen,
        tenantId: world.tenantId,
        operator: 'dono',
        reason: 'Disposicao aprovada pelo dono em 09/10',
      });
      expect(report.scanned).toBe(4);
      expect(report.applied).toBe(3);
      expect(report.applyFailed).toBe(0);
      const action = Object.fromEntries(
        report.items.map((item) => [item.refundIntentId, item.action]),
      );
      expect(action[world.ids.cardCaptured]).toBe('NONE');

      const intents = await intentsOf(world.tenantId);
      for (const id of [world.ids.pixExpired, world.ids.cardSearchEmpty]) {
        expect(intents[id]).toMatchObject({
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.NOT_CAPTURED,
          providerRefundedCents: 0,
          deadLetteredAt: null,
          providerRefundId: null,
        });
        expect(intents[id].providerReceiptDigest).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(intents[world.ids.pixRefunded]).toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
        providerRefundedCents: 1_200,
        providerRefundId: '9005',
      });
      // NOT_REFUNDED e os nao escolhidos ficam exatamente como estavam.
      for (const id of [
        world.ids.cardCaptured,
        world.ids.cardCredentialGone,
        world.ids.cardOtherReceiver,
        world.ids.cardSearchIncomplete,
      ]) {
        expect(intents[id]).toMatchObject({
          status: RefundIntentStatus.DEAD_LETTER,
          outcome: null,
        });
      }

      const audits = await prismaControl.auditLog.findMany({
        where: {
          tenantId: world.tenantId,
          action: 'payment.refund.dead_letter_reconciled',
        },
      });
      expect(audits).toHaveLength(3);
      for (const audit of audits) {
        expect(audit.metadata).toMatchObject({
          operator: 'dono',
          providerMoneyMovement: false,
        });
      }
      const alerts = await prismaControl.operationalAlert.findMany({
        where: { tenantId: world.tenantId },
      });
      const alertOf = new Map(
        alerts.map((alert) => [alert.entityId, alert.status]),
      );
      expect(alertOf.get(world.ids.pixExpired)).toBe(AlertStatus.RESOLVED);
      expect(alertOf.get(world.ids.pixRefunded)).toBe(AlertStatus.RESOLVED);
      expect(alertOf.get(world.ids.cardCaptured)).toBe(AlertStatus.OPEN);
      expect(
        await prismaControl.outboxEvent.count({
          where: {
            tenantId: world.tenantId,
            eventType: 'payment.refund.dead_letter_reconciled',
          },
        }),
      ).toBe(3);
      // Nenhuma cobranca local mudou: as tres ja eram EXPIRED, sem dinheiro.
      expect(
        await prismaControl.paymentCharge.count({
          where: { tenantId: world.tenantId, status: { not: 'EXPIRED' } },
        }),
      ).toBe(0);
      expect(world.calls.every((call) => call.method === 'GET')).toBe(true);

      const again = await world.disposition.run({
        mode: 'apply',
        intentIds: chosen,
        tenantId: world.tenantId,
        operator: 'dono',
        reason: 'Disposicao aprovada pelo dono em 09/10',
      });
      expect(again.scanned).toBe(1);
      expect(again.applied).toBe(0);
      expect(
        await prismaControl.auditLog.count({
          where: {
            tenantId: world.tenantId,
            action: 'payment.refund.dead_letter_reconciled',
          },
        }),
      ).toBe(3);
    },
  );

  tenantIt(
    'APPLY x REDRIVE no mesmo estorno: exatamente um vence, nunca os dois',
    async () => {
      const world = await seedWorld();
      const id = world.ids.pixExpired;
      const [applied, redriven] = await Promise.allSettled([
        world.disposition.run({
          mode: 'apply',
          intentIds: [id],
          tenantId: world.tenantId,
          operator: 'dono',
          reason: 'Disposicao aprovada pelo dono em 09/10',
        }),
        world.refunds.redriveDeadLetter(world.userA, id, {
          confirmation: `REDRIVE:REFUND:${id}`,
          reason: 'Operador tentou de novo ao mesmo tempo',
        }),
      ]);
      expect(applied.status).toBe('fulfilled');
      const item =
        applied.status === 'fulfilled' ? applied.value.items[0] : null;
      const intent = (await intentsOf(world.tenantId))[id];
      const actions = (
        await prismaControl.auditLog.findMany({
          where: { tenantId: world.tenantId, entityId: id },
        })
      ).map((audit) => audit.action);
      expect(actions).toHaveLength(1);
      if (redriven.status === 'fulfilled') {
        expect(intent.status).toBe(RefundIntentStatus.PENDING);
        // O redrive pode vencer antes da descoberta (nada a dispor) ou depois
        // dela (a conciliacao perde o CAS e sai como falha nomeada).
        expect(item == null || item.action === 'APPLY_FAILED').toBe(true);
        expect(actions).toEqual(['payment.refund.dead_letter_redriven']);
      } else {
        expect(intent.status).toBe(RefundIntentStatus.SUCCEEDED);
        expect(item?.action).toBe('APPLIED');
        expect(actions).toEqual(['payment.refund.dead_letter_reconciled']);
      }
    },
  );

  tenantIt(
    'a prova externa nao passa por cima de pagamento registrado no nosso banco',
    async () => {
      const world = await seedWorld();
      await prismaControl.paymentCharge.update({
        where: { id: world.charges.pixExpired },
        data: { paidAt: new Date() },
      });
      const report = await world.disposition.run({
        mode: 'apply',
        intentIds: [world.ids.pixExpired],
        tenantId: world.tenantId,
        operator: 'dono',
        reason: 'Disposicao aprovada pelo dono em 09/10',
      });
      expect(report.items[0]).toMatchObject({
        classification: 'UNKNOWN',
        reason: 'LOCAL_CAPTURE_CONTRADICTS_PROVIDER',
        action: 'NONE',
      });
      // Nem chamando o servico direto com uma "prova" fabricada.
      await expect(
        world.refunds.reconcileDeadLetterFromProvider({
          tenantId: world.tenantId,
          branchId: world.branchA,
          refundIntentId: world.ids.pixExpired,
          operator: 'dono',
          reason: 'Prova fabricada para o teste',
          evidence: {
            classification: 'NEVER_CHARGED',
            evidenceKind: 'PAYMENT_GET',
            providerChargeId: '9001',
            providerRefundId: null,
            providerStatus: 'cancelled/expired',
            refundedCents: 0,
            observedAt: new Date(),
          },
        }),
      ).rejects.toMatchObject({
        response: { code: 'REFUND_NO_CAPTURE_DECLARATION_CONFLICT' },
      });
      expect(
        (await intentsOf(world.tenantId))[world.ids.pixExpired].status,
      ).toBe(RefundIntentStatus.DEAD_LETTER);
    },
  );

  tenantIt(
    'CLI: leitura por padrao imprime o relatorio; --apply sem alvo e recusado antes de abrir o banco',
    async () => {
      const world = await seedWorld();
      const out: string[] = [];
      const err: string[] = [];
      const report = await runRefundDispositionCli(
        [`--tenant=${world.tenantId}`],
        () =>
          Promise.resolve({
            disposition: world.disposition,
            close: () => Promise.resolve(),
          }),
        { write: (chunk: string) => out.push(chunk) },
        { write: (chunk: string) => err.push(chunk) },
      );
      expect('mode' in report && report.mode).toBe('dry-run');
      expect(JSON.parse(out.join(''))).toMatchObject({
        schema: 'mawall-refund-dead-letter-disposition/1',
        mode: 'dry-run',
        providerWrites: 0,
        scanned: 7,
      });
      expect(err.join('')).toContain('DRY-RUN');

      const createInfra = jest.fn();
      await expect(
        runRefundDispositionCli(['--apply', '--actor=dono'], createInfra),
      ).rejects.toThrow('--apply exige --intent');
      expect(createInfra).not.toHaveBeenCalled();
    },
  );

  tenantIt(
    'OWNER_ATTESTED_NO_CHARGE pela CLI: so PSP ilegivel + banco sem captura + declaracao que nomeia o estorno',
    async () => {
      const world = await seedWorld();
      const dir = mkdtempSync(join(tmpdir(), 'declaracao-dono-'));
      try {
        const statement = [
          'DECLARACAO DO TITULAR - 09/10/2026',
          'Recebi todos os estornos reais. As tentativas abaixo nunca foram cobradas:',
          `${world.ids.cardCredentialGone} - R$ 8,00`,
          // Nomeados, mas a declaracao NAO pode valer para eles:
          `${world.ids.cardCaptured} - R$ 5,00`,
          `${world.ids.cardSearchIncomplete} - R$ 7,00`,
          '',
        ].join('\n');
        const path = join(dir, 'declaracao.txt');
        writeFileSync(path, statement);
        const sha256 = createHash('sha256').update(statement).digest('hex');
        const database = new URL(process.env.DATABASE_URL ?? '').pathname.slice(
          1,
        );
        const chosen = [
          world.ids.cardCredentialGone,
          world.ids.cardOtherReceiver, // atestavel, mas a declaracao nao o cita
          world.ids.cardCaptured, // NOT_REFUNDED: PSP mostra o dinheiro
          world.ids.cardSearchIncomplete, // PSP responde, so incompleto
        ];
        const out: string[] = [];
        const report = await runRefundDispositionCli(
          [
            '--apply',
            `--intent=${chosen.join(',')}`,
            '--actor=dono',
            '--reason=Declaracao do titular de 09/10/2026',
            `--confirm-db=${database}`,
            `--owner-statement-file=${path}`,
          ],
          () =>
            Promise.resolve({
              disposition: world.disposition,
              close: () => Promise.resolve(),
            }),
          { write: (chunk: string) => out.push(chunk) },
          { write: () => true },
        );
        process.exitCode = undefined; // a falha nomeada abaixo e esperada
        if (!('items' in report)) throw new Error('relatorio de disposicao');
        expect(report.ownerStatementSha256).toBe(sha256);
        expect(report.appliedByOwnerAttestation).toBe(1);
        const byIntent = Object.fromEntries(
          report.items.map((item) => [item.refundIntentId, item]),
        );
        expect(byIntent[world.ids.cardCredentialGone]).toMatchObject({
          classification: 'UNKNOWN',
          ownerAttestable: true,
          providerReadBlockedBy: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
          action: 'APPLIED_OWNER_ATTESTATION',
        });
        expect(byIntent[world.ids.cardOtherReceiver]).toMatchObject({
          ownerAttestable: true,
          action: 'APPLY_FAILED',
          applyError: 'OWNER_STATEMENT_DOES_NOT_NAME_INTENT',
        });
        expect(byIntent[world.ids.cardCaptured]).toMatchObject({
          classification: 'NOT_REFUNDED',
          ownerAttestable: false,
          action: 'NONE',
        });
        expect(byIntent[world.ids.cardSearchIncomplete]).toMatchObject({
          ownerAttestable: false,
          action: 'NONE',
        });

        const intents = await intentsOf(world.tenantId);
        expect(intents[world.ids.cardCredentialGone]).toMatchObject({
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.NOT_CAPTURED,
          providerRefundedCents: 0,
          // A declaracao nao e recibo do provedor.
          providerReceiptDigest: null,
          providerConfirmedAt: null,
          deadLetteredAt: null,
        });
        for (const id of [
          world.ids.cardOtherReceiver,
          world.ids.cardCaptured,
          world.ids.cardSearchIncomplete,
        ]) {
          expect(intents[id].status).toBe(RefundIntentStatus.DEAD_LETTER);
        }
        const [audit] = await prismaControl.auditLog.findMany({
          where: {
            tenantId: world.tenantId,
            action: 'payment.refund.dead_letter_owner_attested',
          },
        });
        expect(audit).toMatchObject({
          entityId: world.ids.cardCredentialGone,
          userId: 'refund-dead-letter-disposition',
          metadata: {
            operator: 'dono',
            evidenceKind: 'OWNER_ATTESTATION',
            classification: 'OWNER_ATTESTED_NO_CHARGE',
            ownerStatementSha256: sha256,
            ownerStatementBytes: Buffer.byteLength(statement),
            providerReadBlockedBy: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
            providerRead: false,
            providerMoneyMovement: false,
          },
        });
        expect(
          await prismaControl.auditLog.count({
            where: { tenantId: world.tenantId },
          }),
        ).toBe(1);
        expect(
          (
            await prismaControl.operationalAlert.findFirstOrThrow({
              where: {
                tenantId: world.tenantId,
                entityId: world.ids.cardCredentialGone,
              },
            })
          ).status,
        ).toBe(AlertStatus.RESOLVED);
        expect(world.calls.every((call) => call.method === 'GET')).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  tenantIt(
    'OWNER_ATTESTED_NO_CHARGE recusa qualquer sinal local de pagamento, pela CLI e pelo servico',
    async () => {
      const world = await seedWorld();
      await prismaControl.paymentCharge.update({
        where: { id: world.charges.cardCredentialGone },
        data: { paidAt: new Date() },
      });
      const statement = {
        sha256: 'b'.repeat(64),
        bytes: 40,
        text: `Nunca cobrado: ${world.ids.cardCredentialGone}`,
      };
      const report = await world.disposition.run({
        mode: 'apply',
        intentIds: [world.ids.cardCredentialGone],
        tenantId: world.tenantId,
        operator: 'dono',
        reason: 'Declaracao do titular de 09/10/2026',
        ownerStatement: statement,
      });
      expect(report.items[0]).toMatchObject({
        ownerAttestable: false,
        action: 'NONE',
      });
      await expect(
        world.refunds.closeDeadLetterByOwnerAttestation({
          tenantId: world.tenantId,
          branchId: world.branchB,
          refundIntentId: world.ids.cardCredentialGone,
          operator: 'dono',
          reason: 'Declaracao do titular de 09/10/2026',
          attestation: {
            statementSha256: statement.sha256,
            statementBytes: statement.bytes,
            providerReadBlockedBy: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
          },
        }),
      ).rejects.toMatchObject({
        response: { code: 'REFUND_NO_CAPTURE_DECLARATION_CONFLICT' },
      });
      expect(
        (await intentsOf(world.tenantId))[world.ids.cardCredentialGone].status,
      ).toBe(RefundIntentStatus.DEAD_LETTER);
      expect(
        await prismaControl.auditLog.count({
          where: { tenantId: world.tenantId },
        }),
      ).toBe(0);
    },
  );

  tenantIt(
    'DRY-RUN com declaracao: mostra quem seria encerrado e nao escreve nada',
    async () => {
      const world = await seedWorld();
      const before = await snapshot(world.tenantId);
      const report = await world.disposition.run({
        mode: 'dry-run',
        intentIds: null,
        tenantId: world.tenantId,
        operator: 'cli-dry-run',
        reason: 'leitura de disposicao',
        ownerStatement: {
          sha256: 'c'.repeat(64),
          bytes: 10,
          text: Object.values(world.ids).join('\n'),
        },
      });
      expect(
        report.items
          .filter((item) => item.ownerAttestable)
          .map((item) => item.refundIntentId)
          .sort(),
      ).toEqual(
        [world.ids.cardCredentialGone, world.ids.cardOtherReceiver].sort(),
      );
      expect(report.items.every((item) => item.action === 'NONE')).toBe(true);
      expect(await snapshot(world.tenantId)).toEqual(before);
    },
  );

  tenantIt(
    '--verify-payment: so le, e diz se a devolucao foi registrada uma vez',
    async () => {
      const world = await seedWorld();
      const before = await snapshot(world.tenantId);

      // PSP devolveu, mas o intent ainda esta morto.
      await expect(world.verifier.verify('9005')).resolves.toMatchObject({
        schema: 'mawall-refund-payment-verification/1',
        providerWrites: 0,
        databaseWrites: 0,
        verdict: 'PSP_REFUNDED_LOCAL_INCOMPLETE',
        reason: 'INTENT_DEAD_LETTER',
        local: { billBound: false, chargeStatus: 'EXPIRED' },
      });
      await expect(world.verifier.verify('9001')).resolves.toMatchObject({
        verdict: 'PSP_NOT_REFUNDED',
      });
      await expect(world.verifier.verify('424242')).resolves.toMatchObject({
        verdict: 'UNVERIFIABLE',
        reason: 'LOCAL_CHARGE_NOT_FOUND',
      });
      expect(await snapshot(world.tenantId)).toEqual(before);

      // A disposicao concilia sem POST; a verificacao passa a confirmar.
      await world.disposition.run({
        mode: 'apply',
        intentIds: [world.ids.pixRefunded],
        tenantId: world.tenantId,
        operator: 'dono',
        reason: 'Disposicao aprovada pelo dono em 09/10',
      });
      const out: string[] = [];
      process.exitCode = undefined;
      const verification = await runRefundDispositionCli(
        ['--verify-payment=9005'],
        () =>
          Promise.resolve({
            disposition: world.disposition,
            verifier: world.verifier,
            close: () => Promise.resolve(),
          }),
        { write: (chunk: string) => out.push(chunk) },
        { write: () => true },
      );
      expect(verification).toMatchObject({
        verdict: 'CONFIRMED_REFUNDED_ONCE',
        local: {
          refundIntent: { status: 'SUCCEEDED', outcome: 'REFUNDED' },
        },
      });
      expect(JSON.parse(out.join(''))).toMatchObject({
        providerPaymentId: '9005',
        verdict: 'CONFIRMED_REFUNDED_ONCE',
      });
      expect(process.exitCode).toBeUndefined();
      expect(world.calls.every((call) => call.method === 'GET')).toBe(true);
    },
  );

  // ---------------------------------------------------------------------

  async function seedWorld() {
    const tenantId = fixtureTenantId();
    tenantIds.add(tenantId);
    const branchA = randomUUID();
    const branchB = randomUUID();
    await seedTenant(tenantId, [branchA, branchB]);
    const ticketA = await seedTicket(tenantId, branchA);
    const ticketB = await seedTicket(tenantId, branchB);

    const charges = {
      pixExpired: await seedCharge(tenantId, branchA, ticketA, {
        rail: 'PIX',
        amountCents: 100,
        providerChargeId: '9001',
      }),
      cardSearchEmpty: await seedCharge(tenantId, branchA, ticketA, {
        rail: 'CARD',
        amountCents: 1_300,
      }),
      cardCredentialGone: await seedCharge(tenantId, branchB, ticketB, {
        rail: 'CARD',
        amountCents: 800,
      }),
      cardOtherReceiver: await seedCharge(tenantId, branchA, ticketA, {
        rail: 'CARD',
        amountCents: 1_600,
        accountRef: OLD_RECEIVER,
      }),
      pixRefunded: await seedCharge(tenantId, branchA, ticketA, {
        rail: 'PIX',
        amountCents: 1_200,
        providerChargeId: '9005',
      }),
      cardCaptured: await seedCharge(tenantId, branchA, ticketA, {
        rail: 'CARD',
        amountCents: 500,
      }),
      cardSearchIncomplete: await seedCharge(tenantId, branchA, ticketA, {
        rail: 'CARD',
        amountCents: 700,
      }),
    };
    const ids = Object.fromEntries(
      await Promise.all(
        Object.entries(charges).map(async ([name, charge]) => [
          name,
          await seedDeadLetter(tenantId, charge),
        ]),
      ),
    ) as Record<keyof typeof charges, string>;
    await seedStaleOutbox(tenantId, branchA, ids.pixExpired);

    const payment = (
      id: string,
      chargeId: string,
      amountCents: number,
      status: string,
      detail: string,
      refundedCents = 0,
    ) => ({
      id: Number(id),
      collector_id: Number(RECEIVER),
      live_mode: true,
      currency_id: 'BRL',
      external_reference: chargeId,
      transaction_amount: amountCents / 100,
      transaction_amount_refunded: refundedCents / 100,
      status,
      status_detail: detail,
      captured: true,
      refunds: [],
    });
    const payments: Record<string, unknown> = {
      '9001': payment(
        '9001',
        charges.pixExpired.id,
        100,
        'cancelled',
        'expired',
      ),
      '9005': payment(
        '9005',
        charges.pixRefunded.id,
        1_200,
        'refunded',
        'refunded',
        1_200,
      ),
      '9006': payment(
        '9006',
        charges.cardCaptured.id,
        500,
        'approved',
        'accredited',
      ),
    };
    const searches: Record<string, unknown> = {
      [charges.cardSearchEmpty.id]: {
        paging: { total: 0, limit: 30, offset: 0 },
        results: [],
      },
      [charges.cardCaptured.id]: {
        paging: { total: 1, limit: 30, offset: 0 },
        results: [{ id: 9006 }],
      },
      [charges.cardSearchIncomplete.id]: {
        paging: { total: 2, limit: 30, offset: 0 },
        results: [{ id: 9007 }],
      },
    };
    const calls: HttpRequest[] = [];
    const psp: IntegrationHttpTransport = {
      request(request): Promise<HttpResponse> {
        calls.push(request);
        const url = new URL(request.url);
        if (url.pathname === '/v1/payments/search') {
          const body =
            searches[url.searchParams.get('external_reference') ?? ''];
          return Promise.resolve(
            body ? { status: 200, body } : { status: 500, body: {} },
          );
        }
        const id = url.pathname.split('/').at(-1) ?? '';
        const body = payments[id];
        return Promise.resolve(
          body ? { status: 200, body } : { status: 404, body: {} },
        );
      },
    };
    const transport = readOnlyProviderTransport(psp);
    const registry: PixOnlineProviderRegistry = {
      for: ({ branchId }) =>
        branchId === branchA
          ? Promise.resolve(
              new MercadoPagoPixClient(
                {
                  accessToken: 'APP_USR-fixture-local-only',
                  accountRef: RECEIVER,
                  environment: 'production',
                  notificationUrl: 'https://example.invalid/payments',
                },
                transport,
              ),
            )
          : Promise.reject(pixOnlineUnavailable('ACCOUNT_REVOKED')),
      availableFor: () => Promise.resolve(true),
    };
    const refunds = new RefundIntentService(
      prisma,
      { enabled: () => false } as never,
      {
        reversePayment: () => {
          throw new Error('nenhuma cobranca desta fixture tem conta');
        },
      } as never,
      tenantContext,
      registry,
    );
    return {
      tenantId,
      branchA,
      branchB,
      verifier: new RefundPaymentVerification(prisma, tenantContext, registry),
      charges: Object.fromEntries(
        Object.entries(charges).map(([name, charge]) => [name, charge.id]),
      ) as Record<keyof typeof charges, string>,
      ids,
      calls,
      refunds,
      disposition: new RefundDeadLetterDisposition(
        prisma,
        tenantContext,
        refunds,
        registry,
      ),
      userA: {
        sub: 'operador',
        tenantId,
        branchId: branchA,
        email: 'operador@mawall.invalid',
        authVersion: 1,
      } as JwtPayload,
    };
  }

  async function snapshot(tenantId: string) {
    const [intents, audits, alerts, outbox, charges] = await Promise.all([
      prismaControl.refundIntent.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prismaControl.auditLog.count({ where: { tenantId } }),
      prismaControl.operationalAlert.findMany({
        where: { tenantId },
        select: { id: true, status: true },
        orderBy: { id: 'asc' },
      }),
      prismaControl.outboxEvent.findMany({
        where: { tenantId },
        select: { id: true, status: true },
        orderBy: { id: 'asc' },
      }),
      prismaControl.paymentCharge.findMany({
        where: { tenantId },
        select: { id: true, status: true, updatedAt: true },
        orderBy: { id: 'asc' },
      }),
    ]);
    return { intents, audits, alerts, outbox, charges };
  }

  async function intentsOf(tenantId: string) {
    const rows = await prismaControl.refundIntent.findMany({
      where: { tenantId },
    });
    return Object.fromEntries(rows.map((row) => [row.id, row]));
  }

  async function seedTenant(tenantId: string, branches: string[]) {
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Criar tenant global da fixture de disposicao de estornos',
      },
      () =>
        prismaControl.tenant.create({
          data: {
            id: tenantId,
            name: 'Disposicao de estornos',
            slug: `refund-disposition-${randomUUID()}`,
          },
        }),
    );
    for (const branchId of branches) {
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: `Filial ${branchId.slice(0, 4)}`,
          slug: `refund-disposition-branch-${randomUUID()}`,
          latitude: -23.5,
          longitude: -46.6,
        },
      });
    }
  }

  async function seedTicket(tenantId: string, branchId: string) {
    const id = randomUUID();
    await prismaControl.publicOrderTicket.create({
      data: {
        id,
        tenantId,
        branchId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID().replaceAll('-', ''),
        status: 'EXPIRED',
        channel: 'DELIVERY',
        customerName: 'Cliente sintetico',
        customerPhone: '+5511999999999',
        paymentIntent: 'PIX_ONLINE',
        itemsSnapshot: [],
        subtotalCents: 1_000,
        totalCents: 1_000,
        menuEtag: `etag-${randomUUID()}`,
        expiresAt: new Date(Date.now() - 60_000),
        sourceIpHash: randomUUID().replaceAll('-', ''),
      },
    });
    return id;
  }

  async function seedCharge(
    tenantId: string,
    branchId: string,
    ticketId: string,
    input: {
      rail: 'PIX' | 'CARD';
      amountCents: number;
      providerChargeId?: string;
      accountRef?: string;
    },
  ) {
    return prismaControl.paymentCharge.create({
      data: {
        tenantId,
        branchId,
        publicOrderTicketId: ticketId,
        provider: 'mercadopago',
        providerChargeId: input.providerChargeId ?? null,
        environment: 'production',
        accountRef: input.accountRef ?? RECEIVER,
        rail: input.rail,
        amountCents: input.amountCents,
        status: 'EXPIRED',
        createdBy: 'public-store',
      },
    });
  }

  async function seedDeadLetter(
    tenantId: string,
    charge: {
      id: string;
      branchId: string;
      publicOrderTicketId: string | null;
      amountCents: number;
      providerChargeId: string | null;
    },
  ) {
    const now = new Date();
    const intent = await prismaControl.refundIntent.create({
      data: {
        tenantId,
        branchId: charge.branchId,
        paymentChargeId: charge.id,
        publicOrderTicketId: charge.publicOrderTicketId,
        commandId: `refund:${charge.id}`,
        reason: 'Pedido expirou',
        amountCents: charge.amountCents,
        provider: 'mercadopago',
        providerChargeId: charge.providerChargeId,
        status: RefundIntentStatus.DEAD_LETTER,
        attempts: 8,
        lastErrorCode: charge.providerChargeId
          ? 'REFUND_CHARGE_TARGET_CHANGED'
          : 'REFUND_PROVIDER_CHARGE_PENDING',
        deadLetteredAt: now,
        createdBy: 'public-order-expiry',
        updatedAt: now,
      },
    });
    await prismaControl.operationalAlert.create({
      data: {
        tenantId,
        branchId: charge.branchId,
        severity: AlertSeverity.CRITICAL,
        type: PAYMENT_REFUND_DEAD_LETTER,
        title: 'Estorno Pix exige conciliacao',
        message: 'Fixture',
        entity: 'RefundIntent',
        entityId: intent.id,
      },
    });
    return intent.id;
  }

  /** Os avisos de 27-28/08: topico inexistente e particao de tres partes. */
  async function seedStaleOutbox(
    tenantId: string,
    branchId: string,
    intentId: string,
  ) {
    const legacy = {
      tenantId,
      branchId,
      aggregateType: 'RefundIntent',
      aggregateId: intentId,
      topic: 'restaurant.payments.v1',
      partitionKey: `${tenantId}:${branchId}:${intentId}`,
      payload: { refundIntentId: intentId },
    };
    await prismaControl.outboxEvent.create({
      data: {
        ...legacy,
        eventType: 'payment.refund.requested',
        status: OutboxEventStatus.DEAD_LETTER,
        attempts: 10,
        createdAt: new Date(Date.now() - 2_000),
      },
    });
    await prismaControl.outboxEvent.create({
      data: {
        ...legacy,
        eventType: 'payment.refund.dead_lettered',
        status: OutboxEventStatus.PENDING,
        createdAt: new Date(Date.now() - 1_000),
      },
    });
  }

  function fixtureTenantId() {
    const scope = tenantContext.current()?.scope;
    if (scope?.kind !== 'tenant') throw new Error('TenantScope ausente');
    return scope.tenantId;
  }
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
