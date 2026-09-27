import { Injectable, Optional } from '@nestjs/common';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { Prisma, ProviderCommandType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Os dois passos do ciclo do pedido de canal que NINGUEM disparava.
 *
 * `START_PREPARATION` e `DISPATCH_ORDER` existiam no adapter e em
 * `supportedCommands` desde o inicio, e nao havia UM chamador em todo o `src`.
 * O `/dispatch` do modulo Order e um dos passos que a homologacao testa
 * (confirmar, cancelar, despachar, concluir) — sem ele a loja reprovaria.
 *
 * POR QUE VARREDURA, E NAO GANCHO NO KDS. Ao ler o codigo, o "passe do KDS"
 * (OPEN -> IN_PREPARATION em `KitchenService.startTicket`) NAO EXISTE para
 * pedido de canal: os TRES caminhos que abrem comanda de canal criam o ticket
 * ja `IN_PREPARATION` com `startedAt` — o aceite
 * (`ChannelOrderReviewService.openKitchenTickets`), a materializacao
 * (`writeChannelOrder`) e o tick dos agendados
 * (`ChannelScheduledOrdersService`), cada um com o mesmo comentario: o prazo do
 * marketplace ja esta correndo, nascer OPEN faria a cozinha tratar como "novo a
 * decidir". Logo o marco real da producao NAO e uma transicao de status: e a
 * EXISTENCIA da comanda. Um gancho em `startTicket` cobriria zero pedidos
 * reais; a varredura cobre os tres caminhos de uma vez, inclusive o agendado
 * que abre horas depois do aceite.
 *
 * E o pedido SEM etapa de preparo (nenhum item com estacao: venda pura, taxa)
 * nunca teria comanda nenhuma — para ele o marco e o ACEITE, e a varredura o
 * trata explicitamente em vez de deixa-lo sem `startPreparation` para sempre.
 *
 * POR QUE VARREDURA, E NAO ENFILEIRAR JUNTO COM O ACEITE. `START_PREPARATION`
 * so faz sentido depois de o parceiro ter CONFIRMADO o pedido. Enfileirado na
 * mesma transacao do `ACCEPT_ORDER`, os dois nascem com o MESMO `createdAt`
 * (o `@default(now())` do Postgres e o relogio da TRANSACAO, nao da linha) e a
 * ordenacao do drain por `createdAt` fica indefinida entre eles: metade das
 * vezes o `startPreparation` sairia antes do `confirm` e voltaria 4xx —
 * PERMANENT, ou seja, REJECTED sem retentativa. A varredura so elege o vinculo
 * quando o `ACCEPT_ORDER` ja consta SUCCEEDED (ou nem existe, no caso do pedido
 * confirmado PELO parceiro), o que torna a ordem um fato e nao uma torcida.
 */

/**
 * Retrovisor das duas varreduras.
 *
 * Deliberadamente LARGO (24h — a mesma idade maxima que o reporte de logistica
 * passou a usar em 26/09/2026, quando trocou a janela de 15 minutos por um
 * checkpoint duravel): a eleicao aqui e por AUSENCIA da linha no diario, entao repetir a
 * janela e barato e uma janela curta perderia para sempre o pedido que
 * despachou enquanto o scheduler estava parado — e "saiu para entrega" perdido
 * e o cliente vendo "preparando" ate a conclusao.
 */
export const CHANNEL_PROGRESS_LOOKBACK_MS = 24 * 60 * 60_000;

/**
 * Teto por varredura: o resto espera o proximo ciclo (30s).
 *
 * Literal no SQL (e nao `${bind}`) pelo mesmo motivo dos outros jobs de
 * plataforma: `LIMIT` parametrizado depende de o driver inferir o tipo do bind,
 * e um teto nao e dado de usuario para justificar o risco.
 */
export const SWEEP_LIMIT = 50;

type DueLink = {
  tenantId: string;
  branchId: string;
  connectionId: string;
  merchantRef: string;
  externalId: string;
  orderId: string;
};

@Injectable()
export class ChannelOrderProgressService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly productionGrants?: IfoodProductionGrantsService,
  ) {}

  /**
   * Enfileira `START_PREPARATION` dos pedidos cuja producao ja comecou aqui.
   *
   * A leitura e cross-tenant de proposito (job de plataforma, mesmo caso do
   * `enqueueDueConnections` e do reporte de logistica) e por isso vai em SQL
   * cru com os joins ja feitos; a escrita no diario volta a ter tenantId
   * literal.
   */
  async startPreparationForProducingOrders(now = new Date()) {
    const since = new Date(now.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
    const due = await this.prisma.$queryRaw<DueLink[]>(Prisma.sql`
      SELECT
        link."tenantId",
        link."branchId",
        link."connectionId",
        link."merchantRef",
        link."externalId",
        link."orderId"
      FROM "ChannelOrderLink" AS link
      JOIN "Order" AS pedido
        ON pedido."id" = link."orderId"
       AND pedido."tenantId" = link."tenantId"
       AND pedido."branchId" = link."branchId"
      WHERE link."orderId" IS NOT NULL
        AND link."createdAt" >= ${since}
        -- DRAFT ainda espera decisao; cancelado nao produz. Qualquer outro
        -- estado significa que o pedido foi aceito e vive.
        AND pedido."status" NOT IN ('DRAFT'::"OrderStatus", 'CANCELLED'::"OrderStatus")
        -- AGENDADO nunca anuncia preparo antes da hora combinada. O criterio
        -- de homologacao e literal ("nunca antecipar o preparo"), e o ramo
        -- "sem etapa de preparo" abaixo elegia o pedido no aceite — um
        -- agendado sem praca de producao mandava startPreparation horas antes
        -- de preparationStartDateTime. IMMEDIATE traz preparationStartAt ==
        -- createdAt (sempre passado) e nao e afetado.
        AND (
          link."preparationStartAt" IS NULL
          OR link."preparationStartAt" <= ${now}
        )
        AND (
          -- A producao comecou de fato: existe comanda (nasce IN_PREPARATION
          -- nos tres caminhos de canal).
          EXISTS (
            SELECT 1 FROM "KitchenTicket" AS ticket
            WHERE ticket."orderId" = link."orderId"
              AND ticket."tenantId" = link."tenantId"
          )
          -- ...ou o pedido nao TEM etapa de preparo, e ai o marco e o aceite.
          OR NOT EXISTS (
            SELECT 1 FROM "OrderItem" AS item
            WHERE item."orderId" = link."orderId"
              AND item."tenantId" = link."tenantId"
              AND item."kitchenStationId" IS NOT NULL
          )
          -- ...ou a matriz de autoridade nega comanda e o tick de agendados
          -- ja carimbou a hora do preparo: sem este ramo, esse pedido nunca
          -- recebia START_PREPARATION.
          OR link."preparationHandledAt" IS NOT NULL
        )
        -- Ja enfileirado (em qualquer estado): o diario e a memoria.
        AND NOT EXISTS (
          SELECT 1 FROM "ProviderCommandJournal" AS cmd
          WHERE cmd."connectionId" = link."connectionId"
            AND cmd."merchantRef" = link."merchantRef"
            AND cmd."externalId" = link."externalId"
            AND cmd."type" = 'START_PREPARATION'::"ProviderCommandType"
        )
        -- O parceiro precisa ter CONFIRMADO antes. Ausencia de linha de
        -- ACCEPT_ORDER e o caso do pedido confirmado PELO parceiro (CFM), que
        -- de proposito nao enfileira aceite nenhum; qualquer linha em estado
        -- diferente de SUCCEEDED (pendente, em voo, recusada) impede — mandar
        -- startPreparation sobre pedido nao confirmado volta 4xx definitivo.
        AND NOT EXISTS (
          SELECT 1 FROM "ProviderCommandJournal" AS aceite
          WHERE aceite."connectionId" = link."connectionId"
            AND aceite."merchantRef" = link."merchantRef"
            AND aceite."externalId" = link."externalId"
            AND aceite."type" = 'ACCEPT_ORDER'::"ProviderCommandType"
            AND aceite."status" <> 'SUCCEEDED'::"ProviderCommandStatus"
        )
      ORDER BY link."createdAt" ASC
      LIMIT 50
    `);

    let enqueued = 0;
    for (const link of due) {
      if (
        await this.enqueue(
          link,
          ProviderCommandType.START_PREPARATION,
          undefined,
          'producao-iniciada',
        )
      ) {
        enqueued += 1;
      }
    }
    return { scanned: due.length, enqueued };
  }

  /**
   * Enfileira `READY_TO_PICKUP` dos pedidos de RETIRADA/SALAO do parceiro cuja
   * producao terminou.
   *
   * Em TAKEOUT e DINE_IN o aviso de pronto e OBRIGATORIO no iFood: e ele que
   * chama o cliente ao balcao/serve na mesa. Ate 22/08/2026 o unico gatilho
   * era o botao "Avisar o iFood" no passe do KDS — e no ensaio do sandbox o
   * operador marcou pronto, entregou e nunca viu o botao; o pedido ficou
   * "em preparo" no parceiro para sempre. O marco aqui e o mesmo que o KDS
   * usa: todos os itens prontos (pedido READY ou alem). A rota manual
   * continua existindo e compartilha a chave: os dois nunca mandam dois.
   *
   * DELIVERY fica de fora de proposito: ali o readyToPickup e so um aviso de
   * coleta opcional, e a Central de Rotas e quem fala com o parceiro.
   */
  async notifyReadyForPickupOrders(now = new Date()) {
    const since = new Date(now.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
    const due = await this.prisma.$queryRaw<DueLink[]>(Prisma.sql`
      SELECT
        link."tenantId",
        link."branchId",
        link."connectionId",
        link."merchantRef",
        link."externalId",
        link."orderId"
      FROM "ChannelOrderLink" AS link
      JOIN "Order" AS pedido
        ON pedido."id" = link."orderId"
       AND pedido."tenantId" = link."tenantId"
       AND pedido."branchId" = link."branchId"
      WHERE link."orderId" IS NOT NULL
        AND link."createdAt" >= ${since}
        AND pedido."channel" IN ('TAKEAWAY'::"OrderChannel", 'DINE_IN'::"OrderChannel")
        -- Pronto ou ja entregue no balcao: o que importa e que a producao
        -- terminou. PARTIALLY_READY nao conta — metade do pedido nao chama
        -- o cliente.
        AND pedido."status" IN ('READY'::"OrderStatus", 'DELIVERED'::"OrderStatus")
        -- Agendado so depois da hora de preparo combinada (o tick carimba).
        AND (
          link."preparationStartAt" IS NULL
          OR link."preparationStartAt" <= ${now}
        )
        AND NOT EXISTS (
          SELECT 1 FROM "ProviderCommandJournal" AS cmd
          WHERE cmd."connectionId" = link."connectionId"
            AND cmd."merchantRef" = link."merchantRef"
            AND cmd."externalId" = link."externalId"
            AND cmd."type" = 'READY_TO_PICKUP'::"ProviderCommandType"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "ProviderCommandJournal" AS aceite
          WHERE aceite."connectionId" = link."connectionId"
            AND aceite."merchantRef" = link."merchantRef"
            AND aceite."externalId" = link."externalId"
            AND aceite."type" = 'ACCEPT_ORDER'::"ProviderCommandType"
            AND aceite."status" <> 'SUCCEEDED'::"ProviderCommandStatus"
        )
      ORDER BY link."createdAt" ASC
      LIMIT 50
    `);

    let enqueued = 0;
    for (const link of due) {
      if (
        await this.enqueue(
          link,
          ProviderCommandType.READY_TO_PICKUP,
          undefined,
          'producao-concluida',
        )
      ) {
        enqueued += 1;
      }
    }
    return { scanned: due.length, enqueued };
  }

  /**
   * Enfileira `DISPATCH_ORDER` dos pedidos que SAIRAM para entrega com frota
   * propria.
   *
   * DIFERENCA PARA O `REPORT_DISPATCHED` DA LOGISTICA REVERSA — os dois
   * coexistem e nenhum substitui o outro:
   *
   * - `DISPATCH_ORDER` e o modulo ORDER (`POST /order/v1.0/orders/{id}/
   *   dispatch`). Move a MAQUINA DE ESTADOS do pedido no parceiro e e um dos
   *   passos que a homologacao testa. Gatilho: o pedido saiu para entrega —
   *   pela Central de Rotas (esta varredura) ou pela mao do operador (a rota
   *   `POST /channel-orders/:id/dispatch`, para quem nao usa a Central).
   *   Acontece UMA vez por pedido.
   * - `REPORT_DISPATCHED` e o modulo LOGISTICS (`POST /logistics/v1.0/orders/
   *   {id}/goingToDestination`). NAO muda o estado do pedido: alimenta o
   *   rastreio do cliente com o movimento do NOSSO entregador, e so faz sentido
   *   no meio da cadeia `assignDriver -> goingToDestination ->
   *   arrivedAtDestination`. Gatilho: a transicao de `DeliveryOrder`, varrida
   *   por `ChannelLogisticsReporterService` a partir de um checkpoint duravel
   *   (cursor por `updatedAt`) com idade maxima de 24 h.
   *
   * Chaves de idempotencia distintas porque o TIPO entra na chave — um nunca
   * dedupica o outro, e e por isso que os dois podem sair do mesmo momento real
   * sem se atrapalhar.
   *
   * `deliveredBy = 'IFOOD'` fica de FORA: quem despacha e o parceiro, e
   * anunciar despacho de uma entrega que nao e nossa mentiria para o cliente.
   * `NULL` conta como entrega propria — a mesma regra ja usada no aceite e no
   * reporte reverso, porque o payload nem sempre traz o campo.
   */
  async dispatchDepartedOrders(now = new Date()) {
    const since = new Date(now.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
    const due = await this.prisma.$queryRaw<DueLink[]>(Prisma.sql`
      SELECT
        link."tenantId",
        link."branchId",
        link."connectionId",
        link."merchantRef",
        link."externalId",
        link."orderId"
      FROM "DeliveryOrder" AS entrega
      JOIN "ChannelOrderLink" AS link
        ON link."orderId" = entrega."orderId"
       AND link."tenantId" = entrega."tenantId"
      JOIN "Order" AS pedido
        ON pedido."id" = entrega."orderId"
       AND pedido."tenantId" = entrega."tenantId"
       AND pedido."branchId" = entrega."branchId"
      WHERE entrega."orderId" IS NOT NULL
        AND entrega."dispatchedAt" IS NOT NULL
        AND entrega."dispatchedAt" >= ${since}
        AND (link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)
        -- TAKEOUT e DINE_IN usam readyToPickup, nunca dispatch: o cliente
        -- busca no balcao/come no salao e nao ha nada saindo para entrega.
        AND pedido."channel" = 'DELIVERY'::"OrderChannel"
        AND pedido."status" <> 'CANCELLED'::"OrderStatus"
        AND NOT EXISTS (
          SELECT 1 FROM "ProviderCommandJournal" AS cmd
          WHERE cmd."connectionId" = link."connectionId"
            AND cmd."merchantRef" = link."merchantRef"
            AND cmd."externalId" = link."externalId"
            AND cmd."type" = 'DISPATCH_ORDER'::"ProviderCommandType"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "ProviderCommandJournal" AS aceite
          WHERE aceite."connectionId" = link."connectionId"
            AND aceite."merchantRef" = link."merchantRef"
            AND aceite."externalId" = link."externalId"
            AND aceite."type" = 'ACCEPT_ORDER'::"ProviderCommandType"
            AND aceite."status" <> 'SUCCEEDED'::"ProviderCommandStatus"
        )
      ORDER BY entrega."dispatchedAt" ASC
      LIMIT 50
    `);

    let enqueued = 0;
    for (const link of due) {
      if (
        await this.enqueue(
          link,
          ProviderCommandType.DISPATCH_ORDER,
          // O contrato do parceiro para despacho de frota propria. Redundante
          // com o filtro acima de proposito: quem ler o diario precisa ver de
          // QUEM era a entrega sem ter de reconstruir o vinculo.
          { deliveredBy: 'MERCHANT' },
          'saiu-para-entrega',
        )
      ) {
        enqueued += 1;
      }
    }
    return { scanned: due.length, enqueued };
  }

  /**
   * Escreve a intencao no diario, uma vez por (vinculo, transicao).
   *
   * A chave deriva de (conexao, merchant, pedido externo, tipo) — ou seja,
   * (vinculo, transicao). Duas varreduras concorrentes calculam a MESMA chave e
   * a segunda cai no `update: {}` do upsert: corrida vira conflito silencioso,
   * nunca comando duplicado.
   */
  private async enqueue(
    link: DueLink,
    type: ProviderCommandType,
    payload: Record<string, unknown> | undefined,
    requestedBy: string,
  ): Promise<boolean> {
    if (
      process.env.NODE_ENV === 'production' &&
      !(await this.productionGrants?.mayProcessOrder(link))
    )
      return false;
    const idempotencyKey = deriveCommandIdempotencyKey({
      connectionId: link.connectionId,
      merchantRef: link.merchantRef,
      externalId: link.externalId,
      type,
    });
    const existing = await this.prisma.providerCommandJournal.findUnique({
      where: {
        connectionId_idempotencyKey: {
          connectionId: link.connectionId,
          idempotencyKey,
        },
        tenantId: link.tenantId,
      },
      select: { id: true },
    });
    if (existing) return false;
    const source =
      process.env.NODE_ENV === 'production'
        ? await this.prisma.integrationExternalRecord.findFirst({
            where: {
              tenantId: link.tenantId,
              branchId: link.branchId,
              connectionId: link.connectionId,
              entityType: 'ORDER',
              externalId: link.externalId,
              committedAt: { not: null },
            },
            orderBy: { ingestedAt: 'desc' },
            select: { executionRevision: true },
          })
        : null;

    await this.prisma.providerCommandJournal.upsert({
      where: {
        connectionId_idempotencyKey: {
          connectionId: link.connectionId,
          idempotencyKey,
        },
      },
      create: {
        tenantId: link.tenantId,
        branchId: link.branchId,
        connectionId: link.connectionId,
        merchantRef: link.merchantRef,
        externalId: link.externalId,
        type,
        idempotencyKey,
        payload: payload as Prisma.InputJsonValue,
        requestedBy,
        executionRevision: source?.executionRevision,
      },
      update: {},
    });
    return true;
  }
}
