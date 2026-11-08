import { createHash, randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  IntegrationConnectionStatus,
  IntegrationEntityType,
  Prisma,
  ProviderCommandStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import {
  BackgroundJobLeaseLostError,
  BackgroundJobLeaseService,
  type BackgroundJobLeaseExecutionContext,
} from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import {
  downloadPublicHttps,
  PublicDownloadError,
} from '../security/public-https-download';
import { AdapterRegistryService } from './adapter-registry.service';
import type { IfoodAdapter } from './adapters/ifood.adapter';
import {
  buildItemUpsertPayload,
  needsCatalogStructurePut,
  categoryKey,
  collectPartnerSharedIds,
  parsePartnerRejection,
  planCatalogPublication,
  type ItemPlan,
  type LocalImageCache,
  type LocalMenuProduct,
  type LocalModifierGroup,
  type PartnerCatalogSnapshot,
  type PartnerRejectionKey,
  type PublicationBlocker,
  type PublicationPlan,
  type PartnerSharedIds,
} from './catalog-publication';
import { productNameKey } from './channel-order-materializer';
import {
  IntegrationAdapterError,
  partnerDefinitelyRefused,
  requestNeverDispatched,
  type AdapterContext,
  type IntegrationAdapter,
  type CatalogBatchHooks,
  type CatalogRemoteReceipt,
} from './contracts/integration-adapter';
import { canonicalChecksum } from './fiscal-projection';
import { ifoodProductionDeniedHttp } from './ifood-production-denied-http';
import { IfoodProductionDenied } from './ifood-production-policy';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  loadKillSwitchInput,
  resolveKillSwitch,
} from './integration-kill-switch';
import { integrationEffectBlocked } from './integration-kill-switch.service';
import {
  catalogCategoryReceiptDecision,
  CREATE_CATALOG_CATEGORY_COMMAND,
  deriveCatalogCategoryReceiptKey,
  nextCommandState,
  type CommandOutcome,
} from './provider-command-journal';
import {
  dispatchPublicationChildren,
  publicationResourceKeys,
  publicationScope,
  reserveCatalogPublication,
  settleCatalogPublication,
} from './catalog-publication-command';
import { findCatalogResourceBlocker } from './catalog-publication-journal-state';
import { recordCatalogAcceptance } from './catalog-command-settlement';
import { connectionProductScope } from './connection-brand';

/**
 * Publicacao do nosso cardapio no catalogo do parceiro.
 *
 * A decisao de O QUE publicar vive no modulo puro `catalog-publication`; aqui
 * fica o que precisa de rede, banco e autoridade: ler o catalogo do parceiro,
 * confirmar com o operador o plano exato que ele viu, executar item por item e
 * gravar o que aconteceu.
 *
 * Duas regras organizam o arquivo, e as duas existem porque publicar altera
 * preco na loja do cliente AO VIVO:
 *
 * 1. `preview` nao escreve NADA — nem categoria. Ler e barato e reversivel;
 *    criar secao no parceiro nao desfaz. Um preview que criasse categoria
 *    puniria quem so quis olhar o impacto.
 * 2. `publish` devolve 200 com resultado POR ITEM mesmo em falha parcial. Um
 *    4xx/5xx no meio jogaria fora o relatorio do que JA subiu e deixaria a
 *    chave de idempotencia da requisicao em IN_PROGRESS, estado que so sai com
 *    reconciliacao humana. Recusa de PRE-VOO (plano velho, impedimento,
 *    publicacao concorrente, conexao inativa) continua 4xx: ali nada
 *    aconteceu.
 */

/** Teto de chamadas de publicacao por requisicao. */
const MAX_ITEMS_PER_PUBLICATION = 200;
/**
 * PUTs de item em voo ao mesmo tempo.
 *
 * Sequencial, 100 itens custavam ~100 x RTT (com foto, mais o download e o
 * upload de cada uma) e estouravam os 45 s de parede com metade do cardapio
 * por subir — o relatorio dizia DEADLINE sobre itens que nunca foram
 * tentados. Seis em paralelo cabem na lane de escrita do parceiro (o 429 e
 * TRANSIENT e aparece no relatorio, nunca e escondido) e poem 100 itens
 * dentro do orcamento. Publicos para o spec ler em vez de copiar o numero.
 */
export const ITEM_PUBLISH_CONCURRENCY = 6;
/** Fotos resolvidas (download/hash/upload) em paralelo, ANTES dos PUTs. */
export const ITEM_IMAGE_CONCURRENCY = 4;
/**
 * Orcamento de parede da requisicao.
 *
 * O transporte usa timeout por chamada; sem um teto agregado, um cardapio
 * grande estouraria qualquer proxy antes de a resposta existir — e resposta que
 * nao chega e exatamente o caso em que o operador nao sabe o que subiu.
 */
const PUBLICATION_DEADLINE_MS = 45_000;
/**
 * Itens itemizados no auditLog. A coluna e Json: um cardapio inteiro viraria
 * uma parede que ninguem le, e o resumo agregado ja fica em `after`.
 */
const AUDIT_ITEM_LIMIT = 100;
/** Erro do parceiro cabe na tela e no log; o resto e ruido. */
const PROVIDER_ERROR_MAX_CHARS = 500;
/**
 * Teto do download de foto: o limite de upload do iFood (5 MB).
 *
 * Era 10 MB "defensivo" contra o corpo JSON do upload, mas o parceiro recusa
 * acima de 5 MB — e a recusa chegava como aviso de foto depois do PUT, com o
 * download inteiro ja feito. Conferir o teto real aqui poupa o upload fadado e
 * diz ao operador o numero que ele precisa respeitar.
 */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/**
 * Teto de tempo do download de UMA foto.
 *
 * Sem sinal de abort, `fetch` espera os ~5 minutos de timeout padrao do undici
 * por host que aceita TCP e nunca manda o corpo — dentro do publish isso
 * estoura o orcamento de 45s da requisicao inteira (que so e conferido ENTRE
 * itens) segurando a lease, e o operador recebe erro de gateway com PUTs ja
 * aplicados no parceiro. O teto por download limita o estrago de um CDN mudo
 * a segundos, nao minutos.
 */
const IMAGE_DOWNLOAD_TIMEOUT_MS = 10_000;

/**
 * Por quanto tempo o RECIBO de uma secao vence o instantaneo do parceiro.
 *
 * O recibo existe porque a listagem do parceiro nao e prova: entre o POST que
 * criou "Bebidas" e a leitura que a enxerga ha uma janela de propagacao, e e
 * dentro dela que um replay recria a secao. Passada essa janela, quem manda
 * volta a ser o catalogo do parceiro — que e a doutrina do resto deste arquivo.
 *
 * Sem o vencimento o recibo vira armadilha: o operador que APAGA a secao no
 * Portal encontraria, para sempre, uma publicacao reusando um id morto e itens
 * recusados um a um, sem nenhum caminho para recriar a secao. Seis horas e uma
 * margem enorme sobre a propagacao real (minutos) e ainda devolve o controle no
 * mesmo dia.
 */
const CATEGORY_RECEIPT_TRUST_MS = 6 * 60 * 60_000;

/**
 * Teto de tentativas do recibo — alto de proposito.
 *
 * O recibo NAO e uma fila: nada o escoa automaticamente, entao "tentativas
 * esgotadas" nao significa nada aqui. O teto existe so para que um `TRANSIENT`
 * (requisicao que comprovadamente nao saiu do processo) continue devolvendo
 * `PENDING` — o unico estado, junto de `REJECTED`, que autoriza a publicacao
 * seguinte a criar a secao. Com o teto padrao de 5, a sexta recusa do rate
 * limiter viraria `FAILED`, que o recibo le como efeito DESCONHECIDO, e travaria
 * a secao pedindo conferencia de um POST que nunca chegou a sair.
 */
const CATEGORY_RECEIPT_MAX_ATTEMPTS = 1_000;

/**
 * O que a tela diz quando a secao ficou sem resposta confirmada.
 *
 * Nao e "falhou": falhou convida a repetir, e repetir e exatamente o que poe a
 * segunda "Bebidas" na vitrine. Mesma escolha do Sob Demanda
 * (`RESPOSTA_NAO_CONFIRMADA`) e da pausa de loja.
 */
const CATEGORY_UNCONFIRMED_MESSAGE =
  'Nao deu para confirmar a criacao desta secao no parceiro. Confira no Portal antes de repetir a publicacao.';

/**
 * Capability de publicacao de catalogo.
 *
 * `IntegrationAdapter` nao declara estes tres metodos porque a maioria dos
 * provedores nao publica cardapio. Injetar o adapter do iFood direto amarraria
 * a tela a um provider e ignoraria `adapterVersion` — o registry existe para
 * escolher a versao certa do contrato.
 */
export interface CatalogPublishingAdapter {
  fetchPartnerCatalog(
    context: AdapterContext,
  ): Promise<PartnerCatalogSnapshot & { catalogId: string }>;
  createPartnerCategory(
    context: AdapterContext,
    input: { catalogId: string; name: string; sequence: number },
  ): Promise<{ id: string }>;
  publishPartnerItem(
    context: AdapterContext,
    payload: unknown,
    hooks?: {
      idempotencyKey: string;
      onAccepted: CatalogBatchHooks['onAccepted'];
    },
  ): Promise<CommandOutcome>;
  /**
   * OPCIONAL de proposito, e fora do type guard: foto e acessorio. Um provider
   * que publica preco mas nao tem endpoint de imagem continua publicando
   * cardapio; o pipeline de foto degrada para aviso por item em vez de
   * derrubar a capability inteira.
   */
  uploadCatalogImage?(
    context: AdapterContext,
    input: { base64: string; contentType: string },
  ): Promise<{ imagePath: string }>;
}

/**
 * Prova de COMPILACAO de que o adapter do iFood satisfaz a capability.
 *
 * Sem ela, renomear ou mudar a assinatura de `fetchPartnerCatalog` no adapter
 * nao quebraria build nenhum: `supportsCatalogPublication` passaria a devolver
 * false em silencio e a tela diria "este provider nao publica cardapio" com a
 * integracao inteira sadia. Aqui a divergencia aparece no typecheck.
 */
type AssertPublishesCatalog<T extends CatalogPublishingAdapter> = T;
export type CatalogPublishingAdapterProof =
  AssertPublishesCatalog<IfoodAdapter>;

/** Fail-closed, mesmo espirito de `assertCommandSupported`. */
export function supportsCatalogPublication(
  adapter: IntegrationAdapter,
): adapter is IntegrationAdapter & CatalogPublishingAdapter {
  const candidate = adapter as Partial<CatalogPublishingAdapter>;
  return (
    typeof candidate.fetchPartnerCatalog === 'function' &&
    typeof candidate.createPartnerCategory === 'function' &&
    typeof candidate.publishPartnerItem === 'function'
  );
}

/** Categoria que sera REALMENTE criada, ja dedupada por nome normalizado. */
export type CategoryCreationPlan = {
  name: string;
  localCategoryIds: string[];
  sequence: number;
};

export type CatalogPublicationPreview = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: IntegrationConnectionStatus;
    adapterVersion: number;
  };
  catalogId: string;
  plan: PublicationPlan;
  categoriesToCreate: CategoryCreationPlan[];
  /**
   * Assinatura da decisao. Volta no `publish` e e a terceira tranca: `confirm`
   * prova QUEM, `reason` prova POR QUE, o fingerprint prova O QUE — que o
   * operador confirmou aquele conjunto de precos, e nao outro que apareceu no
   * meio.
   */
  planFingerprint: string;
  readAt: string;
  /** Motivos de CONEXAO, distintos dos impedimentos de cardapio. */
  connectionBlockers: string[];
  itemsOverCap: number;
  publishable: boolean;
};

export type PublishedCategoryResult = {
  name: string;
  localCategoryIds: string[];
  /**
   * `UNCONFIRMED` nao colapsa com `FAILED`, pelo mesmo motivo que separa
   * `UNKNOWN` de `REJECTED` nos itens: falhou significa que a secao NAO existe
   * la e o operador pode repetir; nao confirmado significa que ela pode existir,
   * e repetir e o que cria a segunda. `REUSED` cobre os dois casos em que nada
   * e criado agora — a secao ja estava no catalogo do parceiro, ou o recibo
   * desta conexao prova que nos ja a criamos.
   */
  outcome: 'CREATED' | 'REUSED' | 'FAILED' | 'UNCONFIRMED';
  partnerCategoryId: string | null;
  error: string | null;
};

export type PublishedItemResult = {
  localProductId: string;
  externalCode: string;
  name: string;
  categoryName: string;
  /** O que o plano PRETENDIA fazer. */
  action: ItemPlan['action'];
  outcome:
    | 'PUBLISHED'
    | 'UNCHANGED'
    | 'REJECTED'
    | 'RETRYABLE'
    | 'UNKNOWN'
    | 'QUEUED'
    | 'PARTIAL'
    | 'SKIPPED';
  skipReason: 'CATEGORY_FAILED' | 'DEADLINE' | 'CAP' | 'LEASE_LOST' | null;
  priceCents: number;
  priceSource: ItemPlan['priceSource'];
  priceDeltaCents: number | null;
  status: ItemPlan['status'];
  providerRef: string | null;
  error: string | null;
  /**
   * Classe da recusa do parceiro, so em `REJECTED`: CONFLICT / NOT_FOUND /
   * VALIDATION / outra. E o que a tela traduz — o 4xx do iFood vem em ingles
   * e com nome de DTO, e a homologacao cobra que o operador leia uma frase,
   * nao o JSON. `error` continua inteiro para o diario e para o log.
   */
  outcomeKey: PartnerRejectionKey | null;
  /**
   * O texto do parceiro sem o prefixo de status, em qualquer falha. A tela o
   * mostra em fonte pequena sob a classe traduzida: e nele que esta o campo
   * recusado, que e o que se corrige.
   */
  detail: string | null;
  /**
   * Aviso do pipeline de foto (download/upload que falhou). NUNCA muda o
   * `outcome`: o item publicou com o preco certo, e a foto e acessorio — o
   * aviso existe para o operador saber que a vitrine ficou sem a imagem.
   */
  photoWarning: string | null;
  /** Verdadeiro quando o vinculo local aponta para este produto ao final. */
  mappingWritten: boolean;
  mappingError: string | null;
};

export type CatalogPublicationResult = {
  connectionPublicId: string;
  catalogId: string;
  planFingerprint: string;
  startedAt: string;
  finishedAt: string;
  categories: PublishedCategoryResult[];
  items: PublishedItemResult[];
  /** Repassados: apontados, nunca removidos. */
  orphans: PublicationPlan['orphans'];
  summary: {
    published: number;
    unchanged: number;
    rejected: number;
    retryable: number;
    unknown: number;
    queued: number;
    partial: number;
    skipped: number;
    categoriesCreated: number;
    categoriesFailed: number;
    /** Secoes que podem existir no parceiro sem nos sabermos. Exigem revisao. */
    categoriesUnconfirmed: number;
    mappingsWritten: number;
  };
  /**
   * Verdadeiro quando o catalogo do parceiro voltou a ser a unica verdade: a
   * tela tem de mandar reler o preview antes de qualquer conclusao.
   */
  requiresReview: boolean;
};

export type PublishCatalogInput = {
  confirm: string;
  reason: string;
  planFingerprint: string;
};

@Injectable()
export class CatalogPublicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly lease: BackgroundJobLeaseService,
  ) {}

  /**
   * Pre-visualizacao. Duas leituras de rede e nenhuma escrita.
   *
   * Nao exige segundo fator de proposito: cobrar step-up para VER o impacto
   * empurra o operador a publicar sem olhar.
   */
  async preview(
    user: JwtPayload,
    publicId: string,
  ): Promise<CatalogPublicationPreview> {
    const resolved = await this.resolve(user, publicId);
    const derived = await this.derive(
      { tenantId: user.tenantId, branchId: resolved.branchId },
      resolved.connection,
      resolved.adapter,
      resolved.context,
    );

    // O impedimento de AUTORIDADE entra na pre-visualizacao pelo mesmo motivo
    // que o de status: o operador precisa ver "isto nao vai publicar" ANTES de
    // confirmar o plano, e nao descobrir depois de a publicacao ser recusada.
    // Ler nao e efeito — o preview em si continua permitido.
    const commandGate = resolveKillSwitch(
      await loadKillSwitchInput(this.prisma, {
        tenantId: user.tenantId,
        connectionId: resolved.connection.id,
      }),
      'COMMAND_PROVIDER',
    );
    const statusBlockers = connectionPublicationBlockers(
      resolved.connection.status,
    );
    // A linha da MATRIZ so aparece quando o status ja esta bom: numa conexao
    // pausada o kill switch tambem nega, mas por causa do status — e dizer
    // "a matriz nao permite" mandaria o operador editar a politica errada.
    const connectionBlockers =
      statusBlockers.length > 0 || commandGate.allowed
        ? statusBlockers
        : [
            'A matriz de autoridade nao permite escrever no provedor por esta conexao.',
          ];
    const changing =
      derived.plan.preview.itemsToCreate + derived.plan.preview.itemsToUpdate;

    return {
      connection: {
        publicId: resolved.connection.publicId,
        provider: resolved.connection.provider,
        displayName: resolved.connection.displayName,
        status: resolved.connection.status,
        adapterVersion: resolved.connection.adapterVersion,
      },
      catalogId: derived.partner.catalogId,
      plan: derived.plan,
      categoriesToCreate: derived.categoriesToCreate,
      planFingerprint: derived.planFingerprint,
      readAt: new Date().toISOString(),
      connectionBlockers,
      itemsOverCap: Math.max(0, changing - MAX_ITEMS_PER_PUBLICATION),
      publishable:
        derived.plan.blockers.length === 0 &&
        connectionBlockers.length === 0 &&
        changing + derived.categoriesToCreate.length > 0,
    };
  }

  async publish(
    user: JwtPayload,
    publicId: string,
    input: PublishCatalogInput,
  ): Promise<CatalogPublicationResult> {
    if (this.prisma.hasAmbientTransaction?.())
      throw new Error('CATALOG_PUBLICATION_AMBIENT_TRANSACTION');
    // Validacoes baratas ANTES de qualquer rede: recusar depois de ter lido o
    // catalogo do parceiro gasta cota de API para dizer o que se sabia no
    // primeiro caractere.
    if (input.confirm !== publicId) {
      throw new BadRequestException(
        'Confirme o identificador publico da conexao antes de publicar o cardapio.',
      );
    }
    const reason = normalizePublicationReason(input.reason);
    const expectedFingerprint = normalizeFingerprint(input.planFingerprint);

    const resolved = await this.resolve(user, publicId);
    assertConnectionPublishable(resolved.connection.status);

    /*
     * ===== KILL SWITCH, LOGO DEPOIS DO STATUS (INT-IFOOD-003) =====
     *
     * Publicar cardapio e ESCRITA NO PROVEDOR — o proprio
     * `integration-kill-switch.ts` diz isso com todas as letras ao definir
     * COMMAND_PROVIDER como "aceitar pedido, pausar loja, publicar catalogo".
     * Ate 02/09/2026 este arquivo era o unico caminho de escrita que nunca
     * perguntava: o drain de comandos, fechar/reabrir loja, merchant, shipping
     * e disputas todos consultavam, e a publicacao passava direto.
     *
     * O buraco pratico nao era teorico. Numa conexao SEM linha na matriz de
     * autoridade (o default restritivo, que e o estado de toda conexao
     * migrada) o "86" de catalogo — o PAUSE_CATALOG_ITEM que o estoque
     * enfileira quando um produto esgota — ficava REPRESADO no diario, porque
     * o drain consulta o kill switch. Ou seja: o produto esgotado continuava
     * vendendo no marketplace enquanto alguem, pela mesma conexao, publicava
     * preco e disponibilidade do cardapio INTEIRO. As duas escritas iam para o
     * mesmo provedor com regras opostas.
     *
     * `assertConnectionPublishable` (acima) cobre o STATUS; ele nunca cobriu a
     * matriz. Leitura FRESCA, como no drain: o `resolve` acima trouxe a
     * conexao, mas um rebaixamento entre uma coisa e outra precisa vencer.
     */
    const commandGate = resolveKillSwitch(
      await loadKillSwitchInput(this.prisma, {
        tenantId: user.tenantId,
        connectionId: resolved.connection.id,
      }),
      'COMMAND_PROVIDER',
    );
    if (!commandGate.allowed) {
      throw integrationEffectBlocked('COMMAND_PROVIDER', commandGate.reason);
    }

    const startedAt = new Date();
    const deadlineAt = startedAt.getTime() + PUBLICATION_DEADLINE_MS;

    let leased:
      { acquired: false } | { acquired: true; value: CatalogPublicationResult };
    try {
      // Exclusao por lease duravel, nao por advisory lock: publicar faz N
      // chamadas de rede, e `pg_advisory_xact_lock` exigiria manter uma
      // transacao aberta durante todas elas. `waitForAvailability` fica
      // DESLIGADO — esperar so faria a segunda requisicao publicar um plano
      // que ja envelheceu enquanto esperava.
      leased = await this.lease.runExclusive(
        `catalog-publication:${resolved.connection.id}`,
        (leaseContext) =>
          this.execute({
            user,
            branchId: resolved.branchId,
            connection: resolved.connection,
            adapter: resolved.adapter,
            context: resolved.context,
            reason,
            expectedFingerprint,
            startedAt,
            deadlineAt,
            leaseContext,
          }),
      );
    } catch (error) {
      if (error instanceof BackgroundJobLeaseLostError) {
        // O relatorio ja esta no auditLog (gravado dentro da lease). Devolver
        // 409 em vez de 500 diz a verdade: o efeito existe, a exclusividade
        // nao, e o proximo passo e reler a pre-visualizacao.
        throw new ConflictException({
          code: 'CATALOG_PUBLICATION_LEASE_LOST',
          message:
            'A exclusividade da publicacao foi perdida; releia a pre-visualizacao antes de repetir.',
        });
      }
      throw error;
    }

    if (!leased.acquired) {
      throw new ConflictException({
        code: 'CATALOG_PUBLICATION_IN_PROGRESS',
        message: 'Uma publicacao desta conexao ja esta em andamento.',
      });
    }
    return leased.value;
  }

  private async execute(params: {
    user: JwtPayload;
    branchId: string;
    connection: {
      id: string;
      publicId: string;
      provider: string;
      adapterVersion: number;
      executionRevision: number;
    };
    adapter: IntegrationAdapter & CatalogPublishingAdapter;
    context: AdapterContext;
    reason: string;
    expectedFingerprint: string;
    startedAt: Date;
    deadlineAt: number;
    leaseContext: BackgroundJobLeaseExecutionContext;
  }): Promise<CatalogPublicationResult> {
    const scope = {
      tenantId: params.user.tenantId,
      branchId: params.branchId,
    };
    // Replaneja DENTRO da lease. O plano confirmado pelo operador foi montado
    // fora dela: entre o preview e o clique, alguem pode ter mexido no preco
    // aqui ou no item la.
    const derived = await this.derive(
      scope,
      params.connection,
      params.adapter,
      params.context,
    );

    if (derived.planFingerprint !== params.expectedFingerprint) {
      throw new ConflictException({
        code: 'CATALOG_PUBLICATION_PLAN_STALE',
        message:
          'O cardapio ou o catalogo do parceiro mudou; revise a pre-visualizacao.',
      });
    }
    if (derived.plan.blockers.length > 0) {
      throw new BadRequestException({
        code: 'CATALOG_PUBLICATION_BLOCKED',
        message: 'Corrija os impedimentos antes de publicar.',
        blockers: derived.plan.blockers,
      });
    }

    // Read-only preflight improves the error before any category creation.
    // The durable per-item reservation below repeats this under the connection lock.
    const keys = [
      ...new Set(
        derived.plan.items
          .filter((item) => item.action !== 'UNCHANGED')
          .flatMap(publicationResourceKeys),
      ),
    ];
    if (keys.length) {
      const blocker = await findCatalogResourceBlocker(
        this.prisma,
        publicationScope(params.context),
        keys,
      );
      if (blocker)
        throw new ConflictException({
          code: 'CATALOG_COMMAND_OUTCOME_UNKNOWN',
          message:
            'Aguarde ou resolva os comandos anteriores destes itens antes de publicar.',
          commandId: blocker.id,
        });
    }

    const { categories, categoryIdByLocal } = await this.publishCategories(
      params.adapter,
      params.context,
      derived,
      { deadlineAt: params.deadlineAt, leaseContext: params.leaseContext },
      {
        ...scope,
        connectionId: params.connection.id,
        actorId: params.user.sub,
      },
    );
    const { items, uploadedImages, uploadedOptionImages } =
      await this.publishItems({
        adapter: params.adapter,
        context: params.context,
        plan: derived.plan,
        partner: derived.partner,
        categoryIdByLocal,
        imageCacheByProduct: derived.imageCacheByProduct,
        deadlineAt: params.deadlineAt,
        leaseContext: params.leaseContext,
        actorId: params.user.sub,
        reason: params.reason,
      });

    await this.linkPublishedItems({
      ...scope,
      connectionId: params.connection.id,
      executionRevision: params.connection.executionRevision,
      actorId: params.user.sub,
      items,
      uploadedImages,
      uploadedOptionImages,
    });

    const summary = {
      published: items.filter((item) => item.outcome === 'PUBLISHED').length,
      unchanged: items.filter((item) => item.outcome === 'UNCHANGED').length,
      rejected: items.filter((item) => item.outcome === 'REJECTED').length,
      retryable: items.filter((item) => item.outcome === 'RETRYABLE').length,
      unknown: items.filter((item) => item.outcome === 'UNKNOWN').length,
      queued: items.filter((item) => item.outcome === 'QUEUED').length,
      partial: items.filter((item) => item.outcome === 'PARTIAL').length,
      skipped: items.filter((item) => item.outcome === 'SKIPPED').length,
      categoriesCreated: categories.filter((c) => c.outcome === 'CREATED')
        .length,
      categoriesFailed: categories.filter((c) => c.outcome === 'FAILED').length,
      categoriesUnconfirmed: categories.filter(
        (c) => c.outcome === 'UNCONFIRMED',
      ).length,
      mappingsWritten: items.filter((item) => item.mappingWritten).length,
    };
    const finishedAt = new Date();

    // AuditLog ANTES do return, ainda dentro da lease: se o socket cair, o que
    // aconteceu no parceiro continua legivel no banco. E a unica copia do
    // relatorio que sobrevive a uma resposta HTTP que nunca chega.
    //
    // E por isso mesmo ele NAO pode derrubar a resposta: com os PUTs ja
    // aceitos, um banco engasgado aqui transformaria "relatorio sem copia de
    // backup" em "relatorio nenhum" — 500 generico sobre precos que mudaram ao
    // vivo. Se a gravacao falhar, a resposta HTTP vira a unica copia.
    try {
      await this.writeAuditLog(params, derived, summary, items);
    } catch {
      // Nada a fazer alem de devolver o relatorio: qualquer throw aqui perde
      // as duas copias.
    }

    return {
      connectionPublicId: params.connection.publicId,
      catalogId: derived.partner.catalogId,
      planFingerprint: derived.planFingerprint,
      startedAt: params.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      categories,
      items,
      orphans: derived.plan.orphans,
      summary,
      requiresReview:
        summary.unknown > 0 ||
        summary.queued > 0 ||
        summary.partial > 0 ||
        summary.retryable > 0 ||
        summary.skipped > 0 ||
        // Secao que talvez exista no parceiro e o caso que MAIS precisa de
        // conferencia: e o unico em que repetir a publicacao sem olhar duplica
        // uma secao inteira na vitrine.
        summary.categoriesUnconfirmed > 0 ||
        // Vinculo que nao gravou significa pedido voltando SEM mapeamento — o
        // problema que a publicacao existe para resolver.
        items.some((item) => item.mappingError !== null),
    };
  }

  private writeAuditLog(
    params: {
      user: JwtPayload;
      branchId: string;
      connection: {
        id: string;
        publicId: string;
        provider: string;
        adapterVersion: number;
        executionRevision: number;
      };
      reason: string;
    },
    derived: DerivedPublication,
    summary: CatalogPublicationResult['summary'],
    items: PublishedItemResult[],
  ) {
    return this.prisma.auditLog.create({
      data: {
        tenantId: params.user.tenantId,
        branchId: params.branchId,
        userId: params.user.sub,
        action: 'integration.catalog.published',
        entity: 'IntegrationConnection',
        entityId: params.connection.id,
        before: {
          catalogId: derived.partner.catalogId,
          partnerCategories: derived.partner.categories.length,
          partnerItems: derived.partner.items.length,
        },
        after: { ...summary, planFingerprint: derived.planFingerprint },
        metadata: {
          reason: params.reason,
          publicId: params.connection.publicId,
          provider: params.connection.provider,
          adapterVersion: params.connection.adapterVersion,
          executionRevision: params.connection.executionRevision,
          items: items.slice(0, AUDIT_ITEM_LIMIT).map((item) => ({
            localProductId: item.localProductId,
            action: item.action,
            outcome: item.outcome,
            skipReason: item.skipReason,
            priceCents: item.priceCents,
            priceSource: item.priceSource,
            error: item.error,
            photoWarning: item.photoWarning,
          })),
          itemsOmitted: Math.max(0, items.length - AUDIT_ITEM_LIMIT),
        },
      },
    });
  }

  /**
   * Cria as categorias novas e devolve o mapa `localCategoryId -> id no
   * parceiro`, com as reutilizadas ja preenchidas.
   *
   * Categoria que falha NAO derruba a publicacao: as outras secoes continuam
   * validas. O que a falha derruba sao os itens daquela secao, e isso e tratado
   * na ausencia da chave no mapa.
   *
   * CADA CRIACAO PASSA POR UM RECIBO DURAVEL, gravado ANTES do POST e carimbado
   * depois dele — o mesmo desenho que o diario de comandos usa no caminho
   * enfileirado e que o Sob Demanda usa ao gravar o `externalOrderId` antes de
   * pedir entregador. A razao e a mesma nos tres: aqui a lease e o prazo
   * protegem contra CONCORRENCIA, e nenhum dos dois protege contra RESPOSTA
   * PERDIDA. Sem recibo, um POST aceito cuja resposta se perdeu sumia sem
   * rastro, o replanejamento da publicacao seguinte nao encontrava a secao no
   * instantaneo que acabara de ler e criava "Bebidas" pela segunda vez — duas
   * secoes iguais na vitrine do cliente, que so saem na mao pelo Portal.
   */
  private async publishCategories(
    adapter: CatalogPublishingAdapter,
    context: AdapterContext,
    derived: DerivedPublication,
    guard: {
      deadlineAt: number;
      leaseContext: BackgroundJobLeaseExecutionContext;
    },
    receipts: {
      tenantId: string;
      branchId: string;
      connectionId: string;
      actorId: string;
    },
  ) {
    const categoryIdByLocal = new Map<string, string>();
    const categories: PublishedCategoryResult[] = [];

    for (const category of derived.plan.categories) {
      if (category.action === 'REUSE' && category.partnerCategoryId) {
        categoryIdByLocal.set(
          category.localCategoryId,
          category.partnerCategoryId,
        );
        categories.push({
          name: category.name,
          localCategoryIds: [category.localCategoryId],
          outcome: 'REUSED',
          partnerCategoryId: category.partnerCategoryId,
          error: null,
        });
      }
    }

    for (const creation of derived.categoriesToCreate) {
      const base = {
        name: creation.name,
        localCategoryIds: [...creation.localCategoryIds],
      };
      const sectionKey = categoryKey(creation.name);
      const receiptKey = deriveCatalogCategoryReceiptKey({
        connectionId: receipts.connectionId,
        catalogId: derived.partner.catalogId,
        categoryKey: sectionKey,
      });

      // O RECIBO E CONSULTADO ANTES DOS GUARDAS de lease e prazo de proposito:
      // ler nao escreve nada e reusar uma secao ja criada nao toca no parceiro,
      // entao um replay em que todas as secoes ja existem custa zero chamadas e
      // segue direto para os itens (que tem os guardas deles). Recusar aqui por
      // prazo estourado inventaria uma falha para um POST que nao vai acontecer.
      let receipt: CategoryReceipt | null;
      try {
        receipt = await this.readCategoryReceipt(receipts, receiptKey);
      } catch (error) {
        // Sem conseguir LER o recibo nao se dispara o POST: seria voar as cegas
        // exatamente no unico ponto do fluxo em que o parceiro nao deduplica.
        // Nada foi criado, entao a falha e comum — e retentavel.
        categories.push({
          ...base,
          outcome: 'FAILED',
          partnerCategoryId: null,
          error: `Nao deu para ler o recibo da secao: ${describeError(error)}`,
        });
        continue;
      }

      const decision = catalogCategoryReceiptDecision(
        receipt,
        new Date(),
        CATEGORY_RECEIPT_TRUST_MS,
      );
      const reusableId = decision === 'REUSE' ? receipt?.providerRef : null;
      if (reusableId) {
        // Esta secao JA foi criada por nos e o parceiro devolveu o id. O
        // instantaneo lido nesta execucao ainda nao a mostra (propagacao), e e
        // exatamente essa defasagem que fazia o replay criar a segunda.
        for (const localCategoryId of creation.localCategoryIds) {
          categoryIdByLocal.set(localCategoryId, reusableId);
        }
        categories.push({
          ...base,
          outcome: 'REUSED',
          partnerCategoryId: reusableId,
          error: null,
        });
        continue;
      }
      // `REUSE` sem id nao existe hoje (a decisao so o devolve com
      // `providerRef` gravado), e cai aqui de proposito: se algum dia ela
      // mudar, o desvio precisa ser para "pede conferencia", nunca para "cria
      // de novo", que e o unico erro caro deste bloco.
      if (decision === 'UNCONFIRMED' || decision === 'REUSE') {
        categories.push({
          ...base,
          outcome: 'UNCONFIRMED',
          partnerCategoryId: null,
          error: CATEGORY_UNCONFIRMED_MESSAGE,
        });
        continue;
      }

      // Os MESMOS guardas do loop de itens, e aqui eles importam AINDA mais:
      // `createPartnerCategory` e o unico POST do fluxo que nao e idempotente
      // (o parceiro nao deduplica secao por nome). Continuar criando secao
      // depois de perder a lease seria escrever no catalogo de dois lugares —
      // a replica nova criaria "Bebidas" de novo e a loja ficaria com secoes
      // duplicadas visiveis. E o teto de tempo vale pelo mesmo motivo do item:
      // resposta que nao chega e o caso em que o operador nao sabe o que subiu.
      if (guard.leaseContext.signal.aborted) {
        categories.push({
          ...base,
          outcome: 'FAILED',
          partnerCategoryId: null,
          error:
            'A exclusividade da publicacao foi perdida antes de criar a secao.',
        });
        continue;
      }
      if (Date.now() > guard.deadlineAt) {
        categories.push({
          ...base,
          outcome: 'FAILED',
          partnerCategoryId: null,
          error:
            'O orcamento de tempo da publicacao esgotou antes de criar a secao.',
        });
        continue;
      }

      // A INTENCAO VAI AO BANCO ANTES DO FIO. Se o processo morrer entre esta
      // linha e a resposta, o que sobra e um `IN_FLIGHT` — que a publicacao
      // seguinte le como "pode existir la" e manda conferir, em vez de criar de
      // novo. Falhar aqui impede o POST pelo mesmo motivo da leitura.
      try {
        await this.claimCategoryReceipt(receipts, receiptKey, {
          catalogId: derived.partner.catalogId,
          sectionKey,
          creation,
        });
      } catch (error) {
        categories.push({
          ...base,
          outcome: 'FAILED',
          partnerCategoryId: null,
          error: `Nao deu para gravar o recibo da secao: ${describeError(error)}`,
        });
        continue;
      }

      const attempts = receipt?.attempts ?? 0;
      try {
        const created = await adapter.createPartnerCategory(context, {
          catalogId: derived.partner.catalogId,
          name: creation.name,
          sequence: creation.sequence,
        });
        if (!created?.id) {
          // 2xx sem identificador: a secao provavelmente EXISTE la e nos
          // ficamos sem a chave dela. O adapter do iFood ja lanca neste caso;
          // este guarda vale para qualquer outro que devolva id vazio em vez de
          // lancar — a capability promete `{ id: string }` e nada obriga que ele
          // seja preenchido. Lancado aqui de proposito: o catch abaixo ja
          // carimba o recibo e devolve o desfecho nao confirmado.
          throw new IntegrationAdapterError(
            'CATALOG_CATEGORY_ID_ABSENT',
            'O parceiro criou a secao sem devolver o identificador.',
            // NAO prova recusa — ver `EXTERNAL_ORDER_WITHOUT_ID`.
            true,
          );
        }
        await this.stampCategoryReceipt(receipts, receiptKey, attempts, {
          kind: 'SUCCESS',
          providerRef: created.id,
        });
        for (const localCategoryId of creation.localCategoryIds) {
          categoryIdByLocal.set(localCategoryId, created.id);
        }
        categories.push({
          ...base,
          outcome: 'CREATED',
          partnerCategoryId: created.id,
          error: null,
        });
      } catch (error) {
        const outcome = categoryCreationOutcome(error);
        await this.stampCategoryReceipt(
          receipts,
          receiptKey,
          attempts,
          outcome,
        );
        // `UNKNOWN` nao vira "falhou". O parceiro pode ter criado a secao, e
        // "falhou" convida a repetir — que e o que poe a segunda na vitrine.
        const unconfirmed = outcome.kind === 'UNKNOWN';
        categories.push({
          ...base,
          outcome: unconfirmed ? 'UNCONFIRMED' : 'FAILED',
          partnerCategoryId: null,
          error: unconfirmed
            ? `${CATEGORY_UNCONFIRMED_MESSAGE} (${describeError(error)})`
            : describeError(error),
        });
      }
    }

    return { categories, categoryIdByLocal };
  }

  /** Recibo de UMA secao, ou nulo quando ela nunca foi tentada nesta conexao. */
  private readCategoryReceipt(
    receipts: { tenantId: string; connectionId: string },
    idempotencyKey: string,
  ): Promise<CategoryReceipt | null> {
    return this.prisma.providerCommandJournal.findUnique({
      where: {
        connectionId_idempotencyKey: {
          connectionId: receipts.connectionId,
          idempotencyKey,
        },
        // Literal, como no resto do modulo: custa nada e impede a leitura de
        // alcancar o diario de outro cliente.
        tenantId: receipts.tenantId,
      },
      select: {
        status: true,
        providerRef: true,
        attempts: true,
        updatedAt: true,
      },
    });
  }

  /**
   * Reserva a secao no diario antes do POST.
   *
   * Nasce `IN_FLIGHT`, nunca `PENDING`: `PENDING` e o estado que o escoamento
   * elege, e este comando e SINCRONO — um reenvio automatico dele e exatamente
   * o efeito duplicado que o recibo existe para impedir. `upsert` porque a
   * segunda tentativa da mesma secao reencontra a propria linha.
   */
  private claimCategoryReceipt(
    receipts: {
      tenantId: string;
      branchId: string;
      connectionId: string;
      actorId: string;
    },
    idempotencyKey: string,
    target: {
      catalogId: string;
      sectionKey: string;
      creation: CategoryCreationPlan;
    },
  ) {
    return this.prisma.providerCommandJournal.upsert({
      where: {
        connectionId_idempotencyKey: {
          connectionId: receipts.connectionId,
          idempotencyKey,
        },
      },
      create: {
        tenantId: receipts.tenantId,
        branchId: receipts.branchId,
        connectionId: receipts.connectionId,
        merchantRef: target.catalogId,
        externalId: target.sectionKey,
        type: CREATE_CATALOG_CATEGORY_COMMAND,
        status: ProviderCommandStatus.IN_FLIGHT,
        idempotencyKey,
        maxAttempts: CATEGORY_RECEIPT_MAX_ATTEMPTS,
        // O nome CRU (e nao so o normalizado) fica no payload: e ele que foi
        // para o fio, e quem conferir no Portal procura por ele.
        payload: {
          name: target.creation.name,
          sequence: target.creation.sequence,
          localCategoryIds: target.creation.localCategoryIds,
        },
        requestedBy: receipts.actorId,
      },
      update: {
        status: ProviderCommandStatus.IN_FLIGHT,
        lastError: null,
        nextAttemptAt: null,
        requestedBy: receipts.actorId,
      },
    });
  }

  /**
   * Carimba o desfecho no recibo, com a MESMA maquina de estados do diario.
   *
   * NUNCA lanca: o POST ja aconteceu. Um banco engasgado aqui deixa a linha em
   * `IN_FLIGHT`, que e o lado seguro — a publicacao seguinte pede conferencia
   * em vez de criar a secao outra vez.
   */
  private async stampCategoryReceipt(
    receipts: { tenantId: string; connectionId: string },
    idempotencyKey: string,
    attempts: number,
    outcome: CommandOutcome,
    now = new Date(),
  ) {
    const transition = nextCommandState(
      {
        status: ProviderCommandStatus.IN_FLIGHT,
        attempts,
        maxAttempts: CATEGORY_RECEIPT_MAX_ATTEMPTS,
        type: CREATE_CATALOG_CATEGORY_COMMAND,
      },
      outcome,
      now,
    );
    try {
      await this.prisma.providerCommandJournal.update({
        where: {
          connectionId_idempotencyKey: {
            connectionId: receipts.connectionId,
            idempotencyKey,
          },
          tenantId: receipts.tenantId,
        },
        data: {
          status: transition.status,
          attempts: transition.attempts,
          nextAttemptAt: transition.nextAttemptAt,
          providerRef: transition.providerRef ?? undefined,
          lastError: transition.lastError ?? null,
          lastErrorAt: transition.lastError ? now : undefined,
          respondedAt: transition.respondedAt ?? undefined,
        },
      });
    } catch {
      // Ver o cabecalho: ficar em IN_FLIGHT e o desfecho seguro.
    }
  }

  /**
   * Publica os itens do plano: fotos resolvidas ANTES, em paralelo limitado
   * (`ITEM_IMAGE_CONCURRENCY`), e PUTs em paralelo limitado
   * (`ITEM_PUBLISH_CONCURRENCY`), um PUT por item.
   *
   * O `PUT /items` do parceiro nao e transacional em lote: continua UM item
   * por chamada, e cada item do plano recebe UM resultado, inclusive
   * `UNCHANGED` e `SKIPPED`, NA ORDEM DO PLANO — lista incompleta ou fora de
   * ordem obrigaria a tela a inferir por ausencia, e inferir errado aqui e
   * dizer "publicado" sobre item que nao subiu. A atribuibilidade de erro
   * por item nao muda com a concorrencia (cada PUT e uma promessa propria) e
   * o 429 do parceiro continua TRANSIENT, visivel no relatorio.
   *
   * Os cortes (teto de chamadas, prazo de parede, lease perdida) sao decididos
   * na ORDEM do plano, no instante em que cada PUT e iniciado: o mesmo plano
   * com os mesmos tempos produz o mesmo relatorio, e a idempotencia por
   * `externalCode` do PUT nao depende de quem chegou primeiro.
   */
  private async publishItems(params: {
    adapter: IntegrationAdapter & CatalogPublishingAdapter;
    context: AdapterContext;
    plan: PublicationPlan;
    /** O instantaneo que gerou o plano: e dele que saem os grupos ja de la. */
    partner: PartnerCatalogSnapshot;
    categoryIdByLocal: Map<string, string>;
    imageCacheByProduct: Map<string, LocalImageCache>;
    deadlineAt: number;
    leaseContext: BackgroundJobLeaseExecutionContext;
    actorId: string;
    reason: string;
  }): Promise<{
    items: PublishedItemResult[];
    /** Uploads confirmados nesta execucao, para gravar no cache do vinculo. */
    uploadedImages: Map<string, LocalImageCache>;
    uploadedOptionImages: Map<string, Record<string, LocalImageCache>>;
  }> {
    const uploadedImages = new Map<string, LocalImageCache>();
    const uploadedOptionImages = new Map<
      string,
      Record<string, LocalImageCache>
    >();
    const publishedOptionPaths = new Map<string, string>();
    const items = params.plan.items;
    // Um resultado por posicao do plano; preenchido fora de ordem, lido em ordem.
    const results: Array<PublishedItemResult | null> = items.map(() => null);

    // 1) O que NAO vai ao parceiro e decidido antes de qualquer rede:
    //    UNCHANGED. O teto, o prazo, a lease e a categoria sem id sao
    //    conferidos no instante de cada PUT (abaixo), na mesma ordem de antes.
    const candidates: Array<{
      index: number;
      partnerCategoryId: string | null;
    }> = [];
    items.forEach((item, index) => {
      if (item.action === 'UNCHANGED') {
        // Nem e chamado: o parceiro ja tem exatamente isto. Chamar de novo
        // gastaria cota para nao mudar nada. Vale para a foto tambem: o plano
        // so diz UNCHANGED quando provou que a foto de la e a nossa.
        results[index] = { ...itemResultBase(item), outcome: 'UNCHANGED' };
        return;
      }
      candidates.push({
        index,
        partnerCategoryId:
          params.categoryIdByLocal.get(item.localCategoryId) ?? null,
      });
    });

    // 2) Fotos ANTES dos PUTs, em paralelo limitado: `imagePath` viaja no
    //    proprio payload do item. A resolucao nunca lanca — falha vira aviso,
    //    porque foto e acessorio e o preco do item nao pode ficar refem do CDN.
    //    So os candidatos com foto E com secao pagam o download.
    const images = new Map<
      string,
      Awaited<ReturnType<CatalogPublicationService['resolveItemImage']>>
    >();
    // Shared options have one upload per execution, even across many products.
    const imageSources = new Map<string, { imageUrl: string; name: string }>();
    for (const { index, partnerCategoryId } of candidates) {
      if (!partnerCategoryId) continue;
      const item = items[index];
      if (item.imageUrl)
        imageSources.set(item.localProductId, {
          ...item,
          imageUrl: item.imageUrl,
        });
      for (const group of item.optionGroups)
        for (const option of group.options) {
          if (option.imageUrl)
            imageSources.set(`modifier:${option.localModifierId}`, {
              ...option,
              imageUrl: option.imageUrl,
            });
        }
    }
    await mapWithConcurrency(
      [...imageSources],
      ITEM_IMAGE_CONCURRENCY,
      async ([key, source]) => {
        if (
          params.leaseContext.signal.aborted ||
          Date.now() > params.deadlineAt
        )
          return;
        images.set(
          key,
          await this.resolveItemImage({
            adapter: params.adapter,
            context: params.context,
            item: source,
            cache: params.imageCacheByProduct.get(key) ?? null,
          }),
        );
      },
    );

    // 3) PUTs em paralelo limitado, POR CADEIA. Itens que compartilham um
    //    grupo de complementos publicam em SEQUENCIA: o primeiro PUT cria o
    //    grupo e as opcoes, os seguintes so os referenciam (ver
    //    `buildItemUpsertPayload`). Cadeias sem grupo em comum correm em
    //    paralelo como antes. Provado na loja de teste em 11/09/2026: dois
    //    lanches com "Ponto da carne" disparados juntos, cada um com o grupo
    //    inteiro, e o parceiro recusava um dos lotes ("a product with the id
    //    '<opcao>' already exists") — qual deles, dependia da corrida.
    //
    //    `shared` comeca com o que o instantaneo do parceiro ja mostra e
    //    cresce a cada PUT ACEITO. Lote nao confirmado (UNKNOWN) NAO entra:
    //    se o grupo ficou la, o PUT seguinte da cadeia e recusado com motivo
    //    legivel, e a proxima publicacao (instantaneo novo) o referencia.
    //
    //    `calls` conta PUTs INICIADOS — e o teto e o prazo sao conferidos no
    //    inicio de cada um.
    const shared = collectPartnerSharedIds(params.partner);
    const chains = chainBySharedGroups(candidates, ({ index }) =>
      items[index].optionGroups.map((group) => group.localGroupId),
    );
    let calls = 0;
    const publishOne = async ({
      index,
      partnerCategoryId,
    }: (typeof candidates)[number]) => {
      const item = items[index];
      const base = itemResultBase(item);
      // Foto que ficou de fora da etapa 2 (a etapa acabou por prazo/lease)
      // resolve aqui, tarde mas pelo mesmo caminho. Sem URL nao ha o que
      // resolver — e nao se cede o laco (nenhum `await`), para que os cortes
      // abaixo sejam conferidos no MESMO instante em que o PUT e iniciado.
      let image = images.get(item.localProductId) ?? null;
      if (!image && item.imageUrl && partnerCategoryId !== null) {
        image = await this.resolveItemImage({
          adapter: params.adapter,
          context: params.context,
          item,
          cache: params.imageCacheByProduct.get(item.localProductId) ?? null,
        });
      }
      if (!image) image = { imagePath: null, warning: null, freshCache: null };

      // Os cortes, imediatamente antes do PUT: o que decide e o relogio e a
      // lease no instante em que ESTE PUT comecaria.
      if (params.leaseContext.signal.aborted) {
        // Lease perdida significa que outra replica pode estar publicando
        // esta mesma conexao. Continuar seria escrever no catalogo de dois
        // lugares.
        results[index] = {
          ...base,
          outcome: 'SKIPPED',
          skipReason: 'LEASE_LOST',
        };
        return;
      }
      if (calls >= MAX_ITEMS_PER_PUBLICATION) {
        results[index] = { ...base, outcome: 'SKIPPED', skipReason: 'CAP' };
        return;
      }
      if (Date.now() > params.deadlineAt) {
        results[index] = {
          ...base,
          outcome: 'SKIPPED',
          skipReason: 'DEADLINE',
        };
        return;
      }
      if (partnerCategoryId === null) {
        // NUNCA chamar `buildItemUpsertPayload` com categoria vazia: o item
        // subiria pendurado em secao nenhuma, visivel para o cliente e
        // invisivel no cardapio.
        results[index] = {
          ...base,
          outcome: 'SKIPPED',
          skipReason: 'CATEGORY_FAILED',
        };
        return;
      }

      const optionImagePaths = new Map<string, string>();
      const optionCaches: Record<string, LocalImageCache> = {};
      const photoWarnings = image.warning ? [image.warning] : [];
      for (const group of item.optionGroups)
        for (const option of group.options) {
          const resolved = images.get(`modifier:${option.localModifierId}`);
          if (resolved?.imagePath)
            optionImagePaths.set(option.localModifierId, resolved.imagePath);
          if (resolved?.warning)
            photoWarnings.push(`${option.name}: ${resolved.warning}`);
          if (resolved?.imagePath && resolved.warning === null) {
            // A shared option's newest cache may come from another product.
            // Persist that validated cache on this accepted mapping too: a
            // name-only publication must not refresh an older cached photo's
            // timestamp and make it win the next publication's cache lookup.
            const validatedCache =
              resolved.freshCache ??
              params.imageCacheByProduct.get(
                `modifier:${option.localModifierId}`,
              );
            if (validatedCache)
              optionCaches[option.localModifierId] = validatedCache;
          }
        }
      calls += 1;
      const operation = await this.publishReservedItem({
        ...params,
        item,
        partnerCategoryId,
        imagePath: image.imagePath,
        optionImagePaths,
        shared,
      });
      let outcome = operation.outcome;
      let childState: typeof operation.childState | 'PARTIAL' =
        operation.childState;
      const payload = operation.payload;
      if (outcome.kind === 'SUCCESS' && payload) {
        // O que este PUT criou passa a existir para o resto da cadeia: o
        // proximo item com o mesmo grupo so o referencia.
        for (const group of item.optionGroups) {
          shared.groupIds.add(group.localGroupId);
          for (const option of group.options) {
            shared.optionIds.add(option.localModifierId);
          }
        }
      }
      if (outcome.kind === 'SUCCESS' && payload) {
        const sentIds = new Set(payload.products.map((product) => product.id));
        const omittedPhotos = [...optionImagePaths].filter(
          ([id, path]) =>
            !sentIds.has(id) &&
            publishedOptionPaths.get(id) !== path &&
            !params.partner.items.some((entry) =>
              entry.optionGroups?.some((group) =>
                group.options?.some(
                  (option) =>
                    option.id === id &&
                    (option.imagePath === path ||
                      option.imagePath?.endsWith(`/${path}`)),
                ),
              ),
            ),
        );
        // Creating an item must reference existing shared option products, not
        // recreate them. Once the item exists, a full UPDATE may safely change
        // those products. Resolve its partner ID from a fresh, scoped snapshot.
        if (omittedPhotos.length && childState !== 'PUBLISHED') {
          photoWarnings.push(
            'Fotos compartilhadas ainda nao foram enviadas. Primeiro conclua ou resolva os comandos pendentes; depois releia o catalogo para publicar as fotos.',
          );
        }
        if (omittedPhotos.length && childState === 'PUBLISHED') {
          try {
            if (
              params.leaseContext.signal.aborted ||
              Date.now() > params.deadlineAt ||
              calls >= MAX_ITEMS_PER_PUBLICATION
            )
              throw new Error(
                'Prazo de publicacao encerrado; republique para concluir as fotos compartilhadas.',
              );
            const refreshed = await params.adapter.fetchPartnerCatalog(
              params.context,
            );
            const matches = refreshed.items.filter(
              (entry) => entry.externalCode === item.externalCode,
            );
            if (matches.length !== 1)
              throw new Error(
                'O parceiro ainda nao confirmou a identidade do item; republique para concluir as fotos compartilhadas.',
              );
            if (
              params.leaseContext.signal.aborted ||
              Date.now() > params.deadlineAt ||
              calls >= MAX_ITEMS_PER_PUBLICATION
            )
              throw new Error(
                'Prazo de publicacao encerrado; republique para concluir as fotos compartilhadas.',
              );
            calls += 1;
            const updated = await this.publishReservedItem({
              ...params,
              item: { ...item, partnerItemId: matches[0].id, action: 'UPDATE' },
              partner: refreshed,
              partnerCategoryId,
              imagePath: image.imagePath,
              optionImagePaths,
              includePatches: false,
            });
            if (updated.outcome.kind !== 'SUCCESS') {
              outcome = updated.outcome;
              throw new Error(updated.outcome.error);
            }
            if (updated.childState !== 'PUBLISHED')
              childState = updated.childState;
            for (const [id] of omittedPhotos) sentIds.add(id);
          } catch (error) {
            if (outcome.kind === 'SUCCESS' && childState === 'PUBLISHED')
              childState = 'PARTIAL';
            photoWarnings.push(
              `Fotos de complementos compartilhados: ${describeError(error)}`,
            );
          }
        }
        for (const [id, path] of optionImagePaths)
          if (sentIds.has(id)) publishedOptionPaths.set(id, path);
        const accepted = Object.fromEntries(
          Object.entries(optionCaches).filter(([id]) => sentIds.has(id)),
        );
        if (Object.keys(accepted).length)
          uploadedOptionImages.set(item.localProductId, accepted);
      }
      if (outcome.kind === 'SUCCESS' && image.freshCache) {
        // So cacheia foto de item ACEITO: um PUT recusado nao provou nada
        // sobre o que a loja mostra.
        uploadedImages.set(item.localProductId, image.freshCache);
      }
      results[index] = {
        ...base,
        outcome: operation.skipReason
          ? 'SKIPPED'
          : outcome.kind === 'SUCCESS'
            ? childState
            : publishedOutcome(outcome),
        skipReason: operation.skipReason ?? null,
        providerRef:
          outcome.kind === 'SUCCESS' ? (outcome.providerRef ?? null) : null,
        error:
          outcome.kind === 'SUCCESS'
            ? childState === 'PUBLISHED'
              ? null
              : childState === 'PARTIAL'
                ? 'Parte do item foi confirmada. Releia o catalogo e revise a foto pendente.'
                : 'A publicacao estrutural foi confirmada; consulte os comandos de preco e disponibilidade pendentes.'
            : outcome.error.slice(0, PROVIDER_ERROR_MAX_CHARS),
        ...describeItemFailure(outcome),
        photoWarning: photoWarnings.length
          ? photoWarnings.join('; ').slice(0, PROVIDER_ERROR_MAX_CHARS)
          : null,
      };
    };
    await mapWithConcurrency(
      chains,
      ITEM_PUBLISH_CONCURRENCY,
      async (chain) => {
        // `for` sequencial de proposito: e a ordem DENTRO da cadeia que faz o
        // primeiro PUT criar o grupo e o seguinte so referencia-lo.
        for (const candidate of chain) await publishOne(candidate);
      },
    );

    return {
      // Toda posicao foi escrita por uma das tres etapas; o filtro e so para
      // o tipo. Um buraco aqui seria bug, nao estado.
      items: results.filter(
        (entry): entry is PublishedItemResult => entry !== null,
      ),
      uploadedImages,
      uploadedOptionImages,
    };
  }

  /** One durable remote operation. A fresh snapshot is read only after reservation. */
  private async publishReservedItem(params: {
    adapter: IntegrationAdapter & CatalogPublishingAdapter;
    context: AdapterContext;
    item: ItemPlan;
    partner: PartnerCatalogSnapshot;
    partnerCategoryId: string;
    imagePath: string | null;
    optionImagePaths: ReadonlyMap<string, string>;
    actorId: string;
    reason: string;
    includePatches?: boolean;
    shared?: PartnerSharedIds;
    deadlineAt: number;
    leaseContext: BackgroundJobLeaseExecutionContext;
  }): Promise<{
    outcome: CommandOutcome;
    childState: 'PUBLISHED' | 'QUEUED' | 'UNKNOWN' | 'REJECTED';
    payload: ReturnType<typeof buildItemUpsertPayload> | null;
    skipReason?: 'DEADLINE' | 'LEASE_LOST';
  }> {
    let reservation: Awaited<ReturnType<typeof reserveCatalogPublication>>;
    try {
      reservation = await reserveCatalogPublication(
        this.prisma,
        params.context,
        params.item,
        params.partner,
        params.actorId,
        params.reason,
        params.includePatches,
        new Set(params.shared?.optionIds),
      );
    } catch (error) {
      // Another writer may have reserved after the read-only preflight. Nothing
      // from this item was sent; report it without discarding earlier results.
      return {
        outcome: { kind: 'TRANSIENT', error: describeError(error) },
        childState: 'QUEUED',
        payload: null,
      };
    }
    const { parent, children } = reservation;
    let receipt: CatalogRemoteReceipt | undefined;
    let payload: ReturnType<typeof buildItemUpsertPayload> | null = null;
    let outcome: CommandOutcome;
    let writeStarted = false;
    let skipReason: 'DEADLINE' | 'LEASE_LOST' | undefined;
    try {
      const fresh = await params.adapter.fetchPartnerCatalog(params.context);
      if (
        params.item.partnerItemId &&
        !fresh.items.some((item) => item.id === params.item.partnerItemId)
      )
        throw new Error(
          'CATALOG_PUBLICATION_PLAN_STALE: o item deixou de existir no parceiro.',
        );
      if (
        !params.item.partnerItemId &&
        fresh.items.some(
          (item) => item.externalCode === params.item.externalCode,
        )
      )
        throw new Error(
          'CATALOG_PUBLICATION_PLAN_STALE: o parceiro ja criou este item.',
        );
      const oldOptions = new Set(
        params.partner.items.flatMap((item) =>
          (item.optionGroups ?? []).flatMap((group) =>
            (group.options ?? []).map((option) => option.id),
          ),
        ),
      );
      const newOptions = new Set(
        fresh.items.flatMap((item) =>
          (item.optionGroups ?? []).flatMap((group) =>
            (group.options ?? []).map((option) => option.id),
          ),
        ),
      );
      for (const id of params.shared?.optionIds ?? []) {
        if (oldOptions.has(id)) continue;
        oldOptions.add(id);
        // CREATE only references these confirmed shared options. UPDATE must
        // actually read them, because its PUT includes their preserved values.
        if (!params.item.partnerItemId) newOptions.add(id);
      }
      if (
        params.item.optionGroups.some((group) =>
          group.options.some(
            (option) =>
              oldOptions.has(option.localModifierId) !==
              newOptions.has(option.localModifierId),
          ),
        )
      )
        throw new Error(
          'CATALOG_PUBLICATION_PLAN_STALE: os complementos do parceiro mudaram.',
        );
      const shared = collectPartnerSharedIds(fresh);
      // A prior confirmed create in this same chain may not be listed yet.
      for (const id of params.shared?.groupIds ?? []) shared.groupIds.add(id);
      for (const id of params.shared?.optionIds ?? []) shared.optionIds.add(id);
      payload = buildItemUpsertPayload(
        params.item,
        params.partnerCategoryId,
        params.imagePath,
        shared,
        params.optionImagePaths,
        fresh,
      );
      if (
        needsCatalogStructurePut(
          params.item,
          params.partnerCategoryId,
          fresh,
          params.imagePath,
          params.optionImagePaths,
        )
      ) {
        const optionIds = new Set(
          params.item.optionGroups.flatMap((group) =>
            group.options.map((option) => option.localModifierId),
          ),
        );
        if (
          fresh.items.some(
            (item) =>
              (item.id === params.item.partnerItemId ||
                item.optionGroups?.some((group) =>
                  group.options?.some((option) => optionIds.has(option.id)),
                )) &&
              item.publicationStateVerified === false,
          )
        )
          throw new Error(
            'CATALOG_PUBLICATION_PLAN_STALE: preco ou disponibilidade nao comprovados no parceiro.',
          );
        if (params.leaseContext.signal.aborted) skipReason = 'LEASE_LOST';
        else if (Date.now() > params.deadlineAt) skipReason = 'DEADLINE';
        if (skipReason) throw new Error(`CATALOG_PUBLICATION_${skipReason}`);
        if (!payload.item.id) payload.item.id = randomUUID();
        writeStarted = true;
        outcome = await params.adapter.publishPartnerItem(
          params.context,
          payload,
          {
            idempotencyKey: parent.idempotencyKey,
            onAccepted: async (entries) => {
              receipt = entries.find(
                (entry) => entry.idempotencyKey === parent.idempotencyKey,
              )?.receipt;
              await recordCatalogAcceptance(
                this.prisma,
                params.context.tenantId,
                [parent],
                entries,
              );
            },
          },
        );
      } else
        outcome = {
          kind: 'SUCCESS',
          providerRef: 'CATALOG_STRUCTURE_UNCHANGED',
        };
    } catch (error) {
      outcome = {
        kind: writeStarted ? 'UNKNOWN' : 'TRANSIENT',
        error: describeError(error),
      };
    }
    const persisted = await settleCatalogPublication(
      this.prisma,
      parent,
      outcome,
      receipt,
    );
    if (!persisted)
      return {
        outcome: {
          kind: 'UNKNOWN',
          error: 'CATALOG_PUBLICATION_SETTLEMENT_CONFLICT',
        },
        childState: 'UNKNOWN',
        payload,
      };
    const childState =
      outcome.kind === 'SUCCESS'
        ? await dispatchPublicationChildren(
            this.prisma,
            params.adapter,
            params.context,
            children,
          )
        : 'UNKNOWN';
    return { outcome, childState, payload, skipReason };
  }

  /**
   * Resolve a foto que acompanha o PUT do item.
   *
   * O upload NAO e repetido a cada publicacao: o cache do vinculo guarda o
   * sha256 do ultimo envio e o caminho que o parceiro devolveu. Bytes iguais
   * reusam o caminho (o arquivo ja vive no CDN deles); bytes diferentes — ou
   * cache ausente — sobem de novo. E por hash dos BYTES, nao pela URL: a URL
   * local pode ser reescrita sem a imagem mudar, e a imagem pode mudar atras
   * da mesma URL.
   *
   * NUNCA lanca. Qualquer falha (download, hash, upload, provider sem
   * endpoint) degrada para `warning`, mantendo o caminho cacheado quando
   * existe — foto antiga na vitrine e melhor que vitrine sem foto, e as duas
   * sao melhores que um item sem preco atualizado.
   */
  private async resolveItemImage(params: {
    adapter: CatalogPublishingAdapter;
    context: AdapterContext;
    item: Pick<ItemPlan, 'imageUrl' | 'name'>;
    cache: LocalImageCache | null;
  }): Promise<{
    imagePath: string | null;
    warning: string | null;
    /** Preenchido quando o cache do vinculo precisa ser (re)gravado. */
    freshCache: LocalImageCache | null;
  }> {
    const { item, cache } = params;
    if (!item.imageUrl) {
      // Sem foto local nao ha o que subir — e nao mandamos `imagePath` nenhum,
      // para nao apagar uma foto posta pelo portal.
      return { imagePath: null, warning: null, freshCache: null };
    }
    try {
      const downloaded = await this.downloadImage(item.imageUrl);
      const sha256 = createHash('sha256')
        .update(downloaded.bytes)
        .digest('hex');
      if (cache && cache.sha256 === sha256) {
        // O arquivo ja esta no CDN do parceiro. Reenviar o caminho no PUT e
        // idempotente e gratis; reenviar os BYTES gastaria upload para nada.
        const freshCache =
          cache.sourceUrl === item.imageUrl
            ? null
            : { ...cache, sourceUrl: item.imageUrl };
        return { imagePath: cache.partnerPath, warning: null, freshCache };
      }
      if (!params.adapter.uploadCatalogImage) {
        return {
          imagePath: cache?.partnerPath ?? null,
          warning: 'O provider nao suporta upload de imagem.',
          freshCache: null,
        };
      }
      const uploaded = await params.adapter.uploadCatalogImage(params.context, {
        base64: downloaded.bytes.toString('base64'),
        contentType: downloaded.contentType,
      });
      return {
        imagePath: uploaded.imagePath,
        warning: null,
        freshCache: {
          sourceUrl: item.imageUrl,
          sha256,
          partnerPath: uploaded.imagePath,
        },
      };
    } catch (error) {
      return {
        imagePath: cache?.partnerPath ?? null,
        warning: describeError(error),
        freshCache: null,
      };
    }
  }

  /**
   * Baixa os bytes da foto local. Metodo proprio para o teste substituir sem
   * abrir conexoes externas.
   *
   * O prazo cobre a chamada INTEIRA (DNS, TLS, cabecalhos + corpo): a URL e
   * texto livre do operador, e um host que aceita conexao e goteja bytes
   * ficaria pendurado nos timeouts de minutos do undici — segurando a lease e
   * o orcamento de parede da publicacao, que so e conferido entre itens.
   */
  private async downloadImage(
    url: string,
    timeoutMs: number = IMAGE_DOWNLOAD_TIMEOUT_MS,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    try {
      const { bytes, contentType } = await downloadPublicHttps(url, {
        maxBytes: MAX_IMAGE_BYTES,
        timeoutMs,
      });
      if (bytes.length === 0) {
        throw new Error('Download da imagem devolveu um arquivo vazio.');
      }
      return {
        bytes,
        contentType:
          contentType && contentType.startsWith('image/')
            ? contentType
            : 'image/jpeg',
      };
    } catch (error) {
      if (
        error instanceof PublicDownloadError &&
        error.code === 'DOWNLOAD_TIMEOUT'
      ) {
        throw new Error(
          `Download da imagem excedeu o tempo limite de ${Math.ceil(timeoutMs / 1000)}s.`,
          { cause: error },
        );
      }
      if (
        error instanceof PublicDownloadError &&
        error.code === 'DOWNLOAD_TOO_LARGE'
      ) {
        throw new Error('A imagem excede o limite de 5 MB do iFood.', {
          cause: error,
        });
      }
      if (
        error instanceof PublicDownloadError &&
        error.code === 'DOWNLOAD_URL_BLOCKED'
      ) {
        throw new Error(
          'A foto exige uma URL HTTPS publica, sem redirecionamento.',
          { cause: error },
        );
      }
      if (
        error instanceof PublicDownloadError &&
        error.code === 'DOWNLOAD_HTTP_ERROR'
      ) {
        throw new Error(`Download da imagem falhou com HTTP ${error.status}.`, {
          cause: error,
        });
      }
      throw error;
    }
  }

  /**
   * Garante o `IntegrationMapping` de cada item que esta publicado no parceiro.
   *
   * E isto que faz o pedido voltar JA mapeado: o materializador de pedido de
   * canal so casa produto por linha viva de mapping. Sem esta etapa, publicar
   * cardapio nao resolveria o mapeamento manual e o beneficio estrutural da
   * feature seria falso.
   *
   * Vale tambem para `UNCHANGED`: item que casou por `externalCode` ESTA
   * publicado, e a publicacao anterior pode ter sido feita antes desta etapa
   * existir. Linha que ja aponta certo nao e reescrita — republicar um cardapio
   * intacto abriria uma transacao por item para nao mudar nada.
   */
  private async linkPublishedItems(params: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    executionRevision: number;
    actorId: string;
    items: PublishedItemResult[];
    /** Fotos que subiram nesta execucao — o cache delas mora no vinculo. */
    uploadedImages: Map<string, LocalImageCache>;
    uploadedOptionImages: Map<string, Record<string, LocalImageCache>>;
  }) {
    const linkable = params.items.filter(
      (item) => item.outcome === 'PUBLISHED' || item.outcome === 'UNCHANGED',
    );
    if (linkable.length === 0) return;

    let live: Array<{
      localEntityId: string;
      externalId: string;
      externalNameKey: string | null;
    }>;
    try {
      live = await this.prisma.integrationMapping.findMany({
        where: {
          tenantId: params.tenantId,
          branchId: params.branchId,
          connectionId: params.connectionId,
          executionRevision: params.executionRevision,
          externalEntityType: IntegrationEntityType.PRODUCT,
          localEntityType: 'Product',
          localEntityId: { in: linkable.map((item) => item.localProductId) },
          archivedAt: null,
        },
        select: {
          localEntityId: true,
          externalId: true,
          externalNameKey: true,
        },
      });
    } catch (error) {
      // Os PUTs no parceiro JA aconteceram. Deixar esta leitura subir jogaria
      // fora as DUAS copias do relatorio de uma vez (a resposta HTTP e o
      // auditLog que ainda nao foi gravado) por causa de um banco engasgado —
      // exatamente o unico caso em que o operador ficaria sem saber o que
      // subiu. O vinculo que faltou vira `mappingError`, que ja obriga revisao.
      const message = describeError(error);
      for (const item of linkable) {
        item.mappingWritten = false;
        item.mappingError = message;
      }
      return;
    }
    const liveByProduct = new Map(
      live.map((mapping) => [mapping.localEntityId, mapping]),
    );

    for (const item of linkable) {
      const nameKey = productNameKey(item.name);
      const current = liveByProduct.get(item.localProductId);
      const uploadedImage = params.uploadedImages.get(item.localProductId);
      const optionImages = params.uploadedOptionImages.get(item.localProductId);
      if (
        current &&
        current.externalId === item.localProductId &&
        current.externalNameKey === nameKey &&
        // Foto nova exige a escrita mesmo com o vinculo ja certo: e no
        // metadata dele que o cache de hash vive, e pular a gravacao faria a
        // proxima publicacao subir os mesmos bytes de novo.
        !uploadedImage &&
        !optionImages
      ) {
        item.mappingWritten = true;
        continue;
      }
      try {
        await this.writeMapping({
          tenantId: params.tenantId,
          branchId: params.branchId,
          connectionId: params.connectionId,
          actorId: params.actorId,
          productId: item.localProductId,
          nameKey,
          image: uploadedImage ?? null,
          optionImages,
        });
        item.mappingWritten = true;
      } catch (error) {
        // O item ESTA publicado. Derrubar a publicacao por causa do vinculo
        // trocaria um problema pequeno (pedido que volta sem mapeamento, que a
        // reconciliacao resolve) por um grande (relatorio perdido).
        item.mappingWritten = false;
        item.mappingError = describeError(error);
      }
    }
  }

  private writeMapping(params: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    actorId: string;
    productId: string;
    nameKey: string;
    image: LocalImageCache | null;
    optionImages?: Record<string, LocalImageCache>;
  }) {
    return this.prisma.$transaction(async (tx) => {
      // `executionRevision` lido AGORA e cercado por FOR UPDATE: mapping
      // gravado com revisao velha e invisivel para o materializador, e uma
      // atualizacao de conexao concorrente mudaria a revisao entre a leitura e
      // a escrita.
      const connections = await tx.$queryRaw<
        Array<{ executionRevision: number }>
      >(Prisma.sql`
        SELECT "executionRevision"
        FROM "IntegrationConnection"
        WHERE "id" = ${params.connectionId}
          AND "tenantId" = ${params.tenantId}
          AND "branchId" = ${params.branchId}
        FOR UPDATE
      `);
      const executionRevision = connections[0]?.executionRevision;
      if (executionRevision === undefined) {
        throw new BadRequestException('Integracao nao encontrada.');
      }

      const existing = await tx.integrationMapping.findFirst({
        where: {
          tenantId: params.tenantId,
          branchId: params.branchId,
          connectionId: params.connectionId,
          executionRevision,
          localEntityType: 'Product',
          localEntityId: params.productId,
          archivedAt: null,
        },
        select: { id: true, externalId: true, metadata: true },
      });

      // O cache de foto SOBREVIVE a reescritas que nao envolvem foto: montar o
      // metadata do zero apagaria o hash do ultimo upload, e a publicacao
      // seguinte reenviaria os mesmos bytes por ter "esquecido" que ja subiu.
      const preservedImage = readImageCache(existing?.metadata);
      const image = params.image ?? preservedImage;
      const optionImages = {
        ...readOptionImageCaches(existing?.metadata),
        ...params.optionImages,
      };
      const metadata = {
        ...(Object.keys(optionImages).length ? { optionImages } : {}),
        strategy: 'CATALOG_PUBLICATION',
        publishedAt: new Date().toISOString(),
        ...(image ? { image } : {}),
        ...(existing && existing.externalId !== params.productId
          ? { previousExternalId: existing.externalId }
          : {}),
      };

      if (existing) {
        // ATUALIZA a linha existente em vez de criar uma segunda: a unicidade
        // parcial por (connectionId, executionRevision, localEntityType,
        // localEntityId) e um indice de migration, e um produto local responde
        // por UM externalId. Criar a segunda daria P2002.
        //
        // O caso real e o codigo sorteado do sandbox: o operador mapeou a mao,
        // e a publicacao substitui aquele codigo pelo nosso id.
        await tx.integrationMapping.updateMany({
          where: {
            id: existing.id,
            tenantId: params.tenantId,
            branchId: params.branchId,
            connectionId: params.connectionId,
          },
          data: {
            externalEntityType: IntegrationEntityType.PRODUCT,
            externalId: params.productId,
            externalNameKey: params.nameKey,
            confidence: 1,
            createdBy: params.actorId,
            metadata,
          },
        });
        return;
      }

      await tx.integrationMapping.create({
        data: {
          tenantId: params.tenantId,
          branchId: params.branchId,
          connectionId: params.connectionId,
          executionRevision,
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: params.productId,
          // Rede de seguranca para parceiro de codigo instavel: e a MESMA
          // linha, achavel tambem pelo nome normalizado.
          externalNameKey: params.nameKey,
          localEntityType: 'Product',
          localEntityId: params.productId,
          confidence: 1,
          createdBy: params.actorId,
          metadata,
        },
      });
    });
  }

  /** Conexao + adapter + contexto de execucao, com a capability provada. */
  private async resolve(user: JwtPayload, publicId: string) {
    const branchId = this.requireBranch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    this.connections.assertManagementScope(connection);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    if (!supportsCatalogPublication(adapter)) {
      throw new BadRequestException({
        code: 'INTEGRATION_CATALOG_PUBLICATION_UNSUPPORTED',
        message: `O provider ${connection.provider} nao publica cardapio.`,
      });
    }
    // `context` ja aplica a politica de execucao (versao do adapter, modo,
    // config do provedor). Reimplementar aqui abriria uma segunda porta.
    const context = this.connections.context(connection);
    return { branchId, connection, adapter, context };
  }

  /** Le parceiro + cardapio e devolve o plano com a assinatura da decisao. */
  private async derive(
    scope: { tenantId: string; branchId: string },
    connection: { id: string; executionRevision: number },
    adapter: CatalogPublishingAdapter,
    context: AdapterContext,
  ): Promise<DerivedPublication> {
    let partner: PartnerCatalogSnapshot & { catalogId: string };
    try {
      partner = await adapter.fetchPartnerCatalog(context);
    } catch (error) {
      if (error instanceof IntegrationAdapterError) {
        // `IntegrationAdapterError` e um Error puro: sem esta traducao o Nest
        // devolveria 500 "Internal server error" e jogaria fora a mensagem
        // acionavel do adapter ("Leitura recusada com HTTP 403", "merchantId
        // ausente") — que e exatamente o que o operador consegue corrigir.
        throw new BadGatewayException({
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        });
      }
      if (error instanceof IfoodProductionDenied)
        throw ifoodProductionDeniedHttp(error);
      throw error;
    }
    const menu = await this.loadMenu(scope, connection);
    const mappedPartnerItemByLocalProduct = await this.loadPartnerItemLinks(
      scope,
      connection,
    );
    let pure = planCatalogPublication({
      products: menu.products,
      partner,
      mappedPartnerItemByLocalProduct,
    });

    // O planejador puro so prova a foto por URL + caminho — ele nao enxerga os
    // bytes ATUAIS da URL, e `Product.imageUrl` e texto livre do operador:
    // trocar o arquivo NO LUGAR (mesma URL) e um uso real. Sem esta
    // verificacao, o item ficaria UNCHANGED para sempre, o preview diria "nada
    // a publicar" e a foto velha nunca sairia da loja — exatamente o caso que
    // o pipeline de hash existe para cobrir e que o UNCHANGED tornava
    // inalcancavel. So os itens que ficaram UNCHANGED por causa do cache pagam
    // o download; falha de download nao inventa UPDATE (conservador: mantem o
    // comportamento de hoje, e o publish avisaria se a foto fosse necessaria).
    const staleImageProducts = await this.findStaleImageCaches(
      pure,
      menu.imageCacheByProduct,
    );
    if (staleImageProducts.size > 0) {
      const products = menu.products.map((product) =>
        staleImageProducts.has(product.id)
          ? {
              ...product,
              imageCache: null,
              modifierGroups: product.modifierGroups?.map((group) => ({
                ...group,
                options: group.options.map((option) => ({
                  ...option,
                  imageCache: null,
                })),
              })),
            }
          : product,
      );
      pure = planCatalogPublication({
        products,
        partner,
        mappedPartnerItemByLocalProduct,
      });
    }

    // Compor sem mutar o resultado do modulo puro: os impedimentos de leitura
    // (produto sem categoria) somam aos que o planejador encontrou.
    const plan: PublicationPlan = {
      ...pure,
      blockers: [...pure.blockers, ...menu.blockers],
    };
    return {
      partner,
      plan,
      categoriesToCreate: planCategoryCreations(plan, partner),
      planFingerprint: publicationFingerprint(plan, partner),
      imageCacheByProduct: menu.imageCacheByProduct,
    };
  }

  /**
   * Produtos cujo cache de foto mente sobre a URL: bytes atuais != sha256 do
   * ultimo upload.
   *
   * So conferimos quem ficou UNCHANGED com foto e cache — e o unico caso em
   * que a mentira do cache tem consequencia (o publish pula o item inteiro e o
   * pipeline de hash nunca roda). Item UPDATE ja passa por `resolveItemImage`,
   * que decide por hash de qualquer forma. O cache segue disponivel para o
   * pipeline mesmo quando demovido do PLANO: e dele que sai o `partnerPath` de
   * fallback quando o upload falha.
   */
  private async findStaleImageCaches(
    plan: PublicationPlan,
    imageCacheByProduct: Map<string, LocalImageCache>,
  ): Promise<Set<string>> {
    const stale = new Set<string>();
    const suspects = new Map<
      string,
      { imageUrl: string; productIds: Set<string> }
    >();
    for (const item of plan.items) {
      if (item.action !== 'UNCHANGED') continue;
      const sources = [
        { key: item.localProductId, imageUrl: item.imageUrl },
        ...item.optionGroups.flatMap((group) =>
          group.options.map((option) => ({
            key: `modifier:${option.localModifierId}`,
            imageUrl: option.imageUrl,
          })),
        ),
      ];
      for (const source of sources) {
        if (!source.imageUrl || !imageCacheByProduct.has(source.key)) continue;
        const suspect = suspects.get(source.key) ?? {
          imageUrl: source.imageUrl,
          productIds: new Set<string>(),
        };
        suspect.productIds.add(item.localProductId);
        suspects.set(source.key, suspect);
      }
    }
    await mapWithConcurrency(
      [...suspects],
      ITEM_IMAGE_CONCURRENCY,
      async ([key, source]) => {
        const cache = imageCacheByProduct.get(key);
        if (!cache) return;
        try {
          const downloaded = await this.downloadImage(source.imageUrl);
          const sha256 = createHash('sha256')
            .update(downloaded.bytes)
            .digest('hex');
          if (sha256 !== cache.sha256)
            for (const productId of source.productIds) stale.add(productId);
        } catch {
          // A transient CDN failure does not prove that the published photo changed.
        }
      },
    );
    return stale;
  }

  /**
   * Cardapio da filial como o planejador precisa ver.
   *
   * Fonte: todos os produtos ATIVOS da filial, a mesma de que o diagnostico
   * cardapio-x-estoque usa. `MenuVersion` fica de fora nesta versao — decisao
   * consciente: versao de cardapio e recorte de vitrine, e publicar por versao
   * exigiria escolher qual, decisao que ainda nao existe na tela.
   */
  private async loadMenu(
    scope: { tenantId: string; branchId: string },
    connection: {
      id: string;
      executionRevision: number;
      brandId?: string | null;
    },
  ) {
    const rows = await this.prisma.product.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        isActive: true,
        ...connectionProductScope(connection.brandId),
      },
      // ORDENACAO EXPLICITA E OBRIGATORIA: o fingerprint e sensivel a ordem de
      // array. Sem isto, preview e publish gerariam assinaturas diferentes para
      // o mesmo cardapio e toda publicacao honesta voltaria 409.
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        description: true,
        imageUrl: true,
        priceCents: true,
        isActive: true,
        isAvailable: true,
        categoryId: true,
        category: { select: { id: true, name: true } },
        channelPrices: {
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            connectionId: connection.id,
          },
          select: { priceCents: true },
          take: 1,
        },
      },
    });

    // Complementos agora SOBEM com o item — quem decide o que sobe (opcao
    // inativa fora, grupo obrigatorio sem opcao ativa vira impedimento) e o
    // planejador puro. Aqui so se carrega o dado, em consultas separadas
    // cruzadas em memoria, nunca `include`: o guard de isolamento do Prisma so
    // inspeciona linhas de topo.
    const links = await this.prisma.productModifierGroup.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { productId: true, modifierGroupId: true, sortOrder: true },
    });
    const groups = links.length
      ? await this.prisma.modifierGroup.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            isActive: true,
          },
          select: {
            id: true,
            name: true,
            isRequired: true,
            minSelected: true,
            maxSelected: true,
            isActive: true,
          },
        })
      : [];
    const modifiers = groups.length
      ? await this.prisma.modifier.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            modifierGroupId: { in: groups.map((group) => group.id) },
          },
          select: {
            id: true,
            modifierGroupId: true,
            imageUrl: true,
            name: true,
            priceCents: true,
            isActive: true,
            sortOrder: true,
          },
        })
      : [];
    const imageCacheByProduct = await this.loadImageCaches(
      scope,
      connection,
      rows
        .filter(
          (row) =>
            row.imageUrl || modifiers.some((modifier) => modifier.imageUrl),
        )
        .map((row) => row.id),
    );
    const optionsByGroup = new Map<string, typeof modifiers>();
    for (const modifier of modifiers) {
      const bucket = optionsByGroup.get(modifier.modifierGroupId) ?? [];
      bucket.push(modifier);
      optionsByGroup.set(modifier.modifierGroupId, bucket);
    }
    const groupById = new Map(groups.map((group) => [group.id, group]));
    const groupsByProduct = new Map<string, LocalModifierGroup[]>();
    for (const link of links) {
      const group = groupById.get(link.modifierGroupId);
      // Vinculo para grupo inativo/inexistente e cardapio arquivado: nao sobe
      // e nao trava, igual a produto inativo.
      if (!group) continue;
      const bucket = groupsByProduct.get(link.productId) ?? [];
      bucket.push({
        id: group.id,
        name: group.name,
        isRequired: group.isRequired,
        minSelected: group.minSelected,
        maxSelected: group.maxSelected,
        isActive: group.isActive,
        // O sortOrder que vale e o do VINCULO: e a posicao do grupo NESTE
        // produto, que e o que o cliente ve.
        sortOrder: link.sortOrder,
        options: (optionsByGroup.get(group.id) ?? []).map((modifier) => ({
          id: modifier.id,
          imageUrl: modifier.imageUrl ?? null,
          imageCache:
            imageCacheByProduct.get(`modifier:${modifier.id}`) ?? null,
          name: modifier.name,
          priceCents: modifier.priceCents,
          isActive: modifier.isActive,
          sortOrder: modifier.sortOrder,
        })),
      });
      groupsByProduct.set(link.productId, bucket);
    }

    const products: LocalMenuProduct[] = [];
    const blockers: PublicationBlocker[] = [];
    for (const row of rows) {
      if (!row.category) {
        // `Product.categoryId` e opcional. Inventar categoria vazia faria o
        // parceiro criar uma secao sem nome na loja do cliente; ficar de fora
        // sem avisar esconderia produto que o operador espera ver publicado.
        blockers.push({ code: 'MISSING_CATEGORY', name: row.name });
        continue;
      }
      products.push({
        id: row.id,
        name: row.name,
        description: row.description,
        priceCents: row.priceCents,
        isActive: row.isActive,
        isAvailable: row.isAvailable,
        categoryId: row.category.id,
        categoryName: row.category.name,
        // `??` e nao `||`: zero e preco valido (brinde, item de campanha), e
        // `||` transformaria zero em "sem preco de canal", publicando o preco
        // do salao no lugar de um preco que alguem decidiu.
        channelPriceCents: row.channelPrices[0]?.priceCents ?? null,
        modifierGroups: groupsByProduct.get(row.id) ?? [],
        imageUrl: row.imageUrl,
        imageCache: imageCacheByProduct.get(row.id) ?? null,
      });
    }
    return { products, blockers, imageCacheByProduct };
  }

  /**
   * Vinculo produto local -> item DO PARCEIRO, quando ele existe.
   *
   * A leitura filtra `externalId !== localEntityId` de proposito, e o filtro e
   * o contrato entre os dois sentidos do espelho:
   * - a PUBLICACAO grava `externalId = id do nosso produto` (o codigo que ela
   *   acabou de carimbar la), entao esses vinculos nao apontam para item
   *   nenhum do parceiro e nao servem para casar;
   * - a IMPORTACAO grava `externalId = id do item no parceiro`, que e
   *   exatamente o que o planejador precisa para dizer UPDATE em vez de CREATE.
   *
   * Sem o filtro, um produto publicado casaria consigo mesmo por um id que nao
   * existe no catalogo de la — sem efeito, mas mentindo no unico lugar onde a
   * duplicacao de item se decide.
   */
  private async loadPartnerItemLinks(
    scope: { tenantId: string; branchId: string },
    connection: { id: string; executionRevision: number },
  ): Promise<Map<string, string>> {
    const rows = await this.prisma.integrationMapping.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: connection.id,
        executionRevision: connection.executionRevision,
        externalEntityType: IntegrationEntityType.PRODUCT,
        localEntityType: 'Product',
        archivedAt: null,
      },
      select: { localEntityId: true, externalId: true },
    });
    const links = new Map<string, string>();
    for (const row of rows) {
      if (row.externalId === row.localEntityId) continue;
      links.set(row.localEntityId, row.externalId);
    }
    return links;
  }

  /**
   * Cache de foto por produto, lido do metadata do vinculo.
   *
   * E o que permite ao planejador dizer "a foto de la e a nossa" e ao pipeline
   * pular o upload de bytes repetidos. So consulta quando ha produto com foto:
   * o caso comum hoje (cardapio sem fotos) nao paga a leitura.
   */
  private async loadImageCaches(
    scope: { tenantId: string; branchId: string },
    connection: { id: string; executionRevision: number },
    productIds: string[],
  ): Promise<Map<string, LocalImageCache>> {
    const caches = new Map<string, LocalImageCache>();
    if (productIds.length === 0) return caches;
    const mappings = await this.prisma.integrationMapping.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: connection.id,
        executionRevision: connection.executionRevision,
        localEntityType: 'Product',
        localEntityId: { in: productIds },
        archivedAt: null,
      },
      select: { localEntityId: true, metadata: true },
    });
    // Shared option caches can exist in several product mappings. The latest
    // confirmed publication wins; DB row order must not revive an older image.
    const publicationTime = (metadata: unknown) =>
      metadata &&
      typeof metadata === 'object' &&
      typeof (metadata as Record<string, unknown>).publishedAt === 'string'
        ? String((metadata as Record<string, unknown>).publishedAt)
        : '';
    const ordered = [...mappings].sort((left, right) =>
      publicationTime(right.metadata).localeCompare(
        publicationTime(left.metadata),
      ),
    );
    for (const mapping of ordered) {
      const image = readImageCache(mapping.metadata);
      if (image) caches.set(mapping.localEntityId, image);
      for (const [id, cache] of Object.entries(
        readOptionImageCaches(mapping.metadata),
      )) {
        const key = `modifier:${id}`;
        if (!caches.has(key)) caches.set(key, cache);
      }
    }
    return caches;
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}

/** A linha do diario lida como recibo de UMA secao. */
type CategoryReceipt = {
  status: ProviderCommandStatus;
  providerRef: string | null;
  attempts: number;
  updatedAt: Date;
};

/**
 * Excecao de `createPartnerCategory` -> desfecho de comando.
 *
 * A pergunta nao e "deu erro?", e "o parceiro PROVOU que nao criou?". So duas
 * coisas provam: a recusa explicita dele (4xx, `retryable === false`) e a
 * requisicao que nunca saiu deste processo (embargo do rate limiter, disjuntor).
 * Todo o resto — timeout, socket cortado, 5xx, 2xx sem id — e efeito
 * DESCONHECIDO, e vira recibo que pede conferencia em vez de liberar um segundo
 * POST.
 *
 * NAO reusa `commandOutcomeFromError`: aquele mapa serve aos catch genericos do
 * `sendCommand`, onde a recusa explicita ja virou `PERMANENT` dentro do adapter
 * e o que sobra e so "nunca saiu ou desconhecido". Aqui a excecao E o canal da
 * recusa, entao a pergunta de `partnerDefinitelyRefused` precisa ser feita.
 */
function categoryCreationOutcome(error: unknown): CommandOutcome {
  const message = describeError(error);
  if (requestNeverDispatched(error)) {
    return { kind: 'TRANSIENT', error: message };
  }
  if (partnerDefinitelyRefused(error)) {
    return { kind: 'PERMANENT', error: message };
  }
  return { kind: 'UNKNOWN', error: message };
}

type DerivedPublication = {
  partner: PartnerCatalogSnapshot & { catalogId: string };
  plan: PublicationPlan;
  categoriesToCreate: CategoryCreationPlan[];
  planFingerprint: string;
  /** Cache de foto por produto — consumido pelo pipeline de imagem. */
  imageCacheByProduct: Map<string, LocalImageCache>;
};

/**
 * Le o cache de foto do metadata do vinculo, com desconfianca: metadata e Json
 * livre e um formato inesperado nao pode virar cache mentiroso — cache
 * ilegivel e cache ausente, que so custa um upload idempotente a mais.
 */
function readOptionImageCaches(
  metadata: unknown,
): Record<string, LocalImageCache> {
  if (!metadata || typeof metadata !== 'object') return {};
  const values = (metadata as Record<string, unknown>).optionImages;
  if (!values || typeof values !== 'object' || Array.isArray(values)) return {};
  const entries: Array<[string, LocalImageCache]> = [];
  for (const [id, value] of Object.entries(values as Record<string, unknown>)) {
    const cache = readImageCache({ image: value });
    if (cache) entries.push([id, cache]);
  }
  return Object.fromEntries(entries);
}

function readImageCache(metadata: unknown): LocalImageCache | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const image = (metadata as Record<string, unknown>).image;
  if (!image || typeof image !== 'object') return null;
  const candidate = image as Record<string, unknown>;
  if (
    typeof candidate.sourceUrl !== 'string' ||
    typeof candidate.sha256 !== 'string' ||
    typeof candidate.partnerPath !== 'string' ||
    !candidate.sourceUrl ||
    !candidate.sha256 ||
    !candidate.partnerPath
  ) {
    return null;
  }
  return {
    sourceUrl: candidate.sourceUrl,
    sha256: candidate.sha256,
    partnerPath: candidate.partnerPath,
  };
}

/**
 * Categorias que serao REALMENTE criadas, colapsadas por nome normalizado.
 *
 * `plan.categories` tem uma entrada por categoria LOCAL: duas categorias locais
 * chamadas "Bebidas" e "BEBIDAS" produzem duas entradas CREATE com o mesmo
 * nome, e executar isso ao pe da letra criaria duas secoes identicas na loja —
 * o parceiro nao deduplica por nome.
 *
 * `sequence` comeca depois do que ja existe para a secao nova entrar no fim, em
 * vez de disputar a primeira posicao da vitrine.
 */
export function planCategoryCreations(
  plan: PublicationPlan,
  partner: PartnerCatalogSnapshot,
): CategoryCreationPlan[] {
  const byKey = new Map<string, CategoryCreationPlan>();
  for (const category of plan.categories) {
    if (category.action !== 'CREATE') continue;
    const key = categoryKey(category.name);
    const existing = byKey.get(key);
    if (existing) {
      existing.localCategoryIds.push(category.localCategoryId);
      continue;
    }
    byKey.set(key, {
      name: category.name,
      localCategoryIds: [category.localCategoryId],
      sequence: partner.categories.length + byKey.size,
    });
  }
  return [...byKey.values()];
}

/**
 * Assinatura da DECISAO, normalizada e ordenada.
 *
 * `stableStringify` ordena chaves mas NAO ordena arrays, e o parceiro nao
 * promete ordem de categorias nem de itens. Usar o plano cru faria o MESMO
 * catalogo produzir assinaturas diferentes entre o preview e o publish, e toda
 * publicacao honesta voltaria 409 de plano velho.
 */
export function publicationFingerprint(
  plan: PublicationPlan,
  partner: Pick<PartnerCatalogSnapshot, 'items'> & { catalogId: string },
) {
  const partnerItemById = new Map(partner.items.map((item) => [item.id, item]));
  return canonicalChecksum({
    catalogId: partner.catalogId,
    categories: sortedBy(plan.categories, (c) => c.localCategoryId).map(
      (c) => ({
        a: c.action,
        n: c.name,
        p: c.partnerCategoryId,
        l: c.localCategoryId,
      }),
    ),
    items: sortedBy(plan.items, (i) => i.localProductId).map((i) => ({
      a: i.action,
      l: i.localProductId,
      p: i.partnerItemId,
      n: i.name,
      d: i.description,
      c: i.priceCents,
      // O delta carrega o preco ATUAL do parceiro — e o impacto que o operador
      // reconheceu no `swingAck`. Sem ele na assinatura, um preco alterado pelo
      // portal do iFood entre o preview e o clique produziria a MESMA
      // assinatura (nosso preco e a action nao mudam) e o replanejamento
      // dentro da lease nao teria como devolver 409: a publicacao derrubaria
      // um preco que ninguem revisou, confirmada sobre numeros de ficcao.
      pd: i.priceDeltaCents,
      s: i.status,
      k: i.localCategoryId,
      // Grupos e foto ENTRAM na assinatura: fazem parte do payload publicado.
      // Sem eles, mexer no preco de um adicional (ou trocar a foto) entre o
      // preview e o clique produziria a mesma assinatura e subiria sem
      // revisao. A ordem interna ja e deterministica (o planejador ordena por
      // sortOrder/nome/id), entao nao ha re-sort aqui.
      g: i.optionGroups.map((group) => ({
        l: group.localGroupId,
        n: group.name,
        mi: group.min,
        ma: group.max,
        s: group.sequence,
        o: group.options.map((option) => ({
          l: option.localModifierId,
          f: option.imageUrl ?? null,
          n: option.name,
          c: option.priceCents,
          s: option.sequence,
        })),
      })),
      // O estado dos grupos DO PARCEIRO, pelo mesmo motivo do `pd`: `g:` so
      // carrega valores locais, entao um item que JA e UPDATE por outro motivo
      // manteria a mesma assinatura se o portal mexesse no preco de um
      // adicional entre o preview e o clique — e o publish sobrescreveria em
      // silencio um preco que ninguem revisou. Em item UNCHANGED a edicao do
      // portal ja flipava a action; esta clausula fecha a assimetria para o
      // dinheiro dos complementos.
      pg: partnerOptionState(partnerItemById.get(i.partnerItemId ?? '')),
      f: i.imageUrl,
    })),
    orphans: sortedBy(plan.orphans, (o) => o.partnerItemId).map((o) => ({
      i: o.partnerItemId,
      c: o.externalCode,
    })),
    blockers: sortedBy(
      plan.blockers,
      (b) => `${b.code}|${b.name}|${b.groupName ?? ''}`,
    ).map((b) => ({
      c: b.code,
      n: b.name,
      p: b.priceCents ?? null,
      g: b.groupName ?? null,
    })),
    warnings: sortedBy(plan.warnings, (w) => `${w.code}|${w.name}`).map(
      (w) => ({ c: w.code, n: w.name }),
    ),
  });
}

function sortedBy<T>(values: readonly T[], pick: (value: T) => string): T[] {
  return [...values].sort((left, right) => {
    const l = pick(left);
    const r = pick(right);
    return l < r ? -1 : l > r ? 1 : 0;
  });
}

/**
 * Estado normalizado dos complementos do parceiro para a assinatura.
 *
 * `sequence` fica de FORA (a listagem do parceiro reindexa a cada leitura —
 * inclui-la faria toda publicacao honesta voltar 409) e grupos/opcoes sao
 * ordenados por id, porque o parceiro nao promete ordem. Campo ausente vira
 * `null` explicito: "o adapter nao leu" e um estado, e diferenciar de lista
 * vazia evita 409 espurio quando o adapter muda o que consegue ler.
 */
function partnerOptionState(
  item: PartnerCatalogSnapshot['items'][number] | undefined,
) {
  if (!item || item.optionGroups === undefined) return null;
  return sortedBy(item.optionGroups, (group) => group.id).map((group) => ({
    i: group.id,
    n: group.name,
    mi: group.min,
    ma: group.max,
    s: group.status ?? null,
    o:
      group.options === undefined
        ? null
        : sortedBy(group.options, (option) => option.id).map((option) => ({
            i: option.id,
            f: option.imagePath ?? null,
            n: option.name,
            c: option.priceCents,
            s: option.status ?? null,
          })),
  }));
}

/**
 * Agrupa em CADEIAS os itens que compartilham algum grupo de complementos.
 *
 * Uniao-busca sobre os ids de grupo: dois itens com "Ponto da carne" caem na
 * mesma cadeia, e um terceiro que compartilhe "Adicionais" com o segundo
 * tambem. Item sem grupo em comum vira cadeia de um so — e o caminho de antes,
 * em paralelo. A ordem e preservada nos dois niveis (cadeias pela primeira
 * posicao de cada uma, itens pela posicao no plano), para o mesmo plano
 * produzir a mesma sequencia de PUTs.
 */
export function chainBySharedGroups<T>(
  entries: readonly T[],
  groupIdsOf: (entry: T) => readonly string[],
): T[][] {
  const parent = entries.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    // Compressao de caminho: quem foi consultado passa a apontar para a raiz.
    let cursor = index;
    while (parent[cursor] !== root) {
      const next = parent[cursor];
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA === rootB) return;
    // A raiz e sempre a MENOR posicao: e o que mantem a cadeia na ordem do
    // plano e faz a primeira aparicao do grupo ser quem o cria.
    parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB);
  };
  const firstByGroup = new Map<string, number>();
  entries.forEach((entry, index) => {
    for (const groupId of groupIdsOf(entry)) {
      const first = firstByGroup.get(groupId);
      if (first === undefined) firstByGroup.set(groupId, index);
      else union(first, index);
    }
  });
  const chains = new Map<number, T[]>();
  entries.forEach((entry, index) => {
    const root = find(index);
    const chain = chains.get(root);
    if (chain) chain.push(entry);
    else chains.set(root, [entry]);
  });
  return [...chains.values()];
}

/**
 * Executa `task` sobre `entries` com no maximo `limit` em voo, INICIANDO na
 * ordem da lista. Nao devolve nada: quem chama escreve no seu proprio vetor
 * por indice, que e o que mantem o relatorio na ordem do plano. Uma tarefa
 * que lanca derruba o lote (como o `for` sequencial derrubava) — as tarefas
 * daqui nao lancam por contrato (o adapter devolve outcome).
 */
async function mapWithConcurrency<T>(
  entries: readonly T[],
  limit: number,
  task: (entry: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, entries.length)) },
    async () => {
      while (next < entries.length) {
        const entry = entries[next];
        next += 1;
        await task(entry);
      }
    },
  );
  await Promise.all(workers);
}

function itemResultBase(item: ItemPlan): PublishedItemResult {
  return {
    localProductId: item.localProductId,
    externalCode: item.externalCode,
    name: item.name,
    categoryName: item.categoryName,
    action: item.action,
    outcome: 'SKIPPED',
    skipReason: null,
    priceCents: item.priceCents,
    priceSource: item.priceSource,
    priceDeltaCents: item.priceDeltaCents,
    status: item.status,
    providerRef: null,
    error: null,
    outcomeKey: null,
    detail: null,
    photoWarning: null,
    mappingWritten: false,
    mappingError: null,
  };
}

/**
 * Classe e motivo legiveis de uma falha por item.
 *
 * So a recusa DEFINITIVA ganha classe: e nela que o parceiro explicou algo
 * (conflito, item sumido, campo invalido) e e ela que o operador corrige.
 * Transitorio e desconhecido ja tem rotulo proprio na tela ("falha
 * temporaria", "sem confirmacao") e o texto cru basta como detalhe.
 */
function describeItemFailure(
  outcome: CommandOutcome,
): Pick<PublishedItemResult, 'outcomeKey' | 'detail'> {
  if (outcome.kind === 'SUCCESS') return { outcomeKey: null, detail: null };
  const error = outcome.error.slice(0, PROVIDER_ERROR_MAX_CHARS);
  if (outcome.kind !== 'PERMANENT') return { outcomeKey: null, detail: error };
  return parsePartnerRejection(error);
}

/**
 * `RETRYABLE` e `UNKNOWN` nao colapsam.
 *
 * Transitorio significa que o parceiro NAO processou; desconhecido significa
 * que pode ter processado e a resposta se perdeu. Colapsar as duas em "nao
 * publicou" faria o operador achar que precisa mexer no preco de novo, sobre um
 * item que talvez ja esteja com o preco novo na loja.
 */
function publishedOutcome(
  outcome: CommandOutcome,
): PublishedItemResult['outcome'] {
  switch (outcome.kind) {
    case 'SUCCESS':
      return 'PUBLISHED';
    case 'PERMANENT':
      return 'REJECTED';
    case 'TRANSIENT':
      return 'RETRYABLE';
    default:
      return 'UNKNOWN';
  }
}

/**
 * `DEGRADED` PASSA de proposito: a degradacao costuma vir do polling de eventos,
 * e travar o cardapio por um solucco de fila deixaria o restaurante sem poder
 * corrigir preco.
 */
function connectionPublicationBlockers(
  status: IntegrationConnectionStatus,
): string[] {
  return status === IntegrationConnectionStatus.ACTIVE ||
    status === IntegrationConnectionStatus.DEGRADED
    ? []
    : ['A conexao precisa estar ativa para publicar.'];
}

function assertConnectionPublishable(status: IntegrationConnectionStatus) {
  if (connectionPublicationBlockers(status).length === 0) return;
  throw new ConflictException({
    code: 'INTEGRATION_CONNECTION_INACTIVE',
    message: 'Uma conexao pausada ou desconectada exige reativacao explicita.',
  });
}

function normalizePublicationReason(value: string) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length < 12 || reason.length > 500) {
    throw new BadRequestException(
      'Informe uma justificativa de publicacao entre 12 e 500 caracteres.',
    );
  }
  return reason;
}

function normalizeFingerprint(value: string) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new BadRequestException(
      'Confirme a assinatura da pre-visualizacao antes de publicar o cardapio.',
    );
  }
  return value;
}

/** Erro achatado para caber na tela e no log — nunca o objeto cru. */
function describeError(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Falha desconhecida na publicacao.';
  return message.slice(0, PROVIDER_ERROR_MAX_CHARS);
}
