import type { DeliveryDto } from "../../lib/api";

export type DeliverySort = "backend" | "urgency";

/** Minutos desde `placedAt` a partir dos quais uma pendente "espera ha muito". */
export const PENDING_LONG_WAIT_MINUTES: number;

/** Sem acento e em minusculas — a forma que o operador realmente digita. */
export function foldText(value: string | null | undefined): string;

/** Casa por codigo/cliente/bairro/endereco/entregador, e por telefone so em digitos. */
export function matchesDeliverySearch(
  delivery: DeliveryDto,
  rawQuery: string | null | undefined,
): boolean;

/** Minutos "para tras": prazo estourado > minutos fora > idade do pedido. */
export function delayScoreMinutes(delivery: DeliveryDto, nowMs: number): number;

export function triageDeliveries(input: {
  deliveries: readonly DeliveryDto[];
  query?: string;
  /** id do entregador, `"__none"` para sem entregador, `""` para todos. */
  courierId?: string;
  sort?: DeliverySort;
  nowMs?: number;
}): DeliveryDto[];

export type BatchAssignSummary = {
  total: number;
  assigned: number;
  failed: number;
  reasons: string[];
};

export function summarizeBatchAssign(
  results: readonly PromiseSettledResult<unknown>[],
): BatchAssignSummary;
