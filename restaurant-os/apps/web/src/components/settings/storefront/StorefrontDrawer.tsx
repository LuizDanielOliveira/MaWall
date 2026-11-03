import { useSurfacePresence } from "../../../ui/use-surface-presence";
import { useDialogExitSurface } from "../../../ui/dialog-presence-context";
import { MAIN_STORE_ID, useBrandLens } from "../../../lib/brand-lens";
import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, Eye, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { STOREFRONT_PANELS, type StorefrontPanelId } from "./areas";
import { useStorefrontEngine } from "./engine-context";
import {
  PanelHostContext,
  panelTabId,
  panelTabpanelId,
  type PanelChromeEntry,
  type PanelHost,
} from "./panel-chrome";
import { STOREFRONT_PANEL_COMPONENTS } from "./panels/registry";
import { PanelFooter } from "./PanelFooter";
import { PanelTabs } from "./PanelTabs";
import { useStorefrontShell } from "./shell-context";
import { StorefrontIcon } from "./storefront-icons";

/*
 * A GAVETA DO PAINEL (SPEC §2 e §10).
 *
 * `role="dialog"` com `aria-modal`: o foco vai para o TITULO (a pergunta do
 * dono) ao abrir, fica preso dentro enquanto ela esta aberta, Esc fecha (ou,
 * com rascunho composto, pergunta no rodape) e, ao fechar, volta para o cartao
 * que a abriu. A gaveta mora DENTRO do palco e encosta na previa: no desktop
 * ela nao cobre o celular; no celular ela vira folha cheia. Nao ha mais canto
 * a ceder: o botao flutuante da Sinapse saiu do painel (decisao do dono,
 * 03/10/2026), e a gaveta nao reserva nem esconde nada por ele.
 *
 * Os paineis ja visitados continuam montados e escondidos: o que um bloco
 * antigo guarda em memoria (um formulario de cupom pela metade) nao some ao
 * fechar a gaveta. A troca de filial ou de sessao remonta todos (a chave e a
 * identidade), como o motor sempre fez.
 */

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) =>
      !element.closest("[hidden], [inert]") &&
      element.getClientRects().length > 0,
  );
}

/**
 * Cada painel e um chunk proprio (`panels/registry.ts`): no primeiro clique,
 * se o painel ainda nao chegou, o corpo diz que esta carregando — no proprio
 * corpo, com o titulo e as abas ja na tela.
 */
function PanelLoading() {
  const { t } = useTranslation();
  return (
    <p className="sfx-pbody sfx-panel-loading" role="status">
      <LoaderCircle className="sfx-spin" size={16} aria-hidden="true" />
      {t("storefrontV5.shell.drawer.loading")}
    </p>
  );
}

function HostView({
  panel,
  host,
  visible,
}: {
  panel: StorefrontPanelId;
  host: PanelHost;
  visible: boolean;
}) {
  const { activeBrand } = useBrandLens();
  const editsBrand =
    activeBrand !== null &&
    activeBrand.id !== MAIN_STORE_ID &&
    BRAND_IDENTITY_PANELS.has(panel);
  const Panel =
    STOREFRONT_PANEL_COMPONENTS[editsBrand ? "marcas" : panel];
  return (
    <PanelHostContext.Provider value={host}>
      <div className="sfx-host" data-panel-host={panel} hidden={!visible}>
        <BrandPanelNote panel={panel} />
        <Suspense fallback={<PanelLoading />}>
          <Panel />
        </Suspense>
      </div>
    </PanelHostContext.Provider>
  );
}

/*
 * Com uma marca ativa, cada painel diz o que muda: so ela, a loja da filial ou
 * todas. Sem isso, parecer "outra conta" faria mudar o horario das tres achando
 * que mudou so o de uma.
 */
const BRAND_PANELS = new Set<StorefrontPanelId>([
  "banners",
  "stories",
  "cupons",
]);
// Dentro de uma marca, estes paineis abrem o cadastro dela. O Endereco e o mais
// grave: o painel da filial trocaria o link da loja principal achando que e o dela.
const BRAND_IDENTITY_PANELS = new Set<StorefrontPanelId>([
  "marca",
  "sobre",
  "cor",
  "endereco",
]);

function BrandPanelNote({ panel }: { panel: StorefrontPanelId }) {
  const { t } = useTranslation();
  const { activeBrand, brands } = useBrandLens();
  if (!activeBrand || panel === "marcas") return null;
  const name = activeBrand.name;
  const isMain = activeBrand.id === MAIN_STORE_ID;
  // Marca, Sobre e Cor sao da loja em que se esta: nada a avisar.
  if (BRAND_IDENTITY_PANELS.has(panel)) return null;
  return (
    <p className="sfx-brand-note">
      <span>
        {(BRAND_PANELS.has(panel) && !(isMain && panel === "cupons")) ||
        (panel === "situacao" && !isMain)
          ? t("shell.brand.panelBrand", { name })
          : t("shell.brand.panelShared", { count: brands.length })}
      </span>
    </p>
  );
}

export function StorefrontDrawer({
  mounted,
  chromes,
  publish,
  pending,
  onKeepEditing,
  onConfirmDiscard,
}: {
  mounted: StorefrontPanelId[];
  chromes: Partial<Record<StorefrontPanelId, PanelChromeEntry>>;
  publish: (panel: StorefrontPanelId, entry: PanelChromeEntry | null) => void;
  pending: null | { run: () => void };
  onKeepEditing: () => void;
  onConfirmDiscard: () => void;
}) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const activePanel = shell.route.panel;
  const presence = useSurfacePresence(Boolean(activePanel));
  const lastPanel = useRef(activePanel);
  if (activePanel) lastPanel.current = activePanel;
  const open = activePanel ?? (presence.present ? lastPanel.current : null);
  const lensActive = useBrandLens().activeBrand;
  const openEditsBrand =
    lensActive !== null &&
    lensActive.id !== MAIN_STORE_ID &&
    open !== null &&
    BRAND_IDENTITY_PANELS.has(open);
  const def = open ? STOREFRONT_PANELS[open] : null;
  const chrome = open ? chromes[open]?.ref.current : undefined;
  const tabs = def ? (chrome?.tabs ?? def.tabs) : [];
  const tab =
    def && tabs.length
      ? shell.route.tab && tabs.includes(shell.route.tab)
        ? shell.route.tab
        : tabs[0]
      : null;
  const lastTabs = useRef<Partial<Record<StorefrontPanelId, string | null>>>(
    {},
  );
  if (open) lastTabs.current[open] = tab;

  const dialog = useRef<HTMLElement | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useDialogExitSurface(dialog, !activePanel && presence.present);

  // O foco vai para a pergunta do dono quando o painel abre ou troca — a
  // menos que algo DENTRO da gaveta ja o tenha recebido nesse meio quadro
  // (a confirmacao de desligar, um campo clicado): roubar o foco dali faria o
  // teclado e o leitor de tela pularem para o titulo no meio do gesto.
  useEffect(() => {
    if (!activePanel) return;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== title.current &&
        dialog.current?.contains(active)
      )
        return;
      title.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activePanel]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!activePanel) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (pending) onKeepEditing();
      else shell.closePanel();
      return;
    }
    if (event.key !== "Tab" || !dialog.current) return;
    const list = focusables(dialog.current);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const { setTab } = shell;
  const hosts = useMemo(
    () =>
      mounted.map((panel) => {
        const active = panel === activePanel;
        const host: PanelHost = {
          panel,
          active,
          tab: active ? tab : (lastTabs.current[panel] ?? null),
          setTab: active ? setTab : () => undefined,
          publish,
        };
        return host;
      }),
    [mounted, activePanel, tab, setTab, publish],
  );

  const heading = chrome?.heading ?? null;
  return (
    <>
      {presence.present ? (
        <div
          className="sfx-scrim"
          data-dialog-exit={!activePanel ? "" : undefined}
          aria-hidden="true"
          onClick={() => shell.closePanel()}
        />
      ) : null}
      <section
        ref={dialog}
        className={`sfx-drawer${def ? ` sfx-tone--${def.area}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sfx-panel-title"
        {...presence.props}
        data-dialog-exit={!activePanel && presence.present ? "" : undefined}
        hidden={!presence.present}
        data-panel={open ?? undefined}
        data-tab={tab ?? undefined}
        onKeyDown={onKeyDown}
      >
        {def && open ? (
          <header className="sfx-drawer__head">
            <span className="sfx-drawer__ic">
              <StorefrontIcon name={def.icon} />
            </span>
            <div className="sfx-drawer__ttl">
              {heading?.back ? (
                <button
                  type="button"
                  className="sfx-drawer__back"
                  onClick={() =>
                    chromes[open]?.ref.current.heading?.back?.onBack()
                  }
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  {heading.back.label}
                </button>
              ) : (
                <span className="sfx-drawer__kicker">
                  {lensActive
                    ? `${lensActive.name} · ${t(`storefrontV5.panels.${open}.title`)}`
                    : t(`storefrontV5.panels.${open}.title`)}
                </span>
              )}
              <h3 id="sfx-panel-title" ref={title} tabIndex={-1}>
                {heading?.title ?? t(`storefrontV5.panels.${open}.question`)}
              </h3>
              <p className="sfx-drawer__where">
                <Eye size={14} aria-hidden="true" />
                {t("storefrontV5.shell.drawer.where", {
                  where: t(`storefrontV5.panels.${open}.where`),
                })}
              </p>
            </div>
            <button
              type="button"
              className="sfx-btn sfx-btn--icon sfx-btn--ghost sfx-drawer__close"
              aria-label={t("storefrontV5.shell.drawer.close")}
              onClick={() => shell.closePanel()}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>
        ) : null}
        {def && open && tabs.length > 1 && tab && !openEditsBrand ? (
          <PanelTabs
            label={t("storefrontV5.shell.drawer.tabs", {
              title: t(`storefrontV5.panels.${open}.title`),
            })}
            active={tab}
            onChange={(next) => shell.setTab(next)}
            tabs={tabs.map((id) => ({
              id,
              tabId: panelTabId(open, id),
              controls: panelTabpanelId(open, id),
              label: (
                <>
                  <span className="sfx-tabs__long">
                    {t(`storefrontV5.panels.${open}.tabs.${id}`)}
                  </span>
                  <span className="sfx-tabs__short" aria-hidden="true">
                    {t(`storefrontV5.panels.${open}.tabsShort.${id}`)}
                  </span>
                </>
              ),
            }))}
          />
        ) : null}
        {open && engine.failure && !engine.failureOwned ? (
          <p className="sfx-failure sfx-drawer__failure" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            {engine.failure}
          </p>
        ) : null}
        <div className="sfx-drawer__body">
          {engine.transitionBlocked
            ? null
            : hosts.map((host) => (
                <HostView
                  key={`${engine.saveIdentity}:${host.panel}`}
                  panel={host.panel}
                  host={host}
                  visible={host.panel === open}
                />
              ))}
        </div>
        {def && open ? (
          <PanelFooter
            panel={open}
            tab={tab}
            chrome={chrome}
            pending={Boolean(pending)}
            onKeepEditing={onKeepEditing}
            onConfirmDiscard={onConfirmDiscard}
            readChrome={() => chromes[open]?.ref.current}
          />
        ) : null}
      </section>
    </>
  );
}
