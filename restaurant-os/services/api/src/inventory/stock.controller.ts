import {
  Body,
  Controller,
  Get,
  Headers,
  Optional,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import {
  CreateWasteDto,
  ManualStockInDto,
  ManualStockOutDto,
  StockAdjustmentDto,
} from './dto/stock-action.dto';
import { StockMovementQueryDto } from './dto/stock-movement-query.dto';
import { StockService } from './stock.service';

const STOCK_IDEMPOTENCY = {
  manualIn: { scope: 'stock.manual-in' },
  manualOut: { scope: 'stock.manual-out' },
  adjustment: { scope: 'stock.adjustment' },
  waste: { scope: 'stock.waste' },
} as const;

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('stock-movements')
export class StockController {
  constructor(
    private readonly stockService: StockService,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  @RequirePermissions('inventory.view')
  @Get()
  findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: StockMovementQueryDto,
  ) {
    return this.stockService.findMovements(user, query);
  }

  @RequirePermissions('inventory.manage')
  @RequireIdempotency(STOCK_IDEMPOTENCY.manualIn)
  @Post('manual-in')
  manualIn(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ManualStockInDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...STOCK_IDEMPOTENCY.manualIn,
      key,
      request: dto,
      resourceType: 'Ingredient',
      resourceId: dto.ingredientId,
      handler: () => this.stockService.manualIn(user, dto),
    });
  }

  @RequirePermissions('inventory.manage')
  @RequireIdempotency(STOCK_IDEMPOTENCY.manualOut)
  @Post('manual-out')
  manualOut(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ManualStockOutDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...STOCK_IDEMPOTENCY.manualOut,
      key,
      request: dto,
      resourceType: 'Ingredient',
      resourceId: dto.ingredientId,
      handler: () => this.stockService.manualOut(user, dto),
    });
  }

  @RequirePermissions('inventory.manage')
  @RequireIdempotency(STOCK_IDEMPOTENCY.adjustment)
  @Post('adjustment')
  adjustment(
    @CurrentUser() user: JwtPayload,
    @Body() dto: StockAdjustmentDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...STOCK_IDEMPOTENCY.adjustment,
      key,
      request: dto,
      resourceType: 'Ingredient',
      resourceId: dto.ingredientId,
      handler: () => this.stockService.adjust(user, dto),
    });
  }

  @RequirePermissions('inventory.manage')
  @RequireIdempotency(STOCK_IDEMPOTENCY.waste)
  @Post('waste')
  waste(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateWasteDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...STOCK_IDEMPOTENCY.waste,
      key,
      request: dto,
      resourceType: 'Ingredient',
      resourceId: dto.ingredientId,
      handler: () => this.stockService.createWaste(user, dto),
    });
  }
}
