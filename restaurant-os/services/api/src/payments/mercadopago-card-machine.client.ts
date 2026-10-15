/**
 * O CARTAO PASSADO NA MAQUININHA NAO INTEGRADA, LIDO DA CONTA DO MERCADO PAGO.
 *
 * Decisao do dono de 15/10/2026: "eu so tenho a POINT MINI NFC 2". A Mini e um
 * leitor Bluetooth ligado ao celular, fora da lista de aparelhos que a API de
 * integracao do Mercado Pago comanda (so Point Smart 1/2 e Pro 2/3). Entao o
 * MaWall nao manda o valor para ela: o caixa cobra na Mini pelo app do Mercado
 * Pago e, ao registrar "cartao na maquininha", o MaWall procura o pagamento na
 * conta da filial e guarda o comprovante (`CardMachineReceipt`).
 *
 * Este cliente so LE. Duas chamadas, as duas GET e sem chave de idempotencia
 * (a chave pertence a criacao; reaproveita-la numa consulta pediria a resposta
 * gravada em vez do estado de agora):
 *   - `GET /v1/payments/search` numa janela de tempo, aprovados;
 *   - `GET /v1/payments/{id}`, a releitura que decide o vinculo.
 *
 * O token chega aberto pelo registry e nunca e logado nem devolvido; o corpo de
 * erro do provedor nunca e ecoado (carrega dado do pagador). Comentario sem
 * acento de proposito (catraca de i18n).
 */

import {
  IntegrationAdapterError,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  objeto,
  reaisParaCentavos,
  somaDasTaxas,
  texto,
  type MercadoPagoCredential,
} from './mercadopago.client';

const BASE_URL = 'https://api.mercadopago.com';

/** Teto de itens por busca. A janela e de minutos; 50 cobre um pico real. */
const SEARCH_LIMIT = 50;

export type CardMachineCardType = 'credit' | 'debit' | 'prepaid';

/**
 * O retrato de UM pagamento como o provedor o descreve. Campos que nao vieram
 * ficam nulos, e nulo e "nao informado" — quem decide vincular e o servico, que
 * recusa o que falta para provar o pagamento.
 */
export type CardMachinePayment = {
  providerPaymentId: string;
  /** `collector_id`: de quem e o dinheiro. */
  accountRef: string | null;
  liveMode: boolean | null;
  currency: string | null;
  status: string;
  statusDetail: string;
  amountCents: number | null;
  approvedAt: string | null;
  cardType: CardMachineCardType | null;
  cardBrand: string | null;
  cardLast4: string | null;
  installments: number | null;
  authorizationCode: string | null;
  /**
   * `transaction_details.acquirer_reference`: a referencia da credenciadora,
   * guardada no comprovante para a nota (candidato a NSU, NAO MEDIDO).
   */
  acquirerReference: string | null;
  externalReference: string | null;
  pointOfInteractionType: string | null;
  feeCents: number | null;
  netCents: number | null;
  settlementDate: string | null;
};

/** O provedor nomeia o tipo do meio de pagamento em `payment_type_id`. */
const CARD_TYPE_BY_PAYMENT_TYPE: Readonly<Record<string, CardMachineCardType>> =
  Object.freeze({
    credit_card: 'credit',
    debit_card: 'debit',
    prepaid_card: 'prepaid',
  });

export class CardMachineProviderUnavailableError extends Error {
  readonly name = 'CardMachineProviderUnavailableError';
  constructor(
    readonly reason:
      'NO_ACCOUNT_LINKED' | 'ACCOUNT_REVOKED' | 'CREDENTIAL_UNREADABLE',
  ) {
    super(reason);
  }
}

function paymentId(value: unknown): string | null {
  if (typeof value === 'string' && /^[1-9]\d{0,30}$/.test(value)) return value;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : null;
}

function quatroDigitos(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}$/.test(value) ? value : null;
}

function dataIso(value: unknown): string | null {
  const raw = texto(value);
  if (!raw) return null;
  const time = new Date(raw).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function textoCurto(value: unknown, max: number): string | null {
  const raw = texto(value);
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length <= max ? trimmed : null;
}

/**
 * Uma referencia que pode vir como texto ou como numero: o formato de
 * `acquirer_reference` NAO foi medido (a sondagem e do PK-01). Numero inteiro
 * seguro vira texto, como o id do pagamento; numero quebrado ou enorme ja
 * perdeu digitos no JSON e vira nulo, que e honesto.
 */
function referencia(value: unknown, max: number): string | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0
      ? textoCurto(String(value), max)
      : null;
  }
  return textoCurto(value, max);
}

/**
 * Le um item de pagamento. Sem id legivel nao ha pagamento: devolve `null` e o
 * item some da lista em vez de virar um candidato que nao se consegue reler.
 */
export function lerPagamentoDeMaquininha(
  value: unknown,
): CardMachinePayment | null {
  const corpo = objeto(value);
  if (!corpo) return null;
  const id = paymentId(corpo.id);
  if (!id) return null;
  const card = objeto(corpo.card);
  const pointOfInteraction = objeto(corpo.point_of_interaction);
  const details = objeto(corpo.transaction_details);
  const installments = corpo.installments;
  const status = texto(corpo.status) ?? '';
  const statusDetail = texto(corpo.status_detail) ?? '';
  const approved = status === 'approved' && statusDetail === 'accredited';
  return {
    providerPaymentId: id,
    accountRef: paymentId(corpo.collector_id),
    liveMode: typeof corpo.live_mode === 'boolean' ? corpo.live_mode : null,
    currency: texto(corpo.currency_id),
    status,
    statusDetail,
    amountCents: reaisParaCentavos(corpo.transaction_amount),
    approvedAt: dataIso(corpo.date_approved),
    cardType:
      CARD_TYPE_BY_PAYMENT_TYPE[texto(corpo.payment_type_id) ?? ''] ?? null,
    cardBrand: textoCurto(corpo.payment_method_id, 40),
    cardLast4: quatroDigitos(card?.last_four_digits),
    installments:
      typeof installments === 'number' &&
      Number.isInteger(installments) &&
      installments >= 1 &&
      installments <= 48
        ? installments
        : null,
    authorizationCode: textoCurto(corpo.authorization_code, 64),
    // Ate 64, o teto da coluna: maior que isso nao e uma referencia que se
    // possa provar na nota, e nulo e honesto.
    acquirerReference: referencia(details?.acquirer_reference, 64),
    externalReference: texto(corpo.external_reference),
    pointOfInteractionType: texto(pointOfInteraction?.type),
    // Taxa e liquido so fazem sentido em dinheiro creditado.
    feeCents: approved ? somaDasTaxas(corpo) : null,
    netCents: approved ? reaisParaCentavos(details?.net_received_amount) : null,
    settlementDate: approved ? dataIso(corpo.money_release_date) : null,
  };
}

export class MercadoPagoCardMachineClient {
  readonly provider = 'mercadopago';

  constructor(
    private readonly credential: Pick<
      MercadoPagoCredential,
      'accessToken' | 'accountRef' | 'environment'
    >,
    private readonly http: IntegrationHttpTransport,
  ) {}

  get accountRef(): string {
    return this.credential.accountRef;
  }

  /** A conta e de producao? O pagamento lido tem de dizer o mesmo `live_mode`. */
  get liveMode(): boolean {
    return this.credential.environment === 'production';
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.credential.accessToken}`,
      Accept: 'application/json',
    };
  }

  /**
   * Os pagamentos APROVADOS da conta numa janela de tempo, do mais novo para o
   * mais antigo. Lista ilegivel e erro retentavel, nunca "nenhum pagamento":
   * "nada encontrado" diria ao caixa que o cliente nao pagou.
   */
  async searchApproved(window: {
    begin: Date;
    end: Date;
  }): Promise<CardMachinePayment[]> {
    const query = new URLSearchParams({
      sort: 'date_created',
      criteria: 'desc',
      range: 'date_created',
      begin_date: window.begin.toISOString(),
      end_date: window.end.toISOString(),
      status: 'approved',
      limit: String(SEARCH_LIMIT),
    });
    const response = await this.http.request({
      method: 'GET',
      url: `${BASE_URL}/v1/payments/search?${query.toString()}`,
      headers: this.headers(),
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CARD_MACHINE_SEARCH_FAILED', response);
    }
    const corpo = objeto(response.body);
    const resultados =
      corpo && Array.isArray(corpo.results) ? corpo.results : null;
    if (!resultados) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CARD_MACHINE_SEARCH_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }
    return resultados
      .map((item) => lerPagamentoDeMaquininha(item))
      .filter((item): item is CardMachinePayment => item !== null);
  }

  /**
   * A releitura que decide o vinculo. `null` quando o provedor diz que o
   * pagamento nao existe nesta conta (404); corpo ilegivel e erro retentavel.
   */
  async consult(providerPaymentId: string): Promise<CardMachinePayment | null> {
    const response = await this.http.request({
      method: 'GET',
      url: `${BASE_URL}/v1/payments/${encodeURIComponent(providerPaymentId)}`,
      headers: this.headers(),
    });
    if (response.status === 404) return null;
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CARD_MACHINE_CONSULT_FAILED', response);
    }
    const payment = lerPagamentoDeMaquininha(response.body);
    if (!payment) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CARD_MACHINE_CONSULT_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }
    return payment;
  }

  /**
   * Recusa do provedor sem ecoar o corpo. 401/403 e o lojista tendo revogado o
   * vinculo no painel dele: refazer o vinculo resolve, retentar nao.
   */
  private recusa(code: string, response: HttpResponse): Error {
    if (response.status === 401 || response.status === 403) {
      return new CardMachineProviderUnavailableError('ACCOUNT_REVOKED');
    }
    return new IntegrationAdapterError(
      code,
      `Provedor recusou com HTTP ${response.status}.`,
      response.status >= 500 || response.status === 429,
    );
  }
}
