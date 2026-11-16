import { BillStatus, OrderChannel, PaymentMethod } from '@prisma/client';
import { captureIfoodFiscalSnapshot } from './adapters/ifood-fiscal-snapshot';
import { ifoodOrderFixture } from '../fiscal/emission/testing/ifood-order.fixture';
import {
  openChannelBillWithin,
  planChannelBill,
  type ChannelBillLine,
} from './channel-bill';

/**
 * As DUAS invariantes que o resto do sistema exige de toda `Bill`:
 *
 *   subtotal = SOMA das linhas
 *   total    = subtotal + taxa de servico - desconto
 *
 * Sao as mesmas que `recalculateBill` recomputa e que o laudo
 * `bills_integrity` confere. Uma conta de canal que as quebre aparece no
 * relatorio de reconciliacao do dono como divergencia, sem dizer de onde veio —
 * e a venda de canal e justamente a que ele menos consegue conferir a mao.
 */
function expectInvariants(plan: ReturnType<typeof planChannelBill>) {
  const soma = plan.lines.reduce(
    (total, line) => total + line.unitPriceCents * line.quantity,
    0,
  );
  expect(soma).toBe(plan.subtotalCents);
  expect(plan.subtotalCents - plan.discountCents).toBe(plan.totalCents);
}

const ITEM: ChannelBillLine = {
  orderItemId: 'item-1',
  nameSnapshot: 'Prato',
  quantity: 2,
  unitPriceCents: 1_500,
};

describe('planChannelBill', () => {
  it('taxa de entrega vira LINHA e o total continua sendo o do parceiro', () => {
    const plan = planChannelBill({
      items: [ITEM],
      deliveryFeeCents: 900,
      orderTotalCents: 3_900,
    });

    expectInvariants(plan);
    expect(plan.totalCents).toBe(3_900);
    expect(plan.discountCents).toBe(0);
    expect(plan.lines.map((line) => line.nameSnapshot)).toEqual([
      'Prato',
      'Taxa de entrega',
    ]);
  });

  it('taxa MAIOR que a sobra e cortada na sobra: nada de desconto fantasma', () => {
    // O parceiro declara taxa de R$ 20 e cobra do cliente so R$ 5 a mais que os
    // itens (o resto ele absorveu). Levar a taxa inteira para a conta obrigaria
    // um desconto de R$ 15 que ninguem deu, so para a aritmetica fechar.
    const plan = planChannelBill({
      items: [ITEM],
      deliveryFeeCents: 2_000,
      orderTotalCents: 3_500,
    });

    expectInvariants(plan);
    expect(plan.discountCents).toBe(0);
    expect(plan.lines).toHaveLength(2);
    expect(plan.lines[1]).toMatchObject({
      nameSnapshot: 'Taxa de entrega',
      unitPriceCents: 500,
    });
  });

  it('sobra que a taxa nao explica vira UMA linha generica, nao taxa inflada', () => {
    const plan = planChannelBill({
      items: [ITEM],
      deliveryFeeCents: 500,
      orderTotalCents: 4_200,
    });

    expectInvariants(plan);
    expect(plan.lines.map((line) => line.nameSnapshot)).toEqual([
      'Prato',
      'Taxa de entrega',
      'Outros valores do canal',
    ]);
    expect(plan.lines[2].unitPriceCents).toBe(700);
  });

  it('cupom do marketplace (total MENOR que os itens) vira desconto', () => {
    const plan = planChannelBill({
      items: [ITEM],
      deliveryFeeCents: 900,
      orderTotalCents: 2_000,
    });

    expectInvariants(plan);
    // A taxa NAO entra: nao ha sobra para ela cobrir, e uma linha de taxa aqui
    // so aumentaria o desconto pelo mesmo valor — barulho nos dois lados.
    expect(plan.lines).toHaveLength(1);
    expect(plan.subtotalCents).toBe(3_000);
    expect(plan.discountCents).toBe(1_000);
    expect(plan.totalCents).toBe(2_000);
  });

  it('taxa NAO informada (null) nao vira zero silencioso nem quebra a conta', () => {
    const plan = planChannelBill({
      items: [ITEM],
      deliveryFeeCents: null,
      orderTotalCents: 3_400,
    });

    expectInvariants(plan);
    expect(plan.lines.map((line) => line.nameSnapshot)).toEqual([
      'Prato',
      'Outros valores do canal',
    ]);
  });
});

type Args = Record<string, unknown>;

function billTx() {
  const billCreates: Array<{ data: Args }> = [];
  const billItemRows: Args[] = [];
  const paymentCreates: Array<{ data: Args }> = [];
  const tx = {
    bill: {
      create: jest.fn((args: { data: Args }) => {
        billCreates.push(args);
        return Promise.resolve({ id: 'bill-1' });
      }),
    },
    billItem: {
      createMany: jest.fn((args: { data: Args[] }) => {
        for (const row of args.data) billItemRows.push(row);
        return Promise.resolve({ count: args.data.length });
      }),
    },
    externalPaymentRecord: {
      create: jest.fn((args: { data: Args }) => {
        paymentCreates.push(args);
        return Promise.resolve({ id: 'payment-1' });
      }),
    },
  };
  return { tx, billCreates, billItemRows, paymentCreates };
}

const SCOPE = { tenantId: 'tenant-1', branchId: 'branch-1' };

describe('openChannelBillWithin', () => {
  const plan = planChannelBill({
    items: [ITEM],
    deliveryFeeCents: 900,
    orderTotalCents: 3_900,
  });

  it('pedido A RECEBER nasce PAYMENT_REQUESTED, com escopo de tenant em tudo', async () => {
    const h = billTx();

    const billId = await openChannelBillWithin(h.tx as never, SCOPE, {
      orderId: 'order-1',
      channel: OrderChannel.DELIVERY,
      prepaid: false,
      plan,
    });

    expect(billId).toBe('bill-1');
    expect(h.billCreates[0].data).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
      tableSessionId: null,
      status: BillStatus.PAYMENT_REQUESTED,
      serviceFeeCents: 0,
      totalCents: 3_900,
    });
    expect(h.billItemRows).toHaveLength(2);
    expect(h.billItemRows.every((row) => row.tenantId === 'tenant-1')).toBe(
      true,
    );
  });

  /*
   * H-1 (16/11/2026): `Bill_origin_check` aceita conta DINE_IN SO com mesa e
   * sem pedido. A conta do pedido de canal nunca tem mesa, entao — para TODO
   * canal de pedido — ela precisa nascer do lado "com pedido, sem mesa" da
   * CHECK. O pedido de salao do iFood violava isso e derrubava a sincronizacao
   * da loja inteira.
   */
  it.each(Object.values(OrderChannel))(
    'conta do pedido %s respeita Bill_origin_check: com pedido, sem mesa, nunca DINE_IN',
    async (channel) => {
      const h = billTx();

      await openChannelBillWithin(h.tx as never, SCOPE, {
        orderId: 'order-1',
        channel,
        prepaid: true,
        plan,
      });

      const conta = h.billCreates[0].data;
      expect(conta.orderId).toBe('order-1');
      expect(conta.tableSessionId).toBeNull();
      expect(conta.channel).not.toBe(OrderChannel.DINE_IN);
    },
  );

  it('salao de marketplace grava a conta como BALCAO; os outros canais ficam como estao', async () => {
    const canais: Array<[OrderChannel, OrderChannel]> = [
      [OrderChannel.DINE_IN, OrderChannel.COUNTER],
      [OrderChannel.COUNTER, OrderChannel.COUNTER],
      [OrderChannel.TAKEAWAY, OrderChannel.TAKEAWAY],
      [OrderChannel.DELIVERY, OrderChannel.DELIVERY],
    ];
    for (const [doPedido, daConta] of canais) {
      const h = billTx();
      await openChannelBillWithin(h.tx as never, SCOPE, {
        orderId: 'order-1',
        channel: doPedido,
        prepaid: false,
        plan,
      });
      expect([doPedido, h.billCreates[0].data.channel]).toEqual([
        doPedido,
        daConta,
      ]);
    }
  });

  it('pagamento NAO informado pelo parceiro nao abre conta nenhuma', async () => {
    // As duas escolhas erram caro sem a informacao: dar por quitada uma conta a
    // receber perde o dinheiro, e abrir a receber uma ja paga cobra de novo na
    // porta. Nao decidir e o unico lado seguro.
    const h = billTx();

    const billId = await openChannelBillWithin(h.tx as never, SCOPE, {
      orderId: 'order-1',
      channel: OrderChannel.DELIVERY,
      prepaid: null,
      plan,
    });

    expect(billId).toBeNull();
    expect(h.billCreates).toHaveLength(0);
    expect(h.billItemRows).toHaveLength(0);
    expect(h.paymentCreates).toHaveLength(0);
  });

  it('PRE-PAGO nasce PAID e com a linha CHANNEL_PREPAID de valor cheio', async () => {
    const h = billTx();

    const billId = await openChannelBillWithin(h.tx as never, SCOPE, {
      orderId: 'order-1',
      channel: OrderChannel.DELIVERY,
      prepaid: true,
      plan,
    });

    expect(billId).toBe('bill-1');
    expect(h.billCreates[0].data).toMatchObject({
      status: BillStatus.PAID,
      totalCents: 3_900,
      // O saldo nasce ZERO. E o numero que `completeDelivery` le para decidir
      // se pede dinheiro na porta (delivery.service.ts:1937-1939); qualquer
      // outro valor faz o entregador cobrar de novo o que o aplicativo cobrou.
      paidCents: 3_900,
    });

    // EXATAMENTE UMA linha, de valor cheio, com escopo de tenant.
    expect(h.paymentCreates).toHaveLength(1);
    expect(h.paymentCreates[0].data).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      billId: 'bill-1',
      method: PaymentMethod.CHANNEL_PREPAID,
      amountCents: 3_900,
      changeCents: 0,
      cashRegisterId: null,
    });
  });

  it('a linha pre-paga NASCE COM DESTINO: nao entra em "dinheiro sem caixa"', async () => {
    /*
     * O CONTRAPESO desta suite. `PAYMENT_WITHOUT_DESTINATION`
     * (cash-registers/payment-destination.ts:37-42) define pendencia como as
     * QUATRO colunas de destino nulas, e quatro superficies leem esse filtro. Um
     * pre-pago sem destino acenderia nas quatro uma pendencia que nenhum humano
     * consegue apagar — o dinheiro esta com o marketplace, nao ha gaveta para
     * vincular nem carteira para guardar.
     *
     * Este teste falha no dia em que alguem tirar o carimbo, e falha DIZENDO o
     * que quebrou: nao e uma copia da linha do codigo, e a leitura do filtro que
     * o resto do sistema faz sobre ela.
     */
    const h = billTx();

    await openChannelBillWithin(h.tx as never, SCOPE, {
      orderId: 'order-1',
      channel: OrderChannel.DELIVERY,
      prepaid: true,
      plan,
    });

    const row = h.paymentCreates[0].data;
    const semDestino =
      row.cashRegisterId == null &&
      row.reviewedOutsideCashAt == null &&
      row.ignoredAt == null;
    expect(semDestino).toBe(false);
    expect(row.reviewedOutsideCashBy).toEqual(expect.any(String));
  });

  it('A RECEBER continua sem linha de pagamento nenhuma', async () => {
    // O contrapeso do lado oposto: o pre-pago nao pode ter contaminado o
    // caminho que precisa MESMO cobrar na porta.
    const h = billTx();

    await openChannelBillWithin(h.tx as never, SCOPE, {
      orderId: 'order-1',
      channel: OrderChannel.DELIVERY,
      prepaid: false,
      plan,
    });

    expect(h.paymentCreates).toHaveLength(0);
    expect(h.billCreates[0].data).toMatchObject({
      status: BillStatus.PAYMENT_REQUESTED,
      paidCents: 0,
    });
  });

  it('conta de valor ZERO nao nasce: nao ha o que receber nem o que fechar', async () => {
    const h = billTx();

    const billId = await openChannelBillWithin(h.tx as never, SCOPE, {
      orderId: 'order-1',
      channel: OrderChannel.DELIVERY,
      prepaid: false,
      plan: planChannelBill({
        items: [],
        deliveryFeeCents: null,
        orderTotalCents: 0,
      }),
    });

    expect(billId).toBeNull();
    expect(h.billCreates).toHaveLength(0);
  });

  const zeroConsumerOrder = () => {
    const raw = ifoodOrderFixture();
    raw.total.benefits = 30;
    raw.total.orderAmount = 0;
    raw.payments.prepaid = 0;
    raw.payments.methods = [];
    raw.benefits = [
      {
        value: 25,
        target: 'CART',
        sponsorshipValues: [{ name: 'IFOOD', value: 25 }],
      },
      {
        value: 5,
        target: 'DELIVERY_FEE',
        sponsorshipValues: [{ name: 'IFOOD', value: 5 }],
      },
    ];
    const binding = { ...SCOPE, connectionId: 'connection-1' };
    return {
      plan: planChannelBill({
        items: [
          {
            orderItemId: 'item-1',
            nameSnapshot: 'Produto',
            quantity: 1,
            unitPriceCents: 2500,
          },
        ],
        deliveryFeeCents: 500,
        orderTotalCents: 0,
      }),
      source: {
        connectionId: binding.connectionId,
        externalId: raw.id,
        merchantRef: raw.merchant.id,
        snapshot: captureIfoodFiscalSnapshot(raw, binding),
      },
    };
  };

  it('creates a fully subsidized bill with zero consumer balance and no fabricated payment', async () => {
    const h = billTx();
    const value = zeroConsumerOrder();
    expectInvariants(value.plan);
    expect(
      await openChannelBillWithin(h.tx as never, SCOPE, {
        orderId: 'order-1',
        channel: OrderChannel.DELIVERY,
        prepaid: true,
        plan: value.plan,
        ifoodSource: value.source,
      }),
    ).toBe('bill-1');
    expect(h.billCreates[0].data).toMatchObject({
      status: BillStatus.PAID,
      subtotalCents: 2500,
      discountCents: 2500,
      serviceFeeCents: 0,
      totalCents: 0,
      paidCents: 0,
    });
    expect(h.billItemRows).toHaveLength(1);
    expect(h.paymentCreates).toHaveLength(0);
  });

  it('fails closed for old snapshots, other branches, malformed totals and merchant-only courtesy', async () => {
    const changes = [
      (source: ReturnType<typeof zeroConsumerOrder>['source']) => {
        source.snapshot.version = 0;
      },
      (source: ReturnType<typeof zeroConsumerOrder>['source']) => {
        source.snapshot.scope.branchId = 'other-branch';
      },
      (source: ReturnType<typeof zeroConsumerOrder>['source']) => {
        source.snapshot.total.orderAmount = 1;
      },
      (source: ReturnType<typeof zeroConsumerOrder>['source']) => {
        source.snapshot.payments.pending = 1;
      },
      (source: ReturnType<typeof zeroConsumerOrder>['source']) => {
        for (const benefit of source.snapshot.benefits!) {
          for (const sponsor of benefit.sponsorshipValues! as Array<
            Record<string, unknown>
          >)
            sponsor.name = 'MERCHANT';
        }
      },
    ];
    for (const change of changes) {
      const h = billTx();
      const value = zeroConsumerOrder();
      change(value.source);
      expect(
        await openChannelBillWithin(h.tx as never, SCOPE, {
          orderId: 'order-1',
          channel: OrderChannel.DELIVERY,
          prepaid: true,
          plan: value.plan,
          ifoodSource: value.source,
        }),
      ).toBeNull();
      expect(h.billCreates).toHaveLength(0);
      expect(h.paymentCreates).toHaveLength(0);
    }
  });

  it('uses the exact committed source checksum at later acceptance', async () => {
    const h = billTx();
    const value = zeroConsumerOrder();
    const sourceChecksum = 'a'.repeat(64);
    const tx = {
      ...h.tx,
      channelOrderLink: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ ...value.source, sourceChecksum }),
      },
      integrationExternalRecord: {
        findFirst: jest.fn().mockResolvedValue({
          payload: { fiscalContext: value.source.snapshot },
        }),
      },
    };
    expect(
      await openChannelBillWithin(tx as never, SCOPE, {
        orderId: 'order-1',
        channel: OrderChannel.DELIVERY,
        prepaid: true,
        plan: value.plan,
      }),
    ).toBe('bill-1');
    expect(tx.integrationExternalRecord.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ...SCOPE,
          connectionId: value.source.connectionId,
          externalId: value.source.externalId,
          checksum: sourceChecksum,
          entityType: 'ORDER',
          operation: 'UPSERT',
          committedAt: { not: null },
        },
      }),
    );
    expect(h.paymentCreates).toHaveLength(0);
  });
});
