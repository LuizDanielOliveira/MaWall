import { AlertSeverity } from '@prisma/client';
import { AlertsEngineService } from './alerts-engine.service';
import {
  CHANNEL_GRANT_EXPIRED,
  CHANNEL_GRANT_EXPIRING,
} from './alert.constants';
import type { AlertInput } from './operational-alerts.service';
import {
  IFOOD_GRANT_MAX_DAYS,
  IFOOD_GRANT_WARNING_DAYS,
  ifoodGrantBand,
  ifoodGrantDaysLeft,
} from '../integrations/ifood-production-grant-expiry';

/** O que este arquivo precisa enxergar do argumento da consulta. */
type ConsultaComEscopo = { where: Record<string, unknown> };
type Linha = Record<string, unknown>;

type EngineInternals = {
  checkIfoodGrantExpiry(
    ctx: { tenantId: string; branchId: string },
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

const DIA = 86_400_000;
/** Sabado, 26/09/2026, 09:00 em Brasilia. */
const T0 = Date.parse('2026-09-26T12:00:00.000Z');

/**
 * O GRANT QUE VENCE SEM NINGUEM VER, VISTO PELA VARREDURA (26/09/2026).
 *
 * O que este arquivo prende:
 *
 *   1. a faixa de AVISO (grant valido que vence em ate 5 dias) sobe WARNING
 *      num tipo proprio, e a de VENCIDO (vencido, revogado sem substituto ou
 *      nunca emitido) sobe CRITICAL noutro — nunca o mesmo tipo com duas
 *      severidades;
 *   2. a chave de ocorrencia e a MESMA dos outros CHANNEL_*: um alerta por
 *      conexao e por faixa, com titulo e mensagem estaveis entre duas
 *      varreduras do mesmo dia — e o que faz `createOrUpdate` atualizar a
 *      linha em vez de abrir outra a cada tick;
 *   3. a mensagem carrega o nome da loja, a data de vencimento e o que fazer;
 *   4. a conta dos dias e a MESMA que o console usa
 *      (`apps/web/src/lib/ifood-production-grant-ui.js`);
 *   5. fora de producao, ou com o piloto (`IFOOD_ORDERS_ENABLED`) desligado,
 *      nada e lido: sao os mesmos dois testes do agendador do polling, que e
 *      quem para quando o grant vence — e que sai antes de olhar o grant
 *      quando o piloto esta desligado;
 *   6. toda consulta leva tenant e filial literais, porque a catraca de escopo
 *      le o texto do argumento.
 */
describe('vencimento do grant de producao do iFood (varredura)', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date(T0);

  function build(options: {
    connections?: Array<Linha>;
    /** Grant vivo (revokedAt null) por conexao. */
    live?: Record<string, Linha | null>;
    /** Ultimo grant da conexao, vivo ou nao. */
    last?: Record<string, Linha | null>;
    nodeEnv?: string;
    /** `IFOOD_ORDERS_ENABLED`; o piloto vem ligado por padrao. */
    piloto?: boolean;
  }) {
    const findMany = jest
      .fn<Promise<Array<Linha>>, [ConsultaComEscopo]>()
      .mockResolvedValue(options.connections ?? []);
    const findFirst = jest
      .fn<Promise<Linha | null>, [ConsultaComEscopo]>()
      .mockImplementation((args) => {
        const connectionId = args.where.connectionId as string;
        return Promise.resolve(
          'revokedAt' in args.where
            ? (options.live?.[connectionId] ?? null)
            : (options.last?.[connectionId] ?? null),
        );
      });
    const prisma = {
      integrationConnection: { findMany },
      brand: { findMany: jest.fn().mockResolvedValue([]) },
      integrationProductionGrant: { findFirst },
    };

    // A capability `IFOOD_ORDERS_ENABLED` so resolve como ligada com
    // `INTEGRATION_SYNC_ENABLED=true` (release-capabilities.ts); o duble
    // responde as duas, como o ambiente do piloto responde.
    const config: Record<string, string> = {
      NODE_ENV: options.nodeEnv ?? 'production',
      INTEGRATION_SYNC_ENABLED: 'true',
      IFOOD_ORDERS_ENABLED: options.piloto === false ? 'false' : 'true',
    };
    const service = new AlertsEngineService(
      {
        get: jest.fn(
          (key: string, fallback: unknown) => config[key] ?? fallback,
        ),
      } as never,
      prisma as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );

    const upsert = jest
      .spyOn(
        service as unknown as {
          upsertAlert: (claim: unknown, input: AlertInput) => Promise<void>;
        },
        'upsertAlert',
      )
      .mockResolvedValue(undefined);
    const resolveStale = jest
      .spyOn(
        service as unknown as {
          resolveStaleAlerts: (
            claim: unknown,
            types: string[],
            ids: string[],
          ) => Promise<void>;
        },
        'resolveStaleAlerts',
      )
      .mockResolvedValue(undefined);

    const run = (now: Date = agora) =>
      (service as unknown as EngineInternals).checkIfoodGrantExpiry(ctx, now, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
      });

    const alertas = () => upsert.mock.calls.map((call) => call[1]);

    return { findMany, findFirst, upsert, resolveStale, run, alertas };
  }

  const conexao = (overrides: Linha = {}) => ({
    id: 'conn-1',
    displayName: 'iFood Centro',
    ...overrides,
  });

  /** Fim do dia em Brasilia, como o console grava (`grantExpiryIso`). */
  const fimDoDia = (data: string) => new Date(`${data}T23:59:00-03:00`);

  const grant = (expiresAt: Date, overrides: Linha = {}) => ({
    id: 'grant-1',
    expiresAt,
    revokedAt: null,
    ...overrides,
  });

  describe('a conta dos dias, a mesma do console', () => {
    it('conta dias inteiros e nunca negativo', () => {
      const now = new Date(T0);
      expect(ifoodGrantDaysLeft(new Date(T0 + 3 * DIA + 3_600_000), now)).toBe(
        3,
      );
      expect(ifoodGrantDaysLeft(new Date(T0 + 59_000), now)).toBe(0);
      expect(ifoodGrantDaysLeft(new Date(T0 - DIA), now)).toBe(0);
    });

    it('poe o grant na faixa certa nas bordas dos cinco dias', () => {
      const now = new Date(T0);
      expect(IFOOD_GRANT_WARNING_DAYS).toBe(5);
      expect(IFOOD_GRANT_MAX_DAYS).toBe(30);
      expect(ifoodGrantBand(null, now)).toBe('EXPIRED');
      expect(ifoodGrantBand({ expiresAt: now }, now)).toBe('EXPIRED');
      expect(ifoodGrantBand({ expiresAt: new Date(T0 + 1) }, now)).toBe(
        'EXPIRING',
      );
      // 5 dias e 23 horas ainda e "ate cinco dias" — como na linha do console.
      expect(
        ifoodGrantBand({ expiresAt: new Date(T0 + 6 * DIA - 3_600_000) }, now),
      ).toBe('EXPIRING');
      expect(ifoodGrantBand({ expiresAt: new Date(T0 + 6 * DIA) }, now)).toBe(
        'VALID',
      );
    });
  });

  it('fora de producao nao le nada: o grant so governa o polling em producao', async () => {
    const { findMany, findFirst, upsert, resolveStale, run } = build({
      connections: [conexao()],
      nodeEnv: 'test',
    });
    await run();
    expect(findMany).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('piloto desligado nao le nada: o agendador sai antes de olhar o grant, e renovar nao devolveria o polling', async () => {
    const { findMany, findFirst, upsert, resolveStale, run } = build({
      connections: [conexao()],
      piloto: false,
    });
    await run();
    expect(findMany).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('le a conexao e o grant com tenant e filial literais, so nas conexoes vivas', async () => {
    const { findMany, findFirst, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-09-29')) },
    });
    await run();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'ifood',
      status: { in: ['ACTIVE', 'DEGRADED'] },
    });
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      connectionId: 'conn-1',
      provider: 'ifood',
      revokedAt: null,
    });
  });

  it('fica calado com grant valido longe do fim, e resolve as duas faixas', async () => {
    const { upsert, resolveStale, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
    });
    await run();
    expect(upsert).not.toHaveBeenCalled();
    expect(resolveStale.mock.calls).toEqual([
      [expect.anything(), [CHANNEL_GRANT_EXPIRING], []],
      [expect.anything(), [CHANNEL_GRANT_EXPIRED], []],
    ]);
  });

  it('avisa (WARNING) com loja, data e o que fazer quando faltam ate cinco dias', async () => {
    const { alertas, resolveStale, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-09-29')) },
    });
    await run();
    expect(alertas()).toHaveLength(1);
    const [aviso] = alertas();
    expect(aviso).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      type: CHANNEL_GRANT_EXPIRING,
      severity: AlertSeverity.WARNING,
      entity: 'IntegrationConnection',
      entityId: 'conn-1',
      title: 'Autorização do iFood vence em 3 dias',
      metadata: {
        grantId: 'grant-1',
        daysLeft: 3,
        warningDays: 5,
        expiresAt: fimDoDia('2026-09-29').toISOString(),
      },
    });
    expect(aviso.message).toContain('iFood Centro');
    expect(aviso.message).toContain('vence em 29/09/2026 (3 dias)');
    expect(aviso.message).toContain(
      'Renove em Pedidos do iFood no console da plataforma.',
    );
    expect(resolveStale.mock.calls).toEqual([
      [expect.anything(), [CHANNEL_GRANT_EXPIRING], ['conn-1']],
      [expect.anything(), [CHANNEL_GRANT_EXPIRED], []],
    ]);
  });

  it('diz "vence hoje" no ultimo dia, sem inventar zero dias', async () => {
    const { alertas, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-09-26')) },
    });
    await run();
    expect(alertas()[0]).toMatchObject({
      type: CHANNEL_GRANT_EXPIRING,
      title: 'Autorização do iFood vence hoje',
    });
    expect(alertas()[0].message).toContain('vence hoje (26/09/2026)');
  });

  it('sobe CRITICAL noutro tipo quando o grant venceu, e deixa o aviso resolver', async () => {
    const { alertas, resolveStale, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-09-20')) },
    });
    await run();
    expect(alertas()).toHaveLength(1);
    const [vencido] = alertas();
    expect(vencido).toMatchObject({
      type: CHANNEL_GRANT_EXPIRED,
      severity: AlertSeverity.CRITICAL,
      entity: 'IntegrationConnection',
      entityId: 'conn-1',
      title: 'Autorização do iFood vencida',
      metadata: { reason: 'EXPIRED', grantId: 'grant-1' },
    });
    expect(vencido.message).toContain('iFood Centro');
    expect(vencido.message).toContain('venceu em 20/09/2026');
    expect(vencido.message).toContain('nenhum pedido chega');
    expect(vencido.message).toContain(
      'Renove em Pedidos do iFood no console da plataforma.',
    );
    // A faixa de aviso fica sem conexao ativa: o WARNING anterior se resolve.
    expect(resolveStale.mock.calls).toEqual([
      [expect.anything(), [CHANNEL_GRANT_EXPIRING], []],
      [expect.anything(), [CHANNEL_GRANT_EXPIRED], ['conn-1']],
    ]);
  });

  it('trata revogado sem substituto como vencido, com a data da revogacao', async () => {
    const revogadoEm = new Date(T0 - 2 * DIA);
    const { alertas, findFirst, run } = build({
      connections: [conexao()],
      live: { 'conn-1': null },
      last: {
        'conn-1': grant(fimDoDia('2026-10-10'), {
          id: 'grant-0',
          revokedAt: revogadoEm,
        }),
      },
    });
    await run();
    // Duas consultas: o grant vivo (nenhum) e o ultimo, para nomear a causa.
    expect(findFirst).toHaveBeenCalledTimes(2);
    expect(findFirst.mock.calls[1][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      connectionId: 'conn-1',
    });
    expect(alertas()[0]).toMatchObject({
      type: CHANNEL_GRANT_EXPIRED,
      severity: AlertSeverity.CRITICAL,
      entityId: 'conn-1',
      title: 'Autorização do iFood revogada sem substituta',
      metadata: {
        reason: 'REVOKED',
        grantId: 'grant-0',
        revokedAt: revogadoEm.toISOString(),
      },
    });
    expect(alertas()[0].message).toContain('foi revogada em 24/09/2026');
  });

  it('nomeia a conexao viva que nunca teve grant', async () => {
    const { alertas, run } = build({
      connections: [conexao()],
      live: { 'conn-1': null },
      last: { 'conn-1': null },
    });
    await run();
    expect(alertas()[0]).toMatchObject({
      type: CHANNEL_GRANT_EXPIRED,
      severity: AlertSeverity.CRITICAL,
      title: 'iFood sem autorização de produção',
      metadata: { reason: 'MISSING', grantId: null },
    });
    expect(alertas()[0].message).toContain(
      'não há autorização de produção do iFood',
    );
  });

  it('um alerta por conexao e por faixa: a mesma chave em duas varreduras do mesmo dia', async () => {
    const { alertas, run } = build({
      connections: [
        conexao(),
        conexao({ id: 'conn-2', displayName: 'iFood Praia' }),
      ],
      live: {
        'conn-1': grant(fimDoDia('2026-09-29')),
        'conn-2': grant(fimDoDia('2026-09-20'), { id: 'grant-2' }),
      },
    });
    await run(new Date(T0));
    await run(new Date(T0 + 60_000));
    const chaves = alertas().map((input) => ({
      type: input.type,
      entity: input.entity,
      entityId: input.entityId,
      title: input.title,
      message: input.message,
    }));
    expect(chaves).toHaveLength(4);
    // A segunda varredura repete EXATAMENTE a primeira: tipo, entidade, id,
    // titulo e mensagem. E isso que faz `createOrUpdate` reaproveitar a linha.
    expect(chaves.slice(2)).toEqual(chaves.slice(0, 2));
    expect(chaves.slice(0, 2)).toEqual([
      expect.objectContaining({
        type: CHANNEL_GRANT_EXPIRING,
        entity: 'IntegrationConnection',
        entityId: 'conn-1',
      }),
      expect.objectContaining({
        type: CHANNEL_GRANT_EXPIRED,
        entity: 'IntegrationConnection',
        entityId: 'conn-2',
      }),
    ]);
    expect(chaves[1].message).toContain('iFood Praia');
  });
});
