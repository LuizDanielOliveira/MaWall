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
import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { currentBranchDateKey, formatCurrency } from "../../ui/formatters";
import { BrandLogo } from "./BrandLogo";
import "./brand-menu.css";

const MENU_WIDTH = 344;
const MENU_GAP = 10;

function menuPosition(anchor: HTMLElement): CSSProperties {
  const rect = anchor.getBoundingClientRect();
  const fromRail = rect.left < 120;
  const width = Math.min(MENU_WIDTH, window.innerWidth - 24);
  return fromRail && window.innerWidth > 760
    ? { left: rect.right + MENU_GAP, top: Math.max(8, rect.top - 2), width }
    : {
        left: Math.max(
          12,
          Math.min(rect.right - width, window.innerWidth - width - 12),
        ),
        top: rect.bottom + MENU_GAP,
        width,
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
    menuRef.current
      ?.querySelector<HTMLElement>('[aria-checked="true"]')
      ?.focus();
  }, []);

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

  const isAll = lens.activeBrandId === null;
  return (
    <>
      <div className="ros-brand-scrim" onClick={lens.closeMenu} />
      <div
        ref={menuRef}
        className="ros-brand-menu"
        role="menu"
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
          onClick={() => lens.selectBrand(null)}
        >
          <span className="ros-brand-stack ros-brand-row__mark">
            {lens.brands.slice(0, 3).map((brand) => (
              <BrandLogo key={brand.id} brand={brand} size={26} ringed />
            ))}
          </span>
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
              onClick={() => lens.selectBrand(brand.id)}
            >
              <span className="ros-brand-row__mark">
                <BrandLogo brand={brand} size={44} />
              </span>
              <span className="ros-brand-row__text">
                <b>{brand.name}</b>
                <small>
                  {!brand.isActive
                    ? t("shell.brand.offline")
                    : day?.orders
                      ? t("shell.brand.today", {
                          count: day.orders,
                          total: formatCurrency(day.totalCents),
                        })
                      : brand.slug
                        ? `/${brand.slug}`
                        : t("shell.brand.noStore")}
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
