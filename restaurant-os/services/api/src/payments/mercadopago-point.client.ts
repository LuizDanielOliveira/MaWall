/**
 * ADAPTER DA MAQUININHA — ordens para um aparelho fisico da conta do lojista.
 *
 * Mesma credencial por filial dos outros dois adapters deste modulo, e pelo
 * mesmo motivo: a maquininha pertence a quem RECEBE. Nao ha `this.config` aqui;
 * a classe nao sabe ler variavel de ambiente, entao nao tem como cair no
 * fallback que mandaria a venda de treze restaurantes para uma conta so.
 *
 * ---------------------------------------------------------------------------
 * A DIFERENCA DE UNIDADE, dita antes de qualquer outra coisa.
 *
 * `POST /v1/payments` — o endpoint que o Pix e o cartao online usam — recebe
 * `transaction_amount` em REAIS, com casa decimal. A API da maquininha recebe
 * `amount` em CENTAVOS, inteiro. Mesmo host, mesma credencial, unidades
 * diferentes.
 *
 * Um erro aqui nao produz excecao nenhuma: cobra R$ 0,45 de uma conta de
 * R$ 45,00, ou R$ 4.500,00 dela. O primeiro so aparece no fechamento do mes; o
 * segundo aparece na cara do cliente. Por isso este arquivo NAO importa
 * `centavosParaReais` — a funcao existe ao lado, faria sentido sintatico, e usa-la
 * seria o defeito. O valor atravessa inteiro, como veio.
 * ---------------------------------------------------------------------------
 *
 * O QUE FOI MEDIDO: nada. `BLK-TEF-001` e `BLOCKED_HARDWARE` com dono
 * Owner/Payments/Hardware Partner, e a evidencia que o fecha e "venda,
 * cancelamento, queda, retomada e settlement em hardware real". Nao ha aparelho
 * aqui. O proprio registro do bloqueio nomeia o trabalho que ele autoriza mesmo
 * assim: "protocolo tipado e terminal fake" — que e este arquivo e o dubla ao
 * lado dele.
 *
 * Logo: o mapeamento abaixo e escrito contra o contrato PUBLICADO, e nao contra
 * uma resposta observada. Onde o contrato e ambiguo, o codigo FALHA FECHADO —
 * nao afirma pago, nao afirma recusado — em vez de escolher.
 */

import {
  IntegrationAdapterError,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  pointUnavailable,
  type PointCancelVerdict,
  type PointDevice,
  type PointIntentInput,
  type PointIntentSnapshot,
  type PointIntentState,
  type PointTerminalProvider,
} from './point-terminal.port';
import {
  objeto,
  texto,
  type MercadoPagoCredential,
} from './mercadopago.client';
import type { PixOnlineEnvironment } from './pix-online-provider.port';

const BASE_URL = 'https://api.mercadopago.com';
const POINT = `${BASE_URL}/point/integration-api`;

/**
 * O modo em que o aparelho aceita ordens pela rede.
 *
 * O outro modo (`STANDALONE`) e a maquininha operando sozinha, com o garcom
 * digitando o valor nela. Nesse modo ela IGNORA intencoes vindas da API — e
 * ignora em silencio, que e o pior jeito de recusar: o garcom toca "Debito" no
 * MaWall, nada acende na maquininha, e nao ha erro em lugar nenhum.
 */
const MODO_INTEGRADO = 'PDV';
/** O modo em que o garcom digita o valor no proprio aparelho. */
const MODO_AUTONOMO = 'STANDALONE';

/**
 * Estados que a intencao pode ter, traduzidos um a um.
 *
 * SEM BALDE DE "OUTROS", e essa e a decisao. Um mapa com `default: 'ERROR'`
 * transformaria um estado novo do provedor numa recusa inventada; com
 * `default: 'PROCESSING'`, numa espera eterna. Estado que nao esta aqui derruba
 * a leitura como erro RETENTAVEL, a cobranca fica aberta, e alguem olha.
 */
const ESTADOS: Readonly<Record<string, PointIntentState>> = Object.freeze({
  OPEN: 'OPEN',
  ON_TERMINAL: 'ON_TERMINAL',
  PROCESSING: 'PROCESSING',
  FINISHED: 'FINISHED',
  CANCELED: 'CANCELED',
  ABANDONED: 'CANCELED',
  ERROR: 'ERROR',
});

function estadoDe(bruto: string | null): PointIntentState {
  const conhecido = bruto ? ESTADOS[bruto] : undefined;
  if (!conhecido) {
    throw new IntegrationAdapterError(
      'MERCADOPAGO_POINT_UNKNOWN_STATE',
      'Estado de intencao fora do contrato conhecido.',
      true,
    );
  }
  return conhecido;
}

/** Ver `ultimosQuatro` em `mercadopago-card.client.ts`: mesma fronteira. */
function ultimosQuatro(valor: unknown): string | null {
  const bruto = texto(valor);
  if (!bruto) return null;
  return /^[0-9]{4}$/.test(bruto) ? bruto : null;
}

export class MercadoPagoPointClient implements PointTerminalProvider {
  readonly provider = 'mercadopago';

  constructor(
    private readonly credential: MercadoPagoCredential,
    private readonly http: IntegrationHttpTransport,
  ) {}

  get environment(): PixOnlineEnvironment {
    return this.credential.environment;
  }

  get accountRef(): string {
    return this.credential.accountRef;
  }

  private headers(idempotencyKey?: string): Record<string, string> {
    return {
      Authorization: `Bearer ${this.credential.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    };
  }

  async listDevices(): Promise<PointDevice[]> {
    const response = await this.http.request({
      method: 'GET',
      url: `${POINT}/devices?limit=50&offset=0`,
      headers: this.headers(),
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_POINT_DEVICES_FAILED', response);
    }
    const corpo = objeto(response.body);
    const lista = corpo?.devices;
    if (!Array.isArray(lista)) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_POINT_DEVICES_MALFORMED',
        'Resposta de aparelhos fora do contrato.',
        true,
      );
    }

    const aparelhos: PointDevice[] = [];
    for (const item of lista) {
      const linha = objeto(item);
      const id = texto(linha?.id);
      // Sem id nao ha o que parear, e um item ilegivel no meio da lista nao
      // deve derrubar os outros: o lojista consegue parear os que apareceram.
      if (!id) continue;
      aparelhos.push({
        id,
        /*
         * O NOME QUE O LOJISTA RECONHECE.
         *
         * O provedor nao devolve apelido; o `id` traz modelo e numero de serie
         * colados (`GERTEC_MP35P__8701...`). Mostrar a string crua faz o
         * lojista escolher entre dois aparelhos por um sufixo hexadecimal. O
         * modelo, que e o que esta escrito na carcaca, sai da primeira parte.
         */
        label: id.split('__')[0]?.replace(/_/g, ' ') || id,
        acceptsRemoteOrders: texto(linha?.operating_mode) === MODO_INTEGRADO,
      });
    }
    return aparelhos;
  }

  async enableRemoteOrders(deviceId: string): Promise<void> {
    const response = await this.http.request({
      method: 'PATCH',
      url: `${POINT}/devices/${encodeURIComponent(deviceId)}`,
      headers: this.headers(),
      body: JSON.stringify({ operating_mode: MODO_INTEGRADO }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_POINT_MODE_FAILED', response);
    }
  }

  async disableRemoteOrders(deviceId: string): Promise<void> {
    const response = await this.http.request({
      method: 'PATCH',
      url: `${POINT}/devices/${encodeURIComponent(deviceId)}`,
      headers: this.headers(),
      body: JSON.stringify({ operating_mode: MODO_AUTONOMO }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_POINT_MODE_FAILED', response);
    }
  }

  async createIntent(input: PointIntentInput): Promise<PointIntentSnapshot> {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_POINT_INVALID_AMOUNT',
        'Valor da cobranca precisa ser inteiro positivo em centavos.',
        false,
        true,
      );
    }

    const response = await this.http.request({
      method: 'POST',
      url: `${POINT}/devices/${encodeURIComponent(input.deviceId)}/payment-intents`,
      headers: this.headers(input.idempotencyKey),
      body: JSON.stringify({
        // CENTAVOS, inteiro, sem conversao. Ver o cabecalho deste arquivo.
        amount: input.amountCents,
        additional_info: {
          external_reference: input.externalReference,
          print_on_terminal: input.printReceipt,
        },
        payment: {
          type: input.kind === 'debit' ? 'debit_card' : 'credit_card',
          installments: input.kind === 'debit' ? 1 : input.installments,
          /*
           * QUEM PAGA OS JUROS DO PARCELAMENTO — e a resposta e a loja.
           *
           * `buyer` jogaria os juros no cliente, o que muda o valor que ele
           * aceita na maquininha para um numero DIFERENTE do que esta na
           * comanda. A conta fecharia com um total e o extrato traria outro, e
           * o operador passaria o fechamento procurando a diferenca.
           */
          installments_cost: 'seller',
        },
      }),
    });

    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_POINT_INTENT_FAILED', response);
    }
    return this.retrato(response, 'MERCADOPAGO_POINT_INTENT_MALFORMED');
  }

  async consultIntent(intentId: string): Promise<PointIntentSnapshot> {
    const response = await this.http.request({
      method: 'GET',
      url: `${POINT}/payment-intents/${encodeURIComponent(intentId)}`,
      headers: this.headers(),
    });
    if (response.status === 404) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_POINT_INTENT_NOT_FOUND',
        'Intencao inexistente no provedor.',
        false,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_POINT_CONSULT_FAILED', response);
    }
    return this.retrato(response, 'MERCADOPAGO_POINT_CONSULT_MALFORMED');
  }

  /**
   * CANCELAR, e os tres desfechos que a corrida produz.
   *
   * O garcom toca "cancelar" no mesmo segundo em que o cliente encosta o
   * cartao. Quem chega primeiro decide, e nao somos nos.
   */
  async cancelIntent(input: {
    deviceId: string;
    intentId: string;
  }): Promise<PointCancelVerdict> {
    let response: HttpResponse;
    try {
      response = await this.http.request({
        method: 'DELETE',
        url: `${POINT}/devices/${encodeURIComponent(
          input.deviceId,
        )}/payment-intents/${encodeURIComponent(input.intentId)}`,
        headers: this.headers(),
      });
    } catch {
      /*
       * A REDE CAIU NO CANCELAMENTO — e `UNKNOWN` e a unica resposta honesta.
       *
       * Devolver `CANCELED` reabriria a conta de um cliente que talvez ja tenha
       * pago: dinheiro na conta do lojista sem cobranca correspondente, que
       * ninguem procura porque nao esta registrado em lugar nenhum.
       */
      return 'UNKNOWN';
    }

    if (response.status >= 200 && response.status < 300) return 'CANCELED';
    /*
     * 409 e a corrida perdida, e ela e INFORMACAO e nao falha.
     *
     * O provedor esta dizendo "tarde demais, ja processei". Quem chama precisa
     * disso para liquidar a comanda em vez de reabri-la — e e por isso que este
     * caso tem valor proprio no veredito, em vez de virar excecao junto com o
     * resto.
     */
    if (response.status === 409) return 'ALREADY_PAID';
    if (response.status === 404) {
      // A intencao nao existe mais no provedor. Pode ter expirado sozinha, pode
      // ter sido cancelada na propria maquininha. Nao ha pagamento a proteger.
      return 'CANCELED';
    }
    return 'UNKNOWN';
  }

  private retrato(response: HttpResponse, code: string): PointIntentSnapshot {
    const corpo = objeto(response.body);
    const id = texto(corpo?.id);
    if (!corpo || !id) {
      throw new IntegrationAdapterError(
        code,
        'Resposta do provedor fora do contrato.',
        true,
      );
    }

    const pagamento = objeto(corpo.payment);
    const cartao = objeto(pagamento?.card);
    const idDoPagamento = pagamento?.id;

    return {
      intentId: id,
      state: estadoDe(texto(corpo.state)),
      paymentId:
        typeof idDoPagamento === 'number' || typeof idDoPagamento === 'string'
          ? String(idDoPagamento)
          : null,
      /*
       * O VALOR CAPTURADO VEM EM CENTAVOS, como foi enviado, e nao passa por
       * conversao nenhuma na volta. Simetria deliberada com o envio: um `/100`
       * aqui seria o mesmo defeito de unidade, do outro lado.
       */
      paidCents:
        typeof corpo.amount === 'number' && Number.isInteger(corpo.amount)
          ? corpo.amount
          : null,
      card: {
        brand: texto(pagamento?.payment_method_id),
        last4: ultimosQuatro(cartao?.last_four_digits),
        authorizationCode: texto(pagamento?.authorization_code),
      },
      /*
       * O motivo da recusa fica NULO por enquanto, e a ausencia e honesta: o
       * contrato publicado da intencao nao descreve um campo de motivo, e
       * inventar um nome de campo produziria `null` em producao com aparencia
       * de mapeamento feito. A recusa detalhada mora no PAGAMENTO, que a
       * conciliacao busca por `paymentId` no mesmo `/v1/payments/{id}` que o
       * Pix ja usa.
       */
      declineReason: null,
    };
  }

  private recusa(code: string, response: HttpResponse): Error {
    if (response.status === 401 || response.status === 403) {
      return pointUnavailable('ACCOUNT_REVOKED');
    }
    const corpo = objeto(response.body);
    const mpCode = corpo ? texto(corpo.error) : null;
    return new IntegrationAdapterError(
      code,
      `Provedor recusou com HTTP ${response.status}${
        mpCode ? ` (${mpCode})` : ''
      }.`,
      response.status >= 500 || response.status === 429,
    );
  }
}
