import { MAIN_STORE_ID, useBrandLens } from "../../../lib/brand-lens";
import { BrandLogo } from "../../layout/BrandLogo";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Cog, Link2, Store, Search } from "lucide-react";
import {
  STOREFRONT_AREAS,
  STOREFRONT_SETTINGS_AREAS,
  type StorefrontAreaId,
} from "./areas";
import { useStorefrontEngine } from "./engine-context";
import { useStorefrontShell } from "./shell-context";
import { areaIssues, essentials, storeStatus } from "./signals";
import { StorefrontIcon } from "./storefront-icons";
import { initialsOf, statusText } from "./status-text";
import { SaveSummary } from "./SaveSummary";
import { StoreLinkCompact } from "./StoreLinkActions";
import { useSignalInputs } from "./use-signals";

/*
 * O TRILHO DA ABA (SPEC §3): migalha, cartao da loja, os sete destinos e o
 * indice. O cartao da loja (situacao ao vivo, link, copiar, QR e o resumo de
 * gravacao) fica a vista SEMPRE — com painel aberto, com indice aberto. Os
 * contadores das areas so contam PROBLEMA (SPEC §1.2 item 6); fracao "x/8" so
 * no Inicio, porque so os 8 essenciais impedem a loja de vender.
 */

/**
 * A MIGALHA "Configuracoes › Loja publica" abre as 19 secoes de Configuracoes
 * (decisao do dono, SPEC §12.4). Os botoes sao os MESMOS da navegacao de
 * Configuracoes (com o ponto de rascunho de cada secao), entregues pela tela
 * de Configuracoes — a aba nao inventa uma segunda lista de secoes.
 */
export function Crumb({ settingsNav }: { settingsNav?: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const first = menu.current?.querySelector<HTMLElement>("button");
    first?.focus({ preventScroll: true });
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !menu.current?.contains(target) &&
        !trigger.current?.contains(target)
      )
        setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);
  return (
    <div className="sfx-crumb">
      <button
        ref={trigger}
        type="button"
        className="sfx-crumb__button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={t("storefrontV5.shell.crumb.open")}
        onClick={() => setOpen((value) => !value)}
      >
        <Cog size={18} aria-hidden="true" />
        <span className="sfx-crumb__text">
          <small>{t("storefrontV5.shell.crumb.root")}</small>
          <strong>{t("storefrontV5.shell.crumb.here")}</strong>
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {open && settingsNav ? (
        <div
          ref={menu}
          id={menuId}
          className="sfx-crumb__menu"
          role="group"
          aria-label={t("storefrontV5.shell.crumb.sections")}
          onClick={(event) => {
            if (
              event.target instanceof window.Element &&
              event.target.closest("button:not(:disabled)")
            )
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            }
          }}
        >
          {settingsNav}
        </div>
      ) : null}
    </div>
  );
}

function StoreCard() {
  const { t, i18n } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const status = storeStatus(inputs);
  const [brokenLogo, setBrokenLogo] = useState(false);
  const logo = engine.data.logoUrl;
  useEffect(() => setBrokenLogo(false), [logo]);
  const label = engine.data.branchLabel?.trim();
  const { activeBrand } = useBrandLens();
  if (activeBrand && activeBrand.id !== MAIN_STORE_ID) {
    return (
      <div className="sfx-store">
        <div className="sfx-store__id">
          <BrandLogo brand={activeBrand} size={40} />
          <div className="sfx-store__name">
            <strong>{activeBrand.name}</strong>
            <small className="sfx-status">
              {activeBrand.slug
                ? `/${activeBrand.slug}`
                : t("shell.brand.noStore")}
            </small>
          </div>
        </div>
        <button
          type="button"
          className="sfx-btn sfx-store__noslug"
          onClick={() => shell.openPanel("marcas")}
        >
          <Store size={16} aria-hidden="true" />
          {t("shell.brand.panelEditBrand", { name: activeBrand.name })}
        </button>
      </div>
    );
  }
  return (
    <div className="sfx-store">
      <div className="sfx-store__id">
        <span className="sfx-store__logo" aria-hidden="true">
          {logo && !brokenLogo ? (
            <img src={logo} alt="" onError={() => setBrokenLogo(true)} />
          ) : (
            initialsOf(engine.storeName)
          )}
        </span>
        <div className="sfx-store__name">
          <strong>
            {label ? `${label} · ${engine.storeName}` : engine.storeName}
          </strong>
          <small className="sfx-status" data-tone={status.tone}>
            <span
              className={`sfx-dot sfx-dot--${status.tone}${status.kind === "open" ? " sfx-dot--live" : ""}`}
              aria-hidden="true"
            />
            {statusText(t, i18n.language, status, inputs.now)}
          </small>
        </div>
      </div>
      {engine.data.slug ? (
        <StoreLinkCompact onQr={() => shell.openPanel("situacao")} />
      ) : (engine.data.brandStoreCount ?? 0) > 0 ? (
        <button
          type="button"
          className="sfx-btn sfx-store__noslug"
          onClick={() => shell.openPanel("marcas")}
        >
          <Store size={16} aria-hidden="true" />
          {t("storefrontV5.shell.store.brands", {
            count: engine.data.brandStoreCount,
          })}
        </button>
      ) : (
        <button
          type="button"
          className="sfx-btn sfx-store__noslug"
          onClick={() => shell.openPanel("endereco", "endereco")}
        >
          <Link2 size={16} aria-hidden="true" />
          {t("storefrontV5.shell.store.chooseAddress")}
        </button>
      )}
      <SaveSummary />
    </div>
  );
}

function AreaItem({ area }: { area: StorefrontAreaId }) {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const def = STOREFRONT_AREAS.find((item) => item.id === area)!;
  const current = shell.route.area === area && !shell.route.index;
  let state: ReactNode = null;
  if (area === "inicio") {
    const list = essentials(inputs);
    const done = list.filter((item) => item.done === true).length;
    state =
      done === list.length ? (
        <span
          className="sfx-okmark"
          title={t("storefrontV5.shell.nav.essentialsDone")}
        >
          <Check size={13} aria-hidden="true" />
          <span className="sr-only">
            {t("storefrontV5.shell.nav.essentialsDone")}
          </span>
        </span>
      ) : (
        <span
          className="sfx-count sfx-count--warn"
          title={t("storefrontV5.shell.nav.essentials", { done })}
        >
          <span aria-hidden="true">{`${done}/${list.length}`}</span>
          <span className="sr-only">
            {t("storefrontV5.shell.nav.essentials", { done })}
          </span>
        </span>
      );
  } else {
    const issues = areaIssues(area, inputs);
    if (issues.count)
      state = (
        <span
          className={`sfx-count sfx-count--${issues.tone}`}
          title={t("storefrontV5.shell.nav.issues", { count: issues.count })}
        >
          <span aria-hidden="true">{issues.count}</span>
          <span className="sr-only">
            {t("storefrontV5.shell.nav.issues", { count: issues.count })}
          </span>
        </span>
      );
  }
  return (
    <button
      type="button"
      className={`sfx-navi sfx-tone--${area}${current ? " is-on" : ""}`}
      aria-current={current ? "page" : undefined}
      onClick={() => shell.goArea(area)}
    >
      <span className="sfx-navi__ic">
        <StorefrontIcon name={def.icon} />
      </span>
      <span className="sfx-navi__t">
        {t(`storefrontV5.areas.${area}.label`)}
      </span>
      <span className="sfx-navi__state">{state}</span>
    </button>
  );
}

export function StorefrontNav({ settingsNav }: { settingsNav?: ReactNode }) {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  return (
    <nav className="sfx-nav" aria-label={t("storefrontV5.shell.nav.label")}>
      <Crumb settingsNav={settingsNav} />
      <StoreCard />
      <AreaItem area="inicio" />
      <p className="sfx-nav__label">{t("storefrontV5.shell.nav.group")}</p>
      {STOREFRONT_SETTINGS_AREAS.map((area) => (
        <AreaItem key={area} area={area} />
      ))}
      <span className="sfx-nav__sep" aria-hidden="true" />
      <AreaItem area="avancado" />
      <button
        type="button"
        className={`sfx-navi sfx-navi--index${shell.route.index ? " is-on" : ""}`}
        aria-expanded={shell.route.index}
        aria-keyshortcuts="/"
        data-sfx-action="index"
        onClick={() =>
          shell.route.index ? shell.closeIndex() : shell.openIndex()
        }
      >
        <span className="sfx-navi__ic">
          <Search size={18} aria-hidden="true" />
        </span>
        <span className="sfx-navi__t">{t("storefrontV5.shell.nav.index")}</span>
        <kbd className="sfx-kbd" aria-hidden="true">
          /
        </kbd>
      </button>
    </nav>
  );
}
