import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import {
  CreateWasteDto,
  ManualStockInDto,
  ManualStockOutDto,
  StockAdjustmentDto,
} from './dto/stock-action.dto';
import { StockMovementQueryDto } from './dto/stock-movement-query.dto';
import { StockService } from './stock.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('stock-movements')
export class StockController {
  constructor(private readonly stockService: StockService) {}

  @RequirePermissions('inventory.view')
  @Get()
  findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: StockMovementQueryDto,
  ) {
    return this.stockService.findMovements(user, query);
  }

  @RequirePermissions('inventory.manage')
  @Post('manual-in')
  manualIn(@CurrentUser() user: JwtPayload, @Body() dto: ManualStockInDto) {
    return this.stockService.manualIn(user, dto);
  }

  @RequirePermissions('inventory.manage')
  @Post('manual-out')
  manualOut(@CurrentUser() user: JwtPayload, @Body() dto: ManualStockOutDto) {
    return this.stockService.manualOut(user, dto);
  }

  @RequirePermissions('inventory.manage')
  @Post('adjustment')
  adjustment(@CurrentUser() user: JwtPayload, @Body() dto: StockAdjustmentDto) {
    return this.stockService.adjust(user, dto);
  }

  @RequirePermissions('inventory.manage')
  @Post('waste')
  waste(@CurrentUser() user: JwtPayload, @Body() dto: CreateWasteDto) {
    return this.stockService.createWaste(user, dto);
  }
}
