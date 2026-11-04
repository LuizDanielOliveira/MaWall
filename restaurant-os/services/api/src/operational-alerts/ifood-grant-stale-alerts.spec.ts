import { AlertSeverity } from '@prisma/client';
import { AlertsEngineService } from './alerts-engine.service';
import {
  CHANNEL_GRANT_EXPIRED,
  CHANNEL_GRANT_EXPIRING,
} from './alert.constants';
import type { AlertInput } from './operational-alerts.service';
import { ifoodCredentialFingerprint } from '../integrations/ifood-production-policy';
import { SecretVaultError } from '../secrets/master-key.provider';

/** O que este arquivo precisa enxergar do argumento da consulta. */
type ConsultaComEscopo = {
  where: Record<string, unknown>;
  select?: Record<string, unknown>;
};
type Linha = Record<string, unknown>;

type EngineInternals = {
  checkIfoodGrantExpiry(
    ctx: { tenantId: string; branchId: string },
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

/** Sabado, 26/09/2026, 09:00 em Brasilia. */
const T0 = Date.parse('2026-09-26T12:00:00.000Z');
const KEY = Buffer.alloc(32, 7).toString('base64');
const CREDENTIAL = {
  clientId: 'client-aprovado',
  clientSecret: 'segredo-novo',
};
const FINGERPRINT = ifoodCredentialFingerprint(CREDENTIAL, KEY);
const SECRET_REF = 'scoped:v1:abcdefghijklmnopqrstuv:payload';
const REISSUE_HINT =
  'Emita uma nova autorização em Pedidos do iFood no console da plataforma.';

/**
 * O GRANT QUE NAO VALE MAIS SEM NINGUEM VER, VISTO PELA VARREDURA (D3,
 * 26/09/2026). Molde: `ifood-grant-expiry-alerts.spec.ts` (#362).
 *
 * O que este arquivo prende:
 *
 *   1. com a identidade batendo, a varredura e a do #362 — nada muda;
 *   2. qualquer um dos cinco campos divergindo (aplicativo, loja, credencial,
 *      versao do adapter, revisao) sobe CRITICAL no tipo VENCIDO com
 *      `reason: 'STALE'` e `changed` nomeando SO o que divergiu;
 *   3. a ORDEM e a do console: vencido vence sobre stale, stale vence sobre
 *      vencendo — nunca "vence em 3 dias" na Central com "Nao vale mais" no
 *      quadro;
 *   4. o cofre NAO e aberto a cada tick: uma leitura por (revisao, adapter,
 *      ref do segredo, configuracao), nunca por `updatedAt`; erro fica em
 *      cache por cinco minutos e depois e tentado de novo;
 *   5. identidade ilegivel da CONEXAO vira BLOCKED; chave ausente no
 *      PROCESSO (grant key, chave-mestra) nao vira alerta por conexao — vai
 *      para o log e fica o calendario;
 *   6. sem `SecretResolverService` no construtor o motor e o do #362;
 *   7. fora de producao, ou com o piloto desligado, o cofre nunca e tocado;
 *   8. nenhum segredo, impressao digital ou clientId sai no alerta.
 */
describe('grant de producao do iFood com identidade mudada (varredura)', () => {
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
    /** `IFOOD_PRODUCTION_GRANT_KEY`; a chave boa por padrao. */
    key?: string;
    /** O que o cofre devolve (ou lanca). */
    secret?: string | Error;
    /** Constroi o motor SEM o cofre, como os specs do #362 fazem. */
    semCofre?: boolean;
  }) {
    const estado = { connections: options.connections ?? [] };
    const findMany = jest
      .fn<Promise<Array<Linha>>, [ConsultaComEscopo]>()
      .mockImplementation(() => Promise.resolve(estado.connections));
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
    const secrets = {
      resolve: jest.fn(() =>
        options.secret instanceof Error
          ? Promise.reject(options.secret)
          : Promise.resolve(options.secret ?? JSON.stringify(CREDENTIAL)),
      ),
    };

    const config: Record<string, string> = {
      NODE_ENV: options.nodeEnv ?? 'production',
      INTEGRATION_SYNC_ENABLED: 'true',
      IFOOD_ORDERS_ENABLED: options.piloto === false ? 'false' : 'true',
      IFOOD_PRODUCTION_GRANT_KEY: options.key ?? KEY,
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
      undefined,
      undefined,
      // 9a posicao e a sala (RealtimeService) desde a V3; o cofre e a 10a.
      undefined,
      options.semCofre ? undefined : (secrets as never),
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
    const logFailure = jest
      .spyOn(
        service as unknown as {
          logFailure: (
            scope: string,
            error: unknown,
            branchId?: string,
          ) => void;
        },
        'logFailure',
      )
      .mockImplementation(() => undefined);

    const run = (now: Date = agora) =>
      (service as unknown as EngineInternals).checkIfoodGrantExpiry(ctx, now, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
      });

    const alertas = () => upsert.mock.calls.map((call) => call[1]);
    const setConnections = (connections: Array<Linha>) => {
      estado.connections = connections;
    };

    return {
      findMany,
      findFirst,
      secrets,
      upsert,
      resolveStale,
      logFailure,
      run,
      alertas,
      setConnections,
    };
  }

  const conexao = (overrides: Linha = {}) => ({
    id: 'conn-1',
    displayName: 'iFood Centro',
    secretRef: SECRET_REF,
    config: { merchantId: 'loja-1' },
    adapterVersion: 2,
    executionRevision: 4,
    ...overrides,
  });

  /** Fim do dia em Brasilia, como o console grava (`grantExpiryIso`). */
  const fimDoDia = (data: string) => new Date(`${data}T23:59:00-03:00`);

  const grant = (expiresAt: Date, overrides: Linha = {}) => ({
    id: 'grant-1',
    expiresAt,
    revokedAt: null,
    clientId: CREDENTIAL.clientId,
    merchantId: 'loja-1',
    credentialFingerprint: FINGERPRINT,
    adapterVersion: 2,
    executionRevision: 4,
    ...overrides,
  });

  it('com a identidade batendo, a varredura e a do #362: calada e resolvendo as duas faixas', async () => {
    const { secrets, upsert, resolveStale, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
    });
    await run();
    expect(upsert).not.toHaveBeenCalled();
    expect(resolveStale.mock.calls).toEqual([
      [expect.anything(), [CHANNEL_GRANT_EXPIRING], []],
      [expect.anything(), [CHANNEL_GRANT_EXPIRED], []],
    ]);
    expect(secrets.resolve).toHaveBeenCalledTimes(1);
  });

  it('le a conexao, o grant e o cofre com tenant e filial literais', async () => {
    const { findMany, findFirst, secrets, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
    });
    await run();
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'ifood',
      status: { in: ['ACTIVE', 'DEGRADED'] },
    });
    // A varredura passou a ler o que a identidade precisa da conexao...
    expect(findMany.mock.calls[0][0].select).toMatchObject({
      secretRef: true,
      config: true,
      adapterVersion: true,
      executionRevision: true,
    });
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      connectionId: 'conn-1',
      provider: 'ifood',
      revokedAt: null,
    });
    // ...e o que o grant gravou da fonte, para comparar.
    expect(findFirst.mock.calls[0][0].select).toMatchObject({
      clientId: true,
      merchantId: true,
      credentialFingerprint: true,
      adapterVersion: true,
      executionRevision: true,
    });
    expect(secrets.resolve).toHaveBeenCalledWith(SECRET_REF, {
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'ifood',
    });
  });

  it.each<[string, Linha, string]>([
    ['aplicativo', { clientId: 'client-teste' }, 'clientId'],
    ['loja', { merchantId: 'loja-2' }, 'merchantId'],
    ['credencial', { credentialFingerprint: 'f'.repeat(64) }, 'credential'],
    ['versao do adapter', { adapterVersion: 1 }, 'adapterVersion'],
    ['revisao', { executionRevision: 3 }, 'executionRevision'],
  ])(
    'grant vivo de outro(a) %s sobe CRITICAL no tipo vencido, com reason STALE e o campo que mudou',
    async (_rotulo, override, campo) => {
      const { alertas, resolveStale, run } = build({
        connections: [conexao()],
        live: { 'conn-1': grant(fimDoDia('2026-10-20'), override) },
      });
      await run();
      expect(alertas()).toHaveLength(1);
      const [stale] = alertas();
      expect(stale).toMatchObject({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        type: CHANNEL_GRANT_EXPIRED,
        severity: AlertSeverity.CRITICAL,
        entity: 'IntegrationConnection',
        entityId: 'conn-1',
        title: 'Autorização do iFood não vale mais',
        metadata: {
          reason: 'STALE',
          grantId: 'grant-1',
          expiresAt: fimDoDia('2026-10-20').toISOString(),
          changed: [campo],
          grantExecutionRevision: override.executionRevision ?? 4,
          connectionExecutionRevision: 4,
        },
      });
      expect(stale.message).toContain('iFood Centro');
      expect(stale.message).toContain('não vale mais');
      expect(stale.message).toContain('nenhum pedido chega');
      expect(stale.message).toContain(REISSUE_HINT);
      // A faixa de aviso fica sem conexao ativa; a de vencido ganha esta.
      expect(resolveStale.mock.calls).toEqual([
        [expect.anything(), [CHANNEL_GRANT_EXPIRING], []],
        [expect.anything(), [CHANNEL_GRANT_EXPIRED], ['conn-1']],
      ]);
    },
  );

  it('nomeia cada campo que mudou, em portugues, sem citar valor', async () => {
    const { alertas, run } = build({
      connections: [conexao()],
      live: {
        'conn-1': grant(fimDoDia('2026-10-20'), {
          clientId: 'client-teste',
          merchantId: 'loja-2',
          credentialFingerprint: 'f'.repeat(64),
        }),
      },
    });
    await run();
    expect(alertas()[0].message).toContain(
      'o aplicativo, a loja e a credencial mudaram desde que ela foi emitida',
    );
    expect(alertas()[0].metadata).toMatchObject({
      changed: ['clientId', 'merchantId', 'credential'],
    });
    expect(alertas()[0].message).not.toContain('client-teste');
    expect(alertas()[0].message).not.toContain('loja-2');
  });

  it('precedencia: vencendo em 3 dias E de outra revisao e STALE, nunca EXPIRING', async () => {
    const { alertas, resolveStale, run } = build({
      connections: [conexao()],
      live: {
        'conn-1': grant(fimDoDia('2026-09-29'), { executionRevision: 3 }),
      },
    });
    await run();
    expect(alertas()).toHaveLength(1);
    expect(alertas()[0]).toMatchObject({
      type: CHANNEL_GRANT_EXPIRED,
      severity: AlertSeverity.CRITICAL,
      metadata: { reason: 'STALE', changed: ['executionRevision'] },
    });
    expect(resolveStale.mock.calls).toEqual([
      [expect.anything(), [CHANNEL_GRANT_EXPIRING], []],
      [expect.anything(), [CHANNEL_GRANT_EXPIRED], ['conn-1']],
    ]);
  });

  it('precedencia: vencido E de outra revisao e EXPIRED — e o cofre nem e aberto', async () => {
    const { alertas, secrets, run } = build({
      connections: [conexao()],
      live: {
        'conn-1': grant(fimDoDia('2026-09-20'), { executionRevision: 3 }),
      },
    });
    await run();
    expect(alertas()).toHaveLength(1);
    expect(alertas()[0]).toMatchObject({
      type: CHANNEL_GRANT_EXPIRED,
      title: 'Autorização do iFood vencida',
      metadata: { reason: 'EXPIRED', grantId: 'grant-1' },
    });
    expect(secrets.resolve).not.toHaveBeenCalled();
  });

  it('sem grant vivo, o cofre tambem nao e aberto: o alerta ja e MISSING/REVOKED', async () => {
    const { alertas, secrets, run } = build({
      connections: [conexao()],
      live: { 'conn-1': null },
      last: { 'conn-1': null },
    });
    await run();
    expect(alertas()[0]).toMatchObject({ metadata: { reason: 'MISSING' } });
    expect(secrets.resolve).not.toHaveBeenCalled();
  });

  it('cache: uma leitura do cofre por revisao, adapter, ref do segredo e configuracao — nunca por updatedAt', async () => {
    const { secrets, upsert, run, setConnections } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
    });
    await run(new Date(T0));
    await run(new Date(T0 + 60_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(1);

    // O que o polling escreve a cada 30 s nao reabre o cofre.
    setConnections([
      conexao({
        updatedAt: new Date(T0 + 120_000),
        lastHealthAt: new Date(T0 + 120_000),
      }),
    ]);
    await run(new Date(T0 + 120_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(1);

    // Revisao nova: le de novo (e o grant, ainda na 4, vira STALE).
    setConnections([conexao({ executionRevision: 5 })]);
    await run(new Date(T0 + 180_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledTimes(1);
    await run(new Date(T0 + 240_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(2);

    // Loja nova na configuracao: le de novo.
    setConnections([
      conexao({ executionRevision: 5, config: { merchantId: 'loja-2' } }),
    ]);
    await run(new Date(T0 + 300_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(3);

    // Versao nova do adapter: le de novo.
    setConnections([
      conexao({
        executionRevision: 5,
        config: { merchantId: 'loja-2' },
        adapterVersion: 3,
      }),
    ]);
    await run(new Date(T0 + 360_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(4);
  });

  it('rewrap: ref nova com a mesma credencial custa UMA leitura e nao alerta', async () => {
    const { secrets, upsert, run, setConnections } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
    });
    await run(new Date(T0));
    setConnections([
      conexao({ secretRef: 'scoped:v2:abcdefghijklmnopqrstuv:novo' }),
    ]);
    await run(new Date(T0 + 60_000));
    await run(new Date(T0 + 120_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(2);
    expect(secrets.resolve.mock.calls[1][0]).toBe(
      'scoped:v2:abcdefghijklmnopqrstuv:novo',
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it('cofre falhando vira BLOCKED (SOURCE_INVALID, como no console), fica em cache 5 min e depois tenta de novo', async () => {
    const { alertas, secrets, logFailure, resolveStale, run } = build({
      connections: [conexao()],
      live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
      secret: new Error('cofre indisponivel'),
    });
    await run(new Date(T0));
    expect(alertas()).toHaveLength(1);
    expect(alertas()[0]).toMatchObject({
      type: CHANNEL_GRANT_EXPIRED,
      severity: AlertSeverity.CRITICAL,
      entity: 'IntegrationConnection',
      entityId: 'conn-1',
      title: 'Autorização do iFood sem identidade legível',
      metadata: {
        reason: 'BLOCKED',
        identityError: 'IFOOD_PRODUCTION_SOURCE_INVALID',
        grantId: 'grant-1',
      },
    });
    expect(alertas()[0].message).toContain('iFood Centro');
    expect(alertas()[0].message).toContain('IFOOD_PRODUCTION_SOURCE_INVALID');
    expect(alertas()[0].message).toContain(REISSUE_HINT);
    expect(resolveStale.mock.calls[1]).toEqual([
      expect.anything(),
      [CHANNEL_GRANT_EXPIRED],
      ['conn-1'],
    ]);
    // O erro que a politica nao nomeia vai para o log com descritor seguro.
    expect(logFailure).toHaveBeenCalledWith(
      'ifood_grant_identity',
      expect.any(Error),
      'branch-a',
    );

    await run(new Date(T0 + 4 * 60_000));
    expect(secrets.resolve).toHaveBeenCalledTimes(1);
    await run(new Date(T0 + 5 * 60_000 + 1));
    expect(secrets.resolve).toHaveBeenCalledTimes(2);
  });

  it.each([['segredo ilegivel', '{nao e json', 'IFOOD_SECRET_INVALID']])(
    'defeito da CONEXAO (%s) vira BLOCKED com o codigo da politica',
    async (_rotulo, secret, codigo) => {
      const { alertas, logFailure, run } = build({
        connections: [conexao()],
        live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
        secret,
      });
      await run();
      expect(alertas()[0]).toMatchObject({
        metadata: { reason: 'BLOCKED', identityError: codigo },
      });
      expect(logFailure).not.toHaveBeenCalled();
    },
  );

  it('loja ausente na configuracao vira BLOCKED com MERCHANT_MISSING', async () => {
    const { alertas, run } = build({
      connections: [conexao({ config: {} })],
      live: { 'conn-1': grant(fimDoDia('2026-10-20')) },
    });
    await run();
    expect(alertas()[0]).toMatchObject({
      metadata: {
        reason: 'BLOCKED',
        identityError: 'IFOOD_PRODUCTION_MERCHANT_MISSING',
      },
    });
  });

  it.each([
    ['grant key ausente', { key: '' }, 'IFOOD_PRODUCTION_KEY_MISSING'],
    [
      'chave-mestra do cofre ausente',
      {
        secret: new SecretVaultError('SECRET_KEY_UNAVAILABLE', {
          retryable: true,
        }),
      },
      'SECRET_KEY_UNAVAILABLE',
    ],
    [
      'versao da chave-mestra desconhecida',
      { secret: new SecretVaultError('SECRET_KEY_UNKNOWN_VERSION') },
      'SECRET_KEY_UNKNOWN_VERSION',
    ],
  ])(
    'erro do PROCESSO (%s) nao vira alerta por conexao: log e o calendario do #362',
    async (_rotulo, override, codigo) => {
      const { alertas, logFailure, resolveStale, run } = build({
        connections: [
          conexao(),
          conexao({ id: 'conn-2', displayName: 'iFood Praia' }),
        ],
        live: {
          'conn-1': grant(fimDoDia('2026-10-20'), { executionRevision: 3 }),
          'conn-2': grant(fimDoDia('2026-09-29'), { id: 'grant-2' }),
        },
        ...override,
      });
      await run();
      // conn-1 seria STALE, mas nao se sabe julgar: calada. conn-2 avisa
      // pelo calendario, como sempre.
      expect(alertas()).toHaveLength(1);
      expect(alertas()[0]).toMatchObject({
        type: CHANNEL_GRANT_EXPIRING,
        entityId: 'conn-2',
        title: 'Autorização do iFood vence em 3 dias',
      });
      expect(resolveStale.mock.calls).toEqual([
        [expect.anything(), [CHANNEL_GRANT_EXPIRING], ['conn-2']],
        [expect.anything(), [CHANNEL_GRANT_EXPIRED], []],
      ]);
      expect(logFailure).toHaveBeenCalledWith(
        'ifood_grant_identity',
        expect.objectContaining({ code: codigo }),
        'branch-a',
      );
    },
  );

  it('sem o cofre no construtor, a identidade nunca e lida: o motor e o do #362', async () => {
    const { alertas, findMany, run } = build({
      connections: [conexao()],
      live: {
        'conn-1': grant(fimDoDia('2026-10-20'), { executionRevision: 3 }),
      },
      semCofre: true,
    });
    await run();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(alertas()).toEqual([]);
  });

  it.each([
    ['fora de producao', { nodeEnv: 'test' }],
    ['com o piloto desligado', { piloto: false }],
  ])('%s nada e lido, nem o cofre', async (_rotulo, override) => {
    const { findMany, findFirst, secrets, upsert, resolveStale, run } = build({
      connections: [conexao()],
      live: {
        'conn-1': grant(fimDoDia('2026-10-20'), { executionRevision: 3 }),
      },
      ...override,
    });
    await run();
    expect(findMany).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
    expect(secrets.resolve).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('um alerta por conexao: a mesma chave em duas varreduras, sem relogio na mensagem', async () => {
    const { alertas, run } = build({
      connections: [conexao()],
      live: {
        'conn-1': grant(fimDoDia('2026-10-20'), { executionRevision: 3 }),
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
    expect(chaves).toHaveLength(2);
    expect(chaves[1]).toEqual(chaves[0]);
  });

  it('nenhum segredo, impressao digital ou aplicativo sai no alerta', async () => {
    const { alertas, run } = build({
      connections: [conexao()],
      live: {
        'conn-1': grant(fimDoDia('2026-10-20'), {
          clientId: 'client-teste',
          credentialFingerprint: 'f'.repeat(64),
        }),
      },
    });
    await run();
    const texto = JSON.stringify(alertas());
    expect(texto).not.toContain(CREDENTIAL.clientSecret);
    expect(texto).not.toContain(CREDENTIAL.clientId);
    expect(texto).not.toContain(FINGERPRINT);
    expect(texto).not.toContain('f'.repeat(64));
    expect(texto).not.toContain('credentialFingerprint');
  });
});
