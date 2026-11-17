import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { StationType } from '@prisma/client';
import { Client } from 'pg';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import {
  READY_CLOCK_DEFAULTS,
  readyClockConfigOf,
} from '../kitchen/ready-clock';
import { StorefrontAdminService } from '../public-store/storefront-admin.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { SettingsService } from './settings.service';
import type { UpdateBranchSettingsDto } from './dto/update-branch-settings.dto';

jest.setTimeout(90_000);

/**
 * PRONTO PELO TEMPO: A CONFIGURACAO DA FILIAL CONTRA O POSTGRES DE VERDADE
 * (15/11/2026).
 *
 * Prova, no banco migrado:
 *  - a linha da filial nasce com os padroes do relogio, e o padrao mora no
 *    BANCO (o binario antigo cria linha sem conhecer as colunas);
 *  - o PATCH audita so os campos enviados e avisa a cozinha
 *    (`kitchen.ready_clock.updated`) so quando um dos quatro campos do relogio
 *    MUDA; o `settings.updated` continua saindo como antes;
 *  - as CHECKs recusam valor fora do vocabulario mesmo por SQL cru (23514), e a
 *    da comanda nasce NOT VALID;
 *  - a Loja com a faixa de preparo ou a folga da rua nova tambem avisa.
 */
describe('pronto pelo tempo: configuracao da filial (integracao)', () => {
  const harness = new TenantIntegrationHarness();
  const tenantId = randomUUID();
  const scoped = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  const emitToBranch = jest.fn();
  const realtime = { emitToBranch } as unknown as RealtimeService;
  let prisma: PrismaService;
  let db: Client;
  let branchId: string;
  let settings: SettingsService;

  const actor = (): JwtPayload => ({
    sub: 'pronto-config-fixture',
    tenantId,
    branchId,
    email: 'pronto-config@mawall.invalid',
  });

  /** Os avisos `kitchen.ready_clock.updated` emitidos desde o ultimo limpar. */
  const readyClockEvents = () =>
    emitToBranch.mock.calls
      .filter(([, , event]) => event === 'kitchen.ready_clock.updated')
      .map(([eventTenant, eventBranch, , payload]) => {
        expect([eventTenant, eventBranch]).toEqual([tenantId, branchId]);
        return payload as { changedFields: string[] };
      });

  const settingsEvents = () =>
    emitToBranch.mock.calls
      .filter(([, , event]) => event === 'settings.updated')
      .map(([, , , payload]) => payload as { changedFields: string[] });

  /** Roda o PATCH e devolve a auditoria NOVA que ele gravou (uma so). */
  async function patch(dto: UpdateBranchSettingsDto) {
    const where = { tenantId, branchId, action: 'settings.branch.updated' };
    const seen = new Set(
      (await prisma.auditLog.findMany({ where, select: { id: true } })).map(
        (row) => row.id,
      ),
    );
    emitToBranch.mockClear();
    await settings.updateBranchSettings(actor(), dto);
    const audits = (await prisma.auditLog.findMany({ where })).filter(
      (row) => !seen.has(row.id),
    );
    expect(audits).toHaveLength(1);
    return audits[0];
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 4 }),
    );
    await prisma.$connect();
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    await db.query('SET search_path TO public');

    settings = new SettingsService(
      prisma,
      new AuditLogService(prisma),
      realtime,
    );
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Pronto pelo tempo',
        slug: `pronto-config-${tenantId}`,
      },
    });
    await scoped.runInTenant(async () => {
      branchId = (
        await prisma.branch.create({
          data: {
            tenantId,
            name: 'Filial do relogio',
            slug: `pronto-config-${randomUUID()}`,
            timezone: 'America/Sao_Paulo',
            currency: 'BRL',
            locale: 'pt-BR',
          },
        })
      ).id;
    });
  });

  beforeEach(() => emitToBranch.mockClear());

  afterAll(async () => {
    if (!prisma) return;
    try {
      await harness.tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Limpar a fixture do pronto pelo tempo no banco descartavel',
        },
        async () => {
          await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
          await prisma.order.deleteMany({ where: { tenantId } });
          await prisma.kitchenStation.deleteMany({ where: { tenantId } });
          await prisma.auditLog.deleteMany({ where: { tenantId } });
          await prisma.branchSettings.deleteMany({ where: { tenantId } });
          await prisma.branch.deleteMany({ where: { tenantId } });
          await prisma.tenant.deleteMany({ where: { id: tenantId } });
        },
      );
    } finally {
      await db?.end();
      await prisma.onModuleDestroy();
    }
  });

  ti('a linha da filial nasce com os padroes do relogio', async () => {
    const missing = await prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
    });
    expect(missing).toBeNull();
    // Filial sem linha: o relogio le os padroes sem gravar nada.
    expect(readyClockConfigOf(missing)).toEqual({ ...READY_CLOCK_DEFAULTS });

    const row = await settings.getBranchSettings(actor());
    expect({
      readyAuthority: row.readyAuthority,
      readyClockCounter: row.readyClockCounter,
      readyOverdueAlert: row.readyOverdueAlert,
    }).toEqual({
      readyAuthority: 'KITCHEN_SCREEN',
      readyClockCounter: false,
      readyOverdueAlert: 'AT_DEADLINE',
    });
    expect(readyClockConfigOf(row)).toEqual({ ...READY_CLOCK_DEFAULTS });
    expect(emitToBranch).not.toHaveBeenCalled();

    // O padrao mora no banco: o binario de antes cria a linha sem citar as
    // colunas novas, e ela precisa nascer valida.
    const defaults = await db.query<{ column: string; value: string }>(
      `SELECT column_name AS "column", column_default AS "value"
         FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'BranchSettings'
          AND column_name IN ('readyAuthority', 'readyClockCounter', 'readyOverdueAlert')
        ORDER BY column_name`,
    );
    expect(defaults.rows).toEqual([
      { column: 'readyAuthority', value: "'KITCHEN_SCREEN'::text" },
      { column: 'readyClockCounter', value: 'false' },
      { column: 'readyOverdueAlert', value: "'AT_DEADLINE'::text" },
    ]);
  });

  ti(
    'o PATCH audita so os campos enviados e avisa a cozinha quando o modo muda',
    async () => {
      const audit = await patch({ readyAuthority: 'TIME_CONFIRM' });
      expect(audit.before).toEqual({ readyAuthority: 'KITCHEN_SCREEN' });
      expect(audit.after).toEqual({ readyAuthority: 'TIME_CONFIRM' });
      expect(audit.metadata).toEqual({ changedFields: ['readyAuthority'] });
      expect(emitToBranch.mock.calls).toEqual([
        [
          tenantId,
          branchId,
          'settings.updated',
          { changedFields: ['readyAuthority'] },
        ],
        [
          tenantId,
          branchId,
          'kitchen.ready_clock.updated',
          { changedFields: ['readyAuthority'] },
        ],
      ]);
    },
  );

  ti('cada um dos quatro campos do relogio avisa a cozinha', async () => {
    const cases: Array<[UpdateBranchSettingsDto, string]> = [
      [{ readyClockCounter: true }, 'readyClockCounter'],
      [{ readyOverdueAlert: 'AFTER_10' }, 'readyOverdueAlert'],
      [{ lateOrderThresholdMinutes: 25 }, 'lateOrderThresholdMinutes'],
      [{ readyAuthority: 'KITCHEN_SCREEN' }, 'readyAuthority'],
    ];
    for (const [dto, field] of cases) {
      const audit = await patch(dto);
      expect({ field, metadata: audit.metadata }).toEqual({
        field,
        metadata: { changedFields: [field] },
      });
      expect({ field, ready: readyClockEvents() }).toEqual({
        field,
        ready: [{ changedFields: [field] }],
      });
      expect({ field, settings: settingsEvents() }).toEqual({
        field,
        settings: [{ changedFields: [field] }],
      });
    }
    const row = await prisma.branchSettings.findFirstOrThrow({
      where: { tenantId, branchId },
    });
    expect({
      readyAuthority: row.readyAuthority,
      readyClockCounter: row.readyClockCounter,
      readyOverdueAlert: row.readyOverdueAlert,
      lateOrderThresholdMinutes: row.lateOrderThresholdMinutes,
    }).toEqual({
      readyAuthority: 'KITCHEN_SCREEN',
      readyClockCounter: true,
      readyOverdueAlert: 'AFTER_10',
      lateOrderThresholdMinutes: 25,
    });
  });

  ti(
    'campo de fora do relogio, ou o mesmo valor de novo, nao avisa a cozinha',
    async () => {
      await patch({ allowDiscounts: false });
      expect(readyClockEvents()).toEqual([]);
      expect(settingsEvents()).toEqual([{ changedFields: ['allowDiscounts'] }]);

      const same = await patch({ readyOverdueAlert: 'AFTER_10' });
      expect(same.before).toEqual({ readyOverdueAlert: 'AFTER_10' });
      expect(same.after).toEqual({ readyOverdueAlert: 'AFTER_10' });
      expect(readyClockEvents()).toEqual([]);
      expect(settingsEvents()).toEqual([
        { changedFields: ['readyOverdueAlert'] },
      ]);

      // Mistura: so o campo do relogio que MUDOU vai no aviso da cozinha.
      await patch({
        allowDiscounts: true,
        readyOverdueAlert: 'AFTER_10',
        readyAuthority: 'TIME_CONFIRM',
      });
      expect(readyClockEvents()).toEqual([
        { changedFields: ['readyAuthority'] },
      ]);
    },
  );

  ti(
    'o banco recusa valor fora do vocabulario mesmo por SQL cru (23514)',
    async () => {
      for (const [column, constraint] of [
        ['readyAuthority', 'BranchSettings_readyAuthority_check'],
        ['readyOverdueAlert', 'BranchSettings_readyOverdueAlert_check'],
      ] as const) {
        const error = await refused(
          db.query(
            `UPDATE "BranchSettings" SET "${column}" = 'X' WHERE "tenantId" = $1 AND "branchId" = $2`,
            [tenantId, branchId],
          ),
        );
        expect({ column, ...error }).toEqual({
          column,
          code: '23514',
          constraint,
        });
      }

      const station = await prisma.kitchenStation.create({
        data: {
          tenantId,
          branchId,
          name: 'Cozinha do relogio',
          type: StationType.KITCHEN,
        },
      });
      const order = await prisma.order.create({
        data: { tenantId, branchId, createdBy: actor().sub },
      });
      const ticket = await prisma.kitchenTicket.create({
        data: {
          tenantId,
          branchId,
          orderId: order.id,
          kitchenStationId: station.id,
        },
      });
      const refusedTicket: Array<[string, string]> = [
        ['readyHow fora do vocabulario', `"readyHow" = 'X'`],
        ['deve estar pronta sem prazo', `"readyDueAt" = now()`],
        ['prazo sem deve estar pronta', `"readyDeadlineAt" = now()`],
        ['+5 sem a origem do desfazer', `"readySnoozedAt" = now()`],
        ['origem do desfazer sem o +5', `"readySnoozedFromAt" = now()`],
      ];
      for (const [name, assignment] of refusedTicket) {
        const error = await refused(
          db.query(
            `UPDATE "KitchenTicket" SET ${assignment} WHERE "tenantId" = $1 AND "id" = $2`,
            [tenantId, ticket.id],
          ),
        );
        expect({ name, ...error }).toEqual({
          name,
          code: '23514',
          constraint: 'KitchenTicket_readyClock_check',
        });
      }
      const accepted = await db.query(
        `UPDATE "KitchenTicket"
          SET "readyDueAt" = now(),
              "readyDeadlineAt" = now() + interval '20 minutes',
              "readyHow" = 'EARLY',
              "readySnoozedAt" = now(),
              "readySnoozedFromAt" = now()
        WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantId, ticket.id],
      );
      expect(accepted.rowCount).toBe(1);

      // A da comanda nasce NOT VALID (sem varrer a tabela no deploy); as da
      // filial nascem validadas.
      const constraints = await db.query<{ name: string; validated: boolean }>(
        `SELECT conname AS "name", convalidated AS "validated"
         FROM pg_constraint
        WHERE conname IN (
          'BranchSettings_readyAuthority_check',
          'BranchSettings_readyOverdueAlert_check',
          'KitchenTicket_readyClock_check'
        )
        ORDER BY conname`,
      );
      expect(constraints.rows).toEqual([
        { name: 'BranchSettings_readyAuthority_check', validated: true },
        { name: 'BranchSettings_readyOverdueAlert_check', validated: true },
        { name: 'KitchenTicket_readyClock_check', validated: false },
      ]);
    },
  );

  ti(
    'a Loja com a faixa de preparo ou a folga da rua nova avisa a cozinha',
    async () => {
      const storefront = new StorefrontAdminService(
        prisma,
        new AuditLogService(prisma),
        {} as never,
        {
          snapshot: jest.fn().mockResolvedValue({
            limit: 0,
            used: 0,
            remaining: null,
            resetInSeconds: 0,
          }),
        } as never,
        {
          summary: jest.fn().mockResolvedValue({
            windowHours: 24,
            visits: 0,
            orders: 0,
            conversionPercent: null,
          }),
        } as never,
        undefined,
        undefined,
        undefined,
        realtime,
      );

      await storefront.update(actor(), {
        prepMinutesMin: 30,
        prepMinutesMax: 50,
      });
      expect(readyClockEvents()).toEqual([
        {
          changedFields: [
            'publicStorePrepMinutesMin',
            'publicStorePrepMinutesMax',
          ],
        },
      ]);

      emitToBranch.mockClear();
      await storefront.update(actor(), {
        prepMinutesMin: 30,
        deliveryExtraMinutes: 10,
      });
      expect(readyClockEvents()).toEqual([
        { changedFields: ['publicDeliveryExtraMinutes'] },
      ]);

      emitToBranch.mockClear();
      await storefront.update(actor(), { notice: 'Aviso de teste' });
      await storefront.update(actor(), { prepMinutesMax: 50 });
      expect(readyClockEvents()).toEqual([]);

      const row = await prisma.branchSettings.findFirstOrThrow({
        where: { tenantId, branchId },
        select: {
          publicStorePrepMinutesMin: true,
          publicStorePrepMinutesMax: true,
          publicDeliveryExtraMinutes: true,
        },
      });
      expect(row).toEqual({
        publicStorePrepMinutesMin: 30,
        publicStorePrepMinutesMax: 50,
        publicDeliveryExtraMinutes: 10,
      });
    },
  );

  /** A Loja como o modulo a monta, com o tempo real de teste. */
  const newStorefront = () =>
    new StorefrontAdminService(
      prisma,
      new AuditLogService(prisma),
      {} as never,
      {
        snapshot: jest.fn().mockResolvedValue({
          limit: 0,
          used: 0,
          remaining: null,
          resetInSeconds: 0,
        }),
      } as never,
      {
        summary: jest.fn().mockResolvedValue({
          windowHours: 24,
          visits: 0,
          orders: 0,
          conversionPercent: null,
        }),
      } as never,
      undefined,
      undefined,
      undefined,
      realtime,
    );

  /** Um comando como o interceptor o roda: uma transacao so, rollback junto. */
  const asCommand = <T>(handler: () => Promise<T>) =>
    prisma.$transaction((tx) => prisma.runWithTransaction(tx, handler, []), {
      timeout: 20_000,
    });

  /**
   * Comandos AO MESMO TEMPO, cada um como o `HttpIdempotencyInterceptor` o
   * roda (16/11/2026, H3b-1): o recibo `IdempotencyKey` nasce na MESMA
   * transacao, antes do handler, e tem FK (tenantId, branchId) para Branch,
   * entao segura FOR KEY SHARE na linha da filial ate o commit. Aqui o mesmo
   * lock vem do SELECT, e nenhum comando segue antes de todos o terem.
   */
  async function concurrentCommands(handlers: Array<() => Promise<unknown>>) {
    let arrived = 0;
    let release!: () => void;
    const together = new Promise<void>((resolve) => (release = resolve));
    const results = await Promise.allSettled(
      handlers.map((handler) =>
        prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`
              SELECT 1 FROM "Branch"
              WHERE "tenantId" = ${tenantId} AND "id" = ${branchId}
              FOR KEY SHARE`;
            arrived += 1;
            if (arrived === handlers.length) release();
            await together;
            return prisma.runWithTransaction(tx, handler, []);
          },
          { timeout: 20_000 },
        ),
      ),
    );
    return results.map((result) => {
      if (result.status === 'fulfilled') return 'ok';
      const error = result.reason as {
        code?: string;
        meta?: { code?: string };
        message?: string;
      };
      return `${error.code ?? ''}/${error.meta?.code ?? ''} ${String(error.message).slice(0, 160)}`;
    });
  }

  ti(
    'H3b-1: dois PATCH ao mesmo tempo, cada um com o seu recibo, terminam os dois',
    async () => {
      expect(
        await concurrentCommands([
          () =>
            settings.updateBranchSettings(actor(), {
              readyAuthority: 'TIME_CONFIRM',
            }),
          () =>
            settings.updateBranchSettings(actor(), {
              readyOverdueAlert: 'AFTER_10',
            }),
        ]),
      ).toEqual(['ok', 'ok']);
      expect(
        await prisma.branchSettings.findFirstOrThrow({
          where: { tenantId, branchId },
          select: { readyAuthority: true, readyOverdueAlert: true },
        }),
      ).toEqual({
        readyAuthority: 'TIME_CONFIRM',
        readyOverdueAlert: 'AFTER_10',
      });
    },
  );

  ti(
    'H3b-1: PATCH da filial e PUT da Loja (faixa e identidade) ao mesmo tempo terminam os dois',
    async () => {
      const storefront = newStorefront();
      expect(
        await concurrentCommands([
          () =>
            settings.updateBranchSettings(actor(), {
              readyOverdueAlert: 'AFTER_5',
            }),
          () =>
            storefront.update(actor(), {
              description: 'Faixa e identidade juntas',
              prepMinutesMin: 25,
              prepMinutesMax: 45,
            }),
        ]),
      ).toEqual(['ok', 'ok']);
      expect(
        await prisma.branchSettings.findFirstOrThrow({
          where: { tenantId, branchId },
          select: {
            readyOverdueAlert: true,
            publicStorePrepMinutesMin: true,
            publicStorePrepMinutesMax: true,
          },
        }),
      ).toEqual({
        readyOverdueAlert: 'AFTER_5',
        publicStorePrepMinutesMin: 25,
        publicStorePrepMinutesMax: 45,
      });
    },
  );

  ti(
    'H3b-1: o PUT da Loja espera a linha de BranchSettings antes de tocar a Branch',
    async () => {
      const holder = await rawClient();
      const probe = await rawClient();
      let put: Promise<unknown> = Promise.resolve('nao comecou');
      let blocked = false;
      let branchRow = 'nao medido';
      try {
        await holder.query('BEGIN');
        await holder.query(
          `SELECT 1 FROM "BranchSettings"
            WHERE "tenantId" = $1 AND "branchId" = $2 FOR UPDATE`,
          [tenantId, branchId],
        );
        const holderPid = (
          await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
        ).rows[0].pid;
        put = asCommand(() =>
          newStorefront().update(actor(), {
            description: 'Ordem das travas',
            prepMinutesMin: 30,
            prepMinutesMax: 50,
          }),
        ).then(
          () => 'ok',
          (error: unknown) => String((error as Error)?.message),
        );
        const deadline = Date.now() + 10_000;
        while (!blocked && Date.now() < deadline) {
          blocked = (
            await probe.query<{ blocked: boolean }>(
              `SELECT EXISTS (
                 SELECT 1 FROM pg_stat_activity
                  WHERE datname = current_database()
                    AND $1 = ANY(pg_blocking_pids(pid))
               ) AS blocked`,
              [holderPid],
            )
          ).rows[0].blocked;
          if (!blocked) await new Promise((resolve) => setTimeout(resolve, 20));
        }
        // Parado na linha de BranchSettings, o PUT nao pode segurar a Branch:
        // um PATCH que ja tem a linha e quer a Branch fecharia o ciclo (40P01).
        await probe.query('BEGIN');
        branchRow = await probe
          .query(
            `SELECT 1 FROM "Branch"
              WHERE "tenantId" = $1 AND "id" = $2 FOR NO KEY UPDATE NOWAIT`,
            [tenantId, branchId],
          )
          .then(
            () => 'livre',
            (error: { code?: string }) => `presa (${error.code ?? '?'})`,
          );
        await probe.query('ROLLBACK');
      } finally {
        await holder.query('ROLLBACK').catch(() => undefined);
        const outcome = await put;
        await holder.end();
        await probe.end();
        expect({ blocked, branchRow, outcome }).toEqual({
          blocked: true,
          branchRow: 'livre',
          outcome: 'ok',
        });
      }
    },
  );

  ti(
    'H3b-3: a faixa com um campo so vale contra o gravado, e a filial sem linha contra o padrao',
    async () => {
      const storefront = newStorefront();
      const update = (
        user: JwtPayload,
        body: Parameters<StorefrontAdminService['update']>[1],
      ) => asCommand(() => storefront.update(user, body));
      const band = (id: string) =>
        prisma.branchSettings.findFirst({
          where: { tenantId, branchId: id },
          select: {
            publicStorePrepMinutesMin: true,
            publicStorePrepMinutesMax: true,
          },
        });
      const inverted = 'O tempo minimo nao pode ser maior que o maximo';

      await update(actor(), { prepMinutesMin: 20, prepMinutesMax: 40 });
      await expect(update(actor(), { prepMinutesMin: 90 })).rejects.toThrow(
        inverted,
      );
      await expect(update(actor(), { prepMinutesMax: 5 })).rejects.toThrow(
        inverted,
      );
      expect(await band(branchId)).toEqual({
        publicStorePrepMinutesMin: 20,
        publicStorePrepMinutesMax: 40,
      });
      await update(actor(), { prepMinutesMax: 60 });
      await update(actor(), { prepMinutesMin: 60 });
      expect(await band(branchId)).toEqual({
        publicStorePrepMinutesMin: 60,
        publicStorePrepMinutesMax: 60,
      });

      // Filial sem linha: o minimo que vale e o padrao do schema (20).
      const bare = (
        await prisma.branch.create({
          data: {
            tenantId,
            name: 'Filial sem configuracao',
            slug: `pronto-config-${randomUUID()}`,
            timezone: 'America/Sao_Paulo',
            currency: 'BRL',
            locale: 'pt-BR',
          },
        })
      ).id;
      await expect(
        update({ ...actor(), branchId: bare }, { prepMinutesMax: 10 }),
      ).rejects.toThrow(inverted);
      expect(await band(bare)).toBeNull();
    },
  );
});

/** Conexao crua, fora do pool do Prisma, para segurar e sondar travas. */
async function rawClient(): Promise<Client> {
  const url = new URL(process.env.DATABASE_URL ?? '');
  url.searchParams.delete('schema');
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  await client.query('SET search_path TO public');
  return client;
}

async function refused(
  promise: Promise<unknown>,
): Promise<{ code: string; constraint: string }> {
  try {
    await promise;
  } catch (error) {
    const pg = error as { code?: string; constraint?: string };
    return { code: pg.code ?? '', constraint: pg.constraint ?? '' };
  }
  throw new Error('a escrita deveria ter sido recusada');
}
