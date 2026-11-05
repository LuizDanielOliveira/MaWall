import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CategoriesService } from './categories.service';
import { CategoryQueryDto } from './dto/category-query.dto';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

type PermissionedRequest = { authUser?: { permissions: string[] } };

/**
 * Mudar em quais lojas a categoria aparece muda o que cada loja vende: e decisao
 * de quem gerencia a filial, nao de quem so edita o cardapio. A permissao mora em
 * `authUser` (o JWT nao a carrega), por isso a pergunta e feita aqui.
 */
function canChooseStores(request: PermissionedRequest) {
  return request.authUser?.permissions.includes('branch.manage') === true;
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('category')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @RequirePermissions('product.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: CategoryQueryDto) {
    return this.categoriesService.findAll(user, query);
  }

  @RequirePermissions('product.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.categoriesService.findOne(user, id);
  }

  @RequirePermissions('product.manage')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateCategoryDto,
    @Req() request: PermissionedRequest,
  ) {
    return this.categoriesService.create(user, dto, {
      canChooseStores: canChooseStores(request),
    });
  }

  @RequirePermissions('product.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCategoryDto,
    @Req() request: PermissionedRequest,
  ) {
    return this.categoriesService.update(user, id, dto, {
      canChooseStores: canChooseStores(request),
    });
  }
}
