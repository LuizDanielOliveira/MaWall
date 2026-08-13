import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type {
  EmailDeliveryStatus,
  EmailSuppressionReason,
} from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { FakeMailerAdapter } from './fake.mailer';
import { MailSuppressionService } from './mail-suppression.service';
import {
  computeMailIdempotencyKey,
  MAIL_SEND_TIMEOUT_MS,
  MailService,
  PENDING_STALE_MS,
} from './mail.service';
import type { MailerPort, MailSendReceipt, OutboundMail } from './mailer.port';
import { NoopMailer } from './noop.mailer';

/**
 * MAIL-001 — provas unitarias do orquestrador de envio.
 *
 * Banco falso em memoria com a MESMA semantica que o servico depende do
 * Postgres: indice unico da chave de idempotencia (P2002 na segunda reserva)
 * e updateMany com cerca de epoca (claimEpoch). As corridas reais contra
 * Postgres estao no mail-journal.integration.spec.ts.
 */

interface AttemptRow {
  id: string;
  tenantId: string;
  template: string;
  templateVersion: number;
  recipient: string;
  referenceId: string;
  idempotencyKey: string;
  status: EmailDeliveryStatus;
  claimEpoch: number;
  provider: string;
  providerMessageId: string | null;
  subject: string | null;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface SuppressionRow {
  id: string;
  email: string;
  reason: EmailSuppressionReason;
  source: string;
  notes: string | null;
  tenantId: string | null;
}

interface AttemptCreateArgs {
  data: {
    tenantId: string;
    template: string;
    templateVersion: number;
    recipient: string;
    referenceId: string;
    idempotencyKey: string;
    status: EmailDeliveryStatus;
    provider: string;
  };
}

interface AttemptFindFirstArgs {
  where: { tenantId: string; idempotencyKey: string };
}

interface AttemptUpdateManyArgs {
  where: {
    tenantId: string;
    id: string;
    status?: EmailDeliveryStatus;
    claimEpoch?: number;
  };
  data: Partial<
    Pick<
      AttemptRow,
      | 'status'
      | 'claimEpoch'
      | 'provider'
      | 'providerMessageId'
      | 'subject'
      | 'error'
      | 'sentAt'
    >
  >;
}

class InMemoryMailDatabase {
  readonly attempts: AttemptRow[] = [];
  readonly suppressions: SuppressionRow[] = [];

  asPrisma(): PrismaService {
    const attempts = this.attempts;
    const suppressions = this.suppressions;
    const database = {
      emailDeliveryAttempt: {
        create(args: AttemptCreateArgs): Promise<{ id: string }> {
          const duplicate = attempts.some(
            (row) => row.idempotencyKey === args.data.idempotencyKey,
          );
          if (duplicate) {
            return Promise.reject(
              Object.assign(new Error('Unique constraint failed'), {
                code: 'P2002',
              }),
            );
          }
          const now = new Date();
          const row: AttemptRow = {
            id: randomUUID(),
            ...args.data,
            claimEpoch: 0,
            providerMessageId: null,
            subject: null,
            error: null,
            sentAt: null,
            createdAt: now,
            updatedAt: now,
          };
          attempts.push(row);
          return Promise.resolve({ id: row.id });
        },
        findFirst(args: AttemptFindFirstArgs): Promise<AttemptRow | null> {
          const row = attempts.find(
            (candidate) =>
              candidate.tenantId === args.where.tenantId &&
              candidate.idempotencyKey === args.where.idempotencyKey,
          );
          return Promise.resolve(row ? { ...row } : null);
        },
        updateMany(args: AttemptUpdateManyArgs): Promise<{ count: number }> {
          let count = 0;
          for (const row of attempts) {
            if (row.tenantId !== args.where.tenantId) continue;
            if (row.id !== args.where.id) continue;
            if (
              args.where.status !== undefined &&
              row.status !== args.where.status
            ) {
              continue;
            }
            if (
              args.where.claimEpoch !== undefined &&
              row.claimEpoch !== args.where.claimEpoch
            ) {
              continue;
            }
            Object.assign(row, args.data);
            row.updatedAt = new Date(row.updatedAt.getTime() + 1);
            count += 1;
          }
          return Promise.resolve({ count });
        },
      },
      emailSuppression: {
        findUnique(args: {
          where: { email: string };
        }): Promise<{ id: string } | null> {
          const row = suppressions.find(
            (candidate) => candidate.email === args.where.email,
          );
          return Promise.resolve(row ? { id: row.id } : null);
        },
        upsert(args: {
          where: { email: string };
          create: Omit<SuppressionRow, 'id'>;
          update: Partial<SuppressionRow>;
        }): Promise<SuppressionRow> {
          const existing = suppressions.find(
            (candidate) => candidate.email === args.where.email,
          );
          if (existing) {
            Object.assign(existing, args.update);
            return Promise.resolve({ ...existing });
          }
          const row: SuppressionRow = { id: randomUUID(), ...args.create };
          suppressions.push(row);
          return Promise.resolve({ ...row });
        },
      },
    };
    return database as unknown as PrismaService;
  }
}

function configStub(values: Record<string, string>): ConfigService {
  const stub = {
    get(key: string, fallback?: unknown) {
      return values[key] ?? fallback;
    },
  };
  return stub as unknown as ConfigService;
}

/**
 * Transporte controlado manualmente: cada send fica pendurado ate o teste
 * resolver/rejeitar — e como se simula um processo com o envio em voo.
 */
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

function buildService(options: {
  enabled: boolean;
  mailer?: MailerPort;
  database?: InMemoryMailDatabase;
}) {
  const database = options.database ?? new InMemoryMailDatabase();
  const prisma = database.asPrisma();
  const mailer = options.mailer ?? new FakeMailerAdapter();
  const config = configStub({
    MAIL_ENABLED: options.enabled ? 'true' : 'false',
    MAIL_FROM_ADDRESS: 'plataforma@exemplo.dev',
  });
  const suppression = new MailSuppressionService(prisma);
  const service = new MailService(prisma, config, mailer, suppression);
  return { service, database, mailer, suppression };
}

const TENANT_A = 'tenant-a';

function inviteInput(referenceId = 'token-1') {
  return {
    template: 'owner-invite' as const,
    tenantId: TENANT_A,
    recipient: 'Dona@Exemplo.dev',
    referenceId,
    // MONEY-01: o chamador resolve a regionalizacao; o template nao adivinha.
    regionalization: { locale: 'pt-BR', timeZone: 'America/Sao_Paulo' },
    data: {
      tenantName: 'Cantina da Alice',
      recipientName: 'Alice Prado',
      actionUrl: 'http://localhost:5173/auth/set-password#token=tok-secreto',
      expiresAt: new Date('2026-08-08T15:00:00Z'),
    },
  };
}

describe('MailService (MAIL-001)', () => {
  it('e default-off: sem MAIL_ENABLED registra SKIPPED_DISABLED e nao envia', async () => {
    const fake = new FakeMailerAdapter();
    const { service, database } = buildService({
      enabled: false,
      mailer: fake,
    });

    const outcome = await service.send(inviteInput());

    expect(outcome.status).toBe('SKIPPED_DISABLED');
    expect(fake.sentMessages).toHaveLength(0);
    expect(database.attempts).toHaveLength(1);
    expect(database.attempts[0].status).toBe('SKIPPED_DISABLED');
    // Desligado nem renderiza: nenhum subject vai para o journal.
    expect(database.attempts[0].subject).toBeNull();
  });

  it('consulta a suppression antes de todo envio, mesmo habilitado', async () => {
    const fake = new FakeMailerAdapter();
    const { service, database, suppression } = buildService({
      enabled: true,
      mailer: fake,
    });
    await suppression.suppress({
      email: 'dona@exemplo.dev',
      reason: 'BOUNCE',
      source: 'spec',
    });

    const outcome = await service.send(inviteInput());

    expect(outcome.status).toBe('SUPPRESSED');
    expect(fake.sentMessages).toHaveLength(0);
    expect(database.attempts[0].status).toBe('SUPPRESSED');
  });

  it('envia quando habilitado e journals SENT sem corpo nem actionUrl', async () => {
    const fake = new FakeMailerAdapter();
    const { service, database } = buildService({ enabled: true, mailer: fake });

    const outcome = await service.send(inviteInput());

    expect(outcome.status).toBe('SENT');
    expect(outcome.providerMessageId).toBe('fake-1');
    expect(fake.sentMessages).toHaveLength(1);
    // Destinatario normalizado antes do transporte e do journal.
    expect(fake.sentMessages[0].to).toBe('dona@exemplo.dev');

    const row = database.attempts[0];
    expect(row.status).toBe('SENT');
    expect(row.sentAt).not.toBeNull();
    expect(row.templateVersion).toBe(1);
    // O journal nunca guarda corpo/HTML/token: a serializacao inteira da
    // linha nao pode conter o link com o token de uso unico.
    expect(JSON.stringify(row)).not.toContain('tok-secreto');
    expect(row.subject).not.toContain('http');
  });

  it('deduplica pela chave (template, destinatario, referencia): um envio so', async () => {
    const fake = new FakeMailerAdapter();
    const { service, database } = buildService({ enabled: true, mailer: fake });

    const first = await service.send(inviteInput());
    const second = await service.send(inviteInput());

    expect(first.status).toBe('SENT');
    expect(second.status).toBe('DEDUPLICATED');
    expect(second.attemptId).toBe(first.attemptId);
    expect(second.providerMessageId).toBe(first.providerMessageId);
    expect(fake.sentMessages).toHaveLength(1);
    expect(database.attempts).toHaveLength(1);

    // Referencia nova = chave nova = envio novo.
    const third = await service.send(inviteInput('token-2'));
    expect(third.status).toBe('SENT');
    expect(fake.sentMessages).toHaveLength(2);
  });

  it('registra FAILED com erro e permite retry sem duplicar a linha', async () => {
    const fake = new FakeMailerAdapter();
    const { service, database } = buildService({ enabled: true, mailer: fake });
    fake.failNextWith(new Error('timeout do provedor'));

    const failed = await service.send(inviteInput());
    expect(failed.status).toBe('FAILED');
    expect(database.attempts[0].error).toContain('timeout');

    const retried = await service.send(inviteInput());
    expect(retried.status).toBe('SENT');
    expect(retried.attemptId).toBe(failed.attemptId);
    expect(database.attempts).toHaveLength(1);
    expect(database.attempts[0].error).toBeNull();
    expect(fake.sentMessages).toHaveLength(1);
  });

  it('mantem o teto de transporte estritamente menor que a janela de reclaim', () => {
    // Sem esta relacao, um send vivo poderia cruzar a janela e competir com o
    // processo que reivindicou o PENDING orfao: dois e-mails fisicos com uma
    // unica linha SENT no journal.
    expect(MAIL_SEND_TIMEOUT_MS).toBeLessThan(PENDING_STALE_MS);
  });

  it('aborta transporte pendurado no teto e journals FAILED', async () => {
    const mailer = new ManualMailer();
    const { service, database } = buildService({ enabled: true, mailer });
    jest.useFakeTimers();
    try {
      const pending = service.send(inviteInput());
      await jest.advanceTimersByTimeAsync(MAIL_SEND_TIMEOUT_MS + 1);
      const outcome = await pending;

      expect(outcome.status).toBe('FAILED');
      expect(database.attempts[0].status).toBe('FAILED');
      expect(database.attempts[0].error).toContain('teto');
      // O AbortSignal chega ao adapter e esta disparado: um provedor real
      // cancela o request em vez de entregar depois que o orquestrador
      // desistiu — e outra reivindicacao pode ja ter comecado.
      expect(mailer.pending).toHaveLength(1);
      expect(mailer.pending[0].message.signal.aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('processo lento que perdeu a reivindicacao vira SUPERSEDED e nao grava nada', async () => {
    const database = new InMemoryMailDatabase();
    const mailer = new ManualMailer();
    const { service } = buildService({ enabled: true, mailer, database });

    const slow = service.send(inviteInput());
    await waitFor(() => mailer.pending.length === 1);

    // O PENDING de A "envelhece" alem da janela: exatamente o cenario que o
    // reclaim assume ser um processo morto — mas A ainda esta vivo.
    database.attempts[0].updatedAt = new Date(
      Date.now() - PENDING_STALE_MS - 1,
    );

    const retry = service.send(inviteInput());
    await waitFor(() => mailer.pending.length === 2);
    mailer.pending[1].resolve({
      provider: 'manual',
      providerMessageId: 'retry-1',
    });
    const retryOutcome = await retry;
    expect(retryOutcome.status).toBe('SENT');
    expect(database.attempts[0].claimEpoch).toBe(1);

    // O send original resolve tarde demais: o finalize dele e cercado pela
    // epoca (0 != 1) e NAO sobrescreve o desfecho do vencedor.
    mailer.pending[0].resolve({
      provider: 'manual',
      providerMessageId: 'lento-1',
    });
    const slowOutcome = await slow;
    expect(slowOutcome.status).toBe('SUPERSEDED');
    expect(slowOutcome.providerMessageId).toBeNull();

    const row = database.attempts[0];
    expect(row.status).toBe('SENT');
    expect(row.providerMessageId).toBe('retry-1');
    expect(row.sentAt).not.toBeNull();
    expect(database.attempts).toHaveLength(1);
  });

  it('FAILED atrasado nao sobrescreve o SENT de quem o superou', async () => {
    const database = new InMemoryMailDatabase();
    const mailer = new ManualMailer();
    const { service } = buildService({ enabled: true, mailer, database });

    const slow = service.send(inviteInput());
    await waitFor(() => mailer.pending.length === 1);
    database.attempts[0].updatedAt = new Date(
      Date.now() - PENDING_STALE_MS - 1,
    );

    const retry = service.send(inviteInput());
    await waitFor(() => mailer.pending.length === 2);
    mailer.pending[1].resolve({
      provider: 'manual',
      providerMessageId: 'retry-2',
    });
    const retryOutcome = await retry;
    expect(retryOutcome.status).toBe('SENT');

    // A variante pior do achado: o send de A falha DEPOIS do SENT de B. Sem a
    // cerca, o FAILED tentaria sobrescrever a linha SENT sem limpar sentAt e
    // o CHECK de shape seria o unico guarda (erro cru de Prisma no caller).
    mailer.pending[0].reject(new Error('provedor caiu depois do vencedor'));
    const slowOutcome = await slow;
    expect(slowOutcome.status).toBe('SUPERSEDED');

    const row = database.attempts[0];
    expect(row.status).toBe('SENT');
    expect(row.sentAt).not.toBeNull();
    expect(row.error).toBeNull();
    expect(row.providerMessageId).toBe('retry-2');
  });

  it('falha ALTO quando habilitado sem provedor real (noop)', async () => {
    const { service, database } = buildService({
      enabled: true,
      mailer: new NoopMailer(),
    });

    const outcome = await service.send(inviteInput());

    expect(outcome.status).toBe('FAILED');
    expect(database.attempts[0].error).toContain('Nenhum provedor');
  });

  it('rejeita destinatario invalido e referencia vazia antes de tocar o journal', async () => {
    const { service, database } = buildService({ enabled: true });

    await expect(
      service.send({ ...inviteInput(), recipient: 'nao-e-email' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.send({ ...inviteInput(), referenceId: '   ' }),
    ).rejects.toThrow(BadRequestException);
    expect(database.attempts).toHaveLength(0);
  });

  it('deriva a chave de idempotencia de forma deterministica e por tenant', () => {
    const key = computeMailIdempotencyKey(
      TENANT_A,
      'owner-invite',
      'dona@exemplo.dev',
      'token-1',
    );
    expect(key).toHaveLength(64);
    expect(key).toBe(
      computeMailIdempotencyKey(
        TENANT_A,
        'owner-invite',
        'dona@exemplo.dev',
        'token-1',
      ),
    );
    expect(key).not.toBe(
      computeMailIdempotencyKey(
        'tenant-b',
        'owner-invite',
        'dona@exemplo.dev',
        'token-1',
      ),
    );
  });
});
