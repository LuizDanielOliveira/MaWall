import 'reflect-metadata';
import { OrderChannel } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { IdempotencyService } from '../domain-events/idempotency.service';
import { CreateDirectOrderDto } from './dto/create-direct-order.dto';
import type {
  DirectOrderInput,
  DirectOrderService,
} from './direct-order.service';
import type { OrderStateQueryService } from './order-state.query';
import { OrdersController } from './orders.controller';
import type { OrdersService } from './orders.service';

/**
 * A ponte entre a porta e o servico.
 *
 * `DirectOrderService` sempre soube resolver complemento (e como o link publico
 * vende hamburguer com ponto da carne), mas o controller montava o input do
 * servico campo a campo e nao repassava `modifiers`: mesmo com o DTO aberto, a
 * escolha do operador morreria aqui e a venda levaria 400 de novo. Este teste
 * observa exatamente o objeto que o servico recebe.
 */
describe('OrdersController.createDirect com complementos', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'balcao@example.com',
    permissions: ['order.create'],
  } as unknown as JwtPayload;

  function buildController() {
    const received: DirectOrderInput[] = [];
    const commands: Array<{ unorderedArrayPaths?: readonly string[] }> = [];

    const directOrders = {
      create: (_actor: JwtPayload, input: DirectOrderInput) => {
        received.push(input);
        return Promise.resolve({ order: { id: 'order-1' } });
      },
    } as unknown as DirectOrderService;

    const idempotency = {
      runTransactional: (command: {
        unorderedArrayPaths?: readonly string[];
        handler: (context: unknown) => Promise<unknown>;
      }) => {
        commands.push({ unorderedArrayPaths: command.unorderedArrayPaths });
        return command.handler({});
      },
    } as unknown as IdempotencyService;

    const controller = new OrdersController(
      {} as unknown as OrdersService,
      {} as unknown as OrderStateQueryService,
      directOrders,
      undefined,
      idempotency,
    );

    return { controller, received, commands };
  }

  it('forwards the chosen options and treats an omitted quantity as one', async () => {
    const { controller, received } = buildController();
    const dto = new CreateDirectOrderDto();
    Object.assign(dto, {
      channel: OrderChannel.COUNTER,
      items: [
        {
          productId: 'prod-burger',
          quantity: 2,
          modifiers: [
            { modifierId: 'mod-rare' },
            { modifierId: 'mod-bacon', quantity: 2 },
          ],
        },
        { productId: 'prod-water', quantity: 1 },
      ],
    });

    await controller.createDirect(user, dto, 'idem-key-0001');

    expect(received).toHaveLength(1);
    expect(received[0].items).toEqual([
      {
        productId: 'prod-burger',
        quantity: 2,
        modifiers: [
          { modifierId: 'mod-rare', quantity: 1 },
          { modifierId: 'mod-bacon', quantity: 2 },
        ],
      },
      // Item sem complemento continua sem lista: `undefined` nao e lista vazia,
      // e `resolveModifiers` recebe exatamente o que o operador escolheu.
      { productId: 'prod-water', quantity: 1, modifiers: undefined },
    ]);
  });

  it('declares the modifier list as unordered so a retry is not a second sale', async () => {
    const { controller, commands } = buildController();
    const dto = new CreateDirectOrderDto();
    Object.assign(dto, {
      channel: OrderChannel.COUNTER,
      items: [
        {
          productId: 'prod-burger',
          quantity: 1,
          modifiers: [{ modifierId: 'mod-bacon' }],
        },
      ],
    });

    await controller.createDirect(user, dto, 'idem-key-0001');

    expect(commands[0].unorderedArrayPaths).toEqual([
      '/items',
      '/items/*/modifiers',
    ]);
  });
});
