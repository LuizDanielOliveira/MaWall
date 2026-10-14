import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
  RequestTimeoutException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ChatDistributedAdmissionService,
  DISTRIBUTED_LEASE_MS,
  DISTRIBUTED_LEASE_RENEW_MS,
} from './chat-distributed-admission.service';
import {
  AI_CHAT_CANCELLATION_POLL_MS,
  AI_CHAT_DEADLINE_MS,
  chatDeepDeadlineMs,
  AI_CHAT_TENANT_CONCURRENCY,
  AI_CHAT_TOOL_TIMEOUT_MS,
  AI_CHAT_USER_RATE_LIMIT,
  AI_CHAT_USER_RATE_WINDOW_MS,
} from './chat-execution.policy';
import {
  AI_CHAT_TOOL_CATALOG,
  aiChatToolTimeoutMs,
  type AiToolPolicy,
} from '../tools/ai-tool.registry';

export {
  AI_CHAT_CANCELLATION_POLL_MS,
  AI_CHAT_DEADLINE_MS,
  AI_CHAT_TENANT_CONCURRENCY,
  AI_CHAT_TOOL_TIMEOUT_MS,
  AI_CHAT_USER_RATE_LIMIT,
  AI_CHAT_USER_RATE_WINDOW_MS,
} from './chat-execution.policy';

type ExecutionInput = Readonly<{
  tenantId: string;
  subjectId: string;
  requestId: string;
  idempotencyKey: string;
  requestFingerprint?: string;
  /** Prazo desta pergunta; limitado pelo teto configurado para pensamento profundo. */
  deadlineMs?: number;
}>;

type TenantWaiter = {
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  signal: AbortSignal;
  onAbort: () => void;
};

type TenantState = { active: number; waiters: TenantWaiter[] };

/**
 * Process-local admission is a second safety layer over the persistent HTTP
 * idempotency journal and provider quota. It limits one noisy user, bounds
 * concurrent provider work per tenant, and owns cancellation/deadline signals.
 */
@Injectable()
export class ChatExecutionGovernorService {
  private readonly userWindows = new Map<
    string,
    { startedAt: number; count: number }
  >();
  private readonly tenantStates = new Map<string, TenantState>();
  private readonly activeRequests = new Map<string, AbortController>();
  private readonly idempotentRuns = new Map<
    string,
    {
      expiresAt: number;
      promise: Promise<unknown>;
      requestFingerprint?: string;
    }
  >();

  constructor(
    @Optional()
    private readonly distributed?: ChatDistributedAdmissionService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async run<T>(
    input: ExecutionInput,
    operation: (signal: AbortSignal, deadlineAt: Date) => Promise<T>,
    isCancellationRequested?: () => Promise<boolean>,
    onAbort?: (signal: AbortSignal) => Promise<void>,
    onReplay?: () => void,
  ): Promise<T> {
    this.cleanup(Date.now());
    const ownerKey = this.ownerKey(input);
    const idempotencyKey = `${ownerKey}:${input.idempotencyKey}`;
    const existing = this.idempotentRuns.get(idempotencyKey);
    if (existing && existing.expiresAt > Date.now()) {
      if (
        (existing.requestFingerprint ?? null) !==
        (input.requestFingerprint ?? null)
      ) {
        throw new ConflictException({
          code: 'AI_CHAT_REQUEST_PAYLOAD_MISMATCH',
          message:
            'Este identificador já foi usado para outra pergunta ou outros anexos.',
        });
      }
      // A new transport still needs a first event to start its heartbeat while
      // it awaits the original execution. A closed observer cannot cancel it.
      try {
        onReplay?.();
      } catch {
        // The original request owns cancellation and its result.
      }
      return existing.promise as Promise<T>;
    }

    this.consumeUserRate(input.tenantId, input.subjectId, Date.now());
    const promise = this.runFresh(
      input,
      ownerKey,
      operation,
      isCancellationRequested,
      onAbort,
    );
    this.idempotentRuns.set(idempotencyKey, {
      expiresAt: Date.now() + 5 * 60_000,
      requestFingerprint: input.requestFingerprint,
      promise,
    });
    void promise.catch(() => {
      if (this.idempotentRuns.get(idempotencyKey)?.promise === promise) {
        this.idempotentRuns.delete(idempotencyKey);
      }
    });
    return promise;
  }

  cancel(input: Pick<ExecutionInput, 'tenantId' | 'subjectId' | 'requestId'>) {
    const controller = this.activeRequests.get(this.ownerKey(input));
    if (!controller) return false;
    controller.abort(new Error('AI_CHAT_CANCELLED'));
    return true;
  }

  private async runFresh<T>(
    input: ExecutionInput,
    ownerKey: string,
    operation: (signal: AbortSignal, deadlineAt: Date) => Promise<T>,
    isCancellationRequested?: () => Promise<boolean>,
    onAbort?: (signal: AbortSignal) => Promise<void>,
  ): Promise<T> {
    if (this.activeRequests.has(ownerKey)) {
      throw new ConflictException({
        code: 'AI_CHAT_REQUEST_ID_IN_USE',
        message: 'Esta solicitacao de chat ja esta em andamento.',
      });
    }

    const controller = new AbortController();
    this.activeRequests.set(ownerKey, controller);
    const deadlineMs = Math.min(
      Math.max(1_000, input.deadlineMs ?? AI_CHAT_DEADLINE_MS),
      chatDeepDeadlineMs(this.config?.get<number>('AI_CHAT_DEEP_DEADLINE_MS')),
    );
    const deadlineAt = new Date(Date.now() + deadlineMs);
    const deadline = setTimeout(
      () => controller.abort(new Error('AI_CHAT_DEADLINE_EXCEEDED')),
      deadlineMs,
    );
    let cancelCheckActive = false;
    const cancellationPoll = isCancellationRequested
      ? setInterval(() => {
          if (cancelCheckActive || controller.signal.aborted) return;
          cancelCheckActive = true;
          void isCancellationRequested()
            .then((cancelled) => {
              if (cancelled && !controller.signal.aborted) {
                controller.abort(new Error('AI_CHAT_CANCELLED'));
              }
            })
            .catch(() => undefined)
            .finally(() => {
              cancelCheckActive = false;
            });
        }, AI_CHAT_CANCELLATION_POLL_MS)
      : undefined;
    cancellationPoll?.unref?.();
    let release: (() => void) | undefined;
    let distributedLease:
      | Awaited<ReturnType<ChatDistributedAdmissionService['acquireTenant']>>
      | undefined;
    let distributedRenewal: ReturnType<typeof setInterval> | undefined;
    let ownershipDeadline: ReturnType<typeof setTimeout> | undefined;
    let leaseLost = false;
    const loseLease = () => {
      leaseLost = true;
      if (distributedRenewal) clearInterval(distributedRenewal);
      if (ownershipDeadline) clearTimeout(ownershipDeadline);
      controller.abort(new Error('AI_CHAT_LEASE_LOST'));
    };
    const watchOwnership = (expiresAt: number) => {
      if (ownershipDeadline) clearTimeout(ownershipDeadline);
      // Stop before the last confirmed expiry, even if renewal hangs. An
      // unacknowledged write is not evidence that this process still owns it.
      const remaining = expiresAt - Date.now() - 1_000;
      if (remaining <= 0) return loseLease();
      ownershipDeadline = setTimeout(loseLease, remaining);
      ownershipDeadline.unref?.();
    };
    let operationPromise: Promise<T> | undefined;
    let orphaned = false;
    let resourcesReleased = false;
    const releaseResources = async () => {
      if (resourcesReleased) return;
      resourcesReleased = true;
      if (distributedRenewal) clearInterval(distributedRenewal);
      if (ownershipDeadline) clearTimeout(ownershipDeadline);
      if (distributedLease && this.distributed) {
        await this.distributed
          .releaseTenant(distributedLease)
          .catch(() => undefined);
      }
      release?.();
      if (this.activeRequests.get(ownerKey) === controller) {
        this.activeRequests.delete(ownerKey);
      }
    };
    try {
      await this.distributed?.consumeUserRate({
        tenantId: input.tenantId,
        subjectId: input.subjectId,
      });
      release = await this.acquireTenant(input.tenantId, controller.signal);
      distributedLease = await this.distributed?.acquireTenant({
        tenantId: input.tenantId,
        requestId: input.requestId,
        signal: controller.signal,
      });
      if (distributedLease && this.distributed) {
        const distributed = this.distributed;
        const lease = distributedLease;
        let renewalActive = false;
        watchOwnership(lease.leaseExpiresAt.getTime());
        distributedRenewal = setInterval(() => {
          if (renewalActive || leaseLost || resourcesReleased) return;
          renewalActive = true;
          const renewalStartedAt = Date.now();
          void distributed
            .renewTenant(lease)
            .then((renewed) => {
              if (resourcesReleased || leaseLost) return;
              if (!renewed) return loseLease();
              watchOwnership(renewalStartedAt + DISTRIBUTED_LEASE_MS);
            })
            .catch(() => {
              if (!resourcesReleased) loseLease();
            })
            .finally(() => {
              renewalActive = false;
            });
        }, DISTRIBUTED_LEASE_RENEW_MS);
        distributedRenewal.unref?.();
      }
      controller.signal.throwIfAborted();
      operationPromise = operation(controller.signal, deadlineAt);
      const result = await raceWithAbort(controller.signal, operationPromise);
      if (controller.signal.aborted) this.throwAbort(controller.signal);
      return result;
    } catch (error) {
      if (controller.signal.aborted) {
        const terminalization = onAbort
          ? onAbort(controller.signal)
          : Promise.resolve();
        if (operationPromise) {
          orphaned = true;
          void Promise.allSettled([operationPromise, terminalization]).finally(
            () => releaseResources(),
          );
        }
        try {
          await terminalization;
        } catch {
          throw new HttpException(
            {
              code: 'AI_CHAT_ABORT_TERMINALIZATION_FAILED',
              message: 'Nao foi possivel encerrar a solicitacao com seguranca.',
            },
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        this.throwAbort(controller.signal);
      }
      throw error;
    } finally {
      clearTimeout(deadline);
      if (cancellationPoll) clearInterval(cancellationPoll);
      if (!orphaned) await releaseResources();
    }
  }

  private consumeUserRate(tenantId: string, subjectId: string, now: number) {
    const key = `${tenantId}:${subjectId}`;
    const current = this.userWindows.get(key);
    if (!current || now - current.startedAt >= AI_CHAT_USER_RATE_WINDOW_MS) {
      this.userWindows.set(key, { startedAt: now, count: 1 });
      return;
    }
    if (current.count >= AI_CHAT_USER_RATE_LIMIT) {
      throw new HttpException(
        {
          code: 'AI_CHAT_USER_RATE_LIMITED',
          message:
            'Muitas perguntas em pouco tempo. Aguarde antes de tentar novamente.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    current.count += 1;
  }

  private acquireTenant(
    tenantId: string,
    signal: AbortSignal,
  ): Promise<() => void> {
    const state = this.tenantStates.get(tenantId) ?? { active: 0, waiters: [] };
    this.tenantStates.set(tenantId, state);
    if (state.active < AI_CHAT_TENANT_CONCURRENCY) {
      state.active += 1;
      return Promise.resolve(this.releaseTenant(tenantId));
    }

    return new Promise((resolve, reject) => {
      const waiter: TenantWaiter = {
        resolve,
        reject,
        signal,
        onAbort: () => {
          const index = state.waiters.indexOf(waiter);
          if (index >= 0) state.waiters.splice(index, 1);
          reject(new Error('AI_CHAT_ABORTED_WHILE_QUEUED'));
        },
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
      state.waiters.push(waiter);
    });
  }

  private releaseTenant(tenantId: string): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const state = this.tenantStates.get(tenantId);
      if (!state) return;
      while (state.waiters.length > 0) {
        const next = state.waiters.shift();
        if (!next) break;
        next.signal.removeEventListener('abort', next.onAbort);
        if (next.signal.aborted) continue;
        next.resolve(this.releaseTenant(tenantId));
        return;
      }
      state.active -= 1;
      if (state.active === 0) this.tenantStates.delete(tenantId);
    };
  }

  private throwAbort(signal: AbortSignal): never {
    const reason: unknown = signal.reason;
    if (reason instanceof Error && reason.message === 'AI_CHAT_LEASE_LOST') {
      throw new HttpException(
        {
          code: 'AI_CHAT_LEASE_LOST',
          message:
            'A execução perdeu sua autorização temporária. Tente novamente.',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (reason instanceof Error && reason.message === 'AI_CHAT_CANCELLED') {
      throw new HttpException(
        {
          code: 'AI_CHAT_CANCELLED',
          message: 'A resposta foi interrompida.',
        },
        499,
      );
    }
    throw new RequestTimeoutException({
      code: 'AI_CHAT_DEADLINE_EXCEEDED',
      message: 'A resposta excedeu o limite de tempo.',
    });
  }

  private ownerKey(
    input: Pick<ExecutionInput, 'tenantId' | 'subjectId' | 'requestId'>,
  ) {
    return `${input.tenantId}:${input.subjectId}:${input.requestId}`;
  }

  private cleanup(now: number) {
    for (const [key, window] of this.userWindows) {
      if (now - window.startedAt >= AI_CHAT_USER_RATE_WINDOW_MS) {
        this.userWindows.delete(key);
      }
    }
    for (const [key, run] of this.idempotentRuns) {
      if (run.expiresAt <= now) this.idempotentRuns.delete(key);
    }
  }
}

function raceWithAbort<T>(signal: AbortSignal, operation: Promise<T>) {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(abortError(signal));
    };
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    signal.addEventListener('abort', onAbort, { once: true });
    void operation.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(errorFromUnknown(error, 'AI_CHAT_OPERATION_FAILED'));
      },
    );
  });
}

/**
 * Per-tool budget: the `timeoutMs` declared in the tool registry wins; a tool
 * outside the catalog falls back to the global policy ceiling.
 */
export function aiToolTimeoutMs(
  toolName: string,
  catalog: readonly AiToolPolicy[] = AI_CHAT_TOOL_CATALOG,
): number {
  return aiChatToolTimeoutMs(toolName, catalog) ?? AI_CHAT_TOOL_TIMEOUT_MS;
}

export async function withAiToolTimeout<T>(
  signal: AbortSignal,
  operation: () => Promise<T>,
  timeoutMs = AI_CHAT_TOOL_TIMEOUT_MS,
): Promise<T> {
  signal.throwIfAborted();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new RequestTimeoutException('AI_CHAT_TOOL_TIMEOUT')),
          timeoutMs,
        );
        onAbort = () => reject(abortError(signal));
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new Error('AI_CHAT_ABORTED');
}

function errorFromUnknown(value: unknown, fallback: string): Error {
  return value instanceof Error ? value : new Error(fallback, { cause: value });
}
