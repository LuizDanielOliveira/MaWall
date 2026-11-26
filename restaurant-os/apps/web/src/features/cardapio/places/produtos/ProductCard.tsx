import { useTranslation } from "react-i18next";
import type { KitchenStation, Product } from "../../../../lib/api";
import type { CardapioActions } from "../../hooks/use-cardapio-actions";
import type { ProductView } from "../../hooks/use-cardapio-data";
import { useRowTexts } from "../../hooks/use-row-texts";
import { formatMoney } from "../../model/dinheiro";
import { Switch } from "../../ui/Switch";
import { CheckBox, ProductPhoto, StateNote } from "./ProductRow";

/*
 * O CARTAO DO MODO FOTOS: foto grande, nome, o aviso (lugar reservado),
 * preco e a chave, e a nota sob a chave (lugar reservado). Cartoes irmaos tem
 * a mesma altura e o rodape no mesmo y (so a nota de altura fixa vem depois).
 * Comentario sem acento (catraca de i18n).
 */
export function ProductCard({
  product,
  view,
  stations,
  actions,
  selected = false,
  flash = false,
  onSelect,
  onOpen,
}: {
  product: Product;
  view: ProductView | undefined;
  stations: readonly KitchenStation[];
  actions: CardapioActions | null;
  selected?: boolean;
  flash?: boolean;
  onSelect?: (next: boolean) => void;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const texts = useRowTexts(product, view, stations);
  const on = product.isActive && product.isAvailable;
  const fromPrice = !(product.priceCents > 0) && view?.fromPrice ? view.fromPrice : null;
  const error = actions?.errorOf(product.id, "availability") ?? actions?.errorOf(product.id, "active") ?? null;
  return (
    <article
      className={`cdp-pcard${view?.off ? " is-off" : ""}${selected ? " is-sel" : ""}${flash ? " is-flash" : ""}`}
      data-product={product.id}
      data-flip-id={product.id}
    >
      {onSelect && (
        // A caixa de marcar no canto da foto, com o mesmo alvo de 3rem da linha.
        <span className="cdp-pc-ck">
          <CheckBox checked={selected} label={t("cardapio.bulk.mark", { name: product.name })} onChange={onSelect} />
        </span>
      )}
      <ProductPhoto product={product} size="card" />
      <div className="cdp-pc-b">
        {onOpen ? (
          <button type="button" className="cdp-pc-n cdp-nm-b" onClick={onOpen}>
            {product.name}
          </button>
        ) : (
          <b className="cdp-pc-n">{product.name}</b>
        )}
        <small className="cdp-pc-s">
          {texts.missing && <span className="is-miss">{texts.missing}</span>}
          {texts.reason && <span className="is-warn">{texts.reason}</span>}
        </small>
        <div className="cdp-pc-f">
          <span className="cdp-pr">
            {fromPrice !== null && <small>{t("cardapio.row.from")}</small>}
            <b className={product.priceCents > 0 || fromPrice ? undefined : "is-none"}>
              {product.priceCents > 0
                ? formatMoney(product.priceCents)
                : fromPrice !== null
                  ? formatMoney(fromPrice)
                  : t("cardapio.row.noPrice")}
            </b>
          </span>
          {/* fora do cardapio: o estado vai para a nota (o selo ao lado do preco quebrava o rodape) */}
          {!product.isActive ? null : actions?.enabled ? (
            <Switch
              checked={on}
              label={t(on ? "cardapio.produtos.switchOn" : "cardapio.produtos.switchOff", { name: product.name })}
              busy={actions.isPending(product.id)}
              onChange={(next) => void actions.setAvailability(product, next)}
            />
          ) : (
            <span className={`cdp-state ${on ? "is-on" : "is-off"}`}>
              {t(on ? "cardapio.state.selling" : "cardapio.state.paused")}
            </span>
          )}
        </div>
        <StateNote
          note={
            !product.isActive
              ? t("cardapio.state.offMenu")
              : !product.isAvailable
                ? t("cardapio.state.backWhenOn")
                : null
          }
          warn={!product.isActive}
          error={error}
        />
      </div>
    </article>
  );
}
