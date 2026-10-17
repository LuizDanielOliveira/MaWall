import i18n from "../../i18n";
import SellCompletionPanel from "./SellCompletionPanel";

let pending: Promise<void> | null = null;

/** Checkout-only copy travels with the panel, outside the dashboard entry. */
export function loadSellCompletion() {
  pending ??= Promise.all([
    import("../../i18n/locales/parts/pt-BR.sellCompletion"),
    import("../../i18n/locales/parts/en-US.sellCompletion"),
  ])
    .then(([pt, en]) => {
      i18n.addResourceBundle("pt-BR", "translation", pt.default, true, true);
      i18n.addResourceBundle("en-US", "translation", en.default, true, true);
    })
    .catch((error: unknown) => {
      pending = null;
      throw error;
    });
  return pending.then(() => ({ default: SellCompletionPanel }));
}
