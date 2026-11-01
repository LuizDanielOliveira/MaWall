import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AlertSeverity,
  PaymentChargeRail,
  PaymentChargeStatus,
  PaymentMethod,
  PaymentReversalKind,
  Prisma,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { PaymentCharge } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { receivedCents } from '../bills/received-payment';
import {
  assertPaymentReservationCapacity,
  LIVE_PAYMENT_CHARGE_STATUSES,
  reservedPaymentCentsWithin,
  pendingReceiptCentsWithin,
} from './payment-target-reservations';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import {
  hasPaymentAccountMismatch,
  PAYMENT_ACCOUNT_MISMATCH_MARKER,
  PaymentAccountMismatchError,
} from './payment-account-mismatch';
import {
  hasPaymentMethodUnresolved,
  PAYMENT_METHOD_UNRESOLVED_MARKER,
  PaymentMethodUnresolvedError,
} from './payment-method-unresolved';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../observability/safe-log';
import {
  PAYMENT_CHARGE_DISPUTED,
  PAYMENT_CHARGE_STUCK,
} from '../operational-alerts/alert.constants';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import { PAGBANK_PROVIDER } from './pagbank-account.client';
import {
  ONLINE_PAYMENT_ROUTER,
  type OnlinePaymentRouter,
} from './online-payment-router';
import { PagSeguroClient } from './pagseguro.client';
import {
  PIX_ONLINE_PROVIDER_REGISTRY,
  PixOnlineProviderUnavailableError,
  type PixOnlineProvider,
  type PixOnlineProviderRegistry,
  type ProviderDisputeSignal,
} from './pix-online-provider.port';
import {
  POINT_TERMINAL_REGISTRY,
  type PointCancelVerdict,
  type PointIntentState,
  PointTerminalUnavailableError,
  pointUnavailable,
  type PointPaymentKind,
  type PointTerminalProvider,
  type PointTerminalRegistry,
  type PointUnavailableReason,
} from './point-terminal.port';
import {
  CARD_ONLINE_PROVIDER_REGISTRY,
  CardOnlineProviderUnavailableError,
  type CardOnlineChallenge,
  type CardDeclineReason,
  type CardOnlineProvider,
  type CardOnlineProviderRegistry,
} from './card-online-provider.port';

import { PublicOrderReleaseHub } from './public-order-release.port';
import { RefundIntentService } from './refund-intent.service';
import {
  MERCADOPAGO_PAYMENT_UNVERIFIED,
  MercadoPagoPixClient,
  type MercadoPagoTerminalCard,
} from './mercadopago.client';
import {
  POINT_ORDERS_REGISTRY,
  PointOrderError,
  type PointOrdersRegistry,
} from './point-orders.port';
import {
  CardTerminalOrdersService,
  ehCobrancaOrders,
  type ReserveTerminalOrderInput,
  type TerminalOrderCancelVerdict,
  type TerminalOrderChargeView,
} from './card-terminal-orders.service';
import {
  isLatePaymentMarker,
  lancamentoDaOrder,
  orderViuDinheiro,
  TERMINAL_ACCOUNT_CHANGED,
  TERMINAL_LATE_PAYMENT,
  TERMINAL_METHOD_UNMAPPED_PREFIX,
  TERMINAL_PAYMENT_UNVERIFIED,
  TERMINAL_STALE_SYNC_MS,
  TERMINAL_TARGET_ALREADY_PAID,
  terminalMarkMayReplace,
} from './terminal-charge-machine';
import {
  lerProtocoloDoAlvo,
  type TerminalProtocolTarget,
} from './terminal-protocol-reader';
import type { TerminalSurface } from './terminal-device-resolution';

/**
 * O MINIMO que este servico precisa de um provedor para decidir dinheiro:
 * saber em que ambiente esta e responder, com autoridade, se a cobranca foi
 * paga. E de proposito menor que qualquer um dos dois clientes reais — o
 * caminho da liquidacao nao deve enxergar criar, estornar nem capturar.
 */
/**
 * O que o controller de webhook faz com o resultado. `RETRY` vira 5xx para que
 * o provedor reentregue; `OK` vira 200. Nao ha terceiro caso de proposito —
 * "aviso que nao era para mim" tambem e OK, porque reentregar nao ajudaria.
 */
export type WebhookSettlementOutcome = 'OK' | 'RETRY';

/**
 * O nome do provedor como um HUMANO o le no razao e no extrato.
 *
 * Existe porque a nota de liquidacao cravava "PagSeguro" em toda linha. Quem
 * concilia le esta nota ao lado do extrato do banco; um nome errado ali nao
 * quebra nada e custa uma tarde de alguem tentando entender por que a conta nao
 * fecha.
 *
 * Provedor desconhecido devolve a propria chave em vez de um rotulo generico:
 * "mercadopago" e feio e VERDADEIRO; "Provedor" seria bonito e inutil.
 */
/**
 * Os trilhos que sabem devolver dinheiro.
 *
 * Lista e nao `!== 'pagseguro'` porque a pergunta certa e "este provedor sabe
 * estornar?", e nao "este provedor e aquele um que eu conheco". A diferenca
 * apareceu no dia em que o trilho vivo virou outro e a negacao passou a recusar
 * exatamente as cobrancas que existiam.
 */
const ESTORNAVEIS: readonly string[] = [
  'pagseguro',
  MERCADOPAGO_PROVIDER,
  PAGBANK_PROVIDER,
];

/**
 * O TRILHO DECIDE O LANCAMENTO — e ele e coluna justamente para nao ser
 * adivinhado.
 *
 * Cada linha desta funcao responde a mesma pergunta por um caminho diferente:
 * ONDE ESTA O DINHEIRO, e contra o que alguem vai conferi-lo?
 *
 *  - `PIX_ONLINE`: caiu no gateway, liquido de MDR. Confere contra o extrato do
 *    gateway, e nao contra a gaveta nem contra o extrato Pix do dono — foi por
 *    compartilhar valor com `PIX_EXTERNAL` que o turno fechava conferindo
 *    dinheiro ausente do extrato do operador;
 *  - `CARD_ONLINE`: cobrado no link, sem maquininha nenhuma no meio. Nao ha
 *    comprovante de papel para conferir;
 *  - `CARD_TERMINAL_*`: cartao encostado na maquininha DA LOJA, mas cobrado
 *    pelo sistema. Ha NSU e ha papel, e mesmo assim nao entra na conferencia da
 *    gaveta: o dinheiro esta na conta Mercado Pago da filial, e a adquirente da
 *    casa nao tem essa venda no extrato dela.
 *
 * A SEPARACAO CREDITO/DEBITO NAO E COSMETICA. Debito liquida em D+1; credito em
 * D+30, ou por parcela. Somar os dois numa linha so misturaria dinheiro que ja
 * esta na conta com dinheiro que o gateway ainda deve — que e exatamente a
 * pergunta que a linha de relatorio existe para responder.
 *
 * `terminalKind` ausente numa cobranca de maquininha nao existe no caminho
 * normal (ele e gravado na fase 1, antes de qualquer rede). Se acontecer, a
 * escolha e CREDITO: e o trilho mais lento a liquidar, entao um erro nessa
 * direcao atrasa um reconhecimento em vez de antecipar dinheiro que ainda nao
 * chegou.
 */
function lancamentoDoTrilho(
  rail: PaymentChargeRail,
  terminalKind: string | null,
): { method: PaymentMethod; rotulo: string } {
  if (rail === PaymentChargeRail.TERMINAL) {
    return terminalKind === 'debit'
      ? {
          method: PaymentMethod.CARD_TERMINAL_DEBIT,
          rotulo: 'Debito na maquininha',
        }
      : {
          method: PaymentMethod.CARD_TERMINAL_CREDIT,
          rotulo: 'Credito na maquininha',
        };
  }
  if (rail === PaymentChargeRail.CARD) {
    return { method: PaymentMethod.CARD_ONLINE, rotulo: 'Cartao online' };
  }
  return { method: PaymentMethod.PIX_ONLINE, rotulo: 'Pix integrado' };
}

/**
 * A ESCRITA MUDA ALGUMA COISA NA LINHA? `undefined` e "nao toca", e data se
 * compara pelo instante. Um `update` de mesmo valor ainda move o
 * `@updatedAt`, e e isso que quem pergunta quer evitar.
 */
function escritaMudaALinha(
  linha: PaymentCharge,
  dados: Record<string, unknown>,
): boolean {
  const atual = linha as unknown as Record<string, unknown>;
  return Object.entries(dados).some(([campo, valor]) => {
    if (valor === undefined) return false;
    const gravado = atual[campo];
    if (valor instanceof Date) {
      return (
        !(gravado instanceof Date) || gravado.getTime() !== valor.getTime()
      );
    }
    return gravado !== valor;
  });
}

/**
 * O `code` de uma recusa do dominio (`ConflictException({ code })`) ou de um
 * erro que ja carrega `code`. Nulo quando nao ha codigo legivel.
 */
function codigoDoErro(error: unknown): string | null {
  if (error instanceof HttpException) {
    const resposta = error.getResponse();
    const code =
      resposta && typeof resposta === 'object'
        ? (resposta as { code?: unknown }).code
        : undefined;
    return typeof code === 'string' ? code : null;
  }
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

function nomeDoProvedor(provider: string): string {
  if (provider === 'pagseguro') return 'PagSeguro';
  if (provider === MERCADOPAGO_PROVIDER) return 'Mercado Pago';
  if (provider === PAGBANK_PROVIDER) return 'PagBank';
  return provider;
}

interface AuthoritativeChargeProvider {
  environment(): 'sandbox' | 'production';
  /**
   * O PROVEDOR SABE DIZER ALGO NOVO SOBRE DINHEIRO QUE JA ENTROU?
   *
   * Decide se uma cobranca ja liquidada (SETTLED, DISPUTED, pre-pagamento
   * PAID) e RECONSULTADA quando o webhook a aponta. O Mercado Pago sabe —
   * `in_mediation`, `charged_back`, `refunded` chegam pelo mesmo aviso de
   * pagamento —, entao reconsultar e o unico jeito de saber que o dinheiro
   * esta contestado ou saiu. O trilho legado (PagBank) nao mapeia disputa
   * nenhuma, e o contrato dele, medido contra Postgres em
   * `pix-online-webhook.integration.spec.ts`, promete ZERO consultas sobre
   * cobranca liquidada: cinco reentregas do mesmo aviso custam uma consulta,
   * e um 5xx do provedor sobre cobranca liquidada nao vira 503 para ele.
   *
   * Flag no ADAPTER e nao nome de provedor no caminho da liquidacao: o
   * settle pergunta "voce tem o que dizer?", e quem responde e quem sabe.
   */
  reportsDisputes: boolean;
  /**
   * A conta da filial NAO e a que recebeu esta cobranca da maquininha com tela
   * (o vinculo foi refeito depois do envio, S62). Nao ha consulta honesta
   * possivel: a liquidacao para em POST_BLOCKED `TERMINAL_ACCOUNT_CHANGED` e o
   * gerente confere antes de lancar.
   */
  contaTrocada?: true;
  consultCharge(providerChargeId: string): Promise<{
    /** So o trilho Orders rele o cartao na liquidacao (tipo real, autorizacao). */
    terminalCard?: MercadoPagoTerminalCard;
    paid: boolean;
    paidCents: number | null;
    feeCents: number | null;
    settlementDateIso: string | null;
    /*
     * OS CAMPOS DA DISPUTA (02/09/2026), todos OPCIONAIS: o trilho legado nao
     * os produz, e ausente le-se como "sem disputa conhecida" — que e o que
     * aquele trilho sempre afirmou. Ver `ProviderDisputeSignal`.
     */
    dispute?: ProviderDisputeSignal | null;
    providerStatus?: string;
    providerStatusDetail?: string | null;
    refundedCents?: number | null;
  }>;
}

type ConsultaAutoritativa = Awaited<
  ReturnType<AuthoritativeChargeProvider['consultCharge']>
>;

const CHARGE_EXPIRES_MIN = 30;

/**
 * QUANTO TEMPO A MAQUININHA FICA PEDINDO O CARTAO — cinco minutos, e nao trinta.
 *
 * O prazo do Pix e a validade de um QR que o cliente pode pagar do sofa. Aqui e
 * a paciencia de alguem em pe ao lado da mesa: uma intencao que sobrevive vinte
 * minutos ja foi esquecida em cima do balcao, e enquanto ela existe o garcom
 * NAO consegue cobrar de outro jeito (a cobranca viva bloqueia as outras
 * formas). Um prazo longo aqui nao protege ninguem — prende a mesa.
 */
const TERMINAL_EXPIRES_MIN = 5;

/**
 * O que o cliente le quando a recusa nao traz mensagem do classificador — ou
 * quando ele reenvia um pedido cujo cartao JA tinha sido recusado.
 *
 * Constante nossa, em portugues, sem nome de portador, sem digito de cartao,
 * sem jargao de antifraude e sem repetir texto do provedor. A regra e a mesma
 * de `CARD_DECLINE_MESSAGES` no cliente do PagBank: dizer o que fazer agora,
 * e nada sobre qual verificacao pegou quem.
 */
/**
 * O ENDERECO QUE VIAJA QUANDO O CLIENTE NAO INFORMOU O DELE.
 *
 * O provedor exige `payer.email` e nao aceita ausencia. As tres saidas
 * possiveis, e por que esta:
 *
 *  - inventar um endereco por pedido (`pedido-abc@...`) cria caixas que nao
 *    existem, e todo e-mail que o provedor mandar para elas volta — a
 *    reputacao do dominio paga a conta;
 *  - repassar o telefone travestido de e-mail e mentir para o antifraude com
 *    um dado que ele vai tratar como identidade;
 *  - uma constante nossa nao afirma NADA sobre o cliente. E o sinal mais pobre
 *    que o antifraude pode receber, e isso tem custo real em taxa de
 *    aprovacao. E um custo escolhido, e nao um acidente: e o preco de nao
 *    obrigar quem quer um lanche a entregar e-mail.
 *
 * O caminho para melhorar isso e a loja PEDIR o e-mail, opcionalmente, e
 * manda-lo em `payerEmail` — nao trocar esta constante por uma invencao.
 */
const PAGADOR_SEM_EMAIL = 'pagador@mawall.com.br';

// Curta e acentuada como as outras recusas (regra do dono de 03/10/2026, no
// maximo 2 linhas no bloco da loja; revisao de UX da R3, B1): a saida (Pix,
// outro cartao) sao os botoes do bloco, e a frase so diz o que aconteceu.
const CARD_DECLINED_FALLBACK_MESSAGE =
  'Nada foi cobrado: este cartão não passou.';

/**
 * OS ESTADOS QUE SEGURAM UMA COBRANCA NOVA — o vocabulario inteiro
 * (02/09/2026).
 *
 * As buscas de "cobranca ativa deste alvo" nasceram lendo PENDING/PAID, que
 * eram os unicos estados vivos que existiam. O cluster do chargeback
 * acrescentou DISPUTED: o cliente contestou, e o dinheiro CONTINUA retido no
 * provedor ate a disputa terminar — pode voltar inteiro para a casa. Emitir um
 * QR novo (ou acender a maquininha) sobre esse saldo e pedir que o cliente
 * pague duas vezes pela mesma coisa; se a casa ganhar a disputa, ela recebeu
 * duas.
 *
 * CHARGED_BACK NAO ENTRA, e a diferenca e de dinheiro e nao de vocabulario:
 * ali o desfecho ja veio, o valor saiu da conta do lojista e o razao ja
 * recebeu o estorno forcado. O saldo devido voltou a existir de verdade, e
 * cobrar de novo e o comportamento certo — trancar seria deixar a conta
 * impagavel pelo trilho online.
 */
const STATUS_DE_COBRANCA_VIVA = LIVE_PAYMENT_CHARGE_STATUSES;

/**
 * A cobranca em contestacao NAO e reaproveitavel: devolver o id dela faria a
 * fase 2 pendurar um QR novo (ou reapresentar o antigo) numa linha cujo
 * dinheiro esta sub judice. Quem decide o desfecho e o provedor, e ate la nao
 * ha cobranca nova para este alvo.
 */
const COBRANCA_EM_DISPUTA_MESSAGE =
  'O pagamento anterior deste valor está em contestação no provedor. ' +
  'Aguarde o desfecho da disputa antes de cobrar de novo.';

/**
 * Marcador de estorno feito no provedor mas ainda nao espelhado no dominio
 * (crash entre o cancel e o reversePayment). Formato:
 * `REFUND_UNSETTLED:{amountCents}:{providerRefundId}` — a retentativa le o
 * marcador e pula o provedor, indo direto para a compensacao local.
 */
const REFUND_UNSETTLED_PREFIX = 'REFUND_UNSETTLED:';

/**
 * Marcador de INTENCAO de estorno, persistido ANTES da chamada ao provedor.
 * Formato: `REFUND_ATTEMPT:{amountCents}`. Enquanto ele existir, o desfecho
 * no provedor e desconhecido e TODA retentativa e obrigada a repetir o MESMO
 * valor — sem ele, uma resposta cacheada pela chave de idempotencia (o cancel
 * da 1a tentativa) poderia virar comprovante de um valor DIFERENTE no razao.
 */
const REFUND_ATTEMPT_PREFIX = 'REFUND_ATTEMPT:';

/**
 * Marcador de DIVERGENCIA DE VALOR: o provedor confirmou PAID com centavos
 * diferentes dos cobrados. Formato: `PAGSEGURO_AMOUNT_MISMATCH:{pago}!={cobrado}`.
 * A cobranca fica PENDING (nunca PAID) e entra na fila de conciliacao manual.
 */
export const AMOUNT_MISMATCH_PREFIX = 'PAGSEGURO_AMOUNT_MISMATCH:';

export function isAmountMismatchMarker(settleError: string | null): boolean {
  return Boolean(settleError?.startsWith(AMOUNT_MISMATCH_PREFIX));
}

/**
 * Marcador de VALOR ILEGIVEL: o provedor confirmou o VERBO (PAID) mas nao
 * informou centavos que dessem para ler — nem `amount.summary.paid` nem
 * `amount.value`. Formato: `PAGSEGURO_AMOUNT_UNREADABLE:{cobrado}`.
 *
 * Ate 24/08 este caso liquidava usando `charge.amountCents`, ou seja: o razao
 * copiava o PEDIDO na unica situacao em que nao havia COMPROVANTE para copiar
 * — exatamente a invariante que o resto deste arquivo protege. Nao ha meio
 * termo honesto: sem valor legivel nao ha o que conferir, entao nao ha o que
 * levar ao razao. A cobranca fica PENDING e entra na fila de conciliacao,
 * igual a divergencia. Se uma reconsulta trouxer o valor, ela liquida sozinha.
 */
export const AMOUNT_UNREADABLE_PREFIX = 'PAGSEGURO_AMOUNT_UNREADABLE:';

/** Divergente OU ilegivel: nos dois casos o valor pago nao foi confirmado. */
export function isAmountUnverifiedMarker(settleError: string | null): boolean {
  return (
    isAmountMismatchMarker(settleError) ||
    Boolean(settleError?.startsWith(AMOUNT_UNREADABLE_PREFIX))
  );
}

/**
 * A RECUSA DE VALOR, NUM LUGAR SO — para o Pix E para o cartao.
 *
 * O provedor confirma o VERBO (pago) e o VALOR (`paidCents`). Ate 02/09/2026
 * so o trilho do Pix (`settleIfPaidWithinTenant`) conferia o valor antes de
 * gravar PAID; a captura direta do cartao (`chargeReservedCard`) lia apenas o
 * verbo `AUTHORIZED` e marcava PAID com `charge.amountCents` — um cartao
 * capturado em 10 centavos liberava para producao um pedido de 5.000, e
 * `result.paidCents` (que o adapter preenche da resposta real) nunca era lido.
 * Achado CACE-MONEY-03 da auditoria.
 *
 * A construcao mora aqui, fora dos dois metodos, para a assimetria nao voltar
 * no proximo trilho: quem for liquidar por um caminho novo tem UMA funcao para
 * chamar, e nao um bloco para copiar. `null` significa "valor confere".
 *
 * `== null` e nao `=== null`: cobre ausente (undefined) e nulo — quem constroi
 * o objeto nem sempre e o client tipado.
 */
export function recusaDeValor(
  cobradoCents: number,
  paidCents: number | null | undefined,
  trilho: 'pix' | 'card',
): { marker: string; event: string } | null {
  if (paidCents == null) {
    return {
      marker: `${AMOUNT_UNREADABLE_PREFIX}${cobradoCents}`,
      event: `${trilho}_charge_amount_unreadable`,
    };
  }
  if (paidCents !== cobradoCents) {
    return {
      marker: `${AMOUNT_MISMATCH_PREFIX}${paidCents}!=${cobradoCents}`,
      event: `${trilho}_charge_amount_mismatch`,
    };
  }
  return null;
}

/**
 * O MOTIVO DA RECUSA, GRAVADO INTEIRO — e nao so o balde.
 *
 * ATE HOJE ISTO GUARDAVA SO `CARD_DECLINED:<balde>`, e o balde e grosso de
 * proposito: `cc_rejected_high_risk` e `cc_rejected_blacklist` viram os dois
 * `ANTIFRAUD`, `cc_rejected_other_reason` e `cc_rejected_max_attempts` viram os
 * dois `GENERIC`. Para a FRASE do cliente isso esta certo — ele nao pode saber
 * qual verificacao pegou o cartao. Para quem opera a loja, e cegueira: o dono
 * teve de abrir o painel do provedor para descobrir o que ja tinha passado por
 * este processo e sido descartado aqui.
 *
 * O ADAPTER SEMPRE DEVOLVEU `providerStatusDetail`. O contrato tinha o campo, o
 * `mercadopago-card.client.ts` o preenchia, e esta linha nunca o leu. Mais uma
 * peca construida e nao ligada.
 *
 * O CODIGO CRU E CONFERIDO ANTES DE ENTRAR, e nao por rigor: e texto de fora
 * indo para uma coluna nossa que humano vai ler e ferramenta vai agrupar. O
 * provedor publica um conjunto fechado de `snake_case`; o que nao tiver essa
 * forma vira um marcador explicito em vez de atravessar. Cortar em 64 tambem e
 * proposital — `settleError` nao tem limite no banco, e "sem limite" e como um
 * campo de auditoria vira despejo.
 *
 * `3ds-recusado` SO APARECE quando o provedor recusou o campo do desafio e o
 * adapter refez a cobranca sem ele. E a informacao mais cara desta linha: sem
 * 3DS o antifraude nao tem para onde escalar, e a loja leva recusa por risco
 * sem nenhum escape — uma condicao que, ate agora, nao tinha nome em lugar
 * nenhum.
 */
export function marcadorDeRecusa(result: {
  declineReason?: CardDeclineReason | null;
  providerStatusDetail?: string | null;
  challengeRequested?: boolean;
}): string {
  const balde = result.declineReason ?? 'GENERIC';
  const cru = (result.providerStatusDetail ?? '').trim();
  const detalhe =
    cru.length === 0
      ? 'sem-detalhe'
      : /^[a-z0-9_]{1,64}$/u.test(cru)
        ? cru
        : 'formato-inesperado';
  const semDesafio = result.challengeRequested === false ? ':3ds-recusado' : '';
  return `CARD_DECLINED:${balde}:${detalhe}${semDesafio}`;
}

/**
 * A RECUSA NA CRIACAO DO PAGAMENTO — quando o provedor PROVA que nada nasceu
 * (P0 de 02/10/2026, medido no teste real do dono).
 *
 * O QUE ACONTECIA. Um cartao de R$ 0,10 voltou do Mercado Pago como HTTP 400
 * com a causa `4037` (transaction_amount invalido). O `catch` de
 * `chargeReservedCard` tratava QUALQUER erro da criacao como desfecho
 * desconhecido: a cobranca ficava PENDING sem `providerChargeId`, o ticket
 * ficava em "verificando pagamento" sem saida, e o cliente cancelou a mao. O
 * mesmo valia para toda recusa de validacao do provedor (CPF, token, dados do
 * cartao, parcelas): o cliente esperava um desfecho que ja tinha acontecido.
 *
 * POR QUE ESTA RESPOSTA E PROVA, e um timeout nao e. Um 400 de validacao do
 * `POST /v1/payments` e o provedor dizendo que RECUSOU ESTE CORPO antes de
 * criar o pagamento; a chave de idempotencia (`charge.id`) faz uma repeticao
 * da mesma chave devolver a mesma resposta. Timeout, 5xx, 429, corpo ilegivel
 * e erro sem tipo continuam `unknown` — ali a excecao aconteceu do NOSSO lado
 * da conversa e o pagamento pode ter nascido.
 *
 * A TABELA E FECHADA, e a ausencia e a regra. So entram causas documentadas
 * do `POST /v1/payments` que nomeiam um CAMPO DESTE PEDIDO (valor, documento,
 * e-mail, token, dados do cartao, parcelas). Ficam de fora, de proposito, e
 * seguem `unknown`:
 *   - `1`/`8` (parametro generico): nao dizem qual campo, entao nao provam;
 *   - `2004`/`2007` (o provedor nao alcancou o proprio gateway/servico de
 *     token): falha de infraestrutura DO LADO DE LA, nao recusa do pedido;
 *   - `3005` (estado do recurso), `4292` (cabecalho de idempotencia): falam
 *     de idempotencia/estado, que e exatamente onde um pagamento anterior
 *     poderia existir;
 *   - `2034` e `2131`: ja tem caminho tipado proprio (conta incompativel e
 *     meio de pagamento nao inferido), com marcador proprio;
 *   - causas de credencial/ambiente (`3`, `2198`, `3009`, `6033`): sao
 *     problema da conta da loja, nao do cliente, e pedem outra conversa;
 *   - token invalido, vencido ou ja usado (`2006`, `2062`, `3003`, `3006`,
 *     `3008`): numa fase 2 duplicada, "ja usado" pode ser o pagamento da
 *     outra chamada (ver a tabela; revisao de pagamento da R3, m1).
 * Uma resposta com QUALQUER causa fora da tabela (mista) continua `unknown`:
 * uma causa desconhecida ao lado de uma conhecida nao vira prova pela metade.
 *
 * Fonte das causas: referencia publica "Create payment" do Mercado Pago
 * (lista de erros 400), lida em 03/10/2026.
 */
export type CardCreationRefusalReason =
  | 'AMOUNT'
  | 'PAYER_DOCUMENT'
  | 'PAYER_EMAIL'
  | 'CARD_TOKEN'
  | 'CARD_DATA'
  | 'INSTALLMENTS'
  // Mais de uma familia de causa na mesma resposta: a frase generica, porque
  // nenhuma das especificas diria a verdade inteira.
  | 'GENERIC';

const CAUSA_DE_RECUSA_NA_CRIACAO: Readonly<
  Record<string, Exclude<CardCreationRefusalReason, 'GENERIC'>>
> = Object.freeze({
  // Valor. O 4037 e o do teste real (R$ 0,10 abaixo do minimo do cartao).
  '2072': 'AMOUNT',
  '4002': 'AMOUNT',
  '4003': 'AMOUNT',
  '4023': 'AMOUNT',
  '4024': 'AMOUNT',
  '4037': 'AMOUNT',
  // Documento (CPF) do pagador.
  '2067': 'PAYER_DOCUMENT',
  // E-mail do pagador.
  '4050': 'PAYER_EMAIL',
  '4051': 'PAYER_EMAIL',
  // Token do cartao AUSENTE (`4000`, campo nulo): determinístico, a mesma
  // resposta em qualquer envio deste corpo.
  //
  // FICAM DE FORA as causas de token "invalido, vencido ou JA USADO" (`2006`,
  // `2062`, `3003`, `3006`, `3008`) — revisao de pagamento da onda R3, m1.
  // Numa fase 2 DUPLICADA e simultanea da mesma cobranca (o Chrome reenviando
  // sozinho o POST num socket reaproveitado que caiu), a 1a chamada pode estar
  // no provedor, a caminho de aprovar, quando a 2a ouve "token ja usado"; a
  // busca pela referencia volta vazia porque o 1o pagamento ainda nao foi
  // indexado, a 2a grava FAILED e manda pagar de novo pelo Pix — e a 1a grava
  // PAID num ticket recusado. "Ja usado" nao prova que nada nasceu: prova que
  // ALGUEM usou. Elas seguem `unknown`, como antes da R3; o custo e pequeno,
  // porque o token nasce no mesmo toque e vencer de verdade e raro.
  '4000': 'CARD_TOKEN',
  // Dados do cartao: numero, validade, codigo de seguranca, bandeira.
  '3011': 'CARD_DATA',
  '3012': 'CARD_DATA',
  '3013': 'CARD_DATA',
  '3014': 'CARD_DATA',
  '3015': 'CARD_DATA',
  '3016': 'CARD_DATA',
  '3026': 'CARD_DATA',
  '3028': 'CARD_DATA',
  '3029': 'CARD_DATA',
  '3030': 'CARD_DATA',
  '3032': 'CARD_DATA',
  '7523': 'CARD_DATA',
  // Parcelas.
  '4004': 'INSTALLMENTS',
  '4005': 'INSTALLMENTS',
  '4033': 'INSTALLMENTS',
});

/**
 * O QUE O CLIENTE LE. Todas comecam por "Nada foi cobrado" porque e verdade
 * (a criacao foi recusada) e porque recusa sem essa frase manda o cliente
 * conferir a fatura. Nenhuma repete texto do provedor, que pode ecoar dado do
 * pagador.
 *
 * CURTAS DE PROPOSITO (regra do dono de 03/10/2026: "mensagem com no maximo 2
 * linhas"). A loja mostra a frase depois do titulo "Nao foi possivel pagar com
 * cartao." no bloco da recusa, e titulo + frase precisam caber em duas linhas
 * a 360 px — por isso cada frase tem no maximo 50 caracteres (o spec prende).
 * A SAIDA nao mora mais na frase: o mesmo bloco traz os botoes "Pagar com Pix"
 * (ou "Escolher outra forma de pagamento") e "Usar outro cartao". A frase so
 * diz o que aconteceu e, quando ha, o que corrigir.
 */
const MENSAGEM_DE_RECUSA_NA_CRIACAO: Readonly<
  Record<CardCreationRefusalReason, string>
> = Object.freeze({
  AMOUNT: 'Nada foi cobrado: valor não aceito no cartão.',
  PAYER_DOCUMENT: 'Nada foi cobrado: o CPF não foi aceito.',
  PAYER_EMAIL: 'Nada foi cobrado: o e-mail não foi aceito.',
  CARD_TOKEN: 'Nada foi cobrado: digite o cartão de novo.',
  CARD_DATA: 'Nada foi cobrado: confira os dados do cartão.',
  INSTALLMENTS: 'Nada foi cobrado: escolha outras parcelas.',
  GENERIC: 'Nada foi cobrado: este cartão não passou.',
});

export interface CardCreationRefusal {
  reason: CardCreationRefusalReason;
  causes: readonly string[];
  /** Vai para `settleError`: prefixo de recusa, familia e codigos crus. */
  marker: string;
  customerMessage: string;
}

/**
 * O MOTIVO DA RECUSA QUE A LOJA PODE LER (onda R4, 03/10/2026) — um enum
 * FECHADO no corpo do 402, ao lado da frase.
 *
 * POR QUE ELE EXISTE. A loja so tinha a frase em portugues para decidir a
 * saida, e frase nao e contrato: na recusa por VALOR (o teste real do dono,
 * R$ 0,10) "Usar outro cartao" nao resolve nada — outro cartao recebe a mesma
 * recusa —, e a tela nao tinha como saber disso sem casar texto (revisao de UX
 * da R3, m7). Com o motivo, ela ramifica pelo codigo, como ja faz com `code`.
 *
 * AS FAMILIAS DA TABELA DA CRIACAO, e mais uma: `ISSUER_DECLINED` e a recusa
 * do EMISSOR (status `rejected`). Ela nao se abre em limite, antifraude ou
 * dados de proposito — a mesma regra das frases do emissor: nao contar a
 * ninguem qual verificacao pegou o cartao. Quem precisa do detalhe e quem
 * opera, e ele continua no marcador de `settleError`.
 *
 * Aditivo: a loja antiga le `code` e `message` e ignora o campo.
 */
export type CardRefusalReason = CardCreationRefusalReason | 'ISSUER_DECLINED';

export const CARD_REFUSAL_REASONS: readonly CardRefusalReason[] = Object.freeze(
  [
    'AMOUNT',
    'PAYER_DOCUMENT',
    'PAYER_EMAIL',
    'CARD_TOKEN',
    'CARD_DATA',
    'INSTALLMENTS',
    'GENERIC',
    'ISSUER_DECLINED',
  ],
);

const PREFIXO_DA_RECUSA_DO_CARTAO = 'CARD_DECLINED:';
const PREFIXO_DA_RECUSA_NA_CRIACAO = 'CARD_DECLINED:CREATION_';

/**
 * O motivo, lido de volta do marcador que esta classe gravou em `settleError`
 * — o marcador e o leitor dele moram no mesmo arquivo para nao divergirem.
 *
 * `null` = esta linha nao e recusa de cartao (sem marcador, ou com o marcador
 * da conta incompativel, do meio nao inferido, de valor divergente...). Os
 * dois escritores de `CARD_DECLINED:` sao `marcadorDeRecusa` (o emissor:
 * `CARD_DECLINED:<balde>:...`) e `recusaComprovadaNaCriacao`
 * (`CARD_DECLINED:CREATION_<familia>:...`). Uma familia de criacao que esta
 * versao nao conhece cai em `GENERIC`, que e verdade para qualquer uma.
 */
export function cardRefusalReasonOf(
  settleError: string | null | undefined,
): CardRefusalReason | null {
  if (typeof settleError !== 'string') return null;
  if (settleError.startsWith(PREFIXO_DA_RECUSA_NA_CRIACAO)) {
    const familia = settleError
      .slice(PREFIXO_DA_RECUSA_NA_CRIACAO.length)
      .split(':')[0];
    return Object.prototype.hasOwnProperty.call(
      MENSAGEM_DE_RECUSA_NA_CRIACAO,
      familia,
    )
      ? (familia as CardCreationRefusalReason)
      : 'GENERIC';
  }
  return settleError.startsWith(PREFIXO_DA_RECUSA_DO_CARTAO)
    ? 'ISSUER_DECLINED'
    : null;
}

/**
 * A excecao da criacao e uma recusa COMPROVADA? `null` = nao sabemos, e o
 * chamador segue no `unknown` de sempre.
 *
 * Quatro condicoes, todas obrigatorias:
 *   1. e o erro tipado do adaptador (`IntegrationAdapterError`), e nao um dos
 *      dois que ja tem caminho proprio;
 *   2. o codigo e o da CRIACAO (`MERCADOPAGO_CARD_CHARGE_FAILED`, lancado so
 *      pela resposta nao-2xx do `POST /v1/payments`). Corpo ilegivel e
 *      identidade nao conferida tem codigos proprios e ficam de fora;
 *   3. `retryable === false` E `httpStatus === 400`: o adaptador marca 5xx e
 *      429 como retentaveis, e 401/403 viram outra excecao antes de chegar
 *      aqui. Mas 404, 408 (timeout, por definicao) e 409 (conflito de
 *      idempotencia, justamente onde um pagamento anterior pode existir)
 *      tambem chegam nao retentaveis — e nenhum deles prova que nada nasceu.
 *      So o 400 de validacao prova (revisao de pagamento da R3, m2), a mesma
 *      doutrina estrita do caminho do 2034 (`isMercadoPagoAccountMismatch`);
 *   4. ha causas, e TODAS estao na tabela fechada.
 */
export function recusaComprovadaNaCriacao(
  error: unknown,
): CardCreationRefusal | null {
  if (!(error instanceof IntegrationAdapterError)) return null;
  if (
    error instanceof PaymentAccountMismatchError ||
    error instanceof PaymentMethodUnresolvedError
  )
    return null;
  /*
   * PAGBANK: o 400 de validacao do `POST /orders` recusa o corpo antes de
   * criar pedido (cartao cifrado invalido, titular, documento). E prova de
   * que nada foi cobrado, e o cliente le na hora em vez de esperar o prazo.
   */
  if (
    error.code === 'PAGSEGURO_CARD_CHARGE_FAILED' &&
    error.retryable === false &&
    error.httpStatus === 400
  ) {
    return {
      reason: 'CARD_DATA',
      causes: ['pagbank_400'],
      marker: 'CARD_DECLINED:CREATION_CARD_DATA:pagbank_400',
      customerMessage: MENSAGEM_DE_RECUSA_NA_CRIACAO.CARD_DATA,
    };
  }
  if (error.code !== 'MERCADOPAGO_CARD_CHARGE_FAILED') return null;
  if (error.retryable !== false) return null;
  if (error.httpStatus !== 400) return null;
  const causes = error.providerCauses ?? [];
  if (causes.length === 0) return null;
  const familias = new Set<Exclude<CardCreationRefusalReason, 'GENERIC'>>();
  for (const causa of causes) {
    const familia = Object.prototype.hasOwnProperty.call(
      CAUSA_DE_RECUSA_NA_CRIACAO,
      causa,
    )
      ? CAUSA_DE_RECUSA_NA_CRIACAO[causa]
      : undefined;
    if (!familia) return null;
    familias.add(familia);
  }
  const reason: CardCreationRefusalReason =
    familias.size === 1 ? [...familias][0] : 'GENERIC';
  return {
    reason,
    causes,
    // So digitos chegam aqui (a tabela so tem codigos numericos), e no maximo
    // oito: com mais, `mercadoPagoErrorCauses` acrescenta `truncated`, que nao
    // esta na tabela, e a resposta inteira fica `unknown` antes desta linha. O
    // marcador nao carrega texto de fora nem cresce sem limite.
    marker: `CARD_DECLINED:CREATION_${reason}:mp_cause_${causes.join('_')}`,
    customerMessage: MENSAGEM_DE_RECUSA_NA_CRIACAO[reason],
  };
}

function isRefundMarker(settleError: string | null): boolean {
  return Boolean(
    settleError?.startsWith(REFUND_UNSETTLED_PREFIX) ||
    settleError?.startsWith(REFUND_ATTEMPT_PREFIX),
  );
}

/**
 * O TIPO DO ALERTA de cobranca presa. Um so para as tres classes, e nao tres.
 *
 * A classe vai em `metadata.attention`, e nao no `type`, por causa de como o
 * alerta e reconhecido: `createOrUpdate` casa um alerta ativo pelo trio (tipo,
 * entidade, id da entidade). Com o tipo variando por classe, a MESMA cobranca
 * que muda de classe entre dois ciclos da varredura (o valor deixa de ser
 * ilegivel e o dominio passa a recusar, por exemplo) abriria um SEGUNDO alerta
 * sobre o mesmo dinheiro, e o primeiro ficaria aberto para sempre apontando um
 * estado que ja nao existe. Dois alarmes para um problema so ensinam a ignorar
 * os dois.
 *
 * Nao esta em `ALERT_MODULE_BY_TYPE` de proposito: `moduleOfType` cai em
 * 'SYSTEM' por default, que e o certo aqui e pelo mesmo motivo dos alertas de
 * canal — dinheiro preso no gateway nao e assunto de um cargo so, e 'SYSTEM'
 * fica visivel a todo usuario autenticado. Criar um modulo novo tambem nao seria
 * opcao: `AlertModule` e um Record EXAUSTIVO duplicado no front (`MODULE_IMPACT`).
 */
export { PAYMENT_CHARGE_STUCK } from '../operational-alerts/alert.constants';

/**
 * As TRES classes que nascem deste servico. A quarta (`REFUND_DEAD_LETTER`) tem
 * dono proprio em `RefundIntentService` e alerta proprio, e por isso nao aparece
 * aqui: duplicar o aviso dela faria a mesma devolucao morta tocar duas
 * campainhas diferentes.
 */
type ClasseDePreso =
  'SETTLE_BLOCKED' | 'AMOUNT_UNVERIFIED' | 'REFUND_IN_FLIGHT';

/**
 * A CLASSE, lida do marcador — a mesma leitura que `attentionOf` faz na rota de
 * listagem (`payment-attention.query.ts:143-159`), e sobre as MESMAS constantes.
 *
 * Deliberadamente NAO importada de la, e a razao e estrutural: aquele modulo
 * importa `AMOUNT_MISMATCH_PREFIX` DESTE arquivo. Importar de volta fecharia um
 * ciclo de modulos no caminho do dinheiro — o tipo de coisa que funciona nos
 * testes e falha no arranque, com um `undefined` em vez de um erro.
 *
 * O que impede as duas leituras de divergirem nao e a boa vontade: e
 * `dinheiro-preso-avisa.spec.ts`, que roda as duas sobre as mesmas entradas e
 * exige o mesmo veredito. As constantes ja moram aqui, entao nao ha valor
 * duplicado — so a travessia, e ela e medida.
 */
export function classeDoDinheiroPreso(
  settleError: string | null,
): ClasseDePreso {
  const marcador = settleError ?? '';
  if (
    marcador.startsWith(REFUND_ATTEMPT_PREFIX) ||
    marcador.startsWith(REFUND_UNSETTLED_PREFIX)
  ) {
    return 'REFUND_IN_FLIGHT';
  }
  if (
    marcador.startsWith(AMOUNT_MISMATCH_PREFIX) ||
    marcador.startsWith(AMOUNT_UNREADABLE_PREFIX)
  ) {
    return 'AMOUNT_UNVERIFIED';
  }
  return 'SETTLE_BLOCKED';
}

/**
 * Um titulo por classe, porque sao tres perguntas diferentes para um humano — e
 * um titulo generico ("cobranca com problema") faria o operador abrir as tres
 * para descobrir qual delas o cliente esta cobrando ao telefone.
 *
 * Sem acento: o gate de i18n conta acentos em `.ts`, e estas strings viajam
 * para a coluna do alerta.
 */
const TITULO_DE_PRESO: Record<ClasseDePreso, string> = {
  SETTLE_BLOCKED: 'Cobranca paga que nao entrou no caixa',
  AMOUNT_UNVERIFIED: 'Cobranca paga com valor divergente',
  REFUND_IN_FLIGHT: 'Estorno interrompido no meio',
};

const MENSAGEM_DE_PRESO: Record<ClasseDePreso, string> = {
  SETTLE_BLOCKED:
    'O provedor confirmou o pagamento e o registro no caixa foi recusado. O dinheiro esta na conta e nao esta no razao: confira a cobranca antes de qualquer nova tentativa.',
  AMOUNT_UNVERIFIED:
    'O provedor confirmou o pagamento com valor diferente do cobrado (ou sem valor legivel). A cobranca NAO foi liquidada de proposito: confira o extrato do provedor.',
  REFUND_IN_FLIGHT:
    'A devolucao comecou e nao teve desfecho confirmado. Confira o comprovante no provedor antes de tentar estornar de novo, para nao devolver duas vezes.',
};

/**
 * OS DOIS CASOS DA MAQUININHA COM TELA que a classe `SETTLE_BLOCKED` nao
 * descreve com verdade ("o provedor confirmou o pagamento" nao e o que se
 * sabe). A classe fica (e ela que liga o alerta a linha da fila de atencao);
 * so o texto e proprio. Sem acento, pela mesma razao dos titulos acima.
 */
const TEXTO_DA_CONTA_TROCADA_SEM_DINHEIRO = {
  title: 'Cobranca na maquininha presa na conta antiga',
  message:
    'O vinculo do Mercado Pago mudou com a cobranca acesa na maquininha, e o MaWall nao enxerga mais essa order. A mesa e a maquininha ficam presas ate o vinculo voltar: confira na conta antiga se o cliente pagou.',
} as const;

const TEXTO_DO_PAGAMENTO_NAO_CONFERIDO = {
  title: 'Pagamento da maquininha que nao confere',
  message:
    'A maquininha aprovou, mas o pagamento no Mercado Pago nao confere com esta cobranca (referencia, conta, valor ou credito). Nada foi lancado e a mesa fica presa: confira o extrato do Mercado Pago.',
} as const;

/**
 * O ESTORNO FORCADO QUE O RAZAO RECUSOU — o marcador, e o que ele carrega.
 *
 * Formato: `CHARGEBACK_UNSETTLED:<centavos>:<CHARGEBACK|REFUNDED>:<erro>`.
 * O valor e a forma viajam DENTRO do marcador de proposito: a retentativa
 * (reentrega do webhook, ou o "Reconsultar" da tela) precisa lancar o MESMO
 * valor pela MESMA chave para ser um replay e nao um segundo estorno, e no
 * momento da retentativa nao ha retrato do provedor em maos.
 *
 * Exportado porque a listagem de dinheiro preso e a tela precisam reconhecer
 * a linha — e porque um prefixo copiado a mao envelhece em silencio.
 */
export const CHARGEBACK_UNSETTLED_PREFIX = 'CHARGEBACK_UNSETTLED:';

const MARCADOR_DE_ESTORNO_FORCADO =
  /^CHARGEBACK_UNSETTLED:([0-9]{1,12}):(CHARGEBACK|REFUNDED):/;

function marcadorDeEstornoForcado(
  amountCents: number,
  disputa: 'CHARGEBACK' | 'REFUNDED',
  erro: string,
): string {
  return `${CHARGEBACK_UNSETTLED_PREFIX}${amountCents}:${disputa}:${erro}`.slice(
    0,
    500,
  );
}

function lerMarcadorDeEstornoForcado(
  settleError: string | null,
): { amountCents: number; disputa: 'CHARGEBACK' | 'REFUNDED' } | null {
  const achado = MARCADOR_DE_ESTORNO_FORCADO.exec(settleError ?? '');
  if (!achado) return null;
  return {
    amountCents: Number(achado[1]),
    disputa: achado[2] === 'REFUNDED' ? 'REFUNDED' : 'CHARGEBACK',
  };
}

/**
 * CHARGED_BACK cujo lancamento no razao ainda nao aconteceu. Tolera linha
 * ausente de proposito: quem chama le o retorno de um caminho de liquidacao
 * que, em alguns dubles e em alguns ramos antigos, devolve `undefined` — e
 * "nao ha linha" nunca e "ha estorno pendente".
 */
function estornoForcadoPendente(
  charge: { status: string; settleError: string | null } | null | undefined,
): boolean {
  return (
    charge?.status === 'CHARGED_BACK' &&
    (charge.settleError ?? '').startsWith(CHARGEBACK_UNSETTLED_PREFIX)
  );
}

/**
 * O RAZAO NAO TEM O PAGAMENTO DESTA COBRANCA — e nunca vai ter.
 *
 * `pagamentoDaCobrancaNoRazao` le o journal da liquidacao
 * (`payment-charge:{id}` -> `ExternalPaymentRecord`). Uma cobranca que nunca
 * entrou no razao (PAID com `SETTLE_BLOCKED`, por exemplo) nao tem o que
 * reverter, e nenhuma reentrega do provedor muda isso: o status ja e
 * CHARGED_BACK, entao a liquidacao que criaria o registro nao roda mais.
 *
 * Erro TIPADO com `code` porque o marcador guarda `errorCode ?? errorType`
 * (ver `marcadorDeEstornoForcado`), e e pelo marcador que quem responde ao
 * webhook decide entre RETRY (a reentrega pode ajudar: caixa fechado, banco
 * fora) e OK (permanente: o marcador fica visivel em "Dinheiro preso" e a
 * reentrega so geraria 503 em loop ate o provedor desistir). Os codigos tem
 * ate 32 caracteres de proposito: `safeErrorDescriptor` descarta `code` mais
 * longo, e o marcador cairia no nome da classe.
 */
class EstornoForcadoSemPagamentoNoRazaoError extends Error {
  readonly name = 'EstornoForcadoSemPagamentoNoRazaoError';
  constructor(
    readonly code: 'CHARGEBACK_JOURNAL_MISSING' | 'CHARGEBACK_PAYMENT_MISSING',
  ) {
    super(code);
  }
}

/**
 * O que o journal do lancamento (`payment-charge:{id}`) responde a uma nova
 * tentativa depois de uma recusa: a chave ficou sem resposta concluida, e ele
 * nao reexecuta. Nao e uma falha nova, e o eco da anterior.
 */
const ECOS_DO_JOURNAL_DE_LANCAMENTO: ReadonlySet<string> = new Set([
  'IDEMPOTENCY_COMMAND_PENDING',
  'IDEMPOTENCY_OUTCOME_UNKNOWN',
]);

const ERROS_PERMANENTES_DO_ESTORNO_FORCADO: ReadonlySet<string> = new Set([
  'CHARGEBACK_JOURNAL_MISSING',
  'CHARGEBACK_PAYMENT_MISSING',
]);

/**
 * O webhook so pede reentrega quando ela pode concluir o lancamento. Com
 * marcador de erro permanente a resposta e OK: o fato (CHARGED_BACK) ja esta
 * gravado e visivel, e o provedor reentregando por horas nao cria um
 * pagamento no razao que nunca existiu.
 */
function reentregaAjudaOEstornoForcado(
  charge: { status: string; settleError: string | null } | null | undefined,
): boolean {
  if (!estornoForcadoPendente(charge)) return false;
  const erro = (charge?.settleError ?? '')
    .slice(CHARGEBACK_UNSETTLED_PREFIX.length)
    .split(':')[2];
  return !ERROS_PERMANENTES_DO_ESTORNO_FORCADO.has(erro ?? '');
}

/**
 * O "ERRO" DO MARCADOR ANTES DE QUALQUER TENTATIVA. O CAS de `convergirDisputa`
 * grava o marcador JUNTO com CHARGED_BACK, antes de chamar o razao; se o
 * processo cair ali, e este token que a retentativa encontra. Nao e permanente
 * de proposito: a reentrega do webhook (ou a varredura) conclui o lancamento.
 */
const ESTORNO_FORCADO_AINDA_NAO_LANCADO = 'PENDING';

/**
 * O que dizer ao dono sobre o razao, lido da PROPRIA LINHA depois do
 * lancamento — e nao de uma variavel local que uma queda no meio apagaria.
 */
function desfechoDoEstornoForcado(charge: PaymentCharge): DesfechoNoRazao {
  if (!estornoForcadoPendente(charge)) return 'LANCADO';
  return reentregaAjudaOEstornoForcado(charge) ? 'RECUSADO' : 'SEM_LANCAMENTO';
}

/**
 * QUANTO O RAZAO REVERTE quando a disputa se consuma.
 *
 * O que o provedor afirma ter tirado (`transaction_amount_refunded`), quando
 * e um inteiro positivo dentro do valor cobrado. Fora disso — nulo, ilegivel,
 * maior que a cobranca — o valor INTEIRO: e a leitura conservadora para a
 * casa (o razao assume que todo o dinheiro saiu) e a que o extrato do
 * provedor corrige na conciliacao, nunca o contrario.
 */
function valorDoEstornoForcado(
  amountCents: number,
  refundedCents: number | null | undefined,
): number {
  return Number.isInteger(refundedCents) &&
    (refundedCents as number) > 0 &&
    (refundedCents as number) <= amountCents
    ? (refundedCents as number)
    : amountCents;
}

/**
 * O status do provedor como um humano o le no painel e no runbook:
 * `charged_back/reimbursed`. O cliente do Pix ja compoe `status/detalhe`; o
 * do cartao manda os dois separados. Nunca vai para o cliente final.
 */
function descreverStatusDoProvedor(consulted: ConsultaAutoritativa): string {
  const status = consulted.providerStatus ?? '';
  const detalhe = consulted.providerStatusDetail ?? null;
  const texto =
    detalhe && !status.includes('/') ? `${status}/${detalhe}` : status;
  return texto.slice(0, 200);
}

/**
 * O QUE O DONO LE quando uma disputa acontece — texto com acento, porque e
 * para gente e nao para log. Um titulo por forma, porque sao tres perguntas
 * diferentes: "responda no prazo", "o dinheiro saiu" e "alguem devolveu por
 * fora".
 */
const TITULO_DA_DISPUTA: Record<ProviderDisputeSignal, string> = {
  MEDIATION: 'Pagamento contestado pelo cliente: disputa aberta',
  CHARGEBACK: 'Chargeback consumado: o dinheiro saiu da conta',
  REFUNDED: 'Estorno feito no Mercado Pago sem passar pelo sistema',
};

const MENSAGEM_DA_DISPUTA: Record<ProviderDisputeSignal, string> = {
  MEDIATION:
    'O cliente abriu uma contestação no Mercado Pago sobre esta cobrança e o valor pode ficar retido até o desfecho. Responda no painel do Mercado Pago dentro do prazo, com os comprovantes do pedido (nome, telefone, endereço, horário e entrega). Nada foi alterado no razão. Runbook: docs/runbooks/chargeback.md.',
  CHARGEBACK:
    'O Mercado Pago confirmou o chargeback desta cobrança e o valor foi debitado da conta da filial. Confira no painel do Mercado Pago se ainda cabe recurso e o prazo. Runbook: docs/runbooks/chargeback.md.',
  REFUNDED:
    'O Mercado Pago informa que esta cobrança foi devolvida ao cliente e não há estorno registrado aqui. Confira no painel do Mercado Pago quem fez a devolução. Runbook: docs/runbooks/chargeback.md.',
};

/** O que aconteceu com o razao, dito por extenso ao lado da mensagem. */
type DesfechoNoRazao =
  'LANCADO' | 'RECUSADO' | 'SEM_LANCAMENTO' | 'SEM_CONTA' | 'COM_SAGA';

const NOTA_DO_RAZAO: Record<DesfechoNoRazao, string> = {
  LANCADO:
    'O razão recebeu o lançamento de estorno forçado e a conta voltou a ficar em aberto pelo valor debitado.',
  RECUSADO:
    'O lançamento de estorno no razão foi RECUSADO (o motivo está na cobrança): use “Reconsultar” na cobrança ou registre o estorno manualmente na conta.',
  SEM_LANCAMENTO:
    'O pagamento desta cobrança não foi localizado no razão (o registro no caixa havia sido recusado na liquidação): não há lançamento automático a reverter e nenhuma reentrega muda isso. Confira a conta manualmente antes de registrar qualquer estorno.',
  SEM_CONTA:
    'O pedido ainda não tinha conta: não há o que estornar no razão, e o pedido não deve ser aceito.',
  COM_SAGA:
    'Há uma devolução nossa em andamento para esta cobrança; quem atualiza o razão é ela.',
};

/**
 * O motivo gravado em `PaymentReversal.reason`: e o que o operador le no
 * historico da conta meses depois, ao lado do extrato do provedor.
 */
const MOTIVO_DO_ESTORNO_FORCADO: Record<'CHARGEBACK' | 'REFUNDED', string> = {
  CHARGEBACK: 'Chargeback confirmado pelo provedor (estorno forçado)',
  REFUNDED: 'Devolução feita no painel do provedor, fora do sistema',
};

/**
 * O TICKET QUE FOI DECIDIDO SEM COMIDA enquanto o pre-pagamento estava em
 * disputa. Quando a casa ganha, o dinheiro volta a ser da loja no provedor —
 * mas nao ha pedido para ele: a devolucao ao cliente nasce na mesma transacao
 * que restaura PAID (`encerrarDisputaAFavorDaCasa`).
 */
const TICKET_DECIDIDO_SEM_COMIDA: ReadonlySet<PublicOrderTicketStatus> =
  new Set([
    PublicOrderTicketStatus.REJECTED,
    PublicOrderTicketStatus.EXPIRED,
    PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
  ]);
const DISPUTA_ENCERRADA_PELO_SISTEMA = 'payment-charge-dispute';
const MOTIVO_DA_DEVOLUCAO_APOS_DISPUTA =
  'Disputa encerrada a favor da casa sobre pedido do link ja recusado, expirado ou cancelado: devolucao ao cliente';
/**
 * Os dois `settleError` de "dinheiro sem lugar" depois de uma disputa ganha:
 * o ticket ja tinha virado comida sem este pagamento (aceite anterior a trava
 * do inbox), ou o ticket foi decidido e nao ha journal de estorno neste
 * processo para abrir a devolucao. Sem prefixo proprio de proposito: caem na
 * classe SETTLE_BLOCKED, que e a leitura certa (pago no provedor, ausente no
 * razao), e `failureType` no alerta diz qual dos dois.
 */
const PRESO_TICKET_ACEITO = 'DISPUTE_WON_TICKET_ACCEPTED';
const PRESO_SEM_DEVOLUCAO = 'DISPUTE_WON_REFUND_JOURNAL_UNAVAILABLE';

export interface StuckChargeReconciliationSummary {
  scanned: number;
  settled: number;
  stillPending: number;
  expired: number;
  /**
   * Dinheiro em transito exigindo humano: PAID com settleError (dominio
   * recusou o registro) ou SETTLED com estorno interrompido no meio
   * (REFUND_ATTEMPT/REFUND_UNSETTLED aguardando retentativa).
   */
  requiresManual: number;
  /**
   * Pre-pagamento do link RECEBIDO e parado em PAID sobre o ticket, esperando
   * alguem aceitar ou recusar. NAO e pendencia e NAO e erro — e a unica classe
   * de dinheiro que este sistema guarda de proposito, e por isso tem contador
   * proprio.
   *
   * Antes deste contador ele caia em `stillPending`, ou seja: dinheiro que ja
   * entrou na conta do provedor era reportado, uma vez por minuto e para
   * sempre, como "o cliente ainda nao pagou". Quem lesse o resumo da varredura
   * concluiria que nao havia nada a conciliar exatamente no caso em que havia.
   */
  prepaidAwaitingReview: number;
  failed: number;
  /**
   * A maquininha com tela (Orders) na varredura (secao 6.7): quantas linhas
   * passaram pela convergencia unica, e quantas fecharam como envio nao
   * confirmado (a vigia de 30 min procura o dinheiro delas). Opcionais para
   * nenhum consumidor do resumo precisar mudar.
   */
  terminalConverged?: number;
  terminalUnconfirmed?: number;
}

/**
 * O QUE A TELA DO GARCOM LE — e o que ela NAO recebe.
 *
 * Nao ha `terminalIntentId` aqui, nem `providerChargeId`, nem `accountRef`. Sao
 * identificadores do provedor, uteis para conciliacao e suporte, e inuteis para
 * quem esta em pe ao lado da mesa. Um DTO e um contrato: campo que entra nele
 * acaba serializado em log de tela, em telemetria e em captura de erro.
 */
export type TerminalChargeView = {
  chargeId: string;
  state: PointIntentState;
  amountCents: number;
  kind: PointPaymentKind;
  installments: number;
  /** Ja virou lancamento na comanda. Ver a nota em `retratoDaMaquininha`. */
  settled: boolean;
  deviceLabel: string;
  card: {
    brand: string | null;
    last4: string | null;
    authorizationCode: string | null;
  } | null;
};

/**
 * O QUE OS CAMINHOS DE LIQUIDACAO DEVOLVEM — e por que `status` alarga.
 *
 * Varios deles terminam em `{ ...charge, status: 'EXPIRED' }`: a linha
 * atualizada, montada em memoria para evitar uma releitura que nao mudaria
 * nada. O TypeScript le aquele literal como `string`, e nao como o enum.
 *
 * Este alias existe porque a convergencia da maquininha e a liquidacao se
 * chamam MUTUAMENTE (uma intencao abandonada que terminou vira liquidacao; uma
 * corrida de cancelamento perdida volta para a convergencia), e recursao mutua
 * sem anotacao explicita nao infere. Nomear e melhor que quebrar o ciclo com um
 * `as`: um `as` num caminho de dinheiro e onde ninguem quer descobrir, depois,
 * que o objeto nao era o que o tipo dizia.
 */
type CobrancaResolvida = Omit<PaymentCharge, 'status'> & { status: string };

type PaymentChargeLocator = Pick<PaymentCharge, 'id' | 'tenantId' | 'branchId'>;

/**
 * Onde a varredura parou entre as paradas com marca, e em que ciclo da cota
 * ela esta (ver `reconcileStuckCharges`). `depois` e a ultima consultada, na
 * ordem da passada (`updatedAt`, `id`).
 */
type RodizioDasParadas = {
  ciclo: number;
  depois?: { updatedAt: Date; id: string };
};

/**
 * A COTA DAS PARADAS COM MARCA: um quinto das vagas, distribuido pelos ciclos.
 * Com 25 vagas sao 5 por rodada; com 1 vaga, uma rodada em cada cinco. A
 * soma de cinco ciclos seguidos e exatamente `limit`, entao a cota nunca
 * passa de um quinto e nunca fica em zero para sempre.
 */
function cotaDasParadas(limit: number, ciclo: number): number {
  return (
    Math.floor(((ciclo + 1) * limit) / 5) - Math.floor((ciclo * limit) / 5)
  );
}

/** Ator-sistema do settle: quem "clica" é a confirmação do provedor. */
function settlementActor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'pagseguro-settlement',
    tenantId,
    branchId,
    email: 'payments@system',
    authVersion: 1,
  };
}

/**
 * M3 — cobrança Pix integrada (PagSeguro) com liquidação exactly-once.
 *
 * O jornal PaymentCharge nasce PENDING com o QR; o dinheiro só entra na conta
 * quando `settleIfPaid` CONSULTA o provedor (webhook nunca é confiado) e o
 * registro passa pelas regras financeiras REAIS do bills.registerPayment —
 * com a chave de idempotência derivada da cobrança, reprocessar webhook ou
 * poll repetido nunca duplica pagamento. Se o domínio recusar (ex.: caixa
 * fechado), a cobrança fica PAID com `settleError` visível para conciliação
 * manual — dinheiro recebido jamais some silenciosamente.
 */
@Injectable()
export class PaymentChargesService {
  private readonly logger = new Logger(PaymentChargesService.name);
  /**
   * O RODIZIO DAS PARADAS COM MARCA da varredura, por escopo e so em memoria
   * (`reconcileStuckCharges`): o ciclo decide a cota reservada a elas, e o
   * cursor diz de onde a proxima rodada continua. Nada disto vai para a linha,
   * de proposito: o `updatedAt` dela e o "Parada desde" da fila de dinheiro
   * preso. Uma replica nova recomeca do inicio, o que so muda a ordem.
   */
  private readonly rodizioDasParadas = new Map<string, RodizioDasParadas>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly pagseguro: PagSeguroClient,
    private readonly bills: BillsService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    @Optional()
    private readonly refunds?: RefundIntentService,
    /*
     * O registry do Pix por filial. OPCIONAL porque dezenas de specs constroem
     * este servico a mao com quatro argumentos, e torna-lo obrigatorio faria a
     * suite inteira quebrar por uma dependencia que a maioria dos casos nao
     * exerce.
     *
     * AUSENTE NAO E "cai para o PagBank" — e importante nao ler assim. Sem
     * registry, `resolvePixIssuer` RECUSA emitir (`PIX_ONLINE_NOT_CONFIGURED`),
     * porque emitir com credencial global e exatamente o defeito que este
     * registry existe para tornar impossivel. O que continua funcionando sem
     * ele e so a CONSULTA de cobranca antiga, que a coluna `provider` da linha
     * enderece ao PagBank — dinheiro que ja saiu por la e precisa de alguem
     * para perguntar.
     *
     * A distincao custou duas suites de integracao vermelhas por semanas: elas
     * construiam o servico com cinco argumentos e batiam na recusa. Ver
     * `testing/pix-registry-double.ts`, que existe para isso.
     */
    @Optional()
    @Inject(PIX_ONLINE_PROVIDER_REGISTRY)
    private readonly pixProviders?: PixOnlineProviderRegistry,
    /*
     * O registry do CARTAO por filial. Separado do de Pix pelo mesmo motivo que
     * as portas sao separadas: uma filial pode ter Pix de pe e cartao nao (basta
     * ter vinculado antes de a chave publica passar a ser gravada), e um
     * registry so obrigaria os dois a estarem prontos juntos.
     *
     * OPCIONAL pela mesma razao pratica do de Pix: dezenas de specs constroem
     * este servico a mao, e uma dependencia obrigatoria quebraria a suite
     * inteira por um caminho que a maioria dos casos nao exerce. Ausente, o
     * cartao simplesmente nao existe — que e o estado seguro.
     */
    @Optional()
    @Inject(CARD_ONLINE_PROVIDER_REGISTRY)
    private readonly cardProviders?: CardOnlineProviderRegistry,
    /*
     * O registry da MAQUININHA. Terceiro e ultimo, e opcional pelo mesmo motivo
     * pratico dos outros dois: dezenas de specs constroem este servico a mao, e
     * uma dependencia obrigatoria quebraria a suite inteira por um caminho que
     * a maioria dos casos nao exerce. Ausente, a maquininha simplesmente nao
     * existe — que e o estado seguro.
     */
    @Optional()
    @Inject(POINT_TERMINAL_REGISTRY)
    private readonly pointTerminals?: PointTerminalRegistry,
    /*
     * QUEM ACENDE A FILA quando um pre-pagamento do link liquida.
     *
     * OPCIONAL pela mesma razao pratica dos tres registries acima — dezenas de
     * specs constroem este servico a mao —, e tambem por desenho: um processo
     * que nao carrega o storefront (worker de analytics, script de
     * conciliacao) nao tem fila para acender, e ausente ali e o estado certo.
     * Ver o cabecalho de `public-order-release.port.ts` sobre por que a
     * ausencia nunca vira excecao.
     */
    @Optional()
    private readonly publicOrderRelease?: PublicOrderReleaseHub,
    /*
     * QUEM TOCA A CAMPAINHA quando uma cobranca fica com dinheiro preso.
     *
     * ULTIMO da lista e OPCIONAL, pela regra que ja governa os cinco acima:
     * specs montam este servico POR POSICAO, e uma dependencia nova no meio
     * desloca em silencio todas as seguintes.
     *
     * Opcional tambem por desenho, e nao so por conveniencia de teste. Este
     * servico e construido em processos que nao carregam o modulo de alertas
     * (worker de conciliacao, scripts de sonda); ali a ausencia e o estado
     * certo, e ela nunca pode virar excecao — ver `avisarDinheiroPreso`. E e a
     * mesma protecao que a queda de 26/08/2026 ensinou a custar caro: uma
     * dependencia OBRIGATORIA nova aqui derruba o processo inteiro no arranque,
     * sem log, se algum modulo esquecer de importa-la.
     */
    @Optional()
    private readonly alerts?: OperationalAlertsService,
    /*
     * A MAQUININHA COM TELA pela API de Orders (Point Smart/Pro, PK-07). Ultimo
     * e opcional pela mesma regra de todos acima: specs montam este servico
     * por POSICAO. Ausente, o trilho Orders nao existe (a reserva recusa com
     * 503 antes de gravar qualquer linha) e o legado continua como esta.
     */
    @Optional()
    @Inject(POINT_ORDERS_REGISTRY)
    private readonly pointOrders?: PointOrdersRegistry,
    /*
     * A TRILHA DE AUDITORIA do despacho e do cancelamento da maquininha com
     * tela (`payment.terminal_charge.dispatched`/`.cancel_requested`, PK-07).
     * Ultimo e opcional pela mesma regra de todos acima; o modulo de auditoria
     * e global, entao o Nest sempre injeta. Ausente (spec montado a mao), o
     * CAS grava sozinho.
     */
    @Optional()
    private readonly audit?: AuditLogService,
    @Optional()
    private readonly terminalConfig?: ConfigService,
    /*
     * QUEM RECEBE A COBRANCA NOVA (Mercado Pago ou PagBank, por metodo). So a
     * EMISSAO passa por ele; consulta, liquidacao e estorno seguem o provedor
     * gravado na linha. Ausente (spec montado a mao), emite pelo Mercado Pago
     * como sempre.
     */
    @Optional()
    @Inject(ONLINE_PAYMENT_ROUTER)
    private readonly router?: OnlinePaymentRouter,
  ) {}

  /**
   * O NUCLEO ORDERS mora em `card-terminal-orders.service.ts`; aqui ficam os
   * ganchos. Ele recebe as duas operacoes que so este servico sabe fazer (a
   * trava com o saldo devido e a liquidacao), e nao o servico inteiro: assim
   * nao ha ciclo de modulo nem dependencia no grafo do Nest.
   */
  private ordersCore?: CardTerminalOrdersService;

  private orders(): CardTerminalOrdersService {
    if (!this.ordersCore) {
      this.ordersCore = new CardTerminalOrdersService({
        getConfig: (key) => this.terminalConfig?.get(key),
        prisma: this.prisma,
        registry: this.pointOrders,
        logger: this.logger,
        settle: (locator) => this.settleIfPaid(locator),
        apurarSaldo: (tx, escopo) => this.travarContaEApurarSaldo(tx, escopo),
        bloquearPorContaTrocada: (charge) =>
          this.bloquearOrderPorContaTrocada(charge),
        avisarContaTrocadaSemDinheiro: (charge) =>
          this.avisarDinheiroPreso(
            charge,
            TERMINAL_ACCOUNT_CHANGED,
            TEXTO_DA_CONTA_TROCADA_SEM_DINHEIRO,
          ),
        resolverAvisoDeContaTrocada: (charge) =>
          this.resolverAvisoDeDinheiroPreso(charge),
        avisarPagamentoTardio: (charge) =>
          this.avisarDinheiroPreso(charge, TERMINAL_LATE_PAYMENT, {
            title: 'Pagamento tardio na maquininha',
            message:
              'O provedor encontrou pagamento depois que a cobranca foi encerrada. Confira a conta antes de adotar ou estornar; nenhum novo lancamento foi feito.',
          }),
        auditar: this.audit
          ? (tx, input) =>
              (this.audit as AuditLogService).createWithin(tx, input)
          : undefined,
      });
    }
    return this.ordersCore;
  }

  /**
   * QUAL PORTA A COBRANCA NOVA USA (legado ou Orders), lida no banco e sem
   * rede. A rota chama na precondicao, antes do journal: cada protocolo tem a
   * sua parede (secao 6.13).
   */
  protocoloDaNovaCobranca(
    user: JwtPayload,
    escolha: { terminalPublicId?: string },
  ): Promise<TerminalProtocolTarget> {
    const branchId = this.requireBranch(user);
    return lerProtocoloDoAlvo(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      escolha,
    );
  }

  /**
   * QUEM RESPONDE PELA COBRANCA — decidido pela COLUNA `provider` da linha, e
   * nunca por configuracao do processo.
   *
   * Este metodo existe por causa de um defeito que ja estava no ar: a varredura
   * de stuck-paid e a re-consulta chamavam `this.pagseguro` direto. Com o
   * Mercado Pago no sistema isso significava que uma cobranca dele, paga e com
   * webhook perdido, nao tinha NENHUMA rede embaixo — nem a re-consulta (que
   * perguntaria ao provedor errado) nem a varredura (que filtrava
   * `provider: 'pagseguro'`). Dinheiro de cliente sumindo sem sintoma.
   *
   * Devolve `null` quando nao ha caminho autoritativo para aquela linha
   * (provedor desconhecido, filial sem vinculo, credencial revogada). `null`
   * significa "nao sei", e quem chama tem de tratar como nao-sei: jamais como
   * "nao pago". A diferenca e a que separa uma cobranca esperando de uma
   * cobranca marcada EXPIRED com dinheiro dentro do provedor.
   */
  private async resolveAuthoritativeProvider(charge: {
    id: string;
    amountCents: number;
    accountRef: string | null;
    status?: PaymentCharge['status'];
    settleError?: string | null;
    tenantId: string;
    branchId: string;
    provider: string;
    /** O TRILHO decide quem sabe responder. Ver o comentario abaixo. */
    rail?: PaymentChargeRail;
    terminalProtocol?: string | null;
  }): Promise<AuthoritativeChargeProvider | null> {
    /*
     * A MAQUININHA COM TELA (Orders): o pagamento e um `/v1/payments` da conta
     * da filial, consultado com a identidade do modo Orders (secao 6.5). A
     * ligacao pagamento <-> cobranca ja foi provada pelo `GET /v1/orders/{id}`
     * (o `reference_id` da order desta linha); aqui continuam conferidos
     * conta, ambiente, moeda, captura e valor exato.
     *
     * Conta diferente da que recebeu NAO e "sem caminho" (que deixaria a linha
     * PENDING para sempre): e o desfecho POST_BLOCKED `TERMINAL_ACCOUNT_CHANGED`
     * (S62), com o gerente conferindo antes de lancar.
     */
    if (
      charge.provider === MERCADOPAGO_PROVIDER &&
      charge.rail === PaymentChargeRail.TERMINAL &&
      charge.terminalProtocol === 'orders'
    ) {
      if (!this.pixProviders) return null;
      let conta: PixOnlineProvider;
      try {
        conta = await this.pixProviders.for({
          tenantId: charge.tenantId,
          branchId: charge.branchId,
        });
      } catch {
        return null;
      }
      // O modo de identidade Orders so existe no cliente do Mercado Pago.
      if (!(conta instanceof MercadoPagoPixClient)) return null;
      if (!charge.accountRef || charge.accountRef !== conta.accountRef) {
        return {
          environment: () => conta.environment,
          contaTrocada: true,
          reportsDisputes: false,
          consultCharge: () =>
            Promise.reject(
              new IntegrationAdapterError(
                TERMINAL_ACCOUNT_CHANGED,
                'A conta de recebimento mudou depois do envio.',
                false,
              ),
            ),
        };
      }
      return {
        environment: () => conta.environment,
        consultCharge: (id) =>
          conta.consultCharge(id, {
            referenceId: null,
            chargeId: charge.id,
            amountCents: charge.amountCents,
          }),
        reportsDisputes: true,
      };
    }
    /*
     * PAGBANK POR CONTA: consultado com o token da conta que RECEBEU. Conta
     * trocada depois da emissao nao responde pela cobranca antiga — `null` e
     * "nao sei", nunca "nao pago".
     */
    if (charge.provider === PAGBANK_PROVIDER) {
      if (!this.router) return null;
      try {
        const cliente = await this.router.pagbankClient({
          tenantId: charge.tenantId,
          branchId: charge.branchId,
        });
        if (
          !charge.accountRef ||
          charge.accountRef !== cliente.credential.accountRef
        ) {
          return null;
        }
        return {
          environment: () => cliente.environment(),
          consultCharge: (id) => cliente.consultCharge(id),
          reportsDisputes: false,
        };
      } catch {
        return null;
      }
    }
    if (charge.provider === 'pagseguro') {
      if (!this.pagseguro.enabled()) return null;
      return {
        environment: () => this.pagseguro.environment(),
        consultCharge: (id) => this.pagseguro.consultCharge(id),
        // O trilho legado nao mapeia disputa: reconsultar cobranca liquidada
        // por ele seria custo sem informacao. Ver a flag na interface.
        reportsDisputes: false,
      };
    }
    /*
     * O TRILHO ESCOLHE O PROVEDOR — e ate 27/08/2026 ele nao escolhia.
     *
     * ESTE ERA O BURACO MAIS CARO DO PRODUTO. Toda cobranca do Mercado Pago,
     * fosse Pix ou CARTAO, era reconsultada pelo provedor de PIX. Duas
     * consequencias, e as duas terminam no mesmo lugar:
     *
     *   - filial sem Pix vinculado caia no `catch` e devolvia `null`: sem
     *     provedor autoritativo, a cobranca de CARTAO nunca era liquidada;
     *   - filial com Pix perguntava por um pagamento de cartao no caminho do
     *     Pix, que nao sabe responder por ele.
     *
     * Somado a isso, o trilho do cartao nunca teve varredura de conciliacao —
     * o Pix sempre teve. Resultado: o cartao liquidava SO na resposta sincrona
     * de `createCardCharge`. Qualquer desfecho diferente de `approved` +
     * `accredited` naquele instante (`in_process`, um soluco de rede, um 5xx)
     * deixava a cobranca PENDING para sempre e o ticket do pedido RETIDO junto.
     *
     * E "retido para sempre" nao e figura de linguagem: a fila do lojista
     * filtra por `releasedToStoreAt: { not: null }`, entao o pedido nao aparece
     * na fila, nem na cozinha, nem na lista. O cliente pagou, a tela dele diz
     * "aguardando a confirmacao da loja", e a loja nunca soube que ele existe.
     *
     * Agora cada trilho pergunta a quem sabe responder.
     */
    if (
      charge.provider === MERCADOPAGO_PROVIDER &&
      charge.rail === PaymentChargeRail.CARD
    ) {
      if (!this.cardProviders) return null;
      try {
        const cartao = await this.cardProviders.for({
          tenantId: charge.tenantId,
          branchId: charge.branchId,
        });
        // A new branch link cannot establish facts about the old receiver.
        if (!charge.accountRef || charge.accountRef !== cartao.accountRef) {
          return null;
        }
        return {
          environment: () => cartao.environment,
          consultCharge: (id) =>
            cartao.consultCharge(id, {
              referenceId: charge.id,
              amountCents: charge.amountCents,
              ...(charge.status === 'PAID' ||
              charge.status === 'SETTLED' ||
              charge.status === 'DISPUTED' ||
              (charge.status === 'PENDING' &&
                isAmountUnverifiedMarker(charge.settleError ?? null))
                ? { hasCapturedPayment: true }
                : {}),
            }),
          reportsDisputes: true,
        };
      } catch {
        return null;
      }
    }
    if (charge.provider === MERCADOPAGO_PROVIDER && this.pixProviders) {
      try {
        const pix = await this.pixProviders.for({
          tenantId: charge.tenantId,
          branchId: charge.branchId,
        });
        /*
         * Adaptacao de UMA linha, e ela e deliberada em vez de uniformizada nas
         * duas pontas. `PixOnlineProvider` expoe `environment` como PROPRIEDADE
         * porque a instancia ja nasce amarrada a uma credencial e o ambiente e
         * um fato dela; `PagSeguroClient` expoe como METODO porque le do
         * ConfigService a cada chamada e o valor pode mudar sob os pes.
         *
         * Essa diferenca descreve algo verdadeiro sobre os dois trilhos, entao
         * apaga-la mentiria em favor da simetria. A ponte fica aqui, onde os
         * dois se encontram.
         */
        return {
          environment: () => pix.environment,
          consultCharge: (id) => pix.consultCharge(id),
          reportsDisputes: true,
        };
      } catch {
        // Vinculo ausente ou revogado. Nao ha consulta autoritativa possivel
        // para esta linha agora — e inventar uma seria pior que nao ter.
        return null;
      }
    }
    return null;
  }

  /** Mantem o callback publico invisivel enquanto a integracao externa esta off. */
  webhookEnabled(): boolean {
    return this.pagseguro.enabled();
  }

  /**
   * QUEM VAI EMITIR O QR DESTA FILIAL — e por que nao ha fallback aqui.
   *
   * Ate 25/08/2026 toda cobranca Pix era emitida com `PAGSEGURO_TOKEN`, uma
   * credencial global. O efeito era que treze filiais de treze donos diferentes
   * creditavam a MESMA conta, e nada no sistema ficava vermelho: o QR nascia, o
   * cliente pagava, a comanda fechava. So o extrato contava.
   *
   * A tentacao obvia, ao trocar o trilho, e manter o PagBank como rede: "se a
   * filial ainda nao vinculou, usa o do sistema". Isso preservaria exatamente o
   * defeito, com a aparencia de compatibilidade. Por isso a filial sem conta
   * vinculada recebe uma RECUSA — e a recusa diz o que fazer, porque vincular e
   * um clique.
   *
   * Isso nao quebra ninguem hoje: o Pix online esta desligado em producao
   * (`PUBLIC_PIX_ONLINE=false`) e nenhuma filial estava emitindo. Inclusive a
   * conta do proprio dono entra pelo mesmo caminho de todo mundo — ele tem
   * conta Mercado Pago e vincula como qualquer outro lojista.
   */
  private async resolvePixIssuer(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<PixOnlineProvider> {
    if (!this.pixProviders) {
      throw new ServiceUnavailableException({
        code: 'PIX_ONLINE_NOT_CONFIGURED',
        message: 'Pix online nao esta configurado neste ambiente.',
      });
    }
    try {
      return await (this.router ?? this.pixProviders).for(scope);
    } catch (error) {
      if (error instanceof PixOnlineProviderUnavailableError) {
        /*
         * 503 e nao 500: a filial pode cobrar de novo em um minuto, assim que
         * alguem refizer o vinculo. O `code` viaja para a tela decidir entre
         * "vincule sua conta" e "refaca a autorizacao", que sao botoes
         * diferentes.
         */
        throw new ServiceUnavailableException({
          code: error.code,
          reason: error.reason,
          message: error.message,
        });
      }
      throw error;
    }
  }

  /**
   * FASE 1 — A INTENCAO DURAVEL, SEM UMA UNICA CHAMADA DE REDE.
   *
   * Esta metade e o que pode viver dentro de uma transacao: trava a conta,
   * valida o saldo devido e grava (ou reencontra) o `PaymentCharge` PENDING. O
   * `tx` vem de fora porque o dono da unidade de trabalho e quem chama — o
   * kernel de idempotencia quando a porta e a rota HTTP, e `createPixCharge`
   * quando o chamador e interno.
   *
   * Devolve so o ID. O objeto completo nao serve como recibo: no momento do
   * commit ele ainda nao tem QR nenhum, e um recibo que congelasse essa versao
   * devolveria para sempre uma cobranca sem QR em todo replay.
   */
  /**
   * A TRAVA DA CONTA E QUANTO ELA AINDA DEVE — uma implementacao para os dois
   * trilhos que cobram uma comanda.
   *
   * Esta conta e a mesma quer o cliente pague por Pix ou encoste o cartao na
   * maquininha: trava a linha, confere que a conta foi pedida, desconta o que
   * ja foi pago, respeita a divisao em partes e o excedente sem quinhao, e
   * aplica o teto do saldo da conta inteira. Duas copias dela seriam dois
   * relogios sobre quanto o cliente deve — e o dia em que divergissem, um
   * trilho cobraria a mais e o outro recusaria uma cobranca legitima.
   *
   * `acao` e `alvo` existem so para as duas mensagens que o operador le. Elas
   * mudam de trilho ("gerar cobranca Pix" / "cobrar na maquininha") e o resto
   * nao muda nada — devolver uma frase generica economizaria dois parametros e
   * custaria a unica parte disto que o operador ve.
   */
  private async travarContaEApurarSaldo(
    tx: Prisma.TransactionClient,
    escopo: {
      tenantId: string;
      branchId: string;
      billId: string;
      billSplitId?: string;
      acao: string;
      alvo: string;
      amountCents: number;
    },
  ): Promise<number> {
    // PaymentCharge is the durable provider intent. Creation and active-target
    // lookup happen under the bill lock; a retry reuses the same row and the
    // same provider idempotency key instead of minting a second QR.
    const locked = await lockBillForUpdate(
      tx,
      escopo.tenantId,
      escopo.branchId,
      escopo.billId,
    );
    if (!locked) throw new NotFoundException('Conta nao encontrada.');

    const bill = await tx.bill.findFirst({
      where: {
        id: escopo.billId,
        tenantId: escopo.tenantId,
        branchId: escopo.branchId,
      },
      select: { id: true, status: true, totalCents: true, paidCents: true },
    });
    if (!bill) throw new NotFoundException('Conta nao encontrada.');
    if (
      bill.status !== 'PAYMENT_REQUESTED' &&
      bill.status !== 'PARTIALLY_PAID'
    ) {
      throw new BadRequestException(
        `Solicite a conta antes de ${escopo.acao}.`,
      );
    }

    const billRemainingCents = Math.max(0, bill.totalCents - bill.paidCents);
    let dueCents = billRemainingCents;
    if (escopo.billSplitId) {
      const split = await tx.billSplit.findFirst({
        where: {
          id: escopo.billSplitId,
          billId: escopo.billId,
          tenantId: escopo.tenantId,
          branchId: escopo.branchId,
        },
        include: { payments: { include: { reversals: true } } },
      });
      if (!split) {
        throw new BadRequestException(
          'A parte selecionada nao pertence a esta conta.',
        );
      }
      const paidCents = receivedCents(split.payments);
      dueCents = Math.max(0, split.totalCents - paidCents);
    } else if (
      (await tx.billSplit.count({
        where: {
          tenantId: escopo.tenantId,
          branchId: escopo.branchId,
          billId: escopo.billId,
        },
      })) > 0
    ) {
      // Mesma regra do bills.registerPayment: as partes cobrem o SNAPSHOT do
      // total no momento da divisao. Consumo retomado depois disso vira saldo
      // sem dono, que `split()` nao consegue mais rateiar (ele se tranca no
      // primeiro pagamento). Exigir um quinhao para esse excedente deixava a
      // conta impagavel tambem pelo Pix — a porta paralela tem de aceitar o
      // mesmo que o registro manual aceita, senao o QR mente sobre a regra.
      const allocated = await tx.billSplit.aggregate({
        where: {
          tenantId: escopo.tenantId,
          branchId: escopo.branchId,
          billId: escopo.billId,
        },
        _sum: { totalCents: true },
      });
      const unallocatedCents = Math.max(
        0,
        bill.totalCents - (allocated._sum.totalCents ?? 0),
      );
      // O saldo fora das partes desconta o que ja foi pago sem quinhao, senao
      // ele seria um balde estatico e o mesmo excedente renderia um QR novo a
      // cada clique.
      const unallocatedPayments = await tx.externalPaymentRecord.findMany({
        where: {
          tenantId: escopo.tenantId,
          branchId: escopo.branchId,
          billId: escopo.billId,
          billSplitId: null,
          // Mesma regra de `paidCents`: pendencia nao e dinheiro recebido.
          method: { not: PaymentMethod.PENDING },
        },
        select: {
          amountCents: true,
          reversals: { select: { amountCents: true } },
        },
      });
      const unallocatedPaidCents = unallocatedPayments.reduce(
        (total, payment) =>
          total +
          Math.max(
            0,
            payment.amountCents -
              payment.reversals.reduce(
                (reversed, reversal) => reversed + reversal.amountCents,
                0,
              ),
          ),
        0,
      );
      dueCents = Math.max(0, unallocatedCents - unallocatedPaidCents);
      if (dueCents <= 0) {
        throw new BadRequestException(
          `Selecione uma parte da divisao para gerar ${escopo.alvo}.`,
        );
      }
    }
    // Nenhum alvo cobra mais do que a CONTA ainda deve. Na conta sadia
    // soma(partes) == total e o teto nunca morde; com desconto aplicado
    // depois da divisao o quinhao fica MAIOR que o saldo, e sem este Math.min
    // o Pix emitiria um QR a maior — dinheiro que entra de verdade no
    // provedor e que o dominio depois recusa em `registerPayment`.
    dueCents = Math.min(dueCents, billRemainingCents);
    assertPaymentReservationCapacity({
      remainingCents: dueCents,
      reservedCents: await pendingReceiptCentsWithin(tx, {
        tenantId: escopo.tenantId,
        branchId: escopo.branchId,
        billId: escopo.billId,
        billSplitId: escopo.billSplitId ?? null,
      }),
      receivingCents: Math.min(escopo.amountCents, dueCents),
    });
    const reservedCents = await reservedPaymentCentsWithin(tx, {
      tenantId: escopo.tenantId,
      branchId: escopo.branchId,
      billId: escopo.billId,
      excludeTarget: { billSplitId: escopo.billSplitId ?? null },
    });
    assertPaymentReservationCapacity({
      remainingCents: billRemainingCents,
      reservedCents,
      receivingCents: Math.min(escopo.amountCents, dueCents),
    });
    return dueCents;
  }

  async reservePixChargeWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    billId: string,
    input: { amountCents: number; billSplitId?: string },
  ): Promise<{ chargeId: string }> {
    // A filial ANTES da guarda: quem decide se ha Pix e a conta vinculada
    // daquela filial, entao nao ha o que perguntar antes de saber qual e.
    const branchId = this.requireBranch(user);
    const emissor = await this.requirePixIssuer({
      tenantId: user.tenantId,
      branchId,
    });
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }

    // A trava da conta e a apuracao do saldo devido sao IDENTICAS nos dois
    // trilhos que cobram uma comanda, e por isso vivem num lugar so. Duas
    // copias desta conta seriam dois relogios sobre quanto o cliente deve.
    const dueCents = await this.travarContaEApurarSaldo(tx, {
      tenantId: user.tenantId,
      branchId,
      billId,
      billSplitId: input.billSplitId,
      acao: 'gerar cobranca Pix',
      alvo: 'o Pix',
      amountCents: input.amountCents,
    });
    if (input.amountCents > dueCents) {
      throw new BadRequestException(
        `Cobranca (${input.amountCents}) maior que o saldo devido (${dueCents}).`,
      );
    }

    const active = await tx.paymentCharge.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        billId,
        billSplitId: input.billSplitId ?? null,
        /*
         * A BUSCA NAO FILTRA POR PROVEDOR — e isso e uma correcao, nao um
         * esquecimento. Enquanto existia um trilho so,
         * aqui era inofensivo. Com o segundo trilho ele vira risco de COBRAR
         * DUAS VEZES: a cobranca viva emitida no Mercado Pago ficaria invisivel
         * para esta consulta, o sistema concluiria que nao ha nenhuma e criaria
         * outra. O cliente veria dois QR validos para a mesma conta.
         *
         * A identidade de "cobranca ativa deste alvo" e o alvo mais o status.
         * Quem emitiu nao entra nela.
         */
        status: { in: STATUS_DE_COBRANCA_VIVA },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (active) {
      // Em contestacao nao se reaproveita nem se cobra de novo — ver
      // `STATUS_DE_COBRANCA_VIVA`.
      if (active.status === PaymentChargeStatus.DISPUTED) {
        throw new ConflictException(COBRANCA_EM_DISPUTA_MESSAGE);
      }
      /*
       * O TRILHO FAZ PARTE DA IDENTIDADE, e o Pix era o unico dos tres que nao
       * perguntava.
       *
       * A busca acima ignora o PROVEDOR de proposito — isso esta certo e o
       * comentario dela explica por que. Mas ignorar o TRILHO nao e a mesma
       * coisa: um QR e uma intencao de maquininha nao sao a mesma cobranca com
       * emissores diferentes, sao dois instrumentos vivos ao mesmo tempo.
       *
       * O QUE ACONTECIA. O garcom toca "Debito", a maquininha acende, o cliente
       * hesita e pede Pix. O garcom toca Pix, esta funcao encontra a linha da
       * maquininha (mesma conta, mesmo valor, PENDING) e DEVOLVE O ID DELA. A
       * fase 2 do Pix passa entao a operar sobre uma linha `rail: TERMINAL` com
       * `terminalIntentId` vivo: a maquininha continua pedindo cartao enquanto
       * um QR e pendurado na mesma linha. O cliente pode pagar pelos dois, e a
       * linha so liquida uma vez — a outra e dinheiro que entrou na conta do
       * lojista sem lancamento nenhum no razao.
       *
       * `CARD` e `TERMINAL` ja recusavam assim, cada um com esta mesma guarda.
       * O Pix ficou para tras porque ele existia antes de haver segundo trilho,
       * e naquele mundo a pergunta nao tinha como ser feita.
       */
      if (active.rail !== PaymentChargeRail.PIX) {
        throw new ConflictException(
          'Ja existe uma cobranca ativa para este saldo em outra forma de pagamento.',
        );
      }
      if (active.amountCents !== input.amountCents) {
        throw new ConflictException(
          'Ja existe uma cobranca Pix ativa para este saldo. Use-a ou concilie-a antes de gerar outro valor.',
        );
      }
      return { chargeId: active.id };
    }

    const expiresAt = new Date(Date.now() + CHARGE_EXPIRES_MIN * 60_000);
    const created = await tx.paymentCharge.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        billId,
        billSplitId: input.billSplitId ?? null,
        /*
         * O TRILHO E GRAVADO NA LINHA, e nao inferido depois.
         *
         * `provider` era a constante 'pagseguro' e `environment` vinha do
         * processo. Os dois eram verdade enquanto existia um trilho so, e
         * viraram mentira no dia em que apareceu o segundo: uma cobranca
         * emitida no Mercado Pago com 'pagseguro' na coluna seria consultada
         * contra o provedor errado para sempre.
         *
         * Vem do emissor RESOLVIDO para esta filial. E a mesma instancia que
         * vai emitir o QR na fase 2, entao nao ha janela para a linha dizer uma
         * coisa e o QR nascer noutra.
         */
        provider: emissor.provider,
        environment: emissor.environment,
        accountRef: emissor.accountRef,
        amountCents: input.amountCents,
        status: 'PENDING',
        createdBy: user.sub,
        expiresAt,
      },
      select: { id: true },
    });
    return { chargeId: created.id };
  }

  /**
   * FASE 2 — A EMISSAO EXTERNA, SEMPRE FORA DE TRANSACAO.
   *
   * Chame DEPOIS do commit da fase 1, nunca dentro dele: segurar uma conexao
   * de banco (e a trava da conta) esperando o PagBank responder e o
   * anti-padrao que o contrato de idempotencia existe para impedir.
   *
   * A releitura da linha nao e desperdicio, e o que torna a repeticao gratuita:
   * quando a intencao ja saiu com QR — replay do recibo, duplo clique, segunda
   * aba — a cobranca volta do banco ja emitida e `emitirQrNoProvedor`
   * curto-circuita sem tocar na rede.
   */
  async issuePixChargeQr(
    user: JwtPayload,
    chargeId: string,
  ): Promise<PaymentCharge> {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: user.tenantId,
          branchId,
          id: chargeId,
        },
      },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    return this.emitirQrNoProvedor(charge);
  }

  /**
   * Porta interna das duas fases em sequencia, para quem NAO passa pela rota
   * HTTP (specs de ciclo de vida, chamadas internas). A rota autenticada usa as
   * duas metades separadas porque o recibo do kernel tem de fechar entre elas.
   */
  async createPixCharge(
    user: JwtPayload,
    billId: string,
    input: { amountCents: number; billSplitId?: string },
  ): Promise<PaymentCharge> {
    await this.requirePixIssuer({
      tenantId: user.tenantId,
      branchId: this.requireBranch(user),
    });
    const { chargeId } = await this.prisma.$transaction((tx) =>
      this.reservePixChargeWithin(tx, user, billId, input),
    );
    return this.issuePixChargeQr(user, chargeId);
  }

  /**
   * A habilitacao do Pix passa a ser POR FILIAL, e nao por variavel de
   * ambiente. Existe para falhar CEDO — antes de abrir transacao e reservar
   * linha — com a mesma recusa classificada que `resolvePixIssuer` daria
   * depois.
   */
  private async requirePixIssuer(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<PixOnlineProvider> {
    return this.resolvePixIssuer(scope);
  }

  /**
   * PRE-PAGAMENTO DO LINK PUBLICO — a cobranca nasce sobre o TICKET.
   *
   * Este e o produtor que faltava para o alvo `publicOrderTicketId` existir na
   * pratica: a coluna e a invariante do banco vieram na migracao
   * `20260810210000_loja_publica_confiavel`, mas nada no repositorio escrevia
   * nela — so o aceite, que a LIMPA. Sem este metodo o desacoplamento
   * `PaymentCharge → Bill` era schema sem caminho de dados.
   *
   * TRES DIFERENCAS DELIBERADAS EM RELACAO AO ALVO CONTA:
   *
   * 1. NAO HA `JwtPayload`. Quem paga e anonimo; exigir ator autenticado aqui
   *    obrigaria o chamador a inventar um usuario-sistema, e um ator falso no
   *    trilho do dinheiro e como uma auditoria futura para de responder "quem
   *    fez isso". O escopo vem explicito (tenant/filial/ticket).
   *
   * 2. NAO HA `lockBillForUpdate`, porque nao ha conta. Ha CAS no TICKET: a
   *    linha e travada e o estado exigido (PENDING_REVIEW e dentro do prazo) e
   *    reavaliado DEPOIS da trava. Sem isso, um aceite ou uma recusa que
   *    commitam no meio deixariam um QR vivo para um pedido ja decidido — e o
   *    cliente pagaria por comida que ninguem vai fazer.
   *
   * 3. O VALOR TEM DE SER O TOTAL DO TICKET, exato. Pre-pagamento parcial nao
   *    tem onde guardar o resto: nao existe `Bill`, nao existe razao, nao
   *    existe saldo devedor que alguem possa cobrar depois. O parametro existe
   *    para o chamador DECLARAR o que acha que esta cobrando e ser desmentido
   *    em voz alta se discordar — derivar em silencio esconderia a divergencia.
   */
  async createTicketPixCharge(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
    amountCents: number;
  }) {
    const charge = await this.reserveTicketPixCharge(input);
    return this.emitirQrNoProvedor(charge);
  }

  /**
   * FASE 1 DO PIX — a cobranca fecha COM o ticket, e nada sai pela rede.
   *
   * Este metodo e a metade de banco de `createTicketPixCharge`, extraida para
   * que o link publico possa cumprir a mesma regra das duas fases que o cartao
   * e a maquininha ja cumpriam. Ate 01/09/2026 o caminho publico chamava
   * `createTicketPixCharge` de DENTRO da transacao do pedido, e a emissao do QR
   * — que fala com o provedor — saia pela rede antes do commit. O comentario da
   * fase 1 em `PublicOrderService.create` enunciava a regra e a linha seguinte
   * a violava, so para o Pix: o cartao ja passava pela fase 2 no controller.
   *
   * O QUE AQUELE DESENHO CUSTAVA, e por que nao era teorico:
   *
   *   1. COBRANCA ORFA. O provedor responde 201 e cria a cobranca; a escrita
   *      seguinte falha; a transacao inteira faz rollback. O ticket, a linha de
   *      cobranca e o journal somem, e a cobranca remota fica de pe, sem dono
   *      deste lado. O cliente reenvia, o `clientRequestId` novo produz outro
   *      `charge.id`, e a chave de idempotencia do provedor — que deriva dele —
   *      deixa de convergir: nasce uma SEGUNDA cobranca para o mesmo pedido.
   *
   *   2. CONEXAO PRESA. Uma chamada de rede sob transacao aberta segura a
   *      conexao do Postgres e a trava da linha do ticket pelo tempo do timeout
   *      do provedor, em todo pedido de Pix. Como diz a guarda do cartao, o
   *      defeito so aparece sob carga — pool esgotado, na hora do rush.
   *
   * A DIVISAO E NATURAL e nao inventa estrutura: a metade de rede ja era a
   * ultima linha do metodo antigo. Depois do commit, quem emite e
   * `issueTicketPixChargeQr`, chamado pelo controller.
   */
  async reserveTicketPixCharge(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
    amountCents: number;
  }) {
    const emissor = await this.requirePixIssuer({
      tenantId: input.tenantId,
      branchId: input.branchId,
    });
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }

    const charge = await this.prisma.$transaction(async (tx) => {
      // CAS do ticket: trava a LINHA e so entao reavalia o estado. A leitura
      // sem trava seria um TOCTOU classico — o aceite committa entre o SELECT
      // e o INSERT e a cobranca nasce orfa de decisao.
      const travado = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "id"
        FROM "PublicOrderTicket"
        WHERE "id" = ${input.ticketId}
          AND "tenantId" = ${input.tenantId}
          AND "branchId" = ${input.branchId}
        FOR UPDATE
      `);
      if (travado.length === 0) {
        throw new NotFoundException('Pedido nao encontrado.');
      }

      const ticket = await tx.publicOrderTicket.findFirst({
        where: {
          id: input.ticketId,
          tenantId: input.tenantId,
          branchId: input.branchId,
        },
        select: { id: true, status: true, totalCents: true, expiresAt: true },
      });
      if (!ticket) throw new NotFoundException('Pedido nao encontrado.');
      if (ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW) {
        throw new ConflictException('Este pedido ja foi revisado.');
      }
      if (ticket.expiresAt.getTime() <= Date.now()) {
        // Cobrar um ticket vencido e receber dinheiro por um pedido que o job
        // de expiracao vai fechar em minutos — estorno garantido, com o
        // cliente descobrindo pelo extrato.
        throw new ConflictException('Este pedido expirou.');
      }
      if (input.amountCents !== ticket.totalCents) {
        throw new BadRequestException(
          `Pre-pagamento tem de ser o total do pedido (${ticket.totalCents}), e veio ${input.amountCents}.`,
        );
      }

      /*
       * UM QR POR TICKET. Dois QRs vivos para o mesmo pedido e a rota mais
       * curta para dupla cobranca: o cliente paga os dois, o aceite migra as
       * DUAS cobrancas para a mesma `Bill` e o razao recebe o dobro. A
       * reutilizacao tambem preserva a chave de idempotencia no provedor.
       */
      const ativa = await tx.paymentCharge.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          publicOrderTicketId: input.ticketId,
          /*
           * A BUSCA NAO FILTRA POR PROVEDOR — e isso e uma correcao, nao um
           * esquecimento. Enquanto existia um trilho so,
           * aqui era inofensivo. Com o segundo trilho ele vira risco de COBRAR
           * DUAS VEZES: a cobranca viva emitida no Mercado Pago ficaria invisivel
           * para esta consulta, o sistema concluiria que nao ha nenhuma e criaria
           * outra. O cliente veria dois QR validos para a mesma conta.
           *
           * A identidade de "cobranca ativa deste alvo" e o alvo mais o status.
           * Quem emitiu nao entra nela.
           */
          status: { in: STATUS_DE_COBRANCA_VIVA },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (ativa) {
        if (ativa.status === PaymentChargeStatus.DISPUTED) {
          throw new ConflictException(COBRANCA_EM_DISPUTA_MESSAGE);
        }
        if (ativa.amountCents !== input.amountCents) {
          throw new ConflictException(
            'Ja existe uma cobranca Pix ativa para este pedido com outro valor.',
          );
        }
        return ativa;
      }

      return tx.paymentCharge.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          // `billId` fica nulo: a invariante do banco
          // (`PaymentCharge_exactly_one_target`) exige exatamente um alvo, e o
          // alvo desta cobranca e o ticket ate alguem aceitar.
          publicOrderTicketId: input.ticketId,
          // Mesma razao da cobranca de conta: o trilho e da FILIAL e vai
          // gravado na linha, nunca inferido do processo depois.
          provider: emissor.provider,
          environment: emissor.environment,
          accountRef: emissor.accountRef,
          amountCents: input.amountCents,
          status: 'PENDING',
          createdBy: 'public-store',
          // O QR morre ANTES do ticket, nunca depois: um QR que sobrevive a
          // decisao e um pagamento que chega quando nao ha mais o que pagar.
          expiresAt: new Date(
            Math.min(
              Date.now() + CHARGE_EXPIRES_MIN * 60_000,
              ticket.expiresAt.getTime(),
            ),
          ),
        },
      });
    });

    return charge;
  }

  /**
   * FASE 2 DO PIX — o QR, DEPOIS DO COMMIT.
   *
   * Espelha `chargeReservedCard`: recebe a cobranca que a fase 1 reservou,
   * fala com o provedor fora de qualquer transacao, e persiste o resultado.
   *
   * REENTRANTE DE PROPOSITO. `emitirQrNoProvedor` devolve a linha intacta
   * quando ela ja tem `providerChargeId` e `qrText`, entao o replay idempotente
   * do kernel — o cliente que reenvia o comando congelado depois de um timeout
   * — recupera o MESMO QR em vez de pedir outro ao provedor. E quando a emissao
   * falhou antes, a linha continua `PENDING` com a mesma chave de idempotencia
   * (`charge.id`, durave e imutavel), entao a nova tentativa CONVERGE para a
   * cobranca que ja existe la em vez de criar uma segunda.
   *
   * O escopo viaja explicito porque quem paga e anonimo: nao ha `JwtPayload`
   * neste trilho, e inferir tenant do processo seria a porta de entrada de um
   * vazamento cross-tenant no unico lugar onde ele custaria dinheiro.
   */
  async issueTicketPixChargeQr(scope: {
    tenantId: string;
    branchId: string;
    chargeId: string;
  }): Promise<PaymentCharge> {
    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        id: scope.chargeId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
    });
    if (!charge) {
      throw new NotFoundException('Cobranca nao encontrada.');
    }
    return this.emitirQrNoProvedor(charge);
  }

  /**
   * QUAL APARELHO COBRA POR ESTA FILIAL — e as tres recusas que ele pode dar.
   *
   * Repare que este metodo NAO abre credencial e NAO fala com o provedor: ele
   * le a linha de `PaymentTerminal`. A separacao e a mesma do registry (ver o
   * cabecalho de `mercadopago-point.registry.ts`): o registry responde "consigo
   * falar com o provedor?", e este responde "para qual aparelho?".
   *
   * `TERMINAL_NOT_ACCEPTING` e a recusa mais valiosa das tres. Uma maquininha
   * em modo autonomo IGNORA ordens da rede — e ignora em silencio. Sem esta
   * verificacao o garcom tocaria "Debito", a cobranca nasceria, a ordem sairia,
   * e nada aconteceria no aparelho: sem erro, sem tela vermelha, com um cliente
   * esperando. O retrato pode estar velho (alguem troca o modo na propria
   * maquininha), e por isso ele nao substitui a recusa que vier do provedor —
   * mas evita a maioria dos casos antes de custar uma viagem ate a mesa.
   */
  private async maquininhaAtiva(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<{
    deviceId: string;
    label: string;
    provider: string;
    environment: string;
    accountRef: string;
  }> {
    const linha = await this.prisma.paymentTerminal.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        active: true,
      },
      select: {
        deviceId: true,
        label: true,
        provider: true,
        acceptsRemoteOrders: true,
      },
    });
    if (!linha) throw this.recusaDaMaquininha('NO_TERMINAL_PAIRED');
    if (!linha.acceptsRemoteOrders) {
      throw this.recusaDaMaquininha('TERMINAL_NOT_ACCEPTING');
    }

    /*
     * O AMBIENTE E A CONTA SAEM DO PROVEDOR RESOLVIDO, e nao da linha do
     * aparelho.
     *
     * A maquininha nao sabe em que ambiente a credencial dela esta; quem sabe e
     * o token. Gravar na cobranca um ambiente vindo da linha do aparelho
     * repetiria o defeito que `ambienteDoToken` existe para impedir — um
     * sistema convencido de estar em teste enquanto move dinheiro real.
     */
    const provedor = await this.resolveTerminalProvider(scope);
    return {
      deviceId: linha.deviceId,
      label: linha.label,
      provider: provedor.provider,
      environment: provedor.environment,
      accountRef: provedor.accountRef,
    };
  }

  /**
   * O APARELHO DESTA COBRANCA, e a recusa quando a linha nao o tem.
   *
   * `terminalDeviceId` e escrito na fase 1, dentro da trava, entao no caminho
   * normal ele existe sempre. O `?? ''` que estava aqui era conveniencia de
   * tipo, e conveniencia de tipo num caminho de dinheiro tem custo: string
   * vazia vira `/devices//payment-intents` na URL, o provedor responde 404, e a
   * mensagem que chega ao garcom fala de "intencao inexistente" — sobre uma
   * cobranca que nunca existiu por outro motivo.
   *
   * O caso nao e impossivel: uma linha vinda de restore parcial, de uma
   * migracao futura que mexa nestas colunas, ou de um `update` que esqueca o
   * campo. Recusar com o codigo certo diz ao lojista o que fazer — parear uma
   * maquininha — em vez de mandar ele investigar o provedor.
   */
  private aparelhoDaCobranca(charge: {
    terminalDeviceId: string | null;
  }): string {
    if (!charge.terminalDeviceId) {
      throw this.recusaDaMaquininha('NO_TERMINAL_PAIRED');
    }
    return charge.terminalDeviceId;
  }

  /** Traduz a recusa tipada da porta em 503 com codigo para a tela. */
  private recusaDaMaquininha(
    reason: PointUnavailableReason,
  ): ServiceUnavailableException {
    const erro = pointUnavailable(reason);
    return new ServiceUnavailableException({
      code: erro.code,
      reason: erro.reason,
      message: erro.message,
    });
  }

  private async resolveTerminalProvider(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<PointTerminalProvider> {
    if (!this.pointTerminals) {
      throw new ServiceUnavailableException({
        code: 'POINT_TERMINAL_NOT_CONFIGURED',
        message: 'Maquininha nao esta configurada neste ambiente.',
      });
    }
    try {
      return await this.pointTerminals.for(scope);
    } catch (error) {
      if (error instanceof PointTerminalUnavailableError) {
        throw this.recusaDaMaquininha(error.reason);
      }
      throw error;
    }
  }

  /**
   * FASE 1 DA MAQUININHA — a intencao duravel, SEM UMA CHAMADA DE REDE.
   *
   * Mesma divisao do Pix e do cartao online, e pelo mesmo motivo estrutural:
   * esta metade trava a conta, apura o saldo e grava a linha; a fase 2 fala com
   * o provedor DEPOIS do commit. Falar com a rede aqui seguraria a conexao do
   * Postgres e a trava da comanda pelo tempo do timeout — em toda cobranca, na
   * hora do rush.
   *
   * O APARELHO E ESCOLHIDO AQUI, dentro da trava, e nao na fase 2. Entre uma
   * fase e outra alguem pode trocar a maquininha ativa da filial (bateria,
   * sinal, fim de turno); se a escolha ficasse para depois, a cobranca gravada
   * apontaria para um aparelho e a ordem sairia para outro — e cancelar
   * exigiria o par (aparelho, intencao) que a linha nao teria.
   */
  async reserveTerminalChargeWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    billId: string,
    input: {
      amountCents: number;
      kind: PointPaymentKind;
      installments?: number;
      billSplitId?: string;
      terminalPublicId?: string;
      surface?: TerminalSurface;
    },
    /**
     * A parede de release do protocolo, de novo DENTRO da transacao. A rota
     * sempre passa (a precondicao le fora da transacao, e o aparelho pode
     * mudar entre as duas leituras); so o spec do legado chama sem ela.
     */
    paredeDoProtocolo?: (alvo: TerminalProtocolTarget) => void,
  ): Promise<{ chargeId: string }> {
    const branchId = this.requireBranch(user);
    /*
     * A PORTA POR PROTOCOLO, lida dentro da mesma transacao. Aparelho Orders
     * (Smart/Pro) vai para o nucleo novo; o legado segue exatamente o caminho
     * de sempre, linha por linha, ate o PK-11 reparear cada aparelho.
     */
    const protocolo = await lerProtocoloDoAlvo(
      tx,
      { tenantId: user.tenantId, branchId },
      { terminalPublicId: input.terminalPublicId },
    );
    paredeDoProtocolo?.(protocolo);
    if (protocolo.apiVersion === 'ORDERS') {
      const pedido: ReserveTerminalOrderInput = {
        amountCents: input.amountCents,
        kind: input.kind,
        installments: input.installments,
        billSplitId: input.billSplitId,
        terminalPublicId: input.terminalPublicId,
        surface: input.surface,
      };
      return this.orders().reserveWithin(tx, user, billId, pedido);
    }
    if (protocolo.apiVersion === 'SMARTAPP') {
      throw new ConflictException({
        code: 'TERMINAL_APP_ONLY',
        message: 'Esta maquininha cobra pelo app do MaWall nela.',
      });
    }
    const maquininha = await this.maquininhaAtiva({
      tenantId: user.tenantId,
      branchId,
    });

    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }
    /*
     * DEBITO NAO PARCELA, e a recusa e explicita em vez de silenciosa.
     *
     * O provedor ignoraria o campo e cobraria a vista; a comanda ficaria com
     * `installments: 3` gravado e o relatorio diria que houve um parcelamento
     * que nunca existiu. Normalizar para 1 em silencio seria a mesma mentira,
     * so que sem ninguem para corrigi-la.
     */
    const installments = input.kind === 'debit' ? 1 : (input.installments ?? 1);
    if (input.kind === 'debit' && (input.installments ?? 1) !== 1) {
      throw new BadRequestException('Debito nao aceita parcelamento.');
    }
    if (
      !Number.isInteger(installments) ||
      installments < 1 ||
      installments > 12
    ) {
      throw new BadRequestException('Numero de parcelas invalido.');
    }

    const dueCents = await this.travarContaEApurarSaldo(tx, {
      tenantId: user.tenantId,
      branchId,
      billId,
      billSplitId: input.billSplitId,
      acao: 'cobrar na maquininha',
      alvo: 'a cobranca',
      amountCents: input.amountCents,
    });
    if (input.amountCents > dueCents) {
      throw new BadRequestException(
        `Cobranca (${input.amountCents}) maior que o saldo devido (${dueCents}).`,
      );
    }

    /*
     * UMA COBRANCA VIVA POR ALVO — e aqui isso vale o dobro do que vale no Pix.
     *
     * Duas intencoes abertas para a mesma conta acendem DUAS maquininhas (ou a
     * mesma, duas vezes), e o cliente encosta o cartao nas duas achando que a
     * primeira falhou. Sao duas cobrancas reais, e ele so descobre no extrato.
     * A busca nao filtra por trilho de proposito: um QR de Pix vivo para o
     * mesmo saldo tambem impede — sao duas formas de pagar a mesma coisa.
     */
    const ativa = await tx.paymentCharge.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        billId,
        billSplitId: input.billSplitId ?? null,
        status: { in: STATUS_DE_COBRANCA_VIVA },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (ativa) {
      if (ativa.status === PaymentChargeStatus.DISPUTED) {
        throw new ConflictException(COBRANCA_EM_DISPUTA_MESSAGE);
      }
      if (ativa.rail !== PaymentChargeRail.TERMINAL) {
        throw new ConflictException(
          'Ja existe uma cobranca ativa para este saldo em outra forma de pagamento.',
        );
      }
      if (ativa.amountCents !== input.amountCents) {
        throw new ConflictException(
          'Ja existe uma cobranca na maquininha para este saldo com outro valor.',
        );
      }
      /*
       * MESMO VALOR NAO E MESMA COBRANCA — falta o MEIO.
       *
       * Debito e credito sao lancamentos diferentes no razao (D+1 sem MDR
       * contra D+30 com MDR) e produzem transacoes diferentes no aparelho. Sem
       * esta guarda, o garcom que toca "Debito", desiste, e toca "Credito 3x"
       * pelo mesmo valor recebe de volta o id da intencao de DEBITO — a
       * maquininha continua pedindo debito a vista, o cliente aceita, e o
       * sistema registra uma venda que o dono vai procurar no extrato de
       * credito parcelado e nao vai achar.
       *
       * A recusa e 409 e nao um reaproveitamento silencioso: quem quer trocar o
       * meio tem de cancelar a intencao viva primeiro, que e exatamente o que
       * `cancelTerminalCharge` existe para fazer — e o que garante que o
       * aparelho pare de pedir o cartao anterior.
       */
      if (
        ativa.terminalKind !== input.kind ||
        ativa.installments !== installments
      ) {
        throw new ConflictException(
          'Ja existe uma cobranca na maquininha para este saldo em outra forma. Cancele-a antes de trocar.',
        );
      }
      return { chargeId: ativa.id };
    }

    const created = await tx.paymentCharge.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        billId,
        billSplitId: input.billSplitId ?? null,
        provider: maquininha.provider,
        environment: maquininha.environment,
        accountRef: maquininha.accountRef,
        rail: PaymentChargeRail.TERMINAL,
        amountCents: input.amountCents,
        installments,
        terminalDeviceId: maquininha.deviceId,
        terminalKind: input.kind,
        status: 'PENDING',
        createdBy: user.sub,
        /*
         * O PRAZO AQUI E A PACIENCIA DO CLIENTE, e nao a validade de um QR.
         *
         * Depois dele a varredura expira a linha em vez de deixar uma intencao
         * pendente para sempre. E curto de proposito: uma maquininha que ficou
         * pedindo cartao por vinte minutos ja foi esquecida em cima do balcao, e
         * manter a cobranca viva impede o garcom de cobrar de outro jeito.
         */
        expiresAt: new Date(Date.now() + TERMINAL_EXPIRES_MIN * 60_000),
      },
      select: { id: true },
    });
    return { chargeId: created.id };
  }

  /**
   * FASE 2 DA MAQUININHA — a ordem sai, e ela NAO devolve "pago".
   *
   * Esta e a diferenca que separa este trilho dos outros dois. O POST devolve
   * "a maquininha recebeu"; entre isso e o dinheiro existe uma pessoa
   * procurando o cartao na carteira. Um retorno `paid` daqui seria invencao —
   * e a tela do garcom, que confia no retorno, mandaria a cozinha comecar.
   *
   * CONVERGE SEM REDE quando ja ha intencao: uma segunda chamada (duplo toque,
   * retentativa de rede, recibo de idempotencia reexecutado) consulta em vez de
   * criar. Criar de novo acenderia a maquininha duas vezes para a mesma conta,
   * e o cliente encostaria o cartao nas duas achando que a primeira falhou.
   */
  async sendTerminalIntent(
    user: JwtPayload,
    chargeId: string,
  ): Promise<TerminalChargeView | TerminalOrderChargeView> {
    /*
     * A mesma assercao das outras fases 2: falar com a rede de dentro de uma
     * transacao aberta segura a conexao do Postgres pelo tempo do timeout do
     * provedor, e o defeito so aparece sob carga — pool esgotado, na hora do
     * rush. Falhar aqui nomeia a fase errada em vez de esperar a producao
     * explicar.
     */
    if (this.prisma.hasAmbientTransaction()) {
      throw new Error('PAYMENT_TERMINAL_INTENT_INSIDE_TRANSACTION');
    }

    const charge = await this.getCharge(user, chargeId);
    if (charge.rail !== PaymentChargeRail.TERMINAL) {
      throw new BadRequestException('Esta cobranca nao e de maquininha.');
    }
    if (ehCobrancaOrders(charge)) {
      return this.orders().dispatch(
        {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          chargeId: charge.id,
        },
        user.sub,
      );
    }
    if (charge.status !== 'PENDING') {
      // Ja tem desfecho: nao volta ao provedor. O retrato derivado conta o que
      // aconteceu sem gastar uma consulta nem acender aparelho nenhum.
      return this.retratoDaMaquininha(charge);
    }
    if (charge.terminalIntentId) {
      return this.refreshTerminalCharge(user, chargeId);
    }

    const provedor = await this.resolveTerminalProvider({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
    });
    this.exigirMesmaConta(charge, provedor, {
      code: 'TERMINAL_ACCOUNT_CHANGED',
      message:
        'A conta de recebimento desta filial mudou depois que a cobranca foi aberta. Cancele e cobre de novo.',
    });

    const intencao = await provedor.createIntent({
      deviceId: this.aparelhoDaCobranca(charge),
      // CENTAVOS, inteiro, sem conversao. Ver o cabecalho do adapter: este
      // endpoint nao usa a mesma unidade do resto do provedor.
      amountCents: charge.amountCents,
      kind: charge.terminalKind === 'debit' ? 'debit' : 'credit',
      installments: charge.installments ?? 1,
      externalReference: charge.id,
      idempotencyKey: charge.id,
      printReceipt: true,
    });

    const atualizada = await this.prisma.paymentCharge.update({
      where: {
        tenantId_branchId_id: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
        },
      },
      data: { terminalIntentId: intencao.intentId },
    });
    return this.retratoDaMaquininha(atualizada, intencao.state);
  }

  /**
   * O POLL DA TELA — consulta a intencao e, quando ela terminou, deixa o
   * caminho de liquidacao que ja existe fazer o resto.
   *
   * Repare no que este metodo NAO faz: ele nao decide "pago". Ele grava o id do
   * PAGAMENTO na linha e chama `settleIfPaid`, que consulta o pagamento de
   * verdade com a credencial da conta e so entao move dinheiro. A intencao diz
   * "a maquininha terminou"; quem diz "o dinheiro entrou" e a consulta ao
   * pagamento, pelo mesmo caminho autoritativo do Pix.
   *
   * Isso nao e cerimonia: `FINISHED` na intencao e o aparelho relatando o que
   * ele viu na tela dele. Entre aquilo e o credito na conta ainda ha o emissor.
   */
  async refreshTerminalCharge(
    user: JwtPayload,
    chargeId: string,
  ): Promise<TerminalChargeView | TerminalOrderChargeView> {
    const charge = await this.getCharge(user, chargeId);
    if (charge.rail !== PaymentChargeRail.TERMINAL) {
      throw new BadRequestException('Esta cobranca nao e de maquininha.');
    }
    if (ehCobrancaOrders(charge)) {
      // A porta da tela da convergencia unica (secao 6.2).
      return this.orders().converge(
        {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          chargeId: charge.id,
        },
        { force: false, source: 'screen', userId: user.sub },
      );
    }
    if (!charge.terminalIntentId || charge.status !== 'PENDING') {
      return this.retratoDaMaquininha(charge);
    }

    const provedor = await this.resolveTerminalProvider({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
    });
    const intencao = await provedor.consultIntent(charge.terminalIntentId);

    if (intencao.state === 'FINISHED' && intencao.paymentId) {
      const comPagamento = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          providerChargeId: intencao.paymentId,
          cardBrand: intencao.card.brand ?? undefined,
          cardLast4: intencao.card.last4 ?? undefined,
          authorizationCode: intencao.card.authorizationCode ?? undefined,
        },
      });
      const liquidada = await this.settleIfPaid(comPagamento);
      return this.retratoDaMaquininha(liquidada, 'FINISHED');
    }

    if (intencao.state === 'ERROR' || intencao.state === 'CANCELED') {
      /*
       * FATO GRAVADO, e nao excecao. O emissor recusou, ou alguem cancelou na
       * propria maquininha; nos dois casos a conta volta a poder ser cobrada de
       * outro jeito, e e a linha fechada que libera isso — enquanto ela
       * estivesse PENDING, o garcom nao conseguiria nem passar de novo nem
       * anotar o pagamento a mao.
       */
      const fechada = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          status: intencao.state === 'ERROR' ? 'FAILED' : 'CANCELLED',
          settleError:
            intencao.state === 'ERROR'
              ? `TERMINAL_DECLINED:${intencao.declineReason ?? 'GENERIC'}`
              : null,
          cardBrand: intencao.card.brand ?? undefined,
          cardLast4: intencao.card.last4 ?? undefined,
        },
      });
      return this.retratoDaMaquininha(fechada, intencao.state);
    }

    // Ainda em voo. A linha nao muda: nada aconteceu que valha escrever.
    return this.retratoDaMaquininha(charge, intencao.state);
  }

  /**
   * CANCELAR — e o veredito de tres valores existe por causa da corrida.
   *
   * O garcom toca "cancelar" no mesmo segundo em que o cliente encosta o
   * cartao. Quem chega primeiro decide, e nao somos nos.
   *
   * `ALREADY_PAID` NAO E ERRO: e a informacao mais valiosa que esta chamada
   * pode devolver. Tratar como falha faria a tela dizer "nao foi possivel
   * cancelar", o garcom cobraria de novo, e a conta receberia dois pagamentos —
   * um deles descoberto so no extrato.
   */
  async cancelTerminalCharge(
    user: JwtPayload,
    chargeId: string,
  ): Promise<
    | (TerminalChargeView & { verdict: PointCancelVerdict })
    | (TerminalOrderChargeView & { verdict: TerminalOrderCancelVerdict })
  > {
    const charge = await this.getCharge(user, chargeId);
    if (charge.rail !== PaymentChargeRail.TERMINAL) {
      throw new BadRequestException('Esta cobranca nao e de maquininha.');
    }
    if (ehCobrancaOrders(charge)) {
      return this.orders().cancel(
        {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          chargeId: charge.id,
        },
        user.sub,
      );
    }
    /*
     * "NADA EM VOO" TEM DOIS DESFECHOS, E CHAMA-LOS PELO MESMO NOME ERA O ERRO.
     *
     * `CANCELED` chega na tela como "cancelado, nada foi debitado". Dizer isso
     * de uma cobranca PAID ou SETTLED afirma ao operador que o cliente NAO
     * pagou quando o dinheiro ja entrou na conta da filial — e ele libera o
     * pedido e cobra de novo, ou solta a mesa sem baixar a comanda.
     *
     * E o desfecho errado que o criterio de reversao do cartao nomeia com
     * todas as letras ("uma recusa aparecer como aprovacao, ou vice-versa"), e
     * ele e PIOR que a venda perdida: ninguem procura o que a tela ja deu por
     * resolvido.
     *
     * `ALREADY_PAID` existe no veredito justamente para isto, e o ramo da
     * corrida logo abaixo — o provedor respondendo que perdemos a disputa — ja
     * o usa. O estado DURAVEL da linha merece a mesma resposta que a corrida:
     * a diferenca entre os dois e so QUANDO soubemos, nunca O QUE aconteceu.
     */
    if (charge.status === 'PAID' || charge.status === 'SETTLED') {
      return {
        ...this.retratoDaMaquininha(charge),
        verdict: 'ALREADY_PAID',
      };
    }
    if (charge.status !== 'PENDING' || !charge.terminalIntentId) {
      // Aqui `CANCELED` e honesto, e agora so aqui: a linha esta fechada sem
      // dinheiro (CANCELLED, EXPIRED, FAILED) ou a intencao nunca saiu.
      return {
        ...this.retratoDaMaquininha(charge),
        verdict: 'CANCELED',
      };
    }

    const provedor = await this.resolveTerminalProvider({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
    });
    const veredito = await provedor.cancelIntent({
      deviceId: this.aparelhoDaCobranca(charge),
      intentId: charge.terminalIntentId,
    });

    if (veredito === 'ALREADY_PAID') {
      // Perdemos a corrida, e o certo agora e LIQUIDAR — nao reabrir a conta.
      const view = await this.refreshTerminalCharge(user, chargeId);
      return { ...view, verdict: veredito };
    }

    if (veredito === 'CANCELED') {
      const fechada = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { status: 'CANCELLED' },
      });
      return {
        ...this.retratoDaMaquininha(fechada, 'CANCELED'),
        verdict: veredito,
      };
    }

    /*
     * `UNKNOWN` — a linha fica ABERTA, e essa e a unica resposta honesta.
     *
     * Fecha-la afirmaria que nao houve pagamento, quando o que aconteceu foi a
     * nossa conexao cair. Se o cliente tiver pago, existiria dinheiro na conta
     * do lojista sem cobranca correspondente — e ninguem procura o que nao esta
     * registrado. Aberta, a proxima consulta (ou a varredura) converge.
     */
    return {
      ...this.retratoDaMaquininha(charge),
      verdict: veredito,
    };
  }

  /**
   * O RETRATO PARA A TELA — e por que o estado da intencao NAO virou coluna.
   *
   * `ON_TERMINAL` e `PROCESSING` existem para a tela escolher entre "peca para
   * o cliente encostar o cartao" e "autorizando"; eles duram segundos e nao
   * respondem nenhuma pergunta depois. Gravar isso seria uma coluna escrita a
   * cada poll, que envelhece no instante seguinte e que alguem um dia leria
   * como verdade duravel.
   *
   * O que E duravel ja esta em `status`, e e dele que este retrato deriva
   * quando nao ha consulta viva. `estadoAoVivo` entra so quando alguem acabou
   * de perguntar ao provedor.
   */
  private retratoDaMaquininha(
    /*
     * Os NOVE campos que este retrato le, e nao `PaymentCharge` inteiro.
     *
     * Nao e preciosismo de tipo: `settleIfPaid` devolve a linha por caminhos
     * diferentes, e um deles alarga `status` para `string`. Exigir o tipo
     * completo aqui obrigaria um `as` na chamada — e um `as` num caminho de
     * dinheiro e exatamente onde ninguem quer descobrir, depois, que o objeto
     * nao era o que o tipo dizia. Pedir so o que se le tambem deixa obvio, para
     * quem revisa, que este metodo nao decide nada: ele nao tem acesso a nada
     * com que decidir.
     */
    charge: {
      id: string;
      status: string;
      amountCents: number;
      installments: number | null;
      terminalKind: string | null;
      terminalIntentId: string | null;
      terminalDeviceId: string | null;
      cardBrand: string | null;
      cardLast4: string | null;
      authorizationCode: string | null;
    },
    estadoAoVivo?: PointIntentState,
  ): TerminalChargeView {
    const derivado: PointIntentState =
      charge.status === 'PAID' || charge.status === 'SETTLED'
        ? 'FINISHED'
        : charge.status === 'FAILED'
          ? 'ERROR'
          : charge.status === 'CANCELLED' || charge.status === 'EXPIRED'
            ? 'CANCELED'
            : charge.terminalIntentId
              ? 'ON_TERMINAL'
              : 'OPEN';

    return {
      chargeId: charge.id,
      state: estadoAoVivo ?? derivado,
      amountCents: charge.amountCents,
      kind: charge.terminalKind === 'debit' ? 'debit' : 'credit',
      installments: charge.installments ?? 1,
      // `SETTLED` e o unico estado em que o dinheiro ja entrou na comanda.
      // `PAID` significa "o provedor confirmou" e ainda nao virou lancamento —
      // a diferenca importa para a tela nao dizer "pronto" cedo demais.
      settled: charge.status === 'SETTLED',
      deviceLabel: charge.terminalDeviceId ?? '',
      card:
        charge.cardBrand || charge.cardLast4 || charge.authorizationCode
          ? {
              brand: charge.cardBrand,
              last4: charge.cardLast4,
              authorizationCode: charge.authorizationCode,
            }
          : null,
    };
  }

  /**
   * FASE 1 DO CARTAO — a intencao duravel, SEM UMA CHAMADA DE REDE.
   *
   * A metade que pode viver dentro da transacao do pedido: trava a linha do
   * ticket, confere valor e parcelas, e grava (ou reencontra) a cobranca
   * `PENDING` no trilho `CARD`. Nao ha blob nenhum aqui — a fase 1 nem toca no
   * cartao cifrado, e por isso ela pode ser gravada, replicada e auditada sem
   * nenhuma pergunta de escopo PCI.
   *
   * ELA RODA NA TRANSACAO DE QUEM CHAMA. `PrismaService` roteia todo acesso
   * para a unidade de trabalho ambiente (ver `transactionContext`), entao a
   * cobranca e o ticket fecham juntos ou nao existiram — que e a unica ordem
   * aceitavel. Cobranca sem ticket e dinheiro sem dono; ticket de cartao sem
   * cobranca e comida sem dinheiro.
   *
   * DEVOLVE SO O ID, pelo mesmo motivo de `reservePixChargeWithin`: no instante
   * do commit esta linha ainda nao sabe se o cartao passou, e congelar esse
   * objeto como recibo devolveria "nao pago" para sempre em todo replay.
   */
  async reserveTicketCardCharge(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
    amountCents: number;
    installments: number;
  }): Promise<{ chargeId: string }> {
    /*
     * O EMISSOR ANTES DE QUALQUER ESCRITA — e ele e resolvido AQUI, na fase 1,
     * mesmo quem cobra sendo a fase 2.
     *
     * A alternativa seria gravar a intencao primeiro e descobrir na fase 2 que
     * a filial nao tem conta vinculada. O cliente teria escolhido a comida,
     * montado o pedido e digitado o cartao para receber um 503 no ultimo toque
     * — e a linha PENDING ficaria no banco esperando uma cobranca que nunca vai
     * acontecer, ate a varredura expirar. Falhar aqui custa um pedido que nao
     * comecou; falhar la custa um cliente que ja tinha ido embora.
     *
     * Isto NAO abre chamada de rede: `for()` resolve credencial e monta o
     * cliente, sem falar com o provedor. A regra das duas fases continua
     * intacta — quem toca a rede e `chargeReservedCard`, depois do commit.
     */
    const emissor = await this.resolveCardIssuer({
      tenantId: input.tenantId,
      branchId: input.branchId,
    });
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }
    if (!Number.isInteger(input.installments) || input.installments < 1) {
      throw new BadRequestException('Numero de parcelas invalido.');
    }

    // CAS do ticket, igual ao Pix: trava a LINHA e so entao reavalia. Dentro da
    // transacao que acabou de criar o ticket isto e barato (a linha ja e
    // nossa); fora dela, e o que impede o aceite de committar entre o SELECT e
    // o INSERT e a cobranca nascer orfa de decisao.
    const travado = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id"
      FROM "PublicOrderTicket"
      WHERE "id" = ${input.ticketId}
        AND "tenantId" = ${input.tenantId}
        AND "branchId" = ${input.branchId}
      FOR UPDATE
    `);
    if (travado.length === 0) {
      throw new NotFoundException('Pedido nao encontrado.');
    }

    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        id: input.ticketId,
        tenantId: input.tenantId,
        branchId: input.branchId,
      },
      select: { id: true, status: true, totalCents: true, expiresAt: true },
    });
    if (!ticket) throw new NotFoundException('Pedido nao encontrado.');
    if (ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW) {
      throw new ConflictException('Este pedido ja foi revisado.');
    }
    if (input.amountCents !== ticket.totalCents) {
      // O produtor DESMENTE em voz alta: pre-pagamento parcial no cartao nao
      // tem onde guardar o resto — nao existe conta nem saldo devedor que
      // alguem possa cobrar depois.
      throw new BadRequestException(
        `Pre-pagamento tem de ser o total do pedido (${ticket.totalCents}), e veio ${input.amountCents}.`,
      );
    }

    /*
     * UMA COBRANCA VIVA POR TICKET — e aqui isso vale o dobro do que vale no
     * Pix. Dois QRs sao dois pagamentos que o cliente PODE evitar fazer; duas
     * cobrancas de cartao sao duas faturas que ele so descobre no extrato.
     */
    const ativa = await this.prisma.paymentCharge.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        publicOrderTicketId: input.ticketId,
        /*
         * A BUSCA NAO FILTRA POR PROVEDOR — e isso e uma correcao, nao um
         * esquecimento. Enquanto existia um trilho so,
         * aqui era inofensivo. Com o segundo trilho ele vira risco de COBRAR
         * DUAS VEZES: a cobranca viva emitida no Mercado Pago ficaria invisivel
         * para esta consulta, o sistema concluiria que nao ha nenhuma e criaria
         * outra. O cliente veria dois QR validos para a mesma conta.
         *
         * A identidade de "cobranca ativa deste alvo" e o alvo mais o status.
         * Quem emitiu nao entra nela.
         */
        status: { in: STATUS_DE_COBRANCA_VIVA },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (ativa) {
      if (ativa.status === PaymentChargeStatus.DISPUTED) {
        throw new ConflictException(COBRANCA_EM_DISPUTA_MESSAGE);
      }
      if (ativa.rail !== PaymentChargeRail.CARD) {
        // O cliente ja tem um QR vivo para este pedido. Cobrar o cartao por
        // cima seria a dupla cobranca pela porta dos fundos.
        throw new ConflictException(
          'Ja existe uma cobranca ativa para este pedido em outra forma de pagamento.',
        );
      }
      if (ativa.amountCents !== input.amountCents) {
        throw new ConflictException(
          'Ja existe uma cobranca de cartao ativa para este pedido com outro valor.',
        );
      }
      return { chargeId: ativa.id };
    }

    const created = await this.prisma.paymentCharge.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        // `billId` nulo: a invariante do banco exige exatamente um alvo, e o
        // alvo desta cobranca e o ticket ate alguem aceitar.
        publicOrderTicketId: input.ticketId,
        /*
         * O PROVEDOR E A CONTA SAEM DO EMISSOR, e nao de literais.
         *
         * `provider: 'pagseguro'` estava cravado aqui, e `environment` saia do
         * ConfigService do processo. Duas afirmacoes sobre DINHEIRO escritas
         * sem ninguem perguntar de quem era a conta — e as duas continuariam
         * verdes em todo teste, porque cada teste isolado passava: o codigo
         * estava certo, a conta e que era uma so.
         *
         * `accountRef` fecha o laco: a linha guarda para QUAL conta esta
         * cobranca vai, o que transforma "cada um recebe o seu" de uma
         * afirmacao sobre o codigo numa asserção sobre o dado.
         */
        provider: emissor.provider,
        environment: emissor.environment,
        accountRef: emissor.accountRef,
        rail: PaymentChargeRail.CARD,
        amountCents: input.amountCents,
        installments: input.installments,
        status: 'PENDING',
        createdBy: 'public-store',
        /*
         * O PRAZO AQUI NAO E UM QR QUE VENCE — e a janela em que a fase 2 ainda
         * pode acontecer. Depois dela a varredura de conciliacao expira a linha
         * em vez de deixar uma cobranca de cartao pendente para sempre; e ela
         * nunca ultrapassa o prazo do ticket, porque cobrar por um pedido que
         * ja expirou e estorno garantido.
         */
        expiresAt: new Date(
          Math.min(
            Date.now() + CHARGE_EXPIRES_MIN * 60_000,
            ticket.expiresAt.getTime(),
          ),
        ),
      },
      select: { id: true },
    });
    return { chargeId: created.id };
  }

  /**
   * FASE 2 DO CARTAO — a unica parte que ve o blob, e ela acontece DEPOIS DO
   * COMMIT.
   *
   * O blob cifrado entra por parametro, atravessa e sai para o provedor. Ele
   * nao e gravado, nao e logado, nao entra no journal de idempotencia (o
   * `canonicalIdempotencyRequest` do pedido publico o remove) e nao sobra em
   * lugar nenhum depois desta chamada. E isso que mantem a empresa FORA do
   * escopo PCI-DSS.
   *
   * TRES DESFECHOS, e nenhum deles e "excecao para tudo":
   *
   *  - `paid`: o provedor confirmou captura. A linha vira PAID e o dinheiro
   *    segue o MESMO caminho do Pix — migra para a `Bill` no aceite e liquida
   *    como `PaymentMethod.CARD_ONLINE`;
   *  - `declined`: o emissor disse nao. E FATO, nao falha: a linha vira FAILED
   *    com o retrato do cartao, e quem chama traduz em 402. Gravar isso como
   *    excecao apagaria QUAL cartao foi recusado, que e a unica coisa que o
   *    suporte consegue usar depois;
   *  - `unknown`: HTTP fora do ar, corpo ilegivel, timeout. A linha fica
   *    PENDING e ninguem afirma nada — dizer "recusado" aqui seria mentir para
   *    um cliente que pode ter sido cobrado.
   *
   * IDEMPOTENTE PELA LINHA, e nao pela chave HTTP: uma cobranca que ja esta
   * PAID ou FAILED nao volta ao provedor. Duas requisicoes simultaneas com o
   * mesmo `clientRequestId` convergem para o mesmo `chargeId` e, no pior caso,
   * batem na mesma `x-idempotency-key` do PagBank, que dedupe do lado de la.
   */
  async chargeReservedCard(input: {
    tenantId: string;
    branchId: string;
    chargeId: string;
    /*
     * O NOME IMPRESSO NO CARTAO NAO ESTA MAIS AQUI, e a ausencia e o ponto.
     *
     * Ate a migracao para Secure Fields, esta funcao recebia `holderName` e o
     * repassava ao provedor — o nome do PEDIDO, na verdade, porque o nome do
     * portador entrava no cifrador dentro do navegador e nao existia deste
     * lado. Era um dado de portador atravessando o nosso processo para nada.
     *
     * Agora o SDK do provedor recebe o nome do titular junto dos campos que ele
     * ja le de dentro dos iframes dele, e o token sai com tudo dentro. Um
     * parametro a menos aqui e um campo a menos na fronteira do escopo PCI.
     */
    /**
     * O TOKEN DE USO UNICO emitido no navegador. Opaco: nao e lido, nao e
     * recortado, nao e gravado.
     *
     * O parametro que existia aqui era `encryptedCard`, um blob que o SDK do
     * PagBank produzia a partir dos digitos que os NOSSOS inputs seguravam. A
     * troca por token nao e cosmetica: com Secure Fields o numero do cartao nao
     * passa nem pelo JavaScript da loja, entao a garantia deixa de ser sobre o
     * comportamento do nosso codigo e passa a ser sobre a arquitetura.
     */
    cardToken: string;
    /** Bandeira como o provedor a nomeia. Vem do SDK, a partir do BIN. */
    paymentMethodId: string;
    /** Emissor, quando o SDK resolve. Ausencia e legitima e nao bloqueia. */
    issuerId?: string | null;
    /** E-mail do pagador, quando o cliente informou. */
    payerEmail?: string | null;
    /** Proven wallet ownership, bound again to the charge's frozen merchant. */
    resolveSavedCustomer?: () => Promise<{
      customerId: string;
      accountRef: string;
      environment: 'sandbox' | 'production';
      payerEmail: string;
      paymentMethodId: string;
      issuerId: string | null;
    }>;
    /** CPF do titular, so digitos, quando informado. */
    payerDocument?: string | null;
    /**
     * Nome de quem fez o PEDIDO — nunca o do titular do cartao. Ver `buyerName`
     * na porta: o nome do titular foi retirado deste caminho de proposito, e
     * traze-lo de volta desfaria a decisao explicada logo acima.
     */
    buyerName?: string | null;
    /**
     * Nome impresso no cartao — SO para o PagBank, que exige
     * `card.holder.name` ao lado do blob cifrado. O Mercado Pago o recebe na
     * tokenizacao e o navegador dele nao manda este campo.
     */
    holderName?: string | null;
    /** Perfil de dispositivo do navegador. Opaco aqui. Ver a porta. */
    deviceId?: string | null;
    /** O que esta sendo comprado, para a analise de risco. Ver a porta. */
    items?: ReadonlyArray<{
      title: string;
      quantity: number;
      unitPriceCents: number;
    }>;
    /** Telefone de quem fez o PEDIDO, digitos com DDD. Ver a porta. */
    buyerPhone?: string | null;
    /**
     * IP de onde saiu o pedido. ATRAVESSA E NAO FICA — este servico nao o
     * grava; o produto guarda apenas o hash com sal por filial. Ver a porta.
     */
    buyerIp?: string | null;
    /** O que o cliente vai ler na fatura do cartao. Ver a porta. */
    statementDescriptor?: string | null;
    description?: string;
  }): Promise<
    | { outcome: 'paid'; chargeId: string }
    | {
        outcome: 'declined';
        chargeId: string;
        customerMessage: string;
        /** O motivo fechado que vai no 402 (ver `CardRefusalReason`). */
        cardRefusalReason: CardRefusalReason;
      }
    | {
        /**
         * O EMISSOR QUER AUTENTICAR O PORTADOR antes de decidir.
         *
         * Nao e pago, nao e recusado e nao e "desconhecido": e um pedido de
         * acao, com endereco. Sem este desfecho proprio ele cairia em
         * `unknown`, a cobranca ficaria PENDING e o cliente esperaria para
         * sempre um desafio que ninguem desenhou — perder a venda em silencio,
         * sem erro para investigar e sem dinheiro.
         */
        outcome: 'challenge';
        chargeId: string;
        challenge: CardOnlineChallenge;
      }
    | { outcome: 'unknown'; chargeId: string }
  > {
    /*
     * A ASSERCAO QUE TRANSFORMA A REGRA DAS DUAS FASES EM ESTRUTURA.
     *
     * Chamar o provedor de dentro de uma transacao aberta segura a conexao do
     * Postgres pelo tempo do timeout do PSP — e nada quebra em teste nenhum,
     * porque o defeito so aparece sob carga, como pool esgotado, na hora do
     * rush. Falhar aqui nomeia a fase errada em vez de esperar a producao
     * explicar.
     */
    if (this.prisma.hasAmbientTransaction()) {
      throw new Error('PAYMENT_CARD_CHARGE_INSIDE_TRANSACTION');
    }

    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        id: input.chargeId,
        tenantId: input.tenantId,
        branchId: input.branchId,
      },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    if (charge.rail !== PaymentChargeRail.CARD) {
      throw new BadRequestException('Esta cobranca nao e de cartao.');
    }
    // Convergencia sem rede: quem ja tem desfecho nao volta ao provedor.
    if (charge.status === 'PAID' || charge.status === 'SETTLED') {
      return { outcome: 'paid', chargeId: charge.id };
    }
    if (hasPaymentAccountMismatch(charge)) {
      throw new PaymentAccountMismatchError();
    }
    if (hasPaymentMethodUnresolved(charge)) {
      throw new PaymentMethodUnresolvedError();
    }
    if (charge.status === 'FAILED') {
      return {
        outcome: 'declined',
        chargeId: charge.id,
        customerMessage: CARD_DECLINED_FALLBACK_MESSAGE,
        // O motivo da recusa que JA aconteceu, lido do marcador gravado
        // naquela vez — sem rede, como o resto deste ramo.
        cardRefusalReason: cardRefusalReasonOf(charge.settleError) ?? 'GENERIC',
      };
    }
    if (charge.status !== 'PENDING') {
      throw new ConflictException('Esta cobranca nao esta mais aberta.');
    }
    /*
     * PENDING COM MARCADOR DE VALOR TAMBEM CONVERGE SEM REDE.
     *
     * A linha ja passou pela fase 2: o provedor CAPTUROU (com valor divergente
     * ou ilegivel), o id dele esta gravado e a campainha tocou. Voltar ao
     * provedor com a mesma `idempotencyKey` so repete o retrato — e um reenvio
     * com token ou corpo diferentes pode virar conflito de idempotencia, que
     * chega como erro generico e este metodo leria como `unknown` de rede,
     * mascarando "dinheiro ja capturado" como "provedor fora do ar". Quem
     * reconsulta e a varredura, pelo trilho do cartao
     * (`resolveAuthoritativeProvider`), e e ela que liquida quando o valor
     * conferir — e limpa o marcador ao liquidar.
     */
    if (isAmountUnverifiedMarker(charge.settleError)) {
      return { outcome: 'unknown', chargeId: charge.id };
    }

    /*
     * O EMISSOR DESTA LINHA, resolvido pelo escopo — e nao pelo processo.
     *
     * A cobranca ja guarda `provider` e `accountRef` desde a fase 1; o registry
     * devolve o cliente amarrado a MESMA conta. Se o vinculo tiver sido
     * revogado entre a reserva e agora, a recusa vem daqui, tipada, antes de
     * qualquer byte sair — que e melhor do que um 401 no meio da cobranca.
     */
    const emissor = await this.resolveCardIssuer({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
    });
    // O comentario acima dizia que o registry devolve "a MESMA conta". Ele
    // devolve a conta da filial AGORA, que nao e a mesma coisa — ver
    // `exigirMesmaConta`.
    this.exigirMesmaConta(charge, emissor, {
      code: 'CARD_ACCOUNT_CHANGED',
      message:
        'A conta de recebimento desta filial mudou depois que a cobranca foi reservada. Cancele e gere outra.',
    });

    let result;
    try {
      const savedCustomer = await input.resolveSavedCustomer?.();
      if (
        savedCustomer &&
        (savedCustomer.accountRef !== emissor.accountRef ||
          savedCustomer.environment !== emissor.environment)
      )
        throw new PaymentAccountMismatchError();
      result = await emissor.createCardCharge({
        referenceId: charge.id,
        amountCents: charge.amountCents,
        cardToken: input.cardToken,
        paymentMethodId:
          savedCustomer?.paymentMethodId ?? input.paymentMethodId,
        issuerId: savedCustomer
          ? savedCustomer.issuerId
          : (input.issuerId ?? null),
        installments: charge.installments ?? 1,
        /*
         * O E-MAIL DO PAGADOR, e o que fazer quando nao ha um.
         *
         * O provedor EXIGE o campo. Quando o cliente nao informou, o que sobra
         * e um endereco nosso — e isso tem um custo real que vale escrever:
         * antifraude usa o e-mail como sinal, e um valor constante para todos
         * os pedidos e o sinal mais pobre possivel. A alternativa seria
         * inventar um endereco por pedido, que e pior: cria caixas que nao
         * existem e polui a reputacao do dominio. Constante e honesto: nao
         * afirma nada sobre o cliente.
         */
        payerEmail:
          savedCustomer?.payerEmail ??
          (input.payerEmail?.trim() || PAGADOR_SEM_EMAIL),
        ...(savedCustomer ? { payerCustomerId: savedCustomer.customerId } : {}),
        payerDocument: input.payerDocument ?? null,
        buyerName: input.buyerName ?? null,
        ...(input.holderName ? { holderName: input.holderName } : {}),
        buyerPhone: input.buyerPhone ?? null,
        buyerIp: input.buyerIp ?? null,
        statementDescriptor: input.statementDescriptor ?? null,
        deviceId: input.deviceId ?? null,
        ...(input.items?.length ? { items: input.items } : {}),
        ...(input.description ? { description: input.description } : {}),
        idempotencyKey: charge.id,
      });
    } catch (error) {
      if (
        error instanceof PaymentAccountMismatchError ||
        error instanceof PaymentMethodUnresolvedError
      ) {
        const methodUnresolved = error instanceof PaymentMethodUnresolvedError;
        const current = await this.recordPaymentAccountMismatch(
          charge,
          methodUnresolved
            ? PAYMENT_METHOD_UNRESOLVED_MARKER
            : PAYMENT_ACCOUNT_MISMATCH_MARKER,
        );
        if (hasPaymentAccountMismatch(current))
          throw new PaymentAccountMismatchError();
        if (hasPaymentMethodUnresolved(current))
          throw new PaymentMethodUnresolvedError();
        if (current.status === 'PAID' || current.status === 'SETTLED') {
          return { outcome: 'paid', chargeId: current.id };
        }
        // Another writer attached a payment or ended this charge. The old
        // refusal cannot overwrite that authority or authorize another charge.
        return { outcome: 'unknown', chargeId: current.id };
      }
      /*
       * RECUSA COMPROVADA NA CRIACAO (P0 de 02/10/2026) — vira o MESMO
       * desfecho `declined` da recusa do emissor, e por isso a loja segue o
       * caminho que ja existe: o ticket e recusado por cartao nao autorizado
       * (`recusarPorCartaoNaoAutorizado`) e o cliente recebe 402 com "nada foi
       * cobrado" e as alternativas. Nenhuma cobranca nova, nenhuma chave nova.
       */
      const recusa = recusaComprovadaNaCriacao(error);
      if (recusa) {
        return this.recordCardCreationRefusal(charge, emissor, recusa);
      }
      /*
       * DESFECHO DESCONHECIDO — e a linha fica PENDING de proposito.
       *
       * Marcar FAILED aqui afirmaria ao cliente que o cartao dele nao passou,
       * quando o que aconteceu foi a nossa conexao cair; e marcar PAID seria
       * pior ainda. PENDING e a unica verdade disponivel, e e ela que a
       * varredura de conciliacao e o aceite (que exige cobranca PAGA) leem.
       */
      this.logger.warn(
        JSON.stringify({
          event: 'card_charge_unknown_outcome',
          chargeRef: opaqueOperationalRef(charge.id),
          ...safeErrorDescriptor(error),
          // Os codigos de causa do provedor em claro: sem eles um 400 vira um
          // fingerprint indecifravel e o defeito real (token? CPF? parcela?)
          // fica invisivel exatamente quando mais se precisa dele. Vao em
          // `reason` porque e um campo do allowlist do SafeStructuredLogger —
          // como array, o sanitizador os reduzia a `providerCausesCount` e o
          // codigo da causa morria de novo (aconteceu em 27/08 as 18:48).
          ...(error instanceof IntegrationAdapterError &&
          error.providerCauses?.length
            ? { reason: `provider-causes ${error.providerCauses.join(' ')}` }
            : {}),
          consequencia:
            'a cobranca fica PENDING; o aceite recusa e a conciliacao reconsulta',
        }),
      );
      return { outcome: 'unknown', chargeId: charge.id };
    }

    /*
     * O RETRATO DO CARTAO — cinco campos, e nenhum deles capaz de conter PAN.
     *
     * `cardLast4` tem CHECK no banco exigindo exatamente quatro digitos: se um
     * mapeamento futuro tentar escrever o numero inteiro aqui, o INSERT falha
     * em vez de vazar.
     */
    const portrait = {
      cardBrand: result.card.brand ?? undefined,
      cardLast4: result.card.last4 ?? undefined,
      threeDSStatus: result.card.threeDSStatus ?? undefined,
      authorizationCode: result.card.authorizationCode ?? undefined,
    };

    /*
     * A CHAVE COMPOSTA FICA INLINE EM CADA ESCRITA, e a repeticao e o preco.
     *
     * Hoista-la numa variavel (`const alvo = {...}`) enxuga quatro blocos e faz
     * `check-tenant-query-scoping` deixar de enxergar o `tenantId` — o
     * analisador e estatico e so le o literal no `where`. O gate estaria certo
     * em reclamar: o ponto dele nao e que a consulta ESTEJA escopada, e que o
     * escopo seja visivel DE ONDE ELA E FEITA, para quem revisa o diff. Uma
     * variavel a duas telas de distancia esconde exatamente o que ele existe
     * para mostrar.
     */
    if (result.outcome === 'DECLINED') {
      // O mesmo marcador higienizado da coluna, agora tambem no log: sem ele,
      // saber POR QUE o provedor recusou exigia abrir o banco de producao —
      // que foi exatamente o buraco do diagnostico de 27/08.
      this.logger.warn(
        JSON.stringify({
          event: 'card_charge_declined',
          chargeRef: opaqueOperationalRef(charge.id),
          reason: marcadorDeRecusa(result),
        }),
      );
      await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          status: 'FAILED',
          providerChargeId: result.providerChargeId,
          // O MOTIVO fica na coluna que ja existe para isso, na nossa
          // linguagem e sem o texto do provedor — que a bandeira pede para nao
          // repassar e que ajudaria quem esta testando cartao roubado.
          settleError: marcadorDeRecusa(result),
          ...portrait,
        },
      });
      return {
        outcome: 'declined',
        chargeId: charge.id,
        customerMessage:
          result.customerMessage ?? CARD_DECLINED_FALLBACK_MESSAGE,
        cardRefusalReason: 'ISSUER_DECLINED',
      };
    }

    if (result.outcome === 'CHALLENGE' && result.challenge) {
      /*
       * O DESAFIO DO EMISSOR — e a linha fica PENDING, com o id do provedor.
       *
       * Nada de `settleError` aqui, e isso e deliberado: aquela coluna quer
       * dizer "a liquidacao falhou", e nao houve liquidacao nenhuma para
       * falhar. O que aconteceu esta no retrato (`threeDSStatus`), que e onde
       * alguem vai procurar durante uma disputa de chargeback.
       *
       * Guardar `providerChargeId` e o que permite a conciliacao reconsultar e
       * convergir sozinha: se o cliente concluir o desafio, a proxima varredura
       * ve `approved` e liquida; se nao concluir, a expiracao fecha a linha. Em
       * nenhum dos dois caminhos alguem afirma algo que nao sabe.
       */
      await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { providerChargeId: result.providerChargeId, ...portrait },
      });
      return {
        outcome: 'challenge',
        chargeId: charge.id,
        challenge: result.challenge,
      };
    }

    if (result.outcome !== 'AUTHORIZED') {
      /*
       * AUTORIZADO SEM CAPTURA, ou em analise antifraude. Nao e pago e nao e
       * recusado — e um terceiro estado real do cartao, e afirmar qualquer um
       * dos dois extremos aqui seria inventar. A linha guarda o id do provedor
       * para a conciliacao conseguir reconsultar, e fica PENDING.
       */
      await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { providerChargeId: result.providerChargeId, ...portrait },
      });
      return { outcome: 'unknown', chargeId: charge.id };
    }

    /*
     * O VALOR CAPTURADO TEM DE SER O VALOR COBRADO — a mesma recusa fechada do
     * Pix, e ela nao existia aqui.
     *
     * Ate 02/09/2026 este ponto lia so o verbo: `AUTHORIZED` virava PAID com
     * `charge.amountCents`, e `releaseAfterPayment` soltava o pedido retido
     * para producao. `result.paidCents` — que o adapter preenche da resposta
     * real do provedor — nunca era lido. Um cartao capturado em 10 centavos
     * liberava um pedido de 5.000 (achado CACE-MONEY-03).
     *
     * Divergencia ou valor ilegivel: a linha NAO vira PAID, guarda o id do
     * provedor e o retrato (para a conciliacao reconsultar e para a disputa
     * ter onde olhar), carimba `settleError` com o mesmo marcador que o Pix
     * usa — o reconciliador e `attentionOf` ja o leem como AMOUNT_UNVERIFIED
     * —, toca a campainha e devolve `unknown`: para a loja, "processando"; o
     * aceite exige cobranca PAGA e recusa; a varredura reconsulta. Nada de
     * `paid` (mentira que libera comida) nem `declined` (mentira que faz o
     * cliente pagar de novo com dinheiro ja capturado).
     */
    const recusa = recusaDeValor(charge.amountCents, result.paidCents, 'card');
    if (recusa) {
      this.logger.warn(
        JSON.stringify({
          event: recusa.event,
          chargeRef: opaqueOperationalRef(charge.id),
          expectedCents: charge.amountCents,
          paidCents: result.paidCents ?? null,
        }),
      );
      // Linha que JA carrega marcador de valor nao chega aqui: a convergencia
      // sem rede la em cima a devolve antes de falar com o provedor. Entao
      // esta escrita e sempre a primeira — nao ha "mesmo marcador de novo".
      const presa = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          providerChargeId: result.providerChargeId,
          settleError: recusa.marker.slice(0, 500),
          ...portrait,
        },
      });
      await this.avisarDinheiroPreso(presa, recusa.marker);
      return { outcome: 'unknown', chargeId: charge.id };
    }

    await this.prisma.paymentCharge.update({
      where: {
        tenantId_branchId_id: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
        },
      },
      data: {
        status: 'PAID',
        paidAt: new Date(),
        providerChargeId: result.providerChargeId,
        // Mesma regra do Pix: so o que o provedor AFIRMOU. Derivar o liquido de
        // uma taxa que nao veio gravaria "nada foi retido" — e no cartao a taxa
        // e maior e varia por parcela, entao a mentira seria maior tambem.
        feeCents: result.feeCents ?? undefined,
        netCents:
          result.feeCents == null
            ? undefined
            : charge.amountCents - result.feeCents,
        settlementDate: result.settlementDateIso
          ? new Date(result.settlementDateIso)
          : undefined,
        ...portrait,
      },
    });

    /*
     * O CARTAO PAGO TAMBEM ENTREGA O PEDIDO A LOJA — e sem esta chamada ele
     * nao entregava.
     *
     * O DEFEITO, e ele nasceu com a retencao. `releaseAfterPayment` foi
     * plugado em `settleIfPaidWithinTenant`, que e por onde o PIX passa: o
     * webhook e a varredura consultam, a linha vira PAID ali, e o hub avisa a
     * loja. O cartao NAO passa por la — ele marca PAID direto, aqui, porque a
     * resposta da cobranca ja e a prova. Resultado: numa filial com
     * `publicOrderPaymentFirst` ligado, o pedido de cartao era cobrado, o
     * dinheiro entrava, e o ticket ficava retido ate expirar. O cliente pagava
     * e a comida nunca comecava.
     *
     * Nao apareceu em teste porque a combinacao e nova dos dois lados: a
     * retencao entrou ontem e o cartao so agora foi ligado. As duas metades
     * estavam certas sozinhas.
     *
     * `await` e o hub NUNCA propaga erro (ver `PublicOrderReleaseHub`): uma
     * falha ao acender a fila nao pode desfazer uma cobranca ja capturada.
     */
    if (charge.publicOrderTicketId) {
      await this.publicOrderRelease?.releaseAfterPayment({
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        ticketId: charge.publicOrderTicketId,
      });
    }
    return { outcome: 'paid', chargeId: charge.id };
  }

  /**
   * QUEM VAI COBRAR O CARTAO DESTA FILIAL — e por que nao ha fallback aqui.
   *
   * O metodo que existia neste lugar era `requireCardEnabled()`, e ele
   * perguntava uma coisa diferente: "o PROCESSO tem `PAGSEGURO_TOKEN`?". Um
   * token global, uma conta bancaria, e `tenantId` sem aparecer nenhuma vez —
   * o mesmo furo que o Pix ja teve, e que no cartao custa mais caro porque
   * ninguem le um QR antes de digitar dezesseis digitos.
   *
   * A tentacao ao trocar o trilho e manter o antigo como rede: "se a filial
   * ainda nao vinculou, cobra pelo do sistema". Isso preservaria exatamente o
   * defeito com aparencia de compatibilidade. A filial sem conta recebe uma
   * RECUSA — e a recusa diz o que fazer, porque vincular e um clique.
   *
   * Isso nao quebra ninguem hoje: `PUBLIC_CARD_ONLINE` esta fechada por
   * BLK-CARD-001 e nenhuma filial estava cobrando cartao.
   */
  /**
   * A CONTA QUE A LINHA DECLARA TEM DE SER A CONTA QUE VAI RECEBER.
   *
   * A fase 1 grava `accountRef` da filial; a fase 2 resolve o emissor de novo,
   * pelo escopo. Entre as duas o lojista pode refazer o vinculo apontando para
   * OUTRA conta — autorizou logado na conta errada e corrigiu, por exemplo. Sem
   * esta conferencia a cobranca nasce creditando a conta nova enquanto a linha
   * (e o razao, e o relatorio, e a conciliacao) continuam dizendo a antiga.
   *
   * O dinheiro nao some: ele entra na conta errada e o sistema afirma, com
   * confianca, que entrou na certa. E o pior tipo de defeito deste trilho,
   * porque a unica coisa que o denuncia e um extrato que ninguem cruza.
   *
   * O PIX JA TINHA ESTA GUARDA; cartao e maquininha nao. A assimetria e a
   * historia deste arquivo: cada trilho escreveu a propria versao da mesma
   * pergunta e um deles sempre ficava para tras. Por isso ela mora AQUI agora,
   * em um lugar so, com o codigo de recusa vindo de quem chama — o que muda
   * entre os trilhos e a frase para o operador, nunca a regra.
   */
  private exigirMesmaConta(
    charge: { accountRef: string | null; environment: string },
    emissor: { accountRef: string; environment: string },
    recusa: { code: string; message: string },
  ): void {
    if (charge.accountRef && charge.accountRef !== emissor.accountRef) {
      throw new ConflictException(recusa);
    }
    // A mesma conta pode ser vinculada novamente em outro ambiente. A reserva
    // continua pertencendo ao ambiente original, inclusive no replay após timeout.
    if (charge.environment !== emissor.environment) {
      throw new ConflictException({
        code: recusa.code.replace('_ACCOUNT_CHANGED', '_ENVIRONMENT_CHANGED'),
        message:
          'O ambiente de pagamento desta filial mudou depois que a cobranca foi reservada. Cancele e gere outra.',
      });
    }
  }

  private async resolveCardIssuer(scope: {
    tenantId: string;
    branchId: string;
  }): Promise<CardOnlineProvider> {
    if (!this.cardProviders) {
      throw new ServiceUnavailableException({
        code: 'CARD_ONLINE_NOT_CONFIGURED',
        message: 'Cartao online nao esta configurado neste ambiente.',
      });
    }
    try {
      return this.router
        ? await this.router.cardFor(scope)
        : await this.cardProviders.for(scope);
    } catch (error) {
      if (error instanceof CardOnlineProviderUnavailableError) {
        /*
         * 503 e nao 500: a filial pode cobrar de novo em um minuto, assim que
         * alguem refizer o vinculo. O `code` viaja para a tela decidir entre
         * "vincule sua conta" e "refaca a autorizacao", que sao botoes
         * diferentes — e `NO_PUBLIC_KEY` e justamente o caso em que o lojista
         * juraria que ja vinculou, porque o Pix dele funciona.
         */
        throw new ServiceUnavailableException({
          code: error.code,
          reason: error.reason,
          message: error.message,
        });
      }
      throw error;
    }
  }

  /**
   * Emite (ou reaproveita) o QR no provedor para uma intencao ja persistida.
   *
   * Comum aos dois alvos de proposito: a chave de idempotencia e SEMPRE o id
   * da cobranca, entao retentativa depois de resposta perdida bate na mesma
   * chave no PagBank e nunca produz um segundo QR.
   */
  private async emitirQrNoProvedor(
    charge: PaymentCharge,
  ): Promise<PaymentCharge> {
    /*
     * A TERCEIRA ASSERCAO DA REGRA DAS DUAS FASES — a que faltava.
     *
     * `sendTerminalIntent` e `chargeReservedCard` ja recusavam partir de dentro
     * de uma transacao aberta, pelo motivo que os dois escrevem por extenso:
     * falar com a rede la dentro segura a conexao do Postgres pelo tempo do
     * timeout do provedor, e o defeito so aparece sob carga. O Pix era o unico
     * dos tres trilhos sem a guarda — e era justamente o que o perfil de beta
     * declarava ligado.
     *
     * A guarda nao conserta o caminho publico sozinha; quem conserta e a
     * separacao entre `reserveTicketPixCharge` e `issueTicketPixChargeQr`. Ela
     * existe para que a regressao falhe em TESTE, alto e cedo, em vez de virar
     * cobranca orfa em producao no dia de maior movimento.
     */
    if (this.prisma.hasAmbientTransaction()) {
      throw new Error('PAYMENT_PIX_CHARGE_INSIDE_TRANSACTION');
    }
    if (hasPaymentAccountMismatch(charge)) {
      throw new PaymentAccountMismatchError();
    }

    if (
      charge.status === 'PAID' ||
      (charge.providerChargeId && charge.qrText)
    ) {
      return charge;
    }

    /*
     * O NOME DE QUEM PAGA, QUANDO ELE EXISTE.
     *
     * O provedor exige `customer` e o e-mail/CNPJ vem da configuracao do
     * estabelecimento — mas o NOME e o unico campo dos tres que pode ser o do
     * pagador de verdade, e e ele que faz o dono reconhecer a linha no extrato.
     * O pedido do link tem `customerName`; a conta de mesa e anonima por
     * natureza e cai no generico do client. Uma consulta so, e apenas quando ha
     * ticket: conta de mesa nao paga por um SELECT que nao usaria.
     */
    let payerName: string | undefined;
    if (charge.publicOrderTicketId) {
      const ticket = await this.prisma.publicOrderTicket.findFirst({
        where: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.publicOrderTicketId,
        },
        select: { customerName: true },
      });
      payerName = ticket?.customerName ?? undefined;
    }

    /*
     * O EMISSOR VEM DA LINHA, e a conferencia depois nao e paranoia.
     *
     * A fase 1 gravou `provider` e `accountRef` da filial. Se entre a fase 1 e
     * a fase 2 alguem refizer o vinculo apontando para OUTRA conta — o lojista
     * autorizou logado na conta errada e corrigiu, por exemplo — o QR nasceria
     * creditando uma conta diferente da que a linha declara, e o razao passaria
     * a mentir sobre para onde o dinheiro foi.
     */
    const emissor = await this.requirePixIssuer({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
    });
    this.exigirMesmaConta(charge, emissor, {
      code: 'PIX_ACCOUNT_CHANGED',
      message:
        'A conta de recebimento desta filial mudou depois que a cobranca foi reservada. Cancele e gere outra.',
    });

    try {
      const created = await emissor.createPixCharge({
        referenceId: charge.id,
        amountCents: charge.amountCents,
        expiresAtIso: (
          charge.expiresAt ?? new Date(Date.now() + CHARGE_EXPIRES_MIN * 60_000)
        ).toISOString(),
        idempotencyKey: charge.id,
        payerName,
      });
      return await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          providerChargeId: created.providerChargeId,
          // Da RESPOSTA, e nao da credencial guardada: e o provedor dizendo
          // de quem e a conta que acabou de receber a cobranca.
          accountRef: created.accountRef,
          qrText: created.qrText,
          qrImageUrl: created.qrImageUrl,
          settleError: null,
        },
      });
    } catch (error) {
      if (error instanceof PaymentAccountMismatchError) {
        const current = await this.recordPaymentAccountMismatch(charge);
        if (hasPaymentAccountMismatch(current)) throw error;
        // Preserve the authoritative state when a webhook or parallel
        // request won the CAS. In particular, do not reject a paid ticket.
        return current;
      }
      // A resposta pode ter se perdido depois de o PagBank criar o pedido.
      // Mantemos a intencao PENDING: novo clique reutiliza a mesma chave no
      // provedor. Marcar FAILED e criar outra linha abriria overcollection.
      await this.prisma.paymentCharge.updateMany({
        where: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
          status: PaymentChargeStatus.PENDING,
          providerChargeId: charge.providerChargeId,
        },
        data: {
          settleError: safeErrorDescriptor(error).errorType,
        },
      });
      throw error;
    }
  }

  /** Replays without a card token must still return the durable refusal. */
  async assertTicketPaymentNotRefused(scope: {
    tenantId: string;
    branchId: string;
    chargeId: string;
  }): Promise<void> {
    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: scope.chargeId,
      },
    });
    if (charge && hasPaymentAccountMismatch(charge)) {
      throw new PaymentAccountMismatchError();
    }
    if (charge && hasPaymentMethodUnresolved(charge)) {
      throw new PaymentMethodUnresolvedError();
    }
  }

  /**
   * GRAVA A RECUSA COMPROVADA NA CRIACAO — com DOIS fatos, e so com eles.
   *
   * O primeiro fato e a resposta do provedor (`recusaComprovadaNaCriacao`). O
   * segundo e perguntar ao provedor, pela NOSSA referencia
   * (`external_reference = charge.id`), se existe algum pagamento desta
   * cobranca. So `null` (nenhum) autoriza o FAILED. Por que a segunda
   * pergunta, se o 400 ja recusou: um FAILED e terminal — a varredura nao
   * reconsulta FAILED e a liquidacao devolve cedo —, entao gravar FAILED sobre
   * um pagamento que nasceu numa tentativa anterior (um envio que estourou o
   * tempo do nosso lado, por exemplo) deixaria dinheiro cobrado e invisivel.
   * A busca custa uma consulta, e so no caminho raro da recusa.
   *
   * Busca que falha, ou que acha alguma coisa, devolve `unknown`: a linha fica
   * PENDING e a varredura (`reconcilePublicOrderCharge`) acha e liquida pelo
   * caminho de sempre. Nao ha decisao de dinheiro nova aqui.
   *
   * A ESCRITA E CAS, igual a `recordPaymentAccountMismatch`: so vira FAILED a
   * linha que continua PENDING, sem id do provedor e sem `paidAt`. Se outro
   * escritor chegou antes (webhook, varredura, expiracao), quem decide e ele:
   * relemos e devolvemos `paid` se ha dinheiro, `unknown` em qualquer outro
   * caso — a recusa antiga nao sobrescreve autoridade nenhuma.
   */
  private async recordCardCreationRefusal(
    charge: PaymentCharge,
    emissor: CardOnlineProvider,
    recusa: CardCreationRefusal,
  ): Promise<
    | {
        outcome: 'declined';
        chargeId: string;
        customerMessage: string;
        cardRefusalReason: CardRefusalReason;
      }
    | { outcome: 'paid'; chargeId: string }
    | { outcome: 'unknown'; chargeId: string }
  > {
    let existente: { providerChargeId: string } | null;
    try {
      existente = await emissor.findChargeByReference(
        charge.id,
        charge.amountCents,
      );
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'card_charge_refusal_unconfirmed',
          chargeRef: opaqueOperationalRef(charge.id),
          reason: `mp-causes ${recusa.causes.join(' ')}`,
          ...safeErrorDescriptor(error),
          consequencia:
            'a busca pela referencia falhou; a cobranca fica PENDING e a conciliacao reconsulta',
        }),
      );
      return { outcome: 'unknown', chargeId: charge.id };
    }
    if (existente) {
      this.logger.warn(
        JSON.stringify({
          event: 'card_charge_refusal_contradicted',
          chargeRef: opaqueOperationalRef(charge.id),
          reason: `mp-causes ${recusa.causes.join(' ')}`,
          consequencia:
            'o provedor tem pagamento com esta referencia; a cobranca fica PENDING e a conciliacao liquida',
        }),
      );
      return { outcome: 'unknown', chargeId: charge.id };
    }

    const gravada = await this.prisma.paymentCharge.updateMany({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        id: charge.id,
        rail: PaymentChargeRail.CARD,
        status: PaymentChargeStatus.PENDING,
        providerChargeId: null,
        paidAt: null,
      },
      data: {
        status: PaymentChargeStatus.FAILED,
        settleError: recusa.marker,
      },
    });
    if (gravada.count === 1) {
      // O mesmo evento da recusa do emissor, com o marcador: quem opera ve no
      // log POR QUE o cartao nao passou sem abrir o banco de producao.
      this.logger.warn(
        JSON.stringify({
          event: 'card_charge_declined',
          chargeRef: opaqueOperationalRef(charge.id),
          reason: recusa.marker,
        }),
      );
      return {
        outcome: 'declined',
        chargeId: charge.id,
        customerMessage: recusa.customerMessage,
        cardRefusalReason: recusa.reason,
      };
    }
    const current = await this.prisma.paymentCharge.findFirst({
      where: {
        id: charge.id,
        tenantId: charge.tenantId,
        branchId: charge.branchId,
      },
    });
    if (
      current &&
      (current.status === 'PAID' || current.status === 'SETTLED')
    ) {
      return { outcome: 'paid', chargeId: current.id };
    }
    return { outcome: 'unknown', chargeId: charge.id };
  }

  private async recordPaymentAccountMismatch(
    charge: PaymentCharge,
    marker:
      | typeof PAYMENT_ACCOUNT_MISMATCH_MARKER
      | typeof PAYMENT_METHOD_UNRESOLVED_MARKER = PAYMENT_ACCOUNT_MISMATCH_MARKER,
  ): Promise<PaymentCharge> {
    await this.prisma.paymentCharge.updateMany({
      where: {
        id: charge.id,
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        provider: MERCADOPAGO_PROVIDER,
        ...(marker === PAYMENT_METHOD_UNRESOLVED_MARKER
          ? { rail: PaymentChargeRail.CARD }
          : {}),
        status: PaymentChargeStatus.PENDING,
        providerChargeId: null,
        paidAt: null,
      },
      data: {
        status: PaymentChargeStatus.FAILED,
        settleError: marker,
      },
    });
    const current = await this.prisma.paymentCharge.findFirst({
      where: {
        id: charge.id,
        tenantId: charge.tenantId,
        branchId: charge.branchId,
      },
    });
    if (!current) throw new NotFoundException('Cobranca nao encontrada.');
    return current;
  }

  async getCharge(user: JwtPayload, chargeId: string) {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findFirst({
      where: { id: chargeId, tenantId: user.tenantId, branchId },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    return charge;
  }

  private async terminalOrderForUser(user: JwtPayload, chargeId: string) {
    const charge = await this.getCharge(user, chargeId);
    if (!ehCobrancaOrders(charge)) {
      throw new BadRequestException({ code: 'TERMINAL_ORDER_REQUIRED' });
    }
    return charge;
  }

  /** Read-only view for recovery. It never dispatches or queries the PSP. */
  async terminalOrderView(user: JwtPayload, chargeId: string) {
    const charge = await this.terminalOrderForUser(user, chargeId);
    return this.orders().viewDe(
      { tenantId: charge.tenantId, branchId: charge.branchId, chargeId },
      user.sub,
    );
  }

  /** Called after the human decision transaction commits. */
  async convergeTerminalOrderReview(user: JwtPayload, chargeId: string) {
    const charge = await this.terminalOrderForUser(user, chargeId);
    return this.orders().converge(
      { tenantId: charge.tenantId, branchId: charge.branchId, chargeId },
      { force: true, source: 'review', userId: user.sub },
    );
  }

  /** Reuses the authoritative payment reader and financial locking path. */
  async settleTerminalOrderReview(user: JwtPayload, chargeId: string) {
    const charge = await this.terminalOrderForUser(user, chargeId);
    await this.settleIfPaid(charge);
    return this.terminalOrderView(user, chargeId);
  }

  /**
   * Poll da UI: consulta o provedor e liquida se pago. Idempotente — pode ser
   * chamado quantas vezes for; a chave de idempotencia trava o registro.
   */
  async refreshAndSettle(user: JwtPayload, chargeId: string) {
    const charge = await this.getCharge(user, chargeId);
    return this.settleIfPaid(charge);
  }

  /**
   * Webhook: recebe SO o id de referencia e re-consulta o provedor
   * (anti-spoof por construcao — payload do webhook nunca decide nada).
   */
  /**
   * `provider` e PARAMETRO e nao constante desde 25/08/2026 (entrada do
   * Mercado Pago). Repare que ele nao tem default: um default silencioso faria
   * o callback de um provedor procurar cobranca de outro, e a busca e por
   * `providerChargeId`, que so e unico DENTRO de um provedor
   * (`@@unique([provider, providerChargeId])`). Sem o par completo, o id 12345
   * do Mercado Pago poderia casar com o 12345 do PagBank e liquidar a cobranca
   * errada de outro cliente. Quem chama declara de quem veio o aviso.
   */
  /**
   * A VARREDURA DE CONCILIACAO DO LINK PUBLICO chama por aqui — ver
   * `PublicOrderChargeReconciler`. Cobre OS DOIS trilhos: nasceu para o cartao
   * (PRs #113/#114) e passou a cobrir o PIX em 27/08/2026, quando a auditoria
   * mediu que a unica varredura de PIX morava num monitor que nunca roda em
   * producao (`legacyTimers`) — em producao o PIX tinha so o webhook, e
   * webhook se perde.
   *
   * Um metodo publico em cima de `settleIfPaid`, e a razao de ele existir e a
   * mesma de `settleFromWebhook` existir: `settleIfPaid` e privado de
   * proposito, porque ele decide sobre DINHEIRO e nao pode virar utilitario
   * de uso geral. Cada entrada legitima ganha uma porta com nome, e o nome diz
   * quem esta perguntando.
   *
   * IDEMPOTENTE por construcao: `settleIfPaid` devolve cedo quando a cobranca
   * ja esta `SETTLED`, entao a varredura pode reencontrar a mesma linha a cada
   * ciclo sem mover dinheiro duas vezes.
   */
  async reconcilePublicOrderCharge(input: {
    tenantId: string;
    branchId: string;
    chargeId: string;
  }): Promise<void> {
    /*
     * A COBRANCA SEM `providerChargeId` PRECISA SER ACHADA ANTES DE SER
     * LIQUIDADA — e este ramo fecha o furo que a primeira versao da varredura
     * deixou aberto, exatamente no caso mais provavel.
     *
     * Quando a CRIACAO lanca (credencial recem-trocada, 4xx do provedor,
     * timeout no meio do envio), `chargeReservedCard` devolve `unknown` e a
     * linha fica `PENDING` SEM id do provedor — o log daquele `catch` promete
     * "a conciliacao reconsulta", e sem este ramo ela nao reconsultava: sem id,
     * `settleIfPaid` volta cedo e nao ha nada a consultar.
     *
     * E A EXCECAO NAO PROVA QUE NADA NASCEU. Ela aconteceu do NOSSO lado da
     * conversa; o provedor pode ter criado e cobrado o pagamento assim mesmo.
     * Deixar a linha assim e escolher nao olhar para dinheiro que pode estar
     * preso — com o ticket do pedido retido junto, ate expirar.
     *
     * A CHAVE E O NOSSO PROPRIO ID: a cobranca viaja com
     * `external_reference = charge.id`. Achado o pagamento, gravamos o id e o
     * caminho normal de liquidacao assume — nenhuma logica de dinheiro nova.
     *
     * `null` E RESPOSTA BOA: o provedor nao conhece a referencia, entao a
     * criacao realmente nao chegou e a linha pode seguir para a expiracao.
     */
    const charge = await this.prisma.paymentCharge.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          id: input.chargeId,
        },
      },
      select: {
        id: true,
        providerChargeId: true,
        provider: true,
        environment: true,
        accountRef: true,
        amountCents: true,
        rail: true,
        status: true,
      },
    });
    if (!charge) return;

    if (
      charge.status === 'PENDING' &&
      charge.rail === PaymentChargeRail.CARD &&
      !charge.providerChargeId
    ) {
      // A busca abaixo pertence ao Mercado Pago. Uma cobranca legada de outro
      // provedor nao pode ser declarada ausente consultando esta conta.
      if (charge.provider !== MERCADOPAGO_PROVIDER) return;
      const provider = await this.resolveAuthoritativeProvider({
        id: charge.id,
        amountCents: charge.amountCents,
        accountRef: charge.accountRef,
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: MERCADOPAGO_PROVIDER,
        rail: PaymentChargeRail.CARD,
      });
      if (!provider) return;
      const cartao = await this.cardProviders?.for({
        tenantId: input.tenantId,
        branchId: input.branchId,
      });
      // Ausencia em outra conta/ambiente nao prova ausencia na origem. A filial
      // pode ter refeito o vinculo depois da reserva da cobranca.
      if (
        !cartao ||
        charge.environment !== cartao.environment ||
        !charge.accountRef ||
        charge.accountRef !== cartao.accountRef
      ) {
        return;
      }
      const achado = await cartao.findChargeByReference(
        charge.id,
        charge.amountCents,
      );

      /*
       * `updateMany` com `providerChargeId: null` no where: se outro caminho
       * (o webhook, uma segunda passada da varredura) tiver gravado o id entre
       * a leitura e agora, esta escrita nao acontece e a outra vence. Duas
       * gravacoes do MESMO id sao inofensivas; o que nao pode e uma corrida
       * sobrescrever um id ja conhecido por outro.
       */
      if (achado) {
        await this.prisma.paymentCharge.updateMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            id: charge.id,
            status: 'PENDING',
            providerChargeId: null,
          },
          data: { providerChargeId: achado.providerChargeId },
        });
      }
      // Busca valida e vazia segue para settleIfPaid: a reserva so expira
      // DEPOIS do prazo, com CAS e releitura. Retornar aqui impedia a expiracao
      // nesta varredura. Erro de busca continua lancando, sem inventar desfecho.
    }

    /*
     * O MESMO RAMO, PARA O PIX — e ele fecha exatamente o mesmo furo.
     *
     * `createTicketPixCharge` reserva a linha e commita ANTES de emitir o QR
     * (fase 2). Quando a fase 2 lanca — credencial recem-trocada, 4xx, timeout
     * no meio do envio — a linha fica `PENDING` sem `providerChargeId`, e a
     * excecao aconteceu do NOSSO lado da conversa: ela nao prova que o
     * provedor deixou de criar e cobrar o pagamento. A chave e o nosso proprio
     * id (`external_reference = charge.id`).
     *
     * A GUARDA DE PROVEDOR e explicita porque a busca usa a credencial do
     * Mercado Pago: cobranca do trilho legado (PagBank) nao tem busca por
     * referencia, e perguntar ao MP por ela consultaria a conta errada. Sem
     * busca possivel, a rede que ja existia continua valendo: a reserva
     * abandonada expira localmente em `settleIfPaid` depois do prazo.
     *
     * `null` da busca E RESPOSTA BOA (a criacao realmente nao chegou); o
     * `settleIfPaid` logo abaixo segue e resolve a linha pelo caminho local.
     */
    if (
      charge.status === 'PENDING' &&
      charge.rail === PaymentChargeRail.PIX &&
      charge.provider === MERCADOPAGO_PROVIDER &&
      !charge.providerChargeId &&
      this.pixProviders
    ) {
      let achado: { providerChargeId: string } | null;
      try {
        const pix = await this.pixProviders.for({
          tenantId: input.tenantId,
          branchId: input.branchId,
        });
        // Metodo OPCIONAL na porta (o trilho legado nao o tem). Ausente, a
        // linha segue para a expiracao local — que era a unica rede antes.
        achado = (await pix.findChargeByReference?.(charge.id)) ?? null;
      } catch (error) {
        if (error instanceof PixOnlineProviderUnavailableError) {
          // Vinculo ausente/revogado: nao ha credencial para perguntar, e
          // inventar uma seria o defeito que o registry existe para impedir.
          achado = null;
        } else {
          // Falha de TRANSPORTE sobe: a varredura conta a falha e tenta no
          // proximo ciclo, em vez de expirar dinheiro que pode estar pago.
          throw error;
        }
      }
      if (achado) {
        // Mesmo CAS do cartao: quem gravou primeiro vence.
        await this.prisma.paymentCharge.updateMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            id: charge.id,
            status: 'PENDING',
            providerChargeId: null,
          },
          data: { providerChargeId: achado.providerChargeId },
        });
      }
    }

    await this.settleIfPaid({
      tenantId: input.tenantId,
      branchId: input.branchId,
      id: input.chargeId,
    });
  }

  async settleFromWebhook(
    referenceOrProviderId: string,
    provider: string,
  ): Promise<WebhookSettlementOutcome> {
    const charge = await this.lookupWebhookCharge(
      referenceOrProviderId,
      provider,
    );
    if (!charge) return 'OK';
    try {
      /*
       * `viaWebhook` E A PORTA DA DISPUTA (02/09/2026). So o webhook reconsulta
       * uma cobranca ja liquidada: e o unico caminho que o provedor usa para
       * dizer que o dinheiro que ja tinha entrado esta em contestacao ou saiu.
       * O poll da UI e a varredura continuam parando em SETTLED.
       *
       * E o estorno forcado recusado pelo razao pede reentrega pelo mesmo
       * motivo da liquidacao: um aviso de dinheiro saindo que morre em 200 nao
       * volta mais, e a reentrega retenta pela mesma chave.
       */
      const resultado = await this.settleIfPaid(charge, { viaWebhook: true });
      return reentregaAjudaOEstornoForcado(resultado) ? 'RETRY' : 'OK';
    } catch (error) {
      /*
       * A FALHA DE LIQUIDACAO PRECISA CHEGAR AO PROVEDOR.
       *
       * Ate 25/08/2026 este catch escrevia um `logger.warn` e devolvia void; o
       * controller respondia 200 logo em seguida. Do ponto de vista do provedor
       * isso e "entregue com sucesso": ele risca a notificacao e NAO reentrega.
       * O cliente pagou, o aviso chegou, a liquidacao falhou por um soluco de
       * banco — e nao sobrou ninguem para tentar de novo. O dinheiro fica no
       * provedor e a conta continua aberta, sem nada vermelho em lugar nenhum.
       *
       * Devolver RETRY faz o controller responder 5xx e o provedor reentregar.
       * Isso e seguro porque a liquidacao e idempotente por construcao (settle
       * exactly-once, mesma chave): uma reentrega sobre uma cobranca ja
       * liquidada nao move dinheiro duas vezes.
       *
       * E RETRY para QUALQUER falha, e nao so para as classificadas como
       * transitorias, por uma assimetria de custo: retentar uma falha
       * permanente custa algumas horas de reentrega e ruido de log, ate o
       * provedor desistir e a varredura de stuck-paid assumir; NAO retentar uma
       * falha transitoria custa o pagamento de um cliente.
       */
      this.logger.warn(
        JSON.stringify({
          event: 'pix_charge_webhook_settle_failed',
          chargeRef: opaqueOperationalRef(charge.id),
          ...safeErrorDescriptor(error),
        }),
      );
      return 'RETRY';
    }
  }

  /** Point Orders callback: no callback amount, status, payment ID or tenant
   * is authoritative. Every state transition follows a scoped provider GET. */
  async settleFromTerminalOrderNotice(
    orderId: string,
    accountHint: string | null,
  ): Promise<WebhookSettlementOutcome> {
    if (!this.pointOrders || !/^[A-Za-z0-9_-]{1,64}$/.test(orderId))
      return 'OK';
    const system = <T>(callback: () => Promise<T>) =>
      this.tenantContext.runWithSystemScope(
        {
          name: 'payment-webhook-lookup',
          owner: 'PaymentChargesService.settleFromTerminalOrderNotice',
          reason:
            'Resolver a filial de uma order autenticada, antes de reconsultar no escopo do dono',
        },
        callback,
      );
    try {
      let charge = await system(() =>
        this.prisma.paymentCharge.findFirst({
          where: {
            provider: MERCADOPAGO_PROVIDER,
            terminalProtocol: 'orders',
            terminalIntentId: orderId,
            ...(accountHint ? { accountRef: accountHint } : {}),
          },
          select: { id: true, tenantId: true, branchId: true },
        }),
      );
      if (!charge && accountHint) {
        const account = await system(() =>
          this.prisma.paymentProviderAccount.findFirst({
            where: {
              provider: MERCADOPAGO_PROVIDER,
              externalAccountRef: accountHint,
              status: 'ACTIVE',
            },
            select: { tenantId: true, branchId: true, environment: true },
          }),
        );
        if (!account) return 'OK';
        const discovery = await this.tenantContext.runWithTenantScope(
          { ...account, source: 'provider-webhook' },
          async () => {
            const provider = await this.pointOrders!.for(account);
            if (
              provider.accountRef !== accountHint ||
              provider.environment !== account.environment
            )
              return null;
            const snapshot = await provider.getOrder(orderId);
            return snapshot.orderId === orderId
              ? {
                  reference: snapshot.externalReference,
                  environment: provider.environment,
                }
              : null;
          },
        );
        if (!discovery) return 'OK';
        charge = await system(() =>
          this.prisma.paymentCharge.findFirst({
            where: {
              provider: MERCADOPAGO_PROVIDER,
              terminalProtocol: 'orders',
              id: discovery.reference,
              accountRef: accountHint,
              environment: discovery.environment,
              OR: [{ terminalIntentId: null }, { terminalIntentId: orderId }],
              terminalDispatchedAt: { not: null },
            },
            select: { id: true, tenantId: true, branchId: true },
          }),
        );
      }
      if (!charge) return 'OK';
      const locator = charge;
      return await this.tenantContext.runWithTenantScope(
        {
          tenantId: locator.tenantId,
          branchId: locator.branchId,
          source: 'provider-webhook',
        },
        async () => {
          const accepted = await this.orders().receiveOrderNotice(
            {
              tenantId: locator.tenantId,
              branchId: locator.branchId,
              chargeId: locator.id,
            },
            orderId,
          );
          if (!accepted) return 'OK';
          // Existing settlement also rechecks /v1/payments for refunds/disputes
          // after SETTLED. Closed late payments remain review-only below.
          const current = await this.settleIfPaidWithinTenant(locator, {
            viaWebhook: true,
          });
          return reentregaAjudaOEstornoForcado(current) ? 'RETRY' : 'OK';
        },
      );
    } catch (error) {
      if (error instanceof PointOrderError && error.kind === 'NOT_FOUND')
        return 'OK';
      this.logger.warn(
        JSON.stringify({
          event: 'terminal_order_notice_retry',
          orderRef: opaqueOperationalRef(orderId),
          ...safeErrorDescriptor(error),
        }),
      );
      return 'RETRY';
    }
  }

  private lookupWebhookCharge(
    referenceOrProviderId: string,
    provider: string,
  ): Promise<PaymentChargeLocator | null> {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'payment-webhook-lookup',
        owner: 'PaymentChargesService.lookupWebhookCharge',
        reason:
          'Resolver somente o tenant dono de um callback de provedor de pagamento',
      },
      () =>
        this.prisma.paymentCharge.findFirst({
          where: {
            provider,
            OR: [
              { id: referenceOrProviderId },
              { providerChargeId: referenceOrProviderId },
            ],
          },
          select: { id: true, tenantId: true, branchId: true },
        }),
    );
  }

  /**
   * O TOPICO DE CHARGEBACKS DO PROVEDOR (02/09/2026).
   *
   * O aviso traz o id do CHARGEBACK, e a cobranca so e encontravel pelo id do
   * PAGAMENTO. Traduzir um no outro exige uma consulta autenticada — com a
   * credencial DE UMA FILIAL —, e por isso o corpo do aviso participa de uma
   * unica forma: `user_id` (a conta do lojista, `externalAccountRef` no
   * vinculo) diz A QUEM perguntar. Ele nao diz o que responder: a resposta
   * vem do provedor, com a credencial daquela conta, e a cobranca so muda pela
   * reconsulta do PAGAMENTO — o mesmo `settleIfPaid` do topico `payment`.
   *
   * ISOLAMENTO POR CONSTRUCAO. A cobranca e procurada DENTRO do tenant e da
   * filial da conta apontada. Um chargeback (real ou forjado) que aponte para
   * um pagamento de outra filial nao encontra nada aqui — e a filial dona do
   * pagamento recebe o proprio aviso pelo topico `payment`, pela credencial
   * dela.
   *
   * SEM CONTA, SEM CONSULTA, SEM CHARGEBACK: tudo isso e `OK` (200), porque
   * reentregar nao ajudaria. Falha de TRANSPORTE e `RETRY`, porque ali a
   * reentrega e exatamente o remedio.
   */
  async settleFromChargebackNotice(
    chargebackId: string,
    provider: string,
    accountRef: string | null,
  ): Promise<WebhookSettlementOutcome> {
    if (!accountRef || !this.pixProviders) return 'OK';
    // Capturado aqui para o estreitamento sobreviver ao closure abaixo.
    const registry = this.pixProviders;
    const conta = await this.tenantContext.runWithSystemScope(
      {
        name: 'payment-webhook-lookup',
        owner: 'PaymentChargesService.settleFromChargebackNotice',
        reason:
          'Resolver somente a filial dona da conta apontada por um aviso de chargeback do provedor',
      },
      () =>
        this.prisma.paymentProviderAccount.findFirst({
          where: { provider, externalAccountRef: accountRef, status: 'ACTIVE' },
          select: { tenantId: true, branchId: true },
        }),
    );
    if (!conta) {
      this.logger.warn(
        JSON.stringify({
          event: 'mercadopago_chargeback_notice_ignored',
          reason: 'UNKNOWN_ACCOUNT',
        }),
      );
      return 'OK';
    }

    try {
      /*
       * TUDO DEPOIS DA CONTA RODA NO ESCOPO DA FILIAL DONA DELA.
       *
       * O escopo de sistema acima termina no lookup da conta, e o webhook nao
       * carrega sessao: sem este `runWithTenantScope` a consulta ao registry
       * (`paymentProviderAccount`) e o `paymentCharge.findMany` abaixo rodavam
       * SEM TenantScope. Os dois modelos sao tenant-scoped, e o guard
       * (`tenant-guard.extension.ts`) recusa a consulta com
       * `TenantScopeRequiredError` em qualquer modo que nao seja `off` — o
       * padrao fora de producao e `enforce`, e producao exige `canary|enforce`.
       * O erro caia no catch generico, virava RETRY, o controller respondia
       * 503 e o Mercado Pago reentregava o topico ate desistir: nenhuma
       * cobranca convergia por este caminho. Provado em 02/09/2026 contra
       * Postgres real (`mercadopago-chargeback-notice.integration.spec.ts`);
       * os specs unitarios nao pegavam porque o prisma deles nao tem guard.
       *
       * Mesmo desenho de `settleIfPaid`: escopo do tenant/filial da conta,
       * origem `provider-webhook`, e a liquidacao chamada na variante
       * "dentro do tenant" — abrir um segundo escopo aninhado do mesmo tenant
       * seria permitido, mas redundante.
       */
      return await this.tenantContext.runWithTenantScope(
        {
          tenantId: conta.tenantId,
          branchId: conta.branchId,
          source: 'provider-webhook',
        },
        async () => {
          const provedor = await registry.for({
            tenantId: conta.tenantId,
            branchId: conta.branchId,
          });
          // Metodo OPCIONAL na porta (o trilho legado nao o tem). Ausente, o
          // topico `payment` continua cobrindo a mesma mudanca de status.
          const aviso = (await provedor.findChargeback?.(chargebackId)) ?? null;
          if (!aviso || aviso.paymentIds.length === 0) return 'OK';

          const cobrancas = await this.prisma.paymentCharge.findMany({
            where: {
              tenantId: conta.tenantId,
              branchId: conta.branchId,
              provider,
              providerChargeId: { in: aviso.paymentIds },
            },
            select: { id: true, tenantId: true, branchId: true },
          });
          let desfecho: WebhookSettlementOutcome = 'OK';
          for (const cobranca of cobrancas) {
            const resultado = await this.settleIfPaidWithinTenant(cobranca, {
              viaWebhook: true,
            });
            if (reentregaAjudaOEstornoForcado(resultado)) desfecho = 'RETRY';
          }
          return desfecho;
        },
      );
    } catch (error) {
      if (error instanceof PixOnlineProviderUnavailableError) {
        // Vinculo revogado depois do aviso: nao ha credencial para perguntar,
        // e reentregar nao cria uma. O topico `payment` e a varredura seguem.
        this.logger.warn(
          JSON.stringify({
            event: 'mercadopago_chargeback_notice_ignored',
            reason: error.reason,
          }),
        );
        return 'OK';
      }
      this.logger.warn(
        JSON.stringify({
          event: 'mercadopago_chargeback_notice_failed',
          ...safeErrorDescriptor(error),
        }),
      );
      return 'RETRY';
    }
  }

  /**
   * Cobranca viva do ticket, para o cliente ANONIMO acompanhar.
   *
   * Escopo explicito em vez de `JwtPayload` pelo mesmo motivo de
   * `createTicketPixCharge`: quem paga nao tem sessao, e forjar um ator para
   * satisfazer a assinatura poluiria a auditoria com um usuario que nao existe.
   * O ticket ja e o segredo (`trackingTokenHash`), entao quem chega aqui com
   * tenant+filial+ticket ja provou que e o dono do pedido.
   */
  findTicketCharge(tenantId: string, branchId: string, ticketId: string) {
    return this.prisma.paymentCharge.findFirst({
      where: {
        tenantId,
        branchId,
        publicOrderTicketId: ticketId,
        /*
         * A BUSCA NAO FILTRA POR PROVEDOR — e isso e uma correcao, nao um
         * esquecimento. Enquanto existia um trilho so,
         * aqui era inofensivo. Com o segundo trilho ele vira risco de COBRAR
         * DUAS VEZES: a cobranca viva emitida no Mercado Pago ficaria invisivel
         * para esta consulta, o sistema concluiria que nao ha nenhuma e criaria
         * outra. O cliente veria dois QR validos para a mesma conta.
         *
         * A identidade de "cobranca ativa deste alvo" e o alvo mais o status.
         * Quem emitiu nao entra nela.
         */
        /*
         * DISPUTED TAMBEM E COBRANCA DESTE PEDIDO (02/09/2026). Esta e uma
         * LEITURA, e nao uma trava: esconder a cobranca contestada faz a
         * pagina de acompanhamento dizer "nenhuma cobranca" para um cliente
         * que pagou e abriu disputa. CHARGED_BACK continua fora — la o
         * dinheiro ja voltou para o cliente, e mostra-la como cobranca viva
         * ofereceria "pague este QR" por um valor que ninguem mais deve.
         */
        status: { in: STATUS_DE_COBRANCA_VIVA },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Leva ao razao os pre-pagamentos que o ACEITE acabou de migrar para a conta.
   *
   * POR QUE PRECISA EXISTIR. A migracao troca o alvo da cobranca dentro da
   * transacao do aceite, e so. A cobranca fica `PAID` apontando para uma
   * `Bill` com `paidCents = 0`, e quem a converteria em pagamento e a
   * varredura de stuck-paid — que e DEFAULT-OFF em duas camadas
   * (`PIX_CHARGE_RECONCILER_ENABLED` + `PAGSEGURO_TOKEN`). Numa instalacao com
   * a flag desligada esse dinheiro nunca chega na conta, e o operador tambem
   * nao consegue registrar na mao: a trava anti-dupla-cobranca de
   * `bills.registerPayment` recusa qualquer chave que nao seja
   * `payment-charge:{id}`. A conta fica impagavel pelos dois lados.
   *
   * Chamar DEPOIS do commit do aceite, nunca dentro dele: `registerPayment`
   * abre a propria transacao (trava a conta, trava o caixa aberto) e aninhar
   * isso na transacao que ainda esta materializando pedido, comanda e estoque
   * troca uma janela de conciliacao por um deadlock.
   *
   * Idempotente pelos mesmos dois mecanismos de sempre — `settleIfPaid`
   * curto-circuita em `SETTLED` e a chave `payment-charge:{id}` trava o
   * registro — entao repetir por retentativa ou por corrida com o
   * reconciliador nao duplica dinheiro.
   */
  async settleMigratedCharges(
    tenantId: string,
    branchId: string,
    billId: string,
  ): Promise<void> {
    const migradas = await this.prisma.paymentCharge.findMany({
      where: { tenantId, branchId, billId, status: 'PAID' },
      select: { id: true, tenantId: true, branchId: true },
    });
    for (const charge of migradas) {
      try {
        await this.settleIfPaid(charge);
      } catch (error) {
        // O pedido JA foi aceito e a comida ja esta sendo feita. Derrubar isso
        // por uma falha de liquidacao seria trocar um atraso de conciliacao
        // por um pedido perdido; a cobranca fica visivel na varredura.
        this.logger.warn(
          JSON.stringify({
            event: 'pix_charge_post_accept_settle_failed',
            chargeRef: opaqueOperationalRef(charge.id),
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
  }

  private settleIfPaid(
    locator: PaymentChargeLocator,
    opcoes: { viaWebhook?: boolean } = {},
  ) {
    return this.tenantContext.runWithTenantScope(
      {
        tenantId: locator.tenantId,
        branchId: locator.branchId,
        source: 'provider-webhook',
      },
      () => this.settleIfPaidWithinTenant(locator, opcoes),
    );
  }

  /**
   * A INTENCAO QUE FICOU SOZINHA NA MAQUININHA.
   *
   * Chegou aqui quem tem intencao viva e ainda nao tem pagamento: o garcom
   * fechou a tela, o aparelho perdeu sinal, o processo reiniciou. Ninguem esta
   * mais olhando, e por isso quem pergunta agora e a varredura.
   *
   * TRES DESFECHOS, e o terceiro e o que faz este metodo valer a pena:
   *
   *  - o cliente PAGOU: grava o id do pagamento e o retrato, e deixa o caminho
   *    normal de liquidacao levar o dinheiro ao razao. Nada aqui decide "pago"
   *    — quem decide e a consulta ao pagamento, como em todo o resto do modulo;
   *  - o aparelho RECUSOU ou alguem cancelou nele: fecha a linha, e a comanda
   *    volta a poder ser cobrada de outro jeito;
   *  - a intencao AINDA ESTA VIVA e o nosso prazo ja passou: nao basta expirar
   *    a linha, porque o aparelho continuaria pedindo o cartao para uma conta
   *    que o sistema considera morta — e um cliente encostando o cartao nesse
   *    intervalo pagaria uma cobranca que nao existe mais. Entao a varredura
   *    CANCELA no provedor primeiro, e o veredito manda: `ALREADY_PAID`
   *    significa que perdemos a corrida por segundos e o certo e liquidar;
   *    `UNKNOWN` mantem a linha aberta para a proxima passagem.
   */
  private async convergirIntencaoAbandonada(
    charge: PaymentCharge,
  ): Promise<CobrancaResolvida> {
    let provedor: PointTerminalProvider;
    try {
      provedor = await this.resolveTerminalProvider({
        tenantId: charge.tenantId,
        branchId: charge.branchId,
      });
    } catch {
      /*
       * Sem caminho autoritativo agora (vinculo revogado, cofre fora). A linha
       * fica como esta: inventar um desfecho para uma intencao que este
       * processo nao consegue consultar e exatamente o que a guarda de
       * ambiente logo abaixo existe para impedir.
       */
      return charge;
    }

    const intencao = await provedor.consultIntent(
      charge.terminalIntentId as string,
    );

    if (intencao.state === 'FINISHED' && intencao.paymentId) {
      const comPagamento = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          providerChargeId: intencao.paymentId,
          cardBrand: intencao.card.brand ?? undefined,
          cardLast4: intencao.card.last4 ?? undefined,
          authorizationCode: intencao.card.authorizationCode ?? undefined,
        },
      });
      return this.settleIfPaid(comPagamento);
    }

    if (intencao.state === 'ERROR' || intencao.state === 'CANCELED') {
      return this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          status: intencao.state === 'ERROR' ? 'FAILED' : 'CANCELLED',
          settleError:
            intencao.state === 'ERROR'
              ? `TERMINAL_DECLINED:${intencao.declineReason ?? 'GENERIC'}`
              : null,
        },
      });
    }

    // Ainda em voo e dentro do prazo: nada a fazer. A proxima passagem
    // pergunta de novo.
    if (!charge.expiresAt || charge.expiresAt.getTime() >= Date.now()) {
      return charge;
    }

    /*
     * PRAZO VENCIDO COM O APARELHO AINDA PEDINDO O CARTAO.
     *
     * Cancelar no provedor ANTES de expirar a linha e a ordem que importa: ela
     * fecha a janela em que o cliente encosta o cartao numa cobranca que o
     * sistema ja considera morta.
     */
    const veredito = await provedor.cancelIntent({
      deviceId: this.aparelhoDaCobranca(charge),
      intentId: charge.terminalIntentId as string,
    });

    if (veredito === 'ALREADY_PAID') {
      /*
       * PERDEMOS A CORRIDA POR SEGUNDOS — reconsulta e liquida, jamais expira.
       *
       * E a reconsulta e DIRETA, sem voltar por este mesmo metodo. A versao
       * recursiva terminava no caso feliz e nao terminava no outro: se o
       * provedor ainda respondesse `ON_TERMINAL` (a aprovacao dele leva um
       * instante para propagar entre os dois endpoints), a recursao cancelaria
       * de novo, receberia `ALREADY_PAID` de novo, e giraria ate o processo
       * morrer — segurando uma conexao de banco por cobranca.
       *
       * Aqui, se o pagamento ja aparece, liquida; se ainda nao, a linha fica
       * PENDING e a proxima passagem da varredura resolve. Uma passagem que nao
       * conclui e barata; um laco que nao termina derruba o processo inteiro.
       */
      const depois = await provedor.consultIntent(
        charge.terminalIntentId as string,
      );
      if (depois.state !== 'FINISHED' || !depois.paymentId) return charge;

      const comPagamento = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          providerChargeId: depois.paymentId,
          cardBrand: depois.card.brand ?? undefined,
          cardLast4: depois.card.last4 ?? undefined,
          authorizationCode: depois.card.authorizationCode ?? undefined,
        },
      });
      return this.settleIfPaid(comPagamento);
    }
    if (veredito !== 'CANCELED') return charge;

    const expirada = await this.prisma.paymentCharge.updateMany({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        id: charge.id,
        status: 'PENDING',
        providerChargeId: null,
      },
      data: { status: 'EXPIRED' },
    });
    return expirada.count === 1 ? { ...charge, status: 'EXPIRED' } : charge;
  }

  /**
   * O DESFECHO COM DINHEIRO DA MAQUININHA COM TELA AVISA A FILA (v2 secao
   * 2.10, ponto de chamada `onChargeFinal`, sem efeito ate o PK-22).
   *
   * Aqui, e nao no nucleo, porque a liquidacao e o caminho de TODO desfecho com
   * dinheiro: o que o nucleo pede (`settle`), o da varredura que liquida uma
   * linha com o id do pagamento ja gravado sem passar pelo nucleo, e as duas
   * paradas sem lancamento (`bloquearOrderSemLancamento`,
   * `bloquearOrderPorContaTrocada`). Um aviso por mudanca de status: a
   * releitura que nao mudou nada nao avisa, e quando quem decidiu foi a
   * convergencia do nucleo (ramo Orders sem id), o aviso e dela.
   */
  private async settleIfPaidWithinTenant(
    locator: PaymentChargeLocator,
    opcoes: {
      viaWebhook?: boolean;
      recoverPublicCard?: boolean;
      recoverDispute?: boolean;
    } = {},
  ) {
    const observado: { statusAntes?: string; viaNucleo?: boolean } = {};
    const outcome = await this.liquidarDentroDoTenant(
      locator,
      opcoes,
      observado,
    );
    if (
      ehCobrancaOrders(outcome) &&
      !observado.viaNucleo &&
      observado.statusAntes !== undefined &&
      observado.statusAntes !== outcome.status &&
      (outcome.status === 'PAID' || outcome.status === 'SETTLED')
    ) {
      await this.orders().avisarDesfechoDe(outcome);
    }
    return outcome;
  }

  private async liquidarDentroDoTenant(
    locator: PaymentChargeLocator,
    opcoes: {
      viaWebhook?: boolean;
      recoverPublicCard?: boolean;
      recoverDispute?: boolean;
    },
    observado: { statusAntes?: string; viaNucleo?: boolean },
  ) {
    const charge = await this.prisma.paymentCharge.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: locator.tenantId,
          branchId: locator.branchId,
          id: locator.id,
        },
      },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    observado.statusAntes = charge.status;

    if (
      opcoes.recoverPublicCard &&
      charge.rail === PaymentChargeRail.CARD &&
      charge.publicOrderTicketId &&
      !charge.providerChargeId &&
      charge.status === 'PENDING'
    ) {
      // O job geral nao pode expirar um cartao cuja criacao pode ter chegado
      // ao provedor. A recuperacao consulta a referencia na conta original e
      // chama settle SEM esta opcao, evitando recursao. Depois apenas lemos:
      // liquidar de novo contornaria a guarda de credencial indisponivel.
      await this.reconcilePublicOrderCharge({
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        chargeId: charge.id,
      });
      const current = await this.prisma.paymentCharge.findUnique({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
      });
      if (!current) throw new NotFoundException('Cobranca nao encontrada.');
      return current;
    }

    /*
     * O QUE ACONTECE DEPOIS DE LIQUIDADO (02/09/2026).
     *
     * Ate aqui a primeira linha deste metodo era `if (SETTLED) return`, e ela
     * estava certa para o que existia: dinheiro que entrou nao precisa ser
     * perguntado de novo a cada poll da tela. O que ela escondia e que o
     * provedor tem TRES coisas a dizer sobre dinheiro que ja entrou —
     * contestado, estornado por forca, devolvido por fora — e todas chegavam
     * aqui como `paid: false` numa cobranca que nem era reconsultada.
     *
     * O webhook descobre alteracoes em pagamentos liquidados. A varredura
     * reconsulta apenas disputas ja abertas, para recuperar o callback final
     * perdido. Pagamentos liquidados continuam fora desse polling.
     *
     * CHARGED_BACK e terminal, e a unica coisa que ainda pode faltar nele e o
     * lancamento no razao que foi recusado na hora — ver
     * `completarEstornoForcado`. Ele NAO e gated pelo webhook: o "Reconsultar"
     * da tela e justamente o botao que o dono aperta depois de abrir o caixa.
     */
    const viaWebhook = opcoes.viaWebhook === true;
    if (charge.status === 'CHARGED_BACK') {
      return this.completarEstornoForcado(charge);
    }
    /*
     * DINHEIRO JA RECONHECIDO: liquidado, em disputa, ou pre-pagamento parado
     * em PAID sobre o ticket (ver o bloco grande da liquidacao provisoria).
     * Fora do webhook, so uma disputa aberta admite recuperacao explicita.
     * O provedor ainda precisa oferecer `reportsDisputes`, verificado abaixo.
     */
    const dinheiroJaReconhecido =
      charge.status === 'SETTLED' ||
      charge.status === 'DISPUTED' ||
      (charge.status === 'PAID' && charge.publicOrderTicketId !== null);
    const recuperarDisputa =
      opcoes.recoverDispute === true && charge.status === 'DISPUTED';
    if (dinheiroJaReconhecido && !viaWebhook && !recuperarDisputa)
      return charge;

    if (recuperarDisputa) {
      // O lote prioriza updatedAt. Registrar a tentativa evita que disputas
      // longas ou um PSP indisponivel ocupem para sempre as primeiras vagas.
      // O CAS preserva qualquer mudanca concorrente do webhook.
      await this.prisma.paymentCharge.updateMany({
        where: {
          id: charge.id,
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          status: 'DISPUTED',
          updatedAt: charge.updatedAt,
        },
        data: { updatedAt: new Date() },
      });
    }

    /*
     * COBRANCA DE OUTRO AMBIENTE NAO SE CONSULTA — nunca, em nenhuma direcao.
     *
     * `providerChargeId` so existe dentro do ambiente que o emitiu: um pedido
     * criado no sandbox nao existe em producao, e vice-versa. Consultar
     * atravessado devolve 404 para sempre, e o efeito nao e so ruido de log —
     * cada ciclo soma `failed`, e um `failed: 1` permanente e o disfarce
     * perfeito para a PRIMEIRA falha de verdade. Alarme que nunca zera e alarme
     * que ninguem le.
     *
     * QUANDO ISSO ACONTECE, e por que nao e hipotetico: o canario do Pix
     * (25/08/2026) troca `PAGSEGURO_ENV` de sandbox para producao, e o criterio
     * de reversao dele preve trocar de volta. No minuto da reversao, toda
     * cobranca emitida em producao vira exatamente este caso. A guarda existe
     * para que a reversao — que precisa ser barata — nao deixe uma varredura
     * quebrada atras de si.
     *
     * Nao muda status: a cobranca do outro ambiente nao esta errada, esta fora
     * de alcance. Marcar EXPIRED ou FAILED aqui seria inventar um desfecho para
     * dinheiro que este processo nao tem como consultar.
     */
    /*
     * A MAQUININHA TEM O QUE CONSULTAR MESMO SEM `providerChargeId` — e ignorar
     * isso e a forma mais cara de perder dinheiro que este arquivo conhece.
     *
     * No trilho da maquininha o id do PAGAMENTO so nasce quando o cliente
     * aprova; antes disso a linha tem apenas `terminalIntentId`, que e uma
     * intencao VIVA num aparelho. Sem esta ramificacao ela cairia na expiracao
     * local logo abaixo — que existe para a reserva que o provedor NUNCA
     * conheceu — e seria marcada EXPIRED enquanto a maquininha ainda pedia o
     * cartao, ou ja tinha cobrado.
     *
     * O caso nao e teorico e nem raro: basta o garcom fechar a tela no meio do
     * pagamento. Sem isto, o cliente encosta o cartao, o dinheiro entra na
     * conta do lojista, e a comanda fecha como expirada — dinheiro sem cobranca
     * correspondente, que ninguem procura porque nao esta registrado.
     */
    /*
     * A MAQUININHA COM TELA (Orders) TEM A SUA PROPRIA CONVERGENCIA, e o desvio
     * do legado (`convergirIntencaoAbandonada`) nao serve a ela: aquele vence a
     * linha localmente depois do prazo, e no trilho Orders so o PROVEDOR vence
     * uma linha com order (secao 6.5). Sem o id do pagamento, quem decide e a
     * convergencia unica; com ele (`processed` gravado), o caminho normal de
     * liquidacao logo abaixo confere e lanca. A convergencia so volta aqui
     * DEPOIS de gravar o id, entao nao ha recursao.
     */
    if (
      ehCobrancaOrders(charge) &&
      charge.status === 'PENDING' &&
      !charge.providerChargeId
    ) {
      observado.viaNucleo = true;
      await this.orders().converge(
        {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          chargeId: charge.id,
        },
        { force: true, source: 'sweep' },
      );
      return this.relerCobranca(charge);
    }
    /*
     * GUARDA DE STATUS TARDIO (S63). Uma linha Orders fechada (recusada,
     * cancelada, vencida) com o id de um pagamento so chega aqui pelo aviso
     * tardio: o dinheiro entrou DEPOIS de a conta ter sido liberada. Ela NUNCA
     * lanca sozinha (corrige o "EXPIRED vira PAID", risco 12 do legado): fica
     * marcada como pagamento tardio, e quem decide e gente (adotar ou estornar,
     * PK-10).
     */
    if (
      ehCobrancaOrders(charge) &&
      (charge.status === 'CANCELLED' ||
        charge.status === 'EXPIRED' ||
        charge.status === 'FAILED')
    ) {
      // A devolucao confirmada e final. O mesmo payment_id continua na linha
      // para auditoria; sua presenca nao significa dinheiro novo num replay.
      if (
        charge.terminalOrderStatus === 'refunded' ||
        (await this.prisma.refundIntent.findFirst({
          where: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            paymentChargeId: charge.id,
            status: 'SUCCEEDED',
          },
          select: { id: true },
        }))
      )
        return this.relerCobranca(charge);
      if (
        charge.terminalWatchUntil &&
        charge.terminalWatchUntil > new Date() &&
        !charge.providerChargeId
      ) {
        await this.orders().converge(
          {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            chargeId: charge.id,
          },
          { force: true, source: 'sweep' },
        );
        return this.relerCobranca(charge);
      }
      if (charge.providerChargeId && !isLatePaymentMarker(charge.settleError)) {
        const marked = await this.prisma.paymentCharge.updateMany({
          where: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
            status: charge.status,
            OR: [
              { terminalOrderStatus: null },
              { terminalOrderStatus: { not: 'refunded' } },
            ],
            refundIntent: { isNot: { status: 'SUCCEEDED' } },
          },
          data: { settleError: TERMINAL_LATE_PAYMENT },
        });
        const late = await this.relerCobranca(charge);
        if (marked.count !== 1 || !isLatePaymentMarker(late.settleError))
          return late;
        await this.avisarDinheiroPreso(late, TERMINAL_LATE_PAYMENT, {
          title: 'Pagamento tardio na maquininha',
          message:
            'Confira o pagamento tardio antes de adotar ou estornar. Nenhum novo lancamento foi feito.',
        });
        return late;
      }
      if (isLatePaymentMarker(charge.settleError))
        await this.avisarDinheiroPreso(charge, TERMINAL_LATE_PAYMENT, {
          title: 'Pagamento tardio na maquininha',
          message:
            'Confira o pagamento tardio antes de adotar ou estornar. Nenhum novo lancamento foi feito.',
        });
      return charge;
    }

    if (
      charge.status === 'PENDING' &&
      charge.rail === PaymentChargeRail.TERMINAL &&
      charge.terminalIntentId &&
      /*
       * `!providerChargeId` NAO E REDUNDANTE — sem ele isto e uma RECURSAO
       * INFINITA, e ela nao aparece em teste de unidade nenhum.
       *
       * O caminho: `refreshTerminalCharge` ve a intencao FINISHED, grava o id do
       * pagamento e chama `settleIfPaid`. A linha continua PENDING (quem a marca
       * PAID e a liquidacao), continua sendo do trilho TERMINAL e continua com
       * `terminalIntentId` — as tres condicoes acima. Sem esta quarta, a
       * liquidacao desvia de volta para a convergencia, que consulta, grava o
       * mesmo id, e chama a liquidacao de novo. Para sempre.
       *
       * A condicao que FALTAVA e justamente a que define este desvio: ele existe
       * porque a maquininha tem o que consultar mesmo SEM id de pagamento.
       * Havendo id, nao ha nada de especial — o caminho normal de liquidacao da
       * conta do resto, e e ele que sabe levar dinheiro ao razao.
       *
       * Encontrado pela prova de integracao contra Postgres real: os quatro
       * casos que chegam a liquidar estouravam o tempo limite. Nenhum spec de
       * unidade pegava, porque todos eles paravam antes do settle.
       */
      !charge.providerChargeId
    ) {
      return this.convergirIntencaoAbandonada(charge);
    }

    /*
     * PENDENCIA DECLARADA (BLK-TEF-001): A JANELA EM QUE `terminalIntentId` E
     * NULO E O APARELHO PODE ESTAR ARMADO MESMO ASSIM.
     *
     * `armTerminalCharge` grava o id DEPOIS de `createIntent` voltar. Se a
     * chamada estourar entre o provedor ter criado a intencao e nos termos lido
     * a resposta — 5xx tardio, corpo fora do contrato, conexao caindo na volta
     * —, fica uma linha PENDING sem id e, talvez, uma maquininha pedindo cartao.
     * A varredura logo abaixo trata essa linha como "reserva que o provedor
     * nunca conheceu" e a expira localmente, que e a leitura CERTA para o caso
     * (a) — arm nunca chamado — e a leitura ERRADA para o caso (b).
     *
     * POR QUE NAO ESTA CONSERTADO AQUI, e a razao nao e esquecimento:
     *
     *   - A recuperacao ja existe pela porta da frente. `createIntent` recebe
     *     `idempotencyKey: charge.id`, entao o operador tocar de novo devolve a
     *     MESMA intencao, com o id. A janela e "deu erro na tela e ninguem
     *     tentou de novo", nao "o dinheiro sumiu".
     *   - As duas saidas obvias sao piores. Chamar `createIntent` na varredura
     *     ARMARIA um aparelho no caso (a) — cobrar por engano e pior do que
     *     expirar por engano. Deixar a linha PENDING para sempre reproduz o
     *     travamento de sete dias que o comentario da reserva abandonada, logo
     *     abaixo, descreve como defeito medido em producao.
     *   - A saida boa (marcar a TENTATIVA de arm antes de sair, e so expirar
     *     quem nunca tentou) e coluna nova mais mudanca de varredura, desenhada
     *     contra semantica de provedor que ninguem mediu. `BLK-TEF-001` e
     *     bloqueio de HARDWARE justamente por isso: o que fecha aquele bloqueio
     *     e venda, cancelamento, QUEDA e retomada em aparelho real.
     *
     * Ate la a janela e inalcancavel: `TERMINAL_PAYMENTS` nasce `false`, as
     * rotas de pareamento respondem 404 com ela desligada e o painel nao monta.
     * Quem for fechar o BLK-TEF-001 tem aqui o caso (b) escrito por extenso,
     * que e o que uma pendencia declarada precisa ser.
     */

    if (
      charge.status === 'CANCELLED' ||
      charge.status === 'FAILED' ||
      !charge.providerChargeId
    ) {
      /*
       * RESERVA ABANDONADA — a cobranca que a fase 2 nunca alcancou.
       *
       * A emissao e em duas fases de proposito: a fase 1 reserva a linha e
       * commita, e SO DEPOIS a fase 2 emite o QR no provedor. Quando a fase 2
       * falha (provedor fora, token errado, rede), fica uma linha PENDING sem
       * `providerChargeId` — e ate 25/08/2026 ela nao tinha NENHUM caminho para
       * um estado terminal:
       *   - a varredura de stuck-paid exige `providerChargeId: { not: null }`,
       *     entao nunca a via;
       *   - a expiracao mora depois de `consultCharge(providerChargeId)`, que
       *     nao existe para ela.
       * Resultado medido em producao: uma cobranca de 18/08/2026 presa em
       * PENDING por sete dias, deixando a mesa com "Pix pendente" e escondendo
       * o botao de gerar um QR novo. Nao e dinheiro perdido — e uma conta que
       * o operador nao consegue destravar sozinho.
       *
       * Aqui nao ha nada a consultar: o provedor nunca soube desta cobranca.
       * Passado o prazo, o unico desfecho honesto e EXPIRED, e ele se decide
       * localmente. `status: 'PENDING'` no WHERE fecha a corrida com uma fase 2
       * atrasada que chegue no meio.
       */
      if (
        charge.status === 'PENDING' &&
        !charge.providerChargeId &&
        charge.expiresAt &&
        charge.expiresAt.getTime() < Date.now()
      ) {
        const expirada = await this.prisma.paymentCharge.updateMany({
          where: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
            status: 'PENDING',
            providerChargeId: null,
          },
          data: { status: 'EXPIRED' },
        });
        if (expirada.count === 1) return { ...charge, status: 'EXPIRED' };
      }
      return charge;
    }

    /*
     * COBRANCA DE OUTRO AMBIENTE NAO SE CONSULTA — em nenhuma direcao.
     *
     * `providerChargeId` so existe DENTRO do ambiente que o emitiu: um pedido
     * criado no sandbox nao existe em producao, e vice-versa. Consultar
     * atravessado devolve 404 para sempre, e o efeito nao e so ruido de log —
     * cada ciclo soma `failed`, e um `failed: 1` permanente e o disfarce
     * perfeito para a PRIMEIRA falha de verdade. Alarme que nunca zera e alarme
     * que ninguem le.
     *
     * QUANDO ISSO ACONTECE, e por que nao e hipotetico: o canario do Pix
     * (25/08/2026) troca `PAGSEGURO_ENV` de sandbox para producao, e o criterio
     * de reversao dele preve trocar de volta. No minuto da reversao, TODA
     * cobranca emitida em producao vira exatamente este caso. Esta guarda existe
     * para que a reversao — que precisa ser barata para ser usada — nao deixe
     * uma varredura permanentemente quebrada atras de si.
     *
     * Fica DEPOIS da reserva abandonada de proposito: aquela nao tem id de
     * provedor, entao nao pertence a ambiente nenhum e expira localmente sem
     * rede. Colocar esta guarda antes prenderia reservas mortas para sempre.
     *
     * E NAO muda status: a cobranca do outro ambiente nao esta errada, esta
     * fora de alcance. Marcar EXPIRED ou FAILED seria inventar um desfecho para
     * dinheiro que este processo nao tem como consultar.
     */
    /*
     * O PROVEDOR SAI DA LINHA, e nao do processo.
     *
     * Ate 25/08/2026 este caminho chamava `this.pagseguro` direto. Com o
     * Mercado Pago no sistema isso virou um buraco silencioso: a cobranca dele
     * seria consultada contra o PagBank, que responderia 404 para sempre — e um
     * `failed` permanente e o disfarce perfeito para a PRIMEIRA falha de
     * verdade.
     */
    const provider = await this.resolveAuthoritativeProvider(charge);
    if (provider?.contaTrocada) {
      return this.bloquearOrderPorContaTrocada(charge);
    }
    if (!provider) {
      /*
       * SEM CAMINHO AUTORITATIVO A COBRANCA FICA COMO ESTA.
       *
       * Nao ha desfecho honesto a inventar aqui: o vinculo da filial pode ter
       * sido revogado no painel do provedor cinco minutos atras, e a cobranca
       * do cliente continua viva do lado de la. Marcar EXPIRED seria declarar
       * "nao pago" sobre dinheiro que este processo nao consegue consultar.
       */
      this.logger.warn(
        JSON.stringify({
          event: 'pix_charge_without_authoritative_provider',
          chargeRef: opaqueOperationalRef(charge.id),
          provider: charge.provider,
        }),
      );
      return charge;
    }

    if (charge.environment !== provider.environment()) {
      this.logger.warn(
        JSON.stringify({
          event: 'pix_charge_skipped_other_environment',
          chargeRef: opaqueOperationalRef(charge.id),
          chargeEnvironment: charge.environment,
          currentEnvironment: provider.environment(),
        }),
      );
      return charge;
    }

    /*
     * PRE-PAGAMENTO JA RECONHECIDO NAO SE RE-CONSULTA.
     *
     * Cobranca de ticket para em PAID por construcao (ver o bloco grande
     * abaixo). Consultar de novo nao pode mudar nada — nao ha `Bill` para
     * receber o registro — e a varredura de stuck-paid casa esta linha em
     * TODO ciclo, porque `updatedAt` congela quando ela para. Sem este corte
     * era uma chamada de rede por cobranca por minuto, para sempre, so para
     * reconfirmar um fato que ja esta gravado.
     */
    if (dinheiroJaReconhecido && !provider.reportsDisputes) return charge;

    let consulted: Awaited<ReturnType<typeof provider.consultCharge>>;
    try {
      consulted = await provider.consultCharge(charge.providerChargeId);
    } catch (error) {
      /*
       * A MAQUININHA COM TELA: o `/v1/payments` RESPONDEU e recusou a
       * identidade do pagamento que a order apontou (referencia de outra
       * cobranca, conta, ambiente, captura ou valor). Repetir nao muda a
       * resposta, e deixar a linha PENDING com o id gravado era o estado mudo
       * de fase PAID: mesa e Smart presas, nada lancado, nenhuma campainha.
       * Para em POST_BLOCKED `TERMINAL_PAYMENT_UNVERIFIED` com o aviso, e o
       * gerente confere. "Provedor fora" (qualquer outro erro) continua
       * subindo, e a proxima passagem tenta de novo.
       */
      if (
        ehCobrancaOrders(charge) &&
        error instanceof IntegrationAdapterError &&
        error.code === MERCADOPAGO_PAYMENT_UNVERIFIED
      ) {
        return this.bloquearOrderPagamentoNaoConferido(charge);
      }
      throw error;
    }

    /*
     * A DISPUTA DECIDE ANTES DE "PAGO OU NAO" (02/09/2026).
     *
     * `paid: false` numa cobranca que ja tinha dinheiro nao e "o cliente
     * ainda nao pagou": e o provedor dizendo que o dinheiro esta contestado ou
     * saiu. Sem este desvio a cobranca cairia no ramo de expiracao logo
     * abaixo — que so escreve em PENDING — e voltaria intocada, SETTLED, com a
     * conta ja debitada do outro lado.
     *
     * So cobranca com dinheiro entra: PAID, SETTLED, DISPUTED — e a PENDING
     * COM MARCADOR DE VALOR. Um `refunded` sobre uma PENDING limpa e o mesmo
     * que nunca ter pago, e o caminho de expiracao continua sendo o certo
     * para ela.
     *
     * A QUARTA FORMA NASCEU DEPOIS DESTE COMENTARIO (02/09/2026). Decidir
     * "quem tem dinheiro" pelo STATUS era exato enquanto todo dinheiro
     * reconhecido virava PAID. O trilho do cartao criou o contrario disso: o
     * provedor CAPTUROU, o valor nao confere (ou veio ilegivel), e a linha
     * fica PENDING com `PAGSEGURO_AMOUNT_*` de proposito — o razao nao copia
     * um pedido quando nao ha comprovante para copiar. O Pix chega ao mesmo
     * estado quando a reconsulta traz `paid: true` com outro valor. Nos dois
     * casos ha dinheiro na conta do provedor com status PENDING, e sem esta
     * linha o `charged_back` desse cliente caia no ramo de expiracao logo
     * abaixo: a cobranca virava EXPIRED e sumia de TUDO (AMOUNT_UNVERIFIED
     * exige PENDING, DISPUTE exige DISPUTED/CHARGED_BACK, nenhum ramo da
     * varredura casa EXPIRED), sem PaymentReversal, sem CHARGED_BACK e sem
     * alerta — um chargeback silencioso sobre dinheiro que ninguem conferiu.
     */
    const disputa = consulted.dispute ?? null;
    const comDinheiro =
      charge.status === 'PAID' ||
      charge.status === 'SETTLED' ||
      charge.status === 'DISPUTED' ||
      (charge.status === 'PENDING' &&
        isAmountUnverifiedMarker(charge.settleError));
    if (disputa && comDinheiro) {
      const convergida = await this.convergirDisputa(
        charge,
        consulted,
        disputa,
      );
      await this.resolverAvisoSeAMarcaSaiu(charge, convergida);
      return convergida;
    }
    if (charge.status === 'DISPUTED') {
      // Sem disputa no provedor e com o dinheiro la de novo: a casa ganhou.
      // Qualquer outra combinacao (nem pago, nem disputa) fica como esta ate
      // o proximo aviso — inventar um desfecho aqui seria decidir dinheiro.
      return consulted.paid
        ? this.encerrarDisputaAFavorDaCasa(charge, consulted)
        : charge;
    }
    /*
     * Ja liquidada, ou pre-pagamento ja reconhecido sobre o ticket: a UNICA
     * novidade que um webhook poderia trazer era a disputa, tratada acima.
     * Seguir adiante re-liquidaria (ou re-acenderia a fila) por um aviso que
     * nao mudou nada.
     */
    if (
      charge.status === 'SETTLED' ||
      (charge.status === 'PAID' && charge.publicOrderTicketId)
    ) {
      return charge;
    }

    if (!consulted.paid) {
      /*
       * A MAQUININHA COM TELA JA VIU O DINHEIRO: a order disse `processed`
       * (o aparelho aprovou) ou `refunded` (aprovou e devolveu na propria
       * Smart, e o `processed` se perdeu), e a linha mostra fase PAID. A
       * regra e a mesma da maquina e da conta trocada (`orderViuDinheiro`):
       * guardar so `processed` deixava a order `refunded` exatamente no
       * estado que este ramo existe para matar.
       *
       * Um `/v1/payments` legivel, com a identidade certa e SEM credito
       * (`approved` sem `accredited`, como `partially_refunded` por um
       * estorno no painel antes da liquidacao, ou `refunded` sobre a linha
       * PENDING, que `comDinheiro` acima nao leva a disputa) nao e "ainda
       * nao pagou": e pagamento que nao confere. A expiracao local exclui a
       * linha Orders de proposito, entao voltar a linha como esta era o PAID
       * mudo (mesa e Smart presas, nada lancado, nenhuma campainha). Para em
       * POST_BLOCKED `TERMINAL_PAYMENT_UNVERIFIED` com o aviso, uma vez por
       * marca, e a varredura reconsulta: a conferencia que passar lanca.
       *
       * O `refunded` NAO PARA AQUI. Na varredura seguinte a linha ja e PAID,
       * entao `comDinheiro` a leva a `convergirDisputa`: dinheiro que saiu
       * por fora, CHARGED_BACK (fase CHARGED_BACK, a mesa e a Smart soltas)
       * com o estorno forcado marcado `CHARGEBACK_JOURNAL_MISSING` (nada foi
       * lancado, entao nada ha a reverter), o aviso da disputa, e o aviso
       * desta marca resolvido (`resolverAvisoSeAMarcaSaiu`). E o mesmo
       * desfecho de toda PAID sem lancamento devolvida no provedor.
       */
      if (ehCobrancaOrders(charge) && orderViuDinheiro(charge)) {
        return this.bloquearOrderPagamentoNaoConferido(charge);
      }
      /*
       * O MARCADOR DE VALOR SEGURA A EXPIRACAO (02/09/2026).
       *
       * `PENDING + PAGSEGURO_AMOUNT_*` significa "o provedor capturou e nos
       * nao conseguimos conferir quanto" — a unica classe de PENDING que
       * existe justamente porque o cliente PAGOU. Escrever EXPIRED nela e
       * declarar "nao pago" sobre dinheiro que esta na conta do provedor, e
       * ainda apaga a linha da lista de dinheiro preso (AMOUNT_UNVERIFIED
       * filtra por PENDING) e de todo ramo da varredura. Ela fica onde esta,
       * alarmada, ate a reconsulta trazer o valor ou um humano conciliar.
       */
      if (
        charge.expiresAt &&
        charge.expiresAt.getTime() < Date.now() &&
        charge.status === 'PENDING' &&
        !isAmountUnverifiedMarker(charge.settleError) &&
        // Linha Orders com order: so o provedor vence (secao 6.5).
        !ehCobrancaOrders(charge)
      ) {
        return this.prisma.paymentCharge.update({
          where: {
            tenantId_branchId_id: {
              tenantId: charge.tenantId,
              branchId: charge.branchId,
              id: charge.id,
            },
          },
          data: { status: 'EXPIRED' },
        });
      }
      return charge;
    }

    /*
     * O VALOR PAGO TEM DE SER O VALOR COBRADO — antes de qualquer escrita.
     *
     * O provedor confirma o VERBO (PAID) e o VALOR (`paidCents`). Ate 23/08
     * so o verbo era lido: um PAID de 10 centavos liquidava uma conta de
     * 5.000 com `charge.amountCents`, porque o razao copiava o pedido e nao o
     * comprovante. Divergencia aqui e recusada FECHADA: a cobranca nao vira
     * PAID, nada entra no razao, e o fato fica gravado em `settleError` para
     * conciliacao manual — e alertado no log estruturado.
     *
     * VALOR AUSENTE recebe o MESMO tratamento desde 24/08. Ate entao ele
     * seguia o contrato anterior ("o provedor nao informou, nada a conferir")
     * e liquidava com `charge.amountCents` — o razao copiando o PEDIDO
     * justamente onde nao havia COMPROVANTE para copiar. `paidChargeCents` le
     * `amount.summary.paid` com `amount.value` de reserva, entao null aqui
     * significa corpo ilegivel, e nao operacao normal: recusar e raro por
     * construcao, e quando acontece e exatamente o caso que um humano precisa
     * ver. Uma reconsulta que traga o valor liquida sozinha na varredura.
     */
    // A construcao da recusa mora em `recusaDeValor`, compartilhada com o
    // trilho do cartao — ver o cabecalho dela sobre por que saiu daqui.
    const amountRefusal = recusaDeValor(
      charge.amountCents,
      consulted.paidCents,
      'pix',
    );
    if (amountRefusal) {
      const marker = amountRefusal.marker;
      this.logger.warn(
        JSON.stringify({
          event: amountRefusal.event,
          chargeRef: opaqueOperationalRef(charge.id),
          expectedCents: charge.amountCents,
          paidCents: consulted.paidCents,
        }),
      );
      if (charge.settleError === marker) return charge;
      const recusada = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { settleError: marker.slice(0, 500) },
      });
      /*
       * A CAMPAINHA TAMBEM AQUI, e nao so em `markSettleFailure`.
       *
       * Este ramo NAO passa por aquele metodo: ele carimba `settleError` com um
       * `update` proprio e retorna. Enquanto o aviso morasse so la, a classe
       * `AMOUNT_UNVERIFIED` — o provedor dizendo que pagou um valor diferente do
       * cobrado — seria a unica das tres a continuar muda, que e justamente a
       * que ninguem consegue resolver sozinho e a que mais parece fraude.
       *
       * Depois do `if (charge.settleError === marker)` acima de proposito: a
       * varredura repassa pela mesma cobranca a cada ciclo, e so ha novidade
       * quando o marcador MUDA.
       */
      await this.avisarDinheiroPreso(recusada, marker);
      return recusada;
    }

    /*
     * A MAQUININHA COM TELA LANCA PELO TIPO REAL DO PAGAMENTO (S60), relido
     * agora junto com a autorizacao e a referencia da credenciadora (dados da
     * nota). Tipo sem lancamento (vale, Pix, saldo sem a D-20): a linha fica
     * PAID com `TERMINAL_METHOD_UNMAPPED:<tipo>` e o gerente lanca e confere;
     * nunca vira credito calado.
     */
    const ordens = ehCobrancaOrders(charge)
      ? this.retratoDaOrderNaLiquidacao(charge, consulted.terminalCard)
      : null;
    if (ordens && ordens.lancamento.kind === 'unmapped') {
      return this.bloquearOrderSemLancamento(
        charge,
        ordens.cartao,
        ordens.lancamento.tipo,
      );
    }

    const dadosDoPago = {
      status: 'PAID' as const,
      paidAt: charge.paidAt ?? new Date(),
      /*
       * O VALOR CONFERIU: O MARCADOR DE VALOR SAI JUNTO.
       *
       * A linha pode estar chegando aqui depois de uma recusa de valor
       * (divergente/ilegivel) que a reconsulta resolveu — o caso "ilegivel
       * ate o provedor voltar a informar". Ate 02/09/2026 o `update` para
       * PAID nao tocava em `settleError`, e a linha ficava PAID com
       * `PAGSEGURO_AMOUNT_*`: o reconciliador conta `PAID && settleError`
       * como `requiresManual` para sempre, e `attentionOf` a lista como
       * AMOUNT_UNVERIFIED — dinheiro que ja conferiu, alarmado como preso.
       * Cobranca de ticket para em PAID por construcao (ver abaixo), entao
       * nela o marcador nunca seria limpo pelo SETTLED.
       *
       * SO o marcador de valor, e so ele: qualquer outro `settleError` que
       * esteja na linha nao foi resolvido por esta conferencia.
       */
      settleError:
        isAmountUnverifiedMarker(charge.settleError) ||
        charge.settleError === TERMINAL_PAYMENT_UNVERIFIED
          ? null
          : undefined,
      /*
       * O QUE O PROVEDOR AFIRMOU — e so isso.
       *
       * `netCents` sai de `amountCents - feeCents` unicamente quando a taxa
       * VEIO na resposta. Sem ela o liquido tambem fica nulo: derivar do
       * bruto gravaria "nada foi retido", que e o que `PIX_EXTERNAL`
       * significa e o que esta cobranca justamente nao e — e o numero so
       * seria contestado no extrato, um mes depois.
       *
       * Os `?? undefined` preservam o que ja estava gravado: uma reconsulta
       * cujo corpo veio sem a taxa nao pode APAGAR a taxa que uma resposta
       * anterior trouxe.
       */
      feeCents: consulted.feeCents ?? undefined,
      // `== null` cobre nulo E ausente. Com `=== null`, uma resposta sem a
      // chave (`undefined`) escapava para a subtracao e gravava `NaN`, que o
      // Prisma recusa numa coluna `Int` — a liquidacao inteira morreria por
      // causa de um campo opcional. O tipo diz `number | null`, mas quem
      // constroi o objeto nem sempre e o client tipado.
      netCents:
        consulted.feeCents == null
          ? undefined
          : charge.amountCents - consulted.feeCents,
      settlementDate: consulted.settlementDateIso
        ? new Date(consulted.settlementDateIso)
        : undefined,
      ...(ordens ? ordens.cartao : {}),
    };
    /*
     * A LINHA ORDERS JA PARADA COM A MESMA MARCA NAO SE REGRAVA (S58, falha
     * de lancamento). A varredura a repassa a cada ciclo na passada das
     * paradas, e um `update` de mesmo valor move o `@updatedAt`, que e o
     * "Parada desde" da fila de dinheiro preso. So escreve o que muda
     * (a marca de conferencia que sai, um dado do cartao novo).
     */
    const paid =
      ordens &&
      charge.status === 'PAID' &&
      !escritaMudaALinha(charge, dadosDoPago)
        ? charge
        : await this.prisma.paymentCharge.update({
            where: {
              tenantId_branchId_id: {
                tenantId: charge.tenantId,
                branchId: charge.branchId,
                id: charge.id,
              },
            },
            data: dadosDoPago,
          });

    /*
     * COBRANCA DE TICKET PARA NA LIQUIDACAO PROVISORIA, e isso e proposital.
     *
     * O pedido do link ainda nao tem `Bill` — e criar uma aqui refaria o erro
     * que a arquitetura inteira existe para impedir: comida, comanda e estoque
     * nascendo de uma intencao anonima, sem humano nenhum no meio. O dinheiro
     * fica reconhecido como PAGO no jornal da cobranca; quem o leva para o
     * caixa e o ACEITE, que cria a conta e migra a cobranca para ela (ver
     * `migrarCobrancaDoTicket` no inbox).
     *
     * Se o pedido for recusado ou expirar, o mesmo caminho estorna — o dinheiro
     * nunca fica preso num limbo sem dono.
     *
     * O QUE MUDOU: PARAR NAO E MAIS FICAR CALADO. Numa filial que exige
     * pagamento antes (`publicOrderPaymentFirst`), o ticket nasce RETIDO — fora
     * da fila, sem aviso, sem aceite automatico — e esta e a unica linha do
     * sistema que sabe, com prova do provedor, que o dinheiro entrou. Sem o
     * aviso daqui o pedido pago ficaria invisivel ate expirar: o cliente
     * pagaria e a comida nunca comecaria.
     *
     * O `await` e proposital e o hub NUNCA propaga erro (ver
     * `PublicOrderReleaseHub`): a liquidacao nao pode ser desfeita por uma
     * falha ao acender a fila.
     */
    if (paid.publicOrderTicketId) {
      await this.publicOrderRelease?.releaseAfterPayment({
        tenantId: paid.tenantId,
        branchId: paid.branchId,
        ticketId: paid.publicOrderTicketId,
      });
    }
    if (!paid.billId) return paid;

    // Lido da LINHA e nao do formato da resposta: uma cobranca de cartao cujo
    // retrato nao veio (provedor omisso, resposta parcial) continua sendo de
    // cartao, e e exatamente nela que a adivinhacao erraria.
    const lancamento =
      ordens && ordens.lancamento.kind === 'post'
        ? ordens.lancamento
        : lancamentoDoTrilho(paid.rail, paid.terminalKind);

    try {
      await this.bills.registerPayment(
        settlementActor(charge.tenantId, charge.branchId),
        paid.billId,
        {
          /*
           * `PIX_ONLINE`, NAO `PIX_EXTERNAL`. Os dois sao Pix; o dinheiro esta
           * em lugares diferentes. `PIX_EXTERNAL` afirma que o cliente
           * transferiu para a chave da casa — cai na conta do dono, no dia,
           * sem taxa, e por isso entra na conferencia do fechamento. Este aqui
           * caiu no gateway, chega liquido de MDR e so bate contra o extrato do
           * PagSeguro. Enquanto compartilhavam o mesmo valor, o turno fechava
           * conferindo dinheiro ausente do extrato do operador.
           *
           * E `CARD_ONLINE` QUANDO O TRILHO E CARTAO. Isto aqui era a constante
           * `'PIX_ONLINE'`, e enquanto fosse, TODA venda de cartao entraria no
           * razao como Pix: o relatorio somaria no balde errado, o fechamento
           * conferiria contra o extrato errado e a taxa de cartao (maior, e
           * variavel por parcela) apareceria como taxa de Pix. Nenhum desses
           * erros aparece como erro — eles aparecem como um mes que nao fecha.
           * O trilho e coluna justamente para nao precisar ser adivinhado.
           */
          method: lancamento.method,
          amountCents: charge.amountCents,
          billSplitId: charge.billSplitId ?? undefined,
          /*
           * A NOTA NOMEIA O PROVEDOR DA LINHA, e nao um cravado no codigo.
           *
           * Ate 25/08/2026 esta nota dizia "PagSeguro" em TODA liquidacao —
           * inclusive nas do Mercado Pago, que ja podiam acontecer. Uma mentira
           * escrita no livro do dinheiro, e do tipo mais caro: ela nao quebra
           * nada, nao aparece em teste nenhum, e so e descoberta por alguem
           * tentando casar a nota com o extrato e nao conseguindo entender por
           * que a conta nao fecha.
           */
          note: `${lancamento.rotulo} ${nomeDoProvedor(
            charge.provider,
          )} (${charge.providerChargeId})`,
          /*
           * O CAIXA FECHADO DEIXA DE ENGOLIR DINHEIRO JA PAGO — 29/08/2026.
           *
           * O DEFEITO. Esta chamada ia sem `walletReason`. Sem ele,
           * `resolvePaymentDestination` (bills/payment-destination.ts:26-40)
           * devolve BLOCKED quando a filial exige caixa aberto e nao ha um, e
           * `registerPayment` lanca `CASH_REGISTER_REQUIRED`. O `catch` logo
           * abaixo captura, carimba `markSettleFailure` e devolve a cobranca —
           * ou seja: o provedor CONFIRMOU o pagamento, o cliente foi debitado, e
           * o dinheiro nao entrou no razao porque ninguem tinha aberto a gaveta.
           * A cobranca ia parar na fila de `SETTLE_BLOCKED`
           * (`payment-attention.query.ts:71-75`) esperando um humano perceber.
           *
           * Nao era um caso raro: cobranca online liquida por VARREDURA e por
           * webhook, em qualquer hora do dia — inclusive antes da abertura do
           * caixa e depois do fechamento, que e justamente quando o link publico
           * de delivery mais vende.
           *
           * A CURA REUSA O QUE JA EXISTE, e nao inventa destino novo. A carteira
           * da filial e exatamente o lugar previsto para "dinheiro aceito sem
           * caixa aberto, com motivo declarado", com trava propria e entrada
           * compensatoria no estorno (`CashWalletService`).
           *
           * O COMPORTAMENTO COM CAIXA ABERTO NAO MUDA, e a garantia nao esta
           * aqui — esta na primeira linha do resolvedor: `if (hasOpenRegister)
           * return { kind: 'REGISTER' }`. `walletReason` so tem efeito SEM caixa
           * aberto, entao mandar o motivo SEMPRE e seguro: havendo gaveta, o
           * pagamento continua pertencendo a ela, e desviar dinheiro para a
           * carteira com o caixa aberto seria um buraco na conferencia. Por isso
           * este campo nao vem dentro de um `if` — um `if` aqui duplicaria, num
           * segundo lugar, uma decisao que ja tem dono.
           *
           * O motivo NOMEIA o trilho e o provedor de proposito: ele e o que o
           * dono le no extrato da carteira para saber contra qual extrato
           * conferir. "Sem caixa aberto" sozinho descreveria a causa e esconderia
           * onde o dinheiro esta.
           */
          walletReason: `${lancamento.rotulo} ${nomeDoProvedor(
            charge.provider,
          )} liquidado sem caixa aberto`,
        },
        `payment-charge:${charge.id}`,
      );
      const liquidada = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { status: 'SETTLED', settledAt: new Date(), settleError: null },
      });
      await this.resolverAvisoSeAMarcaSaiu(charge, liquidada);
      return liquidada;
    } catch (error) {
      const descriptor = safeErrorDescriptor(error);
      this.logger.warn(
        JSON.stringify({
          event: 'pix_charge_paid_unsettled',
          chargeRef: opaqueOperationalRef(paid.id),
          ...descriptor,
        }),
      );
      /*
       * Na maquininha com tela, a conta ja paga por outro meio tem nome
       * proprio (S58): a tela oferece "Estornar R$ X", e nao "Tentar lancar".
       */
      const motivo =
        ordens &&
        codigoDoErro(error) === 'PAYMENT_TARGET_RECONCILIATION_REQUIRED'
          ? TERMINAL_TARGET_ALREADY_PAID
          : descriptor.errorType;
      /*
       * A MESMA FALHA SOBRE A MESMA MARCA NAO E NOVIDADE, na linha Orders: nao
       * regrava o carimbo (o "Parada desde") e nao toca a campainha de novo,
       * senao o CRITICAL que o gerente resolveu ou dispensou renasceria a cada
       * varredura. A regra "um aviso por marca" das tres marcas da maquininha
       * (`marcarOrderSemLancamento`). O legado segue regravando: e o que o
       * leva para o fim da fila principal da varredura.
       *
       * O ECO DO JOURNAL TAMBEM NAO E NOVIDADE. A recusa da primeira tentativa
       * deixa a chave `payment-charge:{id}` sem resposta concluida, e toda
       * tentativa seguinte ouve `IDEMPOTENCY_COMMAND_PENDING` (depois
       * `IDEMPOTENCY_OUTCOME_UNKNOWN`), e nao a recusa de novo. Sobre a linha
       * cuja marca esta passagem nao limpou, isso e a mesma falha ecoando:
       * gravar "ConflictException" por cima apagaria a S58, e a tela trocaria
       * "Estornar R$ X" por "Tentar lancar", que nunca vai lancar.
       */
      const ecoDoJournal =
        charge.settleError !== null &&
        paid.settleError === charge.settleError &&
        ECOS_DO_JOURNAL_DE_LANCAMENTO.has(codigoDoErro(error) ?? '');
      if (
        ordens &&
        charge.status === 'PAID' &&
        (charge.settleError === motivo.slice(0, 500) || ecoDoJournal)
      ) {
        return paid;
      }
      return await this.markSettleFailure(paid, motivo);
    }
  }

  /**
   * O que a liquidacao da order grava e como lanca: o cartao relido no
   * `/v1/payments` vence o retrato da order (o pagamento e a autoridade), e o
   * tipo REAL decide o metodo do razao.
   */
  private retratoDaOrderNaLiquidacao(
    charge: PaymentCharge,
    cartao: MercadoPagoTerminalCard | undefined,
  ): {
    cartao: {
      cardPaymentType?: string;
      cardBrand?: string;
      cardLast4?: string;
      installments?: number;
      authorizationCode?: string;
      cardAcquirerReference?: string;
    };
    lancamento: ReturnType<typeof lancamentoDaOrder>;
  } {
    const tipo = cartao?.paymentTypeId ?? charge.cardPaymentType;
    return {
      cartao: {
        ...(tipo ? { cardPaymentType: tipo } : {}),
        ...(cartao?.paymentMethodId
          ? { cardBrand: cartao.paymentMethodId }
          : {}),
        ...(cartao?.last4 ? { cardLast4: cartao.last4 } : {}),
        ...(cartao?.installments ? { installments: cartao.installments } : {}),
        ...(cartao?.authorizationCode
          ? { authorizationCode: cartao.authorizationCode }
          : {}),
        ...(cartao?.acquirerReference
          ? { cardAcquirerReference: cartao.acquirerReference }
          : {}),
      },
      lancamento: lancamentoDaOrder({
        cardPaymentType: tipo,
        terminalSurface: charge.terminalSurface,
      }),
    };
  }

  /** PAID sem lancamento: o meio pago na maquininha nao tem trilho no razao (S60). */
  private async bloquearOrderSemLancamento(
    charge: PaymentCharge,
    cartao: ReturnType<
      PaymentChargesService['retratoDaOrderNaLiquidacao']
    >['cartao'],
    tipo: string,
  ): Promise<PaymentCharge> {
    const marcador = `${TERMINAL_METHOD_UNMAPPED_PREFIX}${tipo}`.slice(0, 64);
    // So chega aqui quem passou por `recusaDeValor`: o valor acabou de
    // conferir, e um marcador de valor velho pode sair.
    const { bloqueada, marcou } = await this.marcarOrderSemLancamento(
      charge,
      marcador,
      cartao,
      true,
    );
    if (marcou) await this.avisarDinheiroPreso(bloqueada, marcador);
    return bloqueada;
  }

  /**
   * PAID sem lancamento porque o `/v1/payments` nao confere o pagamento que a
   * order apontou (`TERMINAL_PAYMENT_UNVERIFIED`): recusou a identidade
   * (referencia de outra cobranca, conta, ambiente, captura ou valor) ou a
   * leu sem credito. A order disse `processed`: o aparelho aprovou. O MaWall
   * nao confere, entao nao lanca; a linha segura a mesa e o gerente decide.
   * A varredura reconsulta (POST_BLOCKED retenta, S57) e, se a conferencia
   * passar, a marca sai e o lancamento entra.
   */
  private async bloquearOrderPagamentoNaoConferido(
    charge: PaymentCharge,
  ): Promise<PaymentCharge> {
    const { bloqueada, marcou } = await this.marcarOrderSemLancamento(
      charge,
      TERMINAL_PAYMENT_UNVERIFIED,
    );
    if (marcou) {
      this.logger.error(
        JSON.stringify({
          event: 'terminal_order_payment_unverified',
          chargeRef: opaqueOperationalRef(charge.id),
        }),
      );
      await this.avisarDinheiroPreso(
        bloqueada,
        TERMINAL_PAYMENT_UNVERIFIED,
        TEXTO_DO_PAGAMENTO_NAO_CONFERIDO,
      );
    }
    return bloqueada;
  }

  /**
   * PAID sem lancamento porque a conta que recebeu nao e mais a da filial
   * (S62). A order disse `processed` (e por isso a linha tem o id do
   * pagamento); consultar o pagamento com a credencial nova seria perguntar a
   * conta errada. O gerente confere antes de lancar.
   */
  private async bloquearOrderPorContaTrocada(
    charge: PaymentCharge,
  ): Promise<PaymentCharge> {
    const { bloqueada, marcou } = await this.marcarOrderSemLancamento(
      charge,
      TERMINAL_ACCOUNT_CHANGED,
    );
    if (marcou) {
      await this.avisarDinheiroPreso(bloqueada, TERMINAL_ACCOUNT_CHANGED);
    }
    return bloqueada;
  }

  /**
   * A ESCRITA DOS TRES POST_BLOCKED DA MAQUININHA, e a regra "um aviso por
   * marca" que vale para os tres.
   *
   * A varredura reconsulta toda linha PAID com o id do pagamento a cada ciclo
   * (POST_BLOCKED retenta). Marca igual a lida e nada novo: nao regrava o
   * estado e nao toca a campainha, senao o gerente que resolve ou dispensa o
   * alerta ganharia outro, CRITICAL, na proxima passagem, para sempre. Nem o
   * `updatedAt` se move: ele e o "Parada desde" da fila de dinheiro preso. A
   * linha parada nao toma a vaga de ninguem porque a varredura a lista numa
   * passada propria, depois das vivas e com cota e rodizio proprios
   * (`reconcileStuckCharges`). Marca nova
   * escreve por CAS sobre o estado LIDO (`status`, `settleError`,
   * `providerChargeId`): a tela e a varredura correndo juntas
   * leem a mesma linha e so uma ganha (e so ela avisa), e uma consulta velha
   * que recusou nao regrava a marca sobre a conferencia concorrente que
   * passou (ela ja mudou o status ou limpou a marca, e o CAS nao casa).
   *
   * A MARCA NAO APAGA O QUE A LINHA JA DIZ (`terminalMarkMayReplace`). Ela
   * escreve sobre nada ou sobre outra das tres marcas; sobre o marcador de
   * valor so quando a mesma passagem conferiu o valor (`valorConferido`).
   * Qualquer outro (`TARGET_ALREADY_PAID` da S58, uma falha de lancamento,
   * o marcador de valor de uma linha AMOUNT_HELD que a conta trocada
   * alcancou) fica: ja acendeu o proprio aviso, e e ele que diz ao gerente o
   * que fazer. A linha AMOUNT_HELD continua PENDING, e nao vira PAID por uma
   * consulta que nao conferiu nada.
   */
  private async marcarOrderSemLancamento(
    charge: PaymentCharge,
    marcador: string,
    cartao: ReturnType<
      PaymentChargesService['retratoDaOrderNaLiquidacao']
    >['cartao'] = {},
    valorConferido = false,
  ): Promise<{ bloqueada: PaymentCharge; marcou: boolean }> {
    if (charge.status !== 'PENDING' && charge.status !== 'PAID') {
      return { bloqueada: charge, marcou: false };
    }
    if (
      charge.settleError === marcador ||
      !terminalMarkMayReplace(charge.settleError, valorConferido)
    ) {
      return { bloqueada: charge, marcou: false };
    }
    const marcada = await this.prisma.paymentCharge.updateMany({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        id: charge.id,
        status: charge.status,
        settleError: charge.settleError,
        providerChargeId: charge.providerChargeId,
      },
      data: {
        status: 'PAID',
        paidAt: charge.paidAt ?? new Date(),
        settleError: marcador,
        ...cartao,
      },
    });
    return {
      bloqueada: await this.relerCobranca(charge),
      marcou: marcada.count === 1,
    };
  }

  /**
   * Carimbo de falha de liquidacao — valido SOMENTE enquanto a cobranca ainda
   * nao liquidou.
   *
   * CONCORRENCIA: dez webhooks do mesmo pagamento correm juntos. O perdedor
   * estoura `ConflictException` DEPOIS de outro ja ter liquidado, e gravar o
   * nome da excecao aqui carimbava "dinheiro exigindo humano" numa cobranca
   * que ja fechou: a varredura contava o caso em `requiresManual` e mandava o
   * operador conferir o extrato de algo que estava certo. Fila de conciliacao
   * com falso positivo e pior que fila vazia — ensina a ignorar a fila.
   *
   * A guarda vive DENTRO do proprio UPDATE. Ler o status antes e escrever
   * depois reabriria exatamente a janela que este metodo existe para fechar, e
   * o banco e o unico lugar onde as duas coisas acontecem juntas.
   *
   * Existe como metodo proprio porque a corrida real nao se reproduz em teste
   * sem instrumentar o interleaving: aqui a invariante e exercitavel direto,
   * com o Postgres de verdade decidindo se a linha casa.
   */
  private async markSettleFailure(
    charge: PaymentChargeLocator,
    failureType: string,
  ): Promise<PaymentCharge> {
    const identity = {
      tenantId: charge.tenantId,
      branchId: charge.branchId,
      id: charge.id,
    };
    await this.prisma.paymentCharge.updateMany({
      // `tenantId` LITERAL, e nao espalhado de `identity`: o gate de escopo le
      // o AST, e um spread esconde dele a chave que ele existe para conferir.
      // A guarda de tenant vale exatamente o que o verificador consegue ver.
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        id: charge.id,
        status: { not: 'SETTLED' },
      },
      data: { settleError: failureType.slice(0, 500) },
    });
    const current = await this.prisma.paymentCharge.findUnique({
      where: { tenantId_branchId_id: identity },
    });
    if (!current) {
      throw new NotFoundException('Cobranca nao encontrada');
    }
    await this.avisarDinheiroPreso(current, failureType);
    return current;
  }

  /**
   * O AVISO DE DINHEIRO PRESO — o empurrao que faltava (29/08/2026).
   *
   * =====================================================================
   * O QUE JA EXISTIA, E O QUE NAO
   * =====================================================================
   *
   * A CLASSIFICACAO existe e e boa: `payment-attention.query.ts` separa as
   * quatro formas de dinheiro preso (`SETTLE_BLOCKED`, `AMOUNT_UNVERIFIED`,
   * `REFUND_IN_FLIGHT`, `REFUND_DEAD_LETTER`) e `GET /payments/charges` as
   * lista. O ESTORNO MORTO ja avisa, por conta propria
   * (`refund-intent.service.ts:890`, tipo `PAYMENT_REFUND_DEAD_LETTER`).
   *
   * O que nao existia era aviso para as OUTRAS TRES — as que nascem aqui. Elas
   * tinham porta de leitura e nenhuma campainha: o operador so descobre a
   * cobranca presa se pensar em abrir aquela lista. Uma fila que so e vista por
   * quem procura nao e uma fila, e um arquivo. Quem descobria era o cliente
   * ligando, que e exatamente o estado que o modulo de leitura foi criado para
   * acabar — e ele acabou com metade dele.
   *
   * =====================================================================
   * POR QUE `createOrUpdate` E NAO UM `create` DIRETO
   * =====================================================================
   *
   * O vizinho de estorno grava a linha com `tx.operationalAlert.create` cru, e
   * ali isso e seguro: um `RefundIntent` morre UMA vez (a transicao exige
   * `status: PROCESSING`), entao nunca ha segunda insercao para a mesma linha.
   *
   * Aqui seria um defeito. A varredura de reconciliacao passa pela mesma
   * cobranca presa a cada ciclo, e cada passagem reexecuta este carimbo — com um
   * `create` cru, a segunda passagem bateria no indice parcial de alertas ativos
   * e estouraria P2002 DENTRO do caminho da liquidacao. `createOrUpdate` e
   * exatamente o primitivo que resolve isso: ele reconhece o alerta ativo pelo
   * trio (tipo, entidade, id da entidade) e ATUALIZA em vez de duplicar — e de
   * quebra emite o evento de tempo real e aciona a entrega ao humano, que o
   * `create` cru nao faz.
   *
   * =====================================================================
   * POR QUE @Optional, E POR QUE ENGOLIR O ERRO
   * =====================================================================
   *
   * A dependencia e opcional e o `catch` e largo pela MESMA regra: avisar sobre
   * dinheiro nunca pode ser motivo de o dinheiro nao ser processado. Um alerta
   * que falha e um alerta perdido; uma liquidacao que falha por causa do alerta
   * e dinheiro do cliente parado. E o mesmo desenho de `measureExposure` no
   * monitor de reconciliacao — a observabilidade nao derruba a coisa observada.
   */
  private async avisarDinheiroPreso(
    charge: PaymentCharge,
    failureType: string,
    /**
     * O texto proprio de um caso que a classe nao descreve com verdade (a
     * classe continua a mesma, e e ela que liga o alerta a fila de atencao).
     */
    texto?: { title: string; message: string },
  ): Promise<void> {
    if (!this.alerts) return;
    try {
      const classe = classeDoDinheiroPreso(charge.settleError);
      await this.alerts.createOrUpdate({
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        type: PAYMENT_CHARGE_STUCK,
        severity: AlertSeverity.CRITICAL,
        title: texto?.title ?? TITULO_DE_PRESO[classe],
        message: texto?.message ?? MENSAGEM_DE_PRESO[classe],
        entity: 'PaymentCharge',
        entityId: charge.id,
        /*
         * O CONTEXTO ACIONAVEL, e so o que e acionavel. Quem abre este alerta
         * precisa saber CONTRA O QUE conferir (provedor e trilho), QUANTO
         * (valor) e ONDE olhar no extrato do provedor (`providerChargeId`). O
         * tipo da falha entra porque separa "o dominio recusou" de "o valor nao
         * confere" sem obrigar a abrir a cobranca.
         *
         * `attention` repete a classe da rota de leitura de proposito: e a chave
         * que liga o alerta a linha correspondente em `GET /payments/charges`.
         */
        metadata: {
          attention: classe,
          rail: charge.rail,
          provider: charge.provider,
          providerChargeId: charge.providerChargeId,
          amountCents: charge.amountCents,
          failureType,
          billId: charge.billId,
        },
      });
    } catch (error) {
      // Perder o aviso e ruim; perder a liquidacao e pior. O log fica como
      // rastro de que houve dinheiro preso sem campainha.
      this.logger.error(
        JSON.stringify({
          event: 'payment_charge_stuck_alert_failed',
          chargeRef: opaqueOperationalRef(charge.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * A LINHA PAID COM UMA DAS TRES MARCAS DA MAQUININHA saiu de PAID por esta
   * liquidacao: SETTLED (a conferencia passou e lancou) ou CHARGED_BACK (o
   * dinheiro saiu no provedor; o aviso da disputa conta o resto). O texto do
   * aviso dessas marcas diz "nada foi lancado e a mesa fica presa", falso nos
   * dois casos, e um `approved` sem `accredited` que se resolve sozinho
   * virava um CRITICAL falso para sempre. DISPUTED nao resolve: a linha
   * continua segurando a mesa. `antes` e a linha LIDA por quem liquidou; a
   * marca que chegou depois e de outra passagem, com o proprio aviso.
   */
  private async resolverAvisoSeAMarcaSaiu(
    antes: PaymentCharge,
    depois: PaymentCharge,
  ): Promise<void> {
    if (
      !ehCobrancaOrders(antes) ||
      (depois.status !== 'SETTLED' && depois.status !== 'CHARGED_BACK')
    ) {
      return;
    }
    await this.resolverAvisoDeDinheiroPreso(antes);
  }

  /**
   * O AVISO DE DINHEIRO PRESO SE RESOLVE QUANDO A CONDICAO SAI: a marca da
   * conta trocada sem dinheiro (o nucleo Orders chama quando o retrato
   * aplicado a tira) e as tres marcas POST_BLOCKED da maquininha quando a
   * liquidacao tira a linha de PAID (`resolverAvisoSeAMarcaSaiu`). Sem isto
   * o cartao CRITICAL "a mesa e a maquininha ficam presas" continuava aberto
   * depois de o vinculo voltar e a cobranca liquidar. Mesma regra do aviso:
   * nunca derruba quem chamou.
   */
  private async resolverAvisoDeDinheiroPreso(
    charge: PaymentChargeLocator,
  ): Promise<void> {
    if (!this.alerts) return;
    try {
      await this.alerts.resolveByReference(
        charge.tenantId,
        charge.branchId,
        [PAYMENT_CHARGE_STUCK],
        'PaymentCharge',
        charge.id,
      );
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'payment_charge_stuck_alert_resolve_failed',
          chargeRef: opaqueOperationalRef(charge.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * =====================================================================
   * DISPUTA E CHARGEBACK — o que o provedor diz sobre dinheiro que ja entrou
   * (02/09/2026)
   * =====================================================================
   *
   * TRES FORMAS, TRES EFEITOS, e a regra que atravessa as tres: o corpo do
   * webhook nunca decidiu nada — quem chega aqui chegou pela reconsulta
   * autenticada, e `disputa` e o que ELA disse.
   *
   *  - `MEDIATION` (in_mediation): o cliente contestou. O valor pode estar
   *    retido no provedor e PODE VOLTAR. A cobranca vira DISPUTED, o razao
   *    nao muda (reverter agora e devolver duas vezes se a casa ganhar), e o
   *    dono e avisado porque o prazo para responder corre do lado de la;
   *  - `CHARGEBACK` (charged_back): consumado. A cobranca vira CHARGED_BACK
   *    (terminal), o razao recebe o estorno forcado pela chave
   *    `payment-charge-chargeback:{id}`, e o dono e avisado;
   *  - `REFUNDED` (refunded): alguem devolveu NO PROVEDOR. Se ha
   *    `RefundIntent` nosso, e a nossa propria devolucao chegando e o saga de
   *    estorno e dono da cobranca — nada aqui a toca. Sem ele, e dinheiro que
   *    saiu por fora do sistema: mesmo tratamento do chargeback, com o motivo
   *    dizendo a verdade.
   *
   * O CAS EM `updateMany` FECHA A CORRIDA entre dez webhooks iguais e a
   * varredura: so quem move a linha lanca no razao e toca a campainha; os
   * outros releem e devolvem. E `refundIntent.count` ANTES do CAS de
   * chargeback decide quem escreve o razao: com saga vivo, o status muda e o
   * aviso sai, mas o lancamento fica com o saga — dois lancamentos sobre o
   * mesmo pagamento seriam recusados pelo saldo reversivel, e a ordem em que
   * cada um perderia seria sorte.
   *
   * O STATUS MUDA ANTES DO RAZAO, e nao depois. Se o lancamento for recusado
   * (caixa fechado, journal ausente), esconder o chargeback ate o razao
   * aceitar seria a mentira mais cara: o dinheiro JA saiu. A linha fica
   * CHARGED_BACK com o marcador `CHARGEBACK_UNSETTLED:` — gravado no MESMO
   * CAS que muda o status, para nenhuma queda entre os dois passos deixar um
   * chargeback sem rastro — visivel na lista de dinheiro preso, retentavel
   * pelo webhook, pelo "Reconsultar" e pela varredura.
   */
  private async convergirDisputa(
    charge: PaymentCharge,
    consulted: ConsultaAutoritativa,
    disputa: ProviderDisputeSignal,
  ): Promise<PaymentCharge> {
    const detalhe = descreverStatusDoProvedor(consulted);
    const agora = new Date();

    if (disputa === 'MEDIATION') {
      if (charge.status === 'DISPUTED') return charge;
      const aberta = await this.prisma.paymentCharge.updateMany({
        where: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
          // PENDING ENTRA PELO MESMO ARGUMENTO DE `comDinheiro` (02/09/2026):
          // a captura com valor divergente ou ilegivel deixa a linha PENDING
          // com dinheiro do outro lado. So chega aqui quem passou pela porta
          // la de cima, que exige o marcador; e o marcador nunca e apagado
          // enquanto a linha continua PENDING (so sai junto com o UPDATE que
          // a leva a PAID), entao nao ha janela em que este CAS converta uma
          // PENDING sem dinheiro.
          status: { in: ['PENDING', 'PAID', 'SETTLED'] },
        },
        data: {
          status: 'DISPUTED',
          disputedAt: charge.disputedAt ?? agora,
          disputeDetail: detalhe,
        },
      });
      if (aberta.count !== 1) return charge;
      const atual = await this.relerCobranca(charge);
      await this.avisarDisputa(atual, 'MEDIATION', 'SEM_CONTA');
      return atual;
    }

    /*
     * SAGA VIVO, e nao "qualquer RefundIntent". Uma devolucao que morreu na
     * fila (`deadLetteredAt` preenchido, status DEAD_LETTER) nunca escreveu o
     * razao e nao vai escrever sozinha — o runbook dela manda o operador
     * devolver no painel do provedor. Conta-la como saga fazia o chargeback
     * (ou o `refunded` que esse operador acabou de provocar) virar
     * CHARGED_BACK SEM reversao no razao, com o alerta dizendo "quem atualiza
     * o razao e ela" — falso. Viva (PENDING/PROCESSING/RETRYING) ou concluida
     * (SUCCEEDED), a saga e dona do lancamento; morta, o estorno forcado
     * daqui e o unico caminho pelo qual o razao volta a bater.
     */
    const estornoNosso = await this.prisma.refundIntent.count({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        paymentChargeId: charge.id,
        deadLetteredAt: null,
      },
    });
    if (disputa === 'REFUNDED' && estornoNosso > 0) return charge;

    /*
     * O MARCADOR NASCE NO PROPRIO CAS (02/09/2026), e nao so no catch do
     * lancamento. Ate aqui ele era escrito APENAS quando `reversePayment`
     * recusava; se o processo caisse entre este UPDATE e o lancamento
     * (deploy, OOM), ou a releitura logo abaixo estourasse por um soluco do
     * banco, a linha ficava CHARGED_BACK com `settleError` nulo, sem
     * PaymentReversal e sem alerta — e a reentrega do webhook, o
     * "Reconsultar" e a varredura respondiam OK sem fazer nada, porque
     * "CHARGED_BACK sem marcador" e exatamente a forma de "razao ja bate".
     * O provedor tinha tirado o dinheiro e o razao seguia contando-o.
     *
     * Agora CHARGED_BACK + marcador significa "razao pendente" em QUALQUER
     * ponto de falha: quem retoma (`completarEstornoForcado`) le valor e
     * forma do marcador e lanca; so o sucesso de `reversePayment` o limpa.
     * Mesmo desenho do REFUND_ATTEMPT, gravado antes da chamada ao provedor.
     *
     * Sem conta (pre-pagamento do ticket) ou com saga vivo nao ha o que
     * lancar daqui, e o marcador NAO e escrito — `settleError` fica como esta,
     * porque o saga pode ter o marcador dele la.
     */
    const valor = valorDoEstornoForcado(
      charge.amountCents,
      consulted.refundedCents,
    );
    const razaoPendente = Boolean(charge.billId) && estornoNosso === 0;
    const consumado = await this.prisma.paymentCharge.updateMany({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        id: charge.id,
        // PENDING pelo mesmo motivo do CAS da mediacao, logo acima.
        status: { in: ['PENDING', 'PAID', 'SETTLED', 'DISPUTED'] },
      },
      data: {
        status: 'CHARGED_BACK',
        disputedAt: charge.disputedAt ?? agora,
        chargedBackAt: agora,
        disputeDetail: detalhe,
        ...(razaoPendente
          ? {
              settleError: marcadorDeEstornoForcado(
                valor,
                disputa,
                ESTORNO_FORCADO_AINDA_NAO_LANCADO,
              ),
            }
          : {}),
      },
    });
    if (consumado.count !== 1) return charge;

    let atual = await this.relerCobranca(charge);
    let razao: DesfechoNoRazao = 'SEM_CONTA';
    if (atual.billId && estornoNosso > 0) {
      razao = 'COM_SAGA';
    } else if (atual.billId) {
      atual = await this.lancarEstornoForcado(atual, valor, disputa);
      razao = desfechoDoEstornoForcado(atual);
    }
    await this.avisarDisputa(atual, disputa, razao);
    return atual;
  }

  /**
   * A CASA GANHOU: o provedor voltou a dizer `approved` sem disputa.
   *
   * A cobranca volta para onde estava — SETTLED se ja tinha ido ao razao (o
   * razao nunca mudou durante a mediacao), PAID se era pre-pagamento ainda
   * esperando aceite. `disputedAt` FICA: e historico, e o painel usa para
   * dizer que esta cobranca ja foi contestada uma vez. O alerta se resolve
   * sozinho, porque a causa deixou de existir.
   *
   * O TICKET PODE TER SIDO DECIDIDO DURANTE A DISPUTA (02/09/2026). Um
   * pre-pagamento em DISPUTED e invisivel para a recusa, a expiracao e o
   * cancelamento pelo cliente (`createForPublicOrderWithin` so tranca
   * PENDING/PAID/SETTLED — certo enquanto o dinheiro esta contestado: devolver
   * e depois perder a disputa seria devolver duas vezes). Ate aqui, quando a
   * casa ganhava, a cobranca voltava a PAID sobre um ticket
   * REJECTED/EXPIRED/CANCELLED — dinheiro retido do cliente, sem devolucao,
   * sem alerta, e o rastreio publico mostrando "pago" ao lado de "recusado".
   * Por isso a devolucao nasce AQUI, na MESMA transacao que restaura PAID:
   * pela mesma porta que a recusa usa, e o executor de intents devolve depois.
   *
   * Ticket ACCEPTED com a cobranca ainda apontando para ele so existe para
   * aceites anteriores a trava do inbox (que hoje recusa DISPUTED e
   * CHARGED_BACK): a conta nasceu SEM este dinheiro. Nao ha porta automatica
   * honesta — migrar agora seria registrar pagamento numa conta que talvez ja
   * tenha sido paga de outro jeito na porta —, entao a linha ganha um
   * `settleError` descritivo (classe SETTLE_BLOCKED em "Dinheiro preso", e
   * `requiresManual` na varredura) e a campainha de dinheiro preso toca.
   */
  private async encerrarDisputaAFavorDaCasa(
    charge: PaymentCharge,
    consulted: ConsultaAutoritativa,
  ): Promise<PaymentCharge> {
    /*
     * A LINHA VOLTA PARA ONDE ESTAVA — e desde 02/09/2026 "onde estava" tem
     * tres respostas, nao duas.
     *
     * A disputa passou a alcancar tambem a PENDING com marcador de valor (ver
     * `comDinheiro`). Devolve-la como PAID seria promove-la: PAID e o estado
     * que LIBERA — o aceite do link exige cobranca paga —, e o valor desta
     * captura continua exatamente tao nao conferido quanto era antes da
     * contestacao. Ela volta a PENDING com o marcador intacto: visivel em
     * AMOUNT_UNVERIFIED, reconsultada pela varredura a cada ciclo, e o aceite
     * segue recusando. Quem a tira de la e a reconsulta que traga o valor
     * certo, ou um humano.
     */
    const destino = charge.settledAt
      ? 'SETTLED'
      : isAmountUnverifiedMarker(charge.settleError)
        ? 'PENDING'
        : 'PAID';
    const detalhe = descreverStatusDoProvedor(consulted);
    const desfecho = await this.prisma.$transaction(async (tx) => {
      const fechada = await tx.paymentCharge.updateMany({
        where: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
          status: 'DISPUTED',
        },
        data: { status: destino, disputeDetail: detalhe },
      });
      if (fechada.count !== 1) return 'PERDEU_A_CORRIDA';
      if (!charge.publicOrderTicketId || destino !== 'PAID') return 'FECHADA';

      const ticket = await tx.publicOrderTicket.findFirst({
        where: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.publicOrderTicketId,
        },
        select: { status: true },
      });
      if (ticket && TICKET_DECIDIDO_SEM_COMIDA.has(ticket.status)) {
        if (this.refunds) {
          await this.refunds.createForPublicOrderWithin(tx, {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            publicOrderTicketId: charge.publicOrderTicketId,
            reason: MOTIVO_DA_DEVOLUCAO_APOS_DISPUTA,
            createdBy: DISPUTA_ENCERRADA_PELO_SISTEMA,
          });
          return 'DEVOLUCAO_ABERTA';
        }
        await this.marcarDinheiroPresoWithin(tx, charge, PRESO_SEM_DEVOLUCAO);
        return PRESO_SEM_DEVOLUCAO;
      }
      if (ticket?.status === PublicOrderTicketStatus.ACCEPTED) {
        await this.marcarDinheiroPresoWithin(tx, charge, PRESO_TICKET_ACEITO);
        return PRESO_TICKET_ACEITO;
      }
      return 'FECHADA';
    });
    if (desfecho === 'PERDEU_A_CORRIDA') return charge;
    if (this.alerts) {
      try {
        await this.alerts.resolveByReference(
          charge.tenantId,
          charge.branchId,
          [PAYMENT_CHARGE_DISPUTED],
          'PaymentCharge',
          charge.id,
        );
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: 'payment_charge_dispute_alert_resolve_failed',
            chargeRef: opaqueOperationalRef(charge.id),
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
    const atual = await this.relerCobranca(charge);
    if (desfecho === PRESO_TICKET_ACEITO || desfecho === PRESO_SEM_DEVOLUCAO) {
      await this.avisarDinheiroPreso(atual, desfecho);
    } else if (desfecho === 'DEVOLUCAO_ABERTA') {
      this.logger.log(
        JSON.stringify({
          event: 'payment_charge_dispute_won_refund_opened',
          chargeRef: opaqueOperationalRef(charge.id),
        }),
      );
    }
    return atual;
  }

  /**
   * O carimbo descritivo de "dinheiro sem lugar" DENTRO da transacao que
   * restaurou PAID: a linha fica auto-descritiva (classe SETTLE_BLOCKED em
   * "Dinheiro preso") mesmo que a campainha depois falhe.
   */
  private async marcarDinheiroPresoWithin(
    tx: Prisma.TransactionClient,
    charge: PaymentChargeLocator,
    motivo: string,
  ): Promise<void> {
    await tx.paymentCharge.updateMany({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        id: charge.id,
        status: 'PAID',
      },
      data: { settleError: motivo },
    });
  }

  /**
   * O LANCAMENTO DE ESTORNO FORCADO NO RAZAO — pela porta de sempre.
   *
   * `bills.reversePayment` e a MESMA rota que o saga de estorno usa
   * (`refund-intent.service.ts`), com `kind: REFUND`, o comprovante do
   * provedor em `providerReference` (a rota exige para meio capturado
   * externamente) e a chave derivada da cobranca — entao retentar e um replay
   * e nunca um segundo estorno. Nenhuma logica de dinheiro nova: quem sabe
   * travar a conta, compensar a carteira e recalcular o saldo e a rota.
   *
   * Recusa NAO sobe: a linha fica carimbada com o marcador (valor e forma
   * dentro dele, para a retentativa lancar exatamente o mesmo) e quem chamou
   * decide se pede reentrega. Sucesso limpa o marcador.
   */
  private async lancarEstornoForcado(
    charge: PaymentCharge,
    amountCents: number,
    disputa: 'CHARGEBACK' | 'REFUNDED',
  ): Promise<PaymentCharge> {
    if (!charge.billId) return charge;
    const identity = {
      tenantId: charge.tenantId,
      branchId: charge.branchId,
      id: charge.id,
    };
    try {
      const paymentId = await this.pagamentoDaCobrancaNoRazao(charge);
      await this.bills.reversePayment(
        settlementActor(charge.tenantId, charge.branchId),
        charge.billId,
        paymentId,
        {
          kind: PaymentReversalKind.REFUND,
          amountCents,
          reason: MOTIVO_DO_ESTORNO_FORCADO[disputa],
          providerReference: charge.providerChargeId ?? undefined,
        },
        `payment-charge-chargeback:${charge.id}`,
      );
      return await this.prisma.paymentCharge.update({
        where: { tenantId_branchId_id: identity },
        data: { settleError: null },
      });
    } catch (error) {
      const descriptor = safeErrorDescriptor(error);
      this.logger.warn(
        JSON.stringify({
          event: 'payment_charge_chargeback_unsettled',
          chargeRef: opaqueOperationalRef(charge.id),
          amountCents,
          ...descriptor,
        }),
      );
      const erro = descriptor.errorCode ?? descriptor.errorType;
      const marcador = marcadorDeEstornoForcado(amountCents, disputa, erro);
      /*
       * O MARCADOR SEM SAIDA QUE JA ESTAVA LA NAO SE REGRAVA. Um `update` de
       * mesmo valor move o `updatedAt` (o "Parada desde" da linha DISPUTE na
       * fila de atencao) a cada varredura, sem nada ter mudado. So o sem
       * saida: o recusado pelo caixa fechado continua na fila principal da
       * varredura, que roda pelo `updatedAt`, e e a regravacao que o leva
       * para o fim dela.
       */
      if (
        charge.settleError === marcador &&
        ERROS_PERMANENTES_DO_ESTORNO_FORCADO.has(erro)
      ) {
        return charge;
      }
      return await this.prisma.paymentCharge.update({
        where: { tenantId_branchId_id: identity },
        data: { settleError: marcador },
      });
    }
  }

  /**
   * A RETENTATIVA do estorno forcado — reentrega do webhook, "Reconsultar" ou
   * a varredura. Le valor e forma do marcador para lancar o MESMO comando;
   * sem marcador nao ha nada a fazer.
   *
   * O ALERTA SAI, e nao so no sucesso: se o processo caiu entre o CAS e o
   * `avisarDisputa` de `convergirDisputa`, este e o unico lugar onde a
   * campainha ainda pode tocar. `createOrUpdate` reconhece o alerta aberto
   * pela cobranca, entao repetir e barato e nunca abre dois cartoes.
   *
   * MENOS quando nada mudou (o marcador lido e o relido sao o mesmo) e o
   * aviso desta cobranca JA EXISTE, em qualquer status. A varredura repassa
   * a linha a cada ciclo, e `createOrUpdate` so reconhece alerta ACTIVE: o
   * cartao CRITICAL que o gerente resolveu ou dispensou renasceria OPEN na
   * rodada seguinte, para sempre (toda Smart devolvida antes da liquidacao
   * chega aqui com o marcador sem saida). A mesma regra "um aviso por marca"
   * das tres marcas da maquininha (`marcarOrderSemLancamento`).
   *
   * "Ja avisou" e o alerta gravado, e nao a igualdade do marcador: o processo
   * que caiu entre gravar o marcador sem saida e o primeiro aviso deixa a
   * linha com o marcador igual e sem cartao nenhum, e e esta passagem que
   * ainda o acende.
   */
  private async completarEstornoForcado(
    charge: PaymentCharge,
  ): Promise<PaymentCharge> {
    const pendente = lerMarcadorDeEstornoForcado(charge.settleError);
    if (!pendente || !charge.billId) return charge;
    const atual = await this.lancarEstornoForcado(
      charge,
      pendente.amountCents,
      pendente.disputa,
    );
    if (
      estornoForcadoPendente(charge) &&
      atual.status === charge.status &&
      atual.settleError === charge.settleError &&
      (await this.disputaJaAvisada(charge))
    ) {
      return atual;
    }
    await this.avisarDisputa(
      atual,
      pendente.disputa,
      desfechoDoEstornoForcado(atual),
    );
    return atual;
  }

  /**
   * O AVISO DA DISPUTA DESTA COBRANCA JA FOI DADO? Qualquer status conta:
   * resolvido ou dispensado pelo gerente e aviso dado. A leitura vai direto a
   * tabela porque `createOrUpdate` so enxerga alerta ACTIVE.
   *
   * Leitura que falha cai na regra antiga, pelo marcador: o sem saida conta
   * como avisado (nao renasce) e o recusado avisa de novo. Avisar nunca pode
   * ser motivo de o dinheiro nao ser processado.
   */
  private async disputaJaAvisada(charge: PaymentCharge): Promise<boolean> {
    try {
      const aviso = await this.prisma.operationalAlert.findFirst({
        where: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          type: PAYMENT_CHARGE_DISPUTED,
          entity: 'PaymentCharge',
          entityId: charge.id,
        },
        select: { id: true },
      });
      return Boolean(aviso);
    } catch {
      return !reentregaAjudaOEstornoForcado(charge);
    }
  }

  /**
   * O PAGAMENTO QUE A LIQUIDACAO REGISTROU — pelo journal, nao por adivinhacao.
   * A mesma leitura de `RefundIntentService.paymentIdForCharge`: a chave
   * `payment-charge:{id}` no escopo legado leva ao `ExternalPaymentRecord`,
   * e sem ele nao ha o que reverter — o que e um erro, e nao um zero.
   */
  private async pagamentoDaCobrancaNoRazao(
    charge: PaymentCharge,
  ): Promise<string> {
    const command = await this.prisma.idempotencyKey.findFirst({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
        key: `payment-charge:${charge.id}`,
      },
      select: { id: true },
    });
    if (!command) {
      throw new EstornoForcadoSemPagamentoNoRazaoError(
        'CHARGEBACK_JOURNAL_MISSING',
      );
    }
    const payment = await this.prisma.externalPaymentRecord.findFirst({
      where: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        idempotencyKeyId: command.id,
      },
      select: { id: true },
    });
    if (!payment) {
      throw new EstornoForcadoSemPagamentoNoRazaoError(
        'CHARGEBACK_PAYMENT_MISSING',
      );
    }
    return payment.id;
  }

  private async relerCobranca(
    charge: PaymentChargeLocator,
  ): Promise<PaymentCharge> {
    const atual = await this.prisma.paymentCharge.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
        },
      },
    });
    if (!atual) throw new NotFoundException('Cobranca nao encontrada.');
    return atual;
  }

  /**
   * A CAMPAINHA DA DISPUTA — mesmo desenho de `avisarDinheiroPreso`: um tipo
   * so (`PAYMENT_CHARGE_DISPUTED`) reconhecido pela cobranca, `createOrUpdate`
   * para a mesma linha atravessar aberta -> consumada sem abrir dois cartoes,
   * `@Optional` e `catch` largo porque avisar sobre dinheiro nunca pode ser
   * motivo de o dinheiro nao ser processado.
   *
   * `metadata.attention = 'DISPUTE'` e a chave que a central de alertas usa
   * para abrir o extrato do gateway ja filtrado na linha certa.
   */
  private async avisarDisputa(
    charge: PaymentCharge,
    disputa: ProviderDisputeSignal,
    razao: DesfechoNoRazao,
  ): Promise<void> {
    if (!this.alerts) return;
    try {
      // A mediacao nao mexe no razao, entao nao ha nota a dar sobre ele.
      const notaDoRazao =
        disputa === 'MEDIATION' ? '' : ` ${NOTA_DO_RAZAO[razao]}`;
      await this.alerts.createOrUpdate({
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        type: PAYMENT_CHARGE_DISPUTED,
        severity: AlertSeverity.CRITICAL,
        title: TITULO_DA_DISPUTA[disputa],
        message: `${MENSAGEM_DA_DISPUTA[disputa]}${notaDoRazao}`,
        entity: 'PaymentCharge',
        entityId: charge.id,
        metadata: {
          attention: 'DISPUTE',
          dispute: disputa,
          rail: charge.rail,
          provider: charge.provider,
          providerChargeId: charge.providerChargeId,
          amountCents: charge.amountCents,
          billId: charge.billId,
          publicOrderTicketId: charge.publicOrderTicketId,
          ledgerReversed: razao === 'LANCADO',
          disputeDetail: charge.disputeDetail,
        },
      });
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'payment_charge_dispute_alert_failed',
          chargeRef: opaqueOperationalRef(charge.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * O request apenas grava RefundIntent + outbox na mesma transacao. O worker
   * compartilhado consulta/cancela o PSP depois do commit e converge o razao.
   * O piloto aceita somente estorno total.
   */
  async refundSettledCharge(
    user: JwtPayload,
    chargeId: string,
    input: { amountCents?: number; reason: string },
  ) {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findFirst({
      where: { id: chargeId, tenantId: user.tenantId, branchId },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    /*
     * ESTORNO E POR PROVEDOR, e ate 25/08/2026 esta linha dizia que so PagBank
     * tinha estorno — quando o unico trilho vivo passou a ser o Mercado Pago.
     *
     * O efeito era o pior possivel numa tela de dinheiro: o operador ve a
     * cobranca paga, clica em estornar, e recebe "Provedor sem estorno
     * integrado". O cliente esta na frente dele pedindo o dinheiro de volta, o
     * dinheiro existe na conta do restaurante, e o sistema simplesmente recusa
     * sem dizer o que fazer.
     *
     * A checagem que sobra e a que importa de verdade: existe caminho
     * autoritativo para ESTA cobranca? Quem responde e a mesma resolucao por
     * coluna que a consulta e a varredura ja usam.
     */
    if (!ESTORNAVEIS.includes(charge.provider)) {
      throw new BadRequestException(
        `Provedor sem estorno integrado (${nomeDoProvedor(charge.provider)}).`,
      );
    }
    const amountCents = input.amountCents ?? charge.amountCents;
    if (
      !Number.isInteger(amountCents) ||
      amountCents <= 0 ||
      amountCents > charge.amountCents
    ) {
      throw new BadRequestException('Valor do estorno invalido.');
    }
    const reason = input.reason.trim();
    if (reason.length < 3) {
      throw new BadRequestException('Informe o motivo do estorno.');
    }

    if (!this.refunds) {
      throw new ServiceUnavailableException(
        'Journal de estorno indisponivel; nenhuma chamada ao provedor foi feita.',
      );
    }
    const queued = await this.refunds.createForManualCharge({
      tenantId: user.tenantId,
      branchId,
      paymentChargeId: charge.id,
      amountCents,
      reason,
      createdBy: user.sub,
    });
    return {
      queued: true as const,
      replayed: queued.replayed,
      refundIntent: {
        id: queued.intent.id,
        status: queued.intent.status,
        amountCents: queued.intent.amountCents,
        outcome: queued.intent.outcome,
        createdAt: queued.intent.createdAt,
      },
    };
  }

  /**
   * Reconciliador de stuck-paid: cobranca PAID no provedor e pendente local
   * (webhook perdido, crash entre o PAID e o registerPayment) e detectada e
   * convergida re-consultando o provedor — a MESMA rotina idempotente do
   * settle, com a mesma chave. `scope` explicito: o monitor varre o sistema
   * inteiro; a rota autenticada so varre o tenant/filial do operador.
   *
   * O que ele NUNCA faz: reexecutar um registerPayment cujo desfecho ficou
   * ambiguo no journal de idempotencia. Esses casos saem como requiresManual
   * e seguem para o runbook de conciliacao (IdempotencyService.listAmbiguous).
   */
  async reconcileStuckCharges(options: {
    scope: { tenantId: string; branchId: string } | 'SYSTEM_SWEEP';
    now?: Date;
    limit?: number;
    graceMs?: number;
  }): Promise<StuckChargeReconciliationSummary> {
    const summary: StuckChargeReconciliationSummary = {
      scanned: 0,
      settled: 0,
      stillPending: 0,
      expired: 0,
      requiresManual: 0,
      prepaidAwaitingReview: 0,
      failed: 0,
      terminalConverged: 0,
      terminalUnconfirmed: 0,
    };
    /*
     * DEFAULT-OFF POR PROVEDOR, e nao pelo PagBank sozinho.
     *
     * A guarda antiga era `if (!this.pagseguro.enabled()) return summary`. Ela
     * fazia sentido quando so existia um trilho e virou um defeito no dia em que
     * apareceu o segundo: numa instalacao SEM token PagBank — que e exatamente o
     * destino, com o Mercado Pago assumindo o Pix — a varredura inteira virava
     * no-op. Toda cobranca do Mercado Pago paga com webhook perdido ficaria
     * presa em PENDING para sempre, sem rede nenhuma embaixo, e sem nada no
     * resumo indicando que a varredura tinha desistido.
     *
     * Agora cada trilho decide por si, e o resumo so e devolvido vazio quando
     * NENHUM deles tem caminho autoritativo.
     */
    const trilhosVivos: string[] = [];
    if (this.pagseguro.enabled()) trilhosVivos.push('pagseguro');
    if (
      this.pixProviders ||
      this.cardProviders ||
      this.pointTerminals ||
      this.pointOrders
    ) {
      // Os tres trilhos gravam o mesmo provider. Uma instalacao com apenas
      // cartao tambem precisa recuperar as cobrancas que perderam a resposta.
      trilhosVivos.push(MERCADOPAGO_PROVIDER);
    }
    if (this.router) trilhosVivos.push(PAGBANK_PROVIDER);
    if (trilhosVivos.length === 0) return summary;

    const now = options.now ?? new Date();
    const graceMs = options.graceMs ?? 60_000;
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
    /*
     * AS PARADAS COM MARCA: linhas que a varredura repassa sem que nada mude,
     * e cujo `updatedAt` e o "Parada desde" da fila de dinheiro preso, entao
     * fica congelado. Sao duas:
     *
     * - a linha ORDERS PAID sem lancamento, com qualquer marcador (as tres
     *   marcas POST_BLOCKED da maquininha e o que `terminalMarkMayReplace`
     *   preserva: TARGET_ALREADY_PAID da S58, falha de lancamento). A
     *   varredura a reconsulta (a conferencia que passar lanca); a passagem
     *   que le a mesma marca nao regrava a linha nem toca a campainha
     *   (`marcarOrderSemLancamento`, e o ramo Orders da liquidacao);
     * - a CHARGED_BACK com o estorno forcado sem saida
     *   (`CHARGEBACK_JOURNAL_MISSING`/`CHARGEBACK_PAYMENT_MISSING`): nenhuma
     *   retentativa lanca, e a passagem so recupera o aviso que um processo
     *   caido nao deu (`completarEstornoForcado`). Toda Smart devolvida antes
     *   da liquidacao vira uma dessas, e elas se acumulam.
     *
     * Na fila principal (`updatedAt asc`, `take limit`) cada uma seria a mais
     * velha em todo ciclo, e bastariam `limit` delas para tomar a vaga do Pix
     * com o webhook perdido e da maquininha com a tela fechada (S31). Por
     * isso saem da fila principal e entram numa passada propria (abaixo).
     *
     * `terminalProtocol: null` escrito a parte: o legado nao tem protocolo, e
     * `NOT` sobre coluna nula no Postgres e nulo, o que tiraria da varredura
     * toda linha legada PAID com marcador. No ramo CHARGED_BACK o `NOT` e
     * seguro: `status` nunca e nulo, e a CHARGED_BACK sem marcador ja esta
     * fora da varredura.
     */
    const orderParadaComMarca = {
      terminalProtocol: 'orders',
      status: 'PAID' as const,
      settleError: { not: null },
    } satisfies Prisma.PaymentChargeWhereInput;
    const estornoForcadoSemSaida = {
      status: 'CHARGED_BACK' as const,
      OR: [...ERROS_PERMANENTES_DO_ESTORNO_FORCADO].map((erro) => ({
        settleError: { endsWith: `:${erro}` },
      })),
    } satisfies Prisma.PaymentChargeWhereInput;
    const query = {
      where: {
        AND: [
          { OR: [{ terminalProtocol: null }, { NOT: orderParadaComMarca }] },
          { NOT: estornoForcadoSemSaida },
        ],
        // Um `IN` dos trilhos com caminho autoritativo, e nao a constante
        // 'pagseguro' cravada. Cobranca de trilho desligado fica de fora da
        // varredura em vez de gerar consulta que ninguem consegue responder.
        provider: { in: trilhosVivos },
        updatedAt: { lt: new Date(now.getTime() - graceMs) },
        OR: [
          {
            providerChargeId: { not: null },
            status: { in: ['PENDING', 'PAID'] },
          },
          // A disputa pode terminar sem a entrega do ultimo webhook. Somente
          // disputas abertas entram; pagamentos SETTLED nao sao reconsultados.
          {
            providerChargeId: { not: null },
            status: 'DISPUTED',
          },
          /*
           * RESERVA ABANDONADA. `providerChargeId` saiu do topo do WHERE e
           * virou condicao POR RAMO para este caso caber: a cobranca cuja fase
           * 2 nunca emitiu o QR nao tem id de provedor, e por isso era invisivel
           * aqui — presa em PENDING para sempre. Ela nao gera chamada de rede;
           * `settleIfPaidWithinTenant` a resolve localmente (o porque esta
           * escrito la, na guarda de `!charge.providerChargeId`).
           */
          {
            providerChargeId: null,
            status: 'PENDING' as const,
            expiresAt: { lt: now },
          },
          /*
           * A MAQUININHA COM TELA SEM CONSULTA RECENTE (secao 6.7, ramo 1).
           * O aviso `order` pode nunca chegar, e a tela pode ter sido fechada
           * (S31): toda cobranca Orders viva que ninguem consultou ha 60 s
           * passa pela convergencia unica (DISPATCHING repete ou fecha,
           * QUEUED/ON_DEVICE/CANCEL_REQUESTED consultam, RESERVED parada
           * cancela local). A vigia e o pagamento tardio sao do PK-09.
           */
          {
            terminalProtocol: 'orders',
            status: 'PENDING' as const,
            OR: [
              { terminalSyncedAt: null },
              {
                terminalSyncedAt: {
                  lt: new Date(now.getTime() - TERMINAL_STALE_SYNC_MS),
                },
              },
            ],
          },
          {
            terminalProtocol: 'orders',
            status: { in: ['EXPIRED', 'CANCELLED', 'FAILED'] },
            terminalWatchUntil: { gt: now },
            OR: [
              { terminalSyncedAt: null },
              {
                terminalSyncedAt: {
                  lt: new Date(now.getTime() - TERMINAL_STALE_SYNC_MS),
                },
              },
            ],
          },
          // Estorno interrompido no meio (intencao com desfecho desconhecido
          // ou cancel confirmado sem compensacao local): a charge e SETTLED,
          // mas ha dinheiro em transito — a varredura LISTA o caso em vez de
          // deixa-lo invisivel ate alguem conferir o extrato do provedor.
          {
            providerChargeId: { not: null },
            status: 'SETTLED',
            settleError: { startsWith: REFUND_ATTEMPT_PREFIX },
          },
          {
            providerChargeId: { not: null },
            status: 'SETTLED',
            settleError: { startsWith: REFUND_UNSETTLED_PREFIX },
          },
          /*
           * CHARGEBACK COM O RAZAO PENDENTE (02/09/2026). O estorno forcado
           * recusado (caixa fechado) ou interrompido (processo caiu entre o
           * CAS e o lancamento) deixa a linha CHARGED_BACK com o marcador
           * `CHARGEBACK_UNSETTLED:`. Sem este ramo a retentativa dependia de
           * o provedor reentregar (janela finita) ou de um humano clicar em
           * "Reconsultar"; a varredura passa a retenta-la sozinha, pela mesma
           * chave, e a conta como `requiresManual` enquanto nao concluir.
           */
          {
            providerChargeId: { not: null },
            status: 'CHARGED_BACK',
            settleError: { startsWith: CHARGEBACK_UNSETTLED_PREFIX },
          },
        ],
        ...(options.scope === 'SYSTEM_SWEEP'
          ? {}
          : {
              tenantId: options.scope.tenantId,
              branchId: options.scope.branchId,
            }),
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      select: { id: true, tenantId: true, branchId: true },
    } satisfies Prisma.PaymentChargeFindManyArgs;
    /*
     * MAQUININHA COM TELA PRIMEIRO: a conferencia (`action_required`, a mesa
     * esperando alguem) e o envio em voo (DISPATCHING, a janela de 90 s) vem
     * antes do resto da fila por `updatedAt` (secao 6.7). O limite por rodada
     * continua o mesmo: a prioridade so muda a ordem de quem entra.
     */
    const prioritarias = {
      ...query,
      where: {
        ...query.where,
        OR: [
          {
            terminalProtocol: 'orders',
            status: 'PENDING' as const,
            terminalOrderStatus: 'action_required',
          },
          {
            terminalProtocol: 'orders',
            status: 'PENDING' as const,
            terminalIntentId: null,
            terminalDispatchedAt: { not: null },
          },
        ],
      },
    } satisfies Prisma.PaymentChargeFindManyArgs;
    const listar = (args: Prisma.PaymentChargeFindManyArgs) =>
      options.scope === 'SYSTEM_SWEEP'
        ? this.listSystemSweepCharges(args)
        : this.tenantContext.runWithTenantScope(
            { ...options.scope, source: 'internal' },
            () =>
              this.prisma.paymentCharge.findMany(args) as Promise<
                PaymentChargeLocator[]
              >,
          );
    const primeiro = this.pointOrders ? await listar(prioritarias) : [];
    const vistos = new Set(primeiro.map((locator) => locator.id));
    const vivas = [
      ...primeiro,
      ...(await listar(query)).filter((locator) => !vistos.has(locator.id)),
    ].slice(0, limit);
    /*
     * AS PARADAS COM MARCA POR ULTIMO, com as vagas que sobraram E com uma
     * cota propria. So as sobras nao bastam: a fila principal tem linhas que
     * voltam a cada ciclo por desenho (a disputa aberta, que move o
     * `updatedAt` de proposito; o legado PAID com falha de lancamento, que
     * regrava o carimbo; o estorno forcado recusado pelo caixa fechado), e
     * com `limit` delas a sobra seria zero para sempre: o TERMINAL_PAYMENT_
     * UNVERIFIED, o METHOD_UNMAPPED, a S58 e o `refunded` posterior nunca
     * mais seriam reconsultados sozinhos. A cota (`cotaDasParadas`, um
     * quinto) sai do FIM das vivas; as prioritarias ficam intocadas.
     *
     * Entre as paradas a ordem e a idade (o `updatedAt` congelado), mas por
     * rodizio: o cursor em memoria continua de onde a rodada anterior parou e
     * volta ao inicio quando acaba, senao as mais velhas tomariam a cota em
     * todo ciclo e as outras nunca teriam vez. As duas listas nao se cruzam.
     */
    const chaveDoRodizio =
      options.scope === 'SYSTEM_SWEEP'
        ? 'SYSTEM_SWEEP'
        : `${options.scope.tenantId}:${options.scope.branchId}`;
    const rodizio = this.rodizioDasParadas.get(chaveDoRodizio) ?? { ciclo: 0 };
    const cota = cotaDasParadas(limit, rodizio.ciclo);
    rodizio.ciclo = (rodizio.ciclo + 1) % 5;
    const vagas = Math.max(limit - vivas.length, cota);
    let paradas: (PaymentChargeLocator & { updatedAt?: Date })[] = [];
    if (vagas > 0) {
      const passada = {
        where: {
          ...query.where,
          AND: [{ OR: [orderParadaComMarca, estornoForcadoSemSaida] }],
        },
        orderBy: [{ updatedAt: 'asc' as const }, { id: 'asc' as const }],
        take: vagas,
        select: { id: true, tenantId: true, branchId: true, updatedAt: true },
      } satisfies Prisma.PaymentChargeFindManyArgs;
      const depois = rodizio.depois;
      const seguintes = depois
        ? await listar({
            ...passada,
            where: {
              ...passada.where,
              AND: [
                ...passada.where.AND,
                {
                  OR: [
                    { updatedAt: { gt: depois.updatedAt } },
                    { updatedAt: depois.updatedAt, id: { gt: depois.id } },
                  ],
                },
              ],
            },
          })
        : [];
      const doInicio = seguintes.length < vagas ? await listar(passada) : [];
      const jaNaRodada = new Set(vivas.map((locator) => locator.id));
      for (const locator of [...seguintes, ...doInicio]) {
        if (jaNaRodada.has(locator.id) || paradas.length >= vagas) continue;
        jaNaRodada.add(locator.id);
        paradas.push(locator);
      }
    }
    const vivasNaRodada = vivas.slice(
      0,
      Math.max(primeiro.length, limit - paradas.length),
    );
    paradas = paradas.slice(0, limit - vivasNaRodada.length);
    const ultima = paradas.at(-1);
    if (ultima?.updatedAt instanceof Date) {
      rodizio.depois = { updatedAt: ultima.updatedAt, id: ultima.id };
    }
    if (this.rodizioDasParadas.size >= 1_000) this.rodizioDasParadas.clear();
    this.rodizioDasParadas.set(chaveDoRodizio, rodizio);
    const stuck: PaymentChargeLocator[] = [...vivasNaRodada, ...paradas];
    summary.scanned = stuck.length;

    for (const locator of stuck) {
      try {
        const { outcome, awaitingReview } =
          await this.tenantContext.runWithTenantScope(
            {
              tenantId: locator.tenantId,
              branchId: locator.branchId,
              source: 'internal',
            },
            async () => {
              const outcome = await this.settleIfPaidWithinTenant(locator, {
                recoverPublicCard: true,
                recoverDispute: true,
              });
              const awaitingReview =
                outcome.status === 'PAID' && outcome.publicOrderTicketId
                  ? await this.esperandoDecisaoHumana(
                      outcome.tenantId,
                      outcome.branchId,
                      outcome.publicOrderTicketId,
                    )
                  : false;
              return { outcome, awaitingReview };
            },
          );
        if (ehCobrancaOrders(outcome)) {
          summary.terminalConverged = (summary.terminalConverged ?? 0) + 1;
          if (
            outcome.status === 'EXPIRED' &&
            outcome.settleError === 'TERMINAL_EXPIRED:UNCONFIRMED'
          ) {
            summary.terminalUnconfirmed =
              (summary.terminalUnconfirmed ?? 0) + 1;
          }
        }
        if (outcome.status === 'SETTLED') {
          // SETTLED com marcador de estorno = fila de conciliacao (a
          // retentativa do estorno e quem converge; a varredura so reporta).
          if (isRefundMarker(outcome.settleError)) summary.requiresManual += 1;
          else summary.settled += 1;
        } else if (isLatePaymentMarker(outcome.settleError))
          summary.requiresManual += 1;
        else if (outcome.status === 'EXPIRED') summary.expired += 1;
        else if (outcome.status === 'PAID' && outcome.settleError) {
          summary.requiresManual += 1;
        } else if (
          outcome.status === 'PENDING' &&
          isAmountUnverifiedMarker(outcome.settleError)
        ) {
          // Provedor diz PAID com outro valor — ou sem valor legivel: nos dois
          // casos o dinheiro existe la e nao aqui, e ninguem confere sozinho.
          // Cair em `stillPending` diria ao operador que o cliente nao pagou,
          // que e o oposto do que aconteceu.
          summary.requiresManual += 1;
        } else if (outcome.status === 'PAID' && outcome.publicOrderTicketId) {
          // Pre-pagamento recebido. Nao e pendencia: o dinheiro ESTA la.
          // Contar como `stillPending` era dizer ao operador que nao havia
          // nada para conciliar justamente na unica classe de dinheiro que
          // fica parada de proposito. QUAL das duas classes ele e depende do
          // ticket, nao da cobranca — ver `esperandoDecisaoHumana`.
          if (awaitingReview) {
            summary.prepaidAwaitingReview += 1;
          } else {
            summary.requiresManual += 1;
          }
        } else if (outcome.status === 'DISPUTED') {
          summary.requiresManual += 1;
        } else if (outcome.status === 'CHARGED_BACK') {
          // Com marcador, o razao ainda nao recebeu o estorno forcado (a
          // retentativa acima nao concluiu): dinheiro exigindo humano. Sem
          // marcador, a varredura acabou de concluir o lancamento.
          if (estornoForcadoPendente(outcome)) summary.requiresManual += 1;
          else summary.settled += 1;
        } else summary.stillPending += 1;
      } catch (error) {
        // Uma cobranca com o provedor fora do ar nao pode travar a varredura
        // das demais — ela volta no proximo ciclo.
        summary.failed += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'pix_charge_reconcile_failed',
            chargeRef: opaqueOperationalRef(locator.id),
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
    return summary;
  }

  private listSystemSweepCharges(
    query: Prisma.PaymentChargeFindManyArgs,
  ): Promise<PaymentChargeLocator[]> {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'payment-reconciliation-sweep',
        owner: 'PaymentChargesService.listSystemSweepCharges',
        reason: 'Listar somente os donos de cobrancas PagSeguro pendentes',
      },
      () =>
        this.prisma.paymentCharge.findMany(query) as Promise<
          PaymentChargeLocator[]
        >,
    );
  }

  /** Varredura confinada ao tenant/filial do operador autenticado. */
  reconcileForUser(
    user: JwtPayload,
  ): Promise<StuckChargeReconciliationSummary> {
    const branchId = this.requireBranch(user);
    return this.reconcileStuckCharges({
      scope: { tenantId: user.tenantId, branchId },
      graceMs: 0,
    });
  }

  /**
   * O pre-pagamento parado ainda esta esperando alguem decidir?
   *
   * A PERGUNTA E SOBRE O TICKET, e e por isso que ela existe. Um pre-pagamento
   * `PAID` sobre um ticket `PENDING_REVIEW` e normal: o dinheiro fica guardado
   * ate alguem aceitar ou recusar. O MESMO pre-pagamento sobre um ticket
   * `REJECTED` ou `EXPIRED` e outra coisa inteiramente — e dinheiro que ja
   * devia ter voltado para o cliente e nao voltou.
   *
   * Isso acontece hoje por dois caminhos reais: o estorno da recusa falhou (o
   * chamador registra e segue, para nao desfazer a decisao operacional) ou o
   * ticket expirou e a devolucao ainda nao correu — a expiracao ABRE um
   * `RefundIntent` na mesma transacao (`public-order-expiry.service.ts`,
   * `createForPublicOrderWithin`), mas quem devolve o dinheiro e o executor
   * de intents, que roda depois (job `payment.reconcile`, a cada 5 min) e
   * pode falhar/retentar. Sem esta distincao os dois casos se escondiam atras
   * do mesmo contador tranquilizador.
   *
   * `ACCEPTED` tambem cai no lado ruim: se o ticket foi aceito, a cobranca
   * deveria ter MIGRADO para a conta na mesma transacao. Ainda apontar para o
   * ticket significa que a migracao nao aconteceu, e isso e conciliacao.
   */
  private async esperandoDecisaoHumana(
    tenantId: string,
    branchId: string,
    ticketId: string,
  ): Promise<boolean> {
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: { id: ticketId, tenantId, branchId },
      select: { status: true },
    });
    // Ticket sumido tambem e conciliacao: dinheiro apontando para um pedido
    // que nao existe mais nao pode ser reportado como "aguardando".
    return ticket?.status === PublicOrderTicketStatus.PENDING_REVIEW;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}
