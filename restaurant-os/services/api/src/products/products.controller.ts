import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { CreateProductDto } from './dto/create-product.dto';
import { ProductQueryDto } from './dto/product-query.dto';
import { UpdateProductAvailabilityDto } from './dto/update-product-availability.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateProductModifierGroupsDto } from './dto/update-product-modifier-groups.dto';
import { ProductsService } from './products.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @RequirePermissions('product.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: ProductQueryDto) {
    return this.productsService.findAll(user, query);
  }

  @RequirePermissions('product.view')
  @Get(':id/modifier-groups')
  getModifierGroups(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.productsService.getModifierGroups(user, id);
  }

  @RequirePermissions('product.manage')
  @Put(':id/modifier-groups')
  updateModifierGroups(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateProductModifierGroupsDto,
  ) {
    return this.productsService.updateModifierGroups(user, id, dto);
  }

  @RequirePermissions('product.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.productsService.findOne(user, id);
  }

  @RequirePermissions('product.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateProductDto) {
    return this.productsService.create(user, dto);
  }

  @RequirePermissions('product.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.update(user, id, dto);
  }

  @RequirePermissions('product.manage')
  @Patch(':id/availability')
  updateAvailability(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateProductAvailabilityDto,
  ) {
    return this.productsService.updateAvailability(user, id, dto);
  }
}
