import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BillsService } from '../bills/bills.service';
import { OrdersService } from '../orders/orders.service';
import { DELIVERY_WITHOUT_DOOR_CODE } from './delivery-door-code';

/**
 * O CODIGO DA PORTA NAO SAI PELO PEDIDO NEM PELA CONTA (09/11/2026).
 *
 * `include: { delivery: true }` na lista, no cursor e no detalhe de pedidos,
 * na conta e na resposta do pedido direto devolvia `DeliveryOrder.deliveryCode`
 * a todo mundo com `order.view` ou `bill.view` (dono, gerente, garcom, cozinha,
 * bar, caixa). Aqui: as consultas pedem a entrega SEM o codigo, e nenhum
 * arquivo do servidor volta a incluir a entrega inteira. A prova com banco
 * (o JSON da lista e do detalhe lido como garcom) e
 * `codigo-da-porta-fora-do-painel.integration.spec.ts`.
 */

const user = { sub: 'garcom-1', tenantId: 'tenant-1', branchId: 'branch-1' };
const PARADA = new Error('parada-do-teste');

function ordersWith(prisma: Record<string, unknown>) {
  return new OrdersService(
    prisma as never,
    { create: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('o codigo da porta fora do pedido e da conta', () => {
  it('a entrega lida pelo pedido ou pela conta omite o codigo', () => {
    expect(DELIVERY_WITHOUT_DOOR_CODE).toEqual({
      omit: { deliveryCode: true },
    });
  });

  it('a lista de pedidos pede a entrega sem o codigo', async () => {
    const findMany = jest.fn().mockReturnValue('consulta-da-lista');
    const orders = ordersWith({
      order: { findMany, count: jest.fn().mockReturnValue('contagem') },
      $transaction: jest.fn().mockRejectedValue(PARADA),
    });

    await expect(orders.findAll(user as never)).rejects.toBe(PARADA);
    const [args] = findMany.mock.calls[0] as [
      { include: { delivery: unknown } },
    ];
    expect(args.include.delivery).toEqual(DELIVERY_WITHOUT_DOOR_CODE);
  });

  it('o detalhe do pedido pede a entrega sem o codigo', async () => {
    const findFirst = jest.fn().mockRejectedValue(PARADA);
    const orders = ordersWith({ order: { findFirst } });

    await expect(orders.findOne(user as never, 'pedido-1')).rejects.toBe(
      PARADA,
    );
    const [args] = findFirst.mock.calls[0] as [
      { include: { delivery: unknown } },
    ];
    expect(args.include.delivery).toEqual(DELIVERY_WITHOUT_DOOR_CODE);
  });

  it('a conta pede a entrega do pedido sem o codigo', async () => {
    const findFirst = jest.fn().mockRejectedValue(PARADA);
    const bills = new BillsService(
      { bill: { findFirst } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined } as never,
    );

    await expect(bills.findOne(user as never, 'conta-1')).rejects.toBe(PARADA);
    const [args] = findFirst.mock.calls[0] as [
      { include: { order: { include: { delivery: unknown } } } },
    ];
    expect(args.include.order.include.delivery).toEqual(
      DELIVERY_WITHOUT_DOOR_CODE,
    );
  });

  it('nenhum arquivo do servidor inclui a entrega inteira (`delivery: true`)', () => {
    const root = join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith('.ts') && !path.endsWith('.spec.ts')) {
          files.push(path);
        }
      }
    };
    walk(root);
    const blanket = files.flatMap((path) =>
      readFileSync(path, 'utf8')
        .split(/\r?\n/)
        .flatMap((line, index) =>
          /^\s*delivery:\s*true\s*,?\s*$/.test(line)
            ? [`${relative(root, path)}:${index + 1}`]
            : [],
        ),
    );
    expect(blanket).toEqual([]);
  });
});
