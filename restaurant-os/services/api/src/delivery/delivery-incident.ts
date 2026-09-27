import { IDEMPOTENCY_KEY_PATTERN } from '../domain-events/idempotency-key';
import {
  DOOR_PAYMENT_REASON_CODES,
  type DoorPaymentReasonCode,
} from './door-payment';

/**
 * AS OCORRENCIAS DA ENTREGA ("Tive um problema") — contrato PURO (Entregas
 * V3, incremento 4, passo 4.0).
 *
 * Vocabulario, maquina de estados, os FATOS que as duas telas mostram e a
 * chave de idempotencia por intencao. Sem banco, sem servico: o passo 4.1 cria
 * as tabelas com CHECKs a partir destas listas, e o 4.5 grava por estas regras.
 *
 * A entrega so muda estado OPERACIONAL (instrucao, nova tentativa, volta da
 * mercadoria, destino, encaminhamento). Estorno, baixa de estoque e perda nunca
 * sao executados daqui: `ROUTE` entrega a pendencia ao dono (contas, estoque),
 * e a ocorrencia so fecha com a PROVA do que o dono fez (§2.5).
 */

// ---------------------------------------------------------------------------
// Taxonomia (§2.2)
// ---------------------------------------------------------------------------

/** O que o motoboy relata. `COURIER_UNABLE` e da corrida, nao de uma parada. */
export const COURIER_INCIDENT_KINDS = [
  'CUSTOMER_ABSENT',
  'WRONG_ADDRESS',
  'ACCESS_BLOCKED',
  'ORDER_PROBLEM',
  'PAYMENT_PROBLEM',
  'COURIER_UNABLE',
] as const;
export type CourierIncidentKind = (typeof COURIER_INCIDENT_KINDS)[number];

/** O que o sistema abre sozinho, a partir de um fato (declaracao, cancelamento). */
export const SYSTEM_INCIDENT_KINDS = [
  'PAYMENT_NOT_RECEIVED',
  'PAYMENT_PARTIAL',
  'PAYMENT_CONFLICT',
  'STORE_CANCELLED_IN_ROUTE',
] as const;
export type SystemIncidentKind = (typeof SYSTEM_INCIDENT_KINDS)[number];

export const DELIVERY_INCIDENT_KINDS = [
  ...COURIER_INCIDENT_KINDS,
  ...SYSTEM_INCIDENT_KINDS,
] as const;
export type DeliveryIncidentKind = CourierIncidentKind | SystemIncidentKind;

/** As de nivel CORRIDA (`deliveryId` nulo). D14: instrucao ou voltar com tudo. */
export const RUN_LEVEL_INCIDENT_KINDS = [
  'COURIER_UNABLE',
] as const satisfies readonly DeliveryIncidentKind[];

/**
 * `PAYMENT_*`, lido ao pe da letra (§2.5): nenhuma delas fecha com
 * `NO_ACTION`. As tres do SISTEMA sao dinheiro pendente de verdade e so fecham
 * com a conta quitada (`PAYMENT_SETTLED`) ou com prova (`CLOSE_WITH_EVIDENCE`).
 */
export const PAYMENT_INCIDENT_KINDS = [
  'PAYMENT_PROBLEM',
  'PAYMENT_NOT_RECEIVED',
  'PAYMENT_PARTIAL',
  'PAYMENT_CONFLICT',
] as const satisfies readonly DeliveryIncidentKind[];

export const MONEY_PENDING_INCIDENT_KINDS = [
  'PAYMENT_NOT_RECEIVED',
  'PAYMENT_PARTIAL',
  'PAYMENT_CONFLICT',
] as const satisfies readonly DeliveryIncidentKind[];

/** Sub-motivos do `ORDER_PROBLEM`. */
export const ORDER_PROBLEM_REASON_CODES = [
  'ITEM_MISSING',
  'WRONG_ITEM',
  'DAMAGED',
  'CUSTOMER_REFUSED',
] as const;
export type OrderProblemReasonCode =
  (typeof ORDER_PROBLEM_REASON_CODES)[number];

export type DeliveryIncidentReasonCode =
  OrderProblemReasonCode | DoorPaymentReasonCode;

/**
 * Os sub-motivos que cada tipo aceita. Sempre OPCIONAIS (chips): tipo sem
 * lista nao aceita motivo nenhum. Os de pagamento usam a mesma lista da
 * declaracao da porta — o motivo da ocorrencia e o motivo declarado.
 */
export const INCIDENT_REASON_CODES_BY_KIND: Readonly<
  Record<DeliveryIncidentKind, readonly DeliveryIncidentReasonCode[]>
> = Object.freeze({
  CUSTOMER_ABSENT: [],
  WRONG_ADDRESS: [],
  ACCESS_BLOCKED: [],
  ORDER_PROBLEM: ORDER_PROBLEM_REASON_CODES,
  PAYMENT_PROBLEM: DOOR_PAYMENT_REASON_CODES,
  COURIER_UNABLE: [],
  PAYMENT_NOT_RECEIVED: DOOR_PAYMENT_REASON_CODES,
  PAYMENT_PARTIAL: DOOR_PAYMENT_REASON_CODES,
  PAYMENT_CONFLICT: [],
  STORE_CANCELLED_IN_ROUTE: [],
});

/** O que o motoboy PEDE. E pedido, nunca efeito: quem estorna e o dono. */
export const DELIVERY_INCIDENT_REQUESTED_ACTIONS = [
  'REFUND',
  'REDELIVER',
  'DISCARD',
] as const;
export type DeliveryIncidentRequestedAction =
  (typeof DELIVERY_INCIDENT_REQUESTED_ACTIONS)[number];

export const DELIVERY_INCIDENT_SOURCES = [
  'COURIER',
  'OPERATOR',
  'SYSTEM',
] as const;
export type DeliveryIncidentSource = (typeof DELIVERY_INCIDENT_SOURCES)[number];

export const DELIVERY_INCIDENT_STATUSES = [
  'OPEN',
  'IN_REVIEW',
  'ROUTED',
  'RESOLVED',
  'VOID',
] as const;
export type DeliveryIncidentStatus =
  (typeof DELIVERY_INCIDENT_STATUSES)[number];

/**
 * ATIVAS: as que ocupam o indice unico parcial por (entrega, tentativa, tipo).
 * `VOID` existe no vocabulario (CHECK do banco) e, nesta versao, nao tem
 * transicao de entrada: o desenho nao a lista, e o que nao esta listado e
 * recusado.
 */
export const ACTIVE_INCIDENT_STATUSES = [
  'OPEN',
  'IN_REVIEW',
  'ROUTED',
] as const satisfies readonly DeliveryIncidentStatus[];

export const DELIVERY_INCIDENT_SEVERITIES = [
  'INFO',
  'WARNING',
  'CRITICAL',
] as const;
export type DeliveryIncidentSeverity =
  (typeof DELIVERY_INCIDENT_SEVERITIES)[number];

/**
 * D6 — A SEVERIDADE VEM DO TIPO. Decisao do dono: `CUSTOMER_ABSENT` e
 * WARNING; `PAYMENT_CONFLICT` e `COURIER_UNABLE` sao CRITICAL. Os outros tipos
 * seguem o mesmo criterio — WARNING quando a moto espera resposta ou ha
 * dinheiro em aberto; INFO so para o cancelamento que a PROPRIA loja fez.
 */
export const INCIDENT_SEVERITY_BY_KIND: Readonly<
  Record<DeliveryIncidentKind, DeliveryIncidentSeverity>
> = Object.freeze({
  CUSTOMER_ABSENT: 'WARNING',
  WRONG_ADDRESS: 'WARNING',
  ACCESS_BLOCKED: 'WARNING',
  ORDER_PROBLEM: 'WARNING',
  PAYMENT_PROBLEM: 'WARNING',
  COURIER_UNABLE: 'CRITICAL',
  PAYMENT_NOT_RECEIVED: 'WARNING',
  PAYMENT_PARTIAL: 'WARNING',
  PAYMENT_CONFLICT: 'CRITICAL',
  STORE_CANCELLED_IN_ROUTE: 'INFO',
});

/** Para onde a loja encaminha o que nao e dela resolver (§2.5). */
export const INCIDENT_ROUTE_TARGETS = [
  'BILLS',
  'INVENTORY',
  'ORDERS',
  'CHANNEL',
] as const;
export type IncidentRouteTarget = (typeof INCIDENT_ROUTE_TARGETS)[number];

/** Com quem esta a mercadoria de uma tentativa que nao terminou (§2.3). */
export const GOODS_CUSTODY_STATES = [
  'WITH_COURIER',
  'RETURNED_TO_STORE',
] as const;
export type GoodsCustodyState = (typeof GOODS_CUSTODY_STATES)[number];

/** O fio append-only. Texto livre so mora aqui, nunca em evento ou outbox. */
export const INCIDENT_ENTRY_TYPES = [
  'REPORTED',
  'REPEATED',
  'NOTIFIED',
  'SEEN',
  'INSTRUCTION',
  'INSTRUCTION_FETCHED',
  'COURIER_ACK',
  'ROUTED',
  'ADDRESS_CORRECTED',
  'RESOLVED',
  'AUTO_RESOLVED',
] as const;
export type DeliveryIncidentEntryType = (typeof INCIDENT_ENTRY_TYPES)[number];

/** As acoes do `POST /delivery/incidents/:id/resolve` (§3). */
export const INCIDENT_RESOLVE_ACTIONS = [
  'RETRY_NOW',
  'RETURN_TO_STORE',
  'NO_ACTION',
  'ROUTE',
  'CLOSE_WITH_EVIDENCE',
] as const;
export type IncidentResolveAction = (typeof INCIDENT_RESOLVE_ACTIONS)[number];

/**
 * COMO UMA OCORRENCIA TERMINA. As quatro primeiras sao acoes da loja; as
 * outras nascem de um fato: o destino corrigido (§2.5), o cancelamento da
 * entrega com a ocorrencia, a entrega concluida e a conta quitada.
 */
export const DELIVERY_INCIDENT_RESOLUTIONS = [
  'RETRY_NOW',
  'RETURN_TO_STORE',
  'NO_ACTION',
  'CLOSE_WITH_EVIDENCE',
  'ADDRESS_CORRECTED',
  'CANCELLED',
  'DELIVERED',
  'PAYMENT_SETTLED',
] as const;
export type DeliveryIncidentResolution =
  (typeof DELIVERY_INCIDENT_RESOLUTIONS)[number];

/** Encerradas pelo SISTEMA, sem ninguem clicar: o fio grava `AUTO_RESOLVED`. */
export const AUTO_INCIDENT_RESOLUTIONS = [
  'DELIVERED',
  'PAYMENT_SETTLED',
] as const satisfies readonly DeliveryIncidentResolution[];

const ALL_BUT = (
  ...excluded: DeliveryIncidentResolution[]
): readonly DeliveryIncidentResolution[] =>
  Object.freeze(
    DELIVERY_INCIDENT_RESOLUTIONS.filter((item) => !excluded.includes(item)),
  );

/**
 * AS RESOLUCOES QUE CADA TIPO ACEITA.
 *
 * - Dinheiro pendente (`MONEY_PENDING_INCIDENT_KINDS`): so a conta quitada ou
 *   a prova. "Entregue" nao e "pago", e `NO_ACTION` nao apaga divida (§2.5).
 * - `PAYMENT_PROBLEM`: tudo menos `NO_ACTION` (e `PAYMENT_*`).
 * - `COURIER_UNABLE` (D14): voltar com tudo, seguir (`RETRY_NOW`) ou nada a
 *   fazer depois de uma instrucao. Passar a mercadoria para outro motoboy e
 *   do incremento 5 e nao existe aqui.
 * - Os demais: tudo menos `PAYMENT_SETTLED`, que nao descreve nada deles.
 */
export const INCIDENT_RESOLUTIONS_BY_KIND: Readonly<
  Record<DeliveryIncidentKind, readonly DeliveryIncidentResolution[]>
> = Object.freeze({
  CUSTOMER_ABSENT: ALL_BUT('PAYMENT_SETTLED'),
  WRONG_ADDRESS: ALL_BUT('PAYMENT_SETTLED'),
  ACCESS_BLOCKED: ALL_BUT('PAYMENT_SETTLED'),
  ORDER_PROBLEM: ALL_BUT('PAYMENT_SETTLED'),
  PAYMENT_PROBLEM: ALL_BUT('NO_ACTION'),
  COURIER_UNABLE: Object.freeze([
    'RETRY_NOW',
    'RETURN_TO_STORE',
    'NO_ACTION',
  ] as const),
  PAYMENT_NOT_RECEIVED: Object.freeze([
    'PAYMENT_SETTLED',
    'CLOSE_WITH_EVIDENCE',
  ] as const),
  PAYMENT_PARTIAL: Object.freeze([
    'PAYMENT_SETTLED',
    'CLOSE_WITH_EVIDENCE',
  ] as const),
  PAYMENT_CONFLICT: Object.freeze([
    'PAYMENT_SETTLED',
    'CLOSE_WITH_EVIDENCE',
  ] as const),
  STORE_CANCELLED_IN_ROUTE: ALL_BUT('PAYMENT_SETTLED'),
});

/**
 * A PROVA que fecha uma ocorrencia encaminhada (§2.5). D13: foto nao entra —
 * nao ha politica aprovada para ela no incremento 4.
 */
export const INCIDENT_EVIDENCE_TYPES = [
  'refundIntent',
  'paymentReversal',
  'stockMovement',
  'cashMovement',
  'payment',
] as const;
export type IncidentEvidenceType = (typeof INCIDENT_EVIDENCE_TYPES)[number];

/** Nota opcional do motoboy (PII possivel, sob retencao D10). */
export const DELIVERY_INCIDENT_NOTE_MAX_LENGTH = 140;
/** Instrucao da loja: `text 3..280` (§3). */
export const DELIVERY_INCIDENT_INSTRUCTION_MIN_LENGTH = 3;
export const DELIVERY_INCIDENT_INSTRUCTION_MAX_LENGTH = 280;
/** D10 — texto livre retido por 90 dias, redigido em exportacoes. */
export const DELIVERY_INCIDENT_TEXT_RETENTION_DAYS = 90;
/** §2.6 — sem `notifiedAt` depois de 30 s, o detector reemite. */
export const DELIVERY_INCIDENT_RENOTIFY_AFTER_MS = 30_000;
/** D6 — sem `seenAt` depois de 2 min, alerta `DELIVERY_INCIDENT_UNATTENDED`. */
export const DELIVERY_INCIDENT_UNSEEN_ALERT_AFTER_MS = 120_000;

/**
 * D9 — ENTREGAR DEPOIS DE A LOJA AUTORIZAR A VOLTA e permitido: o fato fisico
 * vence, `canDeliver` continua verdadeiro e a loja e avisada.
 */
export const DELIVERY_AFTER_RETURN_AUTHORIZED = 'ALLOWED' as const;

/**
 * D12 — o que o cliente ve no acompanhamento enquanto a tentativa terminou
 * sem entrega (`attemptEndedAt`).
 */
export const PUBLIC_TRACKING_ATTEMPT_ENDED = Object.freeze({
  status: 'ENTREGA_NAO_CONCLUIDA',
  text: 'Não conseguimos entregar; a loja vai falar com você',
} as const);

/**
 * D8 — AS PERMISSOES existentes, reaproveitadas: `delivery.view` para ler e
 * dar ciencia; `delivery.dispatch` para instruir, nova tentativa, volta,
 * destino, encaminhar e fechar com prova; `delivery.cancel` para cancelar. O
 * estorno e o estoque ficam na permissao do DONO, no endpoint do dono.
 */
export const DELIVERY_INCIDENT_PERMISSIONS = Object.freeze({
  list: 'delivery.view',
  detail: 'delivery.view',
  seen: 'delivery.view',
  instruction: 'delivery.dispatch',
  RETRY_NOW: 'delivery.dispatch',
  RETURN_TO_STORE: 'delivery.dispatch',
  NO_ACTION: 'delivery.dispatch',
  ROUTE: 'delivery.dispatch',
  CLOSE_WITH_EVIDENCE: 'delivery.dispatch',
  destination: 'delivery.dispatch',
  cancel: 'delivery.cancel',
} as const);

function includes<T extends string>(
  list: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === 'string' && (list as readonly string[]).includes(value)
  );
}

export function isDeliveryIncidentKind(
  value: unknown,
): value is DeliveryIncidentKind {
  return includes(DELIVERY_INCIDENT_KINDS, value);
}

export function isCourierIncidentKind(
  value: unknown,
): value is CourierIncidentKind {
  return includes(COURIER_INCIDENT_KINDS, value);
}

export function isRunLevelIncidentKind(kind: DeliveryIncidentKind): boolean {
  return includes(RUN_LEVEL_INCIDENT_KINDS, kind);
}

export function isActiveIncidentStatus(
  status: DeliveryIncidentStatus,
): boolean {
  return includes(ACTIVE_INCIDENT_STATUSES, status);
}

export function incidentSeverity(
  kind: DeliveryIncidentKind,
): DeliveryIncidentSeverity {
  return INCIDENT_SEVERITY_BY_KIND[kind];
}

/** Motivo ausente sempre vale (e opcional); presente, tem de ser do tipo. */
export function incidentReasonAllowed(
  kind: DeliveryIncidentKind,
  reasonCode: string | null | undefined,
): boolean {
  if (reasonCode === null || reasonCode === undefined) return true;
  return includes(INCIDENT_REASON_CODES_BY_KIND[kind], reasonCode);
}

export function incidentResolutionAllowed(
  kind: DeliveryIncidentKind,
  resolution: DeliveryIncidentResolution,
): boolean {
  return INCIDENT_RESOLUTIONS_BY_KIND[kind].includes(resolution);
}

// ---------------------------------------------------------------------------
// Maquina de estados (§2.2)
// ---------------------------------------------------------------------------

/**
 * O QUE ACONTECE COM UMA OCORRENCIA.
 *
 * `SEEN`: alguem da loja com `delivery.view` ABRIU o painel numa aba visivel
 * (D5) — entregar no socket nao conta. `INSTRUCTION`: a loja mandou uma
 * instrucao. `ROUTE`: encaminhou ao dono. `RESOLVE`: resolucao da loja ou do
 * sistema. `REOPEN`: o motoboy relatou de novo o MESMO tipo depois de um
 * `RETRY_NOW`.
 */
export type DeliveryIncidentEvent =
  | { type: 'SEEN' }
  | { type: 'INSTRUCTION' }
  | { type: 'ROUTE' }
  | { type: 'RESOLVE'; resolution: DeliveryIncidentResolution }
  | { type: 'REOPEN'; kind: DeliveryIncidentKind };

export type DeliveryIncidentTransitionRefusal = {
  status: 409;
  code: 'DELIVERY_INCIDENT_TRANSITION';
  from: DeliveryIncidentStatus;
  event: DeliveryIncidentEvent['type'];
  message: string;
};

export type DeliveryIncidentTransition =
  | {
      ok: true;
      status: DeliveryIncidentStatus;
      /** Falso = o fato se registra, o status fica (ex.: segunda instrucao). */
      changed: boolean;
      /** A entrada do fio que acompanha este evento. */
      entry: DeliveryIncidentEntryType;
    }
  | { ok: false; refusal: DeliveryIncidentTransitionRefusal };

export type DeliveryIncidentState = {
  status: DeliveryIncidentStatus;
  kind: DeliveryIncidentKind;
  resolution: DeliveryIncidentResolution | null;
};

const TRANSITION_MESSAGES = {
  closed: 'Esta ocorrência já foi encerrada.',
  alreadyRouted: 'Esta ocorrência já foi encaminhada.',
  resolutionNotAllowed: 'Esta ocorrência não se encerra desta forma.',
  paymentResolutionNotAllowed:
    'Pendência de pagamento só se encerra com a conta quitada ou com o comprovante.',
  reopenNotAllowed:
    'Só se reabre uma ocorrência do mesmo tipo depois de a loja pedir nova tentativa.',
} as const;

function refuse(
  from: DeliveryIncidentStatus,
  event: DeliveryIncidentEvent,
  message: string,
): DeliveryIncidentTransition {
  return {
    ok: false,
    refusal: {
      status: 409,
      code: 'DELIVERY_INCIDENT_TRANSITION',
      from,
      event: event.type,
      message,
    },
  };
}

function moved(
  from: DeliveryIncidentStatus,
  to: DeliveryIncidentStatus,
  entry: DeliveryIncidentEntryType,
): DeliveryIncidentTransition {
  return { ok: true, status: to, changed: from !== to, entry };
}

/**
 * A TRANSICAO. O que nao esta aqui e recusado com 409
 * `DELIVERY_INCIDENT_TRANSITION`:
 *
 *   - `OPEN → IN_REVIEW` na primeira ciencia ou na primeira instrucao; depois
 *     disso as duas so registram o fato (`IN_REVIEW`/`ROUTED` ficam). A
 *     ciencia nunca e recusada: abrir o painel de uma ocorrencia encerrada
 *     nao e erro de ninguem, so nao muda nada;
 *   - `OPEN | IN_REVIEW → ROUTED` ao encaminhar;
 *   - ativa `→ RESOLVED` numa resolucao que o tipo aceita
 *     (`INCIDENT_RESOLUTIONS_BY_KIND`); `DELIVERED`/`PAYMENT_SETTLED` gravam
 *     `AUTO_RESOLVED`;
 *   - `RESOLVED → OPEN` so pelo novo relato do mesmo tipo depois de
 *     `RETRY_NOW`, com a entrada `REPEATED`.
 */
export function transitionDeliveryIncident(
  current: DeliveryIncidentState,
  event: DeliveryIncidentEvent,
): DeliveryIncidentTransition {
  const from = current.status;
  const active = isActiveIncidentStatus(from);
  switch (event.type) {
    case 'SEEN':
      return moved(from, from === 'OPEN' ? 'IN_REVIEW' : from, 'SEEN');
    case 'INSTRUCTION':
      if (!active) return refuse(from, event, TRANSITION_MESSAGES.closed);
      return moved(from, from === 'OPEN' ? 'IN_REVIEW' : from, 'INSTRUCTION');
    case 'ROUTE':
      if (from === 'ROUTED') {
        return refuse(from, event, TRANSITION_MESSAGES.alreadyRouted);
      }
      if (!active) return refuse(from, event, TRANSITION_MESSAGES.closed);
      return moved(from, 'ROUTED', 'ROUTED');
    case 'RESOLVE':
      if (!active) return refuse(from, event, TRANSITION_MESSAGES.closed);
      if (!incidentResolutionAllowed(current.kind, event.resolution)) {
        return refuse(
          from,
          event,
          includes(PAYMENT_INCIDENT_KINDS, current.kind)
            ? TRANSITION_MESSAGES.paymentResolutionNotAllowed
            : TRANSITION_MESSAGES.resolutionNotAllowed,
        );
      }
      return moved(
        from,
        'RESOLVED',
        includes(AUTO_INCIDENT_RESOLUTIONS, event.resolution)
          ? 'AUTO_RESOLVED'
          : 'RESOLVED',
      );
    case 'REOPEN':
      if (
        from === 'RESOLVED' &&
        current.resolution === 'RETRY_NOW' &&
        event.kind === current.kind
      ) {
        return moved(from, 'OPEN', 'REPEATED');
      }
      return refuse(from, event, TRANSITION_MESSAGES.reopenNotAllowed);
  }
}

// ---------------------------------------------------------------------------
// Os FATOS que as telas mostram (§2.2)
// ---------------------------------------------------------------------------

/**
 * A faixa do cartao no portal. Um codigo por linha da tabela do §2.2 (o texto
 * mora no portal): `SENT` "Enviado a loja" (gravado, `notifiedAt` nulo);
 * `NOTIFIED` "Loja avisada"; `SEEN` "Em analise pela loja"; `ROUTED` "A loja
 * esta resolvendo"; `RESOLVED` o texto da resolucao; `VOID` encerrada sem
 * resolucao.
 */
export type CourierIncidentStage =
  'SENT' | 'NOTIFIED' | 'SEEN' | 'ROUTED' | 'RESOLVED' | 'VOID';

/**
 * A instrucao da loja vista do lado da loja (INC04): "Enviada"
 * (`instructionAt`), "Recebida no celular" (`instructionFetchedAt`), "Vista
 * pelo entregador" (`instructionAckAt`).
 */
export type StaffInstructionStage = 'SENT' | 'FETCHED' | 'ACKED';

export type DeliveryIncidentTimestamps = {
  status: DeliveryIncidentStatus;
  notifiedAt: Date | null;
  seenAt: Date | null;
  instructionSeq: number;
  instructionAt: Date | null;
  instructionFetchedAt: Date | null;
  instructionAckAt: Date | null;
  resolution: DeliveryIncidentResolution | null;
  resolvedAt: Date | null;
};

export type DeliveryIncidentFacts = {
  /** O aviso foi EMITIDO para a sala da loja (nao quer dizer recebido). */
  notified: boolean;
  /** Alguem da loja abriu a ocorrencia (D5). */
  seen: boolean;
  routed: boolean;
  resolved: boolean;
  courierStage: CourierIncidentStage;
  instruction: {
    seq: number;
    sentAt: string;
    /** O portal leu esta instrucao (primeira leitura DEPOIS dela). */
    fetched: boolean;
    /** O motoboy tocou "Entendi" nesta instrucao. */
    acked: boolean;
    ackedAt: string | null;
    staffStage: StaffInstructionStage;
  } | null;
  resolution: {
    code: DeliveryIncidentResolution;
    at: string | null;
  } | null;
};

/** O carimbo vale para ESTA instrucao so se veio depois dela. */
function stampedAfter(stamp: Date | null, since: Date): boolean {
  return stamp !== null && stamp.getTime() >= since.getTime();
}

/**
 * NOTIFICADA, VISTA E RESOLVIDA SAO TRES FATOS. Cada um vem do proprio
 * carimbo (ou do status), e nenhum implica o outro: uma ocorrencia pode ser
 * vista antes de o aviso ter sido carimbado, e resolvida sem nunca ter sido
 * vista (entrega concluida). A faixa do portal (`courierStage`) escolhe UMA
 * linha para mostrar, na precedencia da tabela; os booleanos ficam intactos.
 *
 * A instrucao: `fetched`/`acked` so contam quando o carimbo e posterior a
 * `instructionAt` — uma instrucao nova nao herda a leitura da anterior.
 */
export function deliveryIncidentFacts(
  incident: DeliveryIncidentTimestamps,
): DeliveryIncidentFacts {
  const notified = incident.notifiedAt !== null;
  const seen = incident.seenAt !== null;
  const routed = incident.status === 'ROUTED';
  const resolved = incident.status === 'RESOLVED';
  const courierStage: CourierIncidentStage = resolved
    ? 'RESOLVED'
    : incident.status === 'VOID'
      ? 'VOID'
      : routed
        ? 'ROUTED'
        : seen
          ? 'SEEN'
          : notified
            ? 'NOTIFIED'
            : 'SENT';
  const sentAt = incident.instructionAt;
  let instruction: DeliveryIncidentFacts['instruction'] = null;
  if (sentAt !== null) {
    const fetched = stampedAfter(incident.instructionFetchedAt, sentAt);
    const acked = stampedAfter(incident.instructionAckAt, sentAt);
    instruction = {
      seq: incident.instructionSeq,
      sentAt: sentAt.toISOString(),
      fetched,
      acked,
      ackedAt: acked
        ? (incident.instructionAckAt?.toISOString() ?? null)
        : null,
      staffStage: acked ? 'ACKED' : fetched ? 'FETCHED' : 'SENT',
    };
  }
  return {
    notified,
    seen,
    routed,
    resolved,
    courierStage,
    instruction,
    resolution:
      resolved && incident.resolution !== null
        ? {
            code: incident.resolution,
            at: incident.resolvedAt?.toISOString() ?? null,
          }
        : null,
  };
}

/**
 * O DETECTOR (§2.6, D6): reemitir o aviso que nao saiu em 30 s; alertar a
 * ocorrencia que ninguem abriu em 2 min. So ocorrencias ativas.
 */
export function deliveryIncidentAttention(
  incident: {
    status: DeliveryIncidentStatus;
    createdAt: Date;
    notifiedAt: Date | null;
    seenAt: Date | null;
  },
  now: Date,
): { renotify: boolean; unattended: boolean } {
  if (!isActiveIncidentStatus(incident.status)) {
    return { renotify: false, unattended: false };
  }
  const age = now.getTime() - incident.createdAt.getTime();
  return {
    renotify:
      incident.notifiedAt === null &&
      age >= DELIVERY_INCIDENT_RENOTIFY_AFTER_MS,
    unattended:
      incident.seenAt === null &&
      age >= DELIVERY_INCIDENT_UNSEEN_ALERT_AFTER_MS,
  };
}

// ---------------------------------------------------------------------------
// Idempotencia por intencao (§2.4, INC05)
// ---------------------------------------------------------------------------

/**
 * A CHAVE DO RELATO: `courier.v2.incident.<runId|legacy>.<deliveryId|run>.
 * <attempt>.<intentId>` — o formato v2 do incremento 3 com `kind =
 * incident`. `legacy` = corrida sem `DeliveryRun`; `run` = ocorrencia de
 * nivel corrida. Cada segmento fica fora do ponto, que e o separador, e a
 * chave inteira cabe em `IDEMPOTENCY_KEY_PATTERN` (8 a 200 de
 * `[A-Za-z0-9._:-]`), o mesmo do kernel e do portal.
 */
export const COURIER_INCIDENT_KEY_PREFIX = 'courier.v2.incident';
export const COURIER_INCIDENT_KEY_LEGACY_RUN = 'legacy';
export const COURIER_INCIDENT_KEY_RUN_LEVEL = 'run';

/** Id de corrida/entrega dentro da chave: sem ponto, ate 64. */
const KEY_ID_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
/** A tentativa: inteiro sem zero a esquerda (0 = legado do incremento 3). */
const KEY_ATTEMPT_SEGMENT = /^(?:0|[1-9][0-9]{0,8})$/;
/**
 * A intencao: sorteada uma vez por gesto no portal (128 bits em hex, ou o
 * fallback de `freshIdempotencyKey`), sem ponto.
 */
export const COURIER_INTENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export type CourierIncidentKeyTarget = {
  runId: string | null;
  deliveryId: string | null;
  attempt: number;
  intentId: string;
};

function validRealId(value: string, reserved: string): boolean {
  return KEY_ID_SEGMENT.test(value) && value !== reserved;
}

/**
 * Monta a chave. Alvo invalido e defeito de quem chama (o id vem do servidor,
 * a intencao do proprio portal): lanca `TypeError`, nao devolve chave torta.
 */
export function courierIncidentIdempotencyKey(
  target: CourierIncidentKeyTarget,
): string {
  const { runId, deliveryId, attempt, intentId } = target;
  if (
    (runId !== null && !validRealId(runId, COURIER_INCIDENT_KEY_LEGACY_RUN)) ||
    (deliveryId !== null &&
      !validRealId(deliveryId, COURIER_INCIDENT_KEY_RUN_LEVEL)) ||
    !Number.isSafeInteger(attempt) ||
    !KEY_ATTEMPT_SEGMENT.test(String(attempt)) ||
    !COURIER_INTENT_ID_PATTERN.test(intentId)
  ) {
    throw new TypeError('courier_incident_key_invalid_target');
  }
  const key = [
    COURIER_INCIDENT_KEY_PREFIX,
    runId ?? COURIER_INCIDENT_KEY_LEGACY_RUN,
    deliveryId ?? COURIER_INCIDENT_KEY_RUN_LEVEL,
    String(attempt),
    intentId,
  ].join('.');
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new TypeError('courier_incident_key_too_long');
  }
  return key;
}

/** Le a chave de volta. Nulo = nao e uma chave de relato v2 bem formada. */
export function parseCourierIncidentIdempotencyKey(
  key: string,
): CourierIncidentKeyTarget | null {
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) return null;
  const prefix = `${COURIER_INCIDENT_KEY_PREFIX}.`;
  if (!key.startsWith(prefix)) return null;
  const segments = key.slice(prefix.length).split('.');
  if (segments.length !== 4) return null;
  const [run, delivery, attempt, intentId] = segments;
  if (!KEY_ID_SEGMENT.test(run) || !KEY_ID_SEGMENT.test(delivery)) return null;
  if (!KEY_ATTEMPT_SEGMENT.test(attempt)) return null;
  if (!COURIER_INTENT_ID_PATTERN.test(intentId)) return null;
  return {
    runId: run === COURIER_INCIDENT_KEY_LEGACY_RUN ? null : run,
    deliveryId: delivery === COURIER_INCIDENT_KEY_RUN_LEVEL ? null : delivery,
    attempt: Number(attempt),
    intentId,
  };
}

export type IdempotencyKeyIntentMismatch = {
  status: 400;
  code: 'IDEMPOTENCY_KEY_INTENT_MISMATCH';
  message: string;
};

/**
 * A CHAVE E O CORPO DIZEM A MESMA INTENCAO? O `Idempotency-Key` congela o
 * alvo e a intencao; um corpo com outra intencao (ou outro alvo) na mesma
 * chave faria o recibo responder por um comando que nao e este. Nulo = bate.
 * A recusa nao ecoa a chave nem o corpo.
 */
export function courierIncidentKeyMismatch(
  key: string,
  body: CourierIncidentKeyTarget,
): IdempotencyKeyIntentMismatch | null {
  const parsed = parseCourierIncidentIdempotencyKey(key);
  if (
    parsed !== null &&
    parsed.runId === body.runId &&
    parsed.deliveryId === body.deliveryId &&
    parsed.attempt === body.attempt &&
    parsed.intentId === body.intentId
  ) {
    return null;
  }
  return {
    status: 400,
    code: 'IDEMPOTENCY_KEY_INTENT_MISMATCH',
    message: 'A chave de idempotência não corresponde a este envio.',
  };
}
