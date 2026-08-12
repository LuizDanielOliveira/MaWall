import { Injectable, Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export const SYSTEM_SCOPE_ALLOWLIST = {
  'database-bootstrap': ['PrismaService.onModuleInit'],
  'health-readiness': ['PrismaService.probeReadiness'],
  'background-job-execution': ['BackgroundJobProcessor.process'],
  'integration-observability': ['IntegrationObservabilityService.refresh'],
  'outbox-observability': ['OutboxObservabilityService.refresh'],
  'tenant-discovery': ['PublicStoreResolverService.resolve'],
  'identity-resolution': [
    'UsersService.resolveIdentity',
    'AuthService.resolveIdentity',
  ],
  'identity-action': [
    'IdentityActionService.requestPasswordReset',
    'IdentityActionService.complete',
  ],
  'tenant-provisioning': [
    'TenantsService.provision',
    'TenantsService.rollbackProvision',
    'SelfSignupService.signup',
  ],
  'platform-administration': ['SuperAdminGuard.canActivate'],
  'test-fixture': ['TenantIsolationTestHarness'],
} as const satisfies Record<string, readonly string[]>;

export type SystemScopeName = keyof typeof SYSTEM_SCOPE_ALLOWLIST;

export type TenantScope = {
  kind: 'tenant';
  tenantId: string;
};

export type SystemScope = {
  kind: 'system';
  name: SystemScopeName;
  owner: string;
  reason: string;
  subject?: string;
};

export type DatabaseScope = TenantScope | SystemScope;

export type SystemScopeRequest = Omit<SystemScope, 'kind'>;

export type SystemScopeAudit = SystemScopeRequest & {
  count: number;
};

const systemScopeLogger = new Logger('TenantSystemScope');
const systemScopeAudits = new Map<string, SystemScopeAudit>();
const MAX_SYSTEM_SCOPE_AUDIT_SERIES = 128;

function assertSystemScopeRequest(
  request: SystemScopeRequest,
): asserts request is SystemScopeRequest {
  const owners = SYSTEM_SCOPE_ALLOWLIST[request.name] as
    readonly string[] | undefined;
  if (!owners || !owners.includes(request.owner)) {
    throw new Error(
      `SYSTEM_SCOPE_NOT_ALLOWLISTED name=${String(request.name)} owner=${request.owner}`,
    );
  }
  if (request.reason.trim().length < 12) {
    throw new Error('SYSTEM_SCOPE_REASON_REQUIRED');
  }
  if (
    request.name === 'background-job-execution' &&
    (!request.subject || !BACKGROUND_SYSTEM_SCOPE_SUBJECTS.has(request.subject))
  ) {
    throw new Error('SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED');
  }
  if (
    request.name === 'platform-administration' &&
    (!request.subject || request.subject.trim().length < 3)
  ) {
    throw new Error('SYSTEM_SCOPE_SUBJECT_REQUIRED');
  }
}

const BACKGROUND_SYSTEM_SCOPE_SUBJECTS = new Set([
  'outbox.relay',
  'webhook.delivery',
  'integration.sync',
  'projection.catch-up',
  'deadline.scan',
  'operational-load.capture',
  'operational-alerts.scan',
  'public-order.expire',
  'sinapse.pattern.refresh',
  'sinapse.outcome.evaluate',
  'sinapse.consolidation.run',
  'sinapse.initiative.scan',
]);

function auditSystemScope(request: SystemScopeRequest) {
  const key = `${request.name}\0${request.owner}\0${request.subject ?? ''}\0${request.reason}`;
  const current = systemScopeAudits.get(key);
  if (!current && systemScopeAudits.size >= MAX_SYSTEM_SCOPE_AUDIT_SERIES) {
    throw new Error('SYSTEM_SCOPE_AUDIT_CARDINALITY_EXCEEDED');
  }
  systemScopeAudits.set(key, {
    ...request,
    count: (current?.count ?? 0) + 1,
  });
  systemScopeLogger.log(
    JSON.stringify({ event: 'system_scope_entered', ...request }),
  );
}

export function readSystemScopeAudits(): SystemScopeAudit[] {
  return [...systemScopeAudits.values()].sort((a, b) =>
    `${a.name}:${a.owner}:${a.subject ?? ''}:${a.reason}`.localeCompare(
      `${b.name}:${b.owner}:${b.subject ?? ''}:${b.reason}`,
    ),
  );
}

/** Somente para testes: auditoria real continua no log estruturado do processo. */
export function resetSystemScopeAudits() {
  systemScopeAudits.clear();
}

export type TenantContext = {
  /** Tenant autenticado da requisição; null até o JwtAuthGuard vincular. */
  tenantId: string | null;
  /**
   * Violações de isolamento observadas NESTA requisição.
   *
   * O `tenant-guard.extension.ts` também conta, mas num `Map` de nível de
   * módulo — de processo inteiro, sem escopo. Aquele contador serve para
   * alimentar métrica; não serve para decidir nada sobre uma requisição:
   * sob concorrência ele soma a violação de outra requisição e perde a sua, e
   * o teto de séries silencia rótulos novos. Aqui a contagem vive no
   * `AsyncLocalStorage`, então pertence a quem a causou.
   */
  isolationViolations: number;
  /**
   * Bloqueia violação de isolamento NESTA requisição. Produção aceita somente
   * `TENANT_GUARD_MODE=enforce`; este sinal continua útil em testes e em
   * ambientes locais deliberadamente configurados como `log`.
   *
   * Isto é um flag de CONTEXTO e não um segundo `PrismaClient` de propósito:
   * um client dedicado traria um segundo pool de conexões (o principal tem 10),
   * duplicaria `statement_timeout` e `search_path`, e não valeria dentro de uma
   * `$transaction` aberta pelo client principal.
   */
  strictIsolation: boolean;
  /** Escopo explícito que autoriza qualquer acesso a dados tenant-scoped. */
  scope: DatabaseScope | null;
};

/**
 * Storage em nível de módulo DE PROPÓSITO: o guard de runtime do Prisma só
 * funciona se o middleware HTTP, o JwtAuthGuard e o PrismaService enxergarem
 * o MESMO AsyncLocalStorage — mesmo quando specs/worker constroem instâncias
 * manualmente fora do container de DI.
 */
const storage = new AsyncLocalStorage<TenantContext>();

/**
 * PrismaPromise e outros thenables sao preguicosos: a consulta so comeca
 * quando alguem chama `.then`. Se o callback apenas devolver esse objeto, o
 * consumidor pode aguarda-lo depois que `AsyncLocalStorage.run` ja retornou e
 * a consulta nasce sem escopo. Assimila-lo numa Promise nativa ainda dentro do
 * contexto preserva o escopo ate a conclusao, sem transformar callbacks
 * estritamente sincronos em assincronos.
 */
function settleLazyResultWithinScope<T>(result: T): T {
  if (
    result !== null &&
    (typeof result === 'object' || typeof result === 'function') &&
    typeof (result as { then?: unknown }).then === 'function'
  ) {
    return (async () => await result)() as T;
  }
  return result;
}

@Injectable()
export class TenantContextService {
  /** Abre um contexto vazio para a requisição (middleware, antes dos guards). */
  open<T>(callback: () => T): T {
    return storage.run(
      {
        tenantId: null,
        isolationViolations: 0,
        strictIsolation: false,
        scope: null,
      },
      () => settleLazyResultWithinScope(callback()),
    );
  }

  /** Executa um bloco já com tenant fixo (jobs, testes). */
  runWithTenant<T>(tenantId: string, callback: () => T): T {
    const normalizedTenantId = tenantId.trim();
    if (!normalizedTenantId) throw new Error('TENANT_SCOPE_ID_REQUIRED');
    return storage.run(
      {
        tenantId: normalizedTenantId,
        isolationViolations: 0,
        strictIsolation: false,
        scope: { kind: 'tenant', tenantId: normalizedTenantId },
      },
      () => settleLazyResultWithinScope(callback()),
    );
  }

  /**
   * Executa trabalho deliberadamente cross-tenant/global.
   *
   * O par nome+dono precisa estar no allowlist compilado e a justificativa é
   * obrigatória. Cada entrada gera log estruturado e contador inspecionável;
   * portanto um job não consegue transformar "faltou contexto" em bypass
   * silencioso.
   */
  runWithSystemScope<T>(request: SystemScopeRequest, callback: () => T): T {
    assertSystemScopeRequest(request);
    auditSystemScope(request);
    return storage.run(
      {
        tenantId: null,
        isolationViolations: 0,
        strictIsolation: true,
        scope: { kind: 'system', ...request },
      },
      () => settleLazyResultWithinScope(callback()),
    );
  }

  /** Vincula o tenant autenticado ao contexto aberto (JwtAuthGuard). */
  bindTenant(tenantId: string) {
    const store = storage.getStore();
    const normalizedTenantId = tenantId.trim();
    if (!normalizedTenantId) throw new Error('TENANT_SCOPE_ID_REQUIRED');
    if (store) {
      store.tenantId = normalizedTenantId;
      store.scope = { kind: 'tenant', tenantId: normalizedTenantId };
    }
  }

  /**
   * Converte a requisição autenticada em SystemScope de plataforma. Não existe
   * passe booleano: a elevação passa pelo mesmo allowlist e auditoria globais.
   */
  elevateToPlatform(subject: string) {
    const store = storage.getStore();
    if (!store) throw new Error('SYSTEM_SCOPE_CONTEXT_REQUIRED');
    const request: SystemScopeRequest = {
      name: 'platform-administration',
      owner: 'SuperAdminGuard.canActivate',
      reason: 'Executar rota administrativa cross-tenant autenticada',
      subject,
    };
    assertSystemScopeRequest(request);
    auditSystemScope(request);
    store.tenantId = null;
    store.strictIsolation = true;
    store.scope = { kind: 'system', ...request };
  }

  /**
   * Exige isolamento estrito nesta requisição mesmo em ambiente local `log`.
   * Usado pela superfície pública anônima, onde o tenant vem de entrada do
   * visitante.
   *
   * Só aperta, nunca afrouxa — não existe caminho para desligar.
   */
  enforceStrictIsolation() {
    const store = storage.getStore();
    if (store) store.strictIsolation = true;
  }

  /**
   * Registra uma violação na requisição corrente. Chamado pelo guard do Prisma
   * em QUALQUER modo — inclusive `log`, porque contar não é bloquear.
   */
  recordIsolationViolation() {
    const store = storage.getStore();
    if (store) store.isolationViolations += 1;
  }

  /** Violações desta requisição. Zero quando não há contexto aberto. */
  isolationViolations() {
    return storage.getStore()?.isolationViolations ?? 0;
  }

  current(): TenantContext | undefined {
    return storage.getStore();
  }
}
