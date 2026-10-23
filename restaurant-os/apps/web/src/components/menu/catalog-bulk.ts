import { apiFetch } from "../../lib/api";
import type { BulkAction } from "./BulkBar";

export type CatalogBulkTarget = { id: string; name: string; groupId?: string };
type ProductBulkResponse = { updatedIds: string[]; unchangedIds: string[] };
const PRODUCT_BATCH_SIZE = 100;
/** Product batches commit local edits and their channel commands atomically. */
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
  if (targets.every((target) => target.groupId === undefined)) {
    if (new Set(targets.map((target) => target.id)).size !== targets.length)
      throw new Error("Duplicate catalog product");
    for (let start = 0; start < targets.length; start += PRODUCT_BATCH_SIZE) {
      const batch = targets.slice(start, start + PRODUCT_BATCH_SIZE);
      try {
        signal.throwIfAborted();
        const response = await apiFetch<ProductBulkResponse>("/products/bulk", {
          token,
          method: "PATCH",
          signal,
          body: {
            productIds: batch.map((target) => target.id),
            action,
            ...(action === "price" ? { priceCents } : {}),
          },
        });
        // A partial or malformed response cannot silently mark unconfirmed
        // products as saved. In particular, never retry as individual PATCHes.
        const ids = [
          ...(Array.isArray(response?.updatedIds) ? response.updatedIds : []),
          ...(Array.isArray(response?.unchangedIds)
            ? response.unchangedIds
            : []),
        ];
        const confirmed = new Set(ids);
        if (
          !Array.isArray(response?.updatedIds) ||
          !Array.isArray(response?.unchangedIds) ||
          ids.length !== batch.length ||
          confirmed.size !== batch.length ||
          batch.some((target) => !confirmed.has(target.id))
        )
          throw new Error("Invalid catalog bulk response");
        for (let index = 0; index < batch.length; index++)
          results[start + index] = { status: "fulfilled", value: response };
      } catch (reason) {
        for (let index = 0; index < batch.length; index++)
          results[start + index] = { status: "rejected", reason };
      }
    }
    return results;
  }
  if (targets.some((target) => target.groupId === undefined))
    throw new Error("Mixed catalog bulk targets");
  // Add-ons retain their own scoped routes and individual outcomes.
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const index = cursor++;
      const target = targets[index];
      try {
        signal.throwIfAborted();
        const base = `/modifier-groups/${target.groupId}/modifiers/${target.id}`;
        if (action === "deactivate")
          throw new Error("Unsupported option action");
        results[index] = {
          status: "fulfilled",
          value: await apiFetch(base, {
            token,
            method: "PATCH",
            signal,
            body:
              action === "price"
                ? { priceCents }
                : { isActive: action === "resume" },
          }),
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
