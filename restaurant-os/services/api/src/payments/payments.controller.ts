import {
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  HttpException,
  Logger,
  Optional,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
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
import { PrismaService } from '../database/prisma.service';
import { ChargeAttentionQueryDto } from './dto/charge-attention-query.dto';
import {
  CloseRefundDeadLetterDto,
  RedriveRefundDeadLetterDto,
} from './dto/refund-dead-letter.dto';
import { listChargesNeedingAttention } from './payment-attention.query';
import { RefundIntentService } from './refund-intent.service';
import {
  CARD_MACHINE_DISMISS_REASONS,
  CardMachinePaymentsService,
  type CardMachineDismissReason,
} from './card-machine-payments.service';
import {
  erroDaMaquininhaParaTela,
  TERMINAL_CHARGE_SURFACES,
} from './card-terminal-orders.service';
import type { TerminalSurface } from './terminal-device-resolution';
import { exigirTrilhoDoProtocolo } from './terminal-protocol-reader';
import {
  TerminalOrderReviewService,
  type TerminalReviewProof,
} from './terminal-order-review.service';
import {
  TerminalOrderReviewDto,
  TerminalOrderReferenceDto,
  TerminalLateRefundDto,
  TerminalChargesLiveQueryDto,
} from './dto/terminal-order-review.dto';

export class CreatePixChargeDto {
  @IsInt()
  @Min(1)
  amountCents!: number;

  @IsOptional()
  @IsUUID()
  billSplitId?: string;
}

export class CreateTerminalChargeDto {
  @IsInt()
  @Min(1)
  amountCents!: number;

  /**
   * O que a maquininha vai pedir ao cliente. Sao trilhos DIFERENTES para o
   * dinheiro: debito liquida em D+1 e nao parcela, credito em D+30 e tem MDR
   * maior. Nao ha default — escolher por quem cobra decidiria, em silencio, em
   * qual linha do relatorio a venda cai.
   */
  @IsIn(['credit', 'debit'])
  kind!: 'credit' | 'debit';

  /**
   * Parcelas. Ausente vale 1; teto de 12 aqui e limite do VOCABULARIO — o teto
   * real e o que o emissor aceita, e um corpo montado a mao nao pede 900.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  installments?: number;

  @IsOptional()
  @IsUUID()
  billSplitId?: string;

  /**
   * A maquininha escolhida na tela (o chip, ou o posto desta tela). Ausente, a
   * regra de escolha decide no servidor (`resolveTerminalForCharge`). E o
   * `publicId`: o id interno do aparelho nunca sai da API.
   */
  @IsOptional()
  @IsUUID()
  terminalPublicId?: string;

  /**
   * De qual tela saiu a cobranca. Entra na regra de escolha (posto da
   * superficie) e fica gravada na linha (`terminalSurface`). `QUEUE` e
   * `TERMINAL_APP` nao entram por aqui: quem os grava e a fila e o SmartApp.
   */
  @IsOptional()
  @IsIn(TERMINAL_CHARGE_SURFACES)
  surface?: TerminalSurface;
}

/**
 * O valor para procurar o cartao passado na maquininha nao integrada (Point
 * Mini NFC 2). `Transform` porque query string chega como texto.
 */
export class CardMachineCandidatesQueryDto {
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  amountCents!: number;
}

/**
 * Registrar o cartao da Point Mini JA vinculado ao pagamento que o caixa
 * escolheu na lista. O metodo (debito ou credito) nao vem do corpo: vem do
 * proprio pagamento no Mercado Pago, para o registro nunca contradizer o
 * comprovante.
 */
export class RegisterCardMachinePaymentDto {
  @IsString()
  @Matches(/^[1-9]\d{0,30}$/)
  providerPaymentId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  amountCents!: number;

  @IsOptional()
  @IsUUID()
  billSplitId?: string;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  walletReason?: string;
}

/**
 * ANEXAR o comprovante da Point Mini a um "Debito/Credito na maquininha" que o
 * caixa ja anotou a mao (S184). O valor e o tipo nao vem do corpo: vem do
 * pagamento relido no Mercado Pago e do registro no banco, e os dois tem de
 * bater.
 */
export class AttachCardMachineReceiptDto {
  @IsUUID()
  billId!: string;

  @IsUUID()
  paymentId!: string;
}

/** "Nao e de conta" (D-30): motivo da lista e nota curta opcional. */
export class DismissCardMachineInboxItemDto {
  @IsIn(CARD_MACHINE_DISMISS_REASONS)
  reason!: CardMachineDismissReason;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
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
   * Mesma divisao do Pix, e pelo mesmo motivo: a intencao duravel precisa do
   * recibo transacional, e a ordem para a maquininha NAO pode sair com uma
   * transacao aberta. O interceptor generico so sabe embrulhar o handler
   * inteiro — e embrulhar aqui seria segurar a conexao do banco e a trava da
   * comanda enquanto uma pessoa procura o cartao na carteira.
   */
  terminal: { scope: MONEY_COMMAND_SCOPES.createTerminalCharge },
  /**
   * O cartao da Point Mini com comprovante. Kernel aberto a mao, como os dois
   * acima, mas com as metades na ordem inversa: a releitura no Mercado Pago
   * vem ANTES (fora de transacao) e o registro com o comprovante vem dentro.
   */
  cardMachine: { scope: MONEY_COMMAND_SCOPES.registerCardMachinePayment },
  /**
   * O anexo do comprovante a um registro manual (PK-30): a mesma ordem do
   * vinculo acima (releitura no provedor antes, comprovante dentro do kernel).
   */
  cardMachineAttach: { scope: MONEY_COMMAND_SCOPES.attachCardMachineReceipt },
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

/**
 * As duas SAIDAS de um estorno morto. `execution: 'http'` porque nenhuma delas
 * toca a rede: as duas so escrevem no nosso banco (journal, alerta, outbox) e
 * respondem, entao o interceptor pode ser dono da transacao sem segurar a
 * conexao do Postgres esperando terceiro.
 *
 * Escopos SEPARADOS, e nao um so "resolver dead-letter": o inventario de
 * idempotencia exige escopo unico por rota, e a razao dele existir vale aqui —
 * as duas acoes tem desfechos opostos (uma recoloca a devolucao na fila, a
 * outra declara que nao ha devolucao) e o journal e lido por conciliacao.
 */
const REFUND_DEAD_LETTER_IDEMPOTENCY = {
  redrive: {
    scope: MONEY_COMMAND_SCOPES.redriveRefundDeadLetter,
    execution: 'http' as const,
  },
  close: {
    scope: MONEY_COMMAND_SCOPES.closeRefundDeadLetter,
    execution: 'http' as const,
  },
} as const;

/**
 * As tres decisoes sobre um item da caixa de entrada da Point Mini (PK-30).
 * `execution: 'http'`: nenhuma toca rede, so o nosso banco, entao o
 * interceptor pode ser o dono da transacao. Escopo proprio por rota (o
 * inventario exige), e os tres em `MONEY_COMMAND_SCOPES` (guarda de retencao).
 */
const CARD_MACHINE_INBOX_IDEMPOTENCY = {
  dismiss: {
    scope: MONEY_COMMAND_SCOPES.dismissCardMachineInboxItem,
    execution: 'http' as const,
  },
  restore: {
    scope: MONEY_COMMAND_SCOPES.restoreCardMachineInboxItem,
    execution: 'http' as const,
  },
  stopAuto: {
    scope: MONEY_COMMAND_SCOPES.stopCardMachineAutoLink,
    execution: 'http' as const,
  },
} as const;

/**
 * A caixa de entrada nunca devolve 500 (secao 4.9): o que nao e recusa com
 * nome (409, 404, 503 do proprio servico) vai para o log e vira 503 com
 * codigo estavel. O erro original nao vai para a resposta.
 */
const LOG_DA_CAIXA_DA_MINI = new Logger('PaymentsCardMachineInbox');

async function caixaSemQuinhentos<T>(executar: () => Promise<T>): Promise<T> {
  try {
    return await executar();
  } catch (error) {
    if (error instanceof HttpException) throw error;
    LOG_DA_CAIXA_DA_MINI.error(
      JSON.stringify({
        event: 'card_machine_inbox_unexpected_error',
        errorType: error instanceof Error ? error.name : typeof error,
      }),
    );
    throw new ServiceUnavailableException({
      code: 'CARD_MACHINE_INBOX_UNAVAILABLE',
      message:
        'A caixa de entrada da Mini nao respondeu agora. Tente de novo em instantes.',
    });
  }
}

/**
 * O toque que perdeu a corrida (S194) cai na unicidade do comprovante dentro
 * da transacao, que o banco desfaz inteira; ali nao da para ler quem ganhou.
 * Depois do rollback, o 409 ALREADY_LINKED sem autor ganha o nome de quem
 * vinculou e a conta ("Ana ja vinculou a Mesa 7").
 */
async function comQuemVinculou<T>(
  service: CardMachinePaymentsService,
  tenantId: string,
  providerPaymentId: string,
  executar: () => Promise<T>,
): Promise<T> {
  try {
    return await executar();
  } catch (error) {
    if (!(error instanceof ConflictException)) throw error;
    const resposta = error.getResponse() as {
      code?: unknown;
      linkedBy?: unknown;
    };
    if (
      resposta?.code !== 'CARD_MACHINE_PAYMENT_ALREADY_LINKED' ||
      resposta.linkedBy
    ) {
      throw error;
    }
    throw await service.alreadyLinkedConflict(tenantId, providerPaymentId);
  }
}

/**
 * NUNCA 500 PARA A TELA DA MAQUININHA (secao 6.12).
 *
 * Quem esta em pe ao lado da mesa le uma frase que diz o que fazer, e nunca
 * "Internal server error". A traducao e a MESMA do nucleo
 * (`erroDaMaquininhaParaTela`, uma copia so das frases): erro HTTP passa como
 * esta, a recusa do legado (`PointTerminalUnavailableError`) mantem a propria
 * mensagem, e o resto vira `{ status, code, reason }` pelos dez `kind`. O erro
 * original nao vai para a resposta. O que nao e do provedor (defeito, banco
 * fora) vai para ESTE log antes de virar resposta: sem ele sumiria do
 * monitoramento.
 */
const LOG_DA_MAQUININHA = new Logger('PaymentsTerminalRoutes');

async function nuncaQuinhentos<T>(executar: () => Promise<T>): Promise<T> {
  try {
    return await executar();
  } catch (error) {
    throw erroDaMaquininhaParaTela(error, LOG_DA_MAQUININHA);
  }
}

/** M3 — cobranças Pix integradas (PagSeguro), sob as permissões de conta. */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly charges: PaymentChargesService,
    @Optional() private readonly idempotency?: IdempotencyService,
    @Optional() private readonly financialStepUp?: FinancialStepUpPolicy,
    @Optional() private readonly config?: ConfigService,
    /**
     * A LEITURA de dinheiro preso entra pelo banco direto, sem passar por
     * `PaymentChargesService` — ver o cabeçalho de `payment-attention.query.ts`.
     * `@Optional()` como os irmãos acima: dezenas de provas constroem este
     * controller à mão, e uma dependência obrigatória a mais quebraria todas
     * elas sem provar nada sobre dinheiro. Quem chama a rota sem o banco
     * levanta 503 com nome, igual à política financeira.
     */
    @Optional() private readonly prisma?: PrismaService,
    /**
     * As duas saidas do estorno morto. `@Optional()` pela mesma regra dos
     * irmaos acima — e POR ULTIMO, porque dezenas de provas montam este
     * controller por POSICAO e uma dependencia no meio deslocaria todas as
     * seguintes em silencio. O modulo sempre injeta; quem chama sem ela leva
     * 503 com nome, e nao um `undefined` estourando dentro de uma transacao.
     */
    @Optional() private readonly refunds?: RefundIntentService,
    /**
     * O cartao da maquininha nao integrada (Point Mini NFC 2). Por ultimo e
     * `@Optional()`, pela mesma regra dos irmaos acima.
     */
    @Optional() private readonly cardMachine?: CardMachinePaymentsService,
    @Optional() private readonly terminalReview?: TerminalOrderReviewService,
  ) {}

  /**
   * A TELA MOSTRA A BUSCA DA POINT MINI? So com conta do Mercado Pago ativa na
   * filial. Responde sem abrir credencial.
   */
  @RequirePermissions('bill.payment.register')
  @Get('card-machine/availability')
  cardMachineAvailability(@CurrentUser() user: JwtPayload) {
    return this.requireCardMachine().availability(user);
  }

  /**
   * OS CANDIDATOS: pagamentos de cartao aprovados, do mesmo valor, na conta do
   * Mercado Pago da filial, nos ultimos minutos. So leitura; o limite por
   * minuto protege a conta do lojista de uma tela que pergunte sem parar.
   */
  @RequirePermissions('bill.payment.register')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('bills/:billId/card-machine-candidates')
  cardMachineCandidates(
    @CurrentUser() user: JwtPayload,
    @Param('billId') billId: string,
    @Query() query: CardMachineCandidatesQueryDto,
  ) {
    return this.requireCardMachine().listCandidates(user, billId, query);
  }

  /**
   * REGISTRAR O CARTAO DA POINT MINI COM O COMPROVANTE.
   *
   * `bill.payment.register`, a mesma chave de quem anota "debito na
   * maquininha" a mao: vincular o comprovante nao da poder nenhum a mais, so
   * prova o que ja se podia anotar.
   */
  @RequirePermissions('bill.payment.register')
  @RequireIdempotency(PIX_CHARGE_IDEMPOTENCY.cardMachine)
  @Post('bills/:billId/card-machine-payments')
  async registerCardMachinePayment(
    @CurrentUser() user: JwtPayload,
    @Param('billId') billId: string,
    @Body() dto: RegisterCardMachinePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const service = this.requireCardMachine();
    // FASE 0 — a releitura no Mercado Pago, fora de qualquer transacao. O erro
    // nao sobe aqui: ele so e lancado na precondicao do kernel, que um replay
    // ja concluido pula. O recibo de um vinculo feito nao depende de o
    // provedor continuar no ar.
    const prepared = await service.prepareLink(user, dto);
    const vinculo = () =>
      runCriticalBranchCommand(this.idempotency, user, {
        ...PIX_CHARGE_IDEMPOTENCY.cardMachine,
        key: idempotencyKey,
        request: { billId, ...dto },
        resourceType: 'Bill',
        resourceId: billId,
        executePrecondition: () => {
          if (!prepared.ok) throw prepared.error;
        },
        // FASE 1 — o registro de sempre e o comprovante, na mesma transacao
        // (e a baixa do item da caixa de entrada, se houver).
        handler: (command) => {
          if (!prepared.ok) throw prepared.error;
          return service.registerLinkedWithin(
            command,
            user,
            billId,
            dto,
            prepared.snapshot,
            idempotencyKey,
          );
        },
      }).then(async (bill) => {
        // Depois do commit: as caixas de entrada que tinham este pagamento
        // releem (esta filial e, se a conta do Mercado Pago serve outra, a dela).
        if (prepared.ok) {
          await service.announceInboxLink(user, dto.providerPaymentId);
        }
        return bill;
      });
    return comQuemVinculou(
      service,
      user.tenantId,
      dto.providerPaymentId,
      vinculo,
    );
  }

  /**
   * A CAIXA DE ENTRADA DA POINT MINI (PK-30, especificacao-v2 secao 4.9).
   *
   * SO LE O BANCO: os itens abertos com a sugestao de conta recalculada agora,
   * o rodape ("fora de conta hoje", vencidos), a banda da conexao e a hora do
   * servidor. A passada no Mercado Pago vai para a fila do job
   * `card-machine-inbox.sync` sem esperar; quem grava e o job, e a tela rele
   * pelo evento `payment.card_machine.inbox_updated`. Nunca 500.
   *
   * `bill.payment.register`: a mesma chave de quem vincula. A especificacao
   * admite tambem `cash_register.view` (OU); o guard de permissao desta API
   * so conhece E, e a forma "uma ou outra" fica registrada como pendencia.
   */
  @RequirePermissions('bill.payment.register')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('card-machine/inbox')
  cardMachineInbox(@CurrentUser() user: JwtPayload) {
    return caixaSemQuinhentos(() => this.requireCardMachine().listInbox(user));
  }

  /**
   * ANEXAR O COMPROVANTE a um registro manual que ja existe (S184). Kernel
   * aberto a mao, com as metades do vinculo: a releitura no Mercado Pago
   * antes (fora de transacao), o comprovante e a baixa do item dentro.
   */
  @RequirePermissions('bill.payment.register')
  @RequireIdempotency(PIX_CHARGE_IDEMPOTENCY.cardMachineAttach)
  @Post('card-machine/inbox/:itemId/attach')
  async attachCardMachineReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('itemId') itemId: string,
    @Body() dto: AttachCardMachineReceiptDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const service = this.requireCardMachine();
    const prepared = await service.prepareAttach(user, itemId);
    const anexo = () =>
      runCriticalBranchCommand(this.idempotency, user, {
        ...PIX_CHARGE_IDEMPOTENCY.cardMachineAttach,
        key: idempotencyKey,
        request: { itemId, ...dto },
        resourceType: 'CardMachineInboxItem',
        resourceId: itemId,
        executePrecondition: () => {
          if (!prepared.ok) throw prepared.error;
        },
        handler: (command) => {
          if (!prepared.ok) throw prepared.error;
          return service.attachReceiptWithin(
            command,
            user,
            itemId,
            dto,
            prepared.snapshot,
          );
        },
      });
    const result = prepared.ok
      ? await comQuemVinculou(
          service,
          user.tenantId,
          prepared.snapshot.providerPaymentId,
          anexo,
        )
      : await anexo();
    if (prepared.ok) {
      await service.announceInboxLink(
        user,
        prepared.snapshot.providerPaymentId,
      );
    }
    return result;
  }

  /** "NAO E DE CONTA" (D-30): so quem confere o caixa. */
  @RequirePermissions('cash_register.manage')
  @RequireIdempotency(CARD_MACHINE_INBOX_IDEMPOTENCY.dismiss)
  @Post('card-machine/inbox/:itemId/dismiss')
  dismissCardMachineInboxItem(
    @CurrentUser() user: JwtPayload,
    @Param('itemId') itemId: string,
    @Body() dto: DismissCardMachineInboxItemDto,
  ) {
    return caixaSemQuinhentos(() =>
      this.requireCardMachine().dismissInboxItem(user, itemId, dto),
    );
  }

  /** "DESFAZER" a dispensa, no mesmo dia (S193). */
  @RequirePermissions('cash_register.manage')
  @RequireIdempotency(CARD_MACHINE_INBOX_IDEMPOTENCY.restore)
  @Post('card-machine/inbox/:itemId/restore')
  restoreCardMachineInboxItem(
    @CurrentUser() user: JwtPayload,
    @Param('itemId') itemId: string,
  ) {
    return caixaSemQuinhentos(() =>
      this.requireCardMachine().restoreInboxItem(user, itemId),
    );
  }

  /** "NAO VINCULAR": segura o automatico deste item (secao 4.3). */
  @RequirePermissions('bill.payment.register')
  @RequireIdempotency(CARD_MACHINE_INBOX_IDEMPOTENCY.stopAuto)
  @Post('card-machine/inbox/:itemId/stop-auto')
  stopCardMachineAutoLink(
    @CurrentUser() user: JwtPayload,
    @Param('itemId') itemId: string,
  ) {
    return caixaSemQuinhentos(() =>
      this.requireCardMachine().stopInboxAutoLink(user, itemId),
    );
  }

  private requireCardMachine(): CardMachinePaymentsService {
    if (!this.cardMachine) {
      throw new ServiceUnavailableException(
        'Busca do cartao da maquininha indisponivel neste momento.',
      );
    }
    return this.cardMachine;
  }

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

  /**
   * COBRAR NA MAQUININHA — o garcom toca, o aparelho acende.
   *
   * `bill.payment.register`, a mesma chave de quem recebe qualquer outro
   * dinheiro. Inventar uma chave propria daria ao dono mais uma coisa para
   * configurar sem lhe dar nenhuma protecao a mais: quem pode anotar "debito na
   * maquininha" a mao ja pode cobrar.
   */
  @RequirePermissions('bill.payment.register')
  @RequireIdempotency(PIX_CHARGE_IDEMPOTENCY.terminal)
  @Post('bills/:billId/terminal-charges')
  async createTerminalCharge(
    @CurrentUser() user: JwtPayload,
    @Param('billId') billId: string,
    @Body() dto: CreateTerminalChargeDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config?.get(key),
    );
    // FASE 1 — so banco. A trava da conta, o saldo devido, a escolha do
    // aparelho e a linha PENDING fecham junto com o recibo, ou nada disso
    // existiu.
    const { chargeId } = await runCriticalBranchCommand(
      this.idempotency,
      user,
      {
        ...PIX_CHARGE_IDEMPOTENCY.terminal,
        key: idempotencyKey,
        request: { billId, ...dto },
        resourceType: 'PaymentCharge',
        resourceId: billId,
        /*
         * A PAREDE DE RELEASE ANTES DO JOURNAL, igual a do Pix.
         *
         * `executePrecondition` roda so em execucao NOVA: um recibo COMPLETED
         * pula esta checagem e chega a fase 2 com o mesmo `chargeId`. Isso e
         * indispensavel — sem ele, desligar a capability no meio de um turno
         * deixaria cobrancas ja criadas sem como convergir, com o cliente
         * segurando o cartao numa maquininha que ninguem mais consegue
         * consultar.
         *
         * A PAREDE E POR PROTOCOLO (secao 6.13): o aparelho alvo e lido no
         * banco, sem rede. `LEGACY` exige `TERMINAL_PAYMENTS` (trancada, com a
         * mesma mensagem de sempre); `ORDERS` exige `TERMINAL_ORDERS`. Uma
         * parede so para os dois faria a chave nova destrancar o legado, ou a
         * velha barrar toda Smart.
         */
        executePrecondition: async () => {
          exigirTrilhoDoProtocolo(
            release,
            await this.charges.protocoloDaNovaCobranca(user, {
              terminalPublicId: dto.terminalPublicId,
            }),
          );
        },
        /*
         * A MESMA PAREDE DENTRO DA TRANSACAO. A precondicao le o protocolo
         * fora dela; entre as duas leituras a ultima Smart da filial pode ser
         * despareada (sair de servico NAO muda o protocolo: quem recusa a
         * Smart fora de servico e a regra de escolha, com 503) e a reserva
         * cair no legado. Sem esta segunda checagem o legado rodaria com
         * TERMINAL_PAYMENTS desligada.
         */
        handler: ({ tx }) =>
          this.charges.reserveTerminalChargeWithin(
            tx,
            user,
            billId,
            dto,
            (alvo) => exigirTrilhoDoProtocolo(release, alvo),
          ),
      },
    );

    /*
     * FASE 2 — depois do COMMIT, e so entao, a ordem vai para o aparelho.
     *
     * O recibo acima garante que replay e duplo toque devolvem SEMPRE o mesmo
     * `chargeId`, e `sendTerminalIntent` converge sem rede quando a intencao ja
     * existe. Nenhuma repeticao desta rota consegue acender a maquininha duas
     * vezes para a mesma conta — que e o defeito que o cliente descobre
     * encostando o cartao duas vezes.
     */
    return nuncaQuinhentos(() =>
      this.charges.sendTerminalIntent(user, chargeId),
    );
  }

  /**
   * O POLL DA TELA enquanto o cliente esta com o cartao na mao.
   *
   * Sem recibo HTTP, pela mesma razao do `refresh` do Pix: um recibo guardaria
   * a PRIMEIRA resposta e a devolveria em todo replay — o garcom perguntaria o
   * estado de agora e receberia o de trinta segundos atras, que neste trilho e
   * a diferenca entre "peca para encostar o cartao" e "pronto".
   */
  @RequirePermissions('bill.payment.register')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Reconsulta a intencao na maquininha; o unico efeito de dinheiro entra pela chave derivada payment-charge:{id}, e um recibo devolveria o estado velho no lugar do atual.',
  })
  /*
   * 40 por minuto (o numero da secao 6.4) POR IP, e nao por tela: nesta casa
   * o rastreador do throttler e o balde de IP (`ipBucketOf`,
   * `rate-limit/redis-throttler.storage.ts`) e a chave e controller + handler
   * + IP. Toda tela do restaurante atras do mesmo NAT, em todas as cobrancas,
   * divide os mesmos 40. O CAS de consulta no banco segura o PROVEDOR (uma
   * leitura a cada 3 s por cobranca, com qualquer numero de telas), mas nao
   * segura este teto: com a consulta de 3 s da secao 2.2 (20 por minuto por
   * tela viva), duas telas consultando ao mesmo tempo ja o esgotam e a
   * terceira leva 429.
   *
   * RISCO REGISTRADO, sem mudar o numero aqui: o PK-12 trata o 429 como
   * "conexao lenta" (recua a cadencia, nunca vira erro de cobranca) e o PK-21
   * mede a carga real do caixa no pico antes de ligar a filial; se a medida
   * pedir, o teto muda com a chave (por usuario) ou o numero, nos dois lugares.
   */
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @Post('charges/:id/terminal/refresh')
  refreshTerminal(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return nuncaQuinhentos(() => this.charges.refreshTerminalCharge(user, id));
  }

  /**
   * CANCELAR a cobranca que esta na maquininha.
   *
   * Sem recibo HTTP, e a razao e mais forte aqui do que no poll: o desfecho
   * desta chamada e uma CORRIDA com o cliente. Um recibo devolveria o veredito
   * da primeira tentativa — "cancelei" — para uma segunda tentativa feita
   * depois de o cliente ja ter pago, e a tela reabriria uma conta que tem
   * dinheiro dentro.
   *
   * O que substitui o recibo e a convergencia: `ALREADY_PAID` leva ao mesmo
   * caminho de liquidacao do poll, pela mesma chave derivada.
   */
  @RequirePermissions('bill.payment.register')
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'O desfecho e uma corrida com o cliente; um recibo devolveria "cancelei" depois de ele ter pago. A convergencia entra pela chave derivada payment-charge:{id}.',
  })
  @Post('charges/:id/terminal/cancel')
  cancelTerminal(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return nuncaQuinhentos(() => this.charges.cancelTerminalCharge(user, id));
  }

  @RequirePermissions('bill.payment.register')
  @Get('terminal-charges/live')
  liveTerminalCharges(
    @CurrentUser() user: JwtPayload,
    @Query() query: TerminalChargesLiveQueryDto,
  ) {
    return this.requireTerminalReview().live(user, query.billId);
  }

  @RequirePermissions('bill.payment.register')
  @Get('charges/:id/terminal')
  viewTerminalCharge(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.requireTerminalReview().view(user, id);
  }

  @RequirePermissions('bill.payment.register')
  @RequireIdempotency({ scope: MONEY_COMMAND_SCOPES.reviewTerminalCharge })
  @Post('charges/:id/terminal/review')
  async reviewTerminalCharge(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TerminalOrderReviewDto,
    @Headers('idempotency-key') key?: string,
  ) {
    const service = this.requireTerminalReview();
    const prepared = await this.prepareTerminalReview(user, id);
    const result = await runCriticalBranchCommand(this.idempotency, user, {
      scope: MONEY_COMMAND_SCOPES.reviewTerminalCharge,
      key,
      request: { id, ...dto },
      resourceType: 'PaymentCharge',
      resourceId: id,
      executePrecondition: () => {
        if (!prepared.ok) throw prepared.error;
      },
      handler: ({ tx }) => {
        if (!prepared.ok) throw prepared.error;
        return service.reviewWithin(tx, user, prepared.proof, dto.verdict);
      },
    });
    return nuncaQuinhentos(() =>
      this.charges.convergeTerminalOrderReview(user, result.chargeId),
    );
  }

  @RequirePermissions('bill.payment.register')
  @RequireIdempotency({ scope: MONEY_COMMAND_SCOPES.adoptLateTerminalPayment })
  @Post('charges/:id/terminal/late-payment/adopt')
  async adoptLateTerminalPayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Headers('idempotency-key') key?: string,
    @Body() dto: TerminalOrderReferenceDto = {},
  ) {
    const service = this.requireTerminalReview();
    const prepared = await this.prepareTerminalReview(user, id, {
      orderId: dto.orderId,
    });
    const result = await runCriticalBranchCommand(this.idempotency, user, {
      scope: MONEY_COMMAND_SCOPES.adoptLateTerminalPayment,
      key,
      request: { id, ...dto },
      resourceType: 'PaymentCharge',
      resourceId: id,
      executePrecondition: () => {
        if (!prepared.ok) throw prepared.error;
      },
      handler: ({ tx }) => {
        if (!prepared.ok) throw prepared.error;
        return service.adoptWithin(tx, user, prepared.proof);
      },
    });
    return nuncaQuinhentos(() =>
      this.charges.convergeTerminalOrderReview(user, result.chargeId),
    );
  }

  @RequirePermissions('bill.payment.reverse')
  @RequireIdempotency({ scope: MONEY_COMMAND_SCOPES.refundLateTerminalPayment })
  @Post('charges/:id/terminal/late-payment/refund')
  async refundLateTerminalPayment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: TerminalLateRefundDto,
    @Headers('idempotency-key') key?: string,
  ) {
    await this.requireFinancialPolicy().require(user, 'payment.charge.refund');
    const service = this.requireTerminalReview();
    const prepared = await this.prepareTerminalReview(user, id, {
      orderId: dto.orderId,
      refund: true,
    });
    return runCriticalBranchCommand(this.idempotency, user, {
      scope: MONEY_COMMAND_SCOPES.refundLateTerminalPayment,
      key,
      request: { id, ...dto },
      resourceType: 'PaymentCharge',
      resourceId: id,
      executePrecondition: () => {
        if (!prepared.ok) throw prepared.error;
      },
      handler: ({ tx }) => {
        if (!prepared.ok) throw prepared.error;
        return service.refundWithin(tx, user, prepared.proof, dto.reason);
      },
    });
  }

  private requireTerminalReview() {
    if (!this.terminalReview)
      throw new ServiceUnavailableException({
        code: 'TERMINAL_REVIEW_UNAVAILABLE',
      });
    return this.terminalReview;
  }

  private async prepareTerminalReview(
    user: JwtPayload,
    id: string,
    options?: { orderId?: string; refund?: boolean },
  ): Promise<
    { ok: true; proof: TerminalReviewProof } | { ok: false; error: unknown }
  > {
    try {
      return {
        ok: true,
        proof: await nuncaQuinhentos(() =>
          this.requireTerminalReview().prepare(user, id, options),
        ),
      };
    } catch (error) {
      return { ok: false, error };
    }
  }

  /**
   * O DINHEIRO PRESO, LISTADO — a rota que faltava.
   *
   * Até aqui esta superfície tinha o pontual (`GET charges/:id`) e nada mais: o
   * operador só conseguia consultar uma cobrança se já soubesse o id dela, e
   * quem sabia o id era o cliente que tinha ligado reclamando. Tudo que o
   * serviço classifica com cuidado — pago e não registrado, valor divergente ou
   * ilegível, estorno interrompido, devolução morta em dead-letter — vivia no
   * retorno do job de varredura, isto é, num log.
   *
   * `bill.payment.register`, a mesma chave dos irmãos, e não uma nova. Quem
   * pode receber dinheiro é quem precisa saber qual dinheiro não entrou; uma
   * chave própria daria ao dono mais uma coisa para configurar sem lhe dar
   * proteção nenhuma a mais. O escopo de tenant/filial vem do usuário
   * autenticado, nunca da query — ver `listChargesNeedingAttention`.
   *
   * Declarada ANTES de `charges/:id` só por leitura: são segmentos de
   * quantidades diferentes e não competem.
   */
  @RequirePermissions('bill.payment.register')
  @Get('charges')
  chargesNeedingAttention(
    @CurrentUser() user: JwtPayload,
    @Query() query: ChargeAttentionQueryDto,
  ) {
    return listChargesNeedingAttention(this.requirePrisma(), user, query);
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
   * TENTAR DEVOLVER DE NOVO — a porta que o estorno morto nao tinha.
   *
   * `bill.payment.reverse` e step-up `payment.charge.refund`, as mesmas chaves
   * do estorno que ORIGINOU esta linha: decidir o destino de uma devolucao pesa
   * o mesmo que pedi-la, e inventar chave propria daria ao dono mais uma coisa
   * para configurar sem lhe dar protecao nenhuma a mais.
   *
   * `@Throttle` copiado do redrive do outbox: cinco por minuto. Nao e defesa
   * contra abuso de quem tem a permissao — e contra o clique nervoso em cima de
   * dinheiro parado, que e exatamente a situacao em que esta rota e usada.
   */
  @RequirePermissions('bill.payment.reverse')
  @RequireIdempotency(REFUND_DEAD_LETTER_IDEMPOTENCY.redrive)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('refund-intents/:id/redrive')
  async redriveRefundDeadLetter(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RedriveRefundDeadLetterDto,
  ) {
    await this.requireFinancialPolicy().require(user, 'payment.charge.refund');
    return this.requireRefunds().redriveDeadLetter(user, id, dto);
  }

  /**
   * ENCERRAR SEM DEVOLVER — para a cobranca que nunca foi paga.
   *
   * A rota mais destrutiva deste controller em aparencia e a menos em efeito, e
   * a diferenca precisa estar escrita: ela NAO move centavo nenhum. Ela declara
   * que nao ha centavo a mover, grava o desfecho `NOT_CAPTURED` que o dominio ja
   * usava e fecha o aviso. Quem quiser mesmo tirar dinheiro da conta continua
   * passando pelo estorno, que fala com o PSP.
   */
  @RequirePermissions('bill.payment.reverse')
  @RequireIdempotency(REFUND_DEAD_LETTER_IDEMPOTENCY.close)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('refund-intents/:id/close')
  async closeRefundDeadLetter(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CloseRefundDeadLetterDto,
  ) {
    await this.requireFinancialPolicy().require(user, 'payment.charge.refund');
    return this.requireRefunds().closeDeadLetter(user, id, dto);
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

  private requireRefunds(): RefundIntentService {
    if (this.refunds) return this.refunds;
    throw new ServiceUnavailableException({
      code: 'REFUND_INTENT_SERVICE_UNAVAILABLE',
      message: 'Resolucao de estorno indisponivel.',
    });
  }

  private requirePrisma(): PrismaService {
    if (this.prisma) return this.prisma;
    throw new ServiceUnavailableException({
      code: 'PAYMENT_ATTENTION_UNAVAILABLE',
      message: 'Listagem de cobrancas indisponivel.',
    });
  }
}
