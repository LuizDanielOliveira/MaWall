import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Prisma, StationType, UnitOfMeasure } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { IdentityActionService } from '../auth/identity-action.service';
import { BillsService } from '../bills/bills.service';
import { CashRegistersService } from '../cash-registers/cash-registers.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { CategoriesService } from '../categories/categories.service';
import { CommercialProvisioningService } from '../commercial/commercial-provisioning.service';
import { EntitlementsService } from '../commercial/entitlements.service';
import { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { CouponsService } from '../coupons/coupons.service';
import { PrismaService } from '../database/prisma.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import { TenantContextService } from '../database/tenant-context.service';
import type { AddressSearchService } from '../delivery/address-search.service';
import { DeliveryService } from '../delivery/delivery.service';
import type { GeocodingProvider } from '../delivery/geocoding-provider';
import type { RoutingProvider } from '../delivery/routing-provider';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { IngredientsService } from '../inventory/ingredients.service';
import { RecipesService } from '../inventory/recipes.service';
import { StockService } from '../inventory/stock.service';
import { KitchenService } from '../kitchen/kitchen.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { OrdersService } from '../orders/orders.service';
import { ProductsService } from '../products/products.service';
import { DeliveryQuoteService } from '../public-store/delivery-quote.service';
import { PublicMenuService } from '../public-store/public-menu.service';
import { PublicOrderInboxService } from '../public-store/public-order-inbox.service';
import { PublicOrderService } from '../public-store/public-order.service';
import { PublicStoreResolverService } from '../public-store/public-store-resolver.service';
import { QuoteQuotaService } from '../public-store/quote-quota.service';
import { MemoryQuoteQuotaStore } from '../common/quota-window.store';
import { StorefrontAdminService } from '../public-store/storefront-admin.service';
import { StorefrontFunnelService } from '../public-store/storefront-funnel.service';
import { MetricsService } from '../observability/metrics.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { PagSeguroClient } from '../payments/pagseguro.client';
import { PaymentChargesService } from '../payments/payment-charges.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { ReportsService } from '../reports/reports.service';
import { SettingsService } from '../settings/settings.service';
import { ShiftsService } from '../shifts/shifts.service';
import { TableSessionsService } from '../table-sessions/table-sessions.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { TenantsService } from '../tenants/tenants.service';
import { UserAuthorizationService } from '../users/user-authorization.service';
import { UsersService } from '../users/users.service';

/**
 * HARNESS DA JORNADA PILOTO (G2, §9.6) — salão ponta a ponta.
 *
 * Três compromissos que definem este arquivo:
 *
 * 1. SEED PELOS SERVIÇOS REAIS. O mundo da jornada (tenant, filial, cardápio,
 *    estoque, atores) nasce pelos mesmos serviços que a operação usa —
 *    `TenantsService.provision`, `UsersService.create`, `ProductsService`,
 *    `IngredientsService`, `RecipesService`, `SettingsService` — nunca por
 *    INSERT cru. O único dado semeado direto no banco é o bootstrap de
 *    plataforma (catálogo de permissões + conta-modelo de cargos), que em
 *    produção nasce de migração/seed, não de serviço.
 *
 * 2. ATORES TIPADOS. Gerente, garçom, caixa e cozinha são usuários REAIS com
 *    cargos reais clonados da conta-modelo; cada passo da jornada é executado
 *    pelo ator que o executaria no restaurante.
 *
 * 3. EFEITO, NÃO STATUS. `JourneyEffects` é o afirmador central: cada passo
 *    prova o estado no BANCO e os eventos no JOURNAL (EventStoreEntry) com o
 *    espelho no OUTBOX — nunca apenas o retorno do serviço.
 *
 * Concorrência REAL: o mundo carrega dois pools de conexão independentes
 * (`services` e `contender`) mais um terceiro (`holderPrisma`) para prender
 * locks de linha e enfileirar disputas de verdade, no padrão provado por
 * `order-cancel-payment-race.integration.spec.ts`.
 *
 * PROVEDORES EXTERNOS são a única exceção ao "serviço real": roteador de rua
 * (OSRM/Mapbox), geocoder e busca de endereço são HTTP de terceiros e entram
 * como stubs determinísticos (`journeyRoutingProvider`/`journeyGeocoding
 * Provider`) — o mesmo tratamento que o realtime silencioso. Tudo que decide
 * dinheiro/estado continua sendo o código de produção.
 *
 * ---------------------------------------------------------------------------
 * FORA DO ALCANCE DESTE HARNESS — dimensões de UI da matriz §9.6
 * ---------------------------------------------------------------------------
 * O smoke de idioma (pt-BR/en-US) e de tema (light/dark) é comportamento de
 * NAVEGADOR: troca de catálogo i18n e de tokens de tema dentro de apps/web.
 * Um teste de serviços Node não tem como afirmar isso com honestidade —
 * assertar strings de catálogo aqui provaria "o arquivo de tradução existe",
 * não "a jornada funciona traduzida". A cobertura real dessas duas dimensões
 * mora nos gates web já existentes do repositório:
 *
 *   - `pnpm run check:web:browser` / `check:web:browser:dark`
 *     (scripts/check-web-browser-quality.mjs) — abre o app de verdade em
 *     navegador e afere qualidade visual; a variante `:dark` já cobre o tema
 *     escuro, ou seja, a dimensão light/dark tem gancho pronto lá;
 *   - a costura `ros-quality-audit` (apps/web/src/realtime/quality-audit-mode
 *     .ts), que é o modo determinístico que esses gates usam.
 *
 * FOLLOWUP FEITO (07/08/2026): `scripts/check-web-journey-smoke.mjs` percorre a
 * sequência mínima do salão na UI real — abrir mesa → lançar item → produção e
 * entrega → pedir conta → receber → fechar — duas vezes, uma por idioma
 * (pt-BR/en-US, vindo do `locale` da filial como em produção), afirmando o
 * EFEITO VISÍVEL de cada passo e que nenhuma chave crua nem rótulo do outro
 * idioma vaza para a tela; mais uma passagem pelos ESTADOS VAZIOS. A divisão de
 * trabalho entre os dois arquivos é explícita: lá o backend é um dublê no
 * documento e o que se prova é o FLUXO na tela; aqui o backend é real e o que
 * se prova é o EFEITO no banco e no journal. Nenhum dos dois sozinho é e2e, e
 * cada um diz isso no próprio cabeçalho.
 *
 * O que segue fora de alcance, por decisão: TEMA (light/dark) na jornada. O
 * gate de qualidade já audita a matriz inteira nos dois temas, e sequência de
 * passos não muda de cor.
 */

// ---------------------------------------------------------------------------
// Constantes do mundo — a fonte única dos números que a reconciliação afere.
// ---------------------------------------------------------------------------

export const JOURNEY_MENU = {
  burger: {
    name: 'Burger da Casa',
    priceCents: 2_500,
    recipe: { carneKgPorUnidade: 0.2, paoPorUnidade: 1 },
  },
  suco: {
    name: 'Suco de Laranja',
    priceCents: 1_200,
    recipe: { laranjaKgPorUnidade: 0.5 },
  },
  pratoDoChef: {
    name: 'Prato do Chef',
    priceCents: 9_000,
    recipe: { trufaPorUnidade: 1 },
  },
} as const;

export const JOURNEY_STOCK = {
  carne: {
    name: 'Carne',
    unit: UnitOfMeasure.KG,
    initial: 3,
    costCents: 2_000,
  },
  pao: {
    name: 'Pao de Burger',
    unit: UnitOfMeasure.UNIT,
    initial: 10,
    costCents: 100,
  },
  laranja: {
    name: 'Laranja',
    unit: UnitOfMeasure.KG,
    initial: 2,
    costCents: 500,
  },
  // Delta-1 de propósito: a última unidade só pode sair UMA vez.
  trufa: {
    name: 'Trufa',
    unit: UnitOfMeasure.UNIT,
    initial: 1,
    costCents: 3_000,
  },
} as const;

export const JOURNEY_CASH = {
  openingCents: 10_000,
  withdrawalCents: 1_500,
} as const;

/**
 * Geografia da jornada de ENTREGA. A filial "fica" no centro de São Paulo e o
 * cliente a ~2,6 km — dentro da primeira faixa das zonas padrão. Os números
 * são devolvidos pelos stubs de provedor externo, então a taxa, o ETA e a
 * distância congelada são todos deriváveis daqui.
 */
export const JOURNEY_GEO = {
  branch: {
    lat: -23.55052,
    lng: -46.633308,
    label: 'Rua da Matriz, 100 - Centro, Sao Paulo',
  },
  customer: { lat: -23.5685, lng: -46.6495 },
} as const;

export const JOURNEY_ROUTE = {
  /** Distância de rota que o stub responde — 2,6 km cai na faixa "até 3 km". */
  meters: 2_600,
  /** 600 s → ETA de 10 min prometido no despacho. */
  durationSec: 600,
  /** Taxa da primeira zona do DEFAULT_DELIVERY_CONFIG (até 3 km = R$ 5,00). */
  feeCents: 500,
} as const;

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export type JourneyActorKind = 'gerente' | 'garcom' | 'caixa' | 'cozinha';

export type JourneyActor = {
  readonly kind: JourneyActorKind;
  readonly userId: string;
  readonly email: string;
  readonly roleKey: string;
  /** Identidade que os serviços reais recebem em cada passo. */
  readonly payload: JwtPayload;
};

export type JourneyActors = Readonly<Record<JourneyActorKind, JourneyActor>>;

export type JourneyServices = {
  prisma: PrismaService;
  audit: AuditLogService;
  domainEvents: DomainEventsService;
  settings: SettingsService;
  stock: StockService;
  wallet: CashWalletService;
  idempotency: IdempotencyService;
  alerts: OperationalAlertsService;
  bills: BillsService;
  orders: OrdersService;
  kitchen: KitchenService;
  tableSessions: TableSessionsService;
  cashRegisters: CashRegistersService;
  shifts: ShiftsService;
  reports: ReportsService;
  categories: CategoriesService;
  ingredients: IngredientsService;
  recipes: RecipesService;
  products: ProductsService;
  users: UsersService;
  tenants: TenantsService;
  // --- canal público + entrega (variação DELIVERY da jornada) ---
  directOrders: DirectOrderService;
  publicMenu: PublicMenuService;
  publicOrders: PublicOrderService;
  publicOrderInbox: PublicOrderInboxService;
  storeResolver: PublicStoreResolverService;
  storefrontAdmin: StorefrontAdminService;
  deliveryQuotes: DeliveryQuoteService;
  delivery: DeliveryService;
};

export type JourneyMenu = {
  stationIds: { kitchen: string; bar: string };
  categoryId: string;
  products: { burgerId: string; sucoId: string; pratoDoChefId: string };
  ingredients: {
    carneId: string;
    paoId: string;
    laranjaId: string;
    trufaId: string;
  };
};

export type SeatedTable = {
  tableId: string;
  tableCode: string;
  sessionId: string;
  billId: string;
  orderId: string;
};

export type JourneyWorld = {
  tenantId: string;
  branchId: string;
  templateTenantId: string;
  actors: JourneyActors;
  /** Pool primário — a jornada anda por aqui. */
  services: JourneyServices;
  /** Segundo pool de conexões: o outro lado das disputas reais. */
  contender: JourneyServices;
  /** Terceiro pool, reservado a segurar locks de linha nas corridas. */
  holderPrisma: PrismaService;
  menu: JourneyMenu;
  tables: Array<{ id: string; code: string }>;
  effects: JourneyEffects;
  /** Executa um caso completo com o tenant da jornada explicitamente fixado. */
  runInTenant: <T>(callback: () => T) => T;
  dispose: () => Promise<void>;
};

// ---------------------------------------------------------------------------
// Afirmador central de EFEITO: banco + journal + outbox.
// ---------------------------------------------------------------------------

export type JournalFilter = {
  aggregateType: string;
  aggregateId?: string;
  eventType?: string;
  correlationId?: string;
};

export class JourneyEffects {
  constructor(
    private readonly prisma: PrismaService,
    readonly tenantId: string,
  ) {}

  journalEntries(filter: JournalFilter) {
    return this.prisma.eventStoreEntry.findMany({
      where: { tenantId: this.tenantId, ...filter },
      orderBy: { globalSequence: 'asc' },
    });
  }

  /**
   * Prova que o efeito virou VERDADE PUBLICADA: `expectedCount` entradas no
   * journal e, para cada uma, exatamente um espelho no outbox apontando de
   * volta para a entrada (`metadata.eventStoreEntryId`). HTTP 200 não passa
   * por aqui; só passa o que foi escrito.
   */
  async expectJournaled(filter: JournalFilter, expectedCount = 1) {
    const entries = await this.journalEntries(filter);
    expect(entries).toHaveLength(expectedCount);
    for (const entry of entries) {
      const mirrors = await this.prisma.outboxEvent.count({
        where: {
          tenantId: this.tenantId,
          aggregateType: entry.aggregateType,
          aggregateId: entry.aggregateId,
          eventType: entry.eventType,
          metadata: { path: ['eventStoreEntryId'], equals: entry.id },
        },
      });
      expect(mirrors).toBe(1);
    }
    return entries;
  }

  /** O passo NÃO pode ter deixado rastro: zero entradas para o filtro. */
  async expectNotJournaled(filter: JournalFilter) {
    await expect(this.journalEntries(filter)).resolves.toHaveLength(0);
  }

  /**
   * Journal sem buraco para UM agregado: versões exatamente 1..N e ordem
   * global estritamente crescente acompanhando a versão.
   */
  async expectContiguousJournal(aggregateType: string, aggregateId: string) {
    const entries = await this.prisma.eventStoreEntry.findMany({
      where: { tenantId: this.tenantId, aggregateType, aggregateId },
      orderBy: { aggregateVersion: 'asc' },
    });
    expect(entries.length).toBeGreaterThan(0);
    entries.forEach((entry, index) => {
      expect(entry.aggregateVersion).toBe(index + 1);
    });
    for (let index = 1; index < entries.length; index += 1) {
      expect(
        entries[index].globalSequence > entries[index - 1].globalSequence,
      ).toBe(true);
    }
    return entries;
  }

  /**
   * Integridade do journal INTEIRO do tenant: todo agregado contíguo (1..N sem
   * buraco) e o outbox espelhando o event store um-para-um (mesmos ids).
   */
  async expectJournalIntegrity() {
    const entries = await this.prisma.eventStoreEntry.findMany({
      where: { tenantId: this.tenantId },
      orderBy: { globalSequence: 'asc' },
    });
    expect(entries.length).toBeGreaterThan(0);

    const byAggregate = new Map<string, number[]>();
    for (const entry of entries) {
      const key = `${entry.aggregateType}:${entry.aggregateId}`;
      const versions = byAggregate.get(key) ?? [];
      versions.push(entry.aggregateVersion);
      byAggregate.set(key, versions);
    }
    for (const [aggregate, versions] of byAggregate) {
      const sorted = [...versions].sort((left, right) => left - right);
      sorted.forEach((version, index) => {
        if (version !== index + 1) {
          throw new Error(
            `Journal com buraco em ${aggregate}: versões ${sorted.join(',')}`,
          );
        }
      });
    }

    // Espelho outbox <-> event store por id, um-para-um.
    const outbox = await this.prisma.outboxEvent.findMany({
      where: { tenantId: this.tenantId },
      select: { metadata: true },
    });
    expect(outbox).toHaveLength(entries.length);
    const mirroredIds = new Set(
      outbox.map((event) => {
        const metadata = event.metadata as { eventStoreEntryId?: string };
        return metadata?.eventStoreEntryId ?? 'missing';
      }),
    );
    const entryIds = new Set(entries.map((entry) => entry.id));
    expect(mirroredIds.size).toBe(entries.length);
    for (const id of entryIds) {
      expect(mirroredIds.has(id)).toBe(true);
    }
    return { entries, aggregates: byAggregate.size };
  }

  /** Razão de estoque: saldo do ingrediente == soma de TODOS os movimentos. */
  async expectStockLedgerMatchesBalance(ingredientId: string) {
    const [ingredient, ledger] = await Promise.all([
      this.prisma.ingredient.findFirstOrThrow({
        where: { id: ingredientId, tenantId: this.tenantId },
      }),
      this.prisma.stockMovement.aggregate({
        where: { ingredientId, tenantId: this.tenantId },
        _sum: { quantity: true },
      }),
    ]);
    expect(Number(ingredient.currentStock)).toBeCloseTo(
      Number(ledger._sum.quantity ?? 0),
      6,
    );
    return ingredient;
  }

  /**
   * Consumo da ficha técnica: para cada ingrediente, a soma das baixas de
   * venda (SALE_CONSUMPTION) tem de ser exatamente Σ(receita × quantidade)
   * dos itens de pedido que JÁ tiveram estoque consumido.
   */
  async expectSaleConsumptionMatchesRecipes() {
    const consumedItems = await this.prisma.orderItem.findMany({
      where: { tenantId: this.tenantId, stockConsumedAt: { not: null } },
      include: {
        product: {
          include: { recipe: { include: { items: true } } },
        },
      },
    });
    const expectedByIngredient = new Map<string, number>();
    for (const item of consumedItems) {
      for (const recipeItem of item.product.recipe?.items ?? []) {
        const consumed = Number(recipeItem.quantity) * item.quantity;
        expectedByIngredient.set(
          recipeItem.ingredientId,
          (expectedByIngredient.get(recipeItem.ingredientId) ?? 0) + consumed,
        );
      }
    }

    const saleMovements = await this.prisma.stockMovement.groupBy({
      by: ['ingredientId'],
      where: { tenantId: this.tenantId, type: 'SALE_CONSUMPTION' },
      _sum: { quantity: true },
    });
    const actualByIngredient = new Map(
      saleMovements.map((movement) => [
        movement.ingredientId,
        -Number(movement._sum.quantity ?? 0),
      ]),
    );

    expect(actualByIngredient.size).toBe(expectedByIngredient.size);
    for (const [ingredientId, expected] of expectedByIngredient) {
      expect(actualByIngredient.get(ingredientId) ?? 0).toBeCloseTo(
        expected,
        6,
      );
    }
    return expectedByIngredient;
  }

  /** Soma dos pagamentos efetivos (líquidos de estorno, sem PENDING). */
  async paymentsTotalCents(where: Prisma.ExternalPaymentRecordWhereInput = {}) {
    const payments = await this.prisma.externalPaymentRecord.findMany({
      where: {
        tenantId: this.tenantId,
        method: { not: 'PENDING' },
        ...where,
      },
      include: { reversals: { select: { amountCents: true } } },
    });
    return payments.reduce(
      (total, payment) =>
        total +
        Math.max(
          0,
          payment.amountCents -
            payment.reversals.reduce(
              (reversed, reversal) => reversed + reversal.amountCents,
              0,
            ),
        ),
      0,
    );
  }
}

// ---------------------------------------------------------------------------
// Construção do mundo
// ---------------------------------------------------------------------------

const PLATFORM_ACTOR = 'plataforma-jornada@mawall.invalid';

/**
 * Catálogo mínimo de permissões (bootstrap de plataforma).
 *
 * As chaves de DINHEIRO e de CANAL são as MESMAS que os controllers reais
 * decoram com `@RequirePermissions` (`bill.payment.register`, `bill.close`,
 * `cash_register.manage`, `delivery.deliver`, `order.create`...). Isso não é
 * cosmético: a dimensão "permissão insuficiente" da matriz roda o
 * `PermissionGuard` de produção contra os handlers reais, e a recusa só é uma
 * prova de RBAC se o ator certo PASSA e o errado NÃO passa — o que exige que o
 * catálogo do mundo fale a mesma língua dos controllers.
 */
const PERMISSION_KEYS = [
  'system.access',
  'settings.manage',
  'user.manage',
  'role.view',
  'branch.manage',
  'table.view',
  'table.manage',
  'order.view',
  'order.manage',
  'order.create',
  'kitchen.view',
  'kitchen.manage',
  'bill.view',
  'bill.manage',
  'bill.request_payment',
  'bill.payment.register',
  'bill.close',
  'cash.view',
  'cash.manage',
  'cash_register.view',
  'cash_register.manage',
  // Segregação de função na gaveta: sangria e ajuste têm chave própria desde
  // 20260807230000. O catálogo do mundo precisa falar a língua do controller,
  // senão o passo "movimentar o caixa (sangria)" da matriz de permissão
  // provaria a chave errada.
  'cash_register.withdraw',
  'cash_register.adjust',
  'stock.view',
  'stock.manage',
  'report.view',
  'shift.manage',
  'delivery.view',
  'delivery.create',
  'delivery.assign',
  'delivery.dispatch',
  'delivery.deliver',
  'delivery.return',
] as const;

/**
 * O MOLDE DA CONTA-MODELO — QUE NAO DECIDE MAIS A AUTORIDADE DO MUNDO.
 *
 * Ate `tenants/factory-roles.ts` existir, `TenantsService.provision` clonava os
 * cargos do tenant MAIS ANTIGO que tivesse qualquer cargo, e era este molde que
 * o mundo da jornada herdava. Hoje a fabrica e `SEED_ROLES`
 * (`auth/rbac-catalog.ts`): o gerente, o garcom, o caixa e a cozinha do mundo
 * nascem com o poder que o PRODUTO da a cada cargo, e as listas abaixo nao
 * mudam nada disso.
 *
 * Elas continuam aqui de proposito: a conta-modelo backdatada e o que prova que
 * o provisionamento NAO le mais o vizinho — ela existe, e mais antiga, tem
 * cargos com outro conjunto de chaves, e mesmo assim a conta nova sai igual a
 * `SEED_ROLES`. Quem for afirmar autoridade de ator (ver a matriz de permissao
 * em `journey-matrix.integration.spec.ts`) le `SEED_ROLES`, nunca isto.
 */
const TEMPLATE_ROLES: Array<{
  key: string;
  name: string;
  permissions: readonly string[];
}> = [
  { key: 'owner', name: 'Dono', permissions: PERMISSION_KEYS },
  {
    key: 'manager',
    name: 'Gerente',
    permissions: PERMISSION_KEYS.filter((key) => key !== 'user.manage'),
  },
  {
    // Sem chave de dinheiro DE PROPOSITO, e diferente do garcom de fabrica (que
    // tem `bill.payment.register`): a diferenca e o que denuncia um clone do
    // vizinho se ele voltar. Nao confunda com a autoridade do ator `garcom` do
    // mundo — essa vem de `SEED_ROLES`.
    key: 'waiter',
    name: 'Garçom',
    permissions: [
      'system.access',
      'table.view',
      'table.manage',
      'order.view',
      'order.manage',
      'bill.view',
      'kitchen.view',
    ],
  },
  {
    key: 'cashier',
    name: 'Caixa',
    permissions: [
      'system.access',
      'bill.view',
      'bill.manage',
      'bill.request_payment',
      'bill.payment.register',
      'bill.close',
      'cash.view',
      'cash.manage',
      'cash_register.view',
      'cash_register.manage',
      // Confere, fecha e sangra; NAO ajusta o saldo esperado — a mesma postura
      // de `rbac-catalog.ts`, ainda que o conjunto inteiro nao seja igual ao do
      // Caixa de fabrica (este molde e uma conta-modelo, nao a fabrica).
      'cash_register.withdraw',
      'order.create',
      'delivery.view',
      'delivery.deliver',
      'report.view',
    ],
  },
  {
    key: 'kitchen',
    name: 'Cozinha',
    permissions: ['system.access', 'kitchen.view', 'kitchen.manage'],
  },
];

export function journeyConfigService(databaseUrl: string): ConfigService {
  const values: Record<string, unknown> = {
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_SIZE: 2,
    NODE_ENV: 'test',
    FRONTEND_URL: 'http://localhost:5173',
    SUPER_ADMIN_EMAILS: '',
    PUBLIC_STORE_ENABLED: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_PICKUP: 'true',
    DELIVERY_ENABLED: 'true',
    PUBLIC_DELIVERY: 'true',
    PUBLIC_ADDRESS_MAP: 'true',
    PUBLIC_PIX_ONLINE: 'false',
    PUBLIC_CARD_ONLINE: 'false',
    TERMINAL_PAYMENTS: 'false',
    TERMINAL_ORDERS: 'false',
    PUBLIC_VOUCHER_ON_DELIVERY: 'false',
    COURIER_LINK: 'false',
    // Assina o token de cotação de entrega (HMAC) e sala o hash de IP do
    // storefront. Valor cenográfico de teste, nunca uma credencial real.
    PUBLIC_STORE_TOKEN_SECRET: 'journey-test-public-store-secret',
  };
  return {
    get: (key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    getOrThrow: (key: string) => {
      if (key in values) return values[key];
      throw new Error(`Missing journey test configuration ${key}`);
    },
  } as unknown as ConfigService;
}

function silentRealtime(): RealtimeService {
  const noop = () => undefined;
  return {
    emitToTenant: noop,
    emitToBranch: noop,
    emitToTable: noop,
    emitToSession: noop,
    emitToKitchen: noop,
    emitToBar: noop,
    emitToUser: noop,
    emitToPlatform: noop,
  } as unknown as RealtimeService;
}

// ---------------------------------------------------------------------------
// Stubs de PROVEDOR EXTERNO (HTTP de terceiros): determinísticos por design.
// O que decide dinheiro/estado (zonas, taxa, claim, fechamento) continua sendo
// o código real — o stub só substitui a viagem à rua.
// ---------------------------------------------------------------------------

type StubLatLng = { lat: number; lng: number };

function journeyRoute(origin: StubLatLng, dest: StubLatLng) {
  return {
    geometry: [
      [origin.lng, origin.lat],
      [dest.lng, dest.lat],
    ] as [number, number][],
    durationSec: JOURNEY_ROUTE.durationSec,
    distanceMeters: JOURNEY_ROUTE.meters,
    source: 'osrm' as const,
    liveTraffic: false,
  };
}

/** Roteador de rua determinístico: sempre a mesma rota, fonte 'osrm'. */
export function journeyRoutingProvider(): RoutingProvider {
  return {
    hasLiveTraffic: false,
    publicMapboxToken: null,
    isochrone: () => Promise.resolve(null),
    route: (origin: StubLatLng, dest: StubLatLng) =>
      Promise.resolve(journeyRoute(origin, dest)),
    routes: (origin: StubLatLng, dest: StubLatLng) =>
      Promise.resolve([
        {
          ...journeyRoute(origin, dest),
          index: 0,
          label: 'Mais rápida',
          congestion: 'LOW' as const,
          trafficDelaySec: null,
        },
      ]),
  } as unknown as RoutingProvider;
}

/** Geocoder determinístico: todo endereço "fica" na origem da filial. */
export function journeyGeocodingProvider(): GeocodingProvider {
  return {
    geocode: () =>
      Promise.resolve({
        lat: JOURNEY_GEO.branch.lat,
        lng: JOURNEY_GEO.branch.lng,
        label: JOURNEY_GEO.branch.label,
      }),
  } as unknown as GeocodingProvider;
}

function journeyAddressSearch(): AddressSearchService {
  return {
    search: () => Promise.resolve([]),
  } as unknown as AddressSearchService;
}

export function buildJourneyServices(
  prisma: PrismaService,
  config: ConfigService,
  tenantContext: TenantContextService,
): JourneyServices {
  const realtime = silentRealtime();
  const audit = new AuditLogService(prisma);
  const domainEvents = new DomainEventsService(prisma, config);
  const settings = new SettingsService(prisma, audit, realtime);
  const stock = new StockService(prisma, audit, realtime, settings);
  const wallet = new CashWalletService(prisma, audit, realtime);
  const idempotency = new IdempotencyService(prisma);
  const alerts = new OperationalAlertsService(
    prisma,
    audit,
    realtime,
    settings,
  );
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    wallet,
    domainEvents,
    idempotency,
  );
  const orders = new OrdersService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    domainEvents,
  );
  const kitchen = new KitchenService(
    prisma,
    audit,
    realtime,
    stock,
    domainEvents,
  );
  const tableSessions = new TableSessionsService(
    prisma,
    audit,
    realtime,
    domainEvents,
    bills,
  );
  const cashRegisters = new CashRegistersService(
    prisma,
    audit,
    realtime,
    settings,
    alerts,
    domainEvents,
  );
  const shifts = new ShiftsService(prisma, audit, realtime);
  const reports = new ReportsService(prisma);
  const categories = new CategoriesService(prisma, realtime);
  const ingredients = new IngredientsService(prisma, audit, realtime, stock);
  const recipes = new RecipesService(prisma, audit, realtime);
  const products = new ProductsService(prisma, realtime, audit);
  const identity = new IdentityActionService(prisma, config, audit);
  const entitlements = new EntitlementsService(prisma);
  const capacity = new ResourceCapacityService(entitlements);
  const authorization = new UserAuthorizationService(prisma, config);
  const users = new UsersService(
    prisma,
    audit,
    realtime,
    authorization,
    capacity,
  );
  const tenants = new TenantsService(
    prisma,
    audit,
    new CommercialProvisioningService(),
    capacity,
    identity,
    tenantContext,
  );

  // Canal público + entrega. `DirectOrderService` é o materializador comum do
  // balcão/retirada/delivery; o aceite do ticket e a Central de Rotas montam
  // em cima dele com os MESMOS serviços de estoque/conta/eventos do salão.
  const directOrders = new DirectOrderService(
    prisma,
    stock,
    settings,
    domainEvents,
    realtime,
    audit,
  );
  const publicMenu = new PublicMenuService(prisma);
  const routing = journeyRoutingProvider();
  // Cupom (D1): o servico REAL, contra o mesmo Postgres da jornada. Ele so e
  // consultado quando a cotacao traz `subtotalCents` e quando o pedido chega
  // com um cupom dentro do token, entao a jornada sem promocao passa por aqui
  // sem uma consulta a mais — e a jornada COM promocao passa a ser possivel.
  const coupons = new CouponsService(prisma);
  const deliveryQuotes = new DeliveryQuoteService(
    prisma,
    routing,
    config,
    coupons,
  );
  // Metrica e sinais do link publico: os objetos de PRODUCAO, e nao dubles. A
  // jornada existe para provar a fiacao, e um `jest.fn()` aqui provaria que a
  // fiacao do TESTE funciona.
  const publicStoreMetrics = new MetricsService();
  const publicStoreSignals = new PublicStorefrontSignalsService(
    publicStoreMetrics,
  );
  // Cobranca Pix do pre-pagamento. O cliente PagSeguro nasce sem transporte
  // configurado, entao nenhuma chamada de rede sai daqui — o que a jornada
  // precisa provar e que o caminho EXISTE e esta ligado, nao que o provedor
  // responde.
  const paymentCharges = new PaymentChargesService(
    prisma,
    new PagSeguroClient(config),
    bills,
  );
  const publicOrderInbox = new PublicOrderInboxService(
    prisma,
    directOrders,
    realtime,
    audit,
    paymentCharges,
    publicStoreSignals,
    // O MESMO roteirizador determinístico da jornada: o aceite congela a
    // promessa (§A3/F5) medindo a rota, e um segundo provedor aqui faria a
    // taxa e o prazo do mesmo pedido saírem de medições diferentes.
    routing,
    undefined,
    config,
    undefined,
    undefined,
    // O MESMO servico de cupom da cotacao e do envio: o aceite debita o cupom
    // dentro da transacao dele, e sem o servico o aceite de pedido com cupom
    // falha fechado.
    coupons,
  );
  // Aceite automatico do link usa o MESMO caminho do aceite humano, entao a
  // jornada monta o servico com o inbox REAL.
  const publicOrders = new PublicOrderService(
    prisma,
    publicMenu,
    realtime,
    config,
    deliveryQuotes,
    publicOrderInbox,
    publicStoreSignals,
    paymentCharges,
    coupons,
  );
  const storeResolver = new PublicStoreResolverService(prisma);
  // Teto agregado das cotacoes pagas. Contagem em memoria: a jornada nao sobe
  // Redis, e o que ela precisa provar aqui e a fiacao, nao o teto.
  const quoteQuota = new QuoteQuotaService(
    new MemoryQuoteQuotaStore(),
    new MetricsService(),
  );
  const storefrontAdmin = new StorefrontAdminService(
    prisma,
    audit,
    storeResolver,
    quoteQuota,
    // O funil da loja, contra o MESMO Postgres da jornada: ele conta visita e
    // le pedido das linhas que a propria jornada grava, entao vem real.
    new StorefrontFunnelService(prisma),
  );
  const delivery = new DeliveryService(
    prisma,
    routing,
    journeyGeocodingProvider(),
    journeyAddressSearch(),
    directOrders,
    audit,
    realtime,
    bills,
    idempotency,
    // Estorno e config no padrao da jornada. O ESTOQUE entra como em producao:
    // a baixa na porta do pedido da loja com corrida dispara ON_ITEM_DELIVERED,
    // porque o passe nao conclui mais esse pedido (11/09/2026). E o JOURNAL
    // tambem, porque a mesma baixa conclui o pedido e a jornada afirma o
    // `order.status.changed` que a projecao le.
    undefined,
    undefined,
    stock,
    domainEvents,
  );

  return {
    prisma,
    audit,
    domainEvents,
    settings,
    stock,
    wallet,
    idempotency,
    alerts,
    bills,
    orders,
    kitchen,
    tableSessions,
    cashRegisters,
    shifts,
    reports,
    categories,
    ingredients,
    recipes,
    products,
    users,
    tenants,
    directOrders,
    publicMenu,
    publicOrders,
    publicOrderInbox,
    storeResolver,
    storefrontAdmin,
    deliveryQuotes,
    delivery,
  };
}

/**
 * Bootstrap de plataforma: catálogo de permissões + conta-modelo de cargos.
 * Em produção isso nasce de migração/seed (prisma/seed.ts); aqui é o único
 * dado que não passa por serviço, exatamente como no spec de provisionamento.
 */
async function seedPlatformBootstrap(
  prisma: PrismaService,
  fixture: TenantIntegrationHarness,
) {
  const templateTenantId = randomUUID();
  await fixture.createTenant(prisma, {
    data: {
      id: templateTenantId,
      name: 'Conta modelo da jornada',
      slug: `journey-template-${randomUUID()}`,
      // Backdate: `provision` clona da conta MAIS ANTIGA com cargos.
      createdAt: new Date('2001-01-01T00:00:00.000Z'),
    },
  });

  await fixture.runInTenant(templateTenantId, async () => {
    const permissionIdByKey = new Map<string, string>();
    for (const key of PERMISSION_KEYS) {
      const permission = await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, name: key, module: key.split('.')[0] ?? 'core' },
      });
      permissionIdByKey.set(key, permission.id);
    }

    for (const role of TEMPLATE_ROLES) {
      const created = await prisma.role.create({
        data: {
          tenantId: templateTenantId,
          key: role.key,
          name: role.name,
          isSystem: true,
        },
      });
      await prisma.rolePermission.createMany({
        data: role.permissions.map((key) => ({
          roleId: created.id,
          permissionId: permissionIdByKey.get(key)!,
        })),
      });
    }
  });

  return templateTenantId;
}

async function createActor(
  services: JourneyServices,
  owner: JwtPayload,
  kind: JourneyActorKind,
  roleId: string,
  roleKey: string,
  runId: string,
): Promise<JourneyActor> {
  const email = `${kind}-${runId}@mawall.invalid`;
  const created = await services.users.create(owner, {
    name: `Jornada ${kind}`,
    email,
    // Forte e sem fragmento do nome/e-mail (regra de cargo privilegiado).
    password: `Xk9#mQ4!vB7@tR2s-${kind.length}`,
    roleIds: [roleId],
  });
  return {
    kind,
    userId: created.id,
    email,
    roleKey,
    payload: {
      sub: created.id,
      tenantId: owner.tenantId,
      branchId: owner.branchId,
      email,
      authVersion: 1,
    },
  };
}

export type JourneyWorldOptions = {
  /**
   * Momento da baixa de estoque da filial. O padrão do schema
   * (ON_ITEM_DELIVERED) serve à jornada do salão; a variação DELIVERY usa
   * ON_BILL_CLOSED para que a baixa aconteça na MESMA transação do
   * recebimento na porta — e a reconciliação prove exatamente isso.
   */
  stockConsumptionTiming?:
    'ON_ORDER_SENT' | 'ON_ITEM_READY' | 'ON_ITEM_DELIVERED' | 'ON_BILL_CLOSED';
};

export async function createJourneyWorld(
  options: JourneyWorldOptions = {},
): Promise<JourneyWorld> {
  const databaseUrl = process.env.DATABASE_URL;
  const disposableDb = process.env.TEST_DATABASE_NAME;
  if (
    !databaseUrl ||
    !disposableDb ||
    !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
  ) {
    throw new Error(
      'Disposable test database context is required (run via test:integration).',
    );
  }

  const config = journeyConfigService(databaseUrl);
  const fixture = new TenantIntegrationHarness();
  const prisma = fixture.createPrisma(config);
  const contenderPrisma = fixture.createPrisma(config);
  const holderPrisma = fixture.createPrisma(config);
  await Promise.all([
    prisma.onModuleInit(),
    contenderPrisma.onModuleInit(),
    holderPrisma.onModuleInit(),
  ]);

  const services = buildJourneyServices(prisma, config, fixture.tenantContext);
  const contender = buildJourneyServices(
    contenderPrisma,
    config,
    fixture.tenantContext,
  );
  const runId = randomUUID().slice(0, 8);

  const templateTenantId = await seedPlatformBootstrap(prisma, fixture);

  // Tenant + filial + estações + mesas + dono: o serviço REAL de provisão.
  const ownerEmail = `owner-jornada-${runId}@mawall.invalid`;
  const provisioned = await services.tenants.provision(
    {
      name: `Jornada Salao ${runId}`,
      ownerName: 'Dona Fundadora',
      ownerEmail,
      branchName: 'Matriz',
    },
    PLATFORM_ACTOR,
  );
  const tenantId = provisioned.id;
  return fixture.runInTenant(tenantId, async () => {
    const branch = await prisma.branch.findFirstOrThrow({
      where: { tenantId },
    });
    const ownerUser = await prisma.user.findFirstOrThrow({
      where: { tenantId, email: ownerEmail },
    });
    const ownerPayload: JwtPayload = {
      sub: ownerUser.id,
      tenantId,
      branchId: branch.id,
      email: ownerEmail,
      authVersion: 1,
    };

    // Atores tipados com cargos reais (clonados da conta-modelo na provisão).
    const roles = await prisma.role.findMany({ where: { tenantId } });
    const roleByKey = new Map(roles.map((role) => [role.key, role]));
    const requireRole = (key: string) => {
      const role = roleByKey.get(key);
      if (!role) throw new Error(`Cargo ${key} não foi clonado na provisão.`);
      return role;
    };
    const actors: JourneyActors = {
      gerente: await createActor(
        services,
        ownerPayload,
        'gerente',
        requireRole('manager').id,
        'manager',
        runId,
      ),
      garcom: await createActor(
        services,
        ownerPayload,
        'garcom',
        requireRole('waiter').id,
        'waiter',
        runId,
      ),
      caixa: await createActor(
        services,
        ownerPayload,
        'caixa',
        requireRole('cashier').id,
        'cashier',
        runId,
      ),
      cozinha: await createActor(
        services,
        ownerPayload,
        'cozinha',
        requireRole('kitchen').id,
        'kitchen',
        runId,
      ),
    };

    // Regras da filial que tornam a jornada determinística e o piso real:
    // sem taxa de serviço (números redondos), venda sem lastro bloqueada
    // (delta-1 tem piso), pagamento exige caixa aberto, parcial permitido.
    await services.settings.updateBranchSettings(actors.gerente.payload, {
      serviceFeePercent: 0,
      allowNegativeStock: false,
      blockSaleWithoutStock: true,
      requireOpenCashRegisterForPayments: true,
      allowPartialPayments: true,
      ...(options.stockConsumptionTiming
        ? { stockConsumptionTiming: options.stockConsumptionTiming }
        : {}),
    });

    // Cardápio + ficha técnica + estoque inicial, tudo por serviço real. O
    // estoque inicial entra por `IngredientsService.create`, que grava o
    // movimento MANUAL_IN de abertura — o razão nasce completo.
    const stations = await prisma.kitchenStation.findMany({
      where: { tenantId, branchId: branch.id },
    });
    const kitchenStation = stations.find(
      (station) => station.type !== StationType.BAR,
    );
    const barStation = stations.find(
      (station) => station.type === StationType.BAR,
    );
    if (!kitchenStation || !barStation) {
      throw new Error('Provisão não semeou as estações Cozinha/Bar.');
    }

    const category = await services.categories.create(actors.gerente.payload, {
      name: 'Cardapio Principal',
    });

    const gerente = actors.gerente.payload;
    const carne = await services.ingredients.create(gerente, {
      name: JOURNEY_STOCK.carne.name,
      unit: JOURNEY_STOCK.carne.unit,
      currentStock: JOURNEY_STOCK.carne.initial,
      averageCostCents: JOURNEY_STOCK.carne.costCents,
    });
    const pao = await services.ingredients.create(gerente, {
      name: JOURNEY_STOCK.pao.name,
      unit: JOURNEY_STOCK.pao.unit,
      currentStock: JOURNEY_STOCK.pao.initial,
      averageCostCents: JOURNEY_STOCK.pao.costCents,
    });
    const laranja = await services.ingredients.create(gerente, {
      name: JOURNEY_STOCK.laranja.name,
      unit: JOURNEY_STOCK.laranja.unit,
      currentStock: JOURNEY_STOCK.laranja.initial,
      averageCostCents: JOURNEY_STOCK.laranja.costCents,
    });
    const trufa = await services.ingredients.create(gerente, {
      name: JOURNEY_STOCK.trufa.name,
      unit: JOURNEY_STOCK.trufa.unit,
      currentStock: JOURNEY_STOCK.trufa.initial,
      averageCostCents: JOURNEY_STOCK.trufa.costCents,
    });

    const burger = await services.products.create(gerente, {
      name: JOURNEY_MENU.burger.name,
      priceCents: JOURNEY_MENU.burger.priceCents,
      categoryId: category.id,
      kitchenStationId: kitchenStation.id,
    });
    await services.recipes.update(gerente, burger.id, {
      items: [
        {
          ingredientId: carne.id,
          quantity: JOURNEY_MENU.burger.recipe.carneKgPorUnidade,
        },
        {
          ingredientId: pao.id,
          quantity: JOURNEY_MENU.burger.recipe.paoPorUnidade,
        },
      ],
    });

    const suco = await services.products.create(gerente, {
      name: JOURNEY_MENU.suco.name,
      priceCents: JOURNEY_MENU.suco.priceCents,
      categoryId: category.id,
      kitchenStationId: barStation.id,
    });
    await services.recipes.update(gerente, suco.id, {
      items: [
        {
          ingredientId: laranja.id,
          quantity: JOURNEY_MENU.suco.recipe.laranjaKgPorUnidade,
        },
      ],
    });

    const pratoDoChef = await services.products.create(gerente, {
      name: JOURNEY_MENU.pratoDoChef.name,
      priceCents: JOURNEY_MENU.pratoDoChef.priceCents,
      categoryId: category.id,
      kitchenStationId: kitchenStation.id,
    });
    await services.recipes.update(gerente, pratoDoChef.id, {
      items: [
        {
          ingredientId: trufa.id,
          quantity: JOURNEY_MENU.pratoDoChef.recipe.trufaPorUnidade,
        },
      ],
    });

    const tables = await prisma.restaurantTable.findMany({
      where: { tenantId, branchId: branch.id },
      orderBy: { code: 'asc' },
      select: { id: true, code: true },
    });
    if (tables.length < 4) {
      throw new Error('Provisão deveria ter semeado ao menos 4 mesas.');
    }

    const world: JourneyWorld = {
      tenantId,
      branchId: branch.id,
      templateTenantId,
      actors,
      services,
      contender,
      holderPrisma,
      menu: {
        stationIds: { kitchen: kitchenStation.id, bar: barStation.id },
        categoryId: category.id,
        products: {
          burgerId: burger.id,
          sucoId: suco.id,
          pratoDoChefId: pratoDoChef.id,
        },
        ingredients: {
          carneId: carne.id,
          paoId: pao.id,
          laranjaId: laranja.id,
          trufaId: trufa.id,
        },
      },
      tables,
      effects: new JourneyEffects(prisma, tenantId),
      runInTenant: (callback) => fixture.runInTenant(tenantId, callback),
      dispose: async () => {
        try {
          await cleanupJourneyWorld(
            prisma,
            fixture,
            tenantId,
            templateTenantId,
          );
        } finally {
          await Promise.all([
            prisma.onModuleDestroy(),
            contenderPrisma.onModuleDestroy(),
            holderPrisma.onModuleDestroy(),
          ]);
        }
      },
    };
    return world;
  });
}

// ---------------------------------------------------------------------------
// Passos compostos da jornada (sempre pelos serviços reais)
// ---------------------------------------------------------------------------

/** Abre a mesa, cria o pedido em rascunho e adiciona os itens. */
export async function seatTableWithDraftOrder(
  world: JourneyWorld,
  garcom: JourneyActor,
  tableCode: string,
  items: Array<{ productId: string; quantity: number }>,
): Promise<SeatedTable> {
  const table = world.tables.find((candidate) => candidate.code === tableCode);
  if (!table) throw new Error(`Mesa ${tableCode} não existe no mundo.`);

  const session = await world.services.tableSessions.open(garcom.payload, {
    tableId: table.id,
    partySize: 2,
  });
  const bill = await world.services.prisma.bill.findFirstOrThrow({
    where: { tenantId: world.tenantId, tableSessionId: session.id },
    select: { id: true },
  });
  const order = await world.services.orders.create(garcom.payload, {
    tableSessionId: session.id,
  });
  for (const item of items) {
    await world.services.orders.addItem(garcom.payload, order.id, {
      productId: item.productId,
      quantity: item.quantity,
    });
  }
  return {
    tableId: table.id,
    tableCode,
    sessionId: session.id,
    billId: bill.id,
    orderId: order.id,
  };
}

/** Produz e entrega TODOS os tickets do pedido (cozinha marca pronto; garçom entrega). */
export async function produceAndDeliverOrder(
  world: JourneyWorld,
  seated: Pick<SeatedTable, 'orderId' | 'sessionId'>,
  producers: { cozinha: JourneyActor; garcom: JourneyActor },
) {
  const tickets = await world.services.prisma.kitchenTicket.findMany({
    where: { tenantId: world.tenantId, orderId: seated.orderId },
    include: { kitchenStation: { select: { type: true } } },
    orderBy: { createdAt: 'asc' },
  });
  for (const ticket of tickets) {
    const scope =
      ticket.kitchenStation.type === StationType.BAR ? 'bar' : 'kitchen';
    await world.services.kitchen.readyTicket(
      producers.cozinha.payload,
      scope,
      ticket.id,
      {},
    );
    await world.services.kitchen.deliverTicket(
      producers.garcom.payload,
      scope,
      ticket.id,
      {},
      seated.sessionId,
    );
  }
  return tickets;
}

/**
 * Marca PRONTO todos os tickets do pedido (cozinha e bar), SEM entregar.
 * É o passo "produzir" da jornada de entrega: quem entrega é o entregador na
 * porta, não o garçom no salão — então o pedido para em READY.
 */
export async function readyAllTickets(
  world: JourneyWorld,
  orderId: string,
  cozinha: JourneyActor,
) {
  const tickets = await world.services.prisma.kitchenTicket.findMany({
    where: { tenantId: world.tenantId, orderId },
    include: { kitchenStation: { select: { type: true } } },
    orderBy: { createdAt: 'asc' },
  });
  for (const ticket of tickets) {
    const scope =
      ticket.kitchenStation.type === StationType.BAR ? 'bar' : 'kitchen';
    await world.services.kitchen.readyTicket(
      cozinha.payload,
      scope,
      ticket.id,
      {},
    );
  }
  return tickets;
}

/**
 * Prende a linha da conta em uma TERCEIRA conexão para enfileirar dois
 * contendores na mesma disputa de lock — corrida real, sem sleep disfarçado.
 */
export function holdBillRowLock(
  holderPrisma: PrismaService,
  billId: string,
  tenantId: string,
  branchId: string,
) {
  let signalAcquired!: () => void;
  let signalFailed!: (error: unknown) => void;
  let release!: () => void;
  const acquired = new Promise<void>((resolve, reject) => {
    signalAcquired = resolve;
    signalFailed = reject;
  });
  const released = new Promise<void>((resolve) => (release = resolve));
  const done = holderPrisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "Bill"
          WHERE "id" = ${billId}
            AND "tenantId" = ${tenantId}
            AND "branchId" = ${branchId}
          FOR UPDATE
        `,
      );
      if (locked.length !== 1) {
        throw new Error(
          'A conta da disputa não existe no tenant/filial da jornada.',
        );
      }
      signalAcquired();
      await released;
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  // Se o SQL fail-closed ou a linha não pertencer ao escopo, a espera pelo
  // lock falha imediatamente; nunca mascara a causa com o timeout global Jest.
  void done.catch(signalFailed);
  return { acquired, release, done };
}

// ---------------------------------------------------------------------------
// Limpeza: o schema é compartilhado com as outras suítes de integração do
// mesmo run; tudo que a jornada criou sai na ordem que os RESTRICTs exigem.
// ---------------------------------------------------------------------------

async function cleanupJourneyWorld(
  prisma: PrismaService,
  fixture: TenantIntegrationHarness,
  tenantId: string,
  templateTenantId: string,
) {
  await fixture.runInTenant(tenantId, async () => {
    // Canal público + entrega primeiro: PublicOrderTicket e DeliveryOrder
    // apontam para Order, e DeliveryOrder aponta para Courier.
    await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
    // A DECLARACAO DA PORTA (Entregas V3 4.1) e RESTRICT para a entrega: sai
    // antes dela.
    await prisma.deliveryDoorDeclaration.deleteMany({ where: { tenantId } });
    // A OCORRENCIA (Entregas V3 4.4) e RESTRICT para a entrega, e o fio e
    // RESTRICT para ela: fio, ocorrencia, entrega.
    await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
    await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
    await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
    // O RECIBO DA CORRIDA (Entregas V3 6.1) e so de acrescimo e RESTRICT para
    // a corrida: o fechamento pelo caminho unitario o escreve, entao ele sai
    // antes dela, pelo atalho que so existe no banco descartavel.
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    // A CORRIDA (DeliveryRun, 26/09/2026) aponta para Courier com RESTRICT:
    // o despacho a cria, entao ela sai depois das paradas e antes da pessoa.
    await prisma.deliveryRun.deleteMany({ where: { tenantId } });
    await prisma.courier.deleteMany({ where: { tenantId } });

    await prisma.cashMethodReconciliation.deleteMany({ where: { tenantId } });
    await prisma.cashWalletEntry.deleteMany({ where: { tenantId } });
    await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
    await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
    await prisma.cashMovement.deleteMany({ where: { tenantId } });
    await prisma.cashRegister.deleteMany({ where: { tenantId } });
    await prisma.shift.deleteMany({ where: { tenantId } });
    await prisma.billItem.deleteMany({ where: { tenantId } });
    await prisma.billSplit.deleteMany({ where: { tenantId } });
    await prisma.kitchenTicketItem.deleteMany({
      where: { kitchenTicket: { tenantId } },
    });
    await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
    await prisma.orderItemModifier.deleteMany({ where: { tenantId } });
    await prisma.stockMovement.deleteMany({ where: { tenantId } });
    await prisma.orderItem.deleteMany({ where: { tenantId } });
    await prisma.bill.deleteMany({ where: { tenantId } });
    await prisma.order.deleteMany({ where: { tenantId } });
    await prisma.tableSessionEvent.deleteMany({ where: { tenantId } });
    await prisma.tableStatusHistory.deleteMany({ where: { tenantId } });
    await prisma.restaurantTable.updateMany({
      where: { tenantId },
      data: { currentSessionId: null },
    });
    await prisma.tableSession.deleteMany({ where: { tenantId } });
    await prisma.restaurantTable.deleteMany({ where: { tenantId } });
    await prisma.floorArea.deleteMany({ where: { tenantId } });
    await prisma.floorMap.deleteMany({ where: { tenantId } });
    await prisma.wasteRecord.deleteMany({ where: { tenantId } });
    await prisma.recipeItem.deleteMany({ where: { tenantId } });
    await prisma.recipe.deleteMany({ where: { tenantId } });
    await prisma.product.deleteMany({ where: { tenantId } });
    await prisma.category.deleteMany({ where: { tenantId } });
    await prisma.ingredient.deleteMany({ where: { tenantId } });
    await prisma.operationalAlert.deleteMany({ where: { tenantId } });
    await prisma.kitchenStation.deleteMany({ where: { tenantId } });
    await prisma.outboxEvent.deleteMany({ where: { tenantId } });
    await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.accountActionToken.deleteMany({
      where: { user: { tenantId } },
    });
    await prisma.userRole.deleteMany({ where: { tenantId } });
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.branchSettings.deleteMany({ where: { tenantId } });
    await prisma.provisionAttempt.deleteMany({ where: { tenantId } });
    await prisma.onboardingRun.deleteMany({ where: { tenantId } });
    await prisma.tenantSubscription.deleteMany({ where: { tenantId } });

    await prisma.rolePermission.deleteMany({
      where: { role: { tenantId } },
    });
    await prisma.role.deleteMany({ where: { tenantId } });
    await prisma.branch.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
  });

  await fixture.runInTenant(templateTenantId, async () => {
    await prisma.rolePermission.deleteMany({
      where: { role: { tenantId: templateTenantId } },
    });
    await prisma.role.deleteMany({ where: { tenantId: templateTenantId } });
    await prisma.tenant.delete({ where: { id: templateTenantId } });
  });
}
