import type { MenuItem, Store } from "../api";
import type { PizzaRail } from "../state/menu-view";
import { siblingBrandsOf } from "../state/sibling-brands";
import { initialsOf } from "../state/menu-view";
import { tq } from "../strings-party";
import { Icon } from "./Icon";

/*
 * DUAS PECAS DO INICIO QUE FALTAVAM (fidelidade ao prototipo v7, 19/11/2026).
 * Carregam sob demanda, junto com "Para quantas pessoas?" e o ranking.
 */

/**
 * "MONTE SUA PIZZA" (`.mkp`): o cartao escuro com as duas metades girando. O
 * toque abre o montador da pizza de duas metades da casa. As fotos sao as de
 * dois sabores a venda; sem foto, o disco some e o cartao fica so com o texto.
 */
export function MakeYours({ rail, disabled = false, onOpen }: { rail: PizzaRail; disabled?: boolean; onOpen: (item: MenuItem) => void }) {
  const photos = [...new Set(rail.flavors.filter((flavor) => flavor.available && flavor.imageUrl).map((flavor) => flavor.imageUrl!))].slice(0, 2);
  return <button type="button" className="shop-make" disabled={disabled} onClick={() => onOpen(rail.builder)}>
    <span className="shop-make__text">
      <strong>{tq.makeTitle}</strong>
      <span>{rail.broto ? tq.makeHintBroto : tq.makeHint}</span>
      <em>{tq.makeGo}<Icon name="plus" /></em>
    </span>
    {photos.length === 2 ? <span className="shop-make__spin" aria-hidden="true">{photos.map((src) => <img key={src} src={src} alt="" loading="lazy" decoding="async" />)}</span> : null}
  </button>;
}

/**
 * "DA MESMA COZINHA" (`.brands`): as outras marcas da mesma filial, no fim do
 * cardapio. Cada uma tem a sua loja e a sua sacola — por isso o toque e um link
 * de verdade para a outra loja, e nao uma troca de tela.
 */
export function KitchenBrands({ store }: { store: Store }) {
  const brands = siblingBrandsOf(store);
  if (!brands.length) return null;
  return <section className="shop-kitchen" aria-labelledby="shop-kitchen-title">
    <h2 id="shop-kitchen-title">{tq.kitchenTitle}</h2>
    <p>{tq.kitchenBody(brands.length)}</p>
    <div className="shop-kitchen__row" data-count={brands.length}>
      {brands.map((brand) => <a key={brand.slug} className="shop-kitchen__brand" href={`/pedir/${encodeURIComponent(brand.slug)}`}>
        {brand.logoUrl && /^https:\/\//i.test(brand.logoUrl)
          ? <img src={brand.logoUrl} alt="" width={38} height={38} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
          : <i aria-hidden="true">{initialsOf(brand.name)}</i>}
        <span><strong>{brand.name}</strong>{brand.tagline ? <small>{brand.tagline}</small> : null}</span>
      </a>)}
    </div>
  </section>;
}
