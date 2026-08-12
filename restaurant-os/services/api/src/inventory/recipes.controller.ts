import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { UpdateRecipeDto } from './dto/update-recipe.dto';
import { RecipesService } from './recipes.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('recipe')
@Controller('products')
export class RecipesController {
  constructor(private readonly recipesService: RecipesService) {}

  @RequirePermissions('inventory.view')
  @Get(':id/recipe')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.recipesService.findByProduct(user, id);
  }

  @RequirePermissions('inventory.manage')
  @Put(':id/recipe')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateRecipeDto,
  ) {
    return this.recipesService.update(user, id, dto);
  }
}
