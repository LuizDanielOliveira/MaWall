import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IdempotencyKeyStatus, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import {
  createCommandFingerprint,
  type CommandFingerprintOptions,
} from './canonical-command-fingerprint';
import {
  decodeIdempotencyCommandReceipt,
  encodeIdempotencyCommandReceipt,
} from './idempotency-command-receipt';
import {
  decideKernelJournal,
  type KernelJournalStatus,
} from './idempotency-kernel-state';
import { requireIdempotencyKey } from './idempotency-key';

const MAX_AMBIGUOUS_KEYS_PER_TENANT = 10_000;
const DEFAULT_COMMAND_LEASE_MS = 15 * 60_000;
const DEFAULT_KERNEL_LEASE_MS = 30_000;
const DEFAULT_KERNEL_WAIT_MS = 5_000;
const DEFAULT_KERNEL_POLL_MS = 25;
const DEFAULT_KERNEL_TRANSACTION_TIMEOUT_MS = 30_000;
const PERMANENT_IDEMPOTENCY_EXPIRY = new Date('9999-12-31T23:59:59.999Z');
const KERNEL_RETRYABLE_STATUS = IdempotencyKeyStatus.FAILED;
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

export type TransactionalIdempotencyCommandContext = {
  id: string;
  attempt: number;
  leaseOwner: string;
  tx: Prisma.TransactionClient;
  /**
   * Escopo REAL da linha de journal que este comando esta segurando. O kernel
   * particiona o escopo declarado por filial (`branch:<id>:<scope>`), portanto
   * um handler que precise reler a propria linha NAO pode reescrever esse nome
   * a mao: quem sabe o escopo gravado e quem gravou. Em 15/08/2026 essa copia
   * literal no dominio ficou defasada e derrubou 100% dos pagamentos com 409.
   */
  journalScope: string;
};

export type TransactionalIdempotencyRunOptions<TResult> =
  CommandFingerprintOptions & {
    tenantId: string;
    branchId?: string | null;
    actorId?: string | null;
    scope: string;
    key: string;
    request: unknown;
    receiptVersion?: number;
    expiresAt?: Date;
    leaseMs?: number;
    waitTimeoutMs?: number;
    pollIntervalMs?: number;
    transactionTimeoutMs?: number;
    resourceType?: string;
    resourceId?: string;
    serializeResult?: (result: TResult) => unknown;
    replayResult?: (stored: unknown) => TResult | Promise<TResult>;
    /**
     * Politica que governa somente uma NOVA execucao (ou retry de FAILED).
     * Roda depois de identificar fingerprint/replay, mas antes de criar ou
     * reclamar a linha do journal. Assim uma capability fechada nao deixa
     * journal residual e tambem nao bloqueia o recibo COMPLETED de dinheiro
     * que ja aconteceu.
     */
    executePrecondition?: () => void | Promise<void>;
    handler: (
      command: TransactionalIdempotencyCommandContext,
    ) => Promise<TResult>;
  };

type KernelJournalRow = {
  id: string;
  tenantId: string;
  branchId: string | null;
  scope: string;
  key: string;
  requestHash: string | null;
  fingerprintVersion: number | null;
  receiptVersion: number | null;
  status: KernelJournalStatus;
  response: unknown;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  attemptCount: number;
};

type KernelJournalDelegate = {
  findFirst(args: unknown): Promise<KernelJournalRow | null>;
  create(args: unknown): Promise<KernelJournalRow>;
  updateMany(args: unknown): Promise<{ count: number }>;
};

type KernelAttemptResult<TResult> =
  | {
      outcome: 'RESULT';
      result: TResult;
      afterCommit: Array<() => void | Promise<void>>;
    }
  | { outcome: 'WAIT'; leaseExpiresAt: Date | null };

type KernelFailureMarker = {
  commandId: string;
  leaseOwner: string;
  attempt: number;
};

type NormalizedTransactionalOptions<TResult> = {
  tenantId: string;
  branchId: string | null;
  actorId: string | null;
  scope: string;
  key: string;
  request: unknown;
  unorderedArrayPaths?: readonly string[];
  receiptVersion: number;
  expiresAt: Date;
  leaseMs: number;
  waitTimeoutMs: number;
  pollIntervalMs: number;
  transactionTimeoutMs: number;
  resourceType: string | null;
  resourceId: string | null;
  serializeResult: (result: TResult) => unknown;
  replayResult: (stored: unknown) => TResult | Promise<TResult>;
  executePrecondition: () => void | Promise<void>;
  handler: (
    command: TransactionalIdempotencyCommandContext,
  ) => Promise<TResult>;
};

export type IdempotencyCommandContext = { id: string };

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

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
              fingerprintVersion: null,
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
   * Kernel transacional para comandos criticos.
   *
   * O advisory lock compartilha a identidade entre replicas. Dentro da mesma
   * transacao, a linha e bloqueada, o handler recebe o `tx`, o efeito e criado,
   * e o recibo passa a COMPLETED. Se qualquer passo falhar, efeito e conclusao
   * sofrem rollback juntos; apenas FAILED versionado e gravado depois. O valor
   * do enum continua legivel pelo N-1; fingerprintVersion separa este marcador
   * retryable de um FAILED legado com resultado ambiguo.
   */
  async runTransactional<TResult>(
    options: TransactionalIdempotencyRunOptions<TResult>,
  ): Promise<TResult> {
    const normalized = this.normalizeKernelOptions(options);
    const fingerprint = createCommandFingerprint(
      {
        tenantId: normalized.tenantId,
        branchId: normalized.branchId,
        scope: normalized.scope,
        actorId: normalized.actorId,
        payload: normalized.request,
      },
      { unorderedArrayPaths: normalized.unorderedArrayPaths },
    );
    const journalScope = partitionKernelScope(
      normalized.scope,
      normalized.branchId,
    );
    const waitDeadline = Date.now() + normalized.waitTimeoutMs;

    while (true) {
      let execution: KernelFailureMarker | null = null;
      try {
        const attempt = await this.prisma.$transaction(
          async (tx): Promise<KernelAttemptResult<TResult>> => {
            const acquired = await this.tryLockKernelIdentity(
              tx,
              normalized.tenantId,
              journalScope,
              normalized.key,
            );
            if (!acquired) {
              return { outcome: 'WAIT', leaseExpiresAt: null };
            }
            await this.lockKernelJournalRow(
              tx,
              normalized.tenantId,
              normalized.branchId,
              journalScope,
              normalized.key,
            );

            const journal = await kernelJournalDelegate(tx).findFirst({
              where: {
                tenantId: normalized.tenantId,
                branchId: normalized.branchId,
                scope: journalScope,
                key: normalized.key,
              },
            });
            const now = new Date();
            const decision = decideKernelJournal(
              journal,
              {
                requestHash: fingerprint.digest,
                fingerprintVersion: fingerprint.version,
              },
              now,
            );

            if (decision.action === 'CONFLICT_FINGERPRINT') {
              throw new ConflictException({
                code: 'IDEMPOTENCY_FINGERPRINT_MISMATCH',
                message:
                  'A chave de idempotencia ja identifica outro comando nesta conta e filial.',
              });
            }
            if (decision.action === 'OUTCOME_UNKNOWN') {
              throw new ConflictException({
                code: 'IDEMPOTENCY_OUTCOME_UNKNOWN',
                message:
                  'Este journal legado tem resultado ambiguo e nao pode ser reexecutado automaticamente.',
              });
            }
            if (decision.action === 'REPLAY') {
              try {
                return {
                  outcome: 'RESULT',
                  result: await this.prisma.runWithTransaction(
                    tx,
                    () =>
                      Promise.resolve(
                        normalized.replayResult(
                          decodeIdempotencyCommandReceipt(journal?.response, {
                            commandId: journal?.id ?? '',
                            version: normalized.receiptVersion,
                          }),
                        ),
                      ),
                    [],
                  ),
                  afterCommit: [],
                };
              } catch {
                throw new ServiceUnavailableException({
                  code: 'IDEMPOTENCY_RECEIPT_INVALID',
                  message:
                    'O recibo persistido nao corresponde ao comando solicitado.',
                });
              }
            }
            if (decision.action === 'WAIT') {
              return {
                outcome: 'WAIT',
                leaseExpiresAt: journal?.leaseExpiresAt ?? null,
              };
            }

            // REPLAY e conflitos ja sairam acima. A politica daqui governa
            // somente uma execucao que ainda criaria/retomaria efeito. Ela vem
            // antes do journal para que uma recusa esperada nao seja gravada
            // como falha operacional retryable.
            await normalized.executePrecondition();

            const commandId = journal?.id ?? randomUUID();
            const leaseOwner = randomUUID();
            const attemptNumber = (journal?.attemptCount ?? 0) + 1;
            const leaseExpiresAt = new Date(
              Math.min(
                normalized.expiresAt.getTime(),
                now.getTime() + normalized.leaseMs,
              ),
            );

            if (decision.action === 'EXECUTE_NEW') {
              await kernelJournalDelegate(tx).create({
                data: {
                  id: commandId,
                  tenantId: normalized.tenantId,
                  branchId: normalized.branchId,
                  scope: journalScope,
                  key: normalized.key,
                  requestHash: fingerprint.digest,
                  fingerprintVersion: fingerprint.version,
                  receiptVersion: normalized.receiptVersion,
                  status: IdempotencyKeyStatus.IN_PROGRESS,
                  resourceType: normalized.resourceType,
                  resourceId: normalized.resourceId,
                  expiresAt: normalized.expiresAt,
                  leaseOwner,
                  leaseExpiresAt,
                  lockedAt: now,
                  attemptCount: attemptNumber,
                  completedAt: null,
                  failedAt: null,
                  lastFailureCode: null,
                },
              });
            } else {
              const claimed = await kernelJournalDelegate(tx).updateMany({
                where: {
                  id: commandId,
                  tenantId: normalized.tenantId,
                  branchId: normalized.branchId,
                  scope: journalScope,
                  key: normalized.key,
                  requestHash: fingerprint.digest,
                  fingerprintVersion: fingerprint.version,
                  status: journal?.status,
                },
                data: {
                  status: IdempotencyKeyStatus.IN_PROGRESS,
                  leaseOwner,
                  leaseExpiresAt,
                  lockedAt: now,
                  attemptCount: { increment: 1 },
                  failedAt: null,
                  lastFailureCode: null,
                },
              });
              if (claimed.count !== 1)
                throw new Error('IDEMPOTENCY_CLAIM_LOST');
            }

            execution = {
              commandId,
              leaseOwner,
              attempt: attemptNumber,
            };
            const afterCommit: Array<() => void | Promise<void>> = [];
            const result = await this.prisma.runWithTransaction(
              tx,
              () =>
                normalized.handler({
                  id: commandId,
                  attempt: attemptNumber,
                  leaseOwner,
                  tx,
                  journalScope,
                }),
              afterCommit,
            );
            const storedResult = await this.prisma.runWithTransaction(
              tx,
              () => Promise.resolve(normalized.serializeResult(result)),
              afterCommit,
            );
            const receipt = encodeIdempotencyCommandReceipt(
              commandId,
              normalized.receiptVersion,
              storedResult,
            );
            const completed = await kernelJournalDelegate(tx).updateMany({
              where: {
                id: commandId,
                tenantId: normalized.tenantId,
                branchId: normalized.branchId,
                scope: journalScope,
                key: normalized.key,
                requestHash: fingerprint.digest,
                fingerprintVersion: fingerprint.version,
                status: IdempotencyKeyStatus.IN_PROGRESS,
                leaseOwner,
              },
              data: {
                status: IdempotencyKeyStatus.COMPLETED,
                response: receipt,
                receiptVersion: normalized.receiptVersion,
                resourceType: normalized.resourceType,
                resourceId: normalized.resourceId,
                completedAt: new Date(),
                failedAt: null,
                lastFailureCode: null,
                leaseOwner: null,
                leaseExpiresAt: null,
              },
            });
            if (completed.count !== 1) {
              throw new Error('IDEMPOTENCY_FENCE_LOST');
            }

            return {
              outcome: 'RESULT',
              // O primeiro caller recebe o MESMO JSON que os replays, nunca um
              // objeto rico diferente do que foi persistido.
              result: await this.prisma.runWithTransaction(
                tx,
                () =>
                  Promise.resolve(
                    normalized.replayResult(
                      decodeIdempotencyCommandReceipt(receipt, {
                        commandId,
                        version: normalized.receiptVersion,
                      }),
                    ),
                  ),
                afterCommit,
              ),
              afterCommit,
            };
          },
          {
            maxWait: Math.min(5_000, normalized.transactionTimeoutMs),
            timeout: normalized.transactionTimeoutMs,
          },
        );
        execution = null;

        if (attempt.outcome === 'RESULT') {
          /*
           * OS EFEITOS DE DEPOIS DO COMMIT — e por que cada falha vira log.
           *
           * Aqui moram os avisos de socket que `deferAfterCommit` adiou. Eles
           * rodam FORA do `try/catch` de quem os pediu (o emissor ja retornou
           * quando a transacao fechou), entao este e o unico lugar que ve o
           * que deu errado. Enquanto o resultado do `allSettled` era
           * descartado, uma falha de emissao nao deixava rastro nenhum: em
           * producao era impossivel distinguir "o evento saiu e a tela
           * ignorou" de "o evento nunca saiu".
           *
           * O `async` no wrapper nao e enfeite: sem ele, um efeito que
           * lancasse SINCRONAMENTE escapava do proprio `map`, antes de o
           * `allSettled` existir, e transformava um comando JA COMMITADO em
           * erro na tela de quem agiu. Agora as duas formas de falhar viram a
           * mesma rejeicao observavel.
           *
           * O comando continua bem-sucedido: o efeito esta gravado, e quem
           * perdeu o aviso converge no proximo refetch.
           */
          const settled = await Promise.allSettled(
            attempt.afterCommit.map(async (operation) => operation()),
          );
          for (const outcome of settled) {
            if (outcome.status !== 'rejected') continue;
            const detail =
              outcome.reason instanceof Error
                ? outcome.reason.message
                : String(outcome.reason);
            this.logger.warn(
              `Efeito pos-commit falhou scope=${journalScope} key=${normalized.key} erro=${detail}`,
            );
          }
          return attempt.result;
        }
        if (Date.now() >= waitDeadline) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_COMMAND_PENDING',
            message:
              'O comando esta em processamento. Repita com a mesma chave.',
            leaseExpiresAt: attempt.leaseExpiresAt,
          });
        }
        await delay(
          Math.min(
            normalized.pollIntervalMs,
            Math.max(1, waitDeadline - Date.now()),
          ),
        );
      } catch (error) {
        if (execution) {
          await this.markKernelFailure(
            normalized,
            journalScope,
            fingerprint,
            execution,
            error,
          );
        }
        throw error;
      }
    }
  }

  /**
   * JA HA RECIBO PARA ESTA CHAVE? (Entregas V3 8.7) Leitura sem trava e sem
   * efeito, para o comando de dominio que gasta roteirizador ANTES do kernel
   * (`execution: 'domain'`) nao gastar de novo — nem recusar por um fato que
   * mudou DEPOIS do proprio comando — quando a mesma chave volta. So responde
   * se existe recibo COMPLETED no escopo particionado da filial; o replay, a
   * conferencia da impressao digital e a espera continuam do kernel.
   */
  async hasCompletedReceipt(input: {
    tenantId: string;
    branchId: string | null;
    scope: string;
    key: unknown;
  }): Promise<boolean> {
    const key = requireIdempotencyKey(input.key);
    const row = await this.prisma.idempotencyKey.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        scope: partitionKernelScope(input.scope, input.branchId),
        key,
        status: IdempotencyKeyStatus.COMPLETED,
      },
      select: { id: true },
    });
    return row !== null;
  }

  /**
   * Consulta de presenca sem criar/reexecutar comando ou recibo. A trava
   * compartilhada revela tambem a execucao cujo journal ainda nao commitou.
   * ABSENT e observacao neste instante, nunca veredito de uma UUID pendente.
   */
  async inspectTransactionalPresence(input: {
    tenantId: string;
    branchId: string;
    scope: string;
    key: unknown;
  }): Promise<'COMPLETED' | 'IN_PROGRESS' | 'ABSENT'> {
    const tenantId = requiredKernelIdentity(input.tenantId, 'tenantId');
    const branchId = requiredKernelIdentity(input.branchId, 'branchId');
    const scope = requiredKernelIdentity(input.scope, 'scope');
    if (!/^[a-z][a-z0-9.-]{2,119}$/.test(scope)) {
      throw new BadRequestException('Escopo idempotente invalido.');
    }
    const key = requireIdempotencyKey(input.key);
    const journalScope = partitionKernelScope(scope, branchId);
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.tryLockKernelIdentity(tx, tenantId, journalScope, key)))
        return 'IN_PROGRESS';
      const journal = await kernelJournalDelegate(tx).findFirst({
        where: { tenantId, branchId, scope: journalScope, key },
        select: { status: true },
      });
      if (!journal) return 'ABSENT';
      return journal.status === IdempotencyKeyStatus.COMPLETED
        ? 'COMPLETED'
        : 'IN_PROGRESS';
    });
  }

  private normalizeKernelOptions<TResult>(
    options: TransactionalIdempotencyRunOptions<TResult>,
  ): NormalizedTransactionalOptions<TResult> {
    const tenantId = requiredKernelIdentity(options.tenantId, 'tenantId');
    const branchId = optionalKernelIdentity(options.branchId, 'branchId');
    const actorId = optionalKernelIdentity(options.actorId, 'actorId');
    const scope = requiredKernelIdentity(options.scope, 'scope');
    if (!/^[a-z][a-z0-9.-]{2,119}$/.test(scope)) {
      throw new BadRequestException(
        'Escopo idempotente deve ser estavel, minusculo e ter 3 a 120 caracteres.',
      );
    }
    const key = requireIdempotencyKey(options.key);
    const receiptVersion = options.receiptVersion ?? 1;
    if (!Number.isSafeInteger(receiptVersion) || receiptVersion < 1) {
      throw new BadRequestException('Versao de recibo idempotente invalida.');
    }
    const expiresAt = options.expiresAt
      ? new Date(options.expiresAt)
      : new Date(PERMANENT_IDEMPOTENCY_EXPIRY);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) {
      throw new BadRequestException('Expiracao de idempotencia invalida.');
    }
    const leaseMs = boundedInteger(
      options.leaseMs ?? DEFAULT_KERNEL_LEASE_MS,
      1_000,
      15 * 60_000,
      'Lease de idempotencia invalido.',
    );
    const waitTimeoutMs = boundedInteger(
      options.waitTimeoutMs ?? DEFAULT_KERNEL_WAIT_MS,
      0,
      30_000,
      'Espera de idempotencia invalida.',
    );
    const pollIntervalMs = boundedInteger(
      options.pollIntervalMs ?? DEFAULT_KERNEL_POLL_MS,
      1,
      1_000,
      'Intervalo de idempotencia invalido.',
    );
    const transactionTimeoutMs = boundedInteger(
      options.transactionTimeoutMs ?? DEFAULT_KERNEL_TRANSACTION_TIMEOUT_MS,
      1_000,
      120_000,
      'Timeout transacional de idempotencia invalido.',
    );

    return {
      tenantId,
      branchId,
      actorId,
      scope,
      key,
      request: options.request,
      unorderedArrayPaths: options.unorderedArrayPaths,
      receiptVersion,
      expiresAt,
      leaseMs,
      waitTimeoutMs,
      pollIntervalMs,
      transactionTimeoutMs,
      resourceType: optionalKernelIdentity(
        options.resourceType,
        'resourceType',
      ),
      resourceId: optionalKernelIdentity(options.resourceId, 'resourceId'),
      serializeResult: options.serializeResult ?? ((result) => result),
      replayResult: options.replayResult ?? ((stored) => stored as TResult),
      executePrecondition: options.executePrecondition ?? (() => undefined),
      handler: options.handler,
    };
  }

  private async lockKernelIdentity(
    tx: Prisma.TransactionClient,
    tenantId: string,
    scope: string,
    key: string,
  ) {
    // O statement inteiro e somente um advisory lock parametrizado. O
    // tenant-guard o classifica como `advisory-lock`; nenhum dado tenant-scoped
    // e lido por este SELECT.
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`idempotency-kernel:${tenantId}:${scope}:${key}`}, 0)) IS NULL AS "locked"`,
    );
  }

  private async tryLockKernelIdentity(
    tx: Prisma.TransactionClient,
    tenantId: string,
    scope: string,
    key: string,
  ) {
    // Followers não ocupam o pool esperando o vencedor terminar um efeito
    // longo. Eles encerram a transação curta, aguardam o poll e então leem o
    // receipt persistido. Isso evita lock convoy sob 50 retries simultâneos.
    const rows = await tx.$queryRaw<Array<{ acquired: boolean }>>(
      Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`idempotency-kernel:${tenantId}:${scope}:${key}`}, 0)) AS "acquired"`,
    );
    return rows[0]?.acquired === true;
  }

  private async lockKernelJournalRow(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string | null,
    scope: string,
    key: string,
  ) {
    await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT "id"
        FROM "IdempotencyKey"
        WHERE "tenantId" = ${tenantId}
          AND "branchId" IS NOT DISTINCT FROM ${branchId}
          AND "scope" = ${scope}
          AND "key" = ${key}
        FOR UPDATE`,
    );
  }

  private async markKernelFailure<TResult>(
    options: NormalizedTransactionalOptions<TResult>,
    journalScope: string,
    fingerprint: { version: number; digest: string },
    execution: KernelFailureMarker,
    error: unknown,
  ) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockKernelIdentity(
          tx,
          options.tenantId,
          journalScope,
          options.key,
        );
        await this.lockKernelJournalRow(
          tx,
          options.tenantId,
          options.branchId,
          journalScope,
          options.key,
        );
        const delegate = kernelJournalDelegate(tx);
        const existing = await delegate.findFirst({
          where: {
            tenantId: options.tenantId,
            branchId: options.branchId,
            scope: journalScope,
            key: options.key,
          },
        });

        if (
          existing?.status === 'COMPLETED' ||
          (existing &&
            (existing.requestHash !== fingerprint.digest ||
              existing.fingerprintVersion !== fingerprint.version))
        ) {
          return;
        }

        const failedAt = new Date();
        const lastFailureCode = kernelFailureCode(error);
        if (!existing) {
          await delegate.create({
            data: {
              id: execution.commandId,
              tenantId: options.tenantId,
              branchId: options.branchId,
              scope: journalScope,
              key: options.key,
              requestHash: fingerprint.digest,
              fingerprintVersion: fingerprint.version,
              receiptVersion: options.receiptVersion,
              status: KERNEL_RETRYABLE_STATUS,
              resourceType: options.resourceType,
              resourceId: options.resourceId,
              expiresAt: options.expiresAt,
              leaseOwner: null,
              leaseExpiresAt: null,
              lockedAt: failedAt,
              attemptCount: execution.attempt,
              completedAt: null,
              failedAt,
              lastFailureCode,
            },
          });
          return;
        }

        await delegate.updateMany({
          where: {
            id: existing.id,
            tenantId: options.tenantId,
            branchId: options.branchId,
            scope: journalScope,
            key: options.key,
            requestHash: fingerprint.digest,
            fingerprintVersion: fingerprint.version,
            status: {
              in: [IdempotencyKeyStatus.IN_PROGRESS, KERNEL_RETRYABLE_STATUS],
            },
          },
          data: {
            status: KERNEL_RETRYABLE_STATUS,
            receiptVersion: options.receiptVersion,
            leaseOwner: null,
            leaseExpiresAt: null,
            attemptCount: execution.attempt,
            failedAt,
            lastFailureCode,
          },
        });
      });
    } catch {
      // O erro original do comando e a informacao mais util ao caller. A falta
      // do marcador nao permite commit parcial: a transacao do efeito ja caiu.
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
        // Journals transacionais versionados possuem fencing e dreno
        // automatico. Somente o boundary legado, sem fingerprint versionado,
        // representa resultado ambiguo que consome este teto operacional.
        fingerprintVersion: null,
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
        fingerprintVersion: null,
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
            AND "fingerprintVersion" IS NULL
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
          fingerprintVersion: null,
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
          fingerprintVersion: null,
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

function kernelJournalDelegate(
  client: Prisma.TransactionClient,
): KernelJournalDelegate {
  return client.idempotencyKey;
}

function partitionKernelScope(scope: string, branchId: string | null) {
  return branchId ? `branch:${branchId}:${scope}` : `tenant:${scope}`;
}

function requiredKernelIdentity(value: string, field: string) {
  const normalized = value.trim();
  if (!normalized) {
    throw new BadRequestException(`${field} vazio no comando idempotente.`);
  }
  return normalized;
}

function optionalKernelIdentity(
  value: string | null | undefined,
  field: string,
): string | null {
  if (value === null || value === undefined) return null;
  const normalized = value.trim();
  if (!normalized) {
    throw new BadRequestException(`${field} vazio no comando idempotente.`);
  }
  return normalized;
}

function boundedInteger(
  value: number,
  minimum: number,
  maximum: number,
  message: string,
) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new BadRequestException(message);
  }
  return value;
}

function kernelFailureCode(error: unknown) {
  if (error instanceof HttpException) return `HTTP_${error.getStatus()}`;
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z0-9_]{2,48}$/.test(error.code)
  ) {
    return error.code;
  }
  return 'COMMAND_FAILED';
}

function delay(durationMs: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, durationMs));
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
