import { TableSessionStatus } from '@prisma/client';
import { KITCHEN_TICKET_READ_OMIT } from '../orders/order-read-omit';
import { TableSessionsService } from './table-sessions.service';

/**
 * A COMANDA NA LEITURA DA MESA SEM OS CAMPOS INTERNOS DO PRONTO (defeito
 * H4a-1, 16/11/2026).
 *
 * `GET /table-sessions/:id` (caixa, garcom e gerente) entregava, em cada
 * comanda de cada pedido da sessao, `readyById` (o id de quem deu o pronto),
 * `readySnoozedAt` e `readySnoozedFromAt` (a memoria do desfazer do +5). O
 * plano (1.6) manda omitir em lista, detalhe, sessao e cursor; as leituras de
 * pedido, KDS e bar ja omitiam com `KITCHEN_TICKET_READ_OMIT`, a da mesa nao.
 * Nenhuma tela da mesa le esses campos.
 *
 * O `omit` e aplicado pelo Prisma; aqui se prende o que a leitura PEDE ao
 * banco (a prova ponta a ponta e o caso X-H4a-1 da conta de teste local).
 */
const user = { sub: 'u', tenantId: 'tenant-1', branchId: 'branch-1' };

/** Um no do argumento de uma chamada, navegavel sem `any`. */
type No = { [chave: string]: No };

function argsOf(mock: jest.Mock): No {
  return (mock.mock.calls as unknown as Array<[No]>)[0][0];
}

describe('TableSessionsService.findOne: a comanda sem os campos internos do pronto', () => {
  it('pede ao banco as comandas de cada pedido com o KITCHEN_TICKET_READ_OMIT', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      id: 'session-1',
      status: TableSessionStatus.OPEN,
      events: [],
      orders: [
        {
          id: 'pedido-1',
          items: [],
          kitchenTickets: [{ id: 'ticket-1', items: [] }],
        },
      ],
    });
    const service = new TableSessionsService(
      { tableSession: { findFirst } } as never,
      {} as never,
      {} as never,
      undefined,
      {} as never,
    );

    await service.findOne(user as never, 'session-1');

    const comandas = argsOf(findFirst).include.orders.include.kitchenTickets;
    expect(comandas.omit).toEqual(KITCHEN_TICKET_READ_OMIT);
    expect(comandas.omit).toEqual(
      expect.objectContaining({
        readyById: true,
        readySnoozedAt: true,
        readySnoozedFromAt: true,
      }),
    );
  });
});
