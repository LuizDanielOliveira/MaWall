import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProviderCommandStatus,
  StationType,
  TableStatus,
  UnitOfMeasure,
  type OrderChannel,
  type ProviderCommandType,
} from '@prisma/client';
import type { AuthUser, JwtPayload } from '../auth/auth.types';
import {
  factoryWithheldPermissionKeys,
  PERMISSION_CATALOG,
  SEED_ROLES,
  seedRolePermissionKeys,
} from '../auth/rbac-catalog';
import type { PrismaService } from '../database/prisma.service';
import { NINETYNINE_FOOD_PROVIDER } from '../integrations/adapters/ninetynine-food.protocol';
import type { ChannelLogisticsEvent } from '../integrations/channel-order-materializer';
import { deriveCommandIdempotencyKey } from '../integrations/provider-command-journal';
import {
  readyClockConfigOf,
  type ReadyClockConfig,
  type ReadyClockSettingsRow,
  type ReadyHow,
} from '../kitchen/ready-clock';
import { NINETYNINE_FOOD_DELIVERED_BY } from '../orders/channel-origin';
import { CONSUMER_CANCELLATION_REQUESTED } from '../orders/order-list-consumer-cancellation';
import type { TenantIntegrationHarness } from './tenant-integration-harness';

/**
 * O MUNDO DO PRONTO PELO TEMPO (15/11/2026) -- infraestrutura de teste, fora
 * do build (`tsconfig.build.json` exclui `src/testing`).
 *
 * O molde e `door-incident-world.ts`: as suites com banco do pronto pelo tempo
 * (o nascimento do relogio, o confirmar, o +5, o vigia, os portoes e os canais)
 * partilham ESTE arquivo em vez de copiar as sementes. Tudo e linha de verdade
 * no Postgres descartavel; nenhum servico e montado aqui.
 *
 * O que nasce em `seedReadyClockWorld`:
 *
 *  - FILIAL PRINCIPAL (`world.main`) COM a linha de `BranchSettings` e a faixa
 *    de preparo 40-60, diferente do padrao (20-40) de proposito: um relogio que
 *    lesse o padrao em vez da linha reprova. O resto da linha fica no padrao do
 *    schema ("Pedido atrasado apos" 20, folga da rua 15, "Tenho tela", aviso no
 *    prazo, balcao fora do relogio);
 *  - FILIAL SEM LINHA (`world.bare`): nunca abriu Configuracoes. O relogio le
 *    `READY_CLOCK_DEFAULTS` e a linha nao pode nascer por causa dele;
 *  - em cada filial, as pracas Cozinha (KITCHEN) e Bar (BAR), um cardapio
 *    pequeno (`READY_WORLD_PRODUCTS`) e uma pessoa por cargo;
 *  - os cargos Gerente, Cozinha, Bar, Garcom e Caixa sao os de FABRICA
 *    (`SEED_ROLES`, sem as chaves retidas), e o "Caixa da Tela de Tudo" e o
 *    Caixa de fabrica mais `order.view`: abre a Tela de Tudo e nao marca pronto
 *    de praca nenhuma. Visualizador e cargos sob medida entram por `addPerson`;
 *  - as conexoes FALSAS do iFood e da 99Food na filial principal, vivas e
 *    donas do pedido (RESTAURANT_OS_SOR: materializa, abre comanda, baixa
 *    estoque e manda comando ao parceiro). O transporte e de cada suite
 *    (`test/provider-harness/scripted-transport.ts`); o `merchantRef` e unico
 *    por mundo, porque a resolucao do webhook pelo `merchantId` e global.
 *
 * COMO USAR (o mesmo desenho de `delivery-incidents.integration.spec.ts`):
 *
 *   tenantId = await createReadyClockTenant(harness, prisma);
 *   world = await harness.runInTenant(tenantId, () =>
 *     seedReadyClockWorld(prisma, tenantId));
 *   ...
 *   await harness.runInTenant(tenantId, () =>
 *     purgeReadyClockWorld(prisma, tenantId));
 *
 * Toda funcao que escreve roda DENTRO do TenantScope do tenant (`ti` ou
 * `runInTenant`), e toda consulta daqui leva `tenantId` (a catraca
 * `check-tenant-query-scoping` varre `src/testing` tambem).
 *
 * O relogio das comandas semeadas e o que a suite passa (`clock`): este
 * arquivo nunca calcula prazo por conta propria, para nao virar uma segunda
 * implementacao de `planReadyClock`. `bandClock` e `clockFrom` so somam
 * minutos.
 */

// ---------------------------------------------------------------------------
// Constantes do mundo
// ---------------------------------------------------------------------------

/** A faixa de preparo da filial principal (a filial sem linha usa 20-40). */
export const READY_WORLD_BAND = Object.freeze({ min: 40, max: 60 });

const IFOOD_PROVIDER = 'ifood';

export type ReadyWorldBranchKey = 'main' | 'bare';
export type ReadyWorldStation = 'kitchen' | 'bar';
export type ReadyWorldPartner = 'IFOOD' | 'NINETYNINE_FOOD';

type ProductSpec = {
  name: string;
  station: ReadyWorldStation | null;
  priceCents: number;
  preparationTimeMinutes: number | null;
};

/**
 * O cardapio do mundo. Os nomes sao de teste (nenhum item de cliente real).
 *
 *  - `prato`: cozinha, com tempo de produto 25 que o relogio IGNORA (so o bar
 *    le o tempo do produto) -- e tem ficha tecnica, para a baixa de estoque
 *    ser de verdade;
 *  - `bebida` (7 min) e `bebidaDemorada` (12 min): o bar usa o MAIOR tempo;
 *  - `bebidaSemTempo`: o bar cai no "Pedido atrasado apos" da filial;
 *  - `semPraca`: item sem praca (so servico / UNROUTED), nunca vira comanda.
 */
export const READY_WORLD_PRODUCTS = {
  prato: {
    name: 'Prato do teste',
    station: 'kitchen',
    priceCents: 3_200,
    preparationTimeMinutes: 25,
  },
  bebida: {
    name: 'Bebida rapida do teste',
    station: 'bar',
    priceCents: 900,
    preparationTimeMinutes: 7,
  },
  bebidaDemorada: {
    name: 'Bebida demorada do teste',
    station: 'bar',
    priceCents: 1_500,
    preparationTimeMinutes: 12,
  },
  bebidaSemTempo: {
    name: 'Bebida sem tempo do teste',
    station: 'bar',
    priceCents: 800,
    preparationTimeMinutes: null,
  },
  semPraca: {
    name: 'Item sem praca do teste',
    station: null,
    priceCents: 500,
    preparationTimeMinutes: null,
  },
} as const satisfies Record<string, ProductSpec>;

export type ReadyWorldProductKey = keyof typeof READY_WORLD_PRODUCTS;

export const READY_WORLD_PRODUCT_KEYS = Object.freeze(
  Object.keys(READY_WORLD_PRODUCTS) as ReadyWorldProductKey[],
);

/** O cargo sob medida que abre a Tela de Tudo sem marcar pronto (J2, E11). */
export const TUDO_CASHIER_ROLE_KEY = 'caixa-tela-de-tudo';
export const TUDO_CASHIER_ROLE_NAME = 'Caixa da Tela de Tudo';

type PersonSpec = { roleKey: string; name: string };

/** Uma pessoa por cargo, em cada filial. A ordem e a da matriz J. */
export const READY_WORLD_PEOPLE = {
  gerente: { roleKey: 'manager', name: 'Gerente do teste' },
  cozinha: { roleKey: 'kitchen', name: 'Cozinha do teste' },
  bar: { roleKey: 'bar', name: 'Bar do teste' },
  garcom: { roleKey: 'waiter', name: 'Garcom do teste' },
  caixa: { roleKey: 'cashier', name: 'Caixa do teste' },
  caixaTudo: {
    roleKey: TUDO_CASHIER_ROLE_KEY,
    name: 'Caixa da Tela de Tudo do teste',
  },
} as const satisfies Record<string, PersonSpec>;

export type ReadyWorldPersonKey = keyof typeof READY_WORLD_PEOPLE;

export const READY_WORLD_PERSON_KEYS = Object.freeze(
  Object.keys(READY_WORLD_PEOPLE) as ReadyWorldPersonKey[],
);

// ---------------------------------------------------------------------------
// Tipos do mundo
// ---------------------------------------------------------------------------

export type ReadyWorldRole = {
  roleId: string;
  roleKey: string;
  roleName: string;
  /** As chaves do cargo, ordenadas. */
  permissions: readonly string[];
};

export type ReadyWorldPerson = {
  key: string;
  userId: string;
  name: string;
  email: string;
  branchId: string;
  roleId: string;
  roleKey: string;
  permissions: readonly string[];
  /** O JWT que os servicos recebem (`user` dos controllers). */
  payload: JwtPayload;
  /** O `AuthUser` que o `JwtAuthGuard` poria em `request.authUser`. */
  authUser: AuthUser;
};

export type ReadyWorldProduct = {
  key: ReadyWorldProductKey;
  id: string;
  name: string;
  priceCents: number;
  station: ReadyWorldStation | null;
  stationId: string | null;
  preparationTimeMinutes: number | null;
};

export type ReadyWorldBranch = {
  key: ReadyWorldBranchKey;
  branchId: string;
  name: string;
  /** `true` so na principal: a outra filial nunca tem linha. */
  hasSettingsRow: boolean;
  /**
   * O relogio da filial COMO NASCEU (`readyClockConfigOf` da linha, ou os
   * padroes sem linha). Uma suite que muda a linha depois rele o banco.
   */
  clock: ReadyClockConfig;
  kitchenStationId: string;
  barStationId: string;
  categoryId: string;
  /** O insumo da ficha do `prato` (1 unidade por prato, 100 em estoque). */
  ingredientId: string;
  products: Record<ReadyWorldProductKey, ReadyWorldProduct>;
  people: Record<ReadyWorldPersonKey, ReadyWorldPerson>;
};

export type ReadyWorldConnection = {
  partner: ReadyWorldPartner;
  provider: string;
  connectionId: string;
  publicId: string;
  merchantRef: string;
  tenantId: string;
  branchId: string;
  secretRef: string;
};

export type ReadyClockWorld = {
  tenantId: string;
  /** A filial COM a linha de `BranchSettings` (faixa 40-60). */
  main: ReadyWorldBranch;
  /** A filial SEM linha de `BranchSettings`. */
  bare: ReadyWorldBranch;
  /** Conexao falsa do iFood, na filial principal. */
  ifood: ReadyWorldConnection;
  /** Conexao falsa da 99Food, na filial principal. */
  ninetyNine: ReadyWorldConnection;
  roles: Record<ReadyWorldPersonKey, ReadyWorldRole>;
};

/** Campos da linha da filial principal que a suite quer diferentes. */
export type BranchSettingsSeed = Partial<
  Omit<
    Prisma.BranchSettingsUncheckedCreateInput,
    'id' | 'tenantId' | 'branchId'
  >
>;

export type ReadyClockWorldOptions = {
  /**
   * Aplicado POR CIMA da faixa 40-60 na linha da filial principal (ex.:
   * `stockConsumptionTiming: 'ON_ITEM_READY'`, `readyAuthority`,
   * `readyClockCounter`, `enableOperationalAlerts`).
   */
  settings?: BranchSettingsSeed;
};

// ---------------------------------------------------------------------------
// Apoio geral (o mesmo de `door-incident-world.ts`, sem puxar as entregas)
// ---------------------------------------------------------------------------

export function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  const values: Record<string, unknown> = {
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_SIZE: 3,
    NODE_ENV: 'test',
    ...extra,
  };
  return {
    get: (key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    getOrThrow: (key: string) => {
      if (!(key in values)) {
        throw new Error(`Missing test configuration ${key}`);
      }
      return values[key];
    },
  } as unknown as ConfigService;
}

/** A recusa HTTP do comando: status e corpo, como a tela os recebe. */
export async function refusalOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return { status: error.getStatus(), body: error.getResponse() };
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
  throw new Error('o comando deveria ter sido recusado');
}

export function addMinutes(at: Date, minutes: number): Date {
  return new Date(at.getTime() + minutes * 60_000);
}

/** Um relogio de comanda: "deve estar pronta" e prazo, em minutos da entrada. */
export function clockFrom(
  startedAt: Date,
  dueMinutes: number,
  deadlineMinutes: number,
): { dueAt: Date; deadlineAt: Date } {
  return {
    dueAt: addMinutes(startedAt, dueMinutes),
    deadlineAt: addMinutes(startedAt, deadlineMinutes),
  };
}

/** O relogio de cozinha da faixa da filial (como nasceu): minimo e maximo. */
export function bandClock(branch: ReadyWorldBranch, startedAt: Date) {
  return clockFrom(startedAt, branch.clock.prepMin, branch.clock.prepMax);
}

export function scopeOf(
  world: ReadyClockWorld,
  branch: ReadyWorldBranchKey = 'main',
): { tenantId: string; branchId: string } {
  return { tenantId: world.tenantId, branchId: world[branch].branchId };
}

/** A mesma pessoa numa sessao do suporte (impersonacao, C20). */
export function impersonated(
  person: ReadyWorldPerson,
  actorUserId: string = randomUUID(),
): JwtPayload {
  return { ...person.payload, act: { sub: actorUserId } };
}

// ---------------------------------------------------------------------------
// Cargos e pessoas
// ---------------------------------------------------------------------------

function isFactoryRole(roleKey: string): boolean {
  return SEED_ROLES.some((role) => role.key === roleKey);
}

/** As chaves que um cargo de FABRICA leva numa conta nova (sem as retidas). */
export function factoryPermissionsOf(roleKey: string): string[] {
  const withheld = new Set(factoryWithheldPermissionKeys(roleKey));
  return seedRolePermissionKeys(roleKey).filter((key) => !withheld.has(key));
}

/**
 * As chaves de cada cargo do mundo. Cargo desconhecido lanca (pela fabrica):
 * um nome errado viraria "nao pode nada" e um verde falso na matriz negativa.
 */
export function readyWorldRolePermissions(roleKey: string): string[] {
  const keys =
    roleKey === TUDO_CASHIER_ROLE_KEY
      ? [...factoryPermissionsOf('cashier'), 'order.view']
      : factoryPermissionsOf(roleKey);
  return [...new Set(keys)].sort();
}

function roleNameOf(roleKey: string): string {
  if (roleKey === TUDO_CASHIER_ROLE_KEY) return TUDO_CASHIER_ROLE_NAME;
  return SEED_ROLES.find((role) => role.key === roleKey)?.name ?? roleKey;
}

/**
 * Os ids das chaves no catalogo GLOBAL de permissoes (`Permission` nao tem
 * `tenantId`). O que falta e materializado do `PERMISSION_CATALOG` com
 * `skipDuplicates`, como `tenants/factory-roles.ts` faz: duas suites em
 * paralelo nunca disputam a mesma linha. Nada daqui e apagado na limpeza.
 */
async function permissionIdsOf(
  prisma: PrismaService,
  keys: readonly string[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(keys)];
  const definitions = PERMISSION_CATALOG.filter((entry) =>
    wanted.includes(entry.key),
  );
  if (definitions.length !== wanted.length) {
    const known = new Set(definitions.map((entry) => entry.key));
    const unknown = wanted.filter((key) => !known.has(key));
    throw new Error(`Permissao fora do catalogo: ${unknown.join(', ')}`);
  }
  await prisma.permission.createMany({
    data: definitions.map((entry) => ({
      key: entry.key,
      name: entry.name,
      module: entry.module,
    })),
    skipDuplicates: true,
  });
  const rows = await prisma.permission.findMany({
    where: { key: { in: wanted } },
    select: { id: true, key: true },
  });
  return new Map(rows.map((row) => [row.key, row.id]));
}

/**
 * O cargo `key` no tenant: devolve o que ja existe ou cria com as chaves dadas
 * (padrao: as do mundo). Cargo existente com OUTRAS chaves lanca -- reaproveitar
 * calado faria a suite provar o cargo errado.
 */
export async function ensureRole(
  prisma: PrismaService,
  tenantId: string,
  input: { key: string; name?: string; permissions?: readonly string[] },
): Promise<ReadyWorldRole> {
  const permissions = [
    ...new Set(input.permissions ?? readyWorldRolePermissions(input.key)),
  ].sort();
  const existing = await prisma.role.findFirst({
    where: { tenantId, key: input.key },
    select: {
      id: true,
      name: true,
      permissions: { select: { permission: { select: { key: true } } } },
    },
  });
  if (existing) {
    const current = existing.permissions
      .map((link) => link.permission.key)
      .sort();
    if (current.join('|') !== permissions.join('|')) {
      throw new Error(`Cargo ${input.key} ja existe com outras chaves`);
    }
    return {
      roleId: existing.id,
      roleKey: input.key,
      roleName: existing.name,
      permissions: current,
    };
  }
  const ids = await permissionIdsOf(prisma, permissions);
  const roleName = input.name ?? roleNameOf(input.key);
  const created = await prisma.role.create({
    data: {
      tenantId,
      key: input.key,
      name: roleName,
      isSystem: isFactoryRole(input.key),
      permissions: {
        create: permissions.map((key) => ({
          permissionId: requireId(ids, key),
        })),
      },
    },
    select: { id: true },
  });
  return { roleId: created.id, roleKey: input.key, roleName, permissions };
}

function requireId(ids: Map<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) throw new Error(`Permissao sem linha no catalogo: ${key}`);
  return id;
}

/**
 * Uma pessoa ativa da filial com UM cargo. Sem senha de login (o mundo nao
 * passa pelo `/auth`): os servicos recebem `payload`, e o guarda de verdade
 * resolve as chaves pelo banco (`UsersService.findAuthUserById`).
 */
export async function seedPerson(
  prisma: PrismaService,
  input: {
    tenantId: string;
    branchId: string;
    key: string;
    name: string;
    role: ReadyWorldRole;
  },
): Promise<ReadyWorldPerson> {
  const { tenantId, branchId, role } = input;
  const userId = randomUUID();
  const email = `${input.key.toLowerCase()}-${userId}@mawall.invalid`;
  await prisma.user.create({
    data: {
      id: userId,
      tenantId,
      branchId,
      name: input.name,
      email,
      passwordHash: 'fixture-no-password-login',
      passwordConfiguredAt: new Date(),
    },
  });
  await prisma.userRole.create({
    data: { tenantId, userId, roleId: role.roleId },
  });
  const permissions = [...role.permissions];
  return {
    key: input.key,
    userId,
    name: input.name,
    email,
    branchId,
    roleId: role.roleId,
    roleKey: role.roleKey,
    permissions,
    payload: { sub: userId, tenantId, branchId, email, authVersion: 1 },
    authUser: {
      id: userId,
      tenantId,
      branchId,
      email,
      name: input.name,
      authVersion: 1,
      operationalView: 'FULL',
      roles: [role.roleKey],
      permissions,
    },
  };
}

/**
 * Uma pessoa a mais, de cargo de fabrica (ex.: `viewer`) ou sob medida (ex.:
 * a Cozinha sem `order.notify_ready` do C19, com `permissions`).
 */
export async function addPerson(
  prisma: PrismaService,
  world: ReadyClockWorld,
  input: {
    key: string;
    name: string;
    roleKey: string;
    roleName?: string;
    permissions?: readonly string[];
    branch?: ReadyWorldBranchKey;
  },
): Promise<ReadyWorldPerson> {
  const role = await ensureRole(prisma, world.tenantId, {
    key: input.roleKey,
    name: input.roleName,
    permissions: input.permissions,
  });
  return seedPerson(prisma, {
    tenantId: world.tenantId,
    branchId: world[input.branch ?? 'main'].branchId,
    key: input.key,
    name: input.name,
    role,
  });
}

/** `true` quando a pessoa tem a chave (a mesma lista que o guarda le). */
export function can(person: ReadyWorldPerson, permission: string): boolean {
  return person.permissions.includes(permission);
}

// ---------------------------------------------------------------------------
// Canais
// ---------------------------------------------------------------------------

/**
 * Uma conexao FALSA viva do parceiro, dona do pedido. Nenhuma chamada sai
 * daqui: o `secretRef` e um nome, e quem roteiriza o parceiro e a suite.
 */
export async function seedChannelConnection(
  prisma: PrismaService,
  input: { tenantId: string; branchId: string; partner: ReadyWorldPartner },
): Promise<ReadyWorldConnection> {
  const { tenantId, branchId, partner } = input;
  const connectionId = randomUUID();
  const publicId = randomUUID();
  const merchantRef = `merchant-${randomUUID()}`;
  const provider =
    partner === 'IFOOD' ? IFOOD_PROVIDER : NINETYNINE_FOOD_PROVIDER;
  const secretRef = `secret://ready-clock-world/${provider}/${connectionId}`;
  await prisma.integrationConnection.create({
    data: {
      id: connectionId,
      tenantId,
      branchId,
      publicId,
      provider,
      displayName: partner === 'IFOOD' ? 'iFood do teste' : '99Food do teste',
      mode: IntegrationMode.READ_ONLY,
      status: IntegrationConnectionStatus.ACTIVE,
      externalAccountRef: merchantRef,
      secretRef,
      // A 99Food le `appId` e `merchantId` da config (`readCredentials`).
      config:
        partner === 'IFOOD'
          ? { merchantId: merchantRef }
          : { merchantId: merchantRef, appId: '990001' },
      createdBy: 'mundo-do-relogio',
    },
  });
  // Sem esta linha o aceite nao produz efeito local nenhum, e as provas de
  // comanda, estoque e comando passariam por vacuidade.
  await prisma.integrationAuthorityPolicy.create({
    data: {
      tenantId,
      branchId,
      connectionId,
      entityType: IntegrationEntityType.ORDER,
      authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
      ownsOrderLifecycle: true,
      ownsStockEffects: true,
      ownsKitchenTickets: true,
      reason: 'mundo do pronto pelo tempo',
      decidedBy: 'mundo-do-relogio',
    },
  });
  return {
    partner,
    provider,
    connectionId,
    publicId,
    merchantRef,
    tenantId,
    branchId,
    secretRef,
  };
}

/**
 * O pedido de cancelamento do CLIENTE na linha do tempo do vinculo, como o
 * parceiro o publica. E a fonte que a lista (`consumerCancellation`) e a regra
 * 3 do `readySignalPlan` leem: sem `expiresAt`, fica aberto.
 */
export function consumerCancellationRequested(
  at: Date,
  expiresAt?: Date,
): ChannelLogisticsEvent {
  return {
    fullCode: CONSUMER_CANCELLATION_REQUESTED,
    at: at.toISOString(),
    metadata: {
      CANCEL_REASON: 'Cliente desistiu do pedido',
      CANCEL_CODE: '501',
      ...(expiresAt ? { EXPIRES_AT: expiresAt.toISOString() } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

export type SeedItemInput = {
  product: ReadyWorldProductKey;
  quantity?: number;
  /** Padrao: o da comanda (ou SENT/DRAFT para item sem comanda). */
  status?: OrderItemStatus;
};

export type SeedTicketInput = {
  station: ReadyWorldStation;
  /** Padrao: IN_PREPARATION. */
  status?: KitchenTicketStatus;
  items?: readonly SeedItemInput[];
  /** Entrada na cozinha (padrao: `now` do pedido). */
  startedAt?: Date;
  /** Padrao: igual a `startedAt`. */
  createdAt?: Date;
  /**
   * O relogio CONGELADO da comanda. Ausente ou `null` = fora do relogio (mesa,
   * balcao desligado, comanda de antes da migracao).
   */
  clock?: { dueAt: Date; deadlineAt: Date } | null;
  /** Padrao: `now` para READY e DELIVERED. */
  readyAt?: Date | null;
  readyHow?: ReadyHow | null;
  readyById?: string | null;
  /** Um +5 ja dado: `readySnoozedAt` e o "deve estar pronta" de antes. */
  snooze?: { snoozedAt: Date; snoozedFromAt: Date } | null;
  changeKind?: string | null;
};

export type SeedLinkInput = {
  partner: ReadyWorldPartner;
  externalId?: string;
  /** Padrao: 'PLC' para pedido DRAFT (aguardando o aceite), senao 'CONFIRMED'. */
  externalStatus?: string;
  /**
   * Padrao: na entrega, o entregador do PARCEIRO ('IFOOD' ou '99FOOD'); na
   * retirada, `null`. `null` explicito = entrega da loja.
   */
  deliveredBy?: string | null;
  /** Padrao: 'SCHEDULED' com `scheduledTo`, senao 'IMMEDIATE'. */
  orderTiming?: string | null;
  scheduledTo?: Date | null;
  preparationStartAt?: Date | null;
  /** Padrao: `createdAt` do pedido. */
  createdAt?: Date;
  logisticsEvents?: readonly ChannelLogisticsEvent[];
  /** Registro externo do pedido (o iFood le a revisao dele). Padrao: true. */
  externalRecord?: boolean;
};

export type SeedOrderInput = {
  branch?: ReadyWorldBranchKey;
  channel: OrderChannel;
  /**
   * Padrao: DRAFT sem comanda; READY quando todas as comandas estao READY ou
   * DELIVERED; senao IN_PREPARATION.
   */
  status?: OrderStatus;
  /** Padrao: a do parceiro do vinculo, senao INTERNAL. */
  origin?: OrderOrigin;
  createdAt?: Date;
  sentAt?: Date | null;
  tableSessionId?: string | null;
  customerName?: string;
  /** Padrao: o gerente da filial. */
  createdBy?: string;
  tickets?: readonly SeedTicketInput[];
  /** Itens sem comanda (canal aguardando o aceite, item sem praca). */
  items?: readonly SeedItemInput[];
  link?: SeedLinkInput;
  /** O "agora" das sementes (padrao: o relogio da maquina). */
  now?: Date;
};

export type SeededLink = {
  linkId: string;
  tenantId: string;
  branchId: string;
  connectionId: string;
  merchantRef: string;
  externalId: string;
  partner: ReadyWorldPartner;
};

export type SeededTicket = {
  id: string;
  station: ReadyWorldStation;
  itemIds: string[];
};

export type SeededOrder = {
  orderId: string;
  code: string;
  tenantId: string;
  branchId: string;
  /** Todos os itens: os das comandas e os soltos. */
  itemIds: string[];
  looseItemIds: string[];
  tickets: SeededTicket[];
  ticketIds: string[];
  link: SeededLink | null;
};

const ITEM_STATUS_OF_TICKET: Record<KitchenTicketStatus, OrderItemStatus> = {
  OPEN: OrderItemStatus.SENT,
  IN_PREPARATION: OrderItemStatus.IN_PREPARATION,
  READY: OrderItemStatus.READY,
  DELIVERED: OrderItemStatus.DELIVERED,
  CANCELLED: OrderItemStatus.CANCELLED,
};

const DONE_TICKET_STATUSES = new Set<KitchenTicketStatus>([
  KitchenTicketStatus.READY,
  KitchenTicketStatus.DELIVERED,
]);

function connectionOf(
  world: ReadyClockWorld,
  branch: ReadyWorldBranch,
  partner: ReadyWorldPartner,
): ReadyWorldConnection {
  const connection = partner === 'IFOOD' ? world.ifood : world.ninetyNine;
  if (connection.branchId !== branch.branchId) {
    throw new Error(
      'A conexao de canal do mundo mora na filial principal: use branch "main" ou seedChannelConnection',
    );
  }
  return connection;
}

function defaultOrderStatus(tickets: readonly SeedTicketInput[]): OrderStatus {
  if (tickets.length === 0) return OrderStatus.DRAFT;
  const done = tickets.every((ticket) =>
    DONE_TICKET_STATUSES.has(
      ticket.status ?? KitchenTicketStatus.IN_PREPARATION,
    ),
  );
  return done ? OrderStatus.READY : OrderStatus.IN_PREPARATION;
}

/**
 * Um pedido pronto para a prova: o pedido, os itens, as comandas (com o
 * relogio que a suite passar) e, com `link`, o vinculo do parceiro. Para
 * provar o NASCIMENTO do relogio, a suite cria o pedido pelos servicos de
 * verdade; isto e para os casos que partem de uma comanda ja viva.
 */
export async function seedOrder(
  prisma: PrismaService,
  world: ReadyClockWorld,
  input: SeedOrderInput,
): Promise<SeededOrder> {
  const branch = world[input.branch ?? 'main'];
  const tenantId = world.tenantId;
  const branchId = branch.branchId;
  const now = input.now ?? new Date();
  const createdAt = input.createdAt ?? now;
  const tickets = input.tickets ?? [];
  const looseItems = input.items ?? [];
  const status = input.status ?? defaultOrderStatus(tickets);
  const orderId = randomUUID();
  const code = `RC-${orderId.slice(0, 6).toUpperCase()}`;
  const connection = input.link
    ? connectionOf(world, branch, input.link.partner)
    : null;
  const externalId = input.link
    ? (input.link.externalId ?? `ext-${orderId.slice(0, 8)}`)
    : null;
  const origin =
    input.origin ??
    (input.link
      ? input.link.partner === 'IFOOD'
        ? OrderOrigin.IFOOD
        : OrderOrigin.NINETYNINE_FOOD
      : OrderOrigin.INTERNAL);
  const firstStart = tickets[0]?.startedAt ?? now;
  const sentAt =
    input.sentAt !== undefined
      ? input.sentAt
      : status === OrderStatus.DRAFT
        ? null
        : firstStart;
  const allItems = [
    ...tickets.flatMap((ticket) => ticket.items ?? []),
    ...looseItems,
  ];
  const totalCents = allItems.reduce(
    (sum, item) =>
      sum + branch.products[item.product].priceCents * (item.quantity ?? 1),
    0,
  );

  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      channel: input.channel,
      origin,
      originRef: externalId,
      code,
      status,
      customerName: input.customerName ?? 'Cliente do teste',
      tableSessionId: input.tableSessionId ?? null,
      createdBy: input.createdBy ?? branch.people.gerente.userId,
      sentAt,
      createdAt,
      subtotalCents: totalCents,
      totalCents,
    },
  });

  const createItem = async (
    item: SeedItemInput,
    fallback: OrderItemStatus,
    times: {
      sentAt: Date | null;
      startedAt: Date | null;
      readyAt: Date | null;
    },
  ): Promise<string> => {
    const product = branch.products[item.product];
    const itemStatus = item.status ?? fallback;
    const id = randomUUID();
    await prisma.orderItem.create({
      data: {
        id,
        tenantId,
        branchId,
        orderId,
        productId: product.id,
        kitchenStationId: product.stationId,
        quantity: item.quantity ?? 1,
        unitPriceCents: product.priceCents,
        status: itemStatus,
        sentAt: itemStatus === OrderItemStatus.DRAFT ? null : times.sentAt,
        startedAt: times.startedAt,
        readyAt: times.readyAt,
      },
    });
    return id;
  };

  const seededTickets: SeededTicket[] = [];
  for (const ticket of tickets) {
    const ticketStatus = ticket.status ?? KitchenTicketStatus.IN_PREPARATION;
    const startedAt = ticket.startedAt ?? now;
    const readyAt =
      ticket.readyAt !== undefined
        ? ticket.readyAt
        : DONE_TICKET_STATUSES.has(ticketStatus)
          ? now
          : null;
    const itemIds: string[] = [];
    for (const item of ticket.items ?? []) {
      itemIds.push(
        await createItem(item, ITEM_STATUS_OF_TICKET[ticketStatus], {
          sentAt: startedAt,
          startedAt,
          readyAt,
        }),
      );
    }
    const created = await prisma.kitchenTicket.create({
      data: {
        tenantId,
        branchId,
        orderId,
        kitchenStationId:
          ticket.station === 'bar'
            ? branch.barStationId
            : branch.kitchenStationId,
        status: ticketStatus,
        startedAt,
        createdAt: ticket.createdAt ?? startedAt,
        readyAt,
        deliveredAt:
          ticketStatus === KitchenTicketStatus.DELIVERED
            ? (readyAt ?? now)
            : null,
        cancelledAt:
          ticketStatus === KitchenTicketStatus.CANCELLED ? now : null,
        changeKind: ticket.changeKind ?? null,
        readyDueAt: ticket.clock?.dueAt ?? null,
        readyDeadlineAt: ticket.clock?.deadlineAt ?? null,
        readyHow: ticket.readyHow ?? null,
        readyById: ticket.readyById ?? null,
        readySnoozedAt: ticket.snooze?.snoozedAt ?? null,
        readySnoozedFromAt: ticket.snooze?.snoozedFromAt ?? null,
        items: { create: itemIds.map((orderItemId) => ({ orderItemId })) },
      },
      select: { id: true },
    });
    seededTickets.push({ id: created.id, station: ticket.station, itemIds });
  }

  const looseItemIds: string[] = [];
  for (const item of looseItems) {
    looseItemIds.push(
      await createItem(
        item,
        status === OrderStatus.DRAFT
          ? OrderItemStatus.DRAFT
          : OrderItemStatus.SENT,
        { sentAt, startedAt: null, readyAt: null },
      ),
    );
  }

  let link: SeededLink | null = null;
  if (input.link && connection && externalId) {
    const scheduledTo = input.link.scheduledTo ?? null;
    const deliveredBy =
      input.link.deliveredBy !== undefined
        ? input.link.deliveredBy
        : input.channel === 'DELIVERY'
          ? input.link.partner === 'IFOOD'
            ? 'IFOOD'
            : NINETYNINE_FOOD_DELIVERED_BY
          : null;
    const created = await prisma.channelOrderLink.create({
      data: {
        tenantId,
        branchId,
        connectionId: connection.connectionId,
        merchantRef: connection.merchantRef,
        externalId,
        orderId,
        externalStatus:
          input.link.externalStatus ??
          (status === OrderStatus.DRAFT ? 'PLC' : 'CONFIRMED'),
        authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
        sourceChecksum: `checksum-${externalId}`,
        materializedAt: createdAt,
        deliveredBy,
        orderTiming:
          input.link.orderTiming !== undefined
            ? input.link.orderTiming
            : scheduledTo
              ? 'SCHEDULED'
              : 'IMMEDIATE',
        scheduledTo,
        preparationStartAt: input.link.preparationStartAt ?? null,
        createdAt: input.link.createdAt ?? createdAt,
        ...(input.link.logisticsEvents
          ? {
              logisticsEvents: [
                ...input.link.logisticsEvents,
              ] as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
      select: { id: true },
    });
    if (input.link.externalRecord !== false) {
      await prisma.integrationExternalRecord.create({
        data: {
          tenantId,
          branchId,
          connectionId: connection.connectionId,
          entityType: IntegrationEntityType.ORDER,
          externalId,
          payload: { id: externalId },
          checksum: `checksum-${externalId}`,
          ingestedAt: createdAt,
          committedAt: createdAt,
          adapterVersion: 1,
          executionRevision: 1,
        },
      });
    }
    link = {
      linkId: created.id,
      tenantId,
      branchId,
      connectionId: connection.connectionId,
      merchantRef: connection.merchantRef,
      externalId,
      partner: input.link.partner,
    };
  }

  const ticketItemIds = seededTickets.flatMap((ticket) => ticket.itemIds);
  return {
    orderId,
    code,
    tenantId,
    branchId,
    itemIds: [...ticketItemIds, ...looseItemIds],
    looseItemIds,
    tickets: seededTickets,
    ticketIds: seededTickets.map((ticket) => ticket.id),
    link,
  };
}

const SETTLED_COMMAND_STATUSES = new Set<ProviderCommandStatus>([
  ProviderCommandStatus.SUCCEEDED,
  ProviderCommandStatus.REJECTED,
  ProviderCommandStatus.FAILED,
  ProviderCommandStatus.ABANDONED,
]);

const REFUSED_COMMAND_STATUSES = new Set<ProviderCommandStatus>([
  ProviderCommandStatus.REJECTED,
  ProviderCommandStatus.FAILED,
  ProviderCommandStatus.ABANDONED,
]);

/**
 * Uma linha do diario de comandos do vinculo, com a MESMA chave que
 * `deriveCommandIdempotencyKey` daria ao enfileirar de verdade (epoch 0 por
 * padrao). Assim um SUCCEEDED semeado colide com o enfileirar de verdade, como
 * em producao, e um REJECTED deixa o reenvio criar a linha do epoch seguinte.
 */
export async function seedProviderCommand(
  prisma: PrismaService,
  link: SeededLink,
  input: {
    type: ProviderCommandType;
    status: ProviderCommandStatus;
    attemptEpoch?: number;
    createdAt?: Date;
    lastError?: string | null;
    requestedBy?: string;
  },
): Promise<{ id: string; idempotencyKey: string }> {
  const createdAt = input.createdAt ?? new Date();
  const idempotencyKey = deriveCommandIdempotencyKey({
    connectionId: link.connectionId,
    merchantRef: link.merchantRef,
    externalId: link.externalId,
    type: input.type,
    ...(input.attemptEpoch ? { attemptEpoch: input.attemptEpoch } : {}),
  });
  const settled = SETTLED_COMMAND_STATUSES.has(input.status);
  const refused = REFUSED_COMMAND_STATUSES.has(input.status);
  const row = await prisma.providerCommandJournal.create({
    data: {
      tenantId: link.tenantId,
      branchId: link.branchId,
      connectionId: link.connectionId,
      merchantRef: link.merchantRef,
      externalId: link.externalId,
      type: input.type,
      status: input.status,
      idempotencyKey,
      requestedBy: input.requestedBy ?? 'mundo-do-relogio',
      createdAt,
      attempts: settled ? 1 : 0,
      respondedAt: settled ? createdAt : null,
      lastError:
        input.lastError !== undefined
          ? input.lastError
          : refused
            ? 'recusado no mundo de teste'
            : null,
      lastErrorAt: refused ? createdAt : null,
      abandonReason:
        input.status === ProviderCommandStatus.ABANDONED
          ? 'abandonado no mundo de teste'
          : null,
    },
    select: { id: true, idempotencyKey: true },
  });
  return row;
}

/** Uma mesa ocupada com a sessao aberta (pedido de mesa nunca tem relogio). */
export async function seedOpenTable(
  prisma: PrismaService,
  world: ReadyClockWorld,
  branchKey: ReadyWorldBranchKey = 'main',
): Promise<{ tableId: string; tableSessionId: string }> {
  const tenantId = world.tenantId;
  const branch = world[branchKey];
  const tableId = randomUUID();
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId: branch.branchId,
      code: `T-${tableId.slice(0, 6)}`,
      capacity: 4,
      status: TableStatus.OCCUPIED,
    },
  });
  const session = await prisma.tableSession.create({
    data: {
      tenantId,
      branchId: branch.branchId,
      tableId,
      openedBy: branch.people.garcom.userId,
      partySize: 2,
    },
    select: { id: true },
  });
  await prisma.restaurantTable.updateMany({
    where: { id: tableId, tenantId, branchId: branch.branchId },
    data: { currentSessionId: session.id },
  });
  return { tableId, tableSessionId: session.id };
}

// ---------------------------------------------------------------------------
// Leituras para as provas
// ---------------------------------------------------------------------------

/** As comandas do pedido com as 6 colunas do relogio, na ordem de nascimento. */
export function readTickets(
  prisma: PrismaService,
  scope: { tenantId: string; branchId: string },
  orderId: string,
) {
  return prisma.kitchenTicket.findMany({
    where: { tenantId: scope.tenantId, branchId: scope.branchId, orderId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      status: true,
      kitchenStationId: true,
      kitchenStation: { select: { type: true } },
      changeKind: true,
      startedAt: true,
      readyAt: true,
      readyDueAt: true,
      readyDeadlineAt: true,
      readyHow: true,
      readyById: true,
      readySnoozedAt: true,
      readySnoozedFromAt: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}

/** Quantas linhas de `BranchSettings` a filial tem (A29: a sem linha fica 0). */
export function settingsRowCount(
  prisma: PrismaService,
  world: ReadyClockWorld,
  branchKey: ReadyWorldBranchKey,
) {
  return prisma.branchSettings.count({
    where: { tenantId: world.tenantId, branchId: world[branchKey].branchId },
  });
}

// ---------------------------------------------------------------------------
// O mundo
// ---------------------------------------------------------------------------

/** O tenant do mundo, pelo unico atalho global do harness. */
export async function createReadyClockTenant(
  harness: TenantIntegrationHarness,
  prisma: PrismaService,
  name = 'Pronto pelo tempo',
): Promise<string> {
  const tenantId = randomUUID();
  await harness.createTenant(prisma, {
    data: { id: tenantId, name, slug: `pronto-pelo-tempo-${tenantId}` },
  });
  return tenantId;
}

async function seedRoles(
  prisma: PrismaService,
  tenantId: string,
): Promise<Record<ReadyWorldPersonKey, ReadyWorldRole>> {
  const roles = {} as Record<ReadyWorldPersonKey, ReadyWorldRole>;
  for (const key of READY_WORLD_PERSON_KEYS) {
    roles[key] = await ensureRole(prisma, tenantId, {
      key: READY_WORLD_PEOPLE[key].roleKey,
    });
  }
  return roles;
}

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  roles: Record<ReadyWorldPersonKey, ReadyWorldRole>,
  input: {
    key: ReadyWorldBranchKey;
    name: string;
    settings: BranchSettingsSeed | null;
  },
): Promise<ReadyWorldBranch> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: input.name,
      slug: `relogio-${input.key}-${branchId}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });

  let row: ReadyClockSettingsRow | null = null;
  if (input.settings) {
    row = await prisma.branchSettings.create({
      data: { ...input.settings, tenantId, branchId },
      select: {
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
        lateOrderThresholdMinutes: true,
        publicDeliveryExtraMinutes: true,
        readyClockCounter: true,
        readyAuthority: true,
        readyOverdueAlert: true,
      },
    });
  }

  const kitchenStationId = randomUUID();
  const barStationId = randomUUID();
  await prisma.kitchenStation.createMany({
    data: [
      {
        id: kitchenStationId,
        tenantId,
        branchId,
        name: 'Cozinha',
        type: StationType.KITCHEN,
        sortOrder: 1,
      },
      {
        id: barStationId,
        tenantId,
        branchId,
        name: 'Bar',
        type: StationType.BAR,
        sortOrder: 2,
      },
    ],
  });
  const category = await prisma.category.create({
    data: { tenantId, branchId, name: 'Cardapio do teste', sortOrder: 1 },
    select: { id: true },
  });
  const ingredientId = randomUUID();
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Insumo do prato do teste',
      unit: UnitOfMeasure.UNIT,
      currentStock: new Prisma.Decimal(100),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 100,
    },
  });

  const products = {} as Record<ReadyWorldProductKey, ReadyWorldProduct>;
  for (const key of READY_WORLD_PRODUCT_KEYS) {
    const spec: ProductSpec = READY_WORLD_PRODUCTS[key];
    const stationId =
      spec.station === 'kitchen'
        ? kitchenStationId
        : spec.station === 'bar'
          ? barStationId
          : null;
    const id = randomUUID();
    await prisma.product.create({
      data: {
        id,
        tenantId,
        branchId,
        categoryId: category.id,
        name: spec.name,
        priceCents: spec.priceCents,
        kitchenStationId: stationId,
        preparationTimeMinutes: spec.preparationTimeMinutes,
      },
    });
    products[key] = {
      key,
      id,
      name: spec.name,
      priceCents: spec.priceCents,
      station: spec.station,
      stationId,
      preparationTimeMinutes: spec.preparationTimeMinutes,
    };
  }
  const recipe = await prisma.recipe.create({
    data: { tenantId, branchId, productId: products.prato.id },
    select: { id: true },
  });
  await prisma.recipeItem.create({
    data: {
      tenantId,
      branchId,
      recipeId: recipe.id,
      ingredientId,
      quantity: new Prisma.Decimal(1),
    },
  });

  const people = {} as Record<ReadyWorldPersonKey, ReadyWorldPerson>;
  for (const key of READY_WORLD_PERSON_KEYS) {
    const spec = READY_WORLD_PEOPLE[key];
    people[key] = await seedPerson(prisma, {
      tenantId,
      branchId,
      key,
      name: input.key === 'main' ? spec.name : `${spec.name} (filial 2)`,
      role: roles[key],
    });
  }

  return {
    key: input.key,
    branchId,
    name: input.name,
    hasSettingsRow: row !== null,
    clock: readyClockConfigOf(row),
    kitchenStationId,
    barStationId,
    categoryId: category.id,
    ingredientId,
    products,
    people,
  };
}

/**
 * O mundo inteiro (ver o cabecalho). Roda dentro do TenantScope de
 * `tenantId`, que ja existe (`createReadyClockTenant`).
 */
export async function seedReadyClockWorld(
  prisma: PrismaService,
  tenantId: string,
  options: ReadyClockWorldOptions = {},
): Promise<ReadyClockWorld> {
  const roles = await seedRoles(prisma, tenantId);
  const main = await seedBranch(prisma, tenantId, roles, {
    key: 'main',
    name: 'Cozinha do Relogio',
    settings: {
      publicStorePrepMinutesMin: READY_WORLD_BAND.min,
      publicStorePrepMinutesMax: READY_WORLD_BAND.max,
      ...options.settings,
    },
  });
  const bare = await seedBranch(prisma, tenantId, roles, {
    key: 'bare',
    name: 'Filial sem configuracao',
    settings: null,
  });
  const ifood = await seedChannelConnection(prisma, {
    tenantId,
    branchId: main.branchId,
    partner: 'IFOOD',
  });
  const ninetyNine = await seedChannelConnection(prisma, {
    tenantId,
    branchId: main.branchId,
    partner: 'NINETYNINE_FOOD',
  });
  return { tenantId, main, bare, ifood, ninetyNine, roles };
}

/**
 * A limpeza do tenant do mundo, na ordem das chaves RESTRICT, dentro do
 * TenantScope dele. Cobre o que o mundo cria e o que os fluxos do pronto
 * escrevem (comandas, avisos, auditoria, eventos, diario de comandos, loja
 * online, conta do pedido direto, mesa). O catalogo global `Permission` fica.
 *
 * NAO cobre (e lanca, de proposito, se existir): corrida de entrega com recibo
 * (`purgeDeliveryRunReceiptRevisionsForTest` antes), livro do repasse do canal
 * e disposicao do outbox, que sao so de acrescimo por gatilho.
 */
export async function purgeReadyClockWorld(
  prisma: PrismaService,
  tenantId: string,
) {
  await prisma.operationalAlert.deleteMany({ where: { tenantId } });
  await prisma.outboxEvent.deleteMany({ where: { tenantId } });
  await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
  await prisma.auditLog.deleteMany({ where: { tenantId } });
  // Dinheiro e loja online: o estorno aponta para a cobranca, a cobranca para
  // o ticket do link, o recebimento para a chave de idempotencia (RESTRICT).
  await prisma.refundIntent.deleteMany({ where: { tenantId } });
  await prisma.paymentCharge.deleteMany({ where: { tenantId } });
  await prisma.cashWalletEntry.deleteMany({ where: { tenantId } });
  await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
  await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
  await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
  await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
  // Producao: a baixa aponta para o insumo, a comanda para a praca e o item
  // para o produto (RESTRICT); o item da comanda cai com ela.
  await prisma.stockMovement.deleteMany({ where: { tenantId } });
  await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
  await prisma.orderItemModifier.deleteMany({ where: { tenantId } });
  await prisma.billItem.deleteMany({ where: { tenantId } });
  await prisma.bill.deleteMany({ where: { tenantId } });
  await prisma.orderItem.deleteMany({ where: { tenantId } });
  // Canal: o registro externo sai antes da conexao (a rodada de sync e
  // RESTRICT para ele), a licenca de producao tambem (RESTRICT).
  await prisma.channelOrderLink.deleteMany({ where: { tenantId } });
  await prisma.providerCommandJournal.deleteMany({ where: { tenantId } });
  await prisma.integrationExternalRecord.deleteMany({ where: { tenantId } });
  await prisma.integrationAuthorityPolicy.deleteMany({ where: { tenantId } });
  await prisma.integrationProductionGrant.deleteMany({ where: { tenantId } });
  await prisma.integrationConnection.deleteMany({ where: { tenantId } });
  await prisma.order.deleteMany({ where: { tenantId } });
  // Mesa: a sessao aponta para a mesa (RESTRICT) e a mesa para a sessao.
  await prisma.restaurantTable.updateMany({
    where: { tenantId },
    data: { currentSessionId: null },
  });
  await prisma.tableSessionEvent.deleteMany({ where: { tenantId } });
  await prisma.tableStatusHistory.deleteMany({ where: { tenantId } });
  await prisma.tableSession.deleteMany({ where: { tenantId } });
  await prisma.restaurantTable.deleteMany({ where: { tenantId } });
  await prisma.recipeItem.deleteMany({ where: { tenantId } });
  await prisma.recipe.deleteMany({ where: { tenantId } });
  await prisma.product.deleteMany({ where: { tenantId } });
  await prisma.category.deleteMany({ where: { tenantId } });
  await prisma.kitchenStation.deleteMany({ where: { tenantId } });
  await prisma.ingredient.deleteMany({ where: { tenantId } });
  await prisma.userRole.deleteMany({ where: { tenantId } });
  await prisma.user.deleteMany({ where: { tenantId } });
  await prisma.rolePermission.deleteMany({ where: { role: { tenantId } } });
  await prisma.role.deleteMany({ where: { tenantId } });
  await prisma.branchSettings.deleteMany({ where: { tenantId } });
  await prisma.branch.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
}
