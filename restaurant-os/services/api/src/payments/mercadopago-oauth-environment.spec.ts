import { createHmac } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type {
  HttpRequest,
  HttpResponse,
} from '../integrations/contracts/integration-adapter';
import { SafeStructuredLogger } from '../observability/structured-logger';
import { deriveStateKey } from './mercadopago-oauth-state';
import { MercadoPagoOAuthService } from './mercadopago-oauth.service';

const matching = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value);

const scope = {
  tenantId: 'tenant-mode',
  branchId: 'branch-mode',
  userId: 'owner-mode',
};
const masterKey = Buffer.alloc(32, 9);
const stateKey = deriveStateKey(masterKey);
const updatedAt = new Date('2026-09-21T20:00:00.000Z');
const productionTokens = {
  access_token: 'APP_USR-access-fixture',
  refresh_token: 'TG-refresh-fixture',
  public_key: 'APP_USR-public-fixture',
  user_id: 2996191980,
  expires_in: 15_552_000,
  live_mode: true,
};
const sandboxTokens = {
  ...productionTokens,
  access_token: 'TEST-access-fixture',
  public_key: 'TEST-public-fixture',
  live_mode: false,
};

function signedPayload(extra: Record<string, unknown> = {}) {
  const payload = {
    accountId: 'account-mode',
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    expiresAt: Date.now() + 60_000,
    nonce: 'fixture-nonce',
    ...extra,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', stateKey).update(body).digest('base64url')}`;
}

function harness() {
  let account = {
    id: 'account-mode',
    publicId: 'public-mode',
    status: 'ACTIVE',
    environment: 'production',
    credentialRef: 'sealed-old-fixture',
    externalAccountRef: '2996191980',
    publicKey: 'APP_USR-old-public-fixture',
    updatedAt,
  };
  let response: Record<string, unknown> = { ...productionTokens };
  const findFirst = jest.fn((query: { where: { tenantId?: unknown } }) =>
    Promise.resolve(
      typeof query.where.tenantId === 'object' ? null : { ...account },
    ),
  );
  const upsert = jest.fn(() => Promise.resolve({ ...account }));
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const request = jest.fn((input: HttpRequest): Promise<HttpResponse> =>
    Promise.resolve({
      status: 200,
      headers: {},
      body:
        input.method === 'POST'
          ? response
          : { id: 2996191980, nickname: 'TESTUSER2996191980' },
    }),
  );
  const sealScoped = jest.fn(() => 'sealed-new-fixture');
  const runWithTenant = jest.fn((_tenantId: string, callback: () => unknown) =>
    callback(),
  );
  const runWithSystemScope = jest.fn(
    (_audit: unknown, callback: () => unknown) => callback(),
  );
  const values: Record<string, string> = {
    MERCADOPAGO_CLIENT_ID: 'application-fixture',
    MERCADOPAGO_CLIENT_SECRET: 'secret-fixture-not-real',
    MERCADOPAGO_REDIRECT_URI:
      'https://merchant.example/api/payments/accounts/mercadopago/callback',
  };
  const config = {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
  } as ConfigService;
  const service = new MercadoPagoOAuthService(
    { paymentProviderAccount: { findFirst, upsert, updateMany } } as never,
    config,
    { sealScoped } as never,
    { currentVersion: () => 1, keyFor: () => masterKey } as never,
    { request },
    { runWithTenant, runWithSystemScope } as never,
  );
  return {
    service,
    findFirst,
    upsert,
    updateMany,
    request,
    sealScoped,
    runWithTenant,
    response: (value: Record<string, unknown>) => {
      response = value;
    },
    changeAccount: (change: Partial<typeof account>) => {
      account = { ...account, ...change };
    },
    async begin(environment?: 'production' | 'sandbox') {
      const result = await service.beginLink({ ...scope, environment });
      return new URL(result.authorizationUrl).searchParams.get('state')!;
    },
    exchangeBody() {
      const call = request.mock.calls.find(
        ([entry]) => entry.method === 'POST',
      );
      if (!call || typeof call[0].body !== 'string')
        throw new Error('Expected OAuth exchange');
      return JSON.parse(call[0].body) as Record<string, unknown>;
    },
  };
}

describe('Mercado Pago OAuth: ambiente autorizado e persistido juntos', () => {
  it.each(['production', 'sandbox'] as const)(
    'assina a escolha %s e a versão da conta sem trocar a credencial ativa na ida',
    async (environment) => {
      const h = harness();
      const state = await h.begin(environment);
      const payload = JSON.parse(
        Buffer.from(state.split('.')[0], 'base64url').toString(),
      ) as Record<string, unknown>;
      expect(payload).toMatchObject({
        environment,
        accountUpdatedAt: updatedAt.toISOString(),
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      });
      expect(h.upsert).toHaveBeenCalledWith(
        matching({ update: { displayName: undefined } }),
      );
      expect(h.updateMany).not.toHaveBeenCalled();
      expect(h.request).not.toHaveBeenCalled();
    },
  );

  it('mantém produção como padrão e envia string false na troca', async () => {
    const h = harness();
    const state = await h.begin();
    await h.service.completeLink({ code: 'authorization-fixture', state });
    expect(h.exchangeBody()).toMatchObject({
      grant_type: 'authorization_code',
      test_token: 'false',
    });
    expect(h.updateMany).toHaveBeenCalledWith(
      matching({
        where: matching({
          id: 'account-mode',
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          updatedAt,
        }),
        data: matching({
          environment: 'production',
          credentialRef: 'sealed-new-fixture',
          publicKey: productionTokens.public_key,
        }),
      }),
    );
  });

  it('test_token true só nasce da intenção sandbox assinada e o par TEST é gravado junto', async () => {
    const h = harness();
    h.response(sandboxTokens);
    const state = await h.begin('sandbox');
    await h.service.completeLink({ code: 'authorization-fixture', state });
    expect(h.exchangeBody()).toMatchObject({
      grant_type: 'authorization_code',
      test_token: 'true',
    });
    expect(h.updateMany).toHaveBeenCalledWith(
      matching({
        data: matching({
          environment: 'sandbox',
          credentialRef: 'sealed-new-fixture',
          publicKey: sandboxTokens.public_key,
          externalAccountRef: '2996191980',
          status: 'ACTIVE',
        }),
      }),
    );
    expect(h.sealScoped).toHaveBeenCalledWith(
      JSON.stringify({
        accessToken: sandboxTokens.access_token,
        refreshToken: sandboxTokens.refresh_token,
      }),
      {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: 'mercadopago',
      },
    );
  });

  it('adulterar production para sandbox invalida HMAC antes de consultar conta ou provedor', async () => {
    const h = harness();
    const state = await h.begin('production');
    const [body, signature] = state.split('.');
    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString(),
    ) as Record<string, unknown>;
    payload.environment = 'sandbox';
    const tampered = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`;
    h.findFirst.mockClear();
    await expect(
      h.service.completeLink({
        code: 'authorization-fixture',
        state: tampered,
      }),
    ).rejects.toMatchObject({ reason: 'STATE_INVALID' });
    expect(h.findFirst).not.toHaveBeenCalled();
    expect(h.request).not.toHaveBeenCalled();
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('mesmo assinado, um ambiente desconhecido não é interpretado como produção', async () => {
    const h = harness();
    await expect(
      h.service.completeLink({
        code: 'authorization-fixture',
        state: signedPayload({ environment: 'staging' }),
      }),
    ).rejects.toMatchObject({ reason: 'STATE_INVALID' });
    expect(h.request).not.toHaveBeenCalled();
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('state legado sem ambiente continua produção, sem ativar sandbox por inferência do usuário de teste', async () => {
    const h = harness();
    await h.service.completeLink({
      code: 'authorization-fixture',
      state: signedPayload(),
    });
    expect(h.exchangeBody()).toMatchObject({ test_token: 'false' });
    expect(h.updateMany).toHaveBeenCalledWith(
      matching({
        data: matching({ environment: 'production' }),
      }),
    );
  });

  it.each([
    [
      'access token de produção',
      { ...sandboxTokens, access_token: productionTokens.access_token },
    ],
    [
      'chave pública de produção',
      { ...sandboxTokens, public_key: productionTokens.public_key },
    ],
    ['live_mode true', { ...sandboxTokens, live_mode: true }],
    [
      'access token de produção e live_mode omitido',
      {
        ...sandboxTokens,
        access_token: productionTokens.access_token,
        live_mode: undefined,
      },
    ],
    [
      'chave pública de produção e live_mode omitido',
      {
        ...sandboxTokens,
        public_key: productionTokens.public_key,
        live_mode: undefined,
      },
    ],
    ['chave pública ausente', { ...sandboxTokens, public_key: undefined }],
  ])(
    'sandbox recusa resposta com %s sem sobrescrever o vínculo anterior',
    async (_label, response) => {
      const h = harness();
      h.response(response);
      const state = await h.begin('sandbox');
      await expect(
        h.service.completeLink({ code: 'authorization-fixture', state }),
      ).rejects.toMatchObject({ reason: 'ENVIRONMENT_MISMATCH' });
      expect(h.updateMany).not.toHaveBeenCalled();
      expect(h.sealScoped).not.toHaveBeenCalled();
    },
  );

  it('sandbox aceita live_mode omitido quando as duas credenciais são TEST', async () => {
    const h = harness();
    h.response({ ...sandboxTokens, live_mode: undefined });
    const state = await h.begin('sandbox');
    await h.service.completeLink({ code: 'authorization-fixture', state });
    expect(h.exchangeBody()).toMatchObject({ test_token: 'true' });
    expect(h.updateMany).toHaveBeenCalledWith(
      matching({
        data: matching({
          environment: 'sandbox',
          credentialRef: 'sealed-new-fixture',
          publicKey: sandboxTokens.public_key,
          status: 'ACTIVE',
        }),
      }),
    );
    expect(h.sealScoped).toHaveBeenCalledWith(
      JSON.stringify({
        accessToken: sandboxTokens.access_token,
        refreshToken: sandboxTokens.refresh_token,
      }),
      {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: 'mercadopago',
      },
    );
  });

  it('sandbox ainda recusa live_mode explicitamente nulo sem alterar a conta', async () => {
    const h = harness();
    h.response({ ...sandboxTokens, live_mode: null });
    const state = await h.begin('sandbox');
    await expect(
      h.service.completeLink({ code: 'authorization-fixture', state }),
    ).rejects.toMatchObject({ reason: 'EXCHANGE_REFUSED' });
    expect(h.updateMany).not.toHaveBeenCalled();
    expect(h.sealScoped).not.toHaveBeenCalled();
  });

  it.each([
    [
      'access token TEST',
      { ...productionTokens, access_token: sandboxTokens.access_token },
    ],
    [
      'chave pública TEST',
      { ...productionTokens, public_key: sandboxTokens.public_key },
    ],
    ['live_mode false', { ...productionTokens, live_mode: false }],
  ])(
    'produção recusa %s explicitamente divergente',
    async (_label, response) => {
      const h = harness();
      h.response(response);
      const state = await h.begin('production');
      await expect(
        h.service.completeLink({ code: 'authorization-fixture', state }),
      ).rejects.toMatchObject({ reason: 'ENVIRONMENT_MISMATCH' });
      expect(h.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      environment: 'sandbox' as const,
      response: productionTokens,
      tokenKind: 'APP_USR',
      publicKeyKind: 'APP_USR',
      liveMode: true,
    },
    {
      environment: 'sandbox' as const,
      response: {
        ...sandboxTokens,
        public_key: undefined,
        live_mode: undefined,
      },
      tokenKind: 'TEST',
      publicKeyKind: 'ABSENT',
      liveMode: null,
    },
    {
      environment: 'production' as const,
      response: sandboxTokens,
      tokenKind: 'TEST',
      publicKeyKind: 'TEST',
      liveMode: false,
    },
    {
      environment: 'sandbox' as const,
      response: {
        ...sandboxTokens,
        access_token: 'unexpected-access-fixture',
        public_key: 'unexpected-public-fixture',
      },
      tokenKind: 'OTHER',
      publicKeyKind: 'OTHER',
      liveMode: false,
    },
  ])(
    'diagnostica divergência $environment/$tokenKind/$publicKeyKind sem registrar credenciais ou identidade',
    async ({ environment, response, tokenKind, publicKeyKind, liveMode }) => {
      const productionLines: string[] = [];
      const releaseSha = 'a'.repeat(40);
      const timestamp = '2026-09-21T23:00:00.000Z';
      const productionLogger = new SafeStructuredLogger({
        environment: { APP_GIT_SHA: releaseSha },
        now: () => new Date(timestamp),
        activeSpan: () => undefined,
        write: (line) => productionLines.push(line),
      });
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation((message: unknown) =>
          productionLogger.warn(message),
        );
      try {
        const h = harness();
        h.response(response);
        const state = await h.begin(environment);
        await expect(
          h.service.completeLink({ code: 'authorization-fixture', state }),
        ).rejects.toMatchObject({ reason: 'ENVIRONMENT_MISMATCH' });
        const expectedPayload = {
          event: 'mercadopago_oauth_environment_mismatch',
          environment,
          hasPublicKey: publicKeyKind !== 'ABSENT',
          accessIsTest: tokenKind === 'TEST',
          accessIsProduction: tokenKind === 'APP_USR',
          publicKeyIsTest: publicKeyKind === 'TEST',
          publicKeyIsProduction: publicKeyKind === 'APP_USR',
          liveMode,
        };
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(JSON.stringify(expectedPayload));
        expect(productionLines).toHaveLength(1);
        expect(JSON.parse(productionLines[0]) as unknown).toEqual({
          timestamp,
          level: 'warn',
          releaseSha,
          ...expectedPayload,
        });
        const logs = JSON.stringify([warn.mock.calls, productionLines]);
        for (const sensitive of [
          response.access_token,
          response.refresh_token,
          response.public_key,
          String(response.user_id),
          'authorization-fixture',
          'secret-fixture-not-real',
          'sealed-old-fixture',
          scope.tenantId,
          scope.branchId,
          state,
        ]) {
          if (sensitive) expect(logs).not.toContain(sensitive);
        }
        expect(h.updateMany).not.toHaveBeenCalled();
        expect(h.sealScoped).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('resposta de produção antiga sem live_mode/chave pública preserva vínculo Pix', async () => {
    const h = harness();
    h.response({
      ...productionTokens,
      live_mode: undefined,
      public_key: undefined,
    });
    const state = await h.begin('production');
    await h.service.completeLink({ code: 'authorization-fixture', state });
    expect(h.updateMany).toHaveBeenCalledWith(
      matching({
        data: matching({
          environment: 'production',
          publicKey: null,
        }),
      }),
    );
  });

  it('callback com versão vencida da conta não troca nem consulta credencial externa', async () => {
    const h = harness();
    const state = await h.begin('sandbox');
    h.changeAccount({ updatedAt: new Date(updatedAt.getTime() + 1000) });
    await expect(
      h.service.completeLink({ code: 'authorization-fixture', state }),
    ).rejects.toMatchObject({ reason: 'STATE_STALE' });
    expect(h.request).not.toHaveBeenCalled();
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('CAS perdido após a troca OAuth não afirma vínculo concluído nem repete a escrita', async () => {
    const h = harness();
    h.response(sandboxTokens);
    h.updateMany.mockResolvedValue({ count: 0 });
    const state = await h.begin('sandbox');
    await expect(
      h.service.completeLink({ code: 'authorization-fixture', state }),
    ).rejects.toMatchObject({ reason: 'STATE_STALE' });
    expect(h.updateMany).toHaveBeenCalledTimes(1);
  });
});
