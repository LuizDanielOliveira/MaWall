import { money } from "../format";
import type { MenuItem } from "../api";
import { hueOf, initialsOf, type PizzaFlavor, type PizzaRail } from "../state/menu-view";
import { tv } from "../strings-home";

/** Quantos sabores o trilho mostra antes do "Ver todos" (prototipo v6: 8). */
const RAIL_LIMIT = 5;

/**
 * A FOTO REDONDA DO SABOR — ou o disco de iniciais no campo de cor do nome,
 * como o cartao de produto sem foto. Exportada para a busca usar a mesma.
 */
export function FlavorPhoto({ flavor, size }: { flavor: Pick<PizzaFlavor, "name" | "imageUrl">; size: number }) {
  return flavor.imageUrl && /^https:\/\//i.test(flavor.imageUrl)
    ? <img className="shop-flavor-photo" src={flavor.imageUrl} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
    : <span className="shop-flavor-photo is-fallback" style={{ ["--h" as string]: String(hueOf(flavor.name)) }} aria-hidden="true">{initialsOf(flavor.name)}</span>;
}

/**
 * O TRILHO DE SABORES (prototipo v6, `flRail`) nas secoes de pizza montavel.
 *
 * Os sabores A VENDA, com foto redonda e "a partir de" (o preco da broto
 * quando ela existe). Tocar num sabor abre a FICHA do sabor (tela do grupo B,
 * ligada pelo integrador em `onOpenFlavor`); sem a ficha ligada, abre o
 * montador — nunca um toque morto. O ultimo cartao, "Ver todos", abre o
 * montador com a lista inteira.
 */
export function FlavorRail({ rail, currency, locale, onOpenFlavor, onOpenBuilder }: {
  rail: PizzaRail;
  currency: string;
  locale: string;
  onOpenFlavor?: (productId: string, optionName: string) => void;
  onOpenBuilder: (item: MenuItem) => void;
}) {
  const onSale = rail.flavors.filter((flavor) => flavor.available);
  if (!onSale.length) return null;
  const shown = onSale.slice(0, RAIL_LIMIT);
  return <div className="shop-flrail" role="list" aria-label={rail.builder.name}>
    {shown.map((flavor, index) => <div role="listitem" key={flavor.name} className="shop-flrail__cell">
      <button type="button" className="shop-flc" style={{ ["--i" as string]: String(index) }}
        onClick={() => (onOpenFlavor ? onOpenFlavor(rail.builder.id, flavor.name) : onOpenBuilder(rail.builder))}>
        <FlavorPhoto flavor={flavor} size={84} />
        <strong>{flavor.name}</strong>
        <span className="shop-flc__from">{tv.fromLabel}<b>{money(flavor.fromCents, { currency, locale })}</b></span>
      </button>
    </div>)}
    <div role="listitem" className="shop-flrail__cell">
      <button type="button" className="shop-flc is-all" onClick={() => onOpenBuilder(rail.builder)}>
        <span className="shop-flc__count" aria-hidden="true">{onSale.length}</span>
        <strong>{tv.seeAll}<span className="shop-sr"> · {tv.flavors(onSale.length)}</span></strong>
        <span>{rail.halves ? tv.seeAllHalf : tv.seeAllOne}</span>
      </button>
    </div>
  </div>;
}
