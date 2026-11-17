import type { Store } from "../api";
import { initialsOf } from "../state/menu-view";
import { tv } from "../strings-home";
import { Sheet } from "./Sheet";
import { Icon } from "./Icon";
import type { SiblingBrand } from "../state/sibling-brands";
export { siblingBrandsOf, type SiblingBrand } from "../state/sibling-brands";

function BrandLogo({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  return logoUrl && /^https:\/\//i.test(logoUrl)
    ? <img className="shop-brandc__logo" src={logoUrl} alt="" width={56} height={56} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
    : <span className="shop-brandc__logo is-fallback" aria-hidden="true">{initialsOf(name)}</span>;
}

/**
 * A FOLHA "N CARDAPIOS" (prototipo v6, `openSheet`/`brandsHTML`).
 *
 * A marca de agora vem primeiro, marcada "Voce esta aqui" (tocar fecha); cada
 * irma leva ao cardapio dela. Cada marca fecha a sua sacola — a navegacao nao
 * carrega sacola, token, endereco nem conta (o mesmo cuidado do seletor de
 * filial).
 */
export function BrandSheet({ store, brands, onClose }: { store: Store; brands: SiblingBrand[]; onClose: () => void }) {
  return <Sheet title={tv.brandsTitle(brands.length + 1)} subtitle={tv.brandsBody} onClose={onClose}>
    <div className="shop-brands">
      <button type="button" className="shop-brandc is-here" aria-current="true" onClick={onClose}>
        <BrandLogo name={store.name} logoUrl={store.logoUrl} />
        <span className="shop-brandc__copy"><strong>{store.name}</strong>{store.tagline ? <span>{store.tagline}</span> : null}<em>{tv.brandHere}</em></span>
        <Icon name="check" />
      </button>
      {brands.map((brand, index) => <button type="button" key={brand.slug} className="shop-brandc" style={{ ["--i" as string]: String(index + 1) }}
        onClick={() => window.location.assign(`/pedir/${encodeURIComponent(brand.slug)}`)}>
        <BrandLogo name={brand.name} logoUrl={brand.logoUrl} />
        <span className="shop-brandc__copy"><strong>{brand.name}</strong>{brand.tagline ? <span>{brand.tagline}</span> : null}<em className={brand.open ? "is-open" : undefined}>{brand.open ? tv.brandOpen : tv.brandClosed}</em></span>
        <Icon name="chevron-right" />
      </button>)}
    </div>
  </Sheet>;
}
