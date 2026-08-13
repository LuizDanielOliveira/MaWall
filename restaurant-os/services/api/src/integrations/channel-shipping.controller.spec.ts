import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { handlerOf } from '../testing/controller-metadata';
import { ChannelShippingController } from './channel-shipping.controller';

/**
 * O que este spec prende:
 *
 * 1. Cotar, chamar e cancelar entregador do parceiro exigem `delivery.manage`
 *    — contratar logistica de terceiro gasta dinheiro da casa. NAO e
 *    `delivery.dispatch`, que e de quem despacha a frota PROPRIA.
 * 2. Ler o estado e `delivery.view`: quem acompanha a Central de Rotas ve o
 *    que esta acontecendo sem poder contratar outra corrida.
 * 3. As ROTAS sao contrato com a tela.
 */
describe('ChannelShippingController', () => {
  const handler = (method: keyof ChannelShippingController) =>
    handlerOf(ChannelShippingController.prototype, method);

  const permissionFor = (method: keyof ChannelShippingController) =>
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler(method)) as
      string[] | undefined;

  it.each([
    ['quote', 'delivery.manage'],
    ['request', 'delivery.manage'],
    ['cancel', 'delivery.manage'],
    ['state', 'delivery.view'],
    // Ler o que falta e acompanhamento; GRAVAR o endereco do pedido externo e
    // escrita que vira pedido de verdade no parceiro e destino de um entregador
    // de verdade — mesma permissao de contratar.
    ['externalOrder', 'delivery.view'],
    ['saveExternalOrder', 'delivery.manage'],
  ] as Array<[keyof ChannelShippingController, string]>)(
    '%s requer %s',
    (method, permission) => {
      expect(permissionFor(method)).toEqual([permission]);
    },
  );

  it('as rotas sao exatamente as do contrato com a tela', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ChannelShippingController)).toBe(
      'channel-shipping',
    );
    const route = (method: keyof ChannelShippingController) => ({
      method: Reflect.getMetadata(METHOD_METADATA, handler(method)) as number,
      path: Reflect.getMetadata(PATH_METADATA, handler(method)) as string,
    });
    expect(route('quote')).toEqual({
      method: RequestMethod.POST,
      path: 'quotes',
    });
    expect(route('request')).toEqual({
      method: RequestMethod.POST,
      path: 'requests',
    });
    expect(route('cancel')).toEqual({
      method: RequestMethod.DELETE,
      path: 'requests/:id',
    });
    expect(route('state')).toEqual({
      method: RequestMethod.GET,
      path: 'requests/:deliveryOrderId',
    });
    expect(route('externalOrder')).toEqual({
      method: RequestMethod.GET,
      path: 'external-order/:deliveryOrderId',
    });
    // PUT, e nao POST: o corpo e o rascunho INTEIRO. Salvar duas vezes (duplo
    // clique num formulario) nao pode significar duas coisas diferentes.
    expect(route('saveExternalOrder')).toEqual({
      method: RequestMethod.PUT,
      path: 'external-order/:deliveryOrderId',
    });
  });

  it('nenhuma rota fica publica: o controlador inteiro passa pelos guards', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ChannelShippingController,
    ) as unknown[];
    expect(guards).toEqual([
      JwtAuthGuard,
      PermissionGuard,
      ReleaseCapabilityGuard,
    ]);
  });
});
