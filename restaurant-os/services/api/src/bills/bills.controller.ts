import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { isCourtesyPayment } from './bill-payment-authority';
import { BillPaymentAuthorityGuard } from './bill-payment-authority.guard';
import { ApplyDiscountDto } from './dto/apply-discount.dto';
import { BillQueryDto } from './dto/bill-query.dto';
import { CloseBillDto } from './dto/close-bill.dto';
import { RegisterPaymentDto } from './dto/register-payment.dto';
import { ReversePaymentDto } from './dto/reverse-payment.dto';
import { RequestPaymentDto } from './dto/request-payment.dto';
import { SplitBillDto } from './dto/split-bill.dto';
import { BillsService } from './bills.service';
import { BillReceiptDeclarationsService } from './receipt-declarations.service';
import {
  DeclareReceiptDto,
  RejectReceiptDto,
} from './dto/receipt-declaration.dto';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { ApprovalGrantService } from '../auth/approval-grant.service';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { AdjustServiceDto } from './dto/adjust-service.dto';
import {
  discountApprovalReason,
  discountApprovalRefusal,
  type DiscountLimitCheck,
} from '../orders/order-adjustments';

const PAYMENT_IDEMPOTENCY = {
  register: { scope: MONEY_COMMAND_SCOPES.registerPayment },
  reverse: { scope: MONEY_COMMAND_SCOPES.reversePayment },
} as const;

@RequireTransactionalMutations('bill')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('bills')
export class BillsController {
  constructor(
    private readonly billsService: BillsService,
    @Optional() private readonly idempotency?: IdempotencyService,
    @Optional() private readonly financialStepUp?: FinancialStepUpPolicy,
    @Optional()
    private readonly receiptDeclarations?: BillReceiptDeclarationsService,
    // Comprovante do gerente (10/11/2026). No fim: as suites posicionais.
    @Optional() private readonly approvals?: ApprovalGrantService,
  ) {}

  @RequirePermissions('bill.view')
  @Get()
  findAll(@CurrentUser() user: JwtPayload, @Query() query: BillQueryDto) {
    return this.billsService.findAll(user, query);
  }

  // Antes de `:id`: sem isto "outstanding" seria lido como id de conta.
  @RequirePermissions('bill.view')
  @Get('outstanding')
  outstanding(@CurrentUser() user: JwtPayload) {
    return this.billsService.outstanding(user);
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

  @RequirePermissions('bill.view', 'bill.request_payment')
  @RequireIdempotency({ scope: MONEY_COMMAND_SCOPES.declareBillReceipt })
  @Post(':id/receipt-declarations')
  declareReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: DeclareReceiptDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      scope: MONEY_COMMAND_SCOPES.declareBillReceipt,
      key,
      request: { billId: id, ...dto },
      resourceType: 'Bill',
      resourceId: id,
      serializeResult: () => ({ billId: id }),
      replayResult: () => this.billsService.findOne(user, id),
      handler: () => this.requireReceiptDeclarations().declare(user, id, dto),
    });
  }

  @RequirePermissions('bill.view', 'bill.payment.register')
  @RequireIdempotency({ scope: MONEY_COMMAND_SCOPES.rejectBillReceipt })
  @Post(':id/receipt-declarations/:declarationId/reject')
  rejectReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('declarationId') declarationId: string,
    @Body() dto: RejectReceiptDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      scope: MONEY_COMMAND_SCOPES.rejectBillReceipt,
      key,
      request: { billId: id, declarationId, ...dto },
      resourceType: 'Bill',
      resourceId: id,
      serializeResult: () => ({ billId: id }),
      replayResult: () => this.billsService.findOne(user, id),
      handler: () =>
        this.requireReceiptDeclarations().reject(user, id, declarationId, dto),
    });
  }

  private requireReceiptDeclarations() {
    if (!this.receiptDeclarations)
      throw new ServiceUnavailableException(
        'Declarações de recebimento indisponíveis.',
      );
    return this.receiptDeclarations;
  }

  @RequirePermissions('bill.discount.apply')
  @Patch(':id/discount')
  async applyDiscount(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ApplyDiscountDto,
    @CurrentPermissions() permissions: string[] = [],
  ) {
    const isHigh =
      this.financialStepUp?.isHighDiscount(dto.discountCents) ??
      dto.discountCents >= 5_000;
    /*
     * DESCONTO ALTO OU ACIMA DO LIMITE E DO GERENTE (decisoes do dono, 10 e
     * 11/11/2026). Com o comprovante dele (`POST /auth/step-up/approve`), o
     * caixa aplica na hora; sem comprovante, so quem tem `bill.discount.high`,
     * com o step-up recente de sempre. O limite da filial e medido DENTRO da
     * transacao (`checkBranchDiscountLimit`, sobre os itens); o servico so
     * chama o `authorize` quando o desconto precisa do gerente.
     */
    if (isHigh && !dto.approvalToken) {
      if (!permissions.includes('bill.discount.high')) {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'APPROVAL_REQUIRED',
          reason: 'HIGH_AMOUNT',
          message:
            'Este desconto passa do valor que o caixa dá sozinho: precisa do gerente.',
        });
      }
      await this.requireFinancialPolicy().require(user, 'bill.discount.high');
    }
    return this.billsService.applyDiscount(
      user,
      id,
      dto,
      (tx, check: DiscountLimitCheck) =>
        this.requireApprovals().authorizeWithin(tx, user, permissions, {
          action: 'bill.discount.high',
          amountCents: dto.discountCents,
          token: dto.approvalToken ?? null,
          ref: `bill:${id}`,
          refusal: () =>
            discountApprovalRefusal(
              discountApprovalReason(check, isHigh, true) ?? 'HIGH_AMOUNT',
              check,
            ),
        }),
      { high: isHigh },
    );
  }

  /**
   * O SERVICO DESTA CONTA (10/11/2026): tirar e do caixa (com motivo); outro
   * percentual pede `bill.service.adjust` ou o comprovante do gerente.
   */
  @RequirePermissions('bill.discount.apply')
  @Patch(':id/service')
  adjustService(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AdjustServiceDto,
    @CurrentPermissions() permissions: string[] = [],
  ) {
    return this.billsService.adjustService(user, id, dto, (tx, percent) =>
      this.requireApprovals().authorizeWithin(tx, user, permissions, {
        action: 'bill.service.adjust',
        amountCents: percent,
        token: dto.approvalToken ?? null,
        ref: `bill:${id}`,
      }),
    );
  }

  private requireApprovals() {
    if (!this.approvals)
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: 'APPROVAL_UNAVAILABLE',
        message: 'Aprovação indisponível.',
      });
    return this.approvals;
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

  /** Recebimento é do caixa; cortesia exige autoridade adicional por método. */
  @RequirePermissions('bill.payment.register')
  @UseGuards(BillPaymentAuthorityGuard)
  @RequireIdempotency(PAYMENT_IDEMPOTENCY.register)
  @Post(':id/payments')
  registerPayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RegisterPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...PAYMENT_IDEMPOTENCY.register,
      key: idempotencyKey,
      request: { billId: id, ...dto },
      resourceType: 'Bill',
      resourceId: id,
      // Executa apenas para comando novo/retry e antes de o kernel criar o
      // journal. Replay COMPLETED atravessa: o dinheiro ja aconteceu e o
      // cliente precisa receber o mesmo recibo, mesmo depois do stop-ship.
      executePrecondition: () =>
        this.billsService.assertManualOnlinePaymentEnabled(dto.method),
      handler: async ({ id: commandId, journalScope }) => {
        // DENTRO do handler, como o estorno faz. Cortesia é perdão de até 100%
        // da conta, então cobra o MESMO step-up do desconto alto — se a
        // checagem ficasse antes, a intenção idempotente seria aberta e só
        // depois recusada, deixando um comando pendurado.
        if (
          isCourtesyPayment(dto.method) &&
          (this.financialStepUp?.isHighDiscount(dto.amountCents) ??
            dto.amountCents >= 5_000)
        ) {
          await this.requireFinancialPolicy().require(
            user,
            'bill.courtesy.high',
          );
        }
        return this.billsService.registerPaymentWithinCommand(
          user,
          id,
          dto,
          commandId,
          idempotencyKey,
          journalScope,
        );
      },
    });
  }

  @RequirePermissions('bill.payment.reverse')
  @RequireIdempotency(PAYMENT_IDEMPOTENCY.reverse)
  @Post(':id/payments/:paymentId/reversals')
  reversePayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReversePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...PAYMENT_IDEMPOTENCY.reverse,
      key: idempotencyKey,
      request: { billId: id, paymentId, ...dto },
      resourceType: 'Bill',
      resourceId: id,
      handler: async () => {
        await this.requireFinancialPolicy().require(
          user,
          'bill.payment.reverse',
        );
        return this.billsService.reversePayment(
          user,
          id,
          paymentId,
          dto,
          idempotencyKey,
        );
      },
    });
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

  private requireFinancialPolicy(): FinancialStepUpPolicy {
    if (this.financialStepUp) return this.financialStepUp;
    throw new ServiceUnavailableException({
      code: 'FINANCIAL_STEP_UP_POLICY_UNAVAILABLE',
      message: 'Politica de seguranca financeira indisponivel.',
    });
  }
}
