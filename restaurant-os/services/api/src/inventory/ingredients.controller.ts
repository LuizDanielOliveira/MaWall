import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CreateIngredientDto } from './dto/create-ingredient.dto';
import { IngredientQueryDto } from './dto/ingredient-query.dto';
import { UpdateIngredientDto } from './dto/update-ingredient.dto';
import { IngredientsService } from './ingredients.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('ingredient')
@Controller('ingredients')
export class IngredientsController {
  constructor(private readonly ingredientsService: IngredientsService) {}

  @RequirePermissions('inventory.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: IngredientQueryDto) {
    return this.ingredientsService.findAll(user, query);
  }

  @RequirePermissions('inventory.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.ingredientsService.findOne(user, id);
  }

  @RequirePermissions('inventory.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateIngredientDto) {
    return this.ingredientsService.create(user, dto);
  }

  @RequirePermissions('inventory.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateIngredientDto,
  ) {
    return this.ingredientsService.update(user, id, dto);
  }
}
