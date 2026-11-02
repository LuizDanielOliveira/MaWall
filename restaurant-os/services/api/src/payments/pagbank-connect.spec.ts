import type {
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import {
  PAGBANK_PROVIDER,
  PagBankAccountClient,
  PagBankCardProvider,
  PagBankPixProvider,
  type PagBankAccountCredential,
} from './pagbank-account.client';
import {
  identidadeDoCadastro,
  normalizarDocumento,
  PagBankConnectService,
} from './pagbank-connect.service';
import { segredoDoCaminho } from './pagbank-webhook.controller';
import { OnlinePaymentRouter } from './online-payment-router';
import { recusaComprovadaNaCriacao } from './payment-charges.service';

/*
 * PAGBANK POR CONTA (31/10/2026) — a pergunta que estes testes respondem e a
 * mesma do Mercado Pago: o dinheiro vai para a conta do RESTAURANTE? Cada
 * cobranca sai com o token da conta vinculada, declara a URL de aviso nossa, e
 * nenhum caminho cai no `PAGSEGURO_TOKEN` global.
 */

class FakeHttp implements IntegrationHttpTransport {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly reply: (req: HttpRequest) => HttpResponse) {}
  request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push(req);
    return Promise.resolve(this.reply(req));
  }
}

const CREDENCIAL: PagBankAccountCredential = {
  accessToken: 'token-do-restaurante',
  accountRef: 'ACCO_RESTAURANTE',
  environment: 'production',
  notificationUrl:
    'https://api.exemplo.com/api/payments/webhooks/pagbank/segredo-de-caminho-123456789',
  accountEmail: 'caixa@restaurante.com.br',
  accountTaxId: '12345678000199',
  publicKey: 'MIIB' + 'A'.repeat(300),
};

function corpo(req: HttpRequest): Record<string, unknown> {
  return JSON.parse(String(req.body)) as Record<string, unknown>;
}

describe('PagBank por conta — cobranca', () => {
  it('Pix sai com o token da conta, a URL de aviso e a identidade do titular', async () => {
    const http = new FakeHttp(() => ({
      status: 201,
      body: {
        // Forma medida no sandbox em 02/11/2026.
        id: 'ORDE_1',
        charges: [
          {
            id: 'CHAR_1',
            status: 'WAITING',
            payment_method: {
              type: 'PIX',
              pix: { expiration_date: '2026-10-31T23:00:00Z' },
            },
            links: [
              { rel: 'SELF', media: 'application/json', href: 'https://x' },
              { rel: 'QRCODE.PNG', media: 'image/png', href: 'https://qr.png' },
            ],
            qr_code: { id: 'QRCO_1', text: '00020101...' },
          },
        ],
      },
    }));
    const pix = new PagBankPixProvider(
      new PagBankAccountClient(CREDENCIAL, http),
    );
    const charge = await pix.createPixCharge({
      referenceId: 'charge-1',
      amountCents: 4590,
      expiresAtIso: '2026-10-31T23:00:00Z',
      idempotencyKey: 'charge-1',
      payerName: 'Maria',
    });

    expect(pix.provider).toBe(PAGBANK_PROVIDER);
    expect(charge).toMatchObject({
      providerChargeId: 'ORDE_1',
      qrText: '00020101...',
      qrImageUrl: 'https://qr.png',
      expiresAtIso: '2026-10-31T23:00:00Z',
      accountRef: 'ACCO_RESTAURANTE',
    });
    const [req] = http.requests;
    expect(req.url).toBe('https://api.pagseguro.com/orders');
    expect(req.headers?.Authorization).toBe('Bearer token-do-restaurante');
    expect(corpo(req)).toMatchObject({
      reference_id: 'charge-1',
      customer: {
        name: 'Maria',
        // Nunca o e-mail do vendedor: 400 (40002) medido no sandbox.
        email: 'pagador@mawall.com.br',
        tax_id: '12345678000199',
      },
      charges: [
        {
          reference_id: 'charge-1',
          amount: { value: 4590, currency: 'BRL' },
          payment_method: {
            type: 'PIX',
            pix: { expiration_date: '2026-10-31T23:00:00Z' },
          },
        },
      ],
      notification_urls: [CREDENCIAL.notificationUrl],
    });
    expect(corpo(req)).not.toHaveProperty('qr_codes');
  });

  it('sem identidade do titular nada sai do processo', async () => {
    const http = new FakeHttp(() => ({ status: 201, body: {} }));
    const pix = new PagBankPixProvider(
      new PagBankAccountClient({ ...CREDENCIAL, accountTaxId: null }, http),
    );
    await expect(
      pix.createPixCharge({
        referenceId: 'c',
        amountCents: 100,
        expiresAtIso: '2026-10-31T23:00:00Z',
        idempotencyKey: 'c',
      }),
    ).rejects.toMatchObject({
      code: 'PAGBANK_ACCOUNT_IDENTITY_MISSING',
      neverDispatched: true,
    });
    expect(http.requests).toHaveLength(0);
  });

  it('cartao pago vira AUTHORIZED com o pedido como id e a conta que recebeu', async () => {
    const http = new FakeHttp(() => ({
      status: 201,
      body: {
        id: 'ORDE_2',
        charges: [
          {
            id: 'CHAR_2',
            status: 'PAID',
            amount: {
              value: 5000,
              summary: { total: 5000, paid: 5000, refunded: 0 },
            },
            payment_method: {
              card: { brand: 'visa', last_digits: '1111' },
              installments: 1,
            },
          },
        ],
      },
    }));
    const card = new PagBankCardProvider(
      new PagBankAccountClient(CREDENCIAL, http),
    );
    const result = await card.createCardCharge({
      referenceId: 'charge-2',
      amountCents: 5000,
      installments: 1,
      cardToken: 'Y2lmcmFkbw' + 'x'.repeat(200),
      paymentMethodId: 'visa',
      payerEmail: 'pagador@mawall.com.br',
      buyerName: 'Joao Cliente',
      holderName: 'JOAO C SILVA',
      statementDescriptor: 'Pizzaria Caserita Sorocaba',
      idempotencyKey: 'charge-2',
    });

    expect(result).toMatchObject({
      providerChargeId: 'ORDE_2',
      outcome: 'AUTHORIZED',
      paidCents: 5000,
      accountRef: 'ACCO_RESTAURANTE',
      challenge: null,
    });
    const enviado = corpo(http.requests[0]);
    const cobranca = (
      enviado.charges as Array<{
        payment_method: {
          card: { holder: { name: string }; store: boolean };
          soft_descriptor: string;
        };
      }>
    )[0];
    expect(cobranca.payment_method.card.holder.name).toBe('JOAO C SILVA');
    expect(cobranca.payment_method.card.store).toBe(false);
    expect(cobranca.payment_method.soft_descriptor.length).toBeLessThanOrEqual(
      17,
    );
    // Sem e-mail do cliente, nunca o do vendedor: 400 (40002) medido no sandbox.
    expect((enviado.customer as Record<string, unknown>).email).toBe(
      'pagador@mawall.com.br',
    );
  });

  it('recusa do emissor vira DECLINED com frase para o cliente', async () => {
    const http = new FakeHttp(() => ({
      status: 201,
      body: {
        id: 'ORDE_3',
        charges: [
          {
            id: 'CHAR_3',
            status: 'DECLINED',
            payment_response: { code: '20012', message: 'SALDO INSUFICIENTE' },
          },
        ],
      },
    }));
    const card = new PagBankCardProvider(
      new PagBankAccountClient(CREDENCIAL, http),
    );
    const result = await card.createCardCharge({
      referenceId: 'charge-3',
      amountCents: 5000,
      installments: 1,
      cardToken: 'Y2lmcmFkbw' + 'x'.repeat(200),
      paymentMethodId: 'visa',
      payerEmail: 'cliente@exemplo.com',
      idempotencyKey: 'charge-3',
    });
    expect(result.outcome).toBe('DECLINED');
    expect(result.declineReason).toBe('INSUFFICIENT_FUNDS');
    expect(result.customerMessage).toBeTruthy();
  });

  it('400 de validacao do PagBank e recusa comprovada: nada foi cobrado', async () => {
    const http = new FakeHttp(() => ({
      status: 400,
      body: {
        error_messages: [{ code: '40002', parameter_name: 'card.encrypted' }],
      },
    }));
    const card = new PagBankCardProvider(
      new PagBankAccountClient(CREDENCIAL, http),
    );
    const erro = await card
      .createCardCharge({
        referenceId: 'charge-4',
        amountCents: 5000,
        installments: 1,
        cardToken: 'Y2lmcmFkbw' + 'x'.repeat(200),
        paymentMethodId: 'visa',
        payerEmail: 'cliente@exemplo.com',
        idempotencyKey: 'charge-4',
      })
      .catch((e: unknown) => e);
    expect(recusaComprovadaNaCriacao(erro)).toMatchObject({
      reason: 'CARD_DATA',
      customerMessage: expect.stringContaining('Nada foi cobrado') as unknown,
    });
    // 5xx nao prova nada: continua desconhecido.
    const http500 = new FakeHttp(() => ({ status: 502, body: {} }));
    const erro500 = await new PagBankCardProvider(
      new PagBankAccountClient(CREDENCIAL, http500),
    )
      .createCardCharge({
        referenceId: 'charge-5',
        amountCents: 5000,
        installments: 1,
        cardToken: 'Y2lmcmFkbw' + 'x'.repeat(200),
        paymentMethodId: 'visa',
        payerEmail: 'cliente@exemplo.com',
        idempotencyKey: 'charge-5',
      })
      .catch((e: unknown) => e);
    expect(recusaComprovadaNaCriacao(erro500)).toBeNull();
  });

  it('busca por referencia lanca em vez de afirmar "nunca cobrado"', async () => {
    const card = new PagBankCardProvider(
      new PagBankAccountClient(
        CREDENCIAL,
        new FakeHttp(() => ({ status: 200, body: {} })),
      ),
    );
    await expect(card.findChargeByReference()).rejects.toBeInstanceOf(
      IntegrationAdapterError,
    );
  });
});

describe('PagBank — e-mail do comprador', () => {
  const cliente = () =>
    new PagBankAccountClient(
      CREDENCIAL,
      new FakeHttp(() => ({ status: 201, body: {} })),
    );

  it('o e-mail do cliente vai como ele informou', () => {
    expect(cliente().buyerEmail('maria@cliente.com')).toBe('maria@cliente.com');
  });

  it('sem e-mail, ou com o do vendedor, vai o de preenchimento', () => {
    expect(cliente().buyerEmail(null)).toBe('pagador@mawall.com.br');
    expect(cliente().buyerEmail(' ')).toBe('pagador@mawall.com.br');
    expect(cliente().buyerEmail(CREDENCIAL.accountEmail?.toUpperCase())).toBe(
      'pagador@mawall.com.br',
    );
  });
});

describe('PagBank — itens do cartao', () => {
  async function itensEnviados(
    amountCents: number,
    items?: { title: string; quantity: number; unitPriceCents: number }[],
  ) {
    const http = new FakeHttp(() => ({
      status: 201,
      body: { id: 'ORDE_3', charges: [{ id: 'CHAR_3', status: 'WAITING' }] },
    }));
    await new PagBankCardProvider(
      new PagBankAccountClient(CREDENCIAL, http),
    ).createCardCharge({
      referenceId: 'charge-3',
      amountCents,
      cardToken: 'blob-cifrado',
      installments: 1,
      idempotencyKey: 'charge-3',
      ...(items ? { items } : {}),
    } as never);
    return corpo(http.requests[0]).items;
  }

  it('a cesta que fecha o valor vai como esta', async () => {
    expect(
      await itensEnviados(3000, [
        { title: 'Pizza', quantity: 2, unitPriceCents: 1000 },
        { title: 'Suco', quantity: 1, unitPriceCents: 1000 },
      ]),
    ).toEqual([
      { name: 'Pizza', quantity: 2, unit_amount: 1000 },
      { name: 'Suco', quantity: 1, unit_amount: 1000 },
    ]);
  });

  it('com entrega ou cupom a conta nao fecha: vai uma linha com o total', async () => {
    expect(
      await itensEnviados(3700, [
        { title: 'Pizza', quantity: 3, unitPriceCents: 1000 },
      ]),
    ).toEqual([{ name: 'Pedido', quantity: 1, unit_amount: 3700 }]);
  });

  it('sem itens o pedido nao sai sem `items`, que o PagBank exige', async () => {
    expect(await itensEnviados(1000)).toEqual([
      { name: 'Pedido', quantity: 1, unit_amount: 1000 },
    ]);
  });
});

describe('PagBank Connect — vinculo', () => {
  it('le e-mail e documento do cadastro em formatos diferentes, e nulo no resto', () => {
    expect(
      identidadeDoCadastro({
        email: 'Dono@Loja.com',
        company: { tax_id: '12.345.678/0001-99', name: 'Loja Ltda' },
      }),
    ).toEqual({
      email: 'dono@loja.com',
      taxId: '12345678000199',
      name: 'Loja Ltda',
    });
    expect(identidadeDoCadastro({ person: { tax_id: '123' } })).toEqual({
      email: null,
      taxId: null,
      name: null,
    });
    expect(identidadeDoCadastro(null)).toEqual({
      email: null,
      taxId: null,
      name: null,
    });
    expect(normalizarDocumento('111.444.777-35')).toBe('11144477735');
  });

  it('o state cabe no teto de 128 do PagBank e muda com a versao da linha', () => {
    const keys = {
      currentVersion: () => 1,
      keyFor: () => Buffer.alloc(32, 7),
    };
    const service = new PagBankConnectService(
      {} as never,
      { get: () => '' } as never,
      {} as never,
      keys as never,
      {} as never,
      {} as never,
    );
    const publicId = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
    const um = service.signState(
      publicId,
      new Date('2026-10-31T10:00:00Z'),
      1_793_000_000_000,
    );
    const outro = service.signState(
      publicId,
      new Date('2026-10-31T10:00:01Z'),
      1_793_000_000_000,
    );
    expect(um).toMatch(/^[0-9a-z]{81}$/);
    expect(um.length).toBeLessThanOrEqual(128);
    expect(um).not.toBe(outro);
  });
});

describe('PagBank — aviso de pagamento', () => {
  it('o segredo do caminho sai do ultimo segmento e exige 24+ caracteres', () => {
    expect(
      segredoDoCaminho(
        'https://api.exemplo.com/api/payments/webhooks/pagbank/abcDEF123456789012345678',
      ),
    ).toBe('abcDEF123456789012345678');
    expect(
      segredoDoCaminho('https://api.exemplo.com/webhooks/pagbank/curto'),
    ).toBe('');
    expect(segredoDoCaminho('nao e url')).toBe('');
  });
});

describe('Quem recebe a cobranca nova', () => {
  function router(
    escolha: { pix: string; card: string },
    pronto: {
      linked: boolean;
      publicKey: string | null;
      identityReady: boolean;
    },
    mp: { pix: boolean; card: boolean } = { pix: true, card: true },
  ) {
    const prisma = {
      branchSettings: {
        findFirst: () =>
          Promise.resolve({
            publicOrderPixProvider: escolha.pix,
            publicOrderCardProvider: escolha.card,
          }),
      },
    };
    const mpPix = {
      for: jest.fn(() => Promise.resolve({ provider: 'mercadopago' })),
      availableFor: jest.fn(() => Promise.resolve(mp.pix)),
    };
    const mpCard = {
      for: jest.fn(() => Promise.resolve({ provider: 'mercadopago' })),
      publicKeyFor: jest.fn(() =>
        Promise.resolve(mp.card ? 'APP_USR-chave' : null),
      ),
    };
    const pagbank = {
      readiness: jest.fn(() => Promise.resolve(pronto)),
      freshCredential: jest.fn(() =>
        Promise.resolve({
          ok: true,
          credential: { ...CREDENCIAL, publicKey: pronto.publicKey },
        }),
      ),
    };
    return {
      mpPix,
      mpCard,
      router: new OnlinePaymentRouter(
        prisma as never,
        mpPix as never,
        mpCard as never,
        pagbank as never,
        new FakeHttp(() => ({ status: 200, body: {} })),
      ),
    };
  }

  it('Pix pelo PagBank e cartao pelo Mercado Pago, cada um com a sua conta', async () => {
    const { router: r, mpCard } = router(
      { pix: 'pagbank', card: 'mercadopago' },
      { linked: true, publicKey: CREDENCIAL.publicKey, identityReady: true },
    );
    const scope = { tenantId: 't', branchId: 'b' };
    const pix = await r.for(scope);
    expect(pix.provider).toBe('pagbank');
    expect(pix.accountRef).toBe('ACCO_RESTAURANTE');
    expect(await r.cardAccountFor(scope)).toEqual({
      provider: 'mercadopago',
      publicKey: 'APP_USR-chave',
    });
    await r.cardFor(scope);
    expect(mpCard.for).toHaveBeenCalled();
  });

  it('PagBank sem chave de cartao nao e anunciado nem cobra', async () => {
    const { router: r } = router(
      { pix: 'mercadopago', card: 'pagbank' },
      { linked: true, publicKey: null, identityReady: true },
      { pix: true, card: false },
    );
    const scope = { tenantId: 't', branchId: 'b' };
    expect(await r.cardAccountFor(scope)).toBeNull();
    await expect(r.cardFor(scope)).rejects.toMatchObject({
      reason: 'NO_PUBLIC_KEY',
    });
  });

  it('PagBank sem dados do titular nao anuncia Pix', async () => {
    const { router: r } = router(
      { pix: 'pagbank', card: 'mercadopago' },
      { linked: true, publicKey: null, identityReady: false },
      { pix: false, card: false },
    );
    expect(await r.availableFor({ tenantId: 't', branchId: 'b' })).toBe(false);
  });

  it('so o PagBank conectado: a escolha padrao (Mercado Pago) nao fecha a loja', async () => {
    const {
      router: r,
      mpPix,
      mpCard,
    } = router(
      { pix: 'mercadopago', card: 'mercadopago' },
      { linked: true, publicKey: CREDENCIAL.publicKey, identityReady: true },
      { pix: false, card: false },
    );
    const scope = { tenantId: 't', branchId: 'b' };
    expect(await r.availableFor(scope)).toBe(true);
    expect((await r.for(scope)).provider).toBe('pagbank');
    expect(await r.cardAccountFor(scope)).toEqual({
      provider: 'pagbank',
      publicKey: CREDENCIAL.publicKey,
    });
    expect((await r.cardFor(scope)).provider).toBe('pagbank');
    expect(mpPix.for).not.toHaveBeenCalled();
    expect(mpCard.for).not.toHaveBeenCalled();
  });

  it('PagBank escolhido mas sem condicao de cobrar: o Mercado Pago pronto cobra', async () => {
    const { router: r, mpPix } = router(
      { pix: 'pagbank', card: 'pagbank' },
      { linked: false, publicKey: null, identityReady: false },
    );
    const scope = { tenantId: 't', branchId: 'b' };
    expect(await r.efetivo(scope, 'pix')).toBe('mercadopago');
    expect(await r.efetivo(scope, 'card')).toBe('mercadopago');
    await r.for(scope);
    expect(mpPix.for).toHaveBeenCalled();
  });

  it('as duas prontas: vale a escolha da filial', async () => {
    const { router: r } = router(
      { pix: 'pagbank', card: 'mercadopago' },
      { linked: true, publicKey: CREDENCIAL.publicKey, identityReady: true },
    );
    const scope = { tenantId: 't', branchId: 'b' };
    expect(await r.efetivo(scope, 'pix')).toBe('pagbank');
    expect(await r.efetivo(scope, 'card')).toBe('mercadopago');
  });
});
