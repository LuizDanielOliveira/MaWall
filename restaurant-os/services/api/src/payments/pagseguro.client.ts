import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  INTEGRATION_HTTP_TRANSPORT,
  IntegrationAdapterError,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { FetchHttpTransport } from '../integrations/adapters/fetch-http.transport';

/**
 * M3 — client fino da Orders API do PagSeguro (PagBank) para Pix dinâmico e
 * para o trilho de CARTAO online (credito/debito) do link publico.
 *
 * Sem PAGSEGURO_TOKEN configurado o recurso fica DESLIGADO com erro claro
 * (degradação graciosa — mesmo contrato dos demais provedores). Sandbox é o
 * default; produção só com PAGSEGURO_ENV=production explícito.
 *
 * ESCOPO PCI — A REGRA QUE MANDA NO ARQUIVO INTEIRO.
 *
 * O numero do cartao (PAN) NAO EXISTE deste lado. Ele e cifrado NO NAVEGADOR
 * com a chave publica do PagBank e chega aqui como um blob opaco (`encrypted`)
 * que e repassado sem ser lido, sem ser guardado e sem ser logado. Nenhum
 * parametro deste client aceita PAN, validade ou CVV; a `PaymentCharge` nao
 * tem coluna para eles; e `assertCardPayloadSafe` recusa ANTES DE SAIR DO
 * PROCESSO qualquer campo de texto que carregue uma sequencia com cara de
 * cartao (13-19 digitos que passam por Luhn). Enquanto isso for verdade a
 * empresa fica FORA do escopo PCI-DSS — e a unica forma de perder isso e
 * alguem inventar um caminho novo por onde o numero passe.
 *
 * NASCE DESLIGADO. O trilho de cartao inteiro vive atras da capability
 * `PUBLIC_CARD_ONLINE`, que resolve `false` em producao enquanto BLK-CARD-001
 * (BLOCKED_EXTERNAL_CONTRACT — Owner/Payments/Legal: provider, KYC, 3DS,
 * antifraude e escopo PCI) nao for aprovado por decisao humana. O que existe
 * aqui e exatamente o que o registro do bloqueio autoriza: adapter token-only
 * exercitado contra fake e goldens. Verde local nao e homologacao.
 */

const SANDBOX_URL = 'https://sandbox.api.pagseguro.com';
const PRODUCTION_URL = 'https://api.pagseguro.com';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `amount.summary.refunded` de uma charge do PagBank — o UNICO campo que
 * afirma quantos centavos ja voltaram. Ausente/ilegivel devolve null: quem
 * chama decide falhar fechado, nunca adivinhar zero.
 */
function refundedSummaryCents(charge: Record<string, unknown>): number | null {
  const amount = isRecord(charge.amount) ? charge.amount : undefined;
  const summary =
    amount && isRecord(amount.summary) ? amount.summary : undefined;
  const refunded = summary?.refunded;
  return typeof refunded === 'number' && Number.isInteger(refunded)
    ? refunded
    : null;
}

/**
 * A TAXA RETIDA, se o provedor a mandar — e `null` quando nao mandar.
 *
 * O golden de pedido pago capturado do contrato traz `amount.summary` com
 * `total`, `paid` e `refunded`, e NENHUM campo de taxa: esse numero mora no
 * extrato do provedor, o mesmo endpoint ausente da conciliacao D+1. Entao a
 * unica coisa honesta a fazer aqui e ler se vier e devolver `null` se nao
 * vier — jamais derivar, jamais assumir zero, que e o valor que significa
 * "Pix na chave da casa" e e justamente o que esta cobranca nao e.
 *
 * As chaves candidatas existem pelo mesmo motivo que `refundPixCharge` aceita
 * duas semanticas de cancel: ate a homologacao real (BLK-PIX-001) o contrato
 * exato nao esta confirmado, e reconhecer as formas plausiveis faz o dado
 * aterrissar sozinho na primeira resposta de sandbox real — em vez de ser
 * descartado em silencio e so ser notado no fechamento do mes.
 */
function feeSummaryCents(charge: Record<string, unknown>): number | null {
  const amount = isRecord(charge.amount) ? charge.amount : undefined;
  const candidates: unknown[] = [
    isRecord(amount?.fees) ? amount.fees.total : undefined,
    isRecord(amount?.summary) ? amount.summary.fee : undefined,
    isRecord(charge.fees) ? charge.fees.total : undefined,
  ];
  for (const value of candidates) {
    // `>= 0` e nao `> 0`: taxa zero INFORMADA pelo provedor e um fato, e
    // diferente de taxa desconhecida. So a ausencia vira null.
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
      return value;
    }
  }
  return null;
}

/** Data do DEPOSITO (D+0/D+1) — nunca `paid_at`, que e quando o cliente pagou. */
function settlementDateIso(charge: Record<string, unknown>): string | null {
  const candidates: unknown[] = [
    charge.settlement_date,
    charge.settled_at,
    isRecord(charge.amount) && isRecord(charge.amount.summary)
      ? charge.amount.summary.settlement_date
      : undefined,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
      return value;
    }
  }
  return null;
}

/**
 * `amount.summary.paid` — os centavos que o provedor afirma ter CAPTURADO.
 *
 * E o espelho de `refundedSummaryCents` e existe pelo mesmo motivo: a captura
 * de uma autorizacao so vira dinheiro no razao quando o provedor confirma o
 * VALOR, nunca quando ele confirma o verbo. Ausente/ilegivel devolve null e
 * quem chama falha fechado.
 */
function paidSummaryCents(charge: Record<string, unknown>): number | null {
  const amount = isRecord(charge.amount) ? charge.amount : undefined;
  const summary =
    amount && isRecord(amount.summary) ? amount.summary : undefined;
  const paid = summary?.paid;
  return typeof paid === 'number' && Number.isInteger(paid) ? paid : null;
}

/**
 * Valor PAGO de uma charge PAID: `amount.summary.paid` quando o provedor o
 * informa, senao `amount.value` (o valor da charge). Ambos ausentes = null.
 */
function paidChargeCents(charge: Record<string, unknown>): number | null {
  const summaryPaid = paidSummaryCents(charge);
  if (summaryPaid !== null) return summaryPaid;
  const amount = isRecord(charge.amount) ? charge.amount : undefined;
  const value = amount?.value;
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let value = digits.charCodeAt(index) - 48;
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * O texto carrega algo com CARA DE NUMERO DE CARTAO?
 *
 * Duas condicoes juntas: 13 a 19 digitos em sequencia (aceitando espaco, ponto
 * e hifen como separador, que e como um humano digita) E o digito verificador
 * de Luhn fechando. As duas juntas porque uma so erraria demais — CPF, telefone
 * e id de pedido tem digito solto, e base64 tem digito aos montes, mas quase
 * nunca 13 seguidos que fecham Luhn.
 *
 * DUAS EXCLUSOES QUE NAO SAO DETALHE. Um numero de cartao comeca por 2 a 6 (a
 * faixa das bandeiras que operam no Brasil — 4 Visa, 5 e 2 Mastercard, 3
 * Amex/Diners, 4/5/6 Elo, 6 Hipercard), e nao e uma sequencia do mesmo digito.
 * Sem essas duas regras a heuristica reprovava os proprios ids do PagBank:
 * `ORDE_FAKECARD-0000-4000-8000-000000000010` tem uma corrida de zeros, e
 * treze zeros somam zero — que fecha Luhn perfeitamente. O guard entao
 * recusaria toda cobranca de cartao acusando o id do pedido de ser um cartao.
 *
 * O ERRO SEGURO CONTINUA SENDO O FALSO POSITIVO. Se um blob cifrado legitimo um
 * dia cair nesse padrao, uma venda e recusada e o cliente tenta de novo. O outro
 * lado do erro — deixar um PAN passar — nao custa uma venda, custa uma auditoria
 * e o escopo PCI da empresa inteira.
 *
 * Exportada porque a mesma pergunta precisa ser feita na borda HTTP (DTO) e
 * aqui: duas copias divergentes dariam duas respostas para "isso e um cartao?".
 */
export function looksLikeCardNumber(value: string): boolean {
  for (const run of value.match(/[0-9][0-9 .-]*[0-9]/g) ?? []) {
    const digits = run.replace(/[^0-9]/g, '');
    for (let size = 19; size >= 13; size -= 1) {
      for (let start = 0; start + size <= digits.length; start += 1) {
        const candidate = digits.slice(start, start + size);
        if (!/^[2-6]/.test(candidate)) continue;
        if (/^(\d)\1*$/.test(candidate)) continue;
        if (luhnValid(candidate)) return true;
      }
    }
  }
  return false;
}

/**
 * OS QUATRO ULTIMOS DIGITOS — e so quatro.
 *
 * O provedor manda `last_digits`, e o esperado sao quatro caracteres. Se um dia
 * vier mais que isso (bug do provedor, campo trocado, envelope novo), o valor e
 * DESCARTADO em vez de gravado: a coluna `PaymentCharge.cardLast4` tem CHECK de
 * exatamente quatro digitos no banco, e o unico jeito de um numero inteiro
 * chegar la seria alguem confiar cegamente neste campo.
 */
function safeLast4(value: unknown): string | null {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 9999
  ) {
    return String(value).padStart(4, '0');
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^[0-9]{4}$/.test(trimmed) ? trimmed : null;
}

/** Token curto e imprimivel do provedor (bandeira, status 3DS, autorizacao). */
function safeToken(value: unknown, maxLength = 64): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  if (!/^[A-Za-z0-9 _.\-/]+$/.test(trimmed)) return null;
  // Cinto e suspensorio: um "codigo" com cara de PAN nunca vira campo nosso.
  return looksLikeCardNumber(trimmed) ? null : trimmed;
}

function firstRecord(
  candidates: unknown[],
): Record<string, unknown> | undefined {
  for (const candidate of candidates) {
    if (isRecord(candidate)) return candidate;
  }
  return undefined;
}

/**
 * OS CINCO DADOS QUE PODEM SOBREVIVER A UMA COBRANCA DE CARTAO.
 *
 * Bandeira, quatro ultimos digitos, parcelas, resultado do 3DS e codigo de
 * autorizacao — exatamente as cinco colunas de `PaymentCharge`, e nada alem.
 * Esta funcao e o FUNIL: o corpo do provedor pode trazer `first_digits`,
 * `exp_month`, holder completo e o que mais o PagBank inventar, e nada disso
 * atravessa. Projetar campo a campo (em vez de copiar o objeto) e o que impede
 * um envelope novo do provedor de virar vazamento por acidente.
 */
function cardPortrait(charge: Record<string, unknown>): PagSeguroCardPortrait {
  const method = isRecord(charge.payment_method) ? charge.payment_method : {};
  const card = isRecord(method.card) ? method.card : {};
  const response = isRecord(charge.payment_response)
    ? charge.payment_response
    : {};
  const rawData = isRecord(response.raw_data) ? response.raw_data : {};
  // Onde o PagBank pendura o resultado do 3DS ainda nao esta confirmado (e um
  // item de BLK-CARD-001). Reconhecer as formas plausiveis faz o dado
  // aterrissar sozinho na primeira resposta real, em vez de sumir calado —
  // mesma disciplina de `feeSummaryCents`.
  const authentication = firstRecord([
    method.authentication_method,
    card.authentication_method,
    charge.authentication_method,
  ]);
  const installments = method.installments;
  return {
    brand: safeToken(card.brand, 32),
    last4: safeLast4(card.last_digits ?? card.last4),
    installments:
      typeof installments === 'number' &&
      Number.isInteger(installments) &&
      installments >= 1
        ? installments
        : null,
    threeDSStatus: safeToken(authentication?.status),
    authorizationCode: safeToken(
      response.authorization_code ??
        rawData.authorization_code ??
        response.reference,
    ),
  };
}

/**
 * Codigos de erro do provedor, e SO os codigos.
 *
 * Um 4xx do PagBank traz `error_messages[]` com `code`, `description` e
 * `parameter_name`. A descricao e texto livre do provedor e o nome do parametro
 * pode citar o campo do cartao — nada disso entra numa mensagem nossa. O codigo
 * entra porque e o que o suporte pede, e mesmo ele passa pelo filtro de PAN.
 */
function providerErrorCodes(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.error_messages)) return [];
  const codes: string[] = [];
  for (const entry of body.error_messages) {
    if (!isRecord(entry)) continue;
    const code = safeToken(entry.code, 32);
    if (code) codes.push(code);
    if (codes.length === 5) break;
  }
  return codes;
}

/**
 * O QUE O LOG PODE DIZER DE UMA RECUSA DO PAGBANK — status HTTP, codigos e o
 * NOME do campo recusado (`charges.0.payment_method.card.encrypted`). Nunca a
 * descricao livre nem valor: sem isto, um 401/403/422 na criacao do cartao
 * virava so um fingerprint, e a causa real ficava invisivel (01/11/2026).
 */
function providerCausesOf(status: number, body: unknown): string[] {
  const causas = [`http_${status}`, ...providerErrorCodes(body)];
  if (isRecord(body) && Array.isArray(body.error_messages)) {
    for (const entry of body.error_messages.slice(0, 5)) {
      if (!isRecord(entry) || typeof entry.parameter_name !== 'string')
        continue;
      const campo = safeToken(entry.parameter_name.replace(/[[\]]+/g, '.'));
      if (campo) causas.push(campo);
    }
  }
  return causas;
}

/**
 * O Pix do formato novo, na forma do bloco `qr_codes`: o texto vem em
 * `charges[].qr_code`, e a imagem e a validade em outros campos da cobranca.
 * Sem cobranca legivel devolve vazio, e o pedido nasce sem QR como no antigo.
 */
function pixDaCobranca(body: Record<string, unknown>): Record<string, unknown> {
  const charge =
    Array.isArray(body.charges) && isRecord(body.charges[0])
      ? body.charges[0]
      : null;
  if (!charge) return {};
  const metodo = isRecord(charge.payment_method) ? charge.payment_method : {};
  const pix = isRecord(metodo.pix) ? metodo.pix : {};
  return {
    ...(isRecord(charge.qr_code) ? charge.qr_code : {}),
    links: charge.links,
    expiration_date: pix.expiration_date,
  };
}

function withProviderCodes(base: string, body: unknown): string {
  const codes = providerErrorCodes(body);
  return codes.length
    ? `${base} (codigos do provedor: ${codes.join(', ')})`
    : base;
}

/**
 * POR QUE O CARTAO FOI RECUSADO — na nossa linguagem, nunca na do provedor.
 *
 * O codigo exato de cada recusa so e confirmado na homologacao (BLK-CARD-001),
 * entao a classificacao le o par codigo/mensagem do provedor por palavras
 * NEUTRAS e cai num motivo generico quando nao reconhece. O texto do provedor
 * e lido e DESCARTADO: o que chega ao cliente e sempre uma constante nossa, em
 * portugues, sem nome do portador, sem digito de cartao e sem jargao de
 * antifraude.
 */
export type PagSeguroCardDeclineReason =
  | 'INSUFFICIENT_FUNDS'
  | 'CARD_DATA'
  | 'AUTHENTICATION'
  | 'ANTIFRAUD'
  | 'ISSUER_UNAVAILABLE'
  | 'GENERIC';

/**
 * O QUE O CLIENTE LE quando o cartao nao passa.
 *
 * Regras destas frases: dizem o que fazer AGORA, nao repetem nada que o
 * provedor escreveu, nao citam dado do portador e — no caso de antifraude —
 * NAO dizem que foi antifraude. Contar a um fraudador qual verificacao pegou
 * ele e dar o mapa; contar a um cliente honesto que ele pareceu fraude e pior
 * ainda. Nos dois casos a saida util e a mesma: use outra forma de pagamento.
 */
const CARD_DECLINE_MESSAGES: Record<PagSeguroCardDeclineReason, string> = {
  INSUFFICIENT_FUNDS:
    'O cartão não tem limite disponível para este valor. Tente outro cartão ou outra forma de pagamento.',
  CARD_DATA:
    'Confira os dados do cartão (número, validade e código de segurança) e tente novamente.',
  AUTHENTICATION:
    'A verificação com o banco emissor não foi concluída. Refaça o pagamento e conclua a confirmação no aplicativo do seu banco.',
  ANTIFRAUD:
    'Não foi possível concluir a compra com este cartão. Use outro cartão ou outra forma de pagamento.',
  ISSUER_UNAVAILABLE:
    'O banco emissor não respondeu a tempo. Tente novamente em alguns minutos ou use outra forma de pagamento.',
  GENERIC:
    'Não foi possível concluir o pagamento com este cartão. Tente outro cartão ou outra forma de pagamento.',
};

function normalizeProviderText(value: unknown): string {
  const raw =
    typeof value === 'string'
      ? value
      : typeof value === 'number'
        ? String(value)
        : '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

function classifyDecline(
  charge: Record<string, unknown>,
  threeDSStatus: string | null,
): PagSeguroCardDeclineReason {
  const response = isRecord(charge.payment_response)
    ? charge.payment_response
    : {};
  const text = `${normalizeProviderText(response.code)} ${normalizeProviderText(
    response.message,
  )}`;
  const auth = normalizeProviderText(threeDSStatus);
  if (
    /NOT_AUTHENTICATED|NAO_AUTENTICAD|FAILED|REJECTED|UNAVAILABLE/.test(auth) ||
    /AUTENTICAC|3DS|3-D SECURE|NAO AUTENTICAD/.test(text)
  ) {
    return 'AUTHENTICATION';
  }
  if (/SALDO|LIMITE|INSUFICIENT|FUNDS/.test(text)) return 'INSUFFICIENT_FUNDS';
  if (
    /VALIDADE|EXPIRAD|VENCID|CVV|CODIGO DE SEGURANCA|SECURITY CODE|DADOS DO CARTAO|CARTAO INVALIDO|INVALID CARD|NUMERO INVALIDO/.test(
      text,
    )
  ) {
    return 'CARD_DATA';
  }
  if (/FRAUDE|ANTIFRAUD|RISCO|SUSPEIT|BLOQUEI/.test(text)) return 'ANTIFRAUD';
  // EMISSOR sozinho NAO entra aqui: "RECUSADA PELO EMISSOR" e recusa dura, e
  // mandar o cliente "tentar em alguns minutos" seria uma mentira educada.
  if (/INDISPONIVEL|FORA DO AR|TIMEOUT|SEM RESPOSTA|COMUNICACAO/.test(text)) {
    return 'ISSUER_UNAVAILABLE';
  }
  return 'GENERIC';
}

export interface PagSeguroPixCharge {
  providerChargeId: string;
  qrText: string | null;
  qrImageUrl: string | null;
  status: string;
  expiresAtIso: string | null;
}

export interface PagSeguroChargeStatus {
  providerChargeId: string;
  /** true quando o provedor confirma pagamento (charge PAID). */
  paid: boolean;
  providerStatus: string;
  /**
   * Id da CHARGE paga (CHAR_...) dentro do pedido (ORDE_...). E ele — nao o
   * id do pedido — que a API de estorno (`POST /charges/{id}/cancel`) exige.
   */
  paidChargeId: string | null;
  /**
   * Id da charge CANCELED, quando o pedido ja teve estorno total processado.
   * E a prova que a retentativa de um estorno com resposta perdida encontra.
   */
  canceledChargeId: string | null;
  /**
   * Id da charge AUTORIZADA e ainda NAO capturada — so cartao chega nesse
   * estado. E ele que a retentativa de uma captura com resposta perdida
   * procura: sem este campo, uma autorizacao viva ficaria invisivel (`paid`
   * e false, `paidChargeId` e null) e o limite do cliente ficaria preso ate
   * o provedor expirar sozinho.
   */
  authorizedChargeId: string | null;
  /**
   * Centavos que o provedor afirma ter CAPTURADO na charge PAID
   * (`amount.summary.paid`, com `amount.value` como reserva). E o numero que
   * a liquidacao confere contra `PaymentCharge.amountCents` antes de levar
   * dinheiro ao razao: um PAID de 10 centavos NUNCA liquida uma conta de
   * 5.000. Null = o provedor nao informou valor legivel.
   */
  paidCents: number | null;
  /** Total ja estornado segundo `amount.summary.refunded` (null = ilegivel). */
  refundedCents: number | null;
  /** Taxa retida pelo gateway, quando o provedor a informa. Null = nao veio. */
  feeCents: number | null;
  /** Data do deposito na conta do dono, quando informada. Null = nao veio. */
  settlementDateIso: string | null;
  /**
   * Retrato do cartao da charge relevante — nulo em cobranca Pix, que nao tem
   * bandeira nem parcela. Sempre projetado campo a campo (`cardPortrait`).
   */
  card: PagSeguroCardPortrait | null;
}

/**
 * O RETRATO DO CARTAO — os cinco campos de `PaymentCharge`, e nada mais.
 *
 * Nao existe aqui numero, validade nem CVV, cifrados ou nao. E o que um humano
 * precisa para RECONHECER a cobranca na fatura e para o suporte do PagBank
 * achar a transacao; qualquer campo alem disso seria escopo PCI comprado de
 * graca.
 */
export interface PagSeguroCardPortrait {
  brand: string | null;
  last4: string | null;
  installments: number | null;
  threeDSStatus: string | null;
  authorizationCode: string | null;
}

export interface PagSeguroRefund {
  /** Id da charge cancelada no provedor — vira o comprovante do estorno. */
  providerRefundId: string;
  status: string;
  /** Valor CONFIRMADO pelo provedor — ja validado contra o pedido. */
  refundedCents: number;
}

/**
 * ENTRADA DA COBRANCA DE CARTAO — repare no que NAO esta aqui.
 *
 * Nao ha `pan`, `number`, `expMonth`, `expYear` nem `cvv`. Nao ha porque nao
 * pode haver: o unico dado do cartao que este processo conhece e
 * `encryptedCard`, o blob que o navegador produziu com a chave publica do
 * PagBank. Adicionar qualquer um daqueles campos coloca a empresa dentro do
 * escopo PCI-DSS no mesmo commit.
 */
export interface PagSeguroCardChargeInput {
  /** Referencia LOCAL da cobranca — o mesmo id que vira x-idempotency-key. */
  referenceId: string;
  amountCents: number;
  /** `CREDIT` parcela; `DEBIT` nao parcela e exige 3DS. */
  kind: 'CREDIT' | 'DEBIT';
  /**
   * BLOB CIFRADO NO NAVEGADOR com a chave publica do PagBank. Opaco: nao e
   * lido, nao e recortado, nao e persistido e nao e logado — so repassado.
   */
  encryptedCard: string;
  installments: number;
  /**
   * Nome impresso no cartao. E dado do portador PERMITIDO por PCI, e viaja
   * porque o antifraude do provedor o exige; nunca aparece em mensagem de erro.
   */
  holderName: string;
  /** CPF/CNPJ do portador, quando o antifraude do provedor pedir. */
  holderTaxId?: string;
  /**
   * `true` autoriza E captura numa chamada so. `false` deixa a charge
   * AUTHORIZED esperando `captureCharge` — o modo certo quando a loja so quer
   * cobrar de fato no aceite do pedido, e o unico que torna `voidCharge` util.
   */
  capture: boolean;
  /**
   * Id da sessao 3-D Secure produzida pelo SDK do navegador. Ausente no credito
   * significa cobranca sem autenticacao (o prejuizo de um chargeback fica com a
   * loja); ausente no debito e recusa pre-flight, porque debito online sem 3DS
   * nao existe no Brasil.
   */
  threeDSecureId?: string;
  /** Como a compra aparece na fatura do cliente. */
  softDescriptor?: string;
  description?: string;
  customer?: { name: string; email: string; taxId?: string };
  /** O PagBank recusa cartao sem `items` (400 medido no sandbox, 02/11/2026). */
  items?: ReadonlyArray<{
    name: string;
    quantity: number;
    unitAmountCents: number;
  }>;
  idempotencyKey: string;
}

/**
 * DESFECHO DA COBRANCA DE CARTAO — inclusive a recusa.
 *
 * Recusa NAO e excecao: e um fato que o provedor afirmou, com retrato de cartao
 * junto, e que o razao precisa gravar (`PaymentChargeStatus.FAILED`) para o
 * cliente ver "cartao recusado" em vez de "erro". Excecao aqui e reservada para
 * o que NAO SABEMOS — HTTP fora do ar, corpo ilegivel, envelope novo.
 */
export interface PagSeguroCardCharge {
  /** Id do PEDIDO (ORDE_...) — o que `consultCharge` consulta. */
  providerOrderId: string;
  /** Id da CHARGE (CHAR_...) — o que captura, cancelamento e estorno exigem. */
  providerChargeId: string | null;
  status: string;
  /** Dinheiro CAPTURADO e confirmado pelo provedor. */
  paid: boolean;
  /** Limite reservado no cliente, dinheiro ainda NAO capturado. */
  authorized: boolean;
  declined: boolean;
  /** Nulo quando nao houve recusa. */
  declineReason: PagSeguroCardDeclineReason | null;
  /** Texto pronto para o cliente ler. Nulo quando nao houve recusa. */
  customerMessage: string | null;
  card: PagSeguroCardPortrait;
  /** `amount.summary.paid` — null quando o provedor nao informou. */
  capturedCents: number | null;
  feeCents: number | null;
  settlementDateIso: string | null;
}

/** Comprovante de captura de uma autorizacao — valor validado por centavo. */
export interface PagSeguroCardCapture {
  providerChargeId: string;
  status: string;
  /** Valor CONFIRMADO pelo provedor, ja conferido contra o pedido. */
  capturedCents: number;
  card: PagSeguroCardPortrait;
  feeCents: number | null;
  settlementDateIso: string | null;
}

/**
 * Comprovante de CANCELAMENTO DE AUTORIZACAO (void) — que nao e estorno.
 *
 * Cancelar uma autorizacao devolve LIMITE, nao dinheiro: nada foi capturado,
 * entao `amount.summary.refunded` costuma vir zero ou nem vir. Por isso o void
 * NAO usa a validacao por centavo do estorno — exigir `refunded === valor` aqui
 * reprovaria todo cancelamento legitimo. O numero e devolvido como o provedor o
 * informou (null = nao informou) para quem chama decidir.
 */
export interface PagSeguroCardVoid {
  providerChargeId: string;
  status: string;
  refundedCents: number | null;
}

/**
 * O QUE O PROVEDOR RECLAMOU, EM VEZ DE SO O NUMERO DA RECUSA.
 *
 * "HTTP 400" sozinho custou duas rodadas inteiras de diagnostico em 18/08/2026:
 * a primeira recusa era `customer` ausente, a segunda era
 * `buyer email must not be equals to merchant email` — uma regra que nenhuma
 * documentacao nossa poderia adivinhar e que so o corpo da resposta dizia. O
 * operador via "erro ao gerar QR" e o log via um codigo generico.
 *
 * Extrai APENAS os campos de validacao (`code`, `parameter_name`,
 * `description`), nunca o corpo cru: resposta de provedor pode carregar eco de
 * requisicao, e o corpo da requisicao tem dado do pagador. Limitado a tres
 * mensagens para nao transformar log em despejo.
 */
function validationDetail(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const lista = (body as Record<string, unknown>).error_messages;
  if (!Array.isArray(lista)) return '';
  const partes = lista
    .slice(0, 3)
    .map((item) => {
      if (!item || typeof item !== 'object') return '';
      const e = item as Record<string, unknown>;
      const campo =
        typeof e.parameter_name === 'string' ? e.parameter_name : '';
      const texto = typeof e.description === 'string' ? e.description : '';
      const codigo = typeof e.code === 'string' ? e.code : '';
      return [codigo, campo, texto].filter(Boolean).join(' ');
    })
    .filter(Boolean);
  return partes.length ? ` Provedor: ${partes.join('; ')}.` : '';
}

@Injectable()
export class PagSeguroClient {
  constructor(
    protected readonly config: ConfigService,
    @Optional()
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly configuredHttp?: IntegrationHttpTransport,
  ) {}

  enabled(): boolean {
    return Boolean(this.token());
  }

  environment(): 'sandbox' | 'production' {
    return this.config.get<string>('PAGSEGURO_ENV', 'sandbox') === 'production'
      ? 'production'
      : 'sandbox';
  }

  /**
   * Como o Pix vai no corpo do pedido. A conta global segue em `qr_codes`; a
   * conta do restaurante (`PagBankAccountClient`) sobrescreve com o formato novo.
   */
  protected pixOrderPayment(input: {
    referenceId: string;
    amountCents: number;
    expiresAtIso: string;
  }): Record<string, unknown> {
    return {
      qr_codes: [
        {
          amount: { value: input.amountCents },
          expiration_date: input.expiresAtIso,
        },
      ],
    };
  }

  /** Cria um pedido com QR Code Pix dinâmico para o valor da cobrança. */
  async createPixCharge(input: {
    referenceId: string;
    amountCents: number;
    expiresAtIso: string;
    idempotencyKey: string;
    /** Nome de quem paga, quando o sistema sabe. Conta de mesa e anonima. */
    payerName?: string;
  }): Promise<PagSeguroPixCharge> {
    const callbackUrl = this.webhookUrl();
    const payer = this.payerIdentity();
    const response = await this.http().request({
      method: 'POST',
      url: `${this.baseUrl()}/orders`,
      headers: {
        ...this.headers(),
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({
        reference_id: input.referenceId,
        customer: {
          // 60 e o teto do provedor; nome longo derrubaria a cobranca por um
          // detalhe que nao tem nada a ver com dinheiro.
          name: (input.payerName?.trim() || 'Cliente').slice(0, 60),
          email: payer.email,
          tax_id: payer.taxId,
        },
        ...this.pixOrderPayment(input),
        // Declarado NO PEDIDO porque o painel de sandbox nao tem cadastro de
        // webhook. Sem esta chave o callback nunca sai e a descoberta do
        // pagamento depende so da varredura do reconciliador. Omitida quando
        // nao configurada: um pedido sem a chave e valido, um pedido com a
        // chave errada manda o provedor bater na porta errada para sempre.
        ...(callbackUrl ? { notification_urls: [callbackUrl] } : {}),
      }),
    });
    if (response.status < 200 || response.status >= 300) {
      const falha = new IntegrationAdapterError(
        'PAGSEGURO_CHARGE_FAILED',
        `Criacao de cobranca Pix recusada com HTTP ${response.status}.${validationDetail(response.body)}`,
        response.status >= 500 || response.status === 429,
      );
      falha.providerCauses = providerCausesOf(response.status, response.body);
      throw falha;
    }
    const body = (response.body ?? {}) as Record<string, unknown>;
    const providerChargeId = typeof body.id === 'string' ? body.id : '';
    if (!providerChargeId) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CHARGE_INVALID',
        'Resposta de cobranca sem id.',
      );
    }
    const qr = Array.isArray(body.qr_codes)
      ? ((body.qr_codes[0] ?? {}) as Record<string, unknown>)
      : pixDaCobranca(body);
    const links = Array.isArray(qr.links) ? qr.links : [];
    const png = links.find(
      (link) =>
        link &&
        typeof link === 'object' &&
        typeof (link as Record<string, unknown>).media === 'string' &&
        ((link as Record<string, unknown>).media as string).includes('image'),
    ) as Record<string, unknown> | undefined;

    return {
      providerChargeId,
      qrText: typeof qr.text === 'string' ? qr.text : null,
      qrImageUrl: png && typeof png.href === 'string' ? png.href : null,
      status: typeof body.status === 'string' ? body.status : 'PENDING',
      expiresAtIso:
        typeof qr.expiration_date === 'string' ? qr.expiration_date : null,
    };
  }

  /**
   * Consulta AUTORITATIVA da cobrança — o webhook nunca é confiado; quem
   * decide "pago" é esta resposta do provedor.
   */
  async consultCharge(
    providerChargeId: string,
  ): Promise<PagSeguroChargeStatus> {
    const response = await this.http().request({
      method: 'GET',
      url: `${this.baseUrl()}/orders/${encodeURIComponent(providerChargeId)}`,
      headers: this.headers(),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CONSULT_FAILED',
        `Consulta de cobranca recusada com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    // FALHA FECHADA em corpo ilegivel. Um 200 com HTML de gateway ou um
    // envelope de schema novo NAO e prova de "nao pago": tratar lixo como
    // nao-pago ja marcou cobranca vencida como EXPIRED com dinheiro dentro do
    // provedor. Sem `id` legivel (ou com `charges` que nao e lista de
    // objetos), a consulta e recusada como erro classificado e retryable.
    const body = response.body;
    if (!isRecord(body) || typeof body.id !== 'string' || !body.id) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CONSULT_INVALID',
        'Consulta 2xx com corpo ilegivel — impossivel afirmar nao-pago.',
        true,
      );
    }
    const rawCharges = body.charges ?? [];
    if (
      !Array.isArray(rawCharges) ||
      rawCharges.some((charge) => !isRecord(charge))
    ) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CONSULT_INVALID',
        'Consulta 2xx com bloco de charges fora do contrato.',
        true,
      );
    }
    const charges = rawCharges.filter(isRecord);
    const paidCharge = charges.find((charge) => charge.status === 'PAID');
    const canceledCharge = charges.find(
      (charge) => charge.status === 'CANCELED',
    );
    // So cartao chega em AUTHORIZED. Um pedido Pix nunca tem essa charge, e por
    // isso o campo simplesmente fica nulo no trilho antigo.
    const authorizedCharge = charges.find(
      (charge) => charge.status === 'AUTHORIZED',
    );
    const firstChargeStatus = charges[0]?.status;
    const providerStatus = paidCharge
      ? 'PAID'
      : typeof body.status === 'string'
        ? body.status
        : typeof firstChargeStatus === 'string'
          ? firstChargeStatus
          : 'PENDING';
    const refundedCents = paidCharge
      ? refundedSummaryCents(paidCharge)
      : canceledCharge
        ? refundedSummaryCents(canceledCharge)
        : null;
    return {
      providerChargeId,
      paid: Boolean(paidCharge),
      providerStatus,
      paidChargeId:
        paidCharge && typeof paidCharge.id === 'string' && paidCharge.id
          ? paidCharge.id
          : null,
      canceledChargeId:
        canceledCharge &&
        typeof canceledCharge.id === 'string' &&
        canceledCharge.id
          ? canceledCharge.id
          : null,
      authorizedChargeId:
        authorizedCharge &&
        typeof authorizedCharge.id === 'string' &&
        authorizedCharge.id
          ? authorizedCharge.id
          : null,
      paidCents: paidCharge ? paidChargeCents(paidCharge) : null,
      refundedCents,
      // Sempre da charge PAGA: e ela que carrega o dinheiro que entrou. Uma
      // charge cancelada nao tem taxa a reter nem deposito a fazer.
      feeCents: paidCharge ? feeSummaryCents(paidCharge) : null,
      settlementDateIso: paidCharge ? settlementDateIso(paidCharge) : null,
      card: this.portraitOf(
        paidCharge ?? authorizedCharge ?? canceledCharge ?? charges[0],
      ),
    };
  }

  /**
   * COBRANCA DE CARTAO (credito/debito) com o cartao JA CIFRADO no navegador.
   *
   * O que sai daqui pelo fio: valor, parcelas, nome do portador e um blob
   * opaco. O PAN nao passa por este processo em nenhum momento — e antes de
   * qualquer byte sair, `assertCardPayloadSafe` recusa (sem despachar) um
   * payload que pareca conter numero de cartao.
   *
   * Recusa do emissor/antifraude NAO lanca: volta como `declined` com motivo e
   * texto pronto para o cliente. Lanca so o desconhecido — HTTP fora do ar,
   * corpo ilegivel, pedido criado sem charge.
   */
  async createCardCharge(
    input: PagSeguroCardChargeInput,
  ): Promise<PagSeguroCardCharge> {
    this.assertCardPayloadSafe(input);
    const callbackUrl = this.webhookUrl();
    const response = await this.http().request({
      method: 'POST',
      url: `${this.baseUrl()}/orders`,
      headers: {
        ...this.headers(),
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({
        reference_id: input.referenceId,
        ...(input.customer
          ? {
              customer: {
                name: input.customer.name,
                email: input.customer.email,
                ...(input.customer.taxId
                  ? { tax_id: input.customer.taxId }
                  : {}),
              },
            }
          : {}),
        ...(input.items?.length
          ? {
              items: input.items.map((item) => ({
                name: item.name,
                quantity: item.quantity,
                unit_amount: item.unitAmountCents,
              })),
            }
          : {}),
        charges: [
          {
            reference_id: input.referenceId,
            ...(input.description ? { description: input.description } : {}),
            amount: { value: input.amountCents, currency: 'BRL' },
            payment_method: {
              type: input.kind === 'DEBIT' ? 'DEBIT_CARD' : 'CREDIT_CARD',
              installments: input.installments,
              capture: input.capture,
              ...(input.softDescriptor
                ? { soft_descriptor: input.softDescriptor }
                : {}),
              card: {
                encrypted: input.encryptedCard,
                // EXPLICITO, e nunca `true`: guardar o cartao no cofre do
                // provedor sob nossa conta cria um dado novo com dono nosso —
                // decisao de Owner/Legal, item de BLK-CARD-001, nao default de
                // implementacao.
                store: false,
                holder: {
                  name: input.holderName,
                  ...(input.holderTaxId ? { tax_id: input.holderTaxId } : {}),
                },
              },
              ...(input.threeDSecureId
                ? {
                    authentication_method: {
                      type: 'THREEDS',
                      id: input.threeDSecureId,
                    },
                  }
                : {}),
            },
          },
        ],
        ...(callbackUrl ? { notification_urls: [callbackUrl] } : {}),
      }),
    });
    if (response.status < 200 || response.status >= 300) {
      const recusa = new IntegrationAdapterError(
        'PAGSEGURO_CARD_CHARGE_FAILED',
        withProviderCodes(
          `Criacao de cobranca de cartao recusada com HTTP ${response.status}.`,
          response.body,
        ),
        response.status >= 500 || response.status === 429,
      );
      // O 400 de validacao e a prova de que o pedido nao nasceu: quem
      // classifica a recusa na criacao exige exatamente este status.
      recusa.httpStatus = response.status;
      recusa.providerCauses = providerCausesOf(response.status, response.body);
      throw recusa;
    }
    const body = response.body;
    if (!isRecord(body) || typeof body.id !== 'string' || !body.id) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CARD_CHARGE_INVALID',
        'Resposta de cobranca de cartao sem id de pedido.',
        true,
      );
    }
    const rawCharges = body.charges;
    const charge =
      Array.isArray(rawCharges) && isRecord(rawCharges[0])
        ? rawCharges[0]
        : null;
    if (!charge) {
      // 2xx com pedido criado e SEM charge: o cartao pode ter sido cobrado do
      // outro lado. Falhar fechado (retryable) manda a retentativa com a MESMA
      // chave, que o provedor dedupe, em vez de inventar um desfecho.
      throw new IntegrationAdapterError(
        'PAGSEGURO_CARD_CHARGE_INVALID',
        'Pedido de cartao criado sem charge legivel — desfecho desconhecido.',
        true,
      );
    }
    const status = typeof charge.status === 'string' ? charge.status : '';
    const card = cardPortrait(charge);
    const paid = status === 'PAID';
    const authorized = status === 'AUTHORIZED';
    const declined = status === 'DECLINED' || status === 'CANCELED';
    const declineReason = declined
      ? classifyDecline(charge, card.threeDSStatus)
      : null;
    return {
      providerOrderId: body.id,
      providerChargeId:
        typeof charge.id === 'string' && charge.id ? charge.id : null,
      status: status || 'PENDING',
      paid,
      authorized,
      declined,
      declineReason,
      customerMessage: declineReason
        ? CARD_DECLINE_MESSAGES[declineReason]
        : null,
      card,
      capturedCents: paidSummaryCents(charge),
      feeCents: paid ? feeSummaryCents(charge) : null,
      settlementDateIso: paid ? settlementDateIso(charge) : null,
    };
  }

  /**
   * CAPTURA de uma charge AUTORIZADA — o momento em que o limite reservado
   * vira dinheiro.
   *
   * Validado POR CENTAVO como o estorno: `amount.summary.paid` tem de bater
   * EXATAMENTE com o valor pedido. Sem isso, a resposta cacheada de uma
   * tentativa anterior (com outro valor) viraria comprovante do valor errado no
   * razao — o mesmo defeito que a validacao do estorno existe para impedir.
   */
  async captureCharge(input: {
    providerChargeId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<PagSeguroCardCapture> {
    const response = await this.http().request({
      method: 'POST',
      url: `${this.baseUrl()}/charges/${encodeURIComponent(
        input.providerChargeId,
      )}/capture`,
      headers: {
        ...this.headers(),
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({ amount: { value: input.amountCents } }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CAPTURE_FAILED',
        withProviderCodes(
          `Captura da cobranca recusada com HTTP ${response.status}.`,
          response.body,
        ),
        response.status >= 500 || response.status === 429,
      );
    }
    const body = response.body;
    if (!isRecord(body) || typeof body.id !== 'string' || !body.id) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CAPTURE_INVALID',
        'Resposta 2xx de captura sem charge legivel — desfecho desconhecido.',
        true,
      );
    }
    const status = typeof body.status === 'string' ? body.status : '';
    const card = cardPortrait(body);
    if (status !== 'PAID') {
      const reason = classifyDecline(body, card.threeDSStatus);
      throw new IntegrationAdapterError(
        'PAGSEGURO_CAPTURE_REFUSED',
        `Provedor respondeu 2xx mas a charge ficou ${
          status || 'sem status'
        } em vez de PAID (motivo classificado: ${reason}).`,
      );
    }
    const capturedCents = paidSummaryCents(body);
    if (capturedCents === null) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CAPTURE_INVALID',
        'Comprovante 2xx sem amount.summary.paid legivel — impossivel validar o valor capturado.',
        true,
      );
    }
    if (capturedCents !== input.amountCents) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_CAPTURE_MISMATCH',
        `Provedor confirma ${capturedCents} centavos capturados, mas o pedido foi de ${input.amountCents} — conciliar manualmente.`,
      );
    }
    return {
      providerChargeId: body.id,
      status,
      capturedCents,
      card,
      feeCents: feeSummaryCents(body),
      settlementDateIso: settlementDateIso(body),
    };
  }

  /**
   * CANCELAMENTO DA AUTORIZACAO (void) — devolve LIMITE, nao dinheiro.
   *
   * Mesma rota do estorno (`POST /charges/{id}/cancel`), semantica diferente:
   * como nada foi capturado, nao ha valor a validar por centavo, e exigir
   * `summary.refunded === valor` aqui reprovaria todo void legitimo. O que este
   * metodo exige e o unico fato que importa: a charge ficou CANCELED. Se ela
   * voltar PAID, o void NAO aconteceu e o limite do cliente continua preso —
   * isso e recusa, nunca sucesso silencioso.
   *
   * Charge JA CAPTURADA nao se cancela por aqui: use `refundCardCharge`, que
   * valida o dinheiro que volta.
   */
  async voidCharge(input: {
    providerChargeId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<PagSeguroCardVoid> {
    const response = await this.http().request({
      method: 'POST',
      url: `${this.baseUrl()}/charges/${encodeURIComponent(
        input.providerChargeId,
      )}/cancel`,
      headers: {
        ...this.headers(),
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({ amount: { value: input.amountCents } }),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_VOID_FAILED',
        withProviderCodes(
          `Cancelamento da autorizacao recusado com HTTP ${response.status}.`,
          response.body,
        ),
        response.status >= 500 || response.status === 429,
      );
    }
    const body = response.body;
    if (!isRecord(body) || typeof body.id !== 'string' || !body.id) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_VOID_INVALID',
        'Resposta 2xx de cancelamento sem charge legivel — desfecho desconhecido.',
        true,
      );
    }
    const status = typeof body.status === 'string' ? body.status : '';
    if (status !== 'CANCELED') {
      throw new IntegrationAdapterError(
        'PAGSEGURO_VOID_REFUSED',
        `Provedor respondeu 2xx mas a charge ficou ${
          status || 'sem status'
        } em vez de CANCELED — autorizacao segue de pe.`,
      );
    }
    return {
      providerChargeId: body.id,
      status,
      refundedCents: refundedSummaryCents(body),
    };
  }

  /**
   * ESTORNO de uma cobranca de cartao JA CAPTURADA.
   *
   * E a MESMA rota e a MESMA validacao por centavo do Pix — de proposito. O
   * comprovante so vale se `amount.summary.refunded` bater exatamente com o
   * valor pedido, e as duas semanticas de cancel (charge CANCELED, ou charge
   * PAID com refunded incrementado) continuam aceitas ate a homologacao real.
   * Uma segunda implementacao seria uma segunda resposta para "quanto voltou",
   * e a diferenca entre elas so apareceria no fechamento do mes.
   *
   * Autorizacao NAO CAPTURADA nao passa por aqui: la nao ha dinheiro para
   * voltar e o comprovante correto e o de `voidCharge`.
   */
  async refundCardCharge(input: {
    providerPaidChargeId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<PagSeguroRefund> {
    return this.cancelWithRefundProof(input);
  }

  /** Retrato de cartao de uma charge qualquer — nulo quando nao ha charge. */
  private portraitOf(
    charge: Record<string, unknown> | undefined,
  ): PagSeguroCardPortrait | null {
    if (!charge) return null;
    const portrait = cardPortrait(charge);
    const empty =
      portrait.brand === null &&
      portrait.last4 === null &&
      portrait.installments === null &&
      portrait.threeDSStatus === null &&
      portrait.authorizationCode === null;
    return empty ? null : portrait;
  }

  /**
   * A PAREDE DE PCI, e ela roda ANTES do fio.
   *
   * Todo campo de texto que este client despacha e varrido por
   * `looksLikeCardNumber`. Se algum deles carregar uma sequencia com cara de
   * PAN, a requisicao e recusada com `neverDispatched` — a unica marca que
   * autoriza tratar um comando de dinheiro como TRANSIENT, porque aqui e um
   * fato: nada saiu.
   *
   * A mensagem do erro nomeia o CAMPO e jamais o valor. Um guard de vazamento
   * que imprime o que achou e o proprio vazamento.
   */
  private assertCardPayloadSafe(input: PagSeguroCardChargeInput): void {
    const refuse = (code: string, message: string): never => {
      throw new IntegrationAdapterError(code, message, false, true);
    };
    const scanned: [string, unknown][] = [
      ['cartao cifrado', input.encryptedCard],
      ['nome do portador', input.holderName],
      ['documento do portador', input.holderTaxId],
      ['referencia', input.referenceId],
      ['descricao', input.description],
      ['identificador na fatura', input.softDescriptor],
      ['id 3DS', input.threeDSecureId],
      ['nome do cliente', input.customer?.name],
      ['email do cliente', input.customer?.email],
      ['documento do cliente', input.customer?.taxId],
      ...(input.items ?? []).map((item): [string, unknown] => [
        'nome do item',
        item.name,
      ]),
    ];
    for (const [field, value] of scanned) {
      if (typeof value === 'string' && looksLikeCardNumber(value)) {
        refuse(
          'PAGSEGURO_CARD_UNSAFE_PAYLOAD',
          `Campo "${field}" contem sequencia com aparencia de numero de cartao — envio recusado antes de sair do processo (escopo PCI).`,
        );
      }
    }
    if (
      typeof input.encryptedCard !== 'string' ||
      !input.encryptedCard.trim()
    ) {
      refuse(
        'PAGSEGURO_CARD_INPUT_INVALID',
        'Cartao cifrado ausente — o navegador nao produziu o blob da chave publica.',
      );
    }
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      refuse(
        'PAGSEGURO_CARD_INPUT_INVALID',
        'Valor da cobranca de cartao tem de ser inteiro positivo em centavos.',
      );
    }
    if (
      !Number.isInteger(input.installments) ||
      input.installments < 1 ||
      input.installments > 24
    ) {
      refuse(
        'PAGSEGURO_CARD_INPUT_INVALID',
        'Numero de parcelas fora da faixa aceita (1 a 24).',
      );
    }
    if (input.kind === 'DEBIT' && input.installments !== 1) {
      refuse(
        'PAGSEGURO_CARD_INPUT_INVALID',
        'Debito online nao parcela — parcelas tem de ser 1.',
      );
    }
    if (input.kind === 'DEBIT' && !input.threeDSecureId) {
      // Nao e preferencia nossa: debito online sem 3DS nao e aceito pelas
      // bandeiras no Brasil. Recusar aqui evita mandar o cliente digitar o
      // cartao para receber a recusa do outro lado.
      refuse(
        'PAGSEGURO_CARD_3DS_REQUIRED',
        'Debito online exige autenticacao 3-D Secure concluida no navegador.',
      );
    }
  }

  /**
   * Estorno (cancel) de uma charge Pix JA PAGA. A API do PagBank cancela a
   * CHARGE (CHAR_...), nao o pedido — o id vem de `consultCharge.paidChargeId`.
   * `x-idempotency-key` derivada da cobranca local: repetir o estorno depois
   * de uma resposta perdida nao devolve o dinheiro duas vezes no provedor.
   *
   * O comprovante e validado POR CENTAVO: `amount.summary.refunded` tem de
   * ser exatamente o valor pedido (piloto = um estorno por cobranca), senao a
   * resposta cacheada de uma tentativa anterior com OUTRO valor viraria
   * comprovante do valor errado no razao. Duas semanticas de cancel sao
   * aceitas ate a homologacao real (BLK-PIX-001 — item explicito do
   * checklist): charge CANCELED (total) ou charge mantida PAID com
   * summary.refunded incrementado (parcial).
   */
  async refundPixCharge(input: {
    providerPaidChargeId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<PagSeguroRefund> {
    return this.cancelWithRefundProof(input);
  }

  /**
   * O ESTORNO, uma vez so — usado por Pix e por cartao.
   *
   * Duas copias desta validacao seriam duas respostas para "quantos centavos
   * voltaram?", e a divergencia entre elas so apareceria no fechamento do mes.
   * Os codigos de erro sao os mesmos nos dois trilhos de proposito: quem trata
   * `PAGSEGURO_REFUND_MISMATCH` na fila de conciliacao nao precisa saber se o
   * dinheiro tinha entrado por QR ou por cartao.
   */
  private async cancelWithRefundProof(input: {
    providerPaidChargeId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<PagSeguroRefund> {
    const response = await this.http().request({
      method: 'POST',
      url: `${this.baseUrl()}/charges/${encodeURIComponent(
        input.providerPaidChargeId,
      )}/cancel`,
      headers: {
        ...this.headers(),
        'x-idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({ amount: { value: input.amountCents } }),
    });
    if (response.status < 200 || response.status >= 300) {
      const falha = new IntegrationAdapterError(
        'PAGSEGURO_REFUND_FAILED',
        `Estorno da cobranca recusado com HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
      falha.providerCauses = providerCausesOf(response.status, response.body);
      throw falha;
    }
    const body = response.body;
    if (!isRecord(body) || typeof body.id !== 'string' || !body.id) {
      // 2xx com corpo ilegivel: o estorno PODE ter acontecido no provedor.
      // Falhar fechado obriga o operador a repetir com a MESMA chave (que o
      // provedor dedupe) em vez de o codigo adivinhar um desfecho.
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_INVALID',
        'Resposta 2xx de estorno sem charge legivel — desfecho desconhecido.',
        true,
      );
    }
    const status = typeof body.status === 'string' ? body.status : '';
    if (status !== 'CANCELED' && status !== 'PAID') {
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_REFUSED',
        `Provedor respondeu 2xx mas a charge ficou ${status || 'sem status'} em vez de CANCELED/PAID.`,
      );
    }
    const refundedCents = refundedSummaryCents(body);
    if (refundedCents === null) {
      // Comprovante sem valor legivel: o dinheiro PODE ter saido, mas nao ha
      // como validar o centavo. Falha fechada e retryable — a MESMA chave
      // devolve o mesmo comprovante, nunca um segundo estorno.
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_INVALID',
        'Comprovante 2xx sem amount.summary.refunded legivel — impossivel validar o valor estornado.',
        true,
      );
    }
    if (status === 'PAID' && refundedCents <= 0) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_REFUSED',
        'Provedor manteve a charge PAID sem nada estornado — estorno nao aplicado.',
      );
    }
    if (refundedCents !== input.amountCents) {
      // Divergencia = resposta cacheada de outra tentativa (dedupe da chave)
      // ou semantica inesperada do provedor. O razao NUNCA copia o pedido, so
      // o comprovante — e um comprovante divergente vai para conciliacao
      // manual, nao para os livros. Nao-retryable: repetir com a mesma chave
      // devolve o mesmo comprovante divergente.
      throw new IntegrationAdapterError(
        'PAGSEGURO_REFUND_MISMATCH',
        `Provedor confirma ${refundedCents} centavos estornados, mas o pedido foi de ${input.amountCents} — conciliar manualmente.`,
      );
    }
    return { providerRefundId: body.id, status, refundedCents };
  }

  protected baseUrl(): string {
    return this.environment() === 'production' ? PRODUCTION_URL : SANDBOX_URL;
  }

  protected token(): string {
    return this.config.get<string>('PAGSEGURO_TOKEN', '') ?? '';
  }

  /**
   * URL de callback declarada no pedido. Vazia = chave omitida do corpo; o
   * reconciliador continua sendo a rede de seguranca, como sempre foi.
   */
  protected webhookUrl(): string {
    const url = this.config.get<string>('PAGSEGURO_WEBHOOK_URL', '') ?? '';
    return url.startsWith('https://') ? url : '';
  }

  /**
   * A IDENTIDADE DO PAGADOR, QUE O PROVEDOR EXIGE E O SISTEMA NAO TINHA.
   *
   * O PagBank recusa `POST /orders` sem `customer.name`, `customer.email` E
   * `customer.tax_id` — medido contra o sandbox real em 18/08/2026: os tres
   * ausentes dao 400 `40001 must not be null`, e so os tres juntos dao 201.
   *
   * Nao ha de onde tirar isso: `Branch` e `Tenant` tem apenas `name`, e o
   * ticket do link publico guarda nome e telefone. Pedir CPF na mesa para
   * emitir um QR mataria o recurso, e inventar um CPF valido-por-formato
   * (`12345678909` e o classico) gravaria no extrato do PagBank do dono uma
   * identidade que nao existe — ou, pior, a de uma pessoa real.
   *
   * Entao a identidade e a do PROPRIO ESTABELECIMENTO, configurada uma vez.
   * Isso e verdadeiro: quem responde pela cobranca e ele. O `name` continua
   * vindo de quem esta pagando quando o sistema sabe (pedido do link), porque
   * esse campo e livre e ajuda o dono a reconhecer a linha no extrato.
   */
  protected payerIdentity(): { email: string; taxId: string } {
    const email = (
      this.config.get<string>('PAGSEGURO_PAYER_EMAIL', '') ?? ''
    ).trim();
    const taxId = (
      this.config.get<string>('PAGSEGURO_PAYER_TAX_ID', '') ?? ''
    ).replace(/\D/g, '');
    if (!email || !taxId) {
      // Falha NOMEADA, nao 500 opaco. Sem isto o operador via "erro ao gerar
      // QR" e nao tinha como saber que faltava configuracao, nao credencial.
      throw new IntegrationAdapterError(
        'PAGSEGURO_PAYER_IDENTITY_MISSING',
        'PAGSEGURO_PAYER_EMAIL e PAGSEGURO_PAYER_TAX_ID sao obrigatorios: o PagBank recusa cobranca sem identidade do pagador. Preencha com o e-mail e o CNPJ/CPF do estabelecimento.',
      );
    }
    return { email, taxId };
  }

  private headers(): Record<string, string> {
    const token = this.token();
    if (!token) {
      throw new IntegrationAdapterError(
        'PAGSEGURO_DISABLED',
        'PAGSEGURO_TOKEN nao configurado — Pix integrado desligado.',
      );
    }
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  private http(): IntegrationHttpTransport {
    return this.configuredHttp ?? new FetchHttpTransport();
  }
}
