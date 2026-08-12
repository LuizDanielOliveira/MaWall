import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { SimulatorService } from './simulator.service';

interface WhatIfBody {
  until?: string;
  shiftReadyEarlierMinutes?: number;
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('simulator')
export class SimulatorController {
  constructor(private readonly simulator: SimulatorService) {}

  // Digital twin: replay até T + contrafactual + diff. Off-critical-path,
  // não altera nada — só lê o event store e devolve métricas comparativas.
  @RequirePermissions('report.view')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Executa replay contrafactual somente em memoria e nao persiste efeitos.',
  })
  @Post('what-if')
  whatIf(@CurrentUser() user: JwtPayload, @Body() body: WhatIfBody) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.simulator.whatIf(user.tenantId, user.branchId, {
      until: body.until ? new Date(body.until) : undefined,
      shiftReadyEarlierMinutes: body.shiftReadyEarlierMinutes,
    });
  }
}
