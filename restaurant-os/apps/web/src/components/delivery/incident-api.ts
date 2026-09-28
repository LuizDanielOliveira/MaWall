import { apiFetch } from "../../lib/api";
import type {
  IncidentEvidenceType,
  IncidentResolveAction,
  IncidentRouteTarget,
} from "./delivery-incident-view";

/**
 * AS OCORRENCIAS DA ENTREGA NO PAINEL (Entregas V3 4.8) — as rotas da Central
 * que o 4.5 abriu: listar, ler, dar ciencia, instruir e resolver.
 *
 * Estas chamadas NAO moram no objeto `api` de `lib/api.ts` pelo mesmo motivo
 * do recibo e do replanejamento: aquele modulo viaja no fecho estatico de
 * toda rota do painel, e `/app/delivery` encosta no teto de script. Aqui elas
 * chegam so com o painel da ocorrencia, pelo mesmo `apiFetch` (sessao, CSRF,
 * renovacao do token, tempo limite).
 *
 * UM GESTO, UMA CHAVE. Instruir e resolver levam a chave DO GESTO (quem chama
 * a guarda enquanto a resposta nao chega): o duplo clique e a retentativa
 * depois de um timeout carregam a mesma, e o servidor grava UMA vez.
 * `expectedVersion` e a versao que a tela mostrava: a ocorrencia que mudou no
 * meio devolve 409 `DELIVERY_INCIDENT_VERSION_CONFLICT`.
 */

export type StaffIncidentInstruction = {
  text: string;
  seq: number;
  sentAt: string;
  stage: "SENT" | "FETCHED" | "ACKED";
  fetchedAt: string | null;
  ackedAt: string | null;
};

/** A ocorrencia como a Central a le (`StaffDeliveryIncident` do servidor). */
export type StaffIncident = {
  id: string;
  kind: string;
  status: string;
  severity: string;
  source: string;
  deliveryId: string | null;
  deliveryCode: string | null;
  runId: string | null;
  attemptNo: number;
  courierId: string | null;
  courierName: string | null;
  reasonCode: string | null;
  note: string | null;
  requestedAction: string | null;
  goodsCustody: string | null;
  routedTo: string | null;
  resolution: string | null;
  createdAt: string;
  notifiedAt: string | null;
  seenAt: string | null;
  resolvedAt: string | null;
  instruction: StaffIncidentInstruction | null;
  version: number;
};

export type StaffIncidentEntry = {
  seq: number;
  type: string;
  actor: string;
  body: string | null;
  data: unknown;
  createdAt: string;
};

export type StaffIncidentDetail = {
  incident: StaffIncident;
  thread: StaffIncidentEntry[];
};

export type StaffIncidentCommandResult = {
  ok: true;
  incidentId: string;
  status: string;
  version: number;
};

export type IncidentListScope = "active" | "recent";

export function listIncidents(
  token: string,
  query: { scope: IncidentListScope; runId?: string },
  signal?: AbortSignal,
) {
  return apiFetch<{ items: StaffIncident[] }>(`/delivery/incidents`, {
    token,
    query,
    signal,
  });
}

export function readIncident(token: string, incidentId: string, signal?: AbortSignal) {
  return apiFetch<StaffIncidentDetail>(
    `/delivery/incidents/${encodeURIComponent(incidentId)}`,
    { token, signal },
  );
}

/**
 * "VISTO" (D5): alguem com `delivery.view` abriu esta ocorrencia numa aba
 * VISIVEL. So o painel chama, e so no detalhe — nunca o aviso do socket,
 * nunca a lista. A primeira ciencia vale; as seguintes nao escrevem nada.
 */
export function markIncidentSeen(
  token: string,
  incidentId: string,
  idempotencyKey: string,
) {
  return apiFetch<StaffIncidentCommandResult>(
    `/delivery/incidents/${encodeURIComponent(incidentId)}/seen`,
    { token, method: "POST", body: {}, idempotencyKey },
  );
}

export function sendIncidentInstruction(
  token: string,
  incidentId: string,
  body: { text: string; expectedVersion: number },
  idempotencyKey: string,
) {
  return apiFetch<StaffIncidentCommandResult>(
    `/delivery/incidents/${encodeURIComponent(incidentId)}/instruction`,
    { token, method: "POST", body, idempotencyKey },
  );
}

export type ResolveIncidentBody = {
  action: IncidentResolveAction;
  expectedVersion: number;
  routeTo?: IncidentRouteTarget;
  evidence?: { type: IncidentEvidenceType; id: string };
  note?: string;
};

export function resolveIncident(
  token: string,
  incidentId: string,
  body: ResolveIncidentBody,
  idempotencyKey: string,
) {
  return apiFetch<StaffIncidentCommandResult>(
    `/delivery/incidents/${encodeURIComponent(incidentId)}/resolve`,
    { token, method: "POST", body, idempotencyKey },
  );
}

/** A chave de um gesto: prefixo do comando + id + nonce do gesto. */
export function incidentGestureKey(
  command: "seen" | "instruction" | "resolve",
  incidentId: string,
): string {
  const nonce =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const id = incidentId.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 80);
  return `delivery.incident.${command}.${id}.${nonce}`;
}
