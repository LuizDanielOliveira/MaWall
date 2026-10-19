import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Cog, Search } from "lucide-react";
import { useSurfacePresence } from "../../../ui/use-surface-presence";
import { useKitShell } from "./kit-context";
import type { KitIssues } from "./kit-types";

/*
 * O TRILHO DA ABA (o `StorefrontNav` da Loja publica): migalha, cartao-resumo
 * com o estado de gravacao, os destinos e o indice. Os contadores das areas
 * so contam PROBLEMA (nunca fracao de opcional).
 */

/**
 * A MIGALHA "Configuracoes › <aba>" abre as secoes de Configuracoes (decisao
 * do dono na Loja publica, SPEC §12.4). Os botoes sao os MESMOS da navegacao
 * de Configuracoes, com o ponto de rascunho de cada secao, entregues pela
 * tela de Configuracoes — a aba nao inventa uma segunda lista. `note` e a
 * frase de quando ha rascunho em OUTRA secao: aparece no topo do menu e vira
 * um ponto na propria migalha.
 */
export function KitCrumb({
  settingsNav,
  note,
}: {
  settingsNav?: ReactNode;
  note?: string | null;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const [open, setOpen] = useState(false);
  const presence = useSurfacePresence(open);
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // O foco abre na secao em que a pessoa ESTA (ou na primeira, se a aba
    // aberta nao tem botao proprio na lista).
    const first =
      menu.current?.querySelector<HTMLElement>("button[aria-current='page']") ??
      menu.current?.querySelector<HTMLElement>("button");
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
    <div className="skit-crumb">
      <button
        ref={trigger}
        type="button"
        className="skit-crumb__button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={
          note
            ? `${t("settings.kit.crumb.open")} · ${t("settings.kit.crumb.draftElsewhere")}`
            : t("settings.kit.crumb.open")
        }
        onClick={() => setOpen((value) => !value)}
      >
        <Cog size={18} aria-hidden="true" />
        <span className="skit-crumb__text">
          <small>{t("settings.kit.crumb.root")}</small>
          <strong>
            {t(shell.def.titleKey ?? `settings.tabs.${shell.def.id}`)}
          </strong>
        </span>
        {note ? <span className="skit-crumb__dot" aria-hidden="true" /> : null}
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {presence.present && settingsNav ? (
        <div
          ref={menu}
          id={menuId}
          className="skit-crumb__menu"
          role="group"
          {...presence.props}
          aria-label={t("settings.kit.crumb.sections")}
          onClick={(event) => {
            if (!open) return;
            if (
              event.target instanceof window.Element &&
              event.target.closest("button:not(:disabled)")
            )
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (!open) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
              return;
            }
            // Setas, Home e End andam entre as secoes (Tab continua valendo).
            const step =
              event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (!step && event.key !== "Home" && event.key !== "End") return;
            const items = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                "button:not(:disabled)",
              ),
            );
            if (!items.length) return;
            const at = items.indexOf(document.activeElement as HTMLElement);
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (at + step + items.length) % items.length;
            event.preventDefault();
            items[next].focus();
          }}
        >
          {note ? <p className="skit-crumb__note">{note}</p> : null}
          {settingsNav}
        </div>
      ) : null}
    </div>
  );
}

function AreaItem({
  area,
  issues,
}: {
  area: string;
  issues: KitIssues | null;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const def = shell.def.areas.find((item) => item.id === area);
  if (!def) return null;
  const Icon = def.icon;
  const current = shell.route.area === area && !shell.route.index;
  let state: ReactNode = null;
  if (issues?.count) {
    const text = t("settings.kit.nav.issues", { count: issues.count });
    state = (
      <span className={`skit-count skit-count--${issues.tone}`} title={text}>
        <span aria-hidden="true">{issues.count}</span>
        <span className="sr-only">{text}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`skit-navi skit-tone--${def.tone ?? "brand"}${current ? " is-on" : ""}`}
      aria-current={current ? "page" : undefined}
      data-area={area}
      onClick={() => shell.goArea(area)}
    >
      <span className="skit-navi__ic" aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className="skit-navi__t">
        {t(`${shell.def.i18n}.areas.${area}.label`)}
      </span>
      <span className="skit-navi__state">{state}</span>
    </button>
  );
}

export function KitNav({
  directPanels = false,
  overview = false,
  settingsNav,
  crumbNote,
  summary,
  saveSummary,
  issues,
  hasIndex,
}: {
  directPanels?: boolean;
  overview?: boolean;
  settingsNav?: ReactNode;
  crumbNote?: string | null;
  summary?: ReactNode;
  saveSummary: ReactNode;
  issues?: (area: string) => KitIssues | null;
  hasIndex: boolean;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const [start, ...rest] = shell.def.areas;
  return (
    <nav className="skit-nav" aria-label={t("settings.kit.nav.label")}>
      <KitCrumb settingsNav={settingsNav} note={crumbNote} />
      <div className="skit-summary">
        {summary}
        {saveSummary}
      </div>
      {directPanels ? (
        <div className="skit-page-nav">
          {overview && start ? (
            <button
              type="button"
              className={`skit-navi skit-tone--brand${!shell.route.panel ? " is-on" : ""}`}
              aria-current={!shell.route.panel ? "page" : undefined}
              onClick={() => shell.goArea(start.id)}
            >
              <span className="skit-navi__ic" aria-hidden="true">
                <start.icon size={18} />
              </span>
              <span className="skit-navi__t">
                {t(`${shell.def.i18n}.areas.${start.id}.label`)}
              </span>
            </button>
          ) : null}
          {Object.values(shell.def.panels).map((panel) => {
            const Icon = panel.icon;
            const current = shell.route.panel === panel.id;
            return (
              <button
                key={panel.id}
                data-panel-link={panel.id}
                type="button"
                className={`skit-navi skit-tone--brand${current ? " is-on" : ""}`}
                aria-current={current ? "page" : undefined}
                onClick={() => shell.openPanel(panel.id)}
              >
                <span className="skit-navi__ic" aria-hidden="true">
                  <Icon size={18} />
                </span>
                <span className="skit-navi__t">
                  {t(`${shell.def.i18n}.panels.${panel.id}.title`)}
                </span>
              </button>
            );
          })}
        </div>
      ) : start ? (
        <AreaItem area={start.id} issues={issues?.(start.id) ?? null} />
      ) : null}
      {!directPanels && rest.length ? (
        <p className="skit-nav__label">{t("settings.kit.nav.group")}</p>
      ) : null}
      {!directPanels &&
        rest.map((area) => (
          <AreaItem
            key={area.id}
            area={area.id}
            issues={issues?.(area.id) ?? null}
          />
        ))}
      {hasIndex ? (
        <button
          type="button"
          className={`skit-navi skit-navi--index${shell.route.index ? " is-on" : ""}`}
          aria-expanded={shell.route.index}
          aria-keyshortcuts="/"
          onClick={() =>
            shell.route.index ? shell.closeIndex() : shell.openIndex()
          }
        >
          <span className="skit-navi__ic" aria-hidden="true">
            <Search size={18} />
          </span>
          <span className="skit-navi__t">{t("settings.kit.nav.index")}</span>
          <kbd className="skit-kbd" aria-hidden="true">
            /
          </kbd>
        </button>
      ) : null}
    </nav>
  );
}
