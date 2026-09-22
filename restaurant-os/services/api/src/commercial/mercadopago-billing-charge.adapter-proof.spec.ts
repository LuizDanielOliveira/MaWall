import { ConfigService } from '@nestjs/config';
import {
  BillingChargeInvalidRequestError,
  BillingChargeNotFoundError,
  BillingChargeProtocolError,
  BillingChargeProviderDisabledError,
  BillingChargeTimeoutError,
  BillingChargeUnavailableError,
  BillingChargeError,
  selectBillingChargeProvider,
} from './billing-charge.port';
import {
  MercadoPagoBillingChargeProvider,
  centavosParaReais,
  reaisParaCentavos,
} from './mercadopago-billing-charge.provider';
import { chargeErrorDisposition } from './subscription-lifecycle.service';

/**
 * A MENSALIDADE DO MAWALL, COBRADA DE VERDADE.
 *
 * Estas provas nao conferem se o adapter monta o JSON certo. Elas conferem as
 * afirmacoes que, se falsas, cobram o cliente errado, cobram duas vezes, ou
 * transformam um soluco de rede em inadimplencia — que sao as tres unicas
 * formas caras de errar aqui.
 */

const CONFIG = new ConfigService({
  MERCADOPAGO_SAAS_ACCESS_TOKEN: 'APP_USR-saas-token',
  MERCADOPAGO_SAAS_WEBHOOK_URL:
    'https://exemplo.test/api/billing/webhooks/mercadopago',
});

const PEDIDO = {
  tenantId: 't-1',
  subscriptionId: 'sub-1',
  externalInvoiceId: 'slc-1',
  amountCents: 19_900,
  currency: 'BRL',
  attempt: 1,
  idempotencyKey: 'slc-1:1',
};

type Chamada = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
};

function adapter(opcoes: {
  respostas?: Array<{ status: number; body: unknown }>;
  // `Error`, e nao `unknown`: os quatro roteiros que usam esta porta ja
  // passam `new Error(...)`, e o transporte real (undici/fetch) so rejeita
  // com Error. Aceitar `unknown` deixava o duble roteirizar uma falha que a
  // producao nao consegue produzir — e fazia o spec ensaiar `throw` de
  // nao-erro, que e o que `only-throw-error` proibe.
  lanca?: Error;
  cliente?: Record<string, unknown> | null;
  config?: ConfigService;
  cardId?: string;
}) {
  const chamadas: Chamada[] = [];
  const fila = [...(opcoes.respostas ?? [])];
  const http = {
    request: jest.fn(async (req: Chamada) => {
      chamadas.push(req);
      if (opcoes.lanca) throw opcoes.lanca;
      const proxima = fila.shift();
      if (!proxima) throw new Error('resposta nao roteirizada');
      return proxima;
    }),
  };
  const prisma = {
    saasBillingCustomer: {
      findFirst: jest.fn(async () =>
        opcoes.cliente === undefined
          ? {
              externalCustomerRef: 'cust-1',
              credentialRef: 'scoped:v1:d:x',
              defaultMethod: 'CARD',
            }
          : opcoes.cliente,
      ),
    },
  };
  const secrets = {
    resolve: jest.fn(async () => opcoes.cardId ?? 'card-token-opaco'),
  };
  return {
    chamadas,
    http,
    prisma,
    secrets,
    provider: new MercadoPagoBillingChargeProvider(
      opcoes.config ?? CONFIG,
      http as never,
      prisma as never,
      secrets as never,
    ),
  };
}

describe('a cobranca da mensalidade no Mercado Pago', () => {
  it('converte centavos em reais sem perder centavo', () => {
    expect(centavosParaReais(19_900)).toBe(199);
    expect(centavosParaReais(1)).toBe(0.01);
    expect(reaisParaCentavos(199)).toBe(19_900);
    expect(reaisParaCentavos(0.01)).toBe(1);
    // Ida e volta em valores com dizima na base 2 — onde `*100` erra sozinho.
    for (const cents of [1, 7, 99, 1_234, 19_990, 100_003]) {
      expect(reaisParaCentavos(centavosParaReais(cents))).toBe(cents);
    }
  });

  /*
   * A CHAVE IDEMPOTENTE PRECISA CHEGAR NO PROVEDOR.
   *
   * A porta promete "a mesma chave nunca cobra duas vezes", e essa promessa e
   * cumprida LA, nao aqui: sem o cabecalho, uma retentativa depois de um
   * timeout cobraria a mensalidade de novo, e o cliente veria dois debitos.
   */
  it('manda a chave idempotente no cabecalho E no external_reference', async () => {
    const { provider, chamadas } = adapter({
      respostas: [{ status: 201, body: { id: 'pay-1', status: 'approved' } }],
    });

    await provider.charge(PEDIDO);

    expect(chamadas[0].headers['X-Idempotency-Key']).toBe('slc-1:1');
    const corpo = JSON.parse(chamadas[0].body ?? '{}');
    /*
     * `external_reference` carrega a MESMA chave porque `getCharge` so recebe
     * a chave — e ela e usada exatamente no caso em que a resposta se perdeu e
     * nao ha id guardado. Sem isso, a consulta de desempate nao teria por onde
     * procurar.
     */
    expect(corpo.external_reference).toBe('slc-1:1');
  });

  it('cobra em REAIS o valor que recebeu em centavos', async () => {
    const { provider, chamadas } = adapter({
      respostas: [{ status: 201, body: { id: 'pay-1', status: 'approved' } }],
    });
    await provider.charge(PEDIDO);
    expect(JSON.parse(chamadas[0].body ?? '{}').transaction_amount).toBe(199);
  });

  /*
   * O PAN NUNCA EXISTE DESTE LADO.
   *
   * O que vai no corpo e o `card_id`, uma referencia opaca que o provedor
   * devolve depois de o NAVEGADOR tokenizar. Esta prova le os BYTES do que
   * sai: uma verificacao por campo passaria verde no dia em que alguem
   * acrescentasse um objeto `card` "so para depurar".
   */
  it('nunca envia numero de cartao, so a referencia opaca', async () => {
    const { provider, chamadas } = adapter({
      respostas: [{ status: 201, body: { id: 'pay-1', status: 'approved' } }],
      cardId: 'card-ref-opaca',
    });
    await provider.charge(PEDIDO);

    const enviado = chamadas[0].body ?? '';
    expect(enviado).toContain('card-ref-opaca');
    expect(enviado).not.toMatch(/\b\d{13,19}\b/);
    expect(enviado.toLowerCase()).not.toContain('security_code');
    expect(enviado.toLowerCase()).not.toContain('card_number');
  });

  describe('a traducao de falha, que decide o destino do dinheiro', () => {
    /*
     * `retryable` responde "adianta retentar?" e NUNCA "houve efeito?".
     * `chargeErrorDisposition` le esses campos para decidir entre voltar pela
     * mesma chave, reconciliar antes de queimar a tentativa, ou avancar o
     * degrau de dunning. Um erro cru subindo daqui chegaria como desconhecido
     * e viraria inadimplencia sobre uma cobranca possivelmente capturada.
     */
    const casos: Array<[number, new () => BillingChargeError, boolean]> = [
      [408, BillingChargeTimeoutError, true],
      [504, BillingChargeTimeoutError, true],
      [429, BillingChargeUnavailableError, true],
      [500, BillingChargeUnavailableError, true],
      [503, BillingChargeUnavailableError, true],
      [404, BillingChargeNotFoundError, false],
      [400, BillingChargeProtocolError, false],
      [422, BillingChargeProtocolError, false],
    ];

    for (const [status, Erro, retentavel] of casos) {
      it(`${status} vira ${Erro.name} (retryable=${retentavel})`, async () => {
        /*
         * DUAS respostas roteirizadas para DUAS chamadas.
         *
         * Com uma so, a segunda chamada esgotava a fila, o fake lancava um
         * `Error` cru, e `pedir()` o traduzia — corretamente — em
         * `UNAVAILABLE`. A prova entao media o tratamento de erro do PROPRIO
         * teste em vez do status que ela diz medir, e passava a acusar
         * `retryable: true` para todo status 4xx.
         */
        const { provider } = adapter({
          respostas: [
            { status, body: {} },
            { status, body: {} },
          ],
        });
        await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(Erro);
        await expect(provider.charge(PEDIDO)).rejects.toMatchObject({
          retryable: retentavel,
        });
      });
    }

    it('erro do transporte tambem vira erro da PORTA, e retentavel', async () => {
      /*
       * O transporte lanca os proprios erros. `UNAVAILABLE` e a leitura
       * conservadora: retentavel, com consulta pela mesma chave antes — nunca
       * `NOT_FOUND`, que afirmaria que nenhuma cobranca nasceu.
       */
      const { provider } = adapter({ lanca: new Error('ECONNRESET') });
      await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeUnavailableError,
      );
    });

    it('nenhum erro de fora da porta escapa por charge, getCharge ou refund', async () => {
      const casos = [
        () => adapter({ lanca: new Error('boom') }).provider.charge(PEDIDO),
        () =>
          adapter({ lanca: new Error('boom') }).provider.getCharge({
            tenantId: 't-1',
            externalInvoiceId: 'slc-1',
            idempotencyKey: 'slc-1:1',
          }),
        () =>
          adapter({ lanca: new Error('boom') }).provider.refund({
            tenantId: 't-1',
            externalPaymentId: 'pay-1',
            amountCents: 100,
            reason: 'teste',
            idempotencyKey: 'r-1',
          }),
      ];
      for (const caso of casos) {
        await expect(caso()).rejects.toBeInstanceOf(BillingChargeError);
      }
    });
  });

  describe('os tres desfechos', () => {
    it('aprovado vira SUCCEEDED com o id do pagamento', async () => {
      const { provider } = adapter({
        respostas: [{ status: 201, body: { id: 'pay-9', status: 'approved' } }],
      });
      await expect(provider.charge(PEDIDO)).resolves.toEqual({
        status: 'SUCCEEDED',
        externalPaymentId: 'pay-9',
      });
    });

    it.each([
      { status: 'authorized', captured: false },
      { status: 'authorized' },
      { status: 'approved', captured: false },
    ])('nao quita nem recusa uma reserva sem captura: %j', async (body) => {
      const { provider, chamadas } = adapter({
        respostas: [{ status: 201, body: { id: 'pay-reserved', ...body } }],
      });

      const error: unknown = await provider
        .charge(PEDIDO)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BillingChargeProtocolError);
      // Preserva a tentativa para consulta; FAILED abriria dunning e outra cobranca.
      expect(chargeErrorDisposition(error)).toBe('RECONCILE_BEFORE_BURN');
      expect(chamadas).toHaveLength(1);
    });

    it('so confirma a mesma autorizacao depois que a consulta prova a captura', async () => {
      const authorized = {
        id: 1329482041,
        status: 'authorized',
        status_detail: 'pending_capture',
        captured: false,
      };
      const { provider, chamadas } = adapter({
        respostas: [
          { status: 201, body: authorized },
          { status: 200, body: { results: [authorized] } },
          {
            status: 200,
            body: {
              results: [
                {
                  ...authorized,
                  status: 'approved',
                  status_detail: 'accredited',
                  captured: true,
                },
              ],
            },
          },
        ],
      });
      const query = {
        tenantId: PEDIDO.tenantId,
        externalInvoiceId: PEDIDO.externalInvoiceId,
        idempotencyKey: PEDIDO.idempotencyKey,
      };

      await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeProtocolError,
      );
      await expect(provider.getCharge(query)).rejects.toBeInstanceOf(
        BillingChargeProtocolError,
      );
      await expect(provider.getCharge(query)).resolves.toEqual({
        status: 'SUCCEEDED',
        externalPaymentId: String(authorized.id),
      });
      expect(chamadas.map(({ method }) => method)).toEqual([
        'POST',
        'GET',
        'GET',
      ]);
      expect(
        chamadas
          .slice(1)
          .map(({ url }) =>
            new URL(url).searchParams.get('external_reference'),
          ),
      ).toEqual([PEDIDO.idempotencyKey, PEDIDO.idempotencyKey]);
    });

    it('id NUMERICO do provedor vira id de pagamento em string', async () => {
      /*
       * O Mercado Pago manda id de recurso como numero em JSON. Todo teste
       * deste arquivo escrevia o id como string, entao a diferenca entre o
       * corpo do teste e o corpo real nunca aparecia — e foi por essa fresta
       * que o caminho de estorno ficou quebrado com a suite verde.
       */
      const { provider } = adapter({
        respostas: [
          { status: 201, body: { id: 1329482041, status: 'approved' } },
        ],
      });
      await expect(provider.charge(PEDIDO)).resolves.toEqual({
        status: 'SUCCEEDED',
        externalPaymentId: '1329482041',
      });
    });

    it('corpo aprovado SEM id nenhum continua sendo recusado', async () => {
      // A coercao aceita numero; ela nao pode virar "aceita qualquer coisa".
      const { provider } = adapter({
        respostas: [{ status: 201, body: { status: 'approved' } }],
      });
      await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeProtocolError,
      );
    });

    it('recusado vira FAILED com o codigo do provedor, e nao com prosa', async () => {
      const { provider } = adapter({
        respostas: [
          {
            status: 201,
            body: {
              id: 'pay-9',
              status: 'rejected',
              status_detail: 'cc_rejected_insufficient_amount',
            },
          },
        ],
      });
      await expect(provider.charge(PEDIDO)).resolves.toEqual({
        status: 'FAILED',
        failureCode: 'cc_rejected_insufficient_amount',
      });
    });

    /*
     * O TERCEIRO DESFECHO E O QUE PIX E BOLETO PRECISAM.
     *
     * Sem ele o adapter teria de escolher entre duas mentiras: "nao sei" (e
     * cada passagem do relogio emitiria um QR novo, todos validos) ou FAILED
     * (e o cliente com boleto valido na mao viraria inadimplente na hora).
     */
    it('pix pendente vira AWAITING_PAYMENT com copia-e-cola e prazo', async () => {
      const { provider } = adapter({
        cliente: {
          externalCustomerRef: null,
          credentialRef: null,
          defaultMethod: 'PIX',
        },
        respostas: [
          {
            status: 201,
            body: {
              id: 'pay-pix',
              status: 'pending',
              date_of_expiration: '2026-08-27T12:00:00.000Z',
              point_of_interaction: {
                transaction_data: {
                  qr_code: '00020126BR.GOV.BCB.PIX',
                  qr_code_base64: 'QUJD',
                },
              },
            },
          },
        ],
      });

      const desfecho = await provider.charge(PEDIDO);
      expect(desfecho).toMatchObject({
        status: 'AWAITING_PAYMENT',
        externalChargeId: 'pay-pix',
        artifact: { kind: 'PIX', qrText: '00020126BR.GOV.BCB.PIX' },
      });
    });

    /*
     * PIX SEM COPIA-E-COLA E UMA COBRANCA QUE NAO EXISTE PARA QUEM PAGA.
     *
     * Ela existe no provedor e o dono nao tem como paga-la. Aceita-la como
     * AWAITING_PAYMENT deixaria a fatura esperando 24 h por um pagamento
     * impossivel, e so entao voltaria a ser cobravel.
     */
    it('recusa pix pendente sem copia-e-cola em vez de esperar por nada', async () => {
      const { provider } = adapter({
        cliente: {
          externalCustomerRef: null,
          credentialRef: null,
          defaultMethod: 'PIX',
        },
        respostas: [
          {
            status: 201,
            body: {
              id: 'pay-pix',
              status: 'pending',
              date_of_expiration: '2026-08-27T12:00:00.000Z',
            },
          },
        ],
      });
      await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeProtocolError,
      );
    });

    it('boleto pendente vira AWAITING_PAYMENT com a linha digitavel', async () => {
      const { provider } = adapter({
        cliente: {
          externalCustomerRef: null,
          credentialRef: null,
          defaultMethod: 'BOLETO',
        },
        respostas: [
          {
            status: 201,
            body: {
              id: 'pay-bol',
              status: 'pending',
              date_of_expiration: '2026-08-27T12:00:00.000Z',
              barcode: { content: '23793.38128 60007.827136' },
              transaction_details: {
                external_resource_url: 'https://boleto.test/x',
              },
            },
          },
        ],
      });
      await expect(provider.charge(PEDIDO)).resolves.toMatchObject({
        status: 'AWAITING_PAYMENT',
        artifact: { kind: 'BOLETO', digitableLine: '23793.38128 60007.827136' },
      });
    });
  });

  describe('quem paga, e com o que', () => {
    it('recusa cobrar uma conta que nunca cadastrou meio de pagamento', async () => {
      /*
       * NAO retentavel de proposito: o caminho de volta e o dono cadastrar um
       * cartao, e nao o sistema bater no provedor a cada hora.
       */
      const { provider, http } = adapter({ cliente: null });
      await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeInvalidRequestError,
      );
      expect(http.request).not.toHaveBeenCalled();
    });

    it('recusa conta marcada como CARTAO e sem cartao cadastrado', async () => {
      const { provider, http } = adapter({
        cliente: {
          externalCustomerRef: null,
          credentialRef: null,
          defaultMethod: 'CARD',
        },
      });
      await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeInvalidRequestError,
      );
      expect(http.request).not.toHaveBeenCalled();
    });

    it('abre a credencial no escopo DO TENANT que esta sendo cobrado', async () => {
      /*
       * O selo tem AAD por tenant: um `credentialRef` copiado para a linha de
       * outro tenant e criptograficamente inabrivel. Esta prova fixa que o
       * escopo pedido e o do pedido, e nao um qualquer — sem isso a protecao
       * existiria no selo e nao na chamada.
       */
      const { provider, secrets } = adapter({
        respostas: [{ status: 201, body: { id: 'pay-1', status: 'approved' } }],
      });
      await provider.charge(PEDIDO);
      expect(secrets.resolve).toHaveBeenCalledWith(
        'scoped:v1:d:x',
        expect.objectContaining({ tenantId: 't-1', provider: 'mercadopago' }),
      );
    });

    it('credencial ilegivel e retentavel, e nao queima a tentativa', async () => {
      const quebrado = adapter({ respostas: [{ status: 201, body: {} }] });
      quebrado.secrets.resolve.mockRejectedValue(new Error('cofre fora'));
      await expect(quebrado.provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeUnavailableError,
      );
    });
  });

  describe('sem credencial de ambiente', () => {
    const SEM_TOKEN = new ConfigService({});

    it('nao se declara habilitado', () => {
      const { provider } = adapter({ config: SEM_TOKEN });
      expect(provider.enabled).toBe(false);
    });

    it('recusa cobrar em vez de tentar sem Authorization', async () => {
      const { provider, http } = adapter({ config: SEM_TOKEN, cliente: null });
      await expect(provider.charge(PEDIDO)).rejects.toBeInstanceOf(
        BillingChargeProviderDisabledError,
      );
      expect(http.request).not.toHaveBeenCalled();
    });
  });

  describe('a consulta que desempata', () => {
    it('procura pela chave idempotente, e nao pelo id do pagamento', async () => {
      const { provider, chamadas } = adapter({
        respostas: [{ status: 200, body: { results: [] } }],
      });
      await provider.getCharge({
        tenantId: 't-1',
        externalInvoiceId: 'slc-1',
        idempotencyKey: 'slc-1:1',
      });
      expect(chamadas[0].url).toContain('external_reference=slc-1%3A1');
      expect(chamadas[0].method).toBe('GET');
    });

    it('chave que o provedor nunca viu e UNKNOWN, e nao recusa', async () => {
      /*
       * UNKNOWN e o unico jeito honesto de dizer "nao existe la". Devolver
       * FAILED aqui transformaria uma resposta perdida em inadimplencia.
       */
      const { provider } = adapter({
        respostas: [{ status: 200, body: { results: [] } }],
      });
      await expect(
        provider.getCharge({
          tenantId: 't-1',
          externalInvoiceId: 'slc-1',
          idempotencyKey: 'slc-1:1',
        }),
      ).resolves.toEqual({ status: 'UNKNOWN' });
    });

    it('com mais de um resultado, responde sobre o MAIS RECENTE', async () => {
      /*
       * A busca pode devolver mais de um quando uma retentativa nasceu antes
       * de a primeira ser cancelada. Ler o primeiro faria a consulta responder
       * sobre uma cobranca abandonada — o cliente pagaria e a fatura
       * continuaria em aberto.
       */
      const { provider } = adapter({
        respostas: [
          {
            status: 200,
            body: {
              results: [
                {
                  id: 'antiga',
                  status: 'cancelled',
                  date_created: '2026-08-01T00:00:00Z',
                },
                {
                  id: 'nova',
                  status: 'approved',
                  date_created: '2026-08-20T00:00:00Z',
                },
              ],
            },
          },
        ],
      });
      await expect(
        provider.getCharge({
          tenantId: 't-1',
          externalInvoiceId: 'slc-1',
          idempotencyKey: 'slc-1:1',
        }),
      ).resolves.toEqual({ status: 'SUCCEEDED', externalPaymentId: 'nova' });
    });
  });

  describe('o estorno', () => {
    it('confere o valor devolvido por centavo antes de aceitar', async () => {
      /*
       * Um estorno parcial devolvido como total faria o razao registrar
       * dinheiro que nao voltou. O provedor e a autoridade sobre quanto saiu.
       */
      const { provider } = adapter({
        respostas: [{ status: 201, body: { id: 'ref-1', amount: 100 } }],
      });
      await expect(
        provider.refund({
          tenantId: 't-1',
          externalPaymentId: 'pay-1',
          amountCents: 19_900,
          reason: 'teste',
          idempotencyKey: 'r-1',
        }),
      ).rejects.toBeInstanceOf(BillingChargeProtocolError);
    });

    it('aceita o estorno cujo valor bate', async () => {
      const { provider } = adapter({
        respostas: [{ status: 201, body: { id: 'ref-1', amount: 199 } }],
      });
      await expect(
        provider.refund({
          tenantId: 't-1',
          externalPaymentId: 'pay-1',
          amountCents: 19_900,
          reason: 'teste',
          idempotencyKey: 'r-1',
        }),
      ).resolves.toEqual({
        status: 'REFUNDED',
        externalRefundId: 'ref-1',
        amountCents: 19_900,
      });
    });

    it('ACEITA O ESTORNO CUJO ID VEIO COMO NUMERO', async () => {
      /*
       * O DEFEITO QUE ESTA PROVA FECHA: `texto()` so aceitava string, o
       * provedor manda o id do estorno como numero, entao TODO estorno
       * aprovado virava `BillingChargeProtocolError`. O dinheiro voltava para o
       * assinante e o razao registrava falha de protocolo — a pior combinacao
       * possivel, porque nada aqui reconciliava um estorno "que falhou".
       */
      const { provider } = adapter({
        respostas: [{ status: 201, body: { id: 987654321, amount: 199 } }],
      });
      await expect(
        provider.refund({
          tenantId: 't-1',
          externalPaymentId: 'pay-1',
          amountCents: 19_900,
          reason: 'teste',
          idempotencyKey: 'r-1',
        }),
      ).resolves.toEqual({
        status: 'REFUNDED',
        externalRefundId: '987654321',
        amountCents: 19_900,
      });
    });

    it('estorno SEM id nenhum continua lancando, e a coercao nao vira frouxidao', async () => {
      /*
       * O outro lado da mesma moeda. Aceitar numero nao pode significar aceitar
       * ausencia: sem id o estorno nao tem como ser reconciliado depois, e um
       * `REFUNDED` sem referencia e pior que um erro.
       */
      const { provider } = adapter({
        respostas: [{ status: 201, body: { amount: 199 } }],
      });
      await expect(
        provider.refund({
          tenantId: 't-1',
          externalPaymentId: 'pay-1',
          amountCents: 19_900,
          reason: 'teste',
          idempotencyKey: 'r-1',
        }),
      ).rejects.toBeInstanceOf(BillingChargeProtocolError);
    });

    it('recusa do provedor vira REJECTED, e nao excecao para retentar', async () => {
      const { provider } = adapter({
        respostas: [{ status: 400, body: { message: 'nao estornavel' } }],
      });
      await expect(
        provider.refund({
          tenantId: 't-1',
          externalPaymentId: 'pay-1',
          amountCents: 100,
          reason: 'teste',
          idempotencyKey: 'r-1',
        }),
      ).resolves.toMatchObject({ status: 'REJECTED' });
    });
  });

  describe('a selecao do provider', () => {
    const fake = { provider: 'fake' } as never;
    const disabled = { provider: 'disabled' } as never;
    const real = { provider: 'mercadopago' } as never;

    it('escolhe o real so quando pedido pelo nome', () => {
      expect(
        selectBillingChargeProvider('mercadopago', fake, disabled, real),
      ).toBe(real);
      expect(selectBillingChargeProvider('fake', fake, disabled, real)).toBe(
        fake,
      );
      expect(
        selectBillingChargeProvider('disabled', fake, disabled, real),
      ).toBe(disabled);
    });

    it('qualquer coisa nao reconhecida cai no desabilitado', () => {
      /*
       * Erro de digitacao numa variavel de ambiente nao pode virar "usa o
       * proximo da lista": um fallback silencioso aqui cobraria a mensalidade
       * pelo caminho errado sem ninguem ter escolhido.
       */
      for (const codigo of [
        undefined,
        '',
        'MERCADOPAGO',
        'mercado-pago',
        'stripe',
      ]) {
        expect(selectBillingChargeProvider(codigo, fake, disabled, real)).toBe(
          disabled,
        );
      }
    });

    it('sem provider real registrado, mercadopago tambem cai no desabilitado', () => {
      expect(selectBillingChargeProvider('mercadopago', fake, disabled)).toBe(
        disabled,
      );
    });
  });
});
