import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { EmailSuppressionReason } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { FakeMailerAdapter } from './fake.mailer';
import { MailSuppressionService } from './mail-suppression.service';
import {
  MailService,
  PENDING_STALE_MS,
  type SendTransactionalMailInput,
} from './mail.service';
import type { MailerPort, MailSendReceipt, OutboundMail } from './mailer.port';

jest.setTimeout(60_000);

/**
 * MAIL-001 — invariantes do journal e da suppression contra banco REAL, com
 * DUAS conexoes independentes (dois PrismaService), como dois processos da
 * API fariam em producao:
 *
 *  (A) CORRIDA DE ENVIO — N envios concorrentes da mesma chave de
 *      idempotencia produzem exatamente UM e-mail no transporte e UMA linha
 *      SENT no journal; perdedoras convergem para DEDUPLICATED/IN_FLIGHT.
 *  (B) DEDUPE DE SUPPRESSION — suprimir o mesmo endereco em paralelo converge
 *      para UMA linha; o envio seguinte e SUPPRESSED sem tocar o transporte.
 *  (C) NORMALIZACAO E CONTRATO — o CHECK do banco recusa endereco fora da
 *      forma normalizada, entao o dedupe nao depende de disciplina de caller.
 *  (D) CERCA DO RECLAIM — um processo com o send pendurado alem da janela de
 *      reclaim NAO consegue finalizar por cima de quem reivindicou a linha:
 *      o claimEpoch cerca o finalize e o lento converge para SUPERSEDED, nos
 *      dois desfechos (send lento resolve OU falha depois do SENT do outro).
 */

/** Transporte manual: cada send pende ate o teste resolver/rejeitar. */
class ManualMailer implements MailerPort {
  readonly provider = 'manual';

  readonly pending: Array<{
    message: OutboundMail;
    resolve: (receipt: MailSendReceipt) => void;
    reject: (error: Error) => void;
  }> = [];

  send(message: OutboundMail): Promise<MailSendReceipt> {
    return new Promise((resolve, reject) => {
      this.pending.push({ message, resolve, reject });
    });
  }
}

async function waitFor(
  condition: () => boolean,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() >= deadline) {
      throw new Error(`WAIT_FOR_CONDITION_TIMEOUT timeoutMs=${timeoutMs}`);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}

describe('mail journal e suppression — corridas reais (MAIL-001)', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let transport: FakeMailerAdapter;
  let serviceA: MailService;
  let serviceB: MailService;
  let config: ConfigService;
  const tenantId = randomUUID();
  const recipients = new Set<string>();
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
    config = configService(databaseUrl);
    prismaA = fixture.createPrisma(config);
    prismaB = fixture.createPrisma(config);
    await prismaA.onModuleInit();
    await prismaB.onModuleInit();

    transport = new FakeMailerAdapter();
    serviceA = new MailService(
      prismaA,
      config,
      transport,
      new MailSuppressionService(prismaA),
    );
    serviceB = new MailService(
      prismaB,
      config,
      transport,
      new MailSuppressionService(prismaB),
    );
  });

  afterEach(() =>
    tenantFixture.runInTenant(async () => {
      transport.reset();
      await prismaA.emailDeliveryAttempt.deleteMany({ where: { tenantId } });
      if (recipients.size > 0) {
        await prismaA.emailSuppression.deleteMany({
          where: { email: { in: [...recipients] } },
        });
        recipients.clear();
      }
    }),
  );

  afterAll(async () => {
    await prismaA.onModuleDestroy();
    await prismaB.onModuleDestroy();
  });

  function input(
    recipient: string,
    referenceId: string,
  ): SendTransactionalMailInput {
    recipients.add(recipient);
    return {
      template: 'owner-invite',
      tenantId,
      recipient,
      referenceId,
      // MONEY-01: o chamador resolve a regionalizacao; o template nao adivinha.
      regionalization: { locale: 'pt-BR', timeZone: 'America/Sao_Paulo' },
      data: {
        tenantName: 'Cantina Integrada',
        recipientName: 'Dona da Casa',
        actionUrl: 'http://localhost:5173/auth/set-password#token=tok-integ',
        expiresAt: new Date('2026-08-08T15:00:00Z'),
      },
    };
  }

  ti(
    '(A) corrida de N envios da mesma chave: um e-mail, uma linha SENT',
    async () => {
      const recipient = `corrida-${randomUUID()}@exemplo.dev`;
      const sendInput = input(recipient, 'token-corrida');

      const outcomes = await Promise.all([
        serviceA.send(sendInput),
        serviceB.send(sendInput),
        serviceA.send(sendInput),
        serviceB.send(sendInput),
        serviceA.send(sendInput),
        serviceB.send(sendInput),
      ]);

      expect(transport.sentMessages).toHaveLength(1);
      const rows = await prismaA.emailDeliveryAttempt.findMany({
        where: { tenantId, recipient },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('SENT');
      expect(rows[0].sentAt).not.toBeNull();

      const sent = outcomes.filter((outcome) => outcome.status === 'SENT');
      expect(sent).toHaveLength(1);
      for (const outcome of outcomes) {
        expect(['SENT', 'DEDUPLICATED', 'IN_FLIGHT']).toContain(outcome.status);
        expect(outcome.attemptId).toBe(rows[0].id);
      }

      // Replay depois do commit: deduplica sem reenviar.
      const replay = await serviceB.send(sendInput);
      expect(replay.status).toBe('DEDUPLICATED');
      expect(transport.sentMessages).toHaveLength(1);
    },
  );

  ti(
    '(B) suppression em paralelo deduplica e bloqueia o envio seguinte',
    async () => {
      const recipient = `suprimido-${randomUUID()}@exemplo.dev`;
      recipients.add(recipient);
      const suppressionA = new MailSuppressionService(prismaA);
      const suppressionB = new MailSuppressionService(prismaB);

      await Promise.all([
        suppressionA.suppress({
          email: recipient,
          reason: EmailSuppressionReason.BOUNCE,
          source: 'spec-conexao-a',
        }),
        suppressionB.suppress({
          email: recipient.toUpperCase(),
          reason: EmailSuppressionReason.COMPLAINT,
          source: 'spec-conexao-b',
        }),
        suppressionA.suppress({
          email: ` ${recipient} `,
          reason: EmailSuppressionReason.MANUAL,
          source: 'spec-conexao-a',
        }),
      ]);

      const rows = await prismaA.emailSuppression.findMany({
        where: { email: recipient },
      });
      expect(rows).toHaveLength(1);

      const outcome = await serviceA.send(input(recipient, 'token-suprimido'));
      expect(outcome.status).toBe('SUPPRESSED');
      expect(transport.sentMessages).toHaveLength(0);
    },
  );

  ti(
    '(D) reclaim de PENDING orfao e cercado: o lento nao sobrescreve o vencedor',
    async () => {
      const manual = new ManualMailer();
      const slowService = new MailService(
        prismaA,
        config,
        manual,
        new MailSuppressionService(prismaA),
      );

      // --- Desfecho 1: o send lento RESOLVE depois que o vencedor ja gravou.
      const recipient = `cerca-${randomUUID()}@exemplo.dev`;
      const sendInput = input(recipient, 'token-cerca');

      const slowSend = slowService.send(sendInput);
      await waitFor(() => manual.pending.length === 1);

      // Envelhece o PENDING alem da janela de reclaim, como se o processo A
      // estivesse pendurado ha mais de PENDING_STALE_MS (updatedAt explicito
      // vence o @updatedAt do Prisma).
      await prismaB.emailDeliveryAttempt.updateMany({
        where: { tenantId, recipient },
        data: { updatedAt: new Date(Date.now() - PENDING_STALE_MS - 60_000) },
      });

      const reclaimed = await serviceB.send(sendInput);
      expect(reclaimed.status).toBe('SENT');

      manual.pending[0].resolve({
        provider: 'manual',
        providerMessageId: 'lento-integ',
      });
      const slowOutcome = await slowSend;
      expect(slowOutcome.status).toBe('SUPERSEDED');
      expect(slowOutcome.providerMessageId).toBeNull();

      const rows = await prismaA.emailDeliveryAttempt.findMany({
        where: { tenantId, recipient },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('SENT');
      expect(rows[0].sentAt).not.toBeNull();
      expect(rows[0].claimEpoch).toBe(1);
      // O desfecho persistido e o do VENCEDOR (transporte fake do reclaim),
      // nao o do processo lento.
      expect(rows[0].provider).toBe('fake');
      expect(rows[0].providerMessageId).toBe(reclaimed.providerMessageId);

      // --- Desfecho 2 (a variante pior do achado): o send lento FALHA depois
      // do SENT do vencedor. Sem a cerca, o finalize FAILED tentaria gravar
      // por cima da linha SENT sem limpar sentAt e o CHECK de shape viraria o
      // unico guarda (erro cru de Prisma). Com a cerca: SUPERSEDED, nada muda.
      const recipient2 = `cerca-${randomUUID()}@exemplo.dev`;
      const sendInput2 = input(recipient2, 'token-cerca-2');

      const slowSend2 = slowService.send(sendInput2);
      await waitFor(() => manual.pending.length === 2);
      await prismaB.emailDeliveryAttempt.updateMany({
        where: { tenantId, recipient: recipient2 },
        data: { updatedAt: new Date(Date.now() - PENDING_STALE_MS - 60_000) },
      });

      const reclaimed2 = await serviceB.send(sendInput2);
      expect(reclaimed2.status).toBe('SENT');

      manual.pending[1].reject(
        new Error('provedor caiu depois do vencedor gravar'),
      );
      const slowOutcome2 = await slowSend2;
      expect(slowOutcome2.status).toBe('SUPERSEDED');

      const rows2 = await prismaA.emailDeliveryAttempt.findMany({
        where: { tenantId, recipient: recipient2 },
      });
      expect(rows2).toHaveLength(1);
      expect(rows2[0].status).toBe('SENT');
      expect(rows2[0].sentAt).not.toBeNull();
      expect(rows2[0].error).toBeNull();
    },
  );

  ti('(C) o banco recusa endereco fora da forma normalizada', async () => {
    const recipient = `Maiusculo-${randomUUID()}@Exemplo.dev`;
    recipients.add(recipient.trim().toLowerCase());
    await expect(
      prismaA.emailSuppression.create({
        data: {
          email: recipient,
          reason: EmailSuppressionReason.MANUAL,
          source: 'spec-check',
        },
      }),
    ).rejects.toThrow();
  });
});

function configService(databaseUrl: string): ConfigService {
  const values: Record<string, unknown> = {
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_SIZE: 2,
    NODE_ENV: 'test',
    MAIL_ENABLED: 'true',
    MAIL_PROVIDER: 'fake',
    MAIL_FROM_ADDRESS: 'plataforma@exemplo.dev',
  };
  const stub = {
    get(key: string, fallback?: unknown) {
      return values[key] ?? fallback;
    },
    getOrThrow(key: string) {
      if (values[key] === undefined) {
        throw new Error(`Missing test configuration ${key}`);
      }
      return values[key];
    },
  };
  return stub as unknown as ConfigService;
}
