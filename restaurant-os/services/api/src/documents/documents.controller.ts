import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import { ReportQueryDto } from '../reports/dto/report-query.dto';
import {
  renderEnvelopeToEscPos,
  SINGLE_COPIES,
  type PrintCopies,
} from '../printing/escpos-documents';
import { FiscalDanfeService } from '../fiscal/documents/fiscal-danfe.service';
import { DocumentsService } from './documents.service';
import type { DocumentEnvelope } from './documents.types';
import { PrintLogDto } from './dto/print-log.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('document')
@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly danfe: FiscalDanfeService,
  ) {}

  /*
   * O DANFE NFC-e (nota fiscal F5): a mesma permissao da conta final, porque
   * e quem fecha a conta que entrega a nota ao cliente. `nfce/` no caminho e
   * o que leva o ESC/POS para a termica do CAIXA (`printerRoleForDocument`).
   */
  @RequirePermissions('document.print_bill')
  @Get('nfce/:documentId')
  nfceDanfe(
    @CurrentUser() user: JwtPayload,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.danfe.danfe(user, documentId);
  }

  @RequirePermissions('document.print_bill')
  @Get('nfce/:documentId/escpos')
  async nfceDanfeEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return escposPayload(await this.danfe.danfe(user, documentId));
  }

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
  @Get('order-receipt/:orderId')
  orderReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
  ) {
    return this.documentsService.orderReceipt(user, orderId);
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
  dailyReport(@CurrentUser() user: JwtPayload, @Query() query: ReportQueryDto) {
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

  // ---- M4: bytes ESC/POS para impressão térmica direta (WebSerial/agente) --

  // `?vias=auto`: a previa que abriu sozinha (fila de Pedidos, Cozinha, Bar)
  // manda a comanda com as vias da impressao automatica da filial. Sem ele,
  // uma de cada, como sempre.
  @RequirePermissions('document.print_kitchen')
  @Get('kitchen-ticket/:ticketId/escpos')
  async kitchenTicketEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Query('vias') vias?: string,
  ) {
    const envelope = await this.documentsService.ticket(
      user,
      ticketId,
      'KITCHEN',
    );
    return escposPayload(envelope, await this.copiesFor(user, vias));
  }

  @RequirePermissions('document.print_bar')
  @Get('bar-ticket/:ticketId/escpos')
  async barTicketEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Query('vias') vias?: string,
  ) {
    const envelope = await this.documentsService.ticket(user, ticketId, 'BAR');
    return escposPayload(envelope, await this.copiesFor(user, vias));
  }

  private async copiesFor(
    user: JwtPayload,
    vias: string | undefined,
  ): Promise<PrintCopies> {
    return vias === 'auto'
      ? this.documentsService.autoPrintCopies(user)
      : SINGLE_COPIES;
  }

  @RequirePermissions('document.print_bill')
  @Get('order-receipt/:orderId/escpos')
  async orderReceiptEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
  ) {
    return escposPayload(
      await this.documentsService.orderReceipt(user, orderId),
    );
  }

  @RequirePermissions('document.print_bill')
  @Get('bills/:billId/pre-bill/escpos')
  async preBillEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('billId') billId: string,
  ) {
    return escposPayload(await this.documentsService.preBill(user, billId));
  }

  @RequirePermissions('document.print_bill')
  @Get('bills/:billId/final-bill/escpos')
  async finalBillEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('billId') billId: string,
  ) {
    return escposPayload(await this.documentsService.finalBill(user, billId));
  }

  @RequirePermissions('document.print_bill')
  @Get('payments/:paymentId/receipt/escpos')
  async paymentReceiptEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('paymentId') paymentId: string,
  ) {
    return escposPayload(
      await this.documentsService.paymentReceipt(user, paymentId),
    );
  }

  @RequirePermissions('document.print_cash')
  @Get('cash-registers/:id/summary/escpos')
  async cashSummaryEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return escposPayload(await this.documentsService.cashSummary(user, id));
  }

  @RequirePermissions('document.print_purchase_order')
  @Get('purchase-orders/:id/escpos')
  async purchaseOrderEscPos(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return escposPayload(await this.documentsService.purchaseOrder(user, id));
  }
}

/** Envelope → bytes térmicos serializados para o transporte do cliente. */
function escposPayload(
  envelope: DocumentEnvelope,
  copies: PrintCopies = SINGLE_COPIES,
) {
  const bytes = renderEnvelopeToEscPos(envelope, copies);
  return {
    type: envelope.type,
    title: envelope.title,
    encoding: 'escpos' as const,
    base64: Buffer.from(bytes).toString('base64'),
    byteLength: bytes.length,
  };
}
