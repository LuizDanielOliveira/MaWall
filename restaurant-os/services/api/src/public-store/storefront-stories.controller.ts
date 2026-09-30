import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  CreateStorefrontStoryDto,
  ReorderVitrineItemsDto,
  UpdateStorefrontStoryDto,
} from './dto/storefront-vitrine-item.dto';
import { StorefrontStoriesService } from './storefront-stories.service';

/**
 * Stories da vitrine (Loja App v5, §2.4) — lado do dono. Mesma permissao,
 * mesma idempotencia e mesmo motivo do controller de banners ao lado.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-stories')
@Controller('v1/storefront/stories')
export class StorefrontStoriesController {
  constructor(private readonly stories: StorefrontStoriesService) {}

  @RequirePermissions('branch.manage')
  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.stories.list(user);
  }

  @RequirePermissions('branch.manage')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateStorefrontStoryDto,
  ) {
    return this.stories.create(user, dto);
  }

  @RequirePermissions('branch.manage')
  @Put('order')
  reorder(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ReorderVitrineItemsDto,
  ) {
    return this.stories.reorder(user, dto.ids);
  }

  @RequirePermissions('branch.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateStorefrontStoryDto,
  ) {
    return this.stories.update(user, id, dto);
  }

  @RequirePermissions('branch.manage')
  @Delete(':id')
  remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.stories.remove(user, id);
  }
}
