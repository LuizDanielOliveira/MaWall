import {
  OrderOrigin,
  OrderStatus,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';

/** Depois do fim do pedido: o cliente ainda precisa ver o desfecho e o recibo. */
const AFTER_END_MS = 48 * 60 * 60 * 1000;
/** Pedido esquecido em "pronto" nao segura o endereco de uma marca desligada. */
const OPEN_ORDER_CAP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * O endereco de uma marca DESLIGADA ainda precisa responder a alguem?
 *
 * O dono decidiu que pedido aberto continua ate o fim, e quem pediu acompanha
 * por aquele endereco. Enquanto esta resposta for sim, ele fica como loja
 * pausada: mostra, nao vende. Quando vira nao, responde 404 sozinho, sem ninguem
 * precisar voltar.
 *
 * NAO BASTA CONTAR O QUE ESTA ABERTO. A tela do cliente para de consultar no
 * primeiro 404: quem teve o Pix recusado nunca veria o estorno, e o ultimo
 * pedido nunca chegaria a mostrar "Entregue". Por isso o pedido segue contando
 * por 48 horas depois de terminar. So o que veio pelo link conta: pedido do iFood
 * ou do balcao nao tem ninguem acompanhando por este endereco.
 */
export async function brandStillServesOrders(
  prisma: PrismaService,
  scope: { tenantId: string; branchId: string; brandId: string },
  now: Date = new Date(),
) {
  const afterEnd = new Date(now.getTime() - AFTER_END_MS);
  const openCap = new Date(now.getTime() - OPEN_ORDER_CAP_MS);
  const [tickets, orders] = await Promise.all([
    prisma.publicOrderTicket.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        brandId: scope.brandId,
        OR: [
          {
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            updatedAt: { gte: openCap },
          },
          { updatedAt: { gte: afterEnd } },
        ],
      },
    }),
    prisma.order.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        brandId: scope.brandId,
        origin: OrderOrigin.PUBLIC_LINK,
        OR: [
          {
            status: {
              in: [
                OrderStatus.SENT,
                OrderStatus.IN_PREPARATION,
                OrderStatus.PARTIALLY_READY,
                OrderStatus.READY,
              ],
            },
            updatedAt: { gte: openCap },
          },
          { updatedAt: { gte: afterEnd } },
        ],
      },
    }),
  ]);
  return tickets + orders > 0;
}
