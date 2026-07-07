import { AlertTriangle, PackageCheck, ShoppingCart } from "lucide-react";
import type { IngredientRisk, StockForecast } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Demanda + estoque (Degrau 4): ingredientes em risco de ruptura antes do turno,
 * pela curva de consumo real (vendas × receita), com sugestão de compra.
 */

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

function RiskRow({ item }: { item: IngredientRisk }) {
  const isRupture = item.risk === "rupture";
  return (
    <li className={`sr-item is-${item.risk}`}>
      <div className="sr-item-main">
        <span className="sr-item-name">{item.name}</span>
        <span className="sr-item-cover">
          {item.daysOfStock != null
            ? `~${item.daysOfStock.toFixed(1)} dia(s) de estoque`
            : `abaixo do mínimo (${fmt(item.currentStock)}/${fmt(item.minimumStock)} ${item.unit})`}
        </span>
      </div>
      <div className="sr-item-side">
        <span className={`sr-badge is-${item.risk}`}>
          {isRupture ? "ruptura" : "vigiar"}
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
  const atRisk = forecast.items.filter((i) => i.risk !== "ok");
  const rupture = atRisk.filter((i) => i.risk === "rupture");

  return (
    <div className="stock-risk">
      <div className="sr-summary">
        <div className="sr-summary-stat">
          <strong>{forecast.ingredientsSampled}</strong>
          <span>ingredientes</span>
        </div>
        <div className="sr-summary-stat is-danger">
          <strong>{rupture.length}</strong>
          <span>em ruptura</span>
        </div>
        <div className="sr-summary-stat is-warning">
          <strong>{atRisk.length - rupture.length}</strong>
          <span>em vigília</span>
        </div>
        <span className="sr-summary-note">
          Consumo estimado pela venda × receita · janela {forecast.windowDays}d ·
          alvo {forecast.targetDays}d de cobertura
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
              <p>
                Sem ingredientes com receita cadastrada — cadastre receitas
                (produto → ingredientes) para a IA prever ruptura.
              </p>
            </>
          ) : (
            <>
              <PackageCheck size={16} />
              <p>Estoque saudável — nenhum ingrediente em risco de ruptura no ritmo atual.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
