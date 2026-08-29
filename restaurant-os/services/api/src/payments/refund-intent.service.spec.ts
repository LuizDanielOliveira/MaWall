import { RefundIntentOutcome, RefundIntentStatus } from '@prisma/client';
import { loadTenantScopedModels } from '../database/tenant-guard.extension';
import { INTEGRATION_TOPIC_CATALOG } from '../domain-events/event-topics';
import { assertKafkaRouting } from '../domain-events/kafka-inbox-consumer.service';
import { RefundIntentService } from './refund-intent.service';

const TENANT = 'tenant-px02';
const BRANCH = 'branch-px02';

type DataCall = { data: Record<string, unknown> };
type RefundRequest = { idempotencyKey?: string; amountCents?: number };

function intent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'refund-1',
    tenantId: TENANT,
    branchId: BRANCH,
    paymentChargeId: 'charge-1',
    billId: null,
    deliveryOrderId: null,
    publicOrderTicketId: 'ticket-1',
    commandId: 'refund:charge-1',
    reason: 'pedido recusado',
    amountCents: 4200,
    currency: 'BRL',
    provider: 'pagseguro',
    providerChargeId: 'ORDE_1',
    status: RefundIntentStatus.PENDING,
    outcome: null,
    attempts: 0,
    nextAttemptAt: new Date(),
    lockedAt: null,
    lockedBy: null,
    lastErrorCode: null,
    providerRefundId: null,
    providerReceiptDigest: null,
    providerRefundedCents: null,
    providerConfirmedAt: null,
    completedAt: null,
    deadLetteredAt: null,
    createdBy: 'operator-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

type RefundIntentPrivateApi = {
  executeClaimed(claim: unknown): Promise<void>;
  recordFailure(claim: unknown, error: unknown): Promise<boolean>;
};

function privateApi(service: RefundIntentService): RefundIntentPrivateApi {
  return service as unknown as RefundIntentPrivateApi;
}

describe('RefundIntentService (PX-02)', () => {
  it('permanece classificado no guard como modelo tenant/branch scoped', () => {
    expect(loadTenantScopedModels().has('RefundIntent')).toBe(true);
  });

  it('grava intent e outbox na mesma transacao e nao toca o PSP no request manual', async () => {
    const created = intent({ billId: 'bill-1', publicOrderTicketId: null });
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'bill-1' }])
        .mockResolvedValueOnce([
          {
            id: 'charge-1',
            tenantId: TENANT,
            branchId: BRANCH,
            billId: 'bill-1',
            publicOrderTicketId: null,
            provider: 'pagseguro',
            providerChargeId: 'ORDE_1',
            amountCents: 4200,
            status: 'SETTLED',
            paidAt: new Date(),
          },
        ]),
      refundIntent: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn<Promise<typeof created>, [DataCall]>()
          .mockResolvedValue(created),
      },
      bill: { findFirst: jest.fn().mockResolvedValue({ orderId: null }) },
      deliveryOrder: { findFirst: jest.fn() },
      outboxEvent: {
        create: jest
          .fn<Promise<{ id: string }>, [DataCall]>()
          .mockResolvedValue({ id: 'outbox-1' }),
      },
    };
    const prisma = {
      paymentCharge: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'charge-1',
          billId: 'bill-1',
          publicOrderTicketId: null,
          amountCents: 4200,
          provider: 'pagseguro',
        }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const pagseguro = {
      enabled: jest.fn(() => true),
      consultCharge: jest.fn(),
      refundPixCharge: jest.fn(),
    };
    const service = new RefundIntentService(
      prisma as never,
      pagseguro as never,
      {} as never,
    );

    await expect(
      service.createForManualCharge({
        tenantId: TENANT,
        branchId: BRANCH,
        paymentChargeId: 'charge-1',
        reason: 'cliente desistiu',
        createdBy: 'operator-1',
      }),
    ).resolves.toMatchObject({ intent: { id: 'refund-1' }, replayed: false });

    expect(tx.refundIntent.findUnique).toHaveBeenCalledWith({
      where: {
        tenantId_branchId_paymentChargeId: {
          tenantId: TENANT,
          branchId: BRANCH,
          paymentChargeId: 'charge-1',
        },
      },
    });
    const refundCreate = tx.refundIntent.create.mock.calls.at(0)?.at(0);
    expect(refundCreate?.data).toMatchObject({
      paymentChargeId: 'charge-1',
      billId: 'bill-1',
      commandId: 'refund:charge-1',
    });
    const outboxCreate = tx.outboxEvent.create.mock.calls.at(0)?.at(0);
    expect(outboxCreate?.data).toMatchObject({
      aggregateType: 'RefundIntent',
      aggregateId: 'refund-1',
      eventType: 'payment.refund.requested',
    });
    /*
     * O DESTINO, que era o unico campo que ninguem conferia.
     *
     * Este bloco existia sem estas quatro linhas, e por isso o servico pode
     * publicar 16 avisos em `restaurant.payments.v1` — um canal que nunca
     * existiu — sem uma unica voz discordante. A afirmacao nao e "o topico e
     * esta string": e "o endereco escrito aqui e aceito pelo catalogo E pelo
     * validador do consumidor", que e a mesma pergunta que producao faz.
     *
     * `assertKafkaRouting` e o codigo REAL do consumidor
     * (`kafka-inbox-consumer.service.ts`), e nao uma copia: ele recalcula
     * topico e `partitionKey` a partir do envelope e recusa a mensagem quando
     * discordam. Passar por ele aqui prova o laco inteiro sem broker.
     */
    const rota = outboxCreate?.data as {
      topic: string;
      partitionKey: string;
      eventType: string;
      aggregateType: string;
      aggregateId: string;
    };
    expect(INTEGRATION_TOPIC_CATALOG).toContain(rota.topic);
    expect(() =>
      assertKafkaRouting(rota.topic, rota.partitionKey, {
        id: 'evento-1',
        tenantId: TENANT,
        branchId: BRANCH,
        eventType: rota.eventType,
        eventVersion: 1,
        aggregateType: rota.aggregateType,
        aggregateId: rota.aggregateId,
        payload: {},
        metadata: null,
        createdAt: new Date().toISOString(),
      }),
    ).not.toThrow();
    expect(pagseguro.consultCharge).not.toHaveBeenCalled();
    expect(pagseguro.refundPixCharge).not.toHaveBeenCalled();
  });

  it('apos crash entre PSP e commit, consulta o recibo e nao faz segundo refund', async () => {
    const claimed = {
      id: 'refund-1',
      tenantId: TENANT,
      branchId: BRANCH,
      paymentChargeId: 'charge-1',
      deliveryOrderId: null,
      publicOrderTicketId: 'ticket-1',
      reason: 'pedido recusado',
      amountCents: 4200,
      provider: 'pagseguro',
      providerChargeId: 'ORDE_1',
      attempts: 1,
      lockedBy: 'worker-1',
    };
    const charge = {
      id: 'charge-1',
      tenantId: TENANT,
      branchId: BRANCH,
      billId: null,
      publicOrderTicketId: 'ticket-1',
      provider: 'pagseguro',
      providerChargeId: 'ORDE_1',
      amountCents: 4200,
      status: 'PAID',
      paidAt: new Date(),
    };
    const completedTx = {
      paymentCharge: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      refundIntent: {
        updateMany: jest
          .fn<Promise<{ count: number }>, [DataCall]>()
          .mockResolvedValue({ count: 1 }),
      },
      outboxEvent: { create: jest.fn().mockResolvedValue({ id: 'outbox-2' }) },
    };
    const prisma = {
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(charge) },
      $transaction: jest
        .fn()
        .mockRejectedValueOnce(new Error('crash-before-local-commit'))
        .mockImplementationOnce(
          (callback: (client: typeof completedTx) => unknown) =>
            Promise.resolve(callback(completedTx)),
        ),
    };
    const pagseguro = {
      enabled: jest.fn(() => true),
      consultCharge: jest
        .fn()
        .mockResolvedValueOnce({
          paid: true,
          providerStatus: 'PAID',
          paidChargeId: 'CHAR_1',
          canceledChargeId: null,
          refundedCents: 0,
        })
        .mockResolvedValueOnce({
          paid: false,
          providerStatus: 'CANCELED',
          paidChargeId: null,
          canceledChargeId: 'CANC_1',
          refundedCents: 4200,
        }),
      refundPixCharge: jest
        .fn<Promise<Record<string, unknown>>, [RefundRequest]>()
        .mockResolvedValue({
          providerRefundId: 'CANC_1',
          refundedCents: 4200,
          status: 'CANCELED',
        }),
    };
    const service = new RefundIntentService(
      prisma as never,
      pagseguro as never,
      {} as never,
    );

    await expect(privateApi(service).executeClaimed(claimed)).rejects.toThrow(
      'crash-before-local-commit',
    );
    await expect(
      privateApi(service).executeClaimed(claimed),
    ).resolves.toBeUndefined();

    expect(pagseguro.refundPixCharge).toHaveBeenCalledTimes(1);
    const refundRequest = pagseguro.refundPixCharge.mock.calls.at(0)?.at(0);
    expect(refundRequest?.idempotencyKey).toBe('refund-intent:refund-1');
    const completion = completedTx.refundIntent.updateMany.mock.calls
      .at(0)
      ?.at(0);
    expect(completion?.data).toMatchObject({
      status: RefundIntentStatus.SUCCEEDED,
      outcome: RefundIntentOutcome.REFUNDED,
      providerRefundId: 'CANC_1',
      providerRefundedCents: 4200,
    });
    const receiptDigest = completion?.data.providerReceiptDigest;
    expect(typeof receiptDigest).toBe('string');
    expect(receiptDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(
      JSON.stringify(completedTx.refundIntent.updateMany.mock.calls),
    ).not.toContain('providerStatus');
  });

  it('nao conclui pelo alvo velho quando o aceite migra a charge durante o I/O do PSP', async () => {
    const claimed = {
      id: 'refund-1',
      tenantId: TENANT,
      branchId: BRANCH,
      paymentChargeId: 'charge-1',
      deliveryOrderId: null,
      publicOrderTicketId: 'ticket-1',
      reason: 'pedido recusado',
      amountCents: 4200,
      provider: 'pagseguro',
      providerChargeId: 'ORDE_1',
      attempts: 1,
      lockedBy: 'worker-1',
    };
    const charge = {
      id: 'charge-1',
      tenantId: TENANT,
      branchId: BRANCH,
      billId: null,
      publicOrderTicketId: 'ticket-1',
      provider: 'pagseguro',
      providerChargeId: 'ORDE_1',
      amountCents: 4200,
      status: 'PAID',
      paidAt: new Date(),
    };
    const tx = {
      paymentCharge: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      refundIntent: { updateMany: jest.fn() },
      outboxEvent: { create: jest.fn() },
    };
    const prisma = {
      paymentCharge: { findFirst: jest.fn().mockResolvedValue(charge) },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const pagseguro = {
      enabled: jest.fn(() => true),
      consultCharge: jest.fn().mockResolvedValue({
        paid: false,
        providerStatus: 'CANCELED',
        paidChargeId: null,
        canceledChargeId: 'CANC_1',
        refundedCents: 4200,
      }),
      refundPixCharge: jest.fn(),
    };
    const service = new RefundIntentService(
      prisma as never,
      pagseguro as never,
      {} as never,
    );

    await expect(privateApi(service).executeClaimed(claimed)).rejects.toThrow(
      'REFUND_CHARGE_TARGET_CHANGED',
    );
    expect(tx.paymentCharge.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'charge-1',
        tenantId: TENANT,
        branchId: BRANCH,
        billId: null,
        publicOrderTicketId: 'ticket-1',
        status: { in: ['PENDING', 'PAID', 'SETTLED'] },
      },
      data: { status: 'CANCELLED', settleError: null },
    });
    expect(tx.refundIntent.updateMany).not.toHaveBeenCalled();
    expect(tx.outboxEvent.create).not.toHaveBeenCalled();
  });

  /*
   * O DESAFIO 3DS DO LINK PUBLICO — a porta que faltava, e o que a falta dela
   * custava.
   *
   * A fase 2 do cartao roda DEPOIS do commit e nao tem transacao na mao, entao
   * `createForPublicOrderWithin` estava fora do alcance dela. Sem uma porta
   * propria, o desafio recusava o ticket sem abrir devolucao nenhuma: com
   * `capture: true` no envio ao provedor, o portador que concluisse o desafio
   * depois pagava de verdade um pedido que nao existia mais, e nada no sistema
   * mandava devolver.
   *
   * A cobranca do desafio esta PENDING, e nao PAID — e e por isso que ela conta:
   * o SQL travado ja incluia PENDING de proposito, para o callback que chega
   * depois da decisao encontrar a intencao ja gravada.
   */
  it('abre a devolucao de um ticket do link cuja cobranca de cartao segue viva', async () => {
    const created = intent({
      paymentChargeId: 'charge-3ds',
      provider: 'mercadopago',
      providerChargeId: 'MP-3DS-1',
      amountCents: 4500,
      createdBy: 'public-store-card-challenge',
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'charge-3ds',
          tenantId: TENANT,
          branchId: BRANCH,
          billId: null,
          publicOrderTicketId: 'ticket-3ds',
          provider: 'mercadopago',
          providerChargeId: 'MP-3DS-1',
          amountCents: 4500,
          status: 'PENDING',
          paidAt: null,
        },
      ]),
      refundIntent: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn<Promise<typeof created>, [DataCall]>()
          .mockResolvedValue(created),
      },
      outboxEvent: {
        create: jest
          .fn<Promise<{ id: string }>, [DataCall]>()
          .mockResolvedValue({ id: 'outbox-3ds' }),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const service = new RefundIntentService(
      prisma as never,
      { enabled: () => true } as never,
      {} as never,
    );

    const intents = await service.createForPublicOrderTicket({
      tenantId: TENANT,
      branchId: BRANCH,
      publicOrderTicketId: 'ticket-3ds',
      reason: 'Desafio 3DS do cartao nao concluido',
      createdBy: 'public-store-card-challenge',
    });

    // A porta abre a transacao SOZINHA — e essa e a diferenca que a torna
    // chamavel de fora do kernel transacional.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(intents).toHaveLength(1);

    const gravado = tx.refundIntent.create.mock.calls.at(0)?.at(0);
    expect(gravado?.data).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      // AMARRADA AQUELA COBRANCA, e com o valor que a linha travada afirma —
      // nao um valor que o chamador tenha passado por fora.
      paymentChargeId: 'charge-3ds',
      amountCents: 4500,
      provider: 'mercadopago',
      providerChargeId: 'MP-3DS-1',
      publicOrderTicketId: 'ticket-3ds',
      billId: null,
      deliveryOrderId: null,
      commandId: 'refund:charge-3ds',
      createdBy: 'public-store-card-challenge',
    });
    const outbox = tx.outboxEvent.create.mock.calls.at(0)?.at(0);
    expect(outbox?.data.eventType).toBe('payment.refund.requested');
  });

  it('move para DLQ, abre alerta critico e emite outbox ao esgotar tentativas', async () => {
    const tx = {
      refundIntent: {
        updateMany: jest
          .fn<Promise<{ count: number }>, [DataCall]>()
          .mockResolvedValue({ count: 1 }),
      },
      operationalAlert: {
        create: jest
          .fn<Promise<{ id: string }>, [DataCall]>()
          .mockResolvedValue({ id: 'alert-1' }),
      },
      outboxEvent: {
        create: jest
          .fn<Promise<{ id: string }>, [DataCall]>()
          .mockResolvedValue({ id: 'outbox-dlq' }),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    };
    const tenantContext = {
      runWithTenantScope: jest.fn((_scope: unknown, callback: () => unknown) =>
        Promise.resolve(callback()),
      ),
    };
    const service = new RefundIntentService(
      prisma as never,
      { enabled: () => true } as never,
      {} as never,
      tenantContext as never,
    );

    await expect(
      privateApi(service).recordFailure(
        {
          ...intent(),
          attempts: 8,
          lockedBy: 'worker-1',
        },
        new Error('provider unavailable'),
      ),
    ).resolves.toBe(true);

    expect(tenantContext.runWithTenantScope).toHaveBeenCalledWith(
      {
        tenantId: TENANT,
        branchId: BRANCH,
        source: 'internal',
      },
      expect.any(Function),
    );

    const deadLetter = tx.refundIntent.updateMany.mock.calls.at(0)?.at(0);
    expect(deadLetter?.data.status).toBe(RefundIntentStatus.DEAD_LETTER);
    expect(deadLetter?.data.deadLetteredAt).toBeInstanceOf(Date);
    const alert = tx.operationalAlert.create.mock.calls.at(0)?.at(0);
    expect(alert?.data).toMatchObject({
      severity: 'CRITICAL',
      type: 'PAYMENT_REFUND_DEAD_LETTER',
      entityId: 'refund-1',
    });
    const outbox = tx.outboxEvent.create.mock.calls.at(0)?.at(0);
    expect(outbox?.data.eventType).toBe('payment.refund.dead_lettered');
  });
});
