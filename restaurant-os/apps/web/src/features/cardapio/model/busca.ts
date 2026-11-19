import type { Place } from "./lugares";
import { normalizeText } from "./filtros";

/*
 * A BUSCA UNIVERSAL do Cardapio novo (Ctrl K), pura: dada a busca, monta a
 * lista na ordem do prototipo aprovado (`kItems`):
 * 1. "Fazer agora": pausar ou voltar a vender os DOIS primeiros produtos
 *    achados (so quem gerencia, so produto no cardapio);
 * 2. as acoes (Novo produto, Ir para cada lugar, Desfazer a ultima mudanca),
 *    filtradas pela busca; sem busca elas abrem a lista sozinhas;
 * 3. produtos (ate 6), sabores (ate 5) e categorias (ate 4), so com busca.
 * Sem diferenca de acento nem de maiuscula. Os textos chegam traduzidos.
 * Comentario sem acento (catraca de i18n).
 */

export type PaletteCommand =
  | { kind: "new-product" }
  | { kind: "go"; place: Place }
  | { kind: "undo" }
  | { kind: "pause"; productId: string }
  | { kind: "resume"; productId: string }
  | { kind: "product"; productId: string }
  | { kind: "flavor"; familyKey: string; name: string }
  | { kind: "category"; categoryId: string };

export type PaletteGroup = "now" | "actions" | "products" | "flavors" | "categories";

export type PaletteProduct = {
  id: string;
  name: string;
  isActive: boolean;
  isAvailable: boolean;
};

export type PaletteFlavor = { key: string; familyKey: string; name: string };

export type PaletteAction = { command: PaletteCommand; title: string };

export type PaletteItem = {
  key: string;
  group: PaletteGroup;
  title: string;
  command: PaletteCommand;
};

export const PALETTE_LIMITS = { products: 6, quick: 2, flavors: 5, categories: 4 } as const;

export function paletteItems(input: {
  query: string;
  products: readonly PaletteProduct[];
  categories: readonly { id: string; name: string }[];
  flavors: readonly PaletteFlavor[];
  actions: readonly PaletteAction[];
  canManage: boolean;
  pauseTitle: (name: string) => string;
  resumeTitle: (name: string) => string;
}): PaletteItem[] {
  const query = normalizeText(input.query);
  const hit = (text: string) => !query || normalizeText(text).includes(query);
  const out: PaletteItem[] = [];
  const found = query ? input.products.filter((product) => hit(product.name)).slice(0, PALETTE_LIMITS.products) : [];

  if (input.canManage) {
    for (const product of found.slice(0, PALETTE_LIMITS.quick)) {
      if (!product.isActive) continue;
      const pause = product.isAvailable;
      out.push({
        key: `${pause ? "pause" : "resume"}:${product.id}`,
        group: "now",
        title: pause ? input.pauseTitle(product.name) : input.resumeTitle(product.name),
        command: pause ? { kind: "pause", productId: product.id } : { kind: "resume", productId: product.id },
      });
    }
  }
  for (const action of input.actions) {
    if (!hit(action.title)) continue;
    out.push({ key: commandKey(action.command), group: query ? "now" : "actions", title: action.title, command: action.command });
  }
  // Abrir a pagina do produto e editar: quem so ve nao recebe a oferta (a pagina nao tem modo so leitura).
  if (input.canManage)
    for (const product of found)
      out.push({ key: `product:${product.id}`, group: "products", title: product.name, command: { kind: "product", productId: product.id } });
  if (!query) return out;

  const seen = new Set<string>();
  for (const flavor of input.flavors) {
    if (seen.size >= PALETTE_LIMITS.flavors) break;
    const id = `${flavor.familyKey}:${flavor.key}`;
    if (seen.has(id) || !hit(flavor.name)) continue;
    seen.add(id);
    out.push({
      key: `flavor:${id}`,
      group: "flavors",
      title: flavor.name,
      command: { kind: "flavor", familyKey: flavor.familyKey, name: flavor.name },
    });
  }
  for (const category of input.categories.filter((item) => hit(item.name)).slice(0, PALETTE_LIMITS.categories))
    out.push({
      key: `category:${category.id}`,
      group: "categories",
      title: category.name,
      command: { kind: "category", categoryId: category.id },
    });
  return out;
}

export function commandKey(command: PaletteCommand): string {
  if (command.kind === "go") return `go:${command.place}`;
  return command.kind;
}

/** Setas na lista: o proximo indice, com volta ao inicio e ao fim. */
export function stepIndex(current: number, length: number, key: string): number {
  if (!length) return 0;
  if (key === "ArrowDown") return (current + 1) % length;
  if (key === "ArrowUp") return (current - 1 + length) % length;
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  return Math.min(current, length - 1);
}
