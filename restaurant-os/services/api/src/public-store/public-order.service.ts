import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  HttpException,
  HttpStatus,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { publicOrderFiscalRecipient } from './public-order-fiscal-recipient';
import { StoreCustomerWalletService } from './customer/store-customer-wallet.service';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { invalidSavedCard } from '../payments/mercadopago-wallet.client';
import {
  GeocodePrecisionSource,
  OrderChannel,
  PaymentChargeRail,
  Prisma,
  PublicOrderOnlinePixMode,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  TableSessionStatus,
} from '@prisma/client';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import { totalWithCoupon } from '../coupons/coupon-rules';
import { CouponsService } from '../coupons/coupons.service';
import { assertTokenCarriesConfirmedCoupon } from './confirmed-coupon';
import { clientIpKindOf, ipBucketOf } from '../security/client-ip';
import { PrismaService } from '../database/prisma.service';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { canonicalizeCommand } from '../domain-events/canonical-command-fingerprint';
import { PaymentChargesService } from '../payments/payment-charges.service';
import {
  hasPaymentAccountMismatch,
  PaymentAccountMismatchError,
} from '../payments/payment-account-mismatch';
import {
  hasPaymentMethodUnresolved,
  PaymentMethodUnresolvedError,
} from '../payments/payment-method-unresolved';
import { RefundIntentService } from '../payments/refund-intent.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  decideStoreOpen,
  scheduleAcceptsAt,
  storeClosedMessage,
  type StoreOpenInput,
} from './branch-opening-hours';
import {
  PUBLIC_PAYMENT_METHOD_UNAVAILABLE,
  addressMapUnavailable,
  couponNotForTable,
  couponUnavailable,
  fulfillmentUnavailable,
  orderAboveMaximum,
  orderBelowMinimum,
  orderItemUnavailable,
  paymentMethodUnavailable,
  scheduleRefused,
  storeClosed,
  tableClosed,
  tableNotFound,
} from './public-store-error-copy';
import { TABLE_TOKEN_SHAPE, hashTableToken } from './public-branches.service';
import {
  customerContextRefOf,
  tableContextRefOf,
} from './public-order-context';
import {
  lockBoundTableAdmission,
  sessionChanged,
} from './public-order-table-binding';
import { sessionInvalid } from './customer/store-customer.errors';
import { readStoreOpenInput } from './branch-opening-hours.service';
import { composeAddressLine } from './brazilian-address';
import {
  DeliveryQuoteService,
  type QuoteTokenPayload,
} from './delivery-quote.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { resolveModifiers } from '../orders/modifier-selection';
import {
  aggregateByIngredient,
  enforcesStockFloor,
  stockShortages,
} from '../inventory/stock-consumption-plan';
import { PublicMenuService } from './public-menu.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { publicCashChangeLimit, resolvePaymentIntent } from './payment-intent';
import type { ResolvedStore } from './public-store-resolver.service';
import {
  ITEM_NOTE_MAX,
  ORDER_NOTE_MAX,
  sanitizeName,
  sanitizePhone,
  sanitizeText,
} from './sanitize';
import { publicStoreTokenKeyring } from './public-store-token-keyring';
import { publicScheduleOf } from './storefront-vitrine';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';

/** Tempo mínimo de preenchimento aceito. Ver `elapsedMs` no DTO. */
const MIN_FILL_MS = 3_000;
/**
 * Ticket não revisado neste prazo vira EXPIRED.
 *
 * Quem faz isso acontecer é `PublicOrderExpiryService`, registrado como o job
 * de fundo `public-order.expire`. A frase esteve aqui por meses descrevendo um
 * job que não existia em nenhum arquivo do repositório: `expiresAt` era gravado
 * e ninguém lia a coluna.
 */
const TICKET_TTL_HOURS = 6;

/**
 * PEDIDO AGENDADO — os dois limites da janela (D2).
 *
 * O PISO E 30 MIN porque abaixo disso o agendamento nao e agendamento: e um
 * pedido normal carregando uma promessa que a cozinha nao tem como cumprir. O
 * preparo maximo padrao da filial e 40 min, entao 30 ja e otimista — e o piso
 * existe para impedir "agende para daqui a dois minutos", nao para substituir o
 * preparo, que continua sendo quem manda na promocao para a fila.
 *
 * O TETO E 7 DIAS porque o ticket congela preco, cardapio e taxa. Um
 * agendamento para daqui a tres semanas atravessa mudanca de tabela e de
 * equipe, e `assertPricesUnchanged` recusaria no aceite — o cliente
 * descobriria no dia, sem tempo de resolver.
 *
 * ERAM CONSTANTES ATE A LOJA APP v5 (29/09/2026), e o comentario que estava
 * aqui dizia por que: "nao existe coluna para isso no schema, e afrouxar uma
 * coluna sem tela que a escreva e a mesma patologia que este plano denuncia em
 * `publicOrderAutoAccept`". As colunas agora existem (`publicSchedule*`, com
 * CHECK 10..240 e 1..14) E a tela que as escreve existe (aba Loja publica); os
 * dois numeros abaixo virarem os DEFAULTS do schema, lidos por
 * `publicScheduleOf`, que e a mesma funcao que publica a janela no
 * `GET /s/:slug` — a tela e o envio leem a mesma regra.
 *
 * Uma filial pode DESLIGAR o agendamento (`publicScheduleEnabled`), e o slot
 * (`publicScheduleSlotMinutes`) e a capacidade por slot
 * (`publicScheduleSlotCapacity`) entram na admissao — ver `admitirEEscrever`.
 */
const SCHEDULE_MIN_LEAD_MIN = 30;
const SCHEDULE_MAX_LEAD_DAYS = 7;

/**
 * Quantos pedidos AGENDADOS ainda abertos o mesmo IP pode ter numa filial
 * (S-16). Um agendamento ocupa uma vaga do slot dias antes de existir comida,
 * e sem este teto um laco barato enche a agenda de sabado na quinta. Tres e o
 * que uma familia pedindo para o almoco, a janta e o domingo precisa.
 */
const MAX_OPEN_SCHEDULED_PER_IP = 3;

/**
 * Um `PENDING_REVIEW` conta como vaga ocupada do slot por este tempo (S-16):
 * depois disso ele e um pedido que a loja nao olhou, e nao pode segurar a vaga
 * de quem vai pedir de verdade. Aceito conta sempre.
 */
const SCHEDULED_PENDING_HOLD_MS = 15 * 60_000;

/**
 * O PEDIDO AGENDADO EXIGE CAPTCHA ESTRITO (S-16): provedor fora do ar recusa,
 * em vez de deixar passar como no pedido para agora. Exportada para o
 * controller e o servico dizerem a mesma coisa — a regra e uma so.
 */
export function scheduledOrderRequiresStrictCaptcha(
  dto: Pick<CreatePublicOrderDto, 'scheduledFor'>,
): boolean {
  return typeof dto.scheduledFor === 'string' && dto.scheduledFor.length > 0;
}

/**
 * Quanto o ticket agendado sobrevive DEPOIS da janela prometida.
 *
 * O TTL fixo de 6 h a partir do envio nao serve ao agendado: um pedido para o
 * almoco de sabado enviado na quinta expiraria antes de a loja abrir, e o
 * cliente receberia "expirado" por um pedido que nunca chegou a aparecer para
 * ninguem. A partir daqui o prazo e RELATIVO A JANELA — e continua sendo um
 * prazo: duas horas depois da hora prometida, produzir a comida ja e pior que
 * expirar.
 */
const SCHEDULED_TTL_AFTER_WINDOW_HOURS = 2;

/**
 * A frase do agendamento fora da agenda — UMA fonte, dois recusadores.
 *
 * `resolveSchedule` recusa na entrada e o fence do commit recusa de novo contra
 * o horario recem-lido (a agenda pode ter mudado no meio). Duas copias do texto
 * divergiriam na primeira correcao, e o cliente leria uma frase ou outra
 * dependendo de qual das duas o pegou — para a MESMA condicao.
 */
const HORARIO_FORA_DA_AGENDA =
  'A loja não está aberta no horário escolhido. Escolha outro horário.';

const NOOP_AUDIT_LOG = {
  create: () => Promise.resolve(null),
} as unknown as AuditLogService;

/**
 * A LOJA ESTA CHEIA, e a tela precisa saber DISSO — nao de um 503 qualquer.
 *
 * Os dois tetos agregados lancavam `ServiceUnavailableException` com frase
 * seca: sem codigo de erro e sem `retryAfterSeconds`, o cliente nao conseguia
 * distinguir "a loja recebeu muitos pedidos" de "o servidor caiu", e a tela
 * so podia oferecer "tente de novo" sem dizer quando. A cota de cotacao ja
 * fazia certo ao lado; o pedido nao.
 *
 * A janela e de UMA hora, e por isso o numero importa: mandar voltar "em
 * alguns minutos" contra uma janela horaria faz o cliente voltar, levar a
 * mesma recusa e desistir da loja achando que o site quebrou.
 */
export const PUBLIC_ORDER_CAPACITY_EXCEEDED = 'PUBLIC_ORDER_CAPACITY_EXCEEDED';

export class PublicOrderCapacityExceededException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: PUBLIC_ORDER_CAPACITY_EXCEEDED,
        // O teto e da LOJA (conta retirada e entrega): sugerir "peca para
        // retirar" mandaria o cliente a uma porta igualmente fechada. O que
        // ele precisa saber e a espera real e que nada foi cobrado.
        message:
          'A loja recebeu muitos pedidos agora. Tente de novo em ' +
          `${Math.max(1, Math.ceil(retryAfterSeconds / 60))} min — ` +
          'nada foi cobrado e sua sacola continua igual.',
        retryAfterSeconds,
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}

/**
 * O QR do pre-pagamento, quando ele existe.
 *
 * OPCIONAL DE PROPOSITO, e nunca uma promessa: o pedido nasce com ou sem ele.
 * Ver `emitirPrePagamento` — perder a venda porque o provedor de pagamento
 * ficou fora do ar seria a decisao errada.
 */
export type PublicOrderPrepayment = {
  chargeId: string;
  /** Copia-e-cola do Pix. */
  qrCodeText: string;
  /** `null` quando o provedor nao devolve imagem. */
  qrCodeImageUrl: string | null;
  expiresAt: string;
};

export type PublicOrderAccepted = {
  trackingToken: string;
  status: PublicOrderTicketStatus;
  totalCents: number;
  /** ISO, presente so no pedido agendado (D2). */
  scheduledFor?: string;
  payment?: PublicOrderPrepayment;
  /**
   * O DESAFIO DO EMISSOR, quando o banco quer falar com o portador (3-D
   * Secure).
   *
   * VIAJA SO NA RESPOSTA HTTP, e nunca no recibo congelado do kernel
   * idempotente. Dois motivos, e os dois importam: o `creq` e de uso unico —
   * um replay devolvendo o mesmo payload mandaria o navegador reabrir um
   * desafio que o emissor ja consumiu —, e ele e conversa entre PROVEDOR e
   * BANCO, nao um fato do nosso pedido. O fato do pedido e a cobranca, que
   * fica PENDING ate alguem provar o contrario.
   *
   * A fase 2 roda depois do `runTransactional`, entao este campo e acrescentado
   * ao objeto que ja saiu do kernel: o congelado no journal continua sem ele.
   */
  cardChallenge?: PublicOrderCardChallenge;
};

/**
 * O QUE O NAVEGADOR PRECISA PARA ABRIR O DESAFIO DO BANCO.
 *
 * Espelha `CardOnlineChallenge` da porta de cartao, e espelha de proposito em
 * vez de reexportar: este e o contrato PUBLICO, lido por uma vitrine que pode
 * estar uma versao atras, e o da porta e interno. Colar os dois faria uma
 * mudanca no adapter atravessar a fronteira anonima sem ninguem decidir.
 *
 * Nada aqui e segredo do portador. A senha e o aplicativo do banco vivem
 * DENTRO do iframe que esta URL abre, e nunca passam por esta API nem pelo
 * JavaScript da loja.
 */
export type PublicOrderCardChallenge = {
  /** Para onde o navegador manda o `creq`. Endereco do EMISSOR. */
  url: string;
  /** O payload que o emissor espera de volta. `null` = ele nao pediu nenhum. */
  creq: string | null;
};

const PUBLIC_ORDER_RECEIPT_KIND = 'mawall.public-order-receipt.v2';
const receiptTicketId = Symbol('public-order-receipt-ticket-id');
const syntheticReceipt = Symbol('public-order-synthetic-receipt');
/**
 * A COBRANCA RESERVADA NA FASE 1, para a fase 2 saber o que cobrar.
 *
 * Nao enumeravel, como as duas irmas acima: ela nao e resposta ao cliente — o
 * corpo do pedido nao ganha campo nenhum por causa disto. Ela e o fio entre as
 * duas metades do comando de cartao, que precisam ser separadas por um COMMIT:
 * a linha de cobranca fecha com o ticket dentro da transacao, e so depois o
 * controller fala com o provedor.
 *
 * Sem este fio, a fase 2 teria de reencontrar a cobranca por consulta — uma
 * consulta a mais na rota mais cara do storefront, e uma segunda definicao de
 * "qual e a cobranca deste pedido" para divergir da primeira.
 */
const receiptChargeId = Symbol('public-order-receipt-charge-id');
/**
 * A COBRANCA PIX RESERVADA NA FASE 1, para a fase 2 saber o que emitir.
 *
 * Irma do simbolo acima e pelo mesmo motivo: o Pix passou a ter as duas
 * metades separadas por um COMMIT, entao ele precisa do mesmo fio que o cartao
 * ja tinha. Um simbolo SEPARADO, e nao o mesmo campo reutilizado, porque os
 * dois desfechos sao diferentes — o cartao COBRA e pode voltar `paid`,
 * `challenge` ou `unknown`; o Pix EMITE um QR e o dinheiro chega depois, por
 * webhook. Colar os dois num campo so obrigaria a fase 2 a adivinhar qual
 * trilho esta segurando, e a primeira intencao nova quebraria a adivinhacao.
 */
const receiptPixCharge = Symbol('public-order-receipt-pix-charge');

type PublicOrderAcceptedInternal = PublicOrderAccepted & {
  [receiptTicketId]: string;
  [syntheticReceipt]: boolean;
  [receiptChargeId]?: string;
  [receiptPixCharge]?: string;
};

/**
 * A cobranca de cartao pendurada neste recibo — o handoff da fase 1 para a
 * fase 2, tanto no primeiro envio quanto no replay idempotente.
 *
 * `null` para todo pedido que nao reservou cobranca (dinheiro na porta, Pix na
 * porta, vale, ou a resposta sintetica da isca). Quem chama nao precisa saber
 * qual desses e — precisa saber se ha algo a cobrar.
 */
export function publicOrderCardChargeOf(
  result: PublicOrderAccepted,
): string | null {
  return (result as PublicOrderAcceptedInternal)[receiptChargeId] ?? null;
}

/**
 * A cobranca Pix pendurada neste recibo — o handoff da fase 1 para a fase 2,
 * tanto no primeiro envio quanto no replay idempotente.
 *
 * `null` para todo pedido que nao reservou Pix online (dinheiro na porta, Pix
 * na porta, cartao, vale, ou a resposta sintetica da isca).
 */
export function publicOrderPixChargeOf(
  result: PublicOrderAccepted,
): string | null {
  return (result as PublicOrderAcceptedInternal)[receiptPixCharge] ?? null;
}

/**
 * O ticket deste recibo, para quem precisa continuar o comando depois do
 * commit. `null` no recibo sintetico da isca — que nao tem ticket nenhum, e
 * cujo caminho tem de morrer aqui em silencio, como ele morre em todo lugar.
 */
export function publicOrderReceiptTicketOf(
  result: PublicOrderAccepted,
): string | null {
  const internal = result as PublicOrderAcceptedInternal;
  if (internal[syntheticReceipt] === true) return null;
  return internal[receiptTicketId] ?? null;
}

type StoredPublicOrderReceipt = {
  kind: typeof PUBLIC_ORDER_RECEIPT_KIND;
  ticketId: string;
  /** Hash publico de verificacao; nunca o bearer e nunca a chave HMAC. */
  trackingTokenHash: string;
  synthetic: boolean;
  status: PublicOrderTicketStatus;
  totalCents: number;
  scheduledFor?: string;
  paymentChargeId?: string;
};

type SnapshotLine = {
  productId: string;
  name: string;
  quantity: number;
  /** Já com os complementos somados: é o preço da linha como o cliente a viu. */
  unitPriceCents: number;
  note: string | null;
  /**
   * O que foi escolhido, com nome e preço CONGELADOS. O aceite materializa
   * daqui; se o restaurante renomear a opção amanhã, o ticket continua dizendo
   * o que o cliente pediu.
   */
  modifiers: Array<{
    modifierId: string;
    groupName: string;
    name: string;
    priceCents: number;
    quantity: number;
  }>;
};

/**
 * Recepção do pedido anônimo.
 *
 * O ponto central deste serviço é o que ele NÃO faz: não cria `Order`, não cria
 * `KitchenTicket`, não abre `Bill`, não move estoque, não imprime.
 *
 * `DirectOrderService.create` faz todas essas coisas numa transação e o pedido
 * nasce `IN_PREPARATION`. Com `autoMarkProductUnavailableWithoutStock` ligado,
 * um trote anônimo marcaria produto como esgotado para o SALÃO INTEIRO — o
 * cliente sentado na mesa 4 deixaria de conseguir pedir por causa de um robô.
 * Então o anônimo grava intenção numa única linha, e o aceite autenticado do
 * operador é quem materializa o pedido.
 */
@Injectable()
export class PublicOrderService {
  private readonly logger = new Logger(PublicOrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly menu: PublicMenuService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
    private readonly quotes: DeliveryQuoteService,
    /* Aceite automático chama o MESMO caminho do aceite humano — ver
       `PublicOrderInboxService.aceitarAutomaticamente`. */
    private readonly inbox: PublicOrderInboxService,
    /*
     * A PORTA DE OBSERVABILIDADE do link publico.
     *
     * Sem estas chamadas os contadores existem e ficam em ZERO para sempre — e
     * um painel que mostra zero e indistinguivel de um painel que nao mede.
     * O ataque so seria percebido pela cozinha, quando a comida ja foi feita.
     */
    private readonly signals: PublicStorefrontSignalsService,
    /*
     * O PRE-PAGAMENTO PIX. Ultimo parametro de proposito: este servico e
     * montado a mao em specs de integracao e no harness de jornada, e uma
     * dependencia nova no meio da lista deslocaria em silencio todas as outras
     * naqueles arquivos. No fim, quem nao a passa recebe `undefined` — e o
     * unico caminho que a usa e o `PIX_ONLINE`, que aqueles arquivos nao
     * exercitam.
     */
    private readonly charges: PaymentChargesService,
    /*
     * O CUPOM (D1), pelo mesmo raciocinio do parametro acima e no fim da lista
     * pelo mesmo motivo: o unico caminho que o toca e o pedido que chega com um
     * `couponId` DENTRO do token assinado, e nenhum dos arquivos que montam
     * este servico a mao exercita esse caminho.
     */
    private readonly coupons: CouponsService,
    private readonly events: DomainEventsService = NOOP_DOMAIN_EVENTS,
    private readonly audit: AuditLogService = NOOP_AUDIT_LOG,
    /*
     * O CAMINHO DE VOLTA DO DINHEIRO, e ele chega por ultimo pelo mesmo motivo
     * dos tres acima: specs de integracao e o harness de jornada montam este
     * servico POR POSICAO, e uma dependencia nova no meio da lista deslocaria
     * em silencio todas as seguintes.
     *
     * O QUE ELA ARMAVA E NAO ARMA MAIS: o estorno preventivo do desafio 3DS.
     * Enquanto o desafio virava recusa, era preciso abrir a devolucao ANTES de
     * recusar — o provedor podia capturar depois da nossa decisao. O desafio
     * agora chega ao navegador e o ticket fica vivo, entao nao ha decisao
     * nossa para a captura atropelar: quem conclui liquida, quem nao conclui
     * expira, e a expiracao ja abre a devolucao.
     *
     * Ela continua aqui porque a RECUSA do operador ainda estorna.
     */
    @Optional() private readonly refunds?: RefundIntentService,
    @Optional() private readonly wallet?: StoreCustomerWalletService,
  ) {}

  /**
   * Identidade semantica do POST publico. `elapsedMs` e deliberadamente
   * excluido: mede a tela, nao o pedido, e cresce entre uma tentativa e outra.
   * Todo campo de negocio presente ou futuro continua entrando por default.
   *
   * `captchaToken` sai pela MESMA razao, e o custo de esquecer seria maior: ele
   * e de uso unico, entao a retentativa correta manda um token NOVO com o mesmo
   * `clientRequestId`. Se ele entrasse na identidade, essa retentativa seria
   * lida como um pedido diferente reusando a chave — e o cliente que so perdeu
   * a conexao receberia um conflito de idempotencia em vez do seu pedido.
   *
   * `card` SAI PELOS DOIS MOTIVOS DE UMA VEZ, e o primeiro nao e de
   * idempotencia — e de ESCOPO PCI. O que o kernel faz com `request` e GRAVAR:
   * ele persiste o corpo canonico no journal para poder comparar replays. Com
   * o cartao dentro, o blob cifrado do portador ficaria no banco, no backup, na
   * replica e em todo dump — cifrado, sim, mas dado de portador guardado por
   * nos, que e exatamente a propriedade que esta frente inteira existe para
   * nao ter. Ele tambem e de uso unico e muda a cada tentativa, entao mante-lo
   * quebraria a retentativa legitima do mesmo jeito que o captcha quebraria.
   *
   * Consequencia deliberada: dois envios com o MESMO `clientRequestId` e
   * cartoes diferentes sao o mesmo pedido. Quem decide o dinheiro nao e o
   * corpo — e a linha de `PaymentCharge` reservada na fase 1, que converge para
   * uma cobranca so.
   */
  static canonicalIdempotencyRequest(dto: CreatePublicOrderDto) {
    const stable = { ...dto };
    delete stable.elapsedMs;
    delete stable.captchaToken;
    delete stable.card;
    /*
     * `tableToken` SAI PELO MESMO MOTIVO DO CAPTCHA (Loja App v5, S-06 (6)):
     * e credencial de presenca, nao identidade do pedido. O QR relido depois de
     * uma queda de conexao traz o MESMO token — mas o dono pode rotacionar o QR
     * entre a primeira tentativa e a retentativa, e ai o mesmo `clientRequestId`
     * chegaria com token novo e colidiria na idempotencia como "outro pedido".
     * E ele nunca pode ir para o journal em claro: o ticket guarda so o hash.
     */
    delete stable.tableToken;
    /*
     * `confirmedCouponCode` FICA, de proposito (02/10/2026). Ele descreve o
     * PRECO que a pessoa confirmou, e preco e identidade do pedido: dois
     * envios com a mesma chave e cupons confirmados diferentes sao dois
     * comandos, e o segundo deve colidir em vez de receber o recibo do
     * primeiro. A retentativa legitima manda o MESMO corpo (mesmo token,
     * mesmo codigo) e continua sendo replay. E a recusa `QUOTE_STALE` nasce
     * dentro do handler, antes de qualquer escrita: o journal guarda so o
     * marcador de falha reexecutavel, e a tela recota com uma chave nova —
     * o token novo ja mudaria a identidade de qualquer jeito.
     */
    return stable;
  }

  /** Hash persistido no ticket, sem PII ou payload em claro. */
  static requestFingerprint(dto: CreatePublicOrderDto): string {
    return createHash('sha256')
      .update(
        canonicalizeCommand(
          PublicOrderService.canonicalIdempotencyRequest(dto),
          {
            unorderedArrayPaths: ['/items', '/items/*/modifiers'],
          },
        ),
      )
      .digest('hex');
  }

  serializePublicReceipt(
    result: PublicOrderAccepted,
  ): StoredPublicOrderReceipt {
    const internal = result as PublicOrderAcceptedInternal;
    if (!internal[receiptTicketId]) {
      throw new Error('PUBLIC_ORDER_RECEIPT_TICKET_REQUIRED');
    }
    return {
      kind: PUBLIC_ORDER_RECEIPT_KIND,
      ticketId: internal[receiptTicketId],
      trackingTokenHash: hashTrackingToken(result.trackingToken),
      synthetic: internal[syntheticReceipt] === true,
      status: result.status,
      totalCents: result.totalCents,
      ...(result.scheduledFor ? { scheduledFor: result.scheduledFor } : {}),
      /*
       * A MESMA CHAVE PARA OS DOIS TRILHOS, de propósito.
       *
       * `paymentChargeId` sempre significou "a cobrança deste recibo", e no Pix
       * ela vinha do bloco `payment` porque lá a cobrança e o QR nascem juntos.
       * O cartão não tem QR nenhum para devolver, mas tem a MESMA cobrança — e
       * inventar uma segunda chave faria o replay ter dois lugares para
       * procurar o mesmo dinheiro.
       */
      ...((internal[receiptChargeId] ??
      internal[receiptPixCharge] ??
      result.payment?.chargeId)
        ? {
            paymentChargeId:
              internal[receiptChargeId] ??
              internal[receiptPixCharge] ??
              result.payment?.chargeId,
          }
        : {}),
    };
  }

  async replayPublicReceipt(
    store: ResolvedStore,
    stored: unknown,
  ): Promise<PublicOrderAccepted> {
    const receipt = parseStoredPublicOrderReceipt(stored);
    const derived = derivedTrackingTokenForHash(
      receipt.ticketId,
      receipt.trackingTokenHash,
      this.tokenKeyring().verification,
    );
    if (!derived) throw new Error('PUBLIC_ORDER_RECEIPT_TOKEN_UNAVAILABLE');
    const response: PublicOrderAccepted = {
      trackingToken: derived.token,
      status: receipt.status,
      totalCents: receipt.totalCents,
      ...(receipt.scheduledFor ? { scheduledFor: receipt.scheduledFor } : {}),
    };
    if (receipt.synthetic) return response;

    // O recibo reduzido aponta para uma linha real e imutavel. Conferir o hash
    // derivado, o total e o agendamento impede que um JSON incompleto/corrompido
    // produza um bearer valido ou uma resposta parcial. O status nao entra na
    // comparacao porque ele muda depois do aceite; o replay precisa devolver o
    // snapshot exato que o POST confirmou, nao o estado atual do tracking.
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: receipt.ticketId,
      },
      select: {
        trackingTokenHash: true,
        requestFingerprint: true,
        totalCents: true,
        scheduledFor: true,
        // A retencao, para o handoff do Pix saber o que fazer se a fase 2
        // falhar de novo. Sem esta coluna o replay teria de adivinhar, e
        // adivinhar aqui e escolher entre derrubar um pedido pago ou deixar um
        // pedido retido sem forma de pagamento.
        releasedToStoreAt: true,
        status: true,
      },
    });
    if (
      !ticket ||
      ticket.trackingTokenHash !== derived.hash ||
      ticket.trackingTokenHash !== receipt.trackingTokenHash ||
      !/^[0-9a-f]{64}$/.test(ticket.requestFingerprint ?? '') ||
      ticket.totalCents !== receipt.totalCents ||
      (ticket.scheduledFor?.toISOString() ?? undefined) !== receipt.scheduledFor
    ) {
      throw new Error('PUBLIC_ORDER_RECEIPT_TICKET_MISMATCH');
    }

    if (!receipt.paymentChargeId) return response;

    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: receipt.paymentChargeId,
        publicOrderTicketId: receipt.ticketId,
      },
      select: {
        id: true,
        rail: true,
        status: true,
        providerChargeId: true,
        paidAt: true,
        settleError: true,
        qrText: true,
        qrImageUrl: true,
        expiresAt: true,
      },
    });
    if (!charge) throw new Error('PUBLIC_ORDER_RECEIPT_PAYMENT_UNAVAILABLE');
    if (
      hasPaymentAccountMismatch(charge) ||
      (charge.rail === PaymentChargeRail.CARD &&
        hasPaymentMethodUnresolved(charge))
    ) {
      // Replay hydration runs inside the idempotency transaction. Carry the
      // charge to phase 2; its durable refusal must become HTTP422 outside the
      // kernel, otherwise its replay-error wrapper would turn it into HTTP503.
      return withReceiptIdentity(
        response,
        receipt.ticketId,
        false,
        charge.rail === PaymentChargeRail.CARD ? charge.id : null,
        charge.rail === PaymentChargeRail.PIX ? charge.id : null,
      );
    }

    /*
     * O CARTAO REPLICA SEM BLOCO DE PAGAMENTO — e com o fio da fase 2 intacto.
     *
     * Nao ha QR para devolver e nao ha prazo para mostrar: o corpo do replay e
     * identico ao do primeiro envio. O que ATRAVESSA e o id da cobranca, para
     * que a fase 2 do controller consiga convergir — se o primeiro POST morreu
     * entre o commit e a resposta do provedor, esta e a chance de terminar a
     * cobranca em vez de deixar o cliente com um pedido que ninguem vai poder
     * aceitar.
     */
    if (charge.rail === PaymentChargeRail.CARD) {
      return withReceiptIdentity(response, receipt.ticketId, false, charge.id);
    }

    /*
     * PIX RESERVADO E AINDA SEM QR — o replay ATRAVESSA, e nao falha.
     *
     * ISTO E O QUE FAZ O F5 FUNCIONAR. Desde 01/09/2026 a emissao do QR e a
     * fase 2, depois do commit, entao existe uma janela real — curta, mas real
     * — em que o recibo esta congelado e a cobranca ainda nao tem `qrText`: o
     * primeiro POST morreu entre o commit e a resposta do provedor. Antes desta
     * mudanca o replay lancava `PAYMENT_UNAVAILABLE` nessa janela, e o cliente
     * que apertava F5 ficava com um pedido gravado que ele NUNCA conseguiria
     * pagar — o pior desfecho possivel, porque o dinheiro nao chega e a comida
     * tambem nao sai.
     *
     * Agora o id da cobranca atravessa pelo mesmo fio do cartao, e a fase 2 do
     * controller termina a emissao. Ela reusa `charge.id` como chave de
     * idempotencia no provedor, entao a segunda tentativa CONVERGE para a
     * cobranca que ja existe la em vez de criar outra — F5, outra aba e outro
     * aparelho chegam todos no MESMO copia-e-cola.
     */
    if (!charge.qrText || !charge.expiresAt) {
      /*
       * So um ticket AINDA RETIDO pode voltar para a fase 2. Esta guarda
       * impede que um recibo antigo reanime uma cobranca de pedido recusado,
       * expirado ou cancelado. Um ticket aceito pode reexibir um QR ja emitido,
       * mas nunca criar um QR novo depois de sair da retencao.
       */
      if (
        ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW ||
        ticket.releasedToStoreAt !== null
      ) {
        return withReceiptIdentity(response, receipt.ticketId, false);
      }
      return withReceiptIdentity(
        response,
        receipt.ticketId,
        false,
        null,
        charge.id,
      );
    }

    return {
      ...response,
      payment: {
        chargeId: charge.id,
        qrCodeText: charge.qrText,
        qrCodeImageUrl: charge.qrImageUrl ?? null,
        expiresAt: charge.expiresAt.toISOString(),
      },
    };
  }

  async create(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
    sourceIp: string,
    /**
     * A CONTA DO CLIENTE por tras do Bearer OPCIONAL do `POST /orders` (Loja
     * App v5, S-09): `null` e visitante, que e o caminho da maioria. Vira
     * `PublicOrderTicket.storeCustomerAccountId` — o UNICO vinculo entre conta
     * e pedido, e o que alimenta "Meus pedidos". Nunca decide nada de
     * pagamento nem de admissao.
     */
    storeCustomerAccountId: string | null = null,
  ): Promise<PublicOrderAccepted> {
    if (
      dto.card?.savedCardId &&
      (dto.orderProtocol !== 'v5' ||
        !storeCustomerAccountId ||
        dto.customerContextRef !==
          customerContextRefOf(storeCustomerAccountId) ||
        this.config.get<string>('CUSTOMER_SAVED_CARDS_ENABLED') !== 'true')
    )
      throw invalidSavedCard();
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    if (dto.fulfillment === 'PICKUP' && !release.PUBLIC_PICKUP) {
      throw fulfillmentUnavailable('PICKUP');
    }
    if (dto.fulfillment === 'DELIVERY' && !release.PUBLIC_DELIVERY) {
      throw fulfillmentUnavailable('DELIVERY');
    }
    /*
     * NA MESA (Loja App v5, D5): atras de `PUBLIC_TABLE` (safeDefault false) —
     * a mesma parede das outras duas modalidades, com o mesmo codigo, para a
     * tela ramificar por um so caminho. A chave da FILIAL
     * (`publicOrderAcceptsTable`) e conferida junto com as irmas, mais abaixo.
     */
    const wantsTable = dto.fulfillment === 'TABLE';
    if (wantsTable && !release.PUBLIC_TABLE) {
      throw fulfillmentUnavailable('TABLE');
    }
    /*
     * NA MESA O PAGAMENTO E PRESENCIAL. O plano (§4.2) relabela as tres
     * intencoes "na porta" como "na mesa"; Pix e cartao ONLINE ficam fora
     * porque o aceite do pedido de mesa entra na CONTA DA MESA, e migrar uma
     * cobranca online para uma conta compartilhada e uma frente de dinheiro
     * que esta onda nao abre (e o trilho de pagamento esta congelado). Recusar
     * ANTES de qualquer escrita e antes do bloco congelado: um pedido que nao
     * pode ser pago nao deixa rastro.
     */
    if (
      wantsTable &&
      (dto.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE ||
        dto.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE)
    ) {
      throw new BadRequestException(
        'Na mesa o pagamento é feito com o garçom. Escolha pagar na mesa e envie de novo — nada foi cobrado.',
      );
    }
    if (
      dto.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE &&
      !release.PUBLIC_PIX_ONLINE
    ) {
      throw paymentMethodUnavailable('PIX_ONLINE');
    }
    if (
      dto.paymentIntent === PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY &&
      !release.PUBLIC_VOUCHER_ON_DELIVERY
    ) {
      throw paymentMethodUnavailable('VOUCHER_ON_DELIVERY');
    }
    if (
      dto.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE &&
      !release.PUBLIC_CARD_ONLINE
    ) {
      // A mesma parede do Pix, por um bloqueio mais caro: BLK-CARD-001 (escopo
      // PCI, KYC, 3DS, antifraude) e decisao humana pendente. E ela fica ANTES
      // de qualquer escrita — inclusive antes de a isca responder —, porque
      // gravar intencao de cartao numa instalacao sem provedor aprovado deixa
      // um pedido que ninguem consegue pagar nem recusar.
      throw paymentMethodUnavailable('CARD_ONLINE');
    }

    if (this.looksAutomated(dto)) {
      // Resposta indistinguível de sucesso, com token que não resolve em lugar
      // nenhum. Recusar explicitamente ensinaria o autor do robô a contornar.
      const syntheticId = randomUUID();
      return withReceiptIdentity(
        {
          trackingToken: derivedTrackingToken(
            syntheticId,
            this.tokenKeyring().current,
          ).token,
          status: PublicOrderTicketStatus.PENDING_REVIEW,
          totalCents: 0,
        },
        syntheticId,
        true,
      );
    }

    const customerName = sanitizeName(dto.customerName);
    const customerPhone = sanitizePhone(dto.customerPhone);
    const fiscalRecipientTaxId = publicOrderFiscalRecipient(
      dto.fiscalRecipientTaxId,
    );
    if (wantsTable && fiscalRecipientTaxId) {
      throw new UnprocessableEntityException({
        code: 'FISCAL_RECIPIENT_TABLE',
        message:
          'Na mesa, informe o CPF ou CNPJ ao fechar a conta com o atendente.',
      });
    }
    if (!customerName || !customerPhone) {
      throw new BadRequestException('Confira o nome e o telefone');
    }

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: {
        publicOrderMaxItems: true,
        publicOrderMinTotalCents: true,
        publicOrderMaxTotalCents: true,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: true,
        publicOrderHourlyCap: true,
        publicOrderMaxChangeCents: true,
        allowOverpayment: true,
        publicOrderChangeHourlyCapCents: true,
        publicOrderHourlyValueCapCents: true,
        publicOrderOnlinePixMode: true,
        publicOrderPrepayAboveCents: true,
        publicOrderAcceptsVoucher: true,
        publicOrderAcceptsOnlineCard: true,
        publicOrderCardMaxInstallments: true,
        publicOrderCardMinInstallmentCents: true,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        // A filial exige o dinheiro ANTES de o pedido chegar na mesa dela. Ver
        // `retidoAtePagar` mais abaixo, e o comentario da coluna no schema.
        publicOrderPaymentFirst: true,
        // A janela de agendamento da filial (Loja App v5): substitui as
        // constantes que viviam aqui. Ver `resolveSchedule` e `admitirEEscrever`.
        publicScheduleEnabled: true,
        publicScheduleMinLeadMinutes: true,
        publicScheduleMaxDays: true,
        publicScheduleSlotMinutes: true,
        publicScheduleSlotCapacity: true,
        // Pedido NA MESA pelo QR (Loja App v5, D5): a chave da filial.
        publicOrderAcceptsTable: true,
        // O piso que a baixa aplica. Ver `assertStockCoversLines`.
        blockSaleWithoutStock: true,
        allowNegativeStock: true,
      },
    });
    if (!settings) {
      throw storeClosed();
    }

    // A modalidade escolhida precisa estar LIGADA nesta filial. Antes daqui o
    // `channel` era `TAKEAWAY` fixo: um pedido de entrega virava retirada em
    // silêncio, e o cliente descobria esperando em casa por comida que ficou no
    // balcão.
    const wantsDelivery = dto.fulfillment === 'DELIVERY';
    const modeEnabled = wantsTable
      ? settings.publicOrderAcceptsTable
      : wantsDelivery
        ? settings.publicOrderAcceptsDelivery
        : settings.publicOrderAcceptsPickup;

    if (!modeEnabled) {
      throw fulfillmentUnavailable(dto.fulfillment);
    }

    /*
     * A MESA DO QR (D5/S-06) — resolvida ANTES de qualquer escrita e antes do
     * cardapio, como a cotacao logo abaixo: um pedido que nao tem mesa nao
     * deixa rastro. Duas recusas com desfechos diferentes na tela:
     *
     *   404 uniforme (`PUBLIC_TABLE_NOT_FOUND`) para token ausente, mal
     *   formado, rotacionado, inexistente ou de OUTRA filial — o hash e
     *   procurado DENTRO da loja do slug, e o `POST` nao pode ser um oraculo
     *   melhor que o `GET /table/:token`.
     *
     *   409 `PUBLIC_TABLE_CLOSED` quando a mesa existe mas ninguem a abriu: a
     *   prova de presenca e o garcom abrindo o atendimento. Uma foto do QR,
     *   tirada no restaurante ou achada na internet, nao pede comida para uma
     *   mesa vazia.
     *
     * O que fica no ticket e `tableId` + o HASH do token — nunca o token.
     */
    const mesa = wantsTable
      ? await this.resolveTableAdmission(store, dto.tableToken)
      : null;
    if (
      dto.customerContextRef !== undefined &&
      dto.customerContextRef !==
        customerContextRefOf(storeCustomerAccountId ?? '')
    ) {
      throw sessionInvalid();
    }
    if (
      mesa &&
      dto.orderProtocol === 'v5' &&
      dto.tableContextRef !== tableContextRefOf(mesa.tableId, mesa.sessionId)
    ) {
      throw sessionChanged();
    }

    // A cotacao e conferida ANTES de qualquer escrita e antes do cardapio: um
    // pedido que nao tem para onde ir nao deve deixar rastro nem custar uma
    // leitura do menu.
    const quote = wantsDelivery ? this.requireQuote(store, dto) : null;
    if (
      quote &&
      !release.PUBLIC_ADDRESS_MAP &&
      (quote.precisionSource === GeocodePrecisionSource.PIN_CONFIRMED ||
        quote.precisionSource === GeocodePrecisionSource.GPS)
    ) {
      // A capacidade pode ser revogada entre a cotacao e o envio. A assinatura
      // prova que o token e autentico; nao concede eternamente uma capacidade
      // que agora esta off. Recuse antes de cardapio, ticket ou coordenadas.
      throw addressMapUnavailable();
    }
    /*
     * A RETIRADA TAMBEM PODE TRAZER UM TOKEN — e ele so carrega o cupom.
     *
     * Quem busca no balcao nao cota entrega, mas digita cupom, e o desconto
     * precisa vir de um envelope assinado pelo mesmo motivo da taxa: o corpo do
     * pedido nao informa dinheiro. O token de retirada nao tem endereco nem
     * coordenada, e `addressColumns` continua lendo SO o `quote` de entrega —
     * um token de retirada nunca vira endereco de entrega.
     */
    const pickupQuote = wantsDelivery
      ? null
      : this.optionalCouponQuote(store, dto);
    /*
     * CUPOM NAO VALE NA MESA (revisao da onda 1c, M4) — e a recusa vem aqui,
     * antes do cardapio e de qualquer escrita, e antes ate da parede
     * `PUBLIC_COUPON` logo abaixo, para a frase ser a da mesa.
     *
     * O aceite do pedido de mesa pendura o desconto em `Bill.discountCents` da
     * conta COMPARTILHADA da sessao. So que o desconto manual do garcom
     * (`BillsService.applyDiscount`) GRAVA um valor absoluto nesse campo em vez
     * de somar: o cupom sumia no primeiro "10% de cortesia", e o cliente
     * pagava mais do que o total que confirmou no link — com a redencao do
     * cupom ja debitada. O cupom tambem entrava no teto percentual do desconto
     * manual e nao reproporcionava uma conta ja dividida. Ate existir desconto
     * POR PEDIDO na conta da mesa (decisao de produto em aberto), a mesa pede
     * sem cupom. A cotacao `TABLE` ja sai sem cupom; este `throw` pega o bundle
     * velho ou o envelope de retirada reaproveitado.
     */
    if (wantsTable && pickupQuote?.couponId) {
      throw couponNotForTable();
    }
    assertTokenCarriesConfirmedCoupon(
      dto,
      wantsDelivery ? quote : pickupQuote,
      wantsTable,
    );

    /*
     * A LOJA ABRE POR HORARIO, e nao mais por turno do PDV (C1).
     *
     * O que estava aqui era `Shift.count({status:'OPEN'}) > 0`, e as duas
     * falhas eram diarias e opostas: esqueceu de abrir o turno e o link recusa
     * todo mundo com a loja cheia; esqueceu de fechar e aceita pedido as tres
     * da manha. A decisao inteira vive em `branch-opening-hours.ts` — puro, com
     * relogio injetado — e o turno continua sendo condicao para ACEITAR, que e
     * onde alguem materializa comida.
     *
     * A MESMA FRASE da tela sai daqui: `storeClosedMessage` e a unica fonte, e
     * o `GET /status` a usa tambem. Duas frases para a mesma condicao produzem
     * o pior desfecho para quem esta com o celular na mao — a tela promete um
     * horario e o botao responde outro.
     */
    const agora = new Date();
    const horario = await readStoreOpenInput(this.prisma, store, agora);
    const abertura = decideStoreOpen(horario);
    // Marca desligada nao aceita pedido nem para depois: nao se sabe se volta.
    if (store.brandClosed) {
      throw storeClosed(storeClosedMessage(abertura, horario.timezone, agora));
    }

    /*
     * PEDIDO AGENDADO (D2) — validado contra o MESMO horario, nunca contra o
     * relogio solto.
     *
     * A ORDEM FOI INVERTIDA EM 29/08/2026, e a inversao E a correcao.
     *
     * A versao anterior conferia "aberto agora" ANTES de olhar `scheduledFor` e
     * o comentario que estava aqui defendia isso: "uma loja fechada nao pode
     * receber agendamento tampouco". Ele descrevia o codigo com fidelidade e
     * estava errado sobre o negocio — matava exatamente o pedido que o
     * agendamento existe para capturar. Quem abre o link a uma da manha, com a
     * loja fechada, e escolhe "amanha as 12:30" levava 409 de loja fechada com
     * o formulario inteiro preenchido; a venda da madrugada era justamente a
     * que o recurso deveria ganhar, e ela era a unica que nunca passava.
     *
     * A REGRA NOVA E ESTRITA, e nao "fechada passa": o agendamento so atravessa
     * a loja fechada quando cai DENTRO de uma faixa de funcionamento cadastrada
     * — `resolveSchedule` ja recusa o resto (piso de antecedencia, teto de dias
     * e `scheduleAcceptsAt`, que confere a agenda no INSTANTE alvo). Um pedido
     * "para agora" com a loja fechada continua recusado com a frase de sempre.
     *
     * `windows.length > 0` E A SEGUNDA METADE DA REGRA, e sem ela a inversao
     * abriria um buraco maior que o defeito. `scheduleAcceptsAt` devolve `true`
     * para filial SEM horario cadastrado (nao ha agenda contra a qual validar —
     * ver o cabecalho dela), entao ali o agendamento nao prova janela nenhuma.
     * Numa filial dessas, aberto e fechado sao decididos pelo TURNO, e deixar o
     * agendamento passar transformaria "esqueci de abrir o turno" em "aceita
     * pedido as tres da manha" — o defeito que C1 fechou, de volta pela porta
     * do agendamento. Sem faixa cadastrada, a loja fechada recusa como sempre.
     *
     * A ordem tambem melhorou a MENSAGEM: quem escolheu um horario fora da
     * agenda le "a loja nao esta aberta no horario escolhido" em vez de "a loja
     * esta fechada no momento", que falava do relogio errado.
     */
    /*
     * A MESA NAO AGENDA (D26). Um atendimento de mesa e um evento vivo: alguem
     * esta sentado agora. A tela esconde a secao "Quando" em `TABLE`; um corpo
     * que chega com `scheduledFor` e bundle velho ou requisicao montada a mao,
     * e a resposta e 400 com o codigo de agendamento que a tela ja entende.
     */
    if (wantsTable && dto.scheduledFor) {
      throw scheduleRefused(
        'Pedido na mesa é para agora. Remova o horário e envie de novo — nada foi cobrado.',
      );
    }
    const scheduledFor = this.resolveSchedule(
      dto,
      horario,
      agora,
      publicScheduleOf(settings),
    );
    const agendadoParaJanelaFutura =
      scheduledFor !== null && horario.windows.length > 0;
    if (!abertura.open && !agendadoParaJanelaFutura) {
      throw storeClosed(storeClosedMessage(abertura, horario.timezone, agora));
    }

    /*
     * O TETO HORARIO SAIU DAQUI e foi para dentro da transacao de escrita.
     *
     * Aqui ele era `count` numa linha e `create` sessenta linhas depois, sem
     * transacao e sem trava: um check-then-act de manual. Trinta requisicoes
     * simultaneas liam todas o mesmo contador e passavam todas — o excedente ja
     * estava gravado quando a primeira terminava. Ver `admitirEEscrever`.
     */

    // O cardápio é a fonte de verdade do PREÇO. O corpo da requisição nunca
    // informa valor: se informasse, o cliente escolheria quanto pagar.
    const menu = await this.menu.build(store);
    const catalog = new Map(
      menu.categories
        .flatMap((category) => category.items)
        .map((item) => [item.id, item]),
    );

    const lines: SnapshotLine[] = [];
    let totalQuantity = 0;
    for (const item of dto.items) {
      const product = catalog.get(item.productId);
      // Produto de outra filial, inativo, esgotado, em praça inativa ou fora do
      // link cai aqui com a MESMA mensagem: o endpoint não confirma quais ids
      // existem, e a praça não é assunto de quem está comprando.
      if (!product || !product.available) {
        throw orderItemUnavailable();
      }
      /**
       * COMPLEMENTOS revalidados contra o MESMO cardápio que precifica o
       * produto. O cliente manda ids; o mínimo, o máximo e o preço saem daqui.
       *
       * Reusa `resolveModifiers`, a função que o aceite do operador também
       * usa: duas validações separadas divergiriam, e a divergência apareceria
       * como um pedido aceito na loja que o pedido interno recusa.
       */
      const resolution = resolveModifiers({
        productName: product.name,
        builderKind: product.builderKind,
        groups: product.modifierGroups.map((group) => ({
          id: group.id,
          name: group.name,
          minSelected: group.minSelected,
          maxSelected: group.maxSelected,
          isRequired: group.required,
          isActive: true,
          // Como o grupo cobra (D6): a meia a meia cobra so o sabor mais
          // caro. Vem do MESMO cardapio que a tela leu, entao o preco que ela
          // mostrou e o que o servidor calcula.
          pricingMode: group.pricingMode,
          builderRole: group.builderRole,
        })),
        options: product.modifierGroups.flatMap((group) =>
          group.options.map((option) => ({
            id: option.id,
            modifierGroupId: group.id,
            name: option.name,
            priceCents: option.priceCents,
            priceMultiplierBps: option.priceMultiplierBps,
            isActive: option.available,
          })),
        ),
        selections: item.modifiers ?? [],
      });
      if (!resolution.ok) throw new BadRequestException(resolution.error);

      totalQuantity += item.quantity;
      lines.push({
        productId: product.id,
        name: product.name,
        quantity: item.quantity,
        // O complemento entra no preço UNITÁRIO: dois hambúrgueres com bacon
        // custam dois bacons.
        unitPriceCents: product.priceCents + resolution.extraCents,
        note: sanitizeText(item.note, ITEM_NOTE_MAX) || null,
        // Vai para o `itemsSnapshot`: é o que o operador confere no aceite e o
        // que a cozinha lê. Sem isto o ticket teria o preço certo e ninguém
        // saberia por quê.
        modifiers: resolution.modifiers.map((modifier) => ({
          modifierId: modifier.modifierId,
          groupName: modifier.groupName,
          name: modifier.name,
          priceCents: modifier.priceCents,
          quantity: modifier.quantity,
        })),
      });
    }

    if (totalQuantity > settings.publicOrderMaxItems) {
      // Titulo curto (R4, regra das duas linhas): a loja emenda a dica "Revise
      // a sacola para continuar." — a acao ja vem dela.
      throw orderAboveMaximum(
        `Este link aceita até ${settings.publicOrderMaxItems} itens por pedido.`,
      );
    }

    const subtotalCents = lines.reduce(
      (total, line) => total + line.unitPriceCents * line.quantity,
      0,
    );

    // O mínimo e o teto olham o SUBTOTAL, não o total: a taxa de entrega é
    // custo de logística, não valor de comida. Somá-la faria um pedido de
    // R$ 18 "atingir" um mínimo de R$ 20 sem que a cozinha vendesse mais nada.
    if (subtotalCents < settings.publicOrderMinTotalCents) {
      throw orderBelowMinimum();
    }
    if (subtotalCents > settings.publicOrderMaxTotalCents) {
      // Teto de valor: um trote grande custa mais caro ao restaurante do que
      // muitos trotes pequenos.
      throw orderAboveMaximum();
    }

    /*
     * AGENDADO SEM COBRANCA ONLINE NAO OLHA O ESTOQUE DE HOJE: o insumo de amanha
     * ainda nem chegou, e recusar seria perder a venda por causa de um saldo que
     * nao e o da hora do preparo. Quem paga online continua travado: o dinheiro
     * entra agora, e o que vira estorno e o aceite recusando la na frente.
     */
    const agendadoSemCobranca =
      scheduledFor !== null &&
      scheduledFor.getTime() > agora.getTime() &&
      dto.paymentIntent !== PublicOrderPaymentIntent.PIX_ONLINE &&
      dto.paymentIntent !== PublicOrderPaymentIntent.CARD_ONLINE;
    if (enforcesStockFloor(settings) && !agendadoSemCobranca) {
      await this.assertStockCoversLines(store, lines);
    }

    // A taxa vem do TOKEN VERIFICADO, nunca do corpo.
    const deliveryFeeCents = quote?.feeCents ?? 0;

    /*
     * O CUPOM (D1): identidade do token, VALOR recalculado aqui.
     *
     * Tres coisas acontecem nesta chamada, e nenhuma delas podia acontecer na
     * cotacao:
     *
     *   1. o desconto sai do subtotal DE VERDADE — o que acabou de ser somado
     *      item a item contra o cardapio. O subtotal que viajou no token veio
     *      da tela, e usa-lo como dinheiro deixaria o cliente inflar o proprio
     *      desconto percentual informando uma sacola que ele nao tem;
     *   2. o cupom e RELIDO do banco. Entre cotar e enviar cabem 30 minutos, e
     *      o dono pode ter desligado a promocao nesse intervalo;
     *   3. a cota POR TELEFONE e conferida, porque so agora existe telefone.
     *
     * Recusa (422) em vez de cobrar cheio em silencio: o cliente confirmou uma
     * tela com um total, e um pedido que nasce mais caro do que aquilo e uma
     * cobranca que ninguem combinou. E ANTES de qualquer escrita, como todo o
     * resto deste bloco.
     */
    const couponToken = quote ?? pickupQuote;
    if (couponToken?.couponId && !release.PUBLIC_COUPON) {
      throw couponUnavailable();
    }
    // O hash do IP nasce AQUI (e nao so na hora de gravar) porque o cupom de
    // primeiro pedido precisa dele: e a segunda amarra da identidade sem login
    // (S-05). Mesmo sal, mesma funcao — um valor so para as duas leituras.
    const sourceIpHash = this.hashIp(sourceIp, store.branchId);
    /*
     * O IP SO E "A MESMA PESSOA" QUANDO E O IP DE ALGUEM (02/10/2026).
     *
     * Em 01/10 a API via, no lugar do cliente, o endereco do proxy da Railway
     * (achado X11: um PC de casa e um iPhone de outra rede com o MESMO
     * `sourceIpHash`). Enquanto `TRUST_PROXY` nao reconhece esse proxy, todo
     * visitante divide um punhado de enderecos de infraestrutura — e o
     * boas-vindas que UM cliente levou recusava o primeiro pedido de quem
     * viesse depois, sem conta e sem nunca ter pedido.
     *
     * Endereco de loopback, rede privada, CGNAT ou link-local nunca e o
     * aparelho de um cliente na internet publica: e a nossa propria borda.
     * Ele nao identifica ninguem, entao nao entra na regra de "so no 1o
     * pedido" — o telefone continua conferido (regra M3), e com `TRUST_PROXY`
     * certo o IP volta a ser publico e a regra volta sozinha. O ticket
     * continua gravando o hash de sempre (teto do aceite automatico e
     * auditoria nao mudam). As faixas de EXEMPLO (classe `documentation`,
     * RFC 5737/3849) tambem ficam de fora: so aparecem num X-Forwarded-For
     * escrito a mao, e quem forja pode escolher qualquer IP publico de todo
     * jeito — nao ha o que proteger contando-as.
     *
     * A JANELA ATE A TROCA DO `TRUST_PROXY` (achado m11): enquanto a env nao
     * muda, `req.ip` e o no da borda e esta perna fica DESLIGADA para todo
     * visitante; numa loja que NAO exige conta, o boas-vindas pode ser colhido
     * trocando o telefone digitado (que nao e verificado). O risco aceito e a
     * ordem de deploy estao em `auditoria/loja-app-v5/correcoes-20261002/
     * r0-final.md` §Railway.
     */
    const firstOrderIpHash =
      clientIpKindOf(sourceIp) === 'public' ? sourceIpHash : null;
    const coupon = couponToken?.couponId
      ? await this.coupons.resolveForOrder(store, {
          items: dto.items,
          couponId: couponToken.couponId,
          fulfillment: wantsDelivery ? 'DELIVERY' : 'PICKUP',
          subtotalCents,
          deliveryFeeCents,
          customerPhone,
          // A conta do Bearer OPCIONAL do `POST /orders` (S-13): com ela o
          // cupom preso a conta (recompensa do clube) e aceito; visitante ou
          // token ruim chegam aqui como `null`, e o cupom preso a conta e
          // recusado — o fail-closed certo para uma recompensa que so o dono
          // da conta pode gastar.
          accountId: storeCustomerAccountId,
          sourceIpHash: firstOrderIpHash,
        })
      : null;
    const discountCents = coupon?.discountCents ?? 0;

    // Piso em zero por construcao, e a taxa somada ANTES do desconto: descontar
    // primeiro faria um cupom de 100% mandar a loja pagar o entregador.
    const totalCents = totalWithCoupon({
      subtotalCents,
      deliveryFeeCents,
      discountCents,
    });

    // Depois do total, porque o troco depende dele — e o cliente paga a comida
    // MAIS a entrega. Calcular o troco sobre o subtotal mandaria o entregador
    // com a taxa a menos no bolso. E ANTES de qualquer escrita: um pedido com
    // pagamento impossível não deve deixar rastro.
    /*
     * PRE-PAGAMENTO PIX: politica da filial, e nao mais uma constante literal.
     *
     * `onlinePixEnabled: false` estava cravado no call site, entao a decisao
     * mais consequente do fluxo — se o pedido pode nascer pago — nao tinha dono
     * e nao tinha tela. Agora e `publicOrderOnlinePixMode`, com tres estados
     * que sao operacionalmente diferentes (ver o enum no schema).
     *
     * `DISABLED` e o default e mantem exatamente o comportamento anterior.
     */
    const onlinePixReleaseEnabled = release.PUBLIC_PIX_ONLINE;
    if (
      settings.publicOrderOnlinePixMode === PublicOrderOnlinePixMode.REQUIRED &&
      !onlinePixReleaseEnabled
    ) {
      throw new ConflictException({
        code: PUBLIC_PAYMENT_METHOD_UNAVAILABLE,
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        message:
          'Esta loja exige pagamento por Pix online, e o Pix não está disponível ' +
          'agora. Tente de novo em alguns minutos — nada foi cobrado.',
      });
    }
    // [freeze:create:payment-intent:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts — resolucao da intencao, cartao x forma, parcelas, pre-pagamento
    const payment = resolvePaymentIntent(dto, totalCents, {
      maxChangeCents: publicCashChangeLimit(
        settings,
        wantsDelivery ? 'DELIVERY' : 'PICKUP',
      ),
      onlinePixEnabled:
        onlinePixReleaseEnabled &&
        settings.publicOrderOnlinePixMode !== PublicOrderOnlinePixMode.DISABLED,
      // A capability global nasceu para proteger a convivencia N-1 (o enum
      // VOUCHER_ON_DELIVERY entrou depois da base e um Prisma antigo nao o
      // desserializaria). Essa janela fechou por convergencia; a global ficou
      // como a chave e o freio do dono. A politica da filial continua sendo a
      // segunda chave.
      voucherEnabled:
        release.PUBLIC_VOUCHER_ON_DELIVERY &&
        settings.publicOrderAcceptsVoucher,
      /*
       * CARTAO NO LINK: as DUAS chaves em serie, e nao uma.
       *
       * `release.PUBLIC_CARD_ONLINE` protege o AMBIENTE (contrato com o
       * provedor, KYC, 3DS, antifraude, escopo PCI — BLK-CARD-001) e hoje esta
       * fechada em producao por decisao humana pendente. A coluna da filial
       * protege a LOJA que ainda nao combinou cartao com ninguem. Nenhuma das
       * duas substitui a outra: com so a capability, ligar o cartao ligaria
       * para todas as filiais de uma vez; com so a coluna, uma instalacao sem
       * provedor aprovado passaria a cobrar cartao.
       */
      onlineCardEnabled:
        release.PUBLIC_CARD_ONLINE && settings.publicOrderAcceptsOnlineCard,
      /*
       * AS TRES DA PORTA, cada uma com a chave da filial.
       *
       * Sem capability global por cima, e a diferenca importa: dinheiro,
       * cartao e Pix na entrega ja existem no enum desde a primeira versao —
       * nao ha Prisma N-1 que nao saiba le-los, que e a unica coisa que a
       * capability do vale protege. O que existe e a decisao da loja, e ela
       * mora inteira na coluna.
       */
      cashOnDeliveryEnabled: settings.publicOrderAcceptsCashOnDelivery,
      cardOnDeliveryEnabled: settings.publicOrderAcceptsCardOnDelivery,
      pixOnDeliveryEnabled: settings.publicOrderAcceptsPixOnDelivery,
      regionalization: store,
    });

    /*
     * O CARTAO E A FORMA TEM DE CONCORDAR — nos dois sentidos, e no servidor.
     *
     * Sem blob e com `CARD_ONLINE`, o pedido nasceria sem pagamento nenhum: a
     * loja separa a comida, o entregador sai e o dinheiro nao existe em lugar
     * nenhum. Com blob e QUALQUER outra forma, seria uma cobranca de cartao em
     * cima de quem escolheu pagar em dinheiro na porta.
     *
     * A tela ja faz as duas checagens, e isso nao basta: a tela pode estar
     * velha, e este endpoint e anonimo — o `disabled` de um botao nunca pode
     * ser a unica guarda de dinheiro.
     */
    const querCartao =
      payment.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE;
    if (querCartao && !dto.card) {
      throw new BadRequestException(
        'Informe os dados do cartão para pagar pelo link',
      );
    }
    if (!querCartao && dto.card) {
      throw new BadRequestException(
        'Este pedido não foi enviado como pagamento com cartão',
      );
    }
    if (querCartao && dto.card) {
      this.assertParcelamentoPermitido(dto.card.installments, totalCents, {
        maxInstallments: settings.publicOrderCardMaxInstallments,
        minInstallmentCents: settings.publicOrderCardMinInstallmentCents,
      });
    }

    /*
     * QUANDO A REGRA EXIGE PAGAR ANTES.
     *
     * Exigir de todo mundo troca fraude por faturamento, e a perda e
     * silenciosa: o pedido que nao aconteceu nao aparece em relatorio nenhum.
     * Por isso a exigencia e SELETIVA — vale acima de um valor declarado pela
     * filial, que e onde o prejuizo de um trote deixa de ser suportavel.
     */
    const exigePrePagamento =
      onlinePixReleaseEnabled &&
      settings.publicOrderOnlinePixMode === PublicOrderOnlinePixMode.REQUIRED &&
      totalCents > settings.publicOrderPrepayAboveCents;
    /*
     * A EXIGENCIA E SOBRE O DINHEIRO ENTRAR ANTES — NAO sobre ser Pix.
     *
     * Ate o cartao existir, "pagou antes" e "pagou por Pix" eram a mesma coisa
     * e a condicao podia ser escrita com um valor so. Agora sao duas, e manter
     * a comparacao unica recusaria justamente o pedido CARO pago no cartao: a
     * tela oferece as duas formas acima do piso (e ela esta certa em oferecer),
     * o cliente escolhe cartao, paga, e o servidor devolve 400 mandando pagar
     * por Pix. Perder essa venda seria pior do que nao ter a regra.
     *
     * `CARD_ONLINE` so chega aqui se a filial e a capability ligaram o cartao —
     * `resolvePaymentIntent` ja recusou o resto antes.
     */
    const pagaAntes =
      payment.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE ||
      payment.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE;
    if (exigePrePagamento && !pagaAntes) {
      throw new BadRequestException(
        'Pedidos deste valor precisam ser pagos na hora do pedido.',
      );
    }
    // [freeze:create:payment-intent:end]

    /*
     * O PEDIDO QUE PAGA ANTES NAO CHEGA A LOJA ANTES DE PAGAR.
     *
     * O QUE ESTAVA ERRADO ATE AQUI. O pre-pagamento protegia o CAIXA e nao a
     * COZINHA. O QR nascia, e o ticket ia para a caixa de entrada no MESMO
     * instante: o dono via "pedido novo pelo link" com um botao de aceitar, e
     * o cliente via "em preparo" com um QR que ele ainda nao tinha lido. Com
     * `publicOrderAutoAccept` ligado era pior — comanda, conta e baixa de
     * estoque nasciam antes de qualquer centavo entrar. Um trote com Pix online
     * custava exatamente o mesmo que um trote sem: comida feita.
     *
     * Retido, o ticket EXISTE (ele precisa existir: cobranca sem pedido e
     * dinheiro sem dono) e simplesmente nao esta na mesa de ninguem. Quem o
     * entrega a loja e a LIQUIDACAO — o unico evento que prova pagamento. Ver
     * `PublicOrderInboxService.liberarAposPagamento`.
     *
     * SO PARA QUEM PAGA AGORA. Reter um pedido que vai ser pago na porta seria
     * segurar para sempre um pagamento que, por definicao, so acontece na
     * entrega — `pagaAntes` ja e exatamente essa distincao, e reusa-lo aqui
     * impede que as duas regras discordem.
     */
    /*
     * A RETENCAO DO PAGAMENTO ONLINE DEIXOU DE SER CONFIGURAVEL — 01/09/2026.
     *
     * Esta linha era `settings.publicOrderPaymentFirst && pagaAntes`, e o `&&`
     * era o defeito. Seguranca financeira dependia de uma caixinha na tela de
     * configuracao da filial: com ela desmarcada, um pedido de Pix ou cartao
     * online chegava a cozinha, virava comanda e baixava estoque ANTES de
     * qualquer centavo entrar. Um trote com Pix online custava exatamente o
     * mesmo que um trote sem — comida feita.
     *
     * A migracao de 27/08/2026 mudou o default para `true` e corrigiu as
     * filiais existentes, o que reduziu o risco mas nao o eliminou: a rota de
     * escrita continuava aceitando `false`, entao bastava alguem desmarcar a
     * opcao — ou um seed, ou uma restauracao de backup antigo — para o buraco
     * voltar sem que ninguem percebesse.
     *
     * `pagaAntes` ja e exatamente a distincao que importa: PIX_ONLINE e
     * CARD_ONLINE, os dois metodos em que o dinheiro sai da mao do cliente
     * ANTES de ele receber o pedido. Para eles a retencao passa a ser
     * invariante do produto, e nao preferencia da filial. Quem entrega o
     * pedido a loja continua sendo a LIQUIDACAO, o unico evento que prova
     * pagamento — ver `PublicOrderInboxService.liberarAposPagamento`.
     *
     * O QUE NAO MUDOU: pagamento na porta (dinheiro, cartao na entrega, vale)
     * continua chegando a loja na hora, porque reter um pedido que so vai ser
     * pago na entrega deixaria o cliente esperando por um pagamento que, por
     * desenho, ainda nao pode acontecer.
     *
     * A COLUNA CONTINUA EXISTINDO e continua gravavel: ela e lida pela tela de
     * configuracao e pelo inventario, e apagar uma coluna de configuracao viva
     * por causa desta regra custaria mais do que resolve. O que ela nao faz
     * mais e ENFRAQUECER a invariante — ver o comentario em
     * `StorefrontAdminService`, onde a escrita ficou registrada como sem efeito
     * sobre a retencao.
     */
    // [freeze:create:payment-retention:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts — o pedido que paga antes fica retido ate pagar + validacao do troco
    const retidoAtePagar = pagaAntes;

    if (payment.cashChangeCents !== null && payment.cashChangeCents > 0) {
      await this.assertWithinChangeCap(
        store,
        payment.cashChangeCents,
        settings.publicOrderChangeHourlyCapCents,
      );
    }
    // [freeze:create:payment-retention:end]

    // O id nasce aqui para que o token possa ser DERIVADO dele antes do insert:
    // e o que permite ao operador remontar o link do cliente depois, sem que o
    // banco guarde o token cru. Ver `derivedTrackingToken`.
    const ticketId = randomUUID();
    const { token, hash } = derivedTrackingToken(
      ticketId,
      this.tokenKeyring().current,
    );
    /*
     * O PRAZO DO TICKET AGENDADO E RELATIVO A JANELA (D2, e K2 pelo mesmo
     * motivo): quem conta o prazo a partir do ENVIO expira o pedido de sabado
     * enviado na quinta antes de a loja abrir. `Math.max` mantem o piso de 6 h
     * para o agendamento curto — encurtar o prazo de revisao por causa de um
     * agendamento para daqui a uma hora seria trocar um defeito por outro.
     */
    const expiresAt = scheduledFor
      ? new Date(
          Math.max(
            scheduledFor.getTime() +
              SCHEDULED_TTL_AFTER_WINDOW_HOURS * 3_600_000,
            agora.getTime() + TICKET_TTL_HOURS * 3_600_000,
          ),
        )
      : new Date(agora.getTime() + TICKET_TTL_HOURS * 3_600_000);

    const requestFingerprint = PublicOrderService.requestFingerprint(dto);

    try {
      const ticket = await this.admitirEEscrever(store, settings, totalCents, {
        tenantId: store.tenantId,
        branchId: store.branchId,
        // O id vem daqui, e nao do `@default(uuid())` do banco, porque o token
        // de acompanhamento e DERIVADO dele — e a derivacao precisa acontecer
        // antes do insert. Ver `derivedTrackingToken`.
        id: ticketId,
        clientRequestId: dto.clientRequestId,
        trackingTokenHash: hash,
        requestFingerprint,
        // `DINE_IN` e o valor que o enum ja tinha: o pedido de mesa do link e
        // um pedido de salao com origem `PUBLIC_LINK`, e o aceite o pendura na
        // sessao ABERTA da mesa (ver `PublicOrderInboxService.aceitarNaMesa`).
        channel: wantsTable
          ? OrderChannel.DINE_IN
          : wantsDelivery
            ? OrderChannel.DELIVERY
            : OrderChannel.TAKEAWAY,
        // A mesa e o HASH do token lido — os dois juntos ou nenhum, como o
        // CHECK da tabela exige. O token em claro nao e gravado em lugar nenhum.
        tableId: mesa?.tableId ?? null,
        tableQrTokenHash: mesa?.tokenHash ?? null,
        // Destino do atendimento, fora das colunas de pagamento congeladas.
        tableSessionId: mesa?.sessionId ?? null,
        customerName,
        customerPhone,
        customerNote: sanitizeText(dto.note, ORDER_NOTE_MAX) || null,
        fiscalRecipientTaxId,
        // [freeze:create:payment-columns:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts — as colunas de pagamento do ticket
        paymentIntent: payment.paymentIntent,
        cashTenderedCents: payment.cashTenderedCents,
        cashChangeCents: payment.cashChangeCents,
        paymentIntentNote:
          sanitizeText(dto.paymentIntentNote, ITEM_NOTE_MAX) || null,
        // [freeze:create:payment-columns:end]
        ...addressColumns(quote, release.PUBLIC_ADDRESS_MAP),
        itemsSnapshot: lines,
        subtotalCents,
        // CONGELADOS AQUI, os dois. O aceite reconfere a VALIDADE do cupom e
        // debita a cota; ele nao reinventa o valor. Recalcular no aceite faria
        // o operador confirmar um total diferente do que o cliente fechou —
        // exatamente o defeito que `cashChangeCents` ja evita no troco.
        discountCents,
        couponId: coupon?.couponId ?? null,
        totalCents,
        menuEtag: menu.etag,
        expiresAt,
        /*
         * O INSTANTE EM QUE A LOJA RECEBEU — nulo enquanto ela nao recebeu.
         *
         * `agora` e nao `new Date()`: o mesmo relogio que decidiu `expiresAt`
         * duas linhas acima. Dois instantes diferentes para o mesmo pedido e
         * como um ticket nasce ja com um milissegundo de historia inventada.
         */
        releasedToStoreAt: retidoAtePagar ? null : agora,
        // `null` = para agora. A coluna e o unico lugar que separa a fila de
        // agora da aba de agendados; derivar isso do `expiresAt` faria os dois
        // conceitos brigarem na primeira mudanca de TTL.
        scheduledFor,
        sourceIpHash,
        // O vinculo com a conta do cliente (Loja App v5): so quando o pedido
        // veio sob um Bearer valido; `null` para o visitante. Ver `create()`.
        storeCustomerAccountId,
        /*
         * O ACEITE DO AVISO DE PRIVACIDADE (LGPD-05, 02/09/2026).
         *
         * A VERSAO vem do corpo porque so o cliente sabe qual texto estava na
         * tela dele; o INSTANTE e `agora`, o mesmo relogio que decidiu
         * `expiresAt` e `releasedToStoreAt`. Um carimbo de aceite escolhido
         * pelo proprio interessado nao prova nada, e dois instantes diferentes
         * para o mesmo pedido sao um ticket com historia inventada.
         *
         * SEM AVISO, SEM CARIMBO. Pedido de um bundle anterior a esta frente
         * (ou de um cliente de API) grava nulo nas duas colunas — e nulo aqui
         * le-se "nao aceitou aviso nenhum", que e a verdade. Carimbar a data
         * de qualquer jeito seria fabricar consentimento.
         */
        privacyNoticeVersion: dto.privacyNoticeVersion ?? null,
        privacyConsentAt: dto.privacyNoticeVersion ? agora : null,
        privacyNoticePresentedVersion:
          dto.privacyNoticePresentedVersion ?? null,
        privacyNoticePresentedAt: dto.privacyNoticePresentedVersion
          ? agora
          : null,
      });

      await this.audit.create({
        tenantId: store.tenantId,
        branchId: store.branchId,
        userId: null,
        action: 'public_order.created',
        entity: 'PublicOrderTicket',
        entityId: ticket.id,
        metadata: {
          fulfillment: dto.fulfillment,
          totalCents: ticket.totalCents,
        },
      });
      await this.events.append({
        tenantId: store.tenantId,
        branchId: store.branchId,
        aggregateType: 'PublicOrderTicket',
        aggregateId: ticket.id,
        eventType: 'public_order.created',
        payload: {
          ticketId: ticket.id,
          fulfillment: dto.fulfillment,
          totalCents: ticket.totalCents,
          scheduledFor: scheduledFor?.toISOString() ?? null,
        },
        metadata: { source: 'PublicOrderService.create' },
      });

      // O aviso só pode escapar depois do COMMIT. Em rollback ele seria uma
      // mensagem fantasma; em replay, um segundo aviso do mesmo pedido.
      const notifyCreated = () => {
        this.signals.ticketCreated();
        this.realtime.emitToBranch(
          store.tenantId,
          store.branchId,
          'public_order.received',
          { ticketId: ticket.id, totalCents: ticket.totalCents },
        );
      };

      /*
       * ACEITE AUTOMÁTICO, quando a loja pediu por ele.
       *
       * Roda DEPOIS do aviso em tempo real, e não antes: se o aceite demorar ou
       * falhar, a caixa de entrada já acendeu e o operador vê o pedido de
       * qualquer jeito. A ordem inversa deixaria o pedido invisível durante a
       * tentativa.
       *
       * A resposta ao cliente NÃO espera por isto e não muda por causa disto:
       * `status` continua sendo o do ticket recém-criado. Prometer "aceito" na
       * resposta e o aceite falhar depois seria mentir para quem está com o
       * celular na mão; o acompanhamento pelo link mostra o estado real logo em
       * seguida.
       */
      /*
       * O AGENDADO NAO PASSA PELO AUTOMATICO. Aceitar agora um pedido para
       * sabado abriria comanda e baixaria estoque hoje — a violacao literal do
       * "nunca iniciar o preparo antes da hora" que a integracao de canais ja
       * escreve por extenso. Ele entra pela aba de agendados e e promovido
       * perto da hora.
       */
      const scheduleAfterCommit = (operation: () => void | Promise<void>) => {
        if (typeof this.prisma.deferAfterCommit === 'function') {
          this.prisma.deferAfterCommit(operation);
        } else {
          // Compatibilidade para adapters de teste/legados. O PrismaService de
          // produção sempre agenda pelo contexto transacional acima.
          void Promise.resolve()
            .then(operation)
            .catch(() => undefined);
        }
      };
      /*
       * O AVISO SO SAI SE A LOJA RECEBEU O PEDIDO.
       *
       * Este e o "PEDIDO NOVO PELO LINK" que acendia na tela do dono enquanto o
       * cliente ainda estava com o QR aberto. O ticket retido nao acende nada:
       * um aviso de pedido que nao esta na fila ensina o operador a procurar na
       * caixa de entrada uma linha que ele nao vai encontrar — e, das duas
       * vezes que ele nao encontrar, na terceira ele para de olhar o aviso.
       *
       * O aviso do pedido retido sai na LIBERACAO, junto com a linha na fila.
       */
      if (!retidoAtePagar) scheduleAfterCommit(notifyCreated);
      /*
       * O CARTAO NAO PASSA PELO AUTOMATICO AQUI — ele passa DEPOIS DE PAGAR.
       *
       * Neste ponto a cobranca acabou de ser reservada e ninguem falou com o
       * provedor ainda: aceitar agora materializaria comida contra um cartao
       * que pode ser recusado dois segundos depois. E a trava do aceite (que
       * exige cobranca PAGA) tambem nao resolveria sozinha — ela recusaria o
       * automatico para sempre, e a loja que ligou o autoaceite passaria a ter
       * fila humana so nos pedidos de cartao, sem entender por que.
       *
       * Quem chama o automatico do cartao e a fase 2, depois do `paid`. Ver
       * `PublicStoreController.create`.
       */
      /*
       * `!retidoAtePagar`: o aceite automatico e a forma mais rapida de o
       * sistema produzir comida, e por isso e onde a retencao mais importa.
       * Sem esta condicao, uma loja com autoaceite ligado transformaria o
       * ticket retido em comanda no mesmo segundo — a retencao valeria so para
       * quem aceita a mao, que sao exatamente as lojas que ja tinham um humano
       * olhando. O automatico do pedido retido roda na LIBERACAO.
       */
      if (!scheduledFor && !querCartao && !retidoAtePagar) {
        const autoAccept = () =>
          this.inbox
            .aceitarAutomaticamente(store.tenantId, store.branchId, ticket.id)
            .then(() => undefined);
        /*
         * A MESA NAO PASSA PELO AUTOMATICO (D5/S-06 (2)), como o agendado: o
         * automatico e a forma mais rapida de o sistema produzir comida, e na
         * mesa o unico olho entre o QR fotografado e a cozinha e o operador.
         * `aceitarAutomaticamente` recusa `DINE_IN` de novo por conta propria
         * (a liberacao pos-pagamento passa por la sem passar por aqui); esta
         * linha so poupa a chamada.
         */
        if (!wantsTable) scheduleAfterCommit(autoAccept);
      }

      /*
       * FASE 1 DO CARTAO — a cobranca fecha COM o ticket, e nada sai pela rede.
       *
       * Ela precisa estar aqui dentro, na mesma unidade de trabalho: cobranca
       * sem ticket e dinheiro sem dono, e ticket de cartao sem cobranca e
       * comida sem dinheiro. O que NAO pode estar aqui e a conversa com o
       * provedor — ela e a fase 2, depois do commit, no controller. Ver
       * `PaymentChargesService.chargeReservedCard`, que recusa partir de dentro
       * de uma transacao aberta.
       *
       * Falha do provedor NAO cabe aqui, e por isso este trecho nao tem o
       * `try/catch` de `emitirPrePagamento`: aqui nao ha provedor. O que pode
       * falhar e a propria escrita, e uma escrita que falha tem de derrubar o
       * pedido junto — o cliente reenvia, e o kernel devolve o mesmo resultado.
       */
      // [freeze:create:payment-reserve:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts — fase 1 do cartao e do Pix (reserva na mesma transacao)
      const cardChargeId =
        querCartao && dto.card
          ? (
              await this.charges.reserveTicketCardCharge({
                tenantId: store.tenantId,
                branchId: store.branchId,
                ticketId: ticket.id,
                amountCents: ticket.totalCents,
                installments: dto.card.installments,
              })
            ).chargeId
          : null;

      /*
       * FASE 1 DO PIX — a cobranca fecha COM o ticket, e nada sai pela rede.
       *
       * Ate 01/09/2026 esta linha chamava `emitirPrePagamento`, que ia ate
       * `emissor.createPixCharge` e falava com o provedor AQUI DENTRO — dentro
       * da transacao que o kernel de idempotencia abriu, violando a regra que o
       * bloco do cartao, tres linhas acima, enuncia por extenso. O cartao
       * obedecia; o Pix nao. Ver `reservarPrePagamento` para o que aquilo
       * custava.
       *
       * Agora os dois trilhos tem a mesma forma: reservam aqui, cobram depois
       * do commit. E `emitirQrNoProvedor` ganhou a guarda
       * `hasAmbientTransaction()` que ja protegia os outros dois, entao esta
       * ordem nao pode ser desfeita por acidente num refactor.
       */
      const pixChargeId = await this.reservarPrePagamento(
        store,
        ticket,
        payment.paymentIntent,
      );
      // [freeze:create:payment-reserve:end]

      return withReceiptIdentity(
        {
          trackingToken: token,
          status: ticket.status,
          totalCents: ticket.totalCents,
          ...(scheduledFor ? { scheduledFor: scheduledFor.toISOString() } : {}),
        },
        ticket.id,
        false,
        cardChargeId,
        pixChargeId,
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Duplo-toque ou reenvio: devolve o pedido que já existe em vez de
        // criar um segundo.
        return this.resumeExistingTicket(
          store,
          dto,
          totalCents,
          requestFingerprint,
        );
      }
      throw error;
    }
  }

  /**
   * Compatibilidade do guard de unicidade que continua protegendo chamadas
   * diretas fora do controller. O kernel serializa o caminho HTTP; se ainda
   * houver uma colisao aqui, so a linha existente manda. Fingerprint completo
   * (nao apenas total) precisa bater e o HMAC derivado precisa corresponder ao
   * hash ja gravado. O retry nunca escreve/rotaciona credencial.
   *
   * Ticket legado sem fingerprint ou criado com outro segredo falha fechado.
   * Essa escolha preserva o link antigo — que continua resolvendo por seu hash
   * — em vez de invalida-lo silenciosamente para fabricar uma nova resposta.
   */
  private async resumeExistingTicket(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
    totalCents: number,
    requestFingerprint: string,
  ): Promise<PublicOrderAccepted> {
    const existing = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        clientRequestId: dto.clientRequestId,
      },
      select: {
        id: true,
        status: true,
        totalCents: true,
        trackingTokenHash: true,
        requestFingerprint: true,
      },
    });

    // A unique disparou e a linha não está lá: só acontece se algo a removeu
    // entre o INSERT e esta leitura. Não há caminho que remova, e inventar uma
    // resposta de sucesso aqui devolveria de novo um token morto.
    if (!existing) {
      throw new ConflictException(
        'Não foi possível confirmar este pedido. Tente novamente.',
      );
    }

    if (
      existing.totalCents !== totalCents ||
      existing.requestFingerprint !== requestFingerprint
    ) {
      throw new ConflictException(
        'Este pedido já foi enviado com outro conteúdo',
      );
    }

    // Derivado do id da linha QUE EXISTE. O hash armazenado precisa ser o mesmo:
    // jamais atualizamos a credencial durante retry. Isso mantem todos os
    // callers concorrentes no mesmo bearer e faz uma rotacao de segredo falhar
    // fechado, sem invalidar silenciosamente o link antigo que ainda resolve
    // pelo hash persistido.
    const derived = derivedTrackingTokenForHash(
      existing.id,
      existing.trackingTokenHash,
      this.tokenKeyring().verification,
    );

    if (!derived) {
      throw new ConflictException(
        'Este pedido existe, mas o link original não pode ser reemitido.',
      );
    }
    const { token } = derived;

    return withReceiptIdentity(
      {
        trackingToken: token,
        status: existing.status,
        totalCents: existing.totalCents,
      },
      existing.id,
    );
  }

  /**
   * A TRAVA DE ESTOQUE, ANTES DO DINHEIRO (04/11/2026).
   *
   * Com `blockSaleWithoutStock` ligado o aceite recusa (`direct-order.service`,
   * `OrdersService.assertRecipeStockAvailable`), e com ela ou com
   * `allowNegativeStock=false` o piso de `consumeIfAvailable` recusa
   * (`enforcesStockFloor`). Sem esta conferência o ticket nascia, o Pix ou o
   * cartão eram cobrados, e o pedido nunca entrava: expirava em estorno.
   *
   * Soma por insumo, como o piso, e não linha a linha como a leitura rápida do
   * aceite: duas linhas de 1 com saldo 1 cabem uma a uma e não cabem juntas, e a
   * baixa recusaria o par lá adiante. As funções são as do plano de baixa.
   *
   * Tabela por tabela, sem `include`, pela regra do módulo (ver o cabeçalho de
   * `public-menu.service.ts`). Esta leitura não reserva saldo: entre o ticket e o
   * aceite o insumo pode acabar, e aí quem recusa continua sendo o aceite. O
   * cardápio segue mostrando disponível o que falta por estoque: essa conta por
   * requisição ficou fora desta rodada.
   */
  private async assertStockCoversLines(
    store: Pick<ResolvedStore, 'tenantId' | 'branchId'>,
    lines: readonly Pick<SnapshotLine, 'productId' | 'quantity' | 'name'>[],
  ) {
    const recipes = await this.prisma.recipe.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        productId: { in: [...new Set(lines.map((line) => line.productId))] },
      },
      select: { id: true, productId: true },
    });
    if (recipes.length === 0) return;

    const recipeItems = await this.prisma.recipeItem.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        recipeId: { in: recipes.map((recipe) => recipe.id) },
      },
      select: { recipeId: true, ingredientId: true, quantity: true },
    });
    if (recipeItems.length === 0) return;

    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: { in: [...new Set(recipeItems.map((item) => item.ingredientId))] },
      },
      select: { id: true, name: true, currentStock: true },
    });
    const ingredientById = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );
    const recipeIdByProduct = new Map(
      recipes.map((recipe) => [recipe.productId, recipe.id]),
    );
    const requirements = aggregateByIngredient(
      lines.flatMap((line) =>
        recipeItems
          .filter(
            (item) => item.recipeId === recipeIdByProduct.get(line.productId),
          )
          .map((item) => ({
            ingredientId: item.ingredientId,
            ingredientName:
              ingredientById.get(item.ingredientId)?.name ?? item.ingredientId,
            consumed: item.quantity.mul(line.quantity),
          })),
      ),
    );
    const shortages = stockShortages(
      requirements,
      new Map(
        ingredients.map((ingredient) => [
          ingredient.id,
          ingredient.currentStock,
        ]),
      ),
      true,
    );
    if (shortages.length === 0) return;
    /*
     * O MESMO CODIGO DO ITEM ESGOTADO, com o nome do PRATO. A vitrine ainda mostra
     * o prato disponivel (o cardapio nao olha estoque), entao "um item acabou" nao
     * diz o que tirar da sacola. O nome do insumo continua com a loja.
     */
    const shortIngredients = new Set(
      shortages.map((shortage) => shortage.ingredientId),
    );
    const shortProducts = lines
      .filter((line) =>
        recipeItems.some(
          (item) =>
            item.recipeId === recipeIdByProduct.get(line.productId) &&
            shortIngredients.has(item.ingredientId),
        ),
      )
      .map((line) => line.name);
    throw orderItemUnavailable([...new Set(shortProducts)]);
  }

  /**
   * Exige e verifica a cotação de entrega.
   *
   * Três recusas distintas, com mensagens que dizem O QUE FAZER:
   *
   *   - sem token: o cliente pulou a etapa do endereço (ou uma tela antiga
   *     ainda não a conhece);
   *   - token inválido/expirado/de outra loja: `verifyQuoteToken` devolve
   *     `null` para os três, de propósito — distinguir só ajudaria quem tenta
   *     forjar;
   *   - fora da área: a cotação é legítima e diz que a loja não vai até lá.
   *     Aceitar seria prometer uma entrega que ninguém faz.
   *
   * As três saem como 422, e não como 400, porque a tela precisa mandar o
   * cliente para lugares DIFERENTES. O 400 deste endpoint já significa "a
   * sacola está errada" (item esgotado, abaixo do mínimo, acima do teto) e a
   * tela responde a ele pedindo para revisar a sacola. Uma cotação vencida é um
   * problema de ENDEREÇO: o cliente ficaria relendo uma sacola correta enquanto
   * o botão continua recusando. O corpo está sintaticamente válido — o que não
   * se sustenta é o token, que é exatamente o que 422 nomeia.
   */
  private requireQuote(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
  ): QuoteTokenPayload {
    if (!dto.quoteToken) {
      throw new UnprocessableEntityException(
        'Confirme o endereço de entrega antes de finalizar o pedido',
      );
    }

    const quote = this.quotes.verifyQuoteToken(dto.quoteToken, store);
    if (!quote) {
      throw new UnprocessableEntityException(
        'A cotação de entrega expirou. Confira o endereço novamente.',
      );
    }

    if (!quote.withinRange) {
      throw new UnprocessableEntityException(
        'Este endereço está fora da área de entrega desta loja',
      );
    }

    return quote;
  }

  /**
   * O token da RETIRADA: opcional de verdade, mas nunca ignorado em silencio.
   *
   * Duas metades, e a segunda e a que importa:
   *
   *   - SEM token, o pedido de retirada segue como sempre seguiu. Nenhuma tela
   *     antiga quebra e nenhum cliente e obrigado a cotar nada para buscar
   *     comida no balcao;
   *   - COM token invalido, vencido ou de outra loja, o pedido e RECUSADO. A
   *     tentacao aqui e cair para "sem cupom" e deixar o pedido passar mais
   *     caro; o resultado seria o cliente confirmar R$ 45 na tela e receber uma
   *     comanda de R$ 50 sem nenhum aviso. Um pedido a menos e barato; uma
   *     cobranca que ninguem combinou custa a confianca na loja.
   *
   * 422 pelo mesmo motivo de `requireQuote`: o corpo esta correto e a sacola
   * esta certa — o que envelheceu foi o token, e a tela precisa mandar o
   * cliente para o campo do cupom, nao para a lista de itens.
   */
  private optionalCouponQuote(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
  ): QuoteTokenPayload | null {
    if (!dto.quoteToken) return null;

    const quote = this.quotes.verifyQuoteToken(dto.quoteToken, store);
    if (!quote) {
      throw new UnprocessableEntityException(
        'Este cupom expirou. Confira o cupom e tente de novo.',
      );
    }
    return quote;
  }

  /**
   * Teto AGREGADO por filial na última hora.
   *
   * O limite por IP do controller não segura sozinho: CGNAT compartilha
   * endereço entre milhares de assinantes (e pune vizinho inocente), enquanto
   * um /64 IPv6 dá 18 quintilhões de endereços para quem quiser trocar. Este
   * teto olha a LOJA, não quem pede, e é a única defesa que continua valendo
   * quando o atacante troca de IP a cada requisição.
   *
   * Conta tickets, não pedidos aceitos: o custo que interessa conter é o de
   * encher a caixa de entrada do gerente, que acontece antes de qualquer
   * aceite.
   */
  /**
   * ADMISSAO ATOMICA — os tetos passam a ser decididos e escritos juntos.
   *
   * O DEFEITO QUE ISTO FECHA. O teto horario rodava numa linha e o `create`
   * sessenta linhas depois, fora de transacao e sem trava nenhuma. Uma salva de
   * ~30 IPs simultaneos lia todas o mesmo contador — todas viam "119 de 120" —
   * e todas passavam. O teto nao era um teto: era uma sugestao que so
   * funcionava contra script sequencial.
   *
   * POR QUE TRAVA NO POSTGRES E NAO CONTADOR NO REDIS. O plano sugeria reusar o
   * script Lua da cota de cotacao. Isso resolveria a atomicidade e QUEBRARIA a
   * correcao irma: um contador incrementado na admissao nao sabe "descontar" o
   * ticket que o operador recusou depois, entao o trote barrado voltaria a
   * ocupar a cota ate a virada da hora — exatamente o defeito que o filtro de
   * status acabou de fechar. Manteria-se com um `release()` na recusa e na
   * expiracao, e ai o teto passaria a depender de DOIS sistemas concordarem:
   * uma falha de rede no release deixa a loja fechada em silencio.
   *
   * A trava consultiva mantem UMA fonte de verdade — as proprias linhas, com o
   * filtro de status — e serializa so a admissao daquela filial. A 120 tickets
   * por hora o custo e irrelevante; a 120 por SEGUNDO, o que a loja precisa nao
   * e um teto melhor.
   *
   * O ESCOPO DA TRAVA E (tenant, filial). Travar global faria uma loja sob
   * ataque enfileirar os pedidos de todas as outras.
   */
  /**
   * Quanto falta para a janela de uma hora liberar espaco.
   *
   * A janela e DESLIZANTE (`createdAt >= agora - 1h`), entao o que libera vaga
   * e o ticket mais antigo ainda dentro dela envelhecer. Sem nenhum ticket na
   * janela — que so acontece quando o teto e de valor e a soma estourou com
   * poucos pedidos — cai numa hora cheia, que e o pior caso honesto.
   */
  private async segundosAteAJanelaAbrir(
    store: ResolvedStore,
    desde: Date,
  ): Promise<number> {
    const maisAntigo = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        createdAt: { gte: desde },
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const liberaEm = maisAntigo
      ? maisAntigo.createdAt.getTime() + 3_600_000
      : Date.now() + 3_600_000;
    return Math.max(1, Math.ceil((liberaEm - Date.now()) / 1000));
  }

  private async admitirEEscrever(
    store: ResolvedStore,
    settings: {
      publicOrderHourlyCap: number;
      publicOrderHourlyValueCapCents: number;
      /*
       * A CAPACIDADE DO SLOT AGENDADO (Loja App v5, S-16). Opcionais para os
       * specs que constroem a linha de settings a mao continuarem validos:
       * ausentes, a capacidade e "sem teto" e o slot e o default do schema.
       */
      publicScheduleSlotMinutes?: number | null;
      publicScheduleSlotCapacity?: number | null;
    },
    totalCents: number,
    data: Prisma.PublicOrderTicketUncheckedCreateInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      if (data.tableId && data.tableSessionId && data.tableQrTokenHash) {
        await lockBoundTableAdmission(tx, store, {
          tableId: data.tableId,
          sessionId: data.tableSessionId,
          tokenHash: data.tableQrTokenHash,
        });
      }
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`public-order-admission:${store.tenantId}:${store.branchId}`}, 0)) IS NULL AS "locked"`;

      // A autoridade e relida dentro da mesma transacao que grava o ticket.
      // O GET /status e este fence usam exatamente o mesmo leitor e a mesma
      // maquina de estados; erro de leitura/fuso/config nunca vira "aberto".
      const commitNow = new Date();
      const commitInput = await readStoreOpenInput(
        tx as unknown as PrismaService,
        store,
        commitNow,
      );
      const commitState = decideStoreOpen(commitInput);
      /*
       * O FENCE TAMBEM PRECISOU DA INVERSAO DE 29/08/2026 — e foi o teste novo
       * de "agendado para janela futura aberta" que o encontrou.
       *
       * Havia DUAS recusas de loja fechada neste fluxo, nao uma: a de `create`
       * e esta. Inverter so a de cima deixava o pedido agendado atravessar a
       * porta da frente e morrer aqui dentro, com a MESMA frase de loja fechada
       * — o defeito inteiro de pe, so que sessenta linhas depois e dentro de uma
       * transacao. Quem duplica uma regra assina duplicar a correcao dela.
       *
       * A JANELA E RE-MEDIDA CONTRA O HORARIO RECEM-LIDO, e nao herdada da
       * checagem de cima: e exatamente para isso que este fence existe. Se o
       * dono apagou a faixa de sabado entre a validacao e o commit, o
       * agendamento para sabado deixa de valer AGORA, em vez de nascer contra
       * uma agenda que ja nao existe.
       *
       * `windows.length > 0` pelo mesmo motivo de la: sem faixa cadastrada o
       * agendamento nao prova janela nenhuma, e a filial volta a ser decidida
       * pelo turno.
       */
      const agendadoNoCommit = normalizarAgendamento(data.scheduledFor);
      const janelaAindaAceita =
        agendadoNoCommit !== null &&
        !store.brandClosed &&
        commitInput.windows.length > 0 &&
        scheduleAcceptsAt(commitInput, agendadoNoCommit);
      if (!commitState.open && !janelaAindaAceita) {
        throw agendadoNoCommit
          ? scheduleRefused(HORARIO_FORA_DA_AGENDA, true)
          : storeClosed(
              storeClosedMessage(commitState, commitInput.timezone, commitNow),
            );
      }

      /*
       * O ESCOPO E REPETIDO EM CADA QUERY, e nao extraido para uma variavel.
       *
       * A primeira versao deste metodo montava um `where` compartilhado — mais
       * curto de ler e, por isso mesmo, invisivel para as duas catracas que
       * varrem este modulo (`check-tenant-query-scoping` e
       * `check-public-store-isolation`). Elas conferem ESTATICAMENTE que
       * `tenantId` e `branchId` estao dentro do container que decide a linha,
       * e um objeto montado dez linhas acima passa por elas sem ser lido.
       *
       * A repeticao e o preco de manter a rede: numa superficie anonima, uma
       * query que esqueceu o escopo devolve dado de OUTRA loja e nao quebra
       * nada — ninguem descobre pelo sintoma. Duplicar quatro linhas e barato
       * perto disso.
       *
       * A JANELA E CONGELADA ANTES das duas leituras: calcular `Date.now()`
       * duas vezes deixaria o teto de quantidade e o de valor medindo janelas
       * levemente diferentes, e a divergencia so apareceria sob carga.
       */
      const desde = new Date(Date.now() - 3_600_000);
      // Ticket recusado ou expirado nao ocupa fila de ninguem — o MESMO filtro
      // do teto de troco, e pelo mesmo motivo: sem ele a defesa vira negacao
      // de venda.
      const ocupandoFila = [
        PublicOrderTicketStatus.PENDING_REVIEW,
        PublicOrderTicketStatus.ACCEPTED,
      ];

      if (settings.publicOrderHourlyCap > 0) {
        const naHora = await tx.publicOrderTicket.count({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            createdAt: { gte: desde },
            status: { in: ocupandoFila },
          },
        });
        if (naHora >= settings.publicOrderHourlyCap) {
          this.signals.orderRefusedByCap(store, 'hourly_cap');
          // 503 e nao 429: o problema nao e a taxa DESTE cliente — ele pode
          // estar pedindo pela primeira vez. A loja e que esta sem capacidade.
          throw new PublicOrderCapacityExceededException(
            await this.segundosAteAJanelaAbrir(store, desde),
          );
        }
      }

      /*
       * TETO DE VALOR POR HORA — o teto que fala a lingua do dono.
       *
       * O teto por pedido e o de quantidade conviviam sem um teto de DINHEIRO:
       * 120 x R$ 500 = R$ 60.000 de comida em uma hora respeitando todos os
       * limites individuais. Ninguem raciocina em "tickets por hora"; raciocina
       * em quanto pode perder numa hora ruim.
       */
      if (settings.publicOrderHourlyValueCapCents > 0) {
        const soma = await tx.publicOrderTicket.aggregate({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            createdAt: { gte: desde },
            status: { in: ocupandoFila },
          },
          _sum: { totalCents: true },
        });
        const jaComprometido = soma._sum.totalCents ?? 0;
        if (
          jaComprometido + totalCents >
          settings.publicOrderHourlyValueCapCents
        ) {
          this.signals.orderRefusedByCap(store, 'value_cap');
          throw new PublicOrderCapacityExceededException(
            await this.segundosAteAJanelaAbrir(store, desde),
          );
        }
      }

      /*
       * O PEDIDO AGENDADO OCUPA UMA VAGA (Loja App v5, S-16) — e a vaga e
       * conferida AQUI, dentro da mesma transacao e do mesmo lock consultivo
       * dos tetos por hora, pelo motivo que o cabecalho deste metodo ja pagou:
       * duas admissoes simultaneas lendo a mesma contagem passariam as duas.
       *
       * Duas travas, cada uma contra um ataque diferente:
       *
       *  1. CAPACIDADE DO SLOT (`publicScheduleSlotCapacity`, 0 = sem teto):
       *     quantos pedidos a cozinha aceita produzir para a MESMA janela de
       *     `publicScheduleSlotMinutes`. Conta ACEITO sempre e PENDING_REVIEW
       *     so nos primeiros 15 min — depois disso ele e um pedido que a loja
       *     nao olhou e nao pode segurar a vaga de quem vai pedir de verdade.
       *     409 porque e conflito de ESTADO da agenda, nao dado invalido; a
       *     tela manda escolher outro horario.
       *
       *  2. TETO POR IP (`MAX_OPEN_SCHEDULED_PER_IP`): agendamento e a unica
       *     forma de um anonimo ocupar a agenda de DIAS a frente sem que
       *     ninguem note hoje. O teto por hora nao enxerga isso — os pedidos
       *     cabem na hora, e o dano e no sabado.
       */
      if (agendadoNoCommit) {
        const slotMinutes = settings.publicScheduleSlotMinutes ?? 30;
        const slotMs = Math.max(1, slotMinutes) * 60_000;
        const slotStart = new Date(
          Math.floor(agendadoNoCommit.getTime() / slotMs) * slotMs,
        );
        const slotEnd = new Date(slotStart.getTime() + slotMs);
        const capacity = settings.publicScheduleSlotCapacity ?? 0;

        if (capacity > 0) {
          const ocupadas = await tx.publicOrderTicket.count({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              scheduledFor: { gte: slotStart, lt: slotEnd },
              OR: [
                { status: PublicOrderTicketStatus.ACCEPTED },
                {
                  status: PublicOrderTicketStatus.PENDING_REVIEW,
                  createdAt: {
                    gte: new Date(
                      commitNow.getTime() - SCHEDULED_PENDING_HOLD_MS,
                    ),
                  },
                },
              ],
            },
          });
          if (ocupadas >= capacity) {
            this.signals.orderRefusedByCap(store, 'hourly_cap');
            throw scheduleRefused(
              'Este horário já está lotado. Escolha outro horário para o agendamento.',
              true,
            );
          }
        }

        const abertosDoIp = await tx.publicOrderTicket.count({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            sourceIpHash: data.sourceIpHash,
            scheduledFor: { not: null },
            status: { in: ocupandoFila },
          },
        });
        if (abertosDoIp >= MAX_OPEN_SCHEDULED_PER_IP) {
          this.signals.orderRefusedByCap(store, 'hourly_cap');
          throw scheduleRefused(
            'Há agendamentos demais em aberto a partir desta conexão. Aguarde a loja confirmar os anteriores.',
            true,
          );
        }
      }

      return tx.publicOrderTicket.create({
        // O escopo entra AQUI, no `data`, e nao so no objeto que o chamador
        // montou: a catraca exige que a filial dona da linha seja legivel no
        // container que a cria. Repetir e redundante com o que o chamador ja
        // passou — e e essa redundancia que a torna verificavel.
        data: {
          ...data,
          tenantId: store.tenantId,
          branchId: store.branchId,
          brandId: store.brandId ?? null,
        },
        select: { id: true, status: true, totalCents: true },
      });
    });
  }

  /**
   * Teto AGREGADO de troco por hora na filial.
   *
   * O teto por pedido sozinho não impede o mesmo ataque distribuído: dez
   * pedidos de R$ 30 declarando pagamento com R$ 130 cada um respeitam o limite
   * individual e ainda colocam R$ 1.000 em espécie na rua. Isto olha a soma.
   */
  private async assertWithinChangeCap(
    store: ResolvedStore,
    changeCents: number,
    cap: number,
  ) {
    if (cap <= 0) return;

    const lastHour = await this.prisma.publicOrderTicket.aggregate({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        createdAt: { gte: new Date(Date.now() - 3_600_000) },
        status: {
          // Ticket recusado ou expirado não tirou dinheiro de lugar nenhum:
          // contá-lo puniria o restaurante pelos próprios trotes que ele barrou.
          in: [
            PublicOrderTicketStatus.PENDING_REVIEW,
            PublicOrderTicketStatus.ACCEPTED,
          ],
        },
      },
      _sum: { cashChangeCents: true },
    });

    const already = lastHour._sum.cashChangeCents ?? 0;
    if (already + changeCents > cap) {
      // 400 e nao 503, entao ele nao aparecia em metrica nenhuma — e o teto de
      // troco e o unico que protege dinheiro em ESPECIE indo para a rua.
      this.signals.orderRefusedByCap(store, 'change_cap');
      throw new BadRequestException(
        'Não conseguimos garantir troco agora. Pague com o valor exato ou escolha cartão.',
      );
    }
  }

  /**
   * O QR NASCE AQUI — o consumidor que faltava para o produtor ja pronto.
   *
   * O QUE ESTAVA MEIO CONSTRUIDO. `publicOrderOnlinePixMode` tem tres estados,
   * `resolvePaymentIntent` ja aceitava `PIX_ONLINE` e
   * `PaymentChargesService.createTicketPixCharge` ja existia inteiro — com CAS
   * no ticket, um QR por ticket e expiracao limitada pela do ticket. E ninguem
   * chamava. O cliente escolhia "Pix online" e nao recebia QR nenhum: coluna
   * afrouxada, produtor pronto, zero consumidor — a mesma patologia que os dois
   * planos denunciam em `publicOrderAutoAccept`.
   *
   * DEPOIS DO TICKET, NUNCA ANTES. Cobranca orfa (dinheiro que entrou sem
   * pedido) e o pior estado possivel deste fluxo: nao ha o que entregar, nao ha
   * quem reclamar para, e o estorno depende de alguem descobrir. O produtor
   * exige o ticket existindo e trava a linha dele — invertendo a ordem, essa
   * garantia nao teria como valer.
   *
   * FALHA DO PROVEDOR NAO DERRUBA O PEDIDO. O ticket ja esta gravado e a
   * cozinha ja foi avisada; devolver erro aqui apagaria uma venda real por uma
   * indisponibilidade de terceiro. A resposta sai SEM `payment` e o cliente cai
   * para pagamento na entrega, que e o caminho que a loja ja opera. O
   * `publicOrderOnlinePixMode = REQUIRED` continua valendo no envio seguinte —
   * ele barra ANTES de gravar, e nao aqui.
   */
  /**
   * FASE 1 DO PIX — reserva a cobranca, e nada sai pela rede.
   *
   * Simetrico a `reserveTicketCardCharge`, e pelo mesmo motivo escrito no bloco
   * que chama os dois: cobranca sem ticket e dinheiro sem dono, e ticket de
   * pre-pagamento sem cobranca e comida sem dinheiro. Os dois fecham na mesma
   * unidade de trabalho; a conversa com o provedor e a fase 2, no controller.
   *
   * NAO HA `try/catch` AQUI, e a ausencia e a mudanca. O metodo anterior
   * engolia a falha do provedor de proposito — o pedido ficava gravado e o
   * cliente caia para pagamento na entrega. Aquele raciocinio deixou de ter
   * assunto: aqui nao ha provedor, e o que pode falhar e a propria escrita. Uma
   * escrita que falha tem de derrubar o pedido junto, para o cliente reenviar e
   * o kernel devolver o mesmo resultado — exatamente como o cartao ja fazia.
   */
  // [freeze:reservarPrePagamento:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts
  private async reservarPrePagamento(
    store: ResolvedStore,
    ticket: { id: string; totalCents: number },
    intencao: PublicOrderPaymentIntent,
  ): Promise<string | null> {
    if (intencao !== PublicOrderPaymentIntent.PIX_ONLINE) return null;

    const cobranca = await this.charges.reserveTicketPixCharge({
      tenantId: store.tenantId,
      branchId: store.branchId,
      ticketId: ticket.id,
      // O produtor DESMENTE em voz alta se discordar do total do ticket:
      // pre-pagamento parcial nao tem onde guardar o resto (nao existe conta,
      // nao existe saldo devedor que alguem possa cobrar depois).
      amountCents: ticket.totalCents,
    });

    return cobranca.id;
  }
  // [freeze:reservarPrePagamento:end]

  /**
   * FASE 2 DO PIX — o QR, DEPOIS DO COMMIT.
   *
   * Espelha `cobrarCartaoSeNecessario` linha a linha, e a simetria e o ponto:
   * as duas formas de pagamento online do link publico passam a ter a mesma
   * forma, e nenhuma delas fala com a rede de dentro de uma transacao.
   *
   * O QUE ACONTECE EM CADA DESFECHO:
   *
   *   QR EMITIDO — o recibo ganha o bloco `payment` e o cliente ve o
   *   copia-e-cola. O campo e acrescentado ao objeto que ja saiu do kernel,
   *   como o `cardChallenge`: o congelado no journal continua sem ele.
   *
   *   REPLAY — `issueTicketPixChargeQr` devolve a linha intacta quando ela ja
   *   tem QR, entao o cliente que reenvia o comando congelado recebe o MESMO
   *   copia-e-cola. Diferente do `creq` do 3DS, o QR nao e de uso unico: ele
   *   PODE e DEVE ser recuperado, porque e a unica forma de aquele pedido ser
   *   pago. Isto e o que faz F5, outra aba e outro aparelho convergirem.
   *
   *   FALHA TRANSITORIA — o ticket e a cobranca permanecem retidos. O cliente
   *   recebe o recibo para acompanhar ou cancelar com segurança. Um replay
   *   reusa o MESMO `charge.id` como chave de idempotencia. Recusar o ticket
   *   aqui seria perigoso: o recibo
   *   duravel sobreviveria e poderia devolver um QR pagavel para um pedido que
   *   a cozinha nunca receberia.
   */
  // [freeze:emitirPixSeNecessario:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts
  async emitirPixSeNecessario(
    store: ResolvedStore,
    receipt: PublicOrderAccepted,
  ): Promise<PublicOrderAccepted> {
    const chargeId = publicOrderPixChargeOf(receipt);
    if (!chargeId) return receipt;

    try {
      const cobranca = await this.charges.issueTicketPixChargeQr({
        tenantId: store.tenantId,
        branchId: store.branchId,
        chargeId,
      });

      if (!cobranca.qrText) {
        throw new Error('PIX_QR_MISSING');
      }

      receipt.payment = {
        chargeId: cobranca.id,
        qrCodeText: cobranca.qrText,
        qrCodeImageUrl: cobranca.qrImageUrl ?? null,
        // O produtor ja limita a expiracao pela do ticket: um QR que
        // sobrevive a decisao e um cliente pagando por um pedido que ja
        // expirou, e ai o estorno deixa de ser opcional.
        expiresAt: (cobranca.expiresAt ?? new Date()).toISOString(),
      };
      return receipt;
    } catch (error) {
      if (error instanceof PaymentAccountMismatchError) {
        await this.rejectPaymentCreation(store, receipt, chargeId);
        return receipt;
      }
      /*
       * O commit da fase 1 ja tornou ticket, cobranca e recibo uma unidade
       * duravel. Falha do PSP nao desfaz essa unidade: deixa tudo retido para
       * reconciliacao ou para a mesma operacao idempotente terminar depois.
       */
      this.logger.warn(
        JSON.stringify({
          event: 'public_order_prepayment_failed',
          ticketRef: publicOrderReceiptTicketOf(receipt),
          chargeRef: chargeId,
          motivo: error instanceof Error ? error.message : 'desconhecido',
          // `reason` passa em claro pelo sanitizador: status e codigos do
          // provedor, nunca texto livre nem dado do pagador (01/11/2026).
          ...(error instanceof IntegrationAdapterError &&
          error.providerCauses?.length
            ? {
                reason: `${error.code} ${error.providerCauses.join(' ')}`,
              }
            : {}),
          consequencia:
            'ticket e cobranca seguem retidos; retentativa converge pelo chargeId',
        }),
      );

      // An ambiguous PSP failure must not trap the customer in checkout.
      // This receipt identifies the already committed command; tracking and
      // cancellation keep using that same ticket. No new charge is issued.
      return receipt;
    }
  }
  // [freeze:emitirPixSeNecessario:end]

  /**
   * O PARCELAMENTO CONFERIDO CONTRA A POLITICA DA FILIAL — no servidor.
   *
   * A tela ja monta o seletor com o teto e o piso que o proprio servidor
   * publicou, e isso nao e garantia nenhuma: o corpo do pedido e anonimo e
   * montado por quem quiser. Sem esta conferencia, "12x" chegaria de uma loja
   * que so combinou 3x com a adquirente — e quem paga a diferenca de custo e
   * o dono, meses depois, no relatorio de taxas.
   *
   * As duas mensagens dizem o que fazer e nao citam configuracao: quem le esta
   * com fome e precisa escolher outra quantidade de parcelas.
   */
  private assertParcelamentoPermitido(
    installments: number,
    totalCents: number,
    politica: { maxInstallments: number; minInstallmentCents: number },
  ): void {
    // O `Math.max(1, …)` repete a leitura do storefront: uma filial que gravou
    // `0` quis dizer "a vista", e nao "nenhuma forma de pagar". O CHECK do
    // banco ja impede o zero, e a defesa fica porque o codigo tambem le linhas
    // criadas antes dele.
    const teto = Math.max(1, politica.maxInstallments);
    if (installments > teto) {
      throw new BadRequestException(
        teto === 1
          ? 'Esta loja aceita cartão somente à vista'
          : `Esta loja parcela em até ${teto}x`,
      );
    }
    if (
      installments > 1 &&
      politica.minInstallmentCents > 0 &&
      Math.floor(totalCents / installments) < politica.minInstallmentCents
    ) {
      throw new BadRequestException(
        'Escolha menos parcelas: o valor de cada uma ficou abaixo do mínimo desta loja',
      );
    }
  }

  /**
   * FASE 2 — A UNICA METADE QUE FALA COM O PROVEDOR, e ela roda DEPOIS DO
   * COMMIT.
   *
   * Chamada pelo controller, fora do kernel transacional, pelo mesmo motivo
   * que a emissao do QR do PDV saiu de dentro dele: uma ida a rede com
   * transacao aberta segura a conexao do Postgres e a trava da linha pelo tempo
   * do timeout do PSP, e o sintoma so aparece sob carga, na hora do rush.
   *
   * QUATRO DESFECHOS E QUATRO RESPOSTAS DIFERENTES — e este cabecalho ja
   * listou tres. A ausencia do quarto nesta lista e a mesma familia de defeito
   * que o proprio ramo do desafio carregava: texto e codigo divergindo, com o
   * texto parecendo completo.
   *
   *  - PAGO: o pedido segue o caminho normal, e SO AQUI o aceite automatico e
   *    acionado (ver o comentario em `create`);
   *  - RECUSADO: o ticket e recusado na hora, com motivo, e a resposta e 402.
   *    Deixar um ticket de cartao recusado na fila entregaria ao operador um
   *    pedido que ele nao consegue aceitar (o aceite exige cobranca paga) e que
   *    o cliente ja considera morto — ele acabou de ler "cartao recusado" e vai
   *    tentar de novo, com outro `clientRequestId`, gerando o pedido gemeo que
   *    a loja veria como dois;
   *  - DESAFIO: a intencao de estorno e aberta contra a cobranca viva e SO
   *    ENTAO o ticket e recusado, com 402 de codigo proprio. Aqui, e so aqui, o
   *    provedor pode capturar dinheiro DEPOIS da nossa decisao — ver o
   *    comentario do ramo;
   *  - DESCONHECIDO: 202 com o pedido, e nenhuma afirmacao sobre o dinheiro. O
   *    cliente le "confirmando o pagamento" no acompanhamento, o aceite recusa
   *    enquanto a cobranca nao estiver paga, e a conciliacao converge. Dizer
   *    "recusado" aqui seria mentir para quem talvez tenha sido cobrado; dizer
   *    "pago" seria pior.
   */
  /**
   * OS ITENS QUE JA ESTAO CONGELADOS NO TICKET, no formato do provedor.
   *
   * NENHUM DADO NOVO ATRAVESSA NADA. `itemsSnapshot` e o instantaneo que o
   * proprio pedido gravou — nome e preco como o cliente os viu — e ele ja mora
   * na nossa tabela. O que muda e que essa informacao passa a VIAJAR para a
   * analise de risco, onde ate agora chegava uma cobranca sem descricao de item
   * nenhuma: do ponto de vista do motor de risco, indistinguivel de um teste de
   * cartao roubado.
   *
   * UMA LEITURA A MAIS numa chamada que ja vai a rede do provedor — indexada
   * por id, e o custo dela desaparece ao lado do round-trip que vem em seguida.
   *
   * FALHA PARA `undefined`, e nunca para excecao: item na analise de risco e
   * melhora de aprovacao, nao pre-requisito de cobranca. Derrubar um pagamento
   * porque a leitura decorativa falhou seria trocar uma venda por um enfeite.
   */
  private async itensDoTicket(
    store: ResolvedStore,
    receipt: PublicOrderAccepted,
  ): Promise<
    | ReadonlyArray<{ title: string; quantity: number; unitPriceCents: number }>
    | undefined
  > {
    const ticketId = publicOrderReceiptTicketOf(receipt);
    if (!ticketId) return undefined;
    try {
      const ticket = await this.prisma.publicOrderTicket.findFirst({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: ticketId,
        },
        select: { itemsSnapshot: true },
      });
      const linhas = ticket?.itemsSnapshot;
      if (!Array.isArray(linhas)) return undefined;
      const itens = linhas.flatMap((linha) => {
        if (typeof linha !== 'object' || linha === null) return [];
        const { name, quantity, unitPriceCents } = linha as Record<
          string,
          unknown
        >;
        if (typeof name !== 'string' || !name) return [];
        if (!Number.isSafeInteger(quantity) || Number(quantity) <= 0) return [];
        /*
         * PRECO TEM DE SER POSITIVO, e isto e um CONSERTO DE BLOQUEADOR.
         *
         * `centavosParaReais`, no adapter, LANCA quando o valor nao e inteiro
         * positivo. Ate esta linha existir, um item de R$ 0,00 — um brinde, um
         * complemento gratis, uma linha promocional — passava por aqui, chegava
         * em `unit_price: centavosParaReais(item.unitPriceCents)` e explodia
         * DENTRO da montagem do corpo, antes de sair um byte.
         *
         * E o estrago nao era uma recusa, era pior: a excecao caia no
         * `catch` de `chargeReservedCard`, que trata falha desconhecida como
         * `unknown` — 202 para o cliente, cobranca PENDING para sempre, token de
         * cartao queimado, e o pedido morrendo na expiracao sem ninguem saber
         * por que. Um brinde no carrinho derrubava a venda inteira.
         *
         * O item so e DESCARTADO da lista de risco; ele continua no pedido e no
         * valor. `additional_info` e decorativo para a analise — nunca pode ser
         * o que impede uma cobranca de existir.
         */
        if (
          !Number.isSafeInteger(unitPriceCents) ||
          Number(unitPriceCents) <= 0
        ) {
          return [];
        }
        return [
          {
            title: name,
            quantity: Number(quantity),
            unitPriceCents: Number(unitPriceCents),
          },
        ];
      });
      return itens.length ? itens : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * c4 (onda R1): a recusa `QUOTE_STALE` do envio conta no cupom que a tela
   * declarou. Chamado pelo controller DEPOIS do rollback do comando; nunca
   * lanca (`CouponsService.reportRefusalByCode` engole o proprio erro).
   */
  reportQuoteStaleRefusal(
    store: ResolvedStore,
    confirmedCouponCode: string | null | undefined,
  ): Promise<void> {
    return this.coupons.reportRefusalByCode(
      { tenantId: store.tenantId, branchId: store.branchId },
      confirmedCouponCode,
      'QUOTE_STALE',
    );
  }

  // [freeze:cobrarCartaoSeNecessario:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts
  async cobrarCartaoSeNecessario(
    store: ResolvedStore,
    receipt: PublicOrderAccepted,
    dto: CreatePublicOrderDto,
    sourceIp?: string,
  ): Promise<PublicOrderAccepted> {
    const chargeId = publicOrderCardChargeOf(receipt);
    if (!chargeId) return receipt;
    if (!dto.card) {
      try {
        await this.charges.assertTicketPaymentNotRefused({
          tenantId: store.tenantId,
          branchId: store.branchId,
          chargeId,
        });
      } catch (error) {
        if (
          error instanceof PaymentAccountMismatchError ||
          error instanceof PaymentMethodUnresolvedError
        ) {
          await this.rejectPaymentCreation(
            store,
            receipt,
            chargeId,
            error instanceof PaymentMethodUnresolvedError
              ? 'METHOD_UNRESOLVED'
              : 'ACCOUNT_MISMATCH',
          );
          return receipt;
        }
        throw error;
      }
      /*
       * REPLAY SEM CARTAO — e nao ha o que fazer, de proposito.
       *
       * Acontece quando o cliente reenvia o comando congelado depois de um
       * timeout: o blob NAO viaja no congelado (dado de portador nao pode
       * sobreviver ao pedido no aparelho, e ele e de uso unico de qualquer
       * forma). Se a primeira tentativa chegou a cobrar, a linha ja esta paga e
       * o acompanhamento mostra isso; se nao chegou, o pedido fica esperando um
       * pagamento que nao vem, o aceite recusa e a expiracao o fecha.
       */
      return receipt;
    }

    const savedCardId = dto.card.savedCardId;
    // PagBank manda o cartao cifrado; Mercado Pago manda o token. Os dois
    // atravessam pelo mesmo campo opaco da porta.
    const cardToken = dto.card.encrypted ?? dto.card.token;
    const resultado = await this.charges
      .chargeReservedCard({
        tenantId: store.tenantId,
        branchId: store.branchId,
        chargeId,
        cardToken,
        // So o PagBank pede o nome impresso; no Mercado Pago ele nao atravessa.
        ...(dto.card.encrypted && dto.card.holderName
          ? { holderName: dto.card.holderName }
          : {}),
        paymentMethodId: dto.card.paymentMethodId,
        issuerId: dto.card.issuerId ?? null,
        payerEmail: dto.card.payerEmail ?? null,
        ...(savedCardId
          ? {
              resolveSavedCustomer: () =>
                this.authorizeSavedCard(store, receipt, savedCardId, cardToken),
            }
          : {}),
        payerDocument: dto.card.payerDocument ?? null,
        /*
         * TRES SINAIS DE APROVACAO, e nenhum deles e dado de portador.
         *
         * O PROBLEMA QUE ELES RESOLVEM foi medido ao vivo: a primeira cobranca
         * real desta loja voltou `cc_rejected_high_risk` — o antifraude do
         * provedor recusando, e nao o banco emissor. Uma cobranca sem perfil de
         * dispositivo, sem nome de comprador e sem descricao de item e, do ponto
         * de vista do motor de risco, indistinguivel de um teste de cartao
         * roubado.
         *
         * `buyerName` e o nome do PEDIDO e nunca o do titular do cartao — a
         * distincao esta escrita na porta e custou uma volta atras: o nome do
         * titular foi retirado do caminho do servidor de proposito, por escopo
         * PCI, e o provedor ja o recebe na tokenizacao.
         *
         * `deviceId` atravessa opaco ate o cabecalho `X-meli-session-id`.
         * Ausencia e legitima e nao bloqueia.
         *
         * OS ITENS JA SAO NOSSOS: e o mesmo instantaneo que o ticket congelou,
         * recortado para o formato do provedor. Nenhuma consulta nova, nenhum
         * dado novo — informacao que ja estava aqui e nao viajava.
         */
        buyerName: dto.customerName,
        /*
         * TELEFONE E IP — nenhum dos dois e coleta nova.
         *
         * O telefone a loja ja EXIGE no checkout (sem ele o pedido nem e
         * aceito), e o IP ja chega neste processo porque a guarda de tentativas
         * o usa. O que nao acontecia era eles viajarem ate a analise de risco: um
         * comprador com nome, telefone e origem e uma pessoa; um comprador sem
         * nada e um numero de cartao.
         *
         * O IP ATRAVESSA E NAO FICA. Sob a LGPD a distincao e o ponto todo: para
         * reconhecer um repetidor o produto guarda so o HASH com sal por filial
         * (`hashIp` logo abaixo), e e o hash que vira coluna. Em claro ele so vai
         * para o operador que ja processa este pagamento, que precisa do endereco
         * para decidir risco. Nao ha caminho daqui para o banco.
         */
        buyerPhone: dto.customerPhone,
        buyerIp: sourceIp ?? null,
        /*
         * O NOME DA LOJA NA FATURA, e nao o do intermediario. Uma linha que o
         * cliente nao reconhece na fatura e o comeco de um chargeback por "nao
         * fui eu" — e chargeback estraga a reputacao da conta com o mesmo motor
         * que decide as proximas aprovacoes.
         */
        statementDescriptor: store.name,
        deviceId: dto.card.deviceId ?? null,
        items: await this.itensDoTicket(store, receipt),
        description: `Pedido ${store.slug}`.slice(0, 100),
      })
      .catch(async (error: unknown) => {
        if (
          error instanceof PaymentAccountMismatchError ||
          error instanceof PaymentMethodUnresolvedError
        ) {
          await this.rejectPaymentCreation(
            store,
            receipt,
            chargeId,
            error instanceof PaymentMethodUnresolvedError
              ? 'METHOD_UNRESOLVED'
              : 'ACCOUNT_MISMATCH',
          );
          return { outcome: 'unknown' as const, chargeId };
        }
        throw error;
      });

    if (resultado.outcome === 'paid') {
      const ticketId = publicOrderReceiptTicketOf(receipt);
      if (ticketId && !receipt.scheduledFor) {
        // O automatico do cartao acontece AQUI, e nao no commit: agora existe
        // dinheiro. Falhar nele nao derruba o pedido — o ticket fica na fila
        // humana, que e o comportamento de toda loja sem autoaceite.
        await this.inbox
          .aceitarAutomaticamente(store.tenantId, store.branchId, ticketId)
          .catch(() => false);
      }
      return receipt;
    }

    if (resultado.outcome === 'challenge') {
      /*
       * O BANCO EMISSOR QUER FALAR COM O PORTADOR — e agora ele consegue.
       *
       * O QUE ESTE RAMO FAZIA ATE 27/08/2026, e por que aquilo era o certo
       * NAQUELE dia. Ele abria uma intencao de estorno contra a cobranca viva,
       * recusava o ticket e devolvia 402 mandando o cliente usar outra forma. A
       * venda se perdia, mas se perdia dizendo o que aconteceu e com o dinheiro
       * tendo para onde voltar — porque nao havia caminho nenhum para o cliente
       * concluir a autenticacao, e `createCardCharge` envia `capture: true`:
       * um desafio concluido depois viraria dinheiro CAPTURADO sobre um pedido
       * que ninguem ia preparar.
       *
       * O QUE MUDOU. O caminho passou a existir inteiro, e ele ja estava
       * construido pela metade sem consumidor — o mesmo padrao que o QR do
       * pre-pagamento e o `availableFor` do Pix tiveram:
       *
       *   - o adapter JA traduzia `three_ds_info` em `{ externalResourceUrl,
       *     creq }`, e JA anulava o bloco em qualquer desfecho que nao fosse
       *     desafio;
       *   - a porta JA carregava o campo;
       *   - `chargeReservedCard` JA gravava `providerChargeId` na linha
       *     PENDING, com o comentario dizendo, com todas as letras, que era
       *     isso que permitiria a conciliacao "reconsultar e convergir
       *     sozinha";
       *   - a consulta do Mercado Pago e `/v1/payments/{id}` — a MESMA para
       *     Pix e cartao —, entao a varredura ja sabia perguntar;
       *   - a expiracao do ticket JA abre intencao de estorno
       *     (`public-order-expiry.service.ts`), entao quem nao concluir o
       *     desafio tem o dinheiro de volta pela porta que ja existia.
       *
       * Faltava UMA coisa: alguem entregar o desafio ao navegador. E era
       * exatamente essa a "pendencia declarada" escrita aqui.
       *
       * ENTAO O TICKET FICA VIVO. Nao ha estorno preventivo e nao ha recusa: a
       * cobranca esta PENDING, o aceite ja recusa ticket de cartao sem cobranca
       * paga, e — numa filial que exige pagar antes — ele nem chega na fila. Se
       * o cliente concluir, a liquidacao libera o pedido pelo mesmo caminho do
       * Pix; se nao concluir, a expiracao fecha e estorna. Os dois desfechos
       * ja tinham dono.
       *
       * O QUE CONTINUA NAO SENDO PROMETIDO: que o desafio conclua RAPIDO. O
       * cliente pode fechar o aplicativo do banco no meio, e ai o pedido espera
       * ate o prazo do ticket. A tela diz isso.
       */
      return {
        ...receipt,
        /*
         * O RENOME E A FRONTEIRA, e nao um detalhe de estilo.
         *
         * `externalResourceUrl` e o vocabulario do provedor; `url` e o nosso.
         * Repassar o objeto da porta inteiro faria uma mudanca de nome no
         * adapter atravessar direto para a vitrine anonima sem ninguem
         * decidir — e a vitrine pode estar uma versao atras.
         */
        cardChallenge: {
          url: resultado.challenge.externalResourceUrl,
          creq: resultado.challenge.creq,
        },
      };
    }

    if (resultado.outcome === 'declined') {
      const ticketId = publicOrderReceiptTicketOf(receipt);
      if (ticketId) {
        await this.inbox
          .recusarPorCartaoNaoAutorizado(
            store.tenantId,
            store.branchId,
            ticketId,
          )
          .catch(() => undefined);
      }
      /*
       * 402, e o corpo NAO repete o texto do provedor.
       *
       * `customerMessage` ja e uma constante nossa, escolhida por
       * `classifyDecline` — ela diz o que fazer agora e nunca nomeia a
       * verificacao que pegou o cartao. O `code` existe para a loja poder
       * reagir sem depender da frase em portugues, e `cardRefusalReason`
       * (enum fechado, R4) para ela escolher a saida certa: na recusa por
       * valor, outro cartao nao resolve. Campo novo e aditivo.
       */
      throw new HttpException(
        {
          code: 'PUBLIC_ORDER_CARD_DECLINED',
          message: resultado.customerMessage,
          cardRefusalReason: resultado.cardRefusalReason,
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }

    return receipt;
  }
  // [freeze:cobrarCartaoSeNecessario:end]

  // [freeze:savedCard:authorization:start] bloco congelado do trilho de pagamento (revisao de pagamento da onda R0, F3); hash em payment-rail-freeze.spec.ts
  private async authorizeSavedCard(
    store: ResolvedStore,
    receipt: PublicOrderAccepted,
    cardId: string,
    token: string,
  ) {
    const ticketId = (receipt as PublicOrderAcceptedInternal)[receiptTicketId];
    if (!ticketId || !this.wallet) throw invalidSavedCard();
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: ticketId,
      },
      select: { storeCustomerAccountId: true },
    });
    if (!ticket?.storeCustomerAccountId) throw invalidSavedCard();
    return this.wallet.authorizePayment(
      store,
      ticket.storeCustomerAccountId,
      cardId,
      token,
    );
  }

  /** Only a new ticket needs wallet admission. Durable replays never re-tokenize. */
  async preflightSavedCard(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
    accountId: string | null,
  ): Promise<void> {
    if (!dto.card?.savedCardId) return;
    if (
      dto.orderProtocol !== 'v5' ||
      !accountId ||
      dto.customerContextRef !== customerContextRefOf(accountId)
    )
      throw invalidSavedCard();
    const previous = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        clientRequestId: dto.clientRequestId,
      },
      select: { id: true, storeCustomerAccountId: true },
    });
    if (previous) {
      if (previous.storeCustomerAccountId !== accountId)
        throw invalidSavedCard();
      return;
    }
    if (!accountId || !this.wallet) throw invalidSavedCard();
    await this.wallet.authorizePayment(
      store,
      accountId,
      dto.card.savedCardId,
      dto.card.token,
    );
  }
  // [freeze:savedCard:authorization:end]

  private async rejectPaymentCreation(
    store: ResolvedStore,
    receipt: PublicOrderAccepted,
    chargeId: string,
    refusal: 'ACCOUNT_MISMATCH' | 'METHOD_UNRESOLVED' = 'ACCOUNT_MISMATCH',
  ): Promise<void> {
    const ticketId = publicOrderReceiptTicketOf(receipt);
    if (ticketId) {
      const args = [
        store.tenantId,
        store.branchId,
        ticketId,
        chargeId,
      ] as const;
      const rejected =
        refusal === 'METHOD_UNRESOLVED'
          ? await this.inbox.recusarPorContaPagamentoIncompativel(
              ...args,
              refusal,
            )
          : await this.inbox.recusarPorContaPagamentoIncompativel(...args);
      if (!rejected) return;
    } else {
      return;
    }
    if (refusal === 'METHOD_UNRESOLVED') {
      throw new UnprocessableEntityException({
        code: 'PUBLIC_ORDER_CARD_METHOD_UNRESOLVED',
        message:
          'Não foi possível processar esse cartão. Escolha outra forma de pagamento ou fale com a loja.',
      });
    }
    throw new UnprocessableEntityException({
      code: 'PUBLIC_ORDER_PAYMENT_ACCOUNT_MISMATCH',
      message:
        'Não foi possível concluir o pagamento com a conta conectada desta loja. Confira a conta com a loja ou escolha outra forma de pagamento.',
    });
  }

  /**
   * O AGENDAMENTO, VALIDADO CONTRA A AGENDA — e nao contra o relogio (D2).
   *
   * Quatro recusas, cada uma com a instrucao do que fazer:
   *
   *   - data invalida: o corpo mentiu o formato;
   *   - cedo demais: o pedido precisa caber no preparo da propria filial. Sem
   *     este piso, "agendar para daqui a dois minutos" seria um pedido normal
   *     com a promessa errada colada nele;
   *   - longe demais: um agendamento para daqui a tres semanas atravessa
   *     mudanca de cardapio, de preco e de equipe, e a revalidacao do aceite
   *     recusaria — o cliente descobriria no dia;
   *   - fora do horario: pedir para as tres da manha numa loja que fecha as
   *     23h e exatamente o defeito que C1 fechou, so que no futuro.
   *
   * `null` significa "para agora", que continua sendo o comportamento de todo
   * pedido que existe hoje.
   */
  private resolveSchedule(
    dto: CreatePublicOrderDto,
    horario: StoreOpenInput,
    agora: Date,
    /*
     * A JANELA DA FILIAL (Loja App v5), lida por `publicScheduleOf` — a mesma
     * funcao que a publica no `GET /s/:slug`. Default = os dois numeros que
     * eram constantes aqui (30 min, 7 dias), entao filial sem linha de
     * settings recusa exatamente o que recusava.
     */
    schedule: {
      enabled: boolean;
      minLeadMinutes: number;
      maxDays: number;
    } = {
      enabled: true,
      minLeadMinutes: SCHEDULE_MIN_LEAD_MIN,
      maxDays: SCHEDULE_MAX_LEAD_DAYS,
    },
  ): Date | null {
    if (!dto.scheduledFor) return null;

    // A filial DESLIGOU o agendamento: a tela nem mostra a secao "Quando", e
    // um corpo que chega com a data e um bundle velho ou alguem montando a
    // requisicao a mao. A frase manda pedir para agora.
    if (!schedule.enabled) {
      throw scheduleRefused(
        'Esta loja não aceita agendamento. Peça para agora.',
      );
    }

    const alvo = new Date(dto.scheduledFor);
    if (!Number.isFinite(alvo.getTime())) {
      throw scheduleRefused(
        'Data de agendamento inválida. Escolha outro horário.',
      );
    }

    const emMinutos = (alvo.getTime() - agora.getTime()) / 60_000;
    if (emMinutos < schedule.minLeadMinutes) {
      throw scheduleRefused(
        `Agende com pelo menos ${schedule.minLeadMinutes} min de antecedência`,
      );
    }
    if (emMinutos > schedule.maxDays * 24 * 60) {
      throw scheduleRefused(
        `Agende no máximo ${schedule.maxDays} dias à frente`,
      );
    }
    if (!scheduleAcceptsAt(horario, alvo)) {
      throw scheduleRefused(HORARIO_FORA_DA_AGENDA, true);
    }

    return alvo;
  }

  /**
   * A BARREIRA DEIXOU DE SER OPCIONAL PARA QUEM ENVIA.
   *
   * O QUE ESTAVA ERRADO. As duas condicoes so rodavam se o campo VIESSE:
   * `elapsedMs` ausente nao era "sem tempo medido", era `false` — a checagem
   * inteira pulava. Omitir dois campos do JSON desligava a isca e a barreira de
   * tres segundos de uma vez. Ou seja, ela pegava exatamente quem NAO estava
   * atacando (o robo de formulario generico, que preenche todo o HTML) e
   * passava batido por quem leu a requisicao uma vez.
   *
   * AGORA AUSENTE E SUSPEITO. O cliente vivo sempre manda `elapsedMs`: a
   * chamada em `App.tsx` e incondicional, calculada da abertura da tela. Quem
   * nao manda ou e uma tela velha em cache, ou nao e o cliente.
   *
   * A RESPOSTA CONTINUA OPACA — 202 com token que nao resolve, nada gravado. E
   * de proposito: responder "voce foi barrado" ensina o autor do robo qual
   * campo forjar. Ver o comentario do `website` no DTO.
   */
  /**
   * A MESA POR TRAS DO TOKEN DO QR (Loja App v5, D5/S-06) — `{ tableId,
   * tokenHash }`, ou uma das duas recusas.
   *
   * Tres consultas, cada uma com `tenantId` E `branchId` literais: o token e
   * procurado DENTRO da loja do slug, entao um QR da filial da esquina (ou de
   * outro restaurante) e "mesa nao encontrada" aqui, e nao a mesa dele. O
   * mesmo leitor do `GET /table/:token` (`PublicBranchesService.resolveTable`)
   * usa as mesmas chaves; as duas leituras divergirem seria a tela dizer "Mesa
   * 12, aberta" e o pedido responder 404.
   *
   * 404 UNIFORME para tudo que nao e uma mesa desta loja com QR ativo; 409 so
   * quando a mesa existe e ninguem a abriu. A ordem importa: dizer "fechada"
   * para um token inexistente confirmaria que o token nao existe.
   */
  private async resolveTableAdmission(
    store: ResolvedStore,
    rawToken: string | undefined,
  ): Promise<{ tableId: string; tokenHash: string; sessionId: string }> {
    const token = String(rawToken ?? '').trim();
    if (!TABLE_TOKEN_SHAPE.test(token)) throw tableNotFound();
    const tokenHash = hashTableToken(token);

    const qr = await this.prisma.tableQrToken.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        tokenHash,
        active: true,
      },
      select: { tableId: true },
    });
    if (!qr) throw tableNotFound();

    const table = await this.prisma.restaurantTable.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: qr.tableId,
      },
      select: { id: true },
    });
    if (!table) throw tableNotFound();

    const session = await this.prisma.tableSession.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        tableId: table.id,
        status: TableSessionStatus.OPEN,
      },
      select: { id: true },
      orderBy: { openedAt: 'desc' },
    });
    if (!session) throw tableClosed();

    return { tableId: table.id, tokenHash, sessionId: session.id };
  }

  private looksAutomated(dto: CreatePublicOrderDto) {
    if (typeof dto.website === 'string' && dto.website.length > 0) return true;
    if (typeof dto.elapsedMs !== 'number') return true;
    return dto.elapsedMs < MIN_FILL_MS;
  }

  /**
   * IP é dado pessoal sob a LGPD. O hash com sal por filial permite reconhecer
   * um repetidor sem guardar o endereço de ninguém.
   *
   * O endereco entra pelo BALDE (`ipBucketOf`): IPv4 igual a antes (os hashes
   * ja gravados continuam batendo); IPv6 pelo /64, para que girar o endereco
   * temporario dentro da mesma linha nao vire "outro cliente" no 1o pedido nem
   * na contagem de reincidencia (seg m10, onda R3).
   */
  private hashIp(ip: string, branchId: string) {
    return createHash('sha256')
      .update(`${this.tokenKeyring().current}:${branchId}:${ipBucketOf(ip)}`)
      .digest('hex');
  }

  /** O mesmo keyring do token de cotacao e da sessao de carrinho. */
  private tokenKeyring() {
    return publicStoreTokenKeyring(this.config);
  }
}

/**
 * Colunas de endereço da comanda, todas derivadas do TOKEN VERIFICADO.
 *
 * Retirada não escreve nenhuma delas: gravar um endereço num pedido que o
 * cliente vem buscar produziria uma comanda que parece entrega e um pedido que
 * o entregador poderia pegar por engano.
 */
/**
 * A HORA AGENDADA COMO `Date`, lida de volta do que vai para o Prisma.
 *
 * O fence de commit precisa re-medir a janela contra o horario recem-lido, e a
 * unica copia do agendamento que ele alcanca e a coluna ja montada em
 * `PublicOrderTicketUncheckedCreateInput`. Prisma aceita `DateTime` como `Date`
 * OU como string ISO, e o tipo de entrada declara as duas: ler so `Date` daria
 * um `null` silencioso — que ali dentro significa "nao e agendado" e voltaria a
 * recusar o pedido da madrugada, o defeito inteiro de volta sem barulho.
 *
 * Data impossivel devolve `null` de proposito: sem instante nao ha janela que
 * possa ser provada, e a recusa de loja fechada e a resposta segura.
 */
function normalizarAgendamento(valor: unknown): Date | null {
  if (valor instanceof Date) {
    return Number.isFinite(valor.getTime()) ? valor : null;
  }
  if (typeof valor === 'string') {
    const data = new Date(valor);
    return Number.isFinite(data.getTime()) ? data : null;
  }
  return null;
}

function addressColumns(
  quote: QuoteTokenPayload | null,
  addressMapEnabled = true,
) {
  if (!quote) return {};

  const address = quote.address;
  return {
    // A linha única é montada aqui e não no cliente: é o que sai na impressora
    // térmica e no aplicativo do entregador, e precisa ser a mesma frase nos
    // dois lugares.
    addressLabel: composeAddressLine({
      street: address.street,
      number: address.number,
      complement: address.complement,
      district: address.district,
      city: address.city,
      state: address.state,
      reference: address.reference,
    }),
    addressStreet: address.street || null,
    addressNumber: address.number || null,
    addressComplement: address.complement,
    addressDistrict: address.district || null,
    addressCity: address.city || null,
    addressState: address.state || null,
    addressPostalCode: address.postalCode || null,
    addressReference: address.reference,
    latitude: addressMapEnabled ? quote.latitude : null,
    longitude: addressMapEnabled ? quote.longitude : null,
    precisionSource: addressMapEnabled ? quote.precisionSource : null,
    precisionMeters: addressMapEnabled ? quote.precisionMeters : null,
    distanceMeters: quote.distanceMeters,
    deliveryFeeCents: quote.feeCents,
    // Vem do token ASSINADO: o cliente nao consegue esconder que a taxa dele
    // foi estimada em linha reta.
    deliveryFeeEstimated: quote.estimated,
  };
}

/**
 * O token cru só existe na resposta e na URL do cliente; o banco guarda o
 * SHA-256. Um dump não vira acesso a todos os pedidos em acompanhamento.
 */
export function newTrackingToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashTrackingToken(token) };
}

/**
 * O TOKEN DERIVADO DO ID DO TICKET — para o operador conseguir mandar o link.
 *
 * O QUE ISTO CONSERTA. A camada 1 do §B4 pede que o operador avise o cliente
 * com um clique, mandando o link de acompanhamento pelo WhatsApp dele. So que o
 * banco guarda apenas o SHA-256 do token: o token cru existe uma unica vez, na
 * resposta ao cliente. Nem o servidor conseguia reconstruir o link. A mensagem
 * saia sem link, que e o comportamento honesto — e inutil justamente no caso que
 * a frente existe para resolver: o cliente que fechou a aba.
 *
 * POR QUE ISTO NAO AFROUXA NADA. O banco continua guardando so o hash. Quem
 * tiver um dump completo tem ids e hashes, e nenhum dos dois vira token sem o
 * segredo, que mora no ambiente. E o mesmo desenho da sessao de carrinho e do
 * token de cotacao, que ja estao no ar.
 *
 * POR QUE O ID DO TICKET, e nao o `clientRequestId`. O `clientRequestId` vem do
 * corpo da requisicao — ele passa por proxy, por log de acesso e pelo aparelho
 * do cliente. O id e gerado aqui e o cliente nunca o ve.
 *
 * O TOKEN DEIXA DE ROTACIONAR NO RETRY, e isso e ganho: derivado do mesmo id, a
 * retentativa devolve o MESMO link. Antes, o cliente cuja primeira resposta se
 * perdeu na rede ficava com um link morto no historico do navegador.
 */
export function derivedTrackingToken(ticketId: string, secret: string) {
  const token = createHmac('sha256', secret)
    .update(`public-order-tracking:${ticketId}`)
    .digest('base64url');
  return { token, hash: hashTrackingToken(token) };
}

/** Resolve current/previous sem revelar qual chave validou. */
export function derivedTrackingTokenForHash(
  ticketId: string,
  expectedHash: string,
  secrets: readonly string[],
) {
  for (const secret of secrets) {
    const candidate = derivedTrackingToken(ticketId, secret);
    if (trackingTokenHashesMatch(candidate.hash, expectedHash)) {
      return candidate;
    }
  }
  return null;
}

export function hashTrackingToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/** Comparação em tempo constante, mesmo padrão do `METRICS_TOKEN`. */
export function trackingTokenMatches(candidate: string, storedHash: string) {
  return trackingTokenHashesMatch(hashTrackingToken(candidate), storedHash);
}

function trackingTokenHashesMatch(candidateHash: string, storedHash: string) {
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function withReceiptIdentity(
  response: PublicOrderAccepted,
  ticketId: string,
  synthetic = false,
  chargeId: string | null = null,
  pixChargeId: string | null = null,
): PublicOrderAccepted {
  Object.defineProperties(response, {
    [receiptTicketId]: { value: ticketId, enumerable: false },
    [syntheticReceipt]: { value: synthetic, enumerable: false },
    [receiptChargeId]: { value: chargeId ?? undefined, enumerable: false },
    [receiptPixCharge]: { value: pixChargeId ?? undefined, enumerable: false },
  });
  return response;
}

function parseStoredPublicOrderReceipt(
  value: unknown,
): StoredPublicOrderReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('PUBLIC_ORDER_RECEIPT_INVALID');
  }
  const receipt = value as Partial<StoredPublicOrderReceipt>;
  const allowedKeys = new Set([
    'kind',
    'ticketId',
    'trackingTokenHash',
    'synthetic',
    'status',
    'totalCents',
    'scheduledFor',
    'paymentChargeId',
  ]);
  if (
    Object.keys(receipt).some((key) => !allowedKeys.has(key)) ||
    receipt.kind !== PUBLIC_ORDER_RECEIPT_KIND ||
    !isUuid(receipt.ticketId) ||
    typeof receipt.trackingTokenHash !== 'string' ||
    !/^[0-9a-f]{64}$/.test(receipt.trackingTokenHash) ||
    typeof receipt.synthetic !== 'boolean' ||
    receipt.status !== PublicOrderTicketStatus.PENDING_REVIEW ||
    !Number.isSafeInteger(receipt.totalCents) ||
    (receipt.totalCents as number) < 0 ||
    (receipt.scheduledFor !== undefined &&
      (typeof receipt.scheduledFor !== 'string' ||
        !Number.isFinite(Date.parse(receipt.scheduledFor)) ||
        new Date(receipt.scheduledFor).toISOString() !==
          receipt.scheduledFor)) ||
    (receipt.paymentChargeId !== undefined &&
      !isUuid(receipt.paymentChargeId)) ||
    (receipt.synthetic === true &&
      (receipt.totalCents !== 0 ||
        receipt.scheduledFor !== undefined ||
        receipt.paymentChargeId !== undefined))
  ) {
    throw new Error('PUBLIC_ORDER_RECEIPT_INVALID');
  }
  return receipt as StoredPublicOrderReceipt;
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
