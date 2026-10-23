import type { DeliveryCourier, DeliveryDto } from "../../lib/api";

export type CourierReportKind =
  | "reportedDelivered"
  | "reportedArrived"
  | "returnLate"
  | "reportedReturn"
  | "returning";

export type CourierReportState = {
  kind: CourierReportKind;
  tone: "report" | "danger" | "info";
  /**
   * O CARIMBO CRU que o rotulo vai formatar, nunca uma hora ja formatada:
   * `returnDueAt` em "previsto HH:MM", `arrivedAt` em "chegou ao cliente
   * HH:MM"; `null` nos outros. Quem formata e a tela — este modulo e puro e
   * nao tem relogio.
   */
  at: string | null;
};

/** O estado RELATADO desta entrega, so de campos do servidor, ou `null`. */
export function courierReportState(
  delivery: Pick<
    DeliveryDto,
    | "status"
    | "arrivedAt"
    | "settledAt"
    | "returnedAt"
    | "returnLate"
    | "courierReportedDeliveredAt"
    | "courierReportedReturnAt"
    | "returnDueAt"
    | "attemptEndedAt"
  > | null,
): CourierReportState | null;

/** O relato mais urgente entre as entregas daquele entregador, ou `null`. */
export function courierReportRollup(
  deliveries: readonly DeliveryDto[],
  courierId: string | null | undefined,
): CourierReportState | null;

export type CourierPositionState = {
  /** `true` so com `position` fresca do servidor: e o ponto "ao vivo". */
  live: boolean;
  lat: number | null;
  lng: number | null;
  /** Idade de `lastPositionAt` em minutos quando nao ha posicao fresca. */
  minutes: number | null;
};

export const COURIER_POSITION_FRESH_MS: number;

/** O que a ficha pode dizer sobre onde o entregador esta, ou `null`. */
export function courierPositionState(
  courier: Pick<DeliveryCourier, "position" | "lastPositionAt"> | null,
  nowMs: number,
): CourierPositionState | null;

/** Ids com posicao REAL fresca — o mapa nao simula veiculo para eles. */
export function couriersWithLivePosition(
  couriers: readonly DeliveryCourier[],
  nowMs: number,
): Set<string>;
