import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TenantContextService } from './tenant-context.service';

/**
 * S1 fase 2 — enforcement de isolamento de tenant em RUNTIME, por construção.
 *
 * Complementa o gate AST (scripts/check-tenant-query-scoping.mjs): o gate trava
 * a FORMA das queries no CI; esta extensão valida o COMPORTAMENTO em produção.
 *
 * Política deliberada (zero falso-positivo, aplicável hoje):
 * - CONTRADIÇÃO é bloqueada: query com tenantId explícito ≠ tenant autenticado,
 *   ou linha retornada pertencendo a outro tenant.
 * - AUSÊNCIA (query sem tenantId — a dívida baseline do gate) é apenas logada;
 *   quem trava a ausência é a catraca AST no CI.
 * Sem contexto (worker, boot, seeds) ou com bypass (super-admin) → transparente.
 */

export type TenantGuardMode = 'off' | 'log' | 'enforce';

export class TenantIsolationViolationError extends Error {
  constructor(
    readonly model: string,
    readonly operation: string,
    readonly kind: 'args' | 'result',
  ) {
    super(
      `TENANT_ISOLATION_VIOLATION ${model}.${operation} (${kind}): a query ` +
        'tocou dados de outro tenant no contexto de uma requisição autenticada.',
    );
    this.name = 'TenantIsolationViolationError';
  }
}

export function resolveTenantGuardMode(
  configured: string | undefined,
  nodeEnvironment: string | undefined,
): TenantGuardMode {
  if (
    configured === 'off' ||
    configured === 'log' ||
    configured === 'enforce'
  ) {
    return configured;
  }
  // Rollout seguro: detecta (log) em produção até a dívida baseline zerar;
  // bloqueia (enforce) em dev/test para pegar regressão na origem.
  return nodeEnvironment === 'production' ? 'log' : 'enforce';
}

/** Modelos tenant-scoped, da mesma fonte de verdade do gate AST. */
export function loadTenantScopedModels(): Set<string> {
  const candidates = [
    join(__dirname, '..', '..', 'prisma', 'tenant-isolation.contract.json'),
    join(process.cwd(), 'prisma', 'tenant-isolation.contract.json'),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const contract = JSON.parse(readFileSync(path, 'utf8')) as {
      scopeClasses?: Record<string, string[]>;
    };
    const models = new Set<string>();
    for (const klass of ['tenant', 'branchRequired', 'branchOptional']) {
      for (const model of contract.scopeClasses?.[klass] ?? []) {
        models.add(model);
      }
    }
    return models;
  }
  throw new Error(
    'tenant-isolation.contract.json não encontrado — o guard de tenant não pode subir cego.',
  );
}

/**
 * Varre os argumentos coletando valores EXPLÍCITOS de tenantId (raso e em
 * where/data aninhados, formas equals/in). Profundidade limitada: o objetivo é
 * pegar contradições diretas, não interpretar a álgebra inteira do Prisma.
 */
export function collectExplicitTenantIds(
  value: unknown,
  depth = 0,
  out: string[] = [],
): string[] {
  if (depth > 6 || value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const item of value) collectExplicitTenantIds(item, depth + 1, out);
    return out;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'tenantId') {
      if (typeof entry === 'string') out.push(entry);
      else if (entry && typeof entry === 'object') {
        const filter = entry as { equals?: unknown; in?: unknown };
        if (typeof filter.equals === 'string') out.push(filter.equals);
        if (Array.isArray(filter.in)) {
          for (const item of filter.in) {
            if (typeof item === 'string') out.push(item);
          }
        }
      }
      continue;
    }
    collectExplicitTenantIds(entry, depth + 1, out);
  }
  return out;
}

export type QueryHookArgs = {
  model?: string;
  operation: string;
  args: unknown;
  query: (args: unknown) => Promise<unknown>;
};

export type TenantGuardOptions = {
  tenantContext: TenantContextService;
  mode: TenantGuardMode;
  scopedModels: Set<string>;
  logger?: Pick<Logger, 'error' | 'warn'>;
};

/** Exportado para os specs exercitarem o hook sem um PrismaClient real. */
export function createTenantGuardHook(options: TenantGuardOptions) {
  const { tenantContext, mode, scopedModels } = options;
  const logger = options.logger ?? new Logger('TenantGuard');

  const violation = (
    model: string,
    operation: string,
    kind: 'args' | 'result',
  ) => {
    if (mode === 'enforce') {
      throw new TenantIsolationViolationError(model, operation, kind);
    }
    logger.error(
      JSON.stringify({
        event: 'tenant_guard_violation',
        model,
        operation,
        kind,
        mode,
      }),
    );
  };

  const guard = async ({ model, operation, args, query }: QueryHookArgs) => {
    if (!model || !scopedModels.has(model)) return query(args);
    const context = tenantContext.current();
    if (!context?.tenantId || context.bypass) return query(args);

    for (const explicit of collectExplicitTenantIds(args)) {
      if (explicit !== context.tenantId) violation(model, operation, 'args');
    }

    const result = await query(args);

    // Linhas de outro tenant nunca saem do data layer numa requisição
    // autenticada. Checagem no topo do resultado; filhos de include herdam a
    // validade do pai pelas FKs compostas do contrato de schema.
    const rows = Array.isArray(result) ? result : [result];
    for (const row of rows) {
      if (
        row !== null &&
        typeof row === 'object' &&
        'tenantId' in row &&
        typeof (row as { tenantId?: unknown }).tenantId === 'string' &&
        (row as { tenantId: string }).tenantId !== context.tenantId
      ) {
        violation(model, operation, 'result');
      }
    }
    return result;
  };

  return guard;
}

export function createTenantGuardExtension(options: TenantGuardOptions) {
  const guard = createTenantGuardHook(options);
  return Prisma.defineExtension({
    name: 'tenant-guard',
    query: {
      $allModels: {
        $allOperations: guard,
      },
    },
  });
}
