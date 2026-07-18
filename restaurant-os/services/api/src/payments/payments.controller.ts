import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsInt, Min } from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { PaymentChargesService } from './payment-charges.service';

export class CreatePixChargeDto {
  @IsInt()
  @Min(1)
  amountCents!: number;
}

/** M3 — cobranças Pix integradas (PagSeguro), sob as permissões de conta. */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly charges: PaymentChargesService) {}

  @RequirePermissions('bill.payment.register')
  @Post('bills/:billId/pix-charges')
  create(
    @CurrentUser() user: JwtPayload,
    @Param('billId') billId: string,
    @Body() dto: CreatePixChargeDto,
  ) {
    return this.charges.createPixCharge(user, billId, dto);
  }

  @RequirePermissions('bill.payment.register')
  @Get('charges/:id')
  get(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.charges.getCharge(user, id);
  }

  @RequirePermissions('bill.payment.register')
  @Post('charges/:id/refresh')
  refresh(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.charges.refreshAndSettle(user, id);
  }
}
