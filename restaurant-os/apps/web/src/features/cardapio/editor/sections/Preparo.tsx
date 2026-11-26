import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProductRecipePanel } from "../../../../components/menu/ProductRecipePanel";
import type { KitchenStation, Product } from "../../../../lib/api";
import type { ProductEditor } from "../../hooks/use-product-editor";
import { formatMoney } from "../../model/dinheiro";
import { marginOf } from "../../model/margem";
import { MoneyField } from "../../ui/MoneyField";
import { Seg } from "../../ui/Seg";

/*
 * PREPARO E CUSTO: a estacao que prepara (sem escolha, vai para a padrao), o
 * tempo de preparo (obrigatorio, em minutos), o custo manual e a margem, e a
 * ficha tecnica de sempre (`ProductRecipePanel`, com o proprio "Salvar ficha"
 * e a trava de versao) embutida. Custo da ficha vale mais que o manual.
 * Comentario sem acento (catraca de i18n).
 */
export function Preparo({
  id,
  editor,
  stations,
  saved,
  token,
  inventory,
  disabled,
}: {
  id: string;
  editor: ProductEditor;
  stations: readonly KitchenStation[];
  /** O produto como esta no servidor (so depois de salvo). */
  saved: Product | null;
  token: string | null;
  inventory: { canView: boolean; canManage: boolean };
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const base = useId();
  const [costKey, setCostKey] = useState(0);
  const { draft, set } = editor;
  const active = stations.filter((station) => station.isActive);
  const fallback = stations.find((station) => station.isDefault) ?? null;
  const recipeCost = saved?.costSource === "RECIPE" && saved.effectiveCostCents != null ? saved.effectiveCostCents : null;
  const margin = marginOf(draft.priceCents, recipeCost ?? draft.costCents);
  const options = [
    { value: "", label: t("cardapio.editor.prep.noStation") },
    ...active.map((station) => ({ value: station.id, label: station.name })),
  ];

  return (
    <section className="cdp-card cdp-sec" id={id} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>{t("cardapio.editor.sec.prep")}</h3>
      <div className="cdp-fld">
        <span className="cdp-lb">{t("cardapio.editor.prep.station")}</span>
        <Seg<string> label={t("cardapio.editor.prep.station")} value={draft.stationId} onChange={(value) => set("stationId", value)} options={options} />
        <small>
          {draft.stationId
            ? t("cardapio.editor.prep.stationHint")
            : fallback
              ? t("cardapio.editor.prep.stationFallback", { name: fallback.name })
              : t("cardapio.editor.prep.stationNone")}
        </small>
      </div>
      <div className="cdp-g2">
        <div className="cdp-fld">
          <label htmlFor={`${base}-prep`}>{t("cardapio.editor.prep.time")}</label>
          <input
            id={`${base}-prep`}
            data-field="prepTime"
            value={draft.prepTime}
            inputMode="numeric"
            disabled={disabled}
            placeholder={t("cardapio.editor.prep.timePlaceholder")}
            onChange={(event) => set("prepTime", event.target.value.replace(/[^\d]/g, "").slice(0, 4))}
          />
        </div>
        <div className="cdp-fld cdp-fld-money">
          <span className="cdp-lb">{t("cardapio.editor.prep.cost")}</span>
          <MoneyField
            key={costKey}
            value={draft.costCents}
            label={t("cardapio.editor.prep.cost")}
            error={null}
            disabled={disabled}
            onInvalid={(bad) => editor.setMoneyInvalid("costCents", bad)}
            onCommit={async (cents) => {
              set("costCents", cents);
              setCostKey((value) => value + 1);
              return true;
            }}
          />
          <small>
            {margin
              ? t("cardapio.editor.prep.margin", { value: formatMoney(margin.value), percent: margin.percent })
              : t("cardapio.editor.prep.marginEmpty")}
          </small>
          {recipeCost !== null && (
            <small>{t("cardapio.editor.prep.recipeCost", { value: formatMoney(recipeCost) })}</small>
          )}
        </div>
      </div>
      <div className="cdp-fld">
        <span className="cdp-lb">{t("cardapio.editor.prep.recipe")}</span>
        {!saved || !token ? (
          <p className="cdp-muted">{t("cardapio.editor.prep.recipeSaveFirst")}</p>
        ) : inventory.canView ? (
          <div className="cdp-embed cdp-recipe">
            <ProductRecipePanel
              key={saved.id}
              token={token}
              product={saved}
              canView={inventory.canView}
              canManage={inventory.canManage}
              expanded
            />
          </div>
        ) : (
          <p className="cdp-muted">{t("cardapio.editor.prep.recipeNoAccess")}</p>
        )}
      </div>
    </section>
  );
}
