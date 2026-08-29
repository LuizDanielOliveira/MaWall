import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationConnectionStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  TenantContextService,
  type SystemScopeRequest,
} from '../database/tenant-context.service';

export const NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR =
  'NUVEM_FISCAL_SECRETS_MASTER_KEY_REQUIRED';

/**
 * O escopo deste preflight.
 *
 * A varredura atravessa TODOS os tenants por natureza: a pergunta e "algum
 * cliente ainda depende da chave mestra que este processo nao tem?", e ela
 * corre no `onApplicationBootstrap` — nao existe requisicao, nem tenant, a
 * quem atribui-la. Sob `TENANT_GUARD_MODE=enforce` uma leitura sem escopo e
 * recusada com `TenantScopeRequiredError`, e a recusa esta certa: o que
 * faltava era declarar o escopo de sistema, nao afrouxar o guarda.
 */
export const NUVEM_FISCAL_PREFLIGHT_SYSTEM_SCOPE = {
  name: 'fiscal-secrets-preflight',
  owner: 'NuvemFiscalSecretsPreflight.onApplicationBootstrap',
  reason:
    'Verificar se alguma conexao Nuvem Fiscal ativa ainda exige a chave mestra antes de servir',
} as const satisfies SystemScopeRequest;

/**
 * The environment schema covers an explicitly enabled fiscal profile. This
 * database check covers rolling deployments where an already-active Nuvem
 * Fiscal connection exists even if the new flag was omitted. It never reads
 * or logs the encrypted reference itself.
 */
@Injectable()
export class NuvemFiscalSecretsPreflight implements OnApplicationBootstrap {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>('NODE_ENV') !== 'production') return;
    if (this.config.get<string>('SECRETS_MASTER_KEY')) return;

    const activeConnection = await this.tenantContext.runWithSystemScope(
      NUVEM_FISCAL_PREFLIGHT_SYSTEM_SCOPE,
      () =>
        this.prisma.integrationConnection.findFirst({
          where: {
            provider: 'nuvem-fiscal',
            status: {
              in: [
                IntegrationConnectionStatus.ACTIVE,
                IntegrationConnectionStatus.DEGRADED,
              ],
            },
          },
          select: { id: true },
        }),
    );

    if (activeConnection) {
      throw new Error(NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR);
    }
  }
}
