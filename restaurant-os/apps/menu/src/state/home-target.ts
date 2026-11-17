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
/**
 * SO O QUE TEM DESTINO VIVE NA CAPA (Loja publica 2.0, 17/11/2026).
 *
 * Banner ou bolinha cujo alvo nao existe no cardapio carregado (produto
 * retirado, categoria apagada, `NONE`) virava um cartao morto: bonito, e o
 * toque nao fazia nada. Agora ele some — a capa so mostra o que leva a algum
 * lugar. Cada item sai com a acao ja resolvida, para a tela nao resolver duas
 * vezes.
 */
export function liveHomeTargets<T extends { targetKind: string; targetRef?: string | null }>(shell: ShopShell, entries: readonly T[]): Array<{ entry: T; action: () => void }> {
  const live: Array<{ entry: T; action: () => void }> = [];
  for (const entry of entries) {
    const action = resolveHomeTarget(shell, entry.targetKind, entry.targetRef);
    if (action) live.push({ entry, action });
  }
  return live;
}
