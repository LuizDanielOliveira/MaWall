import { parseTenantGuardCanaryConfig } from '../database/tenant-guard.policy';

export type TenantGuardEntrypointProfile = 'api' | 'worker' | 'consumer';

export type TenantGuardEntrypointIssue =
  | 'TENANT_GUARD_CANARY_API_ONLY'
  | 'TENANT_GUARD_CANARY_PROCESS_UNSAFE'
  | 'TENANT_GUARD_CANARY_SCOPES_INVALID';

export class TenantGuardEntrypointError extends Error {
  readonly code: TenantGuardEntrypointIssue;

  constructor(code: TenantGuardEntrypointIssue) {
    super(code);
    this.name = 'TenantGuardEntrypointError';
    this.code = code;
  }
}

/**
 * Barreira anterior a telemetry, Nest, Prisma, filas ou sockets. Ela nao
 * serializa o JSON de escopos: somente codigos estaveis podem sair do boot.
 */
export function tenantGuardEntrypointIssues(
  environment: Record<string, unknown>,
  profile: TenantGuardEntrypointProfile,
): TenantGuardEntrypointIssue[] {
  if (environment.TENANT_GUARD_MODE !== 'canary') return [];

  const issues: TenantGuardEntrypointIssue[] = [];
  if (profile !== 'api') issues.push('TENANT_GUARD_CANARY_API_ONLY');

  try {
    parseTenantGuardCanaryConfig(
      typeof environment.TENANT_GUARD_CANARY_SCOPES === 'string'
        ? environment.TENANT_GUARD_CANARY_SCOPES
        : undefined,
    );
  } catch {
    issues.push('TENANT_GUARD_CANARY_SCOPES_INVALID');
  }

  if (
    environment.FLEET_PROCESS_ROLE !== 'api' ||
    environment.BACKGROUND_JOBS_ROLE !== 'api' ||
    environment.BACKGROUND_JOBS_MODE !== 'queue' ||
    environment.BACKGROUND_JOB_SCHEDULERS_ENABLED !== 'false' ||
    environment.KAFKA_CONSUMER_ENABLED === 'true'
  ) {
    issues.push('TENANT_GUARD_CANARY_PROCESS_UNSAFE');
  }
  return issues;
}

export function assertTenantGuardEntrypoint(
  environment: Record<string, unknown>,
  profile: TenantGuardEntrypointProfile,
): void {
  const [issue] = tenantGuardEntrypointIssues(environment, profile);
  if (issue) throw new TenantGuardEntrypointError(issue);
}
