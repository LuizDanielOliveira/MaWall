import { RequestMethod } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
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
import {
  ChannelReviewsController,
  LiveReviewsQueryDto,
} from './channel-reviews.controller';
import { REVIEW_LIVE_PAGE_SIZE_MAX } from './channel-reviews.service';

/**
 * O que este spec prende:
 *
 * 1. LER a nota da loja e `report.view`: e leitura de desempenho, e quem
 *    acompanha relatorio nao precisa ganhar poder de reconfigurar integracao.
 * 2. RESPONDER exige `report.view` + `settings.manage` (o guard e AND): a
 *    resposta sai com o nome do restaurante em cima, e isso e ato de gestao.
 * 3. As ROTAS sao contrato com a tela — o front chama exatamente estas.
 */
describe('ChannelReviewsController', () => {
  const handler = (method: keyof ChannelReviewsController) =>
    handlerOf(ChannelReviewsController.prototype, method);

  const permissionFor = (method: keyof ChannelReviewsController) =>
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler(method)) as
      string[] | undefined;

  it('listar avaliacoes exige report.view', () => {
    expect(permissionFor('list')).toEqual(['report.view']);
  });

  it('ler a avaliacao no parceiro (ao vivo) exige a MESMA permissao da lista', () => {
    expect(permissionFor('partner')).toEqual(['report.view']);
  });

  it('responder exige report.view E settings.manage', () => {
    // O PermissionGuard usa `every`: as duas sao exigidas, nao uma delas.
    expect(permissionFor('answer')).toEqual(['report.view', 'settings.manage']);
  });

  it('consulta ao vivo: leitura com report.view, resposta com o par de permissoes', () => {
    expect(permissionFor('liveList')).toEqual(['report.view']);
    expect(permissionFor('liveDetail')).toEqual(['report.view']);
    expect(permissionFor('liveAnswer')).toEqual([
      'report.view',
      'settings.manage',
    ]);
    const route = (method: keyof ChannelReviewsController) => ({
      method: Reflect.getMetadata(METHOD_METADATA, handler(method)) as number,
      path: Reflect.getMetadata(PATH_METADATA, handler(method)) as string,
    });
    expect(route('liveList')).toEqual({
      method: RequestMethod.GET,
      path: 'live',
    });
    expect(route('liveDetail')).toEqual({
      method: RequestMethod.GET,
      path: 'live/:externalId',
    });
    expect(route('liveAnswer')).toEqual({
      method: RequestMethod.POST,
      path: 'live/:externalId/answer',
    });
  });

  it('o diario de requisicoes proprio SAIU: os logs vem do Portal do iFood', () => {
    expect(
      Object.getOwnPropertyNames(ChannelReviewsController.prototype),
    ).not.toContain('requestLog');
  });

  it('pageSize ao vivo aceita 100 (o teste de limite) e recusa acima disso', () => {
    // O teto do iFood (50) e cobrado POR ELE: capar aqui escondia o 400 que o
    // cenario "teste de limite (100)" da homologacao precisa mostrar.
    expect(REVIEW_LIVE_PAGE_SIZE_MAX).toBe(100);
    const errorsFor = (pageSize: string) =>
      validateSync(plainToInstance(LiveReviewsQueryDto, { pageSize }));
    expect(errorsFor('100')).toEqual([]);
    expect(errorsFor('101').map((error) => error.property)).toEqual([
      'pageSize',
    ]);
  });

  it.each(['1.5', 'NaN', 'abc', '-1'])(
    'rejeita paginacao invalida sem truncar: %s',
    (value) => {
      for (const field of ['page', 'pageSize']) {
        const errors = validateSync(
          plainToInstance(LiveReviewsQueryDto, { [field]: value }),
        );
        expect(errors.map((error) => error.property)).toContain(field);
      }
    },
  );

  it('as rotas sao exatamente as do contrato com a tela', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ChannelReviewsController)).toBe(
      'channel-reviews',
    );
    const route = (method: keyof ChannelReviewsController) => ({
      method: Reflect.getMetadata(METHOD_METADATA, handler(method)) as number,
      path: Reflect.getMetadata(PATH_METADATA, handler(method)) as string,
    });
    expect(route('list')).toEqual({ method: RequestMethod.GET, path: '/' });
    expect(route('partner')).toEqual({
      method: RequestMethod.GET,
      path: ':id/partner',
    });
    expect(route('answer')).toEqual({
      method: RequestMethod.POST,
      path: ':id/answer',
    });
  });

  it('nenhuma rota fica publica: o controlador inteiro passa pelos guards', () => {
    // O JwtAuthGuard e APP_GUARD, mas abrir rota exige @PublicRoute — declarar
    // os guards aqui e o que garante que a checagem de PERMISSAO acontece.
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ChannelReviewsController,
    ) as unknown[];
    expect(guards).toEqual([
      JwtAuthGuard,
      PermissionGuard,
      ReleaseCapabilityGuard,
    ]);
  });
});
