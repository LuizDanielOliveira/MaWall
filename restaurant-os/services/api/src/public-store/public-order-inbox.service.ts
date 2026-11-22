import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  OrderOrigin,
  PaymentChargeRail,
  PaymentMethod,
  Prisma,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  StorefrontSlugStatus,
  TableSessionStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { PAYMENT_ACCOUNT_MISMATCH_MARKER } from '../payments/payment-account-mismatch';
import { PAYMENT_METHOD_UNRESOLVED_MARKER } from '../payments/payment-method-unresolved';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
/*
 * A FORMULA DA PROMESSA E DO MEDIDOR SAO IMPORTADAS, NUNCA REESCRITAS (A3/F5).
 *
 * Sao tres criadores de corrida — balcao, link e canal — e o defeito que esta
 * frente fecha nasceu justamente de cada um calcular o proprio numero. Uma
 * copia local aqui, por menor que fosse, recriaria a divergencia com o nome de
 * "so um ajuste do link".
 */
import { measureRouteDistance } from '../delivery/delivery-distance.service';
import {
  computeDeliveryPromise,
  type DeliveryPromise,
} from '../delivery/delivery-promise';
import { RoutingProvider } from '../delivery/routing-provider';
/*
 * A REGRA DE "NUNCA INICIAR O PREPARO ANTES DA HORA" JA EXISTIA, e vem do canal
 * do parceiro (criterio de homologacao do iFood). Reusa-la aqui em vez de
 * escrever a segunda e o que impede as duas divergirem na primeira correcao
 * feita so numa delas.
 */
import { preparationStartsInFuture } from '../integrations/channel-order-materializer';
import { CouponsService } from '../coupons/coupons.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { doorPaymentMethodOf } from '../delivery/door-payment-method';
import { OrdersService } from '../orders/orders.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PaymentChargesService } from '../payments/payment-charges.service';
import {
  PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS,
  PublicOrderReleaseHub,
  type PublicOrderRelease,
} from '../payments/public-order-release.port';
import { RefundIntentService } from '../payments/refund-intent.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
/*
 * O VOCABULARIO PUBLICO E A MARCA DO CANCELAMENTO vem do modulo puro da
 * jornada, e nao sao redeclarados aqui: o escritor (este arquivo) e o leitor
 * (`GET /t/:token`) precisam concordar sobre o que significa um ticket
 * `REJECTED` com `reviewedBy` de cliente. Duas constantes iguais em dois
 * arquivos e a primeira correcao feita so num deles.
 */
import {
  CANCELADO_PELO_CLIENTE,
  MOTIVO_CANCELAMENTO_DO_CLIENTE,
  type JourneyStep,
} from './public-order-tracking';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import {
  PUBLIC_TABLE_CLOSED,
  PUBLIC_TABLE_COUPON_REFUSED,
  PUBLIC_TABLE_SESSION_CHANGED,
} from './public-store-error-copy';
import { withPromotesAt } from './ticket-promotion';
import { loadTicketOnlinePaid } from '../orders/order-link-payment';

/**
 * Quem consta como revisor quando ninguem clicou.
 *
 * `reviewedBy` e texto livre e opcional, entao gravar o robo aqui nao inventa
 * um usuario que nao existe. Quem auditar depois ve que o aceite foi
 * automatico, em vez de encontrar um campo vazio e ter de adivinhar.
 */
const AUTOR_AUTOMATICO = 'auto-accept';

/**
 * Quem assina a recusa por cartao nao autorizado.
 *
 * Nome PROPRIO e nao `auto-accept`: o teto por hora do autoaceite conta linhas
 * por `reviewedBy`, e reusar aquele nome faria cada cartao recusado consumir
 * uma vaga do aceite automatico — a loja pararia de aceitar sozinha por causa
 * de pedidos que ela nunca recebeu.
 */
const AUTOR_RECUSA_CARTAO = 'card-declined';

/**
 * A partir de quantos pedidos do mesmo remetente na hora o automatico para.
 *
 * TRES, e nao um: duas pessoas da mesma casa pedindo em seguida e rotina, e
 * um cliente que corrigiu o pedido e mandou de novo tambem. O quarto pedido da
 * mesma origem em sessenta minutos ja e o padrao que vale um olho humano — e
 * o custo de estar errado aqui e alguns segundos de espera, nao uma venda
 * perdida em silencio.
 */
const LIMITE_REINCIDENCIA_AUTOMATICA = 3;

/**
 * INTENCAO DO CLIENTE → FORMA DE PAGAMENTO DA ENTREGA.
 *
 * O mapa e PARCIAL de proposito, e as lacunas sao a parte importante:
 *
 *  - `CARD_ON_DELIVERY` vira `null`. So quem ve a maquininha sabe se saiu
 *    credito ou debito; escolher um aqui gravaria registro financeiro que
 *    ninguem conferiu, e o relatorio de formas de pagamento passaria a mentir
 *    com aparencia de precisao.
 *  - `PIX_ONLINE` vira `null` porque nao ha nada a receber na porta: o dinheiro
 *    entrou antes. Marcar `PIX_EXTERNAL` faria o entregador cobrar de novo.
 *  - `CARD_ONLINE` vira `null` pelo MESMO motivo do Pix online, e nao pelo
 *    motivo do cartao na porta. As duas lacunas de cartao parecem uma so e sao
 *    opostas: `CARD_ON_DELIVERY` fica vazia porque falta a informacao (ninguem
 *    viu a maquininha ainda); esta fica vazia porque nao ha o que receber (a
 *    cobranca ja gravou `PaymentMethod.CARD_ONLINE` na conta). Traduzir esta
 *    para `CREDIT_MACHINE` faria o entregador cobrar de novo E poluiria a
 *    conciliacao da adquirente da casa com uma venda que nunca passou por ela.
 *
 * E `VOUCHER_ON_DELIVERY` NAO e uma lacuna, embora passe pela mesma maquininha
 * do cartao. A ambiguidade do cartao e real — credito e debito sao dois
 * registros financeiros diferentes e so quem ve o comprovante sabe qual saiu.
 * O vale nao se desdobra: Sodexo, Alelo, VR e Ticket sao bandeiras do MESMO
 * metodo, e `PaymentMethod.VOUCHER` ja e o que o PDV grava quando alguem paga
 * com vale no balcao. Deixa-lo cair no `null` obrigaria o operador a redigitar
 * na porta uma informacao que o cliente ja declarou.
 *
 * Ver o comentario do enum `PublicOrderPaymentIntent` no schema: intencao de
 * quem nao tem conta nao e o mesmo que registro do que o caixa recebeu.
 */
function metodoDeEntrega(
  intencao: PublicOrderPaymentIntent | null,
): PaymentMethod | null {
  // A regra mora em `delivery/door-payment-method.ts`: a entrega do painel usa a mesma.
  return doorPaymentMethodOf(intencao);
}

type SnapshotLine = {
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  note: string | null;
  /**
   * Opcional porque tickets gravados ANTES dos complementos existirem não têm
   * o campo. Um `?? []` na leitura mantém esses tickets aceitáveis em vez de
   * quebrar a caixa de entrada com um erro de tipo em runtime.
   */
  modifiers?: Array<{
    modifierId: string;
    groupName: string;
    name: string;
    priceCents: number;
    quantity: number;
  }>;
};

/**
 * O outro lado do link: onde o pedido anônimo vira pedido de verdade.
 *
 * Este serviço é a fronteira entre "alguém digitou" e "a cozinha vai preparar".
 * Só aqui `DirectOrderService.create` é chamado, e ele roda com a identidade do
 * OPERADOR que aceitou — não com um usuário de sistema. Assim a auditoria, o
 * caixa e o relatório respondem "quem aceitou este pedido" com um nome.
 */
@Injectable()
export class PublicOrderInboxService
  implements OnModuleInit, PublicOrderRelease
{
  private readonly logger = new Logger(PublicOrderInboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly directOrders: DirectOrderService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
    /* Estorno do pre-pagamento quando o pedido nao vira comida — ver
       `estornarPrePagamento`. */
    private readonly charges: PaymentChargesService,
    private readonly signals: PublicStorefrontSignalsService,
    /*
     * O roteirizador entra para medir o tempo de ROTA da promessa (A3/F5). Ele
     * ja e provider deste modulo (`public-store.module.ts`), entao nao ha
     * modulo novo no grafo — so mais um consumidor do mesmo objeto que a
     * cotacao ja usa.
     */
    private readonly routing: RoutingProvider,
    private readonly events: DomainEventsService = NOOP_DOMAIN_EVENTS,
    @Optional() private readonly config?: ConfigService,
    /** Opcional somente para construtores manuais legados de specs. */
    @Optional() private readonly refunds?: RefundIntentService,
    /*
     * O ponto de encontro com o modulo de pagamentos — ver
     * `public-order-release.port.ts`.
     *
     * OPCIONAL porque dezenas de specs constroem este servico a mao. Ausente
     * significa que ninguem vai avisar sobre liquidacao, e um teste que nao
     * exerce pre-pagamento nao precisa saber que isto existe.
     */
    @Optional() private readonly releaseHub?: PublicOrderReleaseHub,
    /*
     * O DEBITO DO CUPOM — `redeemOnAccept`, chamado dentro da transacao do
     * aceite (ver `debitarCupom`). Opcional pelo mesmo motivo do hub: dezenas
     * de specs constroem este servico por posicao. O preco de "opcional" NAO
     * e cupom de graca: um ticket com `couponId` num processo sem este
     * servico e recusado, e `grafo-de-injecao.spec.ts` prova que o container
     * de producao o injeta de verdade.
     */
    @Optional() private readonly coupons?: CouponsService,
    /*
     * O PEDIDO NA MESA (Loja App v5, D5) — `createSentForSession`, o unico
     * caminho por onde um ticket `DINE_IN` vira comida. ULTIMO e opcional pelo
     * mesmo motivo dos tres acima: specs constroem este servico por posicao.
     * O lado seguro de "opcional" e recusar o aceite do ticket de mesa num
     * processo sem ele — nunca aceitar por outro caminho (`DirectOrderService`
     * abriria uma conta NOVA para uma mesa que ja tem conta).
     */
    @Optional() private readonly orders?: OrdersService,
  ) {}

  /**
   * O storefront assume o outro lado do hub.
   *
   * `onModuleInit` e nao o construtor: no construtor o Nest ainda esta montando
   * o grafo, e registrar `this` antes de as dependencias dele existirem
   * publicaria um objeto meio construido para um chamador que pode dispara-lo a
   * qualquer momento.
   */
  onModuleInit(): void {
    this.releaseHub?.bind(this);
  }

  /**
   * A fila do operador — e, desde D2, DUAS filas.
   *
   * `queue: 'now'` (o padrao) e o que sempre existiu: o que precisa de decisao
   * agora. `queue: 'scheduled'` e a aba nova, com o que ainda nao chegou a hora.
   *
   * O AGENDADO SAI DA FILA DE AGORA, e essa e a regra inteira da frente: um
   * pedido para sabado no meio da fila de sexta e um convite para o operador
   * aceitar e a cozinha produzir com um dia de antecedencia. Ele volta sozinho
   * `prepMinutesMax` antes da hora — o tempo que a PROPRIA filial declara
   * precisar para preparar, e nao um numero fixo que erraria nos dois sentidos
   * (pizzaria e cafeteria nao promovem no mesmo instante).
   */
  async list(
    user: JwtPayload,
    status?: PublicOrderTicketStatus,
    queue: 'now' | 'scheduled' = 'now',
    /**
     * COMO ESTE SERVICO CONSEGUE O LINK DO CLIENTE SEM FECHAR UM CICLO.
     *
     * O token de acompanhamento e DERIVADO do id do ticket com o segredo do
     * keyring (`derivedTrackingTokenForHash`), e essa funcao mora em
     * `public-order.service` — que importa ESTE arquivo para o aceite
     * automatico. Importa-la aqui fecharia um ciclo de modulos, e ciclo com
     * classe injetavel no meio nao da erro de compilacao: da `undefined` no
     * `design:paramtypes` e o Nest morre no boot sem dizer por que.
     *
     * Entao quem deriva e o CONTROLLER, que ninguem importa de volta — o mesmo
     * caminho ja usado pelo cancelamento do cliente em `public-store.controller`
     * (ver `cancelarPeloCliente`, que recebe o hash pronto pela mesma razao).
     * Ausente, a fila responde como sempre respondeu.
     */
    linkDoCliente?: (
      ticketId: string,
      trackingTokenHash: string,
    ) => string | null,
  ) {
    const branchId = this.requireBranch(user);
    const { instante: promocao, preparoMinutos } =
      await this.instanteDePromocao(user.tenantId, branchId);
    const tickets = await this.prisma.publicOrderTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: status ?? PublicOrderTicketStatus.PENDING_REVIEW,
        /*
         * SO O QUE JA CHEGOU A LOJA — e isto vale para as duas filas e para
         * qualquer `status` pedido.
         *
         * O pedido que a filial exige receber pago nasce com este instante
         * nulo (ver `BranchSettings.publicOrderPaymentFirst`) e so ganha valor
         * quando a cobranca liquida. Sem esta condicao ele apareceria aqui no
         * segundo em que foi gravado, com botao de aceitar, e a retencao
         * inteira nao valeria nada.
         *
         * Todo ticket anterior a esta coluna recebeu `createdAt` no backfill,
         * entao nenhuma fila existente muda de tamanho hoje.
         */
        releasedToStoreAt: { not: null },
        // Ticket antigo tem `scheduledFor` nulo e precisa continuar na fila de
        // agora — por isso o `OR` com `null`, e nao um `lte` sozinho: um filtro
        // por data pura esconderia a base historica inteira no dia do deploy.
        ...(queue === 'scheduled'
          ? { scheduledFor: { gt: promocao } }
          : {
              OR: [{ scheduledFor: null }, { scheduledFor: { lte: promocao } }],
            }),
      },
      orderBy: [{ createdAt: 'asc' }],
      // Fila: o mais antigo primeiro. Quem está esperando há mais tempo é quem
      // corre mais risco de desistir.
      take: 100,
      select: {
        id: true,
        status: true,
        // O remetente hasheado sai daqui para virar contagem de reincidência
        // logo abaixo — e NUNCA para a resposta. Ver `marcarReincidencia`.
        sourceIpHash: true,
        // O hash do token sai daqui pelo MESMO motivo do remetente: ele vira
        // link de acompanhamento em `comLinkDeAcompanhamento` e nunca chega na
        // resposta. Devolvê-lo seria entregar a chave única do comprovante do
        // cliente sem que ela sirva para nada na tela.
        trackingTokenHash: true,
        // Sem o canal, entrega e retirada chegam na fila com a mesma cara e o
        // operador só descobre a diferença depois de aceitar.
        channel: true,
        // A MESA do pedido `DINE_IN` e o hash do QR usado (revisao da onda 1c,
        // M3). Os dois saem daqui para virar `table: { label, qrActive }` em
        // `comMesa` — o hash NUNCA chega na resposta, pelo mesmo motivo do
        // `trackingTokenHash` acima.
        tableId: true,
        tableQrTokenHash: true,
        brandId: true,
        customerName: true,
        customerPhone: true,
        customerNote: true,
        itemsSnapshot: true,
        subtotalCents: true,
        totalCents: true,
        // Entrega: para onde, por quanto e com que confiança. `precisionMeters`
        // alto é o sinal de "ligue para confirmar antes de despachar" — 12 m é
        // a porta, 800 m é o bairro.
        addressLabel: true,
        addressReference: true,
        deliveryFeeCents: true,
        deliveryFeeEstimated: true,
        distanceMeters: true,
        precisionSource: true,
        precisionMeters: true,
        // Sem isto o entregador sai sem saber do troco — o dado existe e nao
        // chegaria em ninguem.
        paymentIntent: true,
        cashTenderedCents: true,
        cashChangeCents: true,
        paymentIntentNote: true,
        // O pedido que nasceu do ticket (so o ja aceito tem): sai daqui para
        // achar a conta para onde o aceite migrou o pago online, em
        // `comPagamentoOnline`, e NUNCA chega na resposta.
        orderId: true,
        createdAt: true,
        expiresAt: true,
        // Sem isto a aba de agendados mostraria pedidos sem dizer PARA QUANDO,
        // que e a unica informacao que distingue um do outro ali.
        scheduledFor: true,
      },
    });

    return this.comLinkDeAcompanhamento(
      this.marcarReincidencia(
        await this.comMesa(
          user.tenantId,
          branchId,
          await this.comMarca(
            user.tenantId,
            branchId,
            await this.comPagamentoOnline(
              user.tenantId,
              branchId,
              // O instante em que o agendado volta para a fila de agora, com
              // o MESMO preparo que acabou de separar as duas filas (D5).
              withPromotesAt(tickets, preparoMinutos),
            ),
          ),
        ),
      ),
      linkDoCliente,
    );
  }

  /**
   * A COBRANCA ONLINE FOI PAGA? (Onda 2, PR S2.)
   *
   * A fila ja dizia a INTENCAO (`paymentIntent`), e a intencao online nao
   * prova dinheiro: a filial que desligou `publicOrderPaymentFirst` recebe na
   * fila o ticket de Pix ainda pendente (o aceite o permite de proposito,
   * porque o QR continua pagavel). Cada ticket ganha `onlinePaid`:
   *
   *   - `true`/`false` na intencao online (Pix ou cartao no link), pela MESMA
   *     regra do pedido aceito (`order-link-payment.ts`): cobranca do trilho
   *     da intencao em PAID/SETTLED, sem devolucao pedida, cobrindo o total;
   *   - `null` nas formas da porta.
   *
   * Com `publicOrderPaymentFirst` ligado (o padrao) o ticket online so entra
   * na fila depois de pago, entao ali ele sempre chega `true`.
   *
   * No maximo duas leituras por PAGINA, com `tenantId` e `branchId` literais;
   * nenhuma sem ticket online. O `orderId` lido para isso sai do objeto aqui.
   */
  private async comPagamentoOnline<
    T extends {
      id: string;
      orderId: string | null;
      paymentIntent: PublicOrderPaymentIntent;
      totalCents: number;
    },
  >(
    tenantId: string,
    branchId: string,
    tickets: readonly T[],
  ): Promise<Array<Omit<T, 'orderId'> & { onlinePaid: boolean | null }>> {
    const pagos = await loadTicketOnlinePaid(
      this.prisma,
      { tenantId, branchId },
      tickets,
    );
    return tickets.map(({ orderId: _orderId, ...ticket }) => {
      void _orderId;
      return { ...ticket, onlinePaid: pagos.get(ticket.id) ?? null };
    });
  }

  /**
   * DE QUAL MESA E O PEDIDO (revisao da onda 1c, M3).
   *
   * A defesa do pedido na mesa contra a FOTO do QR (S-06) tem dois pes: a mesa
   * aberta — que so prova que ALGUEM esta la — e o operador olhando antes da
   * cozinha. Um cartao que dizia "Pedido na mesa · Joao · R$ 64,90" sem dizer
   * se era a Mesa 3 (onde o Joao esta) ou a Mesa 12 (onde esta uma familia)
   * deixava o segundo pe cego: nao havia o que conferir antes de aceitar.
   *
   * Cada ticket ganha `table: { tableId, label, qrActive } | null`:
   *
   *   - `label` e o MESMO rotulo que a loja mostrou ao cliente;
   *   - `qrActive` diz se o QR com que o pedido foi feito AINDA vale. Rotacionar
   *     o QR e o "kill switch" do dono quando a foto dele esta circulando; um
   *     `false` aqui e o sinal de "confirme com a mesa antes de aceitar";
   *   - `null` para retirada/entrega.
   *
   * O HASH DO QR NAO SAI. Ele entra no `select` so para esta conferencia e e
   * removido do objeto aqui — publica-lo seria entregar a identidade da
   * credencial impressa sem que ela sirva para nada na tela.
   *
   * Duas leituras por PAGINA (nao por ticket), so quando ha pedido de mesa na
   * pagina, com `tenantId` e `branchId` literais (gate de isolamento).
   */
  private async comMarca<T extends { brandId: string | null }>(
    tenantId: string,
    branchId: string,
    tickets: readonly T[],
  ) {
    const ids = [
      ...new Set(
        tickets
          .map((ticket) => ticket.brandId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const [brands, slugs] = ids.length
      ? await Promise.all([
          this.prisma.brand.findMany({
            where: { tenantId, branchId, id: { in: ids } },
            select: { id: true, name: true },
          }),
          this.prisma.branchStorefrontSlug.findMany({
            where: {
              tenantId,
              branchId,
              brandId: { in: ids },
              status: StorefrontSlugStatus.ACTIVE,
            },
            select: { brandId: true, slug: true },
          }),
        ])
      : [[], []];
    const nameOf = new Map(brands.map((brand) => [brand.id, brand.name]));
    const slugOf = new Map(slugs.map((row) => [row.brandId, row.slug]));
    return tickets.map((ticket) => ({
      ...ticket,
      brandName: ticket.brandId ? (nameOf.get(ticket.brandId) ?? null) : null,
      // O link de acompanhamento abre na loja que o cliente conhece.
      brandSlug: ticket.brandId ? (slugOf.get(ticket.brandId) ?? null) : null,
    }));
  }

  private async comMesa<
    T extends { tableId: string | null; tableQrTokenHash: string | null },
  >(tenantId: string, branchId: string, tickets: readonly T[]) {
    const tableIds = [
      ...new Set(
        tickets
          .map((ticket) => ticket.tableId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const hashes = [
      ...new Set(
        tickets
          .map((ticket) => ticket.tableQrTokenHash)
          .filter((hash): hash is string => Boolean(hash)),
      ),
    ];
    const [mesas, qrsAtivos] = tableIds.length
      ? await Promise.all([
          this.prisma.restaurantTable.findMany({
            where: { tenantId, branchId, id: { in: tableIds } },
            select: { id: true, code: true, name: true },
          }),
          hashes.length
            ? this.prisma.tableQrToken.findMany({
                where: {
                  tenantId,
                  branchId,
                  tokenHash: { in: hashes },
                  active: true,
                },
                select: { tokenHash: true },
              })
            : Promise.resolve([] as Array<{ tokenHash: string }>),
        ])
      : [[], [] as Array<{ tokenHash: string }>];

    const rotuloPorMesa = new Map(
      mesas.map((mesa) => [
        mesa.id,
        // O MESMO rotulo da loja publica (`resolveTable`) e da tela do QR.
        mesa.name?.trim() || `Mesa ${mesa.code}`,
      ]),
    );
    const ativos = new Set(qrsAtivos.map((qr) => qr.tokenHash));

    return tickets.map(({ tableQrTokenHash, ...resto }) => {
      const label = resto.tableId
        ? rotuloPorMesa.get(resto.tableId)
        : undefined;
      return {
        ...resto,
        table:
          resto.tableId && label !== undefined
            ? {
                tableId: resto.tableId,
                label,
                qrActive: tableQrTokenHash
                  ? ativos.has(tableQrTokenHash)
                  : false,
              }
            : null,
      };
    });
  }

  /**
   * O LINK QUE O OPERADOR NAO TINHA COMO MANDAR.
   *
   * O QUE ESTAVA QUEBRADO. A tela ja monta a mensagem de WhatsApp para avisar o
   * cliente e ja procura um `trackingToken` no cartao da fila — mas o campo
   * nunca existiu na resposta, entao a mensagem saia sem link. Justamente no
   * caso que ela existe para resolver: o cliente que fechou a aba e nao tem
   * mais como acompanhar o proprio pedido.
   *
   * POR QUE ISTO NAO AFROUXA NADA.
   *
   *  - A fila ja e escopada por tenant e filial do JWT e exige `order.view`.
   *    Quem le esta lista ja tem, no mesmo cartao, nome, telefone, endereco e
   *    itens do cliente — o token nao revela nada que nao esteja ali do lado.
   *  - O banco continua guardando so o SHA-256. O token nao e lido de lugar
   *    nenhum: e RECALCULADO do id com o segredo do ambiente, e so sai daqui
   *    quando o hash recalculado bate com o guardado. Ticket antigo, gravado
   *    com token aleatorio antes da derivacao existir, nao bate — e o campo
   *    volta `null`. Mandar um link que abre "pedido nao encontrado" seria pior
   *    que mandar a mensagem sem link.
   *  - Nao ha rota publica nova: o token sai pela MESMA rota autenticada que ja
   *    devolvia o pedido inteiro.
   *
   * O QUE FICOU DE FORA DE PROPOSITO: sessao de suporte. O token vale como
   * comprovante do cliente e, enquanto o ticket esta em revisao, ele TAMBEM
   * cancela o pedido (`POST /t/:token/cancel`) com a assinatura do cliente. Uma
   * sessao de suporte e READ_ONLY por contrato; entregar a ela uma capacidade
   * de escrita — que ainda por cima gravaria a desistencia em nome do cliente —
   * seria furar o proprio recorte pela porta dos fundos.
   */
  private comLinkDeAcompanhamento<
    T extends { id: string; trackingTokenHash?: string | null },
  >(
    tickets: readonly T[],
    linkDoCliente?: (
      ticketId: string,
      trackingTokenHash: string,
    ) => string | null,
  ) {
    return tickets.map(({ trackingTokenHash, ...resto }) => ({
      ...resto,
      /**
       * O token de acompanhamento deste pedido, quando o servidor consegue
       * reconstrui-lo. `null` e resposta legitima e a tela ja a trata.
       */
      trackingToken:
        linkDoCliente && trackingTokenHash
          ? linkDoCliente(resto.id, trackingTokenHash)
          : null,
    }));
  }

  /**
   * A partir de que instante um agendado ja conta como "de agora".
   *
   * E `agora + preparo maximo da filial`: o ticket aparece na fila com tempo de
   * ser preparado ate a hora prometida. Filial sem a configuracao cai em 40 min,
   * o mesmo default que o cabecalho da loja ja mostra ao cliente — divergir aqui
   * faria a tela prometer um tempo e a fila trabalhar com outro.
   */
  private async instanteDePromocao(
    tenantId: string,
    branchId: string,
  ): Promise<{ instante: Date; preparoMinutos: number }> {
    const preparo = await this.minutosDePreparo(tenantId, branchId);
    return {
      instante: new Date(Date.now() + preparo * 60_000),
      preparoMinutos: preparo,
    };
  }

  /**
   * O preparo maximo declarado pela filial, com o MESMO default (40) que o
   * cabecalho da loja mostra ao cliente. Um leitor so para os dois usos: a
   * promocao do agendado e a barreira do aceite precisam concordar, senao o
   * ticket some da fila e continua sendo recusado no clique.
   */
  private async minutosDePreparo(
    tenantId: string,
    branchId: string,
  ): Promise<number> {
    return (await this.faixaDePreparo(tenantId, branchId)).max;
  }

  /**
   * A FAIXA INTEIRA de preparo da filial — as duas pontas do "20 a 40 min".
   *
   * Os defaults sao os MESMOS do cabecalho da loja (`public-store.controller`)
   * e do acompanhamento: uma filial sem linha de configuracao promete 20-40 na
   * vitrine, e congelar 0-40 no aceite faria a janela do comprovante contradizer
   * a da tela em que o cliente comprou.
   */
  private async faixaDePreparo(
    tenantId: string,
    branchId: string,
  ): Promise<{ min: number; max: number }> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: {
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
      },
    });
    return {
      min: settings?.publicStorePrepMinutesMin ?? 20,
      max: settings?.publicStorePrepMinutesMax ?? 40,
    };
  }

  /**
   * O SINAL DE REINCIDENCIA QUE O BANCO JA GUARDAVA E NINGUEM LIA.
   *
   * `sourceIpHash` era escrito em todo ticket desde o primeiro dia, e as unicas
   * outras ocorrencias dele no repositorio eram a coluna no schema e um
   * fixture de teste. O comentario do schema prometia "permite bloquear
   * repetidor sem guardar o endereco" — e nao havia bloqueio, contagem nem
   * aviso. O unico sinal de reincidencia que o sistema coleta morria no banco.
   *
   * O QUE ISTO MUDA NA MESA DO OPERADOR. Ele recebe a fila ordenada por tempo e
   * nao tem NADA para separar trote de pedido real: telefone nao e verificado,
   * nao ha historico, nao ha score. Duas contagens — quantos vieram do mesmo
   * remetente e quantos do mesmo telefone na ultima hora — sao a maior melhora
   * de decisao por menor esforco do plano inteiro, e nao recusam nada sozinhas.
   *
   * MARCA, NAO BARRA. Familia que pede duas vezes, escritorio e wi-fi
   * compartilhado caem no mesmo balde; recusa automatica aqui puniria cliente
   * honesto de forma invisivel. Quem decide continua sendo quem esta olhando.
   *
   * O HASH NAO SAI NA RESPOSTA. Ele entra so como numero: devolve-lo daria a
   * qualquer operador um identificador estavel de dispositivo, que e
   * exatamente o dado que hashear existiu para nao expor.
   */
  private marcarReincidencia<
    T extends {
      sourceIpHash: string | null;
      customerPhone: string | null;
      createdAt: Date;
    },
  >(tickets: readonly T[]) {
    const umaHoraAtras = Date.now() - 3_600_000;
    const recentes = tickets.filter(
      (ticket) => ticket.createdAt.getTime() >= umaHoraAtras,
    );
    const porRemetente = new Map<string, number>();
    const porTelefone = new Map<string, number>();
    for (const ticket of recentes) {
      if (ticket.sourceIpHash) {
        porRemetente.set(
          ticket.sourceIpHash,
          (porRemetente.get(ticket.sourceIpHash) ?? 0) + 1,
        );
      }
      if (ticket.customerPhone) {
        porTelefone.set(
          ticket.customerPhone,
          (porTelefone.get(ticket.customerPhone) ?? 0) + 1,
        );
      }
    }

    return tickets.map(({ sourceIpHash, ...resto }) => ({
      ...resto,
      /** Quantos pedidos vieram do mesmo remetente na ultima hora, este incluso. */
      repeatFromSender: sourceIpHash
        ? (porRemetente.get(sourceIpHash) ?? 0)
        : 0,
      /** O mesmo, pelo telefone informado — pega quem troca de rede. */
      repeatFromPhone: resto.customerPhone
        ? (porTelefone.get(resto.customerPhone) ?? 0)
        : 0,
    }));
  }

  /**
   * Aceita o ticket e materializa o pedido.
   *
   * O preço é RECONFERIDO contra o cardápio vigente. O snapshot registra o que
   * o cliente viu; entre aquele instante e o aceite o gerente pode ter mudado o
   * preço ou esgotado o item. Cobrar o valor antigo seria prejuízo silencioso;
   * cobrar o novo sem avisar seria surpresa para o cliente. Então divergência
   * bloqueia e devolve a diferença para o operador decidir.
   */
  async accept(user: JwtPayload, ticketId: string) {
    return this.aceitarTicket(
      user.tenantId,
      this.requireBranch(user),
      ticketId,
      user.sub,
    );
  }

  /**
   * O PEDIDO PAGO CHEGA A LOJA — e este e o unico caminho por onde ele chega.
   *
   * Chamado pelo hub quando `PaymentChargesService` prova, consultando o
   * provedor, que a cobranca do ticket foi paga — e pela varredura de reparo
   * (`PublicOrderExpiryService.releaseStrandedPaid`), que passa por aqui tanto
   * o ticket retido cuja cobranca ja esta paga quanto o ticket liberado cujo
   * efeito ficou pendente. Ate aqui o pedido nao existia para a loja: fora da
   * fila, sem aviso, sem aceite automatico. Ver
   * `BranchSettings.publicOrderPaymentFirst`.
   *
   * QUATRO GARANTIAS, e cada uma paga por um defeito concreto:
   *
   * 1. CAS EM `releasedToStoreAt: null`. A mesma liquidacao chega por webhook e
   *    por varredura, e as duas passam por aqui — sem o CAS o operador
   *    receberia dois avisos do mesmo pedido, e o aceite automatico rodaria
   *    duas vezes. `updateMany` devolve a CONTAGEM, entao quem venceu sabe que
   *    venceu; quem perdeu nao repete a liberacao.
   *
   * 2. `status: PENDING_REVIEW` NO MESMO `where`. Um ticket que expirou, que o
   *    cliente cancelou ou que ja foi decidido nao pode voltar para a fila
   *    porque o dinheiro chegou atrasado. Esse dinheiro e conciliacao —
   *    `esperandoDecisaoHumana` no servico de cobrancas ja o separa —, e nao
   *    comida. E e por isso que a expiracao do ticket retido nao precisa saber
   *    que a retencao existe: ela move o status, e mover o status fecha esta
   *    porta.
   *
   * 3. O AVISO E O AUTOMATICO SO DEPOIS DA ESCRITA. Na ordem inversa, uma falha
   *    na escrita deixaria o operador com um aviso de pedido que nao esta na
   *    fila — e duas vezes assim ele para de olhar o aviso.
   *
   * 4. O EFEITO NAO SE PERDE ENTRE O COMMIT E O AVISO. Ate 02/09/2026 o CAS
   *    commitava sozinho e a auditoria, o aviso e o automatico vinham em
   *    awaits separados; uma falha entre os dois (pool esgotado no rush, pod
   *    reiniciado no deploy) era definitiva — a proxima chamada casava zero
   *    linhas e saia em silencio, e a varredura de reparo so procurava
   *    `releasedToStoreAt IS NULL` (auditoria de 01/09/2026, CACE-DL-02). Agora
   *    o CAS grava JUNTO um marcador de efeito pendente
   *    (`releaseEffectsPendingAt`) e a auditoria, na mesma transacao; o
   *    marcador so e limpo depois de o aviso sair e o automatico ser tentado.
   *    Quem perde o CAS nao sai mais mudo: se o marcador esta la ha mais que a
   *    carencia, e ele quem entrega o efeito — seja o webhook reentregue, seja
   *    a varredura. O aviso passa a ser AO MENOS UMA VEZ; o aceite continua NO
   *    MAXIMO UMA VEZ, pelo CAS de `status` do proprio aceite.
   */
  async releaseAfterPayment(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
  }): Promise<void> {
    const { tenantId, branchId, ticketId } = input;
    const agora = new Date();
    const venceu = await this.prisma.$transaction(async (tx) => {
      const liberados = await tx.publicOrderTicket.updateMany({
        where: {
          tenantId,
          branchId,
          id: ticketId,
          status: PublicOrderTicketStatus.PENDING_REVIEW,
          releasedToStoreAt: null,
        },
        // Os dois instantes no MESMO statement: nao existe estado em que a
        // liberacao commitou sem que o efeito dela conste como pendente.
        data: { releasedToStoreAt: agora, releaseEffectsPendingAt: agora },
      });
      // Zero linhas e o caso COMUM, e nao um erro: pedido que nunca foi
      // retido (a filial nao exige pagar antes), segunda notificacao da mesma
      // cobranca, ticket ja decidido. Nenhum deles merece log — mas o segundo
      // pode ter um efeito pendente a entregar, e isso e decidido abaixo.
      if (liberados.count === 0) return false;

      const ticket = await tx.publicOrderTicket.findFirst({
        where: { tenantId, branchId, id: ticketId },
        select: { totalCents: true },
      });
      // A auditoria commita COM a liberacao. Fora da transacao ela era o
      // primeiro efeito a se perder, e o unico rastro de que o dinheiro
      // entrou e a loja foi (ou nao) avisada.
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId: null,
        action: 'public_order.released_after_payment',
        entity: 'PublicOrderTicket',
        entityId: ticketId,
        metadata: { totalCents: ticket?.totalCents ?? null },
      });
      return true;
    });

    await this.entregarEfeitosDaLiberacao(
      tenantId,
      branchId,
      ticketId,
      // Quem venceu o CAS entrega agora. Quem perdeu so entrega se o marcador
      // ja passou da carencia: antes disso a entrega sincrona do vencedor
      // ainda pode estar em voo noutro processo, e dois avisos do mesmo
      // pedido e como o operador aprende a ignorar o aviso.
      venceu ? 0 : PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS,
    );
  }

  /**
   * OS EFEITOS DA LIBERACAO — o aviso em tempo real e o aceite automatico —
   * entregues de forma REENTRANTE.
   *
   * Le o marcador gravado pelo CAS e so faz alguma coisa enquanto ele existe.
   * Nulo e o caso comum: ticket que nunca foi retido (o aviso saiu no proprio
   * `create`) ou efeito ja entregue. Ticket que deixou de estar na fila (o
   * operador aceitou a mao na janela do crash, expirou, foi cancelado) tem o
   * marcador limpo SEM aviso: "PEDIDO NOVO" de um pedido que ja esta na
   * cozinha e pedido dobrado.
   *
   * O marcador e limpo DEPOIS dos efeitos, nunca antes. Limpar antes e
   * recriar o buraco que o marcador fecha; limpar depois custa, no pior caso,
   * um aviso repetido — que e o lado certo para errar.
   */
  private async entregarEfeitosDaLiberacao(
    tenantId: string,
    branchId: string,
    ticketId: string,
    carenciaMs: number,
  ): Promise<void> {
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: { tenantId, branchId, id: ticketId },
      select: {
        id: true,
        status: true,
        totalCents: true,
        scheduledFor: true,
        expiresAt: true,
        releaseEffectsPendingAt: true,
      },
    });
    if (!ticket?.releaseEffectsPendingAt) return;
    if (ticket.releaseEffectsPendingAt.getTime() > Date.now() - carenciaMs) {
      return;
    }
    if (
      ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW ||
      ticket.expiresAt.getTime() <= Date.now()
    ) {
      await this.concluirEfeitosDaLiberacao(tenantId, branchId, ticketId);
      return;
    }

    /*
     * O MESMO EVENTO DE SEMPRE (`public_order.received`), e nao um novo.
     *
     * Para a loja este e o instante em que o pedido chegou — nao interessa que
     * ele estava gravado ha dois minutos esperando um Pix. Um evento proprio
     * obrigaria toda tela, som e contador a aprender um segundo nome para a
     * mesma coisa, e o primeiro que esquecesse ficaria mudo justamente nos
     * pedidos pagos.
     */
    this.realtime.emitToBranch(tenantId, branchId, 'public_order.received', {
      ticketId: ticket.id,
      totalCents: ticket.totalCents,
    });

    /*
     * O AUTOMATICO DO PEDIDO RETIDO RODA AQUI — e so aqui.
     *
     * `PublicOrderService.create` o pula quando o ticket nasce retido. Se ele
     * nao rodasse tambem neste ponto, a loja que ligou o aceite automatico
     * passaria a ter fila humana APENAS nos pedidos pagos antecipadamente, sem
     * entender por que — o recurso pelo qual ela optou desligado exatamente nos
     * pedidos mais seguros que ela recebe.
     *
     * O agendado continua fora, pela mesma razao do outro caminho: aceitar
     * agora um pedido para sabado abriria comanda e baixaria estoque hoje.
     */
    if (!ticket.scheduledFor) {
      await this.aceitarAutomaticamente(tenantId, branchId, ticket.id);
    }

    await this.concluirEfeitosDaLiberacao(tenantId, branchId, ticketId);
  }

  private async concluirEfeitosDaLiberacao(
    tenantId: string,
    branchId: string,
    ticketId: string,
  ): Promise<void> {
    await this.prisma.publicOrderTicket.updateMany({
      where: {
        tenantId,
        branchId,
        id: ticketId,
        releaseEffectsPendingAt: { not: null },
      },
      data: { releaseEffectsPendingAt: null },
    });
  }

  /**
   * ACEITE AUTOMÁTICO — o que o sistema faz sozinho quando a loja pediu.
   *
   * Faz EXATAMENTE o que o clique humano faz, chamando o mesmo caminho. Não há
   * estado novo, não há atalho: as mesmas travas de preço divergente, de item
   * esgotado e de prazo vencido continuam valendo. Aceite automático que pulasse
   * validação seria uma segunda porta para o pedido entrar, e duas portas para
   * a mesma coisa divergem na primeira correção feita só numa delas.
   *
   * Falha aqui NÃO derruba o pedido: o ticket fica na fila esperando revisão
   * humana, que é o comportamento de sempre. O motivo vai para o log com o
   * ticket nomeado — se o preço mudou no meio do caminho, alguém precisa
   * decidir, e decidir não é trabalho de rotina automática.
   */
  async aceitarAutomaticamente(
    tenantId: string,
    branchId: string,
    ticketId: string,
  ): Promise<boolean> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: {
        publicOrderAutoAccept: true,
        publicOrderAutoAcceptHourlyCap: true,
        publicOrderAutoAcceptDelivery: true,
      },
    });
    if (!settings?.publicOrderAutoAccept) return false;

    /*
     * A MESA NUNCA E ACEITA SOZINHA (Loja App v5, D5/S-06 (2)). O pedido pelo
     * QR e o unico do link em que a comida vai para uma MESA fisica sem que
     * ninguem da casa tenha visto o cliente; o operador olhar antes de a
     * cozinha comecar e a segunda prova de presenca, depois da sessao aberta.
     * Decidido AQUI, e nao so em `PublicOrderService.create`: a liberacao
     * pos-pagamento e a varredura de reparo chamam este metodo sem passar por
     * la. Cai para a fila humana, como o teto e o reincidente.
     */
    const alvo = await this.prisma.publicOrderTicket.findFirst({
      where: { tenantId, branchId, id: ticketId },
      select: {
        id: true,
        channel: true,
        orderId: true,
        paymentIntent: true,
        totalCents: true,
      },
    });
    // Sem ticket nao ha o que aceitar. Antes isto seguia ate `aceitarTicket`,
    // que recusava; com a regra da entrega logo abaixo, "nao sei o canal" nao
    // pode passar por nenhuma das duas guardas.
    if (!alvo) return false;
    if (alvo.channel === OrderChannel.DINE_IN) {
      this.logger.log(
        JSON.stringify({
          event: 'public_order_auto_accept_table_skipped',
          ticketRef: ticketId,
          consequencia: 'pedido na mesa aguarda aceite humano, por regra',
        }),
      );
      return false;
    }

    /*
     * A ENTREGA SO E ACEITA SOZINHA NO NIVEL QUE A LOJA ESCOLHEU (22/11/2026).
     *
     * Ate aqui a entrega nunca chegava a este metodo com o automatico ligado:
     * o painel recusava as duas chaves juntas, porque entrega automatica e a
     * unica combinacao em que um pedido falso manda comida E entregador para
     * a rua sem ninguem olhar. O dono pediu a escolha, e ela tem tres niveis
     * (`BranchSettings.publicOrderAutoAcceptDelivery`):
     *
     *  - OFF (padrao): entrega sempre espera alguem. Loja que ja tinha o
     *    automatico na retirada e liga a entrega continua conferindo entrega.
     *  - PAID_ONLINE: so a entrega com DINHEIRO PROVADO. Nao basta a intencao
     *    ser Pix ou cartao online: a prova e a cobranca paga no valor do
     *    pedido (`loadTicketOnlinePaid`, a mesma leitura da fila). Hoje o
     *    pedido online so chega aqui depois da liquidacao, mas este metodo
     *    tambem e chamado pela varredura de reparo, e "so chega pago" e uma
     *    regra de OUTRO arquivo: aqui o dinheiro e conferido de novo.
     *  - ALL: toda entrega, inclusive dinheiro e cartao na porta.
     *
     * Valor fora da lista (coluna lida por um servidor mais velho que a
     * migracao, por exemplo) cai em OFF: na duvida, alguem olha.
     *
     * Decidido AQUI pela mesma razao da mesa: a liberacao pos-pagamento e a
     * varredura chamam este metodo sem passar por `PublicOrderService.create`.
     * Teto por hora e remetente reincidente, logo abaixo, valem nos tres
     * niveis.
     */
    if (alvo.channel === OrderChannel.DELIVERY) {
      const nivel = settings.publicOrderAutoAcceptDelivery;
      let liberada = nivel === 'ALL';
      if (nivel === 'PAID_ONLINE') {
        const pagos = await loadTicketOnlinePaid(
          this.prisma,
          { tenantId, branchId },
          [alvo],
        );
        liberada = pagos.get(alvo.id) === true;
      }
      if (!liberada) {
        this.logger.log(
          JSON.stringify({
            event: 'public_order_auto_accept_delivery_skipped',
            ticketRef: ticketId,
            nivel: nivel === 'PAID_ONLINE' ? nivel : 'OFF',
            consequencia: 'entrega aguarda aceite humano, por escolha da loja',
          }),
        );
        return false;
      }
    }

    /*
     * TETO PROPRIO DO CAMINHO AUTOMATICO, mais baixo que o da fila humana.
     *
     * Sem ele o unico freio agregado era o mesmo do caminho humano — e o dano
     * e muito maior aqui, porque nao ha olho nenhum entre o trote e a
     * producao. Cada ticket falso vira `Order` + comanda + conta + baixa de
     * estoque + impressao, e a baixa de estoque passa por
     * `autoMarkProductUnavailableWithoutStock`: um trote pode apagar produto do
     * cardapio de quem esta sentado na mesa.
     *
     * QUANDO O TETO FECHA O TICKET NAO E RECUSADO — ele CAI PARA A FILA
     * HUMANA. Recusar sozinho e a unica coisa que este sistema nunca faz:
     * recusa automatica e decidir perder cliente sem ninguem olhar.
     */
    const teto = settings.publicOrderAutoAcceptHourlyCap;
    if (teto > 0) {
      const aceitosNaHora = await this.prisma.publicOrderTicket.count({
        where: {
          tenantId,
          branchId,
          status: PublicOrderTicketStatus.ACCEPTED,
          reviewedBy: AUTOR_AUTOMATICO,
          // A mesa fica FORA da contagem (S-06 (2)): ela nunca passa pelo
          // automatico, e um ticket de mesa aceito com este autor por algum
          // caminho futuro nao pode consumir a vaga de um pedido de retirada.
          channel: { not: OrderChannel.DINE_IN },
          updatedAt: { gte: new Date(Date.now() - 3_600_000) },
        },
      });
      if (aceitosNaHora >= teto) {
        this.logger.warn(
          JSON.stringify({
            event: 'public_order_auto_accept_capped',
            ticketRef: ticketId,
            aceitosNaHora,
            teto,
            consequencia: 'o pedido segue na fila aguardando aceite humano',
          }),
        );
        return false;
      }
    }

    /*
     * REINCIDENTE NAO PASSA PELO AUTOMATICO — AF4(b), na forma que nao pune
     * cliente honesto.
     *
     * O plano previa "teto por remetente que derruba para revisao humana". Na
     * pratica TODO ticket ja nasce em revisao humana; o que o teto por
     * remetente muda de verdade e o unico caminho que dispensa o olho: o
     * autoaceite. Entao a trava e aqui.
     *
     * A ASSIMETRIA E DELIBERADA. Barrar um remetente com 4xx puniria a
     * familia que pede duas vezes, o escritorio e o wi-fi compartilhado — e o
     * falso positivo seria INVISIVEL: o cliente some e a loja nunca fica
     * sabendo. Tirar o automatico dele custa alguns segundos de espera e um
     * clique do operador, que ja tem a contagem de reincidencia na fila para
     * decidir. Erro barato de um lado, caro do outro.
     */
    const doMesmoRemetente = await this.contarDoMesmoRemetente(
      tenantId,
      branchId,
      ticketId,
    );
    if (doMesmoRemetente > LIMITE_REINCIDENCIA_AUTOMATICA) {
      this.logger.warn(
        JSON.stringify({
          event: 'public_order_auto_accept_repeat_sender',
          ticketRef: ticketId,
          doMesmoRemetente,
          limite: LIMITE_REINCIDENCIA_AUTOMATICA,
          consequencia: 'o pedido segue na fila aguardando aceite humano',
        }),
      );
      return false;
    }

    try {
      await this.aceitarTicket(tenantId, branchId, ticketId, AUTOR_AUTOMATICO);
      return true;
    } catch (erro) {
      this.logger.warn(
        JSON.stringify({
          event: 'public_order_auto_accept_failed',
          ticketRef: ticketId,
          motivo: erro instanceof Error ? erro.message : 'desconhecido',
          consequencia: 'o pedido segue na fila aguardando aceite manual',
        }),
      );
      return false;
    }
  }

  /**
   * O CARTAO NAO PASSOU — o ticket morre aqui, e nao na fila do operador.
   *
   * POR QUE E UMA RECUSA, e nao "deixa pendente". O cliente acabou de ler
   * "cartao recusado" e vai tentar de novo; a segunda tentativa nasce com outro
   * `clientRequestId` e vira outro ticket. Se o primeiro ficasse na fila, a
   * loja veria DOIS pedidos identicos e nao teria como saber qual deles tem
   * dinheiro — e o que ela nao pode aceitar (o aceite exige cobranca paga)
   * ficaria la ate expirar, contando contra os tetos por hora e por remetente,
   * ou seja, punindo o cliente honesto que insistiu.
   *
   * ELA E AUTOMATICA, e essa e a UNICA recusa automatica deste sistema — a
   * regra "recusar sozinho e decidir perder cliente sem ninguem olhar" continua
   * valendo em todo lugar, e nao ha excecao aqui: quem recusou foi o EMISSOR do
   * cartao. O sistema so registra o fato, com o motivo em portugues e sem
   * repetir o texto do provedor (a bandeira pede para nao repassar, e o texto
   * ajudaria quem esta testando cartao roubado).
   *
   * SEM INTENCAO DE ESTORNO: nao houve captura. A cobranca ja esta `FAILED`, e
   * `createForPublicOrderWithin` so tranca linhas PENDING/PAID/SETTLED — chamar
   * aqui criaria uma intencao que o worker fecharia como NOT_CAPTURED depois de
   * ir ate o provedor perguntar o que ja sabemos.
   */
  async recusarPorCartaoNaoAutorizado(
    tenantId: string,
    branchId: string,
    ticketId: string,
  ): Promise<void> {
    await this.recusarPorPagamento(
      tenantId,
      branchId,
      ticketId,
      // NEUTRO de proposito (revisao de pagamento da R3, m4): desde o P0 de
      // 02/10 este caminho tambem recebe a recusa do PROVEDOR na criacao
      // (valor, CPF, e-mail), e "nao autorizado pelo emissor" era falso nesses
      // casos — e e o motivo que o acompanhamento mostra ao cliente.
      'Pagamento com cartão recusado. Nada foi cobrado.',
      AUTOR_RECUSA_CARTAO,
    );
  }

  async recusarPorContaPagamentoIncompativel(
    tenantId: string,
    branchId: string,
    ticketId: string,
    chargeId: string,
    refusal: 'ACCOUNT_MISMATCH' | 'METHOD_UNRESOLVED' = 'ACCOUNT_MISMATCH',
  ): Promise<boolean> {
    const methodUnresolved = refusal === 'METHOD_UNRESOLVED';
    const source = methodUnresolved
      ? 'payment-method-unresolved'
      : 'payment-account-mismatch';
    const chargeGuard: Prisma.PublicOrderTicketWhereInput = {
      paymentCharges: {
        some: {
          tenantId,
          branchId,
          id: chargeId,
          status: 'FAILED',
          providerChargeId: null,
          paidAt: null,
          settleError: methodUnresolved
            ? PAYMENT_METHOD_UNRESOLVED_MARKER
            : PAYMENT_ACCOUNT_MISMATCH_MARKER,
          ...(methodUnresolved ? { rail: 'CARD' as const } : {}),
        },
        none: { status: { in: ['PENDING', 'PAID', 'SETTLED', 'DISPUTED'] } },
      },
    };
    let rejectedNow = false;
    const notify = () => {
      if (rejectedNow) {
        this.realtime.emitToBranch(
          tenantId,
          branchId,
          'public_order.rejected',
          {
            ticketId,
          },
        );
      }
    };
    const inheritedAfterCommit = this.prisma.deferAfterCommitIfActive(notify);
    const result = await this.prisma.$transaction(async (tx) => {
      // Match acceptance/cancellation lock order: ticket, then its charges.
      // A relational UPDATE alone can keep the old payment snapshot while
      // waiting for the ticket lock. Read the guard in a NEW statement after
      // these locks, so a payment committed during the wait wins.
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "PublicOrderTicket"
        WHERE "tenantId" = ${tenantId}
          AND "branchId" = ${branchId}
          AND "id" = ${ticketId}
        FOR UPDATE
      `);
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "PaymentCharge"
        WHERE "tenantId" = ${tenantId}
          AND "branchId" = ${branchId}
          AND "publicOrderTicketId" = ${ticketId}
        ORDER BY "createdAt", "id"
        FOR UPDATE
      `);
      rejectedNow = await this.recusarPorPagamento(
        tenantId,
        branchId,
        ticketId,
        methodUnresolved
          ? 'Pagamento não criado: meio de pagamento não reconhecido pelo provedor'
          : 'Pagamento não criado por incompatibilidade da conta de recebimento',
        source,
        chargeGuard,
        tx,
      );
      if (rejectedNow) return true;
      // A durable replay of this refusal is terminal. A lost CAS caused by a
      // payment or another ticket decision is not proof of a failed payment.
      const previous = await tx.publicOrderTicket.findFirst({
        where: {
          ...chargeGuard,
          tenantId,
          branchId,
          id: ticketId,
          status: PublicOrderTicketStatus.REJECTED,
          reviewedBy: source,
        },
        select: { id: true },
      });
      return previous !== null;
    });
    if (!inheritedAfterCommit) notify();
    return result;
  }

  private async recusarPorPagamento(
    tenantId: string,
    branchId: string,
    ticketId: string,
    motivo: string,
    source: string,
    chargeGuard: Prisma.PublicOrderTicketWhereInput = {},
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const recusado = await (tx ?? this.prisma).publicOrderTicket.updateMany({
      where: {
        ...chargeGuard,
        tenantId,
        branchId,
        id: ticketId,
        // CAS: se um operador aceitou entre a cobranca e esta linha, quem
        // mandou foi ele. O aceite dele ja teria batido na trava de cobranca
        // paga, entao na pratica isto so protege contra a expiracao.
        status: PublicOrderTicketStatus.PENDING_REVIEW,
      },
      data: {
        status: PublicOrderTicketStatus.REJECTED,
        rejectReason: motivo,
        reviewedBy: source,
        reviewedAt: new Date(),
      },
    });
    if (recusado.count === 0) return false;

    const audit = {
      tenantId,
      branchId,
      userId: null,
      action: 'public_order.rejected',
      entity: 'PublicOrderTicket',
      entityId: ticketId,
      metadata: { reason: motivo, source },
    };
    if (tx) await this.audit.createWithin(tx, audit);
    else await this.audit.create(audit);
    const event = {
      tenantId,
      branchId,
      aggregateType: 'PublicOrderTicket',
      aggregateId: ticketId,
      eventType: 'public_order.rejected',
      payload: {
        ticketId,
        status: PublicOrderTicketStatus.REJECTED,
        reason: motivo,
      },
      metadata: {
        source:
          source === AUTOR_RECUSA_CARTAO
            ? 'PublicOrderInboxService.cardDeclined'
            : source === 'payment-method-unresolved'
              ? 'PublicOrderInboxService.paymentMethodUnresolved'
              : 'PublicOrderInboxService.paymentAccountMismatch',
      },
    };
    if (tx) await this.events.appendWithin(tx, event);
    else {
      await this.events.append(event);
      this.realtime.emitToBranch(tenantId, branchId, 'public_order.rejected', {
        ticketId,
      });
    }
    return true;
  }

  /**
   * Quantos pedidos vieram do MESMO remetente na ultima hora, este incluso.
   *
   * Le `sourceIpHash` — o unico sinal de reincidencia que o sistema coleta, e
   * que ficou anos sendo gravado sem ninguem ler. O hash nao sai deste metodo:
   * ele entra na consulta e o que volta e um numero.
   *
   * Ticket sem remetente (linha antiga, anterior ao campo) devolve 1: tratar
   * ausencia como reincidencia barraria o automatico de toda a base historica
   * de uma vez.
   */
  private async contarDoMesmoRemetente(
    tenantId: string,
    branchId: string,
    ticketId: string,
  ): Promise<number> {
    const alvo = await this.prisma.publicOrderTicket.findFirst({
      where: { tenantId, branchId, id: ticketId },
      select: { sourceIpHash: true },
    });
    if (!alvo?.sourceIpHash) return 1;

    return this.prisma.publicOrderTicket.count({
      where: {
        tenantId,
        branchId,
        sourceIpHash: alvo.sourceIpHash,
        createdAt: { gte: new Date(Date.now() - 3_600_000) },
        // Mesmo filtro dos tetos: trote que o operador ja recusou nao marca
        // ninguem como reincidente pelo resto da hora.
        status: {
          in: [
            PublicOrderTicketStatus.PENDING_REVIEW,
            PublicOrderTicketStatus.ACCEPTED,
          ],
        },
      },
    });
  }

  private async aceitarTicket(
    tenantId: string,
    branchId: string,
    ticketId: string,
    revisorId: string,
  ) {
    /*
     * O ator sintetizado precisa carregar a FILIAL, e nao so o tenant: o
     * caminho adiante (`DirectOrderService`, auditoria) chama `requireBranch`, e
     * um payload sem `branchId` derruba o aceite com "usuario sem filial ativa"
     * — inclusive o aceite humano, que passa por aqui agora. Foi o que a suite
     * de integracao pegou no primeiro minuto.
     */
    const user = { tenantId, branchId, sub: revisorId } as JwtPayload;
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: { tenantId: user.tenantId, branchId, id: ticketId },
      select: {
        id: true,
        status: true,
        // O prazo entra na LEITURA porque ele é condição de aceite, não
        // decoração da fila: sem esta coluna aqui, a única coisa entre um
        // ticket de seis dias e a cozinha seria um job assíncrono.
        expiresAt: true,
        // Entra no aceite porque e CONDICAO dele, e nao decoracao da aba: sem
        // esta coluna aqui, aceitar um agendado de sabado numa sexta abriria
        // comanda e baixaria estoque com um dia de antecedencia.
        scheduledFor: true,
        channel: true,
        // A MESA do ticket `DINE_IN` (Loja App v5, D5): o aceite procura a
        // sessao ABERTA dela e pendura o pedido na conta da mesa.
        tableId: true,
        tableSessionId: true,
        // QUANDO o pedido nasceu: a sessao aberta que recebe o pedido de mesa
        // tem de ser ANTERIOR a ele (revisao da onda 1c, M2) — uma sessao
        // aberta depois e de outro atendimento. Ver `aceitarNaMesa`.
        createdAt: true,
        customerName: true,
        customerPhone: true,
        customerNote: true,
        itemsSnapshot: true,
        totalCents: true,
        addressLabel: true,
        addressDistrict: true,
        latitude: true,
        longitude: true,
        distanceMeters: true,
        deliveryFeeCents: true,
        /*
         * O CUPOM ATRAVESSA O ACEITE (E1, 02/09/2026). Ate aqui o `select` nao
         * lia `discountCents` nem `couponId`: o pedido interno nascia sem
         * desconto (a conta cobrava R$ 20 a mais do que o cliente viu e pagou)
         * e `redeemOnAccept` nunca era chamado (cupom com teto de 50 valia
         * infinitas vezes, e a cota por telefone nunca disparava). Ver
         * `debitarCupom` e a conferencia de total dentro da transacao.
         */
        discountCents: true,
        couponId: true,
        /*
         * A INTENCAO DE PAGAMENTO MORRIA AQUI.
         *
         * A fila do operador ja lia estes tres campos; o `select` do ACEITE
         * nao. O troco que o servidor calculou e congelou — justamente para o
         * entregador nao ser pego de surpresa na porta — nao chegava a
         * `DeliveryOrder`, e o operador re-selecionava o metodo na liquidacao.
         * O dado existia, era exibido uma vez, e sumia no unico momento em que
         * precisava atravessar.
         */
        paymentIntent: true,
        cashTenderedCents: true,
        cashChangeCents: true,
        // A retencao por pagamento. Ver o `ConflictException` logo abaixo.
        releasedToStoreAt: true,
      },
    });

    if (!ticket) throw new NotFoundException('Pedido nao encontrado');
    if (ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW) {
      // Atalho barato para o caso comum (duplo-clique, F5, ticket já revisado
      // ontem): evita abrir transação para nada. NÃO é a garantia — esta
      // leitura é advisory e fica a um instante de distância da escrita. Quem
      // decide quem venceu é o CAS lá embaixo, dentro da transação.
      throw new ConflictException('Este pedido ja foi revisado');
    }

    /*
     * PEDIDO RETIDO NAO SE ACEITA — nem pelo id, nem por engano.
     *
     * A fila ja nao o mostra, e a fila nao e a garantia: esta rota aceita um id
     * qualquer, e um id sobrevive num link aberto, num histórico de navegacao e
     * numa aba que ficou de ontem. Sem esta recusa, bastaria alcancar o id para
     * transformar em comida um pedido que ninguem pagou — que e exatamente o
     * furo que a retencao existe para fechar.
     *
     * A mensagem diz o ESTADO e nao a configuracao: quem lê e o operador, e ele
     * precisa saber que o dinheiro ainda nao entrou, nao que a filial tem uma
     * coluna ligada. Ela tambem nao manda esperar para sempre — o pedido
     * aparece sozinho na fila quando o pagamento cair.
     */
    if (ticket.releasedToStoreAt === null) {
      throw new ConflictException(
        'Este pedido ainda nao foi pago. Ele entra na fila assim que o ' +
          'pagamento for confirmado.',
      );
    }

    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config?.get(key),
    );
    if (ticket.channel === OrderChannel.DELIVERY && !release.PUBLIC_DELIVERY) {
      // Ticket legado nao atravessa a parede DL-01: a checagem ocorre antes de
      // turno, cardapio, roteador, DirectOrder e qualquer escrita.
      throw new ConflictException('Entrega indisponivel neste momento');
    }
    const onlineRail =
      ticket.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE
        ? PaymentChargeRail.PIX
        : ticket.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE
          ? PaymentChargeRail.CARD
          : null;
    const onlineReleaseEnabled =
      ticket.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE
        ? release.PUBLIC_PIX_ONLINE
        : ticket.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE
          ? release.PUBLIC_CARD_ONLINE
          : true;
    const requiresPaidOnlineClaim = Boolean(
      onlineRail &&
      (!onlineReleaseEnabled ||
        ticket.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE),
    );
    let paidOnlineChargeCount: number | null = null;
    if (onlineRail && !onlineReleaseEnabled) {
      // A parede impede NOVA emissao, mas nao pode transformar dinheiro ja
      // pago em ticket eterno. So atravessa o drain quando o journal do
      // provedor prova PAID/SETTLED; intent PENDING continua sem comida.
      paidOnlineChargeCount = await this.prisma.paymentCharge.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          publicOrderTicketId: ticketId,
          rail: onlineRail,
          status: { in: ['PAID', 'SETTLED'] },
        },
      });
      if (paidOnlineChargeCount === 0) {
        throw new ConflictException(
          ticket.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE
            ? 'Pix online indisponivel neste momento'
            : 'Cartao online indisponivel neste momento',
        );
      }
    }
    if (ticket.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE) {
      /*
       * CARTAO SO VIRA COMIDA COM DINHEIRO CONFIRMADO — e esta trava NAO existe
       * no Pix, de proposito.
       *
       * O Pix pendente ainda e pagavel: o QR esta na mao do cliente e ele pode
       * pagar enquanto o operador decide, entao aceitar antes e uma aposta que
       * o proprio cliente resolve. O cartao pendente e outra coisa: ou a
       * cobranca foi capturada, ou nao ha nada que o cliente possa fazer para
       * pagar — o blob e de uso unico e ja morreu. Aceitar ali seria produzir
       * comida contra uma cobranca que ninguem consegue completar.
       *
       * O caminho normal ja chega aqui pago (a fase 2 cobra antes de qualquer
       * aceite). Quem cai nesta recusa e o caso raro e o importante: a
       * requisicao que morreu entre o commit do ticket e a resposta do
       * provedor. Ali o certo e o operador esperar a conciliacao ou recusar —
       * e nao a cozinha comecar.
       */
      const pago =
        paidOnlineChargeCount ??
        (await this.prisma.paymentCharge.count({
          where: {
            tenantId: user.tenantId,
            branchId,
            publicOrderTicketId: ticketId,
            rail: PaymentChargeRail.CARD,
            status: { in: ['PAID', 'SETTLED'] },
          },
        }));
      if (pago === 0) {
        throw new ConflictException(
          'O pagamento com cartao deste pedido ainda nao foi confirmado',
        );
      }
    }
    /*
     * O TURNO DO PDV E CONDICAO DE ACEITE — e passou a ser SO isso (C1).
     *
     * Ate esta frente ele era a definicao de "loja aberta" e barrava o CLIENTE
     * no envio; agora quem decide isso e o horario de funcionamento. O turno
     * fica onde ele sempre significou alguma coisa de verdade: aqui, onde o
     * pedido vira `Order` + comanda + conta + baixa de estoque. Materializar
     * sem caixa aberto produz conta que ninguem consegue receber e comida que
     * ninguem registrou tendo vendido.
     *
     * ANTES DA TRANSACAO de proposito: e uma condicao da FILIAL, nao do ticket,
     * e nao ha corrida a proteger — abrir o caixa no meio do aceite nao muda o
     * que precisa acontecer.
     */
    /*
     * CAIXA ABERTO TAMBEM VALE. Caixa e turno sao aberturas separadas no PDV
     * (o caixa abre sem turno), e este era o UNICO lugar do sistema que exigia
     * o turno: com o caixa aberto e nenhum turno, o aceite respondia "Abra o
     * caixa" para quem estava olhando o caixa aberto, e o pedido do link nao
     * entrava. O que a regra protege (conta que alguem consegue receber) o
     * caixa aberto cobre; o turno so e consultado quando o caixa nao esta.
     */
    const turnosAbertos = await this.prisma.shift.count({
      where: { tenantId: user.tenantId, branchId, status: 'OPEN' },
    });
    const caixasAbertos =
      turnosAbertos > 0
        ? 0
        : await this.prisma.cashRegister.count({
            where: { tenantId: user.tenantId, branchId, status: 'OPEN' },
          });
    if (turnosAbertos === 0 && caixasAbertos === 0) {
      throw new ConflictException(
        'Abra o caixa antes de aceitar pedidos do link',
      );
    }

    /*
     * AGENDADO SO E ACEITO NA JANELA — a mesma regra do canal do parceiro
     * ("nunca iniciar o preparo antes da hora",
     * `channel-order-materializer.ts:888-930`), reusada em vez de reescrita.
     *
     * A hora que vale aqui e a da PROMOCAO (a hora prometida menos o preparo da
     * filial), e nao a hora prometida: segurar ate o minuto exato faria a
     * cozinha comecar quando o cliente ja deveria estar comendo.
     */
    const agendadoPara = ticket.scheduledFor;
    if (agendadoPara && preparationStartsInFuture(agendadoPara)) {
      const preparo = await this.minutosDePreparo(user.tenantId, branchId);
      const promocao = new Date(agendadoPara.getTime() - preparo * 60_000);
      if (preparationStartsInFuture(promocao)) {
        throw new ConflictException(
          'Este pedido e agendado e ainda nao entrou na fila de preparo',
        );
      }
    }

    if (ticket.expiresAt.getTime() <= Date.now()) {
      // Mensagem própria, e não "já foi revisado": ninguém revisou nada. O
      // operador precisa entender que o pedido venceu para poder ligar de
      // volta ou pedir um novo envio, em vez de procurar quem mexeu.
      //
      // Também advisory, pela mesma razão do atalho acima. A garantia está no
      // CAS.
      throw new ConflictException('Este pedido expirou');
    }

    const lines = ticket.itemsSnapshot as unknown as SnapshotLine[];
    await this.assertPricesUnchanged(user.tenantId, branchId, lines);

    /*
     * O PEDIDO NA MESA SEGUE OUTRO CAMINHO A PARTIR DAQUI (Loja App v5, D5).
     *
     * Tudo acima vale para ele igual — status, retencao, turno aberto, prazo,
     * preco do cardapio. O que muda e ONDE o pedido nasce: na conta da mesa
     * ABERTA, pelo `OrdersService`, e nao numa conta nova pelo
     * `DirectOrderService`. Nao ha corrida, promessa de rota nem janela de
     * retirada: quem esta na mesa recebe na mesa.
     */
    if (ticket.channel === OrderChannel.DINE_IN) {
      return this.aceitarNaMesa(user, branchId, ticket, lines, onlineRail);
    }

    /*
     * Entrega precisa de destino. Um ticket de entrega sem coordenada so existe
     * se foi criado antes de a cotacao assinada passar a ser obrigatoria —
     * materializar um `DeliveryOrder` com latitude fabricada mandaria o
     * entregador para o meio do Atlantico, entao o pedido nasce sem corrida e o
     * operador resolve pela Central.
     *
     * A ESCOLHA DE NAO FABRICAR COORDENADA CONTINUA CERTA; O QUE FALTAVA ERA O
     * AVISO (A1). Ate aqui isto acontecia em SILENCIO: a resposta do aceite era
     * identica nos dois casos, a caixa de entrada nao tinha como marcar o
     * pedido, e quem descobria que a comida ficou sem corrida era o cliente
     * ligando. Agora a decisao sai na resposta (`deliveryCreated`) e, se
     * ninguem resolver, a varredura de alertas acende sozinha —
     * `PUBLIC_LINK_DELIVERY_WITHOUT_RUN` em `operational-alerts`.
     */
    const routable =
      ticket.channel === OrderChannel.DELIVERY &&
      ticket.latitude != null &&
      ticket.longitude != null;

    /*
     * A PROMESSA E CONGELADA AQUI, FORA DA TRANSACAO (A3/F5).
     *
     * FORA porque ela mede a rota, e medir a rota e uma chamada de rede com 6 s
     * de teto: dentro da transacao, ela seguraria a trava da linha do ticket e
     * o lote de escrita do pedido pelo tempo do provedor externo.
     *
     * Ate esta linha, `promisedDeadlineAt` tinha coluna, indice dedicado e DOIS
     * leitores (`impact-metrics` e `impact-aggregation`) e nenhum escritor no
     * link. A pontualidade caia no calculo legado `deliveredAt > dispatchedAt +
     * etaMinutes`: o prazo nascia no DESPACHO, entao todo minuto perdido na
     * cozinha sumia da conta e o insight de "concentracao de atrasos" apontava
     * o dedo para o entregador que cumpriu a parte dele.
     */
    const promessa = routable
      ? await this.promessaDaCorrida(user.tenantId, branchId, ticket)
      : null;

    /*
     * A JANELA DE RETIRADA, congelada no PEDIDO (A3).
     *
     * A entrega congela na corrida; a retirada nao tinha onde congelar ate a
     * coluna existir, e a janela era recalculada a cada leitura a partir da
     * faixa de preparo ATUAL da filial. O defeito nao aparece em teste e
     * aparece no restaurante: o dono que troca "20-40" por "40-60" as 20h muda,
     * RETROATIVAMENTE, o que a loja prometeu a quem pediu as 19h — e a tela do
     * cliente passa a mostrar outro horario, sem que nada tenha acontecido com
     * o pedido dele.
     *
     * So a RETIRADA entra aqui. Um pedido de entrega tem a promessa na corrida,
     * e gravar tambem no pedido criaria duas promessas para a mesma comida —
     * duas linhas que a primeira correcao feita numa so faz divergir.
     */
    const janelaDeRetirada =
      ticket.channel !== OrderChannel.DELIVERY
        ? await this.promessaDaRetirada(user.tenantId, branchId, ticket)
        : null;

    /*
     * JA PAGO, A PRACA DESLIGADA NAO RECUSA MAIS. O dono desligou a praca depois
     * que o dinheiro entrou: recusar aqui vira estorno, e o cliente fica sem a
     * comida por uma decisao da cozinha. O pedido desvia e o aviso vai na comanda
     * e na resposta. Sem cobranca paga a recusa continua, e o operador decide.
     */
    const alreadyPaid =
      onlineRail !== null &&
      (await this.prisma.paymentCharge.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          publicOrderTicketId: ticketId,
          rail: onlineRail,
          status: { in: ['PAID', 'SETTLED'] },
        },
      })) > 0;
    let stationNotice: string | undefined;

    // `create` devolve o agregado completo (`{ order, extension }`), nao um id
    // solto: o mesmo objeto que ja foi emitido para o KDS e para o salao.
    const created = await this.directOrders.create(
      user,
      {
        alreadyPaid,
        // O canal vem do TICKET. Fixar TAKEAWAY aqui faria o pedido de entrega
        // nascer como retirada e sumir da Central de Rotas.
        channel: ticket.channel,
        // O pedido nasceu no cardapio publico, nao no balcao. Sem marcar a
        // origem, o relatorio conta a venda do link como venda da casa e a
        // comparacao entre canais perde o sentido.
        origin: OrderOrigin.PUBLIC_LINK,
        // PRONTO PELO TEMPO: no agendado, `scheduledFor` ja e a hora da comida
        // pronta (a fila promove o ticket em `scheduledFor - preparo`, e a
        // promessa da corrida soma a rota DEPOIS dela). O relogio da comanda
        // conta do aceite ate ela. Nulo = pedido para agora.
        scheduledDeadlineAt: ticket.scheduledFor ?? null,
        customerName: ticket.customerName,
        customerPhone: ticket.customerPhone,
        // Endereco E anotacao do cliente seguem juntos para a comanda. O `??`
        // anterior deixava o endereco vencer e a anotacao do link publico
        // ("sem campainha", "troco para 100") nunca chegava ao papel.
        fulfillmentNote: ticket.addressLabel
          ? ticket.customerNote
            ? `${ticket.addressLabel}\nObs. do cliente: ${ticket.customerNote}`
            : ticket.addressLabel
          : (ticket.customerNote ?? undefined),
        // A taxa vira uma linha "Taxa de entrega" na conta. Sem ela o `Bill`
        // nasceria com o valor da comida e o caixa fecharia com diferença
        // exatamente do tamanho das entregas do dia.
        // A ausencia de corrida automatica nao cancela a entrega combinada.
        // A taxa assinada permanece mesmo quando a equipe resolve a rota.
        extraFeeCents:
          ticket.channel === OrderChannel.DELIVERY
            ? ticket.deliveryFeeCents
            : 0,
        // O DESCONTO CONGELADO NO TICKET, e nao um recalculo: o cliente fechou
        // a tela com este numero. `DirectOrderService` o grava em
        // `Bill.discountCents` e o subtrai do total; a validade do cupom e
        // reconferida no debito, dentro da transacao (ver `debitarCupom`).
        discountCents: ticket.discountCents,
        items: lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
          // Os complementos escolhidos pelo cliente atravessam para o pedido
          // interno. Sem isto o aceite criaria um hambúrguer sem ponto da carne
          // e a cozinha receberia uma ficha que o cliente não reconhece —
          // e o `DirectOrderService` recusaria por falta do grupo obrigatório.
          modifiers: (line.modifiers ?? []).map((modifier) => ({
            modifierId: modifier.modifierId,
            quantity: modifier.quantity,
          })),
          // A observacao do cliente no item ("sem cebola") vai para
          // `OrderItem.notes`, que a comanda imprime embaixo do item — como o
          // caminho da mesa sempre fez (`aceitarNaMesa`). Ate 08/11/2026 ela
          // morria aqui na entrega e na retirada. Ja chega saneada e cortada
          // na entrada (`sanitizeText`, `ITEM_NOTE_MAX`); `DirectOrderService`
          // nao poe teto de proposito: pedido pago nao e recusado por recado.
          notes: line.note ?? undefined,
        })),
      },
      // MESMA transação do `Order`. Duas coisas moram aqui:
      //
      // 1. A CONQUISTA DO TICKET. `updateMany` com o status esperado no `where`:
      //    quem casa 1 linha venceu, quem casa 0 perdeu. O defeito antigo era o
      //    CAS morar FORA da transação de materialização: o agregado do
      //    perdedor ficava commitado e órfão — comida sendo preparada e conta em
      //    PAYMENT_REQUESTED sem ticket nenhum apontando para elas, com a
      //    cozinha já avisada por realtime (que é pós-commit e irreversível).
      //
      //    SEJA PRECISO SOBRE O MECANISMO: este callback é a última fase da
      //    transação de `DirectOrderService.create`, não a primeira. O perdedor
      //    AINDA materializa tudo antes de descobrir que perdeu; o que o salva
      //    é ATOMICIDADE, não ordenação — o `throw` reverte pedido, comanda,
      //    conta, baixa de estoque e os appends de evento no mesmo rollback, e o
      //    realtime do perdedor nunca chega a ser emitido porque só dispara
      //    depois do commit. Sob READ COMMITTED o perdedor bloqueia na trava da
      //    linha do vencedor, reavalia o predicado depois do commit dele e casa
      //    zero.
      //
      //    O custo dessa ordem é real e conhecido: sob contenção o perdedor
      //    gasta o orçamento inteiro da transação antes de conflitar, e com a
      //    trava de piso de estoque ligada ele pode falhar antes, por falta de
      //    lastro, em vez de conflitar. Mover o CAS para antes da materialização
      //    exigiria um hook `before` em `DirectOrderService` — mudança de
      //    contrato fora do escopo desta correção, registrada como risco
      //    residual.
      //
      // 2. A CORRIDA da Central de Rotas: se ela falhar, o pedido inteiro
      //    desfaz. O caso ruim do contrário é o pior possível — comida na
      //    cozinha e nada na Central, que ninguém descobre até o cliente ligar.
      async (tx, order) => {
        const claimed = await tx.publicOrderTicket.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            id: ticket.id,
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            /*
             * A RETENCAO TAMBEM E PARTE DO CAS, e pelo mesmo motivo do prazo
             * logo abaixo: a leitura la em cima e advisory e fica a um instante
             * de distancia desta escrita.
             *
             * A corrida real e curta e existe: o operador clica em Aceitar no
             * mesmo segundo em que o cliente cancela pelo link, ou em que a
             * liquidacao ainda esta a caminho. Sem a condicao aqui, o unico
             * jeito de perder essa corrida seria o status mudar — e a retencao
             * NAO muda o status, de proposito.
             */
            releasedToStoreAt: { not: null },
            // O PRAZO É PARTE DO CAS, e não só da leitura lá em cima.
            //
            // O job de expiração roda de 5 em 5 minutos, tem kill switch
            // (`PUBLIC_ORDER_EXPIRY_ENABLED`), obedece a
            // `BackgroundJobsStatus.mode` e some se o worker cair ou o job for
            // para a DLQ. Em qualquer um desses estados o ticket de seis dias
            // volta ao topo da fila e o botão Aceitar volta a funcionar — com a
            // condição aqui, ele deixa de funcionar mesmo assim. O job passa a
            // ser o que LIMPA a fila, não o que impede o dano.
            //
            // `new Date()` fresco de propósito: materializar pedido, comanda e
            // conta leva tempo, e um prazo que vence no meio disso não pode ser
            // aprovado pelo relógio de antes da transação.
            expiresAt: { gt: new Date() },
          },
          data: {
            status: PublicOrderTicketStatus.ACCEPTED,
            // `order.orderId` e não `created.order!.id`: o refetch do agregado
            // só existe depois do commit, e aqui ainda estamos dentro dele.
            orderId: order.orderId,
            reviewedBy: user.sub,
            reviewedAt: new Date(),
          },
        });

        if (claimed.count === 0) {
          // Uma leitura a mais só no caminho de falha, para dizer ao operador
          // QUAL das duas condições o derrubou. A transação vai reverter de
          // qualquer forma; um "já foi revisado" para um pedido que na verdade
          // venceu manda o operador procurar um culpado que não existe.
          const current = await tx.publicOrderTicket.findFirst({
            where: { tenantId: user.tenantId, branchId, id: ticket.id },
            select: { status: true },
          });
          throw new ConflictException(
            current?.status === PublicOrderTicketStatus.PENDING_REVIEW
              ? 'Este pedido expirou'
              : 'Este pedido ja foi revisado',
          );
        }

        /*
         * A CONTA FECHA NO TOTAL QUE O CLIENTE CONFIRMOU — ou nao nasce.
         *
         * `DirectOrderService` recalcula comida e complementos do banco e
         * subtrai o desconto; o ticket carrega o total congelado que o cliente
         * viu e, no pre-pago, ja PAGOU. Os dois sao iguais sempre que o
         * cardapio nao mudou — e a conferencia de preco la em cima olha so o
         * produto base, entao um complemento reprecificado entre o envio e o
         * aceite passa por ela e chega aqui. Ate 02/09/2026 isso virava, em
         * silencio, uma conta diferente da tela: PARTIALLY_PAID para sempre no
         * pre-pago, cobranca a mais na porta no dinheiro. Derrubar a transacao
         * e o unico desfecho honesto: o operador ve o motivo e decide; o caixa
         * nao fecha o dia com uma diferenca sem dono.
         *
         * A falta de coordenadas so impede criar a corrida automaticamente.
         * Ela nao apaga a taxa de entrega aceita pelo cliente: mapa desligado
         * tambem pode produzir esse estado, inclusive em pedido pre-pago. O
         * total do ticket continua sendo a autoridade nos dois caminhos.
         */
        const totalConfirmado = ticket.totalCents;
        if (order.totalCents !== totalConfirmado) {
          throw new ConflictException({
            message:
              'O total do pedido interno nao bate com o total que o cliente confirmou',
            confirmadoCents: totalConfirmado,
            calculadoCents: order.totalCents,
          });
        }

        await this.debitarCupom(tx, user.tenantId, branchId, ticket);

        /*
         * O PRE-PAGAMENTO MIGRA PARA A CONTA RECEM-CRIADA.
         *
         * A cobranca nasceu apontando para o TICKET, porque conta nao existia
         * antes de alguem aceitar. Agora existe: mover o alvo faz o dinheiro
         * entrar no caixa pelo caminho canonico — a liquidacao subsequente
         * registra `PIX_ONLINE` na `Bill` e o SALDO DA CONTA fecha inteiro.
         *
         * "Soma sem resto" vale para o saldo, e nao para a conferencia da
         * gaveta: `PIX_ONLINE` esta fora de `reconciliationMethods` porque
         * esse dinheiro esta no gateway, nao na casa. Enquanto ele liquidava
         * como `PIX_EXTERNAL`, o operador fechava o turno conferindo um total
         * que incluia dinheiro ausente do extrato dele.
         *
         * Na MESMA transacao do aceite, de proposito. Aceitar e migrar em
         * transacoes separadas abre a janela em que o pedido existe e o
         * dinheiro ainda esta preso num ticket que ja nao e mais o dono dele.
         *
         * A invariante do banco (`PaymentCharge_exactly_one_target`) obriga a
         * troca a ser simultanea: nao da para preencher `billId` sem limpar
         * `publicOrderTicketId`, e e isso que impede a cobranca de ser contada
         * duas vezes.
         */
        /*
         * EXCLUSAO MUTUA COM O ESTORNO, EM DOIS STATEMENTS.
         *
         * Um unico UPDATE com `refundIntent: { is: null }` nao basta em
         * READ COMMITTED: ele pode formar o snapshot, esperar outra transacao
         * que segura a charge e, quando acordar, continuar sem enxergar o
         * RefundIntent que aquela transacao acabou de inserir (a charge em si
         * nao ganhou nova versao). Primeiro travamos a linha; DEPOIS uma nova
         * consulta enxerga o commit concorrente. Todos os produtores de
         * RefundIntent tambem travam a charge antes de inserir.
         */
        const lockedOnlineCharges = onlineRail
          ? await tx.$queryRaw<
              Array<{ id: string; status: string }>
            >(Prisma.sql`
              SELECT "id", "status"::text AS "status"
              FROM "PaymentCharge"
              WHERE "tenantId" = ${user.tenantId}
                AND "branchId" = ${branchId}
                AND "publicOrderTicketId" = ${ticketId}
                AND "rail" = ${onlineRail}::"PaymentChargeRail"
                AND "status" IN (
                  'PENDING'::"PaymentChargeStatus",
                  'PAID'::"PaymentChargeStatus",
                  'SETTLED'::"PaymentChargeStatus",
                  'DISPUTED'::"PaymentChargeStatus",
                  'CHARGED_BACK'::"PaymentChargeStatus"
                )
              FOR UPDATE
            `)
          : [];
        /*
         * DINHEIRO CONTESTADO NAO VIRA COMIDA (02/09/2026) — nos DOIS trilhos.
         *
         * Ate aqui a trava e a migracao so olhavam PENDING/PAID/SETTLED, e no
         * Pix com liberacao ligada `requiresPaidOnlineClaim` e falso: um
         * pre-pagamento que virou DISPUTED (`in_mediation`) ou CHARGED_BACK
         * (`refunded`/`charged_back` no painel do provedor) antes do aceite
         * era simplesmente ignorado, e o pedido nascia com comanda e conta SEM
         * pagamento — a cobranca contestada ficava apontando para um ticket
         * ACCEPTED. Se a casa ganhasse a disputa, a cobranca voltava a PAID
         * sobre um ticket ja decidido, sem caminho para a conta: o garcom
         * cobrava o cliente de novo na porta. Se era chargeback, a loja
         * produzia comida para quem ja tinha sido reembolsado. So o cartao
         * (trava de "pago" logo acima) estava protegido.
         *
         * O runbook (docs/runbooks/chargeback.md) promete "um pre-pagamento
         * contestado antes do aceite fica retido"; isto e o que cumpre a
         * promessa. Mesmo espirito da trava de RefundIntent logo abaixo, e
         * ANTES da contagem de "mais de uma cobranca ativa": uma CHARGED_BACK
         * ao lado de um QR novo nao e "duas ativas", e disputa.
         */
        if (
          lockedOnlineCharges.some(
            ({ status }) => status === 'DISPUTED' || status === 'CHARGED_BACK',
          )
        ) {
          throw new ConflictException(
            'Este pedido tem pagamento em disputa ou com chargeback; nao pode ser aceito',
          );
        }
        if (lockedOnlineCharges.length > 1) {
          throw new ConflictException(
            'Mais de uma cobranca online ativa foi encontrada para este pedido',
          );
        }
        if (lockedOnlineCharges.length === 1) {
          const refundIntentCount = await tx.refundIntent.count({
            where: {
              tenantId: user.tenantId,
              branchId,
              paymentChargeId: lockedOnlineCharges[0].id,
            },
          });
          if (refundIntentCount !== 0) {
            throw new ConflictException(
              'Esta cobranca ja esta em processo de estorno',
            );
          }
        }
        const paidOnlineChargeIds = lockedOnlineCharges
          .filter(({ status }) => status === 'PAID' || status === 'SETTLED')
          .map(({ id }) => id);

        const migratedOnlineCharges =
          onlineRail && paidOnlineChargeIds.length === 0
            ? { count: 0 }
            : await tx.paymentCharge.updateMany({
                where: {
                  tenantId: user.tenantId,
                  branchId,
                  publicOrderTicketId: ticketId,
                  ...(onlineRail
                    ? { id: { in: paidOnlineChargeIds }, rail: onlineRail }
                    : {}),
                  // Criar um RefundIntent e migrar a mesma charge sao decisoes
                  // mutuamente exclusivas. O filtro relacional entra no MESMO CAS:
                  // se o estorno ja foi solicitado, a cobranca nao vira comida.
                  refundIntent: { is: null },
                  /*
                   * SO MIGRA O QUE CARREGA DINHEIRO. Esta linha nasceu de um defeito
                   * medido numa auditoria adversarial: sem ela o `updateMany` movia
                   * TODA cobranca do ticket, inclusive `PENDING`, e o desfecho era
                   * uma conta que ninguem conseguia pagar.
                   *
                   * A sequencia: o cliente gera o QR, desiste, e paga em dinheiro na
                   * porta. O aceite migrava a cobranca PENDENTE para a conta, e
                   * `bills.service` passa a recusar QUALQUER pagamento manual
                   * ("Existe uma cobranca Pix ativa para este saldo") e qualquer
                   * desconto. A conta ficava impagavel ate alguem conciliar uma
                   * cobranca que nunca foi paga — dinheiro real travado por um QR
                   * que o cliente abandonou.
                   *
                   * Cobranca pendente fica no ticket e expira sozinha em 30 minutos
                   * (`CHARGE_EXPIRES_MIN`). Se o cliente pagar depois disso, ela
                   * aparece na varredura como pre-pagamento sem dono — visivel, que
                   * e infinitamente melhor que invisivel e travando o caixa.
                   */
                  status: { in: ['PAID', 'SETTLED'] },
                },
                data: { billId: order.billId, publicOrderTicketId: null },
              });
        if (requiresPaidOnlineClaim && migratedOnlineCharges.count !== 1) {
          /*
           * CAS FINANCEIRO DO ACEITE. A leitura antes da transacao e somente
           * um fast-fail; entre ela e este UPDATE o worker de estorno pode ter
           * cancelado a charge. Exigir exatamente uma migracao garante que
           * comida, conta e dinheiro nascam juntos — se o estorno venceu, toda
           * a transacao do DirectOrder volta para tras.
           */
          throw new ConflictException(
            ticket.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE
              ? 'O Pix deste pedido deixou de estar pago durante o aceite'
              : 'O pagamento com cartao deste pedido deixou de estar confirmado durante o aceite',
          );
        }

        /*
         * A JANELA DE RETIRADA VAI PARA O PEDIDO, na mesma transacao.
         *
         * `updateMany` e nao `update`: a chave unica de `Order` e composta
         * (`tenantId_branchId_id`) e passa-la aninhada esconderia o escopo do
         * gate de isolamento deste modulo, que le o `where` em busca das duas
         * chaves. Aqui elas estao inline, e o filtro por `id` ja garante a
         * linha unica.
         *
         * O QUE CONGELA E O PRAZO, e nao a largura da janela: o comeco dela
         * continua saindo de `prepMinutesMin` na leitura. Consequencia que fica
         * escrita para nao virar surpresa: o dono que mexer no PISO do preparo
         * ainda move o inicio da janela de um pedido ja aceito. Fechar isso
         * exigiria uma terceira coluna, e a decisao de nao ter uma foi
         * deliberada — `promisedAt` tem dono semantico (hora AGENDADA) e
         * reaproveita-la para "inicio da janela" faria a mesma coluna significar
         * duas coisas em duas tabelas.
         */
        if (janelaDeRetirada) {
          await tx.order.updateMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              id: order.orderId,
            },
            data: {
              promisedAt: janelaDeRetirada.promisedAt,
              promisedDeadlineAt: janelaDeRetirada.promisedDeadlineAt,
            },
          });
        }

        await this.audit.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: user.sub,
          action: 'public_order.accepted',
          entity: 'PublicOrderTicket',
          entityId: ticket.id,
          metadata: { orderId: order.orderId, totalCents: ticket.totalCents },
        });
        const [firstDetour, ...otherDetours] = order.stationDetours ?? [];
        if (firstDetour) {
          await this.audit.createWithin(tx, {
            tenantId: user.tenantId,
            branchId,
            userId: user.sub,
            action: 'public_order.station_diverted',
            entity: 'PublicOrderTicket',
            entityId: ticket.id,
            metadata: {
              orderId: order.orderId,
              items: order.stationDetours,
            },
          });
          const nomes = otherDetours.length
            ? `${firstDetour.productName} e mais ${otherDetours.length}`
            : firstDetour.productName;
          stationNotice = firstDetour.toStationName
            ? `Pedido pago: a praça ${firstDetour.fromStationName} está desligada, e ${nomes} saiu em ${firstDetour.toStationName}.`
            : `Pedido pago: ${nomes} saiu na praça ${firstDetour.fromStationName}, que está desligada.`;
        }
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'PublicOrderTicket',
          aggregateId: ticket.id,
          eventType: 'public_order.accepted',
          payload: {
            ticketId: ticket.id,
            orderId: order.orderId,
            status: PublicOrderTicketStatus.ACCEPTED,
          },
          metadata: { source: 'PublicOrderInboxService.aceitarTicket' },
          createdBy: user.sub,
        });

        await this.levarMarcaAoPedido(
          tx,
          user.tenantId,
          branchId,
          ticket.id,
          order.orderId,
        );

        if (!routable) return;

        await tx.deliveryOrder.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.orderId,
            code: order.code,
            customerName: ticket.customerName,
            phone: ticket.customerPhone,
            addressLine: ticket.addressLabel ?? '',
            neighborhood: ticket.addressDistrict,
            latitude: ticket.latitude as number,
            longitude: ticket.longitude as number,
            items: order.lines.map((line) => ({
              name: line.name,
              qty: line.quantity,
            })),
            totalCents: order.totalCents,
            deliveryFeeCents: ticket.deliveryFeeCents,
            /*
             * O ENTREGADOR SAI SABENDO COMO O CLIENTE VAI PAGAR.
             *
             * `paymentMethod` existia na coluna e nunca era escrito por este
             * caminho. Sem ele a Central mostra a corrida sem forma de
             * pagamento e sem troco, e quem sai com a comida descobre na porta
             * — que e exatamente o que o calculo congelado do troco existe para
             * evitar. `CARD_ON_DELIVERY` fica `null` de proposito: so quem ve a
             * maquininha sabe se saiu credito ou debito, e adivinhar aqui
             * gravaria registro financeiro que ninguem conferiu.
             */
            paymentMethod: metodoDeEntrega(ticket.paymentIntent),
            /*
             * A DISTANCIA QUE SUSTENTOU O PRECO — e agora ela FICA (K1/F4).
             *
             * ESTE COMENTARIO JA DISSE O CONTRARIO, DUAS VEZES, e as duas
             * versoes eram verdade quando foram escritas. Vale registrar por
             * que ele mudou, porque a proxima pessoa vai encontrar as duas
             * afirmacoes no historico:
             *
             *  1. a primeira versao dizia "este numero e o que foi COBRADO" —
             *     falso na epoca, porque `optimizeCourierRoute` gravava
             *     `leg.legMeters` (haversine) por cima e o despacho gravava a
             *     distancia do provedor;
             *  2. a segunda dizia "e SOBRESCRITO, entao vira distancia de
             *     PLANEJAMENTO" — verdade na epoca, e falso agora.
             *
             * A regra vigente e a de F4/K1: `distanceMeters` e IMUTAVEL quando
             * nao nulo. O otimizador nao escreve mais nele e o despacho so
             * preenche quando esta `null`; quem carrega o planejamento e
             * `plannedLegMeters`, ao lado de `plannedEtaMinutes`.
             *
             * O QUE ISSO DESTRAVA: a conferencia de taxa pode ler os DOIS
             * numeros e mostrar a diferenca entre o que foi cobrado e o que foi
             * rodado. Antes ela nao existia porque um dos dois era destruido.
             *
             * O ticket continua sendo o registro do que o cliente aceitou
             * (`distanceMeters` ao lado do `deliveryFeeCents` que ela gerou), e
             * copiar daqui e o que faz a corrida nascer ja com o numero certo.
             */
            distanceMeters: ticket.distanceMeters,
            /*
             * O PRAZO QUE A LOJA ASSUMIU AO ACEITAR — congelado, e nunca
             * reescrito pelo despacho.
             *
             * `promisedAt` fica de fora no pedido IMEDIATO de proposito: naquela
             * coluna `null` significa "para agora" e um valor significa hora
             * AGENDADA (e o que o canal do parceiro grava, ver
             * `promisedDeliveryAt`). Repetir o instante do aceite ali nao
             * acrescenta informacao e apagaria a unica forma de distinguir o
             * pedido de agora do pedido de amanha as 20h.
             */
            promisedAt: ticket.scheduledFor ?? undefined,
            promisedDeadlineAt: promessa?.promisedDeadlineAt,
            status: 'PENDING',
          },
          select: { id: true },
        });
      },
    );

    /*
     * O DINHEIRO MIGRADO ENTRA NO CAIXA AGORA, e nao "quando a varredura
     * rodar".
     *
     * A migracao acima muda o ALVO da cobranca; ela nao registra pagamento
     * nenhum. Sem esta chamada a cobranca ficava `PAID` numa conta com
     * `paidCents = 0`, esperando o reconciliador. E "esperar o reconciliador"
     * e esperar demais: em producao ele e o job de fila `payment.reconcile`,
     * que roda a cada 5 minutos e pode estar atras de DLQ ou kill switch (o
     * monitor inline so existe em dev, atras de opt-in). Um caixa que fecha
     * nesse intervalo fecharia sem o pre-pagamento.
     *
     * DEPOIS DO COMMIT, nunca dentro: `registerPayment` abre transacao propria
     * e trava o caixa. Chamar de dentro da transacao do aceite seria um lock
     * aninhado esperando por outro que so libera quando o de fora terminar.
     *
     * Nao derruba o aceite se falhar — a comida ja esta sendo feita, e a
     * cobranca fica visivel na varredura como pendente de conciliacao.
     */
    /*
     * GUARDA, e nao `!`. O tipo do agregado diz que `bill` pode ser nula, e um
     * `!` aqui seria exatamente o defeito que a auditoria desta frente mandou
     * procurar: uma afirmacao do programador contra o que o tipo sabe, que so
     * quebra em producao e no fluxo novo. Sem conta nao ha o que liquidar.
     */
    const contaCriada = created.order?.bill?.id;
    if (contaCriada) {
      await this.charges.settleMigratedCharges(
        user.tenantId,
        branchId,
        contaCriada,
      );
    }

    const publicarAceite = () => {
      this.signals.ticketAccepted();
      this.realtime.emitToBranch(
        user.tenantId,
        branchId,
        'public_order.accepted',
        {
          ticketId: ticket.id,
          orderId: created.order!.id,
          deliveryCreated: routable,
        },
      );
    };
    if (!this.prisma.deferAfterCommitIfActive(publicarAceite)) publicarAceite();

    return {
      ticketId: ticket.id,
      orderId: created.order!.id,
      /*
       * A DECISAO SAI NA RESPOSTA (A1).
       *
       * `false` num ticket de ENTREGA significa: a comida foi para a cozinha e
       * a conta para o caixa, e nao ha corrida nenhuma na Central. Quem clicou
       * precisa saber disso no mesmo segundo — e a tela marca o pedido com o
       * selo de "sem corrida". Num ticket de RETIRADA `false` e o normal e nao
       * quer dizer nada: nao ha entrega a criar.
       */
      deliveryCreated: routable,
      ...(stationNotice ? { stationNotice } : {}),
    };
  }

  async reject(user: JwtPayload, ticketId: string, reason: string) {
    const branchId = this.requireBranch(user);

    const trimmed = reason?.trim() ?? '';

    // Motivo obrigatório: recusar é uma decisão que o cliente sente, e o
    // restaurante precisa conseguir explicar depois.
    if (trimmed.length < 3) {
      throw new BadRequestException('Informe o motivo da recusa');
    }

    await this.prisma.$transaction(async (tx) => {
      const rejected = await tx.publicOrderTicket.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          id: ticketId,
          status: PublicOrderTicketStatus.PENDING_REVIEW,
        },
        data: {
          status: PublicOrderTicketStatus.REJECTED,
          rejectReason: trimmed.slice(0, 280),
          reviewedBy: user.sub,
          reviewedAt: new Date(),
        },
      });

      if (rejected.count === 0) {
        throw new ConflictException('Este pedido ja foi revisado');
      }

      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'public_order.rejected',
        entity: 'PublicOrderTicket',
        entityId: ticketId,
        metadata: { reason: trimmed.slice(0, 280) },
      });
      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'PublicOrderTicket',
        aggregateId: ticketId,
        eventType: 'public_order.rejected',
        payload: {
          ticketId,
          status: PublicOrderTicketStatus.REJECTED,
          reason: trimmed.slice(0, 280),
        },
        metadata: { source: 'PublicOrderInboxService.reject' },
        createdBy: user.sub,
      });
      await this.refunds?.createForPublicOrderWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        publicOrderTicketId: ticketId,
        reason: `Pedido do link recusado: ${trimmed}`.slice(0, 280),
        createdBy: user.sub,
      });
    });

    /*
     * PEDIDO PAGO E RECUSADO DEVOLVE O DINHEIRO NA HORA.
     *
     * Esta era a razao declarada para nunca ligar o pre-pagamento: recusar um
     * pedido ja pago viraria estorno manual no painel do provedor, com o
     * cliente no telefone. Com a cobranca podendo apontar para o ticket, o
     * caminho canonico existe — e `refundPixCharge` sempre existiu.
     *
     * DEPOIS do CAS da recusa, nunca antes: estornar e falhar a recusa deixaria
     * o cliente sem dinheiro E com o pedido de pe. A ordem inversa e a unica
     * que produz esse estado.
     *
     * Nao derruba a recusa se falhar. A recusa e uma decisao operacional que
     * ja aconteceu; o estorno pendente vira alerta e conciliacao, e o
     * reconciliador de cobranca travada ja varre o que ficou.
     */
    // A TAXA de recusa do operador vira alerta na varredura: uma loja que de
    // repente recusa metade do que chega esta sob enxurrada, e o numero e o
    // unico jeito de saber isso antes de a cozinha reclamar.
    const publicarRecusa = () => {
      this.signals.ticketRejectedByOperator();
      this.realtime.emitToBranch(
        user.tenantId,
        branchId,
        'public_order.rejected',
        { ticketId },
      );
    };
    if (!this.prisma.deferAfterCommitIfActive(publicarRecusa)) {
      publicarRecusa();
    }

    return { ticketId };
  }

  /**
   * O CLIENTE DESISTE (C3a) — o gesto que nao existia.
   *
   * Ate aqui um ticket enviado tinha tres saidas, e nenhuma delas era do
   * cliente: aceite, recusa ou expiracao em 6 h. Quem digitava o endereco
   * errado, pedia na loja errada ou simplesmente mudou de ideia ficava sem
   * botao — e o desfecho real era a loja preparando comida que ninguem ia
   * buscar, ou o cliente ligando para pedir para nao fazer.
   *
   * A POSSE DO TOKEN E A AUTORIZACAO, igual ao acompanhamento: a busca e pelo
   * SHA-256 com `tenantId+branchId` no `where`, e token inexistente, token de
   * outra loja e token de ticket apagado devolvem o MESMO 404 — um 403 aqui
   * confirmaria que o pedido existe.
   *
   * SO ENQUANTO NINGUEM OLHOU. Depois do aceite a comida ja esta sendo feita e
   * existem `Order`, comanda, conta e baixa de estoque: desfazer isso por uma
   * rota anonima seria dar a quem tem o link o poder de cancelar producao. Sai
   * 409 com a instrucao de ligar para a loja, que e o unico caminho honesto —
   * do outro lado ha um humano que pode decidir.
   *
   * IDEMPOTENTE POR CAS, e nao por leitura: a leitura de cima e advisory e fica
   * a um instante da escrita. Quem decide e o `updateMany` com o status no
   * `where`. O segundo clique casa zero linhas, le o estado atual e devolve a
   * MESMA resposta do primeiro — nao um erro, e nao uma segunda transicao (que
   * gravaria `reviewedAt` de novo e contaria duas vezes no teto).
   */
  async cancelarPeloCliente(
    store: { tenantId: string; branchId: string },
    /**
     * O HASH, e nao o token cru. Quem hasheia e o controller, que ja importa
     * `hashTrackingToken`: importa-lo aqui fecharia um ciclo de modulos
     * (`public-order.service` -> este arquivo -> `public-order.service`).
     */
    trackingTokenHash: string,
  ): Promise<{ status: JourneyStep }> {
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        trackingTokenHash,
      },
      select: { id: true, status: true },
    });

    if (!ticket) throw new NotFoundException('Pedido não encontrado');

    // Atalho barato para o caso comum (o cliente volta na tela de um pedido que
    // ja terminou). Nao e a garantia: quem decide e o CAS la embaixo.
    if (ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW) {
      return this.respostaDeTicketJaDecidido(ticket);
    }

    /*
     * O TETO AGREGADO DESTA ROTA E O `publicOrderHourlyCap` — o mesmo numero do
     * envio, e nao um segundo teto para o dono configurar.
     *
     * O teto por IP protege o RITMO de um visitante e nao protege a loja: o
     * slug e publico e trocar de IP e gratis (CGNAT compartilha endereco, um
     * /64 IPv6 tem 18 quintilhoes deles). O numero certo aqui e o de pedidos
     * por hora porque UM CANCELAMENTO SO EXISTE ATRAS DE UM PEDIDO: passar
     * disso significa que alguem esta batendo na porta com token que nao e
     * dele, ou que o teto foi reconfigurado para baixo no meio da hora.
     *
     * A leitura fica FORA da transacao de proposito: e configuracao da filial,
     * nao linha em disputa, e abrir a transacao para le-la seguraria a trava do
     * ticket por um ida-e-volta a mais.
     */
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicOrderHourlyCap: true },
    });

    let cancelamentoPersistido = false;
    const publicarCancelamento = () => {
      if (!cancelamentoPersistido) return;
      this.signals.ticketCancelledByCustomer();
      this.realtime.emitToBranch(
        store.tenantId,
        store.branchId,
        'public_order.cancelled',
        { ticketId: ticket.id },
      );
    };
    /*
     * Sob o kernel idempotente ja existe uma transacao ambiente: o callback
     * precisa esperar o COMMIT do journal + ticket + audit + outbox. Em calls
     * diretos nao ha unidade ambiente; nesse caso ele roda logo depois que a
     * transacao local abaixo retorna (portanto, tambem depois do commit).
     */
    const herdouAfterCommit =
      this.prisma.deferAfterCommitIfActive(publicarCancelamento);

    const resultado = await this.prisma.$transaction(async (tx) => {
      const teto = settings?.publicOrderHourlyCap ?? 0;
      if (teto > 0) {
        const naHora = await tx.publicOrderTicket.count({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            // Pelo STATUS, que e indexado junto com o escopo
            // (`[tenantId, branchId, status, createdAt]`), e nao pela marca de
            // autoria: contar por `reviewedBy` varreria a fila inteira da hora
            // para achar as desistencias.
            status: PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
            reviewedAt: { gte: new Date(Date.now() - 3_600_000) },
          },
        });
        if (naHora >= teto) {
          // 503 e nao 429 pelo mesmo motivo do envio: o problema nao e a taxa
          // DESTE cliente, que pode estar cancelando o primeiro pedido da vida
          // dele. E a frase precisa dar a saida que continua existindo — do
          // outro lado do telefone ha um humano que cancela na hora.
          throw new ServiceUnavailableException(
            'Não foi possível cancelar agora. Ligue para a loja para cancelar ' +
              'este pedido.',
          );
        }
      }

      const claimed = await tx.publicOrderTicket.updateMany({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: ticket.id,
          status: PublicOrderTicketStatus.PENDING_REVIEW,
        },
        data: {
          /*
           * STATUS PROPRIO, e nao `REJECTED` com uma marca de autoria.
           *
           * `alerts-engine.service.ts` conta `REJECTED` como "a loja recusou" e
           * dispara alerta operacional pela TAXA DE RECUSA. Reaproveitar aquele
           * status faria toda desistencia de cliente engordar a taxa — o
           * sistema acusando o restaurante por uma decisao que nao foi dele, e
           * o gerente levando alerta numa noite em que nao errou nada. Com
           * valor proprio, o contador exclui a desistencia por CONSTRUCAO, sem
           * filtro novo em lugar nenhum.
           *
           * `EXPIRED` tampouco serviria: afirmaria que ninguem olhou a tempo,
           * que e outra historia e manda o cliente fazer outra coisa.
           */
          status: PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
          reviewedBy: CANCELADO_PELO_CLIENTE,
          reviewedAt: new Date(),
          // Para a fila do operador, que le esta coluna. NAO viaja para a tela
          // do cliente: a projecao publica so devolve `rejectReason` no
          // desfecho `RECUSADO`.
          rejectReason: MOTIVO_CANCELAMENTO_DO_CLIENTE,
        },
      });

      if (claimed.count === 1) {
        /*
         * A decisao, sua auditoria e o evento/outbox sao uma unica escrita.
         * Se audit ou outbox falharem, o CAS volta para PENDING_REVIEW; nunca
         * existe cancelamento confirmado sem trilha duravel para recuperacao.
         */
        await this.audit.createWithin(tx, {
          tenantId: store.tenantId,
          branchId: store.branchId,
          userId: CANCELADO_PELO_CLIENTE,
          action: 'public_order.cancelled_by_customer',
          entity: 'PublicOrderTicket',
          entityId: ticket.id,
        });
        await this.events.appendWithin(tx, {
          tenantId: store.tenantId,
          branchId: store.branchId,
          aggregateType: 'PublicOrderTicket',
          aggregateId: ticket.id,
          eventType: 'public_order.cancelled_by_customer',
          payload: {
            ticketId: ticket.id,
            status: PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
          },
          metadata: { source: 'PublicOrderInboxService.cancelarPeloCliente' },
          createdBy: CANCELADO_PELO_CLIENTE,
        });
        await this.refunds?.createForPublicOrderWithin(tx, {
          tenantId: store.tenantId,
          branchId: store.branchId,
          publicOrderTicketId: ticket.id,
          reason: MOTIVO_CANCELAMENTO_DO_CLIENTE,
          createdBy: CANCELADO_PELO_CLIENTE,
        });
        cancelamentoPersistido = true;
        return 'cancelado' as const;
      }

      // Perdeu a corrida: alguem aceitou, recusou ou expirou o ticket entre a
      // leitura e a escrita. Uma leitura a mais SO neste caminho para devolver
      // o estado verdadeiro em vez de um erro generico.
      const atual = await tx.publicOrderTicket.findFirst({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: ticket.id,
        },
        select: { status: true },
      });
      if (!atual) throw new NotFoundException('Pedido não encontrado');
      return atual;
    });

    if (resultado !== 'cancelado') {
      return this.respostaDeTicketJaDecidido(resultado);
    }

    /*
     * O DINHEIRO VOLTA, e volta pelo caminho canonico.
     *
     * Um ticket em `PENDING_REVIEW` pode ja estar PAGO: o pre-pagamento Pix
     * (`publicOrderPrepayAboveCents`) cobra ANTES do aceite, e a cobranca
     * aponta para o ticket porque conta ainda nao existe. Sem esta chamada,
     * "cancelar" seria um caminho novo para dinheiro sumir — exatamente o que a
     * regra de dinheiro do §K4 existe para impedir — e o cliente ficaria sem
     * comida e sem o Pix.
     *
     * DEPOIS do CAS, nunca antes: estornar e falhar o cancelamento deixaria o
     * cliente sem dinheiro E com o pedido de pe. E nao derruba o cancelamento
     * se falhar, pela mesma razao da recusa: a decisao ja aconteceu, e o
     * estorno pendente cai na varredura de conciliacao.
     *
     * O ATOR SINTETIZADO carrega a filial porque o caminho adiante chama
     * `requireBranch` — o mesmo padrao (e o mesmo motivo) do aceite automatico.
     */
    if (!herdouAfterCommit) publicarCancelamento();

    /*
     * A FILA DO OPERADOR PRECISA PERDER O CARTAO NA HORA.
     *
     * Sem este aviso o ticket cancelado continua na tela ate o proximo
     * `GET /public-orders`, e o desfecho e o pior possivel: o operador aceita
     * um pedido que o cliente ja cancelou, a cozinha produz, o estoque baixa e
     * a conta nasce. O aceite ainda barraria (o CAS la tambem confere o
     * status), mas so depois do clique — e o cartao continuaria na fila
     * confundindo quem esta olhando.
     */
    return { status: 'CANCELADO' };
  }

  /**
   * A RESPOSTA DE UM TICKET QUE JA TEM DESFECHO — a metade idempotente da rota.
   *
   * Devolve 200 com o estado verdadeiro em vez de erro em TODOS os desfechos
   * que ja satisfazem a intencao de quem clicou ("nao quero mais este
   * pedido"): cancelado por ele, recusado pela loja ou expirado. Devolver 409
   * nesses casos faria a tela mostrar erro para quem conseguiu exatamente o que
   * queria.
   *
   * `ACCEPTED` e a excecao e por isso este metodo LANCA: ali a intencao NAO
   * esta satisfeita — a comida esta sendo feita — e fingir sucesso seria a
   * mentira mais cara desta rota, porque o cliente desligaria a tela achando
   * que cancelou.
   */
  private respostaDeTicketJaDecidido(ticket: {
    status: PublicOrderTicketStatus;
  }): { status: JourneyStep } {
    switch (ticket.status) {
      case PublicOrderTicketStatus.ACCEPTED:
        throw new ConflictException(
          'A loja já aceitou este pedido e a comida está sendo preparada. ' +
            'Ligue para a loja para cancelar.',
        );
      case PublicOrderTicketStatus.EXPIRED:
        return { status: 'EXPIRADO' };
      case PublicOrderTicketStatus.REJECTED:
        return { status: 'RECUSADO' };
      case PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER:
        return { status: 'CANCELADO' };
      default:
        // `PENDING_REVIEW` nao chega aqui: os dois chamadores so entram com
        // ticket ja decidido. Se chegar, alguem acrescentou um caminho — e um
        // "cancelado" otimista seria pior que pedir para tentar de novo.
        throw new ConflictException(
          'Não foi possível cancelar agora. Tente de novo.',
        );
    }
  }

  /**
   * A PROMESSA DA CORRIDA DO LINK — o segundo dos tres criadores (A3/F5).
   *
   * A FORMULA E IMPORTADA (`computeDeliveryPromise`) e a MEDICAO tambem
   * (`measureRouteDistance`): balcao, link e canal precisam responder o mesmo
   * numero para o mesmo par de pontos, e a unica forma de garantir isso e nao
   * ter uma segunda conta.
   *
   * POR QUE MEDIR AQUI, se a cotacao ja mediu. Porque o ETA daquela medicao NAO
   * SOBREVIVE: `PublicOrderTicket` guarda `distanceMeters` e `deliveryFeeCents`
   * (os dois que sustentam o preco) e nao tem coluna para os minutos. O plano
   * (§A3) assume "o `etaMinutes` da cotacao" disponivel no aceite; no codigo
   * ele foi descartado no envio.
   *
   * As duas saidas possiveis sem essa coluna, e por que esta venceu:
   *
   *   - NAO medir: a promessa vira so o preparo, e uma entrega de 15 min de
   *     moto passa a estourar o prazo sem ninguem ter errado nada. Isso e o
   *     MESMO defeito do ETA legado, com o sinal trocado — o numero volta a
   *     mentir, agora contra a loja;
   *   - medir de novo: uma chamada de rota por pedido ACEITO (nao por tecla
   *     digitada, que e o que o §K6 proibe), com 6 s de teto e degradacao
   *     declarada. E o mesmo custo que o criador do balcao ja paga por corrida
   *     criada, e o transito no aceite e mais recente que o da cotacao.
   *
   * O QUE ESTA MEDICAO NAO PODE TOCAR: `distanceMeters`. Aquele numero e o que
   * sustentou a TAXA que o cliente aceitou e mora no ticket, imutavel (§K1).
   * Daqui sai o tempo, e so o tempo.
   */
  private async promessaDaCorrida(
    tenantId: string,
    branchId: string,
    ticket: {
      scheduledFor: Date | null;
      latitude: number | null;
      longitude: number | null;
    },
  ): Promise<DeliveryPromise> {
    // O mesmo formato que a cotacao usa para a mesma pergunta: a filial e
    // identificada por `id`, e `tenantId` fica no `where` porque um `id` sem
    // tenant e uma linha de qualquer restaurante.
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });

    let routeEtaMinutes: number | null = null;
    if (
      branch?.latitude != null &&
      branch.longitude != null &&
      ticket.latitude != null &&
      ticket.longitude != null
    ) {
      const medida = await measureRouteDistance(
        this.routing,
        { lat: branch.latitude, lng: branch.longitude },
        { lat: ticket.latitude, lng: ticket.longitude },
        (detail) =>
          this.logger.warn(
            JSON.stringify({
              event: 'public_order_promise_route_degraded',
              branchRef: branchId,
              detail,
              consequencia:
                'a promessa sai so com o preparo, marcada como PREP_ONLY',
            }),
          ),
      );
      // `null` no caminho degradado, e nao um palpite: o medidor recusa
      // inventar duracao quando nao houve rota, e a promessa herda essa recusa
      // em vez de transformar metros em minutos por conta propria.
      routeEtaMinutes = medida.etaMinutes;
    }

    /*
     * O AGENDADO CONTA A PARTIR DA JANELA, E SEM O PREPARO (K2).
     *
     * `baseInstant` recebe a janela porque a promessa do pedido de amanha as
     * 20h nao pode ser contada do envio — e por isso a assinatura da formula
     * pede `baseInstant` e nao `now`.
     *
     * O PREPARO ZERA no agendado, e isso nao e uma segunda formula: e o termo
     * valendo zero porque ele JA FOI CONSUMIDO antes da janela. A fila promove
     * o ticket em `scheduledFor - prepMinutesMax` justamente para a comida
     * ficar pronta NA hora combinada (ver `instanteDePromocao`), e o envio
     * recusa agendamento que nao caiba no preparo da filial. Somar o preparo
     * outra vez daria 40 minutos de folga de presente: toda entrega agendada
     * entregue atrasada seria contada como pontual, que e exatamente o tipo de
     * numero generoso que esta frente existe para acabar.
     */
    const agendado = ticket.scheduledFor;
    return computeDeliveryPromise({
      baseInstant: agendado ?? new Date(),
      prepMinutesMax: agendado
        ? 0
        : await this.minutosDePreparo(tenantId, branchId),
      routeEtaMinutes,
    });
  }

  /**
   * A PROMESSA DA RETIRADA, congelada no PEDIDO (A3).
   *
   * MESMA FORMULA da entrega — `computeDeliveryPromise`, importada. Nao ha
   * segunda conta aqui, e essa e a razao de o modulo puro existir: o dia em que
   * a folga da zona deixar de ser zero, a retirada muda junto sem ninguem
   * precisar lembrar dela.
   *
   * SEM TERMO DE ROTA, e nao com rota zero: quem retira nao percorre nada, e a
   * promessa da retirada e literalmente a da cozinha. Com `routeEtaMinutes:
   * null` ela sai marcada `PREP_ONLY`, que e a verdade.
   *
   * AGENDADO ZERA O PREPARO, pela mesma razao da entrega: a fila promove o
   * ticket em `scheduledFor - prepMinutesMax` justamente para a comida ficar
   * pronta NA hora combinada, entao somar o preparo outra vez daria 40 minutos
   * de folga de presente e toda retirada agendada entregue atrasada contaria
   * como pontual.
   *
   * `promisedAt` SO NO AGENDADO. A coluna significa a mesma coisa que a irma de
   * `DeliveryOrder`, que o canal do parceiro ja escreve: `null` e "para agora",
   * e um valor e a hora COMBINADA. Repetir ali o instante do aceite duplicaria
   * `createdAt` sem informacao nova e apagaria a unica forma de distinguir o
   * pedido de agora do pedido de amanha as 20h.
   */
  private async promessaDaRetirada(
    tenantId: string,
    branchId: string,
    ticket: { scheduledFor: Date | null },
  ): Promise<{ promisedAt: Date | null; promisedDeadlineAt: Date }> {
    const agendado = ticket.scheduledFor;
    const promessa = computeDeliveryPromise({
      baseInstant: agendado ?? new Date(),
      prepMinutesMax: agendado
        ? 0
        : await this.minutosDePreparo(tenantId, branchId),
      routeEtaMinutes: null,
    });

    return {
      promisedAt: agendado,
      promisedDeadlineAt: promessa.promisedDeadlineAt,
    };
  }

  /**
   * O DEBITO DO CUPOM, dentro da transacao do aceite.
   *
   * `CouponsService.redeemOnAccept` e, pelo proprio cabecalho, "a unica
   * escrita que move `redeemedCount`" e a unica que cria `CouponRedemption` —
   * e ate 02/09/2026 ninguem a chamava em producao (auditoria de 01/09,
   * CACE-MONEY-02): o contador ficava em zero para sempre, o teto global nunca
   * disparava e a cota por telefone, que `resolveForOrder` le desta tabela,
   * era sempre zero. Um cupom de R$ 30 com teto de 100 valia infinitas vezes
   * para o mesmo telefone, e o relatorio do dono mostrava "0 resgates".
   *
   * DENTRO DE `tx`, e nao depois: o `throw CouponExhaustedException` do debito
   * reverte pedido, comanda, conta e baixa de estoque no mesmo rollback — o
   * aceite inteiro nao aconteceu, e o ticket segue na fila para o operador
   * decidir. Fora da transacao, um cupom debitado com o pedido revertido some
   * da promocao sem que ninguem tenha comido, e um pedido materializado com o
   * debito revertido da o cupom de graca para sempre.
   *
   * SEM `couponId` NAO HA O QUE DEBITAR. COM `couponId` E SEM O SERVICO, O
   * ACEITE FALHA FECHADO: a dependencia e opcional por causa das specs, e o
   * lado seguro de "opcional" e recusar o aceite — nunca conceder o desconto
   * sem registro. Em producao o container injeta o servico (provado em
   * `grafo-de-injecao.spec.ts`), entao esta recusa so aparece num processo
   * montado errado, que e exatamente onde ela precisa aparecer.
   */
  private async debitarCupom(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    ticket: { id: string; couponId: string | null; customerPhone: string },
  ): Promise<void> {
    if (!ticket.couponId) return;
    if (!this.coupons) {
      throw new ServiceUnavailableException(
        'O debito do cupom deste pedido nao esta disponivel neste processo; ' +
          'o aceite foi cancelado para nao conceder o desconto sem registro',
      );
    }
    await this.coupons.redeemOnAccept(
      tx,
      { tenantId, branchId },
      {
        id: ticket.id,
        couponId: ticket.couponId,
        customerPhone: ticket.customerPhone,
      },
    );
  }

  private async assertPricesUnchanged(
    tenantId: string,
    branchId: string,
    lines: SnapshotLine[],
  ) {
    const products = await this.prisma.product.findMany({
      where: {
        tenantId,
        branchId,
        id: { in: lines.map((line) => line.productId) },
      },
      select: { id: true, priceCents: true, isActive: true, isAvailable: true },
    });
    const current = new Map(products.map((product) => [product.id, product]));

    const changed = lines.filter((line) => {
      const product = current.get(line.productId);
      if (!product?.isActive || !product.isAvailable) return true;
      // Compara o preço BASE, não o da linha: `unitPriceCents` passou a incluir
      // os complementos, e comparar o total contra o preço do produto marcaria
      // como "cardápio mudou" todo pedido que tem qualquer adicional.
      return product.priceCents !== basePriceOf(line);
    });

    if (changed.length > 0) {
      throw new ConflictException({
        message: 'O cardapio mudou desde que o cliente montou este pedido',
        items: changed.map((line) => ({
          name: line.name,
          pedidoCents: basePriceOf(line),
          atualCents: current.get(line.productId)?.priceCents ?? null,
        })),
      });
    }
  }

  /**
   * O ACEITE DO PEDIDO NA MESA (Loja App v5, D5) — o pedido do link entra na
   * CONTA DA MESA ABERTA, e nao numa conta nova.
   *
   * `OrdersService.createSentForSession` e o unico caminho: ele cria o pedido
   * ja ENVIADO (comanda, linhas na conta da sessao, estoque) numa transacao e
   * chama o `extend` na ultima fase dela, onde este metodo REIVINDICA o ticket
   * com o mesmo CAS do aceite de retirada/entrega — `status: PENDING_REVIEW`,
   * `releasedToStoreAt` presente e prazo vivo no `where`. Quem perde o CAS
   * reverte comanda, conta e estoque junto, como no outro caminho.
   *
   * Tickets novos persistem a identidade da sessao admitida. O aceite so
   * pendura o pedido nessa mesma sessao aberta; fechar/reabrir a mesa nao
   * transfere o ticket para as pessoas do atendimento seguinte. Tickets
   * legados, com tableSessionId nulo, preservam a comparacao temporal:
   *
   *   - nenhuma sessao aberta → 409 `PUBLIC_TABLE_CLOSED`; o operador abre a
   *     mesa e aceita de novo (a mesma regra que barrou o cliente, S-06);
   *   - sessao aberta DEPOIS do pedido → 409 `PUBLIC_TABLE_SESSION_CHANGED`
   *     (revisao da onda 1c, M2). A mesa foi fechada e reaberta entre o pedido
   *     e o aceite — o TTL do ticket e de horas —, e quem esta sentado agora
   *     nao e quem pediu. Sem esta recusa, os itens e o nome do casal que ja
   *     foi embora caiam na conta da familia que sentou depois, e a regra "o
   *     garcom abriu a mesa = prova de presenca" provava a presenca de OUTRA
   *     pessoa. Nao ha desfecho honesto alem de o operador recusar o ticket.
   *
   * No fallback legado, a comparacao e entre dois `DEFAULT now()` do Postgres
   * (`TableSession.openedAt` e `PublicOrderTicket.createdAt`), e a ordem e
   * estrita por construcao: a admissao so grava o ticket depois de ler a
   * sessao aberta, e a sessao seguinte so nasce depois de a anterior fechar.
   *
   * NAO HA CUPOM AQUI (revisao da onda 1c, M4). O desconto do link iria para
   * `Bill.discountCents` da conta COMPARTILHADA, e o desconto manual do garcom
   * (`BillsService.applyDiscount`) SUBSTITUI esse valor em vez de somar — o
   * cliente pagaria mais do que confirmou, e a divisao da conta nao seria
   * reproporcionada. A admissao ja recusa; um ticket assim (dado antigo) e
   * recusado aqui com `PUBLIC_TABLE_COUPON_REFUSED`.
   *
   * NAO HA COBRANCA ONLINE AQUI. A admissao ja recusa Pix/cartao online com
   * `TABLE`; se um ticket assim existir (dado antigo, requisicao montada a
   * mao), o aceite recusa em vez de migrar uma cobranca para uma conta
   * compartilhada — frente de dinheiro que esta onda nao abre.
   */
  /** O bilhete sabe de qual marca veio; o pedido herda no mesmo commit do aceite. */
  private async levarMarcaAoPedido(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    ticketId: string,
    orderId: string,
  ) {
    const origem = await tx.publicOrderTicket.findFirst({
      where: { tenantId, branchId, id: ticketId },
      select: { brandId: true },
    });
    if (!origem?.brandId) return;
    await tx.order.updateMany({
      where: { tenantId, branchId, id: orderId },
      data: { brandId: origem.brandId },
    });
  }

  private async aceitarNaMesa(
    user: JwtPayload,
    branchId: string,
    ticket: {
      id: string;
      tableId: string | null;
      tableSessionId?: string | null;
      createdAt: Date;
      customerName: string;
      customerPhone: string;
      customerNote: string | null;
      totalCents: number;
      discountCents: number;
      couponId: string | null;
    },
    lines: SnapshotLine[],
    onlineRail: PaymentChargeRail | null,
  ) {
    if (!this.orders) {
      throw new ServiceUnavailableException(
        'O aceite de pedido na mesa nao esta disponivel neste processo; o ' +
          'pedido segue na fila',
      );
    }
    if (onlineRail) {
      throw new ConflictException(
        'Pedido na mesa com pagamento online nao pode ser aceito por este ' +
          'caminho; recuse e peca ao cliente para pedir de novo pagando na mesa',
      );
    }
    if (ticket.couponId || ticket.discountCents > 0) {
      throw new ConflictException({
        code: PUBLIC_TABLE_COUPON_REFUSED,
        message:
          'Pedido na mesa com cupom nao pode ser aceito: o desconto iria para a ' +
          'conta da mesa inteira. Recuse e peca ao cliente para pedir de novo sem o cupom.',
      });
    }
    if (!ticket.tableId) {
      throw new ConflictException(
        'Este pedido de mesa nao tem mesa registrada e nao pode ser aceito',
      );
    }

    // A sessao ABERTA da mesa, agora. `orderBy` por seguranca: a unicidade de
    // uma sessao aberta por mesa e regra do salao, nao CHECK do banco.
    const sessao = await this.prisma.tableSession.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableId: ticket.tableId,
        status: TableSessionStatus.OPEN,
      },
      select: { id: true, openedAt: true },
      orderBy: { openedAt: 'desc' },
    });
    if (!sessao) {
      throw new ConflictException({
        code: PUBLIC_TABLE_CLOSED,
        message:
          'A mesa deste pedido nao esta aberta. Abra a mesa no salao e aceite de novo.',
      });
    }
    // A mesa foi fechada e reaberta DEPOIS do pedido: a sessao aberta e de
    // outro atendimento. Ver o cabecalho deste metodo.
    if (
      ticket.tableSessionId
        ? sessao.id !== ticket.tableSessionId
        : sessao.openedAt.getTime() > ticket.createdAt.getTime()
    ) {
      throw new ConflictException({
        code: PUBLIC_TABLE_SESSION_CHANGED,
        message:
          'A mesa foi fechada e reaberta depois deste pedido: quem esta sentado ' +
          'agora nao e quem pediu. Recuse o pedido.',
      });
    }

    const resultado = await this.orders.createSentForSession(
      user,
      {
        tableSessionId: sessao.id,
        origin: OrderOrigin.PUBLIC_LINK,
        customerName: ticket.customerName,
        customerPhone: ticket.customerPhone,
        fulfillmentNote: ticket.customerNote ?? undefined,
        // O desconto CONGELADO no ticket, pelo mesmo motivo do outro caminho.
        discountCents: ticket.discountCents,
        items: lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
          // A observacao do cliente ja passou por `sanitizeText` na entrada;
          // aqui ela vai para `OrderItem.notes`, que a comanda imprime.
          notes: line.note,
          modifiers: (line.modifiers ?? []).map((modifier) => ({
            modifierId: modifier.modifierId,
            quantity: modifier.quantity,
          })),
        })),
      },
      async (tx, order) => {
        const claimed = await tx.publicOrderTicket.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            id: ticket.id,
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            releasedToStoreAt: { not: null },
            expiresAt: { gt: new Date() },
          },
          data: {
            status: PublicOrderTicketStatus.ACCEPTED,
            orderId: order.orderId,
            reviewedBy: user.sub,
            reviewedAt: new Date(),
          },
        });
        if (claimed.count === 0) {
          const current = await tx.publicOrderTicket.findFirst({
            where: { tenantId: user.tenantId, branchId, id: ticket.id },
            select: { status: true },
          });
          throw new ConflictException(
            current?.status === PublicOrderTicketStatus.PENDING_REVIEW
              ? 'Este pedido expirou'
              : 'Este pedido ja foi revisado',
          );
        }

        await this.levarMarcaAoPedido(
          tx,
          user.tenantId,
          branchId,
          ticket.id,
          order.orderId,
        );

        // A conta da mesa recebe EXATAMENTE o total que o cliente confirmou,
        // ou o aceite nao acontece — mesma regra do outro caminho.
        if (order.totalCents !== ticket.totalCents) {
          throw new ConflictException({
            message:
              'O total do pedido interno nao bate com o total que o cliente confirmou',
            confirmadoCents: ticket.totalCents,
            calculadoCents: order.totalCents,
          });
        }

        await this.debitarCupom(tx, user.tenantId, branchId, ticket);

        await this.audit.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: user.sub,
          action: 'public_order.accepted',
          entity: 'PublicOrderTicket',
          entityId: ticket.id,
          metadata: {
            orderId: order.orderId,
            totalCents: ticket.totalCents,
            tableId: ticket.tableId,
            tableSessionId: order.tableSessionId,
          },
        });
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'PublicOrderTicket',
          aggregateId: ticket.id,
          eventType: 'public_order.accepted',
          payload: {
            ticketId: ticket.id,
            orderId: order.orderId,
            status: PublicOrderTicketStatus.ACCEPTED,
            tableSessionId: order.tableSessionId,
          },
          metadata: { source: 'PublicOrderInboxService.aceitarNaMesa' },
          createdBy: user.sub,
        });
      },
    );

    const orderId = resultado.created.orderId;
    const publicarAceite = () => {
      this.signals.ticketAccepted();
      this.realtime.emitToBranch(
        user.tenantId,
        branchId,
        'public_order.accepted',
        { ticketId: ticket.id, orderId, deliveryCreated: false },
      );
    };
    if (!this.prisma.deferAfterCommitIfActive(publicarAceite)) publicarAceite();

    // `deliveryCreated: false` e o normal da mesa, como na retirada: nao ha
    // corrida a criar.
    return { ticketId: ticket.id, orderId, deliveryCreated: false };
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Selecione uma filial');
    }
    return user.branchId;
  }
}

/**
 * O preço do PRODUTO dentro de uma linha que já soma complementos.
 *
 * A conferência de preço no aceite pergunta "o produto mudou de valor desde que
 * o cliente montou o pedido?". Com os complementos embutidos em
 * `unitPriceCents`, comparar direto acusaria mudança em todo pedido com
 * adicional — e o operador veria um alarme falso a cada aceite.
 */
function basePriceOf(line: SnapshotLine): number {
  const extras = (line.modifiers ?? []).reduce(
    (total, modifier) => total + modifier.priceCents * modifier.quantity,
    0,
  );
  return line.unitPriceCents - extras;
}
