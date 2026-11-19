import type { MenuItem, Store } from "../api";
import { money } from "../format";
import { priceFloorOf, type MenuSection } from "../state/menu-view";
import { productNameParts } from "../state/product-name";
import { tv } from "../strings-home";
import { tq } from "../strings-party";

/**
 * "MAIS PEDIDOS HOJE", NUMERADO (prototipo v7, `.rank`).
 *
 * O MESMO ranking que ja existia (`popularSection`: a posicao vem do servidor,
 * contada dos pedidos reais), em outra forma: foto grande com "1º", "2º", "3º"
 * por cima, o nome e o preco. Ate cinco. O trilho mora ANTES da barra de
 * categorias — e a resposta para quem nao sabe o que quer.
 *
 * O id do titulo (`sec-<id>`) continua o de secao, para o foco e o leitor de
 * tela encontrarem o mesmo alvo de antes.
 */
export function RankRail({ section, store, disabled = false, onPick }: {
  section: MenuSection;
  store: Store;
  disabled?: boolean;
  onPick: (item: MenuItem) => void;
}) {
  const items = section.items.slice(0, 5);
  return <section className="shop-rank" aria-labelledby={`sec-${section.id}`}>
    <h2 className="shop-rank__title" id={`sec-${section.id}`} tabIndex={-1}>{tq.rankTitle}<small>{tq.rankAt(store.name)}</small></h2>
    <p className="shop-rank__sub">{tq.rankSub}</p>
    <ol className="shop-rank__list">
      {items.map((item, index) => {
        const price = priceFloorOf(item);
        const name = productNameParts(item.name).main;
        return <li key={item.id} style={{ ["--i" as string]: String(index) }}>
          <button type="button" className="shop-rank__card" disabled={disabled} onClick={() => onPick(item)}>
            <span className="shop-rank__photo">
              {item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" decoding="async" /> : null}
              <i aria-hidden="true">{tq.rankPlace(index + 1)}</i>
            </span>
            <span className="shop-sr">{tq.rankPlaceSpoken(index + 1)}</span>
            <strong>{name}</strong>
            <span className="shop-rank__price">{price.approximate ? `${tv.fromLabel} ` : ""}{money(price.cents, store)}</span>
          </button>
        </li>;
      })}
    </ol>
  </section>;
}
