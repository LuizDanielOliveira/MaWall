import { Crown, HelpCircle, Tractor, TrendingDown } from "lucide-react";
import type { MenuClass, MenuItemScore, MenuMatrix } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

/**
 * Engenharia de cardápio (Degrau 4): a matriz de Kasavana-Smith em 4 quadrantes,
 * a partir de dados reais (preço/custo × vendas). Honesto sobre custos faltando.
 */

const QUADRANTS: {
  key: Exclude<MenuClass, "unknown">;
  label: string;
  hint: string;
  icon: typeof Crown;
  tone: string;
}[] = [
  { key: "star", label: "Estrelas", hint: "vende muito · margem alta — proteja", icon: Crown, tone: "var(--ros-success)" },
  { key: "puzzle", label: "Quebra-cabeças", hint: "margem alta · vende pouco — promova", icon: HelpCircle, tone: "var(--ros-info)" },
  { key: "plowhorse", label: "Cavalos de carga", hint: "vende muito · margem baixa — ajuste preço/custo", icon: Tractor, tone: "var(--ros-warning)" },
  { key: "dog", label: "Abacaxis", hint: "vende pouco · margem baixa — repense", icon: TrendingDown, tone: "var(--ros-danger)" },
];

function MenuItemRow({ item }: { item: MenuItemScore }) {
  return (
    <li className="me-item" title={item.name}>
      <span className="me-item-name">{item.name}</span>
      <span className="me-item-stats">
        <b>{item.unitsSold}</b> vend.
        {item.hasCost && item.marginPct != null ? (
          <>
            {" · "}
            <b>{Math.round(item.marginPct * 100)}%</b> margem
          </>
        ) : (
          <span className="me-item-nocost"> · sem custo</span>
        )}
      </span>
    </li>
  );
}

export function MenuEngineering({ matrix }: { matrix: MenuMatrix }) {
  const missing = matrix.itemsSampled - matrix.withCost;
  const itemsOf = (cls: MenuClass) =>
    matrix.items.filter((i) => i.classification === cls);

  return (
    <div className="menu-eng">
      <div className="me-summary">
        <div className="me-summary-stat">
          <strong>{matrix.itemsSampled}</strong>
          <span>pratos ativos</span>
        </div>
        <div className="me-summary-stat">
          <strong>{matrix.totalUnits.toLocaleString("pt-BR")}</strong>
          <span>vendas · {matrix.windowDays}d</span>
        </div>
        <div className="me-summary-stat">
          <strong>{matrix.withCost}</strong>
          <span>com custo (classificados)</span>
        </div>
        {missing > 0 && (
          <div className="me-summary-warn">
            {missing} prato(s) sem custo cadastrado — cadastre o custo para
            entrar na matriz.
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
                  <strong>{q.label}</strong>
                  <span>{q.hint}</span>
                </div>
                <span className="me-quadrant-count">{items.length}</span>
              </header>
              {items.length > 0 ? (
                <ul className="me-list">
                  {items.slice(0, 8).map((item) => (
                    <MenuItemRow key={item.productId} item={item} />
                  ))}
                  {items.length > 8 && (
                    <li className="me-more">+{items.length - 8} pratos</li>
                  )}
                </ul>
              ) : (
                <p className="me-empty">Nenhum prato aqui.</p>
              )}
            </section>
          );
        })}
      </div>

      {matrix.avgMarginCents > 0 && (
        <p className="me-foot">
          Corte de margem: contribuição média de{" "}
          <strong>{formatCurrency(matrix.avgMarginCents)}</strong> por prato ·
          popularidade acima de {Math.round(matrix.popularityThreshold * 1000) / 10}% da
          venda é "alta".
        </p>
      )}
    </div>
  );
}
