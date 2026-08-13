import {
  RequestMethod,
  ValidationPipe,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import request from 'supertest';
import type { JwtPayload } from '../auth/auth.types';
import { handlerOf } from '../testing/controller-metadata';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { IntegrationAuthorityPolicyService } from './integration-authority-policy.service';
import {
  IntegrationAuthorityController,
  SaveIntegrationAuthorityDto,
} from './integration-authority.controller';

/**
 * O que este spec prende:
 *
 * 1. VER a matriz e `settings.view`: quem opera precisa descobrir por que o
 *    pedido do iFood nao abriu comanda sem ganhar junto o poder de
 *    reconfigurar integracoes (por isso este controlador vive fora do
 *    IntegrationsController, que exige `settings.manage` na CLASSE).
 * 2. GRAVAR e `settings.manage`: e a decisao que liga baixa de estoque e nota
 *    fiscal do canal.
 * 3. As ROTAS sao contrato com a tela — errar a rota e 404 silencioso, porque
 *    o guard fail-closed responde igual para rota inexistente e proibida.
 * 4. O corpo NAO exige os interruptores (mesclagem), mas exige o motivo.
 */
describe('IntegrationAuthorityController', () => {
  const metadata = (key: string, target: object): unknown =>
    Reflect.getMetadata(key, target) as unknown;

  const handler = (method: keyof IntegrationAuthorityController) =>
    handlerOf(IntegrationAuthorityController.prototype, method);

  const permissionFor = (method: keyof IntegrationAuthorityController) => {
    const value = metadata(REQUIRED_PERMISSIONS_KEY, handler(method));
    if (!Array.isArray(value)) return undefined;
    const permissions: unknown[] = value;
    return permissions.every(
      (entry): entry is string => typeof entry === 'string',
    )
      ? permissions
      : undefined;
  };

  it.each([
    ['find', 'settings.view'],
    ['save', 'settings.manage'],
  ] as Array<[keyof IntegrationAuthorityController, string]>)(
    '%s requer %s',
    (method, permission) => {
      expect(permissionFor(method)).toEqual([permission]);
    },
  );

  it('as rotas sao exatamente as do contrato com a tela', () => {
    expect(metadata(PATH_METADATA, IntegrationAuthorityController)).toBe(
      'integrations',
    );
    expect({
      method: metadata(METHOD_METADATA, handler('find')),
      path: metadata(PATH_METADATA, handler('find')),
    }).toEqual({
      method: RequestMethod.GET,
      path: 'connections/:publicId/authority',
    });
    expect({
      method: metadata(METHOD_METADATA, handler('save')),
      path: metadata(PATH_METADATA, handler('save')),
    }).toEqual({
      method: RequestMethod.PUT,
      path: 'connections/:publicId/authority',
    });
  });

  it('a classe inteira fica atras de autenticacao E permissao', () => {
    const guards = metadata('__guards__', IntegrationAuthorityController);
    expect(guards).toEqual([
      JwtAuthGuard,
      PermissionGuard,
      ReleaseCapabilityGuard,
    ]);
  });

  describe('SaveIntegrationAuthorityDto', () => {
    const build = (plain: Record<string, unknown>) =>
      validateSync(plainToInstance(SaveIntegrationAuthorityDto, plain)).map(
        (error) => error.property,
      );

    it('aceita um corpo PARCIAL: campo ausente e mesclado, nao zerado', () => {
      expect(
        build({ ownsFiscal: true, reason: 'Emitimos a nota aqui.' }),
      ).toEqual([]);
    });

    it('exige o motivo, sempre', () => {
      expect(build({ ownsFiscal: true })).toEqual(['reason']);
      expect(build({ reason: 'curto' })).toEqual(['reason']);
    });

    it('recusa modo de autoridade inventado', () => {
      expect(
        build({ authorityMode: 'TOTAL', reason: 'Ligando tudo agora.' }),
      ).toEqual(['authorityMode']);
    });

    it('aceita os tres modos reais', () => {
      for (const authorityMode of [
        'CONTROL_PLANE_READ',
        'ASSISTED_WRITE',
        'RESTAURANT_OS_SOR',
      ]) {
        expect(build({ authorityMode, reason: 'Decisao registrada.' })).toEqual(
          [],
        );
      }
    });

    it('so aceita `keep` ou `reset` no tratamento do que veio ausente', () => {
      expect(
        build({ omitted: 'reset', reason: 'Voltando ao espelho.' }),
      ).toEqual([]);
      expect(
        build({ omitted: 'wipe', reason: 'Voltando ao espelho.' }),
      ).toEqual(['omitted']);
    });

    it('o interruptor e booleano — string "false" nao pode ligar estoque', () => {
      expect(
        build({ ownsStockEffects: 'false', reason: 'Baixando estoque aqui.' }),
      ).toEqual(['ownsStockEffects']);
    });

    it('aceita a versao lida pela tela, inclusive `null` (li o default)', () => {
      expect(
        build({
          reason: 'Assumindo a venda do canal.',
          expectedUpdatedAt: '2026-08-01T09:00:00.000Z',
        }),
      ).toEqual([]);
      expect(
        build({
          reason: 'Assumindo a venda do canal.',
          expectedUpdatedAt: null,
        }),
      ).toEqual([]);
      expect(
        build({
          reason: 'Assumindo a venda do canal.',
          expectedUpdatedAt: 'ontem',
        }),
      ).toEqual(['expectedUpdatedAt']);
    });
  });
});

/**
 * O DTO acima e a intencao; este bloco mede o que CHEGA no servico depois de
 * atravessar o `ValidationPipe` global de verdade
 * (`whitelist + forbidNonWhitelisted + transform`, como em api.bootstrap.ts).
 *
 * A mesclagem inteira depende de um detalhe que so a pipe decide: campo
 * ausente do corpo tem que chegar como `undefined`, e nao como `false`. Se a
 * pipe (ou um `@Transform`, ou um default de classe) materializasse os
 * booleanos ausentes, o `??` do servico passaria a ler `false` como decisao
 * explicita e um PUT de um campo so DESLIGARIA a materializacao de pedido de
 * uma loja que esta vendendo — sem erro nenhum, em silencio.
 */
describe('PUT /integrations/connections/:publicId/authority (HTTP real)', () => {
  let app: INestApplication;
  type SaveInput = Parameters<IntegrationAuthorityPolicyService['save']>[2];
  const policies = {
    find: jest.fn<Promise<unknown>, [JwtPayload, string]>(),
    save: jest.fn<Promise<unknown>, [JwtPayload, string, SaveInput]>(),
  };

  const httpServer = () => {
    const server: unknown = app.getHttpServer();
    return server as Parameters<typeof request>[0];
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [IntegrationAuthorityController],
      providers: [
        { provide: IntegrationAuthorityPolicyService, useValue: policies },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const httpRequest = context
            .switchToHttp()
            .getRequest<{ user: JwtPayload }>();
          httpRequest.user = {
            sub: 'user-1',
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            email: 'dono@loja.test',
          };
          return true;
        },
      })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ReleaseCapabilityGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    // MESMA configuracao do bootstrap de producao — medir com outra seria
    // medir um servidor que nao existe.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    policies.find.mockReset().mockResolvedValue({ isDefault: true });
    policies.save.mockReset().mockResolvedValue({ isDefault: false });
  });

  it('GET responde 200 e passa o publicId escapado da rota', async () => {
    await request(httpServer())
      .get('/integrations/connections/pub%201/authority')
      .expect(200);
    expect(policies.find.mock.calls.at(0)?.at(1)).toBe('pub 1');
  });

  it('campo ausente chega como undefined, nunca como false', async () => {
    await request(httpServer())
      .put('/integrations/connections/pub-1/authority')
      .send({ ownsFiscal: true, reason: 'Emitimos a nota do canal aqui.' })
      .expect(200);

    const input = policies.save.mock.calls.at(0)?.at(2);
    if (!input) throw new Error('Expected policy save input.');
    expect(input.ownsFiscal).toBe(true);
    for (const absent of [
      'authorityMode',
      'ownsOrderLifecycle',
      'ownsStockEffects',
      'ownsKitchenTickets',
      'ownsBilling',
      'omitted',
      'expectedUpdatedAt',
    ]) {
      expect(input[absent]).toBeUndefined();
    }
  });

  it('expectedUpdatedAt null sobrevive a pipe (e uma afirmacao, nao ausencia)', async () => {
    await request(httpServer())
      .put('/integrations/connections/pub-1/authority')
      .send({
        reason: 'Li o padrao e estou decidindo agora.',
        expectedUpdatedAt: null,
      })
      .expect(200);
    expect(policies.save.mock.calls.at(0)?.at(2)?.expectedUpdatedAt).toBeNull();
  });

  it('campo desconhecido e recusado antes de chegar ao servico', async () => {
    await request(httpServer())
      .put('/integrations/connections/pub-1/authority')
      .send({ reason: 'Decisao registrada.', ownsEverything: true })
      .expect(400);
    expect(policies.save).not.toHaveBeenCalled();
  });

  it('motivo curto e modo inventado morrem na porta', async () => {
    await request(httpServer())
      .put('/integrations/connections/pub-1/authority')
      .send({ reason: 'curto' })
      .expect(400);
    await request(httpServer())
      .put('/integrations/connections/pub-1/authority')
      .send({ reason: 'Decisao registrada.', authorityMode: 'TOTAL' })
      .expect(400);
    expect(policies.save).not.toHaveBeenCalled();
  });

  it('nao existe POST nem DELETE nesta rota', async () => {
    await request(httpServer())
      .post('/integrations/connections/pub-1/authority')
      .send({ reason: 'Decisao registrada.' })
      .expect(404);
    await request(httpServer())
      .delete('/integrations/connections/pub-1/authority')
      .expect(404);
  });
});
