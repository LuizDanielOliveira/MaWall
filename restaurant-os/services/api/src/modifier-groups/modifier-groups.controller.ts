import {
  Body,
  BadRequestException,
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
import { CreateModifierGroupDto } from './dto/create-modifier-group.dto';
import { CreateModifierDto } from './dto/create-modifier.dto';
import { ModifierGroupQueryDto } from './dto/modifier-group-query.dto';
import { SetOptionAvailabilityByNameDto } from './dto/set-option-availability-by-name.dto';
import { UpdateModifierGroupDto } from './dto/update-modifier-group.dto';
import { UpdateModifierDto } from './dto/update-modifier.dto';
import { ModifierGroupsService } from './modifier-groups.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('modifier-group')
@Controller('modifier-groups')
export class ModifierGroupsController {
  constructor(private readonly modifierGroupsService: ModifierGroupsService) {}

  @RequirePermissions('product.view')
  @Get()
  findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: ModifierGroupQueryDto,
  ) {
    return this.modifierGroupsService.findAll(user, query);
  }

  @RequirePermissions('product.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.modifierGroupsService.findOne(user, id);
  }

  @RequirePermissions('product.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateModifierGroupDto) {
    return this.modifierGroupsService.create(user, dto);
  }

  @RequirePermissions('product.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateModifierGroupDto,
  ) {
    return this.modifierGroupsService.update(user, id, dto);
  }

  @RequirePermissions('product.manage')
  @Post(':id/modifiers')
  createModifier(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreateModifierDto,
  ) {
    return this.modifierGroupsService.createModifier(user, id, dto);
  }

  @RequirePermissions('product.manage')
  @Patch(':id/modifiers/:modifierId')
  updateModifier(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('modifierId') modifierId: string,
    @Body() dto: UpdateModifierDto,
  ) {
    return this.modifierGroupsService.updateModifier(user, id, modifierId, dto);
  }

  /**
   * "Esgotar em todo lugar" (Loja publica 2.0): toda opcao com este NOME nos
   * grupos do mesmo cardapio da filial. Mesma permissao de pausar UMA opcao.
   */
  @RequirePermissions('product.manage')
  @Post('options/availability-by-name')
  setAvailabilityByName(
    @CurrentUser() user: JwtPayload,
    @Body() dto: SetOptionAvailabilityByNameDto,
  ) {
    return this.modifierGroupsService.setAvailabilityByName(user, dto);
  }

  @RequirePermissions('product.manage')
  @Post(':id/modifiers/:modifierId/sync-availability')
  syncModifierAvailability(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('modifierId') modifierId: string,
    @Body() body: unknown,
  ) {
    // The stored state is authoritative; the body cannot override state or target.
    if (
      body != null &&
      (typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length)
    )
      throw new BadRequestException(
        'Esta ação não aceita alterações no cadastro.',
      );
    return this.modifierGroupsService.syncModifierAvailability(
      user,
      id,
      modifierId,
    );
  }
}
