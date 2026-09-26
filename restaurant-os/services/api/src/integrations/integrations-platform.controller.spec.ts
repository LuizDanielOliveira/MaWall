import { BadGatewayException, BadRequestException } from '@nestjs/common';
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
