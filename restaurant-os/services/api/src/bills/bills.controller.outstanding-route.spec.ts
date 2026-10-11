import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { BillPaymentAuthorityGuard } from './bill-payment-authority.guard';
import { BillsController } from './bills.controller';
import { BillsService } from './bills.service';

/**
 * `GET /bills/outstanding` CHEGA AO SALDO, NAO A UMA CONTA CHAMADA
 * "outstanding" (auditoria de testes, item 12, fase 2, continuacao).
 *
 * O Express casa a primeira rota registrada que serve. Se `@Get(':id')` vier
 * antes de `@Get('outstanding')` no controller, o saldo da filial vira
 * `findOne(user, 'outstanding')` — um 404 de conta inexistente no topo da
 * Central de Contas. `billing-outstanding-contract.test.mjs` prendia isto
 * comparando a POSICAO dos dois decorators no texto do controller; aqui o
 * controller real e montado no Nest e a requisicao HTTP diz quem respondeu.
 * A permissao da rota (`bill.view`) segue afirmada pelo inventario de
 * autoridade (`route-authority-inventory.spec.ts`).
 */
const USER = { sub: 'user-1', tenantId: 'tenant-1' } as unknown as JwtPayload;

describe('BillsController: o saldo em aberto tem rota propria', () => {
  let app: INestApplication<Server>;
  const service = {
    outstanding: jest.fn((user: JwtPayload) =>
      Promise.resolve({ owedCents: 4242, user: user.sub }),
    ),
    findOne: jest.fn((_user: JwtPayload, id: string) =>
      Promise.resolve({ id }),
    ),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BillsController],
      providers: [{ provide: BillsService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest<AuthenticatedRequest>().user = USER;
          return true;
        },
      })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(BillPaymentAuthorityGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    service.outstanding.mockClear();
    service.findOne.mockClear();
  });

  it('GET /bills/outstanding responde com o saldo, sem virar id de conta', async () => {
    const response = await request(app.getHttpServer())
      .get('/bills/outstanding')
      .expect(200);
    expect(response.body).toEqual({ owedCents: 4242, user: 'user-1' });
    expect(service.outstanding).toHaveBeenCalledTimes(1);
    expect(service.outstanding).toHaveBeenCalledWith(USER);
    expect(service.findOne).not.toHaveBeenCalled();
  });

  it('um id de verdade continua indo para a conta', async () => {
    await request(app.getHttpServer()).get('/bills/bill-77').expect(200);
    expect(service.findOne).toHaveBeenCalledWith(USER, 'bill-77');
    expect(service.outstanding).not.toHaveBeenCalled();
  });
});
