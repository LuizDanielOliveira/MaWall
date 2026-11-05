import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  IntegrationConnectionStatus,
  Prisma,
  StorefrontSlugStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from '../integrations/adapter-registry.service';
import {
  ChannelMerchantService,
  normalizeInterruptions,
} from '../integrations/channel-merchant.service';
import {
  IntegrationAdapterError,
  type AdapterContext,
} from '../integrations/contracts/integration-adapter';
import { IntegrationConnectionsService } from '../integrations/integration-connections.service';
import { IntegrationKillSwitchService } from '../integrations/integration-kill-switch.service';
import type { BrandPauseDto } from './dto/stores.dto';
import type {
  CreateStorefrontBrandDto,
  UpdateStorefrontBrandDto,
} from './dto/storefront-brand.dto';
import { StorefrontAdminService } from './storefront-admin.service';
import { normalizeImageUrlInput } from './storefront-image-url';

const MAX_BRANDS_PER_BRANCH = 10;

const BRAND_FIELDS = {
  id: true,
  name: true,
  logoUrl: true,
  coverUrl: true,
  description: true,
  accentColor: true,
  isActive: true,
  ownMenuAt: true,
  ownStockAt: true,
  publicPausedUntil: true,
  publicPauseReason: true,
  createdAt: true,
} as const;

/**
 * O motivo da pausa que "Tirar a marca do ar" cria em cada loja do parceiro.
 * Fixo e exportado de proposito: religar a marca remove SO as pausas com este
 * texto exato — uma pausa que o dono criou a mao em Integracoes fica.
 */
export const BRAND_OFF_INTERRUPTION_DESCRIPTION = 'Marca desligada no MaWall';

/**
 * 7 dias: o teto do parceiro para uma pausa (o mesmo `INTERRUPTION_MAX_MINUTES`
 * de channel-merchant.service.ts, privado la). Marca desligada nao tem data
 * para voltar, entao a pausa vai ate onde o iFood deixa; religar reabre antes.
 */
export const BRAND_OFF_INTERRUPTION_MINUTES = 10_080;

/**
 * Motivo-base da pausa EXPLICITA ("volto em 40 min"), distinto do de desligar
 * a marca: reabrir uma remove so as pausas dela. O motivo do dono, quando vem,
 * entra depois dos dois pontos.
 */
export const BRAND_PAUSE_INTERRUPTION_DESCRIPTION = 'Pausa pelo MaWall';

/** O que pausar/reabrir aceita alem das lojas: minutos e motivo-base. */
type PauseOptions = {
  minutes?: number;
  description?: string;
  reason?: string | null;
};

const STORES_CLOSED_ACTION = 'storefront.brand_partner_stores_closed';
const STORES_REOPENED_ACTION = 'storefront.brand_partner_stores_reopened';
/** Quantos registros de fechar/reabrir o religar le da marca, do mais novo. */
const CLOSURE_HISTORY_LIMIT = 20;

/** As lojas que vendem: sao as que a pergunta oferece fechar e o religar reabre. */
const SELLING_CONNECTION_STATUSES = [
  IntegrationConnectionStatus.ACTIVE,
  IntegrationConnectionStatus.DEGRADED,
];

/** Loja da marca no parceiro, como o GET de marcas devolve. */
export type BrandPartnerStore = {
  publicId: string;
  displayName: string;
  provider: string;
};

/**
 * O que aconteceu com cada loja ao desligar/religar a marca. `type`, e nao
 * `interface`, porque a linha inteira vai para o Json da auditoria.
 */
export type BrandPartnerStoreResult = BrandPartnerStore & {
  done: boolean;
  /**
   * Ate quando a loja fica pausada (ISO). Ao fechar, o fim da nossa pausa; ao
   * reabrir, o maior fim das pausas que nao sao nossas. Null se nao ha ou nao
   * se sabe.
   */
  until: string | null;
  /**
   * Segue pausada por uma pausa que NAO e nossa. Separado de `until` porque a
   * pausa pode nao ter fim legivel: so pelo `until` nulo a tela diria "reaberto"
   * com a loja fechada.
   */
  pausedByOther: boolean;
  /** Frase curta, pronta para a linha da loja no painel; null quando deu certo. */
  error: string | null;
};

/**
 * Duck-type local dos metodos de pausa do adapter (iFood), igual ao de
 * `ChannelMerchantService`: metodo ausente vira "indisponivel" na linha da
 * loja, nunca uma excecao que derrubaria a resposta da marca.
 */
type PartnerStoreAdapter = {
  listInterruptions?: (context: AdapterContext) => Promise<unknown>;
  createInterruption?: (
    context: AdapterContext,
    input: { description: string; start: string; end: string },
  ) => Promise<{ id?: string | null } | null | undefined>;
  deleteInterruption?: (
    context: AdapterContext,
    interruptionId: string,
  ) => Promise<void | { removed?: boolean }>;
};

/**
 * O que uma operacao numa loja devolve: ate quando ela fica pausada (null ao
 * reabrir ou quando nao se sabe) e o rastro que vai para a auditoria.
 */
type PartnerOperationOutcome = {
  until: string | null;
  pausedByOther?: boolean;
  detail: Record<string, string | boolean | null>;
};

/** O adapter depois de provado que lista e remove pausas. */
type ReopenCapableAdapter = PartnerStoreAdapter &
  Required<
    Pick<PartnerStoreAdapter, 'listInterruptions' | 'deleteInterruption'>
  >;

/** Recusa com a frase ja pronta para a linha da loja no painel. */
class PartnerStoreRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * As marcas da filial, lado do dono: varias lojas para o cliente, uma operacao
 * por dentro. O endereco de cada marca mora em `BranchStorefrontSlug`, no mesmo
 * namespace global das filiais, e passa pela mesma reivindicacao.
 */
@Injectable()
export class StorefrontBrandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly storefront: StorefrontAdminService,
    @Optional() private readonly config?: ConfigService,
    /*
     * As lojas da marca no parceiro (iFood): desligar a marca pode pausa-las e
     * religar pode reabri-las. Sao as mesmas portas que `ChannelMerchantService`
     * usa (a central por loja o injeta exportado; aqui as portas cruas servem
     * o fechar/reabrir de uma loja por vez). Opcionais pelo
     * motivo de sempre — os specs constroem este servico por posicao; sem
     * elas cada loja responde "indisponivel" na propria linha, nunca um
     * sucesso de mentira.
     */
    @Optional() private readonly connections?: IntegrationConnectionsService,
    @Optional() private readonly adapters?: AdapterRegistryService,
    @Optional() private readonly killSwitch?: IntegrationKillSwitchService,
    /**
     * A central por loja le o parceiro por um cache curto; pausar/reabrir por
     * aqui limpa a entrada da conexao, senao o cartao mostra a pausa velha.
     */
    @Optional() private readonly merchant?: ChannelMerchantService,
  ) {}

  async list(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    const [brands, slugs, categories, stores] = await Promise.all([
      this.prisma.brand.findMany({
        where: { tenantId: user.tenantId, branchId },
        select: BRAND_FIELDS,
        orderBy: [{ createdAt: 'asc' }],
      }),
      this.prisma.branchStorefrontSlug.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          brandId: { not: null },
          status: StorefrontSlugStatus.ACTIVE,
        },
        select: { brandId: true, slug: true },
      }),
      this.prisma.categoryBrand.groupBy({
        by: ['brandId'],
        where: { tenantId: user.tenantId, branchId },
        _count: { _all: true },
      }),
      // As lojas da marca no parceiro, so as que vendem (ACTIVE/DEGRADED): sao
      // as que a pergunta "Tirar do ar?" oferece fechar junto.
      this.prisma.integrationConnection.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          brandId: { not: null },
          status: { in: SELLING_CONNECTION_STATUSES },
        },
        select: {
          brandId: true,
          publicId: true,
          displayName: true,
          provider: true,
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
    ]);
    const slugOf = new Map(slugs.map((row) => [row.brandId, row.slug]));
    const countOf = new Map(
      categories.map((row) => [row.brandId, row._count._all]),
    );
    const storesOf = new Map<string, BrandPartnerStore[]>();
    for (const store of stores) {
      if (!store.brandId) continue;
      const own = storesOf.get(store.brandId) ?? [];
      own.push({
        publicId: store.publicId,
        displayName: store.displayName,
        provider: store.provider,
      });
      storesOf.set(store.brandId, own);
    }
    return brands.map((brand) => ({
      ...brand,
      slug: slugOf.get(brand.id) ?? null,
      categoryCount: countOf.get(brand.id) ?? 0,
      partnerStores: storesOf.get(brand.id) ?? [],
    }));
  }

  async create(user: JwtPayload, dto: CreateStorefrontBrandDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    const name = dto.name.trim();

    const existing = await this.prisma.brand.count({
      where: { tenantId: user.tenantId, branchId },
    });
    if (existing >= MAX_BRANDS_PER_BRANCH) {
      throw new BadRequestException(
        `Esta filial aceita ate ${MAX_BRANDS_PER_BRANCH} marcas.`,
      );
    }
    await this.assertNameFree(scope, name);
    const categoryIds = await this.menuOf(scope, dto);

    const created = await this.prisma.brand
      .create({
        data: {
          tenantId: user.tenantId,
          branchId,
          name,
          logoUrl: this.image(dto.logoUrl, 'O logo da marca'),
          coverUrl: this.image(dto.coverUrl, 'A capa da marca'),
          description: dto.description?.trim() || null,
          accentColor: dto.accentColor ?? null,
        },
        select: BRAND_FIELDS,
      })
      .catch((error: unknown) => {
        throw nameTaken(error);
      });

    // Endereco recusado nao pode deixar uma marca sem loja para tras.
    let slug: string | null = null;
    try {
      if (categoryIds.length > 0) {
        await this.prisma.categoryBrand.createMany({
          data: categoryIds.map((categoryId) => ({
            tenantId: user.tenantId,
            branchId,
            categoryId,
            brandId: created.id,
          })),
        });
      }
      if (dto.slug) {
        ({ slug } = await this.storefront.claimSlug(
          user,
          dto.slug,
          created.id,
        ));
      }
    } catch (error) {
      // Dentro da transacao do kernel uma falha de banco ja a abortou: este
      // desfazer tambem falharia e esconderia o motivo verdadeiro.
      await this.prisma.brand
        .deleteMany({
          where: { tenantId: user.tenantId, branchId, id: created.id },
        })
        .catch(() => undefined);
      throw error;
    }

    // Produto sem categoria nao entra em loja de marca: a tela avisa quantos.
    const productsWithoutCategory =
      dto.menuMode === 'ALL'
        ? await this.prisma.product.count({
            where: {
              tenantId: user.tenantId,
              branchId,
              categoryId: null,
              isActive: true,
            },
          })
        : 0;

    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: 'storefront.brand_created',
      entity: 'Brand',
      entityId: created.id,
      after: {
        ...brandAudit(created),
        slug,
        categoryCount: categoryIds.length,
      },
    });
    return {
      ...created,
      slug,
      categoryCount: categoryIds.length,
      productsWithoutCategory,
      // Marca recem-criada ainda nao tem loja no parceiro: a forma e a do GET.
      partnerStores: [] as BrandPartnerStore[],
    };
  }

  async update(user: JwtPayload, id: string, dto: UpdateStorefrontBrandDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    const current = await this.prisma.brand.findFirst({
      where: { tenantId: user.tenantId, branchId, id },
      select: BRAND_FIELDS,
    });
    if (!current) throw new NotFoundException('Marca nao encontrada');

    const name = dto.name?.trim();
    if (name && name.toLowerCase() !== current.name.toLowerCase()) {
      await this.assertNameFree(scope, name, id);
    }

    await this.prisma.brand
      .updateMany({
        where: { tenantId: user.tenantId, branchId, id },
        data: {
          ...(name === undefined ? {} : { name }),
          ...(dto.logoUrl === undefined
            ? {}
            : { logoUrl: this.image(dto.logoUrl, 'O logo da marca') }),
          ...(dto.coverUrl === undefined
            ? {}
            : { coverUrl: this.image(dto.coverUrl, 'A capa da marca') }),
          ...(dto.description === undefined
            ? {}
            : { description: dto.description?.trim() || null }),
          ...(dto.accentColor === undefined
            ? {}
            : { accentColor: dto.accentColor }),
          ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
        },
      })
      .catch((error: unknown) => {
        throw nameTaken(error);
      });

    if (dto.slug !== undefined) {
      await this.storefront.claimSlug(user, dto.slug, id);
    }

    const brands = await this.list(user);
    const updated = brands.find((brand) => brand.id === id)!;
    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: 'storefront.brand_updated',
      entity: 'Brand',
      entityId: id,
      before: brandAudit(current),
      after: { ...brandAudit(updated), slug: updated.slug },
    });
    return updated;
  }

  /**
   * `POST :id/partner-stores/close`: pausa as lojas da marca no parceiro. Rota
   * propria, e nao um campo do PATCH: o PATCH roda dentro da transacao do recibo
   * (teto de 30 s), e com o iFood lento a transacao estourava, a marca voltava a
   * ficar LIGADA, a auditoria sumia e a pausa de 7 dias ficava la. Aqui a marca
   * ja esta gravada antes de qualquer chamada de rede.
   */
  async closePartnerStores(user: JwtPayload, id: string) {
    const { scope, stores, isActive } = await this.brandStores(user, id);
    // "Tentar de novo" numa nota antiga, depois de outro aparelho religar a marca,
    // pausaria por 7 dias o iFood de uma loja que esta no ar.
    if (isActive) {
      throw new ConflictException({
        code: 'BRAND_BACK_ONLINE',
        message: 'A marca voltou ao ar: o iFood não foi fechado.',
      });
    }
    return { partnerStores: await this.pauseStores(user, scope, id, stores) };
  }

  /** `POST :id/partner-stores/reopen`: remove das lojas da marca a nossa pausa. */
  async reopenPartnerStores(user: JwtPayload, id: string) {
    const { scope, stores, isActive } = await this.brandStores(user, id);
    if (!isActive) {
      throw new ConflictException({
        code: 'BRAND_OFFLINE',
        message: 'A marca saiu do ar: o iFood não foi reaberto.',
      });
    }
    return { partnerStores: await this.unpauseStores(user, scope, id, stores) };
  }

  /**
   * `POST :id/pause`: "volto em 40 min" so nesta marca. Grava a pausa da loja
   * publica da marca (por cima da pausa da filial, expira sozinha) e, por
   * padrao, pausa o iFood dela pelos mesmos minutos. `minutes: 0` e o reabrir.
   */
  async pauseBrand(user: JwtPayload, id: string, dto: BrandPauseDto) {
    const { scope, stores, isActive } = await this.brandStores(user, id);
    // Marca desligada tem a pausa de 7 dias de "tirar do ar": pausar ou reabrir
    // por aqui mexeria nela sem o dono saber.
    if (!isActive) {
      throw new ConflictException({
        code: 'BRAND_OFFLINE',
        message: 'A marca está desligada: ligue-a antes de pausar ou reabrir.',
      });
    }
    const until =
      dto.minutes > 0 ? new Date(Date.now() + dto.minutes * 60_000) : null;
    const reason = until ? dto.reason?.trim().slice(0, 140) || null : null;
    if (dto.publicStore !== false) {
      await this.prisma.brand.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id,
          // Duas pausas ao mesmo tempo: o link fica com a que acaba mais tarde.
          ...(until
            ? {
                OR: [
                  { publicPausedUntil: null },
                  { publicPausedUntil: { lt: until } },
                ],
              }
            : {}),
        },
        data: { publicPausedUntil: until, publicPauseReason: reason },
      });
      await this.audit.create({
        ...scope,
        userId: user.sub,
        action: until ? 'storefront.brand_paused' : 'storefront.brand_resumed',
        entity: 'Brand',
        entityId: id,
        after: {
          until: until?.toISOString() ?? null,
          minutes: dto.minutes,
          reason,
        },
      });
    }
    const partnerStores =
      dto.partner === false
        ? []
        : until
          ? await this.pauseStores(user, scope, id, stores, {
              minutes: dto.minutes,
              description: BRAND_PAUSE_INTERRUPTION_DESCRIPTION,
              reason,
            })
          : await this.unpauseStores(user, scope, id, stores, {
              description: BRAND_PAUSE_INTERRUPTION_DESCRIPTION,
            });
    // Se a FILIAL inteira esta pausada, reabrir a marca nao reabre o link: a
    // linha precisa dizer isso em vez de "reaberta".
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { publicStorePausedUntil: true },
    });
    const branchPause = settings?.publicStorePausedUntil ?? null;
    return {
      pausedUntil: until?.toISOString() ?? null,
      reason,
      branchPausedUntil:
        branchPause && branchPause.getTime() > Date.now()
          ? branchPause.toISOString()
          : null,
      partnerStores,
    };
  }

  /**
   * As conexoes SEM marca (a loja principal), pausadas ou reabertas com o
   * motivo-base da pausa explicita. E a parte do parceiro de "pausar todas".
   */
  async pauseMainStorePartners(
    user: JwtPayload,
    minutes: number,
    reason?: string | null,
  ) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    const stores: BrandPartnerStore[] =
      await this.prisma.integrationConnection.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          brandId: null,
          status: { in: SELLING_CONNECTION_STATUSES },
        },
        select: { publicId: true, displayName: true, provider: true },
        orderBy: [{ createdAt: 'asc' }],
      });
    return minutes > 0
      ? this.pauseStores(user, scope, null, stores, {
          minutes,
          description: BRAND_PAUSE_INTERRUPTION_DESCRIPTION,
          reason: reason ?? null,
        })
      : this.unpauseStores(user, scope, null, stores, {
          description: BRAND_PAUSE_INTERRUPTION_DESCRIPTION,
        });
  }

  /** A marca desta filial (404 se nao for) e as lojas dela que vendem. */
  private async brandStores(user: JwtPayload, id: string) {
    const branchId = this.requireBranch(user);
    const brand = await this.prisma.brand.findFirst({
      where: { tenantId: user.tenantId, branchId, id },
      select: { id: true, isActive: true },
    });
    if (!brand) throw new NotFoundException('Marca nao encontrada');
    const stores: BrandPartnerStore[] =
      await this.prisma.integrationConnection.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          brandId: id,
          status: { in: SELLING_CONNECTION_STATUSES },
        },
        select: { publicId: true, displayName: true, provider: true },
        orderBy: [{ createdAt: 'asc' }],
      });
    return {
      scope: { tenantId: user.tenantId, branchId },
      stores,
      isActive: brand.isActive,
    };
  }

  /**
   * Pausa cada loja por 7 dias, com o motivo fixo. Uma por vez (o parceiro tem
   * rate limit por loja) e sem desfazer nada: uma loja que nao fechou aparece
   * na resposta com o motivo, e o painel oferece repetir.
   */
  private async pauseStores(
    user: JwtPayload,
    scope: { tenantId: string; branchId: string },
    brandId: string | null,
    stores: BrandPartnerStore[],
    options: PauseOptions = {},
  ): Promise<BrandPartnerStoreResult[]> {
    if (stores.length === 0) return [];
    const minutes = options.minutes ?? BRAND_OFF_INTERRUPTION_MINUTES;
    const base = options.description ?? BRAND_OFF_INTERRUPTION_DESCRIPTION;
    const reason = options.reason?.trim().slice(0, 100);
    const description = reason ? `${base}: ${reason}` : base;
    const start = new Date();
    const end = new Date(start.getTime() + minutes * 60_000);
    const rows: BrandPartnerStoreResult[] = [];
    const trail: Array<Record<string, string | boolean | null>> = [];
    for (const store of stores) {
      const outcome = await this.withPartner(
        scope,
        store,
        async (partner): Promise<PartnerOperationOutcome> => {
          if (typeof partner.adapter.createInterruption !== 'function') {
            throw unsupported();
          }
          let created: { id?: string | null } | null | undefined;
          try {
            created = await partner.adapter.createInterruption(
              partner.context,
              {
                description,
                start: start.toISOString(),
                end: end.toISOString(),
              },
            );
          } catch (error) {
            // Sobreposicao = a loja JA esta pausada (pelo dono, em Integracoes):
            // o objetivo foi atingido, so nao sabemos ate quando. A pausa nao e
            // nossa — `created: false` — e religar nao vai procura-la.
            if (errorCodeOf(error) === 'IFOOD_INTERRUPTION_OVERLAP') {
              return {
                until: null,
                pausedByOther: true,
                detail: {
                  interruptionId: null,
                  created: false,
                  errorCode: 'IFOOD_INTERRUPTION_OVERLAP',
                  note: 'já estava pausada no iFood',
                },
              };
            }
            throw error;
          }
          // O id e o que o religar remove PRIMEIRO: a lista do parceiro e
          // eventualmente consistente e a pausa nova demora ~5-6 s a aparecer.
          return {
            until: end.toISOString(),
            detail: {
              interruptionId:
                typeof created?.id === 'string' ? created.id : null,
              created: true,
            },
          };
        },
      );
      rows.push(outcome.row);
      trail.push({
        ...outcome.row,
        interruptionId: null,
        // Aceita sem id (`IFOOD_INTERRUPTION_ID_ABSENT`): a pausa PROVAVELMENTE
        // existe, entao o religar a procura pela descricao e avisa se nao achar.
        created: outcome.detail.errorCode === 'IFOOD_INTERRUPTION_ID_ABSENT',
        ...outcome.detail,
      });
    }
    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: STORES_CLOSED_ACTION,
      entity: brandId ? 'Brand' : 'Branch',
      entityId: brandId ?? scope.branchId,
      after: {
        description,
        minutes,
        start: start.toISOString(),
        end: end.toISOString(),
        stores: trail,
      },
    });
    return rows;
  }

  /**
   * Religar: para cada loja, PRIMEIRO o id gravado no fechamento, DEPOIS a
   * listagem por descricao (pausas nossas de fechamentos anteriores).
   *
   * A ordem importa: a lista do parceiro e eventualmente consistente — logo
   * depois de criar, a pausa nova ainda nao aparece por ~5-6 s (nota do
   * adapter do iFood) — e "religar logo depois de desligar" e o caso mais
   * comum. So pela lista, o painel dizia "iFood reaberto" com a loja fechada
   * por 7 dias. Pausa ja expirada nao esta na lista normalizada (mesma regra
   * da tela de Integracoes); um 404 do parceiro e "ja tinha sumido", nao
   * falha. Nada removido so e "reaberta" quando nenhum fechamento nosso consta
   * para a loja — senao a linha diz que a pausa nao foi achada.
   *
   * Pausa viva que NAO e nossa nunca se apaga: quem pausou a mao ate sexta
   * continua pausado, e a linha diz ate quando, em vez de "reaberto".
   */
  private async unpauseStores(
    user: JwtPayload,
    scope: { tenantId: string; branchId: string },
    brandId: string | null,
    stores: BrandPartnerStore[],
    options: Pick<PauseOptions, 'description'> = {},
  ): Promise<BrandPartnerStoreResult[]> {
    if (stores.length === 0) return [];
    const base = options.description ?? BRAND_OFF_INTERRUPTION_DESCRIPTION;
    // A nossa pausa e a do motivo-base exato ou com o motivo do dono depois dele.
    const isOurs = (description: string) =>
      description === base || description.startsWith(`${base}:`);
    const closures = await this.recordedClosures(scope, brandId, base);
    const rows: BrandPartnerStoreResult[] = [];
    const trail: Array<Record<string, string | boolean | null>> = [];
    for (const store of stores) {
      const closure = closures.get(store.publicId) ?? null;
      const outcome = await this.withPartner(scope, store, async (partner) => {
        if (
          typeof partner.adapter.listInterruptions !== 'function' ||
          typeof partner.adapter.deleteInterruption !== 'function'
        ) {
          throw unsupported();
        }
        // Mesmo objeto (os metodos do adapter usam `this`), so com os dois
        // metodos ja provados acima.
        const adapter = partner.adapter as ReopenCapableAdapter;
        const removed: string[] = [];
        const absent: string[] = [];
        const remove = async (id: string) => {
          const result = await adapter.deleteInterruption(partner.context, id);
          // `{removed:false}` = 404 do parceiro: ja tinha sumido, conta como
          // tratada. Adapter antigo (retorno `void`) continua valendo "removi".
          const gone =
            result !== undefined &&
            result !== null &&
            typeof result === 'object' &&
            result.removed === false;
          (gone ? absent : removed).push(id);
        };
        if (closure?.interruptionId) await remove(closure.interruptionId);
        const raw = await adapter.listInterruptions(partner.context);
        const live = normalizeInterruptions(raw, Date.now());
        const ours = live.filter(
          (pause) =>
            isOurs(pause.description) &&
            !removed.includes(pause.id) &&
            !absent.includes(pause.id),
        );
        for (const pause of ours) await remove(pause.id);
        if (removed.length === 0 && absent.length === 0 && closure?.created) {
          throw new PartnerStoreRefusal(
            'BRAND_PAUSE_NOT_FOUND',
            'nenhuma pausa nossa encontrada; confira em Integrações',
          );
        }
        const others = live.filter((pause) => !isOurs(pause.description));
        const ends = others
          .map((pause) => Date.parse(pause.end ?? ''))
          .filter((end) => Number.isFinite(end));
        return {
          until: ends.length ? new Date(Math.max(...ends)).toISOString() : null,
          pausedByOther: others.length > 0,
          detail: {
            removedIds: removed.join(','),
            absentIds: absent.join(','),
            otherPauseIds: others.map((pause) => pause.id).join(','),
          },
        };
      });
      rows.push(outcome.row);
      trail.push({
        ...outcome.row,
        recordedInterruptionId: closure?.interruptionId ?? null,
        ...outcome.detail,
      });
    }
    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: STORES_REOPENED_ACTION,
      entity: brandId ? 'Brand' : 'Branch',
      entityId: brandId ?? scope.branchId,
      after: { description: base, stores: trail },
    });
    return rows;
  }

  /**
   * O que os fechamentos da marca deixaram em aberto, POR LOJA: o id nao nulo
   * mais recente, que o religar remove primeiro, e `created` (o parceiro aceitou
   * alguma pausa NOSSA; sobreposicao e recusa nao contam). Vem da auditoria
   * porque e o unico lugar em que o id sobrevive a outra sessao ou aparelho.
   *
   * Por que nao so a ultima auditoria: ela erra para os dois lados. Fechar com
   * id e repetir em 2 s (sobreposicao, id nulo) perdia o id; fechar sem id,
   * religar com sucesso, desligar sem a caixa e religar dizia "nao achada" de
   * uma pausa que ja tinha saido. Entao cada loja junta os fechamentos ate o
   * primeiro religar em que ELA saiu `done`. Religar que falhou nela nao
   * encerra nada: a pausa continua la.
   */
  private async recordedClosures(
    scope: { tenantId: string; branchId: string },
    brandId: string | null,
    base: string,
  ) {
    const history = await this.prisma.auditLog.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        action: { in: [STORES_CLOSED_ACTION, STORES_REOPENED_ACTION] },
        entity: brandId ? 'Brand' : 'Branch',
        entityId: brandId ?? scope.branchId,
      },
      orderBy: [{ createdAt: 'desc' }],
      take: CLOSURE_HISTORY_LIMIT,
      select: { action: true, after: true },
    });
    const closures = new Map<
      string,
      { interruptionId: string | null; created: boolean }
    >();
    const settled = new Set<string>();
    for (const entry of history) {
      // Cada ESPECIE de pausa tem o proprio historico: a de desligar a marca e
      // a explicita ("volto em 40 min") nao se enxergam; senao reabrir uma
      // removeria a outra pelo id gravado. Registro antigo sem descricao e o
      // de desligar a marca, o unico que existia.
      if (!sameKind(auditedDescription(entry.after), base)) continue;
      for (const store of auditedStores(entry.after)) {
        if (settled.has(store.publicId)) continue;
        if (entry.action === STORES_REOPENED_ACTION) {
          if (store.done) settled.add(store.publicId);
          continue;
        }
        const known = closures.get(store.publicId);
        closures.set(store.publicId, {
          interruptionId: known?.interruptionId ?? store.interruptionId,
          created: Boolean(known?.created) || store.created,
        });
      }
    }
    return closures;
  }

  /**
   * Conexao escopada + adapter da versao dela + kill switch do kernel ANTES da
   * escrita, do jeito que `ChannelMerchantService.partner()` faz. Qualquer
   * recusa — do kernel, do escopo do release ou do parceiro — vira a frase da
   * linha da loja: a marca ja foi gravada e as outras lojas seguem.
   */
  private async withPartner(
    scope: { tenantId: string; branchId: string },
    store: BrandPartnerStore,
    operation: (partner: {
      adapter: PartnerStoreAdapter;
      context: AdapterContext;
    }) => Promise<PartnerOperationOutcome>,
  ): Promise<{
    row: BrandPartnerStoreResult;
    detail: Record<string, string | boolean | null>;
  }> {
    const base = {
      publicId: store.publicId,
      displayName: store.displayName,
      provider: store.provider,
    };
    try {
      if (!this.connections || !this.adapters || !this.killSwitch) {
        throw new PartnerStoreRefusal(
          'INTEGRATIONS_UNAVAILABLE',
          'integrações indisponíveis neste processo',
        );
      }
      const connection = await this.connections.findScoped(
        scope.tenantId,
        scope.branchId,
        store.publicId,
      );
      this.connections.assertManagementScope(connection);
      const adapter = this.adapters.get(
        connection.provider,
        connection.adapterVersion,
      ) as unknown as PartnerStoreAdapter;
      const context = this.connections.context(connection);
      // Pausar e reabrir sao COMANDOS no provedor: conexao pausada/desconectada
      // ou matriz em modo espelho recusam aqui, antes de qualquer envio.
      await this.killSwitch.assert(
        { tenantId: scope.tenantId, connectionId: connection.id },
        'COMMAND_PROVIDER',
      );
      let outcome: PartnerOperationOutcome;
      try {
        outcome = await operation({ adapter, context });
      } finally {
        this.merchant?.forget(scope.tenantId, connection.id);
      }
      return {
        row: {
          ...base,
          done: true,
          until: outcome.until,
          pausedByOther: outcome.pausedByOther ?? false,
          error: null,
        },
        detail: outcome.detail,
      };
    } catch (error) {
      const refusal = partnerRefusal(error);
      return {
        row: {
          ...base,
          done: false,
          until: null,
          pausedByOther: false,
          error: refusal.message,
        },
        detail: { errorCode: refusal.code },
      };
    }
  }

  /** Categoria de outra filial e recusa legivel, antes de criar qualquer coisa. */
  private async menuOf(
    scope: { tenantId: string; branchId: string },
    dto: CreateStorefrontBrandDto,
  ) {
    if (dto.menuMode === 'ALL') {
      const all = await this.prisma.category.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { id: true },
      });
      return all.map((category) => category.id);
    }
    if (dto.menuMode !== 'SOME' || !dto.categoryIds?.length) return [];
    const found = await this.prisma.category.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: { in: dto.categoryIds },
      },
    });
    if (found !== dto.categoryIds.length) {
      throw new BadRequestException('Categoria nao encontrada');
    }
    return dto.categoryIds;
  }

  private async assertNameFree(
    scope: { tenantId: string; branchId: string },
    name: string,
    exceptId?: string,
  ) {
    const duplicate = await this.prisma.brand.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ja existe uma marca com esse nome');
    }
  }

  private image(value: string | null | undefined, label: string) {
    return (
      normalizeImageUrlInput(
        value,
        label,
        this.config?.get<string>('MEDIA_PUBLIC_BASE_URL'),
      ) ?? null
    );
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa');
    }
    return user.branchId;
  }
}

/** As lojas gravadas numa auditoria de fechar/reabrir, sem confiar na forma. */
/** A descricao-base gravada no fechamento; ausente = desligar a marca. */
function auditedDescription(after: Prisma.JsonValue | null): string {
  const description =
    after && typeof after === 'object' && !Array.isArray(after)
      ? after.description
      : undefined;
  return typeof description === 'string' && description
    ? description
    : BRAND_OFF_INTERRUPTION_DESCRIPTION;
}

function sameKind(description: string, base: string) {
  return description === base || description.startsWith(`${base}:`);
}

function auditedStores(after: Prisma.JsonValue | null) {
  const stores =
    after && typeof after === 'object' && !Array.isArray(after)
      ? after.stores
      : undefined;
  if (!Array.isArray(stores)) return [];
  return stores.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    if (typeof entry.publicId !== 'string') return [];
    return [
      {
        publicId: entry.publicId,
        done: entry.done === true,
        created: entry.created === true,
        interruptionId:
          typeof entry.interruptionId === 'string' && entry.interruptionId
            ? entry.interruptionId
            : null,
      },
    ];
  });
}

function unsupported() {
  return new PartnerStoreRefusal(
    'ADAPTER_UNSUPPORTED',
    'esta conexão não aceita pausa pelo painel',
  );
}

/**
 * A recusa de UMA loja, em frase curta: o painel escreve "O iFood de X nao
 * fechou: <frase>" e isso tem de caber em 2 linhas a 360 px. O codigo vai para
 * a auditoria; a frase, para o dono — e ela aponta para Integracoes, que e
 * onde a pausa dessa loja se resolve a mao.
 */
function partnerRefusal(error: unknown): { code: string; message: string } {
  if (error instanceof PartnerStoreRefusal) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof HttpException) {
    // Kill switch (409), escopo do release (403), conexao sumida (400): o
    // corpo tipado traz o codigo; a frase do kill switch e longa demais.
    const body = error.getResponse();
    const typed =
      body && typeof body === 'object'
        ? (body as { code?: unknown; message?: unknown })
        : null;
    const code =
      typeof typed?.code === 'string'
        ? typed.code.slice(0, 120)
        : `HTTP_${error.getStatus()}`;
    if (code === 'INTEGRATION_EFFECT_BLOCKED') {
      return { code, message: 'conexão bloqueada; veja Integrações' };
    }
    // A frase do servidor e tecnica ("O provider exige o modo READ_ONLY") e nao
    // ajuda o dono: o codigo vai para a auditoria, e aqui ele recebe o caminho.
    return { code, message: 'a conexão recusou; veja Integrações' };
  }
  const code = errorCodeOf(error) ?? 'PROVIDER_ERROR';
  // Sobreposicao ao FECHAR nao chega aqui: e sucesso ("ja estava pausada");
  // ao religar ela nao existe (remover nunca sobrepoe).
  if (code === 'IFOOD_INTERRUPTION_ID_ABSENT') {
    // A pausa provavelmente existe sem id: repetir criaria a segunda.
    return { code, message: 'sem confirmação; confira em Integrações' };
  }
  if (code === 'IFOOD_INTERRUPTION_TOO_RECENT') {
    return { code, message: 'pausa recém-criada; tente em instantes' };
  }
  if (error instanceof IntegrationAdapterError && error.retryable) {
    return { code, message: 'o iFood não respondeu; tente de novo' };
  }
  return { code, message: 'o iFood recusou; veja Integrações' };
}

/** O `code` que o adapter ou o kernel anexou ao erro, ou null. */
function errorCodeOf(error: unknown): string | null {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String(error.code).slice(0, 120);
    return code || null;
  }
  return null;
}

/** Nome repetido em duas abas chega como erro de banco: vira a mesma frase. */
function nameTaken(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
    ? new ConflictException('Ja existe uma marca com esse nome')
    : error;
}

function brandAudit(brand: {
  name: string;
  isActive: boolean;
  logoUrl: string | null;
  coverUrl: string | null;
  description: string | null;
  accentColor: string | null;
}) {
  return {
    name: brand.name,
    isActive: brand.isActive,
    logoUrl: brand.logoUrl,
    coverUrl: brand.coverUrl,
    description: brand.description,
    accentColor: brand.accentColor,
  };
}
