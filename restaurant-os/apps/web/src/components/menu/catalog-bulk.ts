import { apiFetch } from "../../lib/api";
import type { BulkAction } from "./BulkBar";

export type CatalogBulkTarget = { id: string; name: string; groupId?: string };
/** Bounded local mutations retain the ordinary API's idempotency and outbox. */
export async function runCatalogBulk(
  token: string,
  targets: CatalogBulkTarget[],
  action: BulkAction,
  signal: AbortSignal,
  priceCents?: number,
): Promise<PromiseSettledResult<unknown>[]> {
  if (
    action === "price" &&
    (!Number.isSafeInteger(priceCents) ||
      (priceCents ?? -1) < 0 ||
      (priceCents ?? 0) > 2147483647)
  )
    throw new Error("Invalid catalog price");
  const results: PromiseSettledResult<unknown>[] = new Array(targets.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const index = cursor++;
      const target = targets[index];
      try {
        signal.throwIfAborted();
        const option = target.groupId !== undefined;
        const base = option
          ? `/modifier-groups/${target.groupId}/modifiers/${target.id}`
          : `/products/${target.id}`;
        if (option && action === "deactivate")
          throw new Error("Unsupported option action");
        const availability = action === "pause" || action === "resume";
        results[index] = {
          status: "fulfilled",
          value: await apiFetch(
            !option && availability ? `${base}/availability` : base,
            {
              token,
              method: "PATCH",
              signal,
              body:
                action === "price"
                  ? { priceCents }
                  : option
                    ? { isActive: action === "resume" }
                    : availability
                      ? { isAvailable: action === "resume" }
                      : { isActive: false, isAvailable: false },
            },
          ),
        };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(4, targets.length) }, worker),
  );
  return results;
}
