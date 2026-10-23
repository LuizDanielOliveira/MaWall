import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  CatalogCommandResolutionQueryDto,
  ResolveCatalogCommandDto,
} from './catalog-command-resolution.dto';
import { CatalogCommandResolutionService } from './catalog-command-resolution.service';

/** Local disposition only: no Orders capability or provider write is granted. */
@RequireTransactionalMutations('catalog-command-resolution')
@RequireReleaseCapability('IFOOD_MANAGEMENT_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('integrations/connections/:publicId/catalog-commands')
export class CatalogCommandResolutionController {
  constructor(private readonly resolution: CatalogCommandResolutionService) {}

  @Get('unresolved')
  @RequirePermissions('settings.manage', 'product.view')
  list(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: CatalogCommandResolutionQueryDto,
  ) {
    return this.resolution.list(user, publicId, query.page);
  }

  @Post(':commandId/resolve')
  @HttpCode(200)
  @RequirePermissions('settings.manage', 'product.manage')
  @UseGuards(StepUpGuard)
  resolve(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('commandId') commandId: string,
    @Body() body: ResolveCatalogCommandDto,
  ) {
    return this.resolution.resolve(user, publicId, commandId, body);
  }
}
