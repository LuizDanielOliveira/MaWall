import { Injectable, Optional } from '@nestjs/common';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { KitchenTicketStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { resolveAuthority } from './integration-authority';

/**
 * Pedidos AGENDADOS de canal: abre a cozinha na hora certa, nunca antes.
 *
 * O aceite (humano ou CFM do parceiro) de um pedido com `preparationStartAt`
 * futuro grava o pedido como SENT mas NAO abre comanda — abrir na hora do
 * aceite faria o prato ficar pronto horas antes da janela prometida, e a
 * regra da homologacao e literal: nunca iniciar o preparo antes da hora.
 * Este job e o outro lado do contrato: quando o relogio alcanca
 * `preparationStartAt`, as comandas abrem sozinhas e a cozinha ve o pedido
 * como se tivesse acabado de ser aceito.
 *
 * Mesmo padrao dos jobs satelites do canal (conciliacao financeira,
 * logistica reversa): chamado no fim de `processPending` do scheduler de
 * integracao, @Optional() no construtor de quem chama, isolado por try/catch.
 *
 * CONCORRENCIA: o tick NAO tem single-flight garantido (duas replicas da API
 * ou dois `processPending` sobrepostos rodam juntos), entao a idempotencia
 * nao pode depender de "o segundo ve a comanda do primeiro" — sob READ
 * COMMITTED a comanda nao commitada e invisivel. A serializacao real e um
 * `SELECT ... FOR UPDATE` na LINHA DO PEDIDO dentro da transacao: o segundo
 * tick espera o commit do primeiro e ai sim reconta; e o cancelamento
 * terminal do sync (que faz `updateMany` no mesmo pedido) espera a comanda
 * do tick existir antes de cancela-la — nunca mais "pedido CANCELLED com
 * comanda viva".
 *
 * DE-ELEICAO: todo vinculo eleito termina com `preparationHandledAt` gravado
 * — comanda aberta, politica negando, pedido sem estacao ou pedido que saiu
 * de SENT. Sem isso, um vinculo que nunca produz comanda ocupava uma das 50
 * vagas da eleicao (cross-tenant!) em TODO tick por 24h e atrasava os
 * agendados dos outros tenants.
 */

/**
 * Janela de retrovisor: preparo vencido ha mais que isto nao abre mais
 * sozinho. Protege contra abrir, dias depois de um downtime, uma comanda cujo
 * cliente ja desistiu — caso para gente, nao para relogio.
 */
export const SCHEDULED_OPEN_LOOKBACK_MS = 24 * 60 * 60_000;

type DueScheduledLink = {
  id: string;
  tenantId: string;
  branchId: string;
  connectionId: string;
  orderId: string;
  externalId: string;
  preparationStartAt: Date;
};

@Injectable()
export class ChannelScheduledOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    @Optional()
    private readonly productionGrants?: IfoodProductionGrantsService,
  ) {}

  /**
   * Um tick: abre as comandas dos agendados cujo `preparationStartAt` venceu.
   *
   * A leitura e cross-tenant de proposito (job de plataforma, mesmo caso do
   * enqueueDueConnections) e por isso vai em SQL cru com os joins ja feitos;
   * toda escrita volta a ter tenantId literal.
   */
  async openDuePreparations(now = new Date()) {
    const since = new Date(now.getTime() - SCHEDULED_OPEN_LOOKBACK_MS);
    const due = await this.prisma.$queryRaw<DueScheduledLink[]>(
      Prisma.sql`
        SELECT
          link."id",
          link."tenantId",
          link."branchId",
          link."connectionId",
          link."orderId",
          link."externalId",
          link."preparationStartAt"
        FROM "ChannelOrderLink" AS link
        JOIN "Order" AS pedido
          ON pedido."id" = link."orderId"
         AND pedido."tenantId" = link."tenantId"
         AND pedido."branchId" = link."branchId"
        WHERE link."orderId" IS NOT NULL
          AND link."preparationStartAt" IS NOT NULL
          AND link."preparationStartAt" <= ${now}
          AND link."preparationStartAt" >= ${since}
          -- De-eleicao: vinculo ja TRATADO por um tick (comanda aberta ou
          -- motivo terminal) nunca volta a ocupar vaga do LIMIT — as 50 vagas
          -- sao da plataforma inteira, e um vinculo morto reeleito atrasaria
          -- os agendados de todos os outros tenants.
          AND link."preparationHandledAt" IS NULL
          -- SENT = aceito (por gente ou por CFM do parceiro). DRAFT segue
          -- esperando decisao; cancelado/entregue nao produz.
          AND pedido."status" = 'SENT'::"OrderStatus"
          -- Idempotencia: pedido que JA tem comanda (aberta por tick anterior
          -- ou por qualquer outro caminho) nunca e reeleito.
          AND NOT EXISTS (
            SELECT 1 FROM "KitchenTicket" AS ticket
            WHERE ticket."orderId" = link."orderId"
              AND ticket."tenantId" = link."tenantId"
          )
        ORDER BY link."preparationStartAt" ASC
        LIMIT 50
      `,
    );

    let opened = 0;
    for (const link of due) {
      if (
        process.env.NODE_ENV === 'production' &&
        !(await this.productionGrants?.mayProcessOrder(link))
      )
        continue;
      // A matriz de autoridade decide se ESTA conexao pode abrir comanda —
      // mesma regra do aceite. Sem politica, sem efeito. O vinculo e marcado
      // como tratado: reelege-lo a cada tick por 24h so roubaria as vagas dos
      // agendados que PODEM abrir. (Se a politica mudar depois, a comanda e
      // caso para o operador — o relogio ja passou.)
      const policy = await this.prisma.integrationAuthorityPolicy.findUnique({
        where: {
          connectionId_entityType: {
            connectionId: link.connectionId,
            entityType: 'ORDER',
          },
          tenantId: link.tenantId,
        },
      });
      if (!resolveAuthority(policy).mayCreateKitchenTickets) {
        await this.prisma.channelOrderLink.updateMany({
          where: { id: link.id, tenantId: link.tenantId },
          data: { preparationHandledAt: now },
        });
        continue;
      }

      const openedNow = await this.prisma.$transaction(async (tx) => {
        // LOCK na linha do PEDIDO antes de qualquer leitura de decisao. E ele
        // que serializa (a) dois ticks concorrentes — o segundo espera o
        // commit do primeiro e reconta as comandas JA visiveis — e (b) o
        // cancelamento terminal do sync, cujo `updateMany` no mesmo pedido
        // espera aqui e so cancela comandas depois que as nossas existem.
        const locked = await tx.$queryRaw<
          Array<{ id: string; status: string }>
        >(
          Prisma.sql`
            SELECT "id", "status"
            FROM "Order"
            WHERE "id" = ${link.orderId}
              AND "tenantId" = ${link.tenantId}
              AND "branchId" = ${link.branchId}
            FOR UPDATE
          `,
        );
        const pedido = locked[0];
        if (!pedido) return false;
        // O pedido precisa CONTINUAR aceito: um cancelamento que venceu a
        // corrida nao pode abrir cozinha de venda morta — e o vinculo sai da
        // eleicao junto, porque terminal nao regride.
        if (pedido.status !== 'SENT') {
          await tx.channelOrderLink.updateMany({
            where: { id: link.id, tenantId: link.tenantId },
            data: { preparationHandledAt: now },
          });
          return false;
        }

        // Recontagem DEPOIS do lock: agora a comanda do tick concorrente ja
        // esta commitada e visivel.
        const existingTickets = await tx.kitchenTicket.count({
          where: {
            orderId: link.orderId,
            tenantId: link.tenantId,
            branchId: link.branchId,
          },
        });
        if (existingTickets > 0) {
          await tx.channelOrderLink.updateMany({
            where: { id: link.id, tenantId: link.tenantId },
            data: { preparationHandledAt: now },
          });
          return false;
        }

        const order = await tx.order.findFirst({
          where: {
            id: link.orderId,
            tenantId: link.tenantId,
            branchId: link.branchId,
          },
          select: {
            items: { select: { id: true, kitchenStationId: true } },
          },
        });
        if (!order) return false;

        // Uma comanda POR ESTACAO, como no aceite: juntar bar e cozinha faria
        // o item aparecer na tela errada. Item sem estacao nao gera comanda —
        // e pedido SEM NENHUMA estacao e terminal para o tick (tratado),
        // senao seria reeleito para sempre.
        const byStation = new Map<string, string[]>();
        for (const item of order.items) {
          if (!item.kitchenStationId) continue;
          const list = byStation.get(item.kitchenStationId) ?? [];
          list.push(item.id);
          byStation.set(item.kitchenStationId, list);
        }
        if (byStation.size === 0) {
          await tx.channelOrderLink.updateMany({
            where: { id: link.id, tenantId: link.tenantId },
            data: { preparationHandledAt: now },
          });
          return false;
        }

        for (const [kitchenStationId, orderItemIds] of byStation) {
          const ticket = await tx.kitchenTicket.create({
            data: {
              tenantId: link.tenantId,
              branchId: link.branchId,
              orderId: link.orderId,
              kitchenStationId,
              // Direto em preparo: a hora de comecar E agora — nascer OPEN
              // faria a cozinha tratar como "novo a decidir" um pedido cujo
              // prazo ja esta correndo contra a janela prometida.
              status: KitchenTicketStatus.IN_PREPARATION,
              startedAt: new Date(),
            },
            select: { id: true },
          });
          for (const orderItemId of orderItemIds) {
            await tx.kitchenTicketItem.create({
              data: { kitchenTicketId: ticket.id, orderItemId },
            });
          }
        }
        // Tratado COM comanda: sai da eleicao na mesma transacao das comandas
        // — rollback desfaz os dois juntos.
        await tx.channelOrderLink.updateMany({
          where: { id: link.id, tenantId: link.tenantId },
          data: { preparationHandledAt: now },
        });
        return true;
      });

      if (!openedNow) continue;
      opened += 1;
      // POS-commit, como todo realtime do canal: dentro da transacao a
      // comanda ainda nao existe para ninguem.
      try {
        this.realtime.emitToBranch(
          link.tenantId,
          link.branchId,
          'order.updated',
          { orderId: link.orderId, source: 'channel-scheduled' },
        );
      } catch {
        /* o refetch periodico da cozinha cobre a perda do aviso */
      }
    }
    return { scanned: due.length, opened };
  }
}
