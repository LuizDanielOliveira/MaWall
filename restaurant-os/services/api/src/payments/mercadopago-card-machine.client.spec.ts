import { ScriptedTransport } from '../../test/provider-harness';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import {
  CARD_MACHINE_SEARCH_MAX_PAGES,
  CardMachineProviderUnavailableError,
  dicaDeMesa,
  lerPagamentoDeMaquininha,
  MercadoPagoCardMachineClient,
} from './mercadopago-card-machine.client';
import {
  cardMachineRejection,
  cardMachineSearchBegin,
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
    transaction_details: {
      net_received_amount: 44.25,
      acquirer_reference: '000123456789',
    },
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
      acquirerReference: '000123456789',
      externalReference: null,
      tableHint: null,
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

  it('referencia da credenciadora: ate 64, senao nulo honesto', () => {
    const longa = lerPagamentoDeMaquininha(
      pagamento({
        transaction_details: {
          net_received_amount: 44.25,
          acquirer_reference: '9'.repeat(65),
        },
      }),
    );
    expect(longa?.acquirerReference).toBeNull();
    const ausente = lerPagamentoDeMaquininha(
      pagamento({ transaction_details: { net_received_amount: 44.25 } }),
    );
    expect(ausente?.acquirerReference).toBeNull();
    // Ausente nao derruba o resto do retrato: o liquido continua lido.
    expect(ausente?.netCents).toBe(4_425);
  });

  it('referencia da credenciadora em numero vira texto; numero que perdeu digitos e nulo', () => {
    const comReferencia = (acquirer_reference: unknown) =>
      lerPagamentoDeMaquininha(
        pagamento({
          transaction_details: {
            net_received_amount: 44.25,
            acquirer_reference,
          },
        }),
      )?.acquirerReference;
    expect(comReferencia(123456789012)).toBe('123456789012');
    expect(comReferencia(0)).toBe('0');
    // Acima de 2^53 o JSON ja arredondou: guardar seria provar outro numero.
    expect(comReferencia(2 ** 53 + 2)).toBeNull();
    expect(comReferencia(12.5)).toBeNull();
    expect(comReferencia(-1)).toBeNull();
    expect(comReferencia({ nsu: '1' })).toBeNull();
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

  it('qualquer valor larga so o valor: o resto do crivo continua', () => {
    const largo = { ...expected, amountCents: null };
    expect(
      cardMachineRejection(lido({ transaction_amount: 64 }), largo),
    ).toBeNull();
    expect(
      cardMachineRejection(lido({ transaction_amount: 12.5 }), largo),
    ).toBeNull();
    // Sem valor legivel nao ha o que registrar.
    expect(
      cardMachineRejection(lido({ transaction_amount: 'abc' }), largo)?.code,
    ).toBe('CARD_MACHINE_PAYMENT_AMOUNT_MISMATCH');
    expect(
      cardMachineRejection(
        lido({ collector_id: 1, transaction_amount: 64 }),
        largo,
      )?.code,
    ).toBe('CARD_MACHINE_PAYMENT_OTHER_ACCOUNT');
    expect(
      cardMachineRejection(
        lido({ transaction_amount: 64, date_approved: '2026-10-15T15:00:00Z' }),
        largo,
      )?.code,
    ).toBe('CARD_MACHINE_PAYMENT_TOO_OLD');
  });

  it('debito e pre-pago entram como debito; credito como credito', () => {
    expect(paymentMethodForCard('debit')).toBe('DEBIT_MACHINE');
    expect(paymentMethodForCard('prepaid')).toBe('DEBIT_MACHINE');
    expect(paymentMethodForCard('credit')).toBe('CREDIT_MACHINE');
  });
});

describe('o comeco da busca da Mini (since)', () => {
  const now = new Date('2026-10-15T20:41:00.000Z');
  const iso = (value: Date) => value.toISOString();

  it('respeita a hora em que a tela armou, menos o minuto que ela ja tirou', () => {
    expect(iso(cardMachineSearchBegin('2026-10-15T20:35:00.000Z', now))).toBe(
      '2026-10-15T20:35:00.000Z',
    );
    expect(
      iso(cardMachineSearchBegin(new Date('2026-10-15T20:30:00.000Z'), now)),
    ).toBe('2026-10-15T20:30:00.000Z');
  });

  it('since do passado recente vale como veio: o cartao da mesa anterior fica de fora', () => {
    // Armou ha 20 s (20:40:40) e pede desde 20:39:40: nada de recuar 2 min,
    // senao o cartao de mesmo valor aprovado as 20:39:30 voltaria candidato.
    expect(iso(cardMachineSearchBegin('2026-10-15T20:39:40.000Z', now))).toBe(
      '2026-10-15T20:39:40.000Z',
    );
    // Armou agora: since = agora - 60 s, na borda, intocado.
    expect(iso(cardMachineSearchBegin('2026-10-15T20:40:00.000Z', now))).toBe(
      '2026-10-15T20:40:00.000Z',
    );
  });

  it('nunca antes de agora - 30 min: e o "Ja cobrei" de sempre', () => {
    expect(iso(cardMachineSearchBegin('2026-10-15T18:00:00.000Z', now))).toBe(
      '2026-10-15T20:11:00.000Z',
    );
    expect(iso(cardMachineSearchBegin(undefined, now))).toBe(
      '2026-10-15T20:11:00.000Z',
    );
    expect(iso(cardMachineSearchBegin('ontem a noite', now))).toBe(
      '2026-10-15T20:11:00.000Z',
    );
  });

  it('tela com relogio adiantado nao esconde o cartao que acabou de passar', () => {
    // A tela nao arma no futuro: since depois de agora - 60 s e relogio
    // adiantado, e vale como se ela tivesse armado agora.
    expect(iso(cardMachineSearchBegin('2026-10-15T20:50:00.000Z', now))).toBe(
      '2026-10-15T20:40:00.000Z',
    );
    expect(iso(cardMachineSearchBegin('2026-10-15T20:40:30.000Z', now))).toBe(
      '2026-10-15T20:40:00.000Z',
    );
  });
});

describe('a dica de mesa na descricao do pagamento (caixa de entrada)', () => {
  it.each([
    ['Mesa 12', '12'],
    ['mesa 07', '7'],
    ['MESA N. 3', '3'],
    ['m12', '12'],
    ['Cobranca M-4 varanda', '4'],
    ['12', '12'],
    [' 012 ', '12'],
    ['0', '0'],
  ])('%p vira a dica %p', (descricao, dica) => {
    expect(dicaDeMesa(descricao)).toBe(dica);
  });

  // Sem a palavra "mesa", numero no meio do texto e de pedido ou de produto:
  // a dica errada desempataria duas mesas pedidas para a mesa errada.
  it.each([
    ['Mesa 1234'],
    ['2x 12'],
    ['Point'],
    [''],
    ['1234'],
    ['Pedido 12'],
    ['Pedido 012'],
    ['Coca 350'],
    ['Chopp 500'],
  ])('%p nao e dica', (descricao) => {
    expect(dicaDeMesa(descricao)).toBeNull();
  });

  it('nao le o que nao e texto', () => {
    expect(dicaDeMesa(12)).toBeNull();
    expect(dicaDeMesa(null)).toBeNull();
    expect(dicaDeMesa({ mesa: 12 })).toBeNull();
  });

  it('o retrato do pagamento leva so a dica: a descricao crua nunca sai do cliente', () => {
    const descricao = 'Mesa 12 - cliente Joao Silva cpf 123';
    const lido = lerPagamentoDeMaquininha(
      pagamento({ description: descricao }),
    );
    // Tres grupos de digitos, mas a palavra "mesa" decide.
    expect(lido?.tableHint).toBe('12');
    expect(Object.keys(lido ?? {})).not.toContain('description');
    expect(JSON.stringify(lido)).not.toContain('Joao');
  });
});

describe('a busca paginada da caixa de entrada', () => {
  const janela = {
    begin: new Date('2026-10-15T05:00:00Z'),
    end: new Date('2026-10-15T17:02:00Z'),
  };
  const pagina = (inicio: number, quantos: number, total?: number) => ({
    status: 200,
    body: {
      results: Array.from({ length: quantos }, (_, i) =>
        pagamento({
          id: 1_000 + inicio + i,
          date_created: new Date(
            Date.UTC(2026, 9, 15, 12, 0, inicio + i),
          ).toISOString(),
        }),
      ),
      ...(total === undefined ? {} : { paging: { total } }),
    },
  });
  const offsets = (transport: ScriptedTransport) =>
    transport.calls.map((call) => new URL(call.url).searchParams.get('offset'));

  it('le de 50 em 50, do mais antigo ao mais novo, ate a pagina curta', async () => {
    const transport = new ScriptedTransport({
      '/v1/payments/search': [pagina(0, 50), pagina(50, 50), pagina(100, 7)],
    });
    const lido = await client(transport).searchApprovedPaged(janela);
    expect(lido.payments).toHaveLength(107);
    expect(lido.truncated).toBe(false);
    expect(lido.lastCreatedAt).toBe('2026-10-15T12:01:46.000Z');
    expect(offsets(transport)).toEqual(['0', '50', '100']);
    const query = new URL(transport.calls[0].url).searchParams;
    expect(query.get('criteria')).toBe('asc');
    expect(query.get('limit')).toBe('50');
    expect(query.get('status')).toBe('approved');
  });

  it('para no total que o provedor informa, sem uma pagina vazia a mais', async () => {
    const transport = new ScriptedTransport({
      '/v1/payments/search': [pagina(0, 50, 100), pagina(50, 50, 100)],
    });
    const lido = await client(transport).searchApprovedPaged(janela);
    expect(lido.payments).toHaveLength(100);
    expect(offsets(transport)).toEqual(['0', '50']);
  });

  it('ate 10 paginas: o que sobra fica para a passada seguinte, marcado', async () => {
    const transport = new ScriptedTransport({
      // O ultimo roteiro se repete: o provedor nunca acaba.
      '/v1/payments/search': [pagina(0, 50, 10_000)],
    });
    const lido = await client(transport).searchApprovedPaged(janela);
    expect(CARD_MACHINE_SEARCH_MAX_PAGES).toBe(10);
    expect(transport.calls).toHaveLength(10);
    expect(lido.truncated).toBe(true);
  });

  it('pagina ilegivel no meio e erro retentavel, nunca uma lista pela metade', async () => {
    const transport = new ScriptedTransport({
      '/v1/payments/search': [
        pagina(0, 50),
        { status: 200, body: { results: null } },
      ],
    });
    await expect(
      client(transport).searchApprovedPaged(janela),
    ).rejects.toMatchObject({
      code: 'MERCADOPAGO_CARD_MACHINE_SEARCH_MALFORMED',
      retryable: true,
    });
  });

  it('401 vira conta revogada e 429 vira retentavel', async () => {
    const revogada = new ScriptedTransport({
      '/v1/payments/search': [{ status: 401, body: {} }],
    });
    await expect(
      client(revogada).searchApprovedPaged(janela),
    ).rejects.toBeInstanceOf(CardMachineProviderUnavailableError);
    const cheia = new ScriptedTransport({
      '/v1/payments/search': [{ status: 429, body: {} }],
    });
    await expect(
      client(cheia).searchApprovedPaged(janela),
    ).rejects.toMatchObject({ retryable: true });
  });
});
