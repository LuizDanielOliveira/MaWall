import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { ApplyDiscountDto } from './dto/apply-discount.dto';
import { BillQueryDto } from './dto/bill-query.dto';
import { CloseBillDto } from './dto/close-bill.dto';
import { RegisterPaymentDto } from './dto/register-payment.dto';
import { ReversePaymentDto } from './dto/reverse-payment.dto';
import { RequestPaymentDto } from './dto/request-payment.dto';
import { SplitBillDto } from './dto/split-bill.dto';
import { BillsService } from './bills.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('bills')
export class BillsController {
  constructor(private readonly billsService: BillsService) {}

  @RequirePermissions('bill.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: BillQueryDto) {
    return this.billsService.findAll(user, query);
  }

  @RequirePermissions('bill.view')
  @Get('session/:tableSessionId')
  findBySession(
    @CurrentUser() user: JwtPayload,
    @Param('tableSessionId') tableSessionId: string,
  ) {
    return this.billsService.findBySession(user, tableSessionId);
  }

  @RequirePermissions('bill.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.billsService.findOne(user, id);
  }

  @RequirePermissions('bill.view')
  @Post('session/:tableSessionId/recalculate')
  recalculateBySession(
    @CurrentUser() user: JwtPayload,
    @Param('tableSessionId') tableSessionId: string,
  ) {
    return this.billsService.recalculateBySession(user, tableSessionId);
  }

  @RequirePermissions('bill.request_payment')
  @Patch(':id/request-payment')
  requestPayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RequestPaymentDto,
  ) {
    return this.billsService.requestPayment(user, id, dto);
  }

  @RequirePermissions('bill.request_payment')
  @Patch(':id/resume')
  resume(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.billsService.resume(user, id);
  }

  @RequirePermissions('bill.discount.apply')
  @Patch(':id/discount')
  applyDiscount(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ApplyDiscountDto,
  ) {
    return this.billsService.applyDiscount(user, id, dto);
  }

  @RequirePermissions('bill.payment.register')
  @Put(':id/splits')
  split(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SplitBillDto,
  ) {
    return this.billsService.split(user, id, dto);
  }

  @RequirePermissions('bill.payment.register')
  @SkipHttpIdempotency()
  @Post(':id/payments')
  registerPayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RegisterPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.billsService.registerPayment(user, id, dto, idempotencyKey);
  }

  @RequirePermissions('bill.payment.reverse')
  @SkipHttpIdempotency()
  @Post(':id/payments/:paymentId/reversals')
  reversePayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReversePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.billsService.reversePayment(
      user,
      id,
      paymentId,
      dto,
      idempotencyKey,
    );
  }

  @RequirePermissions('bill.close')
  @Patch(':id/close')
  close(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CloseBillDto,
  ) {
    return this.billsService.close(user, id, dto);
  }
}
