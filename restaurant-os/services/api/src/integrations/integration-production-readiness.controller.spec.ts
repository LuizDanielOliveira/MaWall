import { PATH_METADATA } from '@nestjs/common/constants';
import { handlerOf } from '../testing/controller-metadata';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { PUBLIC_ROUTE_KEY } from '../auth/decorators/public-route.decorator';
import { IntegrationProductionReadinessController } from './integration-production-readiness.controller';

describe('rota do checklist de prontidao', () => {
  it('fica em GET /integrations/readiness', () => {
    const controller = Reflect.getMetadata(
      PATH_METADATA,
      IntegrationProductionReadinessController,
    );
    const handler = Reflect.getMetadata(
      PATH_METADATA,
      handlerOf(IntegrationProductionReadinessController.prototype, 'get'),
    );

    expect(`${controller}/${handler}`).toBe('integrations/readiness');
  });

  it('exige permissao explicita de leitura de configuracao', () => {
    const permissions = Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      handlerOf(IntegrationProductionReadinessController.prototype, 'get'),
    );

    expect(permissions).toEqual(['settings.view']);
  });

  it('nao e rota publica', () => {
    // O checklist conta o que falta para a loja entrar no ar — inclusive
    // quantas disputas estao abertas. Nao e informacao de porta aberta.
    expect(
      Reflect.getMetadata(
        PUBLIC_ROUTE_KEY,
        IntegrationProductionReadinessController,
      ),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(
        PUBLIC_ROUTE_KEY,
        handlerOf(IntegrationProductionReadinessController.prototype, 'get'),
      ),
    ).toBeUndefined();
  });

  it('repassa o usuario da sessao ao servico, sem aceitar tenant do cliente', async () => {
    const readiness = jest.fn();
    const controller = new IntegrationProductionReadinessController({
      readiness,
    } as never);
    const user = { tenantId: 'tenant-1', branchId: 'branch-1' };

    // Com `await`, uma rejeicao da rota REPROVA este teste. Solta, ela virava
    // unhandled rejection depois do fim do caso e o teste passava mesmo com a
    // rota quebrada.
    await controller.get(user as never);

    expect(readiness).toHaveBeenCalledWith(user, undefined);
  });
});
