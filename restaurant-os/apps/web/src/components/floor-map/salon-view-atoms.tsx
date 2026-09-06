import { useEffect, useState } from "react";
import type { FloorCockpitAction } from "../../lib/floor-intel";
import { formatTime } from "../../ui/formatters";
import { priorityDotColor } from "./salon-view-model";

/**
 * Atomos de apresentacao do salao (linha de acao, ponto da legenda, relogio
 * do modo tela cheia). Sairam do fim de `SalonView.tsx` em 06/09/2026, byte a
 * byte: so recebem props, nao tocam o estado da tela.
 */

export function ActionRow({
  action,
  onOpenTable,
}: {
  action: FloorCockpitAction;
  onOpenTable: (tableId: string) => void;
}) {
  return (
    <button
      type="button"
      className="salon-row"
      onClick={() => action.tableId && onOpenTable(action.tableId)}
      disabled={!action.tableId}
    >
      <span
        className="salon-row-dot"
        style={{ background: priorityDotColor[action.priority] }}
      />
      <span className="salon-row-copy">
        <strong>{action.title}</strong>
        <small>{action.detail}</small>
      </span>
      <em>{action.action}</em>
    </button>
  );
}

export function LegendDot({ tone, label }: { tone: string; label: string }) {
  return (
    <span className="salon-legend-item">
      <i style={{ background: tone }} />
      {label}
    </span>
  );
}

/** Relogio do modo fullscreen (atualiza a cada 30s — sem repaint continuo). */
export function SalonFsClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="salon-fs-clock">{formatTime(now)}</span>;
}
