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
import { CreatePurchaseOrderDto } from './dto/purchase-order.dto';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/supplier.dto';
import { ProcurementService } from './procurement.service';

@RequireTransactionalMutations('supplier')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly procurementService: ProcurementService) {}

  @RequirePermissions('inventory.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.procurementService.findSuppliers(user);
  }

  @RequirePermissions('supplier.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreateSupplierDto) {
    return this.procurementService.createSupplier(user, dto);
  }

  @RequirePermissions('supplier.manage')
  @Patch(':id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.procurementService.updateSupplier(user, id, dto);
  }
}

@RequireTransactionalMutations('purchase-order')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly procurementService: ProcurementService) {}

  @RequirePermissions('inventory.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload) {
    return this.procurementService.findPurchaseOrders(user);
  }

  @RequirePermissions('inventory.manage')
  @Post()
  create(@CurrentUser() user: JwtPayload, @Body() dto: CreatePurchaseOrderDto) {
    return this.procurementService.createPurchaseOrder(user, dto);
  }

  @RequirePermissions('inventory.manage')
  @Patch(':id/receive')
  receive(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.procurementService.receivePurchaseOrder(user, id);
  }
}
