import {
  Body,
  Controller,
  Get,
  Headers,
  Optional,
  Param,
  Post,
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
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CashMovementAuthorityGuard } from './cash-movement-authority.guard';
import { CashRegistersService } from './cash-registers.service';
import { CashWalletService } from './cash-wallet.service';
import { CashRegisterQueryDto } from './dto/cash-register-query.dto';
import {
  HoldInWalletDto,
  SettleWalletDto,
  WithdrawWalletDto,
} from './dto/cash-wallet.dto';
import { CloseCashRegisterDto } from './dto/close-cash-register.dto';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto';
import { IgnorePaymentsDto } from './dto/ignore-payments.dto';
import { LinkPaymentsDto } from './dto/link-payments.dto';
import { OpenCashRegisterDto } from './dto/open-cash-register.dto';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';

const CASH_IDEMPOTENCY = {
  open: { scope: 'cash-register.open' },
  movement: { scope: 'cash-register.movement.create' },
  close: { scope: 'cash-register.close' },
  reopen: { scope: 'cash-register.reopen' },
} as const;

/**
 * SEGREGAÇÃO DE FUNÇÃO NA GAVETA (P0-06, item 10).
 *
 * `cash_register.manage` guarda o que é CONFERÊNCIA: abrir, fechar, reabrir,
 * vincular/ignorar pagamento, guardar e liquidar a carteira. Tirar dinheiro
 * (`cash_register.withdraw`) e reescrever o saldo esperado
 * (`cash_register.adjust`) são chaves próprias — o modelo inteiro, e o motivo,
 * estão em `./cash-authority.ts` e em `src/auth/rbac-catalog.ts`.
 */
@RequireTransactionalMutations('cash-register')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('cash-registers')
export class CashRegistersController {
  constructor(
    private readonly cashRegistersService: CashRegistersService,
    private readonly cashWalletService: CashWalletService,
    @Optional() private readonly idempotency?: IdempotencyService,
    @Optional() private readonly financialStepUp?: FinancialStepUpPolicy,
  ) {}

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

  /** As contas que travam o fechamento. Ver `findPendingBills`. */
  @RequirePermissions('cash_register.view')
  @Get('pending-bills')
  findPendingBills(@CurrentUser() user: JwtPayload) {
    return this.cashRegistersService.findPendingBills(user);
  }

  @RequirePermissions('cash_register.view')
  @Get('unlinked-payments')
  findUnlinkedPayments(@CurrentUser() user: JwtPayload) {
    return this.cashRegistersService.findUnlinkedPayments(user);
  }

  /**
   * CARTEIRA. Declarada ANTES das rotas `:id` — o Nest casa por ordem, e
   * `@Get(':id')` engoliria `/wallet` como se fosse o id de um caixa.
   */
  @RequirePermissions('cash_register.view')
  @Get('wallet')
  wallet(@CurrentUser() user: JwtPayload) {
    return this.cashWalletService.overview(user);
  }

  @RequirePermissions('cash_register.manage')
  @Post('wallet/hold')
  holdInWallet(@CurrentUser() user: JwtPayload, @Body() dto: HoldInWalletDto) {
    return this.cashWalletService.hold(user, dto.paymentIds, dto.reason);
  }

  @RequirePermissions('cash_register.manage')
  @Post('wallet/settle')
  settleWallet(@CurrentUser() user: JwtPayload, @Body() dto: SettleWalletDto) {
    return this.cashWalletService.settle(
      user,
      dto.cashRegisterId,
      dto.entryIds ?? [],
    );
  }

  /**
   * Dinheiro guardado na carteira da filial saindo para o cofre — mesma
   * natureza da sangria, mesma chave.
   */
  @RequirePermissions('cash_register.withdraw')
  @Post('wallet/withdraw')
  async withdrawWallet(
    @CurrentUser() user: JwtPayload,
    @Body() dto: WithdrawWalletDto,
  ) {
    await this.requireFinancialPolicy().require(user, 'cash.wallet.withdraw');
    return this.cashWalletService.withdraw(user, dto.entryIds, dto.note);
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
  @RequireIdempotency(CASH_IDEMPOTENCY.open)
  @Post('open')
  open(
    @CurrentUser() user: JwtPayload,
    @Body() dto: OpenCashRegisterDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...CASH_IDEMPOTENCY.open,
      key,
      request: dto,
      resourceType: 'CashRegister',
      handler: () => this.cashRegistersService.open(user, dto),
    });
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

  /**
   * QUATRO AÇÕES NUMA ROTA — a permissão sai do CORPO, não do decorador.
   *
   * `type` escolhe entre entrada, saída, sangria e ajuste; um
   * `@RequirePermissions` estático trataria as quatro como uma só (foi assim
   * que `manage` acabou autorizando sangria). A base declarada aqui é só
   * `cash_register.view`; a autoridade de DINHEIRO é cobrada pelo
   * `CashMovementAuthorityGuard` conforme o tipo pedido — não é afrouxamento,
   * é a mesma decisão movida para onde o tipo existe. `cash-authority.spec.ts`
   * afirma esta dupla lendo os metadados reais deste handler.
   */
  @RequirePermissions('cash_register.view')
  @UseGuards(CashMovementAuthorityGuard)
  @RequireIdempotency(CASH_IDEMPOTENCY.movement)
  @Post(':id/movements')
  createMovement(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreateCashMovementDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...CASH_IDEMPOTENCY.movement,
      key,
      request: { cashRegisterId: id, ...dto },
      resourceType: 'CashRegister',
      resourceId: id,
      handler: async () => {
        const policy = this.requireFinancialPolicy();
        if (policy.requiresCashMovement(dto.type)) {
          await policy.require(user, 'cash.movement.withdraw');
        }
        return this.cashRegistersService.createMovement(user, id, dto);
      },
    });
  }

  @RequirePermissions('cash_register.manage')
  @RequireIdempotency(CASH_IDEMPOTENCY.close)
  @Post(':id/close')
  close(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CloseCashRegisterDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...CASH_IDEMPOTENCY.close,
      key,
      request: { cashRegisterId: id, ...dto },
      resourceType: 'CashRegister',
      resourceId: id,
      handler: () => this.cashRegistersService.close(user, id, dto),
    });
  }

  @RequirePermissions('cash_register.manage')
  @RequireIdempotency(CASH_IDEMPOTENCY.reopen)
  @Post(':id/reopen')
  reopen(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...CASH_IDEMPOTENCY.reopen,
      key,
      request: { cashRegisterId: id },
      resourceType: 'CashRegister',
      resourceId: id,
      handler: async () => {
        await this.requireFinancialPolicy().require(
          user,
          'cash-register.reopen',
        );
        return this.cashRegistersService.reopen(user, id);
      },
    });
  }

  private requireFinancialPolicy(): FinancialStepUpPolicy {
    if (this.financialStepUp) return this.financialStepUp;
    throw new ServiceUnavailableException({
      code: 'FINANCIAL_STEP_UP_POLICY_UNAVAILABLE',
      message: 'Politica de seguranca financeira indisponivel.',
    });
  }
}
