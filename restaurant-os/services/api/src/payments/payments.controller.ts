import {
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Optional,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PaymentChargesService } from './payment-charges.service';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';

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

/**
 * Escopos dos dois comandos com recibo desta superficie. Eles saem de
 * `MONEY_COMMAND_SCOPES` pelo mesmo motivo do recebimento manual: o nome
 * gravado no journal e lido por guardas de retencao e por conciliacao, e uma
 * copia a mao ja envelheceu uma vez com 100% dos pagamentos morrendo em 409.
 */
const PIX_CHARGE_IDEMPOTENCY = {
  /**
   * O controller abre o kernel A MAO (`execution: 'domain'`, o default) porque
   * a rota tem duas metades com donos diferentes: a intencao duravel, que
   * precisa do recibo transacional, e a emissao do QR no PagBank, que NAO pode
   * acontecer com uma transacao aberta. O interceptor generico so sabe embrulhar
   * o handler inteiro — e embrulhar o handler inteiro aqui seria segurar a
   * conexao do banco e a trava da conta esperando a rede do provedor.
   */
  create: { scope: MONEY_COMMAND_SCOPES.createPixCharge },
  /**
   * Aqui o interceptor pode ser o dono (`execution: 'http'`): o request de
   * estorno nao toca em rede nenhuma. Ele grava RefundIntent + outbox e
   * devolve; quem fala com o PSP e o worker do PX-02, depois do commit.
   */
  refund: {
    scope: MONEY_COMMAND_SCOPES.refundCharge,
    execution: 'http' as const,
  },
} as const;

/** M3 — cobranças Pix integradas (PagSeguro), sob as permissões de conta. */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly charges: PaymentChargesService,
    @Optional() private readonly idempotency?: IdempotencyService,
    @Optional() private readonly financialStepUp?: FinancialStepUpPolicy,
    @Optional() private readonly config?: ConfigService,
  ) {}

  @RequirePermissions('bill.payment.register')
  @RequireIdempotency(PIX_CHARGE_IDEMPOTENCY.create)
  @Post('bills/:billId/pix-charges')
  async create(
    @CurrentUser() user: JwtPayload,
    @Param('billId') billId: string,
    @Body() dto: CreatePixChargeDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config?.get(key),
    );
    // FASE 1 — so banco. A trava da conta, a validacao do saldo devido e a
    // linha PENDING fecham junto com o recibo, ou nada disso existiu.
    const { chargeId } = await runCriticalBranchCommand(
      this.idempotency,
      user,
      {
        ...PIX_CHARGE_IDEMPOTENCY.create,
        key: idempotencyKey,
        request: { billId, ...dto },
        resourceType: 'PaymentCharge',
        resourceId: billId,
        // Nova emissao para antes do journal. Replay COMPLETED pula esta
        // precondicao e chega a fase 2 com o mesmo chargeId, fechando a janela
        // de crash entre reserva local e resposta do provedor.
        executePrecondition: () => {
          if (!release.PUBLIC_PIX_ONLINE) {
            throw new ConflictException(
              'Pix online indisponivel neste momento',
            );
          }
        },
        handler: ({ tx }) =>
          this.charges.reservePixChargeWithin(tx, user, billId, dto),
      },
    );

    // FASE 2 — depois do COMMIT, e so entao, o QR e emitido no provedor. A
    // chave de idempotencia do PagBank e o proprio `chargeId`, e o recibo acima
    // garante que replay e duplo clique devolvem SEMPRE o mesmo id: nenhuma
    // repeticao desta rota consegue nascer como uma segunda cobranca.
    return this.charges.issuePixChargeQr(user, chargeId);
  }

  @RequirePermissions('bill.payment.register')
  @Get('charges/:id')
  get(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.charges.getCharge(user, id);
  }

  /**
   * POLL DA UI: "pergunte de novo ao PagBank e convirja".
   *
   * Um recibo HTTP aqui inverteria a rota. Ele guarda a PRIMEIRA resposta e a
   * devolve em todo replay — o operador pediria o estado de agora e receberia o
   * de minutos atras, justamente enquanto o dinheiro esta em transito. E cada
   * poll com chave nova gravaria uma linha de journal que nunca sera lida.
   *
   * O que substitui o recibo e mais forte do que ele: o unico efeito de
   * dinheiro que este caminho alcanca e `bills.registerPayment`, e ele entra
   * pela chave DERIVADA e duravel `payment-charge:{id}`. Dois polls simultaneos,
   * o webhook e o reconciliador podem correr juntos — os quatro convergem para
   * o mesmo comando e o razao recebe uma vez so (provado contra Postgres em
   * `pix-charge-lifecycle.integration.spec.ts`).
   */
  @RequirePermissions('bill.payment.register')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Reconsulta ao PagBank cujo unico efeito de dinheiro entra pela chave derivada payment-charge:{id}; um recibo HTTP devolveria o estado velho no lugar do atual.',
  })
  @Post('charges/:id/refresh')
  refresh(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.charges.refreshAndSettle(user, id);
  }

  /** Estorno integrado — mesma permissao do estorno manual de pagamento. */
  @RequirePermissions('bill.payment.reverse')
  @RequireIdempotency(PIX_CHARGE_IDEMPOTENCY.refund)
  @Post('charges/:id/refund')
  async refund(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RefundPixChargeDto,
  ) {
    // O step-up fica DENTRO do comando, como no estorno manual: a unidade de
    // trabalho ja foi aberta pelo interceptor, e recusar aqui desfaz tudo junto.
    await this.requireFinancialPolicy().require(user, 'payment.charge.refund');
    return this.charges.refundSettledCharge(user, id, dto);
  }

  /**
   * VARREDURA de stuck-paid confinada ao tenant/filial do operador.
   *
   * Mesma leitura do `refresh`, um nivel acima: o comando e "varra agora". Um
   * recibo devolveria o resumo da varredura ANTERIOR — o operador acionaria a
   * conciliacao e leria um relatorio que nao conciliou nada desta vez. E a
   * varredura converge chamando exatamente o mesmo `settleIfPaid`, ou seja,
   * pela mesma chave derivada; ela nao tem efeito proprio para duplicar.
   */
  @RequirePermissions('bill.payment.register')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Varredura que converge pelo mesmo settleIfPaid da chave derivada payment-charge:{id}; repetir e o proposito da rota, e um recibo devolveria o resumo da varredura anterior.',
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
