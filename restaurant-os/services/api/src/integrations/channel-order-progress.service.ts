import { Injectable, Logger, Optional } from '@nestjs/common';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { Prisma, ProviderCommandType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  loadConsumerCancellationCommands,
  resolveConsumerCancellation,
  storedLogisticsTimeline,
} from './channel-consumer-cancellation';
import { consumerCancellationHoldsReady } from './provider-command-enqueue';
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

/**
 * NENHUM VINCULO SEGURA A FILA DOS OUTROS (27/09/2026).
 *
 * Ate aqui a eleicao era "os 50 vinculos mais velhos da plataforma", e o laco
 * nao tinha protecao por item. Tres coisas prendiam a fila:
 *
 * - ACUMULO DE UMA CONEXAO. Uma loja com 300 pedidos elegiveis (backlog depois
 *   de o scheduler ficar parado, uma importacao) ocupava as 50 vagas de cada
 *   rodada, e o pedido novo de OUTRA loja esperava todas as rodadas dela. Foi
 *   o que a suite de integracao mediu em 27/09: as 300 entregas do caso C10 da
 *   logistica reversa na frente do pedido do piloto do iFood.
 * - VINCULO RECUSADO. `enqueue` recusado (em producao, `mayProcessOrder` nega)
 *   nao escreve linha no diario, entao o vinculo continuava elegivel — no topo
 *   da fila, rodada apos rodada, pelas 24 h da janela.
 * - VINCULO COM ERRO. Um upsert que lanca (por exemplo a trigger
 *   `ProviderCommandJournal_bind_revision` com a revisao da conexao trocada)
 *   abortava a varredura INTEIRA: os vinculos depois dele nao eram nem
 *   tentados, e o `processPending` engolia o erro em silencio.
 *
 * O conserto, sem coluna nova:
 *
 * - ELEICAO JUSTA: `ROW_NUMBER()` por conexao e a ordem e por esse posto — o
 *   mais velho de CADA conexao primeiro, depois o segundo de cada uma. Uma loja
 *   com acumulo leva uma vaga por volta do rodizio, nao as 50.
 * - ERRO POR ITEM: um vinculo que lanca vira log estruturado e recuo; os
 *   outros da rodada seguem.
 * - RECUO: recusado ou com erro sai da eleicao por um intervalo que dobra a
 *   cada falha (`SWEEP_RETRY_BASE_MS` ate `SWEEP_RETRY_MAX_MS`) e volta
 *   sozinho — a permissao pode chegar e a revisao pode ser corrigida. A
 *   memoria e do processo: um reinicio tenta cada um de novo uma vez, e duas
 *   replicas recuam cada uma por conta propria, o que e barato e nao muda
 *   nenhum resultado (a chave de idempotencia continua sendo a garantia de
 *   "um comando por vinculo e transicao").
 */
export const SWEEP_RETRY_BASE_MS = 60_000;
export const SWEEP_RETRY_MAX_MS = 30 * 60_000;
/** Teto da memoria de recuo: acima disso sai quem recuou ha mais tempo. */
export const SWEEP_BACKOFF_CAPACITY = 5_000;

type DueLink = {
  linkId: string;
  tenantId: string;
  branchId: string;
  connectionId: string;
  merchantRef: string;
  externalId: string;
  orderId: string;
};

/**
 * `held`: o vinculo foi segurado antes de escrever (o pedido de cancelamento
 * do cliente ainda aberto, so na varredura do pronto). Nao enfileira e nao
 * recua.
 */
type EnqueueOutcome = 'enqueued' | 'already' | 'refused' | 'held';

type Backoff = { retryAtMs: number; failures: number };

export type ProgressSweep = {
  scanned: number;
  enqueued: number;
  /** Recusados ou com erro nesta rodada: sairam da eleicao pelo recuo. */
  deferred: number;
};

@Injectable()
export class ChannelOrderProgressService {
  private readonly logger = new Logger(ChannelOrderProgressService.name);
  /** Recuo por (transicao, vinculo). Ver "NENHUM VINCULO SEGURA A FILA". */
  private readonly backoff = new Map<string, Backoff>();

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
  async startPreparationForProducingOrders(
    now = new Date(),
  ): Promise<ProgressSweep> {
    const type = ProviderCommandType.START_PREPARATION;
    const since = new Date(now.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
    const due = await this.electFairly(Prisma.sql`
      SELECT
        link."id" AS "linkId",
        link."createdAt" AS "electedAt",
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
        ${this.notBackedOff(type, now)}
    `);
    return this.enqueueAll(due, type, undefined, 'producao-iniciada', now);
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
   *
   * NADA AVISA O PARCEIRO COM CANCELAMENTO ABERTO (pronto pelo tempo,
   * 15/11/2026). Tres clausulas so restringem a eleicao, e os portoes de antes
   * ficam como estao:
   *
   * - o parceiro ja publicou o pronto (RTP, READY_TO_PICKUP, ou o READY da
   *   99Food): um segundo aviso e comando sem sentido;
   * - REQUEST_CANCELLATION nosso em PENDING ou IN_FLIGHT;
   * - o pedido de cancelamento do CLIENTE ainda aberto. Este mora na linha do
   *   tempo (Json) e na decisao da loja, e a regra e a funcao da lista
   *   (`resolveConsumerCancellation` via `consumerCancellationHoldsReady`):
   *   por isso e conferido por vinculo eleito, antes de escrever
   *   (`consumerCancellationHolds`), e nao reescrito em SQL.
   *
   * E A JANELA CONTA DO PREPARO. O agendado criado ha mais de 24 h (o cliente
   * pediu ontem para hoje) ficava fora da eleicao pelo `createdAt` do vinculo
   * e nunca era avisado: a retirada agendada ficava "em preparo" no parceiro.
   * A idade agora e a do inicio do preparo, quando ha um.
   */
  async notifyReadyForPickupOrders(now = new Date()): Promise<ProgressSweep> {
    const type = ProviderCommandType.READY_TO_PICKUP;
    const since = new Date(now.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
    const due = await this.electFairly(Prisma.sql`
      SELECT
        link."id" AS "linkId",
        link."createdAt" AS "electedAt",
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
        AND COALESCE(link."preparationStartAt", link."createdAt") >= ${since}
        -- O parceiro ja sabe que esta pronto: nada a avisar.
        AND link."externalStatus" NOT IN ('RTP', 'READY_TO_PICKUP', 'READY')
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
        -- Nosso pedido de cancelamento ainda sem desfecho: nada avisa.
        AND NOT EXISTS (
          SELECT 1 FROM "ProviderCommandJournal" AS cancelamento
          WHERE cancelamento."connectionId" = link."connectionId"
            AND cancelamento."merchantRef" = link."merchantRef"
            AND cancelamento."externalId" = link."externalId"
            AND cancelamento."type" = 'REQUEST_CANCELLATION'::"ProviderCommandType"
            AND cancelamento."status" IN ('PENDING'::"ProviderCommandStatus", 'IN_FLIGHT'::"ProviderCommandStatus")
        )
        ${this.notBackedOff(type, now)}
    `);
    return this.enqueueAll(due, type, undefined, 'producao-concluida', now, {
      hold: (link) => this.consumerCancellationHolds(link, now),
    });
  }

  /**
   * O pedido de cancelamento do CLIENTE ainda aberto segura o aviso deste
   * vinculo? A MESMA regra do confirmar do pronto e do "Avisar" manual
   * (`consumerCancellationHoldsReady` sobre `resolveConsumerCancellation`).
   *
   * Barato no caso comum: uma leitura do vinculo pela chave, com o filtro do
   * Json (`array_contains`) feito no banco. So o vinculo que TEM um pedido do
   * cliente na linha do tempo le as decisoes da loja no diario.
   *
   * Segurado nao recua: a rodada seguinte confere de novo, porque a negativa
   * do parceiro pode chegar a qualquer momento e o cliente esperando no
   * balcao nao pode esperar o recuo.
   */
  private async consumerCancellationHolds(
    link: DueLink,
    now: Date,
  ): Promise<boolean> {
    const scope = { tenantId: link.tenantId, branchId: link.branchId };
    const asked = await this.prisma.channelOrderLink.findFirst({
      where: {
        id: link.linkId,
        tenantId: link.tenantId,
        branchId: link.branchId,
        logisticsEvents: {
          array_contains: [{ fullCode: 'CONSUMER_CANCELLATION_REQUESTED' }],
        },
      },
      select: {
        connectionId: true,
        externalId: true,
        externalStatus: true,
        logisticsEvents: true,
      },
    });
    if (!asked) return false;
    return consumerCancellationHoldsReady(
      resolveConsumerCancellation({
        timeline: storedLogisticsTimeline(asked.logisticsEvents),
        commands: await loadConsumerCancellationCommands(
          this.prisma,
          scope,
          asked,
        ),
        externalStatus: asked.externalStatus,
        now,
      }),
    );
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
  async dispatchDepartedOrders(now = new Date()): Promise<ProgressSweep> {
    const type = ProviderCommandType.DISPATCH_ORDER;
    const since = new Date(now.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
    const due = await this.electFairly(Prisma.sql`
      SELECT
        link."id" AS "linkId",
        entrega."dispatchedAt" AS "electedAt",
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
        ${this.notBackedOff(type, now)}
    `);
    return this.enqueueAll(
      due,
      type,
      // O contrato do parceiro para despacho de frota propria. Redundante com
      // o filtro acima de proposito: quem ler o diario precisa ver de QUEM era
      // a entrega sem ter de reconstruir o vinculo.
      { deliveredBy: 'MERCHANT' },
      'saiu-para-entrega',
      now,
    );
  }

  /**
   * A ELEICAO JUSTA, comum as tres varreduras.
   *
   * `candidates` e a consulta de cada varredura SEM ordem nem teto, com duas
   * colunas a mais: `linkId` (desempate estavel e chave do recuo) e
   * `electedAt` (a idade que ordena dentro da conexao — `createdAt` do
   * vinculo, ou `dispatchedAt` no despacho). O posto por conexao vem primeiro
   * na ordem: todas as conexoes com trabalho levam o seu mais velho antes de
   * qualquer uma levar o segundo. Com uma conexao so, e exatamente a ordem de
   * antes.
   */
  private electFairly(candidates: Prisma.Sql): Promise<DueLink[]> {
    return this.prisma.$queryRaw<DueLink[]>(Prisma.sql`
      SELECT
        eleito."linkId",
        eleito."tenantId",
        eleito."branchId",
        eleito."connectionId",
        eleito."merchantRef",
        eleito."externalId",
        eleito."orderId"
      FROM (
        SELECT
          candidato.*,
          ROW_NUMBER() OVER (
            PARTITION BY candidato."connectionId"
            ORDER BY candidato."electedAt" ASC, candidato."linkId" ASC
          ) AS "connectionRank"
        FROM (${candidates}) AS candidato
      ) AS eleito
      ORDER BY
        eleito."connectionRank" ASC,
        eleito."electedAt" ASC,
        eleito."linkId" ASC
      LIMIT 50
    `);
  }

  /**
   * O filtro do recuo: os vinculos desta transicao que recusaram ou falharam
   * e ainda estao dentro do intervalo nao entram na eleicao. Aproveita a
   * passada para esquecer quem recuou ha mais que a janela de 24 h — esse
   * vinculo ja nem e elegivel.
   */
  private notBackedOff(type: ProviderCommandType, now: Date): Prisma.Sql {
    const nowMs = now.getTime();
    const waiting: string[] = [];
    for (const [key, entry] of this.backoff) {
      if (nowMs - entry.retryAtMs > CHANNEL_PROGRESS_LOOKBACK_MS) {
        this.backoff.delete(key);
        continue;
      }
      const separator = key.indexOf(':');
      if (key.slice(0, separator) === type && entry.retryAtMs > nowMs) {
        waiting.push(key.slice(separator + 1));
      }
    }
    return Prisma.sql`AND NOT (link."id" = ANY(${waiting}::text[]))`;
  }

  /**
   * O laco da rodada, com o erro contido POR ITEM: um vinculo que lanca nao
   * leva os outros junto. Recusado ou com erro, recua; enfileirado, esquece o
   * recuo que tivesse.
   *
   * `hold` (so a do pronto usa): o vinculo que ela segura nao escreve nada
   * nesta rodada, nao conta como enfileirado nem como recuo, e volta a ser
   * conferido na seguinte. A conferencia que lanca e erro do vinculo, como o
   * upsert que lanca.
   */
  private async enqueueAll(
    due: DueLink[],
    type: ProviderCommandType,
    payload: Record<string, unknown> | undefined,
    requestedBy: string,
    now: Date,
    options: { hold?: (link: DueLink) => Promise<boolean> } = {},
  ): Promise<ProgressSweep> {
    let enqueued = 0;
    let deferred = 0;
    for (const link of due) {
      const key = `${type}:${link.linkId}`;
      let outcome: EnqueueOutcome;
      try {
        outcome =
          options.hold && (await options.hold(link))
            ? 'held'
            : await this.enqueue(link, type, payload, requestedBy);
      } catch (error) {
        const entry = this.backOff(key, now);
        deferred += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'channel_progress_enqueue_failed',
            type,
            tenantId: link.tenantId,
            connectionId: link.connectionId,
            linkId: link.linkId,
            error: error instanceof Error ? error.name : 'unknown',
            code: (error as { code?: unknown } | null)?.code ?? null,
            failures: entry.failures,
            retryAt: new Date(entry.retryAtMs).toISOString(),
          }),
        );
        continue;
      }
      if (outcome === 'enqueued') {
        enqueued += 1;
        this.backoff.delete(key);
      } else if (outcome === 'refused') {
        this.backOff(key, now);
        deferred += 1;
      }
    }
    return { scanned: due.length, enqueued, deferred };
  }

  /** Dobra o intervalo a cada falha seguida, ate o teto; memoria limitada. */
  private backOff(key: string, now: Date): Backoff {
    const failures = (this.backoff.get(key)?.failures ?? 0) + 1;
    const delay = Math.min(
      SWEEP_RETRY_BASE_MS * 2 ** Math.min(failures - 1, 20),
      SWEEP_RETRY_MAX_MS,
    );
    const entry = { retryAtMs: now.getTime() + delay, failures };
    // Reinsere no fim: a ordem do Map e a ordem de quem recuou por ultimo.
    this.backoff.delete(key);
    this.backoff.set(key, entry);
    // Acima do teto, sai quem recuou ha mais tempo (o comeco do Map).
    let excess = this.backoff.size - SWEEP_BACKOFF_CAPACITY;
    for (const oldest of this.backoff.keys()) {
      if (excess <= 0) break;
      this.backoff.delete(oldest);
      excess -= 1;
    }
    return entry;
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
  ): Promise<EnqueueOutcome> {
    if (
      process.env.NODE_ENV === 'production' &&
      !(await this.productionGrants?.mayProcessOrder(link))
    )
      return 'refused';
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
    if (existing) return 'already';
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
    return 'enqueued';
  }
}
