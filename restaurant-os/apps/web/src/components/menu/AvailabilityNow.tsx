import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play } from "lucide-react";
import type { Category, KitchenStation, Product } from "../../lib/api";
import type { ProductState } from "../../lib/menu-product-state";
import { useTabList } from "../../ui/use-tab-list";

/**
 * Disponibilidade agora — o modo de turno.
 *
 * O Catálogo é para quem está cadastrando; este é para quem está no salão às
 * 20h e acabou de descobrir que não tem mais salmão. Por isso ele não tem
 * inspetor, nem seleção, nem filtro: tem agrupamento, estado, motivo e UM
 * botão por linha.
 *
 * O que este modo NÃO faz, e é honesto dizer: pausar por canal e pausar até um
 * horário. `Product.isAvailable` é um booleano — não existe onde guardar canal,
 * motivo nem retorno. Um seletor de duração que não persistisse a duração seria
 * uma promessa que o sistema quebra sozinho na hora seguinte.
 */
export function AvailabilityNow({
  products,
  states,
  stations,
  categories,
  canManage,
  busyId,
  onToggle,
}: {
  products: Product[];
  states: Map<string, ProductState>;
  stations: KitchenStation[];
  categories: Category[];
  canManage: boolean;
  busyId: string | null;
  onToggle: (product: Product, available: boolean) => void;
}) {
  const { t } = useTranslation();
  const [groupBy, setGroupBy] = useState<"category" | "station">("category");
  const groupsTabs = useTabList({ items: ["category", "station"] as const, active: groupBy, onChange: setGroupBy });

  const groups = useMemo(() => {
    const buckets = new Map<string, { label: string; items: Product[] }>();
    const labelFor = (product: Product) => {
      if (groupBy === "station") {
        const station = stations.find(
          (item) => item.id === product.kitchenStationId,
        );
        return {
          key: station?.id ?? "none",
          label: station?.name ?? t("menu.workspace.now.unassigned"),
        };
      }
      const category = categories.find((item) => item.id === product.categoryId);
      return {
        key: category?.id ?? "none",
        label: category?.name ?? t("menu.workspace.categories.none"),
      };
    };

    for (const product of products) {
      const { key, label } = labelFor(product);
      const bucket = buckets.get(key) ?? { label, items: [] };
      bucket.items.push(product);
      buckets.set(key, bucket);
    }

    return [...buckets.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [products, groupBy, stations, categories, t]);

  return (
    <section className="mw-now" aria-label={t("menu.workspace.now.aria")}>
      <div className="mw-now__switch" {...groupsTabs.listProps} aria-label={t("menu.workspace.now.aria")}>
        {(["category", "station"] as const).map((value) => (
          <button
            key={value}
            type="button"
            {...groupsTabs.tabProps(value)}
            className={groupBy === value ? "is-active" : ""}
          >
            {t(
              value === "category"
                ? "menu.workspace.now.groupByCategory"
                : "menu.workspace.now.groupByStation",
            )}
          </button>
        ))}
      </div>

      <div className="mw-now__scroll" {...groupsTabs.panelProps}>
        {groups.map((group) => (
          <section key={group.label} className="mw-now__group">
            <h3>
              {group.label}
              <em>{group.items.length}</em>
            </h3>
            <ul>
              {group.items.map((product) => {
                const state = states.get(product.id);
                if (!state) return null;
                return (
                  <li
                    key={product.id}
                    className={`mw-now__row is-${state.state.toLowerCase()}`}
                  >
                    <span className="mw-now__name">
                      <strong>{product.name}</strong>
                      {/* O motivo fica na linha, não atrás de um clique: quem
                          está no pico não abre detalhe para descobrir por quê. */}
                      <small>
                        {t(state.explanation.key, state.explanation.params)}
                      </small>
                    </span>

                    <span className="mw-state">
                      <i aria-hidden="true" />
                      {t(`menu.state.badge.${state.state.toLowerCase()}`)}
                    </span>

                    {canManage && (
                      <button
                        type="button"
                        className="mw-btn"
                        disabled={busyId === product.id || state.state === "BLOCKED"}
                        // Bloqueado não ganha botão de despausar: o toque não
                        // faria o item vender e ensinaria que o botão não
                        // funciona. O conserto está no cadastro.
                        onClick={() => onToggle(product, !product.isAvailable)}
                      >
                        {product.isAvailable ? (
                          <Pause size={14} />
                        ) : (
                          <Play size={14} />
                        )}
                        {product.isAvailable
                          ? t("menu.workspace.now.pause")
                          : t("menu.workspace.now.resume")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

        {groups.length === 0 && (
          <p className="mw-muted">{t("menu.workspace.now.empty")}</p>
        )}
      </div>
    </section>
  );
}
