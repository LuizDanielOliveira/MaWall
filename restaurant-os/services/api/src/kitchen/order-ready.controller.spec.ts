import type { Server } from 'node:http';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { HttpIdempotencyInterceptor } from '../domain-events/http-idempotency.interceptor';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { UsersService } from '../users/users.service';
import { OrderReadyController } from './order-ready.controller';
import { ORDER_READY_CODES, OrderReadyService } from './order-ready.service';

/**
 * O ID DO PEDIDO NA ROTA DO PRONTO (defeito H4b-1, 16/11/2026).
 *
 * `PATCH /kitchen/orders/%00/ready` (e o +5 e o desfazer) respondia 500: o
 * Express decodifica o `%00` e o texto com o byte nulo chegava ao `$queryRaw`
 * da trava (`lockOrderForReady`), que o Postgres recusa (P2010). O id do
 * pedido e um uuid; o que nao e uuid nao e pedido nenhum e recebe o mesmo 404
 * `ORDER_NOT_FOUND` de um uuid que nao existe na conta, sem consulta.
 *
 * A app tem o guarda e o interceptor do recibo de verdade (o kernel e um
 * duble que roda o handler); o servico e um duble que anota o id recebido.
 */
const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const ORDER = '3f1c2a9e-7b4d-4c1e-9a2f-0d6e8b5c4a17';
const COZINHA_PERMS = [
  'order.view',
  'kitchen.item.ready',
  'order.notify_ready',
];

type Corpo = Record<string, unknown>;

describe('OrderReadyController: o id do pedido na rota', () => {
  let app: INestApplication<Server>;
  const recebidos: Array<[string, string]> = [];
  let recibos = 0;

  beforeAll(async () => {
    const orderReady = {
      clock: jest.fn(() => Promise.resolve({})),
      confirm: jest.fn((_u: JwtPayload, _p: string[], orderId: string) => {
        recebidos.push(['confirm', orderId]);
        return Promise.resolve({ outcome: 'CONFIRMED' });
      }),
      snooze: jest.fn((_u: JwtPayload, _p: string[], orderId: string) => {
        recebidos.push(['snooze', orderId]);
        return Promise.resolve({ outcome: 'SNOOZED' });
      }),
      undoSnooze: jest.fn((_u: JwtPayload, _p: string[], orderId: string) => {
        recebidos.push(['undoSnooze', orderId]);
        return Promise.resolve({ outcome: 'UNDONE' });
      }),
    };
    const idempotency = {
      runTransactional: jest.fn(
        (options: {
          handler: (context: { id: string }) => Promise<unknown>;
        }) => {
          recibos += 1;
          return options.handler({ id: 'cmd-1' });
        },
      ),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [OrderReadyController],
      providers: [
        { provide: OrderReadyService, useValue: orderReady },
        { provide: IdempotencyService, useValue: idempotency },
        { provide: UsersService, useValue: {} },
        { provide: APP_INTERCEPTOR, useClass: HttpIdempotencyInterceptor },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
          const user: JwtPayload = {
            sub: 'user-cozinha',
            tenantId: TENANT,
            branchId: BRANCH,
            email: 'cozinha@relogio.invalid',
            authVersion: 1,
          };
          req.user = user;
          req.authUser = {
            id: user.sub,
            tenantId: TENANT,
            branchId: BRANCH,
            email: user.email,
            name: 'cozinha',
            authVersion: 1,
            operationalView: 'FULL',
            roles: ['cozinha'],
            permissions: COZINHA_PERMS,
          };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    recebidos.length = 0;
    recibos = 0;
  });

  const rotas: Array<[string, string, string, Corpo]> = [
    [
      'confirmar',
      'ready',
      'confirm',
      { ticketIds: ['comanda-cozinha'], intent: 'DUE', via: 'card' },
    ],
    ['+5', 'snooze', 'snooze', { ticketIds: ['comanda-cozinha'] }],
    [
      'desfazer',
      'snooze/undo',
      'undoSnooze',
      { snoozeToken: '2026-11-16T17:23:22.000Z' },
    ],
  ];

  // Os ids da caca (rep-nulo-na-rota.mjs): o byte nulo sozinho e depois de um
  // uuid valido; e vizinhos que o Postgres tambem nao deve ver.
  const malformados: Array<[string, string]> = [
    ['byte nulo', '%00'],
    ['uuid valido seguido de byte nulo', `${ORDER}%00`],
    ['byte nulo no meio do uuid', `${ORDER.slice(0, 8)}%00${ORDER.slice(9)}`],
    ['uuid valido seguido de quebra de linha', `${ORDER}%0A`],
    ['texto que nao e uuid', 'abc'],
    ['id de outro formato', 'order-1'],
  ];

  describe.each(rotas)('%s', (_nome, acao, metodo, corpo) => {
    it.each(malformados)(
      '%s: 404 ORDER_NOT_FOUND e o servico nem e chamado',
      async (_rotulo, id) => {
        const response = await request(app.getHttpServer())
          .patch(`/kitchen/orders/${id}/${acao}`)
          .set('Idempotency-Key', 'chave-do-teste-h4b1')
          .send(corpo)
          .expect(404);

        expect(response.body).toEqual(
          expect.objectContaining({ code: ORDER_READY_CODES.notFound }),
        );
        expect(recebidos).toEqual([]);
      },
    );

    it('uuid de verdade (minusculo ou maiusculo) chega ao servico como veio', async () => {
      for (const id of [ORDER, ORDER.toUpperCase()]) {
        await request(app.getHttpServer())
          .patch(`/kitchen/orders/${id}/${acao}`)
          .set('Idempotency-Key', 'chave-do-teste-h4b1')
          .send(corpo)
          .expect(200);
      }

      expect(recebidos).toEqual([
        [metodo, ORDER],
        [metodo, ORDER.toUpperCase()],
      ]);
      expect(recibos).toBe(2);
    });
  });
});
