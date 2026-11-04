import { AlertSeverity } from '@prisma/client';
import { AlertsEngineService } from './alerts-engine.service';
import {
  CHANNEL_API_MISUSE,
  CHANNEL_API_MISUSE_WARNING,
  CHANNEL_POLLING_FAILING,
  CHANNEL_TOKEN_REFRESH_FAILING,
} from './alert.constants';
import type { AlertInput } from './operational-alerts.service';
import {
  computeIfoodMisuseSnapshot,
  ifoodApplicationRef,
  type IfoodMisuseSnapshot,
  type IfoodRequestSample,
} from '../integrations/ifood-misuse-metrics';

/** O que este arquivo precisa enxergar do argumento da consulta. */
type ConsultaComEscopo = { where: Record<string, unknown> };
type Linha = Record<string, unknown>;

type EngineInternals = {
  checkIfoodApiMisuse(
    ctx: { tenantId: string; branchId: string },
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

const T0 = Date.parse('2026-08-29T00:00:30.000Z');

/**
 * OS QUATRO FUROS DO AVISO DE USO INDEVIDO, VISTOS PELA VARREDURA.
 *
 * O que este arquivo prende:
 *
 *   1. o retrato da APLICACAO (Client ID) sobe alerta proprio, somando as
 *      conexoes de TODAS as filiais do tenant — o nivel III do iFood bloqueia
 *      o aplicativo inteiro, e ate 29/08/2026 so mediamos conexao por conexao;
 *   2. o livro diario e escrito UMA VEZ por dia, a partir do retrato, e nunca
 *      com o Client ID em claro;
 *   3. a faixa de aviso sobe num tipo SEPARADO da violacao;
 *   4. polling falhando seguido e token sem renovar sao dois alertas com nome
 *      proprio — nao mais um "integracao degradada" que nao diz a causa;
 *   5. as duas consultas levam tenant (e a da filial, tambem a filial)
 *      literais, porque a catraca de escopo le o texto do argumento.
 */
describe('uso indevido da API do iFood (varredura)', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date(T0);

  function poll(atMs: number, status: number): IfoodRequestSample {
    return {
      atMs,
      family: 'polling',
      status,
      orderId: null,
      eventsReceived: null,
      redeliveredEvents: null,
      ackedEvents: null,
    };
  }

  function detail(atMs: number, orderId: string, status: number) {
    return {
      atMs,
      family: 'order-detail' as const,
      status,
      orderId,
      eventsReceived: null,
      redeliveredEvents: null,
      ackedEvents: null,
    };
  }

  function build(options: {
    connections?: Array<Record<string, unknown>>;
    peers?: Array<Record<string, unknown>>;
    snapshots?: Record<string, IfoodMisuseSnapshot>;
    application?: IfoodMisuseSnapshot & { applicationRef: string };
  }) {
    const findMany = jest
      .fn<Promise<Array<Record<string, unknown>>>, [ConsultaComEscopo]>()
      .mockImplementation((args) =>
        Promise.resolve(
          'branchId' in args.where
            ? (options.connections ?? [])
            : (options.peers ?? options.connections ?? []),
        ),
      );
    const createMany = jest
      .fn<Promise<{ count: number }>, [{ data: Linha[] }]>()
      .mockResolvedValue({ count: 0 });
    const prisma = {
      integrationConnection: { findMany },
      brand: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const misuse = {
      snapshot: jest.fn((connectionId: string) =>
        Promise.resolve(
          options.snapshots?.[connectionId] ??
            computeIfoodMisuseSnapshot(connectionId, [], T0),
        ),
      ),
      snapshotApplication: jest.fn(() =>
        options.application
          ? Promise.resolve(options.application)
          : Promise.reject(new Error('sem retrato de aplicacao')),
      ),
    };

    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      prisma as never,
      null as never,
      null as never,
      null as never,
      null as never,
      misuse as never,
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
    // O efeito transacional roda com um `tx` de mentira que so sabe gravar o
    // livro diario — e o unico modelo que este trecho escreve.
    const effect = jest
      .spyOn(
        service as unknown as {
          withBranchScanEffect: <T>(
            claim: unknown,
            operation: (tx: unknown) => Promise<T>,
          ) => Promise<T>;
        },
        'withBranchScanEffect',
      )
      .mockImplementation((_claim, operation) =>
        operation({ ifoodApiUsageDaily: { createMany } }),
      );

    const run = () =>
      (service as unknown as EngineInternals).checkIfoodApiMisuse(ctx, agora, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
      });

    return { findMany, createMany, misuse, upsert, resolveStale, effect, run };
  }

  const conexao = (overrides: Record<string, unknown> = {}) => ({
    id: 'conn-1',
    displayName: 'iFood Centro',
    lastSuccessfulSyncAt: new Date(T0 - 60_000),
    lastErrorCode: null,
    config: { clientId: 'cid-A' },
    secretRef: 'sealed:v1:aaa',
    ...overrides,
  });

  it('lê a filial e a aplicação com tenant literal na consulta', async () => {
    const { findMany, run } = build({ connections: [conexao()] });
    await run();
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'ifood',
    });
    // A segunda consulta e de TENANT: a aplicacao atravessa filiais.
    expect(findMany.mock.calls[1][0].where).toMatchObject({
      tenantId: 'tenant-a',
      provider: 'ifood',
    });
    expect(findMany.mock.calls[1][0].where.branchId).toBeUndefined();
  });

  it('sobe alerta do APLICATIVO quando o Client ID é compartilhado', async () => {
    // Cada conexao sozinha esta limpa; a soma que o iFood mede viola.
    const samples = Array.from({ length: 200 }, (_, i) =>
      detail(T0 - 1_000 + i, `o${i}`, i < 10 ? 500 : 200),
    );
    const application = {
      ...computeIfoodMisuseSnapshot('app', samples, T0),
      applicationRef: 'app-ref',
    };
    const { upsert, misuse, resolveStale, run } = build({
      connections: [conexao()],
      peers: [
        { id: 'conn-1', config: { clientId: 'cid-A' }, secretRef: 'a' },
        { id: 'conn-2', config: { clientId: 'cid-A' }, secretRef: 'b' },
      ],
      application,
    });
    await run();

    const ref = ifoodApplicationRef('cid-A');
    expect(misuse.snapshotApplication).toHaveBeenCalledWith(
      ref,
      ['conn-1', 'conn-2'],
      T0,
    );
    const alerta = upsert.mock.calls
      .map((call) => call[1])
      .find((input) => input.entity === 'IfoodApplication');
    expect(alerta).toMatchObject({
      type: CHANNEL_API_MISUSE,
      severity: AlertSeverity.CRITICAL,
      entityId: ref,
    });
    expect(alerta?.message).toContain('2 conexões');
    expect(alerta?.message).toContain('TODAS as lojas');
    // A referencia da aplicacao entra na lista de ativos: sem isso o alerta
    // do aplicativo seria resolvido como obsoleto na varredura seguinte.
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      [CHANNEL_API_MISUSE],
      expect.arrayContaining([ref]),
    );
    // E o Client ID nao aparece em lugar nenhum do alerta.
    expect(JSON.stringify(upsert.mock.calls)).not.toContain('cid-A');
  });

  it('não duplica o problema quando a aplicação tem uma conexão só', async () => {
    const { misuse, run } = build({
      connections: [conexao()],
      peers: [{ id: 'conn-1', config: { clientId: 'cid-A' }, secretRef: 'a' }],
    });
    await run();
    expect(misuse.snapshotApplication).not.toHaveBeenCalled();
  });

  it('grava o livro diário UMA VEZ por dia, sem o Client ID', async () => {
    const snapshot = computeIfoodMisuseSnapshot(
      'conn-1',
      [poll(T0 - 3_600_000, 204), poll(T0 - 3_570_000, 500)],
      T0,
    );
    const { createMany, run } = build({
      connections: [conexao()],
      snapshots: { 'conn-1': snapshot },
    });
    await run();
    expect(createMany).toHaveBeenCalledTimes(1);
    const args = createMany.mock.calls[0][0] as {
      data: Linha[];
      skipDuplicates?: boolean;
    };
    expect(args.skipDuplicates).toBe(true);
    expect(args.data).toHaveLength(1);
    expect(args.data[0]).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      connectionId: 'conn-1',
      family: 'polling',
      // A janela rolante de 24 h que termina as 00:00:30 cobre o dia 28.
      day: '2026-08-28',
      requests: 2,
      successes: 1,
      errors5xx: 1,
      applicationRef: ifoodApplicationRef('cid-A'),
    });
    expect(JSON.stringify(args.data)).not.toContain('cid-A');

    // Segunda varredura no MESMO dia nao reescreve: a linha deixaria de
    // descrever o dia que nomeia.
    await run();
    expect(createMany).toHaveBeenCalledTimes(1);
  });

  it('não grava nada quando a janela não teve chamada', async () => {
    const { createMany, run } = build({ connections: [conexao()] });
    await run();
    expect(createMany).not.toHaveBeenCalled();
  });

  it('sobe a faixa de AVISO num tipo separado da violação', async () => {
    // 100 pollings com 1 erro = 1% exato: dentro da politica (>1% viola), mas
    // acima dos 0,7% de aviso.
    const samples = Array.from({ length: 100 }, (_, i) =>
      poll(T0 - 100 * 30_000 + i * 30_000, i === 0 ? 500 : 204),
    );
    const { upsert, resolveStale, run } = build({
      connections: [conexao()],
      snapshots: {
        'conn-1': computeIfoodMisuseSnapshot('conn-1', samples, T0),
      },
    });
    await run();
    const tipos = upsert.mock.calls.map((call) => call[1].type);
    expect(tipos).toContain(CHANNEL_API_MISUSE_WARNING);
    expect(tipos).not.toContain(CHANNEL_API_MISUSE);
    const aviso = upsert.mock.calls
      .map((call) => call[1])
      .find((input) => input.type === CHANNEL_API_MISUSE_WARNING);
    expect(aviso?.severity).toBe(AlertSeverity.WARNING);
    expect(aviso?.message).toContain('Ainda dentro da política');
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      [CHANNEL_API_MISUSE_WARNING],
      ['conn-1'],
    );
  });

  it('sobe alerta próprio para o polling falhando seguidamente', async () => {
    const samples = Array.from({ length: 6 }, (_, i) =>
      poll(T0 - 6 * 30_000 + i * 30_000, 503),
    );
    const { upsert, run } = build({
      connections: [conexao()],
      snapshots: {
        'conn-1': computeIfoodMisuseSnapshot('conn-1', samples, T0),
      },
    });
    await run();
    const alerta = upsert.mock.calls
      .map((call) => call[1])
      .find((input) => input.type === CHANNEL_POLLING_FAILING);
    expect(alerta).toMatchObject({
      severity: AlertSeverity.WARNING,
      entityId: 'conn-1',
    });
    expect(alerta?.message).toContain('6 falhas seguidas');
    expect(alerta?.message).toContain('pedidos novos do iFood não chegam');
  });

  it('escala o polling falhando para CRITICAL acima do dobro do limite', async () => {
    const samples = Array.from({ length: 11 }, (_, i) =>
      poll(T0 - 11 * 30_000 + i * 30_000, 0),
    );
    const { upsert, run } = build({
      connections: [conexao()],
      snapshots: {
        'conn-1': computeIfoodMisuseSnapshot('conn-1', samples, T0),
      },
    });
    await run();
    expect(
      upsert.mock.calls
        .map((call) => call[1])
        .find((input) => input.type === CHANNEL_POLLING_FAILING)?.severity,
    ).toBe(AlertSeverity.CRITICAL);
  });

  it('nomeia a falta de renovação de token, inclusive quando ela nunca vira HTTP', async () => {
    // `IFOOD_CREDENTIALS_DISABLED` e lançado ANTES do POST de token: o
    // gravador nunca ve uma amostra, e o unico vestigio e o lastErrorCode.
    const { upsert, run } = build({
      connections: [conexao({ lastErrorCode: 'IFOOD_CREDENTIALS_DISABLED' })],
    });
    await run();
    const alerta = upsert.mock.calls
      .map((call) => call[1])
      .find((input) => input.type === CHANNEL_TOKEN_REFRESH_FAILING);
    expect(alerta).toMatchObject({ severity: AlertSeverity.CRITICAL });
    expect(alerta?.message).toContain('IFOOD_CREDENTIALS_DISABLED');
    expect(alerta?.message).toContain('Client ID e segredo');
  });

  it('nomeia a falta de renovação de token vinda das respostas do parceiro', async () => {
    const token = (atMs: number, status: number) => ({
      atMs,
      family: 'token' as const,
      status,
      orderId: null,
      eventsReceived: null,
      redeliveredEvents: null,
      ackedEvents: null,
    });
    const { upsert, run } = build({
      connections: [conexao()],
      snapshots: {
        'conn-1': computeIfoodMisuseSnapshot(
          'conn-1',
          [token(T0 - 3_000, 401), token(T0 - 2_000, 401)],
          T0,
        ),
      },
    });
    await run();
    const alerta = upsert.mock.calls
      .map((call) => call[1])
      .find((input) => input.type === CHANNEL_TOKEN_REFRESH_FAILING);
    expect(alerta?.message).toContain('token não renovado');
  });

  it('fica calado quando o retrato está limpo, e resolve os quatro tipos', async () => {
    const { upsert, resolveStale, run } = build({
      connections: [conexao()],
    });
    await run();
    expect(upsert).not.toHaveBeenCalled();
    expect(resolveStale.mock.calls.map((call) => call[1])).toEqual([
      [CHANNEL_API_MISUSE],
      [CHANNEL_API_MISUSE_WARNING],
      [CHANNEL_POLLING_FAILING],
      [CHANNEL_TOKEN_REFRESH_FAILING],
    ]);
  });
});
