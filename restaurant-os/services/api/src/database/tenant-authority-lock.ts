import { Prisma } from '@prisma/client';

/**
 * Serializador comum de mutacoes que podem REDUZIR autoridade de um tenant.
 *
 * A versao faz parte da identidade de proposito: trocar o protocolo de lock
 * exige uma migracao coordenada entre CLI e API, nunca uma mudanca silenciosa
 * de string em apenas um writer.
 */
export const TENANT_AUTHORITY_LOCK_VERSION = 'v1';
export const TENANT_AUTHORITY_LOCK_PREFIX = `tenant-authority:${TENANT_AUTHORITY_LOCK_VERSION}`;

export function tenantAuthorityLockIdentity(tenantId: string): string {
  const normalized = tenantId.trim();
  if (!normalized) throw new Error('tenantId is required for authority lock');
  return `${TENANT_AUTHORITY_LOCK_PREFIX}:${normalized}`;
}

export async function lockTenantAuthorityWithin(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  tenantId: string,
): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenantAuthorityLockIdentity(tenantId)}, 0)) IS NULL AS "locked"`,
  );
}
