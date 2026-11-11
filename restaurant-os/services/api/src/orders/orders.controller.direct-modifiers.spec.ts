import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { OrderChannel } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { createCommandFingerprint } from '../domain-events/canonical-command-fingerprint';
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
    const commands: Array<{
      scope?: string;
      request?: unknown;
      unorderedArrayPaths?: readonly string[];
    }> = [];

    const directOrders = {
      create: (_actor: JwtPayload, input: DirectOrderInput) => {
        received.push(input);
        return Promise.resolve({ order: { id: 'order-1' } });
      },
    } as unknown as DirectOrderService;

    const idempotency = {
      runTransactional: (command: {
        scope?: string;
        request?: unknown;
        unorderedArrayPaths?: readonly string[];
        handler: (context: unknown) => Promise<unknown>;
      }) => {
        commands.push({
          scope: command.scope,
          request: command.request,
          unorderedArrayPaths: command.unorderedArrayPaths,
        });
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

  it('o comprovante do gerente fica fora da impressao digital do balcao', async () => {
    const { controller, commands } = buildController();
    const pedido = (token: string) => {
      const dto = new CreateDirectOrderDto();
      Object.assign(dto, {
        channel: OrderChannel.COUNTER,
        items: [{ productId: 'prod-burger', quantity: 1 }],
        discountCents: 100,
        discountReason: 'CORTESIA',
        approvalToken: token,
      });
      return dto;
    };
    await controller.createDirect(
      user,
      pedido('comprovante-1'),
      'idem-key-0001',
    );
    await controller.createDirect(
      user,
      pedido('comprovante-2'),
      'idem-key-0001',
    );
    // Mesmo pedido com outro comprovante: a mesma identidade do comando.
    expect(commands[0].request).toEqual(commands[1].request);
    expect(JSON.stringify(commands[0].request)).not.toContain('comprovante');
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

  /*
   * A OBSERVACAO DO ITEM (08/11/2026). O corpo passa pelo pipe com a MESMA
   * configuracao do servidor (`api.bootstrap.ts`), porque e o DTO transformado
   * que chega ao controller e a impressao digital.
   */
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const throughPipe = (body: unknown) =>
    pipe.transform(body, {
      type: 'body',
      metatype: CreateDirectOrderDto,
    }) as Promise<CreateDirectOrderDto>;

  it('forwards each item note, trimmed, and leaves the others without one', async () => {
    const { controller, received } = buildController();
    const dto = await throughPipe({
      channel: OrderChannel.TAKEAWAY,
      items: [
        { productId: 'prod-burger', quantity: 1, notes: '  sem cebola ' },
        { productId: 'prod-water', quantity: 2, notes: '   ' },
        { productId: 'prod-fries', quantity: 1 },
      ],
    });

    await controller.createDirect(user, dto, 'idem-key-0001');

    expect(received[0].items[0]).toMatchObject({ notes: 'sem cebola' });
    // Vazio e ausente: nenhum `notes` chega ao servico nas outras duas.
    expect('notes' in received[0].items[1]).toBe(false);
    expect('notes' in received[0].items[2]).toBe(false);
  });

  /*
   * A IMPRESSAO DIGITAL INCLUI A OBSERVACAO. A mesma chave com outro recado e
   * OUTRO pedido (o kernel recusa como conflito em vez de devolver o recibo do
   * primeiro, que sairia na comanda sem o "sem cebola"). E o mesmo recado com
   * espaco a mais, ou com os itens em outra ordem, continua sendo o MESMO.
   */
  it('puts the item note in the idempotency fingerprint', async () => {
    const digestOf = async (items: unknown[]) => {
      const { controller, commands } = buildController();
      const dto = await throughPipe({ channel: OrderChannel.COUNTER, items });
      await controller.createDirect(user, dto, 'idem-key-0001');
      const [command] = commands;
      return createCommandFingerprint(
        {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          scope: command.scope ?? '',
          actorId: 'user-1',
          payload: command.request,
        },
        { unorderedArrayPaths: command.unorderedArrayPaths },
      ).digest;
    };
    const burger = (notes?: string) => ({
      productId: 'prod-burger',
      quantity: 1,
      ...(notes === undefined ? {} : { notes }),
    });
    const water = { productId: 'prod-water', quantity: 1 };

    const plain = await digestOf([burger(), water]);
    const noOnion = await digestOf([burger('sem cebola'), water]);

    expect(noOnion).not.toBe(plain);
    expect(await digestOf([burger('sem tomate'), water])).not.toBe(noOnion);
    expect(await digestOf([water, burger('  sem cebola  ')])).toBe(noOnion);
    expect(await digestOf([burger('   '), water])).toBe(plain);
  });
});
