import type { MenuCategory, Store } from "../api";
import { formatStoreDate, money } from "../format";
import { flavorGroupOf } from "../state/menu-view";
import type { PastOrder } from "../state/order-history";
import { productCoverImage } from "../state/product-media";
import { productNameParts } from "../state/product-name";
import { tv } from "../strings-home";

const WEEK_MS = 6 * 24 * 60 * 60 * 1000;

/**
 * O QUE O ULTIMO PEDIDO FOI, EM UMA LINHA, E AS FOTOS DELE.
 *
 * Pizza montada vira os sabores ("Baiana + A Moda"); o resto, o nome curto do
 * produto. Mais de uma linha: a primeira e "+ N itens". As fotos sao as do
 * cardapio de HOJE (o historico guarda so id, nome e quantidade — nunca
 * imagem nem preco).
 */
export function reorderSummary(order: PastOrder, categories: readonly MenuCategory[] | null): { title: string; images: string[] } {
  const items = new Map((categories ?? []).flatMap((category) => category.items).map((item) => [item.id, item]));
  const first = order.lines[0];
  const product = first ? items.get(first.productId) : undefined;
  const group = product ? flavorGroupOf(product) : null;
  // Na ordem em que a pessoa escolheu (1a metade, 2a metade), e nao na do cadastro.
  const chosen = group ? first.modifiers.map((modifier) => group.options.find((option) => option.id === modifier.modifierId)).filter((option) => option !== undefined) : [];
  const title = chosen.length ? chosen.map((option) => option.name).join(" + ") : productNameParts(first?.name ?? "").main;
  const images = (chosen.length ? chosen.map((option) => option.imageUrl ?? null) : [product ? productCoverImage(product) : null])
    .filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url)).slice(0, 2);
  const others = order.lines.slice(1).reduce((sum, line) => sum + line.quantity, 0);
  return { title: others ? `${title} ${tv.more(others)}` : title, images };
}

/**
 * "OI DE NOVO, <NOME>" + REPETIR (prototipo v6, `againCard`).
 *
 * O ultimo pedido guardado NESTE aparelho (`state/order-history.ts`) — sem
 * conta e sem servidor. "Repetir" e o mesmo "pedir de novo" de sempre
 * (`onReorder` do App: remonta a sacola com o cardapio e os precos de HOJE e
 * explica o que nao voltou). O nome vem da memoria do aparelho; sem nome, o
 * titulo e "Seu ultimo pedido".
 */
export function ReorderCard({ order, store, categories, name, onReorder }: {
  order: PastOrder;
  store: Store;
  categories: readonly MenuCategory[] | null;
  name?: string | null;
  onReorder: (order: PastOrder) => void;
}) {
  const { title, images } = reorderSummary(order, categories);
  const first = name?.trim().split(/\s+/)[0];
  const placed = new Date(order.placedAt);
  const when = Date.now() - order.placedAt < WEEK_MS
    ? formatStoreDate(placed, store, "weekday").replace(/-feira$/, "")
    : formatStoreDate(placed, store);
  const total = money(order.totalCents, store);
  return <section className="shop-again" aria-label={tv.lastOrder}>
    <span className={images.length > 1 ? "shop-again__av is-half" : "shop-again__av"} aria-hidden="true">
      {images.map((url) => <img key={url} src={url} alt="" width={52} height={52} loading="lazy" decoding="async" referrerPolicy="no-referrer" />)}
    </span>
    <span className="shop-again__text">
      <small>{first ? tv.hello(first) : tv.lastOrder}</small>
      <strong>{title}</strong>
      <span>{tv.orderOf(when)}</span>
    </span>
    <button type="button" className="shop-again__go" aria-label={tv.againNamed(total)} onClick={() => onReorder(order)}>
      {tv.again}<small>{total}</small>
    </button>
  </section>;
}
