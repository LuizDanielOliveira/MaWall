import type {
  HttpRequest,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { MercadoPagoCardClient } from './mercadopago-card.client';
import { disputaDoStatus, MercadoPagoPixClient } from './mercadopago.client';

/**
 * O QUE O PROVEDOR DIZ SOBRE DISPUTA CHEGA TIPADO A LIQUIDACAO.
 *
 * Ate 02/09/2026 os dois clientes do Mercado Pago colapsavam `in_mediation`,
 * `charged_back` e `refunded` em `paid: false` — o mesmo balde de "ainda nao
 * pagou". Quem liquida nao tinha como distinguir "o cliente nao pagou" de "o
 * cliente pagou e o dinheiro saiu por forca", e por isso nao distinguia.
 *
 * `dispute` e um campo OPCIONAL da porta (o trilho legado nao o tem) e vem
 * do `status` cru do pagamento, que e o unico campo do provedor que este
 * mapeamento le. O que mais o provedor mandar (motivo, prazo, cobertura) nao
 * entra: nao ha formato medido para isso ainda.
 */

const CREDENCIAL = {
  accessToken: 'TEST-token-nunca-rede',
  accountRef: '516844801',
  environment: 'sandbox' as const,
  notificationUrl: 'https://api.exemplo.test/payments/webhooks/mercadopago',
  publicKey: 'TEST-chave-publica',
};

function transporte(
  respostas: ReadonlyArray<{ status: number; body: unknown }>,
): { http: IntegrationHttpTransport; pedidos: HttpRequest[] } {
  const pedidos: HttpRequest[] = [];
  let chamada = 0;
  const http: IntegrationHttpTransport = {
    request: (pedido) => {
      pedidos.push(pedido);
      const resposta = respostas[Math.min(chamada, respostas.length - 1)];
      chamada += 1;
      return Promise.resolve({
        status: resposta.status,
        headers: {},
        body: resposta.body,
      } as never);
    },
  };
  return { http, pedidos };
}

function pagamento(status: string, detalhe: string, extra = {}) {
  return {
    id: 175917864848,
    status,
    status_detail: detalhe,
    collector_id: 516844801,
    currency_id: 'BRL',
    external_reference: 'charge-dispute',
    live_mode: false,
    transaction_amount: 50,
    transaction_amount_refunded: 0,
    ...extra,
  };
}

describe('disputaDoStatus', () => {
  it.each([
    ['in_mediation', 'MEDIATION'],
    ['charged_back', 'CHARGEBACK'],
    ['refunded', 'REFUNDED'],
  ])('%s -> %s', (status, esperado) => {
    expect(disputaDoStatus(status)).toBe(esperado);
  });

  it.each(['approved', 'pending', 'in_process', 'rejected', 'cancelled', ''])(
    '%s nao e disputa',
    (status) => {
      expect(disputaDoStatus(status)).toBeNull();
    },
  );
});

describe('consulta do pagamento (Pix e cartao) carrega a disputa', () => {
  it('Pix: charged_back vira dispute CHARGEBACK, com o que o provedor ja devolveu', async () => {
    const { http } = transporte([
      {
        status: 200,
        body: pagamento('charged_back', 'reimbursed', {
          transaction_amount_refunded: 50,
        }),
      },
    ]);
    const consulta = await new MercadoPagoPixClient(
      CREDENCIAL,
      http,
    ).consultCharge('175917864848');

    expect(consulta).toMatchObject({
      paid: false,
      dispute: 'CHARGEBACK',
      refundedChargeId: '175917864848',
      refundedCents: 5000,
      providerStatus: 'charged_back/reimbursed',
    });
  });

  it('Pix: in_mediation vira MEDIATION e approved/accredited vira nulo', async () => {
    const mediacao = transporte([
      { status: 200, body: pagamento('in_mediation', 'pending_review_manual') },
    ]);
    await expect(
      new MercadoPagoPixClient(CREDENCIAL, mediacao.http).consultCharge('1'),
    ).resolves.toMatchObject({ paid: false, dispute: 'MEDIATION' });

    const aprovado = transporte([
      { status: 200, body: pagamento('approved', 'accredited') },
    ]);
    await expect(
      new MercadoPagoPixClient(CREDENCIAL, aprovado.http).consultCharge('1'),
    ).resolves.toMatchObject({ paid: true, dispute: null });
  });

  it('cartao: o mesmo mapeamento, mais o valor ja devolvido', async () => {
    const { http } = transporte([
      {
        status: 200,
        body: pagamento('refunded', 'refunded', {
          transaction_amount_refunded: 50,
        }),
      },
    ]);
    const consulta = await new MercadoPagoCardClient(
      CREDENCIAL,
      http,
    ).consultCharge('175917864848', {
      referenceId: 'charge-dispute',
      amountCents: 5000,
    });

    expect(consulta).toMatchObject({
      paid: false,
      dispute: 'REFUNDED',
      refundedCents: 5000,
      providerStatus: 'refunded',
      providerStatusDetail: 'refunded',
    });
  });
});

describe('a consulta do chargeback — GET /v1/chargebacks/{id}', () => {
  /*
   * O aviso do topico de chargebacks traz o id do CHARGEBACK. Esta consulta
   * so precisa responder "quais pagamentos ele cobre": quem decide o estado
   * da cobranca e a reconsulta do PAGAMENTO, o mesmo caminho de sempre. Todo
   * outro campo do provedor e tratado como opcional e ignorado.
   */
  it('200 com `payments` devolve os ids como texto', async () => {
    const { http, pedidos } = transporte([
      {
        status: 200,
        body: {
          id: 'cb-1',
          payments: [175917864848, '175917864849'],
          amount: 50,
          live_mode: true,
        },
      },
    ]);
    const achado = await new MercadoPagoPixClient(
      CREDENCIAL,
      http,
    ).findChargeback('cb-1');

    expect(achado).toEqual({
      chargebackId: 'cb-1',
      paymentIds: ['175917864848', '175917864849'],
    });
    expect(pedidos[0].url).toBe(
      'https://api.mercadopago.com/v1/chargebacks/cb-1',
    );
    expect(pedidos[0].method).toBe('GET');
    expect(String(pedidos[0].headers?.Authorization)).toBe(
      'Bearer TEST-token-nunca-rede',
    );
  });

  it('404 e resposta boa: o provedor nao conhece o id, e nulo nao vira reentrega', async () => {
    const { http } = transporte([
      { status: 404, body: { error: 'not_found' } },
    ]);
    await expect(
      new MercadoPagoPixClient(CREDENCIAL, http).findChargeback('cb-x'),
    ).resolves.toBeNull();
  });

  it('5xx lanca erro retentavel; corpo sem `payments` lanca como fora do contrato', async () => {
    const fora = transporte([{ status: 503, body: null }]);
    await expect(
      new MercadoPagoPixClient(CREDENCIAL, fora.http).findChargeback('cb-1'),
    ).rejects.toMatchObject({ retryable: true });

    const malformado = transporte([{ status: 200, body: { id: 'cb-1' } }]);
    await expect(
      new MercadoPagoPixClient(CREDENCIAL, malformado.http).findChargeback(
        'cb-1',
      ),
    ).rejects.toMatchObject({ code: 'MERCADOPAGO_CHARGEBACK_MALFORMED' });
  });
});
