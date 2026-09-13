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
            aria-selected={value === entry.id}
            aria-controls={panelId}
            tabIndex={value === entry.id ? 0 : -1}
            className={value === entry.id ? "is-active" : ""}
            onClick={() => onChange(entry.id)}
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
              onChange(entries[next].id);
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
