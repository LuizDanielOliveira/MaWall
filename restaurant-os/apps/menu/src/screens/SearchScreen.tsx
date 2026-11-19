import { useMemo } from "react";
import type { MenuCategory, MenuItem } from "../api";
import { FlavorPhoto } from "../components/FlavorRail";
import { Icon } from "../components/Icon";
import { money } from "../format";
import { productCoverImage } from "../state/product-media";
import { productNameParts } from "../state/product-name";
import { priceFloorOf, shownDescription, type MenuSection } from "../state/menu-view";
import { matchRange, searchFlavors } from "../state/menu-search";
import { t } from "../strings";
import { tv } from "../strings-home";

/** O trecho achado, em destaque (`<mark>`); sem achado, o texto como esta. */
function Marked({ text, term }: { text: string; term: string }) {
  const range = matchRange(text, term);
  if (!range) return <>{text}</>;
  return <>{text.slice(0, range[0])}<mark>{text.slice(range[0], range[1])}</mark>{text.slice(range[1])}</>;
}

/**
 * A BUSCA DO CARDAPIO (prototipo v6, `SCREENS.search`/`sresHTML`).
 *
 * Procura no NOME dos produtos (e na descricao e na categoria, como sempre:
 * `discoverMenu` chega pronto em `sections`) E nos INGREDIENTES de cada sabor
 * das pizzas montaveis — "catupiry" acha o sabor que leva catupiry. O trecho
 * achado vem em destaque, e o resultado vem agrupado: primeiro os sabores
 * (por categoria), depois os produtos (pela categoria deles).
 *
 * Tocar num sabor chama `onOpenFlavor` (a ficha do sabor, grupo B); sem ela
 * ligada, abre o montador. Tocar num produto abre o produto.
 */
export function SearchScreen({ term, sections, categories, currency, locale, onOpenProduct, onOpenFlavor, onClear }: {
  /** O termo ja assentado (debounce do MenuScreen). */
  term: string;
  /** O que `discoverMenu` achou com o mesmo termo. */
  sections: MenuSection[];
  categories: readonly MenuCategory[];
  currency: string;
  locale: string;
  onOpenProduct: (item: MenuItem) => void;
  onOpenFlavor?: (productId: string, optionName: string) => void;
  onClear: () => void;
}) {
  const flavorHits = useMemo(() => searchFlavors(categories, term), [categories, term]);
  const shown = new Set<string>();
  const groups = sections
    .map((section) => ({ section, items: section.items.filter((item) => !shown.has(item.id) && shown.add(item.id)) }))
    .filter((group) => group.items.length > 0);
  if (!flavorHits.length && !groups.length) {
    return <div className="shop-empty shop-search-none" role="status">
      <span className="shop-empty__icon" aria-hidden="true"><Icon name="bag" /></span>
      <p className="shop-empty__title">{tv.searchNone(term)}</p>
      <button type="button" className="shop-btn" onClick={onClear}>{tv.searchAll}</button>
    </div>;
  }
  const total = groups.reduce((sum, group) => sum + group.items.length, 0) + flavorHits.reduce((sum, hit) => sum + hit.flavors.length, 0);
  return <div className="shop-search-results">
    {/* O campo de busca nao conta os sabores (eles moram neste pedaco sob demanda): quem anuncia o total e esta tela. */}
    <p className="shop-sr" role="status">{t.menu.searchCount(total)}</p>
    {flavorHits.map((hit) => <section key={hit.id} className="shop-band" aria-label={tv.searchFlavors(hit.label)}>
      <h2 className="shop-band__title">{tv.searchFlavors(hit.label)}<small>{hit.flavors.length}</small></h2>
      <div className="shop-frs">
        {hit.flavors.map((flavor) => <button type="button" key={flavor.name} className="shop-fr" disabled={!flavor.available}
          onClick={() => (onOpenFlavor ? onOpenFlavor(hit.builder.id, flavor.name) : onOpenProduct(hit.builder))}>
          <FlavorPhoto flavor={flavor} size={56} />
          <span className="shop-fr__text"><strong><Marked text={flavor.name} term={term} /></strong>{flavor.description ? <span><Marked text={flavor.description} term={term} /></span> : null}</span>
          <span className="shop-fr__price">{flavor.available ? <><small>{tv.fromLabel} </small>{money(flavor.fromCents, { currency, locale })}</> : tv.soldOut}</span>
        </button>)}
      </div>
    </section>)}
    {groups.map(({ section, items }) => <section key={section.id} className="shop-band" aria-label={section.name}>
      <h2 className="shop-band__title">{section.name}<small>{items.length}</small></h2>
      <div className="shop-frs">
        {items.map((item) => {
          const cover = productCoverImage(item);
          const floor = priceFloorOf(item);
          const description = shownDescription(item.description);
          return <button type="button" key={item.id} className="shop-fr is-product" disabled={!item.available} onClick={() => onOpenProduct(item)}>
            <FlavorPhoto flavor={{ name: item.name, imageUrl: cover }} size={56} />
            <span className="shop-fr__text"><strong><Marked text={productNameParts(item.name).main} term={term} /></strong>{description ? <span><Marked text={description} term={term} /></span> : null}</span>
            <span className="shop-fr__price">{item.available ? <>{floor.approximate ? <small>{t.menu.priceFrom} </small> : null}{money(floor.cents, { currency, locale })}</> : tv.soldOut}</span>
          </button>;
        })}
      </div>
    </section>)}
  </div>;
}
