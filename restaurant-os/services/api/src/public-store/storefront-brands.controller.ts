import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  CreateStorefrontBrandDto,
  UpdateStorefrontBrandDto,
} from './dto/storefront-brand.dto';
import { StorefrontBrandsService } from './storefront-brands.service';

/** `branch.manage`, como o resto da aba "Loja publica": marca e identidade publica. */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-brands')
@Controller('v1/storefront/brands')
export class StorefrontBrandsController {
  constructor(private readonly brands: StorefrontBrandsService) {}

  @RequirePermissions('branch.manage')
  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.brands.list(user);
  }

  // Cada tentativa reivindica um endereco publico: rajada e varredura de nomes.
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateStorefrontBrandDto,
  ) {
    return this.brands.create(user, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateStorefrontBrandDto,
  ) {
    return this.brands.update(user, id, dto);
  }
}
