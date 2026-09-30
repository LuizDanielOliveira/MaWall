/** One dialog at a time. Repeated requests keep the original FIFO position. */
export type ShopModal = "branches" | "welcome" | "product" | "bag" | "info" | "cart-address";
export function enqueueModal(queue: readonly ShopModal[], id: ShopModal): ShopModal[] {
  // The branch selection is an explicit gesture and dismisses a pending welcome.
  const next = id === "branches" ? queue.filter((item) => item !== "welcome") : [...queue];
  return next.includes(id) ? next : [...next, id];
}
export function removeModal(queue: readonly ShopModal[], id?: ShopModal): ShopModal[] {
  return id ? queue.filter((item) => item !== id) : queue.slice(1);
}
