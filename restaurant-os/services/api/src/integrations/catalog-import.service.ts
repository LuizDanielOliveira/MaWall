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
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import {
  BackgroundJobLeaseLostError,
  BackgroundJobLeaseService,
} from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AdapterRegistryService } from './adapter-registry.service';
import type { IfoodAdapter } from './adapters/ifood.adapter';
import type { PartnerCatalogSnapshot } from './catalog-publication';
import {
  modifierKey,
  planCatalogImport,
  type CatalogImportPlan,
  type ImportItemPlan,
  type LocalImportMenu,
} from './catalog-import';
import { productNameKey } from './channel-order-materializer';
import {
  IntegrationAdapterError,
  type AdapterContext,
  type IntegrationAdapter,
} from './contracts/integration-adapter';
import { canonicalChecksum } from './fiscal-projection';
import { ifoodProductionDeniedHttp } from './ifood-production-denied-http';
import { IfoodProductionDenied } from './ifood-production-policy';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  beginFiscalConfigurationChange,
  recordFiscalConfigurationChange,
} from '../fiscal/fiscal-configuration';

/**
 * Importacao do cardapio do parceiro para o nosso — a metade que toca banco.
 *
 * A decisao de O QUE importar vive no modulo puro `catalog-import`; aqui fica
 * o que precisa de rede, banco e autoridade.
 *
 * A diferenca de postura em relacao a `catalog-publication.service` e
 * deliberada e vale registrar, porque ela decide o desenho inteiro do arquivo:
 * **publicar nao pode ser atomico** (sao N chamadas a um sistema de terceiros,
 * e metade aplicada e um estado real que precisa ser relatado item por item);
 * **importar pode**, porque todas as escritas sao nossas. Entao a importacao
 * roda numa unica transacao: ou o cardapio inteiro entra, ou nada entra. Meio
 * cardapio importado — com secoes criadas, produtos pela metade e vinculos
 * faltando — seria mais caro de desfazer do que de refazer.
 */

/**
 * Teto de itens por importacao.
 *
 * Existe pelo mesmo motivo do teto da publicacao (payload absurdo do parceiro)
 * e por um proprio: tudo roda numa transacao, e uma transacao sem teto e uma
 * transacao que segura conexao do pool por tempo indeterminado.
 */
const MAX_ITEMS_PER_IMPORT = 300;
/**
 * Orcamento da transacao. O padrao do Prisma (5s) estoura num cardapio de
 * verdade — cada item sao 3 a 6 escritas — e o erro que ele produz
 * (`Transaction already closed`) nao diz nada ao operador.
 */
const IMPORT_TRANSACTION_TIMEOUT_MS = 60_000;
const IMPORT_TRANSACTION_MAX_WAIT_MS = 15_000;
/** Itens itemizados no auditLog. A coluna e Json; um cardapio inteiro e parede. */
const AUDIT_ITEM_LIMIT = 100;
/** Mesmo default do CRUD de produtos: alimenta o timer da cozinha/bar. */
const DEFAULT_PREPARATION_MINUTES = 10;

/**
 * Capability de ESPELHO do catalogo.
 *
 * Mais estreita que `CatalogPublishingAdapter` de proposito: importar exige
 * apenas LER o parceiro. Um provider que le catalogo mas nao publica (ou que
 * ainda nao tem permissao de escrita no aplicativo do parceiro) continua
 * podendo espelhar — que e justamente o caso de quem esta comecando.
 */
export interface CatalogMirroringAdapter {
  fetchPartnerCatalog(
    context: AdapterContext,
  ): Promise<PartnerCatalogSnapshot & { catalogId: string }>;
}

/** Prova de COMPILACAO, mesmo motivo de `CatalogPublishingAdapterProof`. */
type AssertMirrorsCatalog<T extends CatalogMirroringAdapter> = T;
export type CatalogMirroringAdapterProof = AssertMirrorsCatalog<IfoodAdapter>;

/** Fail-closed. */
export function supportsCatalogImport(
  adapter: IntegrationAdapter,
): adapter is IntegrationAdapter & CatalogMirroringAdapter {
  return (
    typeof (adapter as Partial<CatalogMirroringAdapter>).fetchPartnerCatalog ===
    'function'
  );
}

export type CatalogImportPreview = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: IntegrationConnectionStatus;
    adapterVersion: number;
  };
  catalogId: string;
  plan: CatalogImportPlan;
  /**
   * Assinatura da decisao, igual a da publicacao: prova O QUE o operador
   * confirmou. Sem ela, um item que mudou de preco no portal entre a revisao e
   * o clique entraria no cardapio com um numero que ninguem viu.
   */
  planFingerprint: string;
  readAt: string;
  connectionBlockers: string[];
  itemsOverCap: number;
  importable: boolean;
};

export type ImportedItemResult = {
  partnerItemId: string;
  name: string;
  action: ImportItemPlan['action'];
  outcome: 'CREATED' | 'COMPLETED' | 'LINKED' | 'UNCHANGED' | 'SKIPPED';
  skipReason: 'CAP' | null;
  localProductId: string | null;
};

export type CatalogImportResult = {
  connectionPublicId: string;
  catalogId: string;
  planFingerprint: string;
  startedAt: string;
  finishedAt: string;
  items: ImportedItemResult[];
  localOnly: CatalogImportPlan['localOnly'];
  summary: {
    created: number;
    completed: number;
    linked: number;
    unchanged: number;
    skipped: number;
    categoriesCreated: number;
    groupsCreated: number;
    optionsCreated: number;
    channelPricesWritten: number;
    mappingsWritten: number;
  };
  /**
   * Itens que agora tem vinculo mas ainda NAO carregam o nosso codigo no
   * parceiro.
   *
   * E o proximo passo obrigatorio e a tela precisa dize-lo: enquanto o
   * `externalCode` de la nao for o nosso id, o pedido que chegar desses itens
   * depende do vinculo para ser reconhecido — e o vinculo morre se a conexao
   * for reiniciada (`executionRevision`). Publicar carimba e encerra.
   */
  claimPending: number;
};

export type ImportCatalogInput = {
  confirm: string;
  reason: string;
  planFingerprint: string;
  /**
   * Praca de producao dos produtos que NASCEM nesta importacao.
   *
   * Sem praca o item ainda chega a alguem: vai para a praca padrao da filial
   * (`products/sale-availability.ts`). Pedir a escolha aqui e o que evita um
   * cardapio inteiro importado caindo na mesma praca, com o bar saindo na comanda
   * da cozinha.
   *
   * FORA do `planFingerprint` de proposito: a assinatura descreve o que foi
   * LIDO dos dois lados, e a praca e uma escolha do operador no momento de
   * importar — inclui-la faria a assinatura mudar por um clique num seletor.
   *
   * Ausente quando a filial nao tem praca cadastrada; ai nao ha escolha a
   * fazer e o produto nasce sem, como ja nasce pelo CRUD.
   */
  kitchenStationId?: string | null;
};

@Injectable()
export class CatalogImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly lease: BackgroundJobLeaseService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Pre-visualizacao: uma leitura de rede, nenhuma escrita. */
  async preview(
    user: JwtPayload,
    publicId: string,
  ): Promise<CatalogImportPreview> {
    const resolved = await this.resolve(user, publicId);
    const derived = await this.derive(
      { tenantId: user.tenantId, branchId: resolved.branchId },
      resolved.connection,
      resolved.adapter,
      resolved.context,
    );

    const connectionBlockers = connectionImportBlockers(
      resolved.connection.status,
    );
    const working =
      derived.plan.preview.itemsToCreate +
      derived.plan.preview.itemsToComplete +
      derived.plan.preview.itemsToLink;

    return {
      connection: {
        publicId: resolved.connection.publicId,
        provider: resolved.connection.provider,
        displayName: resolved.connection.displayName,
        status: resolved.connection.status,
        adapterVersion: resolved.connection.adapterVersion,
      },
      catalogId: derived.catalogId,
      plan: derived.plan,
      planFingerprint: derived.planFingerprint,
      readAt: new Date().toISOString(),
      connectionBlockers,
      itemsOverCap: Math.max(0, working - MAX_ITEMS_PER_IMPORT),
      importable: connectionBlockers.length === 0 && working > 0,
    };
  }

  async import(
    user: JwtPayload,
    publicId: string,
    input: ImportCatalogInput,
  ): Promise<CatalogImportResult> {
    // Validacoes baratas ANTES da rede, igual a publicacao: recusar depois de
    // ler o catalogo gasta cota do parceiro para dizer o que se sabia antes.
    if (input.confirm !== publicId) {
      throw new BadRequestException(
        'Confirme o identificador publico da conexao antes de importar o cardapio.',
      );
    }
    const reason = normalizeImportReason(input.reason);
    const expectedFingerprint = normalizeFingerprint(input.planFingerprint);

    const resolved = await this.resolve(user, publicId);
    assertConnectionImportable(resolved.connection.status);
    // Validado ANTES da lease e da rede: uma praca de outra filial recusada
    // depois da leitura do catalogo gastaria cota do parceiro para dizer o que
    // se sabia no primeiro caractere.
    const kitchenStationId = await this.resolveKitchenStation(
      { tenantId: user.tenantId, branchId: resolved.branchId },
      input.kitchenStationId ?? null,
    );

    const startedAt = new Date();
    let leased:
      { acquired: false } | { acquired: true; value: CatalogImportResult };
    try {
      // A lease e por CONEXAO e compartilhada com a publicacao de proposito
      // (mesmo prefixo, mesmo recurso): importar enquanto se publica leria o
      // catalogo do parceiro no meio das escritas dele e planejaria sobre um
      // retrato que nunca existiu inteiro.
      leased = await this.lease.runExclusive(
        `catalog-publication:${resolved.connection.id}`,
        () =>
          this.execute({
            user,
            branchId: resolved.branchId,
            connection: resolved.connection,
            adapter: resolved.adapter,
            context: resolved.context,
            reason,
            expectedFingerprint,
            kitchenStationId,
            startedAt,
          }),
      );
    } catch (error) {
      if (error instanceof BackgroundJobLeaseLostError) {
        // Diferente da publicacao: aqui a transacao e atomica, entao perder a
        // lease significa que NADA foi aplicado. Ainda e 409 — o operador
        // precisa reler — mas sem o aviso de "o efeito existe".
        throw new ConflictException({
          code: 'CATALOG_IMPORT_LEASE_LOST',
          message:
            'A exclusividade da importacao foi perdida e nada foi aplicado; releia a pre-visualizacao.',
        });
      }
      throw error;
    }

    if (!leased.acquired) {
      throw new ConflictException({
        code: 'CATALOG_IMPORT_IN_PROGRESS',
        message:
          'Uma publicacao ou importacao desta conexao ja esta em andamento.',
      });
    }
    return leased.value;
  }

  private async execute(params: {
    user: JwtPayload;
    branchId: string;
    connection: {
      brandId?: string | null;
      id: string;
      publicId: string;
      provider: string;
      adapterVersion: number;
      executionRevision: number;
    };
    adapter: IntegrationAdapter & CatalogMirroringAdapter;
    context: AdapterContext;
    reason: string;
    expectedFingerprint: string;
    kitchenStationId: string | null;
    startedAt: Date;
  }): Promise<CatalogImportResult> {
    const scope = {
      tenantId: params.user.tenantId,
      branchId: params.branchId,
    };
    // Replaneja DENTRO da lease: entre a revisao e o clique alguem pode ter
    // mexido no preco la ou cadastrado produto aqui.
    const derived = await this.derive(
      scope,
      params.connection,
      params.adapter,
      params.context,
    );
    if (derived.planFingerprint !== params.expectedFingerprint) {
      throw new ConflictException({
        code: 'CATALOG_IMPORT_PLAN_STALE',
        message:
          'O cardapio do parceiro ou o seu mudou; revise a pre-visualizacao.',
      });
    }

    const applied = await this.apply({
      brandId: params.connection.brandId,
      scope,
      connectionId: params.connection.id,
      actorId: params.user.sub,
      kitchenStationId: params.kitchenStationId,
      plan: derived.plan,
    });

    const finishedAt = new Date();
    await this.writeAuditLog({
      user: params.user,
      branchId: params.branchId,
      connection: params.connection,
      reason: params.reason,
      catalogId: derived.catalogId,
      planFingerprint: derived.planFingerprint,
      summary: applied.summary,
      items: applied.items,
    });

    // FORA da transacao: emitir de dentro anunciaria um cardapio que ainda
    // pode desaparecer por rollback, e a tela recarregaria o estado antigo
    // achando que recarregou o novo.
    if (applied.summary.created + applied.summary.completed > 0) {
      this.realtime.emitToBranch(
        scope.tenantId,
        scope.branchId,
        'menu.updated',
        { entity: 'product', source: 'catalog-import' },
      );
    }

    return {
      connectionPublicId: params.connection.publicId,
      catalogId: derived.catalogId,
      planFingerprint: derived.planFingerprint,
      startedAt: params.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      items: applied.items,
      localOnly: derived.plan.localOnly,
      summary: applied.summary,
      claimPending: applied.claimPending,
    };
  }

  /**
   * Aplica o plano inteiro numa transacao.
   *
   * A ordem e a das dependencias, e ela nao e negociavel: secao antes de
   * produto (o produto aponta para ela), grupo antes do vinculo, produto antes
   * do preco de canal e do vinculo de integracao.
   */
  private async apply(params: {
    scope: { tenantId: string; branchId: string };
    connectionId: string;
    brandId?: string | null;
    actorId: string;
    kitchenStationId: string | null;
    plan: CatalogImportPlan;
  }): Promise<{
    items: ImportedItemResult[];
    summary: CatalogImportResult['summary'];
    claimPending: number;
  }> {
    const { scope, plan } = params;

    // O corte por teto acontece ANTES da transacao e devolve resultado
    // explicito: item cortado em silencio viraria "importei tudo" sobre um
    // cardapio pela metade.
    const workable = plan.items.filter((item) => item.action !== 'UNCHANGED');
    const admitted = new Set(
      workable.slice(0, MAX_ITEMS_PER_IMPORT).map((item) => item.partnerItemId),
    );

    return this.prisma.$transaction(
      async (tx) => {
        // Same order as menu/fiscal writers: fiscal advisory before product and
        // integration row locks. No remote request occurs in this transaction.
        const publication = {
          actorId: params.actorId,
          reason: 'PARTNER_CATALOG_IMPORTED',
        };
        await beginFiscalConfigurationChange(tx, scope, publication);
        const fiscalCategoryIds: string[] = [];
        const fiscalProductIds: string[] = [];
        // `executionRevision` sob FOR UPDATE, mesma razao do `writeMapping` da
        // publicacao: vinculo gravado com revisao velha e invisivel para o
        // materializador, e uma atualizacao concorrente da conexao mudaria a
        // revisao entre a leitura e a escrita.
        const rows = await tx.$queryRaw<Array<{ executionRevision: number }>>(
          Prisma.sql`
            SELECT "executionRevision"
            FROM "IntegrationConnection"
            WHERE "id" = ${params.connectionId}
              AND "tenantId" = ${scope.tenantId}
              AND "branchId" = ${scope.branchId}
            FOR UPDATE
          `,
        );
        const executionRevision = rows[0]?.executionRevision;
        if (executionRevision === undefined) {
          throw new BadRequestException('Integracao nao encontrada.');
        }

        // ── Secoes ───────────────────────────────────────────────────────
        const localCategoryByPartnerId = new Map<string, string>();
        let categoriesCreated = 0;
        for (const category of plan.categories) {
          if (category.action === 'REUSE' && category.localCategoryId) {
            localCategoryByPartnerId.set(
              category.partnerCategoryId,
              category.localCategoryId,
            );
            continue;
          }
          const created = await tx.category.create({
            data: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              name: category.name,
              sortOrder: category.sortOrder,
              isActive: true,
              // Secao que nasce do iFood de uma marca e da marca: fora da loja
              // principal, como o formulario e a Sinapse ja fazem. Sem marca
              // nada muda.
              mainStoreHidden: Boolean(params.brandId),
            },
            select: { id: true },
          });
          if (params.brandId) {
            await tx.categoryBrand.create({
              data: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                categoryId: created.id,
                brandId: params.brandId,
              },
            });
          }
          localCategoryByPartnerId.set(category.partnerCategoryId, created.id);
          fiscalCategoryIds.push(created.id);
          categoriesCreated += 1;
        }

        // ── Complementos ─────────────────────────────────────────────────
        // Grupo NOVO e resolvido por CHAVE DE NOME, uma unica vez para o cardapio
        // inteiro: ele aparece em varios itens do parceiro e precisa nascer uma
        // vez so. Fazer isto por item criaria "Ponto da carne" cinco vezes.
        //
        // So plano CREATE le e escreve `groupIdByKey`: REUSE tem `localGroupId`,
        // e deixa-lo entrar aqui faria o item novo cair no "Molhos" compartilhado
        // que outro item acabou de reaproveitar, conforme a ordem do catalogo.
        // Pelo mesmo motivo a opcao e chaveada pelo grupo, nunca pelo nome dele.
        const groupIdByKey = new Map<string, string>();
        const optionIdByKey = new Map<string, string>();
        let groupsCreated = 0;
        let optionsCreated = 0;
        for (const item of plan.items) {
          if (
            !admitted.has(item.partnerItemId) &&
            item.action !== 'UNCHANGED'
          ) {
            continue;
          }
          for (const group of item.groups) {
            const key = modifierKey(group.name);
            let groupId = group.localGroupId ?? groupIdByKey.get(key) ?? null;
            if (!groupId) {
              const created = await tx.modifierGroup.create({
                data: {
                  tenantId: scope.tenantId,
                  branchId: scope.branchId,
                  name: group.name,
                  minSelected: group.min,
                  maxSelected: group.max,
                  isRequired: group.isRequired,
                  isActive: true,
                  sortOrder: groupsCreated,
                },
                select: { id: true },
              });
              groupId = created.id;
              groupsCreated += 1;
              groupIdByKey.set(key, groupId);
            }

            let sortOrder = 0;
            for (const option of group.options) {
              const optionKeyed = `${groupId}::${modifierKey(option.name)}`;
              const existingId =
                option.localModifierId ?? optionIdByKey.get(optionKeyed);
              if (existingId) {
                optionIdByKey.set(optionKeyed, existingId);
                sortOrder += 1;
                continue;
              }
              const created = await tx.modifier.create({
                data: {
                  tenantId: scope.tenantId,
                  branchId: scope.branchId,
                  modifierGroupId: groupId,
                  name: option.name,
                  priceCents: option.priceCents,
                  isActive: true,
                  sortOrder,
                },
                select: { id: true },
              });
              optionIdByKey.set(optionKeyed, created.id);
              optionsCreated += 1;
              sortOrder += 1;
            }
          }
        }

        // ── Itens ────────────────────────────────────────────────────────
        const items: ImportedItemResult[] = [];
        let created = 0;
        let completed = 0;
        let linked = 0;
        let unchanged = 0;
        let skipped = 0;
        let channelPricesWritten = 0;
        let mappingsWritten = 0;
        let claimPending = 0;

        for (const item of plan.items) {
          if (item.action === 'UNCHANGED') {
            unchanged += 1;
            items.push({
              partnerItemId: item.partnerItemId,
              name: item.name,
              action: item.action,
              outcome: 'UNCHANGED',
              skipReason: null,
              localProductId: item.localProductId,
            });
            continue;
          }
          if (!admitted.has(item.partnerItemId)) {
            skipped += 1;
            items.push({
              partnerItemId: item.partnerItemId,
              name: item.name,
              action: item.action,
              outcome: 'SKIPPED',
              skipReason: 'CAP',
              localProductId: item.localProductId,
            });
            continue;
          }

          const categoryId = item.partnerCategoryId
            ? (localCategoryByPartnerId.get(item.partnerCategoryId) ?? null)
            : null;

          let productId = item.localProductId;
          let outcome: ImportedItemResult['outcome'];

          if (item.action === 'CREATE') {
            const product = await tx.product.create({
              data: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                categoryId,
                // Ver `ImportCatalogInput.kitchenStationId`.
                kitchenStationId: params.kitchenStationId,
                name: item.name,
                description: item.description,
                imageUrl: item.imageUrl,
                // O preco da casa nasce igual ao do parceiro porque nao existe
                // outra fonte — e o plano marca o item com
                // `HOUSE_PRICE_FROM_PARTNER` justamente para que ninguem
                // descubra isso vendendo no salao pelo preco do marketplace.
                priceCents: item.housePriceCents ?? item.partnerPriceCents,
                preparationTimeMinutes: DEFAULT_PREPARATION_MINUTES,
                isActive: true,
                isAvailable: item.isAvailable,
              },
              select: { id: true },
            });
            productId = product.id;
            fiscalProductIds.push(product.id);
            created += 1;
            outcome = 'CREATED';
          } else if (item.action === 'COMPLETE' && productId) {
            // SO os campos que o plano marcou como vazios. Um `update` com o
            // objeto inteiro sobrescreveria nome e descricao que alguem
            // escreveu aqui — que e exatamente o que esta importacao promete
            // nao fazer.
            const data: Prisma.ProductUncheckedUpdateInput = {};
            if (item.fills.includes('CATEGORY') && categoryId) {
              data.categoryId = categoryId;
            }
            if (item.fills.includes('DESCRIPTION')) {
              data.description = item.description;
            }
            if (item.fills.includes('IMAGE')) data.imageUrl = item.imageUrl;
            if (Object.keys(data).length > 0) {
              await tx.product.updateMany({
                where: {
                  id: productId,
                  tenantId: scope.tenantId,
                  branchId: scope.branchId,
                },
                data,
              });
              if (data.categoryId !== undefined)
                fiscalProductIds.push(productId);
            }
            completed += 1;
            outcome = 'COMPLETED';
          } else {
            linked += 1;
            outcome = 'LINKED';
          }

          if (!productId) {
            // Nao alcancavel pelo plano (CREATE sempre produz id, COMPLETE e
            // LINK exigem um); existe para que uma mudanca futura no
            // planejador falhe aqui em vez de gravar vinculo orfao.
            throw new BadRequestException(
              `Item ${item.name} ficou sem produto local na importacao.`,
            );
          }

          // ── Preco de canal ─────────────────────────────────────────────
          if (item.channelPriceCents !== null) {
            await tx.productChannelPrice.upsert({
              where: {
                connectionId_productId: {
                  connectionId: params.connectionId,
                  productId,
                },
              },
              create: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                productId,
                connectionId: params.connectionId,
                priceCents: item.channelPriceCents,
                decidedBy: params.actorId,
              },
              // O `update` so existe para a corrida (linha criada entre o
              // planejamento e agora): o plano nunca propoe preco de canal
              // sobre um que ja exista — divergencia vira aviso, nao escrita.
              //
              // A corrida deixou de ser teorica em 27/08/2026: ate aquele dia
              // este `upsert` era o UNICO escritor de `ProductChannelPrice` em
              // todo o sistema, e agora ha o CRUD do operador
              // (`catalog-channel-price.service.ts`). Alguem pode decidir o
              // preco na tela enquanto a pre-visualizacao esta aberta, e o
              // `update` e o que impede a importacao de estourar na unica.
              update: {
                priceCents: item.channelPriceCents,
                decidedBy: params.actorId,
              },
            });
            channelPricesWritten += 1;
          }

          // ── Vinculo produto <-> grupos ─────────────────────────────────
          for (const group of item.groups) {
            // Quem decide se o vinculo nasce e o plano: o grupo que o produto ja
            // carrega nao recebe escrita nenhuma, nem a que nao mudaria nada.
            if (!group.linkToProduct) continue;
            const groupId =
              group.localGroupId ?? groupIdByKey.get(modifierKey(group.name));
            if (!groupId) continue;
            await tx.productModifierGroup.upsert({
              where: {
                productId_modifierGroupId: {
                  productId,
                  modifierGroupId: groupId,
                },
              },
              create: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                productId,
                modifierGroupId: groupId,
                sortOrder: item.groups.indexOf(group),
              },
              // Vinculo que ja existe fica como esta: a posicao do grupo neste
              // produto e uma decisao de cardapio, e o parceiro nao a conhece.
              update: {},
            });
          }

          // ── Vinculo de integracao ──────────────────────────────────────
          // Quem decide se este vinculo deve nascer e o PLANO (`linkMapping`),
          // nao este laco: item publicado por nos ja tem um vinculo mais forte,
          // e sobrescreve-lo trocaria a chave que o materializador usa por uma
          // que depende do nome do produto. Ver `ImportItemPlan.linkMapping`.
          if (item.linkMapping) {
            const written = await this.writeImportMapping(tx, {
              scope,
              connectionId: params.connectionId,
              executionRevision,
              actorId: params.actorId,
              productId,
              partnerItemId: item.partnerItemId,
              nameKey: productNameKey(item.name),
            });
            if (written) mappingsWritten += 1;
            // O carimbo so existe quando o parceiro ja carrega o NOSSO id; ate
            // la o pedido depende deste vinculo, e so a publicacao encerra isso.
            if (item.partnerExternalCode !== productId) claimPending += 1;
          }

          items.push({
            partnerItemId: item.partnerItemId,
            name: item.name,
            action: item.action,
            outcome,
            skipReason: null,
            localProductId: productId,
          });
        }

        // O que casou por nome em outra loja passa a ser desta tambem: sem isso
        // o item venderia no iFood e sumiria da loja publica da marca. E o que a
        // previa avisou, com a mesma lista.
        if (params.brandId && plan.sharedCategories.length > 0) {
          const brandId = params.brandId;
          await tx.categoryBrand.createMany({
            data: plan.sharedCategories.map(({ localCategoryId }) => ({
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              categoryId: localCategoryId,
              brandId,
            })),
            skipDuplicates: true,
          });
        }

        if (fiscalCategoryIds.length || fiscalProductIds.length)
          await recordFiscalConfigurationChange(tx, scope, publication, {
            categoryIds: fiscalCategoryIds,
            productIds: fiscalProductIds,
          });
        return {
          items,
          summary: {
            created,
            completed,
            linked,
            unchanged,
            skipped,
            categoriesCreated,
            groupsCreated,
            optionsCreated,
            channelPricesWritten,
            mappingsWritten,
          },
          claimPending,
        };
      },
      {
        timeout: IMPORT_TRANSACTION_TIMEOUT_MS,
        maxWait: IMPORT_TRANSACTION_MAX_WAIT_MS,
      },
    );
  }

  /**
   * Vinculo do item do parceiro com o produto local.
   *
   * `externalId` recebe o id DO ITEM NO PARCEIRO — e nao o nosso, como faz a
   * publicacao. A diferenca e o contrato entre os dois sentidos: e por este id
   * que o planejador de publicacao encontra o item que ja existe la e emite
   * UPDATE em vez de criar a segunda copia (ver `loadPartnerItemLinks`).
   *
   * `externalNameKey` entra pelo mesmo motivo de sempre: o sandbox do iFood
   * sorteia codigo de item a cada pedido, e o nome normalizado e a segunda
   * forma de achar ESTA MESMA linha.
   */
  private async writeImportMapping(
    tx: Prisma.TransactionClient,
    params: {
      scope: { tenantId: string; branchId: string };
      connectionId: string;
      executionRevision: number;
      actorId: string;
      productId: string;
      partnerItemId: string;
      nameKey: string;
    },
  ): Promise<boolean> {
    const existing = await tx.integrationMapping.findFirst({
      where: {
        tenantId: params.scope.tenantId,
        branchId: params.scope.branchId,
        connectionId: params.connectionId,
        executionRevision: params.executionRevision,
        localEntityType: 'Product',
        localEntityId: params.productId,
        archivedAt: null,
      },
      select: { id: true, externalId: true, metadata: true },
    });

    // Vinculo ja correto: nao reescreve. Sem esta saida, um segundo
    // revisar-e-importar tocaria todas as linhas sem mudar nada e o relatorio
    // contaria vinculos que nao houve.
    if (existing && existing.externalId === params.partnerItemId) return false;

    const metadata: Prisma.InputJsonObject = {
      strategy: 'CATALOG_IMPORT',
      importedAt: new Date().toISOString(),
      partnerItemId: params.partnerItemId,
      ...(existing && existing.externalId !== params.partnerItemId
        ? { previousExternalId: existing.externalId }
        : {}),
    };

    if (existing) {
      // ATUALIZA em vez de criar a segunda: a unicidade parcial por
      // (connectionId, executionRevision, localEntityType, localEntityId) e um
      // indice de migration, e criar daria P2002.
      await tx.integrationMapping.updateMany({
        where: {
          id: existing.id,
          tenantId: params.scope.tenantId,
          branchId: params.scope.branchId,
          connectionId: params.connectionId,
        },
        data: {
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: params.partnerItemId,
          externalNameKey: params.nameKey,
          confidence: 1,
          createdBy: params.actorId,
          metadata,
        },
      });
      return true;
    }

    await tx.integrationMapping.create({
      data: {
        tenantId: params.scope.tenantId,
        branchId: params.scope.branchId,
        connectionId: params.connectionId,
        executionRevision: params.executionRevision,
        externalEntityType: IntegrationEntityType.PRODUCT,
        externalId: params.partnerItemId,
        externalNameKey: params.nameKey,
        localEntityType: 'Product',
        localEntityId: params.productId,
        confidence: 1,
        createdBy: params.actorId,
        metadata,
      },
    });
    return true;
  }

  private writeAuditLog(params: {
    user: JwtPayload;
    branchId: string;
    connection: { id: string; publicId: string; provider: string };
    reason: string;
    catalogId: string;
    planFingerprint: string;
    summary: CatalogImportResult['summary'];
    items: ImportedItemResult[];
  }) {
    return this.prisma.auditLog.create({
      data: {
        tenantId: params.user.tenantId,
        branchId: params.branchId,
        userId: params.user.sub,
        action: 'integration.catalog.imported',
        entity: 'IntegrationConnection',
        entityId: params.connection.id,
        before: { catalogId: params.catalogId },
        after: { ...params.summary, planFingerprint: params.planFingerprint },
        metadata: {
          reason: params.reason,
          publicId: params.connection.publicId,
          provider: params.connection.provider,
          items: params.items.slice(0, AUDIT_ITEM_LIMIT).map((item) => ({
            partnerItemId: item.partnerItemId,
            name: item.name,
            action: item.action,
            outcome: item.outcome,
            localProductId: item.localProductId,
          })),
          itemsOmitted: Math.max(0, params.items.length - AUDIT_ITEM_LIMIT),
        },
      },
    });
  }

  /** Conexao + adapter + contexto, com a capability provada. */
  private async resolve(user: JwtPayload, publicId: string) {
    const branchId = this.requireBranch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    if (!supportsCatalogImport(adapter)) {
      throw new BadRequestException({
        code: 'INTEGRATION_CATALOG_IMPORT_UNSUPPORTED',
        message: `O provider ${connection.provider} nao expoe cardapio para espelhar.`,
      });
    }
    const context = this.connections.context(connection);
    return { branchId, connection, adapter, context };
  }

  private async derive(
    scope: { tenantId: string; branchId: string },
    connection: {
      id: string;
      executionRevision: number;
      brandId?: string | null;
    },
    adapter: CatalogMirroringAdapter,
    context: AdapterContext,
  ) {
    let partner: PartnerCatalogSnapshot & { catalogId: string };
    try {
      partner = await adapter.fetchPartnerCatalog(context);
    } catch (error) {
      if (error instanceof IntegrationAdapterError) {
        // Sem esta traducao o Nest devolveria 500 e jogaria fora a mensagem
        // acionavel do adapter ("HTTP 403", "merchantId ausente") — que e
        // exatamente o que o operador consegue corrigir.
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

    const local = await this.loadLocalMenu(
      scope,
      connection.id,
      connection.brandId,
    );
    const mappedProductByPartnerItem = await this.loadPartnerItemLinks(
      scope,
      connection,
    );
    const plan = planCatalogImport({
      partner,
      local,
      mappedProductByPartnerItem,
    });
    return {
      catalogId: partner.catalogId,
      plan,
      planFingerprint: importFingerprint(plan, partner.catalogId),
    };
  }

  /**
   * Cardapio da filial como o planejador de importacao precisa ve-lo.
   *
   * Inclui produto INATIVO de proposito (ver `LocalImportProduct`): ele nao e
   * alvo, mas precisa ser visto para que um item homonimo do parceiro nao vire
   * um segundo produto com o mesmo nome.
   *
   * Consultas separadas cruzadas em memoria, nunca `include`: o guard de
   * isolamento do Prisma so inspeciona linhas de topo, e um grupo trazido por
   * `include` viaja como filho.
   */
  private async loadLocalMenu(
    scope: { tenantId: string; branchId: string },
    connectionId: string,
    brandId?: string | null,
  ): Promise<LocalImportMenu> {
    // `tenantId` repetido em cada consulta em vez de extraido para uma
    // constante, e isso e proposital: o guard de escopo de tenant faz varredura
    // de TEXTO no argumento da chamada, e um `where` vindo de variavel esconde
    // dele que a consulta esta escopada. Quem le a consulta tambem nao deveria
    // ter que pular para outra linha para saber que ela nao vaza filial.
    //
    // Com marca, casar so dentro dela duplicaria o que ja existe em outra loja
    // da mesma cozinha, e dividiria o estoque em dois produtos iguais. O recorte
    // decide o que a tela lista como "so aqui" (`inScope`) e, nos grupos de
    // complemento, qual deles o plano pode reaproveitar.
    const [categories, products, links, groups, modifiers, brandLinks] =
      await Promise.all([
        this.prisma.category.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
          },
          // Ordenacao explicita: o fingerprint e sensivel a ordem de array, e sem
          // ela preview e import assinariam planos diferentes para o mesmo
          // cardapio — toda importacao honesta voltaria 409.
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            sortOrder: true,
            mainStoreHidden: true,
          },
        }),
        this.prisma.product.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
          },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            description: true,
            imageUrl: true,
            priceCents: true,
            isActive: true,
            categoryId: true,
          },
        }),
        this.prisma.productModifierGroup.findMany({
          where: { tenantId: scope.tenantId, branchId: scope.branchId },
          orderBy: [{ productId: 'asc' }, { modifierGroupId: 'asc' }],
          select: { productId: true, modifierGroupId: true },
        }),
        this.prisma.modifierGroup.findMany({
          where: { tenantId: scope.tenantId, branchId: scope.branchId },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            minSelected: true,
            maxSelected: true,
            isRequired: true,
            isActive: true,
          },
        }),
        this.prisma.modifier.findMany({
          where: { tenantId: scope.tenantId, branchId: scope.branchId },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            modifierGroupId: true,
            name: true,
            priceCents: true,
            isActive: true,
          },
        }),
        this.prisma.categoryBrand.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
          },
          select: { categoryId: true, brandId: true },
        }),
      ]);
    const brandCategoryIds = brandId
      ? new Set(
          brandLinks
            .filter((row) => row.brandId === brandId)
            .map((row) => row.categoryId),
        )
      : null;
    // MARCA SEPARADA TEM O PROPRIO CARDAPIO, COM OS MESMOS NOMES. Casar produto
    // por nome na filial inteira ligaria o iFood de uma loja a copia da outra.
    // Para a loja separada, so existe o que e dela; para as outras, o que e
    // exclusivo da separada nao existe.
    const separatedBrands = new Set(
      (
        await this.prisma.brand.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            ownMenuAt: { not: null },
          },
          select: { id: true },
        })
      ).map((brand) => brand.id),
    );
    const ownMenu = Boolean(brandId && separatedBrands.has(brandId));
    const notCandidates = new Set(
      categories
        .filter((category) => {
          if (ownMenu) return !brandCategoryIds?.has(category.id);
          const sellers = brandLinks.filter(
            (row) => row.categoryId === category.id,
          );
          return (
            category.mainStoreHidden &&
            sellers.length > 0 &&
            sellers.every(
              (row) =>
                row.brandId !== brandId && separatedBrands.has(row.brandId),
            )
          );
        })
        .map((category) => category.id),
    );
    // Sem marca a conexao e a loja principal, e o produto da categoria que o dono
    // tirou dela em "Em quais lojas" fica fora do recorte. A categoria nao: fora
    // do recorte ela entraria em `sharedCategories`, e reimportar desfaria essa
    // decisao sozinho, a cada leitura.
    const hiddenFromMainStore = new Set(
      categories
        .filter((category) => category.mainStoreHidden)
        .map((category) => category.id),
    );

    // Preco de canal DESTA conexao. Ler os de todas confundiria o preco da
    // outra conta do mesmo marketplace com o desta — e o plano deixaria de
    // gravar o preco do iFood por achar que ele ja existia.
    const channelPrices = await this.prisma.productChannelPrice.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId,
      },
      select: { productId: true, priceCents: true },
    });
    const channelPriceByProduct = new Map(
      channelPrices.map((price) => [price.productId, price.priceCents]),
    );

    // Quem tem ficha tecnica COM insumo. `some: {}` e o filtro que exige ao
    // menos um item na receita: uma ficha vazia nao baixa nada, e conta-la como
    // rastreada esconderia o produto que alguem deixou pela metade — a mesma
    // regra do diagnostico cardapio x estoque.
    const recipes = await this.prisma.recipe.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        items: { some: {} },
      },
      select: { productId: true },
    });
    const withRecipe = new Set(recipes.map((recipe) => recipe.productId));

    const optionsByGroup = new Map<
      string,
      LocalImportMenu['modifierGroups'][number]['options']
    >();
    for (const modifier of modifiers) {
      const bucket = optionsByGroup.get(modifier.modifierGroupId) ?? [];
      bucket.push({
        id: modifier.id,
        name: modifier.name,
        priceCents: modifier.priceCents,
        isActive: modifier.isActive,
      });
      optionsByGroup.set(modifier.modifierGroupId, bucket);
    }
    const groupIdsByProduct = new Map<string, string[]>();
    for (const link of links) {
      const bucket = groupIdsByProduct.get(link.productId) ?? [];
      bucket.push(link.modifierGroupId);
      groupIdsByProduct.set(link.productId, bucket);
    }

    const localProducts: LocalImportMenu['products'] = products.map(
      (product) => ({
        id: product.id,
        name: product.name,
        description: product.description,
        imageUrl: product.imageUrl,
        priceCents: product.priceCents,
        isActive: product.isActive,
        categoryId: product.categoryId,
        // Produto sem categoria continua na principal e nao entra em marca
        // nenhuma — o mesmo que a loja publica mostra.
        inScope: brandCategoryIds
          ? product.categoryId !== null &&
            brandCategoryIds.has(product.categoryId)
          : product.categoryId === null ||
            !hiddenFromMainStore.has(product.categoryId),
        // `??` e nao `||`: zero e preco de canal VALIDO (brinde, campanha), e
        // `||` transformaria zero em "sem preco decidido" — a importacao
        // gravaria por cima de uma decisao que alguem tomou.
        channelPriceCents: channelPriceByProduct.get(product.id) ?? null,
        modifierGroupIds: groupIdsByProduct.get(product.id) ?? [],
        hasRecipe: withRecipe.has(product.id),
      }),
    );

    // O grupo de complemento e da filial e se liga ao produto por vinculo. Ele
    // esta no recorte da marca quando NENHUM produto vinculado esta fora dele;
    // sem vinculo, esta (nada do que ele carrega aparece em outra loja). Sem
    // marca, fica fora o grupo ligado a produto de categoria escondida da
    // principal — mesma regra de `products[].inScope`, derivada dela e nao
    // repetida.
    const outOfScopeProductIds = new Set(
      localProducts
        .filter((product) => product.inScope === false)
        .map((product) => product.id),
    );
    const outOfScopeGroupIds = new Set(
      links
        .filter((link) => outOfScopeProductIds.has(link.productId))
        .map((link) => link.modifierGroupId),
    );

    return {
      categories: categories
        .filter((category) => !notCandidates.has(category.id))
        .map((category) => ({
          id: category.id,
          name: category.name,
          sortOrder: category.sortOrder,
          inScope: !brandCategoryIds || brandCategoryIds.has(category.id),
        })),
      // O do recorte vem antes: com dois produtos de mesmo nome, o casamento por
      // nome fica com o primeiro, e tem de ser o desta loja.
      products: localProducts
        .filter((product) =>
          product.categoryId === null
            ? !ownMenu
            : !notCandidates.has(product.categoryId),
        )
        .sort(
          (left, right) =>
            Number(right.inScope !== false) - Number(left.inScope !== false),
        ),
      modifierGroups: groups.map((group) => ({
        id: group.id,
        name: group.name,
        minSelected: group.minSelected,
        maxSelected: group.maxSelected,
        isRequired: group.isRequired,
        isActive: group.isActive,
        inScope: !outOfScopeGroupIds.has(group.id),
        options: optionsByGroup.get(group.id) ?? [],
      })),
    };
  }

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
      // Vinculo da PUBLICACAO aponta para o nosso proprio id, nao para um item
      // do parceiro — ver `loadPartnerItemLinks` do servico de publicacao.
      if (row.externalId === row.localEntityId) continue;
      links.set(row.externalId, row.localEntityId);
    }
    return links;
  }

  /**
   * A praca escolhida existe, e ATIVA e e desta filial?
   *
   * Validada aqui e nao no DTO porque a pergunta e de banco, e a resposta
   * errada custa caro nos dois sentidos: uma praca de outra filial vazaria o
   * roteamento de producao entre lojas, e uma praca INATIVA faria o pedido do
   * canal ser recusado la na frente ("Praca inativa para X") por uma escolha
   * feita aqui — longe demais da causa para alguem ligar as duas coisas.
   *
   * `null` e resposta valida: filial sem praca cadastrada nao tem escolha a
   * fazer, e o produto nasce sem — exatamente como nasce pelo CRUD de cardapio.
   */
  private async resolveKitchenStation(
    scope: { tenantId: string; branchId: string },
    requested: string | null,
  ): Promise<string | null> {
    const wanted = typeof requested === 'string' ? requested.trim() : '';
    if (!wanted) return null;
    const station = await this.prisma.kitchenStation.findFirst({
      where: {
        id: wanted,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!station) {
      throw new BadRequestException({
        code: 'CATALOG_IMPORT_STATION_INVALID',
        message: 'A praca de producao escolhida nao existe ou esta inativa.',
      });
    }
    return station.id;
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}

/**
 * Assinatura do plano de importacao.
 *
 * Carrega o preco do parceiro e a acao de cada item porque sao os dois numeros
 * que o operador confirma. Um preco alterado no portal entre a revisao e o
 * clique precisa produzir assinatura diferente — senao o cardapio nasceria com
 * um valor que ninguem viu.
 */
export function importFingerprint(plan: CatalogImportPlan, catalogId: string) {
  return canonicalChecksum({
    catalogId,
    categories: sortedBy(plan.categories, (c) => c.partnerCategoryId).map(
      (c) => ({ a: c.action, n: c.name, l: c.localCategoryId }),
    ),
    shared: plan.sharedCategories.map((c) => c.localCategoryId),
    // O que fica de fora e parte do que o operador confirma: um produto que passa
    // a perder uma opcao entre a revisao e o clique e outro plano.
    skipped: plan.skippedSharedOptions.map((o) => ({
      g: o.groupName,
      o: o.optionName,
      i: o.itemName,
    })),
    items: sortedBy(plan.items, (i) => i.partnerItemId).map((i) => ({
      a: i.action,
      p: i.partnerItemId,
      l: i.localProductId,
      n: i.name,
      c: i.partnerPriceCents,
      h: i.housePriceCents,
      ch: i.channelPriceCents,
      k: i.partnerCategoryId,
      s: i.isAvailable,
      // `linkMapping` entra na assinatura porque decide se um vinculo e escrito
      // — e um plano que grava vinculo nao e o mesmo plano que nao grava.
      lm: i.linkMapping,
      f: [...i.fills].sort(),
      g: sortedBy(i.groups, (g) => g.partnerGroupId).map((g) => ({
        a: g.action,
        n: g.name,
        m: g.min,
        x: g.max,
        o: sortedBy(g.options, (o) => o.partnerOptionId).map((o) => ({
          a: o.action,
          n: o.name,
          c: o.priceCents,
        })),
      })),
    })),
    blockers: sortedBy(
      plan.blockers,
      (b) => `${b.code}:${b.partnerItemId}`,
    ).map((b) => ({ c: b.code, p: b.partnerItemId })),
  });
}

function sortedBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  return [...values].sort((left, right) => key(left).localeCompare(key(right)));
}

function connectionImportBlockers(
  status: IntegrationConnectionStatus,
): string[] {
  return status === IntegrationConnectionStatus.ACTIVE ||
    status === IntegrationConnectionStatus.DEGRADED
    ? []
    : ['A conexao precisa estar ativa para importar o cardapio.'];
}

function assertConnectionImportable(status: IntegrationConnectionStatus) {
  if (connectionImportBlockers(status).length === 0) return;
  throw new ConflictException({
    code: 'INTEGRATION_CONNECTION_INACTIVE',
    message: 'Uma conexao pausada ou desconectada exige reativacao explicita.',
  });
}

function normalizeImportReason(value: string) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length < 12 || reason.length > 500) {
    throw new BadRequestException(
      'Informe uma justificativa de importacao entre 12 e 500 caracteres.',
    );
  }
  return reason;
}

function normalizeFingerprint(value: string) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new BadRequestException(
      'Confirme a assinatura da pre-visualizacao antes de importar o cardapio.',
    );
  }
  return value;
}
