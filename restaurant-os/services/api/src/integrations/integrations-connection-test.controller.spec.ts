import { BadGatewayException } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';

/**
 * POST /integrations/connections/:publicId/test — "Verificar acesso".
 *
 * A traducao da recusa do adapter mora no servico (`test()`), que grava o
 * desfecho na conexao antes de lancar. O controller so repassa: esta prova
 * fixa que a rota entrega ao Nest a excecao HTTP com `code`, sem embrulha-la
 * nem engoli-la — e que o `{code}` e o que chega ao painel.
 */
describe('IntegrationsController POST connections/:publicId/test', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  } as never;

  it.each([
    'IFOOD_MERCHANT_NOT_OWNED',
    'IFOOD_MERCHANT_PROBE_FAILED',
    // 26/09/2026: recusa POR MODULO (app so com Order e Events). E este
    // code no corpo que a web le para oferecer a dispensa no grant.
    'IFOOD_MERCHANT_MODULE_REFUSED',
  ])(
    'lets the 502 with code %s reach the HTTP layer untouched',
    async (code) => {
      const refusal = new BadGatewayException({
        code,
        message: 'recusa do parceiro',
        retryable: code === 'IFOOD_MERCHANT_PROBE_FAILED',
      });
      const connections = { test: jest.fn().mockRejectedValue(refusal) };
      const controller = new IntegrationsController(
        connections as never,
        {} as never,
        {} as never,
      );

      await expect(controller.test(user, 'public-1')).rejects.toBe(refusal);
      expect(connections.test).toHaveBeenCalledWith(
        'tenant-1',
        'branch-1',
        'public-1',
      );
      expect(refusal.getResponse()).toMatchObject({ code });
    },
  );

  it('returns the health result of a successful check as-is', async () => {
    const health = { ok: true, code: 'IFOOD_AUTHENTICATED_READ_ONLY' };
    const connections = { test: jest.fn().mockResolvedValue(health) };
    const controller = new IntegrationsController(
      connections as never,
      {} as never,
      {} as never,
    );
    await expect(controller.test(user, 'public-1')).resolves.toBe(health);
  });
});
