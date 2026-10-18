import "./substrate.css";
import { Crown, HelpCircle, Tractor, TrendingDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MenuClass, MenuItemScore, MenuMatrix } from "../../lib/api";
import { formatCurrency, formatNumber } from "../../ui/formatters";

/**
 * Engenharia de cardapio (Degrau 4): a matriz de Kasavana-Smith em 4 quadrantes,
 * a partir de dados reais (preco/custo × vendas). Honesto sobre custos faltando.
 */

const QUADRANTS: {
  key: Exclude<MenuClass, "unknown">;
  labelKey: string;
  hintKey: string;
  icon: typeof Crown;
  tone: string;
}[] = [
  {
    key: "star",
    labelKey: "brain.menu.quadrant.starLabel",
    hintKey: "brain.menu.quadrant.starHint",
    icon: Crown,
    tone: "var(--ros-success)",
  },
  {
    key: "puzzle",
    labelKey: "brain.menu.quadrant.puzzleLabel",
    hintKey: "brain.menu.quadrant.puzzleHint",
    icon: HelpCircle,
    tone: "var(--ros-info)",
  },
  {
    key: "plowhorse",
    labelKey: "brain.menu.quadrant.plowhorseLabel",
    hintKey: "brain.menu.quadrant.plowhorseHint",
    icon: Tractor,
    tone: "var(--ros-warning)",
  },
  {
    key: "dog",
    labelKey: "brain.menu.quadrant.dogLabel",
    hintKey: "brain.menu.quadrant.dogHint",
    icon: TrendingDown,
    tone: "var(--ros-danger)",
  },
];

function MenuItemRow({ item }: { item: MenuItemScore }) {
  const { t } = useTranslation();
  return (
    <li className="me-item" title={item.name}>
      <span className="me-item-name">{item.name}</span>
      <span className="me-item-stats">
        <b>{item.unitsSold}</b> {t("brain.menu.soldSuffix")}
        {item.hasCost && item.marginPct != null ? (
          <>
            {" · "}
            <b>{Math.round(item.marginPct * 100)}%</b>{" "}
            {t("brain.menu.marginSuffix")}
          </>
        ) : (
          <span className="me-item-nocost"> · {t("brain.menu.noCost")}</span>
        )}
      </span>
    </li>
  );
}

export function MenuEngineering({ matrix }: { matrix: MenuMatrix }) {
  const { t } = useTranslation();
  const missing = matrix.itemsSampled - matrix.withCost;
  const itemsOf = (cls: MenuClass) =>
    matrix.items.filter((i) => i.classification === cls);

  return (
    <div className="menu-eng">
      <div className="me-summary">
        <div className="me-summary-stat">
          <strong>{matrix.itemsSampled}</strong>
          <span>{t("brain.menu.activeDishes")}</span>
        </div>
        <div className="me-summary-stat">
          <strong>{formatNumber(matrix.totalUnits)}</strong>
          <span>
            {t("brain.menu.salesWindow", { days: matrix.windowDays })}
          </span>
        </div>
        <div className="me-summary-stat">
          <strong>{matrix.withCost}</strong>
          <span>{t("brain.menu.withCost")}</span>
        </div>
        {missing > 0 && (
          <div className="me-summary-warn">
            {t("brain.menu.missingCost", { count: missing })}
          </div>
        )}
      </div>

      <div className="me-grid">
        {QUADRANTS.map((q) => {
          const items = itemsOf(q.key);
          const Icon = q.icon;
          return (
            <section
              key={q.key}
              className="me-quadrant"
              style={{ "--q": q.tone } as React.CSSProperties}
            >
              <header className="me-quadrant-head">
                <span className="me-quadrant-icon">
                  <Icon size={16} />
                </span>
                <div>
                  <strong>{t(q.labelKey)}</strong>
                  <span>{t(q.hintKey)}</span>
                </div>
                <span className="me-quadrant-count">{items.length}</span>
              </header>
              {items.length > 0 ? (
                <ul className="me-list">
                  {items.slice(0, 8).map((item) => (
                    <MenuItemRow key={item.productId} item={item} />
                  ))}
                  {items.length > 8 && (
                    <li className="me-more">
                      {t("brain.menu.moreDishes", { count: items.length - 8 })}
                    </li>
                  )}
                </ul>
              ) : (
                <p className="me-empty">{t("brain.menu.emptyQuadrant")}</p>
              )}
            </section>
          );
        })}
      </div>

      {matrix.avgMarginCents > 0 && (
        <p className="me-foot">
          {t("brain.menu.footBefore")}{" "}
          <strong>{formatCurrency(matrix.avgMarginCents)}</strong>{" "}
          {t("brain.menu.footAfter", {
            pct: Math.round(matrix.popularityThreshold * 1000) / 10,
          })}
        </p>
      )}
    </div>
  );
}
