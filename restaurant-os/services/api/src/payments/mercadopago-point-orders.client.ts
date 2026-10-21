/**
 * ADAPTER DA API DE ORDERS — a maquininha com tela, pela conta do lojista.
 *
 * O legado (`mercadopago-point.client.ts`, `payment-intents`) FICA como esta e
 * continua servindo quem tem `PaymentTerminal.apiVersion = LEGACY`. Este arquivo
 * e o trilho novo, escolhido por aparelho, e nao compartilha mapeamento com o
 * antigo: a unidade do valor se inverte (centavos inteiros la, reais em texto
 * aqui), o vocabulario de estado e outro e o cancelamento ganhou o 202.
 *
 * Mesma credencial por filial dos outros adapters do modulo, e pelo mesmo
 * motivo: a maquininha pertence a quem RECEBE. Nao ha `this.config` aqui.
 *
 * ---------------------------------------------------------------------------
 * O CORPO CANONICO, dito antes de qualquer outra coisa.
 *
 * `X-Idempotency-Key` e o id da cobranca. O provedor devolve a order JA CRIADA
 * quando a mesma chave chega com o mesmo corpo, e responde
 * `409 idempotency_key_already_used` quando a chave chega com corpo DIFERENTE.
 * A resposta perdida (S26) so se recupera repetindo o POST, entao o corpo tem
 * de ser o mesmo byte a byte em toda repeticao: chaves em ordem fixa, sem
 * campo que dependa de relogio ou de sorteio. `buildPointOrderBody` e pura por
 * isso, e a prova e byte a byte.
 *
 * Pura nao basta: as ENTRADAS tambem nao podem mudar entre tentativas. O nome
 * da filial, o codigo da mesa, `printOnTerminal` e `family` vivem em cadastros
 * que mudam (o PATCH de Configuracoes muda os dois ultimos), e por isso o
 * contrato de `CreatePointOrder` exige que quem chama os congele na reserva e
 * os releia da linha a cada repeticao, inclusive `platform_id`. O fallback da
 * configuracao abaixo so atende chamadores antigos sem snapshot; o nucleo
 * Orders passa o valor congelado explicitamente, mesmo quando ele e nulo.
 * ---------------------------------------------------------------------------
 *
 * O QUE FOI MEDIDO: nada contra o provedor. O mapeamento segue a referencia
 * publicada (lida em 15/10/2026, `docs/design/maquininha/mapas/orders-api.md`);
 * o formato do CORPO DE ERRO nao e documentado, entao o codigo e procurado nos
 * formatos conhecidos do Mercado Pago e, sem ele, o status decide. Os goldens
 * em `test/fixtures/providers/mercadopago-orders/` vieram da documentacao e sao
 * regravados pelo simulador no PK-01/PK-21.
 *
 * O token nunca entra em mensagem de erro; o corpo do provedor nunca e ecoado
 * (carrega dado do pagador): so o codigo sanitizado. Comentario sem acento de
 * proposito (catraca de i18n).
 */

import {
  requestNeverDispatched,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  lerPagamentoDeMaquininha,
  type CardMachinePayment,
} from './mercadopago-card-machine.client';
import {
  objeto,
  texto,
  type MercadoPagoCredential,
} from './mercadopago.client';
import type { PixOnlineEnvironment } from './pix-online-provider.port';
import { centsToReaisString, reaisStringToCents } from './point-orders.money';
import {
  POINT_ORDER_STATUSES,
  PointOrderError,
  type CreatePointOrder,
  type EnsurePos,
  type EnsureStore,
  type PointCancelOutcome,
  type PointOperatingMode,
  type PointOrderErrorKind,
  type PointOrderSnapshot,
  type PointOrderStatus,
  type PointOrdersProvider,
  type PointOrderTarget,
  type PointPaymentHit,
  type PointRefundOutcome,
  type PointSimulatedEvent,
  type PointTerminalFamily,
  type PointTerminalRow,
} from './point-orders.port';

const BASE_URL = 'https://api.mercadopago.com';
const ORDERS = `${BASE_URL}/v1/orders`;
const TERMINAIS = `${BASE_URL}/terminals/v1`;

/**
 * O prazo PADRAO da order no provedor, o da cobranca na mao: o MESMO prazo
 * local de hoje (5 min, `payment-charges.service.ts`). Com os dois iguais, o
 * aparelho e a linha morrem juntos, e uma order nunca fica acesa depois que o
 * MaWall desistiu dela. A fila manda o seu (`PT15M`, D-23) por
 * `CreatePointOrder.expiration`, e a regra e a mesma: o prazo local da linha e
 * o que vai no corpo. Entra no corpo canonico, entao vem congelado da reserva.
 */
export const POINT_ORDER_EXPIRATION = 'PT5M';

/**
 * O que a referencia aceita em `expiration_time`: de `PT30S` a `PT3H` (mapa
 * orders-api). Fora disso o provedor responderia `400` e a chave de
 * idempotencia ficaria gasta com um corpo errado.
 */
const PRAZO_MIN_MS = 30_000;
const PRAZO_MAX_MS = 3 * 3_600_000;

/**
 * A grafia aceita do prazo: so horas, minutos e segundos, cada um sem zero a
 * esquerda e nunca zerado. "PT15M" e "PT1H30M" passam; "PT015M", "PT0H15M" e
 * "PT15m" nao. Uma grafia so por prazo e o que impede duas tentativas da mesma
 * cobranca de mandarem o mesmo prazo escrito de dois jeitos.
 */
const PRAZO =
  /^PT(?=[0-9])(?:[1-9][0-9]*H)?(?:[1-9][0-9]*M)?(?:[1-9][0-9]*S)?$/;

/** O teto de negocio, o mesmo do CHECK `PaymentCharge_amount_money01`. */
export const POINT_ORDER_MAX_CENTS = 100_000_000;

/**
 * A referencia limita `description` a 150 caracteres, sem dizer em que unidade
 * (NAO MEDIDO; caso no PK-01). A conta e em unidades UTF-16 (`.length`), a
 * mais conservadora entre ponto de codigo e UTF-16: um emoji vale dois.
 */
const DESCRICAO_MAX = 150;

/** O provedor devolve no maximo 50 terminais por pagina. */
export const TERMINAIS_POR_PAGINA = 50;

/** Teto de paginas de `listarTodosOsTerminais`: 1.000 aparelhos numa conta. */
const PAGINAS_MAX = 20;

/** O que vai em `external_reference`: ate 64, letras, numeros, `-` e `_`. */
const REFERENCIA = /^[A-Za-z0-9_-]{1,64}$/;

/** `TIPO__SERIAL`, como a listagem devolve. */
const TERMINAL = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Id de order nos caminhos. A referencia diz `ORD` + 26, e o adapter NAO recusa
 * outro comprimento ao LER (recusar faria uma order viva no aparelho virar
 * "sem resposta"); so recusa o que nao cabe num caminho de URL.
 */
const ID_DA_ORDER = /^[A-Za-z0-9_-]{1,64}$/;

/** Codigo de erro do provedor que pode ir para log e mensagem. */
const CODIGO_SANITIZADO = /^[A-Za-z0-9_]{1,80}$/;

/**
 * A chamada que recebeu a recusa. O mesmo codigo generico quer dizer coisas
 * diferentes em rotas diferentes (`conflict` no caixa e "a mesma chave esta em
 * voo"; numa order nao ha nada documentado com esse nome), e o mesmo status sem
 * codigo tambem (403 ao criar e "aparelho de outra conta"; no setup e
 * configuracao).
 */
export type RotaDaRecusa =
  | 'criar'
  | 'consultar'
  | 'cancelar'
  | 'estornar'
  | 'terminais'
  | 'setup'
  | 'loja'
  | 'caixa'
  | 'busca'
  | 'simular';

/**
 * O CODIGO DECIDE ANTES DO STATUS. A mesma resposta 409 e "aparelho ocupado",
 * "chave reusada" ou "nao da para cancelar", e cada uma tem saida diferente.
 * Codigo que nao esta aqui (nem em `KIND_POR_CODIGO_DA_ROTA`) cai na regra por
 * status de `classificarRecusa`.
 *
 * So entram codigos ESPECIFICOS, que a referencia lista para a API de Orders e
 * suas vizinhas. Nome de status HTTP usado como codigo (`conflict`,
 * `unprocessable_entity`, `bad_request`) nao entra aqui: nas APIs classicas do
 * Mercado Pago o campo `error` traz exatamente esse nome, e o formato do corpo
 * de erro das Orders NAO FOI MEDIDO. Valendo para toda rota, um `409` qualquer
 * com `error: conflict` viraria "repita" no lugar de "aparelho ocupado".
 */
const KIND_POR_CODIGO: ReadonlyMap<string, PointOrderErrorKind> = new Map(
  Object.entries({
    already_queued_order_for_terminal: 'BUSY_EXTERNAL',
    forbidden_checking_terminal_owner: 'OTHER_OWNER',
    unauthorized: 'REVOKED',
    user_not_authorized: 'REVOKED',
    minimum_amount_not_met: 'MIN_AMOUNT',
    invalid_installments_cost_config: 'INSTALLMENTS',
    invalid_default_installments: 'INSTALLMENTS',
    invalid_installments_cost_single: 'INSTALLMENTS',
    invalid_payment_method_for_installments: 'INSTALLMENTS',
    missing_installments_cost: 'INSTALLMENTS',
    idempotency_key_already_used: 'IDEMPOTENCY_CONFLICT',
    order_not_found: 'NOT_FOUND',
    transaction_not_found: 'NOT_FOUND',
    store_not_found: 'NOT_FOUND',
    cannot_cancel_order: 'CANNOT_CANCEL',
    // "Tente de novo": o efeito do outro lado e desconhecido.
    idempotency_validation_failed: 'TRANSIENT',
    internal_error: 'TRANSIENT',
    internal_server_error: 'TRANSIENT',
    internal_error_check_store_owner: 'TRANSIENT',
    // Configuracao que a tela de cobranca nao conserta; o pareamento le o
    // `providerCode` para dizer o que fazer.
    store_pos_not_found: 'REJECTED',
    terminal_not_allowed_action: 'REJECTED',
    unsupported_site: 'REJECTED',
    pos_already_exists: 'REJECTED',
    partial_refund_forbidden_with_tips: 'REJECTED',
    // O 403 de POLITICA das APIs classicas (token ou aplicacao sem permissao),
    // que nao diz nada do dono do aparelho. Sem esta linha, um 403 dele ao
    // criar cairia em OTHER_OWNER e a transicao 9 tiraria de servico um
    // aparelho que e desta conta. Se as Orders o devolvem assim NAO FOI
    // MEDIDO (caso no PK-01); a linha so protege.
    pa_unauthorized_result_from_policies: 'REJECTED',
  } satisfies Record<string, PointOrderErrorKind>),
);

/**
 * Os codigos que so valem numa rota, consultados ANTES da tabela geral.
 *
 * `POST /v2/pos` (criar o caixa, referencia R8): `409 conflict` e "a mesma
 * chave esta em voo noutra chamada; espere e repita igual", e o `422
 * unprocessable_entity` e o token que nao resolve um usuario ativo (a conta
 * perdeu o vinculo). Fora do caixa os dois nomes nao dizem nada e caem no
 * status.
 */
const KIND_POR_CODIGO_DA_ROTA: Readonly<
  Partial<Record<RotaDaRecusa, ReadonlyMap<string, PointOrderErrorKind>>>
> = Object.freeze({
  caixa: new Map<string, PointOrderErrorKind>([
    ['conflict', 'TRANSIENT'],
    ['unprocessable_entity', 'REVOKED'],
  ]),
});

const ESTADOS: ReadonlySet<string> = new Set(POINT_ORDER_STATUSES);

/*
 * `Map`, e nao objeto literal, nas duas tabelas que recebem texto do provedor:
 * um codigo como "constructor" acharia a funcao do prototipo num objeto.
 */
const MODOS: ReadonlyMap<string, PointOperatingMode> = new Map([
  ['PDV', 'PDV'],
  ['STANDALONE', 'STANDALONE'],
  ['UNDEFINED', 'UNDEFINED'],
]);

// ---------------------------------------------------------------------------
// O corpo canonico.
// ---------------------------------------------------------------------------

/** A cobranca, so com o que entra no corpo. */
export type PointOrderCharge = Pick<
  CreatePointOrder,
  'amountCents' | 'kind' | 'installments' | 'description' | 'expiration'
> & { id: string };

/** O aparelho, so com o que entra no corpo. */
export type PointOrderDevice = {
  deviceId: string;
  family: PointTerminalFamily | null;
  printOnTerminal: boolean;
};

function recusaAntesDaRede(): PointOrderError {
  return new PointOrderError('REJECTED', {
    origin: 'PREFLIGHT',
    neverDispatched: true,
  });
}

/** Um rotulo de tela sem controle, sem quebra e sem espaco repetido. */
function rotulo(valor: string): string {
  return Array.from(valor, (caractere) => {
    const ponto = caractere.codePointAt(0) ?? 0;
    return ponto < 0x20 || ponto === 0x7f ? ' ' : caractere;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Codigo de mesa que pode ir para o extrato: curto, com algum digito, sem
 * espaco. "12", "A3", "VIP-2" passam; "Joao", "Mesa do Joao" ou um apelido
 * longo nao, e a descricao sai so com "Mesa".
 */
const CODIGO_DE_MESA = /^(?=[A-Za-z-]*[0-9])[A-Za-z0-9-]{1,8}$/;

/** O alvo em texto: "Mesa 12", "Mesa", "Conta 7F3C2A". Nunca um nome. */
function rotuloDoAlvo(alvo: PointOrderTarget): string {
  switch (alvo.kind) {
    case 'TABLE': {
      const codigo = rotulo(alvo.code);
      return CODIGO_DE_MESA.test(codigo) ? `Mesa ${codigo}` : 'Mesa';
    }
    case 'BILL': {
      const curto = alvo.billId
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 6)
        .toUpperCase();
      return curto ? `Conta ${curto}` : 'Conta';
    }
    default:
      // Alvo fora do tipo (so chega aqui por `as`): recusa antes da rede em
      // vez de escrever "undefined" no extrato.
      throw recusaAntesDaRede();
  }
}

/**
 * "MaWall <filial> <mesa ou conta>", ate 150 unidades UTF-16 (ver
 * `DESCRICAO_MAX`). O corte anda por ponto de codigo, para um emoji nunca
 * partir ao meio, e para no primeiro que nao cabe. Quem encolhe e o nome da
 * filial: o alvo e curto (ASCII) e e o que identifica a cobranca no extrato. O
 * alvo e o tipo fechado `PointOrderTarget`: nao ha campo onde um nome de
 * cliente caiba.
 */
export function descricaoDaOrder(description: {
  branch: string;
  target: PointOrderTarget;
}): string {
  const alvo = rotuloDoAlvo(description.target);
  const folga = DESCRICAO_MAX - 'MaWall '.length - ` ${alvo}`.length;
  let filial = '';
  for (const caractere of rotulo(description.branch)) {
    if (filial.length + caractere.length > folga) break;
    filial += caractere;
  }
  filial = filial.trim();
  return ['MaWall', filial, alvo].filter((parte) => parte.length > 0).join(' ');
}

/**
 * O CORPO DA ORDER, puro e canonico: a mesma cobranca no mesmo aparelho gera a
 * mesma string em toda chamada. Devolve o TEXTO que vai para o fio, e nao um
 * objeto, para que ninguem o serialize de outro jeito no caminho.
 *
 * Regras de cada campo:
 *  - `expiration_time`: o `expiration` congelado da cobranca, ou
 *    `POINT_ORDER_EXPIRATION` quando ele nao vem (a cobranca na mao). Omitir e
 *    mandar `PT5M` dao o MESMO corpo;
 *  - `default_type` vai com `debit` (`debit_card`) e `credit` (`credit_card`):
 *    na cobranca na mao quem cobra ja escolheu, e o aparelho pula a escolha.
 *    Com `any` (so a fila, com a D-20) o `payment_method` inteiro fica de fora,
 *    e nao `{}`: a referencia descreve a AUSENCIA como "o cliente escolhe", e se
 *    o objeto vazio vale o mesmo NAO FOI MEDIDO. O lancamento nunca le este
 *    campo: le o tipo real do pagamento (S60);
 *  - `default_installments` e `installments_cost` so com credito parcelado
 *    (> 1) E aparelho `PRO`: so a Pro 2/3 pre-escolhe parcela, e mandar o campo
 *    para uma Smart nao ajuda e arrisca `400`. Na Smart o cliente escolhe as
 *    parcelas na maquininha;
 *  - `installments_cost` e `seller`: juros por conta do cliente mudariam o valor
 *    que ele aceita na maquininha para um numero diferente da comanda;
 *  - `integration_data` so com o `platform_id` do MaWall configurado.
 *
 * Entrada invalida e recusada AQUI, antes da rede (`REJECTED`, `PREFLIGHT`):
 * mandar e esperar o `400` gastaria a chave de idempotencia com um corpo
 * errado.
 */
export function buildPointOrderBody(
  charge: PointOrderCharge,
  device: PointOrderDevice,
  integration: { platformId: string | null } = { platformId: null },
): string {
  if (!REFERENCIA.test(charge.id) || !TERMINAL.test(device.deviceId)) {
    throw recusaAntesDaRede();
  }
  if (
    !Number.isInteger(charge.amountCents) ||
    charge.amountCents < 1 ||
    charge.amountCents > POINT_ORDER_MAX_CENTS
  ) {
    throw recusaAntesDaRede();
  }
  const parcelasValidas =
    charge.kind === 'debit' || charge.kind === 'any'
      ? charge.installments === 1
      : charge.kind === 'credit' &&
        Number.isInteger(charge.installments) &&
        charge.installments >= 1 &&
        charge.installments <= 12;
  if (!parcelasValidas) throw recusaAntesDaRede();

  const prazo = charge.expiration ?? POINT_ORDER_EXPIRATION;
  const prazoMs = PRAZO.test(prazo) ? duracao(prazo) : null;
  if (prazoMs === null || prazoMs < PRAZO_MIN_MS || prazoMs > PRAZO_MAX_MS) {
    throw recusaAntesDaRede();
  }

  // `any` nao pre-escolhe nada: sem tipo, sem parcela (o cliente escolhe as
  // duas no aparelho), e por isso sem `payment_method`.
  let pagamento: Record<string, string | number> | null = null;
  if (charge.kind === 'debit') pagamento = { default_type: 'debit_card' };
  if (charge.kind === 'credit') {
    pagamento = { default_type: 'credit_card' };
    if (charge.installments > 1 && device.family === 'PRO') {
      pagamento.default_installments = charge.installments;
      pagamento.installments_cost = 'seller';
    }
  }

  const platformId =
    integration.platformId && REFERENCIA.test(integration.platformId)
      ? integration.platformId
      : null;

  // A ORDEM DAS CHAVES E A DA ESPECIFICACAO (secao 6.1) e nao muda: e o que
  // torna o corpo comparavel byte a byte entre tentativas e versoes.
  return JSON.stringify({
    type: 'point',
    external_reference: charge.id,
    expiration_time: prazo,
    description: descricaoDaOrder(charge.description),
    transactions: {
      payments: [{ amount: centsToReaisString(charge.amountCents) }],
    },
    config: {
      point: {
        terminal_id: device.deviceId,
        print_on_terminal: device.printOnTerminal
          ? 'seller_ticket'
          : 'no_ticket',
      },
      ...(pagamento ? { payment_method: pagamento } : {}),
    },
    ...(platformId ? { integration_data: { platform_id: platformId } } : {}),
  });
}

/**
 * A chave do cancelamento, por TENTATIVA: `mw-cancel-<chargeId>-<n>`.
 *
 * Fixa por cobranca, o segundo cancelamento devolveria o veredito guardado do
 * primeiro (talvez um 202 de minutos atras) em vez do estado de agora (S48).
 */
export function chaveDeCancelamento(
  chargeId: string,
  tentativa: number,
): string {
  if (
    !REFERENCIA.test(chargeId) ||
    !Number.isInteger(tentativa) ||
    tentativa < 1
  ) {
    throw recusaAntesDaRede();
  }
  return `mw-cancel-${chargeId}-${tentativa}`;
}

// ---------------------------------------------------------------------------
// A leitura da order.
// ---------------------------------------------------------------------------

function foraDoContrato(): PointOrderError {
  return new PointOrderError('TRANSIENT', { origin: 'MALFORMED' });
}

/** Id numerico do `/v1/payments`. Texto ou numero; nunca zero ou negativo. */
function idDePagamento(valor: unknown): string | null {
  if (typeof valor === 'string' && /^[1-9][0-9]{0,30}$/.test(valor))
    return valor;
  return typeof valor === 'number' && Number.isSafeInteger(valor) && valor > 0
    ? String(valor)
    : null;
}

/** Ver `ultimosQuatro` em `mercadopago-card.client.ts`: mesma fronteira. */
function ultimosQuatro(valor: unknown): string | null {
  const bruto = texto(valor);
  return bruto && /^[0-9]{4}$/.test(bruto) ? bruto : null;
}

/** `visa`, `debit_card`, `canceled_on_terminal`: vocabulario curto do provedor. */
function vocabulo(valor: unknown): string | null {
  const bruto = texto(valor);
  return bruto && /^[a-z0-9_]{1,40}$/.test(bruto) ? bruto : null;
}

function parcelas(valor: unknown): number | null {
  return typeof valor === 'number' &&
    Number.isInteger(valor) &&
    valor >= 1 &&
    valor <= 48
    ? valor
    : null;
}

/**
 * `created_date` vem com NANOSSEGUNDOS (`...42.109320977Z`). O `Date` nao
 * promete ler mais de tres casas, entao a fracao e cortada em milissegundos
 * antes da leitura.
 */
function instante(valor: unknown): string | null {
  const bruto = texto(valor);
  if (!bruto) return null;
  const partes =
    /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]+))?(Z|[+-][0-9]{2}:[0-9]{2})$/.exec(
      bruto,
    );
  if (!partes) return null;
  const milis = (partes[2] ?? '').padEnd(3, '0').slice(0, 3);
  const tempo = Date.parse(`${partes[1]}.${milis}${partes[3]}`);
  return Number.isFinite(tempo) ? new Date(tempo).toISOString() : null;
}

/** `PT5M`, `PT1H15M`, `PT30S` em milissegundos. So horas, minutos e segundos. */
function duracao(valor: unknown): number | null {
  const bruto = texto(valor);
  if (!bruto) return null;
  const partes =
    /^PT(?:([0-9]{1,3})H)?(?:([0-9]{1,4})M)?(?:([0-9]{1,6})S)?$/.exec(bruto);
  if (!partes || (!partes[1] && !partes[2] && !partes[3])) return null;
  const segundos =
    Number(partes[1] ?? 0) * 3600 +
    Number(partes[2] ?? 0) * 60 +
    Number(partes[3] ?? 0);
  return segundos * 1000;
}

function lerTransacao(
  valor: unknown,
): NonNullable<PointOrderSnapshot['payment']> {
  const item = objeto(valor);
  const transactionId = texto(item?.id);
  // O valor da transacao e o que a maquininha cobra: sem ele legivel nao ha
  // como conferir nada, e a leitura cai inteira em vez de inventar um zero.
  const amountCents = reaisStringToCents(item?.amount);
  if (!item || !transactionId || amountCents === null) {
    throw foraDoContrato();
  }
  const metodo = objeto(item.payment_method);
  const cartao = objeto(item.card);
  // O GET chama de `reference_id`; o aviso, de `reference.id`.
  const referencia = item.reference_id ?? objeto(item.reference)?.id;
  return {
    transactionId,
    referenceId: idDePagamento(referencia),
    amountCents,
    paidCents: reaisStringToCents(item.paid_amount),
    refundedCents: reaisStringToCents(item.refunded_amount),
    status: vocabulo(item.status),
    statusDetail: vocabulo(item.status_detail),
    methodId: vocabulo(metodo?.id),
    methodType: vocabulo(metodo?.type),
    installments: parcelas(metodo?.installments),
    // O comeco do cartao (`first_digits`) nunca e lido: nao ha onde guarda-lo
    // sem virar dado de cartao.
    last4: ultimosQuatro(cartao?.last_digits),
  };
}

/**
 * Le uma order do provedor: o corpo do `GET`/`POST` ou o `data` do aviso.
 *
 * Falha FECHADO, como `TRANSIENT` (retentavel): sem id, sem estado, sem
 * `external_reference`, valor ilegivel, mais de uma transacao (a referencia
 * diz uma so para `point`) ou estado fora de `POINT_ORDER_STATUSES`. A
 * cobranca fica aberta e a proxima consulta tenta de novo; nenhum desses casos
 * vira "pago" nem "recusado".
 */
export function lerOrderDoProvedor(body: unknown): PointOrderSnapshot {
  const corpo = objeto(body);
  const orderId = texto(corpo?.id);
  const statusBruto = texto(corpo?.status);
  const externalReference = texto(corpo?.external_reference);
  if (
    !corpo ||
    !orderId ||
    !ID_DA_ORDER.test(orderId) ||
    !statusBruto ||
    !externalReference
  ) {
    throw foraDoContrato();
  }
  if (!ESTADOS.has(statusBruto)) {
    throw new PointOrderError('TRANSIENT', { origin: 'UNKNOWN_STATE' });
  }

  const transacoes = objeto(corpo.transactions);
  const pagamentos = transacoes?.payments;
  let payment: PointOrderSnapshot['payment'] = null;
  if (pagamentos !== undefined && pagamentos !== null) {
    if (!Array.isArray(pagamentos) || pagamentos.length > 1) {
      throw foraDoContrato();
    }
    if (pagamentos.length === 1) payment = lerTransacao(pagamentos[0]);
  }

  const createdAt = instante(corpo.created_date);
  const prazo = duracao(corpo.expiration_time);
  const versao = corpo.version;
  const point = objeto(objeto(corpo.config)?.point);

  return {
    orderId,
    status: statusBruto as PointOrderStatus,
    statusDetail: vocabulo(corpo.status_detail),
    version:
      typeof versao === 'number' && Number.isSafeInteger(versao) && versao >= 0
        ? versao
        : null,
    externalReference,
    terminalId: texto(point?.terminal_id),
    createdAt,
    expiresAt:
      createdAt && prazo !== null
        ? new Date(Date.parse(createdAt) + prazo).toISOString()
        : null,
    payment,
  };
}

// ---------------------------------------------------------------------------
// A recusa.
// ---------------------------------------------------------------------------

/**
 * O codigo da recusa, sanitizado e em minusculas, ou nulo.
 *
 * O formato do corpo de erro das Orders NAO e documentado. Os formatos que o
 * Mercado Pago usa sao procurados do mais especifico ao mais generico:
 * `errors[0].code` (Orders), `cause[0].code` (`/v1/payments`), `code`, `error`.
 * O que nao for um identificador curto (o `412` do setup traz uma frase) fica
 * de fora, e a mensagem nunca e lida.
 */
export function codigoDoProvedor(body: unknown): string | null {
  const corpo = objeto(body);
  if (!corpo) return null;
  const primeiro = (lista: unknown): unknown =>
    Array.isArray(lista) ? objeto(lista[0])?.code : undefined;
  for (const candidato of [
    primeiro(corpo.errors),
    primeiro(corpo.cause),
    corpo.code,
    corpo.error,
  ]) {
    if (typeof candidato === 'string' && CODIGO_SANITIZADO.test(candidato)) {
      return candidato.toLowerCase();
    }
  }
  return null;
}

/**
 * Resposta nao-2xx -> um dos dez `kind`. O codigo decide primeiro (o da rota,
 * depois o geral); sem codigo conhecido, o status, como a secao 6.1 o nomeia:
 *  - 401: `REVOKED` (o vinculo caiu);
 *  - 403 ao CRIAR: `OTHER_OWNER` (o unico 403 documentado da criacao e o do
 *    aparelho de outra conta, e a saida dele tira o aparelho de servico em vez
 *    de pedir para refazer o vinculo);
 *  - 403 nas outras rotas: `REJECTED` (configuracao, como `store_pos_not_found`
 *    ou `partial_refund_forbidden_with_tips`; nunca "conta revogada");
 *  - 404: `NOT_FOUND`;
 *  - 408, 425, 429, 5xx e qualquer status fora de HTTP: `TRANSIENT`;
 *  - o resto: `REJECTED`.
 */
export function classificarRecusa(
  response: HttpResponse,
  rota: RotaDaRecusa,
): PointOrderError {
  const providerCode = codigoDoProvedor(response.body);
  const httpStatus = response.status;
  const porCodigo = providerCode
    ? (KIND_POR_CODIGO_DA_ROTA[rota]?.get(providerCode) ??
      KIND_POR_CODIGO.get(providerCode))
    : undefined;
  let kind: PointOrderErrorKind;
  if (porCodigo) kind = porCodigo;
  else if (httpStatus === 401) kind = 'REVOKED';
  else if (httpStatus === 403) {
    kind = rota === 'criar' ? 'OTHER_OWNER' : 'REJECTED';
  } else if (httpStatus === 404) kind = 'NOT_FOUND';
  else if (
    httpStatus === 408 ||
    httpStatus === 425 ||
    httpStatus === 429 ||
    httpStatus >= 500 ||
    httpStatus < 400
  ) {
    kind = 'TRANSIENT';
  } else kind = 'REJECTED';
  return new PointOrderError(kind, { httpStatus, providerCode });
}

function sucesso(response: HttpResponse): boolean {
  return response.status >= 200 && response.status < 300;
}

/**
 * O 2xx do cancelamento que NAO e 202 so vira `CANCELED` quando o corpo diz
 * isso: a MESMA order, em `canceled`. O status sozinho nao basta. Um 200 que
 * trouxesse a order ainda `at_terminal` (cabecalho ignorado, corrida) ou
 * `processed` fecharia a linha como CANCELLED:API com o cliente pagando, e o
 * dinheiro so voltaria pelo aviso tardio (transicao 29). Corpo ilegivel, outro
 * id ou outro estado: `UNKNOWN`, e a consulta resolve.
 */
function desfechoDoCancelado(
  response: HttpResponse,
  orderId: string,
): PointCancelOutcome {
  let order: PointOrderSnapshot;
  try {
    order = lerOrderDoProvedor(response.body);
  } catch {
    return 'UNKNOWN';
  }
  return order.orderId === orderId && order.status === 'canceled'
    ? 'CANCELED'
    : 'UNKNOWN';
}

/** Id de loja ou caixa: o provedor devolve numero; a casa guarda texto. */
function idDoRecurso(valor: unknown): string | null {
  if (typeof valor === 'number' && Number.isSafeInteger(valor) && valor > 0) {
    return String(valor);
  }
  const bruto = texto(valor);
  return bruto && /^[A-Za-z0-9_-]{1,64}$/.test(bruto) ? bruto : null;
}

// ---------------------------------------------------------------------------
// O cliente.
// ---------------------------------------------------------------------------

export class MercadoPagoPointOrdersClient implements PointOrdersProvider {
  readonly provider = 'mercadopago';

  constructor(
    private readonly credential: Pick<
      MercadoPagoCredential,
      'accessToken' | 'accountRef' | 'environment'
    >,
    private readonly http: IntegrationHttpTransport,
    private readonly options: { platformId: string | null } = {
      platformId: null,
    },
  ) {}

  get environment(): PixOnlineEnvironment {
    return this.credential.environment;
  }

  get accountRef(): string {
    return this.credential.accountRef;
  }

  /**
   * `comCorpo: false` nas duas chamadas que a referencia descreve SEM corpo
   * (cancelar e estornar): sem corpo, sem `Content-Type`, para que nada no
   * caminho leia "JSON vazio" onde o provedor espera ausencia.
   */
  private headers(
    idempotencyKey?: string,
    extra: Record<string, string> = {},
    comCorpo = true,
  ): Record<string, string> {
    return {
      Authorization: `Bearer ${this.credential.accessToken}`,
      ...(comCorpo ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
      ...extra,
    };
  }

  /**
   * O transporte, com a falha de rede ja traduzida: prazo, conexao cortada,
   * disjuntor aberto viram `TRANSIENT` com origem `TRANSPORT`. O erro original
   * nao e reaproveitado na mensagem; so a garantia de "nunca saiu" atravessa.
   */
  private async enviar(request: HttpRequest): Promise<HttpResponse> {
    try {
      return await this.http.request(request);
    } catch (error) {
      throw new PointOrderError('TRANSIENT', {
        origin: 'TRANSPORT',
        neverDispatched: requestNeverDispatched(error),
      });
    }
  }

  private caminhoDaOrder(orderId: string): string {
    if (!ID_DA_ORDER.test(orderId)) throw recusaAntesDaRede();
    return `${ORDERS}/${encodeURIComponent(orderId)}`;
  }

  async createOrder(input: CreatePointOrder): Promise<PointOrderSnapshot> {
    const corpo = buildPointOrderBody(
      {
        id: input.chargeId,
        amountCents: input.amountCents,
        kind: input.kind,
        installments: input.installments,
        description: input.description,
        expiration: input.expiration,
      },
      {
        deviceId: input.deviceId,
        family: input.family,
        printOnTerminal: input.printOnTerminal,
      },
      {
        platformId:
          input.platformId !== undefined
            ? input.platformId
            : this.options.platformId,
      },
    );

    const response = await this.enviar({
      method: 'POST',
      url: ORDERS,
      headers: this.headers(input.chargeId),
      body: corpo,
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'criar');

    const order = lerOrderDoProvedor(response.body);
    /*
     * A criacao SEMPRE ecoa `config` e `transactions.payments[0]` (R1). Um 2xx
     * sem os dois nao deixa conferir aparelho nem valor: falha fechado, como
     * corpo fora do contrato (retentavel, a mesma chave acha a mesma order),
     * em vez de aceitar uma order que ninguem conferiu.
     */
    if (order.payment === null || order.terminalId === null) {
      throw foraDoContrato();
    }
    /*
     * A CHAVE DEVOLVEU A ORDER CERTA? Com a mesma chave o provedor responde a
     * order que criou da primeira vez. Se ela nao e desta cobranca (outra
     * referencia, outro valor, outro aparelho), alguma coisa reusou a chave, e
     * seguir em frente amarraria o pagamento de outra conta a esta linha.
     *
     * Mas o 2xx diz que a order EXISTE e esta viva no aparelho. O retrato lido
     * vai DENTRO do erro (`order`): sem o id ninguem consegue cancela-la, e um
     * pagamento nela ficaria orfao. Quem chama le `orderVivaDoEco` antes da
     * transicao 10; eco errado nunca e NOT_SENT.
     */
    const ecoErrado =
      order.externalReference !== input.chargeId ||
      order.payment.amountCents !== input.amountCents ||
      order.terminalId !== input.deviceId;
    if (ecoErrado) {
      throw new PointOrderError('IDEMPOTENCY_CONFLICT', {
        httpStatus: response.status,
        origin: 'ECHO_MISMATCH',
        order,
      });
    }
    return order;
  }

  async getOrder(orderId: string): Promise<PointOrderSnapshot> {
    const response = await this.enviar({
      method: 'GET',
      url: this.caminhoDaOrder(orderId),
      headers: this.headers(),
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'consultar');
    return lerOrderDoProvedor(response.body);
  }

  /**
   * CANCELAR, e os cinco desfechos da corrida.
   *
   * O garcom toca "cancelar" no mesmo segundo em que o cliente encosta o
   * cartao, e quem chega primeiro decide. Sem resposta legivel (ou com um 200
   * cujo corpo nao mostra a order cancelada) o desfecho e `UNKNOWN`, e nao
   * erro: a linha continua aberta e a consulta resolve, como no legado. Lanca
   * so o que a consulta nao resolveria (conta revogada,
   * aparelho de outra conta, order que nao existe, chave reusada, corpo
   * recusado).
   */
  async cancelOrder(input: {
    orderId: string;
    idempotencyKey: string;
    atTerminal: boolean;
  }): Promise<PointCancelOutcome> {
    const url = `${this.caminhoDaOrder(input.orderId)}/cancel`;
    let response: HttpResponse;
    try {
      response = await this.enviar({
        method: 'POST',
        url,
        headers: this.headers(
          input.idempotencyKey,
          // So a Smart 1/2 atualizada aceita; nos outros aparelhos o provedor
          // trata como ausente e responde `409 cannot_cancel_order`.
          input.atTerminal
            ? { 'x-allow-cancelable-status': 'at_terminal' }
            : {},
          false,
        ),
      });
    } catch (error) {
      if (error instanceof PointOrderError && error.kind === 'TRANSIENT') {
        return 'UNKNOWN';
      }
      throw error;
    }

    // 202 NAO e cancelado: a order segue `at_terminal` com o pagamento em
    // `cancellation_requested`, e o aparelho pode priorizar o pagamento.
    if (response.status === 202) return 'CANCEL_REQUESTED';
    if (sucesso(response)) return desfechoDoCancelado(response, input.orderId);

    const recusa = classificarRecusa(response, 'cancelar');
    if (recusa.providerCode === 'order_already_canceled')
      return 'ALREADY_FINAL';
    if (recusa.kind === 'CANNOT_CANCEL') return 'CANCEL_ON_DEVICE';
    if (recusa.kind === 'TRANSIENT') return 'UNKNOWN';
    throw recusa;
  }

  /**
   * ESTORNO TOTAL pela order (`POST /v1/orders/{id}/refund` sem valor). O 201
   * so diz "pedido aceito"; o desfecho chega por `order.refunded`. Os "ainda
   * nao" (425, 428, 409 de prazo, de andamento, de ja estornado) sao desfechos
   * com nome: quem chama decide se espera, avisa ou desiste. Sem resposta
   * legivel: `UNKNOWN`, e repetir com a MESMA chave e seguro.
   */
  async refundOrder(input: {
    orderId: string;
    idempotencyKey: string;
  }): Promise<PointRefundOutcome> {
    const url = `${this.caminhoDaOrder(input.orderId)}/refund`;
    let response: HttpResponse;
    try {
      response = await this.enviar({
        method: 'POST',
        url,
        // SEM corpo = estorno total (mapa orders-api, R4). Nem `{}`: se o
        // objeto vazio vale como total NAO FOI MEDIDO, e a ausencia e o que a
        // referencia descreve. Parcial nao e oferecido: a documentacao do
        // Point se contradiz sobre ele.
        headers: this.headers(input.idempotencyKey, {}, false),
      });
    } catch (error) {
      if (error instanceof PointOrderError && error.kind === 'TRANSIENT') {
        return 'UNKNOWN';
      }
      throw error;
    }

    if (sucesso(response)) return 'REFUND_REQUESTED';
    if (response.status === 425) return 'NOT_YET_ENABLED';
    if (response.status === 428) return 'INSUFFICIENT_BALANCE';

    const recusa = classificarRecusa(response, 'estornar');
    switch (recusa.providerCode) {
      case 'refund_period_exceeded':
        return 'PERIOD_EXCEEDED';
      case 'refund_in_progress':
        return 'IN_PROGRESS';
      case 'order_already_refunded':
        return 'ALREADY_REFUNDED';
      case 'movement_operations_pending':
        return 'NOT_YET_ENABLED';
      default:
        break;
    }
    if (recusa.kind === 'TRANSIENT') return 'UNKNOWN';
    throw recusa;
  }

  async listTerminals(page: {
    offset: number;
  }): Promise<{ terminals: PointTerminalRow[]; total: number }> {
    if (!Number.isInteger(page.offset) || page.offset < 0) {
      throw recusaAntesDaRede();
    }
    const query = new URLSearchParams({
      limit: String(TERMINAIS_POR_PAGINA),
      offset: String(page.offset),
    });
    const response = await this.enviar({
      method: 'GET',
      url: `${TERMINAIS}/list?${query.toString()}`,
      headers: this.headers(),
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'terminais');

    const corpo = objeto(response.body);
    const lista = objeto(corpo?.data)?.terminals;
    const total = objeto(corpo?.paging)?.total;
    if (
      !Array.isArray(lista) ||
      typeof total !== 'number' ||
      !Number.isSafeInteger(total) ||
      total < 0
    ) {
      throw foraDoContrato();
    }

    const terminals: PointTerminalRow[] = [];
    for (const item of lista) {
      const linha = objeto(item);
      const id = texto(linha?.id);
      // Item sem id nao se pareia, e um item ilegivel no meio da lista nao
      // derruba os outros (mesma regra do legado).
      if (!linha || !id || !TERMINAL.test(id)) continue;
      terminals.push({
        id,
        posId: idDoRecurso(linha.pos_id),
        storeId: idDoRecurso(linha.store_id),
        externalPosId: texto(linha.external_pos_id),
        // Modo fora do vocabulario nunca e lido como PDV.
        operatingMode:
          MODOS.get(texto(linha.operating_mode) ?? '') ?? 'UNDEFINED',
      });
    }
    return { terminals, total };
  }

  /**
   * Troca o modo de UM aparelho. O `200` nao quer dizer que o aparelho ja
   * obedece: toda troca de modo exige reiniciar a maquininha, e quem confere e
   * a listagem depois (`operating_mode`).
   */
  async setOperatingMode(
    terminalId: string,
    mode: 'PDV' | 'STANDALONE',
  ): Promise<void> {
    if (
      !TERMINAL.test(terminalId) ||
      (mode !== 'PDV' && mode !== 'STANDALONE')
    ) {
      throw recusaAntesDaRede();
    }
    const response = await this.enviar({
      method: 'PATCH',
      url: `${TERMINAIS}/setup`,
      headers: this.headers(),
      body: JSON.stringify({
        terminals: [{ id: terminalId, operating_mode: mode }],
      }),
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'setup');
  }

  /**
   * Cria a loja da filial. A referencia nao da chave de idempotencia nem busca
   * por `external_id` para lojas; "uma vez so" e garantido por quem chama, que
   * guarda o `storeId` e nao chama de novo.
   */
  async ensureStore(input: EnsureStore): Promise<{ storeId: string }> {
    if (!/^[A-Za-z0-9]{1,60}$/.test(input.externalId) || !rotulo(input.name)) {
      throw recusaAntesDaRede();
    }
    const local = input.location;
    const response = await this.enviar({
      method: 'POST',
      url: `${BASE_URL}/users/${encodeURIComponent(this.credential.accountRef)}/stores`,
      headers: this.headers(),
      body: JSON.stringify({
        name: rotulo(input.name),
        external_id: input.externalId,
        location: {
          street_number: rotulo(local.streetNumber),
          street_name: rotulo(local.streetName),
          city_name: rotulo(local.cityName),
          state_name: rotulo(local.stateName),
          latitude: local.latitude,
          longitude: local.longitude,
          ...(local.reference ? { reference: rotulo(local.reference) } : {}),
        },
      }),
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'loja');
    const storeId = idDoRecurso(objeto(response.body)?.id);
    if (!storeId) throw foraDoContrato();
    return { storeId };
  }

  /**
   * Cria o caixa do aparelho (um caixa por aparelho em PDV). A chave e derivada
   * do `external_id`: a mesma chamada repetida devolve o mesmo caixa em vez de
   * `pos_already_exists`, e uma corrida entre duas chamadas da `409 conflict`,
   * que e `TRANSIENT` (esperar e repetir igual).
   */
  async ensurePos(input: EnsurePos): Promise<{ posId: string }> {
    const nome = rotulo(input.name);
    if (
      !/^[A-Za-z0-9]{1,40}$/.test(input.externalId) ||
      !idDoRecurso(input.storeId) ||
      !nome ||
      nome.length > 45
    ) {
      throw recusaAntesDaRede();
    }
    const response = await this.enviar({
      method: 'POST',
      url: `${BASE_URL}/v2/pos`,
      headers: this.headers(`mawall-pos-${input.externalId}`),
      body: JSON.stringify({
        name: nome,
        store_id: input.storeId,
        external_id: input.externalId,
      }),
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'caixa');
    const posId = idDoRecurso(objeto(response.body)?.id);
    if (!posId) throw foraDoContrato();
    return { posId };
  }

  /**
   * Os pagamentos da conta com ESTE `external_reference` (busca de prova da
   * conferencia, transicao 27). Se o pagamento de uma order herda a referencia
   * e NAO MEDIDO; a busca existe para quando herdar. So volta o que tem a
   * referencia IGUAL: uma busca que trouxesse vizinhos seria ruido justamente
   * onde se decide de quem e o dinheiro.
   */
  async searchPaymentsByExternalReference(
    ref: string,
  ): Promise<PointPaymentHit[]> {
    if (!REFERENCIA.test(ref)) throw recusaAntesDaRede();
    const query = new URLSearchParams({
      external_reference: ref,
      sort: 'date_created',
      criteria: 'desc',
      limit: '50',
    });
    const response = await this.enviar({
      method: 'GET',
      url: `${BASE_URL}/v1/payments/search?${query.toString()}`,
      headers: this.headers(),
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'busca');
    const corpo = objeto(response.body);
    const resultados =
      corpo && Array.isArray(corpo.results) ? corpo.results : null;
    // Lista ilegivel e erro retentavel, nunca "nenhum pagamento": "nada
    // encontrado" liberaria a conta de um cliente que talvez tenha pago.
    if (!resultados) throw foraDoContrato();
    const paging = objeto(corpo?.paging);
    const total = paging?.total;
    // Truncated or malformed evidence cannot prove absence of a capture.
    if (
      resultados.length >= 50 ||
      !Number.isSafeInteger(total) ||
      total !== resultados.length
    )
      throw foraDoContrato();
    const parsed = resultados.map((item) => lerPagamentoDeMaquininha(item));
    if (parsed.some((item) => item === null || item.externalReference !== ref))
      throw foraDoContrato();
    return parsed.filter(
      (item): item is CardMachinePayment =>
        item !== null && item.externalReference === ref,
    );
  }

  /**
   * O simulador do provedor (`/events`). So com credencial de TESTE: em
   * producao recusa antes da rede, para que nenhum caminho do MaWall consiga
   * "aprovar" uma order de verdade.
   */
  async simulate(orderId: string, event: PointSimulatedEvent): Promise<void> {
    if (this.credential.environment !== 'sandbox') throw recusaAntesDaRede();
    const url = `${this.caminhoDaOrder(orderId)}/events`;
    const corpo: Record<string, string | number> = { status: event.status };
    if (event.paymentMethodType) {
      corpo.payment_method_type = event.paymentMethodType;
    }
    if (event.installments !== undefined)
      corpo.installments = event.installments;
    if (event.paymentMethodId) corpo.payment_method_id = event.paymentMethodId;
    if (event.statusDetail) corpo.status_detail = event.statusDetail;
    const response = await this.enviar({
      method: 'POST',
      url,
      headers: this.headers(),
      body: JSON.stringify(corpo),
    });
    if (!sucesso(response)) throw classificarRecusa(response, 'simular');
  }
}

/**
 * Todas as paginas de terminais da conta, de 50 em 50, ate `total`.
 *
 * Para numa pagina vazia (o provedor mudou de ideia sobre o total no meio da
 * leitura) e num teto de paginas: uma listagem que nunca termina seria um laco
 * dentro da tela de pareamento.
 */
export async function listarTodosOsTerminais(
  provider: Pick<PointOrdersProvider, 'listTerminals'>,
  paginasMax = PAGINAS_MAX,
): Promise<PointTerminalRow[]> {
  const todos: PointTerminalRow[] = [];
  let offset = 0;
  for (let pagina = 0; pagina < paginasMax; pagina += 1) {
    const { terminals, total } = await provider.listTerminals({ offset });
    todos.push(...terminals);
    offset += TERMINAIS_POR_PAGINA;
    if (terminals.length === 0 || offset >= total) break;
  }
  return todos;
}
