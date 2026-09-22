import { ConfigService } from '@nestjs/config';
import type { HttpResponse } from '../integrations/contracts/integration-adapter';
import { MercadoPagoOAuthService } from './mercadopago-oauth.service';
import { resolverContaDoMercadoPago } from './mercadopago-provider.registry';

const scope = { tenantId: 'tenant', branchId: 'branch', accountId: 'account' };
const day = 24 * 60 * 60 * 1000;
type AccountRow = {
  id: string;
  status: string;
  credentialRef: string;
  credentialExpiresAt: Date;
  updatedAt: Date;
  externalAccountRef: string;
  publicKey: string | null;
  environment: string;
};

function fixture(sandbox = false) {
  const prefix = sandbox ? 'TEST' : 'APP_USR';
  let row: AccountRow | null = {
    id: scope.accountId,
    status: 'ACTIVE',
    credentialRef: 'sealed-old',
    credentialExpiresAt: new Date(Date.now() + day),
    updatedAt: new Date('2026-09-21T01:00:00.000Z'),
    externalAccountRef: 'seller',
    publicKey: `${prefix}-old-key`,
    environment: sandbox ? 'sandbox' : 'production',
  };
  const secretValues = new Map([
    [
      'sealed-old',
      JSON.stringify({
        accessToken: `${prefix}-old-token`,
        refreshToken: 'old-refresh',
      }),
    ],
    [
      'sealed-winner',
      JSON.stringify({
        accessToken: 'TEST-winner-token',
        refreshToken: 'winner-refresh',
      }),
    ],
  ]);
  const findFirst = jest.fn(
    (query: { where: { credentialExpiresAt?: { gt: Date } } }) => {
      if (!row || row.status !== 'ACTIVE') return Promise.resolve(null);
      if (
        query.where.credentialExpiresAt &&
        row.credentialExpiresAt <= query.where.credentialExpiresAt.gt
      ) {
        return Promise.resolve(null);
      }
      return Promise.resolve({ ...row });
    },
  );
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = { paymentProviderAccount: { findFirst, updateMany } };
  const response = {
    access_token: `${prefix}-renewed-token`,
    refresh_token: 'renewed-refresh',
    public_key: `${prefix}-renewed-key`,
    user_id: 'seller',
    expires_in: 180 * 24 * 60 * 60,
    live_mode: !sandbox,
  };
  const request = jest
    .fn<Promise<HttpResponse>, [unknown]>()
    .mockResolvedValue({ status: 200, body: response });
  const secrets = {
    resolve: jest.fn((ref: string) => Promise.resolve(secretValues.get(ref))),
    sealScoped: jest.fn(() => 'sealed-renewed'),
  };
  const service = new MercadoPagoOAuthService(
    prisma as never,
    new ConfigService({
      MERCADOPAGO_CLIENT_ID: 'client',
      MERCADOPAGO_CLIENT_SECRET: 'secret',
    }),
    secrets as never,
    {} as never,
    { request },
    {} as never,
  );
  return {
    service,
    prisma,
    request,
    response,
    secrets,
    setRow(next: AccountRow | null) {
      row = next;
    },
    row() {
      return row as AccountRow;
    },
  };
}

describe('Mercado Pago OAuth refresh conserva conta, ambiente e versao do par', () => {
  it.each([false, true])(
    'devolve o par atual sem renovar antes da margem (sandbox=%s)',
    async (sandbox) => {
      const f = fixture(sandbox);
      f.setRow({
        ...f.row(),
        credentialExpiresAt: new Date(Date.now() + 30 * day),
      });
      const result = await f.service.freshAccount(scope);
      expect(result).toEqual({
        accountId: scope.accountId,
        accountRef: 'seller',
        accessToken: `${sandbox ? 'TEST' : 'APP_USR'}-old-token`,
        publicKey: f.row().publicKey,
      });
      expect(f.request).not.toHaveBeenCalled();
    },
  );

  it.each([
    { sandbox: false, omitLiveMode: false },
    { sandbox: true, omitLiveMode: false },
    { sandbox: true, omitLiveMode: true },
  ])(
    'renova o par completo no mesmo ambiente com CAS (sandbox=$sandbox, omitLiveMode=$omitLiveMode)',
    async ({ sandbox, omitLiveMode }) => {
      const f = fixture(sandbox);
      if (omitLiveMode) {
        f.request.mockResolvedValue({
          status: 200,
          body: { ...f.response, live_mode: undefined },
        });
      }
      const result = await f.service.freshAccount(scope);
      expect(result).toMatchObject({
        accessToken: f.response.access_token,
        publicKey: f.response.public_key,
        accountRef: 'seller',
      });
      expect(f.request).toHaveBeenCalledWith(
        expect.objectContaining({
          body: JSON.stringify({
            client_id: 'client',
            client_secret: 'secret',
            grant_type: 'refresh_token',
            refresh_token: 'old-refresh',
          }),
        }),
      );
      expect(f.prisma.paymentProviderAccount.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: scope.accountId,
            status: 'ACTIVE',
            credentialRef: 'sealed-old',
            updatedAt: f.row().updatedAt,
          },
        }),
      );
      expect(f.secrets.sealScoped).toHaveBeenCalledWith(
        JSON.stringify({
          accessToken: f.response.access_token,
          refreshToken: f.response.refresh_token,
        }),
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          provider: 'mercadopago',
        },
      );
    },
  );

  it.each([false, true])(
    'preserva a chave publica quando o refresh a omite (sandbox=%s)',
    async (sandbox) => {
      const f = fixture(sandbox);
      f.request.mockResolvedValue({
        status: 200,
        body: { ...f.response, public_key: undefined },
      });
      expect(await f.service.freshAccount(scope)).toMatchObject({
        accessToken: f.response.access_token,
        publicKey: f.row().publicKey,
      });
      expect(f.prisma.paymentProviderAccount.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({
            publicKey: expect.anything() as unknown,
          }) as unknown,
        }),
      );
    },
  );

  it('mantem refresh legado de producao sem chave publica ou live_mode', async () => {
    const f = fixture();
    f.setRow({ ...f.row(), publicKey: null });
    f.request.mockResolvedValue({
      status: 200,
      body: { ...f.response, public_key: undefined, live_mode: undefined },
    });
    expect(await f.service.freshAccount(scope)).toMatchObject({
      accessToken: f.response.access_token,
      publicKey: null,
    });
    expect(f.prisma.paymentProviderAccount.updateMany).toHaveBeenCalledTimes(1);
  });

  it('nunca troca uma conta de producao por credenciais de teste durante refresh', async () => {
    const f = fixture();
    f.request.mockResolvedValue({
      status: 200,
      body: {
        ...f.response,
        access_token: 'TEST-unrequested-token',
        public_key: 'TEST-unrequested-key',
        live_mode: false,
      },
    });
    expect(await f.service.freshAccount(scope)).toMatchObject({
      accessToken: 'APP_USR-old-token',
      publicKey: 'APP_USR-old-key',
    });
    expect(f.prisma.paymentProviderAccount.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    { access_token: 'APP_USR-wrong-mode' },
    { public_key: 'APP_USR-wrong-key' },
    { live_mode: true },
    { live_mode: null },
    { live_mode: 'false' },
    { access_token: 'APP_USR-wrong-mode', live_mode: undefined },
    { public_key: 'APP_USR-wrong-key', live_mode: undefined },
    { user_id: 'another-seller' },
  ])(
    'nao substitui credencial sandbox com resposta incompativel: %j',
    async (overrides) => {
      const f = fixture(true);
      f.request.mockResolvedValue({
        status: 200,
        body: { ...f.response, ...overrides },
      });
      expect(await f.service.freshAccount(scope)).toMatchObject({
        accessToken: 'TEST-old-token',
        publicKey: 'TEST-old-key',
      });
      expect(f.prisma.paymentProviderAccount.updateMany).not.toHaveBeenCalled();
      expect(f.secrets.sealScoped).not.toHaveBeenCalled();
    },
  );

  it('perdendo CAS para relink, devolve o par completo vencedor sem reemitir OAuth', async () => {
    const f = fixture();
    f.prisma.paymentProviderAccount.updateMany.mockImplementationOnce(() => {
      f.setRow({
        ...f.row(),
        credentialRef: 'sealed-winner',
        publicKey: 'TEST-winner-key',
        externalAccountRef: 'winner-seller',
        environment: 'sandbox',
      });
      return Promise.resolve({ count: 0 });
    });
    expect(await f.service.freshAccount(scope)).toEqual({
      accountId: scope.accountId,
      accessToken: 'TEST-winner-token',
      publicKey: 'TEST-winner-key',
      accountRef: 'winner-seller',
    });
    expect(f.request).toHaveBeenCalledTimes(1);
  });

  it('perdendo CAS para revogacao nao devolve token antigo ou renovado', async () => {
    const f = fixture();
    f.prisma.paymentProviderAccount.updateMany.mockImplementationOnce(() => {
      f.setRow(null);
      return Promise.resolve({ count: 0 });
    });
    expect(await f.service.freshAccount(scope)).toBeNull();
  });

  it('falha de rede depois de relink nao faz fallback para conta antiga', async () => {
    const f = fixture();
    f.request.mockImplementationOnce(() => {
      f.setRow({
        ...f.row(),
        credentialRef: 'sealed-winner',
        publicKey: 'TEST-winner-key',
        externalAccountRef: 'winner-seller',
      });
      return Promise.reject(new Error('network unavailable'));
    });
    expect(await f.service.freshAccount(scope)).toMatchObject({
      accessToken: 'TEST-winner-token',
      publicKey: 'TEST-winner-key',
      accountRef: 'winner-seller',
    });
  });

  it('falha de renovacao de token vencido continua fechada', async () => {
    const f = fixture();
    f.setRow({ ...f.row(), credentialExpiresAt: new Date(Date.now() - day) });
    f.request.mockRejectedValue(new Error('network unavailable'));
    expect(await f.service.freshAccount(scope)).toBeNull();
  });

  it('registry usa todos os campos do snapshot renovado, inclusive recebedor e chave', async () => {
    const f = fixture();
    const renewed = {
      accountId: scope.accountId,
      accessToken: 'TEST-new-token',
      publicKey: 'TEST-new-key',
      accountRef: 'new-seller',
    };
    const refresher = { freshAccount: jest.fn().mockResolvedValue(renewed) };
    const result = await resolverContaDoMercadoPago(
      { prisma: f.prisma as never, secrets: f.secrets as never, refresher },
      scope,
    );
    expect(result).toEqual(renewed);
    expect(f.secrets.resolve).not.toHaveBeenCalled();
    expect(refresher.freshAccount).toHaveBeenCalledWith(scope);
  });
});
