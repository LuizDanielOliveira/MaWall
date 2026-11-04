import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Get,
  Optional,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  IfoodProductionGrantsService,
  type IssueIfoodProductionGrant,
} from './ifood-production-grants.service';
import { IFOOD_MERCHANT_MODULE_REFUSED } from './ifood-merchant-probe';

/**
 * O 502 do diagnostico que NAO interrompe o grant: `GET /merchants` recusado
 * POR MODULO (o app so tem Order e Events). Qualquer outra recusa —
 * credencial, posse, instabilidade — continua interrompendo como sempre; o
 * que fazer com a recusa por modulo (dispensa ou renovacao) e `issue()` quem
 * decide.
 */
function isModuleRefusal(error: unknown) {
  if (!(error instanceof BadGatewayException)) return false;
  const response = error.getResponse();
  return (
    typeof response === 'object' &&
    response !== null &&
    (response as { code?: unknown }).code === IFOOD_MERCHANT_MODULE_REFUSED
  );
}

@RequireTransactionalMutations('integration-platform')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform/tenants/:tenantId/integrations')
export class IntegrationsPlatformController {
  constructor(
    private readonly connections: IntegrationConnectionsService,
    @Optional() private readonly grants?: IfoodProductionGrantsService,
  ) {}

  @Post('branches/:branchId/connections/:publicId/ifood-production-grants')
  @UseGuards(StepUpGuard)
  async grantIfoodOrders(
    @CurrentUser() user: JwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('branchId') branchId: string,
    @Param('publicId') publicId: string,
    @Body()
    body: Omit<
      IssueIfoodProductionGrant,
      'tenantId' | 'branchId' | 'publicId' | 'actorId'
    >,
  ) {
    if (!this.grants)
      throw new BadRequestException('Autorizacao indisponivel.');
    // O diagnostico roda SEMPRE, e grava o desfecho na conexao antes de
    // responder. A recusa POR MODULO deixa de interromper aqui: quem decide
    // e `issue()`, sobre a linha travada — a dispensa e exigida no rascunho
    // E na conexao viva cuja sonda acabou de ser recusada (inclusive a linha
    // legada nunca sondada, que `test()` degrada); so a renovacao sob grant
    // que JA tem a dispensa passa sem outra (sem isso, o app sem o modulo
    // Merchant nunca renovaria o grant de 30 dias). Tudo com
    // IFOOD_MERCHANT_WAIVER_REQUIRED. A revisao esperada tambem e conferida la.
    const moduleRefused = await this.repeatDiagnostic(
      tenantId,
      branchId,
      publicId,
      body.expectedExecutionRevision,
    );
    if (!moduleRefused && body.merchantProbeWaiver)
      // A sonda passou: a dispensa nao tem o que dispensar. Recusar aqui
      // (em vez de emitir e ignorar) evita um grant "com dispensa" que nunca
      // precisou dela — e o mesmo veredito que `issue()` daria.
      throw new BadRequestException({
        code: 'IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE',
        message:
          'O Verificar acesso listou a loja: emita o grant sem merchantProbeWaiver.',
      });
    return this.grants.issue({
      ...body,
      tenantId,
      branchId,
      publicId,
      actorId: user.sub,
    });
  }

  @Post('branches/:branchId/ifood-production-grants/:grantId/revoke')
  @UseGuards(StepUpGuard)
  revokeIfoodOrders(
    @CurrentUser() user: JwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('branchId') branchId: string,
    @Param('grantId') grantId: string,
    @Body() body: { reason: string },
  ) {
    if (!this.grants)
      throw new BadRequestException('Autorizacao indisponivel.');
    return this.grants.revoke({
      tenantId,
      branchId,
      grantId,
      actorId: user.sub,
      reason: body.reason,
    });
  }

  /**
   * Renova de uma vez todo grant vivo da conta, com a mesma validade e um unico
   * motivo; a resposta traz o desfecho de cada linha. Super-admin e MFA recente,
   * como emitir e revogar.
   *
   * `execution: 'domain'`, e nao o recibo HTTP da classe: o recibo abre UMA
   * transacao em volta do handler inteiro, e aqui cada linha tem a sua (a falha
   * de uma nao pode desfazer as outras). A identidade e do grant vivo: repetir
   * renova o mesmo grant, nunca cria outro.
   */
  @Post('ifood-production-grants/renew-all')
  @RequireIdempotency({
    scope: 'integration-platform.renew-all-ifood-orders',
    execution: 'domain',
  })
  @UseGuards(StepUpGuard)
  renewAllIfoodOrders(
    @CurrentUser() user: JwtPayload,
    @Param('tenantId') tenantId: string,
    @Body() body: { expiresAt: string; reason: string },
  ) {
    if (!this.grants)
      throw new BadRequestException('Autorizacao indisponivel.');
    return this.grants.renewAllLive({
      tenantId,
      actorId: user.sub,
      expiresAt: body.expiresAt,
      reason: body.reason,
      probe: (connection) =>
        this.repeatDiagnostic(
          tenantId,
          connection.branchId,
          connection.publicId,
          connection.executionRevision,
        ),
    });
  }

  /**
   * O quadro dos grants de pedidos do iFood da conta: identidade efetiva,
   * loja e validade. So leitura; emitir, renovar e revogar seguem nas rotas
   * acima, com MFA.
   */
  @Get('ifood-production-grants')
  ifoodProductionGrants(@Param('tenantId') tenantId: string) {
    if (!this.grants)
      throw new BadRequestException('Autorizacao indisponivel.');
    return this.grants.overview(tenantId);
  }

  @Get('data-health')
  dataHealth(@Param('tenantId') tenantId: string) {
    return this.connections.dataHealthForTenant(tenantId);
  }

  @Post('branches/:branchId/secrets/:provider/environment')
  @UseGuards(StepUpGuard)
  importEnvironmentSecret(
    @CurrentUser() user: JwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('branchId') branchId: string,
    @Param('provider') provider: string,
    @Body() body: { environmentRef?: string },
  ) {
    return this.connections.importEnvironmentSecret({
      tenantId,
      branchId,
      provider,
      environmentRef: String(body.environmentRef ?? ''),
      actorId: user.sub,
    });
  }

  /**
   * O diagnostico que toda renovacao repete: devolve se a recusa foi POR MODULO
   * (a unica que nao interrompe; quem decide e `issue()`). Qualquer outra recusa,
   * ou uma revisao que nao e a esperada, lanca.
   */
  private async repeatDiagnostic(
    tenantId: string,
    branchId: string,
    publicId: string,
    expectedExecutionRevision: number,
  ) {
    try {
      const health = await this.connections.test(tenantId, branchId, publicId);
      if (
        !health.ok ||
        health.details?.executionRevision !== expectedExecutionRevision
      )
        throw new BadRequestException(
          'Teste atual da fonte e revisao correspondente obrigatorios.',
        );
      return false;
    } catch (error) {
      if (!isModuleRefusal(error)) throw error;
      return true;
    }
  }
}
