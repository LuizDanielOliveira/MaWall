import {
  Body,
  Controller,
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
import { CreateFloorMapDto } from './dto/create-floor-map.dto';
import { SaveFloorMapLayoutDto } from './dto/save-floor-map-layout.dto';
import { SaveFloorMapStudioDto } from './dto/save-floor-map-studio.dto';
import { UpdateFloorMapDto } from './dto/update-floor-map.dto';
import { FloorMapsService } from './floor-maps.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('floor-map')
@Controller('floor-maps')
export class FloorMapsController {
  constructor(private readonly floorMapsService: FloorMapsService) {}

  @RequirePermissions('floor_map.view')
  @Get('active')
  findActive(@CurrentUser() user: JwtPayload) {
    return this.floorMapsService.findActive(user);
  }

  @RequirePermissions('floor_map.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.floorMapsService.findOne(user, id);
  }

  @RequirePermissions('floor_map.edit')
  @Post('seed-default')
  seedDefault(@CurrentUser() user: JwtPayload) {
    return this.floorMapsService.seedDefault(user);
  }

  @RequirePermissions('floor_map.view')
  @Get(':id/studio')
  findStudio(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.floorMapsService.findStudio(user, id);
  }

  @RequirePermissions('floor_map.edit')
  @Put(':id/studio')
  saveStudio(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SaveFloorMapStudioDto,
  ) {
    return this.floorMapsService.saveStudio(user, id, dto);
  }

  @RequirePermissions('floor_map.edit')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateFloorMapDto) {
    return this.floorMapsService.create(user, dto);
  }

  @RequirePermissions('floor_map.edit')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateFloorMapDto,
  ) {
    return this.floorMapsService.update(user, id, dto);
  }

  @RequirePermissions('floor_map.edit')
  @Put(':id/layout')
  saveLayout(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SaveFloorMapLayoutDto,
  ) {
    return this.floorMapsService.saveLayout(user, id, dto);
  }
}
