import { useQuery } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { askBrandSwitch } from "../../lib/brand-switch-guard";
import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { currentBranchDateKey, formatCurrency } from "../../ui/formatters";
import { BrandLogo, BrandStack } from "./BrandLogo";
import "./brand-menu.css";

const MENU_WIDTH = 344;
const MENU_GAP = 10;

function menuPosition(anchor: HTMLElement): CSSProperties {
  const rect = anchor.getBoundingClientRect();
  const fromRail = rect.left < 120 && window.innerWidth > 760;
  const width = Math.min(MENU_WIDTH, window.innerWidth - 24);
  const top = fromRail ? Math.max(8, rect.top - 2) : rect.bottom + MENU_GAP;
  // Com muitas marcas ou tela curta, a ultima linha nao fica fora da tela.
  const maxHeight = window.innerHeight - top - 12;
  return fromRail
    ? { left: rect.right + MENU_GAP, top, width, maxHeight }
    : {
        left: Math.max(
          12,
          Math.min(rect.right - width, window.innerWidth - width - 12),
        ),
        top,
        width,
        maxHeight,
      };
}

export function BrandMenu({
  anchor,
  token,
  canViewReports,
}: {
  anchor: HTMLElement;
  token: string | null;
  canViewReports: boolean;
}) {
  const { t } = useTranslation();
  const lens = useBrandLens();
  const menuRef = useRef<HTMLDivElement>(null);
  // Calculada ja no primeiro quadro: elemento oculto nao recebe foco.
  const [position, setPosition] = useState(() => menuPosition(anchor));
  const today = currentBranchDateKey(new Date());
  const sales = useQuery({
    queryKey: ["report", "brand-menu", today],
    queryFn: () =>
      api.reportChannels(token as string, { from: today, to: today }),
    enabled: Boolean(token && canViewReports),
    staleTime: 60_000,
  });
  const salesOf = new Map(
    (sales.data?.byBrand ?? []).map((row) => [row.brandId, row]),
  );

  useEffect(() => {
    const place = () => setPosition(menuPosition(anchor));
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  useEffect(() => {
    (
      menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ??
      menuRef.current
    )?.focus();
  }, []);

  // O foco pode estar fora (a pagina ainda carregando): Esc e a paleta fecham igual.
  const { closeMenu } = lens;
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === "Escape" ||
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")
      ) {
        closeMenu();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closeMenu]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      lens.closeMenu();
      return;
    }
    if (event.key === "Tab") {
      lens.closeMenu();
      return;
    }
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>("[data-brand-row]") ?? [],
    );
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "ArrowDown"
        ? (current + 1) % items.length
        : event.key === "ArrowUp"
          ? (current - 1 + items.length) % items.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  }

  function choose(brandId: string | null) {
    closeMenu();
    askBrandSwitch(() => lens.selectBrand(brandId));
  }

  const isAll = lens.activeBrandId === null;
  return (
    <>
      <div className="ros-brand-scrim" onClick={lens.closeMenu} />
      <div
        ref={menuRef}
        className="ros-brand-menu"
        role="menu"
        tabIndex={-1}
        aria-label={t("shell.brand.menuTitle")}
        style={position}
        onKeyDown={onKeyDown}
      >
        <p className="ros-brand-menu__title">{t("shell.brand.menuTitle")}</p>
        <button
          type="button"
          role="menuitemradio"
          aria-checked={isAll}
          data-brand-row
          className={`ros-brand-row${isAll ? " is-active" : ""}`}
          style={{ "--row": 0 } as CSSProperties}
          onClick={() => choose(null)}
        >
          <BrandStack brands={lens.brands} className="ros-brand-row__mark" />
          <span className="ros-brand-row__text">
            <b>{t("shell.brand.all")}</b>
            <small>
              {t("shell.brand.allHint", { count: lens.brands.length })}
            </small>
          </span>
          {isAll ? <Check size={18} className="ros-brand-row__check" /> : null}
        </button>
        <span className="ros-brand-menu__line" />
        {lens.brands.map((brand, index) => {
          const active = brand.id === lens.activeBrandId;
          const isMain = brand.id === MAIN_STORE_ID;
          const day = isMain
            ? sales.data?.withoutBrand
            : salesOf.get(brand.id);
          return (
            <button
              key={brand.id}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              data-brand-row
              className={`ros-brand-row${active ? " is-active" : ""}`}
              style={{ "--row": index + 1 } as CSSProperties}
              onClick={() => choose(brand.id)}
            >
              <span className="ros-brand-row__mark">
                <BrandLogo brand={brand} size={44} />
              </span>
              <span className="ros-brand-row__text">
                <b>
                  {brand.name}
                  {isMain ? (
                    <em title={t("shell.brand.mainIncludes")}>
                      {t("shell.brand.mainBadge")}
                    </em>
                  ) : null}
                </b>
                <small>
                  {!brand.slug && !day?.orders
                    ? t("shell.brand.noStore")
                    : !brand.isActive
                      ? t("shell.brand.offline")
                      : sales.data
                        ? t("shell.brand.today", {
                            count: day?.orders ?? 0,
                            total: formatCurrency(day?.totalCents ?? 0),
                          })
                        : `/${brand.slug}`}
                </small>
              </span>
              {active ? (
                <Check size={18} className="ros-brand-row__check" />
              ) : null}
            </button>
          );
        })}
        <span className="ros-brand-menu__line" />
        <button
          type="button"
          role="menuitem"
          data-brand-row
          className="ros-brand-row"
          style={{ "--row": lens.brands.length + 1 } as CSSProperties}
          onClick={lens.openNewBrand}
        >
          <span className="ros-brand-row__plus" aria-hidden="true">
            <Plus size={18} />
          </span>
          <span className="ros-brand-row__text">
            <b>{t("shell.brand.new")}</b>
            <small>{t("shell.brand.newHint")}</small>
          </span>
        </button>
      </div>
    </>
  );
}
