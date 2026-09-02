import { PublicOrderTicketStatus } from '@prisma/client';
import { PublicOrderInboxService } from './public-order-inbox.service';

/**
 * A ROTA DE CANCELAMENTO E PUBLICA, E A FRASE DELA E DE CLIENTE (02/09/2026).
 *
 * `cancelarPeloCliente` foi lida como "frases de operador" porque mora no
 * arquivo da caixa de entrada, que e quase todo do balcao. Nao e: quem a chama
 * e `POST s/:storeSlug/t/:trackingToken/cancel`
 * (public-store.controller.ts, `@PublicRoute`), aberta a visitante anonimo com
 * o link de acompanhamento na mao. Toda recusa desse caminho aparece na tela
 * de quem so quer desistir do jantar — logo, com acento, como qualquer texto
 * de tela do repositorio.
 *
 * Estes casos afirmam a FRASE porque e ela o defeito: o contrato de status ja
 * tem dono em `public-order-claim.integration.spec.ts`, que exercita o CAS
 * contra Postgres de verdade. Aqui o prisma e falso de proposito — os tres
 * caminhos cobertos recusam ANTES de qualquer escrita, e cada um deles e uma
 * das frases que a auditoria pegou sem acento.
 */
describe('cancelamento pelo cliente: a recusa e texto de tela', () => {
  const store = { tenantId: 'tenant-1', branchId: 'branch-1' };
  const HASH = 'hash-do-token';

  /** So o que os caminhos de recusa tocam; o resto explode se for chamado. */
  function buildInbox(prisma: Record<string, unknown>) {
    return new PublicOrderInboxService(
      prisma as never,
      null as never,
      { emitToBranch: jest.fn() } as never,
      { createWithin: jest.fn() } as never,
      null as never,
      { ticketCancelledByCustomer: jest.fn() } as never,
      null as never,
    );
  }

  it('token que nao acha pedido nenhum devolve 404 acentuado', async () => {
    const inbox = buildInbox({
      publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
    });

    await expect(inbox.cancelarPeloCliente(store, HASH)).rejects.toMatchObject({
      status: 404,
      message: 'Pedido não encontrado',
    });
  });

  it('pedido ja aceito diz, com acento, que a comida esta sendo feita', async () => {
    const inbox = buildInbox({
      publicOrderTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: PublicOrderTicketStatus.ACCEPTED,
        }),
      },
    });

    // A instrucao de ligar para a loja e o unico caminho honesto depois do
    // aceite — e o cliente precisa conseguir LER a frase que a contem.
    await expect(inbox.cancelarPeloCliente(store, HASH)).rejects.toMatchObject({
      status: 409,
      message:
        'A loja já aceitou este pedido e a comida está sendo preparada. ' +
        'Ligue para a loja para cancelar.',
    });
  });

  it('teto da hora estourado devolve 503 acentuado com a saida por telefone', async () => {
    const inbox = buildInbox({
      publicOrderTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          status: PublicOrderTicketStatus.PENDING_REVIEW,
        }),
      },
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({ publicOrderHourlyCap: 2 }),
      },
      deferAfterCommitIfActive: jest.fn().mockReturnValue(false),
      $transaction: jest.fn(
        async (fn: (tx: unknown) => Promise<unknown>) =>
          await fn({
            publicOrderTicket: { count: jest.fn().mockResolvedValue(2) },
          }),
      ),
    });

    await expect(inbox.cancelarPeloCliente(store, HASH)).rejects.toMatchObject({
      status: 503,
      message:
        'Não foi possível cancelar agora. Ligue para a loja para cancelar ' +
        'este pedido.',
    });
  });
});
