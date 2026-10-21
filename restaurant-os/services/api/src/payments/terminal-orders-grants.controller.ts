import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import type { TerminalOrdersEvidence } from './terminal-orders-authorization';
import { TerminalOrdersGrantsService } from './terminal-orders-grants.service';

@RequireTransactionalMutations('terminal-orders-grants')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller(
  'platform/tenants/:tenantId/branches/:branchId/terminal-orders-grants',
)
export class TerminalOrdersGrantsController {
  constructor(private readonly grants: TerminalOrdersGrantsService) {}

  @Get()
  overview(
    @Param('tenantId') tenantId: string,
    @Param('branchId') branchId: string,
  ) {
    return this.grants.overview({ tenantId, branchId });
  }

  @Post()
  @UseGuards(StepUpGuard)
  issue(
    @CurrentUser() actor: JwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('branchId') branchId: string,
    @Body()
    body: {
      reason: string;
      expiresAt: string;
      evidence: TerminalOrdersEvidence;
    },
  ) {
    return this.grants.issue({
      ...body,
      tenantId,
      branchId,
      actorId: actor.sub,
    });
  }

  @Post(':grantId/revoke')
  @UseGuards(StepUpGuard)
  revoke(
    @CurrentUser() actor: JwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('branchId') branchId: string,
    @Param('grantId') grantId: string,
    @Body() body: { reason: string },
  ) {
    return this.grants.revoke({
      tenantId,
      branchId,
      grantId,
      actorId: actor.sub,
      reason: body.reason,
    });
  }
}
