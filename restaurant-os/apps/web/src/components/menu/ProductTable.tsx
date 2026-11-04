import { memo } from "react";
import { useTranslation } from "react-i18next";
import { ImageOff, Pencil } from "lucide-react";
import type { Product } from "../../lib/api";
import type { ProductState, SaleState } from "../../lib/menu-product-state";
import { formatCurrency } from "../../ui/formatters";

const TONE: Record<SaleState, string> = {
  SELLING: "is-selling",
  PAUSED: "is-paused",
  BLOCKED: "is-blocked",
};

/** A frase do "pode vender" sem ressalva: diz o mesmo que o selo ao lado. */
const PLAIN_SELLING = "menu.state.explain.selling";

/**
 * Uma linha de produto.
 *
 * `memo` não é otimização prematura aqui: a lista é a superfície que precisa
 * aguentar mil itens, e sem isto qualquer tecla na busca reconciliaria a lista
 * inteira. A comparação é rasa e os props são estáveis por design — o estado
 * chega pronto, calculado uma vez no pai.
 */
export const ProductRow = memo(function ProductRow({
  product,
  state,
  stationName,
  selected,
  checked,
  canManage,
  onSelect,
  onToggleCheck,
  onOpenActions,
}: {
  product: Product;
  state: ProductState;
  stationName: string | null;
  selected: boolean;
  checked: boolean;
  canManage: boolean;
  onSelect: () => void;
  onToggleCheck: () => void;
  onOpenActions: () => void;
}) {
  const { t } = useTranslation();

  const margin =
    state.marginPercent === null
      ? t("menu.workspace.list.marginUnknown")
      : `${state.marginPercent.toFixed(0)}%`;

  return (
    <div
      className={`mw-row ${TONE[state.state]} ${selected ? "is-selected" : ""}`}
      role="row"
      aria-selected={selected}
      tabIndex={0}
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onSelect();
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      {canManage ? (
        <span className="mw-row__check" role="cell">
          <input
            type="checkbox"
            checked={checked}
            aria-label={t("menu.workspace.list.selectAria", {
              name: product.name,
            })}
            onClick={(event) => event.stopPropagation()}
            onChange={onToggleCheck}
          />
        </span>
      ) : null}

      <span className="mw-row__thumb" role="cell" aria-hidden="true">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt="" loading="lazy" />
        ) : (
          <ImageOff size={16} />
        )}
      </span>

      <span className="mw-row__identity" role="cell">
        <strong>{product.name}</strong>
        <small>
          {product.sku ?? t("menu.workspace.list.noSku")}
          {" · "}
          {product.category?.name ?? t("menu.workspace.list.noCategory")}
        </small>
      </span>

      <span className="mw-row__money" role="cell">
        <strong>{formatCurrency(product.priceCents)}</strong>
        {/* Margem some quando não há custo. Um percentual com cara de exato
            sobre custo zero mandaria o dono precificar no escuro. */}
        <small className={state.marginPercent === null ? "is-unknown" : ""}>
          {margin}
        </small>
      </span>

      <span className="mw-row__route" role="cell">
        <strong>
          {stationName ??
            (product.fallbackStation
              ? t("menu.workspace.list.defaultStation", {
                  name: product.fallbackStation.name,
                })
              : t("menu.workspace.list.noStation"))}
        </strong>
        <small>
          {product.preparationTimeMinutes
            ? t("menu.workspace.inspector.minutes", {
                count: product.preparationTimeMinutes,
              })
            : "—"}
        </small>
      </span>

      {/* Estado final + a frase que o explica, lado a lado. É o ponto do
          redesign: ninguém precisa interpretar uma fileira de badges. */}
      <span className="mw-row__state" role="cell">
        <span className="mw-state">
          <i aria-hidden="true" />
          {t(`menu.state.badge.${state.state.toLowerCase()}`)}
        </span>
        {/* No "pode vender" sem ressalva a frase so repetiria o selo. */}
        {state.explanation.key === PLAIN_SELLING ? null : (
          <small title={t(state.explanation.key, state.explanation.params)}>
            {t(state.explanation.key, state.explanation.params)}
          </small>
        )}
      </span>

      {canManage && <span className="mw-row__actions" role="cell">
        <button
          type="button"
          className="mw-icon-btn"
          aria-label={t("menu.editor.editProduct", {
            name: product.name,
          })}
          onClick={(event) => {
            event.stopPropagation();
            event.currentTarget.focus({ preventScroll: true });
            onOpenActions();
          }}
        >
          <Pencil size={16} />
        </button>
      </span>}
    </div>
  );
});
