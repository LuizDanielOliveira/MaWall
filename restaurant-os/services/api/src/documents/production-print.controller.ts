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
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  ClaimProductionPrintDto,
  ConfirmProductionPrintDto,
  ProductionPrintResultDto,
  ProductionPrintQueryDto,
  ReprintProductionPrintDto,
} from './dto/production-print.dto';
import { ProductionPrintService } from './production-print.service';

// Claims are one-shot capabilities. Replaying an HTTP response containing
// claimed:true could hand the same ticket to the printer twice. The durable
// ticket key, row lock, attempt token and reprint requestId own idempotency.
@UseGuards(JwtAuthGuard, PermissionGuard)
@SkipHttpIdempotency({
  reason: 'IDEMPOTENCY_PROTOCOL',
  justification:
    'Reserva duravel unica por tenant, filial e ticket; row lock serializa tentativas. Claim repetido nunca devolve capacidade de impressao. Resultados usam token da tentativa e reimpressoes usam requestId persistido.',
})
@Controller('documents')
export class ProductionPrintController {
  constructor(private readonly printing: ProductionPrintService) {}

  @Post('production-print/activate')
  @RequirePermissions('document.view')
  activate(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.printing.activate(user, permissions);
  }

  @Get('production-print/dispatches')
  @RequirePermissions('document.view')
  pending(
    @CurrentUser() user: JwtPayload,
    @CurrentPermissions() permissions: string[],
    @Query() query: ProductionPrintQueryDto,
  ) {
    return this.printing.pending(user, permissions, query.state);
  }

  @Post('kitchen-ticket/:ticketId/dispatch/claim')
  @RequirePermissions('document.print_kitchen')
  kitchenClaim(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ClaimProductionPrintDto,
  ) {
    return this.printing.claim(user, ticketId, 'KITCHEN', dto);
  }

  @Post('kitchen-ticket/:ticketId/dispatch/result')
  @RequirePermissions('document.print_kitchen')
  kitchenResult(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ProductionPrintResultDto,
  ) {
    return this.printing.result(user, ticketId, 'KITCHEN', dto);
  }

  @Post('kitchen-ticket/:ticketId/dispatch/reprint')
  @RequirePermissions('document.print_kitchen', 'document.reprint')
  kitchenReprint(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ReprintProductionPrintDto,
  ) {
    return this.printing.reprint(user, ticketId, 'KITCHEN', dto);
  }

  @Post('kitchen-ticket/:ticketId/dispatch/confirm')
  @RequirePermissions('document.print_kitchen')
  kitchenConfirm(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ConfirmProductionPrintDto,
  ) {
    return this.printing.confirm(user, ticketId, 'KITCHEN', dto);
  }

  @Post('bar-ticket/:ticketId/dispatch/claim')
  @RequirePermissions('document.print_bar')
  barClaim(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ClaimProductionPrintDto,
  ) {
    return this.printing.claim(user, ticketId, 'BAR', dto);
  }

  @Post('bar-ticket/:ticketId/dispatch/result')
  @RequirePermissions('document.print_bar')
  barResult(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ProductionPrintResultDto,
  ) {
    return this.printing.result(user, ticketId, 'BAR', dto);
  }

  @Post('bar-ticket/:ticketId/dispatch/reprint')
  @RequirePermissions('document.print_bar', 'document.reprint')
  barReprint(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ReprintProductionPrintDto,
  ) {
    return this.printing.reprint(user, ticketId, 'BAR', dto);
  }

  @Post('bar-ticket/:ticketId/dispatch/confirm')
  @RequirePermissions('document.print_bar')
  barConfirm(
    @CurrentUser() user: JwtPayload,
    @Param('ticketId') ticketId: string,
    @Body() dto: ConfirmProductionPrintDto,
  ) {
    return this.printing.confirm(user, ticketId, 'BAR', dto);
  }

  @Post('order-receipt/:orderId/dispatch/claim')
  @RequirePermissions('document.print_bill')
  orderClaim(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
    @Body() dto: ClaimProductionPrintDto,
  ) {
    return this.printing.claim(user, orderId, 'ORDER', dto);
  }

  @Post('order-receipt/:orderId/dispatch/result')
  @RequirePermissions('document.print_bill')
  orderResult(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
    @Body() dto: ProductionPrintResultDto,
  ) {
    return this.printing.result(user, orderId, 'ORDER', dto);
  }

  @Post('order-receipt/:orderId/dispatch/reprint')
  @RequirePermissions('document.print_bill', 'document.reprint')
  orderReprint(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
    @Body() dto: ReprintProductionPrintDto,
  ) {
    return this.printing.reprint(user, orderId, 'ORDER', dto);
  }

  @Post('order-receipt/:orderId/dispatch/confirm')
  @RequirePermissions('document.print_bill')
  orderConfirm(
    @CurrentUser() user: JwtPayload,
    @Param('orderId') orderId: string,
    @Body() dto: ConfirmProductionPrintDto,
  ) {
    return this.printing.confirm(user, orderId, 'ORDER', dto);
  }
}
