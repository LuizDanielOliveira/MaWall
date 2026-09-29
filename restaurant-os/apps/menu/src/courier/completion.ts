import type { CourierRunView } from "./api.ts";
import {
  buildEnvelope,
  type AppState,
  type CommandBody,
  type CommandEnvelope,
} from "./state.ts";

/** One human gesture, two independently idempotent server commands.
 * Memory only: the verification envelope contains a secret until it resolves.
 * Neither context contains the door code, nor is either written to storage.
 */
export type CompletionIntent = Readonly<{
  delivery: CommandEnvelope;
  verification: CommandEnvelope | null;
  identity: string;
  payment: string;
}>;

export function completionContext(view: CourierRunView | null, stopId: string) {
  const stop = view?.run.stops.find((entry) => entry.deliveryId === stopId);
  return {
    identity: JSON.stringify({
      run: view?.run.id ?? null,
      dispatchedAt: view?.run.dispatchedAt ?? null,
      planRevision: view?.planUpdate?.revision ?? null,
      stop: stop
        ? {
            id: stop.deliveryId,
            attempt: stop.attempt ?? null,
            status: stop.status,
            canDeliver: stop.canDeliver,
            settled: stop.settled,
            completed: stop.courierReportedDeliveredAt,
            deliveredAt: stop.deliveredAt,
            returningGoods: stop.returningGoods ?? false,
            address: stop.address,
            instructions:
              stop.incidents?.map((entry) => ({
                id: entry.id,
                resolution: entry.resolution,
                instruction: entry.instruction?.seq ?? null,
              })) ?? [],
          }
        : null,
    }),
    payment: JSON.stringify({
      doorV2: view?.doorV2 ?? false,
      payment: stop?.payment ?? null,
    }),
  };
}

/** Capture the declaration and BOTH command identities before any request. */
export function captureCompletion(
  state: AppState,
  stopId: string,
  body: CommandBody,
  code: string | null,
  ids: Readonly<{ delivery: string; verification: string }>,
): CompletionIntent {
  return Object.freeze({
    ...completionContext(state.view, stopId),
    delivery: buildEnvelope(
      state,
      { kind: "deliver", deliveryId: stopId, body },
      ids.delivery,
    ),
    verification:
      code === null
        ? null
        : buildEnvelope(
            state,
            { kind: "code", deliveryId: stopId, body: { code } },
            ids.verification,
          ),
  });
}

/** A proof may change requiresCode/revision, but cannot approve new money,
 * a new destination, a replan, another attempt, or a revoked browser context.
 */
export function completionCompatibility(
  state: AppState,
  intent: CompletionIntent,
): "same" | "inactive" | "target" | "payment" {
  if (
    state.phase !== "ready" ||
    state.sync.generation !== intent.delivery.generation ||
    state.tab !== "agora" ||
    state.journey
  )
    return "inactive";
  const current = completionContext(
    state.view,
    intent.delivery.target.deliveryId ?? "",
  );
  if (current.identity !== intent.identity) return "target";
  return current.payment === intent.payment ? "same" : "payment";
}
