import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';

type TenantTestCallback = () => void | Promise<void>;

export type TenantScopedFixture = {
  runInTenant<T>(callback: () => T): T;
};

/**
 * Fronteira comum para fixtures de integração com banco real.
 *
 * O único bypass global exposto é a criação do registro-raiz `Tenant`.
 * Seeds, casos e limpeza continuam obrigados a entrar por `runInTenant`.
 */
export class TenantIntegrationHarness {
  readonly tenantContext = new TenantContextService();

  createPrisma(config: ConfigService): PrismaService {
    return new PrismaService(config, this.tenantContext);
  }

  runInTenant<T>(tenantId: string, callback: () => T): T {
    return this.tenantContext.runWithTenant(tenantId, callback);
  }

  createTenant(prisma: PrismaService, args: Prisma.TenantCreateArgs) {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Criar tenant global da fixture no banco descartavel',
      },
      () => prisma.tenant.create(args),
    );
  }
}

/** Registra um caso Jest cuja execução inteira permanece em TenantScope. */
export function defineTenantIntegrationTest(
  fixture: () => TenantScopedFixture,
) {
  return (
    name: string,
    callback: TenantTestCallback,
    timeout?: number,
  ): void => {
    it(name, () => fixture().runInTenant(callback), timeout);
  };
}
