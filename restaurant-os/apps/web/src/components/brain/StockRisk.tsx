import "./substrate.css";
import { AlertTriangle, PackageCheck, ShoppingCart } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { IngredientRisk, StockForecast } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Demanda + estoque (Degrau 4): ingredientes em risco de ruptura antes do turno,
 * pela curva de consumo real (vendas × receita), com sugestao de compra.
 */

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

function RiskRow({ item }: { item: IngredientRisk }) {
  const { t } = useTranslation();
  const isRupture = item.risk === "rupture";
  return (
    <li className={`sr-item is-${item.risk}`}>
      <div className="sr-item-main">
        <span className="sr-item-name">{item.name}</span>
        <span className="sr-item-cover">
          {item.daysOfStock != null
            ? t("brain.stock.daysOfStock", { days: item.daysOfStock.toFixed(1) })
            : t("brain.stock.belowMinimum", {
                current: fmt(item.currentStock),
                minimum: fmt(item.minimumStock),
                unit: item.unit,
              })}
        </span>
      </div>
      <div className="sr-item-side">
        <span className={`sr-badge is-${item.risk}`}>
          {isRupture ? t("brain.stock.rupture") : t("brain.stock.watch")}
        </span>
        {item.suggestQty > 0 && (
          <span className="sr-buy">
            <ShoppingCart size={11} /> {fmt(item.suggestQty)} {item.unit}
            {item.suggestCostCents > 0 && ` · ${formatCurrency(item.suggestCostCents)}`}
          </span>
        )}
      </div>
    </li>
  );
}

export function StockRisk({ forecast }: { forecast: StockForecast }) {
  const { t } = useTranslation();
  const atRisk = forecast.items.filter((i) => i.risk !== "ok");
  const rupture = atRisk.filter((i) => i.risk === "rupture");

  return (
    <div className="stock-risk">
      <div className="sr-summary">
        <div className="sr-summary-stat">
          <strong>{forecast.ingredientsSampled}</strong>
          <span>{t("brain.stock.ingredients")}</span>
        </div>
        <div className="sr-summary-stat is-danger">
          <strong>{rupture.length}</strong>
          <span>{t("brain.stock.inRupture")}</span>
        </div>
        <div className="sr-summary-stat is-warning">
          <strong>{atRisk.length - rupture.length}</strong>
          <span>{t("brain.stock.onWatch")}</span>
        </div>
        <span className="sr-summary-note">
          {t("brain.stock.summaryNote", {
            days: forecast.windowDays,
            target: forecast.targetDays,
          })}
        </span>
      </div>

      {atRisk.length > 0 ? (
        <ul className="sr-list">
          {atRisk.slice(0, 20).map((item) => (
            <RiskRow key={item.ingredientId} item={item} />
          ))}
        </ul>
      ) : (
        <div className="sr-ok">
          {forecast.ingredientsSampled === 0 ? (
            <>
              <AlertTriangle size={16} />
              <p>{t("brain.stock.noRecipes")}</p>
            </>
          ) : (
            <>
              <PackageCheck size={16} />
              <p>{t("brain.stock.healthy")}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
