/**
 * ADAPTER DO MERCADO PAGO — Pix online que credita a conta DO RESTAURANTE.
 *
 * A diferenca estrutural para `pagseguro.client.ts` cabe numa linha: aquele le
 * a credencial de `ConfigService` (uma so, global, a conta do dono do MaWall);
 * este RECEBE a credencial no construtor e nao tem como buscar outra. Nao ha
 * `this.config` aqui de proposito — a classe nao sabe ler variavel de
 * ambiente, entao nao tem como cair no fallback que mandaria o dinheiro de
 * treze restaurantes para uma conta so.
 *
 * Quem constroi isto e o registry (`mercadopago-provider.registry.ts`), que
 * resolve a credencial POR FILIAL. Ver `pix-online-provider.port.ts`.
 *
 * Medido contra `https://api.mercadopago.com` em 25/08/2026, conta de
 * producao, antes de uma linha ser escrita:
 *   - `POST /v1/payments` com `payment_method_id: pix` -> 201 e QR, SEM
 *     homologacao previa (o PagBank devolve 403 `whitelist access required`);
 *   - `transaction_amount` faz round-trip exato de centavos (12.34 -> 1234,
 *     0.07 -> 7, 11.29 -> 1129);
 *   - `date_of_expiration` aceita tanto sufixo `Z` quanto offset explicito;
 *   - `notification_url` por pagamento e GRAVADO — o webhook e por cobranca e
 *     nao depende de configuracao global do painel.
 */

import {
  IntegrationAdapterError,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  isMercadoPagoAccountMismatch,
  mercadoPagoErrorCauses,
  PaymentAccountMismatchError,
} from './payment-account-mismatch';
import {
  pixOnlineUnavailable,
  type PixOnlineCharge,
  type PixOnlineChargeInput,
  type PixOnlineChargeIdentity,
  type PixOnlineChargeStatus,
  type PixOnlineEnvironment,
  type PixOnlineProvider,
  type PixOnlineRefund,
  type PixOnlineRefundInput,
  type ProviderChargebackNotice,
  type ProviderDisputeSignal,
  type ProviderReferenceSearch,
} from './pix-online-provider.port';

const BASE_URL = 'https://api.mercadopago.com';

/**
 * Credencial de UMA conta de recebimento. `accessToken` chega ja aberto pelo
 * cofre e nunca e logado, serializado nem devolvido por metodo publico.
 */
export interface MercadoPagoCredential {
  accessToken: string;
  /** `collector_id` do lojista — conta que recebe. Nao e segredo. */
  accountRef: string;
  environment: PixOnlineEnvironment;
  /** Para onde o provedor avisa mudanca de status DESTA cobranca. */
  notificationUrl: string;
}

/**
 * Centavos -> reais, do jeito que sobrevive a ponto flutuante.
 *
 * `amountCents / 100` sozinho produz 11.290000000000001 para alguns valores, e
 * `JSON.stringify` manda esse numero inteiro no corpo. O provedor aceitaria e
 * a divergencia de um centesimo so apareceria na conciliacao. `toFixed(2)`
 * corta na casa que existe em dinheiro antes de virar numero de novo.
 */
export function centavosParaReais(amountCents: number): number {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new IntegrationAdapterError(
      'MERCADOPAGO_INVALID_AMOUNT',
      'Valor da cobranca precisa ser inteiro positivo em centavos.',
      false,
      true,
    );
  }
  return Number((amountCents / 100).toFixed(2));
}

/**
 * Reais -> centavos na volta. `Math.round` e obrigatorio e nao cosmetico:
 * `12.34 * 100` da 1233.9999999999998 e `Math.trunc` devolveria 1233 — um
 * centavo a menos em toda cobranca terminada em .34, para sempre.
 */
export function reaisParaCentavos(valor: unknown): number | null {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return null;
  return Math.round(valor * 100);
}

/**
 * QUANTO O PROVEDOR RETEVE, somado dos itens que ele mesmo discrimina.
 *
 * `fee_details` e uma LISTA — pode trazer `mercadopago_fee`, `financing_fee`,
 * `application_fee` e outras, e o que importa para a conciliacao e a soma. Somar
 * so o primeiro item daria certo em quase todo pagamento e erraria exatamente
 * naqueles em que ha mais de uma retencao, que sao os que alguem vai conferir.
 *
 * Devolve `null`, e nao zero, quando a lista esta ausente ou ilegivel: zero
 * afirmaria "taxa nenhuma", que e uma afirmacao sobre dinheiro. Lista VAZIA,
 * porem, e informacao — o provedor disse que nao reteve nada — e vira 0.
 */
export function somaDasTaxas(corpo: Record<string, unknown>): number | null {
  const detalhes = corpo.fee_details;
  if (!Array.isArray(detalhes)) return null;
  let centavos = 0;
  for (const item of detalhes) {
    const linha = objeto(item);
    const valor = reaisParaCentavos(linha?.amount);
    if (valor === null) return null;
    centavos += valor;
  }
  return centavos;
}

/** Status do MP em que o dinheiro esta COMPROVADAMENTE na conta. */
const STATUS_PAGO = 'approved';
/**
 * `approved` sem `accredited` existe: o pagamento foi aceito mas o valor ainda
 * nao foi creditado. Tratar isso como pago fecharia a comanda antes do
 * dinheiro entrar.
 */
const DETALHE_CREDITADO = 'accredited';

const STATUS_ESTORNADO = new Set(['refunded', 'charged_back']);

/** Devolucoes que o provedor recusou ou desfez: nao sao dinheiro devolvido. */
const DEVOLUCAO_SEM_EFEITO = new Set(['rejected', 'cancelled', 'canceled']);

/**
 * QUANTAS DEVOLUCOES O PAGAMENTO LISTA EM `refunds` — inclusive as que ainda
 * estao em andamento, que `status` e `transaction_amount_refunded` nao veem.
 *
 * `null` quando o campo nao veio: e "nao informado", e o worker segue com o
 * que sempre leu. Campo PRESENTE e ilegivel conta como devolucao (1), e nao
 * como zero: este numero so e lido por quem vai decidir se manda dinheiro de
 * volta, e la a duvida tem de travar o POST, nunca libera-lo. Item que nao e
 * objeto, ou sem `status` legivel, tambem conta, pelo mesmo motivo.
 */
export function devolucoesListadas(
  corpo: Record<string, unknown>,
): number | null {
  if (
    !('refunds' in corpo) ||
    corpo.refunds === null ||
    corpo.refunds === undefined
  ) {
    return null;
  }
  if (!Array.isArray(corpo.refunds)) return 1;
  let total = 0;
  for (const item of corpo.refunds) {
    const status = texto(objeto(item)?.status);
    if (status && DEVOLUCAO_SEM_EFEITO.has(status.toLowerCase())) continue;
    total += 1;
  }
  return total;
}

/**
 * O STATUS CRU DO PAGAMENTO -> A DISPUTA, quando ha uma.
 *
 * Tres status, e so estes tres, lidos de `status` — o unico campo do provedor
 * que este mapeamento conhece. `in_mediation` e o cliente contestando (o valor
 * pode ficar retido); `charged_back` e o estorno forcado consumado; `refunded`
 * e a devolucao feita — que so e disputa quando nao foi este sistema que a
 * pediu, e quem sabe disso e a liquidacao, nao o adapter.
 *
 * Exportada porque o cliente de cartao le o MESMO vocabulario: no Mercado Pago
 * pagamento e uma entidade so, e dois mapeamentos para a mesma pergunta seriam
 * a garantia de um deles envelhecer errado.
 */
const DISPUTA_POR_STATUS: Readonly<Record<string, ProviderDisputeSignal>> =
  Object.freeze({
    in_mediation: 'MEDIATION',
    charged_back: 'CHARGEBACK',
    refunded: 'REFUNDED',
  });

export function disputaDoStatus(status: string): ProviderDisputeSignal | null {
  return DISPUTA_POR_STATUS[status] ?? null;
}

export function objeto(valor: unknown): Record<string, unknown> | null {
  return valor && typeof valor === 'object' && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

export function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() ? valor : null;
}

/**
 * O `id` LEGIVEL de um corpo do provedor: texto nao vazio ou numero inteiro
 * seguro. Qualquer outra forma (objeto, lista, booleano) NAO e um id:
 * `String({})` daria "[object Object]", que passaria como id lido. Quem LE o
 * id (a consulta, a busca por referencia) exige esta forma.
 */
export function idLegivel(valor: unknown): string | null {
  if (typeof valor === 'string') return texto(valor);
  return typeof valor === 'number' && Number.isSafeInteger(valor)
    ? String(valor)
    : null;
}

/**
 * HA UM `id` no corpo? A mesma regra de sempre de `exigeCorpo` (antes
 * `texto(String(id ?? ''))`), sem a conversao de objeto em texto: ausente,
 * nulo, texto em branco e lista vazia nao sao id; o resto e, e quem confere o
 * id depois (a identidade do estorno, `idLegivel` na consulta) decide se ele
 * se le. Assim o recibo de estorno com id objeto continua reprovado pela
 * conferencia dele (`MERCADOPAGO_REFUND_MISMATCH`), como o contrato prova.
 */
function temId(valor: unknown): boolean {
  if (valor === undefined || valor === null) return false;
  if (typeof valor === 'string') return valor.trim() !== '';
  if (Array.isArray(valor)) return valor.length > 0;
  return true;
}

function paymentIdentifier(value: unknown): string | null {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) return value;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : null;
}

function exactAmount(value: unknown, amountCents: number): boolean {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isSafeInteger(amountCents) &&
    amountCents > 0 &&
    value === Number((amountCents / 100).toFixed(2))
  );
}

/**
 * FALHA FECHADA em corpo ilegivel — a licao que o PagBank ja cobrou uma vez.
 *
 * Um 200 com HTML de gateway na frente, ou um envelope de schema novo, NAO e
 * prova de "nao pago". Tratar lixo como nao-pago ja marcou cobranca vencida
 * como EXPIRED com dinheiro dentro do provedor. Sem `id` legivel, a resposta e
 * recusada como erro RETENTAVEL e a cobranca continua viva.
 */
export function exigeCorpo(
  response: HttpResponse,
  code: string,
): Record<string, unknown> {
  const corpo = objeto(response.body);
  if (!corpo || !temId(corpo.id)) {
    throw new IntegrationAdapterError(
      code,
      'Resposta do provedor fora do contrato.',
      true,
    );
  }
  return corpo;
}

/**
 * A IDENTIDADE DO PAGAMENTO DE UMA ORDER (maquininha com tela, API de Orders).
 *
 * O Pix e o cartao online gravam o NOSSO id em `external_reference` do proprio
 * pagamento, e a consulta confere a igualdade. O pagamento que nasce de uma
 * order pode NAO herdar a referencia (NAO MEDIDO; caso no PK-01): ela mora na
 * order, nao no `/v1/payments`. Por isso este modo, com `referenceId: null`,
 * SO serve ao trilho de Orders, e SO depois de o `GET /v1/orders/{id}` ter
 * provado que o `reference_id` da order desta linha e este pagamento:
 *  - `external_reference` vazio passa (a ligacao ja foi provada pela order);
 *  - `external_reference` presente e diferente do `chargeId` REPROVA;
 *  - conta (`collector_id`), `live_mode`, moeda, captura e valor exato
 *    continuam conferidos, como no modo de sempre.
 *
 * Se o PK-01 medir que o pagamento herda a referencia, o trilho passa a mandar
 * `referenceId: chargeId` e este modo fica sem chamador (apagar no mesmo PR).
 */
export interface OrdersPaymentIdentity {
  referenceId: null;
  /** O id da `PaymentCharge`: o que a referencia, se vier, tem de ser. */
  chargeId: string;
  amountCents: number;
}

export type MercadoPagoPaymentIdentity =
  PixOnlineChargeIdentity | OrdersPaymentIdentity;

/**
 * O retrato do cartao relido na liquidacao da order: o tipo REAL do pagamento
 * (decide o lancamento, S60), a autorizacao e a referencia da credenciadora
 * (dados da nota). So vem no modo Orders; o Pix nunca o recebe.
 */
export type MercadoPagoTerminalCard = {
  paymentTypeId: string | null;
  paymentMethodId: string | null;
  authorizationCode: string | null;
  acquirerReference: string | null;
  last4: string | null;
  installments: number | null;
};

export type MercadoPagoPaymentStatus = PixOnlineChargeStatus & {
  terminalCard?: MercadoPagoTerminalCard;
};

/** Vocabulario curto do provedor (`debit_card`, `debvisa`). */
function vocabulo(valor: unknown): string | null {
  const bruto = texto(valor);
  return bruto && /^[a-z0-9_]{1,32}$/.test(bruto) ? bruto : null;
}

/** Codigo curto e imprimivel (autorizacao, referencia da credenciadora). */
function codigoCurto(valor: unknown): string | null {
  const bruto =
    typeof valor === 'number' && Number.isSafeInteger(valor)
      ? String(valor)
      : texto(valor);
  return bruto && /^[A-Za-z0-9_-]{1,64}$/.test(bruto) ? bruto : null;
}

function cartaoDoPagamento(
  corpo: Record<string, unknown>,
): MercadoPagoTerminalCard {
  const cartao = objeto(corpo.card);
  const ultimos = texto(cartao?.last_four_digits);
  const parcelas = corpo.installments;
  return {
    paymentTypeId: vocabulo(corpo.payment_type_id),
    paymentMethodId: vocabulo(corpo.payment_method_id),
    authorizationCode: codigoCurto(corpo.authorization_code),
    acquirerReference: codigoCurto(
      objeto(corpo.transaction_details)?.acquirer_reference,
    ),
    last4: ultimos && /^[0-9]{4}$/.test(ultimos) ? ultimos : null,
    installments:
      typeof parcelas === 'number' &&
      Number.isInteger(parcelas) &&
      parcelas >= 1 &&
      parcelas <= 48
        ? parcelas
        : null,
  };
}

/** A referencia do pagamento confere com a identidade pedida? */
function referenciaConfere(
  corpo: Record<string, unknown>,
  expected: MercadoPagoPaymentIdentity,
): boolean {
  if (expected.referenceId !== null) {
    return corpo.external_reference === expected.referenceId;
  }
  const referencia = corpo.external_reference;
  if (referencia === undefined || referencia === null || referencia === '') {
    return true;
  }
  return referencia === expected.chargeId;
}

/**
 * O codigo da recusa de identidade da consulta (`consultCharge` com
 * `expected`): conta, ambiente, moeda, referencia, captura ou valor nao
 * conferem. Exportado porque a liquidacao da maquininha com tela o separa de
 * "provedor fora" (POST_BLOCKED `TERMINAL_PAYMENT_UNVERIFIED`); o nome ficou
 * do estorno, o primeiro a usar a conferencia.
 */
export const MERCADOPAGO_PAYMENT_UNVERIFIED =
  'MERCADOPAGO_REFUND_PAYMENT_UNVERIFIED';

export class MercadoPagoPixClient implements PixOnlineProvider {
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

  /**
   * Cabecalhos. Metodo PRIVADO e sem retorno guardado: o token so existe
   * dentro do objeto que vai para o transporte, e nunca em campo de instancia
   * que um `JSON.stringify(this)` de log alcancaria.
   */
  private headers(idempotencyKey?: string): Record<string, string> {
    return {
      Authorization: `Bearer ${this.credential.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    };
  }

  async createPixCharge(input: PixOnlineChargeInput): Promise<PixOnlineCharge> {
    const response = await this.http.request({
      method: 'POST',
      url: `${BASE_URL}/v1/payments`,
      headers: this.headers(input.idempotencyKey),
      body: JSON.stringify({
        transaction_amount: centavosParaReais(input.amountCents),
        description: 'Pedido',
        payment_method_id: 'pix',
        external_reference: input.referenceId,
        date_of_expiration: input.expiresAtIso,
        // Por PAGAMENTO, e nao do painel: a cobranca carrega para onde avisar.
        // Confirmado gravado na medicao de 25/08/2026.
        notification_url: this.credential.notificationUrl,
        payer: {
          email: 'pagador@mawall.com.br',
          first_name: (input.payerName?.trim() || 'Cliente').slice(0, 60),
        },
      }),
    });

    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CHARGE_FAILED', response);
    }
    const corpo = exigeCorpo(response, 'MERCADOPAGO_CHARGE_MALFORMED');

    const interacao = objeto(corpo.point_of_interaction);
    const dados = objeto(interacao?.transaction_data);
    const imagem = texto(dados?.qr_code_base64);

    /*
     * O accountRef vem da RESPOSTA e nao da credencial guardada.
     *
     * Se um dia a credencial de uma filial for trocada pela de outra — erro de
     * migracao, vinculo refeito no lugar errado, copia-e-cola no cofre — o
     * campo guardado continuaria dizendo o que esperavamos, enquanto o
     * dinheiro iria para outro lugar. `collector_id` e o provedor dizendo de
     * QUEM e a conta que acabou de receber a cobranca. Quem confere, confere
     * contra a resposta.
     */
    const collector = corpo.collector_id;
    const contaQueRecebeu =
      typeof collector === 'number' || typeof collector === 'string'
        ? String(collector)
        : null;
    if (!contaQueRecebeu) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CHARGE_WITHOUT_COLLECTOR',
        'Provedor nao informou a conta que recebe.',
        true,
      );
    }

    return {
      providerChargeId: String(corpo.id),
      qrText: texto(dados?.qr_code),
      qrImageUrl: imagem ? `data:image/png;base64,${imagem}` : null,
      status: texto(corpo.status) ?? 'pending',
      expiresAtIso: texto(corpo.date_of_expiration),
      accountRef: contaQueRecebeu,
    };
  }

  async consultCharge(
    providerChargeId: string,
    expected?: MercadoPagoPaymentIdentity,
  ): Promise<MercadoPagoPaymentStatus> {
    const response = await this.http.request({
      method: 'GET',
      url: `${BASE_URL}/v1/payments/${encodeURIComponent(providerChargeId)}`,
      headers: this.headers(),
    });

    if (response.status === 404) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CHARGE_NOT_FOUND',
        'Cobranca inexistente no provedor.',
        false,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CONSULT_FAILED', response);
    }
    const corpo = exigeCorpo(response, 'MERCADOPAGO_CONSULT_MALFORMED');
    // A consulta LE o id: objeto, lista ou booleano no lugar dele e corpo fora
    // do contrato (retentavel), e nunca um pagamento lido.
    if (!idLegivel(corpo.id)) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CONSULT_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }

    // O worker de estorno tambem consulta cartoes por este adapter. Uma
    // resposta de outra conta/ambiente/reserva jamais autoriza devolver ou
    // compensar dinheiro, mesmo que o status e o valor parecam corretos.
    if (
      expected &&
      (paymentIdentifier(corpo.id) !== providerChargeId ||
        paymentIdentifier(corpo.collector_id) !== this.credential.accountRef ||
        corpo.live_mode !== (this.environment === 'production') ||
        corpo.currency_id !== 'BRL' ||
        !referenciaConfere(corpo, expected) ||
        (corpo.status === STATUS_PAGO &&
          corpo.status_detail === DETALHE_CREDITADO &&
          corpo.captured !== undefined &&
          corpo.captured !== true) ||
        !exactAmount(corpo.transaction_amount, expected.amountCents) ||
        (STATUS_ESTORNADO.has(texto(corpo.status) ?? '') &&
          !exactAmount(
            corpo.transaction_amount_refunded,
            expected.amountCents,
          )))
    ) {
      throw new IntegrationAdapterError(
        MERCADOPAGO_PAYMENT_UNVERIFIED,
        'Nao foi possivel confirmar o pagamento a estornar.',
        true,
      );
    }

    const status = texto(corpo.status) ?? '';
    const detalhe = texto(corpo.status_detail) ?? '';
    const pago = status === STATUS_PAGO && detalhe === DETALHE_CREDITADO;
    const id = String(corpo.id);

    return {
      providerChargeId: id,
      paid: pago,
      providerStatus: detalhe ? `${status}/${detalhe}` : status,
      // No MP pagamento e uma entidade so: o que se estorna e o proprio
      // pagamento. Sem o par pedido/cobranca do PagBank, o id se repete.
      refundableChargeId: pago ? id : null,
      refundedChargeId: STATUS_ESTORNADO.has(status) ? id : null,
      // `transaction_amount_refunded` e o proprio provedor dizendo quanto ja
      // devolveu. Ele existe mesmo em estorno PARCIAL, entao serve tanto para
      // conferir por centavo quanto para saber que ainda ha saldo a devolver.
      refundedCents: reaisParaCentavos(corpo.transaction_amount_refunded),
      // Devolucao em andamento ou parcial: o worker nunca manda outra por cima.
      providerRefundCount: devolucoesListadas(corpo),
      // O executor de estorno de cartao tambem usa esta consulta. Autorizado
      // sem captura permanece sem desfecho financeiro por este caminho.
      authorizedChargeId: null,
      paidCents: pago ? reaisParaCentavos(corpo.transaction_amount) : null,
      feeCents: pago ? somaDasTaxas(corpo) : null,
      settlementDateIso: pago ? texto(corpo.money_release_date) : null,
      dispute: disputaDoStatus(status),
      // So o modo Orders rele o cartao: o Pix continua com o retrato de sempre.
      ...(expected && expected.referenceId === null
        ? { terminalCard: cartaoDoPagamento(corpo) }
        : {}),
    };
  }

  /**
   * O CHARGEBACK APONTA PARA OS PAGAMENTOS — `GET /v1/chargebacks/{id}`.
   *
   * O topico de chargebacks do webhook entrega o id do CHARGEBACK, e a
   * cobranca so e encontravel pelo id do PAGAMENTO. Esta consulta faz a
   * traducao e nada mais: o estado da cobranca continua sendo decidido pela
   * reconsulta do pagamento, o mesmo caminho do topico `payment`.
   *
   * O UNICO CAMPO LIDO e `payments` (lista de ids, que o provedor manda como
   * numero). Valor, cobertura, prazo de documentacao e o resto sao tratados
   * como opcionais e ignorados: nao ha formato medido para eles em 02/09/2026,
   * e inventar uma leitura de "prazo" que estivesse errada seria pior do que
   * mandar o dono ler o painel do provedor — que e o que o runbook faz.
   *
   * 404 E RESPOSTA BOA (o provedor nao conhece o id) e vira `null`: o webhook
   * responde 200 e nao entra em reentrega perpetua por um id que nunca vai
   * existir. Falha de transporte e corpo fora do contrato LANCAM, para a
   * reentrega acontecer em vez de o aviso morrer em silencio.
   */
  async findChargeback(
    chargebackId: string,
  ): Promise<ProviderChargebackNotice | null> {
    const response = await this.http.request({
      method: 'GET',
      url: `${BASE_URL}/v1/chargebacks/${encodeURIComponent(chargebackId)}`,
      // Sem X-Idempotency-Key, pelo mesmo motivo da consulta do pagamento: a
      // chave pertence a CRIACAO, e aqui queremos o estado de agora.
      headers: {
        Authorization: `Bearer ${this.credential.accessToken}`,
        Accept: 'application/json',
      },
    });
    if (response.status === 404) return null;
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_CHARGEBACK_CONSULT_FAILED', response);
    }
    const corpo = objeto(response.body);
    const pagamentos =
      corpo && Array.isArray(corpo.payments) ? corpo.payments : null;
    if (!pagamentos) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_CHARGEBACK_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }
    const paymentIds = pagamentos
      .map((item) =>
        typeof item === 'number' || typeof item === 'string'
          ? String(item).trim()
          : '',
      )
      .filter((id) => id.length > 0);
    const idDoProvedor = corpo?.id;
    return {
      chargebackId:
        typeof idDoProvedor === 'string' || typeof idDoProvedor === 'number'
          ? String(idDoProvedor)
          : chargebackId,
      paymentIds,
    };
  }

  /**
   * A BUSCA POR REFERENCIA — `GET /v1/payments/search?external_reference=...`,
   * o MESMO endpoint e a mesma doutrina do cliente de cartao
   * (`mercadopago-card.client.ts`), porque no Mercado Pago pagamento e uma
   * entidade so e a busca nao distingue trilho.
   *
   * O caso que isto salva: `createPixCharge` lancou do NOSSO lado (credencial
   * trocada, 4xx, timeout no meio do envio) e a linha ficou `PENDING` sem
   * `providerChargeId` — invisivel para `consultCharge`, com o ticket do
   * pedido retido junto. A chave e o nosso proprio id: toda cobranca sai com
   * `external_reference = charge.id`.
   *
   * `null` NAO E FALHA: o provedor nao conhece a referencia, a criacao
   * realmente nao chegou, e a linha pode expirar localmente sem dinheiro
   * preso. Corpo ilegivel (200 com HTML de gateway, envelope de schema novo)
   * LANCA como erro retentavel — nunca vira `null`, que a varredura leria como
   * "pode deixar expirar".
   *
   * MAIS DE UM RESULTADO nao acontece por construcao (a referencia e o id
   * unico da nossa cobranca); se acontecer, o APROVADO decide — entre dois
   * retratos do mesmo pedido, o que tem dinheiro e o que importa.
   */
  async findChargeByReference(
    externalReference: string,
  ): Promise<{ providerChargeId: string } | null> {
    const response = await this.http.request({
      method: 'GET',
      url:
        `${BASE_URL}/v1/payments/search?external_reference=` +
        encodeURIComponent(externalReference),
      // Sem X-Idempotency-Key: a chave pertence a CRIACAO, e reaproveita-la
      // numa consulta pediria a resposta gravada em vez do estado de agora.
      headers: {
        Authorization: `Bearer ${this.credential.accessToken}`,
        Accept: 'application/json',
      },
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_SEARCH_FAILED', response);
    }
    const corpo = objeto(response.body);
    const resultados =
      corpo && Array.isArray(corpo.results) ? corpo.results : null;
    if (!resultados) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_SEARCH_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }
    if (resultados.length === 0) return null;

    const objetos = resultados
      .map((item) => objeto(item))
      .filter((item): item is Record<string, unknown> => item !== null);
    const aprovado = objetos.find(
      (item) =>
        texto(item.status) === STATUS_PAGO &&
        texto(item.status_detail) === DETALHE_CREDITADO,
    );
    const escolhido = aprovado ?? objetos[0];
    const id = escolhido ? idLegivel(escolhido.id) : null;
    if (!id) {
      // Ha resultado e nenhum id se le (item que nao e objeto, como `[null]`,
      // ou id ilegivel): nunca "nao achou" (que deixa a linha expirar
      // localmente com o dinheiro do lado de la). Corpo fora do contrato,
      // retentavel, como a lista ausente acima.
      throw new IntegrationAdapterError(
        'MERCADOPAGO_SEARCH_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }
    return { providerChargeId: id };
  }

  /**
   * A MESMA BUSCA, SEM ESCOLHER — para quem precisa afirmar "nunca foi
   * cobrado" ou "ja foi devolvido" (a disposicao dos estornos mortos).
   *
   * `complete` exige o `paging.total` do provedor igual ao numero de itens
   * lidos e todos com id legivel. Lista truncada, paginacao ausente ou id
   * ilegivel NAO viram "nada encontrado": viram `complete=false`, que quem
   * classifica le como duvida. Somente GET, sem chave de idempotencia.
   */
  async listChargesByReference(
    externalReference: string,
  ): Promise<ProviderReferenceSearch> {
    const response = await this.http.request({
      method: 'GET',
      url:
        `${BASE_URL}/v1/payments/search?external_reference=` +
        encodeURIComponent(externalReference),
      headers: {
        Authorization: `Bearer ${this.credential.accessToken}`,
        Accept: 'application/json',
      },
    });
    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_SEARCH_FAILED', response);
    }
    const corpo = objeto(response.body);
    const resultados =
      corpo && Array.isArray(corpo.results) ? corpo.results : null;
    if (!resultados) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_SEARCH_MALFORMED',
        'Resposta do provedor fora do contrato.',
        true,
      );
    }
    const ids = resultados.map((item) => paymentIdentifier(objeto(item)?.id));
    const total = objeto(corpo?.paging)?.total;
    const legiveis = ids.filter((id): id is string => id !== null);
    return {
      complete:
        typeof total === 'number' &&
        total === resultados.length &&
        legiveis.length === resultados.length,
      providerChargeIds: [...new Set(legiveis)],
    };
  }

  async refundPixCharge(input: PixOnlineRefundInput): Promise<PixOnlineRefund> {
    const response = await this.http.request({
      method: 'POST',
      url: `${BASE_URL}/v1/payments/${encodeURIComponent(
        input.refundableChargeId,
      )}/refunds`,
      headers: this.headers(input.idempotencyKey),
      body: JSON.stringify({ amount: centavosParaReais(input.amountCents) }),
    });

    if (response.status < 200 || response.status >= 300) {
      throw this.recusa('MERCADOPAGO_REFUND_FAILED', response);
    }
    const corpo = exigeCorpo(response, 'MERCADOPAGO_REFUND_MALFORMED');

    /*
     * O COMPROVANTE E VALIDADO POR CENTAVO.
     *
     * Aceitar o 200 como prova permitiria que a resposta cacheada de uma
     * tentativa com OUTRO valor virasse comprovante deste estorno. O que volta
     * no razao e o que o provedor CONFIRMA ter devolvido, e se os dois numeros
     * discordam ninguem escreve nada: alguem olha.
     */
    if (
      !paymentIdentifier(corpo.id) ||
      paymentIdentifier(corpo.payment_id) !== input.refundableChargeId ||
      !exactAmount(corpo.amount, input.amountCents)
    ) {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_REFUND_MISMATCH',
        'Comprovante do estorno difere do pagamento ou valor pedido.',
        true,
      );
    }
    // HTTP 2xx confirma recebimento da solicitacao, nao sua conclusao.
    // Pendencia/corpo incompleto preserva o intent para reconsulta com a
    // MESMA chave de idempotencia, sem compensar o livro antecipadamente.
    if (corpo.status !== 'approved') {
      throw new IntegrationAdapterError(
        'MERCADOPAGO_REFUND_NOT_CONFIRMED',
        'O provedor ainda nao confirmou a devolucao.',
        true,
      );
    }

    return {
      providerRefundId: String(corpo.id),
      status: 'approved',
      refundedCents: input.amountCents,
    };
  }

  /**
   * Traduz a recusa do provedor SEM ecoar o corpo.
   *
   * Corpo de erro de gateway de pagamento carrega dado do pagador e, em alguns
   * casos, eco de cabecalho. Sobe o codigo e a classificacao; o detalhe fica no
   * provedor, onde ja esta.
   */
  private recusa(
    code: string,
    response: HttpResponse,
  ): IntegrationAdapterError {
    if (
      code === 'MERCADOPAGO_CHARGE_FAILED' &&
      isMercadoPagoAccountMismatch(response)
    ) {
      return new PaymentAccountMismatchError();
    }
    const retentavel = response.status >= 500 || response.status === 429;
    const corpo = objeto(response.body);
    const mpCode = corpo ? texto(corpo.error) : null;

    /*
     * 401 tem tratamento proprio: nao e "provedor fora do ar", e o lojista
     * tendo revogado a autorizacao no painel dele. Retentar nao resolve e
     * marcar a filial como quebrada assusta a toa — o certo e mandar refazer o
     * vinculo, que e um clique.
     */
    if (response.status === 401 || response.status === 403) {
      return Object.assign(pixOnlineUnavailable('ACCOUNT_REVOKED'), {
        code,
        retryable: false,
      }) as unknown as IntegrationAdapterError;
    }

    const error = new IntegrationAdapterError(
      code,
      `Provedor recusou com HTTP ${response.status}${
        mpCode ? ` (${mpCode})` : ''
      }.`,
      retentavel,
    );
    error.providerCauses = mercadoPagoErrorCauses(corpo);
    return error;
  }
}
