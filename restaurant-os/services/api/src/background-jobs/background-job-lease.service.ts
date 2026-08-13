import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';

type LeaseClaim = { fence: bigint };
type LeaseHeartbeat = { name: string };

export class BackgroundJobLeaseLostError extends Error {
  constructor() {
    super('Background job lease ownership was lost');
    this.name = 'BackgroundJobLeaseLostError';
  }
}

export class BackgroundJobLeaseUnavailableError extends Error {
  constructor() {
    super('Background job lease remained unavailable');
    this.name = 'BackgroundJobLeaseUnavailableError';
  }
}

export interface BackgroundJobLeaseRunOptions {
  /**
   * Espera limitada destinada somente a uma retomada do mesmo job que voltou
   * ao estado active. Jobs novos continuam coalescendo imediatamente.
   */
  waitForAvailability?: boolean;
  /** Sobrescritos apenas por testes de concorrencia. */
  waitTimeoutMs?: number;
  retryIntervalMs?: number;
}

/**
 * Capability entregue ao handler depois do claim da lease.
 *
 * O signal interrompe trabalho cooperativo assim que o heartbeat perde o
 * ownership. Para efeitos PostgreSQL, `assertOwnedWithin` deve ser chamado no
 * inicio da mesma transacao que grava o efeito: o `FOR UPDATE` mantem a linha
 * da lease cercada ate o commit e elimina a janela TOCTOU entre check e write.
 */
export interface BackgroundJobLeaseExecutionContext {
  leaseName: string;
  fence: bigint;
  signal: AbortSignal;
  assertOwnedWithin(tx: Prisma.TransactionClient): Promise<void>;
}

/**
 * Lease duravel, renovavel e cercada por um fencing token monotono.
 *
 * Diferente de um advisory xact lock, ela nao mantem uma transacao/conexao
 * ociosa enquanto o handler usa outros clientes, Kafka ou filas. O CAS por
 * owner+fence impede que um dono antigo renove ou libere a lease recuperada
 * por outra replica.
 */
@Injectable()
export class BackgroundJobLeaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(
      config,
    ),
  ) {}

  async runExclusive<T>(
    name: string,
    operation: (context: BackgroundJobLeaseExecutionContext) => Promise<T>,
    options: BackgroundJobLeaseRunOptions = {},
  ): Promise<{ acquired: false } | { acquired: true; value: T }> {
    const ownerToken = randomUUID();
    const ttlMs = this.config.get<number>(
      'BACKGROUND_JOBS_LEASE_TIMEOUT_MS',
      300_000,
    );
    const retryIntervalMs =
      options.retryIntervalMs ??
      Math.max(25, Math.min(1_000, Math.floor(ttlMs / 20)));
    const waitTimeoutMs = options.waitTimeoutMs ?? ttlMs + retryIntervalMs;
    const waitDeadline = Date.now() + waitTimeoutMs;
    let claimed = await this.claim(name, ownerToken, ttlMs);
    while (options.waitForAvailability && !claimed) {
      const remainingMs = waitDeadline - Date.now();
      if (remainingMs <= 0) break;
      await delay(Math.min(retryIntervalMs, remainingMs));
      claimed = await this.claim(name, ownerToken, ttlMs);
    }
    if (!claimed) return { acquired: false };

    let lost = false;
    const abortController = new AbortController();
    const leaseLostError = new BackgroundJobLeaseLostError();
    const markLost = () => {
      lost = true;
      if (!abortController.signal.aborted) {
        abortController.abort(leaseLostError);
      }
    };
    const context: BackgroundJobLeaseExecutionContext = {
      leaseName: name,
      fence: claimed.fence,
      signal: abortController.signal,
      assertOwnedWithin: async (tx) => {
        abortController.signal.throwIfAborted();
        const owned = await this.assertOwnedWithin(
          tx,
          name,
          ownerToken,
          claimed.fence,
        );
        if (!owned) {
          markLost();
          throw leaseLostError;
        }
        abortController.signal.throwIfAborted();
      },
    };
    let heartbeatInFlight: Promise<void> | null = null;
    const heartbeatEveryMs = Math.max(
      25,
      Math.min(5_000, Math.floor(ttlMs / 3)),
    );
    const heartbeat = () => {
      if (heartbeatInFlight || lost) return;
      heartbeatInFlight = this.renew(name, ownerToken, claimed.fence, ttlMs)
        .then((owned) => {
          if (!owned) markLost();
        })
        .catch((error: unknown) => {
          void error;
          markLost();
        })
        .finally(() => {
          heartbeatInFlight = null;
        });
    };
    const timer = setInterval(heartbeat, heartbeatEveryMs);
    timer.unref?.();

    let value: T | undefined;
    let operationError: unknown;
    let operationFailed = false;
    try {
      value = await operation(context);
    } catch (error) {
      operationFailed = true;
      operationError = error;
    } finally {
      clearInterval(timer);
      const pendingHeartbeat = heartbeatInFlight as Promise<void> | null;
      if (pendingHeartbeat) await pendingHeartbeat;
      try {
        const released = await this.release(name, ownerToken, claimed.fence);
        if (!released) markLost();
      } catch (error) {
        void error;
        markLost();
      }
    }

    if (lost) {
      // Ownership desconhecido/perdido domina o resultado do handler. Nunca
      // deixa uma falha interna mascarar que o efeito nao estava mais cercado.
      throw leaseLostError;
    }
    if (operationFailed) {
      if (operationError instanceof Error) throw operationError;
      throw new Error('Background job operation failed');
    }
    return { acquired: true, value: value as T };
  }

  private async assertOwnedWithin(
    tx: Prisma.TransactionClient,
    name: string,
    ownerToken: string,
    fence: bigint,
  ): Promise<boolean> {
    const rows = await this.databaseBoundary(
      () =>
        tx.$queryRaw<LeaseHeartbeat[]>`
        SELECT "name"
        FROM "BackgroundJobLease"
        WHERE "name" = ${name}
          AND "ownerToken" = ${ownerToken}
          AND "fence" = ${fence}
          AND "leaseExpiresAt" > CURRENT_TIMESTAMP
        FOR UPDATE
      `,
    );
    return rows.length === 1;
  }

  private async claim(
    name: string,
    ownerToken: string,
    ttlMs: number,
  ): Promise<LeaseClaim | null> {
    const rows = await this.databaseBoundary(
      () =>
        this.prisma.$queryRaw<LeaseClaim[]>`
        INSERT INTO "BackgroundJobLease" (
          "name", "ownerToken", "fence", "heartbeatAt", "leaseExpiresAt", "updatedAt"
        ) VALUES (
          ${name},
          ${ownerToken},
          1,
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP + ${ttlMs}::double precision * INTERVAL '1 millisecond',
          CURRENT_TIMESTAMP
        )
        ON CONFLICT ("name") DO UPDATE SET
          "ownerToken" = EXCLUDED."ownerToken",
          "fence" = "BackgroundJobLease"."fence" + 1,
          "heartbeatAt" = CURRENT_TIMESTAMP,
          "leaseExpiresAt" = CURRENT_TIMESTAMP + ${ttlMs}::double precision * INTERVAL '1 millisecond',
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "BackgroundJobLease"."leaseExpiresAt" <= CURRENT_TIMESTAMP
        RETURNING "fence"
      `,
    );
    return rows[0] ?? null;
  }

  private async renew(
    name: string,
    ownerToken: string,
    fence: bigint,
    ttlMs: number,
  ): Promise<boolean> {
    const rows = await this.databaseBoundary(
      () =>
        this.prisma.$queryRaw<LeaseHeartbeat[]>`
        UPDATE "BackgroundJobLease"
        SET
          "heartbeatAt" = CURRENT_TIMESTAMP,
          "leaseExpiresAt" = CURRENT_TIMESTAMP + ${ttlMs}::double precision * INTERVAL '1 millisecond',
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "name" = ${name}
          AND "ownerToken" = ${ownerToken}
          AND "fence" = ${fence}
          AND "leaseExpiresAt" > CURRENT_TIMESTAMP
        RETURNING "name"
      `,
    );
    return rows.length === 1;
  }

  private async release(
    name: string,
    ownerToken: string,
    fence: bigint,
  ): Promise<boolean> {
    const rows = await this.databaseBoundary(
      () =>
        this.prisma.$queryRaw<LeaseHeartbeat[]>`
        UPDATE "BackgroundJobLease"
        SET
          "heartbeatAt" = CURRENT_TIMESTAMP,
          "leaseExpiresAt" = CURRENT_TIMESTAMP,
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "name" = ${name}
          AND "ownerToken" = ${ownerToken}
          AND "fence" = ${fence}
        RETURNING "name"
      `,
    );
    return rows.length === 1;
  }

  private databaseBoundary<T>(callback: () => T): T {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'background-job-coordination',
        owner: 'BackgroundJobLeaseService.databaseBoundary',
        reason: 'Coordenar exclusivamente o journal global de leases duraveis',
      },
      callback,
    );
  }
}
