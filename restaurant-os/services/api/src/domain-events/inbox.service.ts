import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../observability/metrics.service';
import type {
  ConsumableIntegrationEvent,
  InboxDelivery,
  InboxProcessingResult,
} from './domain-events.types';

const CONSUMER_PATTERN = /^[a-z][a-z0-9._-]{2,127}$/;
const EVENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/;
const TOPIC_PATTERN = /^[A-Za-z0-9._-]{1,249}$/;
const TRANSACTION_MAX_WAIT_MS = 5_000;
const TRANSACTION_TIMEOUT_MS = 30_000;
const MAX_JSON_DEPTH = 64;
const MAX_JSON_NODES = 10_000;
const MAX_JSON_UTF8_BYTES = 1024 * 1024;

export class InvalidInboxDeliveryError extends Error {
  readonly code = 'INBOX_DELIVERY_INVALID';

  constructor() {
    super('Integration event delivery is invalid.');
    this.name = 'InvalidInboxDeliveryError';
  }
}

export class InboxEnvelopeConflictError extends Error {
  readonly code = 'INBOX_ENVELOPE_CONFLICT';

  constructor() {
    super('The event id was already observed with a different envelope.');
    this.name = 'InboxEnvelopeConflictError';
  }
}

export class InboxForeignKeyViolationError extends Error {
  readonly code = 'INBOX_FOREIGN_KEY_VIOLATION';

  constructor() {
    super('The Inbox receipt references an unknown tenant or branch.');
    this.name = 'InboxForeignKeyViolationError';
  }
}

class InboxReceiptCompletionError extends Error {
  readonly code = 'INBOX_RECEIPT_COMPLETION_FAILED';

  constructor() {
    super('The Inbox receipt could not be finalized.');
    this.name = 'InboxReceiptCompletionError';
  }
}

export type InboxHandler<TResult> = (
  tx: Prisma.TransactionClient,
  event: ConsumableIntegrationEvent,
) => Promise<TResult>;

/**
 * Entrega semantica effectively-once para efeitos confirmados no mesmo
 * PostgreSQL, por consumer/eventId, mesmo quando o transporte redeliver.
 *
 * O handler DEVE usar somente o TransactionClient recebido. Chamadas HTTP,
 * e-mail ou qualquer efeito externo devem virar um novo outbox no mesmo tx;
 * nenhum banco consegue desfazer um efeito externo depois de um rollback.
 */
@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  async process<TResult>(
    input: InboxDelivery,
    handler: InboxHandler<TResult>,
  ): Promise<InboxProcessingResult<TResult>> {
    const delivery = normalizeDelivery(input);
    const envelopeHash = fingerprintInboxDelivery(delivery);
    const startedAt = process.hrtime.bigint();

    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          // O lock e transacional e compartilhado por todas as replicas. Uma
          // concorrente espera o commit/rollback e so entao decide se executa.
          const lockIdentity = JSON.stringify([
            delivery.consumer,
            delivery.event.id,
          ]);
          await tx.$queryRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
          );

          // O lookup e sempre local ao tenant do envelope. A unicidade global
          // consumer/eventId continua serializada pelo advisory lock e pelo
          // indice, mas um caller de B nunca enumera o recibo que ja existe em
          // A. Nesse caso o INSERT abaixo recebe P2002 e o converte no mesmo
          // conflito de envelope sem revelar nenhuma linha estrangeira.
          const existing = await tx.inboxMessage.findFirst({
            where: {
              consumer: delivery.consumer,
              eventId: delivery.event.id,
              tenantId: delivery.event.tenantId,
            },
            select: {
              id: true,
              tenantId: true,
              branchId: true,
              envelopeHash: true,
              processedAt: true,
            },
          });

          if (existing) {
            if (!sameEnvelope(existing, delivery, envelopeHash)) {
              throw new InboxEnvelopeConflictError();
            }
            return {
              outcome: 'duplicate' as const,
              receiptId: existing.id,
              processedAt: existing.processedAt,
            };
          }

          const receipt = await createInboxReceipt(tx, delivery, envelopeHash);

          // O INSERT valida tenant/filial/unique antes de qualquer handler. O
          // efeito continua obrigado a usar somente este TransactionClient.
          const handlerResult = await handler(tx, delivery.event);
          // Um relogio so decide a ordem dos carimbos: o do PostgreSQL. Sob
          // driver adapter (Prisma 7 + adapter-pg), o @default(now()) de
          // receivedAt e preenchido NO CLIENTE — o INSERT do receipt carrega o
          // relogio do container do worker — enquanto esta conclusao roda com
          // o relogio do banco. Bastava o app adiantar milissegundos sobre o
          // Postgres para clock_timestamp() ficar atras de receivedAt e TODA
          // conclusao morrer com 23514 (InboxMessage_processing_timestamps):
          // foi o crash-loop de producao em orders.v1 p1 offset 127. GREATEST
          // mantem o banco como autoridade e garante processedAt >= receivedAt
          // por construcao, inclusive sob skew persistente ou passo de NTP.
          const [completion] = await tx.$queryRaw<
            Array<{ processedAt: Date }>
          >(Prisma.sql`
            UPDATE "InboxMessage"
            SET "processedAt" = GREATEST("receivedAt", clock_timestamp())
            WHERE "id" = ${receipt.id}
              AND "tenantId" = ${delivery.event.tenantId}
            RETURNING "processedAt"
          `);
          if (!(completion?.processedAt instanceof Date)) {
            throw new InboxReceiptCompletionError();
          }

          return {
            outcome: 'processed' as const,
            receiptId: receipt.id,
            processedAt: completion.processedAt,
            result: handlerResult,
          };
        },
        {
          maxWait: TRANSACTION_MAX_WAIT_MS,
          timeout: TRANSACTION_TIMEOUT_MS,
        },
      );

      this.metrics.observeInboxDelivery(
        delivery.consumer,
        result.outcome,
        elapsedSeconds(startedAt),
      );
      return result;
    } catch (error) {
      const conflict = error instanceof InboxEnvelopeConflictError;
      this.metrics.observeInboxDelivery(
        delivery.consumer,
        conflict ? 'conflict' : 'failed',
        elapsedSeconds(startedAt),
      );
      if (conflict) {
        this.logger.warn(
          `inbox_envelope_conflict consumer=${delivery.consumer} eventRef=${sha256(delivery.event.id).slice(0, 16)}`,
        );
      }
      throw error;
    }
  }
}

type StoredEnvelopeIdentity = {
  tenantId: string;
  branchId: string | null;
  envelopeHash: string;
};

function sameEnvelope(
  stored: StoredEnvelopeIdentity,
  delivery: InboxDelivery,
  envelopeHash: string,
) {
  return (
    stored.tenantId === delivery.event.tenantId &&
    stored.branchId === delivery.event.branchId &&
    stored.envelopeHash === envelopeHash
  );
}

function normalizeDelivery(input: InboxDelivery): InboxDelivery {
  if (!input || typeof input !== 'object' || !input.event) invalid();
  assertPattern(input.consumer, CONSUMER_PATTERN);
  assertPattern(input.topic, TOPIC_PATTERN);
  assertText(input.partitionKey, 512);

  const event = input.event;
  assertPattern(event.id, EVENT_ID_PATTERN);
  if (event.deliveryId !== undefined) {
    assertPattern(event.deliveryId, EVENT_ID_PATTERN);
  }
  if (
    event.identityVersion !== undefined &&
    event.identityVersion !== 'event-store-v1' &&
    event.identityVersion !== 'delivery-v1'
  ) {
    invalid();
  }
  if (event.envelopeVersion !== undefined && event.envelopeVersion !== 2) {
    invalid();
  }
  assertText(event.tenantId, 191);
  if (event.branchId !== null) assertText(event.branchId, 191);
  assertText(event.eventType, 191);
  assertText(event.aggregateType, 191);
  assertText(event.aggregateId, 512);
  if (!Number.isSafeInteger(event.eventVersion) || event.eventVersion <= 0) {
    invalid();
  }

  const createdAt = new Date(event.createdAt);
  if (!Number.isFinite(createdAt.getTime())) invalid();
  canonicalJson(event.payload);
  canonicalJson(event.metadata);

  return {
    consumer: input.consumer,
    topic: input.topic,
    partitionKey: input.partitionKey,
    event: {
      ...event,
      payload: cloneJson(event.payload),
      metadata: cloneJson(event.metadata),
      createdAt: createdAt.toISOString(),
    },
  };
}

export function fingerprintInboxDelivery(delivery: InboxDelivery) {
  return sha256(
    canonicalJson({
      topic: delivery.topic,
      partitionKey: delivery.partitionKey,
      event: delivery.event,
    }),
  );
}

function canonicalJson(value: Prisma.JsonValue): string {
  assertJsonBudget(value);
  return canonicalJsonUnchecked(value);
}

function canonicalJsonUnchecked(value: Prisma.JsonValue): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid();
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonUnchecked(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype = Reflect.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) invalid();
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalJsonUnchecked(value[key] as Prisma.JsonValue)}`,
      )
      .join(',')}}`;
  }
  invalid();
}

function assertJsonBudget(root: Prisma.JsonValue) {
  const stack: Array<{ value: unknown; depth: number }> = [
    { value: root, depth: 0 },
  ];
  let nodes = 0;
  let utf8Bytes = 0;

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || current.depth > MAX_JSON_DEPTH) invalid();
    nodes += 1;
    utf8Bytes += 8;
    if (nodes > MAX_JSON_NODES || utf8Bytes > MAX_JSON_UTF8_BYTES) invalid();

    const value = current.value;
    if (value === null || typeof value === 'boolean') continue;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) invalid();
      continue;
    }
    if (typeof value === 'string') {
      utf8Bytes += Buffer.byteLength(value, 'utf8');
      if (utf8Bytes > MAX_JSON_UTF8_BYTES) invalid();
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        stack.push({ value: item, depth: current.depth + 1 });
      }
      continue;
    }
    if (typeof value !== 'object') invalid();
    const prototype = Reflect.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) invalid();
    for (const [key, item] of Object.entries(value)) {
      utf8Bytes += Buffer.byteLength(key, 'utf8');
      if (utf8Bytes > MAX_JSON_UTF8_BYTES) invalid();
      stack.push({ value: item, depth: current.depth + 1 });
    }
  }
}

function cloneJson(value: Prisma.JsonValue): Prisma.JsonValue {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => cloneJson(item));
  const clone: Prisma.JsonObject = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) invalid();
    clone[key] = cloneJson(item);
  }
  return clone;
}

function assertPattern(value: unknown, pattern: RegExp) {
  if (typeof value !== 'string' || !pattern.test(value)) invalid();
}

function assertText(value: unknown, maximumLength: number) {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > maximumLength ||
    value.trim() !== value
  ) {
    invalid();
  }
}

function invalid(): never {
  throw new InvalidInboxDeliveryError();
}

function isPrismaForeignKeyViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return 'code' in error && (error as { code?: unknown }).code === 'P2003';
}

function isInboxIdentityUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    code?: unknown;
    meta?: {
      modelName?: unknown;
      table?: unknown;
      target?: unknown;
      driverAdapterError?: {
        cause?: {
          kind?: unknown;
          originalCode?: unknown;
          table?: unknown;
          constraint?: { fields?: unknown; index?: unknown };
        };
      };
    };
  };
  if (candidate.code !== 'P2002') return false;
  const meta = candidate.meta;
  if (!meta || typeof meta !== 'object') return false;
  const adapterError = meta.driverAdapterError;
  if (
    adapterError !== undefined &&
    (!adapterError || typeof adapterError !== 'object')
  ) {
    return false;
  }
  const cause = adapterError?.cause;
  if (cause !== undefined && (!cause || typeof cause !== 'object'))
    return false;
  if (
    [meta.modelName, meta.table, cause?.table].some(
      (name) => name !== undefined && name !== 'InboxMessage',
    ) ||
    (cause?.kind !== undefined && cause.kind !== 'UniqueConstraintViolation') ||
    (cause?.originalCode !== undefined && cause.originalCode !== '23505')
  ) {
    return false;
  }

  let identified = false;
  if (meta.target !== undefined) {
    if (!isInboxIdentityFields(meta.target)) return false;
    identified = true;
  }
  const constraint = cause?.constraint;
  if (constraint !== undefined) {
    if (!constraint || typeof constraint !== 'object') return false;
    const hasFields = constraint.fields !== undefined;
    const hasIndex = constraint.index !== undefined;
    // Sao variantes exclusivas do adapter. Nao ignore metadados conflitantes.
    if (hasFields === hasIndex) return false;
    if (hasFields && !isInboxIdentityFields(constraint.fields)) return false;
    // adapter-pg 7.10 prefere o nome fisico do indice ao detail com campos.
    // Aceite apenas a unique global criada pela migration transactional_inbox.
    if (hasIndex && constraint.index !== 'InboxMessage_consumer_eventId_key') {
      return false;
    }
    identified = true;
  }
  return identified;
}

function isInboxIdentityFields(target: unknown): boolean {
  if (!Array.isArray(target) || target.length !== 2) return false;
  // adapter-pg 7.8 extrai os nomes do detail do PostgreSQL. Identificadores
  // camelCase podem chegar quoted (`"eventId"`); normalize apenas essas aspas
  // de identificador, sem aceitar alvo adicional ou nome aproximado.
  const fields = target.map((field) =>
    typeof field === 'string' ? field.replace(/^"(.*)"$/, '$1') : null,
  );
  return fields.includes('consumer') && fields.includes('eventId');
}

async function createInboxReceipt(
  tx: Prisma.TransactionClient,
  delivery: InboxDelivery,
  envelopeHash: string,
): Promise<{ id: string }> {
  try {
    return await tx.inboxMessage.create({
      data: {
        tenantId: delivery.event.tenantId,
        branchId: delivery.event.branchId,
        consumer: delivery.consumer,
        eventId: delivery.event.id,
        envelopeHash,
      },
      select: { id: true },
    });
  } catch (error) {
    // O target consumer/eventId (validado nos metadados do adapter) e a
    // identidade global serializada pelo lock. Nao mascara uma P2002 de outra
    // constraint, como uma colisao do UUID primario gerado pelo banco.
    if (isInboxIdentityUniqueViolation(error)) {
      throw new InboxEnvelopeConflictError();
    }
    // P2003 neste callsite so pode vir das FKs tenant/branch do receipt. Um
    // P2003 do handler nao passa por este catch e permanece retryable.
    if (isPrismaForeignKeyViolation(error)) {
      throw new InboxForeignKeyViolationError();
    }
    throw error;
  }
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function elapsedSeconds(startedAt: bigint) {
  return Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
}
