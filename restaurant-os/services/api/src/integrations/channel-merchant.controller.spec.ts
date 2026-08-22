import { RequestMethod } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { handlerOf } from '../testing/controller-metadata';
import { ChannelMerchantController } from './channel-merchant.controller';

/**
 * O que este spec prende:
 *
 * 1. VER o estado da loja no parceiro e `settings.view` — o dono precisa
 *    descobrir que o iFood o marcou offline sem ter a permissao de
 *    reconfigurar integracoes (por isso este controlador existe separado de
 *    IntegrationsController, que exige `settings.manage` na classe).
 * 2. PAUSAR, REABRIR e trocar HORARIO sao `settings.manage`: as tres tiram
 *    (ou devolvem) a loja do ar.
 * 3. As ROTAS sao contrato com a tela — o front chama exatamente estas.
 */
describe('ChannelMerchantController', () => {
  const handler = (method: keyof ChannelMerchantController) =>
    handlerOf(ChannelMerchantController.prototype, method);

  const permissionFor = (method: keyof ChannelMerchantController) =>
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler(method)) as
      string[] | undefined;

  it.each([
    ['status', 'settings.view'],
    // Cadastro (nome, razao social, operacoes, endereco) e leitura pura:
    // conferir o que o iFood tem da loja nao exige reconfigurar integracoes.
    ['profile', 'settings.view'],
    ['interruptions', 'settings.view'],
    ['openingHours', 'settings.view'],
    // Escrita: pausar tira a loja do ar (e o iFood cobra penalidade de quem
    // fecha sem avisar), reabrir devolve, e o PUT de horarios substitui a
    // semana INTEIRA.
    ['createInterruption', 'settings.manage'],
    ['deleteInterruption', 'settings.manage'],
    ['saveOpeningHours', 'settings.manage'],
  ] as Array<[keyof ChannelMerchantController, string]>)(
    '%s requer %s',
    (method, permission) => {
      expect(permissionFor(method)).toEqual([permission]);
    },
  );

  it('as rotas sao exatamente as do contrato com a tela', () => {
    const route = (method: keyof ChannelMerchantController) => ({
      method: Reflect.getMetadata(METHOD_METADATA, handler(method)) as number,
      path: Reflect.getMetadata(PATH_METADATA, handler(method)) as string,
    });
    expect(Reflect.getMetadata(PATH_METADATA, ChannelMerchantController)).toBe(
      'integrations',
    );
    expect(route('status')).toEqual({
      method: RequestMethod.GET,
      path: 'connections/:publicId/merchant/status',
    });
    expect(route('profile')).toEqual({
      method: RequestMethod.GET,
      path: 'connections/:publicId/merchant/profile',
    });
    expect(route('interruptions')).toEqual({
      method: RequestMethod.GET,
      path: 'connections/:publicId/merchant/interruptions',
    });
    expect(route('createInterruption')).toEqual({
      method: RequestMethod.POST,
      path: 'connections/:publicId/merchant/interruptions',
    });
    expect(route('deleteInterruption')).toEqual({
      method: RequestMethod.DELETE,
      path: 'connections/:publicId/merchant/interruptions/:interruptionId',
    });
    expect(route('openingHours')).toEqual({
      method: RequestMethod.GET,
      path: 'connections/:publicId/merchant/opening-hours',
    });
    expect(route('saveOpeningHours')).toEqual({
      method: RequestMethod.PUT,
      path: 'connections/:publicId/merchant/opening-hours',
    });
  });

  it('a classe inteira fica atras de autenticacao E permissao', () => {
    // Sem o PermissionGuard, os decoradores acima seriam decoracao literal.
    const guards = Reflect.getMetadata(
      '__guards__',
      ChannelMerchantController,
    ) as unknown[];
    expect(guards).toEqual([
      JwtAuthGuard,
      PermissionGuard,
      ReleaseCapabilityGuard,
    ]);
  });
});
