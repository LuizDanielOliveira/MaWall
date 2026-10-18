import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Eye, X } from "lucide-react";
import { useSurfacePresence } from "../../../ui/use-surface-presence";
import { useDialogLifecycle } from "../../../ui/dialog-lifecycle";
import { isRemoteAuthorityKnown } from "../../../lib/remote-data-state";
import { RemoteDataBoundary } from "../../remote-data/RemoteDataBoundary";
import "./settings-kit.css";
import "./settings-motion.css";
import "./settings-page.css";
import {
  KitShellContext,
  useKitShell,
  type KitChromeEntry,
  type KitShellApi,
} from "./kit-context";
import {
  KIT_MOBILE_QUERY,
  isEditable,
  trapTab,
  useMediaQuery,
  usePreviewDock,
  useShellHeight,
} from "./kit-dom";
import { KitDrawer } from "./KitDrawer";
import type { KitIndexEntry } from "./kit-index";
import { KitMobile } from "./KitMobile";
import { KitNav } from "./KitNav";
import { KitSaveSummary } from "./kit-fields";
import {
  kitFindFocus,
  kitFocusMarkOf,
  kitShouldResume,
  kitTabMemory,
  type KitFocusMark,
} from "./kit-session";
import {
  kitRemoteCovers,
  kitResolveTab,
  type KitIssues,
  type KitRemote,
  type KitRoute,
  type KitSaveState,
  type KitTabDef,
} from "./kit-types";

/*
 * O indice "Todas as configuracoes" chega por import() so quando abre: a aba
 * pequena (Geral) nem o tem, e a rota de Configuracoes mora perto do teto de
 * 400 KiB de script.
 */
const KitIndex = lazy(() =>
  import("./KitIndex").then((module) => ({ default: module.KitIndex })),
);

/*
 * A CASCA DE UMA ABA DE CONFIGURACOES (a `StorefrontShell` da Loja publica,
 * sem o motor nem o registro dela).
 *
 * Grade trilho · palco · previa (opcional), a rota interna da aba (area,
 * painel, aba do painel, indice), a saida GUARDADA pelo rascunho composto
 * (fechar, trocar de painel ou de area com um objeto nao salvo pergunta no
 * rodape, nunca num modal), o foco devolvido ao cartao que abriu o painel e a
 * altura medida da aba (o quadro divide a altura que existe; a pagina nao
 * rola no desktop).
 *
 * Quem usa so DECLARA (`KitTabDef`) e entrega o que e da aba: o cartao-resumo
 * do trilho, o estado de gravacao, a previa, o heroi do celular e o valor de
 * cada painel no celular.
 *
 * DUAS COISAS SAO DA CASCA, E NAO DE CADA ABA (verificacao de 11/10/2026):
 *  - O LUGAR. Rota, paineis montados e foco moram na memoria da aba, fora da
 *    arvore (`kit-session`): trocar a regiao da filial remonta o app inteiro,
 *    e a casca volta onde estava — mesmo painel aberto, foco no controle que
 *    a pessoa usou — em vez de cair no Inicio com o foco em <body>.
 *  - A LEITURA. A aba entrega `remote` e a casca desenha a fronteira
 *    (carregando, falhou com "tentar", velha, sem rede) no quadro, no Inicio
 *    do celular e no topo da gaveta; e o resumo nunca diz "Tudo salvo" sem
 *    leitura confirmada.
 */
export type KitShellProps = {
  def: KitTabDef;
  /** Full settings modules are pages; focused General editors keep the board. */
  layout?: "board" | "page";
  /** A useful overview remains the starting point for branch rule groups. */
  pageOverview?: boolean;
  /**
   * A identidade da sessao (a mesma do rascunho de Configuracoes): com ela a
   * casca retoma o lugar depois de uma remontagem. Sem ela (teste), cada
   * montagem comeca do zero.
   */
  sessionScope?: string | null;
  /** A leitura remota de que a aba depende; a casca desenha os estados. */
  remote?: KitRemote | null;
  /** Os botoes das secoes de Configuracoes, para a migalha. */
  settingsNav?: ReactNode;
  /** Ha rascunho em OUTRA secao: a frase do menu da migalha. */
  crumbNote?: string | null;
  /** O corpo do cartao-resumo do trilho (acima do estado de gravacao). */
  summary?: ReactNode;
  saveState?: KitSaveState;
  savedAt?: number | null;
  failure?: string | null;
  issues?: (area: string) => KitIssues | null;
  /** Coluna "Como aparece" (folha no tablet e no celular). */
  preview?: ReactNode;
  previewDraft?: boolean;
  previewDraftForPanel?: (panel: string | null) => boolean;
  previewKind?: "example" | "current";
  /** O heroi do Inicio no celular. */
  mobileHero?: ReactNode;
  /** O valor atual de cada painel nas linhas do celular. */
  panelValue?: (panel: string) => ReactNode;
  /** Faixas de estado acima do quadro (falha de leitura, so leitura). */
  notes?: ReactNode;
  /** Selo a direita do cabecalho da area. */
  headPill?: ReactNode;
  /** Entradas do indice "Todas as configuracoes" (abas grandes). */
  index?: readonly KitIndexEntry[];
  /**
   * Paineis leves que montam ESCONDIDOS quando a aba fica ociosa: o primeiro
   * toque num cartao so mostra a gaveta, em vez de montar o painel no clique
   * (Mac Intel do dono: clique ate o proximo quadro em 100 ms). So para painel
   * sem custo de montagem — nunca um mapa.
   */
  prewarm?: readonly string[];
};

export function KitShell(props: KitShellProps) {
  const { t } = useTranslation();
  const { def } = props;
  const page = props.layout === "page";
  const host = useRef<HTMLDivElement>(null);
  useShellHeight(host, "--skit-height");
  const mobile = useMediaQuery(KIT_MOBILE_QUERY);
  // Selecting a late item in the mobile section menu can scroll the document.
  // A newly opened page starts at its own beginning, rather than inheriting it.
  useLayoutEffect(() => {
    if (page && mobile && window.scrollY > 0)
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [def.id, mobile, page]);
  const previewDocked = usePreviewDock(host, page && Boolean(props.preview));
  const previewSheet = page && (!previewDocked || mobile);
  const startArea = def.areas[0]?.id ?? "";
  const memory = useMemo(
    () => kitTabMemory(props.sessionScope, def.id),
    [props.sessionScope, def.id],
  );
  // Decidido UMA vez, na montagem: a casca saiu da tela ha pouco (remontagem)
  // ou a pessoa esta chegando agora?
  const [resume] = useState(() => kitShouldResume(memory, Date.now()));
  const [route, setRoute] = useState<KitRoute>(() => {
    const panel =
      page && !props.pageOverview
        ? (Object.values(def.panels).find((item) => item.area === startArea)
            ?.id ?? null)
        : null;
    const start = {
      area: startArea,
      panel,
      tab: panel ? kitResolveTab(def, panel, null) : null,
      index: false,
    };
    const before = resume ? memory.route : null;
    // O registro pode ter mudado no meio (uma permissao): so volta ao que
    // ainda existe.
    if (!before || !def.areas.some((area) => area.id === before.area))
      return start;
    if (before.panel && !def.panels[before.panel])
      return { ...start, area: before.area };
    if (page && !props.pageOverview && !before.panel) {
      const panel =
        Object.values(def.panels).find((item) => item.area === before.area)
          ?.id ?? start.panel;
      return {
        ...before,
        panel,
        tab: panel ? kitResolveTab(def, panel, null) : null,
        index: false,
      };
    }
    return { ...before, index: false };
  });
  const previewDraft = props.previewDraftForPanel
    ? props.previewDraftForPanel(route.panel)
    : Boolean(props.previewDraft);
  // Paineis ja abertos ficam montados (escondidos): fechar a gaveta nunca
  // apaga o que um editor guarda em memoria.
  const [mounted, setMounted] = useState<string[]>(() => {
    const before = resume ? memory.mounted.filter((id) => def.panels[id]) : [];
    const open = route.panel;
    return open && def.panels[open] && !before.includes(open)
      ? [...before, open]
      : before;
  });
  const lastTabs = useRef<Partial<Record<string, string>>>(
    resume ? { ...memory.lastTabs } : {},
  );
  // Retomando com um painel aberto, quem decide o foco e a retomada (abaixo),
  // e nao a abertura da gaveta.
  const [holdTitleFocus] = useState(() => resume && Boolean(route.panel));

  // Com a casca na tela, a memoria acompanha cada passo.
  useEffect(() => {
    memory.route = route;
    memory.mounted = mounted;
    memory.lastTabs = lastTabs.current;
  }, [memory, route, mounted]);
  // Ao sair da tela: a hora (para o prazo da retomada) e o controle que tinha
  // o foco. `useLayoutEffect` porque a limpeza dele roda com o DOM ainda no
  // lugar — numa limpeza de `useEffect` o foco ja teria ido para <body>.
  useLayoutEffect(() => {
    memory.leftAt = null;
    const node = host.current;
    return () => {
      memory.leftAt = Date.now();
      memory.focus = kitFocusMarkOf(node, document.activeElement);
    };
  }, [memory]);
  // Retomada: o foco volta para o controle que a pessoa usou. A marca e lida
  // AQUI (e nao no render): numa remontagem por `key` a casca anterior so a
  // grava ao desmontar, no mesmo commit em que esta monta. O corpo do painel
  // chega um quadro depois da gaveta, entao procura por alguns quadros; se o
  // controle nao existe mais, o foco fica na pergunta do painel.
  const resuming = useRef<{ mark: KitFocusMark | null; done: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!resume) return;
    // A marca e lida uma vez e guardada: em desenvolvimento o StrictMode roda
    // os efeitos duas vezes, e a segunda passada tem de continuar a busca.
    if (!resuming.current) {
      resuming.current = { mark: memory.focus, done: false };
      memory.focus = null;
    }
    const state = resuming.current;
    if (state.done) return;
    const { mark } = state;
    const title = () =>
      host.current?.querySelector<HTMLElement>(
        "[role='dialog']:not([hidden]) h3",
      );
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const target = mark ? kitFindFocus(host.current, mark) : null;
      if (target) {
        state.done = true;
        target.focus({ preventScroll: true });
        return;
      }
      tries += 1;
      if (mark && tries < 60) {
        frame = window.requestAnimationFrame(attempt);
        return;
      }
      state.done = true;
      title()?.focus({ preventScroll: true });
    };
    frame = window.requestAnimationFrame(attempt);
    return () => window.cancelAnimationFrame(frame);
  }, [memory, resume]);
  const [chromes, setChromes] = useState<
    Partial<Record<string, KitChromeEntry>>
  >({});
  const [pending, setPending] = useState<null | { run: () => void }>(null);
  const opener = useRef<HTMLElement | null>(null);
  const indexOpener = useRef<HTMLElement | null>(null);
  const previewOpener = useRef<HTMLElement | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Uma permissao pode mudar com a tela aberta: a area que sumiu do registro
  // volta para o comeco, e o painel dela fecha.
  const known =
    def.areas.some((area) => area.id === route.area) &&
    (!route.panel || Boolean(def.panels[route.panel]));
  useEffect(() => {
    if (!known) {
      const panel =
        page && !props.pageOverview
          ? (Object.values(def.panels).find((item) => item.area === startArea)
              ?.id ?? null)
          : null;
      if (panel)
        setMounted((current) =>
          current.includes(panel) ? current : [...current, panel],
        );
      setRoute({
        area: startArea,
        panel,
        tab: panel ? kitResolveTab(def, panel, null) : null,
        index: false,
      });
    }
  }, [known, startArea, page, def, props.pageOverview]);

  const prewarm = props.prewarm;
  useEffect(() => {
    if (!prewarm?.length) return;
    const run = () =>
      startTransition(() =>
        setMounted((current) => {
          const missing = prewarm.filter(
            (id) => def.panels[id] && !current.includes(id),
          );
          return missing.length ? [...current, ...missing] : current;
        }),
      );
    const idle = window.requestIdleCallback?.bind(window);
    if (idle) {
      const handle = idle(run, { timeout: 3000 });
      return () => window.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(run, 1200);
    return () => window.clearTimeout(timer);
  }, [def, prewarm]);

  const publish = useCallback(
    (panel: string, entry: KitChromeEntry | null) =>
      setChromes((current) => {
        const before = current[panel];
        if (
          (before === undefined && entry === null) ||
          (before &&
            entry &&
            before.ref === entry.ref &&
            before.signature === entry.signature)
        )
          return current;
        const next = { ...current };
        if (entry) next[panel] = entry;
        else delete next[panel];
        return next;
      }),
    [],
  );

  const openFooter = route.panel
    ? chromes[route.panel]?.ref.current.footer
    : undefined;
  const openDirty = openFooter?.mode === "draft" && openFooter.dirty;

  /** Toda saida do painel aberto passa por aqui. */
  const guarded = useCallback(
    (run: () => void) => {
      if (openDirty) {
        setPending({ run });
        return;
      }
      run();
    },
    [openDirty],
  );

  const restoreFocus = useCallback((panel: string | null) => {
    const target = opener.current;
    opener.current = null;
    window.requestAnimationFrame(() => {
      if (target?.isConnected && target.getClientRects().length) {
        target.focus({ preventScroll: true });
        return;
      }
      if (!panel) return;
      document
        .querySelector<HTMLElement>(`[data-card="${panel}"] .skit-card__open`)
        ?.focus({ preventScroll: true });
    });
  }, []);

  // Trocar de area remonta o quadro: numa transicao o navegador pinta e
  // responde no meio (licao do Mac Intel na Loja publica, 04/10/2026).
  const goArea = useCallback(
    (area: string) =>
      guarded(() => {
        const closing = route.panel;
        const panel =
          page && !props.pageOverview
            ? (Object.values(def.panels).find((item) => item.area === area)
                ?.id ?? null)
            : null;
        startTransition(() => {
          setPending(null);
          if (panel)
            setMounted((current) =>
              current.includes(panel) ? current : [...current, panel],
            );
          setRoute({
            area,
            panel,
            tab: panel
              ? kitResolveTab(def, panel, lastTabs.current[panel])
              : null,
            index: false,
          });
        });
        if (closing) opener.current = null;
      }),
    [guarded, route.panel, page, def, props.pageOverview],
  );

  const openPanel = useCallback(
    (panel: string, tab?: string | null) => {
      if (!def.panels[panel]) return;
      setPreviewOpen(false);
      if (route.panel === panel) {
        const next = kitResolveTab(def, panel, tab ?? route.tab);
        if (next) lastTabs.current[panel] = next;
        setRoute((current) => ({ ...current, tab: next, index: false }));
        return;
      }
      guarded(() => {
        setPending(null);
        if (!route.panel) {
          const active = document.activeElement;
          opener.current =
            active instanceof HTMLElement && active !== document.body
              ? active
              : null;
        }
        const next = kitResolveTab(def, panel, tab ?? lastTabs.current[panel]);
        if (next) lastTabs.current[panel] = next;
        setMounted((current) =>
          current.includes(panel) ? current : [...current, panel],
        );
        setRoute({
          area: def.panels[panel].area,
          panel,
          tab: next,
          index: false,
        });
      });
    },
    [def, guarded, route.panel, route.tab],
  );

  const closePanel = useCallback(() => {
    if (page && !props.pageOverview) return;
    const closing = route.panel;
    if (!closing) return;
    guarded(() => {
      setPending(null);
      setRoute((current) => ({ ...current, panel: null, tab: null }));
      restoreFocus(closing);
    });
  }, [guarded, restoreFocus, route.panel, page, props.pageOverview]);

  const setTab = useCallback(
    (tab: string) => {
      if (!route.panel) return;
      lastTabs.current[route.panel] = tab;
      setRoute((current) => ({ ...current, tab }));
    },
    [route.panel],
  );

  const hasIndex = Boolean(props.index?.length);
  const openIndex = useCallback(
    () =>
      guarded(() => {
        const active = document.activeElement;
        if (!route.index)
          indexOpener.current = active instanceof HTMLElement ? active : null;
        setPending(null);
        setRoute((current) => ({
          ...current,
          panel: null,
          tab: null,
          index: true,
        }));
      }),
    [guarded, route.index],
  );
  const closeIndex = useCallback(() => {
    setRoute((current) => ({ ...current, index: false }));
    const target = indexOpener.current;
    indexOpener.current = null;
    window.requestAnimationFrame(() => {
      if (
        target?.isConnected &&
        target.getClientRects().length &&
        !target.closest("[inert]")
      ) {
        target.focus({ preventScroll: true });
      } else {
        host.current
          ?.querySelector<HTMLElement>(".skit-navi--index")
          ?.focus({ preventScroll: true });
      }
    });
  }, []);

  // "/" abre o indice (quando a aba tem um) de qualquer lugar que nao seja um
  // campo — e so ele: o ouvinte mora em `document`, que a bolha alcanca antes
  // da paleta do app em `window`, e para a propagacao (mesma cessao da Loja
  // publica, `a-barra-tem-um-dono-so.contract.test.mjs`).
  useEffect(() => {
    if (!hasIndex) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey)
        return;
      if (isEditable(event.target)) return;
      if (!host.current?.isConnected) return;
      event.preventDefault();
      event.stopPropagation();
      openIndex();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasIndex, openIndex]);

  const compositeDraft = Object.values(chromes).some((entry) => {
    const footer = entry?.ref.current.footer;
    return footer?.mode === "draft" && footer.dirty;
  });

  const shell: KitShellApi = useMemo(
    () => ({
      def,
      route,
      goArea,
      openPanel,
      closePanel,
      setTab,
      openIndex,
      closeIndex,
      mobile,
      compositeDraft,
      inlinePanels: page,
    }),
    [
      def,
      route,
      goArea,
      openPanel,
      closePanel,
      setTab,
      openIndex,
      closeIndex,
      mobile,
      compositeDraft,
      page,
    ],
  );

  /*
   * O RESUMO NAO AFIRMA O QUE NAO LEU. "Tudo salvo" (ou "Nada alterado") so
   * vale com a leitura confirmada: carregando, diz que carrega; falhou, velha
   * ou sem rede, diz que nao conferiu. Gravando, erro e rascunho continuam
   * mandando — sao fatos desta tela, nao do servidor.
   */
  const remote = props.remote ?? null;
  let summaryState: KitSaveState | undefined =
    compositeDraft && props.saveState === "saved" ? "draft" : props.saveState;
  if (remote && (summaryState === "saved" || summaryState === "idle")) {
    if (remote.state === "initial-loading") summaryState = "loading";
    else if (!isRemoteAuthorityKnown(remote.state)) summaryState = "unread";
  }
  const saveSummary = summaryState ? (
    <KitSaveSummary
      state={summaryState}
      savedAt={props.savedAt}
      failure={props.failure}
    />
  ) : null;
  const showPreview = props.preview
    ? () => {
        const active = document.activeElement;
        previewOpener.current = active instanceof HTMLElement ? active : null;
        setPreviewOpen(true);
      }
    : undefined;
  const closePreview = () => {
    setPreviewOpen(false);
    const target = previewOpener.current;
    previewOpener.current = null;
    window.requestAnimationFrame(() => {
      if (
        target?.isConnected &&
        target.getClientRects().length &&
        !target.closest("[inert]")
      ) {
        target.focus({ preventScroll: true });
      }
    });
  };
  return (
    <KitShellContext.Provider value={shell}>
      <div
        ref={host}
        className="skit-shell"
        data-kit-tab={def.id}
        data-layout={page ? "page" : "board"}
        data-area={route.area}
        data-panel-open={route.panel ? "true" : "false"}
        data-index-open={route.index ? "true" : "false"}
        data-mobile={mobile ? "true" : "false"}
        data-preview={props.preview ? "true" : "false"}
        data-preview-open={previewOpen ? "true" : "false"}
        data-preview-placement={page && props.preview ? (previewSheet ? "sheet" : "docked") : undefined}
      >
        {mobile && !page ? (
          <KitMobile
            settingsNav={props.settingsNav}
            crumbNote={props.crumbNote}
            saveSummary={saveSummary}
            hero={props.mobileHero}
            issues={props.issues}
            panelValue={props.panelValue}
            onShowPreview={showPreview}
            hasIndex={hasIndex}
            notes={props.notes}
            remote={remote}
          />
        ) : (
          <KitNav
            directPanels={page}
            overview={props.pageOverview}
            settingsNav={props.settingsNav}
            crumbNote={props.crumbNote}
            summary={props.summary}
            saveSummary={saveSummary}
            issues={props.issues}
            hasIndex={hasIndex}
          />
        )}
        <KitStage
          page={page}
          mounted={mounted}
          chromes={chromes}
          publish={publish}
          pending={pending}
          onKeepEditing={() => setPending(null)}
          onConfirmDiscard={() => {
            const action = pending;
            const footer = route.panel
              ? chromes[route.panel]?.ref.current.footer
              : undefined;
            if (footer?.mode === "draft") footer.onDiscard();
            setPending(null);
            action?.run();
          }}
          onShowPreview={page && !previewSheet ? undefined : showPreview}
          notes={props.notes}
          headPill={props.headPill}
          index={props.index}
          remote={remote}
          holdTitleFocus={holdTitleFocus}
        />
        {props.preview && page && !previewSheet ? (
          <aside
            className="skit-page-preview"
            aria-label={t("settings.kit.preview.title")}
          >
            <h2>{t("settings.kit.preview.title")}</h2>
            <span className="skit-pill">
              {t(
                `settings.kit.preview.${previewDraft ? "draft" : (props.previewKind ?? "current")}`,
              )}
            </span>
            {props.preview}
          </aside>
        ) : props.preview ? (
          <KitPreview
            modal={page ? previewSheet : undefined}
            open={previewOpen}
            draft={previewDraft}
            kind={props.previewKind ?? "example"}
            onClose={closePreview}
          >
            {props.preview}
          </KitPreview>
        ) : null}
      </div>
    </KitShellContext.Provider>
  );
}

function KitPreview({
  modal,
  open,
  draft,
  kind,
  onClose,
  children,
}: {
  modal?: boolean;
  open: boolean;
  draft: boolean;
  kind: "example" | "current";
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const dialog = modal ?? shell.mobile;
  const presence = useSurfacePresence(!dialog || open);
  const preview = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useDialogLifecycle(preview, onClose, Boolean(modal && open));
  useEffect(() => {
    if (!dialog || !open) return;
    const frame = window.requestAnimationFrame(() =>
      closeButton.current?.focus({ preventScroll: true }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [dialog, open]);
  const titleId = `skit-${shell.def.id}-preview-title`;
  return (
    <>
    {modal && open ? (
      <div className="skit-preview-backdrop" aria-hidden="true" onPointerDown={onClose} />
    ) : null}
    <aside
      ref={preview}
      className="skit-preview"
      role={dialog ? "dialog" : undefined}
      aria-modal={dialog && open ? true : undefined}
      aria-labelledby={titleId}
      hidden={!presence.present}
      onKeyDown={(event) => {
        if (!dialog || !open || modal) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else trapTab(event, preview.current);
      }}
      {...presence.props}
    >
      <div className="skit-preview__head">
        <h2 className="skit-preview__title" id={titleId}>
          {t(`${shell.def.i18n}.preview.title`, {
            defaultValue: t("settings.kit.preview.title"),
          })}
        </h2>
        {draft ? (
          <span className="skit-pill skit-pill--warn">
            {t("settings.kit.preview.draft")}
          </span>
        ) : (
          <span className="skit-pill">{t(`settings.kit.preview.${kind}`)}</span>
        )}
        <button
          type="button"
          className="skit-btn skit-btn--icon skit-preview__close"
          ref={closeButton}
          aria-label={t("settings.kit.preview.close")}
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="skit-preview__body">{children}</div>
    </aside>
    </>
  );
}

function KitStage({
  page,
  mounted,
  chromes,
  publish,
  pending,
  onKeepEditing,
  onConfirmDiscard,
  onShowPreview,
  notes,
  headPill,
  index,
  remote,
  holdTitleFocus,
}: {
  page?: boolean;
  mounted: string[];
  chromes: Partial<Record<string, KitChromeEntry>>;
  publish: (panel: string, entry: KitChromeEntry | null) => void;
  pending: null | { run: () => void };
  onKeepEditing: () => void;
  onConfirmDiscard: () => void;
  onShowPreview?: () => void;
  notes?: ReactNode;
  headPill?: ReactNode;
  index?: readonly KitIndexEntry[];
  remote: KitRemote | null;
  holdTitleFocus: boolean;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const { def, route } = shell;
  const indexPresence = useSurfacePresence(
    Boolean(route.index && index?.length),
  );
  const area = def.areas.find((item) => item.id === route.area) ?? def.areas[0];
  const Board = area ? def.boards[area.id] : undefined;
  // O quadro e o MESMO elemento enquanto a area nao muda: abrir ou fechar um
  // painel nao redesenha os cartoes (so quem le a rota, como o "aberto" do
  // cartao, se atualiza).
  const board = useMemo(() => (Board ? <Board /> : null), [Board]);
  const drawer = (
    <KitDrawer
      inline={page}
      mounted={mounted}
      chromes={chromes}
      publish={publish}
      pending={pending}
      onKeepEditing={onKeepEditing}
      onConfirmDiscard={onConfirmDiscard}
      remote={remote}
      holdTitleFocus={holdTitleFocus}
      onShowPreview={page ? onShowPreview : undefined}
    />
  );
  const indexView =
    indexPresence.present && index?.length ? (
      <Suspense fallback={null}>
        <KitIndex
          active={route.index}
          entries={index}
          onOpen={shell.openPanel}
          onClose={shell.closeIndex}
        />
      </Suspense>
    ) : null;
  if (page) {
    if (!route.panel) {
      return (
        <section className="skit-page skit-page--overview">
          <header className="skit-ahead">
            <div className="skit-ahead__text">
              <h2>{t(`${def.i18n}.areas.${area?.id}.label`)}</h2>
              <p>{t(`${def.i18n}.areas.${area?.id}.question`)}</p>
            </div>
            {onShowPreview && (
              <button
                type="button"
                className="skit-btn"
                onClick={onShowPreview}
              >
                <Eye size={16} aria-hidden="true" />
                {t("settings.kit.preview.show")}
              </button>
            )}
          </header>
          {remote && kitRemoteCovers(remote, { area: area?.id }) ? (
            <RemoteDataBoundary
              state={remote.state}
              updatedAt={remote.updatedAt}
              surface={remote.surface}
              onRetry={remote.onRetry}
              blockInteractionWhenStale
            >
              {board}
            </RemoteDataBoundary>
          ) : (
            board
          )}
        </section>
      );
    }
    return (
      <section className="skit-page">
        {notes ? <div className="skit-stage__notes">{notes}</div> : null}
        {drawer}
      </section>
    );
  }
  // Celular: o Inicio e a area moram em `KitMobile`; o palco so hospeda o que
  // vira folha cheia por cima deles — o indice e a gaveta.
  if (shell.mobile)
    return (
      <div className="skit-stage skit-stage--sheets">
        {indexView}
        {drawer}
      </div>
    );
  const titleId = `skit-${def.id}-area-title`;
  return (
    <section
      className={`skit-stage skit-tone--${area?.tone ?? "brand"}`}
      aria-labelledby={titleId}
    >
      <header className="skit-ahead">
        <div className="skit-ahead__text">
          <h2 id={titleId}>{t(`${def.i18n}.areas.${area?.id}.label`)}</h2>
          <p>{t(`${def.i18n}.areas.${area?.id}.question`)}</p>
        </div>
        <div className="skit-ahead__right">
          {headPill}
          {onShowPreview ? (
            <button
              type="button"
              className="skit-btn skit-ahead__preview"
              onClick={onShowPreview}
            >
              <Eye size={16} aria-hidden="true" />
              <span>{t("settings.kit.preview.show")}</span>
            </button>
          ) : null}
        </div>
      </header>
      <div className="skit-stage__body">
        {notes ? <div className="skit-stage__notes">{notes}</div> : null}
        <div className="skit-boardwrap">
          {indexView ??
            (remote && kitRemoteCovers(remote, { area: area?.id }) ? (
              <RemoteDataBoundary
                state={remote.state}
                updatedAt={remote.updatedAt}
                surface={remote.surface}
                onRetry={remote.onRetry}
                blockInteractionWhenStale
              >
                {board}
              </RemoteDataBoundary>
            ) : (
              board
            ))}
        </div>
        {drawer}
      </div>
    </section>
  );
}
