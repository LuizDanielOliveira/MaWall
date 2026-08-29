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
import { PrismaService } from '../database/prisma.service';
import {
  ifoodApplicationRef,
  IFOOD_APPLICATION_REF_UNKNOWN,
  withInactivityFallback,
} from './ifood-misuse-metrics';
import {
  IfoodMisuseMetricsService,
  type IfoodApplicationMisuseReport,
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
  /**
   * O total do APLICATIVO (Client ID), somando as conexoes do tenant que
   * compartilham a credencial. `null` quando a aplicacao tem so esta conexao
   * — ali o total seria a copia do retrato acima.
   *
   * `ref` NUNCA e o Client ID: e a impressao digital irreversivel.
   */
  application: {
    ref: string;
    connections: number;
    report: IfoodApplicationMisuseReport;
  } | null;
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
    private readonly prisma: PrismaService,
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
      return {
        connection: summary,
        supported: false,
        report: null,
        application: null,
      };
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
      application: await this.applicationReport(user.tenantId, connection.id),
    };
  }

  /**
   * O TOTAL QUE O IFOOD SOMA. A politica pune a APLICACAO (Client ID) e o
   * nivel III bloqueia as APIs para todos os merchants integrados por ela:
   * duas filiais com o mesmo Client ID podem aparecer em 0,8% cada enquanto o
   * numero do parceiro esta em 1,6%, e a tela ficaria verde no dia do
   * bloqueio.
   *
   * Escopo de TENANT: e o que o gate de escopo exige e o que faz sentido —
   * somar credenciais de contratantes diferentes inventaria uma taxa que
   * nenhum aplicativo tem.
   */
  private async applicationReport(tenantId: string, connectionId: string) {
    const peers = await this.prisma.integrationConnection.findMany({
      where: { tenantId, provider: 'ifood' },
      select: { id: true, config: true, secretRef: true },
    });
    const self = peers.find((peer) => peer.id === connectionId);
    if (!self) return null;
    const ref = ifoodApplicationRef(ifoodApplicationMaterial(self));
    if (ref === IFOOD_APPLICATION_REF_UNKNOWN) return null;
    const ids = peers
      .filter(
        (peer) => ifoodApplicationRef(ifoodApplicationMaterial(peer)) === ref,
      )
      .map((peer) => peer.id);
    // Uma conexao so: o agregado seria a copia do retrato da conexao, e a
    // tela mostraria o mesmo numero duas vezes com dois nomes.
    if (ids.length < 2) return null;
    return {
      ref,
      connections: ids.length,
      report: await this.misuse.snapshotApplication(ref, ids),
    };
  }
}

/**
 * Material identificador da aplicacao. NUNCA sai daqui: o que a resposta
 * carrega e a impressao digital de `ifoodApplicationRef`. `config.clientId` e
 * o caminho normal do assistente; sem ele, a `secretRef` selada agrupa quem
 * aponta para a mesma credencial e separa o resto — mede-se menos, nunca se
 * inventa um total.
 */
function ifoodApplicationMaterial(connection: {
  config: unknown;
  secretRef: string | null;
}): string | null {
  const config = connection.config;
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const clientId = (config as Record<string, unknown>).clientId;
    if (typeof clientId === 'string' && clientId.trim()) {
      return clientId.trim();
    }
  }
  return connection.secretRef ?? null;
}
