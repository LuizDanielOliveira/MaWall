/**
 * A MAQUINA DA COBRANCA NA MAQUININHA COM TELA (API de Orders), PURA.
 *
 * A linha `PaymentCharge` do trilho Orders (`rail = TERMINAL`,
 * `terminalProtocol = 'orders'`) nao grava a fase: ela e DERIVADA das colunas
 * por `terminalPhaseOf`. Gravar a fase ao lado do `status` abriria a porta para
 * as duas discordarem, e a discordancia num caminho de dinheiro e sempre a
 * favor de alguem que nao e o cliente (secao 2.1 da especificacao).
 *
 * Tudo aqui e funcao de (linha, retrato do provedor, agora). Nada le banco,
 * relogio ou rede: quem aplica a transicao e `card-terminal-orders.service.ts`,
 * por CAS, e quem decide o que a transicao e esta aqui. Por isso a tabela
 * inteira estado x evento (inclusive os proibidos) e provada em
 * `terminal-charge-machine.spec.ts` sem Postgres.
 *
 * As regras que nunca mudam:
 *  - o aviso nunca decide: a transicao nasce do retrato de uma CONSULTA;
 *  - o posto da order so sobe (`created` 0 < `at_terminal` 1 <
 *    `action_required` 2 < finais 3) e a versao nunca desce;
 *  - so o provedor vence uma linha com order; o MaWall nunca vence localmente
 *    (nem quando o vinculo do Mercado Pago foi refeito, S62);
 *  - linha fechada que recebe `processed` vira PAGAMENTO TARDIO, e nunca lanca
 *    sozinha (corrige o "EXPIRED vira PAID", risco 12 do legado).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { PaymentMethod } from '@prisma/client';
import type {
  PointOrderErrorKind,
  PointOrderSnapshot,
} from './point-orders.port';

// ---------------------------------------------------------------------------
// Constantes (secao 2.1). Uma por linha, com o porque.
// ---------------------------------------------------------------------------

/** O prazo da cobranca na mao: o mesmo de hoje, agora imposto pelo provedor. */
export const TERMINAL_ORDER_TTL = 'PT5M';
/** O prazo da cobranca da fila (D-23): o garcom ainda anda ate a mesa. */
export const TERMINAL_ORDER_TTL_QUEUE = 'PT15M';
/** CAS de consulta: um GET por cobranca a cada 3 s, com N telas e N replicas. */
export const TERMINAL_SYNC_MIN_INTERVAL_MS = 3_000;
/** Os instantes da repeticao do POST identico, contados do envio. */
export const TERMINAL_DISPATCH_RETRY_AT_MS: readonly number[] = Object.freeze([
  2_000, 5_000, 10_000, 20_000, 40_000, 60_000, 90_000,
]);
/** Depois disso, um POST que CRIASSE a order acenderia o aparelho tarde. */
export const TERMINAL_DISPATCH_RETRY_CUTOFF_MS = 90_000;
/**
 * A tentativa dos 90 s e o ultimo item da tabela e cai EXATAMENTE no corte, e
 * a regra #5 so deixa um POST sair com `agora < envio + 90 s`: sem ajuste ela
 * nunca sairia (ou sairia DEPOIS do corte, acendendo o aparelho tarde). Por
 * isso ela e ANTECIPADA por um intervalo de consulta da tela (3 s): a vaga dos
 * 90 s abre aos 87 s e fecha no corte. Nenhum POST sai depois de 90 s, de
 * nenhuma tentativa; vaga perdida (ninguem consultou a tempo) e janela
 * fechada, transicao 6.
 */
export const TERMINAL_DISPATCH_LAST_RETRY_LEAD_MS = 3_000;
/** Vigia do pagamento orfao depois de envio nao confirmado ou cancelado em voo. */
export const TERMINAL_UNCONFIRMED_WATCH_MS = 1_800_000;
/** Vigia depois do "Nao aprovou". */
export const TERMINAL_RELEASE_WATCH_MS = 86_400_000;
/** A vigia consulta a cada varredura nos primeiros 30 min, de hora em hora depois. */
export const TERMINAL_WATCH_SYNC_EARLY_MS = 300_000;
export const TERMINAL_WATCH_SYNC_LATE_MS = 3_600_000;
/** `action_required` sem resposta humana. */
export const TERMINAL_REVIEW_ALERT_MS = 120_000;
/** A varredura pega PENDING/orders sem consulta ha mais de 60 s. */
export const TERMINAL_STALE_SYNC_MS = 60_000;
/** Depois do prazo do provedor, sem desfecho: atencao, nunca vencimento local. */
export const TERMINAL_PROVIDER_SILENT_GRACE_MS = 90_000;
/** 202 do cancelamento sem desfecho. */
export const TERMINAL_CANCEL_PENDING_ALERT_MS = 180_000;
/** Dicas "ainda nao pegou" e "esta ligada e com sinal?". */
export const TERMINAL_QUEUED_HINT_MS = 15_000;
export const TERMINAL_QUEUED_STUCK_MS = 45_000;
/** Posse vale 12 h (um turno). */
export const TERMINAL_HOLD_MAX_MS = 43_200_000;
/** Reserva que nunca despachou e fica para tras: a varredura cancela local. */
export const TERMINAL_RESERVED_ABANDON_MS = 120_000;

/**
 * D-20 (Pix e vale-refeicao na tela da Smart). ATE O DONO APROVAR, a fila
 * manda `debit_card` e o mapeamento de `qr`/`account_money`/`voucher_card` fica
 * sem chamador: todo tipo fora de cartao cai em `TERMINAL_METHOD_UNMAPPED` e a
 * linha para em POST_BLOCKED (S60, S229). Virar esta constante e a decisao
 * escrita do dono, e nao um ajuste de codigo.
 */
export const DECISAO_D20_PIX_E_VALE_NA_SMART = false;

// ---------------------------------------------------------------------------
// Marcadores gravados em `settleError` (motivo, nao erro: secao 2.1).
// ---------------------------------------------------------------------------

export const TERMINAL_DECLINED_PREFIX = 'TERMINAL_DECLINED:';
export const TERMINAL_CANCELED_PREFIX = 'TERMINAL_CANCELED:';
export const TERMINAL_NOT_SENT_PREFIX = 'TERMINAL_NOT_SENT:';
export const TERMINAL_EXPIRED_PREFIX = 'TERMINAL_EXPIRED:';
export const TERMINAL_LATE_PAYMENT = 'TERMINAL_LATE_PAYMENT';
export const TERMINAL_METHOD_UNMAPPED_PREFIX = 'TERMINAL_METHOD_UNMAPPED:';
export const TERMINAL_ACCOUNT_CHANGED = 'TERMINAL_ACCOUNT_CHANGED';
export const TERMINAL_TARGET_ALREADY_PAID = 'TARGET_ALREADY_PAID';
/**
 * A order disse `processed` com o `reference_id`, e o `/v1/payments` RECUSOU a
 * identidade do pagamento (referencia de outra cobranca, outra conta, outro
 * ambiente, captura ou valor). PAID sem lancamento (POST_BLOCKED, atencao
 * `SETTLE_BLOCKED`, aviso de dinheiro preso): o aparelho aprovou, o MaWall nao
 * confere, e quem decide e o gerente. A conferencia que passar depois tira a
 * marca e lanca.
 */
export const TERMINAL_PAYMENT_UNVERIFIED = 'TERMINAL_PAYMENT_UNVERIFIED';

/** Prefixos do marcador de valor (`payment-charges.service.ts`), copiados por texto para este arquivo continuar puro. */
const MARCADORES_DE_VALOR = [
  'PAGSEGURO_AMOUNT_MISMATCH:',
  'PAGSEGURO_AMOUNT_UNREADABLE:',
] as const;

export type TerminalCancelOrigin =
  'API' | 'TERMINAL' | 'LOCAL' | 'UNCONFIRMED_DISPATCH';

export type TerminalNotSentReason =
  | 'BUSY_EXTERNAL'
  | 'MIN_AMOUNT'
  | 'INSTALLMENTS'
  | 'OTHER_OWNER'
  | 'REVOKED'
  | 'NOT_READY'
  | 'REJECTED';

export type TerminalExpiredOrigin = 'PROVIDER' | 'UNCONFIRMED';

/**
 * O VINCULO DO MERCADO PAGO FOI REFEITO PARA OUTRA CONTA com a order viva (S62,
 * o caminho que acontece: as duas registries resolvem a MESMA conta da
 * filial). A credencial nova nao enxerga a order da conta antiga, entao nao ha
 * consulta honesta, e o que a linha vira depende do que ela JA SABE:
 *
 *  - `processed` gravado (com ou sem o id do pagamento): o dinheiro foi visto.
 *    PAID com `TERMINAL_ACCOUNT_CHANGED` (POST_BLOCKED), "Pago em outra conta
 *    do Mercado Pago / O gerente confere antes de lancar";
 *  - qualquer outro posto (`created`, `at_terminal`, `action_required`): a
 *    linha CONTINUA PENDING com o mesmo marcador, que acende a atencao
 *    `ACCOUNT_CHANGED` e nao muda a fase. O cliente ainda pode pagar a order na
 *    conta antiga e nada aqui a enxerga: vencer localmente (soltando o alvo e
 *    o aparelho) seria abrir a segunda cobranca da mesma mesa (regras #15 e
 *    #16: so o provedor vence uma linha com order). Quem decide e o gerente.
 *
 * Se o vinculo voltar para a conta da linha, a proxima consulta le o retrato e
 * o marcador sai (`terminalTransition`).
 */
export function isAccountChangedOpen(
  row: Pick<TerminalOrderRow, 'status' | 'settleError'>,
): boolean {
  return (
    row.status === 'PENDING' && row.settleError === TERMINAL_ACCOUNT_CHANGED
  );
}

// ---------------------------------------------------------------------------
// A linha que a maquina le.
// ---------------------------------------------------------------------------

/** So as colunas que decidem a fase. `status` e texto porque a liquidacao alarga o tipo. */
export type TerminalOrderRow = {
  status: string;
  amountCents: number;
  providerChargeId: string | null;
  settleError: string | null;
  createdAt: Date;
  terminalIntentId: string | null;
  terminalOrderStatus: string | null;
  terminalOrderDetail: string | null;
  terminalOrderVersion: number | null;
  terminalDispatchedAt: Date | null;
  terminalDispatchAttempts: number;
  terminalCancelRequestedAt: Date | null;
  terminalProviderExpiresAt: Date | null;
  terminalReviewVerdict: string | null;
};

export type TerminalPhase =
  | 'RESERVED'
  | 'DISPATCHING'
  | 'QUEUED'
  | 'ON_DEVICE'
  | 'CANCEL_REQUESTED'
  | 'REVIEW'
  | 'REVIEW_SEARCHING'
  | 'PROVIDER_SILENT'
  | 'AMOUNT_HELD'
  | 'PAID'
  | 'POST_BLOCKED'
  | 'SETTLED'
  | 'DECLINED'
  | 'CANCELLED'
  | 'NOT_SENT'
  | 'EXPIRED'
  | 'RELEASED'
  | 'LATE_PAYMENT'
  | 'REFUNDED'
  | 'DISPUTED'
  | 'CHARGED_BACK';

/** As fases que deixam a linha PENDING: nenhuma delas oferece "Outro meio" (S53). */
export const TERMINAL_LIVE_PHASES: ReadonlySet<TerminalPhase> = new Set([
  'RESERVED',
  'DISPATCHING',
  'QUEUED',
  'ON_DEVICE',
  'CANCEL_REQUESTED',
  'REVIEW',
  'REVIEW_SEARCHING',
  'PROVIDER_SILENT',
  'AMOUNT_HELD',
  'PAID',
]);

export function isAmountHeldMarker(settleError: string | null): boolean {
  return MARCADORES_DE_VALOR.some((prefixo) =>
    Boolean(settleError?.startsWith(prefixo)),
  );
}

export function isLatePaymentMarker(settleError: string | null): boolean {
  return Boolean(settleError?.startsWith(TERMINAL_LATE_PAYMENT));
}

/**
 * O DINHEIRO FOI VISTO NA ORDER: `processed` (o aparelho aprovou) ou
 * `refunded` (aprovou e depois devolveu, e o primeiro retrato lido pode ja ser
 * este). A maquina trata os dois do mesmo jeito (`terminalTransition` grava o
 * id do pagamento e pede a liquidacao; `terminalPhaseOf` mostra PAID), e
 * quem decide "dinheiro visto" fora daqui (a conta trocada, o `/v1/payments`
 * sem credito) usa esta mesma regra, para nenhum dos dois esquecer o
 * `refunded` e deixar a linha PENDING com fase PAID, muda.
 */
export function orderViuDinheiro(
  row: Pick<TerminalOrderRow, 'terminalOrderStatus'>,
): boolean {
  return (
    row.terminalOrderStatus === 'processed' ||
    row.terminalOrderStatus === 'refunded'
  );
}

/**
 * As tres marcas POST_BLOCKED que a liquidacao da maquininha escreve sobre a
 * linha PAID sem lancamento: o pagamento que nao confere, a conta trocada e
 * o meio sem trilho no razao (S60).
 */
export function isTerminalPostBlockedMark(settleError: string | null): boolean {
  return (
    settleError === TERMINAL_PAYMENT_UNVERIFIED ||
    settleError === TERMINAL_ACCOUNT_CHANGED ||
    Boolean(settleError?.startsWith(TERMINAL_METHOD_UNMAPPED_PREFIX))
  );
}

/**
 * O QUE UMA MARCA POST_BLOCKED DA MAQUININHA PODE SOBRESCREVER sem apagar o
 * que a tela e a fila de atencao usam para dizer o que fazer:
 *
 *  - nada (`null`) ou outra das tres marcas: a marca nova e o fato mais novo
 *    sobre o mesmo dinheiro sem lancamento;
 *  - o marcador de valor (`PAGSEGURO_AMOUNT_*`) SO quando esta mesma
 *    passagem acabou de conferir o valor (`valorConferido`): ai ele ja nao
 *    diz nada verdadeiro. Sem conferir (a consulta recusou, a conta mudou),
 *    ele continua sendo o que a linha sabe, e a linha fica AMOUNT_HELD;
 *  - qualquer outro (`TARGET_ALREADY_PAID` da S58, falha de lancamento,
 *    marcador de estorno): fica. Ele ja acendeu o proprio aviso, e e ele que
 *    diz ao gerente o que fazer ("Estornar R$ X", "Tentar lancar").
 */
export function terminalMarkMayReplace(
  settleError: string | null,
  valorConferido: boolean,
): boolean {
  return (
    settleError === null ||
    isTerminalPostBlockedMark(settleError) ||
    (valorConferido && isAmountHeldMarker(settleError))
  );
}

/**
 * A FASE, derivada. A ordem dos testes importa: o marcador de pagamento tardio
 * vence o status (a linha continua CANCELLED/EXPIRED/FAILED de proposito, e e o
 * marcador que diz que ha dinheiro), e o marcador de valor vence o retrato da
 * order (ela diz `processed`, mas o valor nao confere).
 */
export function terminalPhaseOf(
  row: TerminalOrderRow,
  now: Date,
): TerminalPhase {
  switch (row.status) {
    case 'SETTLED':
      return row.terminalOrderStatus === 'refunded' ? 'REFUNDED' : 'SETTLED';
    case 'DISPUTED':
      return 'DISPUTED';
    case 'CHARGED_BACK':
      return 'CHARGED_BACK';
    case 'PAID':
      return row.settleError ? 'POST_BLOCKED' : 'PAID';
    default:
      break;
  }
  if (isLatePaymentMarker(row.settleError)) return 'LATE_PAYMENT';
  // Estorno tardio nao cria um pagamento local: a linha permanece fechada,
  // mas o estado financeiro exibido e a devolucao confirmada pelo provedor.
  if (
    row.terminalOrderStatus === 'refunded' &&
    (row.status === 'FAILED' ||
      row.status === 'EXPIRED' ||
      row.status === 'CANCELLED')
  )
    return 'REFUNDED';
  if (row.status === 'FAILED') return 'DECLINED';
  if (row.status === 'EXPIRED') return 'EXPIRED';
  if (row.status === 'CANCELLED') {
    if (row.settleError?.startsWith(TERMINAL_NOT_SENT_PREFIX)) {
      return 'NOT_SENT';
    }
    if (row.terminalReviewVerdict === 'not_approved_on_device') {
      return 'RELEASED';
    }
    return 'CANCELLED';
  }

  // PENDING daqui para baixo.
  if (isAmountHeldMarker(row.settleError)) return 'AMOUNT_HELD';
  if (!row.terminalIntentId) {
    return row.terminalDispatchedAt ? 'DISPATCHING' : 'RESERVED';
  }
  const estado = row.terminalOrderStatus;
  if (estado === 'action_required') {
    return row.terminalReviewVerdict === 'approved_on_device' &&
      !row.providerChargeId
      ? 'REVIEW_SEARCHING'
      : 'REVIEW';
  }
  if (estado === 'processed' || estado === 'refunded') return 'PAID';
  if (estado === null || estado === 'created' || estado === 'at_terminal') {
    if (
      row.terminalProviderExpiresAt &&
      now.getTime() >
        row.terminalProviderExpiresAt.getTime() +
          TERMINAL_PROVIDER_SILENT_GRACE_MS
    ) {
      return 'PROVIDER_SILENT';
    }
    if (row.terminalCancelRequestedAt) return 'CANCEL_REQUESTED';
    return estado === 'at_terminal' ? 'ON_DEVICE' : 'QUEUED';
  }
  // Estado final da order numa linha ainda PENDING: a transicao foi decidida
  // e o CAS ainda nao a aplicou. Quem le ve a fila esperando, nunca um final
  // inventado.
  return 'QUEUED';
}

// ---------------------------------------------------------------------------
// A transicao (secao 2.1, #11-#16, #22-#24, #29, #36).
// ---------------------------------------------------------------------------

const POSTO: Readonly<Record<string, number>> = Object.freeze({
  created: 0,
  at_terminal: 1,
  action_required: 2,
  processed: 3,
  failed: 3,
  canceled: 3,
  expired: 3,
  refunded: 3,
});

function postoDe(estado: string | null): number {
  if (estado === null) return -1;
  return POSTO[estado] ?? -1;
}

/** As colunas que uma transicao pode escrever. Tipos que o Prisma aceita direto. */
export type TerminalOrderUpdate = {
  status?: 'PENDING' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  settleError?: string | null;
  providerChargeId?: string;
  terminalOrderStatus?: string;
  terminalOrderDetail?: string | null;
  terminalOrderVersion?: number;
  terminalProviderExpiresAt?: Date;
  cardBrand?: string;
  cardLast4?: string;
  installments?: number;
  cardPaymentType?: string;
};

export type TerminalTransition =
  | {
      kind: 'ignore';
      /**
       * `FINAL`: a linha ja fechou e o aviso nao traz dinheiro novo;
       * `REGRESSION`: posto menor que o gravado (#36);
       * `STALE_VERSION`: versao menor que a gravada (#36);
       * `SAME`: nada mudou que valha escrever;
       * `FOREIGN`: o retrato e de OUTRA cobranca (referencia diferente).
       */
      reason: 'FINAL' | 'REGRESSION' | 'STALE_VERSION' | 'SAME' | 'FOREIGN';
    }
  | {
      kind: 'apply';
      update: TerminalOrderUpdate;
      /**
       * `none`: so o retrato mudou; `settle`: `processed` com o id do
       * pagamento, a liquidacao confere e lanca; `held`: `processed` com valor
       * que nao confere (AMOUNT_HELD, S59); `final`: desfecho sem dinheiro;
       * `late`: dinheiro numa linha ja fechada (#28/#29), nunca lanca sozinho.
       */
      then: 'none' | 'settle' | 'held' | 'final' | 'late';
    };

/** `status_detail` curto do provedor, no limite do CHECK (64). */
function detalhe(valor: string | null | undefined): string | null {
  if (!valor) return null;
  return /^[a-z0-9_]{1,64}$/.test(valor) ? valor : null;
}

/** Os campos do cartao que o retrato traz, so os presentes. */
function cartaoDoRetrato(
  snapshot: PointOrderSnapshot,
): Pick<
  TerminalOrderUpdate,
  'cardBrand' | 'cardLast4' | 'installments' | 'cardPaymentType'
> {
  const pagamento = snapshot.payment;
  if (!pagamento) return {};
  return {
    ...(pagamento.methodId ? { cardBrand: pagamento.methodId } : {}),
    ...(pagamento.last4 ? { cardLast4: pagamento.last4 } : {}),
    ...(pagamento.installments ? { installments: pagamento.installments } : {}),
    ...(pagamento.methodType && /^[a-z_]{1,32}$/.test(pagamento.methodType)
      ? { cardPaymentType: pagamento.methodType }
      : {}),
  };
}

/** Quem cancelou: o aparelho diz `canceled_on_terminal` na transacao ou na order. */
export function cancelOriginOf(
  snapshot: PointOrderSnapshot,
): 'API' | 'TERMINAL' {
  const detalhes = [snapshot.payment?.statusDetail, snapshot.statusDetail];
  return detalhes.includes('canceled_on_terminal') ? 'TERMINAL' : 'API';
}

/**
 * Decide a transicao para o retrato `snapshot`, lido agora.
 *
 * `chargeId` confere a referencia: um retrato cuja `external_reference` nao e
 * esta cobranca nunca escreve nesta linha (`FOREIGN`), mesmo que tenha chegado
 * pelo id da order gravado. E a ultima guarda contra amarrar o dinheiro de
 * outra conta a esta.
 */
export function terminalTransition(
  row: TerminalOrderRow & { id: string },
  snapshot: PointOrderSnapshot,
): TerminalTransition {
  if (snapshot.externalReference !== row.id) {
    return { kind: 'ignore', reason: 'FOREIGN' };
  }
  const versaoNova = snapshot.version;
  if (
    versaoNova !== null &&
    row.terminalOrderVersion !== null &&
    versaoNova < row.terminalOrderVersion
  ) {
    return { kind: 'ignore', reason: 'STALE_VERSION' };
  }

  const comVersao: TerminalOrderUpdate =
    versaoNova !== null && versaoNova !== row.terminalOrderVersion
      ? { terminalOrderVersion: versaoNova }
      : {};
  const comPrazo: TerminalOrderUpdate = snapshot.expiresAt
    ? { terminalProviderExpiresAt: new Date(snapshot.expiresAt) }
    : {};

  // LINHA JA FECHADA (#28, #29): so o dinheiro interessa.
  if (row.status !== 'PENDING') {
    const fechadaSemDinheiro =
      (row.status === 'FAILED' ||
        row.status === 'CANCELLED' ||
        row.status === 'EXPIRED') &&
      !row.providerChargeId &&
      !isLatePaymentMarker(row.settleError);
    const referencia = snapshot.payment?.referenceId ?? null;
    if (
      fechadaSemDinheiro &&
      snapshot.status === 'processed' &&
      referencia !== null
    ) {
      return {
        kind: 'apply',
        update: {
          providerChargeId: referencia,
          settleError: TERMINAL_LATE_PAYMENT,
          terminalOrderStatus: 'processed',
          terminalOrderDetail: detalhe(snapshot.payment?.statusDetail),
          ...cartaoDoRetrato(snapshot),
          ...comVersao,
        },
        then: 'late',
      };
    }
    return { kind: 'ignore', reason: 'FINAL' };
  }

  // A consulta voltou a responder pela conta da linha (o vinculo voltou): a
  // atencao de conta trocada sai com o primeiro retrato aplicado. Os desfechos
  // que gravam o proprio marcador o sobrescrevem logo abaixo.
  const limpaContaTrocada: TerminalOrderUpdate = isAccountChangedOpen(row)
    ? { settleError: null }
    : {};

  const postoAtual = postoDe(row.terminalOrderStatus);
  const postoNovo = postoDe(snapshot.status);
  if (postoNovo < postoAtual) return { kind: 'ignore', reason: 'REGRESSION' };
  if (snapshot.status === row.terminalOrderStatus) {
    // O mesmo posto. `processed` repetido sem id gravado ainda pode trazer o
    // id agora (o provedor completa o retrato depois); o resto e ruido.
    const referencia = snapshot.payment?.referenceId ?? null;
    if (
      snapshot.status !== 'processed' ||
      row.providerChargeId ||
      referencia === null
    ) {
      return isAccountChangedOpen(row)
        ? { kind: 'apply', update: { ...limpaContaTrocada }, then: 'none' }
        : { kind: 'ignore', reason: 'SAME' };
    }
  }

  switch (snapshot.status) {
    case 'created':
    case 'at_terminal':
      return {
        kind: 'apply',
        update: {
          ...limpaContaTrocada,
          terminalOrderStatus: snapshot.status,
          ...comVersao,
          ...comPrazo,
        },
        then: 'none',
      };
    case 'action_required':
      return {
        kind: 'apply',
        update: {
          ...limpaContaTrocada,
          terminalOrderStatus: 'action_required',
          terminalOrderDetail: detalhe(snapshot.statusDetail),
          ...comVersao,
        },
        then: 'none',
      };
    case 'processed':
    case 'refunded': {
      const pagamento = snapshot.payment;
      const referencia = pagamento?.referenceId ?? null;
      const base: TerminalOrderUpdate = {
        ...limpaContaTrocada,
        terminalOrderStatus: snapshot.status,
        terminalOrderDetail: detalhe(pagamento?.statusDetail),
        ...cartaoDoRetrato(snapshot),
        ...comVersao,
      };
      if (referencia === null) {
        // `processed` sem o id do `/v1/payments`: nao ha o que consultar nem
        // lancar ainda. O retrato fica gravado e a proxima consulta completa.
        return { kind: 'apply', update: base, then: 'none' };
      }
      const pagoCents = pagamento?.paidCents ?? pagamento?.amountCents ?? null;
      if (pagoCents !== row.amountCents) {
        return {
          kind: 'apply',
          update: {
            ...base,
            providerChargeId: referencia,
            settleError:
              pagoCents === null
                ? `PAGSEGURO_AMOUNT_UNREADABLE:${row.amountCents}`
                : `PAGSEGURO_AMOUNT_MISMATCH:${pagoCents}!=${row.amountCents}`,
          },
          then: 'held',
        };
      }
      return {
        kind: 'apply',
        update: { ...base, providerChargeId: referencia },
        then: 'settle',
      };
    }
    case 'failed':
      return {
        kind: 'apply',
        update: {
          status: 'FAILED',
          terminalOrderStatus: 'failed',
          terminalOrderDetail: detalhe(
            snapshot.payment?.statusDetail ?? snapshot.statusDetail,
          ),
          settleError: `${TERMINAL_DECLINED_PREFIX}${
            detalhe(snapshot.payment?.statusDetail ?? snapshot.statusDetail) ??
            'unknown'
          }`,
          ...cartaoDoRetrato(snapshot),
          ...comVersao,
        },
        then: 'final',
      };
    case 'canceled':
      return {
        kind: 'apply',
        update: {
          status: 'CANCELLED',
          terminalOrderStatus: 'canceled',
          terminalOrderDetail: detalhe(
            snapshot.payment?.statusDetail ?? snapshot.statusDetail,
          ),
          settleError: `${TERMINAL_CANCELED_PREFIX}${cancelOriginOf(snapshot)}`,
          ...comVersao,
        },
        then: 'final',
      };
    case 'expired':
      return {
        kind: 'apply',
        update: {
          status: 'EXPIRED',
          terminalOrderStatus: 'expired',
          terminalOrderDetail: detalhe(snapshot.statusDetail),
          settleError: `${TERMINAL_EXPIRED_PREFIX}PROVIDER`,
          ...comVersao,
        },
        then: 'final',
      };
  }
}

// ---------------------------------------------------------------------------
// A repeticao do POST identico (#5, #6).
// ---------------------------------------------------------------------------

/**
 * O que fazer com uma linha em DISPATCHING agora:
 *  - `RETRY`: chegou o proximo instante de `TERMINAL_DISPATCH_RETRY_AT_MS` e a
 *    janela de 90 s ainda esta aberta (`agora < envio + 90 s`, regra #5);
 *  - `WAIT`: nada a fazer ainda;
 *  - `WINDOW_CLOSED`: a janela fechou sem resposta (transicao 6). Vale para
 *    QUALQUER tentativa atrasada: depois de 90 s nenhum POST sai;
 *  - `NOT_DISPATCHING`: a linha nao esta nesta fase.
 *
 * `terminalDispatchAttempts` conta o POST original como 1: a repeticao n+1
 * espera o instante de indice n-1. A ultima vaga (a dos 90 s) abre
 * `TERMINAL_DISPATCH_LAST_RETRY_LEAD_MS` antes do corte.
 */
export function dispatchRetryDecision(
  row: Pick<
    TerminalOrderRow,
    | 'status'
    | 'terminalIntentId'
    | 'terminalDispatchedAt'
    | 'terminalDispatchAttempts'
    | 'terminalCancelRequestedAt'
  >,
  now: Date,
): 'RETRY' | 'WAIT' | 'WINDOW_CLOSED' | 'NOT_DISPATCHING' {
  if (
    row.status !== 'PENDING' ||
    row.terminalIntentId !== null ||
    row.terminalDispatchedAt === null
  ) {
    return 'NOT_DISPATCHING';
  }
  const decorrido = now.getTime() - row.terminalDispatchedAt.getTime();
  // O corte vale para toda tentativa: um POST depois dele acenderia o
  // aparelho tarde (#5, #6).
  if (decorrido >= TERMINAL_DISPATCH_RETRY_CUTOFF_MS) return 'WINDOW_CLOSED';
  // Pedido de cancelamento gravado: nenhum POST de criacao depois dele.
  if (row.terminalCancelRequestedAt !== null) return 'WAIT';
  const indice = row.terminalDispatchAttempts - 1;
  const instante = TERMINAL_DISPATCH_RETRY_AT_MS[indice];
  // A tabela acabou: a tentativa dos 90 s ja saiu; a janela fecha no corte.
  if (instante === undefined) return 'WAIT';
  const vaga =
    indice === TERMINAL_DISPATCH_RETRY_AT_MS.length - 1
      ? Math.min(
          instante,
          TERMINAL_DISPATCH_RETRY_CUTOFF_MS -
            TERMINAL_DISPATCH_LAST_RETRY_LEAD_MS,
        )
      : instante;
  return decorrido >= vaga ? 'RETRY' : 'WAIT';
}

// ---------------------------------------------------------------------------
// Recusa antes de chegar ao aparelho (#7-#10).
// ---------------------------------------------------------------------------

/**
 * O `kind` do erro do POST -> o motivo do NOT_SENT, ou nulo quando o erro NAO
 * prova que a order deixou de nascer (TRANSIENT: a linha continua
 * DISPATCHING e a repeticao com a mesma chave resolve).
 */
export function notSentReasonOf(
  kind: PointOrderErrorKind,
): TerminalNotSentReason | null {
  switch (kind) {
    case 'BUSY_EXTERNAL':
      return 'BUSY_EXTERNAL';
    case 'MIN_AMOUNT':
      return 'MIN_AMOUNT';
    case 'INSTALLMENTS':
      return 'INSTALLMENTS';
    case 'OTHER_OWNER':
      return 'OTHER_OWNER';
    case 'REVOKED':
      return 'REVOKED';
    case 'REJECTED':
    case 'IDEMPOTENCY_CONFLICT':
    case 'NOT_FOUND':
    case 'CANNOT_CANCEL':
      return 'REJECTED';
    case 'TRANSIENT':
      return null;
  }
}

/** O motivo gravado em `settleError` de uma linha NOT_SENT, ou nulo. */
export function notSentReasonFromMarker(
  settleError: string | null,
): TerminalNotSentReason | null {
  if (!settleError?.startsWith(TERMINAL_NOT_SENT_PREFIX)) return null;
  const motivo = settleError.slice(TERMINAL_NOT_SENT_PREFIX.length);
  const conhecidos: readonly TerminalNotSentReason[] = [
    'BUSY_EXTERNAL',
    'MIN_AMOUNT',
    'INSTALLMENTS',
    'OTHER_OWNER',
    'REVOKED',
    'NOT_READY',
    'REJECTED',
  ];
  return (conhecidos as readonly string[]).includes(motivo)
    ? (motivo as TerminalNotSentReason)
    : 'REJECTED';
}

// ---------------------------------------------------------------------------
// O que a tela le (frase por motivo, dica, atencao).
// ---------------------------------------------------------------------------

/**
 * A FRASE DA RECUSA, por balde (S39-S42). Neutra e sem jargao de antifraude:
 * quem esta na mesa so precisa saber se pede outro cartao ou se tenta de novo.
 *  - `ISSUER`: o banco recusou;
 *  - `FUNDS`: saldo ou limite;
 *  - `CARD`: o cartao nao passou (bloqueado, risco, ligar para o banco);
 *  - `READ`: senha, leitura ou erro de processamento, e qualquer motivo novo.
 */
export type TerminalDeclineReason = 'ISSUER' | 'FUNDS' | 'CARD' | 'READ';

const BALDE_DA_RECUSA: ReadonlyMap<string, TerminalDeclineReason> = new Map([
  ['rejected_by_issuer', 'ISSUER'],
  ['insufficient_amount', 'FUNDS'],
  ['amount_limit_exceeded', 'FUNDS'],
  ['card_disabled', 'CARD'],
  ['high_risk', 'CARD'],
  ['required_call_for_authorize', 'CARD'],
  ['max_attempts_exceeded', 'READ'],
  ['bad_filled_card_data', 'READ'],
  ['processing_error', 'READ'],
  ['invalid_installments', 'READ'],
]);

export function declineReasonOf(
  statusDetail: string | null,
): TerminalDeclineReason {
  return (statusDetail && BALDE_DA_RECUSA.get(statusDetail)) || 'READ';
}

export type TerminalHint = 'DEVICE_NOT_PICKED' | 'DEVICE_STUCK' | null;

/** S22: order em `created` ha 15 s e ha 45 s, contados do envio. */
export function terminalHintOf(row: TerminalOrderRow, now: Date): TerminalHint {
  // Conta trocada: "esta ligada e com sinal?" mandaria olhar o aparelho por
  // um motivo que nao e o dele. Quem fala e a atencao.
  if (isAccountChangedOpen(row)) return null;
  if (terminalPhaseOf(row, now) !== 'QUEUED' || !row.terminalDispatchedAt) {
    return null;
  }
  const decorrido = now.getTime() - row.terminalDispatchedAt.getTime();
  if (decorrido >= TERMINAL_QUEUED_STUCK_MS) return 'DEVICE_STUCK';
  if (decorrido >= TERMINAL_QUEUED_HINT_MS) return 'DEVICE_NOT_PICKED';
  return null;
}

export type TerminalAttention =
  | 'SETTLE_BLOCKED'
  | 'AMOUNT_UNVERIFIED'
  | 'METHOD_UNMAPPED'
  | 'ACCOUNT_CHANGED'
  | 'TARGET_ALREADY_PAID'
  | 'LATE_PAYMENT'
  | 'PROVIDER_SILENT'
  | null;

export function terminalAttentionOf(
  row: TerminalOrderRow,
  now: Date,
): TerminalAttention {
  // Conta trocada com a linha aberta (S62): vence a do relogio
  // (PROVIDER_SILENT), porque e ela que diz o que o gerente faz.
  if (isAccountChangedOpen(row)) return 'ACCOUNT_CHANGED';
  const fase = terminalPhaseOf(row, now);
  if (fase === 'AMOUNT_HELD') return 'AMOUNT_UNVERIFIED';
  if (fase === 'LATE_PAYMENT') return 'LATE_PAYMENT';
  if (fase === 'PROVIDER_SILENT') return 'PROVIDER_SILENT';
  if (fase !== 'POST_BLOCKED') return null;
  const marcador = row.settleError ?? '';
  if (marcador.startsWith(TERMINAL_METHOD_UNMAPPED_PREFIX)) {
    return 'METHOD_UNMAPPED';
  }
  if (marcador === TERMINAL_ACCOUNT_CHANGED) return 'ACCOUNT_CHANGED';
  if (marcador === TERMINAL_TARGET_ALREADY_PAID) return 'TARGET_ALREADY_PAID';
  return 'SETTLE_BLOCKED';
}

/**
 * O QUE O CANCELAMENTO PODE FAZER numa linha COM order, pela fase (#19-#21):
 *  - `PROVIDER`: QUEUED, ON_DEVICE, CANCEL_REQUESTED (o retoque) e
 *    PROVIDER_SILENT (o provedor responde se a order ainda vive): o pedido vai
 *    ao provedor;
 *  - `ALREADY_PAID`: PAID (o `processed` gravado, liquidacao em curso) e
 *    AMOUNT_HELD: o cliente pagou, e "cancele na maquininha" seria mentira;
 *  - `IN_REVIEW`: REVIEW e REVIEW_SEARCHING. O cliente pode ter aprovado no
 *    aparelho, e fechar como cancelada sem a conferencia (PK-10) soltaria a
 *    conta para uma segunda cobranca;
 *  - `null`: fase sem order ou ja fechada (quem chama trata antes).
 */
export type TerminalCancelGate = 'PROVIDER' | 'ALREADY_PAID' | 'IN_REVIEW';

export function terminalCancelGateOf(
  phase: TerminalPhase,
): TerminalCancelGate | null {
  switch (phase) {
    case 'QUEUED':
    case 'ON_DEVICE':
    case 'CANCEL_REQUESTED':
    case 'PROVIDER_SILENT':
      return 'PROVIDER';
    case 'PAID':
    case 'AMOUNT_HELD':
      return 'ALREADY_PAID';
    case 'REVIEW':
    case 'REVIEW_SEARCHING':
      return 'IN_REVIEW';
    default:
      return null;
  }
}

/**
 * O VEREDITO DO CANCELAMENTO QUANDO A LINHA JA TEM (ou deveria ter) DESFECHO:
 * a linha ja fechada, ou o provedor dizendo que a order ja e final.
 *  - `CANCELED` so onde nao houve dinheiro: DECLINED, CANCELLED, NOT_SENT,
 *    EXPIRED e RELEASED;
 *  - `ALREADY_PAID` onde houve dinheiro, mesmo que ele tenha saido depois:
 *    PAID, POST_BLOCKED, AMOUNT_HELD, SETTLED, REFUNDED, DISPUTED,
 *    CHARGED_BACK e LATE_PAYMENT. Quem le so o veredito nunca reabre a conta
 *    de uma mesa contestada achando que ela foi cancelada;
 *  - `UNKNOWN` para fase viva: o desfecho ainda nao foi gravado (a consulta
 *    nao respondeu), e a proxima consulta resolve.
 */
export function terminalClosedVerdictOf(
  phase: TerminalPhase,
): 'CANCELED' | 'ALREADY_PAID' | 'UNKNOWN' {
  switch (phase) {
    case 'DECLINED':
    case 'CANCELLED':
    case 'NOT_SENT':
    case 'EXPIRED':
    case 'RELEASED':
      return 'CANCELED';
    case 'PAID':
    case 'POST_BLOCKED':
    case 'AMOUNT_HELD':
    case 'SETTLED':
    case 'REFUNDED':
    case 'DISPUTED':
    case 'CHARGED_BACK':
    case 'LATE_PAYMENT':
      return 'ALREADY_PAID';
    default:
      return 'UNKNOWN';
  }
}

// ---------------------------------------------------------------------------
// O lancamento (secao 6.5, revista pela v2 secao 2.10).
// ---------------------------------------------------------------------------

export type LancamentoDaOrder =
  | { kind: 'post'; method: PaymentMethod; rotulo: string }
  | { kind: 'unmapped'; tipo: string };

/**
 * O METODO DO RAZAO SAI DO TIPO REAL DO PAGAMENTO, e nao do que pedimos.
 *
 * O MaWall manda `default_type` na cobranca na mao, mas quem paga e o cartao:
 * um pre-pago responde `prepaid_card`, e com a D-20 a fila deixa o cliente
 * escolher. Lancar pelo tipo PEDIDO poria um vale-refeicao no balde de credito
 * sem ninguem ver (S60). Por isso:
 *  - `debit_card` e `prepaid_card` -> `CARD_TERMINAL_DEBIT`;
 *  - `credit_card` -> `CARD_TERMINAL_CREDIT`;
 *  - so com a D-20 E na cobranca da fila (`terminalSurface = 'QUEUE'`):
 *    `qr`/`account_money` -> `PIX_ONLINE` (caiu no gateway, como o Pix
 *    integrado) e `voucher_card` -> `VOUCHER` (codigo fiscal 11);
 *  - qualquer outro, ou tipo ilegivel -> NAO LANCA: PAID com
 *    `TERMINAL_METHOD_UNMAPPED:<tipo>` e o gerente confere.
 */
export function lancamentoDaOrder(
  charge: { cardPaymentType: string | null; terminalSurface: string | null },
  decisaoD20: boolean = DECISAO_D20_PIX_E_VALE_NA_SMART,
): LancamentoDaOrder {
  const tipo = charge.cardPaymentType;
  if (tipo === 'debit_card' || tipo === 'prepaid_card') {
    return {
      kind: 'post',
      method: PaymentMethod.CARD_TERMINAL_DEBIT,
      rotulo: 'Debito na maquininha',
    };
  }
  if (tipo === 'credit_card') {
    return {
      kind: 'post',
      method: PaymentMethod.CARD_TERMINAL_CREDIT,
      rotulo: 'Credito na maquininha',
    };
  }
  if (decisaoD20 && charge.terminalSurface === 'QUEUE') {
    if (tipo === 'qr' || tipo === 'account_money') {
      return {
        kind: 'post',
        method: PaymentMethod.PIX_ONLINE,
        rotulo: 'Pix na maquininha',
      };
    }
    if (tipo === 'voucher_card') {
      return {
        kind: 'post',
        method: PaymentMethod.VOUCHER,
        rotulo: 'Vale-refeicao na maquininha',
      };
    }
  }
  return { kind: 'unmapped', tipo: tipo ?? 'unknown' };
}
