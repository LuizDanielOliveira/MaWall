import { RefundIntentService } from './refund-intent.service';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';

/**
 * O DINHEIRO TEM DE TER CAMINHO DE VOLTA.
 *
 * Com o Pix do Mercado Pago ligado, uma cobranca paga de cliente nao tinha
 * estorno por superficie nenhuma. Eram QUATRO literais cravados em dois
 * arquivos, e cada um sozinho ja bastava:
 *
 *   payment-charges.service.ts  — a rota autenticada recusava antes do journal
 *   refund-intent.service.ts:126 — o preflight do intent recusava de novo
 *   refund-intent.service.ts:289 — o SQL travado nao encontrava a cobranca
 *   refund-intent.service.ts:464 — o worker recusava REFUND_PROVIDER_UNSUPPORTED
 *
 * E havia um quinto, pior que os quatro porque nao dizia nada: o worker inteiro
 * ficava morto EM SILENCIO sem token do PagBank. `providerEnabled` perguntava so
 * a ele, `processDue` devolvia zero sem lancar, e o monitor so registra quando
 * claimou algo. Fila de estorno parada, nada vermelho, o operador sem saber.
 *
 * O cenario real que isso produzia: o cliente paga, pede o dinheiro de volta, o
 * operador clica em estornar e o sistema responde "Provedor sem estorno
 * integrado" — com o dinheiro existindo, na conta do restaurante, e ninguem
 * sabendo o que fazer.
 */

function servico(opcoes: { pagbankLigado: boolean; comRegistry: boolean }) {
  const pagseguro = {
    enabled: () => opcoes.pagbankLigado,
    environment: () => 'production' as const,
    consultCharge: jest.fn(),
    refundPixCharge: jest.fn(),
  };
  const registry = opcoes.comRegistry
    ? { for: jest.fn(), availableFor: jest.fn(async () => true) }
    : undefined;

  return new RefundIntentService(
    { paymentCharge: { findFirst: jest.fn(async () => null) } } as never,
    pagseguro as never,
    {} as never,
    undefined,
    registry,
  );
}

describe('o worker de estorno esta vivo?', () => {
  /*
   * O DEFEITO, escrito como teste. Sem token do PagBank — que e exatamente o
   * destino, com o Mercado Pago assumindo o Pix — o worker precisa continuar
   * processando a fila. Antes, ele morria calado.
   */
  it('continua vivo sem token do PagBank quando ha trilho por filial', () => {
    expect(
      servico({ pagbankLigado: false, comRegistry: true }).providerEnabled(),
    ).toBe(true);
  });

  it('continua vivo com o PagBank e sem o trilho novo', () => {
    expect(
      servico({ pagbankLigado: true, comRegistry: false }).providerEnabled(),
    ).toBe(true);
  });

  /*
   * O silencio so e honesto quando NAO ha nenhum caminho de volta. Ai a fila
   * parada e a verdade, e nao um defeito escondido.
   */
  it('so fica desligado quando nao ha nenhum trilho', () => {
    expect(
      servico({ pagbankLigado: false, comRegistry: false }).providerEnabled(),
    ).toBe(false);
  });
});

describe('o desfecho do estorno no Mercado Pago', () => {
  type Consulta = {
    providerChargeId: string;
    paid: boolean;
    providerStatus: string;
    refundableChargeId: string | null;
    refundedChargeId: string | null;
    refundedCents: number | null;
    authorizedChargeId: null;
    paidCents: number | null;
    feeCents: number | null;
    settlementDateIso: string | null;
  };

  function resolver(
    consulta: Partial<Consulta>,
    refund?: unknown,
    snapshot: Record<string, unknown> = {},
  ) {
    const provedor = {
      provider: MERCADOPAGO_PROVIDER,
      environment: 'production' as const,
      accountRef: '516844801',
      createPixCharge: jest.fn(),
      consultCharge: jest.fn(async (): Promise<Consulta> => ({
        providerChargeId: 'MP-1',
        paid: false,
        providerStatus: 'pending',
        refundableChargeId: null,
        refundedChargeId: null,
        refundedCents: null,
        authorizedChargeId: null,
        paidCents: 5000,
        feeCents: null,
        settlementDateIso: null,
        ...consulta,
      })),
      refundPixCharge: jest.fn(async () => refund),
    };
    const service = new RefundIntentService(
      {} as never,
      { enabled: () => false } as never,
      {} as never,
      undefined,
      { for: async () => provedor, availableFor: async () => true } as never,
    );
    const chamar = (intent: { id: string; amountCents: number }) =>
      (
        service as unknown as {
          resolveMercadoPagoRefund: (
            i: unknown,
            c: unknown,
            id: string,
          ) => Promise<unknown>;
        }
      ).resolveMercadoPagoRefund(
        { ...intent, provider: MERCADOPAGO_PROVIDER },
        {
          id: 'charge-1',
          tenantId: 't1',
          branchId: 'b1',
          accountRef: '516844801',
          environment: 'production',
          amountCents: 5000,
          providerChargeId: 'MP-1',
          paidAt: null,
          status: 'PAID',
          ...snapshot,
        },
        'MP-1',
      );
    return { chamar, provedor };
  }

  it('estorna uma cobranca paga e devolve o comprovante do provedor', async () => {
    const { chamar, provedor } = resolver(
      {
        paid: true,
        refundableChargeId: 'MP-1',
        providerStatus: 'approved/accredited',
      },
      { providerRefundId: 'REF-9', status: 'approved', refundedCents: 5000 },
    );

    await expect(
      chamar({ id: 'i1', amountCents: 5000 }),
    ).resolves.toMatchObject({
      outcome: 'REFUNDED',
      providerRefundId: 'REF-9',
      refundedCents: 5000,
    });
    // A chave do estorno e a do INTENT, e nao muda por causa do provedor.
    expect(provedor.refundPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'refund-intent:i1' }),
    );
    expect(provedor.consultCharge).toHaveBeenCalledWith('MP-1', {
      referenceId: 'charge-1',
      amountCents: 5000,
    });
  });

  it.each([
    { accountRef: 'outra-conta' },
    { accountRef: null },
    { environment: 'sandbox' },
  ])(
    'nao consulta nem estorna usando um vinculo diferente: %j',
    async (snapshot) => {
      const { chamar, provedor } = resolver({}, undefined, snapshot);
      await expect(
        chamar({ id: 'i1', amountCents: 5000 }),
      ).rejects.toMatchObject({
        code: 'REFUND_PROVIDER_ACCOUNT_CHANGED',
      });
      expect(provedor.consultCharge).not.toHaveBeenCalled();
      expect(provedor.refundPixCharge).not.toHaveBeenCalled();
    },
  );

  it.each([{ amountCents: 4999 }, { providerChargeId: 'MP-OUTRO' }])(
    'nao usa intent que contradiz a cobranca: %j',
    async (snapshot) => {
      const { chamar, provedor } = resolver({}, undefined, snapshot);
      await expect(
        chamar({ id: 'i1', amountCents: 5000 }),
      ).rejects.toMatchObject({
        code: 'REFUND_PROVIDER_RECEIPT_MISMATCH',
      });
      expect(provedor.consultCharge).not.toHaveBeenCalled();
      expect(provedor.refundPixCharge).not.toHaveBeenCalled();
    },
  );

  it.each([
    { providerChargeId: 'MP-OUTRO' },
    { paid: true, refundableChargeId: 'MP-OUTRO' },
    { paid: true, refundableChargeId: 'MP-1', paidCents: 4999 },
    { refundedChargeId: 'MP-OUTRO', refundedCents: 5000 },
  ])(
    'recusa identidade/valor divergente antes do POST: %j',
    async (consulta) => {
      const { chamar, provedor } = resolver(consulta);
      await expect(
        chamar({ id: 'i1', amountCents: 5000 }),
      ).rejects.toMatchObject({
        code: 'REFUND_PROVIDER_RECEIPT_MISMATCH',
      });
      expect(provedor.refundPixCharge).not.toHaveBeenCalled();
    },
  );

  it.each(['pending', 'unknown', 'rejected', undefined])(
    'nao conclui a devolucao com status %s',
    async (status) => {
      const { chamar } = resolver(
        { paid: true, refundableChargeId: 'MP-1' },
        { providerRefundId: 'REF-9', status, refundedCents: 5000 },
      );
      await expect(
        chamar({ id: 'i1', amountCents: 5000 }),
      ).rejects.toMatchObject({
        code: 'REFUND_PROVIDER_NOT_TERMINAL',
      });
    },
  );

  it.each([
    { providerRefundId: '', refundedCents: 5000 },
    { providerRefundId: 'REF-9', refundedCents: 4999 },
  ])('recusa comprovante incompleto ou divergente: %j', async (refund) => {
    const { chamar } = resolver(
      { paid: true, refundableChargeId: 'MP-1' },
      { ...refund, status: 'approved' },
    );
    await expect(chamar({ id: 'i1', amountCents: 5000 })).rejects.toMatchObject(
      {
        code: 'REFUND_PROVIDER_RECEIPT_MISMATCH',
      },
    );
  });

  /*
   * A RETENTATIVA DE UMA RESPOSTA PERDIDA nao pode devolver duas vezes. Quando
   * o provedor ja registrou o estorno, o worker aceita o que ESTA la em vez de
   * mandar outro.
   */
  it('aceita o estorno que ja existe sem mandar outro', async () => {
    const { chamar, provedor } = resolver({
      refundedChargeId: 'MP-1',
      refundedCents: 5000,
      providerStatus: 'refunded',
    });

    await expect(
      chamar({ id: 'i1', amountCents: 5000 }),
    ).resolves.toMatchObject({
      outcome: 'REFUNDED',
      refundedCents: 5000,
    });
    expect(provedor.refundPixCharge).not.toHaveBeenCalled();
  });

  /*
   * E A CONFERENCIA POR CENTAVO. Sem ela, um estorno de OUTRO valor ja
   * registrado no provedor viraria comprovante deste — e a divergencia so
   * apareceria no fechamento do mes.
   */
  it('recusa comprovante cujo valor nao e o pedido', async () => {
    const { chamar } = resolver({
      refundedChargeId: 'MP-1',
      refundedCents: 100,
      providerStatus: 'refunded',
    });

    await expect(chamar({ id: 'i1', amountCents: 5000 })).rejects.toMatchObject(
      {
        code: 'REFUND_PROVIDER_RECEIPT_MISMATCH',
      },
    );
  });

  /*
   * NEM ESTORNADO, NEM PAGO, NEM TERMINALMENTE MORTO: o provedor ainda nao
   * decidiu. Erro retentavel, nunca um desfecho inventado — a unica coisa pior
   * que demorar para estornar e registrar um estorno que nao aconteceu.
   */
  it('recusa concluir enquanto o provedor nao decidiu', async () => {
    const { chamar } = resolver({ paid: false, providerStatus: 'pending' });

    await expect(chamar({ id: 'i1', amountCents: 5000 })).rejects.toMatchObject(
      {
        code: 'REFUND_PROVIDER_NOT_TERMINAL',
      },
    );
  });
});
