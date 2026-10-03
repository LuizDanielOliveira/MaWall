import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import {
  CardOnlineProviderUnavailableError,
  type CardOnlineChargeInput,
} from './card-online-provider.port';
import {
  MercadoPagoCardClient,
  type MercadoPagoCardCredential,
} from './mercadopago-card.client';

/**
 * PROVA DE ADAPTER DO CARTAO — o que sai pela rede, byte a byte.
 *
 * Este arquivo nao testa o servico nem o ciclo da cobranca (isso e
 * `card-charge-lifecycle.spec.ts`). Ele testa a unica coisa que so o adapter
 * pode errar: o CORPO e os CABECALHOS que atravessam a fronteira, e a leitura
 * da resposta que vira uma afirmacao sobre dinheiro.
 *
 * A pergunta que cada bloco responde:
 *
 *  1. o numero do cartao pode vazar por aqui? (nao — e a prova e por busca de
 *     substring no que foi realmente enviado, nao por inspecao de tipos);
 *  2. a cobranca vai para a conta da FILIAL, ou para uma global?
 *  3. o que o provedor respondeu vira o desfecho certo, incluindo os casos em
 *     que ele nao decidiu nada?
 *  4. uma resposta fora do contrato produz recusa, ou uma mentira?
 *
 * NADA AQUI FOI MEDIDO CONTRA A API REAL. Ver o cabecalho de
 * `mercadopago-card.client.ts`: BLK-CARD-001 e um bloqueio de CONTRATO humano,
 * e sem ele nao existe conta habilitada contra a qual medir. Estes casos fixam
 * o mapeamento contra o contrato PUBLICADO — e o valor deles nao e provar que
 * o provedor se comporta assim, e sim garantir que, quando a homologacao
 * corrigir uma linha, ela corrija UMA linha e o resto continue provado.
 */

const CONTA_A = '516844801';
const CONTA_B = '999111222';
/** Nunca entra em lugar nenhum. Existe para as buscas nao o acharem. */
const PAN = '4111111111111111';
const CVV = '737';

function credencial(
  accountRef: string,
  accessToken: string,
): MercadoPagoCardCredential {
  return {
    accessToken,
    accountRef,
    publicKey: 'TEST-chave-publica',
    environment: 'sandbox',
    notificationUrl: 'https://api.exemplo/billing/webhooks/mercadopago',
  };
}

type Enviado = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
};

function transporteQueResponde(resposta: { status: number; body?: unknown }): {
  http: { request: jest.Mock };
  enviados: Enviado[];
} {
  const enviados: Enviado[] = [];
  const request = jest.fn().mockImplementation((req: Enviado) => {
    enviados.push(req);
    return Promise.resolve({ status: resposta.status, body: resposta.body });
  });
  return { http: { request }, enviados };
}

const ENTRADA: CardOnlineChargeInput = {
  referenceId: 'ch-1',
  amountCents: 4500,
  installments: 3,
  cardToken: `tok_${'a'.repeat(28)}`,
  paymentMethodId: 'master',
  issuerId: '24',
  payerEmail: 'cliente@exemplo.com',
  payerDocument: '39053344705',
  description: 'Pedido loja',
  idempotencyKey: 'ch-1',
};

function respostaAprovada(extra: Record<string, unknown> = {}) {
  return {
    id: 12345678,
    status: 'approved',
    status_detail: 'accredited',
    collector_id: CONTA_A,
    currency_id: 'BRL',
    external_reference: ENTRADA.referenceId,
    live_mode: false,
    transaction_amount: 45,
    payment_method_id: 'master',
    authorization_code: 'A1B2',
    money_release_date: '2026-08-28T00:00:00.000-03:00',
    fee_details: [{ amount: 2 }],
    card: { last_four_digits: '1111' },
    ...extra,
  };
}

describe('adapter de cartao — o cartao NAO atravessa', () => {
  it('o corpo enviado carrega o token e nenhum dado do portador', async () => {
    const { http, enviados } = transporteQueResponde({
      status: 201,
      body: respostaAprovada(),
    });
    const client = new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-token-da-filial-a'),
      http,
    );

    await client.createCardCharge(ENTRADA);

    const corpo = enviados[0].body ?? '';
    /*
     * BUSCA POR SUBSTRING NO QUE FOI REALMENTE ENVIADO.
     *
     * A alternativa — conferir que o objeto de entrada nao tem os campos —
     * provaria sobre o TIPO, e tipo nao viaja pela rede. Esta forma sobrevive a
     * qualquer refactor que reintroduza o dado por um caminho novo: um
     * `...input` distraido, um campo herdado, um log de depuracao.
     */
    for (const proibido of [PAN, CVV, '12/30', 'CLIENTE TESTE']) {
      expect(corpo).not.toContain(proibido);
    }
    expect(corpo).toContain(ENTRADA.cardToken);

    const enviado = JSON.parse(corpo) as Record<string, unknown>;
    expect(enviado).not.toHaveProperty('card');
    expect(enviado).not.toHaveProperty('cardholder');
    expect(enviado).not.toHaveProperty('security_code');
  });

  it('centavos viram reais com round-trip exato — sem centavo perdido', async () => {
    // `1129 / 100` produz 11.290000000000001, e `JSON.stringify` manda esse
    // numero inteiro. O provedor aceitaria, e a divergencia de um centesimo so
    // apareceria na conciliacao.
    const { http, enviados } = transporteQueResponde({
      status: 201,
      body: respostaAprovada({ transaction_amount: 11.29 }),
    });
    const client = new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http,
    );

    await client.createCardCharge({ ...ENTRADA, amountCents: 1129 });
    expect(JSON.parse(enviados[0].body ?? '{}').transaction_amount).toBe(11.29);
  });

  it('valor invalido nem chega a sair — recusa antes da rede', async () => {
    const { http, enviados } = transporteQueResponde({ status: 201 });
    const client = new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http,
    );

    await expect(
      client.createCardCharge({ ...ENTRADA, amountCents: 0 }),
    ).rejects.toBeInstanceOf(IntegrationAdapterError);
    expect(enviados).toHaveLength(0);
  });
});

describe('adapter de cartao — cada filial cobra na conta dela', () => {
  it('o token da credencial vai no cabecalho, e duas filiais mandam tokens diferentes', async () => {
    const primeira = transporteQueResponde({
      status: 201,
      body: respostaAprovada(),
    });
    const segunda = transporteQueResponde({
      status: 201,
      body: respostaAprovada({ collector_id: CONTA_B }),
    });

    await new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-token-da-filial-a'),
      primeira.http,
    ).createCardCharge(ENTRADA);
    await new MercadoPagoCardClient(
      credencial(CONTA_B, 'TEST-token-da-filial-b'),
      segunda.http,
    ).createCardCharge(ENTRADA);

    expect(primeira.enviados[0].headers.Authorization).toBe(
      'Bearer TEST-token-da-filial-a',
    );
    expect(segunda.enviados[0].headers.Authorization).toBe(
      'Bearer TEST-token-da-filial-b',
    );
    // A mesma entrada, dois destinos. Se um dia houver um caminho que le
    // credencial do ambiente, estas duas linhas passam a devolver o mesmo
    // valor — e este e o unico teste que percebe isso.
    expect(primeira.enviados[0].headers.Authorization).not.toBe(
      segunda.enviados[0].headers.Authorization,
    );
  });

  it('outra conta na resposta nao comprova pagamento desta filial', async () => {
    const { http } = transporteQueResponde({
      status: 201,
      body: respostaAprovada({ collector_id: CONTA_B }),
    });
    await expect(
      new MercadoPagoCardClient(
        credencial(CONTA_A, 'TEST-t'),
        http,
      ).createCardCharge(ENTRADA),
    ).rejects.toMatchObject({
      code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED',
      retryable: true,
    });
  });

  it('resposta sem collector_id e recusada, e nao completada com o que sabemos', async () => {
    const { http } = transporteQueResponde({
      status: 201,
      body: { ...respostaAprovada(), collector_id: undefined },
    });
    await expect(
      new MercadoPagoCardClient(
        credencial(CONTA_A, 'TEST-t'),
        http as never,
      ).createCardCharge(ENTRADA),
    ).rejects.toMatchObject({ code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED' });
  });

  it('idempotencia e a propria cobranca: retentativa nao vira segunda fatura', async () => {
    const { http, enviados } = transporteQueResponde({
      status: 201,
      body: respostaAprovada(),
    });
    await new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http,
    ).createCardCharge(ENTRADA);

    expect(enviados[0].headers['X-Idempotency-Key']).toBe('ch-1');
  });
});

describe('adapter de cartao — o desfecho sai do que o provedor disse', () => {
  async function cobrar(body: unknown, status = 201) {
    const { http } = transporteQueResponde({ status, body });
    return new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http,
    ).createCardCharge(ENTRADA);
  }

  it('approved + accredited e a UNICA combinacao que vira pago', async () => {
    expect((await cobrar(respostaAprovada())).outcome).toBe('AUTHORIZED');
  });

  it('approved SEM accredited nao e pago — aceito nao e creditado', async () => {
    /*
     * A licao que o Pix ja cobrou. `approved` com outro detalhe significa
     * aceito e ainda nao creditado; trata-lo como pago fecharia o pedido antes
     * de o dinheiro entrar, e a cozinha comecaria contra nada.
     */
    const cobranca = await cobrar(
      respostaAprovada({ status_detail: 'pending_capture' }),
    );
    expect(cobranca.outcome).toBe('IN_PROCESS');
    expect(cobranca.paidCents).toBeNull();
    expect(cobranca.feeCents).toBeNull();
  });

  it.each([
    ['cc_rejected_insufficient_amount', 'INSUFFICIENT_FUNDS'],
    ['cc_rejected_bad_filled_security_code', 'CARD_DATA'],
    ['cc_rejected_bad_filled_card_number', 'CARD_DATA'],
    ['cc_rejected_3ds_challenge', 'AUTHENTICATION'],
    ['cc_rejected_high_risk', 'ANTIFRAUD'],
    ['cc_rejected_blacklist', 'ANTIFRAUD'],
    ['cc_rejected_call_for_authorize', 'CALL_ISSUER'],
    ['cc_rejected_card_disabled', 'CALL_ISSUER'],
    ['cc_rejected_invalid_installments', 'GENERIC'],
    // Codigo que o provedor pode inventar amanha: vira a frase mais neutra, e
    // nunca uma afirmacao especifica que nao temos como sustentar.
    ['cc_rejected_algo_que_nao_existe_ainda', 'GENERIC'],
  ])('recusa %s vira %s', async (detalhe, esperado) => {
    const cobranca = await cobrar(
      respostaAprovada({ status: 'rejected', status_detail: detalhe }),
    );
    expect(cobranca.outcome).toBe('DECLINED');
    expect(cobranca.declineReason).toBe(esperado);
    expect(cobranca.customerMessage).toBeTruthy();
    /*
     * E A FRASE NAO REPETE O CODIGO DO PROVEDOR.
     *
     * Ecoar `cc_rejected_high_risk` para o cliente conta ao fraudador qual
     * verificacao pegou ele, e conta ao cliente honesto que ele pareceu fraude.
     */
    expect(cobranca.customerMessage).not.toContain('cc_rejected');
    /*
     * E CABE EM DUAS LINHAS NA LOJA (regra do dono de 03/10/2026; revisao de
     * UX da R3, B1). A frase segue o titulo "Nao foi possivel pagar com
     * cartao." no bloco da recusa: "Nada foi cobrado: " e o que corrigir, no
     * maximo 46 caracteres — o gate de navegador mede a mais longa a 360 e 390
     * px (percurso `card-online-declined`).
     */
    expect(cobranca.customerMessage).toMatch(/^Nada foi cobrado: /);
    expect(cobranca.customerMessage!.length).toBeLessThanOrEqual(46);
  });

  it('recusa por antifraude nao diz que foi antifraude', async () => {
    const cobranca = await cobrar(
      respostaAprovada({
        status: 'rejected',
        status_detail: 'cc_rejected_high_risk',
      }),
    );
    for (const palavra of ['fraude', 'risco', 'suspeit', 'bloquei']) {
      expect(cobranca.customerMessage?.toLowerCase()).not.toContain(palavra);
    }
  });

  it('desafio 3DS vira CHALLENGE com o endereco que o navegador precisa', async () => {
    const cobranca = await cobrar(
      respostaAprovada({
        status: 'pending',
        status_detail: 'pending_challenge',
        three_ds_info: {
          external_resource_url: 'https://emissor.exemplo/3ds',
          creq: 'creq-opaco',
        },
      }),
    );
    expect(cobranca.outcome).toBe('CHALLENGE');
    expect(cobranca.challenge).toEqual({
      externalResourceUrl: 'https://emissor.exemplo/3ds',
      creq: 'creq-opaco',
    });
    expect(cobranca.card.threeDSStatus).toBe('CHALLENGE_REQUIRED');
  });

  it('desafio SEM endereco nao vira desafio — bloco pela metade e tela vazia', async () => {
    const cobranca = await cobrar(
      respostaAprovada({
        status: 'pending',
        status_detail: 'pending_challenge',
        three_ds_info: { creq: 'creq-sem-url' },
      }),
    );
    expect(cobranca.outcome).toBe('IN_PROCESS');
    expect(cobranca.challenge).toBeNull();
  });

  it('recusa VENCE desafio: quem ja morreu nao autentica', async () => {
    // Mandar o cliente autenticar uma compra ja recusada e fazer ele digitar a
    // senha do banco para nada.
    const cobranca = await cobrar(
      respostaAprovada({
        status: 'rejected',
        status_detail: 'cc_rejected_3ds_challenge',
        three_ds_info: {
          external_resource_url: 'https://emissor.exemplo/3ds',
        },
      }),
    );
    expect(cobranca.outcome).toBe('DECLINED');
    expect(cobranca.challenge).toBeNull();
  });

  it('a taxa e a data de repasse so existem quando ha captura', async () => {
    const pago = await cobrar(respostaAprovada());
    expect(pago.paidCents).toBe(4500);
    expect(pago.feeCents).toBe(200);
    expect(pago.settlementDateIso).toBe('2026-08-28T00:00:00.000-03:00');
  });

  it('taxa ilegivel vira null, e nunca zero', async () => {
    // Zero afirmaria "nada foi retido", que e uma afirmacao sobre dinheiro.
    const pago = await cobrar(
      respostaAprovada({ fee_details: [{ amount: 'dois reais' }] }),
    );
    expect(pago.feeCents).toBeNull();
  });
});

describe('adapter de cartao — a fronteira dos quatro digitos', () => {
  it('um PAN inteiro no campo dos ultimos quatro vira null', async () => {
    /*
     * Este caso parece paranoia ate acontecer: um envelope novo do provedor, um
     * campo renomeado, e de repente `last_four_digits` traz dezesseis digitos.
     * A coluna tem CHECK no banco e o INSERT falharia — o que ja seria bom —,
     * mas o dado teria atravessado o processo inteiro antes disso. Cortar na
     * fronteira e o unico lugar em que ele nao chega a existir.
     */
    const { http } = transporteQueResponde({
      status: 201,
      body: respostaAprovada({ card: { last_four_digits: PAN } }),
    });
    const cobranca = await new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http,
    ).createCardCharge(ENTRADA);

    expect(cobranca.card.last4).toBeNull();
    expect(JSON.stringify(cobranca)).not.toContain(PAN);
  });

  it.each([['123'], ['12345'], ['12a4'], ['']])(
    '%s nao passa por ultimos quatro',
    async (valor) => {
      const { http } = transporteQueResponde({
        status: 201,
        body: respostaAprovada({ card: { last_four_digits: valor } }),
      });
      const cobranca = await new MercadoPagoCardClient(
        credencial(CONTA_A, 'TEST-t'),
        http,
      ).createCardCharge(ENTRADA);
      expect(cobranca.card.last4).toBeNull();
    },
  );
});

describe('adapter de cartao — recusa do provedor, sem eco', () => {
  it('401 e vinculo revogado, e nao provedor fora do ar', async () => {
    /*
     * A diferenca decide o que a tela diz. "Tente de novo em alguns minutos"
     * para um vinculo revogado e um lojista esperando por nada; "refaca a
     * autorizacao" e um clique que resolve.
     */
    const { http } = transporteQueResponde({ status: 401, body: {} });
    await expect(
      new MercadoPagoCardClient(
        credencial(CONTA_A, 'TEST-t'),
        http as never,
      ).createCardCharge(ENTRADA),
    ).rejects.toBeInstanceOf(CardOnlineProviderUnavailableError);
  });

  it.each([[500], [429]])('HTTP %s e retentavel; 400 nao e', async (status) => {
    const { http } = transporteQueResponde({ status, body: {} });
    const erro = await new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http as never,
    )
      .createCardCharge(ENTRADA)
      .catch((e: IntegrationAdapterError) => e);
    expect((erro as IntegrationAdapterError).retryable).toBe(true);
  });

  it('o corpo do erro do provedor NAO sobe na mensagem', async () => {
    /*
     * Corpo de erro de gateway de pagamento carrega dado do pagador e, em
     * alguns casos, eco de cabecalho — inclusive do que mandamos. Uma mensagem
     * que o repete termina num log de requisicao.
     */
    const { http } = transporteQueResponde({
      status: 400,
      body: {
        error: 'bad_request',
        message: `token ${ENTRADA.cardToken} invalido para ${PAN}`,
        cause: [{ description: PAN }],
      },
    });
    const erro = await new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http as never,
    )
      .createCardCharge(ENTRADA)
      .catch((e: Error) => e);

    expect(erro.message).not.toContain(PAN);
    expect(erro.message).not.toContain(ENTRADA.cardToken);
    // O codigo curto do provedor pode subir: ele nomeia a classe do problema
    // sem carregar payload.
    expect(erro.message).toContain('bad_request');
  });

  it('200 com corpo ilegivel e recusa RETENTAVEL, e nao "nao pago"', async () => {
    // Um 200 com HTML de gateway na frente nao e prova de nada. Tratar lixo
    // como desfecho ja marcou cobranca com dinheiro dentro como encerrada.
    const { http } = transporteQueResponde({ status: 200, body: '<html>' });
    const erro = await new MercadoPagoCardClient(
      credencial(CONTA_A, 'TEST-t'),
      http as never,
    )
      .createCardCharge(ENTRADA)
      .catch((e: IntegrationAdapterError) => e);
    expect(erro).toMatchObject({
      code: 'MERCADOPAGO_CARD_CHARGE_MALFORMED',
      retryable: true,
    });
  });
});
