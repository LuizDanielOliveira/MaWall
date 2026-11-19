import { Camera } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, Product } from "../../../../lib/api";
import type { ProductView } from "../../hooks/use-cardapio-data";
import { formatMoney } from "../../model/dinheiro";
import { useRowTexts } from "../../hooks/use-row-texts";

/*
 * UMA LINHA DE PRODUTO, num molde unico: foto, nome e sub-linha, preco e
 * estado em colunas de largura fixa (preco e chave no mesmo x em todas as
 * linhas). Somente leitura nesta etapa.
 * Comentario sem acento (catraca de i18n).
 */

export function ProductPhoto({ product, size = "row" }: { product: Product; size?: "row" | "card" }) {
  const { t } = useTranslation();
  if (product.imageUrl)
    return (
      <span className={`cdp-ph cdp-ph--${size}`}>
        <img src={product.imageUrl} alt="" loading="lazy" decoding="async" />
      </span>
    );
  return (
    <span className={`cdp-ph cdp-ph--${size} is-empty`}>
      <Camera aria-hidden="true" />
      {size === "card" && <span>{t("cardapio.row.noPhoto")}</span>}
    </span>
  );
}

export function PriceText({ product, view }: { product: Product; view: ProductView | undefined }) {
  const { t } = useTranslation();
  if (!(product.priceCents > 0) && view?.fromPrice)
    return (
      <span className="cdp-pr">
        <small>{t("cardapio.row.from")}</small>
        <b>{formatMoney(view.fromPrice)}</b>
      </span>
    );
  return (
    <span className="cdp-pr">
      <b className={product.priceCents > 0 ? undefined : "is-none"}>
        {product.priceCents > 0 ? formatMoney(product.priceCents) : t("cardapio.row.noPrice")}
      </b>
    </span>
  );
}

export function StateText({ product, view, reason }: { product: Product; view: ProductView | undefined; reason: string | null }) {
  const { t } = useTranslation();
  if (!product.isActive)
    return <span className="cdp-tag is-warn">{t("cardapio.state.offMenu")}</span>;
  return (
    <>
      <span className={`cdp-state ${product.isAvailable ? "is-on" : "is-off"}`}>
        {t(product.isAvailable ? "cardapio.state.selling" : "cardapio.state.paused")}
      </span>
      {!product.isAvailable && <small>{t("cardapio.state.backWhenOn")}</small>}
      {reason && view?.state?.state === "BLOCKED" && <small className="is-warn">{reason}</small>}
    </>
  );
}

export function SubLine({ parts }: { parts: readonly string[] }) {
  if (!parts.length) return null;
  return (
    <small className="cdp-sub">
      {parts.map((part, index) => (
        <span key={index}>{part}</span>
      ))}
    </small>
  );
}

export function ProductRow({
  product,
  view,
  stations,
}: {
  product: Product;
  view: ProductView | undefined;
  stations: readonly KitchenStation[];
}) {
  const texts = useRowTexts(product, view, stations);
  return (
    <div className={`cdp-row${view?.off ? " is-off" : ""}`} data-product={product.id}>
      <ProductPhoto product={product} />
      <div className="cdp-nm">
        <b>{product.name}</b>
        <SubLine parts={texts.sub} />
        {texts.missing && <small className="is-miss">{texts.missing}</small>}
      </div>
      <div className="cdp-price">
        <PriceText product={product} view={view} />
      </div>
      <div className="cdp-st">
        <StateText product={product} view={view} reason={texts.reason} />
      </div>
    </div>
  );
}
