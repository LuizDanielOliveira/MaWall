/**
 * LOGO DA MARCA e FOTO DO PRODUTO, com o substituto do MESMO tamanho.
 *
 *   <BrandMark name="Sabor que Vicia" logoUrl={brand.logoUrl} size={24} />   // sem logo: "SV"
 *   <BrandMark app size={28} />                                               // "Todas as marcas": a marca do MaWall
 *   <ProductThumb src={product.imageUrl} size={48} label={t("owner.today.hot.noPhoto")} />        // sem foto: marcador
 *
 * Tamanhos: 24, 28, 40, 44, 48, 88 (px). A imagem e decorativa (`alt=""`):
 * o nome ao lado ja diz o que e. Imagem que falha vira o substituto, nunca o
 * icone de imagem quebrada.
 */
import { useState } from "react";
import { monogram } from "../../lib/owner-today-model";
import { OwnerIcon } from "./Icon";

type MarkSize = 24 | 28 | 40 | 44 | 48 | 88;

/** O simbolo do MaWall (o mesmo do icone do app). */
function AppGlyph() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <g transform="translate(6 6) scale(.75)">
        <path d="M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z" />
        <path d="M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z" opacity=".72" />
        <path d="M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z" />
        <path d="M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z" opacity=".72" />
        <circle cx="24" cy="24" r="5.5" />
      </g>
    </svg>
  );
}

export function BrandMark({
  name,
  logoUrl,
  size,
  app = false,
  square = false,
}: {
  name?: string | null;
  logoUrl?: string | null;
  size: MarkSize;
  app?: boolean;
  square?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const classes = `ow-logo ow-logo--${size}${square || app ? " ow-logo--square" : ""}`;
  if (app) {
    return (
      <span className={`${classes} ow-logo--app`} aria-hidden="true">
        <AppGlyph />
      </span>
    );
  }
  if (logoUrl && failed !== logoUrl) {
    return (
      <span className={`${classes} ow-logo--image`} aria-hidden="true">
        <img src={logoUrl} alt="" loading="lazy" decoding="async" onError={() => setFailed(logoUrl)} />
      </span>
    );
  }
  return (
    <span className={`${classes} ow-logo--monogram`} aria-hidden="true">
      {monogram(name) || <OwnerIcon name="lojas" />}
    </span>
  );
}

export function ProductThumb({
  src,
  size,
  label,
}: {
  src: string | null;
  size: MarkSize;
  /** "Sem foto": aparece escrito a partir de 44 px. */
  label: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const classes = `ow-thumb ow-thumb--${size}`;
  if (src && failed !== src) {
    return (
      <span className={classes} aria-hidden="true">
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(src)} />
      </span>
    );
  }
  // 88 px: prato e "Sem foto"; 44-48 px: so o texto, em duas linhas (nao cabe
  // o desenho junto); menor que isso, so o prato.
  return (
    <span className={`${classes} ow-thumb--none`} aria-hidden="true">
      {size >= 88 || size < 44 ? <OwnerIcon name="dish" /> : null}
      {size >= 44 ? <small>{label}</small> : null}
    </span>
  );
}
