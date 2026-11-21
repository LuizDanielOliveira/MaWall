import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { UpdateBranchSettingsDto } from './dto/update-branch-settings.dto';
import { SettingsService } from './settings.service';

/**
 * PUSH NO PATCH DA FILIAL (20/11/2026, app do dono S4).
 *
 * A gravidade minima e o silencio noturno do push ja eram lidos pelo envio
 * (`alert-delivery.service.ts`) e nenhuma rota os gravava. Aqui, sem banco:
 * o corpo passa pela MESMA ValidationPipe do bootstrap (400 na fronteira, e
 * nunca 500 no Prisma), o valor e o null chegam ao `update` como vieram, a
 * ausencia nao vira coluna e a auditoria leva antes/depois como os vizinhos.
 * Que o Postgres aceita o null nas duas colunas `Int?` so o banco prova: isso
 * fica no spec de integracao (`alert-push-settings.integration.spec.ts`).
 */

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

/** A linha gravada hoje: silencio 22h-7h e gravidade WARNING. */
const LINHA = {
  id: 'settings-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
  allowDiscounts: true,
  alertDeliveryMinSeverity: 'WARNING',
  alertQuietHoursStart: 22 * 60,
  alertQuietHoursEnd: 7 * 60,
};

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

/** O corpo como o controller o recebe: pela pipe do `api.bootstrap.ts`. */
async function corpo(body: Record<string, unknown>) {
  return (await pipe.transform(body, {
    type: 'body',
    metatype: UpdateBranchSettingsDto,
  })) as UpdateBranchSettingsDto;
}

function montar() {
  const update = jest
    .fn()
    .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...LINHA, ...data }),
    );
  const tx = {
    branchSettings: {
      findUnique: jest.fn().mockResolvedValue(LINHA),
      findUniqueOrThrow: jest.fn().mockResolvedValue(LINHA),
      update,
    },
    branch: { update: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([
      {
        id: 'branch-1',
        tenantId: 'tenant-1',
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      },
    ]),
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
    branchSettings: { upsert: jest.fn().mockResolvedValue(LINHA) },
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'branch-1',
        tenantId: 'tenant-1',
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      }),
    },
  };
  const createWithin = jest.fn().mockResolvedValue({});
  const emitToBranch = jest.fn();
  const service = new SettingsService(
    prisma as unknown as PrismaService,
    { createWithin } as unknown as AuditLogService,
    { emitToBranch } as unknown as RealtimeService,
  );
  /** O `data` que chegou ao update da linha (o que o Prisma gravaria). */
  const gravado = () =>
    (update.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;
  const auditoria = () =>
    (
      createWithin.mock.calls[0] as [
        unknown,
        {
          before: Record<string, unknown>;
          after: Record<string, unknown>;
          metadata: { changedFields: string[] };
        },
      ]
    )[1];
  return { service, prisma, update, createWithin, gravado, auditoria };
}

describe('PATCH /settings/branch: gravidade minima e silencio do push', () => {
  it('grava os tres valores validos e a auditoria leva antes e depois so deles', async () => {
    const h = montar();
    const dto = await corpo({
      alertDeliveryMinSeverity: 'INFO',
      alertQuietHoursStart: 23 * 60,
      alertQuietHoursEnd: 6 * 60,
    });
    const result = await h.service.updateBranchSettings(USER, dto);
    expect(h.gravado()).toMatchObject({
      alertDeliveryMinSeverity: 'INFO',
      alertQuietHoursStart: 1380,
      alertQuietHoursEnd: 360,
    });
    expect(h.auditoria()).toMatchObject({
      before: {
        alertDeliveryMinSeverity: 'WARNING',
        alertQuietHoursStart: 1320,
        alertQuietHoursEnd: 420,
      },
      after: {
        alertDeliveryMinSeverity: 'INFO',
        alertQuietHoursStart: 1380,
        alertQuietHoursEnd: 360,
      },
      metadata: {
        changedFields: [
          'alertDeliveryMinSeverity',
          'alertQuietHoursStart',
          'alertQuietHoursEnd',
        ],
      },
    });
    // A resposta do PATCH e a linha nova: a tela le o estado dali.
    expect(result).toMatchObject({
      alertDeliveryMinSeverity: 'INFO',
      alertQuietHoursStart: 1380,
      alertQuietHoursEnd: 360,
    });
  });

  it('null nos dois desliga o silencio: o null chega ao update (nao e descartado como ausente)', async () => {
    const h = montar();
    const dto = await corpo({
      alertQuietHoursStart: null,
      alertQuietHoursEnd: null,
    });
    await h.service.updateBranchSettings(USER, dto);
    const data = h.gravado();
    expect(data.alertQuietHoursStart).toBeNull();
    expect(data.alertQuietHoursEnd).toBeNull();
    // A gravidade nao veio: nao vira coluna.
    expect('alertDeliveryMinSeverity' in data).toBe(false);
    expect(h.auditoria()).toMatchObject({
      before: { alertQuietHoursStart: 1320, alertQuietHoursEnd: 420 },
      after: { alertQuietHoursStart: null, alertQuietHoursEnd: null },
    });
  });

  it('ausentes nao mudam nada: o PATCH de outro campo nao toca as tres colunas', async () => {
    const h = montar();
    await h.service.updateBranchSettings(
      USER,
      await corpo({ allowDiscounts: false }),
    );
    const data = h.gravado();
    expect(data.allowDiscounts).toBe(false);
    expect(
      [
        'alertDeliveryMinSeverity',
        'alertQuietHoursStart',
        'alertQuietHoursEnd',
      ].filter((key) => key in data),
    ).toEqual([]);
    expect(h.auditoria().metadata).toEqual({
      changedFields: ['allowDiscounts'],
    });
  });

  it.each([
    [{ alertDeliveryMinSeverity: 'URGENT' }, 'gravidade inventada'],
    [{ alertDeliveryMinSeverity: null }, 'gravidade null (coluna NOT NULL)'],
    [
      { alertQuietHoursStart: 1440, alertQuietHoursEnd: 420 },
      'minuto fora do dia',
    ],
    [
      { alertQuietHoursStart: '22:00', alertQuietHoursEnd: '07:00' },
      'hora em texto',
    ],
    [{ alertQuietHoursStart: 1320 }, 'so o inicio, sem o fim'],
    [{ alertQuietHoursStart: 1320, alertQuietHoursEnd: null }, 'par meio nulo'],
  ])(
    'recusa %p com 400 na pipe, antes de abrir transacao (%s)',
    async (body) => {
      const h = montar();
      await expect(corpo(body)).rejects.toBeInstanceOf(BadRequestException);
      expect(h.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('a leitura (GET /settings/branch) devolve os tres campos: a linha inteira, sem select que os corte', async () => {
    const h = montar();
    const row = await h.service.getBranchSettings(USER);
    // Sem `select` no upsert, o Prisma devolve todas as colunas; um select
    // futuro que esquecesse o push quebraria aqui.
    const [args] = h.prisma.branchSettings.upsert.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect('select' in args).toBe(false);
    expect({
      alertDeliveryMinSeverity: row.alertDeliveryMinSeverity,
      alertQuietHoursStart: row.alertQuietHoursStart,
      alertQuietHoursEnd: row.alertQuietHoursEnd,
    }).toEqual({
      alertDeliveryMinSeverity: 'WARNING',
      alertQuietHoursStart: 1320,
      alertQuietHoursEnd: 420,
    });
  });
});
