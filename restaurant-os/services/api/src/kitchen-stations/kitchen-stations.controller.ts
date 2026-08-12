import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CreateKitchenStationDto } from './dto/create-kitchen-station.dto';
import { UpdateKitchenStationDto } from './dto/update-kitchen-station.dto';
import { KitchenStationsService } from './kitchen-stations.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('kitchen-station')
@Controller('kitchen-stations')
export class KitchenStationsController {
  constructor(
    private readonly kitchenStationsService: KitchenStationsService,
  ) {}

  @RequirePermissions('product.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.kitchenStationsService.findAll(user);
  }

  @RequirePermissions('product.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.kitchenStationsService.findOne(user, id);
  }

  @RequirePermissions('product.manage')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateKitchenStationDto,
  ) {
    return this.kitchenStationsService.create(user, dto);
  }

  @RequirePermissions('product.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateKitchenStationDto,
  ) {
    return this.kitchenStationsService.update(user, id, dto);
  }
}
