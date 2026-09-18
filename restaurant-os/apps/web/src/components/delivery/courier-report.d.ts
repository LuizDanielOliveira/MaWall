import type { DeliveryCourier, DeliveryDto } from "../../lib/api";

export type CourierReportKind =
  "reportedDelivered" | "returnLate" | "reportedReturn" | "returning";

export type CourierReportState = {
  kind: CourierReportKind;
  tone: "report" | "danger" | "info";
  /** `returnDueAt` quando o rotulo mostra "previsto HH:MM"; `null` nos outros. */
  at: string | null;
};

/** O estado RELATADO desta entrega, so de campos do servidor, ou `null`. */
export function courierReportState(
  delivery: Pick<
    DeliveryDto,
    | "status"
    | "returnedAt"
    | "returnLate"
    | "courierReportedDeliveredAt"
    | "courierReportedReturnAt"
    | "returnDueAt"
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

/** O que a ficha pode dizer sobre onde o entregador esta, ou `null`. */
export function courierPositionState(
  courier: Pick<DeliveryCourier, "position" | "lastPositionAt"> | null,
  nowMs: number,
): CourierPositionState | null;

/** Ids com posicao REAL fresca — o mapa nao simula veiculo para eles. */
export function couriersWithLivePosition(
  couriers: readonly DeliveryCourier[],
): Set<string>;
