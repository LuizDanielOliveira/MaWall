import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadGatewayException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationConnectionStatus, IntegrationMode } from '@prisma/client';
import { IntegrationAdapterError } from './contracts/integration-adapter';
import { IfoodProductionDenied } from './ifood-production-policy';
import {
  IntegrationConnectionsService,
  integrationSourceConfig,
  OPERATIONAL_INTEGRATION_CONFIG_KEYS,
} from './integration-connections.service';

describe('IntegrationConnectionsService activation policy', () => {
  function setup(input: {
    status: IntegrationConnectionStatus;
    entitlementEnabled?: boolean;
    limit?: number | null;
    otherConnections?: number;
    config?: Record<string, unknown>;
    provider?: 'ifood' | 'fixture-br-pos' | 'ninetynine-food';
    stateful?: boolean;
    production?: boolean;
    productionAuthorized?: boolean;
    /** Variaveis a mais no ambiente de producao (so com `production`). */
    env?: Record<string, string>;
  }) {
    const updatedAt = new Date('2026-07-14T12:00:00.000Z');
    const connection = {
      id: 'connection-1',
      publicId: 'public-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: input.provider ?? 'fixture-br-pos',
      adapterVersion: 1,
      executionRevision: 3,
      mode:
        input.provider === 'ifood'
          ? IntegrationMode.READ_ONLY
          : IntegrationMode.SHADOW_READ_ONLY,
      secretRef: null as string | null,
      externalAccountRef: null,
      config: input.config ?? {},
      status: input.status,
      updatedAt,
    };
    const scopedSnapshot = (args: unknown) => {
      const where = requireRecord(requireRecord(args, 'query').where, 'where');
      const persisted: Record<string, unknown> = connection;
      if (
        ['id', 'publicId', 'tenantId', 'branchId'].some(
          (key) => where[key] !== undefined && where[key] !== persisted[key],
        )
      ) {
        return null;
      }
      return {
        ...connection,
        config: structuredClone(connection.config),
        updatedAt: new Date(connection.updatedAt),
      };
    };
    const applyStatefulUpdate = (args: unknown) => {
      const update = requireRecord(args, 'update');
      const where = requireRecord(update.where, 'where');
      const persisted: Record<string, unknown> = connection;
      const matches = Object.entries(where).every(([key, value]) =>
        value instanceof Date
          ? persisted[key] instanceof Date &&
            persisted[key].getTime() === value.getTime()
          : persisted[key] === value,
      );
      if (!matches) return { count: 0 };
      Object.assign(connection, requireRecord(update.data, 'data'), {
        updatedAt: new Date(connection.updatedAt.getTime() + 1),
      });
      return { count: 1 };
    };
    /**
     * A reivindicacao do merchant (INT-IFOOD-001) e a UNICA consulta deste
     * servico com `config.path` no where, e ela pergunta por OUTRA conexao —
     * devolver a propria linha aqui faria toda conexao com merchantId se
     * recusar a si mesma. O dublê separa pela forma do where, como o do
     * `describe` de reivindicacao mais abaixo.
     */
    const findFirst = jest.fn<(input?: unknown) => Promise<unknown>>(
      (args?: unknown) => {
        const where =
          (args as { where?: Record<string, unknown> })?.where ?? {};
        if ('config' in where) return Promise.resolve(null);
        return Promise.resolve(
          input.stateful ? scopedSnapshot(args) : connection,
        );
      },
    );
    const captured: {
      transactionalUpdate: unknown;
      outsideUpdate: unknown;
      transactionalCount: number;
    } = {
      transactionalUpdate: undefined,
      outsideUpdate: undefined,
      transactionalCount: 1,
    };
    const transactionalUpdateMany = jest.fn((updateInput: unknown) => {
      captured.transactionalUpdate = updateInput;
      if (input.stateful)
        return Promise.resolve(applyStatefulUpdate(updateInput));
      return Promise.resolve({ count: captured.transactionalCount });
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      brand: { count: jest.fn().mockResolvedValue(0) },
      integrationConnection: {
        findFirst,
        count: jest.fn().mockResolvedValue(input.otherConnections ?? 0),
        updateMany: transactionalUpdateMany,
        findUniqueOrThrow: jest.fn().mockResolvedValue(connection),
      },
      integrationExternalRecord: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const outsideUpdateMany = jest.fn((updateInput: unknown) => {
      captured.outsideUpdate = updateInput;
      if (input.stateful)
        return Promise.resolve(applyStatefulUpdate(updateInput));
      return Promise.resolve({ count: 0 });
    });
    const prisma = {
      integrationConnection: {
        findFirst: jest.fn((args: unknown) =>
          Promise.resolve(input.stateful ? scopedSnapshot(args) : connection),
        ),
        findMany: jest.fn().mockResolvedValue([connection]),
        updateMany: outsideUpdateMany,
      },
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const adapter = {
      contractVersion: 1,
      mode: input.provider === 'ifood' ? 'READ_ONLY' : 'SHADOW_READ_ONLY',
      testConnection: jest.fn(
        (context: unknown): Promise<{ ok: boolean; code: string }> => {
          void context;
          return Promise.reject(new Error('testConnection mock not primed'));
        },
      ),
    };
    const registry = { get: jest.fn().mockReturnValue(adapter) };
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({
        enabled: input.entitlementEnabled ?? true,
        limit: input.limit ?? 1,
      }),
    };
    const secrets = { isScopedFor: jest.fn().mockReturnValue(true) };
    const productionGrants = {
      hasAnyGrant: jest
        .fn()
        .mockResolvedValue(input.productionAuthorized ?? false),
    };
    return {
      service: new IntegrationConnectionsService(
        prisma as never,
        registry as never,
        entitlements as never,
        secrets as never,
        { create: jest.fn().mockResolvedValue(undefined) } as never,
        undefined,
        input.production
          ? new ConfigService({ NODE_ENV: 'production', ...input.env })
          : undefined,
        productionGrants as never,
      ),
      adapter,
      prisma,
      tx,
      captured,
      connection,
      productionGrants,
    };
  }

  it('management release scope accepts iFood and rejects other providers only in production', () => {
    const production = setup({
      provider: 'ifood',
      status: 'DRAFT',
      production: true,
    });
    expect(() =>
      production.service.assertManagementScope({ provider: 'ifood' }),
    ).not.toThrow();
    expect(() =>
      production.service.assertManagementScope({ provider: 'fixture-br-pos' }),
    ).toThrow('Gestao deste provider indisponivel no release.');
    const testing = setup({ provider: 'fixture-br-pos', status: 'DRAFT' });
    expect(() =>
      testing.service.assertManagementScope({ provider: 'fixture-br-pos' }),
    ).not.toThrow();
  });

  describe('initial iFood ownership verification', () => {
    it('keeps successful production diagnostics DRAFT without a durable grant', async () => {
      const { service, adapter, connection } = setup({
        provider: 'ifood',
        status: 'DRAFT',
        stateful: true,
        production: true,
      });
      adapter.testConnection.mockResolvedValue({
        ok: true,
        code: 'IFOOD_AUTHENTICATED_READ_ONLY',
      });
      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).resolves.toMatchObject({
        ok: true,
        details: { productionAuthorized: false, executionRevision: 3 },
      });
      expect(connection.status).toBe('DRAFT');
    });

    it('does not execute another provider diagnostic in the production Orders pilot', async () => {
      const { service, adapter } = setup({
        provider: 'fixture-br-pos',
        status: 'DRAFT',
        production: true,
      });
      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).rejects.toThrow('Diagnostico externo deste provider indisponivel');
      expect(adapter.testConnection).not.toHaveBeenCalled();
    });

    it('serializes only public IDs and presence of the sealed secret', async () => {
      const { service, connection } = setup({
        provider: 'ifood',
        status: 'DRAFT',
        config: {
          merchantId: 'merchant',
          clientId: 'app',
          nested: { accessToken: 'must-not-leak' },
        },
      });
      connection.secretRef = 'sealed-do-not-return';
      const rows = await service.list('tenant-1', 'branch-1');
      expect(rows[0]).toMatchObject({
        hasSecret: true,
        config: { merchantId: 'merchant', clientId: 'app', nested: {} },
      });
      expect(JSON.stringify(rows)).not.toMatch(
        /sealed-do-not-return|must-not-leak|secretRef/,
      );
    });
    const ifood = (
      status: IntegrationConnectionStatus = IntegrationConnectionStatus.DRAFT,
    ) => setup({ provider: 'ifood', status, stateful: true });

    it.each([
      'IFOOD_AUTH_FAILED',
      'IFOOD_MERCHANT_PROBE_FAILED',
      'NETWORK_ERROR',
    ])(
      'keeps a new connection DRAFT after repeated %s failures',
      async (code) => {
        const { service, adapter, connection, captured } = ifood();
        const error = Object.assign(new Error('probe failed'), { code });
        adapter.testConnection.mockRejectedValue(error);

        for (let attempt = 0; attempt < 2; attempt += 1) {
          await expect(
            service.test('tenant-1', 'branch-1', 'public-1'),
          ).rejects.toBe(error);
          expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
        }
        expect(captured.outsideUpdate).toMatchObject({
          where: {
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            status: 'DRAFT',
            executionRevision: 3,
          },
          data: { status: 'DRAFT', lastErrorCode: code },
        });
      },
    );

    it('keeps a new connection DRAFT when the adapter returns ok=false', async () => {
      const { service, adapter, connection } = ifood();
      adapter.testConnection.mockResolvedValue({
        ok: false,
        code: 'IFOOD_AUTH_FAILED',
      });

      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).resolves.toEqual({
        ok: false,
        code: 'IFOOD_AUTH_FAILED',
      });
      expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
    });

    it('activates after success and preserves the live connection through later transient failures', async () => {
      const { service, adapter, connection } = ifood();
      adapter.testConnection.mockResolvedValueOnce({
        ok: true,
        code: 'IFOOD_AUTHENTICATED_READ_ONLY',
      });
      await service.test('tenant-1', 'branch-1', 'public-1');
      expect(connection.status).toBe(IntegrationConnectionStatus.ACTIVE);

      const error = Object.assign(new Error('provider unavailable'), {
        code: 'IFOOD_MERCHANT_PROBE_FAILED',
      });
      adapter.testConnection.mockRejectedValue(error);
      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).rejects.toBe(error);
      expect(connection.status).toBe(IntegrationConnectionStatus.DEGRADED);

      adapter.testConnection.mockResolvedValue({
        ok: false,
        code: 'PROVIDER_UNAVAILABLE',
      });
      await service.test('tenant-1', 'branch-1', 'public-1');
      expect(connection.status).toBe(IntegrationConnectionStatus.DEGRADED);
    });

    it.each(['throw', 'return'] as const)(
      'returns to DRAFT when merchant ownership is revoked (%s)',
      async (outcome) => {
        const { service, adapter, connection } = ifood(
          IntegrationConnectionStatus.ACTIVE,
        );
        const code = 'IFOOD_MERCHANT_NOT_OWNED';
        if (outcome === 'throw') {
          const error = Object.assign(new Error('not owned'), { code });
          adapter.testConnection.mockRejectedValue(error);
          await expect(
            service.test('tenant-1', 'branch-1', 'public-1'),
          ).rejects.toBe(error);
        } else {
          adapter.testConnection.mockResolvedValue({ ok: false, code });
          await service.test('tenant-1', 'branch-1', 'public-1');
        }
        expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
      },
    );

    /*
     * A recusa do adapter e um Error puro. Antes, a rota /test caia no 500
     * generico do Nest e o painel so via o codigo depois, em `lastErrorCode`.
     * Agora ela vira 502 com `{code, message, retryable}` — a mesma forma da
     * importacao e da publicacao de catalogo — DEPOIS de gravar o desfecho na
     * conexao (DRAFT + lastErrorCode), que continua sendo o efeito colateral.
     */
    it.each([
      {
        code: 'IFOOD_MERCHANT_NOT_OWNED',
        retryable: false,
        message:
          'A credencial nao declara a loja merchant-1 entre as suas (2 lojas na resposta do parceiro).',
      },
      {
        code: 'IFOOD_MERCHANT_PROBE_FAILED',
        retryable: true,
        message: 'Sondagem de merchants recusada com HTTP 503.',
      },
    ])(
      'answers the adapter refusal $code as HTTP 502 with the code, after keeping the draft DRAFT',
      async ({ code, retryable, message }) => {
        const { service, adapter, connection, captured } = ifood();
        const refusal = new IntegrationAdapterError(code, message, retryable);
        refusal.providerCauses = ['partner-cause-must-not-leak'];
        adapter.testConnection.mockRejectedValue(refusal);

        let caught: unknown;
        try {
          await service.test('tenant-1', 'branch-1', 'public-1');
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(BadGatewayException);
        const http = caught as BadGatewayException;
        expect(http.getStatus()).toBe(502);
        expect(http.getResponse()).toEqual({ code, message, retryable });
        expect(JSON.stringify(http.getResponse())).not.toContain(
          'partner-cause-must-not-leak',
        );
        expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
        expect(captured.outsideUpdate).toMatchObject({
          data: { status: 'DRAFT', lastErrorCode: code },
        });
      },
    );

    it('answers a production policy denial as HTTP 502 with its code', async () => {
      const { service, adapter, connection, captured } = ifood();
      adapter.testConnection.mockRejectedValue(
        new IfoodProductionDenied('IFOOD_PRODUCTION_SOURCE_CHANGED'),
      );
      let caught: unknown;
      try {
        await service.test('tenant-1', 'branch-1', 'public-1');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BadGatewayException);
      expect((caught as BadGatewayException).getResponse()).toEqual({
        code: 'IFOOD_PRODUCTION_SOURCE_CHANGED',
        message: 'IFOOD_PRODUCTION_SOURCE_CHANGED',
        retryable: false,
      });
      expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
      expect(captured.outsideUpdate).toMatchObject({
        data: { lastErrorCode: 'IFOOD_PRODUCTION_SOURCE_CHANGED' },
      });
    });

    it('answers a transient probe failure of a live connection as 502 and leaves it DEGRADED', async () => {
      const { service, adapter, connection } = ifood(
        IntegrationConnectionStatus.ACTIVE,
      );
      adapter.testConnection.mockRejectedValue(
        new IntegrationAdapterError(
          'IFOOD_MERCHANT_PROBE_FAILED',
          'Sondagem de merchants recusada com HTTP 500.',
          true,
        ),
      );
      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).rejects.toMatchObject({
        response: { code: 'IFOOD_MERCHANT_PROBE_FAILED', retryable: true },
      });
      expect(connection.status).toBe(IntegrationConnectionStatus.DEGRADED);
    });

    /*
     * 26/09/2026 — o app de producao so tem Order e Events. A recusa POR
     * MODULO do GET /merchants (IFOOD_MERCHANT_MODULE_REFUSED) mantem o
     * rascunho DRAFT, chega ao painel como 502 com o code e fica gravada
     * FORA do `lastErrorCode` (que o polling limpa): e a sonda persistida
     * que a tela le como `merchantProbe` e que o grant consulta.
     */
    describe('recusa por modulo (app sem o modulo Merchant)', () => {
      const moduleRefused = () =>
        new IntegrationAdapterError(
          'IFOOD_MERCHANT_MODULE_REFUSED',
          'Listagem de merchants recusada com HTTP 403 (modulo Merchant nao liberado para o app): Forbidden',
        );

      it('mantem o rascunho DRAFT, grava a sonda e responde 502 com o code', async () => {
        const { service, adapter, connection, captured } = ifood();
        adapter.testConnection.mockRejectedValue(moduleRefused());
        await expect(
          service.test('tenant-1', 'branch-1', 'public-1'),
        ).rejects.toMatchObject({
          response: { code: 'IFOOD_MERCHANT_MODULE_REFUSED', retryable: false },
        });
        expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
        expect(captured.outsideUpdate).toMatchObject({
          data: {
            status: 'DRAFT',
            lastErrorCode: 'IFOOD_MERCHANT_MODULE_REFUSED',
            ifoodMerchantProbe: 'MODULE_REFUSED',
          },
        });
        const data = (
          captured.outsideUpdate as { data: Record<string, unknown> }
        ).data;
        expect(data.ifoodMerchantProbeAt).toBeInstanceOf(Date);
      });

      it('primeira recusa por modulo numa conexao viva segue a regra geral: DEGRADED', async () => {
        const { service, adapter, connection } = ifood(
          IntegrationConnectionStatus.ACTIVE,
        );
        adapter.testConnection.mockRejectedValue(moduleRefused());
        await expect(
          service.test('tenant-1', 'branch-1', 'public-1'),
        ).rejects.toBeInstanceOf(BadGatewayException);
        expect(connection.status).toBe(IntegrationConnectionStatus.DEGRADED);
      });

      it('recusa por modulo JA CONHECIDA numa conexao viva (grant com dispensa) nao a derruba nem apaga o lastErrorCode', async () => {
        const { service, adapter, connection, captured } = ifood(
          IntegrationConnectionStatus.ACTIVE,
        );
        Object.assign(connection, {
          ifoodMerchantProbe: 'MODULE_REFUSED',
          lastErrorCode: null,
        });
        adapter.testConnection.mockRejectedValue(moduleRefused());
        await expect(
          service.test('tenant-1', 'branch-1', 'public-1'),
        ).rejects.toMatchObject({
          response: { code: 'IFOOD_MERCHANT_MODULE_REFUSED' },
        });
        expect(connection.status).toBe(IntegrationConnectionStatus.ACTIVE);
        const data = (
          captured.outsideUpdate as { data: Record<string, unknown> }
        ).data;
        expect(data).not.toHaveProperty('status');
        expect(data).not.toHaveProperty('lastErrorCode');
        expect(data).toMatchObject({ ifoodMerchantProbe: 'MODULE_REFUSED' });
      });

      it('a sonda positiva grava OWNED e a negativa por posse grava NOT_OWNED', async () => {
        const { service, adapter, captured } = ifood();
        adapter.testConnection.mockResolvedValueOnce({
          ok: true,
          code: 'IFOOD_AUTHENTICATED_READ_ONLY',
        });
        await service.test('tenant-1', 'branch-1', 'public-1');
        expect(captured.transactionalUpdate).toMatchObject({
          data: { status: 'ACTIVE', ifoodMerchantProbe: 'OWNED' },
        });
        adapter.testConnection.mockRejectedValue(
          new IntegrationAdapterError('IFOOD_MERCHANT_NOT_OWNED', 'nao e sua'),
        );
        await expect(
          service.test('tenant-1', 'branch-1', 'public-1'),
        ).rejects.toBeInstanceOf(BadGatewayException);
        expect(captured.outsideUpdate).toMatchObject({
          data: { status: 'DRAFT', ifoodMerchantProbe: 'NOT_OWNED' },
        });
      });

      it('falha ANTES da sonda (401 do token) nao toca a sonda gravada', async () => {
        const { service, adapter, captured } = ifood();
        adapter.testConnection.mockRejectedValue(
          new IntegrationAdapterError('IFOOD_AUTH_FAILED', 'HTTP 401'),
        );
        await expect(
          service.test('tenant-1', 'branch-1', 'public-1'),
        ).rejects.toBeInstanceOf(BadGatewayException);
        const data = (
          captured.outsideUpdate as { data: Record<string, unknown> }
        ).data;
        expect(data).toMatchObject({ lastErrorCode: 'IFOOD_AUTH_FAILED' });
        expect(data).not.toHaveProperty('ifoodMerchantProbe');
      });

      it('a listagem expõe merchantProbe e merchantAuthorizationConfirmedAt com os nomes do contrato', async () => {
        const { service, connection } = setup({
          provider: 'ifood',
          status: 'DRAFT',
        });
        const confirmedAt = new Date('2026-09-26T13:00:00.000Z');
        Object.assign(connection, {
          ifoodMerchantProbe: 'MODULE_REFUSED',
          merchantAuthorizationConfirmedAt: confirmedAt,
        });
        const [row] = await service.list('tenant-1', 'branch-1');
        expect(row).toMatchObject({
          merchantProbe: 'MODULE_REFUSED',
          merchantAuthorizationConfirmedAt: confirmedAt,
        });
        expect(row).not.toHaveProperty('ifoodMerchantProbe');
        const [fresh] = await setup({
          provider: 'ifood',
          status: 'DRAFT',
        }).service.list('tenant-1', 'branch-1');
        expect(fresh).toMatchObject({
          merchantProbe: 'UNKNOWN',
          merchantAuthorizationConfirmedAt: null,
        });
      });
    });

    it.each([
      IntegrationConnectionStatus.PAUSED,
      IntegrationConnectionStatus.DISCONNECTED,
    ])(
      'does not contact the provider for an explicitly %s connection',
      async (status) => {
        const { service, adapter } = ifood(status);
        await expectResponseCode(
          service.test('tenant-1', 'branch-1', 'public-1'),
          'INTEGRATION_CONNECTION_INACTIVE',
        );
        expect(adapter.testConnection).not.toHaveBeenCalled();
      },
    );

    it('does not revive a connection paused while the provider request fails', async () => {
      const { service, adapter, connection } = ifood(
        IntegrationConnectionStatus.ACTIVE,
      );
      const error = new Error('network unavailable');
      adapter.testConnection.mockImplementation(() => {
        connection.status = IntegrationConnectionStatus.PAUSED;
        connection.updatedAt = new Date(connection.updatedAt.getTime() + 1);
        return Promise.reject(error);
      });
      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).rejects.toBe(error);
      expect(connection.status).toBe(IntegrationConnectionStatus.PAUSED);
    });

    it('does not activate a replacement credential using the old request result', async () => {
      const { service, adapter, connection, captured } = ifood();
      adapter.testConnection.mockImplementation(() => {
        connection.secretRef = 'scoped:v1:replacement';
        connection.executionRevision += 1;
        // Same-millisecond update: the source revision must still reject it.
        return Promise.resolve({
          ok: true,
          code: 'IFOOD_AUTHENTICATED_READ_ONLY',
        });
      });
      await expectResponseCode(
        service.test('tenant-1', 'branch-1', 'public-1'),
        'INTEGRATION_CONNECTION_STATE_CHANGED',
      );
      expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
      expect(connection.secretRef).toBe('scoped:v1:replacement');
      expect(captured.transactionalUpdate).toMatchObject({
        where: { executionRevision: 3 },
      });
      expect(captured.outsideUpdate).toMatchObject({
        where: { executionRevision: 3 },
      });
    });

    it.each([
      ['tenant-2', 'branch-1'],
      ['tenant-1', 'branch-2'],
    ])(
      'does not test another tenant or branch (%s/%s)',
      async (tenantId, branchId) => {
        const { service, adapter, connection } = ifood();
        await expect(
          service.test(tenantId, branchId, 'public-1'),
        ).rejects.toThrow();
        expect(adapter.testConnection).not.toHaveBeenCalled();
        expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
      },
    );
  });

  /**
   * H-3 (16/11/2026): em producao a conexao da 99Food nascia DRAFT e o
   * "Testar antes de ativar" respondia 403 — so o iFood tinha diagnostico.
   * Nenhuma rota tirava a 99Food do rascunho, e a sincronia, o escoamento e o
   * webhook so atendem conexao viva.
   *
   * Com a chave de producao da 99Food (`NINETYNINE_FOOD_PRODUCTION_ENABLED`)
   * o teste da credencial ativa a conexao dela, e so dela, com as mesmas
   * guardas do iFood: falha no primeiro teste nao deixa viva, e o resultado de
   * uma credencial que mudou no meio do teste nao vale. O iFood segue pedindo a
   * liberacao de producao.
   */
  describe('99Food em producao: o teste que ativa a conexao', () => {
    const ABERTA = { NINETYNINE_FOOD_PRODUCTION_ENABLED: 'true' };
    const ninetyNine = (
      status: IntegrationConnectionStatus = IntegrationConnectionStatus.DRAFT,
      env: Record<string, string> = ABERTA,
    ) =>
      setup({
        provider: 'ninetynine-food',
        status,
        stateful: true,
        production: true,
        env,
      });
    const tokenOk = { ok: true, code: 'NINETYNINE_FOOD_TOKEN_OK' };

    it('com a chave de producao, a credencial provada ativa a conexao', async () => {
      const { service, adapter, connection, productionGrants } = ninetyNine();
      adapter.testConnection.mockResolvedValue(tokenOk);

      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).resolves.toEqual(tokenOk);
      expect(adapter.testConnection).toHaveBeenCalledTimes(1);
      expect(connection).toMatchObject({
        status: IntegrationConnectionStatus.ACTIVE,
        lastErrorCode: null,
      });
      // A liberacao de producao e do iFood: a 99Food nao passa por ela.
      expect(productionGrants.hasAnyGrant).not.toHaveBeenCalled();
    });

    it('sem a chave de producao (ou com ela desligada), segue 403 sem chamar a 99Food', async () => {
      const envs: Record<string, string>[] = [
        {},
        { NINETYNINE_FOOD_PRODUCTION_ENABLED: 'false' },
      ];
      for (const env of envs) {
        const { service, adapter, connection } = ninetyNine(
          IntegrationConnectionStatus.DRAFT,
          env,
        );
        await expect(
          service.test('tenant-1', 'branch-1', 'public-1'),
        ).rejects.toThrow('Diagnostico externo deste provider indisponivel');
        expect(adapter.testConnection).not.toHaveBeenCalled();
        expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
      }
    });

    it('a chave da 99Food nao abre o teste para outro provedor', async () => {
      const { service, adapter } = setup({
        provider: 'fixture-br-pos',
        status: IntegrationConnectionStatus.DRAFT,
        production: true,
        env: ABERTA,
      });
      await expect(
        service.test('tenant-1', 'branch-1', 'public-1'),
      ).rejects.toThrow('Diagnostico externo deste provider indisponivel');
      expect(adapter.testConnection).not.toHaveBeenCalled();
    });

    it.each(['NINETYNINE_FOOD_TOKEN_UNAVAILABLE', 'NETWORK_ERROR'])(
      'falha no primeiro teste (%s) mantem DRAFT: conexao nao provada nao fica viva',
      async (code) => {
        const recusa = ninetyNine();
        recusa.adapter.testConnection.mockResolvedValue({ ok: false, code });
        await expect(
          recusa.service.test('tenant-1', 'branch-1', 'public-1'),
        ).resolves.toEqual({ ok: false, code });
        expect(recusa.connection.status).toBe(
          IntegrationConnectionStatus.DRAFT,
        );

        const lancou = ninetyNine();
        const error = Object.assign(new Error('falhou'), { code });
        lancou.adapter.testConnection.mockRejectedValue(error);
        await expect(
          lancou.service.test('tenant-1', 'branch-1', 'public-1'),
        ).rejects.toBe(error);
        expect(lancou.connection).toMatchObject({
          status: IntegrationConnectionStatus.DRAFT,
          lastErrorCode: code,
        });
      },
    );

    it('conexao viva que falha fica DEGRADED (segue viva) e volta a ACTIVE', async () => {
      const { service, adapter, connection } = ninetyNine(
        IntegrationConnectionStatus.ACTIVE,
      );
      adapter.testConnection.mockResolvedValueOnce({
        ok: false,
        code: 'NINETYNINE_FOOD_UNAVAILABLE',
      });
      await service.test('tenant-1', 'branch-1', 'public-1');
      expect(connection.status).toBe(IntegrationConnectionStatus.DEGRADED);

      adapter.testConnection.mockResolvedValueOnce(tokenOk);
      await service.test('tenant-1', 'branch-1', 'public-1');
      expect(connection.status).toBe(IntegrationConnectionStatus.ACTIVE);
    });

    it('nao ativa com o resultado de uma credencial que mudou durante o teste', async () => {
      const { service, adapter, connection } = ninetyNine();
      adapter.testConnection.mockImplementation(() => {
        connection.executionRevision += 1;
        return Promise.resolve(tokenOk);
      });
      await expectResponseCode(
        service.test('tenant-1', 'branch-1', 'public-1'),
        'INTEGRATION_CONNECTION_STATE_CHANGED',
      );
      expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
    });

    it('o caminho inteiro: pausar, voltar a rascunho pelo PATCH e reativar pelo teste', async () => {
      const { service, adapter, connection } = ninetyNine(
        IntegrationConnectionStatus.ACTIVE,
      );
      await service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.PAUSED,
      });
      expect(connection.status).toBe(IntegrationConnectionStatus.PAUSED);
      await expectResponseCode(
        service.test('tenant-1', 'branch-1', 'public-1'),
        'INTEGRATION_CONNECTION_INACTIVE',
      );
      expect(adapter.testConnection).not.toHaveBeenCalled();

      await service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.DRAFT,
      });
      expect(connection.status).toBe(IntegrationConnectionStatus.DRAFT);
      adapter.testConnection.mockResolvedValue(tokenOk);
      await service.test('tenant-1', 'branch-1', 'public-1');
      expect(connection.status).toBe(IntegrationConnectionStatus.ACTIVE);
    });

    it('o iFood segue pedindo a liberacao de producao, com a chave da 99Food ligada', async () => {
      for (const productionAuthorized of [false, true]) {
        const { service, adapter, connection, productionGrants } = setup({
          provider: 'ifood',
          status: IntegrationConnectionStatus.DRAFT,
          stateful: true,
          production: true,
          productionAuthorized,
          env: ABERTA,
        });
        adapter.testConnection.mockResolvedValue({
          ok: true,
          code: 'IFOOD_AUTHENTICATED_READ_ONLY',
        });
        await expect(
          service.test('tenant-1', 'branch-1', 'public-1'),
        ).resolves.toMatchObject({
          ok: true,
          details: { productionAuthorized, executionRevision: 3 },
        });
        expect(productionGrants.hasAnyGrant).toHaveBeenCalledTimes(1);
        expect(connection.status).toBe(
          productionAuthorized
            ? IntegrationConnectionStatus.ACTIVE
            : IntegrationConnectionStatus.DRAFT,
        );
      }
    });
  });

  it('never lets connection test reactivate a disconnected connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DISCONNECTED,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('never lets connection test reactivate a paused connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.PAUSED,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('rechecks quota before test can activate an old connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
      limit: 1,
      otherConnections: 1,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_QUOTA_EXCEEDED',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('fails closed when the current subscription no longer enables integrations', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
      entitlementEnabled: false,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'COMMERCIAL_CAPABILITY_DISABLED',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('preserves a pause applied while the external health request is running', async () => {
    const { service, adapter, tx, captured } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
    });
    adapter.testConnection.mockImplementation(() => {
      tx.integrationConnection.findFirst.mockResolvedValue({
        status: IntegrationConnectionStatus.PAUSED,
        updatedAt: new Date('2026-07-14T12:00:01.000Z'),
      });
      return Promise.resolve({ ok: true, code: 'HEALTHY' });
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
    const fallbackUpdate = requireRecord(
      captured.outsideUpdate,
      'fallback connection update',
    );
    const fallbackWhere = requireRecord(fallbackUpdate.where, 'fallback where');
    expect(fallbackWhere.status).toEqual({
      in: [
        IntegrationConnectionStatus.DRAFT,
        IntegrationConnectionStatus.ACTIVE,
        IntegrationConnectionStatus.DEGRADED,
      ],
    });
  });

  it('uses compare-and-swap before applying a successful health result', async () => {
    const { service, adapter, captured } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
    });
    adapter.testConnection.mockResolvedValue({ ok: true, code: 'HEALTHY' });
    captured.transactionalCount = 0;
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_STATE_CHANGED',
    );
    const healthUpdate = requireRecord(
      captured.transactionalUpdate,
      'health connection update',
    );
    const healthWhere = requireRecord(healthUpdate.where, 'health where');
    expect(healthWhere.status).toBe(IntegrationConnectionStatus.DEGRADED);
    expect(healthWhere.updatedAt).toEqual(new Date('2026-07-14T12:00:00.000Z'));
  });

  it('treats DISCONNECTED as terminal for PATCH state transitions', async () => {
    const { service, tx } = setup({
      status: IntegrationConnectionStatus.DISCONNECTED,
    });
    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.PAUSED,
      }),
      'INTEGRATION_CONNECTION_TERMINAL',
    );
    expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
  });

  it('uses compare-and-swap for concurrent PATCH state changes', async () => {
    const { service, captured } = setup({
      status: IntegrationConnectionStatus.ACTIVE,
    });
    captured.transactionalCount = 0;
    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.PAUSED,
      }),
      'INTEGRATION_CONNECTION_STATE_CHANGED',
    );
    const patchUpdate = requireRecord(
      captured.transactionalUpdate,
      'patch connection update',
    );
    const patchWhere = requireRecord(patchUpdate.where, 'patch where');
    expect(patchWhere.status).toBe(IntegrationConnectionStatus.ACTIVE);
    expect(patchWhere.updatedAt).toEqual(new Date('2026-07-14T12:00:00.000Z'));
  });

  /**
   * O PATCH de config MESCLA sobre o existente — nunca substitui a coluna.
   *
   * O painel de comissao envia apenas `{ commissionBps }`; sem a mescla isso
   * apagava merchantId/clientId do config do iFood, a sincronizacao seguinte
   * morria em IFOOD_CONFIG_INVALID e o trigger de revisao derrubava a conexao
   * para DRAFT — salvar a comissao (exatamente a acao que o relatorio de
   * canais manda o dono fazer) quebrava a integracao inteira.
   */
  describe('PATCH de config', () => {
    it('mescla o patch sobre o config existente em vez de substituir a coluna', async () => {
      const { service, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', clientId: 'client-1' },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: 1250 },
      });
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      const data = requireRecord(update.data, 'config update data');
      // Sem a mescla o config viraria `{ commissionBps }` sozinho: merchantId
      // sumiria e a proxima sincronizacao morreria em IFOOD_CONFIG_INVALID.
      expect(data.config).toEqual({
        merchantId: 'merchant-1',
        clientId: 'client-1',
        commissionBps: 1250,
      });
    });

    it('null explicito no patch REMOVE a chave em vez de gravar null', async () => {
      const { service, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1200 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: null },
      });
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      const data = requireRecord(update.data, 'config update data');
      // Com mescla, o unico jeito de DESconfigurar e o null explicito — e ele
      // remove a chave, porque `commissionBps: null` gravado leria como lixo.
      expect(data.config).toEqual({ merchantId: 'merchant-1' });
    });

    it('editar so a comissao NAO conta como troca de fonte', async () => {
      const { service, tx } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1000 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: 1250 },
      });
      // Troca de fonte apaga espelhos nao commitados e audita revisao — para
      // uma edicao de ESTIMATIVA financeira isso derrubaria a conexao. O
      // espelho SQL do fingerprint (integration_source_config) tambem ignora
      // commissionBps, senao o trigger derrubaria por fora do JS.
      expect(tx.integrationExternalRecord.deleteMany).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });

    it('editar as taxas novas (comissao iFood entrega, taxa de pagamento) tambem NAO conta como troca de fonte', async () => {
      const { service, tx, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1200 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBpsIfoodDelivery: 2300, paymentFeeBps: 320 },
      });
      // Mesma razao do commissionBps: sao parametros FINANCEIROS congelados
      // por pedido. Se qualquer um deles entrasse no fingerprint, salvar o
      // preset do Plano Entrega Flex derrubaria a conexao para DRAFT. O
      // espelho SQL (integration_source_config, migration
      // 20260731130000_channel_logistics_and_finance_v2) descarta as mesmas
      // chaves — os dois mudam juntos.
      expect(tx.integrationExternalRecord.deleteMany).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      expect(requireRecord(update.data, 'config update data').config).toEqual({
        merchantId: 'merchant-1',
        commissionBps: 1200,
        commissionBpsIfoodDelivery: 2300,
        paymentFeeBps: 320,
      });
    });

    it('trocar merchantId continua sendo troca de fonte', async () => {
      const { service, tx } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1000 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { merchantId: 'merchant-2' },
      });
      // A mescla nao pode esconder mudanca REAL de fonte: outro merchant e
      // outro universo de pedidos, os espelhos antigos nao valem mais.
      expect(tx.integrationExternalRecord.deleteMany).toHaveBeenCalled();
    });

    it('PATCH e listagem devolvem o config: e dele que a tela le a comissao salva', async () => {
      const { service, tx, prisma } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1' },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: 1250 },
      });
      const patchQuery = requireRecord(
        (
          tx.integrationConnection.findUniqueOrThrow.mock.calls as unknown[][]
        )[0][0],
        'patch response query',
      );
      // Sem o config na resposta, o cache da tela (`{ ...item, ...updated }`)
      // manteria o valor velho e o aviso "sem comissao" persistiria logo
      // depois de o salvamento ser confirmado.
      expect(
        requireRecord(patchQuery.select, 'patch response select').config,
      ).toBe(true);

      await service.list('tenant-1', 'branch-1');
      const listQuery = requireRecord(
        (prisma.integrationConnection.findMany.mock.calls as unknown[][])[0][0],
        'list query',
      );
      expect(requireRecord(listQuery.select, 'list select').config).toBe(true);
      expect(requireRecord(listQuery.where, 'list where').tenantId).toBe(
        'tenant-1',
      );
    });

    it('ligar o aceite automatico NAO conta como troca de fonte', async () => {
      const { service, tx, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1' },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { autoAcceptOrders: true },
      });
      // Um liga/desliga de automatismo derrubando a conexao para DRAFT,
      // apagando espelhos nao commitados e zerando cursores seria a troca mais
      // cara ja feita por um toggle.
      expect(tx.integrationExternalRecord.deleteMany).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      expect(requireRecord(update.data, 'config update data').config).toEqual({
        merchantId: 'merchant-1',
        autoAcceptOrders: true,
      });
    });

    it('desligar o aceite automatico persiste `false`, nao apaga a chave', async () => {
      const { service, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', autoAcceptOrders: true },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { autoAcceptOrders: false },
      });
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      // `false` e resposta explicita ("o dono desligou"), enquanto a AUSENCIA
      // da chave e so "nunca foi configurado". Ambas desligam o automatismo
      // (`=== true` estrito), mas so a primeira e auditavel na leitura.
      expect(requireRecord(update.data, 'config update data').config).toEqual({
        merchantId: 'merchant-1',
        autoAcceptOrders: false,
      });
    });
  });
});

/**
 * A funcao SQL `integration_source_config` e a mesma regra do JS rodando dentro
 * do banco (o trigger de revisao a usa). Se as duas listas se afastarem, salvar
 * uma chave operacional pelo painel passa no JS e o TRIGGER derruba a conexao
 * para DRAFT mesmo assim — falha invisivel no code review, cara em producao.
 */
describe('espelho SQL das chaves operacionais do config', () => {
  const migrationsRoot = join(process.cwd(), 'prisma', 'migrations');

  /**
   * A ULTIMA migration que redefine a funcao e quem vale no banco — procurar
   * por nome fixo deixaria o teste verde apontando para uma versao morta.
   */
  function keysDroppedBySql(): string[] {
    const redefinitions = readdirSync(migrationsRoot)
      .filter((entry) => /^\d{14}_/.test(entry))
      .sort()
      .map((entry) => join(migrationsRoot, entry, 'migration.sql'))
      .filter(
        (file) =>
          existsSync(file) &&
          readFileSync(file, 'utf8').includes(
            'FUNCTION integration_source_config',
          ),
      );
    const latest = redefinitions.at(-1);
    if (!latest) throw new Error('funcao integration_source_config nao achada');
    const sql = readFileSync(latest, 'utf8');
    const block = /input - ARRAY\[([\s\S]*?)\]::TEXT\[\]/.exec(sql);
    if (!block) throw new Error('lista de chaves descartadas nao achada');
    return [...block[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  }

  it('a migration mais recente descarta EXATAMENTE as chaves operacionais do JS', () => {
    expect(keysDroppedBySql().sort()).toEqual(
      [...OPERATIONAL_INTEGRATION_CONFIG_KEYS].sort(),
    );
  });

  it('autoAcceptOrders esta nos DOIS lados (onda 2)', () => {
    expect(keysDroppedBySql()).toContain('autoAcceptOrders');
    expect(OPERATIONAL_INTEGRATION_CONFIG_KEYS.has('autoAcceptOrders')).toBe(
      true,
    );
    // E o JS realmente descarta: e esta funcao que o fingerprint consome.
    expect(
      integrationSourceConfig({
        merchantId: 'merchant-1',
        autoAcceptOrders: true,
      }),
    ).toEqual({ merchantId: 'merchant-1' });
  });

  it('widgetUrl esta nos DOIS lados (onda 3)', () => {
    expect(keysDroppedBySql()).toContain('widgetUrl');
    expect(OPERATIONAL_INTEGRATION_CONFIG_KEYS.has('widgetUrl')).toBe(true);
    // Colar a URL do Widget e edicao de EXIBICAO: nao pode contar como troca
    // de fonte (que derrubaria a conexao para DRAFT e resetaria cursores).
    expect(
      integrationSourceConfig({
        merchantId: 'merchant-1',
        widgetUrl: 'https://widget.ifood.com.br/abc',
      }),
    ).toEqual({ merchantId: 'merchant-1' });
  });
});

/**
 * INT-IFOOD-001 — POSSE DA LOJA DO PARCEIRO.
 *
 * `config.merchantId` decide sozinho de qual loja e o evento na URL unica do
 * app, e nao ha coluna nem unicidade nenhuma que o proteja. Ate 02/09/2026
 * qualquer tenant com permissao de configurar escrevia o merchantId do
 * vizinho e passava a receber os pedidos dele.
 */
describe('IntegrationConnectionsService merchant claim', () => {
  const CLAIMED = {
    id: 'connection-vizinha',
    tenantId: 'tenant-2',
  };

  function setupClaim(input: {
    claimedBy?: { id: string; tenantId: string } | null;
    connectionConfig?: Record<string, unknown>;
    status?: IntegrationConnectionStatus;
  }) {
    const updatedAt = new Date('2026-09-02T12:00:00.000Z');
    const connection = {
      id: 'connection-1',
      publicId: 'public-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'ifood',
      adapterVersion: 1,
      executionRevision: 3,
      mode: IntegrationMode.READ_ONLY,
      secretRef: null,
      externalAccountRef: null,
      config: input.connectionConfig ?? { merchantId: 'merchant-vizinho' },
      status: input.status ?? IntegrationConnectionStatus.DRAFT,
      updatedAt,
    };
    const locks: string[] = [];
    const claimQueries: unknown[] = [];
    const claimFindFirst = jest.fn((args: unknown) => {
      claimQueries.push(args);
      return Promise.resolve(input.claimedBy ?? null);
    });
    /**
     * `findFirst` serve DUAS perguntas neste servico: a conexao escopada
     * (where com tenantId + branchId) e a reivindicacao cross-tenant (where
     * com `config.path`). O dublê separa pela FORMA do where — sem isso a
     * segunda pergunta receberia a resposta da primeira e o teste passaria por
     * um motivo que a producao nao tem.
     */
    const findFirst = jest.fn((args: unknown) => {
      const where = (args as { where?: Record<string, unknown> }).where ?? {};
      if ('config' in where) return claimFindFirst(args);
      // A terceira pergunta: esta marca ja tem loja ligada?
      if ('brandId' in where) return Promise.resolve(null);
      return Promise.resolve(connection);
    });
    const tx = {
      $queryRaw: jest.fn((query: unknown) => {
        const values = (query as { values?: unknown[] }).values ?? [];
        for (const value of values) {
          if (typeof value === 'string') locks.push(value);
        }
        return Promise.resolve([]);
      }),
      integrationConnection: {
        findFirst,
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({ publicId: 'public-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(connection),
      },
      integrationExternalRecord: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      branch: { findUnique: jest.fn().mockResolvedValue({ id: 'branch-1' }) },
      brand: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      integrationMapping: { count: jest.fn().mockResolvedValue(0) },
      channelOrderLink: { count: jest.fn().mockResolvedValue(0) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      integrationConnection: {
        findFirst: jest.fn().mockResolvedValue(connection),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const adapter = {
      contractVersion: 1,
      mode: 'READ_ONLY' as const,
      testConnection: jest.fn().mockResolvedValue({ ok: true, code: 'OK' }),
    };
    const service = new IntegrationConnectionsService(
      prisma as never,
      { get: jest.fn().mockReturnValue(adapter) } as never,
      {
        resolveWithin: jest
          .fn()
          .mockResolvedValue({ enabled: true, limit: null }),
      } as never,
      { isScopedFor: jest.fn().mockReturnValue(true) } as never,
      { create: jest.fn().mockResolvedValue(undefined) } as never,
    );
    return { service, tx, locks, claimQueries, claimFindFirst, adapter };
  }

  describe('uma loja por marca', () => {
    it('com a loja ligada, a marca nao muda', async () => {
      const { service, tx } = setupClaim({
        status: IntegrationConnectionStatus.PAUSED,
      });
      await expectResponseCode(
        service.update('tenant-1', 'branch-1', 'public-1', {
          brandId: 'marca-1',
        }),
        'INTEGRATION_BRAND_LOCKED',
      );
      expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
    });

    it('rascunho aceita a marca e a troca fica na trilha', async () => {
      const { service, tx } = setupClaim({});
      tx.brand.findFirst.mockResolvedValue({ id: 'marca-1' });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        brandId: 'marca-1',
        actorId: 'dono',
      });
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'integration.connection.brand_changed',
          entityId: 'connection-1',
        }),
      });
    });

    it('rascunho que ja teve vinculo nao troca de marca', async () => {
      const { service, tx } = setupClaim({});
      tx.brand.findFirst.mockResolvedValue({ id: 'marca-1' });
      tx.integrationMapping.count.mockResolvedValue(3);
      await expectResponseCode(
        service.update('tenant-1', 'branch-1', 'public-1', {
          brandId: 'marca-1',
        }),
        'INTEGRATION_BRAND_LOCKED',
      );
      expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
    });

    it('marca fora do ar nao recebe conexao nova', async () => {
      const { service, tx } = setupClaim({ claimedBy: null });
      tx.brand.findFirst.mockResolvedValue(null);
      await expect(
        service.create({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          provider: 'ifood',
          displayName: 'iFood Dona Helena',
          config: { merchantId: 'merchant-1' },
          brandId: 'marca-desligada',
        }),
      ).rejects.toThrow('Marca nao encontrada ou fora do ar');
      expect(tx.brand.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ isActive: true }),
        }),
      );
    });

    it('marca que nao e texto e recusada antes de ir ao banco', async () => {
      const { service, tx } = setupClaim({ claimedBy: null });
      await expect(
        service.create({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          provider: 'ifood',
          displayName: 'iFood',
          config: { merchantId: 'merchant-1' },
          brandId: { not: 'x' } as never,
        }),
      ).rejects.toThrow('Marca nao encontrada');
      expect(tx.brand.findFirst).not.toHaveBeenCalled();
    });
  });

  it('recusa criar conexao com merchantId ja reivindicado por outro tenant', async () => {
    const { service, tx } = setupClaim({ claimedBy: CLAIMED });

    await expectResponseCode(
      service.create({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        provider: 'ifood',
        displayName: 'iFood Centro',
        config: { merchantId: 'merchant-vizinho' },
      }),
      'INTEGRATION_MERCHANT_CLAIMED',
    );
    expect(tx.integrationConnection.create).not.toHaveBeenCalled();
  });

  it('recusa o PATCH que aponta a conexao para o merchant do vizinho', async () => {
    const { service, tx } = setupClaim({ claimedBy: CLAIMED });

    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        config: { merchantId: 'merchant-vizinho' },
      }),
      'INTEGRATION_MERCHANT_CLAIMED',
    );
    expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
  });

  it('recusa ATIVAR conexao cujo merchant foi reivindicado no meio do caminho', async () => {
    // O merchant pode ter sido tomado entre o cadastro (DRAFT) e o teste de
    // conexao; ficar VIVA e o instante em que o evento passa a chegar aqui.
    const { service, adapter } = setupClaim({ claimedBy: CLAIMED });

    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_MERCHANT_CLAIMED',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('serializa a reivindicacao com advisory lock pela chave do MERCHANT', async () => {
    // O lock por tenant que create/update ja tomam nao serializa DOIS tenants
    // disputando o mesmo merchant — sem o lock do merchant a checagem e um
    // read-then-write que duas requisicoes simultaneas atravessam juntas.
    const { service, locks } = setupClaim({ claimedBy: null });

    await service.create({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'ifood',
      displayName: 'iFood Centro',
      config: { merchantId: 'merchant-novo' },
    });

    expect(locks).toContain('integration:merchant-claim:ifood:merchant-novo');
  });

  it('so pergunta por conexoes VIVAS: desconectar libera o merchant', async () => {
    const { service, claimQueries } = setupClaim({ claimedBy: null });

    await service.create({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'ifood',
      displayName: 'iFood Centro',
      config: { merchantId: 'merchant-novo' },
    });

    const where = requireRecord(
      requireRecord(claimQueries[0], 'consulta de reivindicacao').where,
      'where',
    );
    expect(requireRecord(where.status, 'status').in).toEqual([
      'ACTIVE',
      'DEGRADED',
    ]);
  });

  it('conexao sem merchantId no config nao reivindica nada', async () => {
    const { service, claimFindFirst } = setupClaim({ claimedBy: null });

    await service.create({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'fixture-br-pos',
      displayName: 'PDV de teste',
      config: { commissionBps: 1200 },
    });

    expect(claimFindFirst).not.toHaveBeenCalled();
  });
});

async function expectResponseCode(
  operation: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await operation;
  } catch (error: unknown) {
    if (!hasResponseCode(error)) throw error;
    expect(error.response.code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected operation to reject with ${expectedCode}`);
}

function hasResponseCode(
  value: unknown,
): value is { response: { code: unknown } } {
  if (!isRecord(value) || !isRecord(value.response)) return false;
  return 'code' in value.response;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Expected ${label} to be an object`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('99Food gerenciada pelo MaWall', () => {
  const build = (
    env: Record<string, string>,
  ): IntegrationConnectionsService => {
    const service = Object.create(
      IntegrationConnectionsService.prototype,
    ) as IntegrationConnectionsService;
    (service as unknown as { configService: unknown }).configService = {
      get: (key: string) => env[key],
    };
    return service;
  };

  it('so anuncia o aplicativo com APP ID numerico e secret, e nunca devolve o secret', () => {
    expect(build({}).ninetyNineFoodOnboarding()).toEqual({
      managedCredentialsAvailable: false,
      appId: null,
    });
    expect(
      build({
        NINETYNINE_FOOD_APP_ID: 'abc',
        NINETYNINE_FOOD_APP_SECRET: 's',
      }).ninetyNineFoodOnboarding(),
    ).toEqual({ managedCredentialsAvailable: false, appId: null });
    const ready = build({
      NINETYNINE_FOOD_APP_ID: '5764607599738095481',
      NINETYNINE_FOOD_APP_SECRET: 'segredo',
    }).ninetyNineFoodOnboarding();
    expect(ready).toEqual({
      managedCredentialsAvailable: true,
      appId: '5764607599738095481',
    });
    expect(JSON.stringify(ready)).not.toContain('segredo');
  });

  it('sem o aplicativo configurado, conectar recusa com 409 explicando', async () => {
    await expect(
      build({}).createManagedNinetyNineFoodConnection({
        tenantId: 't',
        branchId: 'b',
        actorId: 'u',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('cria com AppShopID gerado da marca (ou filial) e o secret da plataforma', async () => {
    const service = build({
      NINETYNINE_FOOD_APP_ID: '5764607599738095481',
      NINETYNINE_FOOD_APP_SECRET: 'segredo',
    });
    const calls: unknown[][] = [];
    (service as unknown as { createConnection: unknown }).createConnection = (
      ...args: unknown[]
    ) => {
      calls.push(args);
      return Promise.resolve({ publicId: 'p' });
    };
    await service.createManagedNinetyNineFoodConnection({
      tenantId: 't',
      branchId: 'filial-1',
      actorId: 'u',
    });
    expect(calls[0][0]).toMatchObject({
      provider: 'ninetynine-food',
      displayName: '99Food',
      config: {
        merchantId: 'mw-filial-1',
        appId: '5764607599738095481',
        onboardingMode: 'MAWALL',
      },
    });
    expect(calls[0][1]).toEqual({
      merchantId: 'mw-filial-1',
      secret: 'segredo',
    });
    await service.createManagedNinetyNineFoodConnection({
      tenantId: 't',
      branchId: 'filial-1',
      actorId: 'u',
      brandId: 'marca-9',
    });
    expect(calls[1][1]).toMatchObject({ merchantId: 'mw-marca-9' });
  });
});
