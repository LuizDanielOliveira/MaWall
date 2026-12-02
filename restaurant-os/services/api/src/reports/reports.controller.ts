import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ProjectionDriftService } from '../projections/projection-drift.service';
import { BrandReportQueryDto, ReportQueryDto } from './dto/report-query.dto';
import { SalesPaceQueryDto } from './dto/sales-pace-query.dto';
import { OperationalConsistencyService } from './operational-consistency.service';
import { ReportsService } from './reports.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly consistencyService: OperationalConsistencyService,
    private readonly projectionDriftService: ProjectionDriftService,
  ) {}

  /** Descontos do periodo por motivo e por gerente que aprovou (10/11/2026). */
  @RequirePermissions('report.view')
  @Get('discounts')
  discounts(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.discounts(user, query);
  }

  @RequirePermissions('report.view')
  @Get('overview')
  overview(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.overview(user, query);
  }

  /**
   * O relatório inteiro num carimbo de tempo só — a origem da impressão e da
   * aba "Completo". Ver `ReportsService.full`.
   */
  @RequirePermissions('report.view')
  @Get('full')
  full(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.full(user, query);
  }

  @RequirePermissions('report.view')
  @Get('consistency')
  consistency(@CurrentUser() user: JwtPayload) {
    return this.consistencyService.check(user);
  }

  /** Diagnóstico somente leitura do caminho CRUD -> evento -> projeção. */
  @RequirePermissions('report.view')
  @Get('projection-drift')
  projectionDrift(@CurrentUser() user: JwtPayload) {
    return this.projectionDriftService.inspect({
      tenantId: user.tenantId,
      branchId: user.branchId,
    });
  }

  @RequirePermissions('report.view')
  @Get('reconciliation')
  reconciliation(
    @CurrentUser() user: JwtPayload,
    @Query() query: ReportQueryDto,
  ) {
    return this.reportsService.reconciliation(user, query);
  }

  @RequirePermissions('report.view')
  @Get('payments')
  payments(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.payments(user, query);
  }

  @RequirePermissions('report.view')
  @Get('channels')
  channels(
    @CurrentUser() user: JwtPayload,
    @Query() query: BrandReportQueryDto,
  ) {
    return this.reportsService.channels(user, query);
  }

  /**
   * O ritmo da venda: a curva de hoje por hora (ou dos ultimos 7/30 dias por
   * dia) contra o periodo equivalente anterior, cortado no mesmo horario
   * local. Mesma regra de venda de `channels`. Ver `ReportsService.salesPace`.
   */
  @RequirePermissions('report.view')
  @Get('sales-pace')
  salesPace(
    @CurrentUser() user: JwtPayload,
    @Query() query: SalesPaceQueryDto,
  ) {
    return this.reportsService.salesPace(user, query);
  }

  @RequirePermissions('report.view')
  @Get('products')
  products(
    @CurrentUser() user: JwtPayload,
    @Query() query: BrandReportQueryDto,
  ) {
    return this.reportsService.products(user, query);
  }

  @RequirePermissions('report.view')
  @Get('categories')
  categories(
    @CurrentUser() user: JwtPayload,
    @Query() query: BrandReportQueryDto,
  ) {
    return this.reportsService.categories(user, query);
  }

  @RequirePermissions('report.view')
  @Get('cash')
  cash(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.cash(user, query);
  }

  @RequirePermissions('report.view')
  @Get('tables')
  tables(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.tables(user, query);
  }

  @RequirePermissions('report.view')
  @Get('production')
  production(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.production(user, query);
  }

  @RequirePermissions('report.view')
  @Get('inventory')
  inventory(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.inventory(user, query);
  }

  @RequirePermissions('report.view')
  @Get('customers')
  customers(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
    return this.reportsService.customers(user, query);
  }

  @RequirePermissions('report.view')
  @Get('reservations')
  reservations(
    @CurrentUser() user: JwtPayload,
    @Query() query: ReportQueryDto,
  ) {
    return this.reportsService.reservations(user, query);
  }
}
