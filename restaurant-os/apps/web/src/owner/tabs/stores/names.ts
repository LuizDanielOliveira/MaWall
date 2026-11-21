/**
 * Nomes e titulos da aba Lojas: o titulo diz EXATAMENTE o que sera pausado
 * ("Pausar o iFood da Dom Vitorio", "Pausar a Caseritta Pizzaria", "Pausar
 * todas as lojas"). Fora dos componentes pela regra de so exportar componente.
 */
import type {
  OwnerStore,
  OwnerStoreChannelState,
  OwnerStoreTarget,
} from "../../../lib/owner-stores-model";

type Translate = (key: string, params?: Record<string, unknown>) => string;

/** O pedido de folha que um toque faz. */
export type StoreSheetRequest =
  | { kind: "pause" | "reopen"; target: OwnerStoreTarget; note?: "mainOnline" }
  | { kind: "info"; target: OwnerStoreTarget; state: OwnerStoreChannelState };

export function storeNames(store: OwnerStore | undefined, t: Translate) {
  if (!store) return { title: "", inline: "" };
  return {
    /** "Caseritta Pizzaria" / "Loja principal" (o titulo do cartao). */
    title: store.main ? t("owner.lens.main") : (store.name ?? ""),
    /** Dentro da frase: "o iFood da loja principal". */
    inline: store.main ? t("owner.stores.mainName") : (store.name ?? ""),
  };
}

export function sheetTitle(request: StoreSheetRequest, stores: readonly OwnerStore[], t: Translate) {
  const target = request.target;
  if (target.scope === "all") return t(`owner.stores.sheet.${request.kind === "reopen" ? "reopen" : "pause"}.all`);
  const store = stores.find((item) => item.id === target.storeId);
  const name = storeNames(store, t).inline;
  if (request.kind === "info" && target.scope === "channel") {
    const state = request.state === "closed" ? "closed" : "unknown";
    return t(`owner.stores.sheet.${state}.${target.channel}`, { store: name });
  }
  const kind = request.kind === "reopen" ? "reopen" : "pause";
  return target.scope === "channel"
    ? t(`owner.stores.sheet.${kind}.channel.${target.channel}`, { store: name })
    : t(`owner.stores.sheet.${kind}.store`, { store: name });
}
