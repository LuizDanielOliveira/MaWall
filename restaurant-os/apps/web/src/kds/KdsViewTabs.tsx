import { startTransition, useOptimistic } from "react";
import { Columns3, Focus, Gauge, LayoutGrid, Utensils } from "lucide-react";
import type { KdsView } from "./kds-model";

const ICONS = {
  focus: Focus,
  flow: Columns3,
  stations: Utensils,
  grid: LayoutGrid,
  pass: Gauge,
};

/** One tab stop; arrow keys select a view and keep focus on its tab. */
export function KdsViewTabs({
  entries,
  value,
  panelId,
  label,
  onChange,
}: {
  entries: { id: KdsView; label: string }[];
  value: KdsView;
  panelId: string;
  label: string;
  onChange: (view: KdsView) => void;
}) {
  /*
   * A ABA ACENDE NO TOQUE; A VISTA NOVA VEM NUMA TRANSICAO (04/10/2026).
   * Trocar Foco/Fluxo/Grade remonta o quadro inteiro e roda o encaixe medido
   * (use-kds-fit): no Mac Intel emulado (CPU 4x, Retina) o toque esperava
   * 220-560 ms com a tela parada antes do proximo quadro. Agora a aba muda
   * na hora (estado otimista, so esta barra re-renderiza) e o quadro vem
   * numa transicao. A vista escolhida e a mesma; so o toque deixou de travar.
   */
  const [shown, show] = useOptimistic(
    value,
    (_current: KdsView, next: KdsView) => next,
  );
  const choose = (next: KdsView) => {
    startTransition(() => {
      show(next);
      onChange(next);
    });
  };
  return (
    <div className="kds-view-switch" role="tablist" aria-label={label}>
      {entries.map((entry, index) => {
        const Icon = ICONS[entry.id];
        return (
          <button
            key={entry.id}
            id={`${panelId}-${entry.id}`}
            type="button"
            role="tab"
            aria-selected={shown === entry.id}
            aria-controls={panelId}
            tabIndex={shown === entry.id ? 0 : -1}
            className={shown === entry.id ? "is-active" : ""}
            onClick={() => choose(entry.id)}
            onKeyDown={(event) => {
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % entries.length
                  : event.key === "ArrowLeft"
                    ? (index + entries.length - 1) % entries.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? entries.length - 1
                        : -1;
              if (next < 0) return;
              event.preventDefault();
              choose(entries[next].id);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                .item(next)
                ?.focus();
            }}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{entry.label}</span>
          </button>
        );
      })}
    </div>
  );
}
