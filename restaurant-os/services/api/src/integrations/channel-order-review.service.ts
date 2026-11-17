import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  DeliveryStatus,
  IntegrationEntityType,
  IntegrationRecordOperation,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProductType,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import {
  descendingDateIdWhere,
  type PreparedCursorRequest,
} from '../common/pagination/cursor-page';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { AddressSearchService } from '../delivery/address-search.service';
/*
 * A MESMA funcao que o cancelamento interno e o CAN do parceiro usam para
 * derrubar a corrida dentro da transacao de quem cancelou o pedido. Uma
 * terceira copia divergiria na primeira correcao feita so numa delas.
 */
import { cancelDeliveryWithin } from '../delivery/cancel-delivery-within';
/*
 * A FORMULA DA PROMESSA, IMPORTADA (A3/F5). O canal e o TERCEIRO criador de
 * corrida, e deixa-lo de fora era o que mantinha o prazo do parceiro medido
 * contra o ETA do proprio despacho — a mesma trapaca que a frente fecha nos
 * outros dois.
 */
import { isOrderReadyToLeave } from '../delivery/delivery-kitchen-schedule';
import { computeDeliveryPromise } from '../delivery/delivery-promise';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AdapterRegistryService } from './adapter-registry.service';
import type { AwaitingChannelOrderSort } from './dto/awaiting-channel-orders-query.dto';
import { readChannelFulfillmentNote } from '../documents/channel-fulfillment-note-reader';
import { openChannelBillWithin, planChannelBill } from './channel-bill';
import {
  openTicketsByStation,
  raiseChannelStationIssueForLink,
  routeChannelOrderItems,
  settleChannelStationIssues,
} from './channel-item-station';
import {
  ACCEPT_CONSUMER_CANCELLATION_COMMAND,
  DENY_CONSUMER_CANCELLATION_COMMAND,
  loadConsumerCancellationCommands,
  resolveConsumerCancellation,
  storedLogisticsTimeline,
} from './channel-consumer-cancellation';
import {
  disputeAcceptReasonsOf,
  disputeAlternativesOf,
  disputeProposalViolation,
  disputeTimeoutActionOf,
} from './channel-dispute-alternatives';
import {
  CANCELLATION_REFUSED_ISSUE_TYPE,
  cancellationTargetKey,
  loadLatestCancellationCommands,
  previousStateOf,
  resolveChannelCancellation,
  syntheticCancellationEvents,
  type ChannelCancellation,
} from './channel-cancellation-state';
import {
  extractChannelDelivery,
  preparationStartsInFuture,
  resolveScheduledPreparationStart,
  type ChannelLogisticsEvent,
  type ChannelOrderPayload,
} from './channel-order-materializer';
// A MESMA regra do Sob Demanda, importada em vez de reescrita: duas copias da
// pergunta "o parceiro recusou de verdade?" divergiriam no primeiro ajuste, e
// e ela que separa recusa provada de resposta nao confirmada.
import {
  partnerDefinitelyRefused,
  type AdapterContext,
} from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  cancellationCodeOf,
  cancellationQuotaFor,
  IFOOD_CANCELLATION_QUOTA,
  summarizeCancellationQuota,
  type CancellationAttempt,
  type CancellationCodeQuota,
} from './ifood-cancellation-quota';
import {
  loadKillSwitchInput,
  resolveKillSwitch,
} from './integration-kill-switch';
import { integrationEffectBlocked } from './integration-kill-switch.service';
import {
  resolveAuthority,
  type AuthorityPolicyInput,
} from './integration-authority';
import {
  enqueueProviderCommandWithin,
  loadReadySignalFacts,
  planManualReadySignal,
  readySignalHeld,
} from './provider-command-enqueue';
import {
  channelOriginArticle,
  isChannelOrderOrigin,
  isPartnerDelivery,
  partnerDeliveryLabel,
} from '../orders/channel-origin';

export const CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS = 8 * 60;

/**
 * Status em que um pedido de canal JA ACEITO ainda pode ser cancelado com
 * aviso ao parceiro. Lista BRANCA, nao "tudo menos terminal": um status novo
 * no enum nao pode virar cancelavel sem alguem decidir isso. DRAFT fica de
 * fora porque rascunho se RECUSA (`reject`), nao se cancela.
 */
export const CANCELLABLE_ACCEPTED_STATUSES: readonly OrderStatus[] = [
  OrderStatus.SENT,
  OrderStatus.IN_PREPARATION,
  OrderStatus.PARTIALLY_READY,
  OrderStatus.READY,
];

function awaitingDateIdWhere(
  request: PreparedCursorRequest,
  sort: AwaitingChannelOrderSort,
): Prisma.OrderWhereInput {
  if (sort !== 'oldest') {
    return descendingDateIdWhere('createdAt', request);
  }

  const snapshot: Prisma.OrderWhereInput = {
    createdAt: { lte: request.asOf },
  };
  if (!request.after) return snapshot;
  return {
    AND: [
      snapshot,
      {
        OR: [
          { createdAt: { gt: request.after.createdAt } },
          {
            createdAt: request.after.createdAt,
            id: { gt: request.after.id },
          },
        ],
      },
    ],
  };
}

/**
 * Contrato do item (7) do plano logistica+financeiro v2, pinado entre os
 * agentes: os metodos novos vivem em adapters/ifood.adapter.ts (outro agente e
 * o dono do arquivo). Duck-typing tipado local ate o tipo IntegrationAdapter
 * ganhar as assinaturas — metodo ausente degrada para "indisponivel", nunca
 * quebra a rota.
 */
type IfoodLogisticsCapable = {
  validatePickupCode?: (
    context: AdapterContext,
    externalId: string,
    code: string,
  ) => Promise<{ valid: boolean }>;
  verifyDeliveryCode?: (
    context: AdapterContext,
    externalId: string,
    code: string,
  ) => Promise<{ valid: boolean }>;
  fetchDeliveryTracking?: (
    context: AdapterContext,
    externalId: string,
  ) => Promise<Record<string, unknown>>;
  /**
   * Contrato (3) da homologacao onda 1 — metodos que vivem em
   * adapters/ifood.adapter.ts (outro agente e o dono do arquivo):
   * - fetchCancellationReasons: a lista de motivos exibida vem SEMPRE da API
   *   do parceiro — hardcode reprova homologacao;
   * - respondDispute: resposta da Plataforma de Negociacao;
   * - supportedCommands: e por ele que se decide se REQUEST_CANCELLATION com
   *   codigo do catalogo e exigivel do operador.
   * Metodo ausente degrada para "indisponivel", nunca quebra a rota.
   */
  fetchCancellationReasons?: (
    context: AdapterContext,
    externalId: string,
  ) => Promise<Array<{ code: string; description: string }>>;
  respondDispute?: (
    context: AdapterContext,
    disputeId: string,
    response:
      | { kind: 'ACCEPT' }
      // A sonda provou que o parceiro EXIGE `reason` no reject (400
      // DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT sem ele): o body carrega o
      // motivo do operador ate o adapter, integro.
      | { kind: 'REJECT'; body?: Record<string, unknown> }
      | { kind: 'ALTERNATIVE'; body: Record<string, unknown> },
  ) => Promise<{ ok: boolean; raw?: unknown }>;
  supportedCommands?: readonly string[];
};

/** Resposta do GET /channel-orders/:id/tracking quando nao ha o que rastrear. */
type TrackingUnavailable = {
  unavailable: true;
  reason: 'NOT_ALLOCATED' | 'NOT_IFOOD_LOGISTICS' | 'PROVIDER_ERROR';
};

/** Campos do tracking que repassamos — shape parcial confirmado, tudo opcional. */
const TRACKING_FIELDS = [
  'latitude',
  'longitude',
  'expectedDelivery',
  'trackDate',
  'pickupEtaStart',
  'deliveryEtaEnd',
] as const;

/** O que a consulta traz da politica — subconjunto do que `resolveAuthority` le. */
type AuthorityPolicyRow = AuthorityPolicyInput;

/**
 * O destino da rota decidido ANTES da transacao do aceite.
 *
 * Cada recusa carrega o motivo porque ele vai para a auditoria: a diferenca
 * entre "entrega do parceiro" e "geocodificacao falhou" e a diferenca entre
 * nao fazer nada e cadastrar a coordenada do cliente.
 */
type DeliveryRouteResolution =
  | {
      kind: 'CREATE';
      addressLine: string;
      neighborhood: string | null;
      latitude: number;
      longitude: number;
      feeCents: number | null;
      /**
       * De onde a coordenada veio — payload do parceiro, geocodificacao ou,
       * em `NO_COORDINATES`, o PONTO DA FILIAL como alfinete provisorio: o
       * endereco existe em texto mas nenhuma fonte o localizou, e a entrega
       * precisa existir mesmo assim para a Central de Rotas lista-la e
       * despacha-la (antes, o pedido aceito simplesmente nao tinha corrida —
       * e ninguem descobria ate o cliente ligar). O marcador tambem vai em
       * `DeliveryOrder.routeSource` para a corrida dizer que o alfinete nao
       * e do cliente.
       */
      source: 'PAYLOAD' | 'GEOCODED' | 'NO_COORDINATES';
    }
  | {
      kind: 'SKIP';
      reason:
        | 'NOT_DELIVERY'
        | 'NO_LINK'
        | 'PARTNER_LOGISTICS'
        | 'NO_ADDRESS'
        | 'NO_COORDINATES';
    };

/**
 * Campos de EXIBICAO OBRIGATORIA da fila de aceite, achatados no nivel raiz.
 *
 * As observacoes da entrega nao tem coluna: so existem na nota do pedido
 * (`Obs.:`), entao a fila as le de la com o mesmo leitor da comanda — sem
 * segunda consulta ao espelho por pedido (a fila devolve ate 100 linhas). O
 * resto vem do vinculo, congelado na materializacao. Tudo anulavel: null e
 * "o parceiro nao mandou", nunca valor inventado.
 */
function flattenAwaitingDisplay(
  fulfillmentNote: string | null,
  link:
    | {
        pickupCode?: string | null;
        customerPhoneLocalizer?: string | null;
        customerDocument?: string | null;
        paymentContext?: unknown;
        benefits?: unknown;
      }
    | null
    | undefined,
) {
  const note = readChannelFulfillmentNote(fulfillmentNote);
  return {
    deliveryObservations: note.deliveryObservations,
    // Observacao do PEDIDO (extraInfo): a chamada de aceite tambem precisa
    // dela — e a cozinha vai ler na comanda.
    orderObservations: note.orderObservations,
    pickupCode: link?.pickupCode ?? null,
    customerPhoneLocalizer: link?.customerPhoneLocalizer ?? null,
    customerDocument: link?.customerDocument ?? null,
    payment: (link?.paymentContext as { methods?: unknown[] } | null) ?? null,
    benefits: (link?.benefits as unknown[] | null) ?? null,
  };
}

/**
 * Hora PROMETIDA ao cliente para esta entrega (`DeliveryOrder.promisedAt`).
 *
 * O adiamento do preparo protegia so a comanda: a entrega nascia PENDING com
 * `placedAt` = agora e nada dizia que ela e de amanha as 20h. Consequencias
 * reais: a Central de Rotas oferecia despachar 34 horas antes da janela, e o
 * backlog da Sinapse (que mede pelo `placedAt` da PENDING mais antiga)
 * anunciava "a mais antiga ha 600 min" sobre um atraso que nao existe.
 *
 * Null em pedido imediato — que e o que "sem promessa de horario" significa.
 * Nunca vira `placedAt`: prometer o que ninguem prometeu e pior que nao saber.
 */
/**
 * O PREPARO MAXIMO DA FILIAL quando ela nao tem linha de configuracao.
 *
 * Mesmo 40 do `@default` da coluna e dos outros dois criadores de corrida.
 * Divergir aqui faria o pedido do canal nascer com um prazo diferente do
 * pedido do balcao na MESMA filial, e ninguem conseguiria explicar a
 * diferenca olhando a tela.
 */
const PREPARO_MAXIMO_PADRAO_MIN = 40;

export function promisedDeliveryAt(
  link:
    | {
        orderTiming?: string | null;
        scheduledTo?: Date | string | null;
      }
    | null
    | undefined,
): Date | null {
  if (!link) return null;
  if (String(link.orderTiming ?? '').toUpperCase() !== 'SCHEDULED') return null;
  if (!link.scheduledTo) return null;
  const at =
    link.scheduledTo instanceof Date
      ? link.scheduledTo
      : new Date(link.scheduledTo);
  return Number.isFinite(at.getTime()) ? at : null;
}

/**
 * A decisao humana sobre o pedido que chegou de um canal externo.
 *
 * O pedido do marketplace nasce aqui como rascunho e NAO produz efeito: nao
 * abre comanda e nao e confirmado no parceiro. Este servico e onde alguem do
 * restaurante decide — e e o aceite que dispara os dois.
 *
 * A ordem importa e nao e negociavel: primeiro grava aqui, depois enfileira o
 * comando para o parceiro. Confirmar no iFood antes de conseguir gravar
 * assumiria com o cliente um pedido que a casa nao registrou.
 */
@Injectable()
export class ChannelOrderReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
    private readonly stock: StockService,
    private readonly addressSearch: AddressSearchService,
    // Opcionais NO FIM: os harnesses existentes constroem o servico com cinco
    // argumentos posicionais. Sem eles as rotas de logistica degradam para
    // "parceiro indisponivel" — nunca quebram.
    @Optional()
    private readonly connections?: IntegrationConnectionsService,
    @Optional()
    private readonly registry?: AdapterRegistryService,
  ) {}

  /**
   * Cache do tracking por pedido, 30s: o parceiro impoe 1 req/30s por pedido
   * e uma tela com auto-refresh estouraria o limite no segundo tique.
   */
  private readonly trackingCache = new Map<
    string,
    { expiresAt: number; value: Record<string, unknown> | TrackingUnavailable }
  >();

  /**
   * Fila de pedidos de canal aguardando decisao.
   *
   * Mais antigo primeiro: quem espera ha mais tempo e quem corre mais risco de
   * ter o pedido cancelado por decurso de prazo do parceiro.
   */
  async listAwaiting(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    const rows = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        origin: { not: OrderOrigin.INTERNAL },
        status: OrderStatus.DRAFT,
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        id: true,
        code: true,
        origin: true,
        originRef: true,
        channel: true,
        customerName: true,
        customerPhone: true,
        fulfillmentNote: true,
        brandId: true,
        brand: { select: { name: true } },
        subtotalCents: true,
        totalCents: true,
        createdAt: true,
        // Agendamento congelado no vinculo: sem ele a fila nao distingue um
        // agendado das 19h30 de um imediato "atrasando ha 3 horas" — e o chip
        // AGENDADO do front le exatamente `orderTiming`/`scheduledTo` daqui.
        channelLink: {
          select: {
            orderTiming: true,
            scheduledTo: true,
            preparationStartAt: true,
            // Relogio do PARCEIRO (A-06): o cronometro do SLA conta daqui.
            partnerCreatedAt: true,
            // Exibicao obrigatoria NA CHAMADA de aceite: localizador, codigo
            // de coleta, bandeira/troco, cupom e CPF vem do vinculo (sem
            // segunda leitura por pedido).
            pickupCode: true,
            customerPhoneLocalizer: true,
            customerDocument: true,
            paymentContext: true,
            benefits: true,
          },
        },
        items: {
          select: {
            id: true,
            quantity: true,
            unitPriceCents: true,
            notes: true,
            product: { select: { name: true } },
          },
        },
      },
    });
    // Achatado no shape que a fila consome (AwaitingChannelOrder.orderTiming
    // no NIVEL RAIZ). Pedido sem vinculo (link publico) segue com null — a
    // ausencia nunca vira chip.
    return rows.map(({ channelLink, ...order }) => ({
      ...order,
      orderTiming: channelLink?.orderTiming ?? null,
      scheduledTo: channelLink?.scheduledTo ?? null,
      preparationStartAt: channelLink?.preparationStartAt ?? null,
      partnerCreatedAt: channelLink?.partnerCreatedAt ?? null,
      ...flattenAwaitingDisplay(order.fulfillmentNote, channelLink),
    }));
  }

  async listAwaitingPage(
    user: JwtPayload,
    request: PreparedCursorRequest,
    sort: AwaitingChannelOrderSort = 'recent',
  ) {
    const branchId = this.requireBranch(user);
    const where: Prisma.OrderWhereInput = {
      tenantId: user.tenantId,
      branchId,
      origin: { not: OrderOrigin.INTERNAL },
      status: OrderStatus.DRAFT,
    };
    const snapshotWhere: Prisma.OrderWhereInput = {
      AND: [where, { createdAt: { lte: request.asOf } }],
    };
    const overdueCutoff = new Date(
      request.asOf.getTime() - CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS * 1_000,
    );
    const [rows, total, oldest, overdueCount] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [where, awaitingDateIdWhere(request, sort)],
        },
        orderBy:
          sort === 'oldest'
            ? [{ createdAt: 'asc' }, { id: 'asc' }]
            : [{ createdAt: 'desc' }, { id: 'desc' }],
        take: request.limit + 1,
        select: {
          id: true,
          code: true,
          origin: true,
          originRef: true,
          channel: true,
          customerName: true,
          customerPhone: true,
          fulfillmentNote: true,
          brandId: true,
          brand: { select: { name: true } },
          subtotalCents: true,
          totalCents: true,
          createdAt: true,
          channelLink: {
            select: {
              orderTiming: true,
              scheduledTo: true,
              preparationStartAt: true,
              partnerCreatedAt: true,
              // Mesmos campos de exibicao obrigatoria do `listAwaiting`.
              pickupCode: true,
              customerPhoneLocalizer: true,
              customerDocument: true,
              paymentContext: true,
              benefits: true,
            },
          },
          items: {
            select: {
              id: true,
              quantity: true,
              unitPriceCents: true,
              notes: true,
              product: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.order.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [snapshotWhere],
        },
      }),
      this.prisma.order.aggregate({
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [snapshotWhere],
        },
        _min: { createdAt: true },
      }),
      this.prisma.order.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [
            snapshotWhere,
            {
              // O RELOGIO DO ACEITE CONTA DA CHEGADA, SEMPRE — inclusive no
              // AGENDADO (29/08/2026).
              //
              // A homologacao do iFood
              // (guides/modules/order/homologation, "Confirmacao de pedidos")
              // exige confirmar DELIVERY e TAKEOUT em ate 8 minutos
              // "independente do orderTiming (imediato ou agendado)". Ate aqui
              // havia um terceiro ramo — `preparationStartAt <= corte` — que
              // trocava o relogio do agendado pelo inicio do PREPARO, e errava
              // nos dois sentidos: um pedido que chega hoje para amanha so
              // entraria na contagem amanha (o avaliador cria o agendado,
              // espera 8 minutos e ninguem na loja e avisado), e um agendado
              // de hoje cuja janela de preparo ja abriu nascia "vencido" no
              // segundo em que chegou, sem que o operador tivesse um minuto.
              //
              // SAO DOIS RELOGIOS E OS DOIS ESTAO CERTOS NO QUE MEDEM. Este
              // mede ACEITAR e so vale enquanto o pedido esta em DRAFT. Quem
              // mede COMECAR O PREPARO — e impede a cozinha, o "pronto" e o
              // despacho de acontecerem horas antes da hora combinada —
              // continua sendo `preparationStartAt`, nos tres `accept*` e nos
              // guardas de `notifyReady`/`notifyDispatched`. Trocar um pelo
              // outro foi o defeito; por isso ele sai DAQUI e so daqui.
              //
              // Gemeo de `channelAcceptanceDeadlineMs` do front
              // (apps/web/src/components/orders/orders.utils.ts): servidor e
              // tela precisam contar o mesmo prazo, senao a fila acusa um
              // numero que o cronometro do card contradiz.
              OR: [
                // Relogio do PARCEIRO (A-06): quando ele existe, vence o
                // `createdAt` local — o iFood conta os 8 min de quando o
                // cliente fechou o pedido, e o nosso registro nasce no
                // polling, ate 30 s depois.
                {
                  channelLink: {
                    partnerCreatedAt: { lte: overdueCutoff },
                  },
                },
                // Sem relogio do parceiro (pedido sem vinculo, ou vinculo
                // anterior a A-06): o local e o unico que ha.
                {
                  AND: [
                    { createdAt: { lte: overdueCutoff } },
                    {
                      OR: [
                        { channelLink: { is: null } },
                        { channelLink: { partnerCreatedAt: null } },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
    ]);
    return {
      rows: rows.map(({ channelLink, ...order }) => ({
        ...order,
        orderTiming: channelLink?.orderTiming ?? null,
        scheduledTo: channelLink?.scheduledTo ?? null,
        preparationStartAt: channelLink?.preparationStartAt ?? null,
        partnerCreatedAt: channelLink?.partnerCreatedAt ?? null,
        ...flattenAwaitingDisplay(order.fulfillmentNote, channelLink),
      })),
      summary: {
        total,
        oldestCreatedAt: oldest._min.createdAt?.toISOString() ?? null,
        overdueCount,
        overdueAfterSeconds: CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
      },
    };
  }

  async accept(user: JwtPayload, orderId: string) {
    const branchId = this.requireBranch(user);
    const order = await this.loadAwaiting(user.tenantId, branchId, orderId);

    // Rota resolvida ANTES da transacao: geocodificar e chamada de rede, e
    // rede dentro da transacao seguraria as linhas do pedido pelo tempo do
    // Mapbox responder. O que entra na transacao e so o resultado.
    const route = await this.resolveDeliveryRoute(
      user.tenantId,
      branchId,
      order,
    );
    // A promessa acompanha a rota: so existe prazo de entrega onde existe
    // entrega, e so e calculada fora da transacao pelo mesmo motivo que ela.
    const promessa =
      route.kind === 'CREATE'
        ? await this.promessaDaCorrida(
            user.tenantId,
            branchId,
            order.channelLink,
          )
        : null;

    // AGENDADO: aceitar e assumir o compromisso — abrir cozinha e outra
    // decisao, do relogio. Com `preparationStartAt` futuro o pedido vira SENT
    // sem comanda; o tick de channel-scheduled-orders abre na hora certa.
    // Quando o parceiro omite o inicio do preparo, a janela de entrega manda:
    // aceitar as 10h um pedido de amanha nao pode acender a cozinha agora.
    const preparationStartAt = resolveScheduledPreparationStart(
      order.channelLink,
    );
    const deferKitchen = preparationStartsInFuture(preparationStartAt);
    const derivedPreparationStart =
      deferKitchen && !order.channelLink?.preparationStartAt
        ? preparationStartAt
        : null;

    const accepted = await this.prisma.$transaction(async (tx) => {
      // Transicao CONDICIONADA ao estado lido. Dois operadores clicando juntos:
      // o segundo altera zero linhas e recebe conflito, em vez de abrir uma
      // segunda comanda para o mesmo pedido.
      const promoted = await tx.order.updateMany({
        // tenantId/branchId REPETIDOS mesmo com o id ja escopado na leitura:
        // e a defesa que sobrevive a uma refatoracao que troque a origem do
        // id — o update nunca alcanca pedido de outro cliente.
        where: {
          id: order.id,
          tenantId: user.tenantId,
          branchId,
          status: OrderStatus.DRAFT,
        },
        data: { status: OrderStatus.SENT, sentAt: new Date() },
      });
      if (promoted.count !== 1) {
        throw new ConflictException('Este pedido ja foi revisado.');
      }

      if (derivedPreparationStart) {
        await tx.channelOrderLink.updateMany({
          where: { orderId: order.id, tenantId: user.tenantId },
          data: { preparationStartAt: derivedPreparationStart },
        });
      }

      // MESMO gate da materializacao (writeChannelOrder) e do tick de
      // agendados: comanda so abre quando a matriz de autoridade concede.
      // Sem ele, uma conexao com comanda do PDV externo produziria em DOBRO —
      // uma comanda aqui e outra la.
      if (!deferKitchen && this.mayCreateKitchenTickets(order)) {
        await this.openKitchenTickets(tx, order);
      }

      // Baixa de estoque, se a matriz de autoridade conceder.
      //
      // Reusa o caminho do pedido de salao de proposito: ele ja respeita o
      // momento configurado na filial, e ja e idempotente por
      // `stockConsumedAt` mais checagem de movimento duplicado. Uma baixa
      // propria aqui seria uma segunda regra para manter em sincronia com a
      // primeira — e divergiriam no primeiro ajuste.
      //
      // O gate e a matriz: quando o marketplace segue dono do estoque, baixar
      // aqui contaria a mesma venda duas vezes.
      if (this.mayApplyStockEffects(order)) {
        await this.stock.consumeOrderItemsAtTiming(
          tx,
          user,
          order.items.map((item) => item.id),
          'ON_ORDER_SENT',
        );
      }

      // A CONTA, quando a matriz concede faturamento. Na MESMA transacao pelo
      // mesmo motivo da entrega logo abaixo: uma conta gravada depois existe
      // numa janela em que o aceite pode ter revertido, e o fechamento do dia
      // passaria a somar uma venda que nao aconteceu.
      await this.openChannelBill(
        tx,
        { tenantId: user.tenantId, branchId },
        order,
      );

      // Entrega na MESMA transacao do aceite, como o link publico faz: o caso
      // ruim do contrario e o pior possivel — comida na cozinha e nada na
      // Central de Rotas, que ninguem descobre ate o cliente ligar.
      if (route.kind === 'CREATE') {
        await tx.deliveryOrder.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.id,
            code: order.code ?? `#IF-${order.id.slice(0, 6).toUpperCase()}`,
            customerName: order.customerName?.trim() || 'Cliente iFood',
            phone: order.customerPhone,
            addressLine: route.addressLine,
            neighborhood: route.neighborhood,
            latitude: route.latitude,
            longitude: route.longitude,
            // Alfinete provisorio na filial (ver DeliveryRouteResolution).
            routeSource:
              route.source === 'NO_COORDINATES' ? 'NO_COORDINATES' : undefined,
            items: order.items.map((item) => ({
              name: item.product.name,
              qty: item.quantity,
            })),
            totalCents: order.totalCents ?? 0,
            deliveryFeeCents: route.feeCents,
            status: DeliveryStatus.PENDING,
            // AGENDADO: a entrega herda a hora prometida ao cliente. Sem
            // isto a rota nascia identica a de um pedido imediato e podia
            // ser despachada horas antes da janela — o adiamento da cozinha
            // valia so para a comanda.
            promisedAt: promisedDeliveryAt(order.channelLink),
            // O PRAZO CONTRA O QUAL A PONTUALIDADE E MEDIDA (A3/F5).
            // Congelado no aceite e nunca reescrito pelo despacho — ver
            // `promessaDaCorrida`.
            promisedDeadlineAt: promessa?.promisedDeadlineAt,
          },
        });
      }

      await this.enqueueProviderCommand(
        tx,
        order,
        ProviderCommandType.ACCEPT_ORDER,
      );

      return tx.order.findUniqueOrThrow({
        where: {
          tenantId_branchId_id: {
            tenantId: user.tenantId,
            branchId,
            id: order.id,
          },
        },
        select: { id: true, code: true, status: true, origin: true },
      });
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_order.accepted',
      entity: 'Order',
      entityId: order.id,
      after: {
        origin: order.origin,
        originRef: order.originRef,
        // "Nao criou rota" sem motivo vira chamado de suporte sem resposta.
        delivery:
          route.kind === 'CREATE'
            ? { created: true, source: route.source }
            : { created: false, reason: route.reason },
        // Cozinha adiada tem que ser auditavel: "aceitei e nao apareceu na
        // cozinha" e exatamente o comportamento certo de um agendado.
        ...(deferKitchen
          ? {
              kitchenDeferredTo: preparationStartAt?.toISOString() ?? null,
              ...(derivedPreparationStart
                ? { kitchenDeferSource: 'SCHEDULED_WINDOW' }
                : {}),
            }
          : {}),
      },
    });
    this.realtime.emitToBranch(user.tenantId, branchId, 'order.sent', {
      orderId: order.id,
    });
    return accepted;
  }

  /**
   * Aceite vindo DO PARCEIRO (CFM do Gestor de Pedidos ou de outro sistema).
   *
   * MESMO pipeline do aceite humano — comanda por estacao, estoque gated pela
   * matriz, rota de entrega — com exatamente duas diferencas deliberadas:
   * NAO enfileira ACCEPT_ORDER de volta (foi o parceiro quem confirmou;
   * ecoar o comando confirmaria duas vezes) e NAO exige operador (o ator da
   * auditoria e 'PARTNER_SYNC').
   *
   * IDEMPOTENTE E SILENCIOSO no conflito: o polling reentrega CFM e o aceite
   * humano pode ter vencido a corrida — pedido que ja saiu do DRAFT retorna
   * null sem erro, porque os dois caminhos confirmando juntos e o cenario
   * NORMAL da sincronizacao de status, nao uma falha.
   *
   * PEDIDO QUE NASCE CONFIRMADO nao passa por aqui como DRAFT nenhuma vez: o
   * lojista confirmou no app do Gestor de Pedidos ANTES do nosso polling, a
   * pagina traz CFM e a materializacao cria o pedido ja em SENT. Sem
   * tratamento, esse pedido ficava PARA SEMPRE sem linha na Central de Rotas
   * e sem baixa de estoque — os unicos lugares que criam rota e consomem
   * insumo sao os tres `accept*`, todos condicionados a DRAFT. Por isso o
   * ramo nao-DRAFT nao e mais um `return null` seco: ele completa os efeitos
   * que faltaram (`backfillPartnerConfirmedEffects`), de forma idempotente.
   */
  async acceptFromPartner(input: {
    tenantId: string;
    branchId: string;
    orderId: string;
  }) {
    const { tenantId, branchId, orderId } = input;
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, branchId },
      select: {
        id: true,
        code: true,
        status: true,
        origin: true,
        originRef: true,
        channel: true,
        customerName: true,
        customerPhone: true,
        totalCents: true,
        channelLink: {
          select: {
            connectionId: true,
            merchantRef: true,
            externalId: true,
            orderTiming: true,
            scheduledTo: true,
            preparationStartAt: true,
            // Ver `loadAwaiting`: a conta do canal nasce destes dois.
            prepaid: true,
            deliveryFeeCents: true,
            connection: {
              select: {
                authorityPolicies: {
                  where: { entityType: IntegrationEntityType.ORDER },
                  take: 1,
                },
              },
            },
          },
        },
        // Rota ja existente e o gate do backfill: sem isto a varredura
        // geocodificaria o mesmo pedido a cada ciclo de polling.
        delivery: { select: { id: true } },
        items: {
          select: {
            id: true,
            kitchenStationId: true,
            quantity: true,
            unitPriceCents: true,
            // Marca de baixa ja feita: idem, evita reprocessar todo ciclo.
            stockConsumedAt: true,
            product: { select: { name: true } },
          },
        },
      },
    });
    // Sem pedido ou pedido interno: nada a fazer. Silencio e o contrato — o
    // CFM reentregue a cada polling nao pode virar ruido.
    if (!order) return null;
    if (order.origin === OrderOrigin.INTERNAL) return null;
    if (order.status !== OrderStatus.DRAFT) {
      // Ja saiu do DRAFT: ou alguem aceitou antes (e os efeitos existem, e o
      // backfill nao acha nada a fazer), ou o pedido NASCEU confirmado e
      // nunca passou por aceite nenhum — o caso que deixava comida pronta
      // sem rota e estoque contando insumo ja consumido.
      await this.backfillPartnerConfirmedEffects(tenantId, branchId, order);
      return null;
    }

    const route = await this.resolveDeliveryRoute(tenantId, branchId, order);
    // A promessa acompanha a rota — ver `promessaDaCorrida`.
    const promessa =
      route.kind === 'CREATE'
        ? await this.promessaDaCorrida(tenantId, branchId, order.channelLink)
        : null;
    // Mesma regra do aceite automatico: agendado sem `preparationStartAt` no
    // payload nao pode virar preparo imediato.
    const preparationStartAt = resolveScheduledPreparationStart(
      order.channelLink,
    );
    const deferKitchen = preparationStartsInFuture(preparationStartAt);
    const derivedPreparationStart =
      deferKitchen && !order.channelLink?.preparationStartAt
        ? preparationStartAt
        : null;
    // Ator sintetico para os caminhos que pedem JwtPayload (baixa de
    // estoque): tenant e filial reais, autoria da sincronizacao.
    const actor = { sub: 'PARTNER_SYNC', tenantId, branchId } as JwtPayload;

    const promotedOrder = await this.prisma.$transaction(async (tx) => {
      const promoted = await tx.order.updateMany({
        where: {
          id: order.id,
          tenantId,
          branchId,
          status: OrderStatus.DRAFT,
        },
        data: { status: OrderStatus.SENT, sentAt: new Date() },
      });
      // Corrida com o aceite humano (ou outro tick): quem chegou primeiro
      // venceu e o resultado final e o mesmo — conflito idempotente
      // silencioso, sem excecao.
      if (promoted.count !== 1) return null;

      if (derivedPreparationStart) {
        await tx.channelOrderLink.updateMany({
          where: { orderId: order.id, tenantId },
          data: { preparationStartAt: derivedPreparationStart },
        });
      }

      // Mesmo gate de comanda do aceite humano — a matriz nao muda por o
      // aceite ter vindo do parceiro.
      if (!deferKitchen && this.mayCreateKitchenTickets(order)) {
        await this.openKitchenTickets(tx, order);
      }

      if (this.mayApplyStockEffects(order)) {
        await this.stock.consumeOrderItemsAtTiming(
          tx,
          actor,
          order.items.map((item) => item.id),
          'ON_ORDER_SENT',
        );
      }

      if (route.kind === 'CREATE') {
        await tx.deliveryOrder.create({
          data: {
            tenantId,
            branchId,
            orderId: order.id,
            code: order.code ?? `#IF-${order.id.slice(0, 6).toUpperCase()}`,
            customerName: order.customerName?.trim() || 'Cliente iFood',
            phone: order.customerPhone,
            addressLine: route.addressLine,
            neighborhood: route.neighborhood,
            latitude: route.latitude,
            longitude: route.longitude,
            // Alfinete provisorio na filial (ver DeliveryRouteResolution).
            routeSource:
              route.source === 'NO_COORDINATES' ? 'NO_COORDINATES' : undefined,
            items: order.items.map((item) => ({
              name: item.product.name,
              qty: item.quantity,
            })),
            totalCents: order.totalCents ?? 0,
            deliveryFeeCents: route.feeCents,
            status: DeliveryStatus.PENDING,
            // AGENDADO: a entrega herda a hora prometida ao cliente. Sem
            // isto a rota nascia identica a de um pedido imediato e podia
            // ser despachada horas antes da janela — o adiamento da cozinha
            // valia so para a comanda.
            promisedAt: promisedDeliveryAt(order.channelLink),
            // O PRAZO CONTRA O QUAL A PONTUALIDADE E MEDIDA (A3/F5).
            // Congelado no aceite e nunca reescrito pelo despacho — ver
            // `promessaDaCorrida`.
            promisedDeadlineAt: promessa?.promisedDeadlineAt,
          },
        });
      }

      // A conta, se a matriz conceder. Mesma transacao, mesmo motivo do
      // aceite humano.
      await this.openChannelBill(tx, { tenantId, branchId }, order);

      // SEM enqueueProviderCommand de proposito: o ACCEPT veio DO parceiro.
      // Devolver um ACCEPT_ORDER ecoaria a confirmacao que ja aconteceu la.

      return tx.order.findUniqueOrThrow({
        where: {
          tenantId_branchId_id: { tenantId, branchId, id: order.id },
        },
        select: { id: true, code: true, status: true, origin: true },
      });
    });
    if (!promotedOrder) return null;

    await this.audit.create({
      tenantId,
      branchId,
      // Autoria da SINCRONIZACAO, nunca de uma pessoa: atribuir a alguem
      // faria a auditoria apontar quem nunca tocou neste pedido.
      userId: null,
      action: 'channel_order.accepted_from_partner',
      entity: 'Order',
      entityId: order.id,
      after: {
        actor: 'PARTNER_SYNC',
        origin: order.origin,
        originRef: order.originRef,
        delivery:
          route.kind === 'CREATE'
            ? { created: true, source: route.source }
            : { created: false, reason: route.reason },
        ...(deferKitchen
          ? {
              kitchenDeferredTo: preparationStartAt?.toISOString() ?? null,
              ...(derivedPreparationStart
                ? { kitchenDeferSource: 'SCHEDULED_WINDOW' }
                : {}),
            }
          : {}),
      },
    });
    this.realtime.emitToBranch(tenantId, branchId, 'order.sent', {
      orderId: order.id,
    });
    return promotedOrder;
  }

  /**
   * Aceite AUTOMATICO (onda 2): a conexao com `autoAcceptOrders` ligado
   * confirma sozinha o pedido recem-materializado — e o que Saipos/Anota AI
   * fazem, e sem isso o iFood cancela com penalidade quem nao confirma em
   * 8 minutos.
   *
   * MESMO pipeline do aceite humano — comanda gated pela matriz, estoque,
   * rota de entrega, agendado sem abrir cozinha antes da hora — e, ao
   * contrario do CFM do parceiro, ENFILEIRA o ACCEPT_ORDER de volta: aqui
   * quem decide e o nosso lado, e o parceiro ainda esta esperando a
   * confirmacao.
   *
   * IDEMPOTENTE E SILENCIOSO no conflito, como acceptFromPartner: o humano
   * pode ter vencido a corrida (ou o proprio hook rodar duas vezes) e o
   * resultado final e o mesmo pedido aceito — null, nunca excecao. O gate da
   * config e REVALIDADO aqui dentro (nao so no hook do sync): um toggle
   * desligado entre a materializacao e a promocao tem que valer.
   *
   * Recusa automatica NAO existe de proposito: recusar e decisao humana.
   */
  async acceptAutomatic(input: {
    tenantId: string;
    branchId: string;
    orderId: string;
  }) {
    const { tenantId, branchId, orderId } = input;
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, branchId },
      select: {
        id: true,
        code: true,
        status: true,
        origin: true,
        originRef: true,
        channel: true,
        customerName: true,
        customerPhone: true,
        totalCents: true,
        channelLink: {
          select: {
            connectionId: true,
            merchantRef: true,
            externalId: true,
            orderTiming: true,
            scheduledTo: true,
            preparationStartAt: true,
            // Ver `loadAwaiting`: a conta do canal nasce destes dois.
            prepaid: true,
            deliveryFeeCents: true,
            connection: {
              select: {
                // O gate mora na CONFIG da conexao deste pedido — nao num
                // parametro do chamador — para que o metodo seja seguro
                // mesmo chamado por engano.
                config: true,
                authorityPolicies: {
                  where: { entityType: IntegrationEntityType.ORDER },
                  take: 1,
                },
              },
            },
          },
        },
        items: {
          select: {
            id: true,
            kitchenStationId: true,
            quantity: true,
            unitPriceCents: true,
            product: { select: { name: true } },
          },
        },
      },
    });
    // Silencio nos mesmos casos do CFM: o hook pos-commit reentrega em
    // varredura e nada disso pode virar ruido.
    if (!order) return null;
    if (order.origin === OrderOrigin.INTERNAL) return null;
    if (order.status !== OrderStatus.DRAFT) return null;
    // Sem vinculo nao ha parceiro para confirmar; sem toggle nao ha mandato.
    if (!order.channelLink) return null;
    if (!autoAcceptEnabled(order.channelLink.connection?.config ?? null)) {
      return null;
    }

    const route = await this.resolveDeliveryRoute(tenantId, branchId, order);
    // A promessa acompanha a rota — ver `promessaDaCorrida`.
    const promessa =
      route.kind === 'CREATE'
        ? await this.promessaDaCorrida(tenantId, branchId, order.channelLink)
        : null;
    // AGENDADO tambem quando o parceiro NAO mandou `preparationStartDateTime`:
    // sem isto, um pedido com `orderTiming: SCHEDULED` para amanha as 20h caia
    // no ramo "imediato" e o automatismo — sem ninguem no circuito para
    // perceber — mandava produzir hoje e baixava o estoque junto.
    const preparationStartAt = resolveScheduledPreparationStart(
      order.channelLink,
    );
    const deferKitchen = preparationStartsInFuture(preparationStartAt);
    // O tick dos agendados so elege vinculo com `preparationStartAt`
    // preenchido: adiar a comanda sem gravar a hora deixaria o pedido sem
    // comanda para sempre.
    const derivedPreparationStart =
      deferKitchen && !order.channelLink.preparationStartAt
        ? preparationStartAt
        : null;
    // Ator sintetico para a baixa de estoque: tenant e filial reais, autoria
    // do automatismo.
    const actor = { sub: 'AUTO_ACCEPT', tenantId, branchId } as JwtPayload;

    const promotedOrder = await this.prisma.$transaction(async (tx) => {
      const promoted = await tx.order.updateMany({
        where: {
          id: order.id,
          tenantId,
          branchId,
          status: OrderStatus.DRAFT,
        },
        data: { status: OrderStatus.SENT, sentAt: new Date() },
      });
      // Corrida com o aceite humano (ou com o CFM do parceiro): quem chegou
      // primeiro venceu — conflito idempotente silencioso.
      if (promoted.count !== 1) return null;

      if (derivedPreparationStart) {
        await tx.channelOrderLink.updateMany({
          where: { orderId: order.id, tenantId },
          data: { preparationStartAt: derivedPreparationStart },
        });
      }

      if (!deferKitchen && this.mayCreateKitchenTickets(order)) {
        await this.openKitchenTickets(tx, order);
      }

      if (this.mayApplyStockEffects(order)) {
        await this.stock.consumeOrderItemsAtTiming(
          tx,
          actor,
          order.items.map((item) => item.id),
          'ON_ORDER_SENT',
        );
      }

      if (route.kind === 'CREATE') {
        await tx.deliveryOrder.create({
          data: {
            tenantId,
            branchId,
            orderId: order.id,
            code: order.code ?? `#IF-${order.id.slice(0, 6).toUpperCase()}`,
            customerName: order.customerName?.trim() || 'Cliente iFood',
            phone: order.customerPhone,
            addressLine: route.addressLine,
            neighborhood: route.neighborhood,
            latitude: route.latitude,
            longitude: route.longitude,
            // Alfinete provisorio na filial (ver DeliveryRouteResolution).
            routeSource:
              route.source === 'NO_COORDINATES' ? 'NO_COORDINATES' : undefined,
            items: order.items.map((item) => ({
              name: item.product.name,
              qty: item.quantity,
            })),
            totalCents: order.totalCents ?? 0,
            deliveryFeeCents: route.feeCents,
            status: DeliveryStatus.PENDING,
            // AGENDADO: a entrega herda a hora prometida ao cliente. Sem
            // isto a rota nascia identica a de um pedido imediato e podia
            // ser despachada horas antes da janela — o adiamento da cozinha
            // valia so para a comanda.
            promisedAt: promisedDeliveryAt(order.channelLink),
            // O PRAZO CONTRA O QUAL A PONTUALIDADE E MEDIDA (A3/F5).
            // Congelado no aceite e nunca reescrito pelo despacho — ver
            // `promessaDaCorrida`.
            promisedDeadlineAt: promessa?.promisedDeadlineAt,
          },
        });
      }

      // A conta, se a matriz conceder. Mesma transacao, mesmo motivo do
      // aceite humano.
      await this.openChannelBill(tx, { tenantId, branchId }, order);

      // A DIFERENCA deliberada para o CFM: aqui a confirmacao e NOSSA e o
      // parceiro ainda espera o accept — o comando volta. Idempotente pela
      // chave do diario: se o humano ja enfileirou, o upsert nao reabre.
      await this.enqueueProviderCommand(
        tx,
        order,
        ProviderCommandType.ACCEPT_ORDER,
      );

      return tx.order.findUniqueOrThrow({
        where: {
          tenantId_branchId_id: { tenantId, branchId, id: order.id },
        },
        select: { id: true, code: true, status: true, origin: true },
      });
    });
    if (!promotedOrder) return null;

    await this.audit.create({
      tenantId,
      branchId,
      // Autoria do AUTOMATISMO, nunca de uma pessoa: atribuir a alguem faria a
      // auditoria apontar quem nunca viu este pedido.
      userId: null,
      action: 'channel_order.accepted_automatically',
      entity: 'Order',
      entityId: order.id,
      after: {
        actor: 'AUTO_ACCEPT',
        origin: order.origin,
        originRef: order.originRef,
        delivery:
          route.kind === 'CREATE'
            ? { created: true, source: route.source }
            : { created: false, reason: route.reason },
        ...(deferKitchen
          ? {
              kitchenDeferredTo: preparationStartAt?.toISOString() ?? null,
              // Hora DERIVADA da janela de entrega (o parceiro omitiu o
              // inicio do preparo) fica nomeada: quem auditar precisa saber
              // que a hora nao veio do iFood.
              ...(derivedPreparationStart
                ? { kitchenDeferSource: 'SCHEDULED_WINDOW' }
                : {}),
            }
          : {}),
      },
    });
    this.realtime.emitToBranch(tenantId, branchId, 'order.sent', {
      orderId: order.id,
    });
    return promotedOrder;
  }

  /**
   * Recusa o pedido.
   *
   * O motivo e OBRIGATORIO e vai para a auditoria: recusa sem motivo registrado
   * e indistinguivel de erro operacional quando alguem for investigar por que o
   * cliente nao recebeu.
   *
   * Quando a conexao suporta cancelamento no parceiro, o CODIGO do catalogo
   * dele (GET cancellation-reasons) tambem e obrigatorio: recusar no iFood e
   * `requestCancellation` com `cancellationCode`, e sem codigo o parceiro
   * devolve 400 — a recusa local existiria e o cliente seguiria esperando.
   * O desfecho e ASSINCRONO (evento CANCELLED ou CANCELLATION_REQUEST_FAILED
   * no polling) e um FAILED nao reverte a recusa local: ele entra na linha do
   * tempo para o operador ver que o parceiro nao aceitou.
   */
  async reject(
    user: JwtPayload,
    orderId: string,
    reason: string,
    cancellationCode?: string,
  ) {
    const branchId = this.requireBranch(user);
    const motivo = reason?.trim();
    if (!motivo || motivo.length < 3) {
      throw new BadRequestException('Informe o motivo da recusa.');
    }
    const codigo = cancellationCode?.trim() || null;
    const order = await this.loadAwaiting(user.tenantId, branchId, orderId);

    // A exigencia do codigo e da CONEXAO, nao um default: so quando o adapter
    // declara REQUEST_CANCELLATION e que o parceiro vai receber o pedido de
    // cancelamento — e ai o codigo do catalogo dele e obrigatorio.
    //
    // O adapter e consultado SEMPRE que ha vinculo (nao so na falta do
    // codigo): e ele que decide se o comando enfileirado tem para onde ir.
    const partner = order.channelLink
      ? await this.partnerAdapter(
          user.tenantId,
          branchId,
          order.channelLink.connectionId,
        )
      : null;
    const supportsCancellation =
      partner?.adapter.supportedCommands?.includes('REQUEST_CANCELLATION') ===
      true;
    if (!codigo && supportsCancellation) {
      throw new BadRequestException({
        code: 'CHANNEL_CANCELLATION_CODE_REQUIRED',
        message:
          'Este canal exige um motivo do catalogo do parceiro: escolha um ' +
          'codigo de cancelamento (GET /channel-orders/:id/cancellation-reasons).',
      });
    }
    // A COTA DO PARCEIRO ANTES DE QUALQUER EFEITO LOCAL. Recusa com um codigo
    // ja esgotado seria ignorada pelo iFood: o rascunho ficaria recusado aqui
    // e vivo la, com o cliente esperando. So vale quando o comando de fato
    // vai sair (adapter que suporta o cancelamento) e ha codigo escolhido.
    if (codigo && supportsCancellation && order.channelLink) {
      const nowMs = Date.now();
      this.assertCancellationQuota(
        await this.cancellationAttempts(
          {
            tenantId: user.tenantId,
            branchId,
            connectionId: order.channelLink.connectionId,
          },
          nowMs,
        ),
        codigo,
        nowMs,
      );
    }

    const rejected = await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.order.updateMany({
        where: {
          id: order.id,
          tenantId: user.tenantId,
          branchId,
          status: OrderStatus.DRAFT,
        },
        data: {
          status: OrderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: motivo,
        },
      });
      if (cancelled.count !== 1) {
        throw new ConflictException('Este pedido ja foi revisado.');
      }
      if (order.channelLink) {
        await settleChannelStationIssues(
          tx,
          {
            tenantId: user.tenantId,
            branchId,
            connectionId: order.channelLink.connectionId,
          },
          { endedOrderId: order.id },
        );
      }

      // A recusa LOCAL vem primeiro; o parceiro e avisado pelo diario. Com
      // codigo do catalogo o payload e o do contrato ({code, description}).
      //
      // Adapter CONHECIDO sem suporte ao comando: a entrada nasce ABANDONED
      // com o motivo humano — PENDING seria mentira, porque o drain filtra
      // por comando suportado e a linha ficaria "aguardando" para sempre
      // enquanto o pedido segue vivo no parceiro. ABANDONED e terminal e
      // auditavel; adapter INDISPONIVEL neste processo (registry ausente)
      // segue PENDING, porque o processo do sync pode suporta-lo.
      await this.enqueueProviderCommand(
        tx,
        order,
        ProviderCommandType.REQUEST_CANCELLATION,
        codigo ? { code: codigo, description: motivo } : { reason: motivo },
        partner && !supportsCancellation
          ? {
              abandonReason:
                'Adapter da conexao nao suporta REQUEST_CANCELLATION: a ' +
                'recusa vale localmente, mas o parceiro NAO foi avisado.',
            }
          : undefined,
      );

      return tx.order.findUniqueOrThrow({
        where: {
          tenantId_branchId_id: {
            tenantId: user.tenantId,
            branchId,
            id: order.id,
          },
        },
        select: { id: true, code: true, status: true },
      });
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_order.rejected',
      entity: 'Order',
      entityId: order.id,
      after: {
        reason: motivo,
        originRef: order.originRef,
        ...(codigo ? { cancellationCode: codigo } : {}),
      },
    });
    this.realtime.emitToBranch(user.tenantId, branchId, 'order.cancelled', {
      orderId: order.id,
    });
    return rejected;
  }

  /**
   * Cancela um pedido do iFood JA ACEITO, avisando o parceiro.
   *
   * Ate aqui so a recusa do rascunho (`reject`) chegava ao parceiro. Um pedido
   * aceito — SENT, em preparo, pronto — so tinha o "Cancelar pedido" generico
   * de `OrdersService.cancel`, que cancela LOCALMENTE: a cozinha parava, e o
   * iFood seguia com o pedido vivo, o cliente esperando e a loja sendo
   * penalizada por um cancelamento que nunca foi pedido. E exatamente o passo
   * "confirmar -> cancelar" que a homologacao testa.
   *
   * A regra do codigo e a MESMA da recusa: quando a conexao suporta
   * REQUEST_CANCELLATION, o codigo do catalogo do parceiro e obrigatorio —
   * sem ele o parceiro devolve 400 e o cancelamento existiria so aqui.
   *
   * Tudo que muda localmente muda NA MESMA transacao: pedido, comandas
   * abertas, corrida e a intencao no diario. Um cancelamento que commita o
   * pedido e so depois derruba a corrida deixa o entregador a caminho de um
   * endereco onde ninguem espera mais nada.
   *
   * Kill switch: igual a recusa, nao ha gate explicito aqui — a intencao vai
   * para o diario e e o drain (`IntegrationSyncService`) que segura PENDING
   * enquanto a conexao estiver pausada ou a matriz negar COMMAND_PROVIDER.
   * Gatear aqui deixaria o pedido vivo nos dois lados com o cliente esperando.
   *
   * O desfecho no parceiro e ASSINCRONO (evento CANCELLED ou
   * CANCELLATION_REQUEST_FAILED no polling); por isso a UI diz "cancelamento
   * solicitado", nunca "cancelado".
   */
  async cancelAccepted(
    user: JwtPayload,
    orderId: string,
    input: { reason: string; cancellationCode?: string },
  ) {
    const branchId = this.requireBranch(user);
    const motivo = input.reason?.trim();
    if (!motivo || motivo.length < 3) {
      throw new BadRequestException('Informe o motivo do cancelamento.');
    }
    const codigo = input.cancellationCode?.trim() || null;

    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: {
        id: true,
        code: true,
        status: true,
        origin: true,
        originRef: true,
        channelLink: {
          select: { connectionId: true, merchantRef: true, externalId: true },
        },
        // O ESTADO ANTERIOR vai para o payload do comando: se o parceiro
        // recusar o cancelamento, "Reabrir pedido" devolve exatamente isto
        // em vez de adivinhar em que fase a producao estava.
        items: { select: { id: true, status: true } },
        kitchenTickets: { select: { id: true, status: true } },
        delivery: { select: { id: true, status: true } },
      },
    });
    if (!order) throw new NotFoundException('Pedido nao encontrado.');
    // So o pedido de marketplace (iFood, 99Food) COM vinculo tem para quem
    // pedir o cancelamento. O link publico e o pedido interno continuam no
    // cancelamento generico.
    if (!isChannelOrderOrigin(order.origin) || !order.channelLink) {
      throw new BadRequestException({
        code: 'CHANNEL_CANCEL_NOT_PARTNER_ORDER',
        message:
          'Este pedido nao tem vinculo com um aplicativo de entrega; use o cancelamento normal.',
      });
    }
    // Rascunho e decisao, nao cancelamento: a recusa e o caminho — e ela que
    // carrega as regras do SLA de aceite.
    if (order.status === OrderStatus.DRAFT) {
      throw new ConflictException({
        code: 'CHANNEL_CANCEL_USE_REJECT',
        message:
          'Este pedido ainda aguarda decisao: recuse-o em vez de cancelar.',
      });
    }
    if (!CANCELLABLE_ACCEPTED_STATUSES.includes(order.status)) {
      throw new ConflictException({
        code: 'CHANNEL_CANCEL_ORDER_TERMINAL',
        message:
          order.status === OrderStatus.CANCELLED
            ? 'Este pedido ja foi cancelado.'
            : 'Este pedido ja foi entregue; cancelar agora exige estorno.',
      });
    }

    // Mesma consulta da recusa: e o adapter que diz se o comando enfileirado
    // tem para onde ir — e, se tem, o codigo do catalogo e obrigatorio.
    const partner = await this.partnerAdapter(
      user.tenantId,
      branchId,
      order.channelLink.connectionId,
    );
    const supportsCancellation =
      partner?.adapter.supportedCommands?.includes('REQUEST_CANCELLATION') ===
      true;
    if (!codigo && supportsCancellation) {
      throw new BadRequestException({
        code: 'CHANNEL_CANCELLATION_CODE_REQUIRED',
        message:
          'Este canal exige um motivo do catalogo do parceiro: escolha um ' +
          'codigo de cancelamento (GET /channel-orders/:id/cancellation-reasons).',
      });
    }
    // A COTA DO PARCEIRO ANTES DE PARAR A COZINHA. Passar do teto com o mesmo
    // codigo faz o iFood IGNORAR a tentativa: o pedido ficaria CANCELLED aqui,
    // vivo la, o cliente esperando comida que ninguem vai fazer, e a loja
    // ainda levaria a punicao do cancelamento tardio. A saida e barata — a
    // cota e POR codigo, entao outro motivo do catalogo passa na hora.
    if (codigo && supportsCancellation) {
      const nowMs = Date.now();
      this.assertCancellationQuota(
        await this.cancellationAttempts(
          {
            tenantId: user.tenantId,
            branchId,
            connectionId: order.channelLink.connectionId,
          },
          nowMs,
        ),
        codigo,
        nowMs,
      );
    }

    const previousStatus = order.status;
    const link = order.channelLink;
    const { cancelled, delivery } = await this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        // CAS pelo status: entre a leitura e a escrita o parceiro pode ter
        // cancelado (CAN do polling) ou a entrega pode ter concluido. Um
        // update incondicional traria um pedido entregue de volta a CANCELLED.
        const transitioned = await tx.order.updateMany({
          where: {
            id: order.id,
            tenantId: user.tenantId,
            branchId,
            status: { in: [...CANCELLABLE_ACCEPTED_STATUSES] },
          },
          data: {
            status: OrderStatus.CANCELLED,
            cancelledAt: now,
            cancelReason: motivo,
          },
        });
        if (transitioned.count !== 1) {
          throw new ConflictException({
            code: 'CHANNEL_CANCEL_ORDER_CHANGED',
            message:
              'Este pedido mudou de estado durante o cancelamento. Atualize ' +
              'e tente de novo.',
          });
        }
        await settleChannelStationIssues(
          tx,
          {
            tenantId: user.tenantId,
            branchId,
            connectionId: link.connectionId,
          },
          { endedOrderId: order.id },
        );

        // A cozinha para junto — mesmo conjunto de status que o CAN do
        // parceiro derruba, para os dois cancelamentos serem indistinguiveis
        // na tela do KDS.
        await tx.kitchenTicket.updateMany({
          where: {
            orderId: order.id,
            tenantId: user.tenantId,
            branchId,
            status: {
              in: [
                KitchenTicketStatus.OPEN,
                KitchenTicketStatus.IN_PREPARATION,
                KitchenTicketStatus.READY,
              ],
            },
          },
          data: { status: KitchenTicketStatus.CANCELLED, cancelledAt: now },
        });

        // Corrida ja baixada LANCA e aborta tudo: dinheiro ja mudou de mao e
        // mercadoria ja foi entregue — isso e estorno no caixa, nao efeito de
        // um botao. O 409 e proprio para a tela explicar o que travou.
        let cancelledDelivery: Awaited<ReturnType<typeof cancelDeliveryWithin>>;
        try {
          cancelledDelivery = await cancelDeliveryWithin(
            tx,
            { tenantId: user.tenantId, branchId, orderId: order.id },
            { reason: motivo, cancelledById: user.sub },
          );
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
          throw new ConflictException({
            code: 'CHANNEL_CANCEL_DELIVERY_SETTLED',
            message:
              'A entrega deste pedido ja foi baixada. Cancelar agora exige ' +
              'estorno no caixa e devolucao da mercadoria.',
          });
        }

        // A intencao para o parceiro, com o MESMO contrato e a mesma
        // disposicao da recusa (ABANDONED quando o adapter conhecido nao
        // suporta o comando — PENDING seria mentira).
        //
        // O payload carrega, alem do contrato do adapter ({code,
        // description}), quem pediu, quando, e o ESTADO ANTERIOR do pedido
        // (`previousState`). O adapter le so `code`/`description`; o resto e
        // para a linha do tempo ("cancelamento solicitado por X: motivo") e
        // para o "Reabrir pedido" quando o parceiro recusa.
        //
        // `attemptEpoch`: pedido reaberto e cancelado DE NOVO precisa de uma
        // chave nova — a antiga aponta para a linha ABANDONED da recusa.
        const priorRequests = await tx.providerCommandJournal.count({
          where: {
            tenantId: user.tenantId,
            connectionId: link.connectionId,
            merchantRef: link.merchantRef,
            externalId: link.externalId,
            type: ProviderCommandType.REQUEST_CANCELLATION,
          },
        });
        await this.enqueueProviderCommand(
          tx,
          order,
          ProviderCommandType.REQUEST_CANCELLATION,
          {
            ...(codigo
              ? { code: codigo, description: motivo }
              : { reason: motivo }),
            orderId: order.id,
            requestedBy: user.sub,
            requestedAt: now.toISOString(),
            previousState: {
              orderStatus: previousStatus,
              items: order.items.map((item) => ({
                id: item.id,
                status: item.status,
              })),
              tickets: order.kitchenTickets.map((ticket) => ({
                id: ticket.id,
                status: ticket.status,
              })),
              delivery: order.delivery
                ? { id: order.delivery.id, status: order.delivery.status }
                : null,
            },
          },
          partner && !supportsCancellation
            ? {
                abandonReason:
                  'Adapter da conexao nao suporta REQUEST_CANCELLATION: o ' +
                  'cancelamento vale localmente, mas o parceiro NAO foi avisado.',
              }
            : undefined,
          priorRequests,
        );

        const row = await tx.order.findUniqueOrThrow({
          where: {
            tenantId_branchId_id: {
              tenantId: user.tenantId,
              branchId,
              id: order.id,
            },
          },
          select: { id: true, code: true, status: true },
        });
        return { cancelled: row, delivery: cancelledDelivery };
      },
    );

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_order.cancelled',
      entity: 'Order',
      entityId: order.id,
      after: {
        reason: motivo,
        originRef: order.originRef,
        externalId: order.channelLink.externalId,
        previousStatus,
        ...(codigo ? { cancellationCode: codigo } : {}),
      },
    });
    this.realtime.emitToBranch(user.tenantId, branchId, 'order.cancelled', {
      orderId: order.id,
    });
    // A Central de Rotas so sabe que a corrida caiu DEPOIS do commit — antes
    // dele o fato ainda podia reverter.
    if (delivery) {
      this.realtime.emitToBranch(user.tenantId, branchId, 'delivery.updated', {
        deliveryOrderId: delivery.deliveryId,
        transition: 'cancel',
      });
    }
    return cancelled;
  }

  /**
   * ONDE A LOJA ESTA NA COTA DE CANCELAMENTOS DO IFOOD.
   *
   * A doc do parceiro: no maximo 5 eventos por usuario e por CODIGO de
   * cancelamento a cada 12 h (`CANCELLATION_REQUESTED` e
   * `CANCELLATION_REQUEST_FAILED`). Da sexta em diante a tentativa e
   * IGNORADA — nao gera evento nenhum, nao volta erro util, simplesmente
   * some. Sem esta contagem o sistema cancelava localmente, o iFood ignorava
   * o pedido, e o pedido seguia VIVO la com o cliente esperando.
   *
   * A janela e por CONEXAO (a credencial que fala com o parceiro) e conta as
   * tentativas que chegaram (ou vao chegar) ao iFood: linha ABANDONED nunca
   * virou requisicao — o adapter nao suportava o comando — e por isso nao
   * gastou cota.
   */
  private async cancellationAttempts(
    scope: { tenantId: string; branchId: string; connectionId: string },
    nowMs: number,
  ): Promise<CancellationAttempt[]> {
    const rows = await this.prisma.providerCommandJournal.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: scope.connectionId,
        type: ProviderCommandType.REQUEST_CANCELLATION,
        createdAt: {
          gte: new Date(nowMs - IFOOD_CANCELLATION_QUOTA.windowMs),
        },
        status: { not: ProviderCommandStatus.ABANDONED },
      },
      select: { payload: true, createdAt: true },
    });
    return rows.map((row) => ({
      code: cancellationCodeOf(row.payload),
      atMs: row.createdAt.getTime(),
    }));
  }

  /**
   * TRAVA ANTES DE CANCELAR LOCALMENTE quando o codigo escolhido ja bateu o
   * teto. Deixar passar seria o pior desfecho possivel: aqui o pedido fica
   * CANCELLED, no iFood ele continua vivo, o cliente espera comida que
   * ninguem vai fazer, e a loja ainda leva a punicao do cancelamento tardio.
   *
   * A saida existe e e barata: a cota e POR CODIGO, entao outro motivo do
   * catalogo do parceiro passa na hora. O erro carrega o que a tela precisa
   * dizer — quanto foi usado e quando a cota volta a subir.
   */
  private assertCancellationQuota(
    attempts: readonly CancellationAttempt[],
    code: string,
    nowMs: number,
  ): void {
    const quota = cancellationQuotaFor(attempts, code, nowMs);
    if (!quota.exhausted) return;
    throw new ConflictException({
      code: 'CHANNEL_CANCELLATION_QUOTA_EXHAUSTED',
      message:
        'O iFood aceita no maximo ' +
        `${IFOOD_CANCELLATION_QUOTA.maxPerCode} cancelamentos com o mesmo ` +
        'motivo a cada 12 horas, e este motivo ja bateu o limite: uma nova ' +
        'tentativa seria IGNORADA pelo parceiro e o pedido seguiria vivo la. ' +
        'Escolha outro motivo do catalogo.',
      cancellationCode: quota.code,
      used: quota.used,
      maxPerCode: IFOOD_CANCELLATION_QUOTA.maxPerCode,
      resetsAt:
        quota.resetsAtMs === null
          ? null
          : new Date(quota.resetsAtMs).toISOString(),
    });
  }

  /**
   * Motivos de cancelamento do CATALOGO DO PARCEIRO, ao vivo.
   *
   * A lista exibida vem SEMPRE da API (os codigos sao dinamicos por pedido e
   * hardcode reprova homologacao). Sem cache alem do request: o modal abre,
   * pergunta, mostra. Adapter sem o metodo => lista vazia — e o mesmo criterio
   * que dispensa o codigo na recusa, entao a UI continua coerente.
   *
   * CADA MOTIVO VEM COM A COTA (03/09/2026). O iFood ignora a partir do sexto
   * cancelamento com o MESMO codigo em 12 h; ate aqui o operador escolhia no
   * escuro e descobria o teto quando o pedido ficava vivo no parceiro. Agora
   * o motivo esgotado chega marcado, e o que esta na faixa de aviso
   * (4 de 5) tambem — da para trocar de motivo ANTES, nao depois.
   */
  async cancellationReasons(user: JwtPayload, orderId: string) {
    const branchId = this.requireBranch(user);
    const link = await this.loadChannelLink(user.tenantId, branchId, orderId);
    const partner = await this.partnerAdapter(
      user.tenantId,
      branchId,
      link.connectionId,
    );
    if (
      !partner ||
      typeof partner.adapter.fetchCancellationReasons !== 'function'
    ) {
      return [];
    }
    try {
      const reasons = await partner.adapter.fetchCancellationReasons(
        partner.context,
        link.externalId,
      );
      const nowMs = Date.now();
      const attempts = await this.cancellationAttempts(
        {
          tenantId: user.tenantId,
          branchId,
          connectionId: link.connectionId,
        },
        nowMs,
      );
      return (Array.isArray(reasons) ? reasons : []).flatMap((entry) => {
        const code =
          typeof entry?.code === 'string' && entry.code.trim()
            ? entry.code.trim()
            : null;
        if (!code) return [];
        // Codigo sem tentativa nenhuma nasce com a cota INTEIRA — a funcao ja
        // devolve isso, e por isso a lista de tentativas atravessa daqui em
        // vez de um resumo que so contem os codigos ja usados.
        const quota = cancellationQuotaFor(attempts, code, nowMs);
        return [
          {
            code,
            description:
              typeof entry.description === 'string' ? entry.description : code,
            quota: this.publicQuota(quota),
          },
        ];
      });
    } catch (error) {
      // O erro do parceiro e EXIBIVEL (o operador precisa saber por que o
      // modal nao carregou), nunca um 500 cru.
      throw new BadRequestException({
        code: 'CHANNEL_CANCELLATION_REASONS_UNAVAILABLE',
        message:
          'O parceiro nao devolveu os motivos de cancelamento agora. ' +
          'Tente novamente em instantes.',
        detail:
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code: unknown }).code)
            : undefined,
      });
    }
  }

  /**
   * Disputas ABERTAS da filial (Plataforma de Negociacao), prazo primeiro:
   * quem expira antes decide antes — depois do prazo e derrota automatica.
   */
  async listDisputes(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    // Vencimento LAZY antes de listar: disputa com prazo estourado nao e mais
    // acionavel — o parceiro ja decidiu sozinho. Sem esta marcacao o badge
    // exibia "pendencia com prazo" de disputas mortas ate alguem tentar
    // responder so para ouvir 409. Idempotente por construcao (updateMany
    // condicionado a OPEN + prazo passado).
    await this.prisma.channelOrderDispute.updateMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: 'OPEN',
        expiresAt: { lte: new Date() },
      },
      data: { status: 'EXPIRED' },
    });
    const disputes = await this.prisma.channelOrderDispute.findMany({
      where: { tenantId: user.tenantId, branchId, status: 'OPEN' },
      orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
      take: 50,
      select: {
        id: true,
        disputeId: true,
        orderId: true,
        externalId: true,
        action: true,
        scenario: true,
        expiresAt: true,
        status: true,
        payload: true,
        createdAt: true,
      },
    });
    // A loja de cada disputa: o chip da tela conta so as da marca em que se esta.
    const orderIds = disputes.flatMap((row) =>
      row.orderId ? [row.orderId] : [],
    );
    const orders = orderIds.length
      ? await this.prisma.order.findMany({
          where: { tenantId: user.tenantId, branchId, id: { in: orderIds } },
          select: { id: true, brandId: true },
        })
      : [];
    const brandOf = new Map(orders.map((row) => [row.id, row.brandId]));
    return disputes.map((row) => ({
      ...row,
      brandId: row.orderId ? (brandOf.get(row.orderId) ?? null) : null,
    }));
  }

  /**
   * Responde uma disputa ANTES do prazo: accept, reject ou alternativa
   * (REFUND com valor, ADDITIONAL_TIME com minutos — o corpo e do parceiro).
   *
   * Expirada => 409 SEM chamar o adapter (responder fora do prazo so gastaria
   * a chamada para ouvir nao). A resposta grava ANTES do realtime; o
   * settlement posterior pode sobrescrever com a resolucao do parceiro.
   */
  async respondDispute(
    user: JwtPayload,
    disputeId: string,
    input: {
      kind: 'ACCEPT' | 'REJECT' | 'ALTERNATIVE';
      body?: Record<string, unknown>;
    },
  ) {
    const branchId = this.requireBranch(user);
    const dispute = await this.prisma.channelOrderDispute.findFirst({
      where: { disputeId, tenantId: user.tenantId, branchId },
    });
    if (!dispute) throw new NotFoundException('Disputa nao encontrada.');
    if (dispute.status !== 'OPEN') {
      throw new ConflictException({
        code: 'CHANNEL_DISPUTE_ALREADY_RESOLVED',
        message: 'Esta disputa ja foi respondida ou resolvida.',
      });
    }
    const now = new Date();
    if (dispute.expiresAt && dispute.expiresAt.getTime() <= now.getTime()) {
      // Marca o vencimento (idempotente) e recusa: o parceiro ja decidiu.
      await this.prisma.channelOrderDispute.updateMany({
        where: { id: dispute.id, tenantId: user.tenantId, status: 'OPEN' },
        data: { status: 'EXPIRED' },
      });
      throw new ConflictException({
        code: 'CHANNEL_DISPUTE_EXPIRED',
        message: 'O prazo desta disputa venceu; o parceiro resolve sozinho.',
      });
    }

    // KILL SWITCH antes de claim e de rede: responder disputa e ESCRITA no
    // provedor com dinheiro na ponta (aceitar = reembolsar). `partnerAdapter`
    // resolve a conexao SEM filtrar status, entao sem esta linha uma conexao
    // PAUSED/DISCONNECTED — ou uma matriz rebaixada para espelho — continuava
    // aceitando reembolso no iFood depois de o operador "desligar tudo".
    // Mesma capability e mesmo 409 das escritas de merchant.
    const disputeGate = resolveKillSwitch(
      await loadKillSwitchInput(this.prisma, {
        tenantId: user.tenantId,
        connectionId: dispute.connectionId,
      }),
      'COMMAND_PROVIDER',
    );
    if (!disputeGate.allowed) {
      throw integrationEffectBlocked('COMMAND_PROVIDER', disputeGate.reason);
    }

    const partner = await this.partnerAdapter(
      user.tenantId,
      branchId,
      dispute.connectionId,
    );
    if (!partner || typeof partner.adapter.respondDispute !== 'function') {
      throw new BadRequestException({
        code: 'CHANNEL_DISPUTE_RESPOND_UNAVAILABLE',
        message: 'O parceiro nao esta disponivel para responder disputas.',
      });
    }
    // Traducao para o DIALETO DO PARCEIRO antes de qualquer escrita: REJECT
    // carrega {reason} (a sonda provou o 400 sem ele) e ALTERNATIVE resolve o
    // `alternativeId` do metadata do HANDSHAKE_DISPUTE + converte centavos e
    // minutos. Entrada invalida falha AQUI, sem gastar claim nem rede.
    const response = this.buildDisputeResponse(dispute.payload, input);

    // CLAIM antes da rede: N operadores com o badge aberto passam juntos pelo
    // check de OPEN — sem o claim, todos POSTariam ao parceiro e o segundo
    // enviaria uma resposta contraditoria sobre uma disputa ja decidida.
    // `respondedBy` nulo e o cadeado; quem perde recebe 409 sem gastar a
    // chamada do parceiro.
    const claimed = await this.prisma.channelOrderDispute.updateMany({
      where: {
        id: dispute.id,
        tenantId: user.tenantId,
        status: 'OPEN',
        respondedBy: null,
      },
      data: { respondedBy: user.sub, respondedAt: now },
    });
    if (claimed.count !== 1) {
      throw new ConflictException({
        code: 'CHANNEL_DISPUTE_RESPONSE_IN_FLIGHT',
        message:
          'Outra resposta desta disputa esta em andamento; aguarde o resultado.',
      });
    }

    let outcome: { ok: boolean; raw?: unknown };
    try {
      outcome = await partner.adapter.respondDispute(
        partner.context,
        dispute.disputeId,
        response,
      );
    } catch (error) {
      const reason =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code: unknown }).code).slice(0, 120)
          : 'CHANNEL_DISPUTE_PROVIDER_ERROR';

      // A DIFERENCA que decide tudo aqui nao e o erro — e o TIMEOUT. Mesma
      // regra inegociavel do Sob Demanda (`partnerDefinitelyRefused`).
      //
      // Recusa EXPLICITA (4xx, `retryable === false`) prova que a proposta
      // NAO valeu: o claim volta e o operador tenta de novo dentro do prazo.
      // Ja um timeout, um 5xx ou uma conexao cortada NAO dizem nada — a
      // resposta pode ter chegado e valido la. Devolver o claim nesse caso
      // convidava o operador a reenviar, e o parceiro devolvia 400
      // ("alternativa ja respondida") que a tela traduzia como "o parceiro
      // recusou" — afirmando o CONTRARIO do que aconteceu, com a disputa
      // presa em OPEN local para sempre.
      if (!partnerDefinitelyRefused(error)) {
        // Claim MANTIDO (nada de segunda resposta contraditoria) e o motivo
        // gravado na evidencia. Quem resolve e o HANDSHAKE_SETTLEMENT do
        // parceiro, que sobrescreve com a resolucao real.
        await this.noteDisputeUnconfirmed(user, dispute.id, reason);
        throw new ConflictException({
          code: 'CHANNEL_DISPUTE_RESPONSE_UNCONFIRMED',
          message:
            'Nao deu para confirmar a resposta com o parceiro. Ela pode ter valido: confira no Portal antes de responder de novo.',
          detail: reason,
        });
      }

      // A disputa segue OPEN e o claim e DEVOLVIDO: o operador (qualquer um)
      // pode tentar de novo dentro do prazo.
      await this.releaseDisputeClaim(user, dispute.id);
      throw new BadRequestException({
        code: 'CHANNEL_DISPUTE_RESPOND_FAILED',
        message:
          'O parceiro nao aceitou a resposta agora; tente novamente dentro do prazo.',
        detail: reason,
      });
    }
    if (outcome.ok !== true) {
      await this.releaseDisputeClaim(user, dispute.id);
      throw new BadRequestException({
        code: 'CHANNEL_DISPUTE_RESPOND_FAILED',
        message:
          'O parceiro recusou a resposta da disputa; confira os valores e tente de novo.',
      });
    }

    const status =
      input.kind === 'ACCEPT'
        ? 'ACCEPTED'
        : input.kind === 'REJECT'
          ? 'REJECTED'
          : 'ALTERNATIVE_SENT';
    // Condicionado a OPEN: uma corrida (settlement chegando junto) nao pode
    // sobrescrever um estado mais definitivo com a nossa resposta.
    const written = await this.prisma.channelOrderDispute.updateMany({
      where: { id: dispute.id, tenantId: user.tenantId, status: 'OPEN' },
      data: {
        status,
        respondedBy: user.sub,
        respondedAt: now,
        resolution: { response } as unknown as Prisma.InputJsonValue,
      },
    });
    if (written.count !== 1) {
      throw new ConflictException({
        code: 'CHANNEL_DISPUTE_ALREADY_RESOLVED',
        message: 'Esta disputa mudou de estado durante a resposta.',
      });
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_dispute.responded',
      entity: 'ChannelOrderDispute',
      entityId: dispute.id,
      after: { disputeId: dispute.disputeId, kind: input.kind, status },
    });
    // Gravou ANTES, avisa DEPOIS — a tela que invalidar ["channel-orders",
    // "disputes"] ja encontra o estado novo.
    this.realtime.emitToBranch(user.tenantId, branchId, 'channel.dispute', {
      disputeId: dispute.disputeId,
      orderId: dispute.orderId,
    });
    return { disputeId: dispute.disputeId, status };
  }

  /**
   * Devolve o cadeado da resposta quando a chamada ao parceiro falhou: so a
   * propria tentativa (mesmo `respondedBy`) e so enquanto OPEN — nunca apaga
   * a autoria de uma resposta que chegou a gravar.
   */
  /**
   * Resposta NAO CONFIRMADA (timeout/5xx/conexao cortada): o claim FICA e o
   * motivo entra na evidencia.
   *
   * Manter `respondedBy` e o que impede um segundo POST contraditorio sobre
   * uma disputa que pode ja ter sido decidida com a nossa proposta. A linha
   * segue OPEN de proposito: quem fecha e o HANDSHAKE_SETTLEMENT do parceiro.
   */
  private async noteDisputeUnconfirmed(
    user: JwtPayload,
    disputeRowId: string,
    reason: string,
  ) {
    try {
      const current = await this.prisma.channelOrderDispute.findFirst({
        where: { id: disputeRowId, tenantId: user.tenantId },
        select: { resolution: true },
      });
      const prior =
        current?.resolution &&
        typeof current.resolution === 'object' &&
        !Array.isArray(current.resolution)
          ? (current.resolution as Record<string, unknown>)
          : {};
      await this.prisma.channelOrderDispute.updateMany({
        where: {
          id: disputeRowId,
          tenantId: user.tenantId,
          status: 'OPEN',
          respondedBy: user.sub,
        },
        data: {
          resolution: {
            ...prior,
            unconfirmed: { reason, at: new Date().toISOString() },
          },
        },
      });
    } catch {
      // Registrar a evidencia nao pode mascarar o erro original do parceiro:
      // o claim mantido ja e a protecao que importa.
    }
  }

  private async releaseDisputeClaim(user: JwtPayload, disputeRowId: string) {
    try {
      await this.prisma.channelOrderDispute.updateMany({
        where: {
          id: disputeRowId,
          tenantId: user.tenantId,
          status: 'OPEN',
          respondedBy: user.sub,
        },
        data: { respondedBy: null, respondedAt: null },
      });
    } catch {
      // Falha ao devolver o claim nao pode mascarar o erro original do
      // parceiro; o pior caso e um 409 para a proxima tentativa.
    }
  }

  /**
   * Traduz a resposta CANONICA da tela (centavos inteiros, minutos) para o
   * dialeto do parceiro — e resolve o `alternativeId` a partir do metadata do
   * HANDSHAKE_DISPUTE guardado no payload da disputa.
   *
   * A traducao vive AQUI (nao no adapter) porque e este servico que tem o
   * payload da disputa; o adapter e sem estado. Corpo que ja fala o dialeto
   * (trouxe `alternativeId`) passa integro — e a valvula de escape para um
   * cenario novo do parceiro sem esperar deploy.
   */
  private buildDisputeResponse(
    disputePayload: Prisma.JsonValue,
    input: {
      kind: 'ACCEPT' | 'REJECT' | 'ALTERNATIVE';
      body?: Record<string, unknown>;
    },
  ):
    | { kind: 'ACCEPT'; body?: { reason: string; detailReason?: string } }
    | { kind: 'REJECT'; body: Record<string, unknown> }
    | { kind: 'ALTERNATIVE'; body: Record<string, unknown> } {
    if (input.kind === 'ACCEPT') {
      // ACEITAR TAMBEM TEM MOTIVO quando o evento oferece a lista
      // (`metadata.acceptCancellationReasons`). A doc do accept: o corpo so e
      // enviado nesse caso, e o `reason` tem de ser um dos codigos que AQUELA
      // disputa publicou. Sem lista, aceite sem corpo — como sempre foi.
      const offered = disputeAcceptReasonsOf(disputePayload);
      if (offered.length === 0) return { kind: 'ACCEPT' };
      const reason =
        typeof input.body?.reason === 'string'
          ? input.body.reason.trim().toUpperCase()
          : '';
      if (!reason) {
        throw new BadRequestException({
          code: 'CHANNEL_DISPUTE_ACCEPT_REASON_REQUIRED',
          message:
            'Esta disputa exige o motivo do aceite; escolha um dos que o ' +
            'iFood ofereceu no evento.',
          acceptReasons: offered,
        });
      }
      if (!offered.includes(reason)) {
        // Falhar aqui e melhor que gastar a chamada: o parceiro so aceita os
        // codigos que ELE listou para esta disputa, e o prazo esta correndo.
        throw new BadRequestException({
          code: 'CHANNEL_DISPUTE_ACCEPT_REASON_NOT_ALLOWED',
          message:
            'O iFood nao ofereceu este motivo para esta disputa; use um dos ' +
            'motivos do proprio evento.',
          acceptReasons: offered,
        });
      }
      const detail =
        typeof input.body?.detailReason === 'string'
          ? input.body.detailReason.trim().slice(0, 200)
          : '';
      return {
        kind: 'ACCEPT',
        body: detail ? { reason, detailReason: detail } : { reason },
      };
    }

    if (input.kind === 'REJECT') {
      // A sonda provou: reject sem {reason} e 400
      // DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT. Falhar aqui (com instrucao)
      // e melhor que gastar a chamada para ouvir o mesmo nao.
      const reason =
        typeof input.body?.reason === 'string' ? input.body.reason.trim() : '';
      if (reason.length < 3) {
        throw new BadRequestException({
          code: 'CHANNEL_DISPUTE_REJECT_REASON_REQUIRED',
          message:
            'Rejeitar a disputa exige um motivo (o parceiro recusa sem ele).',
        });
      }
      return { kind: 'REJECT', body: { reason: reason.slice(0, 200) } };
    }

    const body = input.body ?? {};
    // Ja no dialeto do parceiro: repassa integro.
    if (typeof body.alternativeId === 'string' && body.alternativeId.trim()) {
      return { kind: 'ALTERNATIVE', body };
    }
    const type =
      typeof body.type === 'string' ? body.type.trim().toUpperCase() : '';
    // A alternativa inteira (id + LIMITES), nao so o id: o parceiro publica
    // valor maximo/valores permitidos/minutos permitidos no HANDSHAKE_DISPUTE,
    // e conferir aqui poupa a chamada que voltaria 400 com o prazo correndo.
    const alternative =
      disputeAlternativesOf(disputePayload).find(
        (candidate) => candidate.type === type,
      ) ?? null;
    const alternativeId =
      alternative?.id ?? this.findDisputeAlternative(disputePayload, type);
    if (!alternativeId) {
      throw new BadRequestException({
        code: 'CHANNEL_DISPUTE_ALTERNATIVE_UNAVAILABLE',
        message:
          'O parceiro nao ofereceu esta contraproposta para a disputa; ' +
          'so as alternativas do proprio HANDSHAKE_DISPUTE sao aceitas.',
      });
    }
    if (type === 'REFUND') {
      const amountCents = body.amountCents;
      if (!Number.isSafeInteger(amountCents) || (amountCents as number) <= 0) {
        throw new BadRequestException({
          code: 'CHANNEL_DISPUTE_REFUND_AMOUNT_REQUIRED',
          message: 'Informe o valor do reembolso em centavos inteiros (> 0).',
        });
      }
      // Centavos INTEIROS -> decimal exato por aritmetica inteira (nunca
      // float): a sonda provou que o parceiro exige `amount` no REFUND.
      const cents = amountCents as number;
      const violation = alternative
        ? disputeProposalViolation(alternative, { amountCents: cents })
        : null;
      if (violation) {
        throw new BadRequestException({
          code: violation,
          message:
            'O valor proposto esta fora do que o parceiro permite para esta ' +
            'disputa (veja os limites da alternativa).',
          maxAmountCents: alternative?.maxAmountCents ?? null,
          allowedAmountsCents: alternative?.allowedAmountsCents ?? null,
        });
      }
      const amount = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
      return {
        kind: 'ALTERNATIVE',
        body: { alternativeId, type: 'REFUND', amount: { value: amount } },
      };
    }
    if (type === 'ADDITIONAL_TIME') {
      const minutes = body.minutes;
      if (!Number.isSafeInteger(minutes) || (minutes as number) <= 0) {
        throw new BadRequestException({
          code: 'CHANNEL_DISPUTE_MINUTES_REQUIRED',
          message: 'Informe os minutos adicionais como inteiro (> 0).',
        });
      }
      const violation = alternative
        ? disputeProposalViolation(alternative, { minutes: minutes as number })
        : null;
      if (violation) {
        throw new BadRequestException({
          code: violation,
          message:
            'Os minutos propostos nao estao entre os que o parceiro permite ' +
            'para esta disputa.',
          allowedMinutes: alternative?.allowedMinutes ?? null,
        });
      }
      return {
        kind: 'ALTERNATIVE',
        body: {
          alternativeId,
          type: 'ADDITIONAL_TIME',
          metadata: { ADDITIONAL_TIME_VALUE: String(minutes) },
        },
      };
    }
    throw new BadRequestException({
      code: 'CHANNEL_DISPUTE_ALTERNATIVE_UNAVAILABLE',
      message: 'Tipo de contraproposta desconhecido para esta disputa.',
    });
  }

  /**
   * Acha o id da alternativa do TIPO pedido no payload do HANDSHAKE_DISPUTE
   * (`metadata.alternatives`, preservado integral pelo sync). Tolerante por
   * contrato: shape inesperado degrada para null — e a resposta vira o 400
   * explicavel, nunca um POST cego que gastaria o prazo num 404.
   */
  private findDisputeAlternative(
    payload: Prisma.JsonValue,
    type: string,
  ): string | null {
    if (!type) return null;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    const metadata = (payload as Record<string, unknown>).metadata;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      return null;
    }
    const alternatives = (metadata as Record<string, unknown>).alternatives;
    if (!Array.isArray(alternatives)) return null;
    for (const entry of alternatives) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const alternative = entry as Record<string, unknown>;
      const entryType =
        typeof alternative.type === 'string'
          ? alternative.type.trim().toUpperCase()
          : '';
      if (entryType !== type) continue;
      const id =
        typeof alternative.id === 'string' && alternative.id.trim()
          ? alternative.id.trim()
          : typeof alternative.alternativeId === 'string' &&
              alternative.alternativeId.trim()
            ? alternative.alternativeId.trim()
            : null;
      if (id) return id;
    }
    return null;
  }

  /**
   * "Avisar que esta pronto" (readyToPickup): OBRIGATORIO em TAKEOUT — e o
   * que notifica o cliente para buscar — e permitido em DELIVERY como aviso
   * de coleta ao entregador do parceiro. Enfileira no diario (202 assincrono,
   * resultado como evento RTP no polling).
   *
   * O BURACO DO AVISO MANUAL (S7 do pronto pelo tempo, 15/11/2026). Ate aqui
   * o botao aceitava pedido EM PREPARO: o parceiro chamava o cliente (ou o
   * entregador) para uma comida que a cozinha nao tinha terminado, a mesma
   * familia do 6124. Quatro regras novas, depois das guardas de sempre:
   *
   * - (a) so com a cozinha pronta (`channelDispatchReady`, a MESMA regra do
   *   "Saiu para entrega" e da tela): 409 `CHANNEL_READY_NOT_READY`, com as
   *   pracas que faltam;
   * - (b) entrega com motoboy da loja nao avisa daqui: o parceiro sabe na
   *   saida (409 `CHANNEL_READY_OWN_FLEET`);
   * - (c) com cancelamento aberto (do cliente ou nosso), nada avisa o
   *   parceiro (409 `CHANNEL_READY_CANCEL_PENDING`);
   * - (d) o reenvio e de verdade: a ultima linha recusada ganha uma linha
   *   nova com `attemptEpoch`. Antes o upsert achava a linha recusada e o
   *   botao respondia sucesso sem avisar ninguem.
   */
  async notifyReady(user: JwtPayload, orderId: string) {
    const branchId = this.requireBranch(user);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: {
        id: true,
        status: true,
        origin: true,
        channel: true,
        channelLink: {
          select: {
            connectionId: true,
            merchantRef: true,
            externalId: true,
            preparationStartAt: true,
            deliveredBy: true,
          },
        },
      },
    });
    if (!order || !order.channelLink) {
      throw new NotFoundException('Este pedido nao veio de um canal externo.');
    }
    // O contrato do comando: TAKEOUT e DINE_IN sempre (notifica o cliente a
    // buscar/retirar no balcao); DELIVERY permitido como aviso de coleta.
    // Outros canais nao tem readyToPickup — enfileirar seria comando sem
    // significado no parceiro.
    if (
      order.channel !== OrderChannel.TAKEAWAY &&
      order.channel !== OrderChannel.DINE_IN &&
      order.channel !== OrderChannel.DELIVERY
    ) {
      throw new ConflictException(
        'Este canal de atendimento nao tem aviso de pronto no parceiro.',
      );
    }
    if (order.status === OrderStatus.DRAFT) {
      throw new ConflictException(
        'Aceite o pedido antes de avisar que esta pronto.',
      );
    }
    if (
      order.status === OrderStatus.CANCELLED ||
      order.status === OrderStatus.DELIVERED
    ) {
      throw new ConflictException('Este pedido ja saiu da producao.');
    }
    // A regra do agendado vale NO SERVIDOR, nao so no gate da UI: se a query
    // de logistics falha, a tela degrada aberta — e "pronto" antes da janela
    // e a mesma violacao literal de homologacao que abrir a cozinha cedo. O
    // cliente seria chamado horas antes do combinado.
    if (preparationStartsInFuture(order.channelLink.preparationStartAt)) {
      throw new ConflictException({
        code: 'CHANNEL_READY_BEFORE_PREPARATION',
        message:
          'Pedido agendado: so avise que esta pronto depois do inicio de ' +
          'preparo combinado.',
      });
    }
    const partner = channelOriginArticle(order.origin);
    // (a) A cozinha ainda tem algo a fazer: o parceiro nao e avisado. Passam
    // o pedido PRONTO, o do PDV externo sem comanda e o so de servico.
    if (
      !(await this.channelDispatchReady(
        { tenantId: user.tenantId, branchId },
        order.id,
        order.status,
        order.channelLink.connectionId,
      ))
    ) {
      const stations = await this.liveStationNames(
        { tenantId: user.tenantId, branchId },
        order.id,
      );
      throw new ConflictException({
        code: 'CHANNEL_READY_NOT_READY',
        message: readyNotReadyMessage(stations, partner),
        details: { stations },
      });
    }
    // (b) Entrega com motoboy da loja: quem avisa o parceiro e a saida
    // (Despachar), nunca o pronto. `null` conta como entrega propria.
    if (
      order.channel === OrderChannel.DELIVERY &&
      !isPartnerDelivery(order.channelLink.deliveredBy)
    ) {
      throw new ConflictException({
        code: 'CHANNEL_READY_OWN_FLEET',
        message: 'Entrega própria: o aviso sai quando a corrida sai.',
      });
    }

    const scope = { tenantId: user.tenantId, branchId };
    const outcome = await this.prisma.$transaction(async (tx) => {
      // Os fatos na transacao: o cancelamento aberto e a ultima linha do
      // diario sao lidos na mesma leitura que decide escrever.
      const facts = await loadReadySignalFacts(tx, scope, order.id);
      if (!facts) {
        throw new NotFoundException(
          'Este pedido nao veio de um canal externo.',
        );
      }
      const step = planManualReadySignal(facts);
      // (c) Cancelamento aberto: responder antes de avisar.
      if (step.kind === 'REFUSE') {
        throw new ConflictException({
          code: step.code,
          message: 'Há pedido de cancelamento: responda antes de avisar.',
        });
      }
      // (d) Ja na fila, ja valeu, ou o parceiro ja passou do pronto: nada.
      // A resposta so diz "enfileirado" com aviso na fila (H4a-4, 16/11/2026):
      // a ultima linha ainda PENDING ou IN_FLIGHT. Ja valeu, ou o parceiro ja
      // passou do pronto: nada foi enfileirado, e o 202 nao finge que foi.
      if (step.kind === 'NOTHING') {
        const latest = facts.readyCommands[0]?.status;
        return {
          written: false,
          resent: false,
          queued:
            latest === ProviderCommandStatus.PENDING ||
            latest === ProviderCommandStatus.IN_FLIGHT,
        };
      }
      // DOIS APARELHOS AO MESMO TEMPO (H1-2 e H1-3, 16/11/2026): os dois leem
      // o mesmo diario e calculam a mesma chave; so um grava a linha, e o
      // outro nao tem o que fazer. "Reenvio" e trilha sao de quem gravou.
      const written = await this.enqueueProviderCommand(
        tx,
        order,
        ProviderCommandType.READY_TO_PICKUP,
        undefined,
        undefined,
        step.attemptEpoch,
      );
      return {
        written,
        resent: written && step.attemptEpoch > 0,
        queued: true,
      };
    });
    if (outcome.written) {
      await this.audit.create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'channel_order.ready_to_pickup',
        entity: 'Order',
        entityId: order.id,
        after: { externalId: order.channelLink.externalId },
        ...(outcome.resent ? { metadata: { resent: true } } : {}),
      });
    }
    return { enqueued: outcome.queued, resent: outcome.resent };
  }

  /**
   * Os nomes das pracas com comanda ainda na cozinha (ABERTA ou EM PREPARO),
   * sem repetir, na ordem em que as comandas nasceram. E o que o 409 do
   * aviso de pronto diz que falta.
   */
  private async liveStationNames(
    scope: { tenantId: string; branchId: string },
    orderId: string,
  ): Promise<string[]> {
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        status: {
          in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { kitchenStation: { select: { name: true } } },
    });
    const names: string[] = [];
    for (const ticket of tickets) {
      const name = ticket.kitchenStation.name.trim();
      if (name && !names.includes(name)) names.push(name);
    }
    return names;
  }

  /**
   * "Saiu para entrega" (dispatch do modulo Order) com FROTA PROPRIA.
   *
   * E um dos passos que a homologacao testa e, ate agora, nao havia por onde
   * disparar: `DISPATCH_ORDER` existia no adapter e em `supportedCommands` sem
   * um unico chamador. Esta rota e a porta MANUAL — para a loja que entrega com
   * gente propria sem passar pela Central de Rotas. Quem usa a Central nao
   * precisa dela: a varredura de `ChannelOrderProgressService` enfileira o
   * mesmo comando quando a entrega vai a DISPATCHED, com a MESMA chave de
   * idempotencia, entao clicar aqui depois de despachar la (ou o contrario) nao
   * produz um segundo comando.
   *
   * NAO CONFUNDIR com `REPORT_DISPATCHED` (modulo Logistics,
   * `goingToDestination`): aquele alimenta o rastreio do cliente com o
   * movimento do nosso entregador e continua saindo pela logistica reversa.
   * Este move a maquina de estados do PEDIDO no parceiro. Gatilhos e chaves
   * diferentes; os dois convivem.
   */
  async notifyDispatched(user: JwtPayload, orderId: string) {
    const branchId = this.requireBranch(user);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: {
        id: true,
        status: true,
        channel: true,
        channelLink: {
          select: {
            connectionId: true,
            merchantRef: true,
            externalId: true,
            deliveredBy: true,
            preparationStartAt: true,
            // Ultimo status publicado pelo PARCEIRO: um pedido que ele ja
            // concluiu ou cancelou nao recebe despacho (ver a guarda abaixo).
            externalStatus: true,
          },
        },
      },
    });
    if (!order || !order.channelLink) {
      throw new NotFoundException('Este pedido nao veio de um canal externo.');
    }
    // TAKEOUT nao despacha: o cliente busca no balcao, e o sinal daquele fluxo
    // e o readyToPickup. Despachar ali afirmaria ao parceiro que alguem saiu
    // com a sacola.
    if (order.channel !== OrderChannel.DELIVERY) {
      throw new ConflictException({
        code: 'CHANNEL_DISPATCH_NOT_DELIVERY',
        message:
          'Só pedido de ENTREGA sai para entrega. Retirada usa o aviso de ' +
          'pronto.',
      });
    }
    // Entrega do PARCEIRO: quem despacha e ele. `null` conta como entrega
    // propria — a mesma regra do aceite e do reporte reverso, porque o payload
    // nem sempre traz o campo.
    if (isPartnerDelivery(order.channelLink.deliveredBy)) {
      throw new ConflictException({
        code: 'CHANNEL_DISPATCH_PARTNER_LOGISTICS',
        message: 'A entrega e do parceiro: quem despacha e ele, nao a loja.',
      });
    }
    if (order.status === OrderStatus.DRAFT) {
      throw new ConflictException(
        'Aceite o pedido antes de avisar que saiu para entrega.',
      );
    }
    if (order.status === OrderStatus.CANCELLED) {
      throw new ConflictException('Este pedido foi cancelado.');
    }
    // SO SAI O QUE ESTA PRONTO (14/11/2026). O pedido 6124 do iFood foi
    // despachado no parceiro ainda EM PREPARO: o vinculo virou DISPATCHED, a
    // comanda sumiu do passe e a Central recusou a saida por "nao esta
    // pronto". Avisar o parceiro que saiu comida que a cozinha nao terminou e
    // mentira para o cliente; a ordem e pronto, depois despacho. A regra e
    // `channelDispatchReady` — a MESMA que a tela le em `logistics`.
    if (
      !(await this.channelDispatchReady(
        { tenantId: user.tenantId, branchId },
        order.id,
        order.status,
        order.channelLink.connectionId,
      ))
    ) {
      throw new ConflictException({
        code: 'CHANNEL_DISPATCH_NOT_READY',
        message:
          'Marque o pedido como pronto na cozinha antes de avisar que saiu ' +
          'para entrega.',
      });
    }
    // DELIVERED AQUI NAO E RECUSA — e isso e de proposito. Os pedidos 6374,
    // 6230 e 7936 da homologacao (11/09/2026) viraram DELIVERED pelo "Entregue
    // ao salao" do passe, sem despacho nenhum, e o despacho deles precisa
    // continuar possivel. O que decide "ja acabou" e o PARCEIRO: vinculo
    // concluido ou cancelado la nao recebe DISPATCH_ORDER, porque seria um
    // comando para pedido encerrado — e o erro do parceiro entra na metrica de
    // uso indevido. A tela voltou a oferecer o botao para pedido DELIVERED, e o
    // vinculo lido por ela pode estar defasado: esta guarda e a do servidor.
    const partnerClosedStatuses = ['CONCLUDED', 'CON', 'CANCELLED', 'CAN'];
    if (partnerClosedStatuses.includes(order.channelLink.externalStatus)) {
      throw new ConflictException({
        code: 'CHANNEL_DISPATCH_ALREADY_CONCLUDED',
        message:
          'O parceiro ja concluiu ou cancelou este pedido: despachar agora ' +
          'seria um comando para pedido encerrado.',
      });
    }
    // Mesma regra do agendado que vale para o "pronto": despachar antes da
    // janela combinada e a mesma violacao literal de homologacao.
    if (preparationStartsInFuture(order.channelLink.preparationStartAt)) {
      throw new ConflictException({
        code: 'CHANNEL_DISPATCH_BEFORE_PREPARATION',
        message:
          'Pedido agendado: so despache depois do inicio de preparo ' +
          'combinado.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      // TRAVA 3 NO DESPACHO (16/11/2026, H2-5): com o pedido de cancelamento
      // do cliente aberto, ou o nosso ainda sem desfecho, a saida nao avisa o
      // parceiro. Na 99Food a saida e o proprio /order/ready. A mesma regra
      // do "Avisar" (`readySignalHeld`), lida na transacao que escreveria.
      const facts = await loadReadySignalFacts(
        tx,
        { tenantId: user.tenantId, branchId },
        order.id,
      );
      if (facts && readySignalHeld(facts)) {
        throw new ConflictException({
          code: 'CHANNEL_DISPATCH_CANCEL_PENDING',
          message: 'Há pedido de cancelamento: responda antes de despachar.',
        });
      }
      await this.enqueueProviderCommand(
        tx,
        order,
        ProviderCommandType.DISPATCH_ORDER,
        // O contrato do comando para frota propria. Vai integro para o diario:
        // quem auditar precisa ver de quem era a entrega sem reconstruir o
        // vinculo.
        { deliveredBy: 'MERCHANT' },
      );
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_order.dispatched',
      entity: 'Order',
      entityId: order.id,
      after: {
        externalId: order.channelLink.externalId,
        deliveredBy: order.channelLink.deliveredBy ?? 'MERCHANT',
      },
    });
    return { enqueued: true };
  }

  /**
   * Responde ao CANCELAMENTO PEDIDO PELO CLIENTE (CONSUMER_CANCELLATION_REQUESTED).
   *
   * Ate aqui o evento entrava na linha do tempo e ninguem respondia: o
   * parceiro decidia sozinho por decurso de prazo e a loja era penalizada.
   * Enfileira ACCEPT_/DENY_CONSUMER_CANCELLATION (202 assincrono, mesmo
   * desenho do readyToPickup). O efeito LOCAL do aceite NAO acontece aqui: o
   * parceiro publica o CAN (e o CONSUMER_CANCELLATION_ACCEPTED) e e o sync
   * que cancela o pedido, a cozinha e a corrida — como em todo cancelamento
   * que vem do parceiro. Decidir duas vezes (ou sobre um pedido ja decidido)
   * e 409 AQUI, antes de gastar a chamada para ouvir o 409 de la.
   */
  async decideConsumerCancellation(
    user: JwtPayload,
    orderId: string,
    decision: 'ACCEPT' | 'DENY',
  ) {
    const branchId = this.requireBranch(user);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: {
        id: true,
        status: true,
        channelLink: {
          select: {
            connectionId: true,
            merchantRef: true,
            externalId: true,
            externalStatus: true,
            logisticsEvents: true,
          },
        },
      },
    });
    if (!order || !order.channelLink) {
      throw new NotFoundException('Este pedido nao veio de um canal externo.');
    }
    const link = order.channelLink;
    const decisions = await loadConsumerCancellationCommands(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      link,
    );
    const pending = resolveConsumerCancellation({
      timeline: storedLogisticsTimeline(link.logisticsEvents),
      commands: decisions,
      externalStatus: link.externalStatus,
    });
    if (!pending) {
      throw new ConflictException({
        code: 'CHANNEL_CONSUMER_CANCELLATION_NOT_REQUESTED',
        message: 'O cliente nao pediu o cancelamento deste pedido.',
      });
    }
    if (!pending.canDecide) {
      throw new ConflictException({
        code: 'CHANNEL_CONSUMER_CANCELLATION_ALREADY_DECIDED',
        message:
          pending.state === 'EXPIRED'
            ? 'O prazo para responder venceu: o iFood decide sozinho.'
            : 'Este pedido de cancelamento ja tem resposta.',
        state: pending.state,
      });
    }
    if (order.status === OrderStatus.CANCELLED) {
      throw new ConflictException({
        code: 'CHANNEL_CONSUMER_CANCELLATION_ORDER_CANCELLED',
        message: 'Este pedido ja esta cancelado.',
      });
    }

    const type =
      decision === 'ACCEPT'
        ? ACCEPT_CONSUMER_CANCELLATION_COMMAND
        : DENY_CONSUMER_CANCELLATION_COMMAND;
    // Um pedido NOVO do cliente (H2-1, 16/11/2026) ja pode ter resposta do
    // mesmo tipo no diario, de um pedido anterior: a chave e por tipo e
    // pedido, e com epoch 0 o upsert achava a linha velha e nao gravava nada
    // (202 sem chamar o parceiro, e o aviso de pronto segurado para sempre).
    // O epoch e a contagem das linhas do tipo: dois operadores decidindo o
    // MESMO pedido calculam a mesma chave e o diario guarda uma linha so.
    const attemptEpoch = decisions.filter((row) => row.type === type).length;
    await this.prisma.$transaction(async (tx) => {
      await this.enqueueProviderCommand(
        tx,
        order,
        type,
        {
          decision,
          requestedBy: user.sub,
          requestedAt: new Date().toISOString(),
          consumerRequestedAt: pending.requestedAt,
          consumerReason: pending.reason,
          consumerCode: pending.code,
        },
        undefined,
        attemptEpoch,
      );
    });
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action:
        decision === 'ACCEPT'
          ? 'channel_order.consumer_cancellation_accepted'
          : 'channel_order.consumer_cancellation_denied',
      entity: 'Order',
      entityId: order.id,
      after: {
        externalId: link.externalId,
        consumerRequestedAt: pending.requestedAt,
        consumerReason: pending.reason,
        consumerCode: pending.code,
      },
    });
    // A logistica deste pedido muda de "pendente" para "decisao enviada":
    // quem estiver com o painel aberto (inclusive outro operador) precisa ver.
    this.realtime.emitToBranch(user.tenantId, branchId, 'order.updated', {
      orderId: order.id,
      reason: 'CONSUMER_CANCELLATION_DECIDED',
    });
    return { enqueued: true, decision };
  }

  // ===== Logistica do pedido de canal =========================================

  /**
   * O que a operacao precisa saber da ENTREGA deste pedido: codigo de coleta,
   * localizador do cliente, quem entrega, qual motoboy e a linha do tempo.
   * Tudo vem do vinculo — leitura pura, sem chamada ao parceiro.
   */
  async logistics(user: JwtPayload, orderId: string) {
    const branchId = this.requireBranch(user);
    const link = await this.loadChannelLink(user.tenantId, branchId, orderId);
    const storedTimeline = storedLogisticsTimeline(link.logisticsEvents);
    // O cancelamento pedido DAQUI e o seu desfecho no diario: e o que separa
    // "cancelamento solicitado ao iFood" de "cancelado pelo iFood" na tela, e
    // o que entra na linha do tempo como evento sintetico quando o parceiro
    // nao publicou o equivalente.
    const cancellation = await this.channelCancellation(
      user.tenantId,
      branchId,
      orderId,
      link,
      storedTimeline,
    );
    const timeline = [...storedTimeline, ...cancellation.syntheticEvents].sort(
      (left, right) => left.at.localeCompare(right.at),
    );
    // Disputa ABERTA deste pedido: o painel mostra o prazo regressivo junto
    // da logistica — e depois do prazo nao ha mais o que decidir.
    const dispute = await this.prisma.channelOrderDispute.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        connectionId: link.connectionId,
        externalId: link.externalId,
        status: 'OPEN',
      },
      orderBy: { createdAt: 'desc' },
      select: {
        disputeId: true,
        action: true,
        scenario: true,
        expiresAt: true,
        payload: true,
      },
    });
    // A COTA DE CANCELAMENTO QUE JA ESTA NO VERMELHO (03/09/2026). O iFood
    // ignora a partir do sexto cancelamento com o MESMO codigo em 12 h. So
    // viajam os codigos na faixa de aviso ou esgotados: num dia normal a
    // lista e vazia e o painel nao mostra nada — o alerta so aparece quando
    // ha o que alertar, e ANTES de o operador abrir o formulario.
    const nowMs = Date.now();
    const cancellationQuota = summarizeCancellationQuota(
      await this.cancellationAttempts(
        {
          tenantId: user.tenantId,
          branchId,
          connectionId: link.connectionId,
        },
        nowMs,
      ),
      nowMs,
    ).filter((quota) => quota.warning || quota.exhausted);
    // O pedido de cancelamento do CLIENTE e a resposta da loja a ele: o card
    // com os dois botoes le daqui, e a rota de decisao le a MESMA funcao.
    const consumerCancellation = resolveConsumerCancellation({
      timeline,
      commands: await loadConsumerCancellationCommands(
        this.prisma,
        { tenantId: user.tenantId, branchId },
        link,
      ),
      externalStatus: link.externalStatus,
    });
    // "Saiu para entrega" so com o pedido pronto (ou sem nada a fazer na
    // cozinha daqui): a tela le a MESMA resposta que `notifyDispatched` usa
    // para recusar (`channelDispatchReady`).
    const orderState = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: { status: true, channel: true },
    });
    // O "Avisar o iFood" manual (S7, 15/11/2026) recusa pela MESMA regra:
    // `readySignalReady` e a regra (a) de `notifyReady`, para o botao nunca
    // aparecer onde o servidor responderia 409. Uma leitura so serve as duas
    // respostas; so os canais com aviso de pronto no parceiro a pagam.
    const partnerReadyChannels: OrderChannel[] = [
      OrderChannel.DELIVERY,
      OrderChannel.TAKEAWAY,
      OrderChannel.DINE_IN,
    ];
    const kitchenDone =
      orderState && partnerReadyChannels.includes(orderState.channel)
        ? await this.channelDispatchReady(
            { tenantId: user.tenantId, branchId },
            orderId,
            orderState.status,
            link.connectionId,
          )
        : false;
    const dispatchReady =
      orderState?.channel === OrderChannel.DELIVERY ? kitchenDone : false;
    return {
      dispatchReady,
      readySignalReady: kitchenDone,
      pickupCode: link.pickupCode,
      customerPhoneLocalizer: link.customerPhoneLocalizer,
      deliveredBy: link.deliveredBy,
      courier: link.courierName
        ? {
            name: link.courierName,
            vehicleType: link.courierVehicleType,
            photoUrl: link.courierPhotoUrl,
          }
        : null,
      timeline: timeline.map(({ fullCode, at }) => ({ fullCode, at })),
      // Tracking so existe na logistica do parceiro e so DEPOIS de alocar
      // entregador (antes disso o endpoint responde 404).
      trackingAvailable:
        link.deliveredBy === 'IFOOD' &&
        timeline.some((event) => event.fullCode === 'ASSIGN_DRIVER'),
      // ===== Homologacao onda 1 =====
      // Agendamento: null quando o pedido e imediato (nada de fingir horario).
      schedule:
        link.orderTiming || link.scheduledTo || link.preparationStartAt
          ? {
              orderTiming: link.orderTiming,
              scheduledTo: link.scheduledTo,
              preparationStartAt: link.preparationStartAt,
            }
          : null,
      // Exibicao obrigatoria: bandeira/troco, cupom com patrocinador, CPF/CNPJ.
      payment: (link.paymentContext as { methods?: unknown[] } | null) ?? null,
      benefits: (link.benefits as unknown[] | null) ?? [],
      customerDocument: link.customerDocument,
      // As CONTRAPROPOSTAS vem do proprio HANDSHAKE_DISPUTE (com limites): a
      // tela monta um botao por alternativa em vez de adivinhar pelo cenario.
      dispute: dispute
        ? {
            disputeId: dispute.disputeId,
            action: dispute.action,
            scenario: dispute.scenario,
            expiresAt: dispute.expiresAt,
            alternatives: disputeAlternativesOf(dispute.payload),
            // Os MOTIVOS DE ACEITE sao do evento, nunca uma lista local: a
            // tela mostra um seletor quando ela existe e o botao solto
            // quando nao existe. E `timeoutAction` diz o que o silencio
            // decide — aceitar (reembolsar) ou rejeitar sao desfechos
            // opostos, e sem isso o prazo na tela nao informava nada.
            acceptReasons: disputeAcceptReasonsOf(dispute.payload),
            timeoutAction: disputeTimeoutActionOf(dispute.payload),
          }
        : null,
      cancellation: cancellation.cancellation,
      consumerCancellation,
      cancellationQuota: cancellationQuota.map((quota) =>
        this.publicQuota(quota),
      ),
    };
  }

  /** A cota de um codigo do jeito que a tela e a rota a leem (data ISO). */
  private publicQuota(quota: CancellationCodeQuota) {
    return {
      code: quota.code,
      used: quota.used,
      remaining: quota.remaining,
      exhausted: quota.exhausted,
      warning: quota.warning,
      maxPerCode: IFOOD_CANCELLATION_QUOTA.maxPerCode,
      resetsAt:
        quota.resetsAtMs === null
          ? null
          : new Date(quota.resetsAtMs).toISOString(),
    };
  }

  /**
   * Estado do cancelamento de canal deste pedido (ver
   * `channel-cancellation-state.ts`) + os eventos sinteticos da linha do
   * tempo + o nome de quem pediu, resolvido aqui porque o diario so guarda
   * o id.
   */
  private async channelCancellation(
    tenantId: string,
    branchId: string,
    orderId: string,
    link: { connectionId: string; externalId: string; externalStatus: string },
    timeline: readonly ChannelLogisticsEvent[],
  ): Promise<{
    cancellation:
      (ChannelCancellation & { requestedByName: string | null }) | null;
    syntheticEvents: ChannelLogisticsEvent[];
  }> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, branchId },
      select: { status: true },
    });
    if (!order) return { cancellation: null, syntheticEvents: [] };
    const commands = await loadLatestCancellationCommands(
      this.prisma,
      { tenantId, branchId },
      [link],
    );
    const command = commands.get(cancellationTargetKey(link)) ?? null;
    const resolved = resolveChannelCancellation({
      orderStatus: order.status,
      externalStatus: link.externalStatus,
      command,
      timeline,
    });
    if (!resolved) return { cancellation: null, syntheticEvents: [] };
    const requester = resolved.requestedBy
      ? await this.prisma.user.findFirst({
          where: { id: resolved.requestedBy, tenantId },
          select: { name: true },
        })
      : null;
    return {
      cancellation: { ...resolved, requestedByName: requester?.name ?? null },
      syntheticEvents: syntheticCancellationEvents(command, timeline),
    };
  }

  /**
   * REABRE um pedido do iFood cujo cancelamento o parceiro NAO aceitou.
   *
   * O cenario: `cancelAccepted` cancelou aqui na hora (cozinha parou, corrida
   * caiu) e o REQUEST_CANCELLATION voltou FAILED/REJECTED — ou foi aceito
   * (202) e o parceiro recusou depois (CANCELLATION_REQUEST_FAILED). O pedido
   * esta CANCELLED aqui e VIVO la: o cliente espera, e a unica saida honesta
   * e devolver o pedido ao estado em que estava ANTES do pedido de
   * cancelamento — que foi guardado no payload do comando exatamente para
   * nao ser adivinhado.
   *
   * Guardas (todas 409 com codigo): pedido nao cancelado; parceiro JA
   * cancelou (CAN no vinculo — nao ha o que reabrir); diario sem recusa
   * terminal; payload sem estado anterior (recusa do rascunho, que nao
   * guarda). A corrida volta a PENDING sem entregador: o motoboy de antes
   * pode ter sido liberado e realocado, e re-atribuir e decisao da Central
   * de Rotas, nao efeito colateral.
   */
  async reopen(user: JwtPayload, orderId: string) {
    const branchId = this.requireBranch(user);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: {
        id: true,
        code: true,
        status: true,
        origin: true,
        originRef: true,
        channelLink: {
          select: {
            connectionId: true,
            merchantRef: true,
            externalId: true,
            externalStatus: true,
            logisticsEvents: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Pedido nao encontrado.');
    if (order.origin !== OrderOrigin.IFOOD || !order.channelLink) {
      throw new BadRequestException({
        code: 'CHANNEL_CANCEL_NOT_PARTNER_ORDER',
        message: 'Este pedido nao tem vinculo com o iFood.',
      });
    }
    if (order.status !== OrderStatus.CANCELLED) {
      throw new ConflictException({
        code: 'CHANNEL_REOPEN_NOT_CANCELLED',
        message: 'Este pedido nao esta cancelado; nao ha o que reabrir.',
      });
    }
    const link = order.channelLink;
    const commands = await loadLatestCancellationCommands(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      [link],
    );
    const command = commands.get(cancellationTargetKey(link)) ?? null;
    const resolved = resolveChannelCancellation({
      orderStatus: order.status,
      externalStatus: link.externalStatus,
      command,
      timeline: storedLogisticsTimeline(link.logisticsEvents),
    });
    if (resolved?.state === 'CANCELLED_BY_PARTNER') {
      throw new ConflictException({
        code: 'CHANNEL_REOPEN_PARTNER_CANCELLED',
        message:
          'O iFood ja cancelou este pedido; nao e possivel reabri-lo aqui.',
      });
    }
    if (!resolved || !command || !resolved.canReopen) {
      throw new ConflictException({
        code: 'CHANNEL_REOPEN_NOT_REFUSED',
        message:
          'So e possivel reabrir um pedido cujo cancelamento o iFood recusou ' +
          'ou nao confirmou.',
      });
    }
    const previous = previousStateOf(command);
    if (!previous) {
      throw new ConflictException({
        code: 'CHANNEL_REOPEN_NO_PREVIOUS_STATE',
        message:
          'Este cancelamento nao guardou o estado anterior do pedido; reabra ' +
          'pelo fluxo normal.',
      });
    }

    const reopened = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // CAS pelo status: o CAN pode ter chegado entre a leitura e a escrita.
      const transitioned = await tx.order.updateMany({
        where: {
          id: order.id,
          tenantId: user.tenantId,
          branchId,
          status: OrderStatus.CANCELLED,
        },
        data: {
          status: previous.orderStatus,
          cancelledAt: null,
          cancelReason: null,
        },
      });
      if (transitioned.count !== 1) {
        throw new ConflictException({
          code: 'CHANNEL_REOPEN_ORDER_CHANGED',
          message:
            'Este pedido mudou de estado durante a reabertura. Atualize e ' +
            'tente de novo.',
        });
      }
      // Itens e comandas voltam UM A UM ao status guardado — so os que ainda
      // estao CANCELLED (um item cancelado pelo KDS antes do pedido de
      // cancelamento ja era CANCELLED no estado anterior e continua assim).
      let itemsRestored = 0;
      for (const item of previous.items) {
        if (item.status === OrderItemStatus.CANCELLED) continue;
        const restored = await tx.orderItem.updateMany({
          where: {
            id: item.id,
            orderId: order.id,
            tenantId: user.tenantId,
            branchId,
            status: OrderItemStatus.CANCELLED,
          },
          data: {
            status: item.status as OrderItemStatus,
            cancelledAt: null,
            cancelledBy: null,
            cancelReason: null,
          },
        });
        itemsRestored += restored.count;
      }
      let ticketsRestored = 0;
      for (const ticket of previous.tickets) {
        if (ticket.status === KitchenTicketStatus.CANCELLED) continue;
        const restored = await tx.kitchenTicket.updateMany({
          where: {
            id: ticket.id,
            orderId: order.id,
            tenantId: user.tenantId,
            branchId,
            status: KitchenTicketStatus.CANCELLED,
          },
          data: {
            status: ticket.status as KitchenTicketStatus,
            cancelledAt: null,
          },
        });
        ticketsRestored += restored.count;
      }
      let deliveryRestored = false;
      if (previous.delivery && previous.delivery.status !== 'CANCELLED') {
        const restored = await tx.deliveryOrder.updateMany({
          where: {
            id: previous.delivery.id,
            orderId: order.id,
            tenantId: user.tenantId,
            branchId,
            status: DeliveryStatus.CANCELLED,
          },
          data: {
            status: DeliveryStatus.PENDING,
            courierId: null,
            cancelledAt: null,
            cancelledById: null,
            cancelReason: null,
            version: { increment: 1 },
          },
        });
        deliveryRestored = restored.count === 1;
      }
      // A linha recusada vira ABANDONED com motivo humano: o diario nao
      // pode continuar dizendo "recusado" sobre um pedido que voltou a viver,
      // e a proxima solicitacao nasce com chave nova (attemptEpoch).
      await tx.providerCommandJournal.updateMany({
        where: {
          id: command.id,
          tenantId: user.tenantId,
          status: {
            in: [
              ProviderCommandStatus.FAILED,
              ProviderCommandStatus.REJECTED,
              ProviderCommandStatus.SUCCEEDED,
            ],
          },
        },
        data: {
          status: ProviderCommandStatus.ABANDONED,
          abandonReason:
            'Pedido reaberto pelo operador: o parceiro nao aceitou o cancelamento.',
          nextAttemptAt: null,
        },
      });
      // A pendencia do alerta fecha junto — foi atendida.
      await tx.integrationReconciliationIssue.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          connectionId: link.connectionId,
          issueType: CANCELLATION_REFUSED_ISSUE_TYPE,
          externalId: link.externalId,
          status: { in: ['OPEN', 'ACKNOWLEDGED'] },
        },
        data: {
          status: 'RESOLVED',
          resolvedAt: now,
          resolvedBy: user.sub,
          resolutionNote: 'Pedido reaberto pelo operador.',
        },
      });
      const row = await tx.order.findUniqueOrThrow({
        where: {
          tenantId_branchId_id: {
            tenantId: user.tenantId,
            branchId,
            id: order.id,
          },
        },
        select: { id: true, code: true, status: true },
      });
      return {
        row,
        effects: {
          itemsRestored,
          ticketsRestored,
          deliveryRestored,
          previousDeliveryStatus: previous.delivery?.status ?? null,
        },
      };
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel_order.reopened',
      entity: 'Order',
      entityId: order.id,
      before: { status: OrderStatus.CANCELLED },
      after: {
        status: previous.orderStatus,
        originRef: order.originRef,
        externalId: link.externalId,
        commandStatus: command.status,
        partnerReason: resolved.partnerReason,
        ...reopened.effects,
      },
    });
    this.realtime.emitToBranch(user.tenantId, branchId, 'order.updated', {
      orderId: order.id,
    });
    if (reopened.effects.deliveryRestored) {
      this.realtime.emitToBranch(user.tenantId, branchId, 'delivery.updated', {
        deliveryOrderId: previous.delivery?.id ?? null,
        transition: 'reopen',
      });
    }
    return reopened.row;
  }

  /**
   * Confere o codigo que o ENTREGADOR informou na coleta.
   *
   * LOCAL sempre: o valor esperado esta no vinculo. O parceiro so e chamado
   * quando um evento DELIVERY_PICKUP_CODE_REQUESTED com
   * HANDSHAKE_VALIDATION_TYPE=CODE foi registrado — em VISUAL o contrato manda
   * apenas exibir, e chamar o endpoint seria inventar fluxo. Parceiro fora do
   * ar NAO derruba a resposta local: o balcao precisa liberar a sacola agora.
   */
  async validatePickupCode(user: JwtPayload, orderId: string, code: string) {
    const branchId = this.requireBranch(user);
    const link = await this.loadChannelLink(user.tenantId, branchId, orderId);
    const informed = code.trim();
    const localValid =
      link.pickupCode !== null &&
      informed.length > 0 &&
      informed === link.pickupCode.trim();

    const remoteRequested = storedLogisticsTimeline(link.logisticsEvents).some(
      (event) =>
        event.fullCode === 'DELIVERY_PICKUP_CODE_REQUESTED' &&
        event.metadata?.HANDSHAKE_VALIDATION_TYPE === 'CODE',
    );
    if (remoteRequested) {
      const partner = await this.partnerAdapter(
        user.tenantId,
        branchId,
        link.connectionId,
      );
      if (partner && typeof partner.adapter.validatePickupCode === 'function') {
        try {
          const result = await partner.adapter.validatePickupCode(
            partner.context,
            link.externalId,
            informed,
          );
          return { valid: result.valid === true, source: 'PARTNER' as const };
        } catch {
          /* indisponibilidade do parceiro nao cala a resposta local */
        }
      }
    }
    return { valid: localValid, source: 'LOCAL' as const };
  }

  /**
   * Confirma a ENTREGA na porta (fluxo separado do pickup): o cliente informa
   * o codigo e, apos sucesso, o proprio iFood conclui o pedido. Nao existe
   * verdade local para este codigo — sem parceiro nao ha o que validar, e a
   * resposta diz isso em vez de estourar 500.
   */
  async verifyDeliveryCode(user: JwtPayload, orderId: string, code: string) {
    const branchId = this.requireBranch(user);
    const link = await this.loadChannelLink(user.tenantId, branchId, orderId);
    // O mesmo gate que a UI impoe, agora no servico: com logistica do IFOOD
    // quem conclui e o parceiro, e confirmar daqui concluiria a entrega de
    // uma operacao que nao e nossa. `deliveredBy` ausente conta como entrega
    // propria — mesma regra do aceite (resolveDeliveryRoute).
    if (isPartnerDelivery(link.deliveredBy)) {
      throw new BadRequestException(
        `A entrega deste pedido e do ${partnerDeliveryLabel(link.deliveredBy)}; a conclusao e do parceiro.`,
      );
    }
    const partner = await this.partnerAdapter(
      user.tenantId,
      branchId,
      link.connectionId,
    );
    if (!partner || typeof partner.adapter.verifyDeliveryCode !== 'function') {
      return {
        valid: false,
        unavailable: true,
        message:
          'O parceiro nao esta disponivel para confirmar o codigo agora.',
      };
    }
    try {
      const result = await partner.adapter.verifyDeliveryCode(
        partner.context,
        link.externalId,
        code.trim(),
      );
      return { valid: result.valid === true };
    } catch {
      // Erro do parceiro NUNCA vira 500 cru: o entregador esta na porta do
      // cliente e a tela precisa de uma resposta operavel.
      return {
        valid: false,
        unavailable: true,
        message:
          'O parceiro nao conseguiu validar o codigo; tente novamente em instantes.',
      };
    }
  }

  /**
   * Posicao do entregador do PARCEIRO (GET /tracking do iFood).
   *
   * Cache de 30s por pedido porque o parceiro limita 1 req/30s. Os casos sem
   * resposta tem nome: NOT_IFOOD_LOGISTICS (a rota e nossa), NOT_ALLOCATED
   * (ainda sem entregador — o endpoint 404a) e PROVIDER_ERROR. No sandbox
   * nada disso e verificavel (nao ha entregador fisico): o estado honesto e
   * "indisponivel", nunca coordenada inventada.
   */
  async tracking(user: JwtPayload, orderId: string) {
    const branchId = this.requireBranch(user);
    const link = await this.loadChannelLink(user.tenantId, branchId, orderId);
    if (link.deliveredBy !== 'IFOOD') {
      return {
        unavailable: true,
        reason: 'NOT_IFOOD_LOGISTICS',
      } satisfies TrackingUnavailable;
    }
    const timeline = storedLogisticsTimeline(link.logisticsEvents);
    if (!timeline.some((event) => event.fullCode === 'ASSIGN_DRIVER')) {
      return {
        unavailable: true,
        reason: 'NOT_ALLOCATED',
      } satisfies TrackingUnavailable;
    }

    const cacheKey = `${user.tenantId}:${orderId}`;
    const cached = this.trackingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    let value: Record<string, unknown> | TrackingUnavailable;
    const partner = await this.partnerAdapter(
      user.tenantId,
      branchId,
      link.connectionId,
    );
    if (
      !partner ||
      typeof partner.adapter.fetchDeliveryTracking !== 'function'
    ) {
      value = { unavailable: true, reason: 'PROVIDER_ERROR' };
    } else {
      try {
        const raw = await partner.adapter.fetchDeliveryTracking(
          partner.context,
          link.externalId,
        );
        if (raw && raw.unavailable === true) {
          // O adapter DEVOLVE o estado indisponivel (404 TrackNotFound e
          // "ninguem alocado", nao erro — ele nunca lanca NOT_ALLOCATED).
          // Sem este ramo, a projecao abaixo achataria o estado para `{}` e
          // o front leria um "sucesso" sem coordenadas.
          value = {
            unavailable: true,
            reason:
              raw.reason === 'NOT_ALLOCATED'
                ? 'NOT_ALLOCATED'
                : 'PROVIDER_ERROR',
          };
        } else {
          // Parser tolerante por contrato: shape parcial confirmado, todos os
          // campos opcionais — repassa so o que veio e e conhecido.
          const projected: Record<string, unknown> = {};
          for (const field of TRACKING_FIELDS) {
            if (raw?.[field] !== undefined) projected[field] = raw[field];
          }
          value = projected;
        }
      } catch (error) {
        const code =
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
        value = {
          unavailable: true,
          reason: code.includes('NOT_ALLOCATED')
            ? 'NOT_ALLOCATED'
            : 'PROVIDER_ERROR',
        };
      }
    }
    // O resultado NEGATIVO tambem entra no cache: repetir a chamada dentro da
    // janela so gastaria o rate limit para ouvir o mesmo nao.
    this.trackingCache.set(cacheKey, {
      expiresAt: Date.now() + 30_000,
      value,
    });
    return value;
  }

  private async loadChannelLink(
    tenantId: string,
    branchId: string,
    orderId: string,
  ) {
    const link = await this.prisma.channelOrderLink.findFirst({
      where: { orderId, tenantId, branchId },
      select: {
        id: true,
        connectionId: true,
        merchantRef: true,
        externalId: true,
        // O status do parceiro: e o que diz se o CAN ja chegou (cancelamento
        // confirmado) ou se a tela ainda deve dizer "solicitado".
        externalStatus: true,
        pickupCode: true,
        customerPhoneLocalizer: true,
        deliveredBy: true,
        courierName: true,
        courierVehicleType: true,
        courierPhotoUrl: true,
        logisticsEvents: true,
        // Homologacao onda 1: agendamento + exibicao obrigatoria.
        orderTiming: true,
        scheduledTo: true,
        preparationStartAt: true,
        customerDocument: true,
        paymentContext: true,
        benefits: true,
      },
    });
    if (!link) {
      throw new NotFoundException('Este pedido nao veio de um canal externo.');
    }
    return link;
  }

  /** Adapter + contexto da conexao do vinculo, ou null quando indisponivel. */
  private async partnerAdapter(
    tenantId: string,
    branchId: string,
    connectionId: string,
  ): Promise<{
    adapter: IfoodLogisticsCapable;
    context: AdapterContext;
  } | null> {
    if (!this.connections || !this.registry) return null;
    const connection = await this.prisma.integrationConnection.findFirst({
      where: { id: connectionId, tenantId, branchId },
    });
    if (!connection) return null;
    try {
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      ) as unknown as IfoodLogisticsCapable;
      return { adapter, context: this.connections.context(connection) };
    } catch {
      // Versao divergente ou config invalida: indisponivel, nunca 500.
      return null;
    }
  }

  /**
   * Completa os efeitos do aceite num pedido de canal que JA esta fora do
   * DRAFT — o pedido que NASCEU confirmado.
   *
   * O cenario e comum e nada exotico: o cliente pede as 19h02, o lojista
   * confirma pelo app do Gestor de Pedidos as 19h03, e o nosso polling so vem
   * depois. A pagina traz PLC e CFM do mesmo pedido, o `pull` deduplica com
   * "o ultimo evento vence" e o detalhe chega com status CFM. A
   * materializacao entao cria o pedido ja em SENT, com comandas abertas e
   * ACCEPT_ORDER enfileirado — mas SEM linha em `DeliveryOrder` e SEM
   * `StockMovement`, porque rota e baixa so existiam dentro dos tres
   * `accept*`, todos condicionados a DRAFT.
   *
   * O resultado era o "pior caso possivel" descrito em `accept()`: comida
   * saindo da cozinha e nada na Central de Rotas para despachar, com o
   * estoque contando insumo que ja foi consumido.
   *
   * IDEMPOTENTE por construcao e BARATO no caso comum:
   * - a rota so e resolvida quando NAO ha `DeliveryOrder` (o campo unico
   *   `DeliveryOrder.orderId` faz o resto); sem isto a varredura
   *   geocodificaria o mesmo pedido a cada ciclo;
   * - o estoque so e tocado quando algum item ainda esta sem
   *   `stockConsumedAt`, e a propria baixa ja e idempotente;
   * - pedido terminal nao ganha rota: criar uma agora colocaria na fila do
   *   entregador algo que ninguem vai levar. CANCELADO sai inteiro (nao ha
   *   efeito a completar numa venda que nao aconteceu); ENTREGUE sai apenas da
   *   ROTA e segue para a baixa de estoque, porque a comida saiu de verdade.
   */
  private async backfillPartnerConfirmedEffects(
    tenantId: string,
    branchId: string,
    order: {
      id: string;
      code: string | null;
      status: OrderStatus;
      channel: OrderChannel;
      customerName: string | null;
      customerPhone: string | null;
      totalCents: number | null;
      delivery: { id: string } | null;
      channelLink: {
        connectionId: string;
        externalId: string;
        orderTiming: string | null;
        scheduledTo: Date | null;
        connection: {
          authorityPolicies: AuthorityPolicyInput[];
        } | null;
      } | null;
      items: Array<{
        id: string;
        stockConsumedAt: Date | null;
        quantity: number;
        product: { name: string };
      }>;
    },
  ) {
    // Sem vinculo de canal nao ha o que completar: pedido interno ou de link
    // publico segue o proprio caminho.
    if (!order.channelLink) return;
    // CANCELADO nao ganha efeito nenhum: baixar insumo de uma venda que nunca
    // aconteceu inverteria o erro em vez de corrigi-lo.
    if (order.status === OrderStatus.CANCELLED) return;

    /*
     * ENTREGUE — o pedido que NASCEU CONCLUIDO (INT-IFOOD-002).
     *
     * Ate 02/09/2026 DELIVERED saia daqui junto com CANCELLED, e o comentario
     * de cima explicava por que: "pedido terminal nao ganha rota". A razao e
     * boa para a ROTA e so para ela — criar corrida de um pedido entregue
     * poria na fila do entregador algo que ninguem vai levar. So que o mesmo
     * `return` levava embora a BAIXA DE ESTOQUE, e essa e a metade que
     * importa: a comida saiu da casa de verdade. Com PLC+CFM+CON na mesma
     * pagina de eventos o pedido nascia DELIVERED, nunca esteve DRAFT, e
     * nenhum dos tres `accept*` o alcancava — o insumo ficava no inventario
     * para sempre e o fechamento do mes dava errado longe da causa.
     *
     * O estoque continua gated pela MESMA matriz de autoridade
     * (`mayApplyStockEffects`) de todos os outros caminhos: nao ha poder novo
     * aqui, so o fim de uma exclusao por status. O dinheiro NAO entra: ele sai
     * como pendencia de reconciliacao na materializacao, para um humano.
     */
    const alreadyDelivered = order.status === OrderStatus.DELIVERED;

    const pendingStockItemIds = this.mayApplyStockEffects(order)
      ? order.items
          .filter((item) => item.stockConsumedAt === null)
          .map((item) => item.id)
      : [];
    const needsDelivery = !alreadyDelivered && order.delivery === null;
    if (!needsDelivery && pendingStockItemIds.length === 0) return;

    // Rede FORA da transacao, como no aceite: geocodificar dentro seguraria
    // as linhas do pedido pelo tempo do provedor de endereco responder.
    const route: DeliveryRouteResolution | null = needsDelivery
      ? await this.resolveDeliveryRoute(tenantId, branchId, order)
      : null;
    // A promessa acompanha a rota — ver `promessaDaCorrida`. Aqui ela e ainda
    // mais necessaria: esta e a rota que nasce numa VARREDURA, longe do aceite,
    // e sem prazo proprio ela cairia no ETA legado do despacho para sempre.
    const promessa =
      route?.kind === 'CREATE'
        ? await this.promessaDaCorrida(tenantId, branchId, order.channelLink)
        : null;
    const actor = { sub: 'PARTNER_SYNC', tenantId, branchId } as JwtPayload;

    const applied = await this.prisma.$transaction(async (tx) => {
      let deliveryCreated = false;
      if (route?.kind === 'CREATE') {
        // `createMany` com `skipDuplicates`: entre a leitura e esta escrita o
        // aceite humano pode ter criado a rota, e `DeliveryOrder.orderId` e
        // unico — um `create` cru estouraria P2002 e derrubaria a varredura.
        const created = await tx.deliveryOrder.createMany({
          data: [
            {
              tenantId,
              branchId,
              orderId: order.id,
              code: order.code ?? `#IF-${order.id.slice(0, 6).toUpperCase()}`,
              customerName: order.customerName?.trim() || 'Cliente iFood',
              phone: order.customerPhone,
              addressLine: route.addressLine,
              neighborhood: route.neighborhood,
              latitude: route.latitude,
              longitude: route.longitude,
              routeSource:
                route.source === 'NO_COORDINATES'
                  ? 'NO_COORDINATES'
                  : undefined,
              items: order.items.map((item) => ({
                name: item.product.name,
                qty: item.quantity,
              })),
              totalCents: order.totalCents ?? 0,
              deliveryFeeCents: route.feeCents,
              status: DeliveryStatus.PENDING,
              promisedAt: promisedDeliveryAt(order.channelLink),
              // O prazo congelado (A3/F5), igual aos outros tres criadores.
              promisedDeadlineAt: promessa?.promisedDeadlineAt,
            },
          ],
          skipDuplicates: true,
        });
        deliveryCreated = created.count === 1;
      }

      let stockApplied = 0;
      if (pendingStockItemIds.length > 0) {
        const changes = await this.stock.consumeOrderItemsAtTiming(
          tx,
          actor,
          pendingStockItemIds,
          'ON_ORDER_SENT',
        );
        stockApplied = changes.length;
        // O PEDIDO QUE O PARCEIRO CONCLUIU (11/09/2026). Desde que o passe
        // parou em PRONTO para pedido do iFood, "Entregue ao salao" deixou de
        // ser o gatilho de ON_ITEM_DELIVERED desses itens — e esse e o momento
        // PADRAO da filial. Quem conclui e o CON, que traz o pedido para ca
        // (terceiro ramo da varredura: DELIVERED com item sem baixa). Com o
        // pedido entregue, pronto e entregue ja aconteceram de verdade; so
        // ON_ORDER_SENT aqui deixaria o item congelado nesses momentos sem
        // baixa, e o pedido voltaria a cada ciclo ocupando o teto da varredura.
        // Cada chamada so baixa o item cujo momento congelado casa o evento, e
        // a baixa e idempotente por `stockConsumedAt`: nada dobra.
        if (alreadyDelivered) {
          for (const timing of [
            'ON_ITEM_READY',
            'ON_ITEM_DELIVERED',
          ] as const) {
            const delivered = await this.stock.consumeOrderItemsAtTiming(
              tx,
              actor,
              pendingStockItemIds,
              timing,
            );
            stockApplied += delivered.length;
          }
        }
      }
      return { deliveryCreated, stockApplied };
    });

    if (!applied.deliveryCreated && applied.stockApplied === 0) return;

    await this.audit.create({
      tenantId,
      branchId,
      userId: null,
      action: 'channel_order.effects_backfilled',
      entity: 'Order',
      entityId: order.id,
      after: {
        actor: 'PARTNER_SYNC',
        reason: 'BORN_PARTNER_CONFIRMED',
        status: order.status,
        delivery:
          route === null
            ? { created: false, reason: 'ALREADY_ROUTED' }
            : route.kind === 'CREATE'
              ? { created: applied.deliveryCreated, source: route.source }
              : { created: false, reason: route.reason },
        stockItems: applied.stockApplied,
      },
    });
    if (applied.deliveryCreated) {
      this.realtime.emitToBranch(tenantId, branchId, 'delivery.updated', {
        orderId: order.id,
      });
    }
  }

  /**
   * Decide se o aceite cria uma entrega na Central de Rotas, e com que dados.
   *
   * Roda FORA da transacao porque geocodificar e rede. Cada saida negativa tem
   * nome proprio e vai para a auditoria: "nao criou rota" sem motivo vira
   * chamado de suporte sem resposta.
   */
  /**
   * A PROMESSA CONGELADA DA CORRIDA DO CANAL — o terceiro criador (A3/F5).
   *
   * `promisedAt` ja era gravado aqui (a hora agendada do parceiro) e a DEADLINE
   * faltava: `promisedDeadlineAt` tem coluna, indice e dois leitores
   * (`impact-metrics`, `impact-aggregation`) e nao tinha escritor nenhum. Sem
   * ela, a pontualidade do canal e medida como `deliveredAt > dispatchedAt +
   * etaMinutes` — prazo que nasce no DESPACHO, com o tempo de cozinha fora da
   * conta.
   *
   * SAI `PREP_ONLY`, E ISSO E DECLARADO. O payload do parceiro traz endereco e
   * taxa, nao traz duracao de rota, e este servico nao injeta roteirizador — a
   * taxa do canal e decisao do marketplace, nao nossa medicao. Preferir um
   * prazo honesto e curto a um prazo inventado e a mesma escolha que
   * `measureRouteDistance` faz no caminho degradado, e a marca `basis` existe
   * para quem for ler nao confundir estimativa com medicao.
   *
   * AGENDADO CONTA DA JANELA E SEM O PREPARO (K2). `preparationStartAt` do
   * parceiro e literalmente `deliveryDateTimeStart - deliveryTime`: o preparo
   * acontece ANTES da janela, por construcao. Soma-lo de novo daria 40 minutos
   * de folga de presente a todo pedido agendado, e um agendado entregue
   * atrasado seria contado como pontual.
   *
   * Roda FORA da transacao, junto com a rota, e pelo mesmo motivo: e uma
   * consulta a mais, e consulta dentro da transacao segura as linhas do pedido.
   */
  private async promessaDaCorrida(
    tenantId: string,
    branchId: string,
    link:
      | { orderTiming?: string | null; scheduledTo?: Date | string | null }
      | null
      | undefined,
  ) {
    const agendado = promisedDeliveryAt(link);
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: { publicStorePrepMinutesMax: true },
    });

    return computeDeliveryPromise({
      baseInstant: agendado ?? new Date(),
      prepMinutesMax: agendado
        ? 0
        : (settings?.publicStorePrepMinutesMax ?? PREPARO_MAXIMO_PADRAO_MIN),
      routeEtaMinutes: null,
    });
  }

  private async resolveDeliveryRoute(
    // tenantId direto (nao JwtPayload): o aceite do PARCEIRO nao tem usuario.
    tenantId: string,
    branchId: string,
    order: {
      channel: OrderChannel;
      channelLink: { connectionId: string; externalId: string } | null;
    },
  ): Promise<DeliveryRouteResolution> {
    if (order.channel !== OrderChannel.DELIVERY) {
      return { kind: 'SKIP', reason: 'NOT_DELIVERY' };
    }
    if (!order.channelLink) {
      return { kind: 'SKIP', reason: 'NO_LINK' };
    }

    const mirror = await this.prisma.integrationExternalRecord.findFirst({
      where: {
        tenantId,
        branchId,
        connectionId: order.channelLink.connectionId,
        entityType: IntegrationEntityType.ORDER,
        externalId: order.channelLink.externalId,
        operation: IntegrationRecordOperation.UPSERT,
        committedAt: { not: null },
      },
      orderBy: { committedAt: 'desc' },
      select: { payload: true },
    });
    if (!mirror?.payload) {
      return { kind: 'SKIP', reason: 'NO_ADDRESS' };
    }

    // O MESMO extrator da materializacao: um segundo parser divergiria, e o
    // endereco apareceria de um jeito na nota do pedido e de outro na rota.
    const delivery = extractChannelDelivery(
      mirror.payload as ChannelOrderPayload,
    );

    // So o entregador do PARCEIRO fica fora da rota: o motoboy e deles, e
    // nenhuma concorrente roteia entregador alheio. `deliveredBy` ausente
    // conta como entrega propria — pular por falta de campo perderia a rota em
    // silencio, que e o caso ruim; uma rota a mais o operador ve e ignora.
    if (isPartnerDelivery(delivery.deliveredBy)) {
      return { kind: 'SKIP', reason: 'PARTNER_LOGISTICS' };
    }
    if (!delivery.addressLine) {
      return { kind: 'SKIP', reason: 'NO_ADDRESS' };
    }

    if (delivery.latitude !== null && delivery.longitude !== null) {
      return {
        kind: 'CREATE',
        addressLine: delivery.addressLine,
        neighborhood: delivery.neighborhood,
        latitude: delivery.latitude,
        longitude: delivery.longitude,
        feeCents: delivery.feeCents,
        source: 'PAYLOAD',
      };
    }

    // Sem coordenada no payload (o sandbox manda 0,0, descartado): geocodifica
    // o endereco como o link publico faz na cotacao. Falha de geocodificacao
    // NAO derruba o aceite — a cozinha vem primeiro; a rota e consequencia.
    try {
      const query = [delivery.addressLine, delivery.neighborhood]
        .filter(Boolean)
        .join(', ');
      const candidates = await this.addressSearch.search(query, null);
      const hit = candidates[0];
      if (hit) {
        return {
          kind: 'CREATE',
          addressLine: delivery.addressLine,
          neighborhood: delivery.neighborhood,
          latitude: hit.lat,
          longitude: hit.lng,
          feeCents: delivery.feeCents,
          source: 'GEOCODED',
        };
      }
    } catch {
      // Rede fora nao pode segurar o aceite; o motivo abaixo vai a auditoria.
    }

    // Endereco em texto sem coordenada de fonte nenhuma: a corrida NASCE
    // MESMO ASSIM, alfinetada no ponto da filial e marcada NO_COORDINATES
    // (`DeliveryOrder.latitude/longitude` sao NOT NULL). Sem isto o pedido
    // aceito ficava sem corrida e fora da Central de Rotas, que e quem
    // despacha. Filial sem o proprio ponto marcado nao tem onde alfinetar: ai
    // segue SKIP, com o motivo na auditoria.
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: { latitude: true, longitude: true },
    });
    if (branch?.latitude != null && branch.longitude != null) {
      return {
        kind: 'CREATE',
        addressLine: delivery.addressLine,
        neighborhood: delivery.neighborhood,
        latitude: branch.latitude,
        longitude: branch.longitude,
        feeCents: delivery.feeCents,
        source: 'NO_COORDINATES',
      };
    }
    return { kind: 'SKIP', reason: 'NO_COORDINATES' };
  }

  private async loadAwaiting(
    tenantId: string,
    branchId: string,
    orderId: string,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, branchId },
      select: {
        id: true,
        code: true,
        status: true,
        origin: true,
        originRef: true,
        channel: true,
        customerName: true,
        customerPhone: true,
        totalCents: true,
        channelLink: {
          select: {
            connectionId: true,
            merchantRef: true,
            externalId: true,
            // Agendamento congelado no vinculo: o aceite de agendado grava
            // SENT mas NAO abre cozinha antes de `preparationStartAt`.
            orderTiming: true,
            scheduledTo: true,
            preparationStartAt: true,
            // Congelados na materializacao e lidos aqui porque a CONTA depende
            // dos dois: `prepaid` decide se ha o que receber na porta e a taxa
            // do parceiro e a linha que faz o total da conta bater com o que o
            // cliente pagou no marketplace.
            prepaid: true,
            deliveryFeeCents: true,
            // Política do PEDIDO: é ela que diz se esta conexão pode produzir
            // efeito de estoque. Sem carregar aqui, o aceite baixaria estoque
            // de um espelho — movimento sem venda que ninguém pediu.
            connection: {
              select: {
                authorityPolicies: {
                  where: { entityType: IntegrationEntityType.ORDER },
                  take: 1,
                },
              },
            },
          },
        },
        items: {
          select: {
            id: true,
            kitchenStationId: true,
            quantity: true,
            // Preco da LINHA, nao do cardapio de agora: a conta do canal
            // precisa somar o que foi vendido, e o produto pode ter mudado de
            // preco entre a chegada do pedido e o aceite.
            unitPriceCents: true,
            product: { select: { name: true } },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Pedido nao encontrado.');
    if (order.origin === OrderOrigin.INTERNAL) {
      throw new BadRequestException(
        'Este pedido nao veio de um canal externo; use o fluxo normal do salao.',
      );
    }
    if (order.status !== OrderStatus.DRAFT) {
      throw new ConflictException('Este pedido ja foi revisado.');
    }
    return order;
  }

  /** Uma comanda POR ESTACAO: juntar bar e cozinha faria o item aparecer na tela errada. */
  private async openKitchenTickets(
    tx: Prisma.TransactionClient,
    order: {
      id: string;
      channelLink?: { connectionId: string; externalId: string } | null;
    },
  ) {
    const scope = await tx.order.findUniqueOrThrow({
      where: { id: order.id },
      select: { tenantId: true, branchId: true },
    });
    // A praca e decidida AGORA, e nao na chegada: entre uma coisa e outra o dono
    // pode ter desligado a praca, e pedido antigo pode ter chegado sem nenhuma.
    const routed = await routeChannelOrderItems(tx, {
      ...scope,
      orderId: order.id,
    });
    await openTicketsByStation(
      tx,
      { ...scope, orderId: order.id },
      routed.items,
    );
    if (order.channelLink) {
      await raiseChannelStationIssueForLink(
        tx,
        {
          ...scope,
          connectionId: order.channelLink.connectionId,
          externalId: order.channelLink.externalId,
          orderId: order.id,
        },
        routed.detours,
      );
      await settleChannelStationIssues(
        tx,
        { ...scope, connectionId: order.channelLink.connectionId },
        { clearedProductIds: routed.clearedProductIds },
      );
    }
  }

  /**
   * A escrita no diario mora em `enqueueProviderCommandWithin`
   * (`provider-command-enqueue.ts`, 15/11/2026): o confirmar do pronto, na
   * cozinha, precisa da MESMA escrita sem importar este servico. Esta porta
   * so adapta a assinatura de sempre. Devolve se ESTA chamada gravou a linha
   * (a mesma chave ja gravada por outra transacao devolve `false`, sem erro).
   */
  private async enqueueProviderCommand(
    tx: Prisma.TransactionClient,
    order: {
      channelLink: {
        connectionId: string;
        merchantRef: string;
        externalId: string;
      } | null;
    },
    type: ProviderCommandType,
    payload?: Record<string, unknown>,
    /**
     * Comando que JA NASCE encerrado com motivo humano (ABANDONED): o caso e
     * o adapter conhecido sem suporte ao comando — a intencao fica registrada
     * e visivel como terminal, nunca como um PENDING que nenhum drain elegera.
     */
    disposition?: { abandonReason: string },
    /**
     * RECOMECO deliberado (ver `deriveCommandIdempotencyKey`): o pedido
     * reaberto depois de o parceiro recusar o cancelamento precisa poder
     * pedir de novo, e com epoch 0 a escrita encontraria a linha antiga
     * (ABANDONED) e nao enfileiraria nada.
     */
    attemptEpoch?: number,
  ): Promise<boolean> {
    return enqueueProviderCommandWithin(tx, order.channelLink, type, {
      payload,
      disposition,
      attemptEpoch,
    });
  }

  /**
   * A conexao deste pedido pode produzir efeito de estoque?
   *
   * Delega a `resolveAuthority` em vez de ler `ownsStockEffects` direto: a
   * matriz tem regras que o flag sozinho nao expressa — em modo espelho os
   * flags nao valem, e conceder estoque sem conceder o ciclo do pedido e
   * incoerente e recusa tudo. Ler o flag cru aqui reimplementaria essas regras
   * pela metade.
   *
   * Pedido de canal sem vinculo nao tem conexao para consultar: sem politica,
   * sem efeito.
   */
  private mayApplyStockEffects(order: {
    channelLink: {
      connection?: { authorityPolicies?: AuthorityPolicyRow[] } | null;
    } | null;
  }) {
    // Encadeamento opcional em cada nivel de proposito. `resolveAuthority(null)`
    // ja nega tudo, e negar por ausencia e a resposta certa: uma politica que
    // nao foi carregada nao pode ser lida como permissao.
    const policy =
      order.channelLink?.connection?.authorityPolicies?.[0] ?? null;
    return resolveAuthority(policy).mayApplyStockEffects;
  }

  /**
   * O PEDIDO PODE SAIR PARA ENTREGA? (14/11/2026) — a UNICA regra do
   * "Saiu para entrega" do canal: `notifyDispatched` recusa com ela e
   * `logistics` a entrega pronta para a tela (`dispatchReady`), entao o botao
   * e o servidor nunca discordam.
   *
   * A pergunta e "a cozinha ainda tem algo a fazer neste pedido?":
   *
   * - READY ou DELIVERED (`isOrderReadyToLeave`, a mesma da Central): sai.
   *   DRAFT ou CANCELLED: nunca.
   * - Conexao que NAO abre comanda aqui (cozinha no PDV externo) e nenhuma
   *   comanda: sai. A producao nao passa por este sistema, o pedido nunca
   *   vira READY e sem isto perderia o unico caminho para avisar o parceiro.
   * - Fora isso, sai SO se nenhuma comanda do pedido esta ABERTA ou EM
   *   PREPARO e nenhum item ativo que passa pela cozinha esta por fazer
   *   (fora de READY e DELIVERED). Passa pela cozinha o item com praca e o
   *   item sem praca cujo produto nao e SERVICE: o mesmo criterio de
   *   `strandedOrderFilter` (`channel-item-station.ts`).
   *
   * O SERVICO SEM PRACA NAO SEGURA O PEDIDO: nunca ganha comanda nem pronto
   * (o item de canal nasce SENT e fica SENT ate o CON do parceiro), e o
   * recalculo da cozinha (`KitchenService.recalculateOrderStatus`) tambem
   * deixou de esperar por ele. Antes de 15/11/2026 o pedido com um item
   * desses e uma pizza com praca ficava PARTIALLY_READY para sempre e o
   * botao sumia.
   *
   * O ITEM SEM PRACA QUE NAO E SERVICE SEGURA. Ele so fica sem praca quando
   * a filial esta sem nenhuma praca ativa (UNROUTED): o aceite abre a
   * pendencia CHANNEL_ORDER_WITHOUT_STATION e a varredura de agendados
   * (`openStrandedPreparations`) abre a comanda assim que uma praca volta.
   * Despachado antes disso, o vinculo vira DSP, a varredura desiste e a
   * cozinha nunca recebe o pedido — o cliente avisado de uma comida que
   * ninguem fez, como no 6124. Esse pedido espera a praca voltar e a cozinha
   * marcar pronto.
   *
   * Pedido com comanda em preparo nunca sai: foi o caso do 6124.
   */
  private async channelDispatchReady(
    scope: { tenantId: string; branchId: string },
    orderId: string,
    status: OrderStatus,
    connectionId: string,
  ): Promise<boolean> {
    if (isOrderReadyToLeave(status)) return true;
    if (status === OrderStatus.DRAFT || status === OrderStatus.CANCELLED) {
      return false;
    }
    const ticketsInKitchen = await this.prisma.kitchenTicket.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        status: {
          in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
        },
      },
    });
    if (ticketsInKitchen > 0) return false;
    const kitchenItemsToDo = await this.prisma.orderItem.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        status: {
          notIn: [
            OrderItemStatus.CANCELLED,
            OrderItemStatus.READY,
            OrderItemStatus.DELIVERED,
          ],
        },
        OR: [
          { kitchenStationId: { not: null } },
          { product: { type: { not: ProductType.SERVICE } } },
        ],
      },
    });
    if (kitchenItemsToDo === 0) return true;
    // Ha item por fazer. So a cozinha do PDV externo solta este pedido, e so
    // sem comanda nenhuma aqui (comanda de qualquer status diz que a
    // producao passou por este sistema).
    const tickets = await this.prisma.kitchenTicket.count({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, orderId },
    });
    if (tickets > 0) return false;
    // A mesma leitura da matriz que a varredura de agendados faz para decidir
    // se esta cozinha abre comanda (`channel-scheduled-orders.service.ts`).
    const policy = await this.prisma.integrationAuthorityPolicy.findUnique({
      where: {
        connectionId_entityType: {
          connectionId,
          entityType: IntegrationEntityType.ORDER,
        },
        tenantId: scope.tenantId,
      },
    });
    return !resolveAuthority(policy).mayCreateKitchenTickets;
  }

  /**
   * A conexao deste pedido pode abrir COMANDA aqui?
   *
   * Mesma delegacao (e mesmo motivo) de `mayApplyStockEffects`: a matriz e a
   * unica regra, e os outros dois pontos que abrem comanda de canal
   * (writeChannelOrder e o tick de agendados) ja a consultam — o aceite sem o
   * gate era a unica porta que produzia em dobro numa conexao com comanda do
   * PDV externo.
   */
  private mayCreateKitchenTickets(order: {
    channelLink: {
      connection?: { authorityPolicies?: AuthorityPolicyRow[] } | null;
    } | null;
  }) {
    const policy =
      order.channelLink?.connection?.authorityPolicies?.[0] ?? null;
    return resolveAuthority(policy).mayCreateKitchenTickets;
  }

  /**
   * A conexao deste pedido pode abrir CONTA aqui?
   *
   * Mesma delegacao (e mesmo motivo) das duas acima. O outro ponto que abre
   * conta de canal (`writeChannelOrder`, para o pedido que ja nasce
   * comprometido no parceiro) consulta a mesma matriz — se o aceite nao
   * consultasse, conceder faturamento a uma conexao produziria conta por um
   * caminho e nao pelo outro, e a venda do canal apareceria no fechamento do
   * dia dependendo de quem confirmou o pedido primeiro.
   */
  private mayCreateBilling(order: {
    channelLink: {
      connection?: { authorityPolicies?: AuthorityPolicyRow[] } | null;
    } | null;
  }) {
    const policy =
      order.channelLink?.connection?.authorityPolicies?.[0] ?? null;
    return resolveAuthority(policy).mayCreateBilling;
  }

  /**
   * A conta do pedido de canal, na transacao do aceite.
   *
   * Um metodo so para os TRES aceites: humano, automatico e CFM do parceiro.
   * Tres copias divergiriam na primeira correcao — e a que ficasse para tras
   * seria descoberta pelo dono, no fechamento do mes, como venda faltando.
   */
  private async openChannelBill(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; branchId: string },
    order: {
      id: string;
      channel: OrderChannel;
      totalCents: number | null;
      channelLink: {
        prepaid?: boolean | null;
        deliveryFeeCents?: number | null;
        connection?: { authorityPolicies?: AuthorityPolicyRow[] } | null;
      } | null;
      items: Array<{
        id: string;
        quantity: number;
        unitPriceCents: number;
        product: { name: string };
      }>;
    },
  ) {
    if (!this.mayCreateBilling(order)) return;
    await openChannelBillWithin(tx, scope, {
      orderId: order.id,
      channel: order.channel,
      // Congelado no vinculo pela materializacao. `undefined` (vinculo sem a
      // coluna) cai em `null`, que `openChannelBillWithin` trata como "nao
      // sei" e recusa a conta — nunca como "a receber".
      prepaid: order.channelLink?.prepaid ?? null,
      plan: planChannelBill({
        items: order.items.map((item) => ({
          orderItemId: item.id,
          nameSnapshot: item.product.name,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
        })),
        deliveryFeeCents: order.channelLink?.deliveryFeeCents ?? null,
        orderTotalCents: order.totalCents ?? 0,
      }),
    });
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}

/** O teto da frase do 409 do aviso de pronto: duas linhas a 360 px. */
export const READY_NOT_READY_MESSAGE_MAX = 80;

/**
 * A frase do 409 `CHANNEL_READY_NOT_READY` (S7): "Falta Cozinha marcar pronto
 * antes de avisar o iFood.", com as pracas juntadas por " e " e o artigo do
 * parceiro ("a 99Food"). Sem praca conhecida (item sem praca, comanda que
 * ainda nao nasceu) ou acima do teto, a frase generica, que cabe sempre.
 */
export function readyNotReadyMessage(
  stations: readonly string[],
  partner: string,
): string {
  const generic = `Falta uma praça marcar pronto antes de avisar ${partner}.`;
  if (stations.length === 0) return generic;
  const named = `Falta ${stations.join(' e ')} marcar pronto antes de avisar ${partner}.`;
  return named.length > READY_NOT_READY_MESSAGE_MAX ? generic : named;
}

/**
 * O toggle de aceite automatico da conexao (config.autoAcceptOrders).
 *
 * `=== true` estrito: config e Json livre, e qualquer truthy ("yes", 1)
 * ligando um automatismo que confirma pedido com cliente do outro lado seria
 * generosidade no lugar errado. Chave OPERACIONAL — esta em
 * OPERATIONAL_INTEGRATION_CONFIG_KEYS e no espelho SQL (migration
 * 20260731210000_merchant_wave2), senao ligar o toggle derrubaria a conexao
 * para DRAFT por "troca de fonte".
 */
export function autoAcceptEnabled(config: Prisma.JsonValue | null): boolean {
  return Boolean(
    config &&
    typeof config === 'object' &&
    !Array.isArray(config) &&
    (config as Record<string, unknown>).autoAcceptOrders === true,
  );
}
