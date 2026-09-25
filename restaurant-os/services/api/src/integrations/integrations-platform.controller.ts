import {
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
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  IfoodProductionGrantsService,
  type IssueIfoodProductionGrant,
} from './ifood-production-grants.service';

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
    const health = await this.connections.test(tenantId, branchId, publicId);
    if (
      !health.ok ||
      health.details?.executionRevision !== body.expectedExecutionRevision
    )
      throw new BadRequestException(
        'Teste atual da fonte e revisao correspondente obrigatorios.',
      );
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
}
