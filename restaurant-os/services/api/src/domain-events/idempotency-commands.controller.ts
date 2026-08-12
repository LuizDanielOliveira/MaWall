import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { ReconcileIdempotencyCommandDto } from './dto/reconcile-idempotency-command.dto';
import { IdempotencyService } from './idempotency.service';
import { SkipHttpIdempotency } from './skip-http-idempotency.decorator';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@Controller('idempotency/commands')
export class IdempotencyCommandsController {
  constructor(private readonly idempotency: IdempotencyService) {}

  @Get('ambiguous')
  listAmbiguous(
    @CurrentUser() user: JwtPayload,
    @Query('limit') rawLimit?: string,
  ) {
    const parsed = Number(rawLimit ?? 50);
    return this.idempotency.listAmbiguous(
      user.tenantId,
      requireBranchScope(user),
      Number.isFinite(parsed) ? parsed : 50,
    );
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'IDEMPOTENCY_PROTOCOL',
    justification:
      'A reconciliacao opera sobre o proprio journal e nao pode criar recursivamente outro comando no mesmo journal.',
  })
  @Post(':id/reconcile')
  reconcile(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReconcileIdempotencyCommandDto,
  ) {
    return this.idempotency.reconcileAmbiguous({
      tenantId: user.tenantId,
      branchId: requireBranchScope(user),
      actorId: user.sub,
      id,
      confirmation: dto.confirmation,
      reason: dto.reason,
    });
  }
}

function requireBranchScope(user: JwtPayload): string {
  if (!user.branchId) {
    throw new ForbiddenException(
      'Selecione uma filial antes de reconciliar comandos idempotentes.',
    );
  }
  return user.branchId;
}
