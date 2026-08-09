import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IdempotencyKeyStatus, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';

const MAX_AMBIGUOUS_KEYS_PER_TENANT = 10_000;
const DEFAULT_COMMAND_LEASE_MS = 15 * 60_000;
const PERMANENT_IDEMPOTENCY_EXPIRY = new Date('9999-12-31T23:59:59.999Z');
const RECONCILED_OUTCOME = 'RECONCILED_NO_REEXECUTE';
const RECONCILED_RESPONSE = {
  _idempotencyOutcome: RECONCILED_OUTCOME,
} as const;

type IdempotencyRunOptions<TResult> = {
  tenantId: string;
  branchId?: string | null;
  scope: string;
  key: string;
  request: unknown;
  ttlMs?: number;
  expiresAt?: Date;
  leaseMs?: number;
  resourceType?: string;
  resourceId?: string;
  serializeResult?: (result: TResult) => unknown;
  replayResult?: (stored: unknown) => Promise<TResult>;
  recoverResult?: (
    command: IdempotencyCommandContext,
  ) => Promise<{ result: TResult } | null>;
  handler: (command: IdempotencyCommandContext) => Promise<TResult>;
};

export type IdempotencyCommandContext = { id: string };

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<TResult>(
    options: IdempotencyRunOptions<TResult>,
  ): Promise<TResult> {
    const requestHash = this.hash(options.request);
    const now = new Date();
    const expiresAt = options.expiresAt
      ? new Date(options.expiresAt)
      : new Date(now.getTime() + (options.ttlMs ?? 24 * 60 * 60_000));
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now) {
      throw new BadRequestException('Expiracao de idempotencia invalida.');
    }
    const leaseMs = options.leaseMs ?? DEFAULT_COMMAND_LEASE_MS;
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1_000) {
      throw new BadRequestException('Lease de idempotencia invalido.');
    }
    const leaseExpiresAt = new Date(
      Math.min(expiresAt.getTime(), now.getTime() + leaseMs),
    );

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        tenantId_scope_key: {
          tenantId: options.tenantId,
          scope: options.scope,
          key: options.key,
        },
      },
    });

    if (existing) {
      if (existing.requestHash && existing.requestHash !== requestHash) {
        throw new BadRequestException(
          'Chave de idempotencia reutilizada com payload diferente.',
        );
      }

      if (existing.status === IdempotencyKeyStatus.COMPLETED) {
        if (isReconciledResponse(existing.response)) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_RECONCILED_NO_RETRY',
            message:
              'O resultado deste comando foi reconciliado sem reexecução. Use uma nova chave somente após verificar o recurso.',
          });
        }
        return options.replayResult
          ? options.replayResult(existing.response)
          : (existing.response as TResult);
      }

      const recovered = options.recoverResult
        ? await options.recoverResult({ id: existing.id })
        : null;
      if (recovered) {
        await this.finalizeRecovered(options, existing.id, recovered.result);
        return recovered.result;
      }

      // Um wrapper HTTP generico nao participa da transacao de dominio. Depois
      // que a chave foi adquirida, qualquer ausencia de resposta COMPLETED e
      // ambigua: o efeito pode ter confirmado antes de um crash. Reexecutar uma
      // chave expirada/FAILED poderia duplicar o recurso, portanto a liberacao
      // exige reconciliacao explicita ou um journal transacional do dominio.
      throw new ConflictException({
        code:
          existing.status === IdempotencyKeyStatus.IN_PROGRESS &&
          this.leaseIsActive(existing, now)
            ? 'IDEMPOTENCY_COMMAND_PENDING'
            : 'IDEMPOTENCY_OUTCOME_UNKNOWN',
        message:
          'O comando ja foi aceito e nao pode ser reexecutado automaticamente. Consulte o recurso ou reconcilie a operacao.',
      });
    } else {
      let commandId: string;
      try {
        commandId = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`idempotency-admission:${options.tenantId}`}, 0)) IS NULL AS "locked"`,
          );
          const ambiguous = await tx.idempotencyKey.count({
            where: {
              tenantId: options.tenantId,
              status: {
                in: [
                  IdempotencyKeyStatus.IN_PROGRESS,
                  IdempotencyKeyStatus.FAILED,
                ],
              },
            },
          });
          if (ambiguous >= MAX_AMBIGUOUS_KEYS_PER_TENANT) {
            throw new HttpException(
              {
                code: 'IDEMPOTENCY_AMBIGUOUS_LIMIT_REACHED',
                message:
                  'O tenant atingiu o limite de comandos com resultado desconhecido. Reconcilie as operacoes antes de criar novas chaves.',
              },
              HttpStatus.TOO_MANY_REQUESTS,
            );
          }
          const created = await tx.idempotencyKey.create({
            data: {
              tenantId: options.tenantId,
              branchId: options.branchId ?? null,
              scope: options.scope,
              key: options.key,
              requestHash,
              expiresAt,
              leaseExpiresAt,
              lockedAt: now,
              resourceType: options.resourceType ?? null,
              resourceId: options.resourceId ?? null,
            },
            select: { id: true },
          });
          return created.id;
        });
      } catch (error) {
        if (this.isUniqueViolation(error)) {
          return this.run(options);
        }
        throw error;
      }

      // Mesmo uma excecao pode acontecer depois de um commit de dominio (por
      // exemplo, durante auditoria/realtime). Manter IN_PROGRESS e a unica
      // escolha generica que nao transforma uma falha de resposta em duplicata.
      const result = await options.handler({ id: commandId });

      await this.finalizeNew(options, commandId, result);
      return result;
    }
  }

  /**
   * Lista somente metadados operacionais. Chave, payload e resposta nunca saem
   * do banco; a confirmação é vinculada ao estado observado para evitar que um
   * operador reconcilie outra linha por engano.
   */
  /**
   * QUANTO FALTA PARA O TETO DE COMANDOS AMBIGUOS DESTA CONTA.
   *
   * POR QUE ISTO PRECISOU EXISTIR. `MAX_AMBIGUOUS_KEYS_PER_TENANT` e um teto
   * duro: alcancado, `run()` recusa QUALQUER comando idempotente novo do tenant
   * com 429 — inclusive `bill.register-payment`. O restaurante para de receber
   * pagamento.
   *
   * O desenho esta certo onde importa. Uma chave ambigua nao pode ser reusada,
   * porque ninguem sabe se o efeito aconteceu; reusar duplicaria recurso. E o
   * dreno existe: `reconcileAmbiguous` marca COMPLETED, com step-up e auditoria.
   *
   * O que faltava era ENXERGAR. O contador so sobe sozinho — a retencao nunca
   * poda IN_PROGRESS/FAILED (retention-policy.ts exige `status = 'COMPLETED'`)
   * — e nada avisava. Medido no banco local em 09/08/2026: 68 linhas
   * nao-COMPLETED, 100% delas com escopo `http:`, todas nascidas de 4xx comuns
   * do caminho HTTP generico. O primeiro sinal do teto seria o caixa nao
   * conseguindo fechar conta, e ninguem liga um 429 no pagamento a um numero
   * que ninguem mede.
   *
   * Este metodo nao muda semantica nenhuma: so LE. Quem transforma o numero em
   * aviso e o motor de alertas.
   */
  async ambiguousLoad(
    tenantId: string,
    branchId?: string | null,
  ): Promise<{ count: number; limit: number; ratio: number }> {
    // O teto e cobrado por TENANT INTEIRO (ver a contagem em `run`), entao a
    // carga tambem e do tenant. `branchId` so restringe quando o chamador quer
    // saber de onde vem — nunca muda o denominador, senao o aviso mediria uma
    // coisa e o bloqueio outra.
    const count = await this.prisma.idempotencyKey.count({
      where: {
        tenantId,
        ...(branchId ? { branchId } : {}),
        status: {
          in: [IdempotencyKeyStatus.IN_PROGRESS, IdempotencyKeyStatus.FAILED],
        },
      },
    });
    return {
      count,
      limit: MAX_AMBIGUOUS_KEYS_PER_TENANT,
      ratio: count / MAX_AMBIGUOUS_KEYS_PER_TENANT,
    };
  }

  async listAmbiguous(tenantId: string, branchId: string, limit = 50) {
    const take = Math.min(Math.max(Math.trunc(limit), 1), 100);
    const rows = await this.prisma.idempotencyKey.findMany({
      where: {
        tenantId,
        branchId,
        status: {
          in: [IdempotencyKeyStatus.IN_PROGRESS, IdempotencyKeyStatus.FAILED],
        },
      },
      select: {
        id: true,
        branchId: true,
        scope: true,
        key: true,
        requestHash: true,
        status: true,
        resourceType: true,
        resourceId: true,
        expiresAt: true,
        leaseExpiresAt: true,
        lockedAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
    });
    const linkedPayments = rows.length
      ? await this.prisma.externalPaymentRecord.findMany({
          where: {
            tenantId,
            branchId,
            idempotencyKeyId: { in: rows.map((row) => row.id) },
          },
          select: {
            id: true,
            billId: true,
            idempotencyKeyId: true,
            createdAt: true,
          },
        })
      : [];
    const paymentByCommand = new Map(
      linkedPayments
        .filter(
          (payment): payment is typeof payment & { idempotencyKeyId: string } =>
            Boolean(payment.idempotencyKeyId),
        )
        .map((payment) => [payment.idempotencyKeyId, payment]),
    );
    return rows.map((row) => {
      const keyFingerprint = this.fingerprint(row.key);
      const linkedPayment = paymentByCommand.get(row.id);
      return {
        id: row.id,
        branchId: row.branchId,
        scope: row.scope,
        status: row.status,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        expiresAt: row.expiresAt,
        leaseExpiresAt: this.effectiveLeaseExpiry(row),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        linkedEffect: linkedPayment
          ? {
              type: 'ExternalPaymentRecord' as const,
              id: linkedPayment.id,
              billId: linkedPayment.billId,
              createdAt: linkedPayment.createdAt,
            }
          : null,
        keyFingerprint,
        confirmation: reconciliationConfirmation(
          row.id,
          row.status,
          keyFingerprint,
          row.requestHash,
        ),
      };
    });
  }

  /**
   * Fecha uma chave ambígua sem liberar reexecução. A linha vira COMPLETED com
   * um sentinel sem PII e fica permanente; retries da mesma chave recebem 409.
   */
  async reconcileAmbiguous(input: {
    tenantId: string;
    branchId: string;
    actorId: string;
    id: string;
    confirmation: string;
    reason: string;
  }) {
    const reason = input.reason.trim();
    if (reason.length < 10 || reason.length > 500) {
      throw new BadRequestException(
        'O motivo da reconciliação deve ter entre 10 e 500 caracteres.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`idempotency-reconcile:${input.tenantId}:${input.branchId}`}, 0)) IS NULL AS "locked"`,
      );
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id"
          FROM "IdempotencyKey"
          WHERE "id" = ${input.id}
            AND "tenantId" = ${input.tenantId}
            AND "branchId" = ${input.branchId}
          FOR UPDATE`,
      );
      if (locked.length !== 1) {
        throw new NotFoundException('Comando idempotente nao encontrado.');
      }
      const command = await tx.idempotencyKey.findFirst({
        where: {
          id: input.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
        },
      });
      if (!command) {
        throw new NotFoundException('Comando idempotente não encontrado.');
      }
      const keyFingerprint = this.fingerprint(command.key);
      const expected = reconciliationConfirmation(
        command.id,
        command.status,
        keyFingerprint,
        command.requestHash,
      );
      if (input.confirmation !== expected) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_RECONCILIATION_STALE',
          message:
            'A confirmação não corresponde ao estado atual. Recarregue a lista antes de reconciliar.',
        });
      }
      const linkedPayment = await tx.externalPaymentRecord.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          idempotencyKeyId: command.id,
        },
        select: { id: true, billId: true, createdAt: true },
      });
      if (command.status === IdempotencyKeyStatus.COMPLETED) {
        if (isReconciledResponse(command.response)) {
          if (linkedPayment) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_RECONCILIATION_EFFECT_CONFLICT',
              message:
                'O comando foi encerrado sem efeito, mas existe um pagamento vinculado. Escale para investigacao antes de qualquer nova tentativa.',
            });
          }
          return {
            id: command.id,
            status: 'RECONCILED' as const,
            duplicate: true,
          };
        }
        throw new ConflictException({
          code: 'IDEMPOTENCY_ALREADY_COMPLETED',
          message: 'O comando já possui uma resposta concluída.',
        });
      }
      if (
        command.status === IdempotencyKeyStatus.IN_PROGRESS &&
        this.leaseIsActive(command, new Date())
      ) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_COMMAND_STILL_PENDING',
          message:
            'O lease do comando ainda está ativo. Aguarde a expiração antes da reconciliação manual.',
        });
      }

      const recoveredResponse = linkedPayment
        ? { billId: linkedPayment.billId }
        : RECONCILED_RESPONSE;
      const updated = await tx.idempotencyKey.updateMany({
        where: {
          id: command.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
          status: {
            in: [IdempotencyKeyStatus.IN_PROGRESS, IdempotencyKeyStatus.FAILED],
          },
        },
        data: {
          status: IdempotencyKeyStatus.COMPLETED,
          response: recoveredResponse,
          resourceType: linkedPayment ? 'Bill' : command.resourceType,
          resourceId: linkedPayment ? linkedPayment.billId : command.resourceId,
          expiresAt: PERMANENT_IDEMPOTENCY_EXPIRY,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_RECONCILIATION_RACE',
          message:
            'O comando mudou durante a reconciliação. Recarregue o estado.',
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          branchId: command.branchId,
          userId: input.actorId,
          action: 'idempotency.command_reconciled',
          entity: 'IdempotencyKey',
          entityId: command.id,
          metadata: {
            scope: command.scope,
            previousStatus: command.status,
            keyFingerprint,
            resourceType: command.resourceType,
            resourceId: command.resourceId,
            reconciliationOutcome: linkedPayment
              ? 'RECOVERED_LINKED_EFFECT'
              : RECONCILED_OUTCOME,
            linkedPaymentId: linkedPayment?.id ?? null,
            linkedBillId: linkedPayment?.billId ?? null,
            reason,
          },
        },
      });
      return {
        id: command.id,
        status: linkedPayment
          ? ('RECOVERED' as const)
          : ('RECONCILED' as const),
        duplicate: false,
        ...(linkedPayment
          ? {
              resourceType: 'Bill' as const,
              resourceId: linkedPayment.billId,
            }
          : {}),
      };
    });
  }

  private async finalizeNew<TResult>(
    options: IdempotencyRunOptions<TResult>,
    commandId: string,
    result: TResult,
  ) {
    await this.finalizeResult(options, commandId, result, [
      IdempotencyKeyStatus.IN_PROGRESS,
    ]);
  }

  private async finalizeRecovered<TResult>(
    options: IdempotencyRunOptions<TResult>,
    commandId: string,
    result: TResult,
  ) {
    await this.finalizeResult(options, commandId, result, [
      IdempotencyKeyStatus.IN_PROGRESS,
      IdempotencyKeyStatus.FAILED,
    ]);
  }

  private async finalizeResult<TResult>(
    options: IdempotencyRunOptions<TResult>,
    commandId: string,
    result: TResult,
    acceptedStatuses: IdempotencyKeyStatus[],
  ) {
    const stored = options.serializeResult
      ? options.serializeResult(result)
      : result;
    try {
      const finalized = await this.prisma.idempotencyKey.updateMany({
        where: {
          id: commandId,
          tenantId: options.tenantId,
          scope: options.scope,
          key: options.key,
          status: { in: acceptedStatuses },
        },
        data: {
          status: IdempotencyKeyStatus.COMPLETED,
          response: this.toJson(stored),
          resourceType: options.resourceType ?? undefined,
          resourceId: options.resourceId ?? undefined,
        },
      });
      if (finalized.count === 1) return;

      // Uma reconciliacao pode concluir a mesma linha enquanto o request
      // original esta retornando. Aceitamos apenas um outcome real; o sentinel
      // sem efeito nunca pode esconder um journal financeiro ja confirmado.
      const current = await this.prisma.idempotencyKey.findFirst({
        where: {
          id: commandId,
          tenantId: options.tenantId,
          scope: options.scope,
          key: options.key,
        },
        select: { status: true, response: true },
      });
      if (
        current?.status === IdempotencyKeyStatus.COMPLETED &&
        !isReconciledResponse(current.response)
      ) {
        return;
      }
      throw new Error('Idempotency result was not finalized');
    } catch {
      throw new ServiceUnavailableException({
        code: 'IDEMPOTENCY_OUTCOME_UNKNOWN',
        message:
          'O efeito pode ter sido confirmado, mas a resposta idempotente nao foi finalizada. Repita com a mesma chave para recuperar o resultado.',
      });
    }
  }

  private leaseIsActive(
    command: {
      expiresAt: Date;
      leaseExpiresAt?: Date | null;
      lockedAt?: Date | null;
    },
    now: Date,
  ) {
    return this.effectiveLeaseExpiry(command) > now;
  }

  private effectiveLeaseExpiry(command: {
    expiresAt: Date;
    leaseExpiresAt?: Date | null;
    lockedAt?: Date | null;
  }) {
    const explicitLease = command.leaseExpiresAt
      ? new Date(command.leaseExpiresAt)
      : null;
    if (explicitLease && Number.isFinite(explicitLease.getTime())) {
      return explicitLease;
    }

    const retentionExpiry = new Date(command.expiresAt);
    const lockedAt = command.lockedAt ? new Date(command.lockedAt) : null;
    if (lockedAt && Number.isFinite(lockedAt.getTime())) {
      return new Date(
        Math.min(
          retentionExpiry.getTime(),
          lockedAt.getTime() + DEFAULT_COMMAND_LEASE_MS,
        ),
      );
    }
    // Compatibilidade conservadora com linhas/test doubles legados sem
    // lockedAt. Em producao, lockedAt e obrigatorio desde a tabela original.
    return retentionExpiry;
  }

  private hash(value: unknown) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }

  private fingerprint(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private isUniqueViolation(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }
}

export function reconciliationConfirmation(
  id: string,
  status: IdempotencyKeyStatus,
  keyFingerprint: string,
  requestHash: string | null,
): string {
  return [
    'RECONCILE_IDEMPOTENCY',
    id,
    status,
    keyFingerprint,
    requestHash ?? 'NO_REQUEST_HASH',
  ].join('|');
}

function isReconciledResponse(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>)._idempotencyOutcome ===
      RECONCILED_OUTCOME,
  );
}
