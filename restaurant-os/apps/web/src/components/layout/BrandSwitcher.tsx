import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RestaurantOsMark } from "../../design-system/v2/BrandMark";
import { useBrandLens } from "../../lib/brand-lens";
import { brandScopeOfSection } from "../../lib/brand-lens-scope";
import { BrandLogo, BrandStack } from "./BrandLogo";
import "./brand-switcher.css";

/** O quadrado do topo da barra lateral: a marca em que voce esta. */
function BrandRailTile() {
  const { t } = useTranslation();
  const lens = useBrandLens();
  const name = lens.activeBrand?.name ?? t("shell.brand.all");
  return (
    <button
      type="button"
      className="ros-rail-brand ros-brand-tile"
      data-brand-origin
      aria-haspopup="menu"
      aria-expanded={lens.menuOpen}
      aria-label={t("shell.brand.switchAria", { name })}
      onClick={(event) => lens.toggleMenu(event.currentTarget)}
    >
      <span className="ros-brand-tile__face" data-brand-tile>
        {lens.activeBrand ? (
          <BrandLogo brand={lens.activeBrand} size={44} />
        ) : (
          <RestaurantOsMark width={24} height={24} />
        )}
      </span>
      <span className="ros-brand-tile__caret" aria-hidden="true">
        <ChevronDown size={11} strokeWidth={2.4} />
      </span>
    </button>
  );
}

/** A pilula da barra do topo: a marca e o que esta tela faz com ela. */
function BrandTopbarChip({ section }: { section: string }) {
  const { t } = useTranslation();
  const lens = useBrandLens();
  const active = lens.activeBrand;
  const name = active?.name ?? t("shell.brand.all");
  // Marca separada tem o estoque dela: la a tela recorta, nas outras nao.
  const ownStock = section === "inventory" && Boolean(active?.ownStockAt);
  const scope = ownStock ? "brand" : brandScopeOfSection(section);
  return (
    <button
      type="button"
      className="ros-brand-chip"
      data-scope={scope}
      aria-haspopup="menu"
      aria-expanded={lens.menuOpen}
      aria-label={t("shell.brand.switchAria", { name })}
      onClick={(event) => lens.toggleMenu(event.currentTarget)}
    >
      {active ? (
        <BrandLogo brand={active} size={30} />
      ) : (
        <BrandStack brands={lens.brands} />
      )}
      <span className="ros-brand-chip__text">
        <strong>{name}</strong>
        {active ? (
          <small>
            {t(`shell.brand.section.${ownStock ? "inventoryOwn" : section}`, {
              defaultValue: t(`shell.brand.scope.${scope}`),
            })}
          </small>
        ) : null}
      </span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  );
}

/** Uma carga so para as duas pecas: com `section` a pilula, sem ela o quadro. */
export default function BrandShellPiece({ section }: { section?: string }) {
  return section ? <BrandTopbarChip section={section} /> : <BrandRailTile />;
}
