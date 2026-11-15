import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { effectiveActorId } from '../auth/effective-actor';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderOrigin,
  OrderItemStatus,
  OrderStatus,
  Prisma,
  ProductType,
  PublicOrderPaymentIntent,
  StationType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import { orderRealtimeRef } from '../realtime/realtime-refs';
import {
  publicCashChangeLimit,
  resolvePaymentIntent,
} from '../public-store/payment-intent';
import { SettingsService } from '../settings/settings.service';
import {
  readyClockColumns,
  readyClockForNewTickets,
  readyClockPrepMinutes,
} from '../kitchen/ready-clock-context';

import {
  brandMenuRefusal,
  productsOutsideBrandMenu,
} from './brand-menu-membership';
import { resolveModifiers } from './modifier-selection';
import { OrderCustomerBookService } from './order-customer-book.service';
import { DELIVERY_WITHOUT_DOOR_CODE } from '../delivery/delivery-door-code';
import {
  channelStationRoute,
  findDefaultStation,
  itemStationId,
  needsDefaultStation,
  NO_ACTIVE_STATION_MESSAGE,
  saleAvailabilityBlocker,
} from '../products/sale-availability';
import { randomUUID } from 'node:crypto';
import type { Approver } from '../auth/approval-grant.service';
import {
  checkBranchDiscountLimit,
  discountApprovalRefusal,
  planPanelDiscount,
  planPanelSurcharge,
  type DiscountLimitCheck,
  type PanelDiscountInput,
  type PanelSurchargeInput,
} from './order-adjustments';

export type DirectOrderInput = {
  channel: Exclude<OrderChannel, 'DINE_IN'>;
  /**
   * De ONDE o pedido veio, separado de como sera atendido.
   *
   * Ausente significa `INTERNAL`: o operador criou aqui. Quem promove um
   * pedido de canal externo precisa dizer qual, senao o relatorio conta venda
   * de marketplace como venda da casa — e a taxa do parceiro some da margem.
   */
  origin?: OrderOrigin;
  originRef?: string;
  code?: string;
  /** O pedido lancado de dentro de uma marca sai com ela. */
  brandId?: string;
  customerName?: string;
  customerPhone?: string;
  /**
   * Endereco confirmado da ENTREGA do painel. Nao entra no pedido (a corrida e
   * dona dele); so vai para a agenda de clientes como ultimo endereco.
   */
  customerAddress?: { label: string; lat: number; lng: number };
  fulfillmentNote?: string;
  extraFeeCents?: number;
  /**
   * DESCONTO DO PEDIDO — hoje, o cupom do link publico (D1).
   *
   * Chega em centavos e ja decidido: quem calcula e quem tem autoridade sobre a
   * promocao (`CouponsService`), e este servico nao sabe o que e cupom. A
   * separacao e a mesma da taxa de entrega — `extraFeeCents` tambem chega
   * pronto, porque quem mede distancia nao e quem monta pedido.
   *
   * Ausente e zero, que e o caminho de toda venda de balcao.
   */
  discountCents?: number;
  /**
   * O CLIENTE JA PAGOU (ticket do link com cobranca PAID). Praca inativa, que
   * trava a venda, aqui DESVIA para a padrao: recusar transformaria o pedido
   * pago em estorno por causa de uma praca desligada depois do pagamento.
   *
   * Sem nenhuma praca ativa na filial, depende do produto. COM praca propria (so
   * que desligada) o pedido e aceito nela, com o aviso na comanda: o KDS nao
   * filtra por praca ativa, e o cozinheiro ve. SEM praca propria nao ha para onde
   * mandar (`KitchenTicket` exige praca), entao continua recusando: o ticket fica
   * na fila, e o operador liga uma praca e aceita.
   */
  alreadyPaid?: boolean;
  /**
   * PRONTO PELO TEMPO (15/11/2026): a hora em que a comida precisa estar
   * pronta, no pedido AGENDADO. A Loja online passa o `scheduledFor` do
   * ticket. Ausente ou nulo = pedido para agora. O relogio da comanda conta da
   * entrada na cozinha ate esta hora (`kitchen/ready-clock.ts`, regra 6).
   */
  scheduledDeadlineAt?: Date | null;
  /**
   * COMO O CLIENTE VAI PAGAR o pedido feito no painel (balcao, retirada,
   * entrega). Intencao, nao pagamento: nada entra no caixa por causa dela. So
   * vale para pedido `INTERNAL`; o link e o iFood trazem a sua de outro lugar
   * e um valor aqui seria ignorado. O troco e o servidor quem calcula, sobre o
   * total desta transacao (na entrega, ja com a taxa).
   */
  paymentIntent?: PanelPaymentIntentInput;
  /**
   * AJUSTES DO PAINEL (10/11/2026, ver `order-adjustments.ts`): desconto com
   * motivo sobre os ITENS e um acrescimo. Conferidos AQUI, dentro da
   * transacao, contra o subtotal dos itens que o banco precificou. O desconto
   * e autorizado (comprovante do gerente, ou a permissao de quem lanca) pelo
   * chamador, DENTRO da mesma transacao: pedido que nao nasce devolve o
   * comprovante.
   */
  panelAdjustments?: {
    discount?: PanelDiscountInput | null;
    surcharges?: PanelSurchargeInput[] | null;
    authorizeDiscount?: (
      tx: Prisma.TransactionClient,
      discountCents: number,
      orderId: string,
      /** O limite da filial ja medido sobre os itens (`overLimit`). */
      check: DiscountLimitCheck,
    ) => Promise<Approver | null>;
  };
  items: Array<{
    productId: string;
    quantity: number;
    /**
     * Complementos escolhidos. Só ids e quantidades — o PREÇO sai do banco em
     * `resolveModifiers`, nunca daqui.
     */
    modifiers?: Array<{ modifierId: string; quantity: number }>;
    /**
     * Observacao do item escrita por quem lancou ("sem cebola"). Vai para
     * `OrderItem.notes`, junto do aviso de praca desviada quando ha um (ver
     * `joinItemNotes`). O teto mora na porta (`ITEM_NOTE_MAX_LENGTH` nos DTOs
     * do balcao e da entrega), e nao aqui: este servico tambem materializa
     * pedido JA PAGO do link, e um teto mais curto que o da vitrine recusaria
     * o pedido pago por causa de um recado.
     */
    notes?: string;
  }>;
};

/**
 * A NOTA DO ITEM NA COMANDA: o recado de quem pediu primeiro, o aviso do
 * sistema depois ("sem cebola · Praça Bar desligada: veio para Cozinha.").
 *
 * Os dois moram na MESMA coluna (`OrderItem.notes`) porque e ela que a comanda
 * imprime e o KDS mostra; uma segunda coluna seria um segundo lugar para o
 * cozinheiro deixar de olhar. O recado vem primeiro porque e o que muda o
 * prato; o aviso so explica de onde ele veio. Vazio e espaco somem: nenhum
 * " · " pendurado, e `null` quando nao sobra nada.
 */
export function joinItemNotes(
  ...notes: Array<string | null | undefined>
): string | null {
  const parts = notes
    .map((note) => (typeof note === 'string' ? note.trim() : ''))
    .filter((note) => note.length > 0);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** As formas que o painel pode escolher: so as da porta, nunca online. */
export const PANEL_PAYMENT_INTENTS = [
  PublicOrderPaymentIntent.CASH_ON_DELIVERY,
  PublicOrderPaymentIntent.CARD_ON_DELIVERY,
  PublicOrderPaymentIntent.PIX_ON_DELIVERY,
  PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
] as const;

export type PanelPaymentIntentInput = {
  paymentIntent: PublicOrderPaymentIntent;
  /** Dinheiro: com quanto o cliente vai pagar. Nulo = leva contado. */
  cashTenderedCents?: number | null;
};

/**
 * Valida a forma escolhida no painel contra o total e as regras da filial.
 *
 * Usa a MESMA regra do link (`resolvePaymentIntent`): troco so em dinheiro,
 * nota menor que o total recusada, teto de troco da filial e vale so onde a
 * loja se credenciou. Os interruptores da vitrine (dinheiro, cartao e Pix na
 * porta) nao travam o operador: eles dizem o que o CLIENTE ANONIMO pode
 * escolher no link, e quem esta no telefone e a loja.
 */
export function resolvePanelPaymentIntent(
  input: PanelPaymentIntentInput,
  totalCents: number,
  channel: DirectOrderInput['channel'],
  settings: {
    publicOrderMaxChangeCents: number;
    allowOverpayment?: boolean;
    publicOrderAcceptsVoucher?: boolean;
    locale: string;
    currency: string;
  },
): {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null;
} {
  if (
    !(PANEL_PAYMENT_INTENTS as readonly PublicOrderPaymentIntent[]).includes(
      input.paymentIntent,
    )
  ) {
    throw new BadRequestException(
      'No painel, escolha dinheiro, cartão, Pix ou vale na entrega.',
    );
  }
  const resolved = resolvePaymentIntent(
    {
      paymentIntent: input.paymentIntent,
      cashTenderedCents: input.cashTenderedCents ?? null,
    },
    totalCents,
    {
      maxChangeCents: publicCashChangeLimit(
        settings,
        channel === OrderChannel.DELIVERY ? 'DELIVERY' : 'PICKUP',
      ),
      onlinePixEnabled: false,
      onlineCardEnabled: false,
      voucherEnabled: settings.publicOrderAcceptsVoucher === true,
      regionalization: {
        locale: settings.locale,
        currency: settings.currency,
      },
    },
  );
  return {
    paymentIntent: resolved.paymentIntent,
    cashTenderedCents: resolved.cashTenderedCents,
  };
}

export type DirectOrderLine = {
  orderItemId: string;
  productId: string;
  name: string;
  quantity: number;
  /** Já inclui os complementos: é o preço da linha como o cliente a montou. */
  unitPriceCents: number;
  kitchenStationId: string | null;
  /** Para quem imprime a comanda mostrar o que foi escolhido. */
  modifiers: Array<{ name: string; quantity: number }>;
};

/** Item de pedido pago que saiu fora da praca do cadastro. */
export type DirectOrderStationDetour = {
  productId: string;
  productName: string;
  fromStationName: string;
  toStationName: string | null;
};

export type DirectOrderCreated = {
  orderId: string;
  billId: string;
  code: string;
  subtotalCents: number;
  totalCents: number;
  /** A forma escolhida no painel, ja validada; nula fora do painel. */
  paymentIntent: PublicOrderPaymentIntent | null;
  lines: DirectOrderLine[];
  stationDetours: DirectOrderStationDetour[];
};

/**
 * Entrada comercial sem mesa. Balcão, retirada e delivery passam pelo MESMO
 * agregado Order, pelas mesmas praças, estoque, eventos e auditoria do salão.
 */
@Injectable()
export class DirectOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly settings: SettingsService,
    private readonly events: DomainEventsService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
    @Optional() private readonly customerBook?: OrderCustomerBookService,
  ) {}

  async create<T = undefined>(
    user: JwtPayload,
    input: DirectOrderInput,
    extend?: (
      tx: Prisma.TransactionClient,
      created: DirectOrderCreated,
    ) => Promise<T>,
  ) {
    const branchId = this.requireBranch(user);
    this.validateInput(input);
    const origin = input.origin ?? OrderOrigin.INTERNAL;
    // A forma de pagamento do painel so vale para pedido do painel; as regras
    // dela (teto de troco, vale) sao da filial e ficam lidas antes da transacao.
    const intentSettings =
      input.paymentIntent && origin === OrderOrigin.INTERNAL
        ? await this.settings.getBranchSettings(user)
        : null;
    // As regras de desconto da filial valem aqui como no `PATCH .../discount`.
    const discountSettings =
      (input.panelAdjustments?.discount?.discountCents ?? 0) > 0
        ? (intentSettings ?? (await this.settings.getBranchSettings(user)))
        : null;

    const {
      streetSale,
      productById,
      resolvedByLine,
      stationIdOf,
      stationDetours,
      detourNoteOf,
    } = await this.prepareLines(user, branchId, input);

    const result = await this.prisma.$transaction(async (tx) => {
      const subtotalCents = input.items.reduce((sum, requested, lineIndex) => {
        const product = productById.get(requested.productId)!;
        // O complemento entra no preço UNITÁRIO: 2 hambúrgueres com bacon
        // custam dois bacons. Somar a parte à parte cobraria um só.
        const unit =
          product.priceCents + (resolvedByLine.get(lineIndex)?.extraCents ?? 0);
        return sum + unit * requested.quantity;
      }, 0);
      const extraFeeCents = Math.max(0, input.extraFeeCents ?? 0);
      const panel = input.panelAdjustments;
      const panelDiscount = panel?.discount
        ? planPanelDiscount(subtotalCents, panel.discount)
        : null;
      const surcharge = planPanelSurcharge(panel?.surcharges);
      const surchargeCents = surcharge?.cents ?? 0;
      if (panelDiscount && (input.discountCents ?? 0) > 0) {
        throw new BadRequestException('Pedido com dois descontos.');
      }
      // As regras da filial sobre os ITENS (`checkBranchDiscountLimit`, a
      // mesma do `PATCH /bills/:id/discount`): acima do limite pede o gerente.
      const discountCheck =
        panelDiscount && discountSettings
          ? checkBranchDiscountLimit(
              discountSettings,
              panelDiscount.cents,
              subtotalCents,
            )
          : null;
      const orderId = randomUUID();
      let discountApprover: Approver | null = null;
      if (panelDiscount && discountCheck) {
        if (panel?.authorizeDiscount) {
          discountApprover = await panel.authorizeDiscount(
            tx,
            panelDiscount.cents,
            orderId,
            discountCheck,
          );
        } else if (discountCheck.overLimit) {
          // Chamador sem quem autorize: acima do limite nunca passa calado.
          throw discountApprovalRefusal('OVER_BRANCH_LIMIT', discountCheck);
        }
      }
      const discountCents =
        Math.max(0, input.discountCents ?? 0) + (panelDiscount?.cents ?? 0);
      // A trilha dos ajustes na criacao (revisao do #527): o pedido nasce com
      // desconto ou acrescimo, e as colunas da conta podem mudar depois.
      // Pela REDACAO da trilha (`AuditLogService.createWithin`): o motivo
      // escrito vai na chave `note` (redigida) e quem aprovou vai so por id.
      if (panelDiscount || surcharge) {
        await this.audit.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'order.adjustments_applied',
          entity: 'Order',
          entityId: orderId,
          metadata: {
            discountCents: panelDiscount?.cents ?? 0,
            discountReason: panelDiscount?.reason ?? null,
            note: panelDiscount?.note ?? null,
            approvedById: discountApprover?.id ?? null,
            overLimit: discountCheck?.overLimit ?? false,
            limitPercent: discountCheck?.limitPercent ?? null,
            surchargeName: surcharge?.name ?? null,
            surchargeCents,
          },
        });
      }
      /*
       * A SOMA DAS LINHAS DA CONTA: comida mais taxa, sem o desconto.
       *
       * O desconto nao entra aqui porque ele NAO E UMA LINHA — ver o
       * `bill.create` abaixo para o porque. Ele sai do total, e o total e o que
       * o cliente paga.
       */
      const billLinesCents = subtotalCents + extraFeeCents + surchargeCents;
      // Piso em zero: um cupom maior que a conta nao pode fazer o restaurante
      // dever dinheiro ao cliente. `CouponsService` ja limita o desconto ao
      // subtotal; este piso e a rede embaixo, para o dia em que outro chamador
      // passar um desconto que ninguem conferiu.
      const totalCents = Math.max(0, billLinesCents - discountCents);
      // Antes do pedido nascer: a primeira comanda ja sai com a forma, e um
      // troco impossivel recusa o pedido inteiro em vez de imprimir errado.
      const paymentIntent =
        input.paymentIntent && intentSettings
          ? resolvePanelPaymentIntent(
              input.paymentIntent,
              totalCents,
              input.channel,
              intentSettings,
            )
          : null;
      const hasProduction =
        !streetSale &&
        input.items.some((requested) =>
          Boolean(stationIdOf(productById.get(requested.productId)!)),
        );
      const sentAt = new Date();

      if (input.brandId) {
        const brand = await tx.brand.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            id: input.brandId,
          },
          select: { id: true },
        });
        if (!brand) throw new BadRequestException('Marca nao encontrada');
      }

      const order = await tx.order.create({
        data: {
          id: orderId,
          tenantId: user.tenantId,
          branchId,
          brandId: input.brandId ?? null,
          tableSessionId: null,
          channel: input.channel,
          origin: input.origin ?? OrderOrigin.INTERNAL,
          originRef: input.originRef ?? null,
          code: input.code ?? null,
          customerName: input.customerName?.trim() || null,
          customerPhone: input.customerPhone?.trim() || null,
          fulfillmentNote: input.fulfillmentNote?.trim() || null,
          paymentIntent: paymentIntent?.paymentIntent ?? null,
          cashTenderedCents: paymentIntent?.cashTenderedCents ?? null,
          discountCents,
          discountReason: panelDiscount?.reason ?? null,
          discountNote: panelDiscount?.note ?? null,
          discountApprovedById: discountApprover?.id ?? null,
          discountApprovedByName: discountApprover?.name ?? null,
          surchargeName: surcharge?.name ?? null,
          surchargeCents,
          subtotalCents,
          totalCents,
          status: hasProduction
            ? OrderStatus.IN_PREPARATION
            : OrderStatus.DELIVERED,
          createdBy: user.sub,
          sentAt,
        },
      });
      const code =
        input.code ??
        `#${this.channelPrefix(input.channel)}-${order.id.slice(0, 6).toUpperCase()}`;
      if (!input.code) {
        await tx.order.update({ where: { id: order.id }, data: { code } });
      }

      const lines: DirectOrderLine[] = [];
      const byStation = new Map<string, string[]>();
      /**
       * Itens que nascem ENTREGUES: sem praca de producao, ou venda de rua.
       * Eles pulam preparo e entrega em um unico instante, e e por isso que
       * precisam de tratamento proprio na baixa de estoque logo abaixo.
       */
      const immediateItemIds: string[] = [];

      for (const [lineIndex, requested] of input.items.entries()) {
        const product = productById.get(requested.productId)!;
        const stationId = stationIdOf(product);
        const hasStation = !streetSale && Boolean(stationId);
        const chosen = resolvedByLine.get(lineIndex);
        const unitPriceCents = product.priceCents + (chosen?.extraCents ?? 0);
        const item = await tx.orderItem.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.id,
            productId: product.id,
            kitchenStationId: stationId,
            quantity: requested.quantity,
            unitPriceCents,
            // O recado de quem pediu e o aviso de praca desviada vao juntos na
            // comanda: e a cozinha que recebe o item do Bar.
            notes: joinItemNotes(requested.notes, detourNoteOf(product.id)),
            status: hasStation
              ? OrderItemStatus.IN_PREPARATION
              : OrderItemStatus.DELIVERED,
            sentAt,
            startedAt: hasStation ? sentAt : null,
            deliveredAt: hasStation ? null : sentAt,
          },
        });

        /**
         * SNAPSHOT do complemento, não referência.
         *
         * `groupNameSnapshot` e `nameSnapshot` congelam o que a cozinha viu.
         * Se o restaurante renomear "Bem passado" amanhã, a comanda impressa
         * ontem continua dizendo o que foi pedido — e a conferência do mês bate.
         */
        if (chosen && chosen.modifiers.length > 0) {
          await tx.orderItemModifier.createMany({
            data: chosen.modifiers.map((modifier) => ({
              tenantId: user.tenantId,
              branchId,
              orderItemId: item.id,
              modifierId: modifier.modifierId,
              groupNameSnapshot: modifier.groupName,
              nameSnapshot: modifier.name,
              priceCents: modifier.priceCents,
              quantity: modifier.quantity,
            })),
          });
        }

        if (!hasStation) immediateItemIds.push(item.id);
        lines.push({
          orderItemId: item.id,
          productId: product.id,
          name: product.name,
          quantity: requested.quantity,
          unitPriceCents,
          kitchenStationId: stationId,
          modifiers:
            chosen?.modifiers.map((modifier) => ({
              name: modifier.name,
              quantity: modifier.quantity,
            })) ?? [],
        });

        if (!streetSale && stationId) {
          const stationItems = byStation.get(stationId) ?? [];
          stationItems.push(item.id);
          byStation.set(stationId, stationItems);
        }
      }

      // O RELOGIO DO PRONTO, congelado na comanda que nasce (pronto pelo
      // tempo): "deve estar pronta" e o prazo da loja contados da entrada na
      // cozinha (`sentAt`, o mesmo `startedAt` das comandas). Trocar a faixa
      // depois muda so as comandas novas.
      const clocks = await readyClockForNewTickets(
        tx,
        { tenantId: user.tenantId, branchId },
        order.id,
        [...byStation].map(([kitchenStationId, orderItemIds]) => ({
          kitchenStationId,
          orderItemIds,
        })),
        sentAt,
        { scheduledDeadlineAt: input.scheduledDeadlineAt ?? null },
      );
      const prepMinutesOfItem = new Map<string, number>();
      for (const [kitchenStationId, orderItemIds] of byStation) {
        const clock = clocks.get(kitchenStationId) ?? null;
        if (clock) {
          const prepMinutes = readyClockPrepMinutes(clock, sentAt);
          for (const orderItemId of orderItemIds) {
            prepMinutesOfItem.set(orderItemId, prepMinutes);
          }
        }
        const ticket = await tx.kitchenTicket.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.id,
            kitchenStationId,
            status: KitchenTicketStatus.IN_PREPARATION,
            startedAt: sentAt,
            ...readyClockColumns(clock),
          },
        });
        await tx.kitchenTicketItem.createMany({
          data: orderItemIds.map((orderItemId) => ({
            kitchenTicketId: ticket.id,
            orderItemId,
          })),
        });
      }

      // Todo canal comercial nasce com uma conta real. Para canais sem mesa,
      // ela já entra em recebimento e pode ser conciliada no mesmo caixa.
      //
      // O subtotal da CONTA é a soma das linhas DA CONTA — e a taxa de entrega
      // é uma dessas linhas (criada logo abaixo). Semear aqui o subtotal só da
      // comida quebrava dois invariantes que o resto do sistema exige de toda
      // Bill: `subtotal = Σ itens` e `total = subtotal + taxa de serviço −
      // desconto` (é o que `recalculateBill` recomputa e o que o relatório de
      // reconciliação confere em `bills_integrity`). O sintoma era o dono
      // abrir a reconciliação num dia com entrega do link e ver a conta
      // apontada como divergente — a jornada G2 de delivery pegou exatamente
      // isso. O subtotal da COMIDA continua existindo onde ele significa
      // comida: em `Order.subtotalCents`.
      //
      // As contas criadas ANTES desta correção foram reparadas uma única vez
      // pela migração de dados 20260807210000_backfill_channel_bill_subtotal
      // (provada em src/database/channel-bill-subtotal-backfill.integration
      // .spec.ts) — sem ela, a reconciliação de qualquer período passado
      // continuaria acusando essas contas para sempre.
      //
      // O DESCONTO ENTRA COMO `discountCents`, E NAO COMO UMA LINHA NEGATIVA.
      //
      // A tentacao e simetrica com a taxa de entrega logo abaixo: se a taxa e
      // um `BillItem`, por que o desconto nao seria um `BillItem` de valor
      // negativo? Porque as duas invariantes que TODA conta do sistema respeita
      // sao `subtotal = SOMA das linhas` e `total = subtotal + taxa de servico
      // - desconto`, e a segunda ja tem um lugar para desconto. Uma linha
      // negativa apareceria dentro do subtotal, faria a mesma conta duas vezes
      // e ainda poria um `unitPriceCents` negativo numa tabela onde nenhuma
      // outra linha e negativa — o rateio da conta (`BillSplitItem`) dividiria
      // um item de valor negativo entre as pessoas da mesa.
      //
      // O precedente ja existe e e literal: `planChannelBill` (integrations/
      // channel-bill.ts) resolve o cupom de marketplace exatamente assim, "a
      // sobra negativa vira `discountCents`, o campo que existe para isso e que
      // a formula do total ja subtrai". Duas respostas para a mesma pergunta e
      // como o relatorio de reconciliacao do dono passa a acusar as contas do
      // link e nao as do iFood.
      //
      const bill = await tx.bill.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: null,
          orderId: order.id,
          channel: input.channel,
          status: BillStatus.PAYMENT_REQUESTED,
          subtotalCents: billLinesCents,
          serviceFeeCents: 0,
          discountCents,
          discountReason: panelDiscount?.reason ?? null,
          discountNote: panelDiscount?.note ?? null,
          discountApprovedById: discountApprover?.id ?? null,
          discountApprovedByName: discountApprover?.name ?? null,
          discountOverLimit: discountCheck?.overLimit ?? false,
          totalCents,
        },
      });
      await tx.billItem.createMany({
        data: [
          ...lines.map((line) => ({
            tenantId: user.tenantId,
            branchId,
            billId: bill.id,
            orderItemId: line.orderItemId,
            nameSnapshot: line.name,
            quantity: line.quantity,
            unitPriceCents: line.unitPriceCents,
            totalCents: line.unitPriceCents * line.quantity,
          })),
          // O MESMO numero que entrou em `billLinesCents`, e nao
          // `input.extraFeeCents` de novo: ler a entrada crua aqui e o subtotal
          // saneado la em cima e como uma taxa negativa passada por engano
          // vira uma conta cujo subtotal nao bate com a soma das proprias
          // linhas.
          ...(extraFeeCents > 0
            ? [
                {
                  tenantId: user.tenantId,
                  branchId,
                  billId: bill.id,
                  orderItemId: null,
                  nameSnapshot: 'Taxa de entrega',
                  quantity: 1,
                  unitPriceCents: extraFeeCents,
                  totalCents: extraFeeCents,
                },
              ]
            : []),
          // O acrescimo e uma linha da conta como a taxa: entra no subtotal da
          // conta (`billLinesCents`) e o desconto nunca o alcanca.
          ...(surcharge
            ? [
                {
                  tenantId: user.tenantId,
                  branchId,
                  billId: bill.id,
                  orderItemId: null,
                  nameSnapshot: surcharge.name,
                  quantity: 1,
                  unitPriceCents: surcharge.cents,
                  totalCents: surcharge.cents,
                },
              ]
            : []),
        ],
      });

      await this.stock.consumeOrderItemsAtTiming(
        tx,
        user,
        lines.map((line) => line.orderItemId),
        'ON_ORDER_SENT',
      );

      /**
       * BAIXA DE ESTOQUE DE ITEM QUE JA NASCE ENTREGUE.
       *
       *  so consome quando o timing configurado na
       * filial e IGUAL ao evento passado. A venda direta disparava apenas
       * ON_ORDER_SENT — entao, numa filial configurada em ON_ITEM_READY ou
       * ON_ITEM_DELIVERED (que e o padrao mais comum), a venda de balcao e a
       * venda de rua NUNCA baixavam ingrediente. O item nascia entregue e o
       * evento de entrega nunca era disparado por ninguem: a cozinha, que
       * normalmente dispara, nao participa dessa venda.
       *
       * Estes itens atravessam preparo e entrega no MESMO instante, entao os
       * tres eventos ja aconteceram de fato. Disparar os tres e correto e nao
       * duplica: a propria funcao ignora o evento que nao casa com a config,
       * logo exatamente UM deles consome.
       */
      if (immediateItemIds.length > 0) {
        await this.stock.consumeOrderItemsAtTiming(
          tx,
          user,
          immediateItemIds,
          'ON_ITEM_READY',
        );
        await this.stock.consumeOrderItemsAtTiming(
          tx,
          user,
          immediateItemIds,
          'ON_ITEM_DELIVERED',
        );
      }

      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: order.id,
        eventType: 'order.created',
        payload: this.json({
          orderId: order.id,
          tableSessionId: null,
          channel: input.channel,
          status: OrderStatus.DRAFT,
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });
      for (const line of lines) {
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: order.id,
          correlationId: order.id,
          eventType: 'order.item.added',
          payload: this.json({
            orderId: order.id,
            orderItemId: line.orderItemId,
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPriceCents,
            status: OrderItemStatus.DRAFT,
          }),
          metadata: this.json({ source: 'DirectOrderService.create' }),
          createdBy: user.sub,
        });
      }
      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: order.id,
        eventType: 'order.sent',
        payload: this.json({
          orderId: order.id,
          tableSessionId: null,
          channel: input.channel,
          billId: bill.id,
          status: hasProduction
            ? OrderStatus.IN_PREPARATION
            : OrderStatus.DELIVERED,
          itemsCount: lines.length,
          hasProductionItems: hasProduction,
          items: lines.map((line) => {
            // Item numa comanda com relogio: o prazo da projecao de prazos e
            // o prazo da loja congelado na comanda (`OrderSentItem.readyClock`).
            const prepMinutes = prepMinutesOfItem.get(line.orderItemId);
            return {
              orderItemId: line.orderItemId,
              productId: line.productId,
              status: line.kitchenStationId
                ? OrderItemStatus.IN_PREPARATION
                : OrderItemStatus.DELIVERED,
              ...(prepMinutes !== undefined
                ? { prepMinutes, readyClock: true as const }
                : {}),
            };
          }),
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });

      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: order.id,
        eventType: 'bill.opened',
        payload: this.json({
          billId: bill.id,
          tableSessionId: null,
          orderId: order.id,
          channel: input.channel,
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });
      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: order.id,
        eventType: 'bill.payment_requested',
        payload: this.json({
          billId: bill.id,
          tableSessionId: null,
          orderId: order.id,
          channel: input.channel,
          status: BillStatus.PAYMENT_REQUESTED,
          totalCents,
          paidCents: 0,
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });

      const created: DirectOrderCreated = {
        orderId: order.id,
        billId: bill.id,
        code,
        subtotalCents,
        totalCents,
        paymentIntent: paymentIntent?.paymentIntent ?? null,
        lines,
        stationDetours,
      };
      const extension = extend ? await extend(tx, created) : undefined;
      return { created, extension };
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.direct_created',
      entity: 'Order',
      entityId: result.created.orderId,
      after: this.json({ ...result.created, channel: input.channel }),
    });

    // A agenda de clientes so aprende com o pedido LANCADO NO PAINEL: o link
    // publico tem conta de cliente propria e o iFood nao traz o telefone.
    if ((input.origin ?? OrderOrigin.INTERNAL) === OrderOrigin.INTERNAL) {
      await this.customerBook?.remember(user, branchId, {
        orderId: result.created.orderId,
        name: input.customerName,
        phone: input.customerPhone,
        address: input.customerAddress ?? null,
      });
    }

    const order = await this.prisma.order.findUnique({
      where: { id: result.created.orderId },
      include: {
        session: { include: { table: true, bill: true } },
        // Sem o codigo da porta: so o cliente o tem (`delivery-door-code.ts`).
        delivery: DELIVERY_WITHOUT_DOOR_CODE,
        bill: { include: { items: true, payments: true } },
        items: { include: { product: true, modifiers: true } },
        kitchenTickets: { include: { kitchenStation: true } },
      },
    });
    const orderRef = order ? orderRealtimeRef(order) : null;
    this.realtime.emitToBranch(user.tenantId, branchId, 'order.sent', {
      order: orderRef,
    });

    const stationTypes = new Set(
      order?.kitchenTickets.map((ticket) => ticket.kitchenStation.type) ?? [],
    );
    if ([...stationTypes].some((type) => type !== StationType.BAR)) {
      this.realtime.emitToKitchen(
        user.tenantId,
        branchId,
        'kitchen.queue_updated',
        { order: orderRef },
      );
    }
    if (stationTypes.has(StationType.BAR)) {
      this.realtime.emitToBar(user.tenantId, branchId, 'bar.queue_updated', {
        order: orderRef,
      });
    }

    return { order, extension: result.extension };
  }

  /**
   * PRODUTOS, COMPLEMENTOS, PRACA E ESTOQUE de uma lista de itens, com as
   * regras da venda direta, SEM gravar nada.
   *
   * Separado de `create` em 06/11/2026 para a edicao de pedido
   * (`order-amend.service.ts`) validar os itens novos exatamente como a venda
   * nova valida: mesma marca, mesmo complemento obrigatorio, mesma praca.
   */
  async prepareLines(
    user: JwtPayload,
    branchId: string,
    input: Pick<DirectOrderInput, 'items' | 'brandId' | 'alreadyPaid'>,
  ) {
    /**
     * VENDA DE RUA NAO TEM FILA DE PRODUCAO.
     *
     * Quem vende na rua entrega no ato: o produto sai da caixa para a mao do
     * cliente. Mandar essa venda para cozinha ou bar criaria comanda que
     * ninguem vai puxar e deixaria o pedido eternamente EM PREPARO — numero
     * errado no painel e no relatorio.
     *
     * A decisao vem do BANCO, pela visao do proprio ator, e nao de um campo do
     * corpo da requisicao: cliente nenhum pode pedir para pular a producao de
     * um restaurante escolhendo um booleano.
     */
    const actor = await this.prisma.user.findFirst({
      // `tenantId` junto do id nao e redundancia defensiva a toa: e o que
      // mantem esta consulta dentro da regra de escopo do sistema, e o que
      // garante que um id de outro tenant nunca responda aqui nem por acidente
      // de dado. O gate check:tenant-query-scoping cobra exatamente isso.
      where: { id: user.sub, tenantId: user.tenantId },
      select: { operationalView: true },
    });
    const streetSale = actor?.operationalView === 'STREET';

    const productIds = [...new Set(input.items.map((item) => item.productId))];
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: productIds },
        tenantId: user.tenantId,
        branchId,
        isActive: true,
      },
      include: {
        category: true,
        kitchenStation: true,
        modifierGroups: { include: { modifierGroup: true } },
        recipe: {
          include: { items: { include: { ingredient: true } } },
        },
      },
    });

    if (products.length !== productIds.length) {
      throw new BadRequestException(
        'Um ou mais produtos não existem ou não pertencem a esta filial.',
      );
    }

    const productById = new Map(
      products.map((product) => [product.id, product]),
    );

    /**
     * O PRODUTO ENTRA NA MARCA PELA CATEGORIA (ver `brand-menu-membership.ts`).
     *
     * A marca e conferida aqui, fora da transacao e ANTES das opcoes: e a
     * recusa mais barata e a que fala com o operador ("“X” nao esta no
     * cardapio desta marca"). A transacao repete a existencia da marca como
     * guarda da gravacao. Os vinculos vem por consulta de topo, com
     * `tenantId` e `branchId` no texto, e nao por `include` aninhado: o guard
     * de isolamento inspeciona linhas de topo.
     */
    if (input.brandId) {
      const brand = await this.prisma.brand.findFirst({
        where: { tenantId: user.tenantId, branchId, id: input.brandId },
        select: { id: true },
      });
      if (!brand) throw new BadRequestException('Marca nao encontrada');
      const categoryIds = [
        ...new Set(
          products.flatMap((product) =>
            product.categoryId ? [product.categoryId] : [],
          ),
        ),
      ];
      const linked = categoryIds.length
        ? await this.prisma.categoryBrand.findMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              brandId: input.brandId,
              categoryId: { in: categoryIds },
            },
            select: { categoryId: true },
          })
        : [];
      // Na ORDEM DA SACOLA, nao na do banco (`findMany` sem `orderBy` nao
      // garante ordem): a frase nomeia o primeiro produto que o operador pos.
      const inCartOrder = [
        ...new Set(input.items.map((item) => item.productId)),
      ].map((id) => productById.get(id)!);
      const outside = productsOutsideBrandMenu(
        inCartOrder,
        new Set(linked.map((link) => link.categoryId)),
      );
      if (outside.length > 0) {
        throw new BadRequestException(brandMenuRefusal(outside));
      }
    }

    /**
     * As OPÇÕES de cada produto, numa consulta só.
     *
     * Buscadas por `modifierGroupId` e cruzadas em memória em vez de virem por
     * `include` aninhado: o guard de isolamento do Prisma inspeciona linhas de
     * TOPO do resultado, e uma opção trazida como neta de `Product` passaria
     * sem verificação de tenant.
     */
    const groupIds = [
      ...new Set(
        products.flatMap((product) =>
          product.modifierGroups.map((link) => link.modifierGroupId),
        ),
      ),
    ];
    const allOptions = groupIds.length
      ? await this.prisma.modifier.findMany({
          where: {
            modifierGroupId: { in: groupIds },
            tenantId: user.tenantId,
            branchId,
          },
          select: {
            id: true,
            modifierGroupId: true,
            name: true,
            priceCents: true,
            priceMultiplierBps: true,
            isActive: true,
          },
        })
      : [];
    const modifiersByProduct = new Map<string, typeof allOptions>();
    for (const product of products) {
      const ids = new Set(
        product.modifierGroups.map((link) => link.modifierGroupId),
      );
      modifiersByProduct.set(
        product.id,
        allOptions.filter((option) => ids.has(option.modifierGroupId)),
      );
    }
    // Resolução por ÍNDICE de linha, não por produto: o mesmo hambúrguer pode
    // aparecer duas vezes com pontos diferentes, e cada linha carrega o seu
    // preço. Indexar por produto faria a segunda linha herdar a primeira.
    const resolvedByLine = new Map<
      number,
      Extract<ReturnType<typeof resolveModifiers>, { ok: true }>
    >();
    const branchSettings = await this.settings.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    // Sem praca propria o item vai para a padrao da filial. A consulta so
    // acontece quando alguem precisa dela; a Rua nao passa pela cozinha.
    const inactiveOwnStation = (product: (typeof products)[number]) =>
      Boolean(product.kitchenStation && !product.kitchenStation.isActive);
    const defaultStation =
      !streetSale &&
      products.some(
        (product) =>
          needsDefaultStation(product) ||
          (input.alreadyPaid && inactiveOwnStation(product)),
      )
        ? await findDefaultStation(this.prisma, {
            tenantId: user.tenantId,
            branchId,
          })
        : null;

    for (const [lineIndex, requested] of input.items.entries()) {
      const product = productById.get(requested.productId)!;
      const availabilityBlocker = saleAvailabilityBlocker(
        product,
        streetSale,
        defaultStation,
      );
      if (
        availabilityBlocker === 'inactive' ||
        availabilityBlocker === 'unavailable'
      ) {
        throw new BadRequestException(`Produto indisponível: ${product.name}.`);
      }
      if (availabilityBlocker === 'category_inactive') {
        throw new BadRequestException(`Categoria inativa: ${product.name}.`);
      }
      if (availabilityBlocker === 'station_required') {
        throw new BadRequestException(NO_ACTIVE_STATION_MESSAGE);
      }
      if (availabilityBlocker === 'station_inactive' && !input.alreadyPaid) {
        throw new BadRequestException(`Praça inativa para ${product.name}.`);
      }
      /**
       * COMPLEMENTOS. Antes daqui havia uma recusa em bloco — "use o compositor
       * completo do pedido" — para todo produto com grupo obrigatório. Como o
       * cardápio público só cria pedido por este caminho, esses produtos eram
       * ESCONDIDOS do link: um restaurante que vende hambúrguer com ponto da
       * carne não tinha hambúrguer online, e ninguém no admin via por quê.
       *
       * Recusar era mais barato que validar. Agora valida — e o preço sai das
       * linhas do banco, nunca do corpo da requisição.
       */
      const resolution = resolveModifiers({
        productName: product.name,
        builderKind: product.builderKind,
        groups: product.modifierGroups.map(
          ({ modifierGroup }) => modifierGroup,
        ),
        options: modifiersByProduct.get(product.id) ?? [],
        selections: requested.modifiers ?? [],
      });
      if (!resolution.ok) throw new BadRequestException(resolution.error);
      resolvedByLine.set(lineIndex, resolution);
      if (branchSettings.blockSaleWithoutStock && product.recipe) {
        for (const recipeItem of product.recipe.items) {
          const required = recipeItem.quantity.mul(requested.quantity);
          if (recipeItem.ingredient.currentStock.lessThan(required)) {
            throw new BadRequestException(
              `Estoque insuficiente de ${recipeItem.ingredient.name} para ${product.name}.`,
            );
          }
        }
      }
    }

    // Fora do pedido pago, a praca inativa ja foi recusada no laco acima.
    const stationIdOf = (product: (typeof products)[number]) =>
      input.alreadyPaid && inactiveOwnStation(product)
        ? channelStationRoute(product, defaultStation).stationId
        : itemStationId(product, defaultStation);
    const stationDetours: DirectOrderStationDetour[] =
      input.alreadyPaid && !streetSale
        ? products.filter(inactiveOwnStation).flatMap((product) =>
            product.type === ProductType.SERVICE
              ? []
              : [
                  {
                    productId: product.id,
                    productName: product.name,
                    fromStationName: product.kitchenStation?.name ?? '',
                    toStationName: defaultStation?.name ?? null,
                  },
                ],
          )
        : [];
    const detourNoteOf = (productId: string) => {
      const detour = stationDetours.find(
        (entry) => entry.productId === productId,
      );
      if (!detour) return null;
      return detour.toStationName
        ? `Praça ${detour.fromStationName} desligada: veio para ${detour.toStationName}.`
        : `Praça ${detour.fromStationName} está desligada.`;
    };

    return {
      streetSale,
      productById,
      resolvedByLine,
      stationIdOf,
      stationDetours,
      detourNoteOf,
    };
  }

  private validateInput(input: DirectOrderInput) {
    if (
      !Array.isArray(input.items) ||
      input.items.length < 1 ||
      input.items.length > 50
    ) {
      throw new BadRequestException('O pedido deve ter entre 1 e 50 itens.');
    }
    for (const item of input.items) {
      if (
        !item.productId ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 100
      ) {
        throw new BadRequestException('Produto ou quantidade inválida.');
      }
    }
  }

  private channelPrefix(channel: DirectOrderInput['channel']) {
    if (channel === OrderChannel.DELIVERY) return 'D';
    if (channel === OrderChannel.TAKEAWAY) return 'R';
    return 'B';
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa.');
    return user.branchId;
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
