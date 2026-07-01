import {
  BadRequestException,
  Controller,
  Get,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { BrainService } from './brain.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('brain')
export class BrainController {
  constructor(private readonly brain: BrainService) {}

  // Estado do cérebro operacional (estágios + fluxo neural), derivado do spine.
  @RequirePermissions('report.view')
  @Get('state')
  state(@CurrentUser() user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.brain.state(user.tenantId, user.branchId);
  }
}
