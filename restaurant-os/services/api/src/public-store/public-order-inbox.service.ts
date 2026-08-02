import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderChannel,
  OrderOrigin,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { RealtimeService } from '../realtime/realtime.service';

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
export class PublicOrderInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly directOrders: DirectOrderService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
  ) {}

  async list(user: JwtPayload, status?: PublicOrderTicketStatus) {
    const branchId = this.requireBranch(user);
    return this.prisma.publicOrderTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: status ?? PublicOrderTicketStatus.PENDING_REVIEW,
      },
      orderBy: [{ createdAt: 'asc' }],
      // Fila: o mais antigo primeiro. Quem está esperando há mais tempo é quem
      // corre mais risco de desistir.
      take: 100,
      select: {
        id: true,
        status: true,
        // Sem o canal, entrega e retirada chegam na fila com a mesma cara e o
        // operador só descobre a diferença depois de aceitar.
        channel: true,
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
        createdAt: true,
        expiresAt: true,
      },
    });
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
    const branchId = this.requireBranch(user);
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: { tenantId: user.tenantId, branchId, id: ticketId },
      select: {
        id: true,
        status: true,
        channel: true,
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
      },
    });

    if (!ticket) throw new NotFoundException('Pedido nao encontrado');
    if (ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW) {
      // Dois gerentes clicando ao mesmo tempo: o segundo recebe 409 em vez de
      // criar um pedido duplicado na cozinha.
      throw new ConflictException('Este pedido ja foi revisado');
    }

    const lines = ticket.itemsSnapshot as unknown as SnapshotLine[];
    await this.assertPricesUnchanged(user.tenantId, branchId, lines);

    // Entrega precisa de destino. Um ticket de entrega sem coordenada só existe
    // se foi criado antes de a cotação assinada passar a ser obrigatória —
    // materializar um `DeliveryOrder` com latitude fabricada mandaria o
    // entregador para o meio do Atlântico, então o pedido nasce sem corrida e o
    // operador resolve pela Central.
    const routable =
      ticket.channel === OrderChannel.DELIVERY &&
      ticket.latitude != null &&
      ticket.longitude != null;

    // `create` devolve o agregado completo (`{ order, extension }`), nao um id
    // solto: o mesmo objeto que ja foi emitido para o KDS e para o salao.
    const created = await this.directOrders.create(
      user,
      {
        // O canal vem do TICKET. Fixar TAKEAWAY aqui faria o pedido de entrega
        // nascer como retirada e sumir da Central de Rotas.
        channel: ticket.channel as Exclude<OrderChannel, 'DINE_IN'>,
        // O pedido nasceu no cardapio publico, nao no balcao. Sem marcar a
        // origem, o relatorio conta a venda do link como venda da casa e a
        // comparacao entre canais perde o sentido.
        origin: OrderOrigin.PUBLIC_LINK,
        customerName: ticket.customerName,
        customerPhone: ticket.customerPhone,
        fulfillmentNote:
          ticket.addressLabel ?? ticket.customerNote ?? undefined,
        // A taxa vira uma linha "Taxa de entrega" na conta. Sem ela o `Bill`
        // nasceria com o valor da comida e o caixa fecharia com diferença
        // exatamente do tamanho das entregas do dia.
        extraFeeCents: routable ? ticket.deliveryFeeCents : 0,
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
        })),
      },
      // MESMA transação do `Order`: se a corrida falhar, o pedido inteiro
      // desfaz. O caso ruim do contrário é o pior possível — comida na cozinha
      // e nada na Central de Rotas, que ninguém descobre até o cliente ligar.
      routable
        ? (tx, order) =>
            tx.deliveryOrder.create({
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
                // Distância de ROTA congelada na cotação. A Central recalcula a
                // rota quando despacha; este número é o que foi COBRADO.
                distanceMeters: ticket.distanceMeters,
                status: 'PENDING',
              },
              select: { id: true },
            })
        : undefined,
    );

    // `updateMany` com o status esperado no `where`: se outra transação aceitou
    // no meio do caminho, a contagem volta zero e não sobrescrevemos o
    // resultado dela. É o mesmo padrão da rotação de refresh token.
    const claimed = await this.prisma.publicOrderTicket.updateMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        id: ticket.id,
        status: PublicOrderTicketStatus.PENDING_REVIEW,
      },
      data: {
        status: PublicOrderTicketStatus.ACCEPTED,
        orderId: created.order!.id,
        reviewedBy: user.sub,
        reviewedAt: new Date(),
      },
    });

    if (claimed.count === 0) {
      throw new ConflictException('Este pedido ja foi revisado');
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'public_order.accepted',
      entity: 'PublicOrderTicket',
      entityId: ticket.id,
      metadata: { orderId: created.order!.id, totalCents: ticket.totalCents },
    });

    this.realtime.emitToBranch(
      user.tenantId,
      branchId,
      'public_order.accepted',
      { ticketId: ticket.id, orderId: created.order!.id },
    );

    return { ticketId: ticket.id, orderId: created.order!.id };
  }

  async reject(user: JwtPayload, ticketId: string, reason: string) {
    const branchId = this.requireBranch(user);

    const trimmed = reason?.trim() ?? '';

    // Motivo obrigatório: recusar é uma decisão que o cliente sente, e o
    // restaurante precisa conseguir explicar depois.
    if (trimmed.length < 3) {
      throw new BadRequestException('Informe o motivo da recusa');
    }

    const rejected = await this.prisma.publicOrderTicket.updateMany({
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

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'public_order.rejected',
      entity: 'PublicOrderTicket',
      entityId: ticketId,
      metadata: { reason: trimmed.slice(0, 280) },
    });

    this.realtime.emitToBranch(
      user.tenantId,
      branchId,
      'public_order.rejected',
      { ticketId },
    );

    return { ticketId };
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
