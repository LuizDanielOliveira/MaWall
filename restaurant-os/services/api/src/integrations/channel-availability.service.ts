import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import {
  IntegrationConnectionStatus,
  IntegrationEntityType,
  Prisma,
  ProviderCommandType,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * O "86" que ATRAVESSA a porta: produto que esgota aqui para de vender la.
 *
 * O buraco que este servico fecha: `PAUSE_CATALOG_ITEM` / `RESUME_CATALOG_ITEM`
 * existiam no adapter (o PATCH de status de item esta provado contra a API
 * real) e em `supportedCommands`, e NINGUEM os enfileirava. Na pratica: o
 * ingrediente acabava, a blindagem de estoque marcava o produto como
 * indisponivel no cardapio daqui, e o marketplace seguia vendendo o mesmo
 * prato ate alguem republicar o cardapio a mao. O pedido entrava, a cozinha
 * nao tinha o que produzir e a loja pagava cancelamento.
 *
 * ONDE ELE VIVE. Dependencias de proposito minimas (Prisma + auditoria): o
 * servico e registrado como CLASSE em `IntegrationsModule`, `InventoryModule` e
 * `ProductsModule` em vez de exportado/importado, porque `IntegrationsModule`
 * JA importa `InventoryModule` — importar de volta seria ciclo de modulos. O
 * mesmo padrao (e o mesmo motivo) do `BackgroundJobLeaseService`: o estado
 * vive no Postgres, entao uma segunda instancia e inofensiva — a exclusao
 * mutua continua sendo a linha da tabela, nao o objeto.
 *
 * O QUE ELE NAO FAZ. Nao chama o parceiro: escreve no diario de comandos
 * (`ProviderCommandJournal`) DENTRO da mesma transacao que mudou a
 * disponibilidade. Se a transacao do estoque der rollback, o comando
 * desaparece junto — nunca pausamos no iFood um produto que continuou
 * disponivel aqui. Quem entrega e o `drainProviderCommands` do scheduler —
 * na varredura de 5 s, ou AGORA, via `drainNow`, quando o chamador avisa que
 * a transacao fechou (ver o escoamento imediato abaixo).
 */

/**
 * Escoamento IMEDIATO de uma conexao, registrado por quem sabe escoar.
 *
 * A varredura do scheduler roda a cada 5 s; a homologacao do catalogo cobra
 * que pausar/reabrir um item na tela apareca no parceiro em ate 2 s. O
 * `IntegrationSyncService` sabe escoar (adapter, credencial, kill switch), mas
 * este servico nao pode importa-lo: ele e registrado como classe em
 * `InventoryModule`/`ProductsModule`, e arrastar o modulo de sincronizacao
 * para dentro deles seria o ciclo que o comentario acima explica. O registro
 * e de PROCESSO (uma funcao, nao uma injecao) porque ha tres instancias deste
 * servico — uma por modulo — e todas precisam alcancar o MESMO escoador.
 *
 * Sem escoador registrado nada muda: o comando fica no diario e a varredura
 * o entrega, como sempre entregou.
 */
export type ImmediateCommandDrain = (
  connectionId: string,
  tenantId: string,
) => Promise<unknown>;
let immediateDrain: ImmediateCommandDrain | null = null;

export function registerImmediateCommandDrain(
  drain: ImmediateCommandDrain | null,
) {
  immediateDrain = drain;
}

/** Janela e teto do freio de oscilacao — ver `decideCatalogAvailabilityCommand`. */
export const AVAILABILITY_OSCILLATION_WINDOW_MS = 60 * 60_000;
export const AVAILABILITY_OSCILLATION_LIMIT = 6;

/** Quantos comandos recentes bastam para decidir estado atual + oscilacao. */
const AVAILABILITY_HISTORY_TAKE = 20;

/** Conexoes que ainda operam. PAUSED/DRAFT/DISCONNECTED nao recebem comando. */
const LIVE_CONNECTION_STATUSES = [
  IntegrationConnectionStatus.ACTIVE,
  IntegrationConnectionStatus.DEGRADED,
];

export type ChannelAvailabilityScope = { tenantId: string; branchId: string };

/**
 * Por que cada par (produto, conexao) terminou assim.
 *
 * Existe nomeado porque a auditoria recebe o motivo: "nao propagou" sem motivo
 * e indistinguivel de bug quando alguem for investigar por que o item continuou
 * vendendo no parceiro.
 */
export type ChannelAvailabilityDecision =
  | 'ENQUEUED'
  | 'PRODUCTION_GRANT_REQUIRED'
  /** O parceiro ja esta no estado pedido — repetir gastaria cota por nada. */
  | 'ALREADY_IN_STATE'
  /** Muitas viradas na janela: parou de propagar para nao pingar o cliente. */
  | 'OSCILLATION_GUARD'
  /** Vinculo existe, mas o item no parceiro nao carrega o NOSSO codigo. */
  | 'NOT_PUBLISHED_BY_US'
  /**
   * So para preco: a conexao tem preco PROPRIO para este produto
   * (`ProductChannelPrice`), entao o preco da casa mudar nao muda o que a
   * loja de la mostra — nada a enviar.
   */
  | 'CHANNEL_PRICE_OVERRIDES';

export type ChannelAvailabilityOutcome = {
  productId: string;
  connectionId: string;
  decision: ChannelAvailabilityDecision;
  type: ProviderCommandType;
};

export type ChannelAvailabilityResult = {
  enqueued: number;
  outcomes: ChannelAvailabilityOutcome[];
};

/**
 * O mesmo desfecho, para o COMPLEMENTO (03/09/2026).
 *
 * Tipo proprio em vez de reusar `ChannelAvailabilityOutcome` porque o ALVO e
 * outro: quem investiga pergunta "por que 'Adicionar bacon' continuou vendendo
 * no iFood", e a resposta precisa nomear a OPCAO. Um campo `productId`
 * carregando um id de `Modifier` mentiria para quem lesse a auditoria.
 */
export type ChannelOptionAvailabilityOutcome = {
  optionId: string;
  connectionId: string;
  decision: ChannelAvailabilityDecision;
  type: ProviderCommandType;
};

export type ChannelOptionAvailabilityResult = {
  enqueued: number;
  outcomes: ChannelOptionAvailabilityOutcome[];
};

/** O minimo que `drainNow` precisa de um desfecho: a conexao e a decisao. */
type DrainableOutcome = {
  connectionId: string;
  decision: ChannelAvailabilityDecision;
};

const EMPTY_RESULT: ChannelAvailabilityResult = { enqueued: 0, outcomes: [] };
const EMPTY_OPTION_RESULT: ChannelOptionAvailabilityResult = {
  enqueued: 0,
  outcomes: [],
};

type AvailabilityDb = PrismaService | Prisma.TransactionClient;
type CatalogPropagationContext = {
  reason: string;
  actorId?: string | null;
  requestedBy: string;
  catalogBatchId?: string;
};

/** Uma virada anterior do mesmo item, do diario (mais recente primeiro). */
export type CatalogAvailabilityHistoryEntry = {
  type: ProviderCommandType;
  createdAt: Date;
};

export type CatalogAvailabilityDecision =
  | { action: 'ENQUEUE'; attemptEpoch: number }
  | { action: 'SKIP'; reason: 'ALREADY_IN_STATE' | 'OSCILLATION_GUARD' };

/**
 * Decide se a virada de disponibilidade vira comando — e com qual epoca.
 *
 * PURA de proposito: a regra que erra caro (pausar duas vezes, ou NAO pausar
 * porque a chave de idempotencia colidiu com a pausa de ontem) precisa ser
 * testavel sem banco.
 *
 * Tres regras, nesta ordem:
 *
 * 1. ESTADO ATUAL. O estado publicado e o TIPO do ultimo comando de catalogo
 *    deste item. Sem historico o item esta DISPONIVEL — foi assim que ele foi
 *    publicado —, entao um RESUME sem pausa anterior nao enfileira nada. Isto
 *    e o que faz "pausar duas vezes nao gerar dois comandos".
 *
 * 2. OSCILACAO. Estoque que passeia em torno do zero (baixa, ajuste, baixa)
 *    viraria pausa/despausa em loop, e cada virada e uma escrita no catalogo do
 *    parceiro — cota gasta e item piscando no app do cliente. Passado o teto na
 *    janela, o servico PARA de propagar e registra o motivo. O preco e
 *    consciente: um item pode ficar vendendo sem lastro (ou parado com lastro)
 *    ate a janela rolar. O teto e alto o bastante (3 ciclos completos por hora)
 *    para operacao normal nunca encostar nele; quem encosta tem um problema de
 *    estoque, nao de integracao, e a auditoria aponta para ele.
 *
 * 3. EPOCA. A chave de idempotencia do diario deriva de
 *    (conexao, merchant, item, tipo, epoca). Sem a epoca, a SEGUNDA pausa do
 *    mesmo item — semana que vem, depois de um resume — teria a chave da
 *    primeira e o `upsert` a engoliria em silencio: o item ficaria vendendo
 *    esgotado para sempre. A epoca e a CONTAGEM de comandos daquele tipo ja
 *    emitidos para aquele item. O lock da conexao serializa a leitura do
 *    historico e a alocacao da epoca: a segunda virada normal ve o estado
 *    atualizado e nao duplica o comando. Uma sincronizacao explicitamente
 *    solicitada pode gerar nova epoca, sem contornar o limite de oscilacao.
 */
export function decideCatalogAvailabilityCommand(input: {
  /** Do mais recente para o mais antigo. */
  history: CatalogAvailabilityHistoryEntry[];
  desired: ProviderCommandType;
  /** Contagem TOTAL de comandos `desired` ja emitidos para este item. */
  emittedOfDesired: number;
  now: Date;
  /**
   * O que "sem historico" significa. Default `RESUME_CATALOG_ITEM` porque o
   * item nasce DISPONIVEL na publicacao; o "86" do COMPLEMENTO (03/09/2026)
   * precisa passar `RESUME_CATALOG_OPTION` aqui, senao um resume sem pausa
   * anterior compararia contra o tipo do ITEM, nao bateria, e enfileiraria um
   * comando para reabrir o que nunca foi fechado — cota gasta a cada
   * salvamento de complemento ja disponivel.
   */
  resumedType?: ProviderCommandType;
  /** An explicit operator sync may reapply current state; never bypass rate limiting. */
  reapplyCurrentState?: boolean;
}): CatalogAvailabilityDecision {
  const current =
    input.history[0]?.type ??
    input.resumedType ??
    ProviderCommandType.RESUME_CATALOG_ITEM;
  if (current === input.desired && !input.reapplyCurrentState) {
    return { action: 'SKIP', reason: 'ALREADY_IN_STATE' };
  }

  const since = new Date(
    input.now.getTime() - AVAILABILITY_OSCILLATION_WINDOW_MS,
  );
  const recent = input.history.filter(
    (entry) => entry.createdAt >= since,
  ).length;
  if (recent >= AVAILABILITY_OSCILLATION_LIMIT) {
    return { action: 'SKIP', reason: 'OSCILLATION_GUARD' };
  }

  return { action: 'ENQUEUE', attemptEpoch: input.emittedOfDesired };
}

/**
 * `merchantId` do config da conexao, com o id da conexao como reserva.
 *
 * Copia local (como em `channel-reviews.service.ts`) e nao import: este servico
 * e registrado tambem em `InventoryModule`/`ProductsModule` e importar
 * `integration-sync.service.ts` arrastaria o modulo de sincronizacao inteiro
 * para dentro deles.
 */
function merchantRefFromConfig(config: unknown, connectionId: string): string {
  const source = (config ?? {}) as Record<string, unknown>;
  return typeof source.merchantId === 'string' && source.merchantId.trim()
    ? source.merchantId.trim()
    : connectionId;
}

@Injectable()
export class ChannelAvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    // OPCIONAL: em `InventoryModule`/`ProductsModule` a auditoria vem do
    // AuditModule (@Global), mas um spec que construa o servico com um
    // argumento so continua valido — e propagacao sem trilha e melhor que
    // propagacao que nao acontece.
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private catalogWritesEnabled() {
    if (
      (this.config?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production'
    )
      return resolveReleaseCapabilitiesFrom(
        (key) => this.config?.get(key) ?? process.env[key],
      ).IFOOD_MANAGEMENT_ENABLED;
    return this.config
      ? resolveReleaseCapabilitiesFrom((key) => this.config?.get(key))
          .INTEGRATION_WRITES_ENABLED
      : process.env.INTEGRATION_WRITES_ENABLED !== 'false';
  }

  /**
   * All catalog writers take the connection lock before allocating journal
   * sequence/epoch. Lock the branch's connections in one order, including
   * repeated calls inside a product bulk transaction with different mappings.
   * The INSERT trigger's FOR SHARE is too late: defaults already allocated
   * sequence before that trigger can wait for a publication reservation.
   */
  private async lockCatalogConnections(
    db: Prisma.TransactionClient,
    scope: ChannelAvailabilityScope,
  ): Promise<string[]> {
    const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "IntegrationConnection"
      WHERE "tenantId"=${scope.tenantId} AND "branchId"=${scope.branchId}
      ORDER BY "id" FOR UPDATE
    `);
    return rows.map((row) => row.id);
  }

  private inCatalogTransaction<T>(
    db: AvailabilityDb,
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    // Prisma 7 can expose $transaction on tx clients as a savepoint. Execute
    // the callback exactly once; recursively calling the public entry would
    // keep opening savepoints. PrismaService reuses an ambient HTTP tx.
    const client = db as PrismaService;
    return typeof client.$transaction === 'function'
      ? client.$transaction(operation)
      : operation(db);
  }

  /** Queue precondition only. The HTTP boundary rechecks credential HMAC and
   * grant expiration/revocation immediately before every provider request. */
  private async productionMappingAuthorized(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    mapping: {
      connectionId: string;
      executionRevision: number;
      connection: {
        config: unknown;
        provider: string;
        adapterVersion: number;
        executionRevision: number;
      };
    },
  ) {
    if (
      (this.config?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) !==
      'production'
    )
      return true;
    if (
      mapping.connection.provider !== 'ifood' ||
      mapping.executionRevision !== mapping.connection.executionRevision
    )
      return false;
    return Boolean(
      await db.integrationProductionGrant.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: mapping.connectionId,
          provider: 'ifood',
          module: 'CATALOG',
          revokedAt: null,
          expiresAt: { gt: new Date() },
          executionRevision: mapping.connection.executionRevision,
          adapterVersion: mapping.connection.adapterVersion,
          merchantId: merchantRefFromConfig(
            mapping.connection.config,
            mapping.connectionId,
          ),
        },
        select: { id: true },
      }),
    );
  }

  /**
   * Propaga a disponibilidade LOCAL destes produtos para os canais que os
   * publicaram.
   *
   * `db` e a transacao de quem mudou a disponibilidade (estoque, tela de
   * produto): o comando nasce atomico com a causa. Passar o PrismaService
   * tambem funciona para quem nao esta em transacao.
   *
   * Produto sem vinculo de canal nao faz NADA — nem consulta a mais, nem linha
   * de auditoria: o caso normal de um restaurante e ter mais cardapio do que
   * catalogo publicado, e auditar cada prato local a cada baixa de estoque
   * afogaria a trilha.
   */
  async propagate(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    productIds: string[],
    available: boolean,
    context: CatalogPropagationContext,
  ): Promise<ChannelAvailabilityResult> {
    return this.inCatalogTransaction(db, (tx) =>
      this.propagateWithin(tx, scope, productIds, available, context),
    );
  }

  private async propagateWithin(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    productIds: string[],
    available: boolean,
    context: {
      /** Por que a disponibilidade mudou (vai integro para a auditoria). */
      reason: string;
      actorId?: string | null;
      /** Quem pediu, para o diario: 'estoque-sem-lastro', 'cardapio', ... */
      requestedBy: string;
      /** Server-generated identity of a single atomic product bulk mutation. */
      catalogBatchId?: string;
    },
  ): Promise<ChannelAvailabilityResult> {
    if (!this.catalogWritesEnabled()) return EMPTY_RESULT;
    const uniqueIds = [...new Set(productIds.filter((id) => Boolean(id)))];
    if (uniqueIds.length === 0) return EMPTY_RESULT;
    const connectionIds = await this.lockCatalogConnections(db, scope);
    if (!connectionIds.length) return EMPTY_RESULT;

    const desired = available
      ? ProviderCommandType.RESUME_CATALOG_ITEM
      : ProviderCommandType.PAUSE_CATALOG_ITEM;

    // Publicacao = vinculo ATIVO de PRODUTO com uma conexao viva. E a mesma
    // leitura que o diagnostico cardapio x estoque ja faz — o vinculo e a
    // unica fonte de "quais canais tem este produto".
    const mappings = await db.integrationMapping.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: { in: connectionIds },
        externalEntityType: IntegrationEntityType.PRODUCT,
        localEntityType: 'Product',
        localEntityId: { in: uniqueIds },
        archivedAt: null,
        connection: { status: { in: LIVE_CONNECTION_STATUSES } },
      },
      select: {
        connectionId: true,
        externalId: true,
        localEntityId: true,
        executionRevision: true,
        connection: {
          select: {
            config: true,
            provider: true,
            adapterVersion: true,
            executionRevision: true,
          },
        },
      },
    });
    if (mappings.length === 0) return EMPTY_RESULT;

    const now = new Date();
    const outcomes: ChannelAvailabilityOutcome[] = [];
    let enqueued = 0;

    for (const mapping of mappings) {
      const productId = mapping.localEntityId;
      const base = {
        productId,
        connectionId: mapping.connectionId,
        type: desired,
      };
      if (!(await this.productionMappingAuthorized(db, scope, mapping))) {
        outcomes.push({ ...base, decision: 'PRODUCTION_GRANT_REQUIRED' });
        continue;
      }

      // O comando carrega o NOSSO id de produto, porque e ele que a publicacao
      // gravou como `externalCode` no item do parceiro (e e por `externalCode`
      // que o adapter acha o item para o PATCH de status). Vinculo cujo
      // `externalId` NAO e o nosso id e mapeamento manual contra o codigo do
      // parceiro: o item existe la, mas nao foi publicado por nos e o PATCH nao
      // teria como encontra-lo. Enfileirar produziria um comando condenado a
      // `IFOOD_ITEM_NOT_IN_CATALOG` a cada 86 — ruido, nao protecao.
      if (mapping.externalId !== productId) {
        outcomes.push({ ...base, decision: 'NOT_PUBLISHED_BY_US' });
        continue;
      }

      const [history, emittedOfDesired] = await Promise.all([
        db.providerCommandJournal.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            connectionId: mapping.connectionId,
            externalId: productId,
            type: {
              in: [
                ProviderCommandType.PAUSE_CATALOG_ITEM,
                ProviderCommandType.RESUME_CATALOG_ITEM,
              ],
            },
          },
          // Transaction start times can precede lock acquisition. Sequence
          // records the serialized enqueue order; timestamps only rate-limit.
          orderBy: { sequence: 'desc' },
          take: AVAILABILITY_HISTORY_TAKE,
          select: { type: true, createdAt: true },
        }),
        // Contagem EXATA (e nao derivada do historico truncado): a epoca errada
        // colide com a chave de um comando antigo e o upsert engole a virada.
        db.providerCommandJournal.count({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            connectionId: mapping.connectionId,
            externalId: productId,
            type: desired,
          },
        }),
      ]);

      const decision = decideCatalogAvailabilityCommand({
        history,
        desired,
        emittedOfDesired,
        now,
      });
      if (decision.action === 'SKIP') {
        outcomes.push({ ...base, decision: decision.reason });
        continue;
      }

      const merchantRef = merchantRefFromConfig(
        mapping.connection.config,
        mapping.connectionId,
      );
      const idempotencyKey = deriveCommandIdempotencyKey({
        connectionId: mapping.connectionId,
        merchantRef,
        externalId: productId,
        type: desired,
        attemptEpoch: decision.attemptEpoch,
      });
      await db.providerCommandJournal.upsert({
        where: {
          connectionId_idempotencyKey: {
            connectionId: mapping.connectionId,
            idempotencyKey,
          },
        },
        create: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: mapping.connectionId,
          executionRevision: mapping.connection.executionRevision,
          merchantRef,
          // Para comando de CATALOGO o "pedido externo" e o ITEM: e o nosso id
          // de produto que viaja, exatamente como o adapter o espera.
          externalId: productId,
          type: desired,
          idempotencyKey,
          payload: {
            reason: context.reason,
            ...(context.catalogBatchId
              ? { catalogBatchId: context.catalogBatchId }
              : {}),
          },
          requestedBy: context.requestedBy,
        },
        // Corrida entre dois caminhos que decidiram a mesma virada: quem chegou
        // primeiro venceu, e o upsert vazio nao reabre comando ja respondido.
        update: {},
      });
      enqueued += 1;
      outcomes.push({ ...base, decision: 'ENQUEUED' });
    }

    await this.auditOutcomes(db, scope, outcomes, available, context);
    return { enqueued, outcomes };
  }

  /**
   * Propaga o PRECO DA CASA de um produto para os canais que o publicaram
   * SEM preco proprio (checklist Catalog: mudanca de preco reflete na loja
   * sem republicar o cardapio).
   *
   * O preco publicado e `channelPrice ?? priceCents` (mesma regra do
   * planejador da publicacao): conexao com `ProductChannelPrice` continua
   * mostrando o preco dela e NAO recebe comando. Cada mudanca e uma epoca
   * nova na chave de idempotencia (contagem exata dos comandos de preco ja
   * emitidos para o par produto x conexao): dois salvamentos seguidos viram
   * dois comandos, e o ultimo vence no parceiro porque o PATCH e absoluto.
   *
   * Mesmo contrato de `propagate`: `db` e a transacao de quem mudou o preco,
   * produto sem vinculo nao faz nada (nem auditoria), e o chamador chama
   * `drainNow` DEPOIS do commit.
   */
  async propagatePrice(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    productId: string,
    priceCents: number,
    context: CatalogPropagationContext,
  ): Promise<ChannelAvailabilityResult> {
    return this.inCatalogTransaction(db, (tx) =>
      this.propagatePriceWithin(tx, scope, productId, priceCents, context),
    );
  }

  private async propagatePriceWithin(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    productId: string,
    priceCents: number,
    context: {
      reason: string;
      actorId?: string | null;
      requestedBy: string;
      catalogBatchId?: string;
    },
  ): Promise<ChannelAvailabilityResult> {
    if (!this.catalogWritesEnabled()) return EMPTY_RESULT;
    if (!productId || !Number.isSafeInteger(priceCents) || priceCents < 0) {
      return EMPTY_RESULT;
    }
    const connectionIds = await this.lockCatalogConnections(db, scope);
    if (!connectionIds.length) return EMPTY_RESULT;
    const type = 'UPDATE_CATALOG_ITEM_PRICE' as ProviderCommandType;
    const mappings = await db.integrationMapping.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: { in: connectionIds },
        externalEntityType: IntegrationEntityType.PRODUCT,
        localEntityType: 'Product',
        localEntityId: productId,
        archivedAt: null,
        connection: { status: { in: LIVE_CONNECTION_STATUSES } },
      },
      select: {
        connectionId: true,
        externalId: true,
        localEntityId: true,
        executionRevision: true,
        connection: {
          select: {
            config: true,
            provider: true,
            adapterVersion: true,
            executionRevision: true,
          },
        },
      },
    });
    if (mappings.length === 0) return EMPTY_RESULT;

    const overrides = await db.productChannelPrice.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        productId,
        connectionId: { in: mappings.map((mapping) => mapping.connectionId) },
      },
      select: { connectionId: true },
    });
    const overridden = new Set(overrides.map((row) => row.connectionId));

    const outcomes: ChannelAvailabilityOutcome[] = [];
    let enqueued = 0;
    for (const mapping of mappings) {
      const base = { productId, connectionId: mapping.connectionId, type };
      if (!(await this.productionMappingAuthorized(db, scope, mapping))) {
        outcomes.push({ ...base, decision: 'PRODUCTION_GRANT_REQUIRED' });
        continue;
      }
      // Mesmo criterio da pausa: so o que NOS publicamos tem `externalCode`
      // igual ao nosso id, e e por ele que o adapter acha o item la.
      if (mapping.externalId !== productId) {
        outcomes.push({ ...base, decision: 'NOT_PUBLISHED_BY_US' });
        continue;
      }
      if (overridden.has(mapping.connectionId)) {
        outcomes.push({ ...base, decision: 'CHANNEL_PRICE_OVERRIDES' });
        continue;
      }
      const attemptEpoch = await db.providerCommandJournal.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: mapping.connectionId,
          externalId: productId,
          type,
        },
      });
      const merchantRef = merchantRefFromConfig(
        mapping.connection.config,
        mapping.connectionId,
      );
      const idempotencyKey = deriveCommandIdempotencyKey({
        connectionId: mapping.connectionId,
        merchantRef,
        externalId: productId,
        type,
        attemptEpoch,
      });
      await db.providerCommandJournal.upsert({
        where: {
          connectionId_idempotencyKey: {
            connectionId: mapping.connectionId,
            idempotencyKey,
          },
        },
        create: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: mapping.connectionId,
          executionRevision: mapping.connection.executionRevision,
          merchantRef,
          externalId: productId,
          type,
          idempotencyKey,
          payload: {
            priceCents,
            reason: context.reason,
            ...(context.catalogBatchId
              ? { catalogBatchId: context.catalogBatchId }
              : {}),
          },
          requestedBy: context.requestedBy,
        },
        update: {},
      });
      enqueued += 1;
      outcomes.push({ ...base, decision: 'ENQUEUED' });
    }

    if (this.audit && outcomes.length > 0) {
      await this.audit.createWithin(db, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: context.actorId ?? null,
        action: 'channel_catalog.item_price_changed',
        entity: 'Product',
        entityId: productId,
        after: {
          priceCents,
          reason: context.reason,
          requestedBy: context.requestedBy,
          channels: outcomes.map((outcome) => ({
            connectionId: outcome.connectionId,
            decision: outcome.decision,
            command: outcome.type,
          })),
        },
      });
    }
    return { enqueued, outcomes };
  }

  /**
   * O "86" que atravessa a porta, agora para o COMPLEMENTO (03/09/2026).
   *
   * O buraco que isto fecha e o mesmo do item, um nivel abaixo: acabou o
   * bacon, o "X-Bacon" pausa certo e o complemento "Adicionar bacon" segue
   * vendavel dentro de TODOS os outros lanches — o pedido entra com um
   * adicional que a cozinha nao tem. Ate aqui a unica saida era republicar o
   * cardapio inteiro, que exige confirmacao humana com justificativa.
   *
   * QUEM PUBLICOU O COMPLEMENTO. O complemento nao tem vinculo proprio
   * (`IntegrationEntityType` nao tem MODIFIER): ele sobe DENTRO do item, no
   * `optionGroups` do PUT. Entao "publicado no canal X" significa "algum
   * produto que carrega o grupo dele esta publicado no canal X" — e a mesma
   * leitura de vinculo do `propagate`, atravessando `ProductModifierGroup`.
   *
   * O comando carrega o NOSSO id de `Modifier`, que e o `optionId` do
   * parceiro (a publicacao envia `options[].id = localModifierId`).
   *
   * Mesmo contrato de `propagate`: `db` e a transacao de quem mudou a opcao,
   * complemento sem produto publicado nao faz NADA, e o chamador chama
   * `drainNow` DEPOIS do commit.
   */
  async propagateOption(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    input: { optionId: string; modifierGroupId: string },
    available: boolean,
    context: CatalogPropagationContext,
  ): Promise<ChannelOptionAvailabilityResult> {
    return this.inCatalogTransaction(db, (tx) =>
      this.propagateOptionWithin(tx, scope, input, available, context),
    );
  }

  /** Explicit operator action; normal product edits retain their no-op semantics. */
  async reapplyOption(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    input: { optionId: string; modifierGroupId: string },
    available: boolean,
    context: CatalogPropagationContext,
  ): Promise<ChannelOptionAvailabilityResult> {
    return this.inCatalogTransaction(db, (tx) =>
      this.propagateOptionWithin(tx, scope, input, available, context, true),
    );
  }

  private async propagateOptionWithin(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    input: { optionId: string; modifierGroupId: string },
    available: boolean,
    context: {
      reason: string;
      actorId?: string | null;
      requestedBy: string;
    },
    reapplyCurrentState = false,
  ): Promise<ChannelOptionAvailabilityResult> {
    if (!this.catalogWritesEnabled()) return EMPTY_OPTION_RESULT;
    const optionId = input.optionId?.trim();
    if (!optionId || !input.modifierGroupId) return EMPTY_OPTION_RESULT;

    const desired = available
      ? ('RESUME_CATALOG_OPTION' as ProviderCommandType)
      : ('PAUSE_CATALOG_OPTION' as ProviderCommandType);

    const connections = await this.connectionsPublishingGroup(
      db,
      scope,
      input.modifierGroupId,
    );
    if (connections.length === 0) return EMPTY_OPTION_RESULT;

    const now = new Date();
    const outcomes: ChannelOptionAvailabilityOutcome[] = [];
    let enqueued = 0;

    for (const connection of connections) {
      const base = {
        optionId,
        connectionId: connection.connectionId,
        type: desired,
      };
      const [history, emittedOfDesired] = await Promise.all([
        db.providerCommandJournal.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            connectionId: connection.connectionId,
            externalId: optionId,
            type: {
              in: [
                ProviderCommandType.PAUSE_CATALOG_OPTION,
                ProviderCommandType.RESUME_CATALOG_OPTION,
              ],
            },
          },
          orderBy: { sequence: 'desc' },
          take: AVAILABILITY_HISTORY_TAKE,
          select: { type: true, createdAt: true },
        }),
        db.providerCommandJournal.count({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            connectionId: connection.connectionId,
            externalId: optionId,
            type: desired,
          },
        }),
      ]);

      const decision = decideCatalogAvailabilityCommand({
        history,
        desired,
        emittedOfDesired,
        now,
        // Sem historico o complemento esta DISPONIVEL: foi assim que ele subiu
        // no PUT do item (`options[].status = 'AVAILABLE'`).
        resumedType: ProviderCommandType.RESUME_CATALOG_OPTION,
        reapplyCurrentState,
      });
      if (decision.action === 'SKIP') {
        outcomes.push({ ...base, decision: decision.reason });
        continue;
      }

      const idempotencyKey = deriveCommandIdempotencyKey({
        connectionId: connection.connectionId,
        merchantRef: connection.merchantRef,
        externalId: optionId,
        type: desired,
        attemptEpoch: decision.attemptEpoch,
      });
      await db.providerCommandJournal.upsert({
        where: {
          connectionId_idempotencyKey: {
            connectionId: connection.connectionId,
            idempotencyKey,
          },
        },
        create: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: connection.connectionId,
          executionRevision: connection.executionRevision,
          merchantRef: connection.merchantRef,
          externalId: optionId,
          type: desired,
          idempotencyKey,
          payload: { reason: context.reason },
          requestedBy: context.requestedBy,
        },
        update: {},
      });
      enqueued += 1;
      outcomes.push({ ...base, decision: 'ENQUEUED' });
    }

    await this.auditOptionOutcomes(db, scope, optionId, outcomes, {
      action: available
        ? 'channel_catalog.option_resumed'
        : 'channel_catalog.option_paused',
      after: {
        available,
        ...(reapplyCurrentState ? { explicitReapply: true } : {}),
      },
      ...context,
    });
    return { enqueued, outcomes };
  }

  /**
   * Preco do COMPLEMENTO propagado aos canais que o publicaram.
   *
   * Sem `ProductChannelPrice` equivalente: o preco do complemento nao tem
   * sobrescrita por canal no cadastro, entao nao ha o desfecho
   * `CHANNEL_PRICE_OVERRIDES` aqui. Cada mudanca e uma epoca nova na chave
   * (contagem exata dos comandos ja emitidos para o par opcao x conexao):
   * dois salvamentos seguidos viram dois comandos e o ultimo vence, porque o
   * PATCH e absoluto.
   */
  async propagateOptionPrice(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    input: { optionId: string; modifierGroupId: string },
    priceCents: number,
    context: CatalogPropagationContext,
  ): Promise<ChannelOptionAvailabilityResult> {
    return this.inCatalogTransaction(db, (tx) =>
      this.propagateOptionPriceWithin(tx, scope, input, priceCents, context),
    );
  }

  private async propagateOptionPriceWithin(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    input: { optionId: string; modifierGroupId: string },
    priceCents: number,
    context: { reason: string; actorId?: string | null; requestedBy: string },
  ): Promise<ChannelOptionAvailabilityResult> {
    if (!this.catalogWritesEnabled()) return EMPTY_OPTION_RESULT;
    const optionId = input.optionId?.trim();
    if (
      !optionId ||
      !input.modifierGroupId ||
      !Number.isSafeInteger(priceCents) ||
      priceCents < 0
    ) {
      return EMPTY_OPTION_RESULT;
    }
    const type = 'UPDATE_CATALOG_OPTION_PRICE' as ProviderCommandType;
    const connections = await this.connectionsPublishingGroup(
      db,
      scope,
      input.modifierGroupId,
    );
    if (connections.length === 0) return EMPTY_OPTION_RESULT;

    const outcomes: ChannelOptionAvailabilityOutcome[] = [];
    let enqueued = 0;
    for (const connection of connections) {
      const attemptEpoch = await db.providerCommandJournal.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: connection.connectionId,
          externalId: optionId,
          type,
        },
      });
      const idempotencyKey = deriveCommandIdempotencyKey({
        connectionId: connection.connectionId,
        merchantRef: connection.merchantRef,
        externalId: optionId,
        type,
        attemptEpoch,
      });
      await db.providerCommandJournal.upsert({
        where: {
          connectionId_idempotencyKey: {
            connectionId: connection.connectionId,
            idempotencyKey,
          },
        },
        create: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId: connection.connectionId,
          executionRevision: connection.executionRevision,
          merchantRef: connection.merchantRef,
          externalId: optionId,
          type,
          idempotencyKey,
          payload: { priceCents, reason: context.reason },
          requestedBy: context.requestedBy,
        },
        update: {},
      });
      enqueued += 1;
      outcomes.push({
        optionId,
        connectionId: connection.connectionId,
        decision: 'ENQUEUED',
        type,
      });
    }

    await this.auditOptionOutcomes(db, scope, optionId, outcomes, {
      action: 'channel_catalog.option_price_changed',
      after: { priceCents },
      ...context,
    });
    return { enqueued, outcomes };
  }

  /**
   * Conexoes vivas onde ALGUM produto do grupo esta publicado POR NOS.
   *
   * O criterio de "publicado por nos" e o mesmo do item: `externalId` do
   * vinculo igual ao nosso id de produto. Vinculo manual contra o codigo do
   * parceiro nao carrega os nossos ids de opcao, e o PATCH nao teria como
   * achar o complemento la — enfileirar produziria um comando condenado a
   * `IFOOD_OPTION_NOT_IN_CATALOG` a cada 86.
   *
   * Uma linha POR CONEXAO, e nao por produto: o alvo do PATCH e a OPCAO, que
   * e unica no catalogo do parceiro por mais itens que a carreguem. Mandar um
   * comando por item pausaria o mesmo complemento N vezes.
   */
  private async connectionsPublishingGroup(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    modifierGroupId: string,
  ): Promise<
    Array<{
      connectionId: string;
      merchantRef: string;
      executionRevision: number;
    }>
  > {
    const links = await db.productModifierGroup.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        modifierGroupId,
      },
      select: { productId: true },
    });
    const productIds = [...new Set(links.map((link) => link.productId))];
    if (productIds.length === 0) return [];
    const connectionIds = await this.lockCatalogConnections(db, scope);
    if (!connectionIds.length) return [];

    const mappings = await db.integrationMapping.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: { in: connectionIds },
        externalEntityType: IntegrationEntityType.PRODUCT,
        localEntityType: 'Product',
        localEntityId: { in: productIds },
        archivedAt: null,
        connection: { status: { in: LIVE_CONNECTION_STATUSES } },
      },
      select: {
        connectionId: true,
        externalId: true,
        localEntityId: true,
        executionRevision: true,
        connection: {
          select: {
            config: true,
            provider: true,
            adapterVersion: true,
            executionRevision: true,
          },
        },
      },
    });

    const byConnection = new Map<
      string,
      { merchantRef: string; executionRevision: number }
    >();
    for (const mapping of mappings) {
      if (mapping.externalId !== mapping.localEntityId) continue;
      if (byConnection.has(mapping.connectionId)) continue;
      if (!(await this.productionMappingAuthorized(db, scope, mapping)))
        continue;
      byConnection.set(mapping.connectionId, {
        merchantRef: merchantRefFromConfig(
          mapping.connection.config,
          mapping.connectionId,
        ),
        executionRevision: mapping.connection.executionRevision,
      });
    }
    return [...byConnection].map(([connectionId, source]) => ({
      connectionId,
      ...source,
    }));
  }

  /**
   * Uma linha de auditoria por COMPLEMENTO com o desfecho em cada conexao.
   *
   * Mesmo formato do item (`auditOutcomes`) e pelo mesmo motivo: a resposta a
   * "por que este complemento continuou vendendo" tem de caber numa linha so,
   * incluindo as conexoes que NAO receberam comando e o motivo.
   */
  private async auditOptionOutcomes(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    optionId: string,
    outcomes: ChannelOptionAvailabilityOutcome[],
    context: {
      action: string;
      after: Record<string, unknown>;
      reason: string;
      actorId?: string | null;
      requestedBy: string;
    },
  ) {
    if (!this.audit || outcomes.length === 0) return;
    await this.audit.createWithin(db, {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      userId: context.actorId ?? null,
      action: context.action,
      entity: 'Modifier',
      entityId: optionId,
      after: {
        ...context.after,
        reason: context.reason,
        requestedBy: context.requestedBy,
        channels: outcomes.map((outcome) => ({
          connectionId: outcome.connectionId,
          decision: outcome.decision,
          command: outcome.type,
        })),
      },
    });
  }

  /**
   * Escoa AGORA as conexoes que acabaram de receber comando.
   *
   * Chamado pelo dono da transacao DEPOIS do commit — nunca de dentro de
   * `propagate`: la o comando ainda nao e visivel para a conexao do drain (e,
   * se a transacao der rollback, nao existe). Fire-and-forget de proposito:
   * a resposta da tela nao espera o parceiro, e uma falha aqui nao e perda,
   * porque o comando continua PENDING no diario e a varredura de 5 s o
   * reencontra. O drain reivindica cada linha com `PENDING -> IN_FLIGHT`
   * condicional, entao correr em paralelo com a varredura e seguro: cada
   * comando sai uma vez.
   *
   * Uma chamada por conexao, mesmo que varios produtos tenham enfileirado
   * nela: o drain de uma conexao ja leva todos os seus comandos devidos.
   */
  drainNow(
    // Estrutural, e nao `ChannelAvailabilityResult`: o desfecho do COMPLEMENTO
    // nomeia `optionId` no lugar de `productId` e o escoamento nao olha para
    // o alvo — so para a conexao que ficou devendo comando.
    result: { outcomes: ReadonlyArray<DrainableOutcome> },
    scope: Pick<ChannelAvailabilityScope, 'tenantId'>,
  ): void {
    const drain = immediateDrain;
    if (!drain) return;
    const connectionIds = new Set(
      result.outcomes
        .filter((outcome) => outcome.decision === 'ENQUEUED')
        .map((outcome) => outcome.connectionId),
    );
    for (const connectionId of connectionIds) {
      // `Promise.resolve().then` cobre tambem o throw SINCRONO do escoador:
      // um `drain(id).catch` deixaria esse caso subir ate a rota que acabou
      // de salvar a disponibilidade — e a disponibilidade JA esta salva.
      void Promise.resolve()
        .then(() => drain(connectionId, scope.tenantId))
        .catch(() => {
          /* a varredura de 5 s reencontra o comando, que continua PENDING */
        });
    }
  }

  /**
   * Uma linha de auditoria POR PRODUTO com o desfecho em cada conexao.
   *
   * Por produto, e nao por comando: quem investiga pergunta "por que o X
   * continuou vendendo no iFood", e a resposta tem que estar numa linha so,
   * incluindo as conexoes que NAO receberam comando e o motivo.
   */
  private async auditOutcomes(
    db: AvailabilityDb,
    scope: ChannelAvailabilityScope,
    outcomes: ChannelAvailabilityOutcome[],
    available: boolean,
    context: { reason: string; actorId?: string | null; requestedBy: string },
  ) {
    if (!this.audit || outcomes.length === 0) return;
    const byProduct = new Map<string, ChannelAvailabilityOutcome[]>();
    for (const outcome of outcomes) {
      const list = byProduct.get(outcome.productId) ?? [];
      list.push(outcome);
      byProduct.set(outcome.productId, list);
    }
    for (const [productId, list] of byProduct) {
      await this.audit.createWithin(db, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: context.actorId ?? null,
        action: available
          ? 'channel_catalog.item_resumed'
          : 'channel_catalog.item_paused',
        entity: 'Product',
        entityId: productId,
        after: {
          available,
          reason: context.reason,
          requestedBy: context.requestedBy,
          channels: list.map((outcome) => ({
            connectionId: outcome.connectionId,
            decision: outcome.decision,
            command: outcome.type,
          })),
        },
      });
    }
  }
}
