import { PaymentChargeRail, PublicOrderPaymentIntent } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PublicOrderInboxService } from './public-order-inbox.service';

/**
 * A FILA DO LINK DIZ SE A COBRANCA ONLINE FOI PAGA (Onda 2, PR S2), e nao so a
 * intencao: `onlinePaid` em cada ticket, uma leitura por pagina com conta e
 * filial, nenhuma sem ticket online, e o `orderId` lido para isso nunca sai.
 * A prova com Postgres (as duas posicoes de `publicOrderPaymentFirst`) esta em
 * `pagamento-do-link-no-pedido.integration.spec.ts`.
 */

const OPERADOR = {
  sub: 'operador-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'operador@loja.invalid',
} as unknown as JwtPayload;

/** Um no do `where` (so o que as provas leem). */
type WhereNode = { [key: string]: unknown };

/** O 1o argumento da chamada `call` de um jest.fn, tipado (`mock.calls` e any). */
function whereOf(mock: jest.Mock, call = 0): WhereNode {
  return (mock.mock.calls as unknown as Array<[{ where: WhereNode }]>)[call][0]
    .where;
}

function ticket(
  id: string,
  paymentIntent: PublicOrderPaymentIntent,
  orderId: string | null = null,
) {
  return {
    id,
    status: 'PENDING_REVIEW',
    sourceIpHash: null,
    trackingTokenHash: null,
    brandId: null,
    tableId: null,
    tableQrTokenHash: null,
    customerPhone: null,
    paymentIntent,
    cashTenderedCents: null,
    totalCents: 6490,
    orderId,
    createdAt: new Date(),
    scheduledFor: null,
  };
}

function montar(linhas: unknown[], cobrancas: unknown[] = []) {
  const chargeFindMany = jest.fn().mockResolvedValue(cobrancas);
  const billFindMany = jest.fn().mockResolvedValue([]);
  const prisma = {
    publicOrderTicket: { findMany: jest.fn().mockResolvedValue(linhas) },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicStorePrepMinutesMin: 10,
        publicStorePrepMinutesMax: 40,
      }),
    },
    paymentCharge: { findMany: chargeFindMany },
    bill: { findMany: billFindMany },
  };
  const service = new PublicOrderInboxService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, chargeFindMany, billFindMany };
}

type Linha = { id: string; onlinePaid?: unknown };

describe('onlinePaid na fila do link', () => {
  it('Pix pendente diz false, Pix pago diz true, a porta diz null', async () => {
    const { service, chargeFindMany, billFindMany } = montar(
      [
        ticket('pix-pendente', PublicOrderPaymentIntent.PIX_ONLINE),
        ticket('pix-pago', PublicOrderPaymentIntent.PIX_ONLINE),
        ticket('dinheiro', PublicOrderPaymentIntent.CASH_ON_DELIVERY),
      ],
      [
        {
          publicOrderTicketId: 'pix-pago',
          billId: null,
          rail: PaymentChargeRail.PIX,
          amountCents: 6490,
        },
      ],
    );

    const fila: Linha[] = await service.list(OPERADOR);

    expect(
      Object.fromEntries(fila.map((item) => [item.id, item.onlinePaid])),
    ).toEqual({ 'pix-pendente': false, 'pix-pago': true, dinheiro: null });
    expect(chargeFindMany).toHaveBeenCalledTimes(1);
    expect(whereOf(chargeFindMany)).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      status: { in: ['PAID', 'SETTLED'] },
    });
    // Fila padrao: nenhum ticket aceito, nenhuma leitura de conta.
    expect(billFindMany).not.toHaveBeenCalled();
    // O id do pedido e so meio: nunca sai na resposta.
    expect(JSON.stringify(fila)).not.toContain('orderId');
  });

  it('fila sem ticket online: nenhuma leitura de cobranca', async () => {
    const { service, chargeFindMany } = montar([
      ticket('dinheiro', PublicOrderPaymentIntent.CASH_ON_DELIVERY),
      ticket('cartao', PublicOrderPaymentIntent.CARD_ON_DELIVERY),
    ]);

    const fila: Linha[] = await service.list(OPERADOR);

    expect(fila.map((item) => item.onlinePaid)).toEqual([null, null]);
    expect(chargeFindMany).not.toHaveBeenCalled();
  });
});
