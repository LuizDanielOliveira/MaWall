import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  FakePagSeguroTransport,
  pagseguroGoldenReplies,
  type FakePagSeguroScript,
} from '../../test/provider-harness';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';

/**
 * PG1 + PG2 — PRE-PAGAMENTO DO LINK PUBLICO contra o PagSeguro falso.
 *
 * O que este arquivo prova, sem banco e sem credencial (BLK-PIX-001 continua
 * de pe): que existe caminho de dados para cobrar um pedido que ainda NAO tem
 * conta, e que o dinheiro desse pedido volta sozinho quando a loja recusa.
 *
 * A regra de leitura destes testes: TODA assercao sobre `transport.*Calls()`
 * e uma assercao sobre DINHEIRO. Uma chamada de cancel a mais e um estorno
 * duplicado no extrato do cliente; uma a menos e dinheiro retido por um pedido
 * que nunca vai existir. Contar chamadas e a unica forma de provar isso sem o
 * provedor real.
 *
 * A invariante `PaymentCharge_exactly_one_target` NAO e provavel aqui de
 * proposito — ela mora no banco, entao quem a prova e o spec de integracao
 * (`pix-charge-lifecycle.integration.spec.ts`). Um mock que a reimplementasse
 * provaria o mock.
 */

const FAKE_TOKEN = 'token-fake-local-nunca-rede';
const ORDER_ID = 'ORDE_FAKE0001-0000-4000-8000-000000000001';
const TENANT = 't1';
const BRANCH = 'b1';
const TICKET = 'ticket-1';
const TICKET_TOTAL_CENTS = 5_000;

const OPERADOR = {
  sub: 'u1',
  tenantId: TENANT,
  branchId: BRANCH,
  email: 'gerente@mawall.invalid',
  authVersion: 1,
} as never;

interface ChargeRow {
  id: string;
  tenantId: string;
  branchId: string;
  billId: string | null;
  publicOrderTicketId: string | null;
  billSplitId: string | null;
  provider: string;
  providerChargeId: string | null;
  environment: string;
  amountCents: number;
  qrText: string | null;
  qrImageUrl: string | null;
  status: string;
  settleError: string | null;
  createdBy: string;
  paidAt: Date | null;
  settledAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface TicketRow {
  id: string;
  tenantId: string;
  branchId: string;
  status: string;
  totalCents: number;
  expiresAt: Date;
}

/**
 * Casamento de `where` suficiente para os predicados que o servico usa.
 * Deliberadamente burro: entende igualdade, `{ in: [] }` e `OR`. Se um teste
 * precisar de mais que isso, o certo e o spec de integracao — nao um mock
 * cada vez mais esperto que acaba provando a si mesmo.
 */
function casa(row: Record<string, unknown>, where: Record<string, unknown>) {
  return Object.entries(where).every(([campo, esperado]) => {
    if (campo === 'OR') {
      return (esperado as Record<string, unknown>[]).some((clause) =>
        casa(row, clause),
      );
    }
    if (
      esperado &&
      typeof esperado === 'object' &&
      'in' in (esperado as Record<string, unknown>)
    ) {
      const valores = (esperado as { in: unknown[] }).in;
      return valores.includes(row[campo]);
    }
    return row[campo] === esperado;
  });
}

function buildHarness(options: {
  script: FakePagSeguroScript;
  ticket?: Partial<TicketRow>;
  charges?: ChargeRow[];
}) {
  const tickets: TicketRow[] = [
    {
      id: TICKET,
      tenantId: TENANT,
      branchId: BRANCH,
      status: 'PENDING_REVIEW',
      totalCents: TICKET_TOTAL_CENTS,
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      ...options.ticket,
    },
  ];
  const charges: ChargeRow[] = options.charges ? [...options.charges] : [];
  let sequencia = 0;

  const prisma = {
    $queryRaw: jest.fn().mockImplementation((sql: Prisma.Sql) => {
      // O primeiro valor interpolado do lock e o id do ticket. Ler dali (em
      // vez de devolver sempre uma linha) e o que faz o teste de "ticket
      // inexistente" poder existir.
      const ticketId = sql.values[0] as string;
      const alvo = tickets.find((t) => t.id === ticketId);
      return Promise.resolve(alvo ? [{ id: alvo.id }] : []);
    }),
    publicOrderTicket: {
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            tickets.find((t) =>
              casa(t as unknown as Record<string, unknown>, where),
            ) ?? null,
          ),
        ),
    },
    paymentCharge: {
      create: jest.fn().mockImplementation(({ data }: { data: object }) => {
        sequencia += 1;
        const row: ChargeRow = {
          id: `ch-${sequencia}`,
          tenantId: TENANT,
          branchId: BRANCH,
          billId: null,
          publicOrderTicketId: null,
          billSplitId: null,
          provider: 'pagseguro',
          providerChargeId: null,
          environment: 'sandbox',
          amountCents: 0,
          qrText: null,
          qrImageUrl: null,
          status: 'PENDING',
          settleError: null,
          createdBy: 'public-store',
          paidAt: null,
          settledAt: null,
          expiresAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...(data as Partial<ChargeRow>),
        };
        charges.push(row);
        return Promise.resolve({ ...row });
      }),
      findUnique: jest
        .fn()
        .mockImplementation(({ where }: { where: { id: string } }) => {
          const row = charges.find((c) => c.id === where.id);
          return Promise.resolve(row ? { ...row } : null);
        }),
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: Record<string, unknown> }) => {
          const row = charges.find((c) =>
            casa(c as unknown as Record<string, unknown>, where),
          );
          return Promise.resolve(row ? { ...row } : null);
        }),
      findMany: jest
        .fn()
        .mockImplementation(({ where }: { where: Record<string, unknown> }) => {
          // Espelha a varredura real: PENDING/PAID sempre, SETTLED so com
          // marcador de estorno interrompido.
          const varrivel = (c: ChargeRow) =>
            c.providerChargeId !== null &&
            (c.status === 'PENDING' ||
              c.status === 'PAID' ||
              (c.status === 'SETTLED' &&
                (c.settleError?.startsWith('REFUND_ATTEMPT:') === true ||
                  c.settleError?.startsWith('REFUND_UNSETTLED:') === true)));
          const escopo = (c: ChargeRow) =>
            (where.tenantId === undefined || where.tenantId === c.tenantId) &&
            (where.billId === undefined || where.billId === c.billId) &&
            (where.status === undefined || where.status === c.status);
          return Promise.resolve(
            charges
              .filter((c) => varrivel(c) && escopo(c))
              .map((c) => ({
                id: c.id,
              })),
          );
        }),
      update: jest
        .fn()
        .mockImplementation(
          ({
            where,
            data,
          }: {
            where: { tenantId_branchId_id: { id: string } };
            data: Partial<ChargeRow>;
          }) => {
            const indice = charges.findIndex(
              (c) => c.id === where.tenantId_branchId_id.id,
            );
            if (indice < 0) return Promise.reject(new Error('sem cobranca'));
            charges[indice] = {
              ...charges[indice],
              ...data,
              updatedAt: new Date(),
            };
            return Promise.resolve({ ...charges[indice] });
          },
        ),
    },
    idempotencyKey: { findFirst: jest.fn().mockResolvedValue(null) },
    externalPaymentRecord: { findFirst: jest.fn().mockResolvedValue(null) },
    paymentReversal: { findFirst: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma),
  );

  const transport = new FakePagSeguroTransport(options.script);
  const client = new PagSeguroClient(
    new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN }),
    transport,
  );
  const bills = {
    registerPayment: jest.fn().mockResolvedValue({ ok: true }),
    reversePayment: jest.fn().mockResolvedValue({ ok: true }),
  };
  const service = new PaymentChargesService(
    prisma as never,
    client,
    bills as never,
  );
  return {
    service,
    prisma,
    transport,
    bills,
    tickets,
    charges: () => charges,
    charge: (id: string) => charges.find((c) => c.id === id),
  };
}

async function capturarErro(promessa: Promise<unknown>): Promise<unknown> {
  try {
    await promessa;
  } catch (erro) {
    return erro;
  }
  throw new Error('esperava rejeicao e a promessa resolveu');
}

function cobrarTicket(harness: ReturnType<typeof buildHarness>) {
  return harness.service.createTicketPixCharge({
    tenantId: TENANT,
    branchId: BRANCH,
    ticketId: TICKET,
    amountCents: TICKET_TOTAL_CENTS,
  });
}

describe('PG1 — cobranca Pix sobre o TICKET (antes de existir conta)', () => {
  it('nasce com o ticket como alvo, sem conta, e com a chave de idempotencia derivada da cobranca', async () => {
    const harness = buildHarness({
      script: { createOrder: [pagseguroGoldenReplies.orderCreated()] },
    });

    const cobranca = await cobrarTicket(harness);

    expect(cobranca.publicOrderTicketId).toBe(TICKET);
    expect(cobranca.billId).toBeNull();
    expect(cobranca.status).toBe('PENDING');
    expect(cobranca.providerChargeId).toBe(ORDER_ID);
    expect(cobranca.qrText).toContain('br.gov.bcb.pix');
    expect(harness.transport.createOrderCalls()[0]?.headers).toMatchObject({
      'x-idempotency-key': cobranca.id,
    });
  });

  it('segundo toque reusa a MESMA cobranca — nunca um segundo QR para o mesmo pedido', async () => {
    // Dois QRs vivos no mesmo ticket e a rota curta para dupla cobranca: o
    // cliente paga os dois e o aceite migra as duas para a mesma conta.
    const harness = buildHarness({
      script: { createOrder: [pagseguroGoldenReplies.orderCreated()] },
    });

    const primeira = await cobrarTicket(harness);
    const segunda = await cobrarTicket(harness);

    expect(segunda.id).toBe(primeira.id);
    expect(harness.charges()).toHaveLength(1);
    // A segunda passada nem chega ao provedor: o QR ja existe na linha.
    expect(harness.transport.createOrderCalls()).toHaveLength(1);
  });

  it('ticket ja revisado nao aceita cobranca — e nada chega ao provedor', async () => {
    const harness = buildHarness({
      script: { createOrder: [pagseguroGoldenReplies.orderCreated()] },
      ticket: { status: 'ACCEPTED' },
    });

    await expect(cobrarTicket(harness)).rejects.toThrow('ja foi revisado');
    expect(harness.transport.calls).toHaveLength(0);
    expect(harness.charges()).toHaveLength(0);
  });

  it('ticket vencido nao aceita cobranca — pagar um pedido que o job vai fechar e estorno garantido', async () => {
    const harness = buildHarness({
      script: { createOrder: [pagseguroGoldenReplies.orderCreated()] },
      ticket: { expiresAt: new Date(Date.now() - 1_000) },
    });

    await expect(cobrarTicket(harness)).rejects.toThrow('expirou');
    expect(harness.transport.calls).toHaveLength(0);
  });

  it('valor diferente do total do pedido e recusado em voz alta, nao ajustado em silencio', async () => {
    // Pre-pagamento parcial nao tem onde guardar o resto: nao existe conta,
    // nao existe razao, nao existe saldo devedor cobravel depois.
    const harness = buildHarness({
      script: { createOrder: [pagseguroGoldenReplies.orderCreated()] },
    });

    await expect(
      harness.service.createTicketPixCharge({
        tenantId: TENANT,
        branchId: BRANCH,
        ticketId: TICKET,
        amountCents: TICKET_TOTAL_CENTS - 100,
      }),
    ).rejects.toThrow('total do pedido');
    expect(harness.transport.calls).toHaveLength(0);
  });

  it('pago antes do aceite para em PAID e NAO inventa conta nenhuma', async () => {
    const harness = buildHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      },
    });

    const cobranca = await cobrarTicket(harness);
    const liquidada = await harness.service.refreshAndSettle(
      OPERADOR,
      cobranca.id,
    );

    expect(liquidada.status).toBe('PAID');
    expect(liquidada.publicOrderTicketId).toBe(TICKET);
    expect(liquidada.billId).toBeNull();
    // Criar conta aqui refaria o erro que a arquitetura inteira existe para
    // impedir: comida e comanda nascendo de intencao anonima, sem humano.
    expect(harness.bills.registerPayment).not.toHaveBeenCalled();
  });

  it('pre-pagamento parado NAO e re-consultado a cada ciclo do reconciliador', async () => {
    const harness = buildHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      },
    });
    const cobranca = await cobrarTicket(harness);
    await harness.service.refreshAndSettle(OPERADOR, cobranca.id);
    const consultasAposPagar = harness.transport.consultOrderCalls().length;

    await harness.service.refreshAndSettle(OPERADOR, cobranca.id);
    await harness.service.refreshAndSettle(OPERADOR, cobranca.id);

    // Consultar de novo nao pode mudar nada — nao ha conta para receber o
    // registro — e a varredura casa esta linha em TODO ciclo, para sempre.
    expect(harness.transport.consultOrderCalls()).toHaveLength(
      consultasAposPagar,
    );
    expect(harness.charge(cobranca.id)?.status).toBe('PAID');
  });

  it('a varredura reporta o pre-pagamento como DINHEIRO RECEBIDO, nunca como pendencia', async () => {
    const harness = buildHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      },
    });
    const cobranca = await cobrarTicket(harness);
    await harness.service.refreshAndSettle(OPERADOR, cobranca.id);
    const consultasAntes = harness.transport.consultOrderCalls().length;

    const resumo = await harness.service.reconcileStuckCharges({
      scope: { tenantId: TENANT, branchId: BRANCH },
      now: new Date(Date.now() + 10_000),
      graceMs: 0,
    });

    expect(resumo).toMatchObject({
      scanned: 1,
      prepaidAwaitingReview: 1,
      stillPending: 0,
      requiresManual: 0,
      settled: 0,
      failed: 0,
    });
    expect(harness.transport.consultOrderCalls()).toHaveLength(consultasAntes);
  });

  it('pre-pagamento preso num ticket JA DECIDIDO vira conciliacao, nao "aguardando"', async () => {
    // Os dois caminhos reais que produzem este estado: o estorno da recusa
    // falhou (o chamador registra e segue, para nao desfazer a decisao) ou o
    // ticket expirou sem ninguem olhar — e a expiracao nao estorna. Nos dois,
    // e dinheiro que ja devia ter voltado ao cliente.
    const harness = buildHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      },
    });
    const cobranca = await cobrarTicket(harness);
    await harness.service.refreshAndSettle(OPERADOR, cobranca.id);
    harness.tickets[0].status = 'EXPIRED';

    const resumo = await harness.service.reconcileStuckCharges({
      scope: { tenantId: TENANT, branchId: BRANCH },
      now: new Date(Date.now() + 10_000),
      graceMs: 0,
    });

    expect(resumo).toMatchObject({
      scanned: 1,
      requiresManual: 1,
      prepaidAwaitingReview: 0,
      stillPending: 0,
    });
  });
});

describe('PG2 — estorno automatico do pedido pago que a loja recusou', () => {
  async function ticketPagoComEstornoRoteirizado(
    refundCharge: FakePagSeguroScript['refundCharge'],
  ) {
    const harness = buildHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
        refundCharge,
      },
    });
    const cobranca = await cobrarTicket(harness);
    await harness.service.refreshAndSettle(OPERADOR, cobranca.id);
    expect(harness.charge(cobranca.id)?.status).toBe('PAID');
    return { harness, cobranca };
  }

  it('recusar um pedido pago devolve o dinheiro: UMA chamada de cancel, chave derivada da cobranca', async () => {
    const { harness, cobranca } = await ticketPagoComEstornoRoteirizado([
      pagseguroGoldenReplies.refundAccepted(),
    ]);

    const estornada = await harness.service.refundSettledCharge(
      OPERADOR,
      cobranca.id,
      { reason: 'Loja fechada — pedido recusado' },
    );

    expect(estornada.replayed).toBe(false);
    expect(estornada.charge.status).toBe('CANCELLED');
    expect(estornada.charge.settleError).toBeNull();
    expect(harness.transport.refundCalls()).toHaveLength(1);
    expect(harness.transport.refundCalls()[0]?.headers).toMatchObject({
      'x-idempotency-key': `refund:${cobranca.id}`,
    });
    // Cobranca de ticket nao tem lancamento no razao para reverter — chamar
    // `reversePayment` aqui seria estornar um pagamento que nunca existiu.
    expect(harness.bills.reversePayment).not.toHaveBeenCalled();
  });

  it('recusar duas vezes continua sendo UMA chamada de cancel', async () => {
    const { harness, cobranca } = await ticketPagoComEstornoRoteirizado([
      pagseguroGoldenReplies.refundAccepted(),
    ]);

    await harness.service.refundSettledCharge(OPERADOR, cobranca.id, {
      reason: 'Loja fechada — pedido recusado',
    });
    const replay = await harness.service.refundSettledCharge(
      OPERADOR,
      cobranca.id,
      { reason: 'Loja fechada — pedido recusado' },
    );

    expect(replay.replayed).toBe(true);
    expect(replay.charge.status).toBe('CANCELLED');
    expect(harness.transport.refundCalls()).toHaveLength(1);
  });

  it('comprovante com OUTRO valor e MISMATCH — e nada fica marcado como devolvido', async () => {
    // Resposta cacheada pela x-idempotency-key: o provedor devolve o
    // comprovante de 2000 para um pedido de 5000. Copiar isso para o estado
    // local seria declarar devolvido um valor que o provedor nao devolveu.
    const comprovanteDivergente = pagseguroGoldenReplies.refundAccepted();
    if ('body' in comprovanteDivergente && comprovanteDivergente.body) {
      const amount = (comprovanteDivergente.body as Record<string, unknown>)
        .amount as Record<string, unknown>;
      (amount.summary as Record<string, unknown>).refunded = 2000;
    }
    const { harness, cobranca } = await ticketPagoComEstornoRoteirizado([
      comprovanteDivergente,
    ]);

    const erro = await capturarErro(
      harness.service.refundSettledCharge(OPERADOR, cobranca.id, {
        reason: 'Loja fechada — pedido recusado',
      }),
    );

    expect(erro).toBeInstanceOf(IntegrationAdapterError);
    expect((erro as IntegrationAdapterError).code).toBe(
      'PAGSEGURO_REFUND_MISMATCH',
    );
    const depois = harness.charge(cobranca.id);
    expect(depois?.status).toBe('PAID');
    // O marcador de INTENCAO sobrevive: o desfecho e desconhecido e toda
    // retentativa fica travada no mesmo valor ate um humano conciliar.
    expect(depois?.settleError).toBe(`REFUND_ATTEMPT:${TICKET_TOTAL_CENTS}`);
  });

  it('cobranca de ticket ainda NAO paga nao aceita estorno — e nao chama o provedor', async () => {
    const harness = buildHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      },
    });
    const cobranca = await cobrarTicket(harness);

    await expect(
      harness.service.refundSettledCharge(OPERADOR, cobranca.id, {
        reason: 'Loja fechada — pedido recusado',
      }),
    ).rejects.toThrow('liquidadas');
    expect(harness.transport.refundCalls()).toHaveLength(0);
  });
});

describe('PG1 — o pre-pagamento entra no caixa quando a conta nasce', () => {
  it('cobranca migrada para a conta liquida pelo caminho canonico, uma unica vez', async () => {
    const harness = buildHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      },
    });
    const cobranca = await cobrarTicket(harness);
    await harness.service.refreshAndSettle(OPERADOR, cobranca.id);

    // O aceite troca o alvo dentro da propria transacao (o banco impede que os
    // dois fiquem preenchidos). Aqui simulamos so o efeito da troca.
    await harness.prisma.paymentCharge.update({
      where: { tenantId_branchId_id: { id: cobranca.id } } as never,
      data: { billId: 'bill-1', publicOrderTicketId: null } as never,
    });

    await harness.service.settleMigratedCharges(TENANT, BRANCH, 'bill-1');
    await harness.service.settleMigratedCharges(TENANT, BRANCH, 'bill-1');

    expect(harness.bills.registerPayment).toHaveBeenCalledTimes(1);
    expect(harness.bills.registerPayment).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'pagseguro-settlement' }),
      'bill-1',
      expect.objectContaining({
        method: 'PIX_EXTERNAL',
        amountCents: TICKET_TOTAL_CENTS,
      }),
      `payment-charge:${cobranca.id}`,
    );
    expect(harness.charge(cobranca.id)?.status).toBe('SETTLED');
    expect(harness.charge(cobranca.id)?.billId).toBe('bill-1');
    expect(harness.charge(cobranca.id)?.publicOrderTicketId).toBeNull();
  });
});
