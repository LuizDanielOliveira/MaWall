import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  CashRegisterStatus,
  KitchenTicketStatus,
  ShiftStatus,
  TableSessionStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { ShiftsService } from './shifts.service';

jest.setTimeout(60_000);

type AuditoriaRegistrada = {
  action: string;
  metadata?: { forced?: boolean; forceReason?: string | null };
};

/**
 * O FECHAMENTO DO TURNO CONTRA UM POSTGRES DE VERDADE.
 *
 * O spec de unidade prova a REGRA (o que bloqueia, o que o `force` custa). Este
 * prova o que so o banco pode provar: dois fechamentos disparados JUNTOS sobre
 * o mesmo turno. Ate 02/09/2026 os dois passavam pela guarda lida fora da
 * transacao e os dois gravavam — o segundo sobrescrevia `closedBy`/`closedAt` e
 * a auditoria ficava com duas linhas `shift.closed` para um turno so.
 *
 * Com a trava de linha mais o `updateMany` com `status: OPEN` no WHERE, um
 * ganha e o outro recebe "Este turno ja foi fechado.".
 */
describe('fechamento de turno com CAS sobre Postgres real', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let tenantId: string;
  /**
   * O duble REGISTRA em vez de a assercao ler `.mock`: `.mock.calls` de um
   * `jest.fn()` solto devolve `any`, e `any` conta no orcamento de lint.
   */
  const auditoria: AuditoriaRegistrada[] = [];
  const audit = {
    create: (entry: AuditoriaRegistrada) => {
      auditoria.push(entry);
      return Promise.resolve();
    },
    createWithin: () => Promise.resolve(),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: () => undefined,
    emitToSession: () => undefined,
  } as unknown as RealtimeService;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    auditoria.length = 0;
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Shift close tenant',
        slug: `shift-close-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.kitchenTicket.deleteMany({ where: { tenantId } });
      await prismaControl.kitchenStation.deleteMany({ where: { tenantId } });
      await prismaControl.order.deleteMany({ where: { tenantId } });
      await prismaControl.bill.deleteMany({ where: { tenantId } });
      await prismaControl.tableSession.deleteMany({ where: { tenantId } });
      await prismaControl.restaurantTable.deleteMany({ where: { tenantId } });
      await prismaControl.cashRegister.deleteMany({ where: { tenantId } });
      await prismaControl.shift.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti(
    'dois fechamentos concorrentes: um fecha, o outro e recusado',
    async () => {
      const branchId = await seedBranch(prismaControl, tenantId);
      const service = new ShiftsService(prisma, audit, realtime);
      const user = actor(tenantId, branchId);
      const shift = await prismaControl.shift.create({
        data: {
          tenantId,
          branchId,
          status: ShiftStatus.OPEN,
          openedBy: user.sub,
        },
      });

      const results = await Promise.allSettled([
        service.close(user, shift.id, {}),
        service.close(user, shift.id, {}),
      ]);

      const fechados = results.filter((entry) => entry.status === 'fulfilled');
      const recusados = results.filter((entry) => entry.status === 'rejected');
      expect(fechados).toHaveLength(1);
      expect(recusados).toHaveLength(1);
      expect(String(recusados[0].reason)).toContain(
        'Este turno já foi fechado.',
      );

      const stored = await prismaControl.shift.findUniqueOrThrow({
        where: { id: shift.id },
        select: { status: true, closedBy: true, closedAt: true },
      });
      expect(stored.status).toBe(ShiftStatus.CLOSED);
      expect(stored.closedBy).toBe(user.sub);
      // Uma transicao, uma linha de auditoria. A versao sem CAS gravava duas.
      expect(
        auditoria.filter((entry) => entry.action === 'shift.closed'),
      ).toHaveLength(1);
    },
  );

  ti(
    'mesa aberta, conta em aberto e comanda em producao seguram o turno',
    async () => {
      const branchId = await seedBranch(prismaControl, tenantId);
      const service = new ShiftsService(prisma, audit, realtime);
      const user = actor(tenantId, branchId);
      const shift = await prismaControl.shift.create({
        data: {
          tenantId,
          branchId,
          status: ShiftStatus.OPEN,
          openedBy: user.sub,
        },
      });
      const { tableSessionId } = await seedOpenSalon(
        prismaControl,
        tenantId,
        branchId,
      );

      await expect(service.close(user, shift.id, {})).rejects.toMatchObject({
        response: {
          code: 'SHIFT_CLOSE_BLOCKED',
          blockers: {
            openCashRegisters: 0,
            openTableSessions: 1,
            unsettledBills: 1,
            pendingKitchenTickets: 1,
            total: 3,
          },
        },
      });
      await expect(
        prismaControl.shift.findUniqueOrThrow({
          where: { id: shift.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: ShiftStatus.OPEN });

      // Sem motivo, o `force` tambem nao passa.
      await expect(
        service.close(user, shift.id, { force: true }),
      ).rejects.toMatchObject({
        response: { code: 'SHIFT_FORCE_REASON_REQUIRED' },
      });

      await service.close(user, shift.id, {
        force: true,
        forceReason: 'Queda de energia; salão evacuado pela Defesa Civil.',
      });
      const stored = await prismaControl.shift.findUniqueOrThrow({
        where: { id: shift.id },
        select: { status: true, note: true },
      });
      expect(stored.status).toBe(ShiftStatus.CLOSED);
      expect(stored.note).toContain('Queda de energia');
      const fechamento = auditoria.find(
        (entry) => entry.action === 'shift.closed',
      );
      expect(fechamento?.metadata?.forced).toBe(true);
      expect(fechamento?.metadata?.forceReason).toBe(
        'Queda de energia; salão evacuado pela Defesa Civil.',
      );
      expect(tableSessionId).toBeTruthy();
    },
  );

  /**
   * DINHEIRO EM ABERTO NAO SAI POR UM CLIQUE.
   *
   * Com `force` exposto no painel (03/09/2026), o caixa aberto precisa ser o
   * bloqueio que motivo nenhum derruba: fechar o turno por cima da gaveta
   * aberta e congelar o relatorio do dia sem ninguem ter contado o dinheiro.
   */
  ti('caixa aberto vinculado continua segurando o turno', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const service = new ShiftsService(prisma, audit, realtime);
    const user = actor(tenantId, branchId);
    const shift = await prismaControl.shift.create({
      data: {
        tenantId,
        branchId,
        status: ShiftStatus.OPEN,
        openedBy: user.sub,
      },
    });
    await prismaControl.cashRegister.create({
      data: {
        tenantId,
        branchId,
        shiftId: shift.id,
        name: 'Caixa 1',
        status: CashRegisterStatus.OPEN,
        openedBy: user.sub,
        openedAt: new Date(),
        openingAmountCents: 10_000,
      },
    });

    await expect(service.close(user, shift.id, {})).rejects.toMatchObject({
      response: {
        code: 'SHIFT_CLOSE_CASH_OPEN',
        blockers: {
          openCashRegisters: 1,
          openTableSessions: 0,
          unsettledBills: 0,
          pendingKitchenTickets: 0,
          total: 1,
        },
      },
    });

    // E o `force` COM motivo utilizavel tambem nao passa: caixa aberto saiu da
    // lista do que `force` derruba. O turno continua OPEN e nao ha auditoria.
    await expect(
      service.close(user, shift.id, {
        force: true,
        forceReason: 'Queda de energia; salão evacuado pela Defesa Civil.',
      }),
    ).rejects.toMatchObject({ response: { code: 'SHIFT_CLOSE_CASH_OPEN' } });
    await expect(
      prismaControl.shift.findUniqueOrThrow({
        where: { id: shift.id },
        select: { status: true, note: true },
      }),
    ).resolves.toEqual({ status: ShiftStatus.OPEN, note: null });
    expect(
      auditoria.filter((entry) => entry.action === 'shift.closed'),
    ).toHaveLength(0);
  });

  /**
   * O TURNO NAO PODE FICAR IMPOSSIVEL DE FECHAR PELO PAINEL.
   *
   * Toda sessao de mesa nasce com um Bill `OPEN` (table-sessions.service.ts) e
   * todo pedido de canal a receber nasce `PAYMENT_REQUESTED`
   * (integrations/channel-bill.ts). Enquanto `collectCloseBlockers` contava a
   * FILIAL INTEIRA sem janela, uma mesa esquecida ha tres dias e uma comanda
   * travada somavam bloqueios ETERNOS: nenhum turno futuro fechava, e fechar o
   * turno e o que congela o relatorio do dia. O painel nao tinha `force`.
   */
  ti('conta e comanda de ANTES do turno não seguram o fechamento', async () => {
    const branchId = await seedBranch(prismaControl, tenantId);
    const service = new ShiftsService(prisma, audit, realtime);
    const user = actor(tenantId, branchId);
    const tresDiasAtras = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await seedOpenSalon(prismaControl, tenantId, branchId, {
      criadoEm: tresDiasAtras,
      // Mesa ja fechada: o que sobra e exatamente a heranca que o turno de
      // hoje nao criou — a conta em aberto e a comanda travada de antes.
      sessionStatus: TableSessionStatus.CLOSED,
    });
    const shift = await prismaControl.shift.create({
      data: {
        tenantId,
        branchId,
        status: ShiftStatus.OPEN,
        openedBy: user.sub,
        openedAt: new Date(),
      },
    });

    await service.close(user, shift.id, {});

    const stored = await prismaControl.shift.findUniqueOrThrow({
      where: { id: shift.id },
      select: { status: true, note: true },
    });
    expect(stored.status).toBe(ShiftStatus.CLOSED);
    // Fechou SEM `force`: nada de motivo obrigatorio na nota.
    expect(stored.note).toBeNull();
    const fechamento = auditoria.find(
      (entry) => entry.action === 'shift.closed',
    );
    expect(fechamento?.metadata?.forced).toBe(false);
  });
});

async function seedBranch(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `shift-close-branch-${randomUUID()}`,
    },
  });
  return branchId;
}

/**
 * Uma mesa aberta, com conta em aberto e uma comanda ainda na cozinha.
 *
 * `criadoEm` existe para o caso da mesa VELHA: conta e comanda nascidas antes
 * de o turno abrir. `sessionStatus` fecha a sessao para isolar o que se quer
 * medir — mesa aberta bloqueia por conta propria, em qualquer janela.
 */
async function seedOpenSalon(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  options: { criadoEm?: Date; sessionStatus?: TableSessionStatus } = {},
) {
  const criadoEm = options.criadoEm;
  const table = await prisma.restaurantTable.create({
    data: {
      tenantId,
      branchId,
      code: `M-${randomUUID().slice(0, 6)}`,
      name: 'Mesa 12',
      capacity: 4,
    },
  });
  const sessionStatus = options.sessionStatus ?? TableSessionStatus.OPEN;
  const session = await prisma.tableSession.create({
    data: {
      tenantId,
      branchId,
      tableId: table.id,
      status: sessionStatus,
      openedBy: 'integration-actor',
      // `TableSession_status_timestamps_check` (migracao core_operational_
      // integrity) exige `closedAt` preenchido fora de OPEN: o banco recusa a
      // mesa fechada sem hora de fechamento.
      ...(sessionStatus === TableSessionStatus.OPEN
        ? {}
        : { closedAt: criadoEm ?? new Date() }),
      ...(criadoEm ? { openedAt: criadoEm, createdAt: criadoEm } : {}),
    },
  });
  await prisma.bill.create({
    data: {
      tenantId,
      branchId,
      tableSessionId: session.id,
      status: BillStatus.OPEN,
      ...(criadoEm ? { createdAt: criadoEm } : {}),
    },
  });
  const station = await prisma.kitchenStation.create({
    data: { tenantId, branchId, name: 'Cozinha' },
  });
  const order = await prisma.order.create({
    data: {
      tenantId,
      branchId,
      tableSessionId: session.id,
      createdBy: 'integration-actor',
      ...(criadoEm ? { createdAt: criadoEm } : {}),
    },
  });
  await prisma.kitchenTicket.create({
    data: {
      tenantId,
      branchId,
      orderId: order.id,
      kitchenStationId: station.id,
      status: KitchenTicketStatus.IN_PREPARATION,
      ...(criadoEm ? { createdAt: criadoEm } : {}),
    },
  });
  return { tableSessionId: session.id };
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'gerente@mawall.invalid',
    authVersion: 1,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: (key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    },
    getOrThrow: (key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    },
  } as unknown as ConfigService;
}
