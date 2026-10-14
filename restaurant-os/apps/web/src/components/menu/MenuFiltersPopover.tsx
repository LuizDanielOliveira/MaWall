import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { Category, KitchenStation } from "../../lib/api";
import { trapTabKey } from "../../lib/focus-trap";
import type { WorkspaceFilters } from "./menu.types";
import { useSurfacePresence } from "../../ui/use-surface-presence";

/**
 * Filtros em popover.
 *
 * A tela anterior mantinha quatro selects ocupando uma linha inteira o tempo
 * todo, mesmo com nenhum filtro ativo — espaço permanente pago por um uso
 * eventual, logo acima da lista que é o produto desta tela. Aqui eles só
 * existem quando alguém pede, e o que fica visível depois são os chips do que
 * está de fato aplicado.
 */
export function MenuFiltersPopover({
  open = true,
  filters,
  categories,
  stations,
  onChange,
  onClose,
}: {
  open?: boolean;
  filters: WorkspaceFilters;
  categories: Category[];
  stations: KitchenStation[];
  onChange: (next: Partial<WorkspaceFilters>) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement>(null);
  const presence = useSurfacePresence(open);

  useEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);

  if (!presence.present) return null;

  return (
    <div
      className="mw-popover-scrim"
      {...presence.props}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        className="mw-popover"
        role="dialog"
        aria-modal="true"
        aria-label={t("menu.workspace.filters.title")}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
          trapTabKey(event);
        }}
      >
        <header>
          <strong>{t("menu.workspace.filters.title")}</strong>
          <button
            type="button"
            className="mw-icon-btn"
            onClick={onClose}
            aria-label={t("menu.workspace.filters.close")}
          >
            <X size={15} />
          </button>
        </header>

        <div className="mw-popover__grid">
          <label>
            <span>{t("menu.workspace.filters.category")}</span>
            <select
              value={filters.categoryId}
              onChange={(event) => onChange({ categoryId: event.target.value })}
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="none">{t("menu.workspace.categories.none")}</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>{t("menu.workspace.filters.station")}</span>
            <select
              value={filters.stationId}
              onChange={(event) => onChange({ stationId: event.target.value })}
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="none">{t("menu.workspace.list.noStation")}</option>
              {stations.map((station) => (
                <option key={station.id} value={station.id}>
                  {station.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>{t("menu.workspace.filters.availability")}</span>
            <select
              value={filters.availability}
              onChange={(event) =>
                onChange({
                  availability: event.target
                    .value as WorkspaceFilters["availability"],
                })
              }
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="AVAILABLE">{t("menu.state.badge.selling")}</option>
              <option value="UNAVAILABLE">{t("menu.state.badge.paused")}</option>
            </select>
          </label>

          <label>
            <span>{t("menu.workspace.filters.status")}</span>
            <select
              value={filters.status}
              onChange={(event) =>
                onChange({ status: event.target.value as WorkspaceFilters["status"] })
              }
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="ACTIVE">{t("menu.state.badge.selling")}</option>
              <option value="INACTIVE">
                {t("menu.state.issue.inactive.label")}
              </option>
            </select>
          </label>

          <label>
            <span>{t("menu.workspace.filters.type")}</span>
            <select
              value={filters.type}
              onChange={(event) =>
                onChange({ type: event.target.value as WorkspaceFilters["type"] })
              }
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="SIMPLE">{t("menu.productType.simple")}</option>
              <option value="COMBO">{t("menu.productType.combo")}</option>
              <option value="SERVICE">{t("menu.productType.service")}</option>
            </select>
          </label>

          <label>
            <span>{t("menu.workspace.filters.pending")}</span>
            <select
              value={filters.pending}
              onChange={(event) =>
                onChange({
                  pending: event.target.value as WorkspaceFilters["pending"],
                })
              }
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="BLOCK">{t("menu.workspace.filters.onlyBlocked")}</option>
              <option value="ATTENTION">
                {t("menu.workspace.filters.onlyAttention")}
              </option>
              <option value="POLISH">{t("menu.workspace.filters.onlyPolish")}</option>
            </select>
          </label>

          <label>
            <span>{t("menu.workspace.filters.image")}</span>
            <select
              value={filters.image}
              onChange={(event) =>
                onChange({ image: event.target.value as WorkspaceFilters["image"] })
              }
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="WITH">{t("menu.workspace.filters.withImage")}</option>
              <option value="WITHOUT">
                {t("menu.workspace.filters.withoutImage")}
              </option>
            </select>
          </label>

          <label>
            <span>{t("menu.workspace.filters.route")}</span>
            <select
              value={filters.route}
              onChange={(event) =>
                onChange({ route: event.target.value as WorkspaceFilters["route"] })
              }
            >
              <option value="ALL">{t("menu.workspace.filters.any")}</option>
              <option value="WITH">{t("menu.workspace.filters.withRoute")}</option>
              <option value="WITHOUT">
                {t("menu.workspace.filters.withoutRoute")}
              </option>
            </select>
          </label>
        </div>
      </div>
    </div>
  );
}
