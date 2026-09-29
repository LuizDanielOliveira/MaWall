import { HttpException } from '@nestjs/common';
import {
  assertDoorCommandWithin,
  declarationNotCorrectable,
  recordDoorDeclarationWithin,
  type LockedDoorContext,
} from './door-declaration-write';
import {
  doorMethodRefusal,
  doorPaymentPolicy,
  validateDoorPayment,
  type DoorPaymentAccepted,
  type DoorPaymentInput,
} from './door-payment';

/**
 * O ESCRITOR DA DECLARACAO E A CONFERENCIA DO COMANDO (Entregas V3 4.3), sem
 * banco: o que `recordDoorDeclarationWithin` escreve e em que ordem, e o que
 * `assertDoorCommandWithin` recusa ANTES de qualquer escrita. O banco de
 * verdade esta em `door-payment-commands.integration.spec.ts`.
 */

const PORTA = doorPaymentPolicy('PUBLIC_LINK', null, null);

function accepted(input: DoorPaymentInput, due = 7_000): DoorPaymentAccepted {
  const validation = validateDoorPayment(input, due, PORTA);
  if (!validation.ok) throw new Error(validation.refusal.code);
  return validation.payment;
}

type Write = { model: string; op: string; args: Record<string, unknown> };

function fakeTx(projected = 1) {
  const writes: Write[] = [];
  const tx = {
    deliveryDoorDeclaration: {
      create: jest.fn((args: Record<string, unknown>) => {
        writes.push({ model: 'declaration', op: 'create', args });
        return Promise.resolve({ id: 'decl-nova' });
      }),
    },
    deliveryOrder: {
      updateMany: jest.fn((args: Record<string, unknown>) => {
        writes.push({ model: 'delivery', op: 'updateMany', args });
        return Promise.resolve({ count: projected });
      }),
    },
  };
  return { tx, writes };
}

const STOP = {
  id: 'delivery-1',
  runId: 'run-1',
  attemptNo: 2,
  courierId: 'courier-1',
  courierDeclaredAt: null as Date | null,
};
const BASE = {
  dueCents: 7_000,
  state: 'DUE' as const,
  declarationRevision: null,
};
const AGORA = new Date('2026-09-28T20:00:00.000Z');

function record(
  tx: ReturnType<typeof fakeTx>['tx'],
  overrides: Partial<Parameters<typeof recordDoorDeclarationWithin>[1]> = {},
) {
  return recordDoorDeclarationWithin(tx as never, {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    stop: STOP,
    actor: 'courier:courier-1',
    intentId: 'intencao-0001',
    accepted: accepted({
      outcome: 'RECEIVED',
      parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
    }),
    basis: BASE,
    dueAtAcceptCents: 7_000,
    previous: null,
    now: AGORA,
    ...overrides,
  });
}

describe('recordDoorDeclarationWithin — o unico escritor', () => {
  it('insere a revisao 1 com a tentativa, a base e os centavos, e so depois reescreve a projecao da entrega (escopo literal)', async () => {
    const { tx, writes } = fakeTx();
    await expect(record(tx)).resolves.toEqual({
      id: 'decl-nova',
      revision: 1,
      at: AGORA,
    });
    expect(writes.map((write) => `${write.model}.${write.op}`)).toEqual([
      'declaration.create',
      'delivery.updateMany',
    ]);
    expect(writes[0].args).toEqual({
      data: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        deliveryId: 'delivery-1',
        runId: 'run-1',
        attemptNo: 2,
        courierId: 'courier-1',
        revision: 1,
        supersedesId: null,
        source: 'COURIER',
        actor: 'courier:courier-1',
        intentId: 'intencao-0001',
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
        receivedCents: 7_000,
        cashAmountCents: 7_000,
        cashTenderedCents: 10_000,
        changeCents: 3_000,
        basisDueCents: 7_000,
        basisState: 'DUE',
        basisRevision: null,
        dueAtAcceptCents: 7_000,
        // Sem ocorrencia: so o conflito de pagamento (4.4) e o "nao recebi" e
        // o "parcial" (4.5) gravam o id dela aqui.
        incidentId: null,
        createdAt: AGORA,
      },
      select: { id: true },
    });
    expect(writes[1].args).toEqual({
      where: { id: 'delivery-1', tenantId: 'tenant-1', branchId: 'branch-1' },
      data: {
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
        courierDeclaredAt: AGORA,
      },
    });
  });

  it('courierDeclaredAt SO CRESCE: relogio parado ou atrasado vira um milissegundo depois da anterior (a revisao do portal sobe sempre)', async () => {
    for (const previousAt of [AGORA, new Date(AGORA.getTime() + 5_000)]) {
      const { tx, writes } = fakeTx();
      const written = await record(tx, {
        stop: { ...STOP, courierDeclaredAt: previousAt },
        previous: { id: 'decl-1', revision: 1 },
      });
      const expected = new Date(previousAt.getTime() + 1);
      expect(written).toEqual({ id: 'decl-nova', revision: 2, at: expected });
      expect(writes[0].args.data).toMatchObject({
        revision: 2,
        supersedesId: 'decl-1',
        createdAt: expected,
      });
      expect(
        (writes[1].args.data as { courierDeclaredAt: Date }).courierDeclaredAt,
      ).toEqual(expected);
    }
  });

  it('a projecao so diz uma forma quando a declaracao cabe nela: split, parte e nao recebido deixam as colunas NULAS — tambem na correcao', async () => {
    const cases: DoorPaymentInput[] = [
      {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
          { method: 'DEBIT_MACHINE', amountCents: 4_000 },
        ],
      },
      {
        outcome: 'PARTIAL',
        parts: [{ method: 'PIX_EXTERNAL', amountCents: 3_000 }],
        reasonCode: 'PAY_LATER',
      },
      { outcome: 'NOT_RECEIVED', reasonCode: 'CUSTOMER_REFUSED' },
      { outcome: 'METHOD_UNKNOWN' },
    ];
    for (const input of cases) {
      const { tx, writes } = fakeTx();
      await record(tx, { accepted: accepted(input) });
      expect(writes[1].args.data).toEqual({
        courierDeclaredPaymentMethod: null,
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: AGORA,
      });
    }
    // A correcao para uma forma so (revisao 2) projeta a forma nova: as
    // colunas antigas nunca dizem o que a revisao de agora desmentiu.
    const { tx, writes } = fakeTx();
    await record(tx, {
      accepted: accepted({
        outcome: 'RECEIVED',
        parts: [{ method: 'DEBIT_MACHINE', amountCents: 7_000 }],
      }),
      previous: { id: 'decl-1', revision: 1 },
    });
    expect(writes[1].args.data).toMatchObject({
      courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
      courierDeclaredTenderedCents: null,
    });
  });

  it('a entrega travada que nao recebe a projecao e defeito: lanca (a transacao inteira volta)', async () => {
    const { tx } = fakeTx(0);
    await expect(record(tx)).rejects.toThrow();
  });
});

function context(
  overrides: Partial<LockedDoorContext['view']> = {},
): LockedDoorContext {
  return {
    view: {
      method: 'CASH_ON_DELIVERY',
      changeForCents: null,
      totalCents: 7_000,
      declared: null,
      needsDeclaration: false,
      state: 'DUE',
      dueCents: 7_000,
      expected: 'CASH_ON_DELIVERY',
      allowedMethods: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE'],
      basis: BASE,
      declaration: null,
      proven: { paidCents: 0, online: 'NONE' },
      ...overrides,
    },
    policy: doorPaymentPolicy(
      'PUBLIC_LINK',
      { publicOrderAcceptsPixOnDelivery: false },
      null,
    ),
    latest: null,
    runCollectedAt: null,
    // So a vista PAGA tem saldo de conflito (4.4); a DUE deste apoio nao.
    paidConflictDueCents: null,
  };
}

function refusal(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpException)
      return { status: error.getStatus(), body: error.getResponse() };
    throw error;
  }
  throw new Error('deveria recusar');
}

describe('assertDoorCommandWithin — a base e o pagamento, antes de qualquer escrita', () => {
  it('base velha e 409 com a base e a porta ATUAIS; a correcao compara tambem a revisao', () => {
    expect(
      refusal(() =>
        assertDoorCommandWithin(context(), {
          intentId: 'intencao-0001',
          basis: { ...BASE, dueCents: 10_000 },
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method: 'CASH', amountCents: 10_000 }],
          },
        }),
      ),
    ).toEqual({
      status: 409,
      body: expect.objectContaining({
        code: 'COURIER_PAYMENT_BASIS_CHANGED',
        current: BASE,
        payment: expect.objectContaining({ state: 'DUE' }) as unknown,
      }) as unknown,
    });
    const revisada = context({ basis: { ...BASE, declarationRevision: 2 } });
    const pedido = {
      intentId: 'intencao-0002',
      basis: { ...BASE, declarationRevision: 1 },
      payment: {
        outcome: 'RECEIVED',
        parts: [{ method: 'DEBIT_MACHINE', amountCents: 7_000 }],
      },
    };
    // Sem CAS de revisao (o Concluir), a mesma base passa...
    expect(assertDoorCommandWithin(revisada, pedido)).toMatchObject({
      outcome: 'RECEIVED',
    });
    // ...e na correcao a revisao velha e 409.
    expect(
      refusal(() =>
        assertDoorCommandWithin(revisada, pedido, { requireRevision: true }),
      ),
    ).toMatchObject({
      status: 409,
      body: { current: { declarationRevision: 2 } },
    });
  });

  it('a politica e o saldo recusam com 400; sem pagamento numa porta com a base certa, nada a declarar', () => {
    expect(
      refusal(() =>
        assertDoorCommandWithin(context(), {
          intentId: 'intencao-0003',
          basis: BASE,
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method: 'PIX_EXTERNAL', amountCents: 7_000 }],
          },
        }),
      ),
    ).toEqual({
      status: 400,
      body: {
        code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
        method: 'PIX_EXTERNAL',
        allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE'],
        message: 'Esta loja não recebe Pix na entrega.',
      },
    });
    expect(
      assertDoorCommandWithin(context(), {
        intentId: 'intencao-0004',
        basis: BASE,
        payment: null,
      }),
    ).toBeNull();
  });
});

describe('doorMethodRefusal — o corpo legado passa pela mesma politica (PAY09)', () => {
  it('forma aceita passa; forma desligada e parceiro sao recusados com o mesmo codigo do v2', () => {
    const semPix = doorPaymentPolicy(
      'PUBLIC_LINK',
      { publicOrderAcceptsPixOnDelivery: false },
      null,
    );
    expect(doorMethodRefusal('CASH', semPix)).toBeNull();
    expect(doorMethodRefusal('PIX_EXTERNAL', semPix)).toEqual({
      status: 400,
      code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
      method: 'PIX_EXTERNAL',
      allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE'],
      message: 'Esta loja não recebe Pix na entrega.',
    });
    const parceiro = doorPaymentPolicy('IFOOD', null, {
      hasLocalBill: true,
      prepaid: true,
    });
    expect(doorMethodRefusal('CASH', parceiro)).toMatchObject({
      status: 400,
      code: 'COURIER_PAYMENT_PARTNER_AUTHORITY',
    });
    // Balcao/telefone (D1): as cinco.
    const balcao = doorPaymentPolicy('INTERNAL', null, null);
    for (const method of [
      'CASH',
      'CREDIT_MACHINE',
      'DEBIT_MACHINE',
      'PIX_EXTERNAL',
      'VOUCHER',
    ] as const)
      expect(doorMethodRefusal(method, balcao)).toBeNull();
  });

  it('a correcao que ja nao cabe diz por que, em pt-BR', () => {
    for (const [reason, text] of [
      ['NOT_DELIVERED', /ainda não foi concluída/],
      ['REVISION_LIMIT', /máximo de vezes/],
      ['SETTLED', /A loja já acertou/],
      ['COLLECTED', /A loja já acertou/],
    ] as const) {
      const error = declarationNotCorrectable(reason);
      expect(error.getStatus()).toBe(409);
      expect(error.getResponse()).toMatchObject({
        code: 'COURIER_DECLARATION_NOT_CORRECTABLE',
        reason,
        message: expect.stringMatching(text) as unknown,
      });
    }
  });
});
