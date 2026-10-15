import { ScriptedTransport } from '../../test/provider-harness';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import {
  CardMachineProviderUnavailableError,
  lerPagamentoDeMaquininha,
  MercadoPagoCardMachineClient,
} from './mercadopago-card-machine.client';
import {
  cardMachineRejection,
  paymentMethodForCard,
} from './card-machine-payments.service';

const ACCOUNT_REF = '1234567890';

function pagamento(overrides: Record<string, unknown> = {}) {
  return {
    id: 9876543210,
    status: 'approved',
    status_detail: 'accredited',
    collector_id: 1234567890,
    live_mode: true,
    currency_id: 'BRL',
    transaction_amount: 45,
    date_approved: '2026-10-15T14:00:00.000-03:00',
    payment_type_id: 'debit_card',
    payment_method_id: 'debelo',
    installments: 1,
    authorization_code: '123456',
    card: { last_four_digits: '1234', first_six_digits: '650487' },
    point_of_interaction: { type: 'POINT' },
    fee_details: [{ amount: 0.5 }, { amount: 0.25 }],
    transaction_details: { net_received_amount: 44.25 },
    money_release_date: '2026-10-16T00:00:00.000-03:00',
    ...overrides,
  };
}

function client(transport: ScriptedTransport) {
  return new MercadoPagoCardMachineClient(
    {
      accessToken: 'APP_USR-fake-nunca-rede',
      accountRef: ACCOUNT_REF,
      environment: 'production',
    },
    transport,
  );
}

describe('cartao da Point Mini lido do Mercado Pago', () => {
  it('le o pagamento de cartao com reais em centavos e taxa somada', () => {
    expect(lerPagamentoDeMaquininha(pagamento())).toEqual({
      providerPaymentId: '9876543210',
      accountRef: ACCOUNT_REF,
      liveMode: true,
      currency: 'BRL',
      status: 'approved',
      statusDetail: 'accredited',
      amountCents: 4_500,
      approvedAt: '2026-10-15T17:00:00.000Z',
      cardType: 'debit',
      cardBrand: 'debelo',
      cardLast4: '1234',
      installments: 1,
      authorizationCode: '123456',
      externalReference: null,
      pointOfInteractionType: 'POINT',
      feeCents: 75,
      netCents: 4_425,
      settlementDate: '2026-10-16T03:00:00.000Z',
    });
  });

  it('nunca guarda mais que quatro digitos nem inventa tipo de cartao', () => {
    const lido = lerPagamentoDeMaquininha(
      pagamento({
        card: { last_four_digits: '4111111111111111' },
        payment_type_id: 'account_money',
        installments: 0,
      }),
    );
    expect(lido?.cardLast4).toBeNull();
    expect(lido?.cardType).toBeNull();
    expect(lido?.installments).toBeNull();
  });

  it('taxa, liquido e liberacao so existem em dinheiro creditado', () => {
    const lido = lerPagamentoDeMaquininha(
      pagamento({ status: 'in_process', status_detail: 'pending' }),
    );
    expect(lido).toMatchObject({
      feeCents: null,
      netCents: null,
      settlementDate: null,
    });
  });

  it('item sem id legivel some da lista em vez de virar candidato', () => {
    expect(lerPagamentoDeMaquininha({ id: 'abc' })).toBeNull();
    expect(lerPagamentoDeMaquininha(null)).toBeNull();
  });

  it('busca aprovados na janela, sem chave de idempotencia', async () => {
    const transport = new ScriptedTransport({
      '/v1/payments/search': [
        { status: 200, body: { results: [pagamento(), { id: 'x' }] } },
      ],
    });
    const lidos = await client(transport).searchApproved({
      begin: new Date('2026-10-15T16:30:00Z'),
      end: new Date('2026-10-15T17:02:00Z'),
    });
    expect(lidos.map((item) => item.providerPaymentId)).toEqual(['9876543210']);
    const [call] = transport.calls;
    expect(call.method).toBe('GET');
    expect(call.url).toContain('status=approved');
    expect(call.url).toContain('begin_date=2026-10-15T16%3A30%3A00.000Z');
    expect(call.headers).not.toHaveProperty('X-Idempotency-Key');
  });

  it('lista ilegivel e erro retentavel, nunca "nenhum pagamento"', async () => {
    const transport = new ScriptedTransport({
      '/v1/payments/search': [{ status: 200, body: { results: 'nada' } }],
    });
    await expect(
      client(transport).searchApproved({ begin: new Date(), end: new Date() }),
    ).rejects.toMatchObject({
      code: 'MERCADOPAGO_CARD_MACHINE_SEARCH_MALFORMED',
      retryable: true,
    });
  });

  it('vinculo revogado no painel vira indisponivel, sem ecoar o corpo', async () => {
    const transport = new ScriptedTransport({
      '/v1/payments/': [
        { status: 401, body: { message: 'dado do pagador nunca sobe' } },
      ],
    });
    const erro = await client(transport)
      .consult('9876543210')
      .catch((error: unknown) => error);
    expect(erro).toBeInstanceOf(CardMachineProviderUnavailableError);
    expect(String((erro as Error).message)).not.toContain('pagador');
  });

  it('404 na consulta e "nao existe nesta conta"; 5xx e retentavel', async () => {
    const transport = new ScriptedTransport({
      '/v1/payments/': [{ status: 404 }, { status: 503 }],
    });
    const mp = client(transport);
    await expect(mp.consult('1')).resolves.toBeNull();
    const erro = await mp.consult('2').catch((error: unknown) => error);
    expect(erro).toBeInstanceOf(IntegrationAdapterError);
    expect((erro as IntegrationAdapterError).retryable).toBe(true);
  });
});

describe('o crivo do vinculo', () => {
  const now = new Date('2026-10-15T17:05:00Z');
  const expected = {
    accountRef: ACCOUNT_REF,
    liveMode: true,
    amountCents: 4_500,
    now,
    maxAgeMs: 30 * 60_000,
  };
  const lido = (overrides: Record<string, unknown> = {}) =>
    lerPagamentoDeMaquininha(pagamento(overrides))!;

  it('aceita o pagamento certo', () => {
    expect(cardMachineRejection(lido(), expected)).toBeNull();
  });

  it.each([
    [{ collector_id: 1 }, 'CARD_MACHINE_PAYMENT_OTHER_ACCOUNT'],
    [{ live_mode: false }, 'CARD_MACHINE_PAYMENT_OTHER_ACCOUNT'],
    [{ currency_id: 'USD' }, 'CARD_MACHINE_PAYMENT_OTHER_ACCOUNT'],
    [
      { status: 'approved', status_detail: 'pending_capture' },
      'CARD_MACHINE_PAYMENT_NOT_APPROVED',
    ],
    [{ status: 'refunded' }, 'CARD_MACHINE_PAYMENT_NOT_APPROVED'],
    [{ payment_type_id: 'bank_transfer' }, 'CARD_MACHINE_PAYMENT_NOT_CARD'],
    [{ transaction_amount: 45.01 }, 'CARD_MACHINE_PAYMENT_AMOUNT_MISMATCH'],
    [
      { date_approved: '2026-10-15T15:00:00.000Z' },
      'CARD_MACHINE_PAYMENT_TOO_OLD',
    ],
    [
      { date_approved: '2026-10-15T18:00:00.000Z' },
      'CARD_MACHINE_PAYMENT_TOO_OLD',
    ],
    [{ date_approved: null }, 'CARD_MACHINE_PAYMENT_TOO_OLD'],
  ])('recusa %p com %s', (overrides, code) => {
    expect(cardMachineRejection(lido(overrides), expected)?.code).toBe(code);
  });

  it('debito e pre-pago entram como debito; credito como credito', () => {
    expect(paymentMethodForCard('debit')).toBe('DEBIT_MACHINE');
    expect(paymentMethodForCard('prepaid')).toBe('DEBIT_MACHINE');
    expect(paymentMethodForCard('credit')).toBe('CREDIT_MACHINE');
  });
});
