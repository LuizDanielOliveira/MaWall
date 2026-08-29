import { ConfigService } from '@nestjs/config';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { TenantContextService } from '../database/tenant-context.service';

/**
 * A CONVERGENCIA DE UMA COBRANCA QUE ESPERAVA.
 *
 * Uma cobranca `AWAITING_PAYMENT` e a unica deste sistema cujo desfecho chega
 * DEPOIS e por fora: o cliente paga o Pix as onze da noite e ninguem aqui fica
 * sabendo. Antes disto a fatura so voltava a se mexer quando o prazo VENCIA e o
 * relogio a devolvia ao lote — ou seja, o cliente pagava e continuava marcado
 * como devendo ate a cobranca expirar, com a regua de inadimplencia correndo
 * contra ele nesse meio-tempo.
 *
 * Estas provas cobrem o caminho que o webhook e o reconciliador COMPARTILHAM, e
 * elas existem porque o modo de errar aqui e caro nos dois sentidos: liquidar
 * uma fatura que ninguem pagou, ou deixar de liquidar uma que foi paga.
 */

const RELOGIO = { now: () => new Date('2026-08-26T12:00:00.000Z') };

/**
 * O aviso ao restaurante nao participa de nenhuma decisao de dinheiro — ele so
 * observa. O dublê existe para que estas provas continuem falando de
 * convergencia, e nao de e-mail.
 */
function avisoStub() {
  return {
    notifyInvoiceIssued: jest.fn(() => Promise.resolve()),
    notifyChargeFailed: jest.fn(() => Promise.resolve()),
    notifySuspensionScheduled: jest.fn(() => Promise.resolve()),
  };
}

function servico(opcoes: {
  fatura?: Record<string, unknown> | null;
  desfecho?: Record<string, unknown>;
}) {
  const atualizacoes: Array<Record<string, unknown>> = [];
  const pagamentos: Array<Record<string, unknown>> = [];

  const tx = {
    $queryRaw: jest.fn(async () => [{ locked: true }]),
    $executeRaw: jest.fn(async () => 1),
    billingInvoice: {
      findFirst: jest.fn(async () => ({
        id: 'inv-1',
        tenantId: 't-1',
        status: 'OPEN',
        amountCents: 19_900,
      })),
      update: jest.fn(async (args: Record<string, unknown>) => {
        atualizacoes.push(args);
        return {};
      }),
      updateMany: jest.fn(async (args: Record<string, unknown>) => {
        atualizacoes.push(args);
        return { count: 1 };
      }),
    },
    billingPayment: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async (args: Record<string, unknown>) => {
        pagamentos.push(args);
        return {};
      }),
    },
    tenantSubscription: {
      findFirst: jest.fn(async () => null),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    auditLog: { create: jest.fn(async () => ({})) },
  };

  const prisma = {
    billingInvoice: {
      findFirst: jest.fn(async () =>
        opcoes.fatura === undefined
          ? {
              id: 'inv-1',
              tenantId: 't-1',
              subscriptionId: 'sub-1',
              externalInvoiceId: 'slc-1',
              amountCents: 19_900,
              currency: 'BRL',
              metadata: { pendingChargeKey: 'slc-1:1' },
            }
          : opcoes.fatura,
      ),
    },
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
  };

  const getCharge = jest.fn(
    async () => opcoes.desfecho ?? { status: 'UNKNOWN' },
  );

  const service = new SubscriptionLifecycleService(
    prisma as never,
    { createWithin: jest.fn(async () => ({})) } as never,
    new ConfigService({ BILLING_LIFECYCLE_ENABLED: 'true' }),
    RELOGIO,
    { provider: 'mercadopago', enabled: true, getCharge } as never,
    new TenantContextService(),
    avisoStub() as never,
  );

  return { service, prisma, getCharge, atualizacoes, pagamentos };
}

describe('convergePendingCharge', () => {
  it('procura a fatura pelo id da COBRANCA, entre as abertas do provider', async () => {
    /*
     * O webhook diz o id da cobranca, nunca o da fatura — `pendingChargeId` e a
     * unica ponte entre o aviso e a linha, e por isso ele ganhou indice nesta
     * mesma frente.
     */
    const { service, prisma } = servico({});
    await service.convergePendingCharge('pay-1');

    const where = (
      prisma.billingInvoice.findFirst.mock.calls[0][0] as never as {
        where: Record<string, unknown>;
      }
    ).where;
    expect(where).toMatchObject({
      provider: 'mercadopago',
      pendingChargeId: 'pay-1',
      status: 'OPEN',
    });
  });

  it('QUEM DECIDE PAGO E A CONSULTA, e ela usa a chave que emitiu', async () => {
    /*
     * O aviso so aponta qual cobranca olhar. Um webhook forjado que passasse
     * pela assinatura no maximo provocaria uma consulta inocua — e a consulta
     * usa a mesma chave idempotente gravada na fatura, nunca um id vindo de
     * fora.
     */
    const { service, getCharge } = servico({
      desfecho: { status: 'SUCCEEDED', externalPaymentId: 'pay-1' },
    });
    await service.convergePendingCharge('pay-1');

    expect(getCharge).toHaveBeenCalledWith({
      tenantId: 't-1',
      externalInvoiceId: 'slc-1',
      idempotencyKey: 'slc-1:1',
    });
  });

  it('aprovado liquida a fatura e registra o pagamento', async () => {
    const { service, pagamentos } = servico({
      desfecho: { status: 'SUCCEEDED', externalPaymentId: 'pay-1' },
    });
    await expect(service.convergePendingCharge('pay-1')).resolves.toBe(
      'SETTLED',
    );
    expect(pagamentos).toHaveLength(1);
    expect(pagamentos[0]).toMatchObject({
      data: expect.objectContaining({
        externalPaymentId: 'pay-1',
        amountCents: 19_900,
      }),
    });
  });

  it('recusa LIBERA a fatura em vez de avancar a inadimplencia', async () => {
    /*
     * A tentativa ja foi contada quando a cobranca nasceu; conta-la de novo
     * aqui puniria o cliente duas vezes pelo mesmo boleto. O util e tirar a
     * trava anti-reemissao para o relogio poder emitir uma cobranca nova.
     */
    const { service, atualizacoes, pagamentos } = servico({
      desfecho: { status: 'FAILED', failureCode: 'cc_rejected' },
    });
    await expect(service.convergePendingCharge('pay-1')).resolves.toBe(
      'RELEASED',
    );
    expect(pagamentos).toHaveLength(0);
    const limpou = atualizacoes.some((chamada) => {
      const data = (chamada as { data?: Record<string, unknown> }).data ?? {};
      return data.pendingChargeId === null;
    });
    expect(limpou).toBe(true);
  });

  it('ainda esperando nao mexe em nada', async () => {
    for (const desfecho of [
      { status: 'AWAITING_PAYMENT' },
      { status: 'UNKNOWN' },
    ]) {
      const { service, atualizacoes, pagamentos } = servico({ desfecho });
      await expect(service.convergePendingCharge('pay-1')).resolves.toBe(
        'STILL_AWAITING',
      );
      expect(pagamentos).toHaveLength(0);
      expect(atualizacoes).toHaveLength(0);
    }
  });

  it('aviso que nao e nosso nao vira erro', async () => {
    /*
     * A conta do MaWall recebe outras coisas, o provedor reenvia avisos de
     * cobrancas ja liquidadas, e manda o mesmo evento mais de uma vez. Tratar
     * ausencia como falha faria o webhook devolver 5xx para avisos
     * perfeitamente corretos, e o provedor reentregaria por horas.
     */
    const { service, getCharge } = servico({ fatura: null });
    await expect(
      service.convergePendingCharge('pay-desconhecida'),
    ).resolves.toBe('NOT_FOUND');
    expect(getCharge).not.toHaveBeenCalled();
  });

  it('fatura sem chave gravada nao e consultada as cegas', async () => {
    /*
     * Sem a chave idempotente nao ha o que consultar: inventar uma faria a
     * consulta responder sobre outra coisa, e o pior desfecho seria liquidar a
     * fatura com o pagamento de outra pessoa.
     */
    const { service, getCharge } = servico({
      fatura: {
        id: 'inv-1',
        tenantId: 't-1',
        subscriptionId: 'sub-1',
        externalInvoiceId: 'slc-1',
        amountCents: 19_900,
        currency: 'BRL',
        metadata: {},
      },
    });
    await expect(service.convergePendingCharge('pay-1')).resolves.toBe(
      'NOT_FOUND',
    );
    expect(getCharge).not.toHaveBeenCalled();
  });

  it('id vazio nao consulta banco nem provedor', async () => {
    const { service, prisma, getCharge } = servico({});
    await expect(service.convergePendingCharge('   ')).resolves.toBe(
      'NOT_FOUND',
    );
    expect(prisma.billingInvoice.findFirst).not.toHaveBeenCalled();
    expect(getCharge).not.toHaveBeenCalled();
  });
});
