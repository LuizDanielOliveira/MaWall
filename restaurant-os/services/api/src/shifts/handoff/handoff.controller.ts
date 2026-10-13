import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest, JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { requireIdempotencyKey } from '../../domain-events/idempotency-key';
import { RequireIdempotency } from '../../domain-events/require-idempotency.decorator';
import { CreateHandoffDto } from './handoff.dto';
import { HandoffService } from './handoff.service';
import { HANDOFF_PERMISSIONS } from './handoff.types';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions(...HANDOFF_PERMISSIONS)
@Controller('shifts/handoff')
export class HandoffController {
  constructor(private readonly handoff: HandoffService) {}

  @Get('context')
  context(
    @CurrentUser() user: JwtPayload,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.handoff.context({
      user,
      permissions: request.authUser?.permissions ?? [],
    });
  }

  @Get(':id')
  get(
    @CurrentUser() user: JwtPayload,
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.handoff.get(
      { user, permissions: request.authUser?.permissions ?? [] },
      id,
    );
  }

  @Post()
  @RequireIdempotency({
    scope: 'shift.handoff.create',
    execution: 'domain',
    receiptVersion: 1,
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateHandoffDto,
  ) {
    return this.handoff.create(
      { user, permissions: request.authUser?.permissions ?? [] },
      requireIdempotencyKey(request.header('idempotency-key')),
      dto,
    );
  }

  @Post(':id/acknowledge')
  @RequireIdempotency({
    scope: 'shift.handoff.acknowledge',
    execution: 'domain',
    receiptVersion: 1,
  })
  acknowledge(
    @CurrentUser() user: JwtPayload,
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.handoff.acknowledge(
      { user, permissions: request.authUser?.permissions ?? [] },
      requireIdempotencyKey(request.header('idempotency-key')),
      id,
    );
  }
}
