import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../../config/release-capability.guard';
import { requireIdempotencyKey } from '../../domain-events/idempotency-key';
import { RequireIdempotency } from '../../domain-events/require-idempotency.decorator';
import { CreateRestaurantMemoryDto } from './restaurant-memory.dto';
import { RestaurantMemoryService } from './restaurant-memory.service';

@RequireReleaseCapability('AI_MODE', ['read-only', 'confirm', 'autonomous'])
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('assistant/memory')
export class RestaurantMemoryController {
  constructor(private readonly memory: RestaurantMemoryService) {}

  @Get()
  @RequirePermissions('report.view')
  list(@CurrentUser() user: JwtPayload, @Req() request: AuthenticatedRequest) {
    return this.memory.list(this.context(user, request));
  }

  @Post()
  @RequirePermissions('settings.manage')
  @RequireIdempotency({
    scope: 'assistant.memory.create',
    execution: 'domain',
    receiptVersion: 1,
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateRestaurantMemoryDto,
  ) {
    return this.memory.create(
      {
        ...this.context(user, request),
        idempotencyKey: requireIdempotencyKey(
          request.header('idempotency-key'),
        ),
      },
      dto,
    );
  }

  @Delete(':id')
  @RequirePermissions('settings.manage')
  @RequireIdempotency({
    scope: 'assistant.memory.delete',
    execution: 'domain',
    receiptVersion: 1,
  })
  remove(
    @CurrentUser() user: JwtPayload,
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.memory.remove(
      {
        ...this.context(user, request),
        idempotencyKey: requireIdempotencyKey(
          request.header('idempotency-key'),
        ),
      },
      id,
    );
  }

  private context(user: JwtPayload, request: AuthenticatedRequest) {
    if (!user.branchId)
      throw new BadRequestException(
        'Selecione uma filial para acessar a memória.',
      );
    return {
      tenantId: user.tenantId,
      branchId: user.branchId,
      subjectId: user.sub,
      permissions: request.authUser?.permissions ?? [],
    };
  }
}
