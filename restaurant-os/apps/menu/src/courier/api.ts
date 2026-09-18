/**
 * O CONTRATO DO PORTAL DO MOTOBOY — num modulo so.
 *
 * Tudo o que a pagina `/pedir/e/<token>` sabe sobre a API mora aqui: a forma
 * da resposta (`CourierRunView`), as cinco rotas, a origem e a maneira de
 * buscar. A API e construida em paralelo por outra frente contra ESTE mesmo
 * desenho; qualquer diferenca entre as duas pontas se reconcilia aqui, e em
 * nenhum outro arquivo.
 *
 * Tres regras que este modulo garante sozinho:
 *
 *   1. O TOKEN SO VIAJA NO CAMINHO. Nunca em query, nunca em cabecalho, nunca
 *      numa mensagem de erro — ele e a credencial inteira do entregador.
 *   2. NADA E CACHEADO. `cache: "no-store"` em toda chamada: a rota e viva
 *      (a parada muda de estado entre uma leitura e outra) e a resposta carrega
 *      nome e endereco de cliente, que nao podem sobreviver num cache de disco.
 *   3. SEM COOKIE, SEM CREDENCIAL. A pagina e anonima; o token e a unica
 *      chave. `credentials: "omit"` vale mesmo que loja e API um dia dividam a
 *      origem.
 *
 * O que se ASSUME alem do contrato combinado (registrado para a reconciliacao):
 *   - `sequence` e `number | null`, como em `courier-run.ts` (rota ainda nao
 *     otimizada = null; a tela usa a ordem do array, nunca o numero).
 *   - `neighborhood` pode ser `null` (a tela omite o bairro).
 *   - `history` cobre a janela de 30 dias; "Hoje" e "7 dias" sao recortes que
 *     a pagina faz sobre ele com `serverNow`.
 *   - `today`, `period.days7` e `period.days30` tem a MESMA forma.
 *   - Toda POST responde a mesma view do GET — a tela renderiza o que voltou e
 *     nunca adianta o estado por conta propria.
 *   - `stops[].payment` (decisao do dono, 18/09) pode faltar numa API mais
 *     antiga: `null` e "sem linha de pagamento", nunca erro.
 */

import {
  ENDPOINT_TIMEOUT_MS,
  fetchJson,
  HttpRequestFailure,
  type RuntimeSchema,
} from "../http-contract.ts";

export type CourierStatus = "ON_ROUTE" | "AVAILABLE" | "OFFLINE" | string;
export type StopStatus = "DISPATCHED" | "DELIVERED" | string;

export type CourierStopItem = Readonly<{ name: string; quantity: number }>;

/**
 * COMO O CLIENTE PAGA NA PORTA — decisao do dono (18/09/2026).
 *
 * `method` e o enum do servidor (CASH, PIX, CARD_ON_DELIVERY, PAID_ONLINE…);
 * a tela mapeia o que conhece e mostra o texto cru do resto. `totalCents` SO
 * vem quando o pagamento e na entrega — `null` significa "ja pago", e nenhum
 * valor aparece. `changeForCents` e o troco pedido, so em dinheiro. Nada disto
 * entra no historico: e informacao para a parada ATIVA, e some com ela.
 */
export type CourierStopPayment = Readonly<{
  method: string;
  changeForCents: number | null;
  totalCents: number | null;
}>;

export type CourierStop = Readonly<{
  deliveryId: string;
  code: string;
  sequence: number | null;
  status: StopStatus;
  customerName: string;
  address: string;
  neighborhood: string | null;
  phone: string | null;
  /** Sem preco, por contrato: o motoboy confere a sacola, nao a conta. */
  items: readonly CourierStopItem[];
  arrivedAt: string | null;
  /** O RELATO do motoboy. A baixa (`deliveredAt`) continua sendo do operador. */
  courierReportedDeliveredAt: string | null;
  deliveredAt: string | null;
  canArrive: boolean;
  canDeliver: boolean;
  /** Ausente numa API mais antiga: a tela simplesmente nao escreve a linha. */
  payment: CourierStopPayment | null;
}>;

export type CourierPay = Readonly<{
  model: string;
  cents: number;
  calculadas: number;
  pendentes: number;
  motivos: readonly string[];
}>;

export type CourierTotals = Readonly<{
  delivered: number;
  reported: number;
  km: number;
  pay: CourierPay;
}>;

export type CourierHistoryEntry = Readonly<{
  code: string;
  neighborhood: string | null;
  dispatchedAt: string;
  deliveredAt: string | null;
  km: number;
  kmIncludesReturn: boolean;
  payCents: number | null;
  payReason: string | null;
}>;

export type CourierRun = Readonly<{
  stops: readonly CourierStop[];
  canReturn: boolean;
  returnDueAt: string | null;
  returnLate: boolean;
  returnedAt: string | null;
  courierReportedReturnAt: string | null;
}>;

export type CourierRunView = Readonly<{
  serverNow: string;
  courier: Readonly<{ name: string; status: CourierStatus }>;
  branch: Readonly<{ name: string; phone: string | null }>;
  run: CourierRun;
  today: CourierTotals;
  period: Readonly<{ days7: CourierTotals; days30: CourierTotals }>;
  history: readonly CourierHistoryEntry[];
  positionFreshMinutes: number;
}>;

/**
 * O que a tela precisa saber de uma falha — e so isso.
 *
 *   gone ......... 404 uniforme: inexistente, vencido ou revogado. A tela nao
 *                  distingue porque o servidor tambem nao.
 *   rate ......... 429: "muitas tentativas, espere um minuto".
 *   network ...... nao saiu da maquina, ou estourou o tempo.
 *   unavailable .. 5xx: a API esta fora.
 *   malformed .... a resposta veio com outra forma — contrato divergiu.
 *   other ........ qualquer outro status.
 */
export type CourierRunFailureKind =
  | "gone"
  | "rate"
  | "network"
  | "unavailable"
  | "malformed"
  | "other";

export class CourierRunError extends Error {
  readonly kind: CourierRunFailureKind;
  readonly status: number;
  readonly retryAfterSeconds: number | null;

  constructor(
    kind: CourierRunFailureKind,
    status: number,
    retryAfterSeconds: number | null = null,
  ) {
    // A mensagem e o codigo de transporte, nunca o caminho nem o token.
    super(`courier_run_${kind}`);
    this.name = "CourierRunError";
    this.kind = kind;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * A MESMA origem que `src/api.ts` resolve — a expressao e copiada letra a
 * letra, e um teste compara os dois arquivos como texto. Importar de la
 * arrastaria o cliente inteiro da loja para dentro deste bundle.
 */
const API_ROOT = (
  (import.meta.env?.VITE_API_URL as string | undefined) ?? "/api"
).replace(/\/+$/, "");

const BASE = `${API_ROOT}/public/v1`;

/** O formato do token, o mesmo que `serve.mjs` e a rota reconhecem. */
export const RUN_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/** `/run/<token>` mais o sufixo da acao. Token codificado por disciplina. */
export function runPath(token: string, suffix = ""): string {
  return `/run/${encodeURIComponent(token)}${suffix}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, field: string): string {
  if (typeof value !== "string") throw new TypeError(`${field}: string`);
  return value;
}

function strOrNull(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return str(value, field);
}

function num(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${field}: number`);
  }
  return value;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`${field}: boolean`);
  return value;
}

function list(value: unknown, field: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${field}: array`);
  return value;
}

function parseItem(value: unknown, field: string): CourierStopItem {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  const quantity =
    value.quantity === undefined ? 1 : num(value.quantity, `${field}.quantity`);
  return { name: str(value.name, `${field}.name`), quantity };
}

function parsePayment(value: unknown, field: string): CourierStopPayment | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    method: str(value.method, `${field}.method`),
    changeForCents:
      value.changeForCents === null || value.changeForCents === undefined
        ? null
        : num(value.changeForCents, `${field}.changeForCents`),
    totalCents:
      value.totalCents === null || value.totalCents === undefined
        ? null
        : num(value.totalCents, `${field}.totalCents`),
  };
}

function parseStop(value: unknown, field: string): CourierStop {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    deliveryId: str(value.deliveryId, `${field}.deliveryId`),
    code: str(value.code, `${field}.code`),
    sequence:
      value.sequence === null || value.sequence === undefined
        ? null
        : num(value.sequence, `${field}.sequence`),
    status: str(value.status, `${field}.status`),
    customerName: str(value.customerName, `${field}.customerName`),
    address: str(value.address, `${field}.address`),
    neighborhood: strOrNull(value.neighborhood, `${field}.neighborhood`),
    phone: strOrNull(value.phone, `${field}.phone`),
    items: list(value.items, `${field}.items`).map((item, index) =>
      parseItem(item, `${field}.items[${index}]`),
    ),
    arrivedAt: strOrNull(value.arrivedAt, `${field}.arrivedAt`),
    courierReportedDeliveredAt: strOrNull(
      value.courierReportedDeliveredAt,
      `${field}.courierReportedDeliveredAt`,
    ),
    deliveredAt: strOrNull(value.deliveredAt, `${field}.deliveredAt`),
    canArrive: bool(value.canArrive, `${field}.canArrive`),
    canDeliver: bool(value.canDeliver, `${field}.canDeliver`),
    payment: parsePayment(value.payment, `${field}.payment`),
  };
}

function parsePay(value: unknown, field: string): CourierPay {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    model: str(value.model, `${field}.model`),
    cents: num(value.cents, `${field}.cents`),
    calculadas: num(value.calculadas, `${field}.calculadas`),
    pendentes: num(value.pendentes, `${field}.pendentes`),
    motivos: list(value.motivos, `${field}.motivos`).map((motivo, index) =>
      str(motivo, `${field}.motivos[${index}]`),
    ),
  };
}

function parseTotals(value: unknown, field: string): CourierTotals {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    delivered: num(value.delivered, `${field}.delivered`),
    reported: num(value.reported, `${field}.reported`),
    km: num(value.km, `${field}.km`),
    pay: parsePay(value.pay, `${field}.pay`),
  };
}

function parseHistory(value: unknown, field: string): CourierHistoryEntry {
  if (!isRecord(value)) throw new TypeError(`${field}: object`);
  return {
    code: str(value.code, `${field}.code`),
    neighborhood: strOrNull(value.neighborhood, `${field}.neighborhood`),
    dispatchedAt: str(value.dispatchedAt, `${field}.dispatchedAt`),
    deliveredAt: strOrNull(value.deliveredAt, `${field}.deliveredAt`),
    km: num(value.km, `${field}.km`),
    kmIncludesReturn: bool(value.kmIncludesReturn, `${field}.kmIncludesReturn`),
    payCents:
      value.payCents === null || value.payCents === undefined
        ? null
        : num(value.payCents, `${field}.payCents`),
    payReason: strOrNull(value.payReason, `${field}.payReason`),
  };
}

/**
 * A forma da view, conferida campo a campo. Campo a mais e ignorado; campo a
 * menos ou de outro tipo derruba a resposta como `malformed` — a tela prefere
 * dizer "nao consegui ler a rota" a desenhar uma parada pela metade.
 */
export function parseRunView(value: unknown): CourierRunView {
  if (!isRecord(value)) throw new TypeError("view: object");
  const courier = value.courier;
  const branch = value.branch;
  const run = value.run;
  const period = value.period;
  if (!isRecord(courier)) throw new TypeError("courier: object");
  if (!isRecord(branch)) throw new TypeError("branch: object");
  if (!isRecord(run)) throw new TypeError("run: object");
  if (!isRecord(period)) throw new TypeError("period: object");
  return {
    serverNow: str(value.serverNow, "serverNow"),
    courier: {
      name: str(courier.name, "courier.name"),
      status: str(courier.status, "courier.status"),
    },
    branch: {
      name: str(branch.name, "branch.name"),
      phone: strOrNull(branch.phone, "branch.phone"),
    },
    run: {
      stops: list(run.stops, "run.stops").map((stop, index) =>
        parseStop(stop, `run.stops[${index}]`),
      ),
      canReturn: bool(run.canReturn, "run.canReturn"),
      returnDueAt: strOrNull(run.returnDueAt, "run.returnDueAt"),
      returnLate: bool(run.returnLate, "run.returnLate"),
      returnedAt: strOrNull(run.returnedAt, "run.returnedAt"),
      courierReportedReturnAt: strOrNull(
        run.courierReportedReturnAt,
        "run.courierReportedReturnAt",
      ),
    },
    today: parseTotals(value.today, "today"),
    period: {
      days7: parseTotals(period.days7, "period.days7"),
      days30: parseTotals(period.days30, "period.days30"),
    },
    history: list(value.history, "history").map((entry, index) =>
      parseHistory(entry, `history[${index}]`),
    ),
    positionFreshMinutes: num(value.positionFreshMinutes, "positionFreshMinutes"),
  };
}

export const runViewSchema: RuntimeSchema<CourierRunView> = Object.freeze({
  id: "public.courier-run.v1",
  parse: parseRunView,
});

export type CourierRunClientDeps = Readonly<{
  fetcher?: typeof fetch;
}>;

function toCourierError(error: unknown): CourierRunError {
  if (!(error instanceof HttpRequestFailure)) {
    return new CourierRunError("other", 0);
  }
  if (error.status === 404) return new CourierRunError("gone", 404);
  if (error.status === 429) {
    return new CourierRunError("rate", 429, error.retryAfterSeconds);
  }
  if (error.kind === "network" || error.kind === "timeout") {
    return new CourierRunError("network", 0);
  }
  if (error.kind === "unavailable") {
    return new CourierRunError("unavailable", error.status);
  }
  if (error.kind === "malformed") {
    return new CourierRunError("malformed", error.status);
  }
  return new CourierRunError("other", error.status);
}

async function request(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  deps: CourierRunClientDeps,
): Promise<CourierRunView> {
  try {
    return await fetchJson<CourierRunView>(
      `${BASE}${path}`,
      {
        ...init,
        headers: {
          accept: "application/json",
          ...(init.body === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        credentials: "omit",
        cache: "no-store",
      },
      { timeoutMs, schema: runViewSchema, fetcher: deps.fetcher },
    );
  } catch (error) {
    throw toCourierError(error);
  }
}

/** `GET /run/:token` — a view inteira. */
export function fetchRun(
  token: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(runPath(token), { method: "GET" }, ENDPOINT_TIMEOUT_MS.read, deps);
}

/** `POST /run/:token/stops/:deliveryId/arrived` — "Cheguei". */
export function reportArrived(
  token: string,
  deliveryId: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, `/stops/${encodeURIComponent(deliveryId)}/arrived`),
    { method: "POST" },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
  );
}

/** `POST /run/:token/stops/:deliveryId/delivered` — "Entreguei" (relato). */
export function reportDelivered(
  token: string,
  deliveryId: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, `/stops/${encodeURIComponent(deliveryId)}/delivered`),
    { method: "POST" },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
  );
}

/** `POST /run/:token/return` — "Voltei" (relato; o operador confirma). */
export function reportReturn(
  token: string,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, "/return"),
    { method: "POST" },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
  );
}

/** `POST /run/:token/position` — so latitude e longitude. */
export function sendPosition(
  token: string,
  position: Readonly<{ lat: number; lng: number }>,
  deps: CourierRunClientDeps = {},
): Promise<CourierRunView> {
  return request(
    runPath(token, "/position"),
    {
      method: "POST",
      body: JSON.stringify({ lat: position.lat, lng: position.lng }),
    },
    ENDPOINT_TIMEOUT_MS.command,
    deps,
  );
}
