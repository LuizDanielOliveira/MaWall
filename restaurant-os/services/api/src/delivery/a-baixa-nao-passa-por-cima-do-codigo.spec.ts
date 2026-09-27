import { ConflictException } from '@nestjs/common';
import { DeliveryService } from './delivery.service';

/**
 * A BAIXA NO BALCAO NAO PASSA POR CIMA DA PROVA DA PORTA (19/09/2026).
 *
 * O DEFEITO QUE ESTE SPEC REPROVA: havia DUAS portas para terminar a mesma
 * entrega, com atrito diferente.
 *
 *   - O "Entreguei" do motoboy (`CourierLinkService.reportDelivered`) le as
 *     colunas do codigo e recusa com `DELIVERY_CODE_REQUIRED`.
 *   - `settleDelivery` — o botao "Baixar" da Central de Rotas, `POST
 *     /delivery/:id/deliver`, permissao `delivery.deliver` — nao olhava
 *     NENHUMA delas: fechava com `DELIVERED` + `settledAt` com o codigo
 *     pendente, sem motivo escrito e sem autor.
 *
 * Entre duas portas, a operacao escolhe sempre a mais facil. O operador clica
 * "Baixar" cinquenta vezes por noite; se a mais facil e a que nao deixa
 * rastro, a prova morre sozinha, sem ninguem decidir mata-la — e em dezembro
 * nao ha uma linha dizendo por que aquela entrega passou sem ela.
 *
 * ENTAO A PORTA E UMA SO, E ELA DEIXA RASTRO. A recusa NOMEIA a saida: quem
 * precisa mesmo terminar (cliente sem bateria, cinco tentativas estouradas)
 * usa "Liberar sem o código", que grava autor, hora e motivo. Os tres casos
 * abaixo sao os dois lados disso: recusa com pendente, passa depois de
 * conferido, passa depois de liberado.
 */
const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const ACTOR = {
  sub: 'operador-1',
  tenantId: TENANT,
  branchId: BRANCH,
  email: 'operador@mawall.invalid',
  authVersion: 1,
};

/** O estado do codigo daquela entrega, como as colunas o guardam. */
type EstadoDoCodigo = {
  deliveryCode: string | null;
  deliveryCodeVerifiedAt: Date | null;
  deliveryCodeWaivedAt: Date | null;
};

const PENDENTE: EstadoDoCodigo = {
  deliveryCode: '482915',
  deliveryCodeVerifiedAt: null,
  deliveryCodeWaivedAt: null,
};

/**
 * Conta JA PAGA de proposito: o caminho pre-pago nao abre caixa nem grava
 * recebimento, entao o spec mede so a guarda do codigo — e nao o dinheiro,
 * que tem specs proprios.
 */
function cenario(codigo: EstadoDoCodigo) {
  const escritasDaEntrega: Array<{
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }> = [];
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
    deliveryOrder: {
      findFirstOrThrow: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        code: 'ENT-1',
        orderId: 'order-1',
        courierId: 'courier-1',
        arrivedAt: null,
        deliveredAt: null,
        settledAt: null,
        ...codigo,
        order: { bill: { id: 'bill-1' } },
      }),
      // V3: a leitura do nucleo da conclusao fisica, sob a trava, DEPOIS do
      // claim. Pedido INTERNAL: o nucleo so registra o fato (quem conclui e o
      // passe), entao este spec continua medindo so a guarda do codigo.
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        code: 'ENT-1',
        status: 'DELIVERED',
        deliveredAt: new Date('2026-09-19T20:00:00.000Z'),
        runId: null,
        orderId: 'order-1',
        order: {
          id: 'order-1',
          origin: 'INTERNAL',
          channel: 'DELIVERY',
          status: 'READY',
        },
      }),
      updateMany: jest.fn(
        (args: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          escritasDaEntrega.push(args);
          return Promise.resolve({ count: 1 });
        },
      ),
      update: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        paymentStatus: 'PREPAID',
        amountReceivedCents: 0,
        changeCents: 0,
        courierId: 'courier-1',
        returnedAt: null,
      }),
    },
    bill: {
      findFirstOrThrow: jest.fn().mockResolvedValue({
        id: 'bill-1',
        status: 'OPEN',
        totalCents: 15_000,
        paidCents: 15_000,
      }),
    },
  };
  const prisma = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        // INTERNAL: sem estoque nem conclusao de passe no caminho, que sao de
        // outro spec. A guarda do codigo nao depende da origem do pedido.
        order: {
          origin: 'INTERNAL',
          bill: { id: 'bill-1' },
          channelLink: null,
        },
      }),
    },
    $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const bills = { closeBillWithin: jest.fn().mockResolvedValue(undefined) };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch: jest.fn(), emitToPermission: jest.fn() } as never,
    bills as never,
  );
  return { service, tx, audit, escritasDaEntrega };
}

/** O corpo de uma recusa, sem `any` e sem confiar no formato. */
function corpoDe(erro: unknown): Record<string, unknown> {
  if (!(erro instanceof ConflictException)) {
    throw new TypeError('Esperava uma recusa 409.');
  }
  const body: string | object = erro.getResponse();
  if (typeof body !== 'object') {
    throw new TypeError('Esperava um corpo estruturado na recusa.');
  }
  return body as Record<string, unknown>;
}

describe('a baixa com codigo pendente', () => {
  it('recusa com 409 DELIVERY_CODE_REQUIRED e nao escreve nada', async () => {
    const h = cenario(PENDENTE);

    const erro = await h.service
      .completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, ACTOR)
      .then(
        () => {
          throw new TypeError('A baixa passou por cima do codigo pendente.');
        },
        (e: unknown) => e,
      );

    expect(corpoDe(erro).code).toBe('DELIVERY_CODE_REQUIRED');
    // A RECUSA VEM ANTES DO CLAIM: nem status, nem `settledAt`, nem conta
    // fechada. Uma entrega recusada aqui continua exatamente onde estava.
    expect(h.escritasDaEntrega).toHaveLength(0);
    expect(h.tx.deliveryOrder.update).not.toHaveBeenCalled();
    expect(h.audit.create).not.toHaveBeenCalled();
  });

  it('a mensagem NOMEIA a saida, e nao vaza o numero do codigo', async () => {
    const h = cenario(PENDENTE);

    const erro = await h.service
      .completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, ACTOR)
      .then(
        () => {
          throw new TypeError('A baixa passou por cima do codigo pendente.');
        },
        (e: unknown) => e,
      );

    const corpo = corpoDe(erro);
    const mensagem = String(corpo.message);
    /*
     * "Recusado" sem saida e uma entrega presa na rua com a comida na garupa.
     * Quem le esta mensagem tem de saber, na mesma linha, qual e o botao —
     * senao o proximo passo vira cancelar a venda ou ligar para o suporte.
     */
    expect(mensagem).toContain('Liberar sem o código');
    expect(mensagem).toContain('motivo');
    // O SEGREDO DA PORTA NAO SAI NA RECUSA. Quem baixa no balcao nao precisa
    // saber o numero para decidir — precisa saber que ele nao foi conferido.
    expect(mensagem).not.toContain('482915');
    expect(JSON.stringify(corpo)).not.toContain('482915');
  });
});

describe('a baixa depois que a prova existe', () => {
  it('passa quando o motoboy conferiu o codigo na porta', async () => {
    const h = cenario({
      ...PENDENTE,
      deliveryCodeVerifiedAt: new Date('2026-09-19T20:10:00.000Z'),
    });

    await expect(
      h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, ACTOR),
    ).resolves.toMatchObject({ ok: true, paymentStatus: 'PREPAID' });

    expect(h.escritasDaEntrega).toHaveLength(1);
    expect(h.escritasDaEntrega[0].data).toMatchObject({ status: 'DELIVERED' });
  });

  it('passa quando a loja liberou, com autor, hora e motivo ja gravados', async () => {
    const h = cenario({
      ...PENDENTE,
      deliveryCodeWaivedAt: new Date('2026-09-19T20:12:00.000Z'),
    });

    await expect(
      h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, ACTOR),
    ).resolves.toMatchObject({ ok: true, paymentStatus: 'PREPAID' });

    expect(h.escritasDaEntrega).toHaveLength(1);
  });

  it('passa quando a entrega nunca exigiu codigo — que e a esmagadora maioria', async () => {
    const h = cenario({
      deliveryCode: null,
      deliveryCodeVerifiedAt: null,
      deliveryCodeWaivedAt: null,
    });

    await expect(
      h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, ACTOR),
    ).resolves.toMatchObject({ ok: true, paymentStatus: 'PREPAID' });

    expect(h.escritasDaEntrega).toHaveLength(1);
  });
});
