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
import { CashRegistersService } from './cash-registers.service';
import { CashRegisterQueryDto } from './dto/cash-register-query.dto';
import { CloseCashRegisterDto } from './dto/close-cash-register.dto';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto';
import { IgnorePaymentsDto } from './dto/ignore-payments.dto';
import { LinkPaymentsDto } from './dto/link-payments.dto';
import { OpenCashRegisterDto } from './dto/open-cash-register.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('cash-registers')
export class CashRegistersController {
  constructor(private readonly cashRegistersService: CashRegistersService) {}

  @RequirePermissions('cash_register.view')
  @Get('current')
  findCurrent(@CurrentUser() user: JwtPayload) {
    return this.cashRegistersService.findCurrent(user);
  }

  @RequirePermissions('cash_register.view')
  @Get()
  findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: CashRegisterQueryDto,
  ) {
    return this.cashRegistersService.findAll(user, query);
  }

  @RequirePermissions('cash_register.view')
  @Get('unlinked-payments')
  findUnlinkedPayments(@CurrentUser() user: JwtPayload) {
    return this.cashRegistersService.findUnlinkedPayments(user);
  }

  @RequirePermissions('cash_register.view')
  @Get(':id/summary')
  getSummary(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.cashRegistersService.getSummary(user, id);
  }

  @RequirePermissions('cash_register.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.cashRegistersService.findOne(user, id);
  }

  @RequirePermissions('cash_register.manage')
  @Post('open')
  open(@CurrentUser() user: JwtPayload, @Body() dto: OpenCashRegisterDto) {
    return this.cashRegistersService.open(user, dto);
  }

  @RequirePermissions('cash_register.manage')
  @Post(':id/link-payments')
  linkPayments(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: LinkPaymentsDto,
  ) {
    return this.cashRegistersService.linkPayments(user, id, dto.paymentIds);
  }

  @RequirePermissions('cash_register.manage')
  @Post('payments/mark-reviewed-outside')
  markReviewedOutside(
    @CurrentUser() user: JwtPayload,
    @Body() dto: LinkPaymentsDto,
  ) {
    return this.cashRegistersService.markReviewedOutside(user, dto.paymentIds);
  }

  @RequirePermissions('cash_register.manage')
  @Post('payments/ignore')
  ignorePayments(
    @CurrentUser() user: JwtPayload,
    @Body() dto: IgnorePaymentsDto,
  ) {
    return this.cashRegistersService.ignorePayments(
      user,
      dto.paymentIds,
      dto.note,
    );
  }

  @RequirePermissions('cash_register.manage')
  @Post(':id/movements')
  createMovement(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreateCashMovementDto,
  ) {
    return this.cashRegistersService.createMovement(user, id, dto);
  }

  @RequirePermissions('cash_register.manage')
  @Post(':id/close')
  close(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CloseCashRegisterDto,
  ) {
    return this.cashRegistersService.close(user, id, dto);
  }

  @RequirePermissions('cash_register.manage')
  @Post(':id/reopen')
  reopen(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.cashRegistersService.reopen(user, id);
  }
}
