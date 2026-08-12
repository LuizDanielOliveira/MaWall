import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { UpdateFeatureFlagDto } from './dto/update-feature-flag.dto';
import { FeatureFlagsService } from './feature-flags.service';

@UseGuards(PermissionGuard)
@RequireTransactionalMutations('feature-flag')
@Controller('feature-flags')
export class FeatureFlagsController {
  constructor(private readonly featureFlags: FeatureFlagsService) {}

  @Get('effective')
  @Header('Cache-Control', 'no-store')
  getEffective(@CurrentUser() user: JwtPayload) {
    return this.featureFlags.getEffective(user.tenantId);
  }

  @Patch(':key')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('tenant.manage')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('key') key: string,
    @Body() body: UpdateFeatureFlagDto,
  ) {
    return this.featureFlags.recordMutation({
      tenantId: user.tenantId,
      actorId: user.act?.sub ?? user.sub,
      key,
      enabled: body.enabled,
      reason: body.reason,
    });
  }
}
