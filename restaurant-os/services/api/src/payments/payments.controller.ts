import {
  Body,
  Controller,
  Get,
  Optional,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PaymentChargesService } from './payment-charges.service';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';

export class CreatePixChargeDto {
  @IsInt()
  @Min(1)
  amountCents!: number;

  @IsOptional()
  @IsUUID()
  billSplitId?: string;
}

export class RefundPixChargeDto {
  /** Ausente = estorno total da cobranca. */
  @IsOptional()
  @IsInt()
  @Min(1)
  amountCents?: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

/** M3 — cobranças Pix integradas (PagSeguro), sob as permissões de conta. */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly charges: PaymentChargesService,
    @Optional() private readonly financialStepUp?: FinancialStepUpPolicy,
  ) {}

  @RequirePermissions('bill.payment.register')
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'PAGSEGURO_TOKEN',
    activation: 'PRESENT',
    justification:
      'PagSeguro permanece desligado sem token; a emissao externa exige intent duravel antes do receipt transacional.',
  })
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
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'PAGSEGURO_TOKEN',
    activation: 'PRESENT',
    justification:
      'PagSeguro permanece desligado sem token; refresh externo usa claim proprio e nao pode ser envolvido em tx longa.',
  })
  @Post('charges/:id/refresh')
  refresh(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.charges.refreshAndSettle(user, id);
  }

  /** Estorno integrado — mesma permissao do estorno manual de pagamento. */
  @RequirePermissions('bill.payment.reverse')
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'PAGSEGURO_TOKEN',
    activation: 'PRESENT',
    justification:
      'PagSeguro permanece desligado sem token; refund requer identidade do provedor e receipt especializado.',
  })
  @Post('charges/:id/refund')
  async refund(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RefundPixChargeDto,
  ) {
    await this.requireFinancialPolicy().require(user, 'payment.charge.refund');
    return this.charges.refundSettledCharge(user, id, dto);
  }

  /** Varredura de stuck-paid confinada ao tenant/filial do operador. */
  @RequirePermissions('bill.payment.register')
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'PAGSEGURO_TOKEN',
    activation: 'PRESENT',
    justification:
      'Reconciler PagSeguro e default-off e possui claims proprios; ativacao exige policy transacional especializada.',
  })
  @Post('charges/reconcile')
  reconcile(@CurrentUser() user: JwtPayload) {
    return this.charges.reconcileForUser(user);
  }

  private requireFinancialPolicy(): FinancialStepUpPolicy {
    if (this.financialStepUp) return this.financialStepUp;
    throw new ServiceUnavailableException({
      code: 'FINANCIAL_STEP_UP_POLICY_UNAVAILABLE',
      message: 'Politica de seguranca financeira indisponivel.',
    });
  }
}
