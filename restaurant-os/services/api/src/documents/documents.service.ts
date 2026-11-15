import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  CashMovementType,
  IntegrationEntityType,
  IntegrationRecordOperation,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  readPaymentReversals,
  summarizePaymentReceipts,
} from '../payments/payment-reversal-report';
import {
  extractChannelDelivery,
  extractChannelPaymentContext,
  extractChannelSchedule,
  type ChannelOrderPayload,
} from '../integrations/channel-order-materializer';
import { dinheiroEmEspecie } from '../reports/caixa-esperado';
import { ReportsService } from '../reports/reports.service';
import { ReportQueryDto } from '../reports/dto/report-query.dto';
import { readChannelFulfillmentNote } from './channel-fulfillment-note-reader';
import { PrintLogDto } from './dto/print-log.dto';
import { ticketItemLayout } from './ticket-item-layout';
import { sortModifiersByMenu } from '../orders/modifier-menu-order';
import { MENU_ORDER_PRODUCT_INCLUDE } from '../orders/order-item-modifiers-menu-order';
import { buildOrderReceipt } from './order-receipt';
import { loadCourierSlip } from './courier-slip';
import { SINGLE_COPIES, type PrintCopies } from '../printing/escpos-documents';
import { alignCourierWithCharge, loadTicketCharge } from './ticket-charge';
import { changeWords } from '../printing/escpos-documents';
import type {
  DocumentBranchInfo,
  DocumentEnvelope,
  DocumentLayout,
  DocumentType,
  TicketChannelInfo,
  TicketDocumentData,
} from './documents.types';
import { adjustmentReasonText, asciiUpper } from '../orders/order-adjustments';
import { isChannelOrderOrigin } from '../orders/channel-origin';

/** Texto util ou nada — string vazia nao e dado. */
function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly reportsService: ReportsService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  private async branchInfo(user: JwtPayload): Promise<DocumentBranchInfo> {
    const branchId = this.getBranchId(user);
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId: user.tenantId },
      select: { name: true, timezone: true, currency: true, locale: true },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada');
    return branch;
  }

  private code(prefix: string, id: string) {
    return `${prefix}-${id.slice(0, 6).toUpperCase()}`;
  }

  private async userName(scope: JwtPayload, id?: string | null) {
    if (!id) return null;
    const user = await this.prisma.user.findUnique({
      where: { id, tenantId: scope.tenantId },
      select: { name: true },
    });
    return user?.name ?? null;
  }

  private envelope<T>(
    type: DocumentType,
    title: string,
    layout: DocumentLayout,
    branch: DocumentBranchInfo,
    data: T,
    footer: string[] = [],
  ): DocumentEnvelope<T> {
    return {
      type,
      title,
      issuedAt: new Date().toISOString(),
      layout,
      branch,
      data,
      footer,
    };
  }

  orderReceipt(
    user: JwtPayload,
    orderId: string,
    reader: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return buildOrderReceipt(reader, user, orderId);
  }

  // ---- Comanda cozinha / bar --------------------------------------------

  async ticket(
    user: JwtPayload,
    ticketId: string,
    expect: 'KITCHEN' | 'BAR',
    reader: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const branchId = this.getBranchId(user);
    const ticket = await reader.kitchenTicket.findFirst({
      where: { id: ticketId, tenantId: user.tenantId, branchId },
      include: {
        kitchenStation: true,
        order: {
          include: {
            brand: { select: { name: true } },
            session: {
              include: { table: true, bill: { select: { id: true } } },
            },
            bill: { select: { id: true } },
            // Vinculo de canal: e dele que saem localizador, codigo de
            // coleta, pagamento congelado e agendamento do bloco ENTREGA.
            channelLink: true,
          },
        },
        items: {
          include: {
            orderItem: {
              include: {
                // Os passos do produto na ordem do cardapio: e nessa ordem que
                // as opcoes saem impressas (`modifier-menu-order.ts`). Os
                // mesmos campos do recibo e da cozinha (data e id do vinculo
                // inclusive): no empate de passos, todo papel sai igual.
                product: { include: MENU_ORDER_PRODUCT_INCLUDE },
                // O papel do grupo diz quais opcoes sao os SABORES da pizza
                // do montador (`ticket-item-layout.ts`).
                modifiers: {
                  include: {
                    modifier: {
                      select: {
                        modifierGroupId: true,
                        sortOrder: true,
                        modifierGroup: {
                          select: { builderRole: true, pricingMode: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!ticket) {
      throw new NotFoundException('Comanda não encontrada');
    }

    // O AVISO de alteracao (RETIRAR / CANCELADA) nasce cancelado de proposito:
    // existe para o papel e lista justamente os itens que sairam.
    const notice =
      ticket.changeKind === 'REMOVAL' || ticket.changeKind === 'CANCELLATION';
    if (
      !notice &&
      (ticket.cancelledAt || ticket.status === KitchenTicketStatus.CANCELLED)
    ) {
      throw new BadRequestException('Esta comanda foi cancelada');
    }
    if (
      !notice &&
      (ticket.order.cancelledAt ||
        ticket.order.status === OrderStatus.CANCELLED)
    ) {
      throw new BadRequestException('Este pedido foi cancelado');
    }
    if (ticket.order.status === OrderStatus.DRAFT) {
      throw new BadRequestException('Este pedido ainda não foi enviado');
    }

    const isBar = ticket.kitchenStation.type === 'BAR';

    if (expect === 'KITCHEN' && isBar) {
      throw new BadRequestException('Esta comanda pertence ao bar');
    }
    if (expect === 'BAR' && !isBar) {
      throw new BadRequestException('Esta comanda pertence à cozinha');
    }

    // A mesa nao imprime preco: o valor dela e a conta da mesa, outro papel.
    const priced = ticket.order.channel !== OrderChannel.DINE_IN;
    const items = ticket.items
      .filter(
        (entry) =>
          notice ||
          (!entry.orderItem.cancelledAt &&
            entry.orderItem.status !== OrderItemStatus.CANCELLED),
      )
      .map((entry) => {
        const orderItem = entry.orderItem;
        const layout = ticketItemLayout(
          orderItem.product,
          sortModifiersByMenu(
            orderItem.modifiers,
            orderItem.product.modifierGroups,
          ).map((modifier) => ({
            groupNameSnapshot: modifier.groupNameSnapshot,
            nameSnapshot: modifier.nameSnapshot,
            quantity: modifier.quantity,
            ...(priced ? { priceCents: modifier.priceCents } : {}),
            builderRole: modifier.modifier?.modifierGroup.builderRole ?? null,
            pricingMode: modifier.modifier?.modifierGroup.pricingMode ?? null,
          })),
        );
        return {
          quantity: orderItem.quantity,
          name: layout.name,
          notes: orderItem.notes ?? null,
          modifiers: layout.modifiers,
          ...(layout.flavors ? { flavors: layout.flavors } : {}),
          ...(priced && typeof orderItem.unitPriceCents === 'number'
            ? { totalCents: orderItem.unitPriceCents * orderItem.quantity }
            : {}),
        };
      });

    if (items.length === 0) {
      throw new BadRequestException('Esta comanda não possui itens ativos');
    }
    const billId = ticket.order.session?.bill?.id ?? ticket.order.bill?.id;
    const promise = await this.ticketPromise(
      reader,
      user.tenantId,
      ticket.order,
    );
    const data: TicketDocumentData = {
      ticketCode: this.code(isBar ? 'B' : 'K', ticket.id),
      station: ticket.kitchenStation.name,
      table:
        ticket.order.session?.table.code ??
        ticket.order.code ??
        'Pedido avulso',
      orderCode:
        ticket.order.code ?? `#${ticket.order.id.slice(0, 6).toUpperCase()}`,
      attendant: await this.userName(user, ticket.order.createdBy),
      origin: ticket.order.origin,
      channelType: ticket.order.channel,
      billCode: billId ? this.code('B', billId) : null,
      customerName: textOrNull(ticket.order.customerName),
      // O iFood traz o telefone intermediado no bloco ENTREGA.
      ...(!isChannelOrderOrigin(ticket.order.origin) &&
      textOrNull(ticket.order.customerPhone)
        ? { customerPhone: textOrNull(ticket.order.customerPhone) }
        : {}),
      orderNotes: isChannelOrderOrigin(ticket.order.origin)
        ? null
        : textOrNull(ticket.order.fulfillmentNote),
      sentAt: (ticket.order.sentAt ?? ticket.createdAt).toISOString(),
      // `promisedAt` so existe no agendado; no pedido para agora vale o prazo.
      scheduledFor: promise.promisedAt?.toISOString() ?? null,
      promisedBy: promise.promisedAt
        ? null
        : (promise.promisedDeadlineAt?.toISOString() ?? null),
      itemCount: items.reduce((total, item) => total + item.quantity, 0),
      items,
    };
    if (ticket.changeKind) {
      const change: NonNullable<TicketDocumentData['change']> = {
        kind: ticket.changeKind as NonNullable<
          TicketDocumentData['change']
        >['kind'],
        replaces:
          ticket.changeKind === 'REPLACEMENT'
            ? await this.replacedTicketCode(reader, user, ticket, isBar)
            : null,
      };
      // O papel do navegador le o MESMO titulo e a mesma frase da termica.
      data.change = { ...change, ...changeWords(change) };
    }

    // Bloco ENTREGA so para pedido de canal: a comanda da casa nao ganha a
    // chave (nem `channel: undefined`); sua origem vem dos campos operacionais.
    if (isChannelOrderOrigin(ticket.order.origin)) {
      data.channel = await this.ticketChannelInfo(user, ticket.order);
    }
    // ALTERACAO DO PEDIDO: o total mudou, e a primeira comanda (com o bloco
    // de valores e a via do entregador) ficou com o numero velho. O PRIMEIRO
    // papel de cada alteracao leva os dois de novo, atualizados; os outros
    // papeis do mesmo lote saem sem valor. Pedido cancelado nao cobra nada.
    const changeLead = ticket.changeKind
      ? await this.isChangeBatchLead(reader, user, ticket)
      : false;
    const carriesMoney =
      !ticket.changeKind ||
      (changeLead && ticket.order.status !== OrderStatus.CANCELLED);
    // Valores e pagamento: balcao, retirada e entrega (`ticket-charge.ts`).
    const charge =
      priced && carriesMoney
        ? await loadTicketCharge(reader, {
            tenantId: user.tenantId,
            ticketId: ticket.id,
            ticketItemCount: data.itemCount,
            order: ticket.order,
            channelPayment: data.channel?.payment ?? null,
            channelBenefits: data.channel?.benefits ?? null,
            forceFull: Boolean(ticket.changeKind),
          })
        : null;
    if (charge) data.charge = charge;
    const courier = carriesMoney
      ? await loadCourierSlip(reader, {
          tenantId: user.tenantId,
          ticketId: ticket.id,
          itemCount:
            ticket.changeKind && charge?.kind === 'FULL'
              ? charge.orderItemCount
              : data.itemCount,
          order: ticket.order,
          forceFirst: Boolean(ticket.changeKind),
        })
      : null;
    // A via do entregador diz o mesmo que a comanda sobre o que cobrar.
    if (courier) data.courier = alignCourierWithCharge(courier, charge);

    const info = await this.branchInfo(user);
    // A cozinha e uma so: o que diz de qual loja e o pedido e o topo do papel.
    const branch = ticket.order.brand
      ? { ...info, name: ticket.order.brand.name }
      : info;

    return this.envelope(
      isBar ? 'BAR_TICKET' : 'KITCHEN_TICKET',
      isBar ? 'Comanda Bar' : 'Comanda Cozinha',
      'thermal-80mm',
      branch,
      data,
    );
  }

  /**
   * O papel do LOTE de uma alteracao que leva valores e via do entregador: as
   * comandas de uma mesma edicao nascem com o mesmo `createdAt`
   * (`order-amend.service.ts`), e a escolhida e a de fazer (ACRESCIMO ou
   * PEDIDO ALTERADO) antes do aviso, para o total sair junto da comida.
   */
  private async isChangeBatchLead(
    reader: Prisma.TransactionClient | PrismaService,
    user: JwtPayload,
    ticket: { id: string; orderId: string; branchId: string; createdAt: Date },
  ): Promise<boolean> {
    try {
      const batch = await reader.kitchenTicket.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: ticket.branchId,
          orderId: ticket.orderId,
          createdAt: ticket.createdAt,
          changeKind: { not: null },
        },
        orderBy: [{ id: 'asc' }],
        select: { id: true, changeKind: true },
      });
      const lead =
        batch.find(
          (row) =>
            row.changeKind === 'ADDITION' || row.changeKind === 'REPLACEMENT',
        ) ?? batch[0];
      return lead ? lead.id === ticket.id : true;
    } catch {
      return false;
    }
  }

  /**
   * A comanda que a PEDIDO ALTERADO substitui: a ultima da mesma praca do mesmo
   * pedido que caiu antes dela (os avisos nao contam: nao sao comanda de fazer).
   */
  private async replacedTicketCode(
    reader: Prisma.TransactionClient | PrismaService,
    user: JwtPayload,
    ticket: {
      id: string;
      orderId: string;
      kitchenStationId: string;
      createdAt: Date;
      branchId: string;
    },
    isBar: boolean,
  ): Promise<string | null> {
    const previous = await reader.kitchenTicket.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId: ticket.branchId,
        orderId: ticket.orderId,
        kitchenStationId: ticket.kitchenStationId,
        id: { not: ticket.id },
        status: KitchenTicketStatus.CANCELLED,
        createdAt: { lte: ticket.createdAt },
        OR: [
          { changeKind: null },
          { changeKind: { in: ['ADDITION', 'REPLACEMENT'] } },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    return previous ? this.code(isBar ? 'B' : 'K', previous.id) : null;
  }

  /**
   * QUANDO da comanda. O pedido do cardapio digital grava a promessa no
   * proprio `Order`; a entrega lancada no painel grava so na `DeliveryOrder`
   * que nasce junto (`delivery.service`, `promisedDeadlineAt`). Sem esta
   * leitura a comanda da entrega do painel saia sem "Prazo do cliente",
   * diferente da mesma entrega feita pelo link (06/11/2026).
   *
   * Nunca lanca: comanda sem prazo e melhor que cozinha sem comanda.
   */
  private async ticketPromise(
    reader: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    order: {
      id: string;
      channel: OrderChannel;
      promisedAt: Date | null;
      promisedDeadlineAt: Date | null;
    },
  ): Promise<{ promisedAt: Date | null; promisedDeadlineAt: Date | null }> {
    const own = {
      promisedAt: order.promisedAt ?? null,
      promisedDeadlineAt: order.promisedDeadlineAt ?? null,
    };
    if (
      order.channel !== OrderChannel.DELIVERY ||
      own.promisedAt ||
      own.promisedDeadlineAt
    ) {
      return own;
    }
    try {
      const delivery = await reader.deliveryOrder.findFirst({
        where: { tenantId, orderId: order.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { promisedAt: true, promisedDeadlineAt: true },
      });
      return {
        promisedAt: delivery?.promisedAt ?? null,
        promisedDeadlineAt: delivery?.promisedDeadlineAt ?? null,
      };
    } catch {
      return own;
    }
  }

  /**
   * Bloco ENTREGA da comanda de um pedido de canal.
   *
   * Tres fontes, nesta ordem de confianca:
   * 1. o VINCULO (`ChannelOrderLink`): localizador, codigo de coleta,
   *    pagamento/cupom/CPF congelados na materializacao e agendamento;
   * 2. o ESPELHO do payload (`IntegrationExternalRecord` mais recente): e o
   *    unico lugar com endereco completo (complemento + referencia), as
   *    observacoes da entrega e o fim da janela do agendado — nada disso tem
   *    coluna propria;
   * 3. a nota do pedido (`fulfillmentNote`), quando o espelho sumiu: ela e
   *    derivada do mesmo payload e ainda carrega endereco e observacoes.
   *
   * Nunca lanca: comanda sem bloco completo e melhor que cozinha sem comanda.
   */
  private async ticketChannelInfo(
    user: JwtPayload,
    order: {
      id: string;
      origin: OrderOrigin;
      code: string | null;
      originRef: string | null;
      customerName: string | null;
      customerPhone: string | null;
      fulfillmentNote: string | null;
      channelLink: {
        connectionId: string;
        externalId: string;
        pickupCode: string | null;
        customerPhoneLocalizer: string | null;
        deliveredBy: string | null;
        orderTiming: string | null;
        scheduledTo: Date | null;
        preparationStartAt: Date | null;
        customerDocument: string | null;
        paymentContext: unknown;
        benefits: unknown;
      } | null;
    },
  ): Promise<TicketChannelInfo> {
    const link = order.channelLink;
    const mirror = link
      ? await this.prisma.integrationExternalRecord.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId: this.getBranchId(user),
            connectionId: link.connectionId,
            entityType: IntegrationEntityType.ORDER,
            externalId: link.externalId,
            operation: IntegrationRecordOperation.UPSERT,
            committedAt: { not: null },
          },
          orderBy: { committedAt: 'desc' },
          select: { payload: true },
        })
      : null;
    const payload =
      mirror?.payload && typeof mirror.payload === 'object'
        ? (mirror.payload as ChannelOrderPayload)
        : null;

    // O MESMO extrator da materializacao e da rota: um segundo parser
    // divergiria, e o endereco sairia de um jeito na tela e de outro no papel.
    const delivery = payload ? extractChannelDelivery(payload) : null;
    const note = readChannelFulfillmentNote(order.fulfillmentNote);
    const schedule = payload ? extractChannelSchedule(payload) : null;

    // Pagamento congelado no vinculo vence o espelho: e o que a conciliacao
    // usa. O espelho cobre o vinculo anterior a feature (colunas nulas).
    const linkPayment = link
      ? extractChannelPaymentContext({
          paymentMethodsDetail: (
            link.paymentContext as { methods?: unknown[] } | null
          )?.methods as ChannelOrderPayload['paymentMethodsDetail'],
          benefits: link.benefits as ChannelOrderPayload['benefits'],
          customerDocument: link.customerDocument,
        })
      : null;
    const payloadPayment = payload
      ? extractChannelPaymentContext(payload)
      : null;
    const payment =
      linkPayment?.paymentContext ?? payloadPayment?.paymentContext ?? null;
    const benefits = linkPayment?.benefits ?? payloadPayment?.benefits ?? [];

    const addressLine = delivery?.addressLine ?? note.addressLine;
    const orderTiming = link?.orderTiming ?? schedule?.orderTiming ?? null;
    const scheduledTo = isoOrNull(link?.scheduledTo ?? schedule?.scheduledTo);
    const preparationStartAt = isoOrNull(
      link?.preparationStartAt ?? schedule?.preparationStartAt,
    );
    const scheduledToEnd = isoOrNull(schedule?.scheduledToEnd);

    return {
      provider: order.origin,
      // `code` e o displayId do parceiro (o numero que o cliente ve no app);
      // `originRef` e o UUID longo — serve de ultimo recurso, nunca de rotulo.
      displayId: textOrNull(order.code) ?? textOrNull(order.originRef),
      // So a 99Food leva o numero longo; a chave nem existe na comanda do iFood,
      // que continua identica a de antes.
      ...(order.origin === OrderOrigin.NINETYNINE_FOOD
        ? { partnerOrderId: textOrNull(order.originRef) }
        : {}),
      customerName:
        textOrNull(order.customerName) ?? textOrNull(payload?.customerName),
      customerPhone:
        textOrNull(order.customerPhone) ?? textOrNull(payload?.customerPhone),
      localizer:
        textOrNull(link?.customerPhoneLocalizer) ??
        textOrNull(payload?.customerPhoneLocalizer),
      pickupCode:
        textOrNull(link?.pickupCode) ?? textOrNull(payload?.pickupCode),
      deliveredBy:
        textOrNull(link?.deliveredBy) ??
        delivery?.deliveredBy ??
        (note.partnerLogistics ? 'IFOOD' : null),
      address: addressLine
        ? {
            line: addressLine,
            complement: delivery?.complement ?? null,
            neighborhood: delivery?.neighborhood ?? null,
            reference: delivery?.reference ?? null,
          }
        : null,
      payment: payment?.methods ?? [],
      benefits,
      customerDocument:
        textOrNull(link?.customerDocument) ??
        payloadPayment?.customerDocument ??
        null,
      schedule:
        orderTiming || scheduledTo || preparationStartAt
          ? { orderTiming, scheduledTo, scheduledToEnd, preparationStartAt }
          : null,
      deliveryObservations: delivery?.observations ?? note.deliveryObservations,
      // Observacao do PEDIDO: espelho primeiro (`orderObservations` do
      // payload canonico), nota do pedido (`Obs. do pedido:`) como reserva.
      orderObservations:
        textOrNull(payload?.orderObservations) ?? note.orderObservations,
    };
  }

  // ---- Pré-conta / conta final ------------------------------------------

  /** O papel de um pedido de marca sai com o nome dela. */
  private withBrand(
    branch: DocumentBranchInfo,
    brand: { name: string } | null | undefined,
  ) {
    return brand ? { ...branch, name: brand.name } : branch;
  }

  private async loadBill(user: JwtPayload, billId: string) {
    const branchId = this.getBranchId(user);
    const bill = await this.prisma.bill.findFirst({
      where: { id: billId, tenantId: user.tenantId, branchId },
      include: {
        items: { orderBy: { createdAt: 'asc' } },
        session: { include: { table: true } },
        order: { include: { brand: { select: { name: true } } } },
        payments: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    return bill;
  }

  private billItems(
    items: {
      quantity: number;
      nameSnapshot: string;
      unitPriceCents: number;
      totalCents: number;
    }[],
  ) {
    return items.map((item) => ({
      quantity: item.quantity,
      name: item.nameSnapshot,
      unitPriceCents: item.unitPriceCents,
      totalCents: item.totalCents,
    }));
  }

  async preBill(user: JwtPayload, billId: string) {
    const bill = await this.loadBill(user, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Esta conta foi cancelada');
    }

    const data = {
      table: bill.session?.table.code ?? bill.order?.code ?? bill.channel,
      openedAt: (bill.session?.openedAt ?? bill.createdAt).toISOString(),
      items: this.billItems(bill.items),
      subtotalCents: bill.subtotalCents,
      serviceFeeCents: bill.serviceFeeCents,
      discountCents: bill.discountCents,
      totalCents: bill.totalCents,
      ...billAdjustmentTexts(bill),
    };

    const branch = this.withBrand(
      await this.branchInfo(user),
      bill.order?.brand,
    );

    return this.envelope(
      'CUSTOMER_PRE_BILL',
      'Pré-conta',
      'thermal-80mm',
      branch,
      data,
      ['Não é documento fiscal.'],
    );
  }

  async finalBill(user: JwtPayload, billId: string) {
    const bill = await this.loadBill(user, billId);

    if (bill.status !== BillStatus.PAID && bill.status !== BillStatus.CLOSED) {
      throw new BadRequestException('Esta conta ainda não está fechada');
    }

    const data = {
      billCode: this.code('B', bill.id),
      table: bill.session?.table.code ?? bill.order?.code ?? bill.channel,
      openedAt: (bill.session?.openedAt ?? bill.createdAt).toISOString(),
      closedAt: bill.closedAt?.toISOString() ?? null,
      items: this.billItems(bill.items),
      subtotalCents: bill.subtotalCents,
      serviceFeeCents: bill.serviceFeeCents,
      discountCents: bill.discountCents,
      totalCents: bill.totalCents,
      paidCents: bill.paidCents,
      ...billAdjustmentTexts(bill),
      status: bill.status,
      payments: bill.payments.map((payment) => ({
        method: payment.method,
        amountCents: payment.amountCents,
      })),
    };

    const branch = this.withBrand(
      await this.branchInfo(user),
      bill.order?.brand,
    );

    return this.envelope(
      'CUSTOMER_FINAL_BILL',
      'Conta final',
      'thermal-80mm',
      branch,
      data,
      ['Não é documento fiscal.'],
    );
  }

  // ---- Recibo interno de pagamento --------------------------------------

  async paymentReceipt(user: JwtPayload, paymentId: string) {
    const branchId = this.getBranchId(user);
    const record = await this.prisma.externalPaymentRecord.findFirst({
      where: { id: paymentId, tenantId: user.tenantId, branchId },
      include: {
        bill: {
          include: {
            session: { include: { table: true } },
            order: { include: { brand: { select: { name: true } } } },
          },
        },
        cashRegister: true,
      },
    });

    if (!record) {
      throw new NotFoundException('Pagamento não encontrado');
    }

    const data = {
      table:
        record.bill.session?.table.code ??
        record.bill.order?.code ??
        record.bill.channel,
      billCode: this.code('B', record.billId),
      method: record.method,
      amountCents: record.amountCents,
      tenderedCents: record.tenderedCents ?? record.amountCents,
      changeCents: record.changeCents,
      createdAt: record.createdAt.toISOString(),
      registeredBy: await this.userName(user, record.createdBy),
      note: record.note ?? null,
      cashRegister: record.cashRegister?.name ?? null,
    };

    const branch = this.withBrand(
      await this.branchInfo(user),
      record.bill?.order?.brand,
    );

    return this.envelope(
      'PAYMENT_RECEIPT',
      'Recibo interno de pagamento',
      'thermal-80mm',
      branch,
      data,
      [
        'Este recibo apenas registra pagamento externo no sistema.',
        'Não substitui comprovante fiscal ou bancário.',
      ],
    );
  }

  // ---- Resumo de caixa ---------------------------------------------------

  async cashSummary(user: JwtPayload, cashRegisterId: string) {
    const branchId = this.getBranchId(user);
    const register = await this.prisma.cashRegister.findFirst({
      where: { id: cashRegisterId, tenantId: user.tenantId, branchId },
      include: {
        movements: true,
        // `reversals` junto: a folha que o operador confere contra a gaveta
        // precisa do dinheiro LÍQUIDO. Ver `cashReceived`, logo abaixo.
        paymentRecords: { include: { reversals: true } },
      },
    });

    if (!register) {
      throw new NotFoundException('Caixa não encontrado');
    }

    const partial = register.status !== 'CLOSED';

    const sumMovement = (type: CashMovementType) =>
      register.movements
        .filter((movement) => movement.type === type)
        .reduce((total, movement) => total + movement.amountCents, 0);

    /*
     * O DINHEIRO DA GAVETA É LÍQUIDO DE ESTORNO — e esta folha era o último
     * lugar que ainda somava o bruto (29/08/2026).
     *
     * Devolver em espécie TIRA nota da gaveta, e essa saída não vira
     * `CashMovement` nenhum: `BillsService.reversePayment` grava um
     * `PaymentReversal` e mais nada (`bills/bills.service.ts:2107-2120`). Quem
     * escreve `expectedCashCents` já descontava (`cash-registers.service.ts:340-351`)
     * e a tela mostrava o líquido; só o PAPEL continuava mostrando o bruto.
     *
     * É o mesmo defeito que o comentário de `ajustes` logo abaixo descreve, com
     * o mesmo custo e uma agravante: a folha é o número que o operador confere
     * contra as notas na mão. Ela dizia que faltava na gaveta exatamente o valor
     * que ele mesmo devolveu ao cliente — e a conferência acusava um furo que
     * não existia, no fim do turno, com fila esperando.
     *
     * `dinheiroEmEspecie` é a MESMA função que os dois laudos usam, importada e
     * não recopiada: uma quarta cópia desta soma é como as três primeiras
     * divergiram. Ver o cabeçalho de `reports/caixa-esperado.ts`.
     */
    const cashReceived = dinheiroEmEspecie(
      register.paymentRecords,
      partial ? null : register.closedAt,
    );

    const receiptTotals = summarizePaymentReceipts(register.paymentRecords);
    const reversedCents = receiptTotals.reversedPaymentsCents;
    const periodReversals = await readPaymentReversals(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      {
        gte: register.openedAt ?? register.createdAt,
        lte: register.closedAt ?? new Date(),
      },
      register.id,
    );

    const opening = register.openingAmountCents;
    const entradas = sumMovement(CashMovementType.IN);
    const saidas = sumMovement(CashMovementType.OUT);
    const sangrias = sumMovement(CashMovementType.WITHDRAWAL);
    // ADJUSTMENT ja soma com o proprio sinal no dominio (positivo aumenta o
    // esperado, negativo reduz). Fora desta conta, o resumo PARCIAL impresso
    // divergia da tela em todo caixa que tivesse um ajuste — e a folha de papel
    // e justamente o numero que o operador confere contra a gaveta.
    const ajustes = sumMovement(CashMovementType.ADJUSTMENT);

    const expected =
      register.expectedCashCents ??
      opening + cashReceived + entradas - saidas - sangrias + ajustes;
    const counted = partial ? null : register.closingAmountCents;
    const difference =
      register.differenceCents ??
      (counted === null ? null : counted - expected);

    /*
     * O QUADRO POR FORMA DE PAGAMENTO, também líquido — e com a devolução dita
     * em voz alta em vez de escondida na subtração.
     *
     * `reversedCents` por linha existe porque o total sozinho seria a segunda
     * pior forma de errar: o dono veria um valor menor sem nenhuma explicação na
     * folha e procuraria o furo. É a mesma escolha do relatório de pagamentos
     * (`reports.service.ts`, `reversedCents`).
     *
     * O `filter` passou a olhar as DUAS parcelas: uma forma de pagamento
     * inteiramente estornada zera o líquido, e some da folha se o filtro só
     * olhar o líquido — apagando do papel o fato de que ali entrou e saiu
     * dinheiro. Sumir é pior do que mostrar zero.
     */
    const paymentTotals = Object.values(PaymentMethod)
      .map((method) => ({ method, ...receiptTotals.payments[method] }))
      .filter((row) => row.count > 0 || row.reversedCents > 0);

    const data = {
      registerCode: this.code('C', register.id),
      name: register.name,
      partial,
      openedBy: await this.userName(user, register.openedBy),
      closedBy: await this.userName(user, register.closedBy),
      openedAt: register.openedAt?.toISOString() ?? null,
      closedAt: register.closedAt?.toISOString() ?? null,
      drawer: {
        opening,
        /** Recebido em espécie JÁ LÍQUIDO do que foi devolvido em espécie. */
        cashReceived,
        entradas,
        saidas,
        sangrias,
        ajustes,
        expected,
        counted,
        difference,
      },
      payments: paymentTotals,
      totals: {
        receivedPaymentsCents: receiptTotals.receivedPaymentsCents,
        reversedPaymentsCents: receiptTotals.reversedPaymentsCents,
        reversedPaymentsCount: receiptTotals.reversedPaymentsCount,
        netPaymentsCents: receiptTotals.netPaymentsCents,
      },
      refunds: periodReversals.detail,
      /** Quanto voltou para o cliente neste caixa, somando todas as formas. */
      reversedCents,
      note: register.note ?? null,
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'CASH_REGISTER_SUMMARY',
      partial ? 'Resumo parcial de caixa' : 'Resumo de caixa',
      'a4',
      branch,
      data,
    );
  }

  // ---- Relatório diário --------------------------------------------------

  async dailyReport(user: JwtPayload, query: ReportQueryDto) {
    const [overview, payments, products] = await Promise.all([
      this.reportsService.overview(user, query),
      this.reportsService.payments(user, query),
      this.reportsService.products(user, query),
    ]);

    const data = {
      overview,
      payments,
      topProducts: products.products.slice(0, 10),
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'DAILY_REPORT',
      'Relatório diário',
      'a4',
      branch,
      data,
    );
  }

  // ---- Pedido de compra --------------------------------------------------

  async purchaseOrder(user: JwtPayload, purchaseOrderId: string) {
    const branchId = this.getBranchId(user);
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, tenantId: user.tenantId, branchId },
      include: {
        supplier: true,
        items: { include: { ingredient: true } },
      },
    });

    if (!order) {
      throw new NotFoundException('Pedido de compra não encontrado');
    }

    const data = {
      code: `#PO-${order.id.slice(0, 6).toUpperCase()}`,
      supplier: order.supplier?.name ?? 'Sem fornecedor',
      status: order.status,
      createdAt: order.createdAt.toISOString(),
      expectedAt: order.expectedAt?.toISOString() ?? null,
      receivedAt: order.receivedAt?.toISOString() ?? null,
      items: order.items.map((item) => ({
        name: item.ingredient.name,
        unit: item.ingredient.unit,
        quantity: Number(item.quantity),
        unitCostCents: item.unitCostCents,
        totalCents: item.totalCents,
      })),
      totalCents: order.totalCents,
      notes: order.notes ?? null,
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'PURCHASE_ORDER',
      'Pedido de compra',
      'a4',
      branch,
      data,
    );
  }

  /**
   * Vias da impressao automatica da filial (Configuracoes > Impressao), para
   * a comanda que a fila do navegador manda a termica sozinha. Sem linha de
   * configuracao, uma de cada.
   */
  async autoPrintCopies(user: JwtPayload): Promise<PrintCopies> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: user.tenantId, branchId: this.getBranchId(user) },
      select: { autoPrintTicketCopies: true, autoPrintCourierCopies: true },
    });
    if (!settings) return SINGLE_COPIES;
    return {
      ticket: settings.autoPrintTicketCopies,
      courier: settings.autoPrintCourierCopies,
    };
  }

  // ---- Auditoria de impressão -------------------------------------------

  async logPrint(user: JwtPayload, dto: PrintLogDto) {
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId: user.branchId ?? null,
      userId: user.sub,
      action: dto.action,
      entity: 'Document',
      entityId: dto.referenceId,
      metadata: {
        documentType: dto.documentType,
        referenceType: dto.referenceType,
        referenceId: dto.referenceId,
        layout: dto.layout ?? null,
      },
    });

    return { ok: true };
  }
}

/**
 * OS AJUSTES DA CONTA NO PAPEL (10/11/2026): o motivo do desconto, o servico
 * trocado e quem aprovou, ja em ASCII maiusculo.
 */
export function billAdjustmentTexts(bill: {
  discountReason?: string | null;
  discountNote?: string | null;
  discountApprovedByName?: string | null;
  serviceFeeOverridePercent?: number | null;
  serviceReason?: string | null;
  serviceNote?: string | null;
  serviceApprovedByName?: string | null;
}) {
  const serviceReason = adjustmentReasonText(
    bill.serviceReason,
    bill.serviceNote,
  );
  const override = bill.serviceFeeOverridePercent;
  return {
    discountReasonText: adjustmentReasonText(
      bill.discountReason,
      bill.discountNote,
    ),
    serviceText:
      override === null || override === undefined
        ? null
        : override === 0
          ? `SEM SERVICO${serviceReason ? ` (${serviceReason})` : ''}`
          : `SERVICO ${override}%${serviceReason ? ` (${serviceReason})` : ''}`,
    approvedBy: [
      ...new Set(
        [bill.discountApprovedByName, bill.serviceApprovedByName]
          .filter((name): name is string => Boolean(name?.trim()))
          .map(asciiUpper),
      ),
    ],
  };
}
