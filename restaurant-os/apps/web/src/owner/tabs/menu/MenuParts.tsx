/**
 * Pecas da aba Cardapio: a busca, a faixa da marca e os acertos de sabor.
 */
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { OwnerFlavorHit, OwnerMenuBand } from "../../../lib/owner-menu-model";
import { BrandMark, ProductThumb } from "../../ui/Marks";
import { OwnerIcon } from "../../ui/Icon";

/** Lupa (o app nao tem este icone na base; desenhado aqui, mesmo traco). */
export function SearchGlyph() {
  return (
    <svg className="ow-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </svg>
  );
}

export function SearchBox({
  value,
  onChange,
  label,
  placeholder,
  clearLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  clearLabel: string;
  className?: string;
}) {
  return (
    <div className={className ? `ow-search ${className}` : "ow-search"}>
      <SearchGlyph />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        enterKeyHint="search"
        onChange={(event) => onChange(event.target.value)}
      />
      {value ? (
        <button type="button" className="ow-search__clear" aria-label={clearLabel} onClick={() => onChange("")}>
          <OwnerIcon name="close" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * A FAIXA DA MARCA: capa, logo, nome e "N itens · M pausados". Sem capa, uma
 * superficie lisa com o logo (ou o monograma). Mesma altura nos dois casos.
 */
export function BrandBand({
  band,
  name,
  line,
  accentColor,
}: {
  band: OwnerMenuBand;
  name: string;
  line: string;
  accentColor?: string | null;
}) {
  const cover = band.kind === "brand" && band.coverUrl ? band.coverUrl : null;
  // A cor da marca so entra se for uma cor CSS valida (vem do cadastro).
  const accent = accentColor && /^#[0-9a-f]{3,8}$/i.test(accentColor) ? accentColor : null;
  const style = {
    ...(cover ? { "--ow-cover": `url(${JSON.stringify(cover)})` } : {}),
    ...(accent ? { "--ow-accent": accent } : {}),
  } as CSSProperties;
  return (
    <header className={cover ? "ow-mband ow-mband--cover" : "ow-mband"} style={style}>
      {band.kind === "brand" ? (
        <BrandMark name={name} logoUrl={band.logoUrl} size={48} />
      ) : (
        <BrandMark app size={48} />
      )}
      <div className="ow-mband__text">
        <h2>{name}</h2>
        <p>{line}</p>
      </div>
    </header>
  );
}

/** A busca casou no nome de um SABOR: "tem o sabor Calabresa". Toque abre o produto. */
export function FlavorHits({
  hits,
  onOpen,
  title,
}: {
  hits: readonly OwnerFlavorHit[];
  onOpen: (hit: OwnerFlavorHit) => void;
  title: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section className="ow-mcat" aria-label={typeof title === "string" ? title : undefined}>
      <h3 className="ow-mcat__title">{title}</h3>
      <div className="ow-card ow-mhits">
        {hits.map((hit) => (
          <button key={hit.key} type="button" className="ow-mhit" onClick={() => onOpen(hit)}>
            <ProductThumb src={hit.product.imageUrl} size={48} label={t("owner.menu.row.noPhoto")} />
            <span className="ow-mhit__text">
              <span className="ow-mhit__name">{hit.product.name}</span>
              <span className="ow-mhit__sub">
                {hit.more > 0
                  ? t("owner.menu.flavorHits.hasMore", { name: hit.flavorName, n: hit.more })
                  : t("owner.menu.flavorHits.hasOne", { name: hit.flavorName })}
              </span>
            </span>
            <OwnerIcon name="right" />
          </button>
        ))}
      </div>
    </section>
  );
}
