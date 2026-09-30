import type { ShopShell } from "./shop-shell";
import { ta } from "../strings-app.ts";
/** D27: targets resolve against current data, never into an arbitrary URL. */
export function resolveHomeTarget(shell: ShopShell, kind: string, ref?: string | null): (() => void) | null {
  if (!ref) return null;
  if (kind === "PRODUCT" || kind === "BUILDER") {
    const item = shell.categories?.flatMap((category) => category.items).find((candidate) => candidate.id === ref);
    return item ? () => shell.openProduct(item) : null;
  }
  if (kind === "CATEGORY") {
    if (!shell.categories?.some((category) => category.id === ref)) return null;
    return () => shell.openCategory(ref);
  }
  if (kind === "COUPON" && shell.store?.capabilities.coupon) return () => { shell.setCouponCode(ref); shell.toast("ok", ta.welcome.copied); };
  if (kind === "SCREEN" && (ref === "home" || ref === "orders")) return () => shell.goTo({ step: ref === "home" ? "menu" : "orders" });
  return null;
}
