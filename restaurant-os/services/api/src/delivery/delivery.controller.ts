import {
  BadRequestException,
  Body,
  Controller,
  Param,
  Patch,
  Post,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { DeliveryService } from './delivery.service';
import {
  AssignDeliveryDto,
  CompleteDeliveryDto,
  ConfirmCourierReturnDto,
  CourierSummaryQueryDto,
  CreateCourierDto,
  CreateDeliveryDto,
  DeliveryAddressDto,
  DeliveryConfigDto,
  DispatchDeliveryDto,
  UpdateCourierDto,
  UpdateCourierStatusDto,
} from './delivery.dto';

/**
 * ROTAS & ENTREGAS — API. Leitura do mapa vivo (origem + entregas + entregadores
 * + inteligência da Sinapse) e as ações reais de operação. Isolado por tenant/
 * filial via JWT, protegido por permissão (leitura report.view, ações order.create).
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('delivery')
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @RequirePermissions('report.view')
  @Get('overview')
  overview(@CurrentUser() user: JwtPayload) {
    return this.delivery.overview(user.tenantId, this.branch(user));
  }

  // Localização real da filial (origem das entregas).
  @RequirePermissions('report.view')
  @Get('location')
  location(@CurrentUser() user: JwtPayload) {
    return this.delivery.location(user.tenantId, this.branch(user));
  }

  @RequirePermissions('order.create')
  @Post('location')
  setLocation(@CurrentUser() user: JwtPayload, @Body() body: DeliveryAddressDto) {
    return this.delivery.setLocation(user.tenantId, this.branch(user), body.address);
  }

  // Isochrone: área REALMENTE alcançável em 10/20/30 min pela rua com trânsito.
  @RequirePermissions('report.view')
  @Get('isochrone')
  isochrone(@CurrentUser() user: JwtPayload) {
    return this.delivery.isochrone(user.tenantId, this.branch(user));
  }

  // Zonas de entrega (raio + taxa por km).
  @RequirePermissions('report.view')
  @Get('config')
  getConfig(@CurrentUser() user: JwtPayload) {
    return this.delivery.getConfig(user.tenantId, this.branch(user));
  }

  @RequirePermissions('report.view')
  @Get('couriers')
  couriers(@CurrentUser() user: JwtPayload) {
    return this.delivery.listCouriers(user.tenantId, this.branch(user));
  }

  @RequirePermissions('report.view')
  @Get('couriers/summary')
  courierSummary(
    @CurrentUser() user: JwtPayload,
    @Query() query: CourierSummaryQueryDto,
  ) {
    return this.delivery.courierSummary(user.tenantId, this.branch(user), query);
  }

  @RequirePermissions('order.create')
  @Post('couriers')
  createCourier(@CurrentUser() user: JwtPayload, @Body() body: CreateCourierDto) {
    return this.delivery.createCourier(user, body);
  }

  @RequirePermissions('order.create')
  @Patch('couriers/:id')
  updateCourier(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: UpdateCourierDto,
  ) {
    return this.delivery.updateCourier(user, id, body);
  }

  @RequirePermissions('order.create')
  @Patch('couriers/:id/status')
  updateCourierStatus(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: UpdateCourierStatusDto,
  ) {
    return this.delivery.updateCourierStatus(user, id, body.status);
  }

  @RequirePermissions('order.create')
  @Post('config')
  setConfig(@CurrentUser() user: JwtPayload, @Body() body: DeliveryConfigDto) {
    return this.delivery.setConfig(user.tenantId, this.branch(user), body);
  }

  // Cotação ao vivo de um endereço (distância + taxa) — para o modal de pedido.
  @RequirePermissions('order.create')
  @Post('quote')
  quote(@CurrentUser() user: JwtPayload, @Body() body: DeliveryAddressDto) {
    return this.delivery.quote(user.tenantId, this.branch(user), body.address);
  }

  // Criar pedido de entrega (a partir de "Pedidos").
  @RequirePermissions('order.create')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() body: CreateDeliveryDto,
  ) {
    return this.delivery.create(user, {
      customerName: body.customerName,
      phone: body.phone,
      address: body.address,
      items: body.items,
    });
  }

  @RequirePermissions('order.create')
  @Post(':id/route-options')
  routeOptions(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.delivery.routeOptions(user.tenantId, this.branch(user), id);
  }

  @RequirePermissions('order.create')
  @Post(':id/assign')
  assign(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: AssignDeliveryDto,
  ) {
    return this.delivery.assign(user.tenantId, this.branch(user), id, body.courierId, user.sub);
  }

  @RequirePermissions('order.create')
  @Post(':id/dispatch')
  dispatch(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: DispatchDeliveryDto,
  ) {
    return this.delivery.dispatch(user.tenantId, this.branch(user), id, body.routeIndex ?? 0, user.sub);
  }

  @RequirePermissions('order.create')
  @Post(':id/deliver')
  deliver(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: CompleteDeliveryDto,
  ) {
    return this.delivery.completeDelivery(user.tenantId, this.branch(user), id, body, user.sub);
  }

  @RequirePermissions('order.create')
  @Post(':id/return')
  confirmReturn(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: ConfirmCourierReturnDto,
  ) {
    return this.delivery.confirmReturn(user.tenantId, this.branch(user), id, body, user.sub);
  }

  @RequirePermissions('order.create')
  @Post('courier/:courierId/optimize')
  optimize(@CurrentUser() user: JwtPayload, @Param('courierId') courierId: string) {
    return this.delivery.optimizeCourierRoute(user.tenantId, this.branch(user), courierId);
  }

  private branch(user: JwtPayload): string {
    if (!user.branchId) throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }
}
