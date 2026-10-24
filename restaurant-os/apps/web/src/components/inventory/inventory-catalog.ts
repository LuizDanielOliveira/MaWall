/** Fetch the complete small catalog; never call a truncated catalog complete. */
export async function loadInventoryCatalog<T extends { id: string }>(
  fetchPage: (
    page: number,
  ) => Promise<{ data: T[]; total: number; page: number; limit: number }>,
  signal?: AbortSignal,
): Promise<{ data: T[]; total: number }> {
  const records = new Map<string, T>();
  let page = 1;
  let total: number | undefined;
  while (true) {
    signal?.throwIfAborted();
    const result = await fetchPage(page);
    signal?.throwIfAborted();
    if (
      !Number.isSafeInteger(result.total) ||
      result.total < 0 ||
      result.page !== page ||
      result.limit < 1 ||
      (total !== undefined && result.total !== total)
    ) {
      throw new Error("inventory-catalog-page-invalid");
    }
    total = result.total;
    for (const item of result.data) {
      if (records.has(item.id))
        throw new Error("inventory-catalog-page-repeated");
      records.set(item.id, item);
    }
    if (records.size === total) return { data: [...records.values()], total };
    if (records.size > total || result.data.length === 0)
      throw new Error("inventory-catalog-page-incomplete");
    page += 1;
  }
}
