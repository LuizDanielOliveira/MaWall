import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  type ComponentType,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Eye, X } from "lucide-react";
import { useSurfacePresence } from "../../../ui/use-surface-presence";
import { RemoteDataBoundary } from "../../remote-data/RemoteDataBoundary";
import {
  KitPanelHostContext,
  useKitShell,
  type KitChromeEntry,
  type KitPanelHost,
} from "./kit-context";
import { trapTab } from "./kit-dom";
import { KitFooter } from "./KitFooter";
import { KitTabs } from "./KitTabs";
import {
  kitRemoteCovers,
  kitTabId,
  kitTabpanelId,
  type KitRemote,
} from "./kit-types";

/*
 * A GAVETA DO PAINEL (a `StorefrontDrawer` da Loja publica).
 *
 * `role="dialog"` com `aria-modal`: o foco vai para o TITULO (a pergunta do
 * dono) ao abrir, fica preso dentro enquanto ela esta aberta, Esc fecha (ou,
 * com rascunho composto, pergunta no rodape) e, ao fechar, volta para o
 * cartao que a abriu. No desktop ela mora dentro do palco e encosta na previa
 * (nunca a cobre); no celular vira folha cheia.
 *
 * Os paineis ja visitados continuam montados e escondidos: o que um editor
 * guarda em memoria nao some ao fechar a gaveta.
 */
// O painel escondido nao redesenha quando OUTRO abre ou fecha: so muda
// quando ele mesmo fica ativo, troca de aba ou troca de componente.
const HostView = memo(
  function HostView({
    panel,
    host,
    visible,
    Panel,
  }: {
    panel: string;
    host: KitPanelHost;
    visible: boolean;
    Panel: ComponentType | undefined;
  }) {
    return (
      <KitPanelHostContext.Provider value={host}>
        <div className="skit-host" data-panel-host={panel} hidden={!visible}>
          {Panel ? <Panel /> : null}
        </div>
      </KitPanelHostContext.Provider>
    );
  },
  (before, after) =>
    before.panel === after.panel &&
    before.Panel === after.Panel &&
    before.visible === after.visible &&
    before.host.active === after.host.active &&
    before.host.tab === after.host.tab &&
    before.host.publish === after.host.publish &&
    (!after.host.active || before.host.setTab === after.host.setTab),
);

export function KitDrawer({
  inline = false,
  mounted,
  chromes,
  publish,
  pending,
  onKeepEditing,
  onConfirmDiscard,
  remote,
  holdTitleFocus,
  onShowPreview,
}: {
  inline?: boolean;
  mounted: string[];
  chromes: Partial<Record<string, KitChromeEntry>>;
  publish: (panel: string, entry: KitChromeEntry | null) => void;
  pending: null | { run: () => void };
  onKeepEditing: () => void;
  onConfirmDiscard: () => void;
  /** A leitura de que o painel aberto depende (a casca entrega). */
  remote?: KitRemote | null;
  /**
   * A casca esta retomando o lugar depois de uma remontagem e vai devolver o
   * foco ao controle que a pessoa usou: nesta primeira abertura a gaveta nao
   * leva o foco para o titulo.
   */
  holdTitleFocus?: boolean;
  onShowPreview?: () => void;
}) {
  const { t } = useTranslation();
  const Heading = inline ? "h2" : "h3";
  const shell = useKitShell();
  const { def } = shell;
  const routePanel = shell.route.panel;
  const presence = useSurfacePresence(Boolean(routePanel));
  const previousRoute = useRef(shell.route);
  if (routePanel) previousRoute.current = shell.route;
  // Logical close releases focus and editors immediately. Retain only an
  // inert visual for the house exit duration, cancelling it on rapid reopen.
  const visibleRoute = routePanel ? shell.route : previousRoute.current;
  const open = presence.present ? visibleRoute.panel : null;
  const panel = open ? def.panels[open] : null;
  const area = panel ? def.areas.find((item) => item.id === panel.area) : null;
  const chrome = open ? chromes[open]?.ref.current : undefined;
  const tabs = panel ? (chrome?.tabs ?? panel.tabs) : [];
  const tab =
    panel && tabs.length
      ? visibleRoute.tab && tabs.includes(visibleRoute.tab)
        ? visibleRoute.tab
        : tabs[0]
      : null;
  const lastTabs = useRef<Partial<Record<string, string | null>>>({});
  if (open) lastTabs.current[open] = tab;

  const dialog = useRef<HTMLElement | null>(null);
  const title = useRef<HTMLHeadingElement>(null);

  // O foco vai para a pergunta do dono quando o painel abre ou troca — a
  // menos que algo DENTRO da gaveta ja o tenha recebido nesse meio quadro.
  const held = useRef(Boolean(holdTitleFocus));
  useEffect(() => {
    if (!routePanel) return;
    if (held.current) {
      held.current = false;
      return;
    }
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
  }, [routePanel]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (inline) return;
    if (!routePanel) return;
    // Eventos de um modal portaled pertencem a ele, mesmo que o React os
    // propague pela arvore desta gaveta. Nao roubar Esc nem o ciclo de Tab.
    if (
      event.target instanceof HTMLElement &&
      (!dialog.current?.contains(event.target) ||
        event.target.closest('[role="dialog"], [role="alertdialog"]') !==
          dialog.current)
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      // Uma pergunta aberta num campo ("Trocar a moeda?") responde ao Esc
      // antes da gaveta, de onde quer que o foco esteja: Esc = manter.
      const keep = dialog.current?.querySelector<HTMLElement>(
        ".skit-host:not([hidden]) [data-kit-keep]",
      );
      if (pending) onKeepEditing();
      else if (keep) keep.click();
      else shell.closePanel();
      return;
    }
    trapTab(event, dialog.current);
  }

  /*
   * A GAVETA APARECE NO PROXIMO QUADRO; O CORPO, NO SEGUINTE. O clique mostra
   * primeiro a casca (a pergunta do dono, as abas, o rodape) e so depois
   * desenha o conteudo do painel — o layout do corpo era o que levava o
   * primeiro "abrir painel" a 112-176 ms no Mac Intel emulado (CPU 4x), com
   * teto de 100. Num computador comum a diferenca e um quadro. Entre um e
   * outro o corpo fica vazio, nunca com o painel anterior.
   */
  const shown = useDeferredValue(routePanel);
  const { setTab } = shell;
  const hosts = useMemo(
    () =>
      mounted.map((id) => {
        const active = id === routePanel && id === shown;
        const host: KitPanelHost = {
          panel: id,
          active,
          tab: active ? tab : (lastTabs.current[id] ?? null),
          setTab: active ? setTab : () => undefined,
          publish,
        };
        return host;
      }),
    [mounted, routePanel, shown, tab, setTab, publish],
  );

  const heading = chrome?.heading ?? null;
  const Icon = panel?.icon;
  const titleId = `skit-${def.id}-panel-title`;
  return (
    <>
      {!inline && presence.present ? (
        <div
          className="skit-scrim"
          aria-hidden="true"
          inert={!routePanel || undefined}
          data-motion-state={presence.props["data-motion-state"]}
          onClick={() => shell.closePanel()}
        />
      ) : null}
      <section
        ref={dialog}
        className={`${inline ? "skit-editor" : "skit-drawer"}${area ? ` skit-tone--${area.tone ?? "brand"}` : ""}`}
        role={inline ? "region" : "dialog"}
        aria-modal={!inline && routePanel ? true : undefined}
        aria-labelledby={titleId}
        hidden={!presence.present}
        {...presence.props}
        data-panel={open ?? undefined}
        data-tab={tab ?? undefined}
        onKeyDown={onKeyDown}
      >
        {panel && open && inline && def.moduleHeading ? (
          <h2 className="sr-only" id={titleId} ref={title} tabIndex={-1}>
            {heading?.title ?? t(`${def.i18n}.panels.${open}.title`)}
          </h2>
        ) : panel && open && Icon ? (
          <header className="skit-drawer__head">
            <span className="skit-drawer__ic" aria-hidden="true">
              <Icon size={20} />
            </span>
            <div className="skit-drawer__ttl">
              {heading?.back ? (
                <button
                  type="button"
                  className="skit-drawer__back"
                  onClick={() =>
                    chromes[open]?.ref.current.heading?.back?.onBack()
                  }
                >
                  <ChevronDown
                    size={16}
                    className="skit-ic-back"
                    aria-hidden="true"
                  />
                  {heading.back.label}
                </button>
              ) : (
                <span className="skit-drawer__kicker">
                  {t(`${def.i18n}.panels.${open}.title`)}
                </span>
              )}
              <Heading
                className="skit-drawer__title"
                id={titleId}
                ref={title}
                tabIndex={-1}
              >
                {heading?.title ?? t(`${def.i18n}.panels.${open}.question`)}
              </Heading>
              <p className="skit-drawer__where">
                <Eye size={14} aria-hidden="true" />
                {inline
                  ? t(`${def.i18n}.panels.${open}.where`)
                  : t("settings.kit.drawer.where", {
                      where: t(`${def.i18n}.panels.${open}.where`),
                    })}
              </p>
            </div>
            {inline && onShowPreview && (
              <button
                type="button"
                className="skit-btn skit-page-preview-button"
                aria-label={t("settings.kit.preview.show")}
                onClick={onShowPreview}
              >
                <Eye size={18} aria-hidden="true" />
                <span>{t("settings.kit.preview.show")}</span>
              </button>
            )}
            {!inline && (
              <button
                type="button"
                className="skit-btn skit-btn--icon skit-btn--ghost"
                aria-label={t("settings.kit.drawer.close")}
                onClick={() => shell.closePanel()}
              >
                <X size={20} aria-hidden="true" />
              </button>
            )}
          </header>
        ) : null}
        {panel && open && tabs.length > 1 && tab ? (
          <KitTabs
            label={t("settings.kit.drawer.tabs", {
              title: t(`${def.i18n}.panels.${open}.title`),
            })}
            active={tab}
            onChange={(next) => shell.setTab(next)}
            tabs={tabs.map((id) => ({
              id,
              tabId: kitTabId(def.id, open, id),
              controls: kitTabpanelId(def.id, open, id),
              label: (
                <>
                  <span className="skit-tabs__long">
                    {t(`${def.i18n}.panels.${open}.tabs.${id}`)}
                  </span>
                  <span className="skit-tabs__short" aria-hidden="true">
                    {t(`${def.i18n}.panels.${open}.tabsShort.${id}`)}
                  </span>
                </>
              ),
            }))}
          />
        ) : null}
        <div className="skit-drawer__body">
          {/*
            A leitura de que este painel depende nao esta em dia: a gaveta diz
            (carregando, falhou com "tentar", velha, sem rede) em vez de abrir
            em branco ou travada sem explicar. Os paineis continuam montados
            embaixo — o que um editor guarda em memoria nao some.
          */}
          {remote &&
          open &&
          kitRemoteCovers(remote, { panel: open }) &&
          remote.state !== "ready" &&
          remote.state !== "ready-empty" ? (
            <div className="skit-drawer__remote">
              <RemoteDataBoundary
                state={remote.state}
                updatedAt={remote.updatedAt}
                surface={remote.surface}
                onRetry={remote.onRetry}
                blockInteractionWhenStale
              >
                {null}
              </RemoteDataBoundary>
            </div>
          ) : null}
          {hosts.map((host) => (
            <HostView
              key={host.panel}
              panel={host.panel}
              host={host}
              visible={
                host.panel === open && (host.panel === shown || !routePanel)
              }
              Panel={def.panelComponents[host.panel]}
            />
          ))}
        </div>
        {panel && open ? (
          <KitFooter
            inline={inline}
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
