import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { IntegrationsPlatformController } from './integrations-platform.controller';

/**
 * POST .../connections/:publicId/ifood-production-grants com a dispensa da
 * sonda (26/09/2026).
 *
 * A rota repete o diagnostico ANTES de emitir. A recusa POR MODULO (502
 * IFOOD_MERCHANT_MODULE_REFUSED) deixa de interromper e o grant segue para
 * `issue()`, que confere o estado (dispensa exigida no rascunho e na conexao
 * viva sem grant dispensado; renovacao sob grant com dispensa — provas em
 * ifood-production-grants-waiver.spec). Qualquer outra recusa continua
 * interrompendo; e a dispensa com a sonda positiva e recusada aqui mesmo.
 */
describe('IntegrationsPlatformController.grantIfoodOrders — dispensa da sonda', () => {
  const user = { sub: 'admin-1' } as never;
  const body = {
    expectedExecutionRevision: 4,
    clientId: 'client-aprovado',
    merchantId: 'merchant-1',
    expiresAt: '2026-10-20T00:00:00.000Z',
    applicationApprovalEvidence: 'E-mail do iFood de 22/09/2026.',
    merchantAuthorizationEvidence: 'Portal do Parceiro, 26/09/2026.',
    reason: 'Piloto so com Order e Events.',
  };
  const waiver = {
    reason: 'O app aprovado nao tem o modulo Merchant; posse conferida.',
  };
  const refusal = (code: string) =>
    new BadGatewayException({ code, message: 'recusa', retryable: false });

  function build(test: jest.Mock) {
    const grants = { issue: jest.fn(() => Promise.resolve({ id: 'g-1' })) };
    const controller = new IntegrationsPlatformController(
      { test } as never,
      grants as never,
    );
    return { controller, grants };
  }

  const grant = (
    controller: IntegrationsPlatformController,
    extra: Record<string, unknown> = {},
  ) =>
    controller.grantIfoodOrders(user, 'tenant-1', 'branch-1', 'pub-1', {
      ...body,
      ...extra,
    });

  it('recusa por modulo COM a dispensa: emite, repassando a dispensa e o escopo', async () => {
    const test = jest.fn(() =>
      Promise.reject(refusal('IFOOD_MERCHANT_MODULE_REFUSED')),
    );
    const { controller, grants } = build(test);
    await expect(
      grant(controller, { merchantProbeWaiver: waiver }),
    ).resolves.toEqual({ id: 'g-1' });
    expect(test).toHaveBeenCalledWith('tenant-1', 'branch-1', 'pub-1');
    expect(grants.issue.mock.calls[0][0]).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      publicId: 'pub-1',
      actorId: 'admin-1',
      expectedExecutionRevision: 4,
      merchantProbeWaiver: waiver,
    });
  });

  it('recusa por modulo SEM a dispensa: segue para issue(), que decide (dispensa exigida sem grant dispensado; renovacao sob grant com dispensa)', async () => {
    const error = refusal('IFOOD_MERCHANT_MODULE_REFUSED');
    const { controller, grants } = build(jest.fn(() => Promise.reject(error)));
    await expect(grant(controller)).resolves.toEqual({ id: 'g-1' });
    expect(grants.issue.mock.calls[0][0]).not.toHaveProperty(
      'merchantProbeWaiver',
    );
  });

  it.each(['IFOOD_MERCHANT_NOT_OWNED', 'IFOOD_MERCHANT_PROBE_FAILED'])(
    'outra recusa (%s) interrompe mesmo com a dispensa no corpo',
    async (code) => {
      const error = refusal(code);
      const { controller, grants } = build(
        jest.fn(() => Promise.reject(error)),
      );
      await expect(
        grant(controller, { merchantProbeWaiver: waiver }),
      ).rejects.toBe(error);
      expect(grants.issue).not.toHaveBeenCalled();
    },
  );

  it('sonda positiva com a dispensa no corpo: 400 IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE', async () => {
    const { controller, grants } = build(
      jest.fn(() =>
        Promise.resolve({ ok: true, details: { executionRevision: 4 } }),
      ),
    );
    let caught: unknown;
    try {
      await grant(controller, { merchantProbeWaiver: waiver });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      code: 'IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE',
    });
    expect(grants.issue).not.toHaveBeenCalled();
  });

  it('sonda positiva sem a dispensa: emite como sempre', async () => {
    const { controller, grants } = build(
      jest.fn(() =>
        Promise.resolve({ ok: true, details: { executionRevision: 4 } }),
      ),
    );
    await expect(grant(controller)).resolves.toEqual({ id: 'g-1' });
    expect(grants.issue.mock.calls[0][0]).not.toHaveProperty(
      'merchantProbeWaiver',
    );
  });

  it('revisao divergente continua 400, mesmo com a sonda positiva', async () => {
    const { controller, grants } = build(
      jest.fn(() =>
        Promise.resolve({ ok: true, details: { executionRevision: 5 } }),
      ),
    );
    await expect(grant(controller)).rejects.toBeInstanceOf(BadRequestException);
    expect(grants.issue).not.toHaveBeenCalled();
  });
});

/**
 * POST .../ifood-production-grants/renew-all (04/11/2026). A mesma guarda de
 * emitir e revogar; o diagnostico de cada loja e o MESMO da rota unitaria, e a
 * rota nao pode herdar o recibo HTTP da classe (ele poria todas as linhas numa
 * transacao so). As linhas estao em ifood-production-grants-renew-all.spec.
 */
describe('IntegrationsPlatformController.renewAllIfoodOrders', () => {
  const user = { sub: 'admin-1' } as never;
  const body = {
    expiresAt: '2026-12-01T02:59:00.000Z',
    reason: 'Renovacao mensal das lojas da conta.',
  };
  const source = {
    branchId: 'branch-1',
    publicId: 'pub-1',
    executionRevision: 4,
  };
  type RenewInput = { probe(connection: typeof source): Promise<unknown> };

  function build(test: jest.Mock) {
    const grants = {
      renewAllLive: jest.fn<Promise<{ lines: never[] }>, [RenewInput]>(() =>
        Promise.resolve({ lines: [] }),
      ),
    };
    const controller = new IntegrationsPlatformController(
      { test } as never,
      grants as never,
    );
    return { controller, grants };
  }

  const probeOf = (grants: ReturnType<typeof build>['grants']) =>
    grants.renewAllLive.mock.calls[0][0].probe(source);

  it('so o super-admin com MFA recente passa, e nunca e rota publica', () => {
    const handler = Object.getOwnPropertyDescriptor(
      IntegrationsPlatformController.prototype,
      'renewAllIfoodOrders',
    )?.value as object;
    expect(Reflect.getMetadata('__guards__', handler)).toEqual([StepUpGuard]);
    expect(
      Reflect.getMetadata('__guards__', IntegrationsPlatformController),
    ).toEqual([JwtAuthGuard, SuperAdminGuard]);
  });

  it('a chave de idempotencia e obrigatoria, mas sem a transacao unica do recibo HTTP', () => {
    const handler = Object.getOwnPropertyDescriptor(
      IntegrationsPlatformController.prototype,
      'renewAllIfoodOrders',
    )?.value as object;
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler)).toMatchObject({
      scope: 'integration-platform.renew-all-ifood-orders',
      execution: 'domain',
    });
  });

  it('repassa a conta, o ator, a validade e o motivo, e o corpo nao escolhe mais nada', async () => {
    const { controller, grants } = build(jest.fn());
    await expect(
      controller.renewAllIfoodOrders(user, 'tenant-1', {
        ...body,
        tenantId: 'outra-conta',
        actorId: 'outro-ator',
      } as never),
    ).resolves.toEqual({ lines: [] });
    expect(grants.renewAllLive.mock.calls[0][0]).toMatchObject({
      tenantId: 'tenant-1',
      actorId: 'admin-1',
      ...body,
    });
  });

  it('sem o servico de grants, recusa como as vizinhas', () => {
    const controller = new IntegrationsPlatformController({} as never);
    expect(() =>
      controller.renewAllIfoodOrders(user, 'tenant-1', body),
    ).toThrow(BadRequestException);
  });

  it('o diagnostico de cada loja chama o mesmo teste da rota unitaria', async () => {
    const test = jest.fn(() =>
      Promise.resolve({ ok: true, details: { executionRevision: 4 } }),
    );
    const { controller, grants } = build(test);
    await controller.renewAllIfoodOrders(user, 'tenant-1', body);
    await expect(probeOf(grants)).resolves.toBe(false);
    expect(test).toHaveBeenCalledWith('tenant-1', 'branch-1', 'pub-1');
  });

  it('a recusa por modulo nao interrompe o diagnostico: quem decide e issue()', async () => {
    const { controller, grants } = build(
      jest.fn(() =>
        Promise.reject(
          new BadGatewayException({ code: 'IFOOD_MERCHANT_MODULE_REFUSED' }),
        ),
      ),
    );
    await controller.renewAllIfoodOrders(user, 'tenant-1', body);
    await expect(probeOf(grants)).resolves.toBe(true);
  });

  it('outra recusa e revisao divergente interrompem a linha, como na unitaria', async () => {
    const refusal = new BadGatewayException({
      code: 'IFOOD_MERCHANT_NOT_OWNED',
    });
    const refused = build(jest.fn(() => Promise.reject(refusal)));
    await refused.controller.renewAllIfoodOrders(user, 'tenant-1', body);
    await expect(probeOf(refused.grants)).rejects.toBe(refusal);

    const moved = build(
      jest.fn(() =>
        Promise.resolve({ ok: true, details: { executionRevision: 5 } }),
      ),
    );
    await moved.controller.renewAllIfoodOrders(user, 'tenant-1', body);
    await expect(probeOf(moved.grants)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
