import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { StorefrontSlugStatus, TableSessionStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  decideStoreOpen,
  localDateKey,
  type StoreOpenInput,
} from './branch-opening-hours';
import {
  PUBLIC_STORE_STATUS_FRESHNESS_MS,
  readStoreOpenInput,
} from './branch-opening-hours.service';
import { etagOf } from './public-menu.service';
import type { ResolvedStore } from './public-store-resolver.service';
import { tableContextRefOf } from './public-order-context';
import {
  isPubliclyListable,
  projectPublicCoupon,
  type PublicCoupon,
} from './storefront-vitrine';

/**
 * Uma filial irma como a folha "Escolha a filial" a mostra (plano §3.2, D13).
 *
 * `latitude`/`longitude` so viajam quando AQUELA filial ligou
 * `publicShowDistance` (S-15/D12): a coordenada e o unico dado desta lista que
 * nao esta em nenhum cartao de visita, e publica-la e decisao de cada loja.
 */
export type PublicBranchSummary = {
  slug: string;
  label: string;
  name: string;
  addressLabel: string | null;
  latitude?: number;
  longitude?: number;
  open: boolean;
  reason: string | null;
  nextOpenAt: string | null;
  /** "HH:MM" no fuso da filial, ou `null` quando fechada / sem faixa. */
  closesAt: string | null;
  prepMinutes: { min: number; max: number };
};

export type PublicBranchesPayload = {
  etag: string;
  branches: PublicBranchSummary[];
};

/** Teto de tenants mantidos em memoria antes de varrer o que ja venceu. */
const SIBLINGS_CACHE_MAX = 256;

/**
 * Formato do token impresso no QR: base64url do `randomBytes`, 16..128.
 * Exportado para o emissor (admin) e para a admissao do pedido (1c) lerem o
 * MESMO alfabeto que esta leitura aceita.
 */
export const TABLE_TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * AS LEITURAS DE TENANT INTEIRO DA VITRINE (D24) — filiais irmas, cupons
 * publicos e a mesa do QR.
 *
 * Este e um dos poucos arquivos de `public-store/**` autorizado a consultar sem
 * `branchId` em DUAS chamadas, e as duas estao nomeadas em
 * `TENANT_WIDE_ALLOWLIST` (`scripts/check-public-store-isolation.mjs`) com a
 * chave de identidade que as prende: a lista de slugs ATIVOS do tenant e a
 * lista de filiais desses slugs com `publicOrderingEnabled`. Existem para
 * ATRAVESSAR filiais — e o que a folha de filiais faz —, e um `branchId`
 * colocado "para passar no gate" devolveria uma lista de uma filial so.
 *
 * O resto do arquivo segue a regra 1 (tenant E filial literais), inclusive a
 * mesa: o token impresso e procurado DENTRO da loja do slug, entao um QR da
 * filial da esquina nao abre mesa nenhuma aqui.
 *
 * CACHE POR TENANT, 25 s, o mesmo frescor do `GET /status`. A folha e aberta por
 * todo visitante que toca no seletor, e cada filial custa quatro consultas para
 * decidir aberto/fechado; sem o cache uma rede de dez filiais pagaria quarenta
 * consultas por toque. A promessa e guardada ANTES de resolver (debandada na
 * expiracao dividida por uma agregacao so), e a entrada morre em caso de erro
 * para a proxima requisicao tentar de novo em vez de servir 25 s de vazio.
 */
@Injectable()
export class PublicBranchesService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly siblingsCache = new Map<
    string,
    { expiresAt: number; value: Promise<PublicBranchesPayload> }
  >();

  async siblings(store: ResolvedStore): Promise<PublicBranchesPayload> {
    const now = Date.now();
    const cached = this.siblingsCache.get(store.tenantId);
    if (cached && cached.expiresAt > now) return cached.value;

    const value = this.computeSiblings(store, new Date(now)).catch((error) => {
      this.siblingsCache.delete(store.tenantId);
      throw error;
    });
    this.siblingsCache.set(store.tenantId, {
      expiresAt: now + PUBLIC_STORE_STATUS_FRESHNESS_MS,
      value,
    });

    if (this.siblingsCache.size > SIBLINGS_CACHE_MAX) {
      for (const [key, entry] of this.siblingsCache) {
        if (entry.expiresAt <= now) this.siblingsCache.delete(key);
      }
    }
    return value;
  }

  /** Quantas filiais da rede publicam. Alimenta `capabilities.branches`. */
  async publishedBranchCount(store: ResolvedStore): Promise<number> {
    return (await this.siblings(store)).branches.length;
  }

  private async computeSiblings(
    store: ResolvedStore,
    now: Date,
  ): Promise<PublicBranchesPayload> {
    // Leitura de tenant inteiro autorizada (TENANT_WIDE_ALLOWLIST): a lista de
    // slugs ATIVOS da rede. `status` e a chave de identidade declarada.
    const slugs = await this.prisma.branchStorefrontSlug.findMany({
      where: { tenantId: store.tenantId, status: StorefrontSlugStatus.ACTIVE },
      select: { branchId: true, slug: true },
    });
    if (slugs.length === 0) return { etag: etagOf([]), branches: [] };

    const branchIds = slugs.map((row) => row.branchId);
    // Leitura de tenant inteiro autorizada (TENANT_WIDE_ALLOWLIST): as filiais
    // dos slugs acima, e SO as que publicam. `id` + `publicOrderingEnabled`.
    const branches = await this.prisma.branch.findMany({
      where: {
        tenantId: store.tenantId,
        id: { in: branchIds },
        publicOrderingEnabled: true,
      },
      select: {
        id: true,
        name: true,
        publicStoreLabel: true,
        addressLabel: true,
        latitude: true,
        longitude: true,
      },
    });
    const settings = await this.prisma.branchSettings.findMany({
      where: { tenantId: store.tenantId, branchId: { in: branchIds } },
      select: {
        branchId: true,
        publicShowDistance: true,
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
      },
    });
    const settingsByBranch = new Map(
      settings.map((row) => [row.branchId, row] as const),
    );
    const slugByBranch = new Map(
      slugs.map((row) => [row.branchId, row.slug] as const),
    );

    const summaries = await Promise.all(
      branches.map(async (branch): Promise<PublicBranchSummary> => {
        const scope = { tenantId: store.tenantId, branchId: branch.id };
        // A MESMA decisao do `GET /status`, filial a filial: aberto/fechado,
        // pausa e proxima abertura saem do mesmo leitor e da mesma maquina de
        // estados — uma segunda regra aqui divergiria da tela da propria loja.
        const input = await readStoreOpenInput(this.prisma, scope, now);
        const state = decideStoreOpen(input);
        const branchSettings = settingsByBranch.get(branch.id);
        const showDistance = branchSettings?.publicShowDistance ?? false;
        const hasCoordinates =
          branch.latitude != null && branch.longitude != null;
        return {
          slug: slugByBranch.get(branch.id) ?? '',
          label: branch.publicStoreLabel ?? branch.name,
          name: branch.name,
          addressLabel: branch.addressLabel,
          ...(showDistance && hasCoordinates
            ? { latitude: branch.latitude!, longitude: branch.longitude! }
            : {}),
          open: state.open,
          reason: state.reason,
          nextOpenAt: state.nextOpenAt ? state.nextOpenAt.toISOString() : null,
          closesAt: state.open ? closesAtOf(input, now) : null,
          prepMinutes: {
            min: branchSettings?.publicStorePrepMinutesMin ?? 20,
            max: branchSettings?.publicStorePrepMinutesMax ?? 40,
          },
        };
      }),
    );

    // Ordem estavel entre duas requisicoes (o ETag depende disso): a filial do
    // slug consultado primeiro, depois as outras por rotulo.
    summaries.sort((a, b) => {
      if (a.slug === store.slug) return -1;
      if (b.slug === store.slug) return 1;
      return (
        a.label.localeCompare(b.label, 'pt-BR') || a.slug.localeCompare(b.slug)
      );
    });

    return { etag: etagOf(summaries), branches: summaries };
  }

  /**
   * O CATALOGO PUBLICO DE CUPONS (linha 111 do canvas, S-05).
   *
   * Nao e o oraculo que `coupons.module.ts` proibe: aqui so sai o que o dono
   * MARCOU como publico, com a projecao fechada de `projectPublicCoupon`. Um
   * cupom nao listado continua invisivel — digita-lo no `/quote` responde
   * "aplicado/nao aplicado" como sempre, sem distinguir "existe" de "nao vale".
   */
  async publicCoupons(
    store: ResolvedStore,
    now = new Date(),
  ): Promise<{ etag: string; coupons: PublicCoupon[] }> {
    const rows = await this.prisma.coupon.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        isPublic: true,
        active: true,
        storeCustomerAccountId: null,
      },
      select: {
        code: true,
        type: true,
        active: true,
        isPublic: true,
        isWelcome: true,
        firstOrderOnly: true,
        headline: true,
        description: true,
        percentOff: true,
        amountOffCents: true,
        minSubtotalCents: true,
        appliesToPickup: true,
        appliesToDelivery: true,
        startsAt: true,
        endsAt: true,
        maxRedemptions: true,
        redeemedCount: true,
        maxRedemptionsPerPhone: true,
        storeCustomerAccountId: true,
      },
      // Boas-vindas primeiro, depois o que vence antes: e a ordem em que o
      // cliente quer ler. `code` desempata para o ETag ser estavel.
      orderBy: [{ isWelcome: 'desc' }, { endsAt: 'asc' }, { code: 'asc' }],
      // Um punhado, nunca a tabela: uma loja com cinquenta cupons publicos
      // ativos e um cadastro errado, nao um caso a paginar numa rota anonima.
      take: 50,
    });

    const coupons = rows
      .filter((row) => isPubliclyListable(row, now))
      .map(projectPublicCoupon);
    return { etag: etagOf(coupons), coupons };
  }

  /**
   * A MESA DO QR — `{ tableLabel, sessionOpen }` e nada mais (D5/D28, S-06).
   *
   * 404 UNIFORME para token mal formado, inexistente, rotacionado, de outra
   * filial, com a mesa fechada para pedido ou com a capacidade desligada: um
   * QR fotografado num restaurante nao pode servir de oraculo para descobrir
   * quais mesas existem em qual loja. O id da mesa nunca sai — a tela so
   * precisa do rotulo, e o pedido (1c) prova a posse pelo MESMO token.
   *
   * `sessionOpen` e o que separa "mesa identificada" de "mesa em atendimento":
   * o pedido so entra com a mesa ABERTA pelo garcom, e a tela precisa dizer
   * isso antes de o cliente montar a sacola.
   */
  async resolveTable(
    store: ResolvedStore,
    rawToken: string,
    tableCapabilityEnabled: boolean,
    includeContext = false,
  ): Promise<{
    tableLabel: string;
    sessionOpen: boolean;
    tableContextRef?: string | null;
  }> {
    const notFound = () => new NotFoundException('Mesa não encontrada');
    if (!tableCapabilityEnabled) throw notFound();
    const token = String(rawToken ?? '').trim();
    if (!TABLE_TOKEN_SHAPE.test(token)) throw notFound();

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicOrderAcceptsTable: true },
    });
    if (!settings?.publicOrderAcceptsTable) throw notFound();

    const qr = await this.prisma.tableQrToken.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        tokenHash: hashTableToken(token),
        active: true,
      },
      select: { tableId: true },
    });
    if (!qr) throw notFound();

    const table = await this.prisma.restaurantTable.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: qr.tableId,
      },
      select: { code: true, name: true },
    });
    if (!table) throw notFound();

    const openSessions = await this.prisma.tableSession.count({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        tableId: qr.tableId,
        status: TableSessionStatus.OPEN,
      },
    });
    // Resposta opt-in: callers antigos continuam com as mesmas duas chaves.
    // E identidade nao autorizante, revalidada sob lock somente no placement.
    const session = includeContext
      ? await this.prisma.tableSession.findFirst({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            tableId: qr.tableId,
            status: TableSessionStatus.OPEN,
          },
          select: { id: true },
          orderBy: { openedAt: 'desc' },
        })
      : null;

    return {
      tableLabel: table.name?.trim() || `Mesa ${table.code}`,
      sessionOpen: openSessions > 0,
      ...(includeContext
        ? {
            sessionOpen: session !== null,
            tableContextRef: session
              ? tableContextRefOf(qr.tableId, session.id)
              : null,
          }
        : {}),
    };
  }
}

/**
 * O hash do token da mesa — SHA-256 hex, o mesmo formato que o CHECK da coluna
 * `TableQrToken.tokenHash` exige (`^[0-9a-f]{64}$`). Exportado para o emissor
 * (1c) gravar exatamente o que esta leitura procura.
 */
export function hashTableToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * A HORA EM QUE A FILIAL FECHA HOJE, se uma faixa a cobre agora.
 *
 * "HH:MM" no fuso da filial, e nao um instante UTC: e o que a folha mostra
 * ("aberta ate 23:00"), e converter para UTC obrigaria a tela a saber o fuso
 * de CADA filial da lista, quando a propria loja resolveu isso publicando
 * horario local. Faixa que atravessa a meia-noite ("18:00–02:00") fecha
 * "02:00", e depois da meia-noite a faixa de ONTEM ainda cobre o agora.
 */
export function closesAtOf(input: StoreOpenInput, now: Date): string | null {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: input.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  }).formatToParts(now);
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const hhmm = `${read('hour').padStart(2, '0')}:${read('minute')}`;
  const weekday = WEEKDAYS.indexOf(read('weekday'));
  if (weekday < 0) return null;

  const dateKey = localDateKey(now, input.timezone);
  const exception = input.exceptions.find((entry) => entry.date === dateKey);
  if (exception) {
    if (exception.closed) return null;
    if (exception.opensAt && exception.closesAt) {
      return covers(exception.opensAt, exception.closesAt, hhmm)
        ? exception.closesAt
        : null;
    }
  }

  for (const window of input.windows) {
    if (
      window.weekday === weekday &&
      covers(window.opensAt, window.closesAt, hhmm)
    ) {
      return window.closesAt;
    }
    // A faixa de ONTEM que atravessou a meia-noite ainda cobre a madrugada.
    if (
      window.weekday === (weekday + 6) % 7 &&
      window.closesAt < window.opensAt &&
      hhmm < window.closesAt
    ) {
      return window.closesAt;
    }
  }
  return null;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function covers(opensAt: string, closesAt: string, hhmm: string): boolean {
  if (closesAt > opensAt) return hhmm >= opensAt && hhmm < closesAt;
  // Atravessa a meia-noite: cobre de `opensAt` ate 24:00 (a parte de amanha e
  // conferida pelo ramo "faixa de ontem" do chamador).
  return hhmm >= opensAt;
}
