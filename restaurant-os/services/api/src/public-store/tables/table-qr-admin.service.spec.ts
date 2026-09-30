import { createHash } from 'node:crypto';
import type { JwtPayload } from '../../auth/auth.types';
import { REQUIRE_IDEMPOTENCY } from '../../domain-events/require-idempotency.decorator';
import { SKIP_HTTP_IDEMPOTENCY } from '../../domain-events/skip-http-idempotency.decorator';
import { TABLE_TOKEN_SHAPE } from '../public-branches.service';
import { TableQrAdminController } from './table-qr-admin.controller';
import { TableQrAdminService } from './table-qr-admin.service';

/**
 * O QR DA MESA, LADO DO DONO (Loja App v5, §2.6 / S-24).
 *
 * O que este arquivo prova:
 *
 *   1. o token nasce aleatorio, no alfabeto que a leitura publica aceita, e
 *      volta EM CLARO uma vez — no banco e na auditoria fica so o SHA-256;
 *   2. emitir de novo ROTACIONA: o QR ativo anterior e desativado com
 *      `rotatedAt`, na mesma transacao do novo;
 *   3. mesa de outra filial/tenant e 404, sem escrita;
 *   4. a lista devolve HASHES e nunca um token;
 *   5. toda consulta carrega `tenantId` E `branchId` literais;
 *   6. a emissao TRAVA a mesa antes de rotacionar (duplo clique = um QR so), e
 *      a rota nao tem recibo HTTP (`ONE_TIME_SECRET`) — revisao da onda 1c,
 *      M1/m1. A prova de que nenhum recibo carrega o token, atravessando o
 *      interceptor real, esta em `table-qr.integration.spec.ts`.
 */

const DONO: JwtPayload = {
  sub: 'dono-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@loja.tld',
};

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function servico(
  opcoes: { mesa?: boolean; ativosAntes?: number; travaAcha?: boolean } = {},
) {
  const escritas: Array<{ op: string; args: Record<string, unknown> }> = [];
  const leituras: Array<{ modelo: string; where: Record<string, unknown> }> =
    [];
  const auditorias: Array<Record<string, unknown>> = [];

  const tx = {
    // `lockRestaurantTableForUpdate` = `SELECT ... FOR UPDATE` cru.
    $queryRaw: jest.fn().mockImplementation((sql: { values?: unknown[] }) => {
      escritas.push({ op: 'lock', args: { values: sql.values ?? [] } });
      return (opcoes.travaAcha ?? true) ? [{ id: 'mesa-12' }] : [];
    }),
    tableQrToken: {
      updateMany: jest
        .fn()
        .mockImplementation((args: Record<string, unknown>) => {
          escritas.push({ op: 'updateMany', args });
          return { count: opcoes.ativosAntes ?? 0 };
        }),
      create: jest.fn().mockImplementation((args: Record<string, unknown>) => {
        escritas.push({ op: 'create', args });
        return { id: 'qr-novo', createdAt: new Date('2026-09-30T12:00:00Z') };
      }),
    },
  };
  const prisma = {
    restaurantTable: {
      findFirst: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          leituras.push({ modelo: 'restaurantTable', where: args.where });
          return (opcoes.mesa ?? true)
            ? { id: 'mesa-12', code: '12', name: null }
            : null;
        }),
      findMany: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          leituras.push({ modelo: 'restaurantTable', where: args.where });
          return [
            { id: 'mesa-12', code: '12', name: null, sortOrder: 0 },
            { id: 'mesa-13', code: '13', name: 'Varanda', sortOrder: 1 },
          ];
        }),
    },
    tableQrToken: {
      findMany: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          leituras.push({ modelo: 'tableQrToken', where: args.where });
          return [
            {
              tableId: 'mesa-12',
              tokenHash: 'f'.repeat(64),
              active: true,
              createdAt: new Date('2026-09-30T12:00:00Z'),
              rotatedAt: null,
            },
            {
              tableId: 'mesa-12',
              tokenHash: 'e'.repeat(64),
              active: false,
              createdAt: new Date('2026-09-29T12:00:00Z'),
              rotatedAt: new Date('2026-09-30T12:00:00Z'),
            },
          ];
        }),
    },
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: unknown) => unknown) => cb(tx)),
  };
  const audit = {
    createWithin: jest
      .fn()
      .mockImplementation((_tx: unknown, entry: Record<string, unknown>) => {
        auditorias.push(entry);
      }),
  };
  const service = new TableQrAdminService(prisma as never, audit as never);
  return { service, prisma, tx, escritas, leituras, auditorias };
}

describe('QR da mesa — emissao, rotacao e lista (S-24)', () => {
  it('emite um token aleatorio no alfabeto publico e grava SO o hash', async () => {
    const { service, escritas, auditorias, leituras } = servico();

    const r = await service.issue(DONO, 'mesa-12');

    expect(r.token).toMatch(TABLE_TOKEN_SHAPE);
    expect(r.token).toHaveLength(43); // base64url de 32 bytes
    expect(r.tokenHash).toBe(sha256(r.token));
    expect(r).toMatchObject({
      tableId: 'mesa-12',
      tableLabel: 'Mesa 12',
      rotated: false,
      fragment: `#mesa=${r.token}`,
      createdAt: '2026-09-30T12:00:00.000Z',
    });

    const create = escritas.find((e) => e.op === 'create')!;
    expect(create.args).toMatchObject({
      data: {
        tenantId: DONO.tenantId,
        branchId: DONO.branchId,
        tableId: 'mesa-12',
        tokenHash: r.tokenHash,
        active: true,
        createdBy: DONO.sub,
      },
    });
    // Nem o insert nem a auditoria carregam o token em claro.
    expect(JSON.stringify(create.args)).not.toContain(r.token);
    expect(auditorias).toHaveLength(1);
    expect(auditorias[0]).toMatchObject({
      action: 'storefront.table_qr_issued',
      entity: 'TableQrToken',
      tenantId: DONO.tenantId,
      branchId: DONO.branchId,
      userId: DONO.sub,
      metadata: { tableId: 'mesa-12', tokenHash: r.tokenHash, rotated: false },
    });
    expect(JSON.stringify(auditorias[0])).not.toContain(r.token);

    for (const leitura of leituras) {
      expect(leitura.where).toMatchObject({
        tenantId: DONO.tenantId,
        branchId: DONO.branchId,
      });
    }
  });

  it('dois emissores nunca produzem o mesmo token', async () => {
    const { service } = servico();
    const a = await service.issue(DONO, 'mesa-12');
    const b = await service.issue(DONO, 'mesa-12');
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).not.toBe(b.tokenHash);
  });

  it('emitir de novo ROTACIONA o QR anterior na mesma transacao', async () => {
    const { service, escritas, prisma } = servico({ ativosAntes: 1 });

    const r = await service.issue(DONO, 'mesa-12');

    expect(r.rotated).toBe(true);
    // A TRAVA vem primeiro: e ela que serializa dois cliques simultaneos.
    expect(escritas.map((e) => e.op)).toEqual(['lock', 'updateMany', 'create']);
    // A trava e escopada: id da mesa, tenant e filial, nessa ordem de bind.
    expect(escritas[0].args).toEqual({
      values: ['mesa-12', DONO.tenantId, DONO.branchId],
    });
    expect(escritas[1].args).toMatchObject({
      where: {
        tenantId: DONO.tenantId,
        branchId: DONO.branchId,
        tableId: 'mesa-12',
        active: true,
      },
      data: { active: false, rotatedAt: expect.any(Date) as Date },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('mesa que nao e desta filial e 404, sem escrita nem auditoria', async () => {
    const { service, escritas, auditorias } = servico({ mesa: false });
    await expect(service.issue(DONO, 'mesa-de-outro')).rejects.toMatchObject({
      status: 404,
    });
    expect(escritas).toHaveLength(0);
    expect(auditorias).toHaveLength(0);
  });

  it('mesa apagada entre a leitura e a trava e 404, sem rotacionar nem criar', async () => {
    const { service, escritas, auditorias } = servico({ travaAcha: false });
    await expect(service.issue(DONO, 'mesa-12')).rejects.toMatchObject({
      status: 404,
    });
    expect(escritas.map((e) => e.op)).toEqual(['lock']);
    expect(auditorias).toHaveLength(0);
  });

  it('a rota de emissao e ONE_TIME_SECRET: sem recibo HTTP que guardaria o token (M1)', () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const issue = TableQrAdminController.prototype.issue;
    const skip = Reflect.getMetadata(SKIP_HTTP_IDEMPOTENCY, issue) as
      | { reason: string; justification: string }
      | undefined;
    expect(skip).toMatchObject({ reason: 'ONE_TIME_SECRET' });
    expect(skip?.justification).toMatch(/S-24/);
    // O decorator de CLASSE (`@RequireTransactionalMutations`) nao pode ter
    // posto um recibo por cima: as duas politicas juntas derrubam a rota.
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, issue)).toBeUndefined();
    // A leitura continua sem politica nenhuma (GET nao e inseguro).
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const list = TableQrAdminController.prototype.list;
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, list)).toBeUndefined();
  });

  it('a lista devolve hashes e contagem de rotacoes — nunca um token', async () => {
    const { service, leituras } = servico();

    const r = await service.list(DONO);

    expect(r.activeCount).toBe(1);
    expect(r.tables).toEqual([
      {
        tableId: 'mesa-12',
        tableLabel: 'Mesa 12',
        code: '12',
        active: {
          tokenHash: 'f'.repeat(64),
          createdAt: '2026-09-30T12:00:00.000Z',
        },
        rotatedCount: 1,
      },
      {
        tableId: 'mesa-13',
        tableLabel: 'Varanda',
        code: '13',
        active: null,
        rotatedCount: 0,
      },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/"token"/);
    for (const leitura of leituras) {
      expect(leitura.where).toEqual({
        tenantId: DONO.tenantId,
        branchId: DONO.branchId,
      });
    }
  });

  it('usuario sem filial e recusado antes de qualquer leitura', async () => {
    const { service, leituras } = servico();
    await expect(
      service.issue({ ...DONO, branchId: undefined }, 'mesa-12'),
    ).rejects.toMatchObject({ status: 400 });
    expect(leituras).toHaveLength(0);
  });
});
