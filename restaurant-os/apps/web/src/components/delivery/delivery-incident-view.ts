import type { DeliveryIncidentBrief } from "../../lib/api";

/**
 * AS OCORRENCIAS NA CENTRAL — as decisoes, sem React e sem rede (Entregas V3
 * 4.8, 28/09/2026).
 *
 * Mora aqui o que o cartao de corrida, o inspetor e o painel da ocorrencia
 * leem igual: quais ocorrencias sao de uma corrida, a ordem (a nao vista
 * primeiro), a idade, e quais acoes a loja pode oferecer para cada tipo. Este
 * modulo so e importado por chunks sob demanda (o cartao, o inspetor e o
 * painel): `/app/delivery` encosta no teto de script, e o gate de peso cobra
 * isto (`LAZY_ONLY_BY_SECTION`).
 *
 * NADA AQUI DECIDE O QUE O SERVIDOR DECIDE. A lista de acoes por tipo e o
 * ESPELHO de `INCIDENT_RESOLUTIONS_BY_KIND` (services/api/src/delivery/
 * delivery-incident.ts) — conferido contra a fonte por
 * `lib/central-ocorrencias.contract.test.mjs` — so para a tela nao oferecer
 * um botao que a maquina de estados recusa. Quem manda continua sendo o
 * servidor: uma recusa dele (409) aparece com a frase dele.
 */

/** O que o motoboy relata (`COURIER_INCIDENT_KINDS`). */
export const COURIER_INCIDENT_KINDS = [
  "CUSTOMER_ABSENT",
  "WRONG_ADDRESS",
  "ACCESS_BLOCKED",
  "ORDER_PROBLEM",
  "PAYMENT_PROBLEM",
  "COURIER_UNABLE",
] as const;

/** O que o sistema abre a partir de um fato (`SYSTEM_INCIDENT_KINDS`). */
export const SYSTEM_INCIDENT_KINDS = [
  "PAYMENT_NOT_RECEIVED",
  "PAYMENT_PARTIAL",
  "PAYMENT_CONFLICT",
  "STORE_CANCELLED_IN_ROUTE",
] as const;

export const DELIVERY_INCIDENT_KINDS = [
  ...COURIER_INCIDENT_KINDS,
  ...SYSTEM_INCIDENT_KINDS,
] as const;

/** Dinheiro pendente: so fecha com a conta quitada ou com a prova (§2.5). */
export const MONEY_PENDING_INCIDENT_KINDS = [
  "PAYMENT_NOT_RECEIVED",
  "PAYMENT_PARTIAL",
  "PAYMENT_CONFLICT",
] as const;

/** As acoes de `POST /delivery/incidents/:id/resolve` (§3). */
export type IncidentResolveAction =
  | "RETRY_NOW"
  | "RETURN_TO_STORE"
  | "NO_ACTION"
  | "ROUTE"
  | "CLOSE_WITH_EVIDENCE";

export const INCIDENT_ROUTE_TARGETS = [
  "BILLS",
  "INVENTORY",
  "ORDERS",
  "CHANNEL",
] as const;
export type IncidentRouteTarget = (typeof INCIDENT_ROUTE_TARGETS)[number];

export const INCIDENT_EVIDENCE_TYPES = [
  "refundIntent",
  "paymentReversal",
  "stockMovement",
  "cashMovement",
  "payment",
] as const;
export type IncidentEvidenceType = (typeof INCIDENT_EVIDENCE_TYPES)[number];

const ALL_ACTIONS: readonly IncidentResolveAction[] = [
  "RETRY_NOW",
  "RETURN_TO_STORE",
  "NO_ACTION",
  "ROUTE",
  "CLOSE_WITH_EVIDENCE",
];

/**
 * O ESPELHO DE `INCIDENT_RESOLUTIONS_BY_KIND`, em acoes da loja:
 *
 *  - mercadoria/porta (cliente ausente, endereco, acesso, pedido, cancelada
 *    na rua): tudo;
 *  - `PAYMENT_PROBLEM`: tudo menos "encerrar sem acao" — problema de
 *    dinheiro nao some sem ninguem fazer nada;
 *  - `COURIER_UNABLE` (D14): nova tentativa, voltar com tudo ou nada a fazer
 *    — nao e caso do caixa nem do estoque;
 *  - dinheiro pendente: encaminhar ao caixa ou fechar com o comprovante (a
 *    conta quitada fecha sozinha).
 */
const ACTIONS_BY_KIND: Readonly<Record<string, readonly IncidentResolveAction[]>> =
  {
    CUSTOMER_ABSENT: ALL_ACTIONS,
    WRONG_ADDRESS: ALL_ACTIONS,
    ACCESS_BLOCKED: ALL_ACTIONS,
    ORDER_PROBLEM: ALL_ACTIONS,
    STORE_CANCELLED_IN_ROUTE: ALL_ACTIONS,
    PAYMENT_PROBLEM: [
      "RETRY_NOW",
      "RETURN_TO_STORE",
      "ROUTE",
      "CLOSE_WITH_EVIDENCE",
    ],
    COURIER_UNABLE: ["RETRY_NOW", "RETURN_TO_STORE", "NO_ACTION"],
    PAYMENT_NOT_RECEIVED: ["ROUTE", "CLOSE_WITH_EVIDENCE"],
    PAYMENT_PARTIAL: ["ROUTE", "CLOSE_WITH_EVIDENCE"],
    PAYMENT_CONFLICT: ["ROUTE", "CLOSE_WITH_EVIDENCE"],
  };

const ACTIVE = new Set(["OPEN", "IN_REVIEW", "ROUTED"]);

export function isActiveIncident(status: string): boolean {
  return ACTIVE.has(status);
}

export function isMoneyPendingIncident(kind: string): boolean {
  return (MONEY_PENDING_INCIDENT_KINDS as readonly string[]).includes(kind);
}

/**
 * O QUE A LOJA PODE FAZER AGORA com esta ocorrencia. Encerrada: nada.
 * Encaminhada: nao se encaminha de novo. Sem corrida (parada legada): a volta
 * autorizada nao existe — sem Recolher, a mercadoria ficaria presa para
 * sempre (409 `DELIVERY_INCIDENT_RETURN_NEEDS_RUN` no servidor).
 */
export function incidentActions(incident: {
  kind: string;
  status: string;
  runId: string | null;
}): IncidentResolveAction[] {
  if (!isActiveIncident(incident.status)) return [];
  return (ACTIONS_BY_KIND[incident.kind] ?? []).filter(
    (action) =>
      !(action === "ROUTE" && incident.status === "ROUTED") &&
      !(action === "RETURN_TO_STORE" && incident.runId === null),
  );
}

/**
 * OS TIPOS QUE SE RESOLVEM CORRIGINDO O DESTINO (Entregas V3 4.6): os que
 * aceitam `ADDRESS_CORRECTED` em `INCIDENT_RESOLUTIONS_BY_KIND` — todos menos
 * dinheiro pendente (so a conta quitada ou a prova) e `COURIER_UNABLE` (de
 * nivel corrida, sem parada). Conferido contra a fonte pelo mesmo contrato.
 */
const DESTINATION_KINDS = new Set([
  "CUSTOMER_ABSENT",
  "WRONG_ADDRESS",
  "ACCESS_BLOCKED",
  "ORDER_PROBLEM",
  "PAYMENT_PROBLEM",
  "STORE_CANCELLED_IN_ROUTE",
]);

/**
 * A loja pode corrigir o destino por esta ocorrencia? Ativa, de uma parada, de
 * um tipo que aceita. Se a parada ainda esta aberta (nao entregue, nao
 * cancelada) quem diz e a entrega, e o painel pergunta a ela.
 */
export function destinationCorrectable(incident: {
  kind: string;
  status: string;
  deliveryId: string | null;
}): boolean {
  return (
    incident.deliveryId !== null &&
    isActiveIncident(incident.status) &&
    DESTINATION_KINDS.has(incident.kind)
  );
}

/**
 * As ocorrencias de UMA corrida: as de nivel corrida (`runId` dela, sem
 * parada) e as das paradas dela — pela parada, porque a corrida legada
 * (`legacy:...`) nao tem `runId` gravado na ocorrencia.
 */
export function incidentsOfRun(
  incidents: readonly DeliveryIncidentBrief[] | null | undefined,
  run: { id: string; stopIds: readonly string[] },
): DeliveryIncidentBrief[] {
  if (!incidents || incidents.length === 0) return [];
  return sortIncidents(
    incidents.filter(
      (incident) =>
        incident.runId === run.id ||
        (incident.deliveryId !== null && run.stopIds.includes(incident.deliveryId)),
    ),
  );
}

const SEVERITY_ORDER: Record<string, number> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
};

/**
 * A ORDEM: a que ninguem da loja abriu primeiro, depois a mais grave, depois
 * a mais antiga (a que espera ha mais tempo). Nunca muda por relogio.
 */
export function sortIncidents<
  T extends Pick<DeliveryIncidentBrief, "seenAt" | "severity" | "createdAt" | "id">,
>(incidents: readonly T[]): T[] {
  return [...incidents].sort(
    (a, b) =>
      Number(a.seenAt !== null) - Number(b.seenAt !== null) ||
      (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

/** Minutos desde o relato, pelo relogio da tela (so rotulo, nunca decisao). */
export function incidentAgeMinutes(createdAt: string, nowMs: number): number {
  const at = Date.parse(createdAt);
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, Math.floor((nowMs - at) / 60_000));
}

/**
 * A chave da consulta do painel que muda quando o instantaneo diz que alguma
 * ocorrencia mudou (`version`): o aviso `delivery.incident.updated` ja rele o
 * instantaneo, e esta chave e o que faz o painel aberto reler o detalhe — sem
 * uma linha a mais no roteador de tempo real (que viaja em toda rota).
 */
export function incidentsRevision(
  incidents: readonly Pick<DeliveryIncidentBrief, "id" | "version">[] | null | undefined,
): string {
  return (incidents ?? [])
    .map((incident) => `${incident.id}:${incident.version}`)
    .sort()
    .join("|");
}
