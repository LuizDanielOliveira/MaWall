import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationConnectionStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

export const NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR =
  'NUVEM_FISCAL_SECRETS_MASTER_KEY_REQUIRED';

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
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>('NODE_ENV') !== 'production') return;
    if (this.config.get<string>('SECRETS_MASTER_KEY')) return;

    const activeConnection = await this.prisma.integrationConnection.findFirst({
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
    });

    if (activeConnection) {
      throw new Error(NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR);
    }
  }
}
