import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ReportQueryDto } from '../reports/dto/report-query.dto';
import { DocumentsService } from './documents.service';
import { PrintLogDto } from './dto/print-log.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @RequirePermissions('document.print_kitchen')
  @Get('kitchen-ticket/:ticketId')
  kitchenTicket(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
  ) {
    return this.documentsService.ticket(user, ticketId, 'KITCHEN');
  }

  @RequirePermissions('document.print_bar')
  @Get('bar-ticket/:ticketId')
  barTicket(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
  ) {
    return this.documentsService.ticket(user, ticketId, 'BAR');
  }

  @RequirePermissions('document.print_bill')
  @Get('bills/:billId/pre-bill')
  preBill(@CurrentUser() user: JwtPayload, @Param('billId') billId: string) {
    return this.documentsService.preBill(user, billId);
  }

  @RequirePermissions('document.print_bill')
  @Get('bills/:billId/final-bill')
  finalBill(@CurrentUser() user: JwtPayload, @Param('billId') billId: string) {
    return this.documentsService.finalBill(user, billId);
  }

  @RequirePermissions('document.print_bill')
  @Get('payments/:paymentId/receipt')
  paymentReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('paymentId') paymentId: string,
  ) {
    return this.documentsService.paymentReceipt(user, paymentId);
  }

  @RequirePermissions('document.print_cash')
  @Get('cash-registers/:id/summary')
  cashSummary(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.documentsService.cashSummary(user, id);
  }

  @RequirePermissions('document.print_report')
  @Get('reports/daily')
  dailyReport(
    @CurrentUser() user: JwtPayload,
    @Query() query: ReportQueryDto,
  ) {
    return this.documentsService.dailyReport(user, query);
  }

  @RequirePermissions('document.print_purchase_order')
  @Get('purchase-orders/:id')
  purchaseOrder(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.documentsService.purchaseOrder(user, id);
  }

  @RequirePermissions('document.view')
  @Post('print-log')
  logPrint(@CurrentUser() user: JwtPayload, @Body() dto: PrintLogDto) {
    return this.documentsService.logPrint(user, dto);
  }
}
