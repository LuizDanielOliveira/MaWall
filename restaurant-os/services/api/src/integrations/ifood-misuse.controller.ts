import {
  BadRequestException,
  Controller,
  Get,
  Param,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { withInactivityFallback } from './ifood-misuse-metrics';
import {
  IfoodMisuseMetricsService,
  type IfoodMisuseReport,
} from './ifood-misuse-metrics.service';
import { IntegrationConnectionsService } from './integration-connections.service';

export type IfoodMisuseResponse = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: string;
    lastSuccessfulSyncAt: string | null;
  };
  /** `false` = provedor sem politica de uso indevido medida (nao e iFood). */
  supported: boolean;
  report: IfoodMisuseReport | null;
};

/**
 * Uso da API do iFood por conexao — o que a politica de uso indevido do
 * parceiro mede nas ultimas 24 h, visto do nosso lado.
 *
 * Fora de `IntegrationsController` pelo mesmo motivo do merchant: aquele
 * exige `settings.manage` na classe, e descobrir que o polling esta rapido
 * demais (ou que o ack caiu) nao e reconfigurar integracao — e `settings.view`.
 */
@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('integrations')
export class IfoodMisuseController {
  constructor(
    private readonly connections: IntegrationConnectionsService,
    private readonly misuse: IfoodMisuseMetricsService,
  ) {}

  @Get('connections/:publicId/misuse')
  @RequirePermissions('settings.view')
  async misuseReport(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<IfoodMisuseResponse> {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    const connection = await this.connections.findScoped(
      user.tenantId,
      user.branchId,
      publicId,
    );
    const summary = {
      publicId: connection.publicId,
      provider: connection.provider,
      displayName: connection.displayName,
      status: connection.status,
      lastSuccessfulSyncAt:
        connection.lastSuccessfulSyncAt?.toISOString() ?? null,
    };
    if (connection.provider !== 'ifood') {
      return { connection: summary, supported: false, report: null };
    }
    const report = await this.misuse.snapshot(connection.id);
    // Inatividade de 90 dias nao cabe na janela de 24 h do gravador: o
    // ultimo sync bem-sucedido do banco completa o veredito quando nao ha
    // amostra nenhuma.
    const completed = withInactivityFallback(
      report,
      connection.lastSuccessfulSyncAt?.getTime() ?? null,
    );
    return {
      connection: summary,
      supported: true,
      report: { ...report, ...completed, mirror: report.mirror },
    };
  }
}
