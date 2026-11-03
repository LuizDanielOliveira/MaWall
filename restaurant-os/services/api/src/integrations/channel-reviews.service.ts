import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  IntegrationConnectionStatus,
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AdapterRegistryService } from './adapter-registry.service';
import {
  IFOOD_REVIEW_ANSWER_MAX_LENGTH,
  IFOOD_REVIEW_ANSWER_MIN_LENGTH,
  IFOOD_REVIEW_MAX_WINDOW_DAYS as REVIEW_MAX_WINDOW_DAYS,
  IFOOD_REVIEW_WINDOW_SAFETY_MS as REVIEW_WINDOW_SAFETY_MS,
} from './adapters/ifood.adapter';
import {
  IntegrationAdapterError,
  type AdapterContext,
} from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationKillSwitchService } from './integration-kill-switch.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Avaliacoes da loja no parceiro (modulo Review da jornada Restaurante).
 *
 * Duas metades:
 *
 * 1. ESPELHO. Um tick no ciclo do scheduler de integracao pagina as avaliacoes
 *    e faz upsert por (connectionId, externalId). O upsert NUNCA sobrescreve
 *    `answered`/`answerText`/`answeredAt`: a resposta e gravada aqui ANTES de
 *    sair para o parceiro, e a pagina dele pode levar minutos para refletir —
 *    reescrever com o retrato antigo apagaria o texto que o dono acabou de
 *    escrever, que e uma perda de trabalho humano irrecuperavel.
 *
 * 2. RESPOSTA. `answer()` grava local e enfileira ANSWER_REVIEW no diario de
 *    comandos (retry + auditoria de graca). Enviar direto da rota faria o
 *    operador perder o texto num timeout do parceiro.
 *
 * PAREDES HONESTAS (documentadas, nunca mascaradas):
 * - 403 do modulo Review = o app nao tem o modulo habilitado no Portal. Nao e
 *   erro de codigo: a execucao e PULADA com motivo, logada UMA vez por
 *   conexao+motivo, e o resto da sincronizacao segue.
 * - 404 em todos os caminhos = o caminho REST do modulo nao esta confirmado
 *   (o adapter tipa como IFOOD_REVIEW_PATH_UNCONFIRMED). Mesmo tratamento.
 * - Sem resumo do parceiro, `summary` e `null`. Calcular a media a partir do
 *   nosso espelho seria uma media de uma AMOSTRA parcial apresentada como a
 *   nota da loja — o numero errado no lugar mais visivel da tela.
 */

/**
 * Contrato (1) da onda 3, pinado entre os agentes: os metodos vivem em
 * adapters/ifood.adapter.ts (outro agente e o dono do arquivo). Duck-typing
 * tipado local ate o tipo IntegrationAdapter ganhar as assinaturas — metodo
 * ausente degrada para "indisponivel" com motivo proprio, nunca quebra a rota
 * nem o ciclo de sincronizacao.
 */
export type IfoodReviewCapable = {
  fetchReviews?: (
    context: AdapterContext,
    query: {
      page?: number;
      size?: number;
      dateFrom?: string;
      dateTo?: string;
      partnerValidatesWindow?: boolean;
      /**
       * true = o `size` sai CRU (sem o teto de 50 da varredura): o teste de
       * limite da homologacao pede 100 e precisa ver o 400 DO iFood.
       */
      partnerValidatesPageSize?: boolean;
    },
  ) => Promise<PartnerReviewPage>;
  fetchReviewSummary?: (
    context: AdapterContext,
  ) => Promise<PartnerReviewSummary | PartnerUnavailable>;
  answerReview?: (
    context: AdapterContext,
    reviewId: string,
    text: string,
    extra?: Record<string, unknown>,
    options?: { partnerValidatesLength?: boolean },
  ) => Promise<{ ok: boolean }>;
  /** Uma avaliacao lida AO VIVO no parceiro (fora do espelho). */
  fetchReview?: (
    context: AdapterContext,
    reviewId: string,
  ) => Promise<PartnerReviewItem>;
  supportedCommands?: readonly string[];
};

export type PartnerUnavailable = { unavailable: true; reason: string };

/** Uma resposta da conversa da avaliacao (`replies[]` do Review v2). */
export type ChannelReviewReply = {
  text: string;
  /** MERCHANT | CUSTOMER, cru do parceiro. */
  from: string | null;
  createdAt: string | null;
};

/** O pedido da avaliacao NO PARCEIRO (`order` do Review v2). */
export type ChannelReviewOrderRef = {
  id: string | null;
  shortId: string | null;
  createdAt: string | null;
};

/** Pergunta da pesquisa (`questions[]` do Review v2). */
export type ChannelReviewQuestion = {
  id: string | null;
  type: string | null;
  title: string | null;
  answers: { id: string | null; title: string | null }[];
};

/**
 * Os campos novos sao OPCIONAIS de proposito: o adapter evolui em paralelo, e
 * um adapter que ainda nao os le continua compilando e devolve null/[] na
 * tela — nunca um valor inventado.
 */
export type PartnerReviewItem = {
  id: string;
  rating: number | null;
  comment: string | null;
  customerName: string | null;
  /** Pedido NO PARCEIRO, nao o Order local. */
  orderId: string | null;
  createdAt: string | null;
  answered: boolean;
  answer: { text: string; createdAt?: string | null } | null;
  surveyId?: string | null;
  /** Estado cru do parceiro (NOT_REPLIED, REPLIED, PUBLISHED...). */
  status?: string | null;
  visibility?: string | null;
  version?: string | null;
  replies?: ChannelReviewReply[];
  order?: ChannelReviewOrderRef | null;
  questions?: ChannelReviewQuestion[];
};

export type PartnerReviewPage = {
  items: PartnerReviewItem[];
  page: number;
  size: number;
  hasNextPage: boolean;
  total?: number | null;
  pageCount?: number | null;
  /** O `pageSize` que o adapter MANDOU (pode diferir do que o parceiro ecoou). */
  requestedSize?: number;
};

/**
 * Uma avaliacao como o parceiro a devolveu AGORA na consulta ao vivo, com o
 * id da linha do nosso espelho quando ela ja existe.
 */
export type ChannelReviewLiveItem = {
  externalId: string;
  mirrorId: string | null;
  rating: number | null;
  comment: string | null;
  customerName: string | null;
  orderId: string | null;
  createdAt: string | null;
  answered: boolean;
  answer: { text: string; createdAt: string | null } | null;
  /** Estado cru do parceiro; null = o parceiro nao mandou. */
  status: string | null;
  visibility: string | null;
  version: string | null;
  replies: ChannelReviewReply[];
  order: ChannelReviewOrderRef | null;
  questions: ChannelReviewQuestion[];
  surveyId: string | null;
};

export type ChannelReviewLivePage = {
  connectionId: string;
  fetchedAt: string;
  dateFrom: string | null;
  dateTo: string | null;
  page: number;
  /** O tamanho que o PARCEIRO ecoou. */
  pageSize: number;
  /** O tamanho que NOS pedimos (o teste de limite pede 100). */
  requestedPageSize: number;
  /** Quantas avaliacoes vieram nesta pagina. */
  returnedCount: number;
  total: number | null;
  pageCount: number | null;
  hasNextPage: boolean;
  items: ChannelReviewLiveItem[];
};

export type ChannelReviewLiveDetail = {
  connectionId: string;
  fetchedAt: string;
  item: ChannelReviewLiveItem;
};

export type ChannelReviewLiveAnswerResult = {
  ok: true;
  connectionId: string;
  externalId: string;
  answeredAt: string;
  /** Quantos caracteres foram enviados (depois do trim). */
  length: number;
};

/**
 * Teto do `pageSize` da consulta ao vivo. O iFood aceita no maximo 50 e
 * responde 400 acima disso; o teto daqui e 100 DE PROPOSITO, porque o cenario
 * "teste de limite (100)" da homologacao pede 100 e precisa mostrar o 400 do
 * parceiro na tela. Capar em 50 aqui escondia exatamente essa recusa.
 */
export const REVIEW_LIVE_PAGE_SIZE_MAX = 100;
export const REVIEW_LIVE_PAGE_SIZE_DEFAULT = 10;
/** Teto de seguranca do texto ENVIADO ao parceiro na tela ao vivo. */
export const REVIEW_LIVE_ANSWER_HARD_MAX = 2_000;

export type PartnerReviewSummary = {
  average: number | null;
  count: number | null;
  distribution: Record<string, number> | null;
  /** `validReviewsCount` do parceiro; ausente quando ele nao mandou. */
  validCount?: number | null;
};

/** O resumo devolvido pela rota: nunca inventado, nunca calculado do espelho. */
export type ChannelReviewSummary = PartnerReviewSummary;

/**
 * Estado do ENVIO da resposta ao parceiro (o diario de comandos), separado de
 * `answered` (que e a gravacao local). A tela precisa dos dois: "respondido
 * aqui, ainda nao entregue la" e um estado real e frequente enquanto a
 * homologacao do modulo nao sai.
 */
export type ChannelReviewAnswerDelivery =
  | 'PENDING'
  | 'IN_FLIGHT'
  | 'SENT'
  | 'REJECTED'
  | 'FAILED'
  | 'ABANDONED'
  /**
   * O parceiro recusou o envio com 409/422 porque o ESTADO da avaliacao nao
   * aceita resposta (so NOT_REPLIED aceita; PUBLISHED, DISCARDED... nao). E
   * final e NAO recuperavel: reenviar so repetiria a recusa. Diferente de
   * ALREADY_ANSWERED, a tela mostra o motivo do parceiro. Deriva de REJECTED
   * + `IFOOD_REVIEW_STATUS_NOT_ANSWERABLE` no diario.
   */
  | 'NOT_ANSWERABLE'
  /**
   * O parceiro recusou o envio com 409/422 porque JA EXISTE resposta
   * publicada la. E um estado FINAL de "respondida", nao de falha: repetir o
   * POST nunca vai mudar o resultado, e oferecer "envie de novo" aqui
   * mandaria o operador bater numa parede. Deriva de REJECTED +
   * `IFOOD_REVIEW_ALREADY_ANSWERED` no diario (ver `deliveryFromCommand`).
   */
  | 'ALREADY_ANSWERED';

/** Prefixo do `lastError` do diario quando o parceiro disse "ja respondida". */
export const REVIEW_ALREADY_ANSWERED_ERROR_PREFIX =
  'IFOOD_REVIEW_ALREADY_ANSWERED';

/** Prefixo do `lastError` quando o estado da avaliacao nao aceita resposta. */
export const REVIEW_STATUS_NOT_ANSWERABLE_ERROR_PREFIX =
  'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE';

export type ChannelReviewListItem = {
  id: string;
  connectionId: string;
  externalId: string;
  orderId: string | null;
  rating: number | null;
  comment: string | null;
  customerName: string | null;
  publishedAt: string | null;
  answered: boolean;
  answerText: string | null;
  answeredAt: string | null;
  answeredByUserId: string | null;
  /** Null = nunca houve comando (avaliacao sem resposta). */
  answerDelivery: ChannelReviewAnswerDelivery | null;
  answerError: string | null;
};

/**
 * O espelho de avaliacoes esta REALMENTE alimentado?
 *
 * Existe porque lista vazia e ambigua e a tela precisa desfazer a ambiguidade.
 * "Nenhuma avaliacao esperando resposta" e "o modulo Review nunca devolveu uma
 * linha (403 no Portal)" davam a MESMA resposta `items: []`, e a tela
 * escolhia a leitura otimista — afirmando "nada pendente com o cliente" para
 * uma loja com 14 avaliacoes de 1-2 estrelas sem resposta no app do parceiro.
 *
 * `reason` carrega o motivo tecnico do skip (IFOOD_REVIEWS_FORBIDDEN,
 * ADAPTER_WITHOUT_REVIEWS, NEVER_SYNCED, NO_CONNECTION...) para a tela
 * traduzir. Nunca e null quando `ok` e false.
 */
export type ChannelReviewMirrorState = {
  ok: boolean;
  reason: string | null;
  /** Ultima rodada COMPLETA, em ISO. Null = nenhuma ate agora. */
  syncedAt: string | null;
};

export type ChannelReviewListResult = {
  connections: {
    publicId: string;
    displayName: string;
    brandId: string | null;
  }[];
  items: ChannelReviewListItem[];
  page: number;
  size: number;
  total: number;
  summary: ChannelReviewSummary | null;
  mirror: ChannelReviewMirrorState;
};

/** A avaliacao como o PARCEIRO a ve agora, ao lado do nosso espelho. */
export type ChannelReviewPartnerView = {
  fetchedAt: string;
  /** true = o parceiro nao pode ser lido; `reason` diz por que. */
  unavailable: boolean;
  reason: string | null;
  partner: {
    id: string;
    rating: number | null;
    comment: string | null;
    customerName: string | null;
    orderId: string | null;
    createdAt: string | null;
    answered: boolean;
    answer: { text: string; createdAt: string | null } | null;
  } | null;
  mirror: {
    id: string;
    answered: boolean;
    answerText: string | null;
    answeredAt: string | null;
    answeredByUserId: string | null;
  };
};

/**
 * Limites do texto da resposta.
 *
 * O contrato entre os agentes falava em 1..1000; a SONDA do adapter mediu o
 * que o parceiro realmente aceita — 10..300, com 400 fora disso — e medicao
 * ganha de contrato. Os numeros vem do adapter para que a API, a tela e o
 * envio usem UM contador so: um contador de 1000 deixaria o dono escrever um
 * texto que so seria recusado la na frente, com o trabalho ja feito.
 */
export {
  IFOOD_REVIEW_ANSWER_MAX_LENGTH as REVIEW_ANSWER_MAX_LENGTH,
  IFOOD_REVIEW_ANSWER_MIN_LENGTH as REVIEW_ANSWER_MIN_LENGTH,
} from './adapters/ifood.adapter';

export const REVIEW_LIST_MAX_SIZE = 100;
export const REVIEW_LIST_DEFAULT_SIZE = 20;

/**
 * Paginacao do espelho.
 *
 * Nao ha parada antecipada por "esta pagina nao trouxe nada novo": a ORDEM em
 * que o parceiro devolve as avaliacoes nao esta confirmada (a loja de teste
 * tem zero avaliacoes), e se a lista vier da mais antiga para a mais nova,
 * parar na primeira pagina conhecida deixaria de ver justamente as novas. Em
 * vez disso ha teto por rodada e, quando ele e alcancado com o parceiro ainda
 * dizendo `hasNextPage`, a rodada REGISTRA `REVIEW_PAGE_CAP_REACHED` — truncar
 * em silencio esconderia avaliacoes sem resposta.
 */
const SYNC_PAGE_SIZE = 50;
const SYNC_MAX_PAGES = 20;
/**
 * Folga da janela incremental. Duas horas cobrem desalinhamento de relogio e
 * atraso de publicacao do parceiro sem trazer o historico inteiro de volta.
 */
const SYNC_WINDOW_OVERLAP_MS = 2 * 60 * 60 * 1_000;

/** Resumo do parceiro cacheado por conexao — a lista recarrega com frequencia. */
const SUMMARY_CACHE_TTL_MS = 60_000;
/** Resultado NEGATIVO vive menos: um blip do parceiro nao pode durar 1 minuto. */
const SUMMARY_FAILURE_CACHE_TTL_MS = 10_000;

type SyncableConnection = {
  id: string;
  tenantId: string;
  branchId: string;
  provider: string;
  adapterVersion: number;
  executionRevision?: number;
  mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  secretRef: string | null;
  config: Prisma.JsonValue | null;
};

type ReviewAnnouncement = {
  tenantId: string;
  branchId: string;
  connectionId: string;
  reviewId: string;
};

@Injectable()
export class ChannelReviewsService {
  private readonly logger = new Logger(ChannelReviewsService.name);

  /**
   * Ultima tentativa por conexao, em memoria. Perder isto num restart so
   * antecipa uma rodada — o upsert e idempotente.
   */
  private readonly lastAttemptAt = new Map<string, number>();

  /**
   * Motivos ja logados por conexao. O 403 de modulo nao habilitado e
   * PERMANENTE ate alguem mexer no Portal: logar a cada 15 minutos encheria o
   * log de producao com a mesma linha para sempre.
   */
  private readonly loggedSkips = new Set<string>();

  private readonly summaryCache = new Map<
    string,
    { expiresAt: number; value: PartnerReviewSummary | PartnerUnavailable }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
    private readonly killSwitch: IntegrationKillSwitchService,
  ) {}

  private intervalMs(): number {
    const configured = Number(
      process.env.CHANNEL_REVIEWS_SYNC_INTERVAL_SECONDS ?? 900,
    );
    const seconds = Number.isFinite(configured)
      ? Math.min(86_400, Math.max(60, configured))
      : 900;
    return seconds * 1_000;
  }

  /**
   * Uma rodada do espelho de avaliacoes, chamada pelo ciclo do scheduler.
   *
   * A leitura das conexoes e cross-tenant de proposito (job de plataforma,
   * mesmo caso de `enqueueDueConnections`) e por isso vai em SQL cru; toda
   * escrita volta a ter tenantId literal.
   */
  async syncDueConnections(now = new Date()) {
    const summary = {
      connections: 0,
      created: 0,
      updated: 0,
      skipped: [] as Array<{ connectionId: string; reason: string }>,
    };
    const connections = await this.prisma.$queryRaw<SyncableConnection[]>(
      Prisma.sql`
        SELECT "id", "tenantId", "branchId", "provider", "adapterVersion", "executionRevision",
               "mode"::text AS "mode", "secretRef", "config"
        FROM "IntegrationConnection"
        WHERE "provider" = 'ifood'
          AND "status" IN (
            'ACTIVE'::"IntegrationConnectionStatus",
            'DEGRADED'::"IntegrationConnectionStatus"
          )
        ORDER BY "id" ASC
      `,
    );

    const announcements: ReviewAnnouncement[] = [];
    for (const connection of connections) {
      const last = this.lastAttemptAt.get(connection.id) ?? 0;
      if (now.getTime() - last < this.intervalMs()) continue;
      this.lastAttemptAt.set(connection.id, now.getTime());
      summary.connections += 1;
      try {
        const outcome = await this.syncConnection(connection, announcements);
        if ('skippedReason' in outcome) {
          this.noteSkip(connection.id, outcome.skippedReason);
          await this.recordMirrorState(connection, outcome.skippedReason);
          summary.skipped.push({
            connectionId: connection.id,
            reason: outcome.skippedReason,
          });
        } else {
          summary.created += outcome.created;
          summary.updated += outcome.updated;
          await this.recordMirrorState(connection, null, now);
        }
      } catch (error) {
        // Sem stack e sem corpo: mensagem de provedor pode carregar dado do
        // cliente que avaliou.
        const reason = reviewErrorCode(error);
        this.noteSkip(connection.id, reason);
        await this.recordMirrorState(connection, reason);
        summary.skipped.push({ connectionId: connection.id, reason });
      }
    }

    // POS-commit de tudo: dentro da transacao a avaliacao nao existe para
    // ninguem. Payload so com IDS — comentario e nome de cliente nao vao para
    // uma sala de socket cuja permissao de entrada nao e a desta tela.
    for (const announcement of announcements) {
      try {
        this.realtime.emitToBranch(
          announcement.tenantId,
          announcement.branchId,
          'channel.review',
          {
            reviewId: announcement.reviewId,
            connectionId: announcement.connectionId,
          },
        );
      } catch {
        /* o refetch periodico da tela cobre a perda do aviso */
      }
    }
    return summary;
  }

  /**
   * Grava o estado do espelho na PROPRIA conexao.
   *
   * O `noteSkip` acima e so um log deduplicado em memoria: some no restart e
   * nao chega a tela nenhuma. Sem esta linha no banco, uma loja cujo modulo
   * Review nao esta habilitado no Portal (403, o caso normal enquanto a
   * homologacao da onda 3 nao sai) via a rota devolver `items: []` e a tela
   * afirmar "nenhuma avaliacao esperando resposta" — enquanto as avaliacoes
   * 1-2 estrelas se acumulavam sem resposta no app do parceiro.
   *
   * Falha de escrita NAO derruba a rodada: o espelho vale mais que o
   * termometro dele.
   */
  private async recordMirrorState(
    connection: { id: string; tenantId: string },
    skipReason: string | null,
    syncedAt?: Date,
  ) {
    try {
      await this.prisma.integrationConnection.updateMany({
        where: { id: connection.id, tenantId: connection.tenantId },
        data: {
          reviewSyncSkipReason: skipReason ? skipReason.slice(0, 120) : null,
          ...(syncedAt ? { reviewSyncedAt: syncedAt } : {}),
        },
      });
    } catch {
      /* termometro do espelho nao pode derrubar o espelho */
    }
  }

  private noteSkip(connectionId: string, reason: string) {
    const key = `${connectionId}:${reason}`;
    if (this.loggedSkips.has(key)) return;
    this.loggedSkips.add(key);
    this.logger.warn(
      `Avaliacoes puladas para a conexao ${connectionId}: ${reason}.`,
    );
  }

  private async syncConnection(
    connection: SyncableConnection,
    announcements: ReviewAnnouncement[],
  ): Promise<{ created: number; updated: number } | { skippedReason: string }> {
    let adapter: IfoodReviewCapable;
    try {
      adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      );
    } catch {
      return { skippedReason: 'ADAPTER_UNAVAILABLE' };
    }
    if (typeof adapter.fetchReviews !== 'function') {
      // O adapter ainda nao expoe o modulo Review: pular com nome proprio e
      // mais honesto do que quebrar o ciclo de sincronizacao.
      return { skippedReason: 'ADAPTER_WITHOUT_REVIEWS' };
    }
    const context = this.connections.context(connection);
    const window = await this.syncWindow(connection);

    let created = 0;
    let updated = 0;
    let truncated = false;
    for (let page = 1; page <= SYNC_MAX_PAGES; page += 1) {
      const response = await adapter.fetchReviews(context, {
        page,
        size: SYNC_PAGE_SIZE,
        // A janela sai do PROPRIO espelho (a avaliacao mais nova que ja temos,
        // menos a folga), e nao de um marcador em memoria: assim ela sobrevive
        // a restart e a troca de instancia. Sem ela, uma loja com 4.000
        // avaliacoes refazia as mesmas 20 paginas a cada rodada e nunca
        // alcancava as paginas 21..80 — a tela congelava nas mais antigas.
        ...(window ? { dateFrom: window } : {}),
      });
      const items = Array.isArray(response?.items) ? response.items : [];
      for (const item of items) {
        const normalized = normalizePartnerReview(item);
        if (!normalized) continue;
        // Isolado por ITEM: uma avaliacao com dado que o banco recusa nao pode
        // levar junto o resto da pagina e todas as paginas seguintes.
        let outcome: 'CREATED' | 'UPDATED' | 'UNCHANGED';
        try {
          outcome = await this.upsertReview(connection, normalized);
        } catch (error) {
          this.noteSkip(connection.id, reviewErrorCode(error));
          continue;
        }
        if (outcome === 'CREATED') {
          created += 1;
          announcements.push({
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            reviewId: normalized.externalId,
          });
        } else if (outcome === 'UPDATED') {
          updated += 1;
        }
      }
      if (response?.hasNextPage !== true) break;
      // O parceiro ainda tem pagina e o teto acabou: a rodada truncou, e isso
      // aparece no resumo em vez de sumir.
      if (page === SYNC_MAX_PAGES) truncated = true;
    }
    if (truncated) this.noteSkip(connection.id, 'REVIEW_PAGE_CAP_REACHED');
    return { created, updated };
  }

  /**
   * Inicio da janela a pedir ao parceiro, em ISO — ou `null` na primeira
   * varredura desta conexao (quando ainda nao ha espelho, a rodada tem de
   * cobrir tudo o que o parceiro der).
   *
   * A folga de `SYNC_WINDOW_OVERLAP_MS` existe porque `publishedAt` e a hora
   * do PARCEIRO: pedir exatamente a partir da mais nova conhecida perderia
   * qualquer avaliacao publicada com carimbo anterior a ela (relogio, fila do
   * parceiro, avaliacao editada). O teto de 90 dias e do proprio parceiro —
   * pedir mais que isso volta 400.
   *
   * DUAS armadilhas resolvidas aqui:
   *
   * 1. `publishedAt` e NULLABLE e no Postgres `ORDER BY ... DESC` e NULLS
   *    FIRST: uma unica avaliacao sem data reconhecida (o shape do item nao
   *    esta confirmado — ver `IFOOD_REVIEW_ITEM_SHAPE`) vencia o `findFirst` e
   *    desligava a janela incremental PARA SEMPRE. `nulls: 'last'` mantem a
   *    eleicao na avaliacao mais nova COM data.
   * 2. O piso de 90 dias e recalculado do lado do adapter alguns instantes
   *    depois, com a MESMA regra e um relogio que ja andou: devolver o piso
   *    cru fazia `fetchReviews` recusar com IFOOD_REVIEW_WINDOW_TOO_OLD antes
   *    de tocar a rede, e a rodada inteira daquela conexao virava um skip
   *    logado uma unica vez. A folga de `REVIEW_WINDOW_SAFETY_MS` mantem o
   *    valor devolvido DENTRO da janela mesmo com a diferenca entre os dois
   *    relogios.
   */
  private async syncWindow(connection: {
    id: string;
    tenantId: string;
  }): Promise<string | null> {
    const newest = await this.prisma.channelReview.findFirst({
      where: { tenantId: connection.tenantId, connectionId: connection.id },
      orderBy: { publishedAt: { sort: 'desc', nulls: 'last' } },
      select: { publishedAt: true },
    });
    if (!newest?.publishedAt) return null;
    const floor =
      Date.now() -
      REVIEW_MAX_WINDOW_DAYS * 24 * 60 * 60 * 1_000 +
      REVIEW_WINDOW_SAFETY_MS;
    const from = Math.max(
      floor,
      newest.publishedAt.getTime() - SYNC_WINDOW_OVERLAP_MS,
    );
    return new Date(from).toISOString();
  }

  /**
   * Upsert por (connectionId, externalId) que NUNCA toca a resposta local.
   *
   * A resposta e gravada aqui antes de sair para o parceiro; a pagina dele
   * pode levar minutos para refleti-la. Se o upsert copiasse o `answered` do
   * retrato antigo, a resposta recem-escrita sumiria da tela e o dono a
   * escreveria de novo — duas respostas na mesma avaliacao.
   */
  private async upsertReview(
    connection: SyncableConnection,
    review: NormalizedReview,
  ): Promise<'CREATED' | 'UPDATED' | 'UNCHANGED'> {
    const existing = await this.prisma.channelReview.findFirst({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        externalId: review.externalId,
      },
      select: {
        id: true,
        rating: true,
        comment: true,
        customerName: true,
        orderId: true,
        publishedAt: true,
        answered: true,
        answerText: true,
        // Quem respondeu decide se a resposta do parceiro pode entrar: com
        // autor local ha trabalho humano para proteger; sem autor, a linha so
        // espelha o que o parceiro tem.
        answeredByUserId: true,
      },
    });

    if (!existing) {
      // A resposta que o PARCEIRO ja tem entra so no nascimento da linha: e a
      // unica hora em que nao existe resposta local para proteger.
      try {
        await this.prisma.channelReview.create({
          data: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            externalId: review.externalId,
            orderId: review.orderId,
            rating: review.rating,
            comment: review.comment,
            customerName: review.customerName,
            publishedAt: review.publishedAt,
            answered: review.partnerAnswerText !== null,
            answerText: review.partnerAnswerText,
            answeredAt: review.partnerAnsweredAt,
            payload: review.payload,
          },
        });
        return 'CREATED';
      } catch (error) {
        // Duas instancias da API ficam "due" na mesma janela e paginam as
        // MESMAS avaliacoes: as duas leem `existing = null` e as duas criam. A
        // perdedora recebia P2002 e a excecao subia ate o catch por conexao,
        // abortando a rodada inteira — o resto daquela pagina e todas as
        // paginas seguintes nao eram espelhados, com o codigo do Prisma
        // vazando no log como se fosse motivo de negocio.
        //
        // A colisao do indice unico e exatamente o sinal de que a linha JA
        // existe: nada a fazer alem de contar como escrita de outro.
        if (!isUniqueViolation(error)) throw error;
        return 'UNCHANGED';
      }
    }

    // A resposta do parceiro so entra quando NAO ha resposta nossa. Sem isto o
    // espelho nunca aprendia a resposta que o dono escreveu pelo APP do iFood
    // (habito de anos): a linha ficava `answered: false` para sempre, o filtro
    // "nao respondidas" insistia em cobra-la, e responder de novo por aqui
    // gerava uma segunda resposta que o parceiro recusa.
    const adoptPartnerAnswer =
      existing.answeredByUserId === null &&
      review.partnerAnswerText !== null &&
      (!existing.answered || existing.answerText !== review.partnerAnswerText);

    const changed =
      adoptPartnerAnswer ||
      existing.rating !== review.rating ||
      existing.comment !== review.comment ||
      existing.customerName !== review.customerName ||
      existing.orderId !== review.orderId ||
      (existing.publishedAt?.getTime() ?? null) !==
        (review.publishedAt?.getTime() ?? null);
    if (!changed) return 'UNCHANGED';

    await this.prisma.channelReview.updateMany({
      where: { id: existing.id, tenantId: connection.tenantId },
      data: {
        orderId: review.orderId,
        rating: review.rating,
        comment: review.comment,
        customerName: review.customerName,
        publishedAt: review.publishedAt,
        payload: review.payload,
        // Condicionado: `answeredByUserId` continua null porque quem respondeu
        // foi a loja no app do parceiro, nao um usuario daqui.
        ...(adoptPartnerAnswer
          ? {
              answered: true,
              answerText: review.partnerAnswerText,
              answeredAt: review.partnerAnsweredAt,
            }
          : {}),
      },
    });
    return 'UPDATED';
  }

  /** Lista paginada do espelho + resumo do parceiro (nunca calculado daqui). */
  async list(
    user: JwtPayload,
    query: {
      answered?: boolean;
      minRating?: number;
      page?: number;
      size?: number;
    } = {},
  ): Promise<ChannelReviewListResult> {
    const branchId = requireBranch(user);
    const page = Math.max(1, Math.trunc(query.page ?? 1) || 1);
    const size = Math.min(
      REVIEW_LIST_MAX_SIZE,
      Math.max(
        1,
        Math.trunc(query.size ?? REVIEW_LIST_DEFAULT_SIZE) ||
          REVIEW_LIST_DEFAULT_SIZE,
      ),
    );

    const filters: Prisma.ChannelReviewWhereInput = {
      ...(query.answered === undefined ? {} : { answered: query.answered }),
      // `rating: null` (avaliacao so com comentario) fica FORA quando ha piso
      // de nota: incluir seria afirmar que aquela avaliacao alcanca a nota.
      ...(query.minRating === undefined
        ? {}
        : { rating: { gte: query.minRating } }),
    };

    // tenantId/branchId LITERAIS nas duas chamadas (nao escondidos atras de
    // uma variavel `where`): e assim que o gate de escopo consegue provar,
    // lendo o codigo, que nenhuma query nova escapa do tenant.
    const [total, rows] = await Promise.all([
      this.prisma.channelReview.count({
        where: { tenantId: user.tenantId, branchId, ...filters },
      }),
      this.prisma.channelReview.findMany({
        where: { tenantId: user.tenantId, branchId, ...filters },
        // `publishedAt` primeiro (a hora do parceiro), `createdAt` como
        // desempate para as avaliacoes que chegaram sem data. `nulls: 'last'`
        // e obrigatorio: no Postgres o DESC e NULLS FIRST, e sem isso as
        // avaliacoes SEM data ficavam pregadas no topo da pagina 1 para
        // sempre — o oposto do desempate que este comentario promete.
        orderBy: [
          { publishedAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
        ],
        skip: (page - 1) * size,
        take: size,
      }),
    ]);

    const delivery = await this.answerDeliveryByReview(
      user.tenantId,
      rows.map((row) => ({
        connectionId: row.connectionId,
        externalId: row.externalId,
      })),
    );

    return {
      connections: (
        await this.prisma.integrationConnection.findMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            provider: 'ifood',
            status: { in: ['ACTIVE', 'DEGRADED'] },
          },
          select: { publicId: true, displayName: true, brandId: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      ).map(({ publicId, displayName, brandId }) => ({
        publicId,
        displayName,
        brandId,
      })),
      items: rows.map((row) => {
        const state = delivery.get(`${row.connectionId}:${row.externalId}`);
        return {
          id: row.id,
          connectionId: row.connectionId,
          externalId: row.externalId,
          orderId: row.orderId,
          rating: row.rating,
          comment: row.comment,
          customerName: row.customerName,
          publishedAt: row.publishedAt?.toISOString() ?? null,
          answered: row.answered,
          answerText: row.answerText,
          answeredAt: row.answeredAt?.toISOString() ?? null,
          answeredByUserId: row.answeredByUserId,
          answerDelivery: state?.delivery ?? null,
          answerError: state?.error ?? null,
        };
      }),
      page,
      size,
      total,
      summary: await this.summary(user.tenantId, branchId),
      // O espelho esta REALMENTE alimentado? Lista vazia e ambigua: "nada
      // pendente com o cliente" e "o modulo Review nunca devolveu uma linha"
      // produzem a MESMA resposta, e a tela afirmava a primeira.
      mirror: await this.mirrorState(user.tenantId, branchId),
    };
  }

  /**
   * Estado do espelho de avaliacoes desta filial.
   *
   * `ok: false` quando ALGUMA conexao ativa esta pulando a varredura (403 do
   * modulo, caminho REST nao confirmado, adapter sem o modulo) ou quando
   * NENHUMA rodada jamais completou. A tela usa isto para nao transformar
   * "lista vazia" na assercao positiva "nada pendente".
   */
  private async mirrorState(
    tenantId: string,
    branchId: string,
  ): Promise<ChannelReviewMirrorState> {
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        tenantId,
        branchId,
        provider: 'ifood',
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: { reviewSyncedAt: true, reviewSyncSkipReason: true },
      orderBy: { createdAt: 'asc' },
    });
    if (connections.length === 0) {
      return { ok: false, reason: 'NO_CONNECTION', syncedAt: null };
    }
    const skipped = connections.find((row) => row.reviewSyncSkipReason);
    const syncedAt =
      connections
        .map((row) => row.reviewSyncedAt)
        .filter((value): value is Date => value !== null)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    if (skipped?.reviewSyncSkipReason) {
      return {
        ok: false,
        reason: skipped.reviewSyncSkipReason,
        syncedAt: syncedAt?.toISOString() ?? null,
      };
    }
    if (syncedAt === null) {
      return { ok: false, reason: 'NEVER_SYNCED', syncedAt: null };
    }
    return { ok: true, reason: null, syncedAt: syncedAt.toISOString() };
  }

  /**
   * Estado do ENVIO da resposta, lido do diario de comandos.
   *
   * Uma consulta so para a pagina inteira. Sem isto a tela nao distingue
   * "respondido e entregue" de "respondido aqui, preso na fila porque o modulo
   * ainda nao esta habilitado" — e essa e a diferenca que o dono precisa ver.
   */
  private async answerDeliveryByReview(
    tenantId: string,
    keys: ReadonlyArray<{ connectionId: string; externalId: string }>,
  ) {
    const result = new Map<
      string,
      { delivery: ChannelReviewAnswerDelivery; error: string | null }
    >();
    if (keys.length === 0) return result;
    const commands = await this.prisma.providerCommandJournal.findMany({
      where: {
        tenantId,
        type: ProviderCommandType.ANSWER_REVIEW,
        connectionId: { in: [...new Set(keys.map((key) => key.connectionId))] },
        externalId: { in: [...new Set(keys.map((key) => key.externalId))] },
      },
      select: {
        connectionId: true,
        externalId: true,
        status: true,
        lastError: true,
      },
    });
    for (const command of commands) {
      const state = deliveryFromCommand(command);
      result.set(`${command.connectionId}:${command.externalId}`, {
        delivery: state,
        // A mensagem do parceiro pode citar o texto da avaliacao; so o
        // prefixo tecnico e util para a tela. "Ja respondida" nao e erro;
        // NOT_ANSWERABLE mantem o texto (e o motivo do parceiro).
        error:
          command.lastError && state !== 'ALREADY_ANSWERED'
            ? command.lastError.slice(0, 200)
            : null,
      });
    }
    return result;
  }

  /** Estado de envio de UMA avaliacao. `null` = nunca houve comando. */
  private async answerDeliveryOf(
    tenantId: string,
    connectionId: string,
    externalId: string,
  ): Promise<ChannelReviewAnswerDelivery | null> {
    const command = await this.prisma.providerCommandJournal.findFirst({
      where: {
        tenantId,
        type: ProviderCommandType.ANSWER_REVIEW,
        connectionId,
        externalId,
      },
      select: { status: true, lastError: true },
    });
    return command ? deliveryFromCommand(command) : null;
  }

  /**
   * Le a avaliacao AO VIVO no parceiro e devolve o retrato dele ao lado do
   * nosso espelho.
   *
   * E o "consumidor" do caso ja-respondida do lado humano: quando o parceiro
   * mostra resposta publicada e o espelho ainda diz `answered: false` (a
   * resposta saiu pelo app do iFood, ou o diario recusou com 409), a linha e
   * marcada como respondida com o texto DO PARCEIRO e `answeredByUserId`
   * null — a mesma regra do upsert da varredura. Nunca o contrario: o
   * parceiro sem resposta nao apaga um texto gravado aqui que ainda esta na
   * fila.
   */
  async fetchPartnerReview(
    user: JwtPayload,
    reviewId: string,
  ): Promise<ChannelReviewPartnerView> {
    const branchId = requireBranch(user);
    const review = await this.prisma.channelReview.findFirst({
      where: { id: reviewId, tenantId: user.tenantId, branchId },
    });
    if (!review) {
      throw new NotFoundException({
        code: 'CHANNEL_REVIEW_NOT_FOUND',
        message: 'Avaliacao nao encontrada nesta filial.',
      });
    }
    const connection = await this.prisma.integrationConnection.findFirst({
      where: { id: review.connectionId, tenantId: user.tenantId, branchId },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        provider: true,
        adapterVersion: true,
        executionRevision: true,
        mode: true,
        secretRef: true,
        config: true,
      },
    });
    if (!connection) {
      throw new NotFoundException({
        code: 'CHANNEL_REVIEW_CONNECTION_NOT_FOUND',
        message: 'A conexao desta avaliacao nao existe mais.',
      });
    }
    let adapter: IfoodReviewCapable;
    try {
      adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      );
    } catch {
      return {
        fetchedAt: new Date().toISOString(),
        unavailable: true,
        reason: 'ADAPTER_WITHOUT_REVIEWS',
        partner: null,
        mirror: mirrorOf(review),
      };
    }
    if (typeof adapter.fetchReview !== 'function') {
      return {
        fetchedAt: new Date().toISOString(),
        unavailable: true,
        reason: 'ADAPTER_WITHOUT_REVIEW_DETAIL',
        partner: null,
        mirror: mirrorOf(review),
      };
    }
    let partner: PartnerReviewItem;
    try {
      partner = await adapter.fetchReview(
        this.connections.context(connection),
        review.externalId,
      );
    } catch (error) {
      const code = reviewErrorCode(error);
      if (code === 'IFOOD_REVIEW_NOT_FOUND') {
        throw new NotFoundException({
          code: 'CHANNEL_REVIEW_PARTNER_NOT_FOUND',
          message:
            'O iFood nao encontrou esta avaliacao (ela pode ter sido removida).',
        });
      }
      return {
        fetchedAt: new Date().toISOString(),
        unavailable: true,
        reason: code,
        partner: null,
        mirror: mirrorOf(review),
      };
    }

    // Parceiro respondido + espelho sem resposta = a resposta nasceu la (app
    // do iFood) ou o nosso envio bateu em 409. A linha vira respondida com o
    // texto do parceiro, sem autor local — identico ao que a varredura faria.
    const partnerAnswerText = partner.answer?.text?.trim() || null;
    if (partnerAnswerText && !review.answered) {
      await this.prisma.channelReview.updateMany({
        where: { id: review.id, tenantId: user.tenantId, answered: false },
        data: {
          answered: true,
          answerText: partnerAnswerText,
          answeredAt:
            parseDate(partner.answer?.createdAt ?? null) ?? new Date(),
          answeredByUserId: null,
        },
      });
      review.answered = true;
      review.answerText = partnerAnswerText;
      review.answeredAt =
        parseDate(partner.answer?.createdAt ?? null) ?? new Date();
      review.answeredByUserId = null;
    }

    return {
      fetchedAt: new Date().toISOString(),
      unavailable: false,
      reason: null,
      partner: {
        id: partner.id,
        rating: partner.rating,
        comment: partner.comment,
        customerName: partner.customerName,
        orderId: partner.orderId,
        createdAt: partner.createdAt,
        answered: partner.answered || partnerAnswerText !== null,
        answer: partnerAnswerText
          ? {
              text: partnerAnswerText,
              createdAt: partner.answer?.createdAt ?? null,
            }
          : null,
      },
      mirror: mirrorOf(review),
    };
  }

  /**
   * Resumo (media/quantidade/distribuicao) — SEMPRE do parceiro.
   *
   * Calcular do espelho seria a media de uma amostra parcial apresentada como
   * a nota da loja. Quando o parceiro nao responde, a resposta e `null` e a
   * tela mostra estado honesto — nunca um numero plausivel.
   *
   * Com mais de uma conexao ativa na filial, os resumos sao somados; se
   * QUALQUER uma falhar, o resultado inteiro e `null`: metade da nota
   * apresentada como a nota da loja e pior que nota nenhuma.
   */
  private async summary(
    tenantId: string,
    branchId: string,
  ): Promise<ChannelReviewSummary | null> {
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        tenantId,
        branchId,
        provider: 'ifood',
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (connections.length === 0) return null;

    const parts: PartnerReviewSummary[] = [];
    for (const connection of connections) {
      const value = await this.connectionSummary(connection);
      if ('unavailable' in value) return null;
      parts.push(value);
    }
    return mergeSummaries(parts);
  }

  private async connectionSummary(connection: {
    id: string;
    tenantId: string;
    branchId: string;
    provider: string;
    adapterVersion: number;
    mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
    secretRef: string | null;
    config: Prisma.JsonValue | null;
  }): Promise<PartnerReviewSummary | PartnerUnavailable> {
    const cacheKey = `${connection.tenantId}:${connection.id}`;
    const cached = this.summaryCache.get(cacheKey);
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.value;

    let value: PartnerReviewSummary | PartnerUnavailable;
    try {
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      ) as unknown as IfoodReviewCapable;
      if (typeof adapter.fetchReviewSummary !== 'function') {
        value = { unavailable: true, reason: 'ADAPTER_WITHOUT_REVIEWS' };
      } else {
        const raw = await adapter.fetchReviewSummary(
          this.connections.context(connection),
        );
        value = normalizePartnerSummary(raw);
      }
    } catch (error) {
      value = { unavailable: true, reason: reviewErrorCode(error) };
    }
    this.summaryCache.set(cacheKey, {
      expiresAt:
        Date.now() +
        ('unavailable' in value
          ? SUMMARY_FAILURE_CACHE_TTL_MS
          : SUMMARY_CACHE_TTL_MS),
      value,
    });
    return value;
  }

  /**
   * Responde uma avaliacao em nome da loja.
   *
   * Grava LOCAL primeiro e enfileira ANSWER_REVIEW no diario: o envio direto
   * daqui perderia o texto do dono num timeout do parceiro, e o diario ja
   * resolve retry, backoff e auditoria. Segunda resposta e 409 — o parceiro
   * aceita uma resposta por avaliacao, e a corrida de dois cliques nao pode
   * gerar duas.
   */
  async answer(
    user: JwtPayload,
    reviewId: string,
    text: string,
  ): Promise<{
    ok: true;
    answeredAt: string;
    answerDelivery: ChannelReviewAnswerDelivery;
  }> {
    const branchId = requireBranch(user);
    const answerText = typeof text === 'string' ? text.trim() : '';
    if (
      answerText.length < IFOOD_REVIEW_ANSWER_MIN_LENGTH ||
      answerText.length > IFOOD_REVIEW_ANSWER_MAX_LENGTH
    ) {
      throw new BadRequestException({
        code: 'CHANNEL_REVIEW_ANSWER_INVALID',
        message: `Escreva uma resposta entre ${IFOOD_REVIEW_ANSWER_MIN_LENGTH} e ${IFOOD_REVIEW_ANSWER_MAX_LENGTH} caracteres.`,
      });
    }

    const review = await this.prisma.channelReview.findFirst({
      where: { id: reviewId, tenantId: user.tenantId, branchId },
    });
    if (!review) {
      throw new NotFoundException({
        code: 'CHANNEL_REVIEW_NOT_FOUND',
        message: 'Avaliacao nao encontrada nesta filial.',
      });
    }
    // `answered` sozinho NAO decide: ele so diz que a resposta foi gravada
    // AQUI. Quando o envio terminou em recusa definitiva (REJECTED/FAILED/
    // ABANDONED — o caso normal enquanto o modulo Review nao tem homologacao),
    // a avaliacao ficava marcada como respondida para sempre, sumia do filtro
    // "nao respondidas" e todo POST novo voltava 409: uma avaliacao publica
    // sem resposta, sem nenhum caminho de recuperacao em nenhuma rota.
    const previousDelivery = review.answered
      ? await this.answerDeliveryOf(
          user.tenantId,
          review.connectionId,
          review.externalId,
        )
      : null;
    const retrying = review.answered && isRecoverableDelivery(previousDelivery);
    // O estado da avaliacao no iFood nao aceita resposta (ex.: PUBLISHED):
    // final como "ja respondida" (409, sem reenvio), mas com codigo proprio —
    // a tela precisa dizer "o iFood nao aceita resposta aqui", nao "ja
    // respondida", que seria falso.
    if (previousDelivery === 'NOT_ANSWERABLE') {
      throw new ConflictException({
        code: 'CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE',
        message: 'O iFood nao aceita resposta nesta avaliacao.',
      });
    }
    if (review.answered && !retrying) {
      throw new ConflictException({
        code: 'CHANNEL_REVIEW_ALREADY_ANSWERED',
        message: 'Esta avaliacao ja foi respondida.',
      });
    }

    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        id: review.connectionId,
        tenantId: user.tenantId,
        branchId,
      },
      select: { id: true, config: true, executionRevision: true },
    });
    if (!connection) {
      throw new NotFoundException({
        code: 'CHANNEL_REVIEW_CONNECTION_NOT_FOUND',
        message: 'A conexao desta avaliacao nao existe mais.',
      });
    }
    const merchantRef = merchantRefFromConfig(connection.config, connection.id);
    const idempotencyKey = deriveCommandIdempotencyKey({
      connectionId: connection.id,
      merchantRef,
      externalId: review.externalId,
      type: ProviderCommandType.ANSWER_REVIEW,
    });

    const answeredAt = new Date();
    const applied = await this.prisma.$transaction(async (tx) => {
      // Serialize the queue and live paths for the same connection before
      // claiming a review. A live request must never be replaced by a queued one.
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "IntegrationConnection"
        WHERE "id" = ${connection.id} AND "tenantId" = ${user.tenantId}
          AND "branchId" = ${branchId} FOR UPDATE
      `);
      const liveCommand = await tx.providerCommandJournal.findFirst({
        where: {
          tenantId: user.tenantId,
          connectionId: connection.id,
          idempotencyKey,
        },
      });
      if (
        liveCommand &&
        isLiveReviewCommand(liveCommand.payload) &&
        liveCommand.status !== ProviderCommandStatus.REJECTED
      ) {
        throw new ConflictException({
          code: 'CHANNEL_REVIEW_CONFIRM_BEFORE_RETRY',
          message: 'Confira a resposta no iFood antes de tentar novamente.',
        });
      }
      // Guarda de corrida: dois cliques simultaneos passam os dois pelo
      // `review.answered` lido acima; so um vence a condicao daqui.
      //
      // No reenvio o token e o `answeredAt` que acabamos de ler: o primeiro a
      // gravar troca o carimbo e o segundo nao encontra mais a linha — sem
      // isso, duas tentativas de reenvio simultaneas virariam dois comandos.
      const claimed = await tx.channelReview.updateMany({
        where: retrying
          ? {
              id: review.id,
              tenantId: user.tenantId,
              answered: true,
              answeredAt: review.answeredAt,
            }
          : { id: review.id, tenantId: user.tenantId, answered: false },
        data: {
          answered: true,
          answerText,
          answeredAt,
          answeredByUserId: user.sub,
        },
      });
      if (claimed.count !== 1) return false;

      await tx.providerCommandJournal.upsert({
        where: {
          connectionId_idempotencyKey: {
            connectionId: connection.id,
            idempotencyKey,
          },
        },
        create: {
          tenantId: user.tenantId,
          branchId,
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          merchantRef,
          externalId: review.externalId,
          type: ProviderCommandType.ANSWER_REVIEW,
          idempotencyKey,
          payload: {
            text: answerText,
            reviewId: review.externalId,
          },
          requestedBy: user.sub,
        },
        // Linha residual de uma tentativa anterior abandonada: volta a
        // PENDING com o texto novo em vez de ficar presa num estado morto.
        update: {
          status: ProviderCommandStatus.PENDING,
          executionRevision: connection.executionRevision,
          attempts: 0,
          nextAttemptAt: null,
          lastError: null,
          payload: {
            text: answerText,
            reviewId: review.externalId,
          },
          requestedBy: user.sub,
        },
      });
      return true;
    });

    if (!applied) {
      throw new ConflictException({
        code: 'CHANNEL_REVIEW_ALREADY_ANSWERED',
        message: 'Esta avaliacao ja foi respondida.',
      });
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'channel.review.answered',
      entity: 'ChannelReview',
      entityId: review.id,
      // O texto da resposta e do LOJISTA (nao e dado do cliente) e e
      // exatamente o que a auditoria precisa provar que foi publicado.
      after: { answerText, externalId: review.externalId },
      metadata: { connectionId: connection.id },
    });

    return {
      ok: true,
      answeredAt: answeredAt.toISOString(),
      // PENDING e a verdade: o comando acabou de entrar na fila e ninguem
      // falou com o parceiro ainda.
      answerDelivery: 'PENDING',
    };
  }

  /* ------------------------------------------------------------------ *
   * CONSULTA AO VIVO (homologacao do modulo Review).                    *
   *                                                                     *
   * O checklist do iFood pede que cada cenario rode de ponta a ponta:   *
   * tela -> nossa API -> iFood, com os filtros e a resposta chegando ao *
   * parceiro e a recusa DELE aparecendo na tela. O espelho acima nao    *
   * serve para isso: le o banco, sem filtro de data, e so conhece o que *
   * a varredura ja trouxe. Estas rotas falam com o parceiro a cada      *
   * clique e, de quebra, atualizam o espelho com o que leram.           *
   * ------------------------------------------------------------------ */

  /** Lista de avaliacoes lida AGORA no parceiro, com os filtros da tela. */
  async liveList(
    user: JwtPayload,
    query: {
      connectionId?: string;
      connectionPublicId?: string;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ): Promise<ChannelReviewLivePage> {
    const { connection, adapter, context } = await this.liveConnection(
      user,
      query.connectionId,
      query.connectionPublicId,
    );
    if (typeof adapter.fetchReviews !== 'function') {
      throw new BadGatewayException({
        code: 'ADAPTER_WITHOUT_REVIEWS',
        message: 'O adaptador desta conexao nao expoe o modulo de avaliacoes.',
      });
    }
    const page = Math.max(1, Math.trunc(query.page ?? 1) || 1);
    // Teto de 100, nao de 50: o teto do iFood e cobrado POR ELE, e o 400 dele
    // e o que o cenario "teste de limite (100)" precisa mostrar.
    const pageSize = Math.min(
      REVIEW_LIVE_PAGE_SIZE_MAX,
      Math.max(
        1,
        Math.trunc(query.pageSize ?? REVIEW_LIVE_PAGE_SIZE_DEFAULT) ||
          REVIEW_LIVE_PAGE_SIZE_DEFAULT,
      ),
    );
    const dateFrom = query.dateFrom?.trim() || null;
    const dateTo = query.dateTo?.trim() || null;

    let response: PartnerReviewPage;
    try {
      response = await adapter.fetchReviews(context, {
        page,
        size: pageSize,
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
        partnerValidatesWindow: true,
        partnerValidatesPageSize: true,
      });
    } catch (error) {
      throw liveHttpError(error);
    }
    const items = Array.isArray(response?.items) ? response.items : [];
    const mirrorIds = await this.mirrorLiveItems(connection, items);
    const requestedPageSize =
      typeof response.requestedSize === 'number' &&
      Number.isFinite(response.requestedSize)
        ? response.requestedSize
        : pageSize;
    return {
      connectionId: connection.id,
      fetchedAt: new Date().toISOString(),
      dateFrom,
      dateTo,
      page: response.page ?? page,
      pageSize: response.size ?? pageSize,
      requestedPageSize,
      returnedCount: items.length,
      total: response.total ?? null,
      pageCount: response.pageCount ?? null,
      hasNextPage: response.hasNextPage === true,
      items: items.map((item) => liveItemOf(item, mirrorIds)),
    };
  }

  /** Uma avaliacao lida AGORA no parceiro, pelo id DELE (sem exigir espelho). */
  async liveDetail(
    user: JwtPayload,
    externalId: string,
    connectionId?: string,
    connectionPublicId?: string,
  ): Promise<ChannelReviewLiveDetail> {
    const id = typeof externalId === 'string' ? externalId.trim() : '';
    if (!id || id.length > 191) {
      throw new BadRequestException({
        code: 'CHANNEL_REVIEW_ID_REQUIRED',
        message: 'Informe o id da avaliacao no iFood.',
      });
    }
    const { connection, adapter, context } = await this.liveConnection(
      user,
      connectionId,
      connectionPublicId,
    );
    if (typeof adapter.fetchReview !== 'function') {
      throw new BadGatewayException({
        code: 'ADAPTER_WITHOUT_REVIEW_DETAIL',
        message: 'O adaptador desta conexao nao le avaliacao por id.',
      });
    }
    let item: PartnerReviewItem;
    try {
      item = await adapter.fetchReview(context, id);
    } catch (error) {
      throw liveHttpError(error);
    }
    const mirrorIds = await this.mirrorLiveItems(connection, [item]);
    await this.reconcileLiveReceipt(connection, item);
    return {
      connectionId: connection.id,
      fetchedAt: new Date().toISOString(),
      item: liveItemOf(item, mirrorIds),
    };
  }

  /**
   * Responde AGORA no parceiro, de forma sincrona, pelo id DELE.
   *
   * Diferente de `answer()` (grava e enfileira): aqui o operador ve na hora o
   * que o iFood respondeu — 2xx publicado, 400 com a regra do texto, 409/422
   * do estado da avaliacao (so NOT_REPLIED aceita resposta), 404 avaliacao
   * inexistente. O tamanho 10..300 e cobrado PELO PARCEIRO (a tela avisa, mas
   * deixa enviar): e essa recusa que o avaliador confere na tela e no Portal
   * do Desenvolvedor. Texto vazio e texto absurdo (> 2000) param aqui.
   *
   * O sucesso deixa os mesmos rastros do caminho enfileirado: linha do
   * espelho respondida (quando existe), diario ANSWER_REVIEW SUCCEEDED (a aba
   * "Comandos enviados" mostra) e auditoria.
   */
  async liveAnswer(
    user: JwtPayload,
    externalId: string,
    text: string,
    connectionId?: string,
    connectionPublicId?: string,
  ): Promise<ChannelReviewLiveAnswerResult> {
    const id = typeof externalId === 'string' ? externalId.trim() : '';
    const answerText = typeof text === 'string' ? text.trim() : '';
    if (!id || id.length > 191) {
      throw new BadRequestException({
        code: 'CHANNEL_REVIEW_ID_REQUIRED',
        message: 'Informe o id da avaliacao no iFood.',
      });
    }
    if (!answerText) {
      throw new BadRequestException({
        code: 'CHANNEL_REVIEW_ANSWER_EMPTY',
        message: 'Escreva a resposta antes de enviar.',
      });
    }
    if (answerText.length > REVIEW_LIVE_ANSWER_HARD_MAX) {
      throw new BadRequestException({
        code: 'CHANNEL_REVIEW_ANSWER_TOO_LONG',
        message: `Resposta com mais de ${REVIEW_LIVE_ANSWER_HARD_MAX} caracteres nao e enviada.`,
      });
    }
    const { connection, adapter, context } = await this.liveConnection(
      user,
      connectionId,
      connectionPublicId,
    );
    if (typeof adapter.answerReview !== 'function') {
      throw new BadGatewayException({
        code: 'ADAPTER_WITHOUT_REVIEWS',
        message: 'O adaptador desta conexao nao responde avaliacoes.',
      });
    }
    const branchId = connection.branchId;
    const merchantRef = merchantRefFromConfig(connection.config, connection.id);
    const idempotencyKey = deriveCommandIdempotencyKey({
      connectionId: connection.id,
      merchantRef,
      externalId: id,
      type: ProviderCommandType.ANSWER_REVIEW,
    });
    const claimedAt = new Date();
    const claim = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "IntegrationConnection"
        WHERE "id" = ${connection.id} AND "tenantId" = ${user.tenantId}
          AND "branchId" = ${branchId} FOR UPDATE
      `);
      await this.killSwitch.assert(
        { tenantId: user.tenantId, connectionId: connection.id },
        'COMMAND_PROVIDER',
        tx,
      );
      const previous = await tx.providerCommandJournal.findFirst({
        where: {
          tenantId: user.tenantId,
          connectionId: connection.id,
          idempotencyKey,
        },
      });
      if (previous) {
        const payload = isLiveReviewCommand(previous.payload)
          ? previous.payload
          : null;
        if (
          previous.status === ProviderCommandStatus.SUCCEEDED &&
          payload?.text === answerText &&
          previous.respondedAt
        ) {
          return { completedAt: previous.respondedAt, commandId: previous.id };
        }
        // Pending/in-flight commands belong to another request. FAILED means
        // the outcome is unknown: never publish again just because HTTP timed out.
        if (previous.status !== ProviderCommandStatus.REJECTED) {
          throw new ConflictException({
            code: 'CHANNEL_REVIEW_CONFIRM_BEFORE_RETRY',
            message:
              'Ja existe um envio desta avaliacao. Consulte o detalhe no iFood antes de tentar novamente.',
          });
        }
      }
      const command = await tx.providerCommandJournal.upsert({
        where: {
          connectionId_idempotencyKey: {
            connectionId: connection.id,
            idempotencyKey,
          },
        },
        create: {
          tenantId: user.tenantId,
          branchId,
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          merchantRef,
          externalId: id,
          type: ProviderCommandType.ANSWER_REVIEW,
          idempotencyKey,
          status: ProviderCommandStatus.IN_FLIGHT,
          attempts: 1,
          maxAttempts: 1,
          payload: { text: answerText, reviewId: id, via: 'live' },
          requestedBy: user.sub,
          updatedAt: claimedAt,
        },
        update: {
          status: ProviderCommandStatus.IN_FLIGHT,
          attempts: { increment: 1 },
          maxAttempts: 1,
          executionRevision: connection.executionRevision,
          lastError: null,
          lastErrorAt: null,
          nextAttemptAt: null,
          respondedAt: null,
          payload: { text: answerText, reviewId: id, via: 'live' },
          requestedBy: user.sub,
          updatedAt: claimedAt,
        },
      });
      return { completedAt: null, commandId: command.id };
    });
    if (claim.completedAt) {
      return {
        ok: true,
        connectionId: connection.id,
        externalId: id,
        answeredAt: claim.completedAt.toISOString(),
        length: answerText.length,
      };
    }
    try {
      // Recheck immediately before dispatch; the production transport also
      // checks the current revision, credential and module grant.
      await this.killSwitch.assert(
        { tenantId: user.tenantId, connectionId: connection.id },
        'COMMAND_PROVIDER',
      );
      const result = await adapter.answerReview(
        context,
        id,
        answerText,
        undefined,
        {
          partnerValidatesLength: true,
        },
      );
      if (result?.ok !== true) {
        throw new IntegrationAdapterError(
          'IFOOD_REVIEW_LIVE_OUTCOME_UNKNOWN',
          'O iFood nao confirmou a publicacao. Consulte o detalhe antes de tentar novamente.',
        );
      }
    } catch (error: unknown) {
      const status =
        error instanceof IntegrationAdapterError ? error.httpStatus : undefined;
      const refused =
        (typeof status === 'number' &&
          status >= 400 &&
          status < 500 &&
          status !== 408) ||
        error instanceof ConflictException ||
        (error &&
          typeof error === 'object' &&
          'neverDispatched' in error &&
          error.neverDispatched === true);
      try {
        await this.prisma.providerCommandJournal.updateMany({
          where: {
            tenantId: user.tenantId,
            id: claim.commandId,
            status: ProviderCommandStatus.IN_FLIGHT,
            updatedAt: claimedAt,
          },
          data: {
            status: refused
              ? ProviderCommandStatus.REJECTED
              : ProviderCommandStatus.FAILED,
            lastError: refused
              ? reviewErrorCode(error)
              : 'IFOOD_REVIEW_LIVE_OUTCOME_UNKNOWN',
            lastErrorAt: new Date(),
            nextAttemptAt: null,
          },
        });
      } catch {
        this.logger.warn(
          'Falha ao registrar o resultado de uma resposta ao vivo.',
        );
      }
      if (!refused) {
        throw new BadGatewayException({
          code: 'CHANNEL_REVIEW_OUTCOME_UNKNOWN',
          message:
            'Nao foi possivel confirmar a publicacao. Consulte a avaliacao no iFood antes de tentar novamente.',
        });
      }
      throw liveHttpError(error);
    }

    const answeredAt = new Date();
    // The receipt existed before the request. Local recording failure cannot
    // undo a confirmed publication and must never cause an automatic resend.
    try {
      await this.prisma.$transaction(async (tx) => {
        const saved = await tx.providerCommandJournal.updateMany({
          where: {
            tenantId: user.tenantId,
            id: claim.commandId,
            status: ProviderCommandStatus.IN_FLIGHT,
            updatedAt: claimedAt,
          },
          data: {
            status: ProviderCommandStatus.SUCCEEDED,
            lastError: null,
            nextAttemptAt: null,
            respondedAt: answeredAt,
          },
        });
        if (saved.count !== 1) return;
        await tx.channelReview.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            connectionId: connection.id,
            externalId: id,
          },
          data: {
            answered: true,
            answerText,
            answeredAt,
            answeredByUserId: user.sub,
          },
        });
      });
      await this.audit.create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'channel.review.answered',
        entity: 'ChannelReview',
        entityId: id,
        after: { answerText, externalId: id },
        metadata: { connectionId: connection.id, via: 'live' },
      });
    } catch {
      this.logger.warn(
        'Resposta publicada no iFood; registro local requer conciliacao.',
      );
    }
    return {
      ok: true,
      connectionId: connection.id,
      externalId: id,
      answeredAt: answeredAt.toISOString(),
      length: answerText.length,
    };
  }

  /** Confirma somente o recibo cujo texto foi comprovado pelo parceiro. */
  private async reconcileLiveReceipt(
    connection: SyncableConnection,
    item: PartnerReviewItem,
  ): Promise<void> {
    const confirmedText = item.answer?.text?.trim();
    if (!confirmedText) return;
    try {
      const receipt = await this.prisma.providerCommandJournal.findFirst({
        where: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          merchantRef: merchantRefFromConfig(connection.config, connection.id),
          externalId: item.id,
          type: ProviderCommandType.ANSWER_REVIEW,
          status: {
            in: [ProviderCommandStatus.IN_FLIGHT, ProviderCommandStatus.FAILED],
          },
        },
        select: { id: true, payload: true, status: true, updatedAt: true },
      });
      if (
        !receipt ||
        !isLiveReviewCommand(receipt.payload) ||
        receipt.payload.text !== confirmedText
      )
        return;
      // A positive partner read proves this exact publication. A missing or
      // different answer proves nothing about the uncertain POST: never requeue.
      await this.prisma.providerCommandJournal.updateMany({
        where: {
          tenantId: connection.tenantId,
          id: receipt.id,
          status: receipt.status,
          updatedAt: receipt.updatedAt,
        },
        data: {
          status: ProviderCommandStatus.SUCCEEDED,
          lastError: null,
          lastErrorAt: null,
          nextAttemptAt: null,
          respondedAt: new Date(),
        },
      });
    } catch {
      this.logger.warn(
        'Resposta confirmada no iFood; recibo local ainda requer conciliacao.',
      );
    }
  }

  /** A conexao iFood viva da filial (ou a pedida) e o adaptador dela. */
  private async liveConnection(
    user: JwtPayload,
    connectionId?: string,
    connectionPublicId?: string,
  ) {
    const branchId = requireBranch(user);
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        provider: 'ifood',
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
        ...(connectionId ? { id: connectionId } : {}),
        ...(connectionPublicId ? { publicId: connectionPublicId } : {}),
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        provider: true,
        adapterVersion: true,
        executionRevision: true,
        mode: true,
        secretRef: true,
        config: true,
      },
    });
    if (!connection) {
      throw new NotFoundException({
        code: 'CHANNEL_REVIEW_NO_CONNECTION',
        message: 'Nenhuma conexao iFood ativa nesta filial.',
      });
    }
    let adapter: IfoodReviewCapable;
    try {
      adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      );
    } catch {
      throw new BadGatewayException({
        code: 'ADAPTER_UNAVAILABLE',
        message: 'O adaptador desta conexao nao esta disponivel.',
      });
    }
    return {
      connection,
      adapter,
      context: this.connections.context(connection),
    };
  }

  /**
   * Espelha o que a consulta ao vivo leu e devolve `externalId -> id local`.
   * Falha por item e engolida: o espelho e efeito colateral, a resposta da
   * tela e o que o parceiro devolveu.
   */
  private async mirrorLiveItems(
    connection: SyncableConnection,
    items: readonly PartnerReviewItem[],
  ): Promise<Map<string, string>> {
    const externalIds: string[] = [];
    for (const item of items) {
      const normalized = normalizePartnerReview(item);
      if (!normalized) continue;
      externalIds.push(normalized.externalId);
      try {
        await this.upsertReview(connection, normalized);
      } catch (error) {
        this.noteSkip(connection.id, reviewErrorCode(error));
      }
    }
    const result = new Map<string, string>();
    if (externalIds.length === 0) return result;
    try {
      const rows = await this.prisma.channelReview.findMany({
        where: {
          tenantId: connection.tenantId,
          connectionId: connection.id,
          externalId: { in: externalIds },
        },
        select: { id: true, externalId: true },
      });
      for (const row of rows) result.set(row.externalId, row.id);
    } catch {
      /* sem id local a tela so nao oferece o atalho para o espelho */
    }
    return result;
  }
}

type NormalizedReview = {
  externalId: string;
  orderId: string | null;
  rating: number | null;
  comment: string | null;
  customerName: string | null;
  publishedAt: Date | null;
  partnerAnswerText: string | null;
  partnerAnsweredAt: Date | null;
  payload: Prisma.InputJsonValue;
};

/**
 * Item cru do parceiro -> linha do espelho. Tolerante por contrato: item sem
 * `id` e descartado (sem chave nao ha upsert), e cada campo ausente vira null
 * — null aqui significa "o parceiro nao falou disso", nunca zero.
 */
export function normalizePartnerReview(raw: unknown): NormalizedReview | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  const externalId = text(entry.id, 191);
  if (!externalId) return null;

  const answer =
    entry.answer &&
    typeof entry.answer === 'object' &&
    !Array.isArray(entry.answer)
      ? (entry.answer as Record<string, unknown>)
      : null;
  const partnerAnswerText = answer
    ? text(answer.text, IFOOD_REVIEW_ANSWER_MAX_LENGTH)
    : null;

  // `order.id` do Review v2 cobre o adapter que ainda nao achata `orderId`.
  const order =
    entry.order &&
    typeof entry.order === 'object' &&
    !Array.isArray(entry.order)
      ? (entry.order as Record<string, unknown>)
      : null;

  return {
    externalId,
    orderId: text(entry.orderId, 191) ?? (order ? text(order.id, 191) : null),
    rating: rating(entry.rating),
    comment: text(entry.comment, 4_000),
    customerName: text(entry.customerName, 191),
    publishedAt: dateOrNull(entry.createdAt),
    partnerAnswerText,
    partnerAnsweredAt: answer ? dateOrNull(answer.createdAt) : null,
    // `raw` e o objeto CRU do parceiro que o adapter preserva de proposito: o
    // shape dos campos de avaliacao ainda NAO esta confirmado (loja de teste
    // com zero avaliacoes), e guardar o cru e o que permite ajustar o parser
    // depois com evidencia em vez de perder o dado para sempre.
    payload: JSON.parse(
      JSON.stringify(
        entry.raw && typeof entry.raw === 'object' && !Array.isArray(entry.raw)
          ? entry.raw
          : entry,
      ),
    ) as Prisma.InputJsonValue,
  };
}

/**
 * Resumo cru -> resumo tipado. Qualquer coisa ilegivel vira
 * `{unavailable:true}`: um resumo com media inventada e pior que resumo nenhum.
 */
export function normalizePartnerSummary(
  raw: unknown,
): PartnerReviewSummary | PartnerUnavailable {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { unavailable: true, reason: 'REVIEW_SUMMARY_MALFORMED' };
  }
  const entry = raw as Record<string, unknown>;
  if (entry.unavailable === true) {
    return {
      unavailable: true,
      reason: text(entry.reason, 120) ?? 'REVIEW_SUMMARY_UNAVAILABLE',
    };
  }
  const average = finiteNumber(entry.average);
  const count = safeCount(entry.count);
  const distribution = normalizeDistribution(entry.distribution);
  // `validReviewsCount` do parceiro: o adapter entrega como `validCount`; o
  // nome cru fica de reserva para um adapter que ainda nao normaliza.
  const validCount = safeCount(entry.validCount ?? entry.validReviewsCount);
  if (
    average === null &&
    count === null &&
    distribution === null &&
    validCount === null
  ) {
    return { unavailable: true, reason: 'REVIEW_SUMMARY_EMPTY' };
  }
  // So entra quando o parceiro falou dele: ausente nao e zero.
  return {
    average,
    count,
    distribution,
    ...(validCount !== null ? { validCount } : {}),
  };
}

function normalizeDistribution(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = safeCount(value);
    // Zero e valor REAL aqui (nenhuma nota 1 e uma informacao boa) — so o
    // ilegivel e descartado.
    if (parsed === null) continue;
    out[key.slice(0, 32)] = parsed;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Soma resumos de conexoes diferentes da MESMA filial.
 *
 * A media so existe quando TODAS as partes trazem media e quantidade — sem a
 * quantidade nao da para ponderar, e a media das medias mentiria a favor da
 * conexao com menos avaliacoes.
 */
export function mergeSummaries(
  parts: readonly PartnerReviewSummary[],
): ChannelReviewSummary | null {
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];

  let count: number | null = null;
  for (const part of parts) {
    if (part.count === null) {
      count = null;
      break;
    }
    count = (count ?? 0) + part.count;
  }

  let distribution: Record<string, number> | null = null;
  if (parts.every((part) => part.distribution !== null)) {
    distribution = {};
    for (const part of parts) {
      for (const [key, value] of Object.entries(part.distribution ?? {})) {
        distribution[key] = (distribution[key] ?? 0) + value;
      }
    }
  }

  let average: number | null = null;
  if (
    count !== null &&
    count > 0 &&
    parts.every((part) => part.average !== null && part.count !== null)
  ) {
    const weighted = parts.reduce(
      (total, part) => total + (part.average ?? 0) * (part.count ?? 0),
      0,
    );
    average = Math.round((weighted / count) * 100) / 100;
  }

  // Validas so somam quando TODAS as partes trazem o numero: somar so as que
  // trazem apresentaria uma parte como o total da filial.
  const validCount = parts.every((part) => typeof part.validCount === 'number')
    ? parts.reduce((total, part) => total + (part.validCount ?? 0), 0)
    : null;

  return {
    average,
    count,
    distribution,
    ...(validCount !== null ? { validCount } : {}),
  };
}

/**
 * O envio terminou de um jeito que deixa a avaliacao SEM resposta publicada?
 *
 * Sao os tres estados finais de fracasso do diario. NOT_ANSWERABLE e
 * ALREADY_ANSWERED nao entram: o parceiro ja disse que reenviar nao muda nada.
 * `null` (nunca houve comando) NAO entra: uma avaliacao marcada como respondida sem comando e a
 * que ja veio respondida do parceiro, e mandar uma segunda resposta seria
 * recusada por ele — 409 continua sendo a resposta certa.
 */
export function isRecoverableDelivery(
  delivery: ChannelReviewAnswerDelivery | null,
): boolean {
  return (
    delivery === 'REJECTED' || delivery === 'FAILED' || delivery === 'ABANDONED'
  );
}

/**
 * Estado de envio a partir da LINHA do diario (status + ultimo erro).
 *
 * REJECTED com `IFOOD_REVIEW_ALREADY_ANSWERED` no `lastError` NAO e recusa
 * recuperavel: o parceiro ja tem resposta publicada e o POST repetido so
 * voltaria 409. Vira `ALREADY_ANSWERED` — estado final de "respondida" que a
 * tela mostra sem formulario e que `answer()` recusa com 409 em vez de
 * aceitar um reenvio. O diario em si nao muda (a prova do 409 fica la).
 *
 * REJECTED com `IFOOD_REVIEW_STATUS_NOT_ANSWERABLE` vira `NOT_ANSWERABLE`:
 * tambem final (o estado da avaliacao no iFood nao aceita resposta), mas NAO
 * e "respondida" — sao respostas diferentes para o dono.
 */
export function deliveryFromCommand(command: {
  status: ProviderCommandStatus;
  lastError: string | null;
}): ChannelReviewAnswerDelivery {
  if (
    command.status === ProviderCommandStatus.REJECTED &&
    typeof command.lastError === 'string'
  ) {
    if (
      command.lastError.startsWith(REVIEW_STATUS_NOT_ANSWERABLE_ERROR_PREFIX)
    ) {
      return 'NOT_ANSWERABLE';
    }
    if (command.lastError.startsWith(REVIEW_ALREADY_ANSWERED_ERROR_PREFIX)) {
      return 'ALREADY_ANSWERED';
    }
  }
  return deliveryFromCommandStatus(command.status);
}

export function deliveryFromCommandStatus(
  status: ProviderCommandStatus,
): ChannelReviewAnswerDelivery {
  switch (status) {
    case ProviderCommandStatus.SUCCEEDED:
      return 'SENT';
    case ProviderCommandStatus.IN_FLIGHT:
      return 'IN_FLIGHT';
    case ProviderCommandStatus.REJECTED:
      return 'REJECTED';
    case ProviderCommandStatus.FAILED:
      return 'FAILED';
    case ProviderCommandStatus.ABANDONED:
      return 'ABANDONED';
    default:
      return 'PENDING';
  }
}

function merchantRefFromConfig(
  config: Prisma.JsonValue | null,
  connectionId: string,
): string {
  const source =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)
      : {};
  return typeof source.merchantId === 'string' && source.merchantId.trim()
    ? source.merchantId.trim()
    : connectionId;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * Nota: inteiro 0..5. Fora disso e null — uma nota impossivel escrita como se
 * fosse real distorceria qualquer leitura da tela.
 */
function rating(value: unknown): number | null {
  const parsed = finiteNumber(value);
  if (parsed === null) return null;
  const rounded = Math.round(parsed);
  return rounded >= 0 && rounded <= 5 ? rounded : null;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function safeCount(value: unknown): number | null {
  const parsed = finiteNumber(value);
  if (parsed === null) return null;
  const rounded = Math.round(parsed);
  return rounded >= 0 ? rounded : null;
}

function dateOrNull(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

/**
 * P2002 do Prisma: a linha ja existe pelo indice unico.
 *
 * Comparacao pelo codigo e nao por `instanceof`: o cliente Prisma e
 * regenerado e o teste usa duplo (mock), onde a classe real nao existe.
 */
export function isUniqueViolation(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function reviewErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String(error.code).slice(0, 120);
    if (code) return code;
  }
  return 'CHANNEL_REVIEW_SYNC_FAILED';
}

function requireBranch(user: JwtPayload): string {
  if (!user.branchId) {
    throw new BadRequestException('Usuario sem filial ativa.');
  }
  return user.branchId;
}

/** ISO do parceiro -> Date; ilegivel vira null, nunca "agora" por acidente. */
function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** O nosso lado da avaliacao, no shape que a rota do parceiro devolve. */
function mirrorOf(review: {
  id: string;
  answered: boolean;
  answerText: string | null;
  answeredAt: Date | null;
  answeredByUserId: string | null;
}): ChannelReviewPartnerView['mirror'] {
  return {
    id: review.id,
    answered: review.answered,
    answerText: review.answerText,
    answeredAt: review.answeredAt?.toISOString() ?? null,
    answeredByUserId: review.answeredByUserId,
  };
}

/**
 * Item do parceiro -> item da consulta ao vivo.
 *
 * Os campos do Review v2 (status, replies, version...) vem do adapter; quando
 * ele ainda nao os le, a tela recebe null/[] — "o parceiro nao mandou", nunca
 * um valor plausivel inventado aqui.
 */
function liveItemOf(
  item: PartnerReviewItem,
  mirrorIds: ReadonlyMap<string, string>,
): ChannelReviewLiveItem {
  const replies = liveReplies(item.replies);
  const order = liveOrder(item.order);
  // A resposta da loja: a do adapter, ou a ULTIMA resposta MERCHANT da
  // conversa (a edicao dentro dos 10 minutos vira uma resposta nova).
  const merchantReply = [...replies]
    .reverse()
    .find((reply) => reply.from?.toUpperCase() === 'MERCHANT');
  const adapterAnswerText = item.answer?.text?.trim() || null;
  const answerText = adapterAnswerText ?? (merchantReply?.text.trim() || null);
  const answerCreatedAt = adapterAnswerText
    ? (item.answer?.createdAt ?? null)
    : (merchantReply?.createdAt ?? null);
  const status = liveString(item.status);
  return {
    externalId: item.id,
    mirrorId: mirrorIds.get(item.id) ?? null,
    rating: typeof item.rating === 'number' ? item.rating : null,
    comment: item.comment ?? null,
    customerName: item.customerName ?? null,
    orderId: item.orderId ?? order?.id ?? null,
    createdAt: item.createdAt ?? null,
    answered:
      item.answered === true || answerText !== null || status === 'REPLIED',
    answer: answerText
      ? { text: answerText, createdAt: answerCreatedAt }
      : null,
    status,
    visibility: liveString(item.visibility),
    version: liveString(item.version),
    replies,
    order,
    questions: liveQuestions(item.questions),
    surveyId: liveString(item.surveyId),
  };
}

/** Texto curto do parceiro: string nao vazia ou numero; o resto vira null. */
function liveString(value: unknown): string | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 191) : null;
}

function liveRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** `replies[]` -> so as entradas com texto; `from`/`createdAt` crus. */
function liveReplies(raw: unknown): ChannelReviewReply[] {
  if (!Array.isArray(raw)) return [];
  const replies: ChannelReviewReply[] = [];
  for (const entry of raw) {
    const reply = liveRecord(entry);
    if (!reply || typeof reply.text !== 'string') continue;
    replies.push({
      text: reply.text.slice(0, REVIEW_LIVE_ANSWER_HARD_MAX),
      from: liveString(reply.from),
      createdAt: liveString(reply.createdAt),
    });
  }
  return replies;
}

function liveOrder(raw: unknown): ChannelReviewOrderRef | null {
  const order = liveRecord(raw);
  if (!order) return null;
  const ref = {
    id: liveString(order.id),
    shortId: liveString(order.shortId),
    createdAt: liveString(order.createdAt),
  };
  return ref.id === null && ref.shortId === null && ref.createdAt === null
    ? null
    : ref;
}

function liveQuestions(raw: unknown): ChannelReviewQuestion[] {
  if (!Array.isArray(raw)) return [];
  const questions: ChannelReviewQuestion[] = [];
  for (const entry of raw) {
    const question = liveRecord(entry);
    if (!question) continue;
    const answers = Array.isArray(question.answers) ? question.answers : [];
    questions.push({
      id: liveString(question.id),
      type: liveString(question.type),
      title: liveString(question.title),
      answers: answers
        .map((answer) => liveRecord(answer))
        .filter((answer): answer is Record<string, unknown> => answer !== null)
        .map((answer) => ({
          id: liveString(answer.id),
          title: liveString(answer.title),
        })),
    });
  }
  return questions;
}

/**
 * Erro do adaptador -> erro HTTP da consulta ao vivo.
 *
 * Corpo: `{ code, partnerCode, message, partnerStatus }`. `code` e o NOSSO
 * (estavel, a tela traduz), `partnerCode` e o codigo do adaptador e `message`
 * carrega o texto DO PARCEIRO. Na homologacao a recusa do iFood e a resposta
 * que o avaliador quer ver — "pageSize must be <= 50", o 409 do estado, o 400
 * do texto —, nunca um "erro generico".
 *
 * O 409 do ESTADO (so NOT_REPLIED aceita resposta) tem codigo proprio,
 * separado do "ja respondida": sao recusas diferentes para o dono.
 */
export function liveHttpError(error: unknown): HttpException {
  if (error instanceof HttpException) return error;
  const partnerCode = reviewErrorCode(error);
  const partnerStatus =
    error instanceof IntegrationAdapterError
      ? (error.httpStatus ?? null)
      : null;
  const message =
    error instanceof Error && error.message
      ? error.message.slice(0, 500)
      : 'Falha ao falar com o iFood.';
  const body = (code: string) => ({
    code,
    partnerCode,
    message,
    partnerStatus,
  });
  switch (partnerCode) {
    case 'IFOOD_REVIEW_NOT_FOUND':
      return new NotFoundException(body('CHANNEL_REVIEW_PARTNER_NOT_FOUND'));
    case 'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE':
      return new HttpException(
        body('CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE'),
        partnerStatus === 422 ? 422 : 409,
      );
    case 'IFOOD_REVIEW_ALREADY_ANSWERED':
      return new ConflictException(body('CHANNEL_REVIEW_ALREADY_ANSWERED'));
    case 'IFOOD_REVIEW_ANSWER_UNPROCESSABLE':
      return new UnprocessableEntityException(
        body('CHANNEL_REVIEW_ANSWER_UNPROCESSABLE'),
      );
  }
  if (partnerStatus === 400) {
    // O teto de pagina do parceiro e um cenario proprio da homologacao.
    return new BadRequestException(
      body(
        /pageSize/i.test(message)
          ? 'CHANNEL_REVIEW_PAGE_SIZE_REJECTED'
          : 'CHANNEL_REVIEW_PARTNER_REJECTED',
      ),
    );
  }
  // Validacao local do adaptador (nada saiu para o parceiro).
  if (
    partnerCode.endsWith('_INVALID') ||
    partnerCode.endsWith('_TOO_SHORT') ||
    partnerCode.endsWith('_TOO_LONG') ||
    partnerCode === 'IFOOD_REVIEW_WINDOW_TOO_OLD'
  ) {
    return new BadRequestException(body(partnerCode));
  }
  return new BadGatewayException(body(partnerCode));
}

function isLiveReviewCommand(
  payload: unknown,
): payload is { via: 'live'; text: string } {
  return Boolean(
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    'via' in payload &&
    payload.via === 'live' &&
    'text' in payload &&
    typeof payload.text === 'string',
  );
}
