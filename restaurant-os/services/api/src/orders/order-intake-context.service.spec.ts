import 'reflect-metadata';
import {
  BadRequestException,
  RequestMethod,
  ServiceUnavailableException,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import type { PrismaService } from '../database/prisma.service';
import {
  ORDER_INTAKE_FEATURES,
  OrderIntakeContextService,
} from './order-intake-context.service';
import { OrdersController } from './orders.controller';

/**
 * `GET /orders/intake-context` — o que o modal "Novo pedido" precisa saber,
 * com a permissao de quem LANCA pedido (`order.create`), sem `branch.manage`.
 *
 * O Prisma e um duble que registra cada consulta: alem da resposta, o spec
 * cobra que TODA leitura saiu com o tenant (e a filial) do ator no `where` —
 * a mesma regra que `check:tenant-query-scoping` cobra do texto.
 */
const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const USER = {
  sub: 'user-1',
  tenantId: TENANT,
  branchId: BRANCH,
  email: 'caixa@example.com',
} as JwtPayload;
/** Domingo, 08/11/2026, 09:00 em Sao Paulo (UTC-3). */
const NOW = new Date('2026-11-08T12:00:00.000Z');
const IN_40_MIN = new Date(NOW.getTime() + 40 * 60_000);
const AN_HOUR_AGO = new Date(NOW.getTime() - 60 * 60_000);

type World = {
  publicOrderingEnabled?: boolean;
  settings?: {
    publicStorePrepMinutesMin: number;
    publicStorePrepMinutesMax: number;
    publicStorePausedUntil: Date | null;
    mainStorePausedUntil: Date | null;
  } | null;
  windows?: Array<{ weekday: number; opensAt: string; closesAt: string }>;
  openShifts?: number;
  brands?: Array<{ id: string; name: string }>;
};

type Query = { model: string; op: string; where: Record<string, unknown> };

function prismaFor(world: World) {
  const queries: Query[] = [];
  const answer =
    <T>(model: string, op: string, result: T) =>
    (args: { where: Record<string, unknown> }) => {
      queries.push({ model, op, where: args.where });
      return Promise.resolve(result);
    };
  const settings =
    world.settings === undefined
      ? {
          publicStorePrepMinutesMin: 15,
          publicStorePrepMinutesMax: 35,
          publicStorePausedUntil: null,
          mainStorePausedUntil: null,
        }
      : world.settings;
  const prisma = {
    branch: {
      findFirst: answer('branch', 'findFirst', {
        publicOrderingEnabled: world.publicOrderingEnabled ?? true,
      }),
      findUnique: answer('branch', 'findUnique', {
        timezone: 'America/Sao_Paulo',
      }),
    },
    branchSettings: {
      findFirst: answer('branchSettings', 'findFirst', settings),
    },
    branchOpeningHours: {
      findMany: answer('branchOpeningHours', 'findMany', world.windows ?? []),
    },
    branchOpeningException: {
      findMany: answer('branchOpeningException', 'findMany', []),
    },
    shift: { count: answer('shift', 'count', world.openShifts ?? 1) },
    brand: {
      findMany: answer('brand', 'findMany', world.brands ?? []),
      findFirst: answer('brand', 'findFirst', null),
    },
  };
  return {
    service: new OrderIntakeContextService(prisma as unknown as PrismaService),
    prisma: prisma as unknown as PrismaService,
    queries,
  };
}

describe('OrderIntakeContextService', () => {
  it('announces the features this server version implements', async () => {
    const { service } = prismaFor({});
    const context = await service.read(USER, NOW);

    expect(context.features).toEqual([
      'item-notes',
      'delivery-note',
      // Ajustes do pedido (10/11/2026).
      'order-discount',
      'delivery-fee-override',
      'order-surcharge',
      'bill-service-adjust',
      'manager-approval',
    ]);
    expect(context.features).toEqual([...ORDER_INTAKE_FEATURES]);
  });

  it('anuncia as regras do desconto que o servidor usa (11/11/2026)', async () => {
    const { prisma } = prismaFor({
      settings: {
        publicStorePrepMinutesMin: 15,
        publicStorePrepMinutesMax: 35,
        publicStorePausedUntil: null,
        mainStorePausedUntil: null,
        allowDiscounts: false,
        defaultDiscountLimitPercent: 12.5,
      },
    });
    const service = new OrderIntakeContextService(prisma, {
      discountApprovalThresholdCents: () => 3_000,
    } as never);
    const context = await service.read(USER, NOW);

    expect(context).toMatchObject({
      allowDiscounts: false,
      defaultDiscountLimitPercent: 12.5,
      discountApprovalCents: 3_000,
    });
  });

  it('sem linha de configuracao: os padroes do schema e R$ 50', async () => {
    const { service } = prismaFor({ settings: null });
    const context = await service.read(USER, NOW);

    expect(context).toMatchObject({
      allowDiscounts: true,
      defaultDiscountLimitPercent: 20,
      discountApprovalCents: 5_000,
    });
  });

  it('returns the real brands and the prep minutes of the public store', async () => {
    const brands = [
      { id: 'brand-dom', name: 'Dom Vitorio' },
      { id: 'brand-sabor', name: 'Sabor que Vicia' },
    ];
    const { service } = prismaFor({ brands });
    const context = await service.read(USER, NOW);

    expect(context.brands).toEqual(brands);
    expect(context.prepMinutes).toEqual({ min: 15, max: 35 });
  });

  it('falls back to the schema prep defaults when the branch has no settings row', async () => {
    const { service } = prismaFor({ settings: null });
    const context = await service.read(USER, NOW);

    expect(context.prepMinutes).toEqual({ min: 20, max: 40 });
  });

  it('shows a running pause, and the store closed because of it', async () => {
    const { service } = prismaFor({
      settings: {
        publicStorePrepMinutesMin: 20,
        publicStorePrepMinutesMax: 40,
        publicStorePausedUntil: IN_40_MIN,
        mainStorePausedUntil: null,
      },
    });
    const context = await service.read(USER, NOW);

    expect(context.store).toEqual({
      paused: true,
      pausedUntil: IN_40_MIN.toISOString(),
      openNow: false,
    });
  });

  it('the main store pause counts too, so paused and openNow never disagree', async () => {
    const { service } = prismaFor({
      settings: {
        publicStorePrepMinutesMin: 20,
        publicStorePrepMinutesMax: 40,
        publicStorePausedUntil: null,
        mainStorePausedUntil: IN_40_MIN,
      },
    });
    const context = await service.read(USER, NOW);

    expect(context.store).toEqual({
      paused: true,
      pausedUntil: IN_40_MIN.toISOString(),
      openNow: false,
    });
  });

  it('an expired pause is no pause', async () => {
    const { service } = prismaFor({
      settings: {
        publicStorePrepMinutesMin: 20,
        publicStorePrepMinutesMax: 40,
        publicStorePausedUntil: AN_HOUR_AGO,
        mainStorePausedUntil: null,
      },
      openShifts: 1,
    });
    const context = await service.read(USER, NOW);

    expect(context.store).toEqual({
      paused: false,
      pausedUntil: null,
      openNow: true,
    });
  });

  it('closed by the opening hours, not by a pause', async () => {
    // Domingo so abre as 18:00; agora sao 09:00 em Sao Paulo.
    const { service } = prismaFor({
      windows: [{ weekday: 0, opensAt: '18:00', closesAt: '23:00' }],
    });
    const context = await service.read(USER, NOW);

    expect(context.store).toEqual({
      paused: false,
      pausedUntil: null,
      openNow: false,
    });
  });

  it('open inside the opening hours', async () => {
    const { service } = prismaFor({
      windows: [{ weekday: 0, opensAt: '08:00', closesAt: '14:00' }],
    });
    const context = await service.read(USER, NOW);

    expect(context.store).toEqual({
      paused: false,
      pausedUntil: null,
      openNow: true,
    });
  });

  it('a branch that does not sell online has no store, and pays no store queries', async () => {
    const { service, queries } = prismaFor({ publicOrderingEnabled: false });
    const context = await service.read(USER, NOW);

    expect(context.store).toBeNull();
    expect(queries.map((query) => query.model)).not.toContain(
      'branchOpeningHours',
    );
  });

  it('every query carries the tenant and the branch of the actor', async () => {
    const { service, queries } = prismaFor({});
    await service.read(USER, NOW);

    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) {
      const where = JSON.stringify(query.where);
      expect(where).toContain(TENANT);
      expect(where).toContain(BRANCH);
    }
  });

  it('refuses an actor without an active branch', async () => {
    const { service, queries } = prismaFor({});
    await expect(
      service.read({ ...USER, branchId: undefined } as JwtPayload, NOW),
    ).rejects.toThrow(BadRequestException);
    expect(queries).toHaveLength(0);
  });
});

describe('GET /orders/intake-context', () => {
  const prototype = OrdersController.prototype as unknown as Record<
    string,
    object
  >;

  it('is a GET that requires order.create, not branch.manage', () => {
    const handler = prototype.intakeContextOf;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('intake-context');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'order.create',
    ]);
  });

  it('is declared before GET /orders/:id, or Nest would read it as an order id', () => {
    const names = Object.getOwnPropertyNames(OrdersController.prototype);
    expect(names.indexOf('intakeContextOf')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('intakeContextOf')).toBeLessThan(
      names.indexOf('findOne'),
    );
  });

  const controllerWith = (intake?: OrderIntakeContextService) =>
    new OrdersController(
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      intake,
    );

  it('delegates to the service with the actor', async () => {
    const seen: JwtPayload[] = [];
    const intake = {
      read: (user: JwtPayload) => {
        seen.push(user);
        return Promise.resolve({ features: [] });
      },
    } as unknown as OrderIntakeContextService;

    await expect(controllerWith(intake).intakeContextOf(USER)).resolves.toEqual(
      { features: [] },
    );
    expect(seen).toEqual([USER]);
  });

  it('answers 503 when the service is missing, never an empty context', () => {
    expect(() => controllerWith(undefined).intakeContextOf(USER)).toThrow(
      ServiceUnavailableException,
    );
  });

  it('answers 400 without an active branch', () => {
    expect(() =>
      controllerWith(undefined).intakeContextOf({
        ...USER,
        branchId: undefined,
      } as JwtPayload),
    ).toThrow(BadRequestException);
  });
});
