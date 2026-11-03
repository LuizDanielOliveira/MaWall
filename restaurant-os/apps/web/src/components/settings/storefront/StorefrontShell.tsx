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
  type RefObject,
} from "react";
// As folhas da casca entram ANTES de qualquer componente: as folhas das
// partes (Inicio, quadros, paineis) vem depois e vencem o empate da cascata.
import "./storefront-shell.css";
import "./storefront-panels.css";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { setBrandSwitchGuard } from "../../../lib/brand-switch-guard";
import {
  STOREFRONT_PANELS,
  resolvePanelTab,
  type StorefrontAreaId,
  type StorefrontPanelId,
} from "./areas";
import { useStorefrontEngine } from "./engine-context";
import type { PanelChromeEntry } from "./panel-chrome";
import {
  StorefrontShellContext,
  type StorefrontRoute,
  type StorefrontShell as ShellApi,
} from "./shell-context";
import { StorefrontNav } from "./StorefrontNav";
import { StorefrontMobile } from "./mobile/StorefrontMobile";
import { StorefrontStage } from "./StorefrontStage";
import { preloadStorefrontPanels } from "./panels/registry";

/*
 * A previa e um chunk proprio (SPEC §5: "StorefrontPreview (LAZY chunk)"):
 * o celular desenhado pesa, e quem abre a aba pelo telefone nem o ve na
 * primeira tela. `check-web-bundle-budget` cobra que o chunk exista e fique
 * fora do fecho estatico da rota de Configuracoes.
 */
const StorefrontPreview = lazy(() => import("./preview/StorefrontPreview"));

/** Celular: abaixo de 768 px os paineis e a previa viram folha cheia. */
const MOBILE_QUERY = "(max-width: 767px)";

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const sync = () => setMatches(list.matches);
    sync();
    list.addEventListener("change", sync);
    return () => list.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

/**
 * A ALTURA QUE A ABA TEM — e so ela (SPEC §2: sem rolagem pelo desenho).
 *
 * O quadro divide a altura que existe (`minmax(0, 1fr)`) em vez de crescer, e
 * para isso a casca precisa de uma altura de verdade: do topo da pagina de
 * Configuracoes ate o fim da janela visivel. O topo do app pode ganhar faixa
 * (aviso de conexao, banner) e o teclado do celular encolhe a janela visivel;
 * por isso a medida acompanha o `visualViewport` e a barra do topo. Abaixo do
 * piso da folha (`storefront-shell.css`) a PAGINA rola — reflow, nunca corte.
 */
function useShellHeight(host: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const settings = host.current?.closest<HTMLElement>(".set-page");
    if (!settings) return;
    const measure = () => {
      const visible = window.visualViewport;
      const bottom =
        (visible?.height ?? window.innerHeight) + (visible?.offsetTop ?? 0);
      const top = settings.getBoundingClientRect().top + window.scrollY;
      const gutter = window.innerWidth < 768 ? 0 : 16;
      settings.style.setProperty(
        "--sfx-height",
        `${Math.max(0, Math.round(bottom - top - gutter))}px`,
      );
    };
    measure();
    let frame = 0;
    const scheduleMeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    window.addEventListener("resize", scheduleMeasure);
    window.visualViewport?.addEventListener("resize", scheduleMeasure);
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(scheduleMeasure) : null;
    const topbar = document.querySelector(".app-topbar");
    if (topbar && observer) observer.observe(topbar);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", scheduleMeasure);
      window.visualViewport?.removeEventListener("resize", scheduleMeasure);
      settings.style.removeProperty("--sfx-height");
    };
  }, [host]);
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/**
 * Onde a pessoa estava na aba. Mora FORA da casca (no motor, por ref) porque
 * a casca desmonta durante a releitura de uma troca de filial ou de sessao —
 * e voltar sozinho para o Inicio no meio do trabalho seria perder o lugar.
 */
export type StorefrontShellMemory = {
  route: StorefrontRoute;
  mounted: StorefrontPanelId[];
  lastTabs: Partial<Record<StorefrontPanelId, string>>;
};

const START: StorefrontRoute = {
  area: "inicio",
  panel: null,
  tab: null,
  index: false,
};

export function StorefrontShell({
  settingsNav,
  memory,
}: {
  /** Os botoes das secoes de Configuracoes, para a migalha. */
  settingsNav?: ReactNode;
  memory?: { current: StorefrontShellMemory | null };
}) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const host = useRef<HTMLDivElement>(null);
  useShellHeight(host);
  const mobile = useMediaQuery(MOBILE_QUERY);

  const [route, setRoute] = useState<StorefrontRoute>(
    () => memory?.current?.route ?? START,
  );
  // Paineis ja abertos ficam montados (escondidos): fechar a gaveta nunca
  // apaga o que um bloco antigo guarda em memoria (Onda 0).
  const [mounted, setMounted] = useState<StorefrontPanelId[]>(
    () => memory?.current?.mounted ?? [],
  );
  const lastTabs = useRef<Partial<Record<StorefrontPanelId, string>>>(
    memory?.current?.lastTabs ?? {},
  );
  useEffect(() => {
    if (memory) memory.current = { route, mounted, lastTabs: lastTabs.current };
  }, [memory, route, mounted]);
  const [chromes, setChromes] = useState<
    Partial<Record<StorefrontPanelId, PanelChromeEntry>>
  >({});
  // A acao que espera a resposta de "Descartar as alteracoes?".
  const [pending, setPending] = useState<null | { run: () => void }>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const publish = useCallback(
    (panel: StorefrontPanelId, entry: PanelChromeEntry | null) =>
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

  // Trocar de marca com rascunho aberto pergunta, como trocar de painel.
  useEffect(
    () =>
      setBrandSwitchGuard((proceed) =>
        guarded(() => {
          setPending(null);
          proceed();
        }),
      ),
    [guarded],
  );

  const restoreFocus = useCallback((panel: StorefrontPanelId | null) => {
    const target = opener.current;
    opener.current = null;
    window.requestAnimationFrame(() => {
      if (target?.isConnected && target.getClientRects().length) {
        target.focus({ preventScroll: true });
        return;
      }
      if (!panel) return;
      document
        .querySelector<HTMLElement>(`[data-card="${panel}"] .sfx-card__open`)
        ?.focus({ preventScroll: true });
    });
  }, []);

  /*
   * TROCAR DE AREA E UMA TRANSICAO (04/10/2026): a area nova remonta os
   * cartoes e a previa. Sincrono, o toque esperava esse render inteiro antes
   * do proximo quadro (140-250 ms no Mac Intel emulado, CPU 4x); numa
   * transicao o navegador pinta e responde no meio. A area e a mesma.
   */
  const goArea = useCallback(
    (area: StorefrontAreaId) =>
      guarded(() => {
        const closing = route.panel;
        startTransition(() => {
          setPending(null);
          setRoute({ area, panel: null, tab: null, index: false });
        });
        if (closing) opener.current = null;
      }),
    [guarded, route.panel],
  );

  const openPanel = useCallback(
    (panel: StorefrontPanelId, tab?: string | null) => {
      // No celular e no tablet a previa e uma folha cheia: tocar num ponto do
      // celular (o "clique para editar" do SPEC §7) abre o painel EMBAIXO
      // dela. A folha cede a vez ao painel que a pessoa acabou de pedir.
      setPreviewOpen(false);
      if (route.panel === panel) {
        const next = resolvePanelTab(panel, tab ?? route.tab);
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
        const next = resolvePanelTab(panel, tab ?? lastTabs.current[panel]);
        if (next) lastTabs.current[panel] = next;
        setMounted((current) =>
          current.includes(panel) ? current : [...current, panel],
        );
        setRoute({
          area: STOREFRONT_PANELS[panel].area,
          panel,
          tab: next,
          index: false,
        });
      });
    },
    [guarded, route.panel, route.tab],
  );

  const closePanel = useCallback(() => {
    const closing = route.panel;
    if (!closing) return;
    guarded(() => {
      setPending(null);
      setRoute((current) => ({ ...current, panel: null, tab: null }));
      restoreFocus(closing);
    });
  }, [guarded, restoreFocus, route.panel]);

  const setTab = useCallback(
    (tab: string) => {
      if (!route.panel) return;
      lastTabs.current[route.panel] = tab;
      setRoute((current) => ({ ...current, tab }));
    },
    [route.panel],
  );

  const openIndex = useCallback(
    () =>
      guarded(() => {
        setPending(null);
        setRoute((current) => ({
          ...current,
          panel: null,
          tab: null,
          index: true,
        }));
      }),
    [guarded],
  );
  const closeIndex = useCallback(
    () => setRoute((current) => ({ ...current, index: false })),
    [],
  );

  /*
   * "/" abre o indice de qualquer lugar da aba que nao seja um campo — e so
   * ele. A paleta do app (`AppShell`) tambem ouve a barra, em `window`, na
   * bolha; este ouvinte mora em `document`, que a bolha alcanca ANTES de
   * `window`, e o `stopPropagation()` impede a paleta de abrir por cima do
   * indice (o `preventDefault()` sozinho nao para o outro ouvinte: ver
   * `a-barra-tem-um-dono-so.contract.test.mjs`). A cessao fica aqui, e nao
   * no `AppShell`, porque a casca do app vive no corpo compartilhado que a
   * rota de Entregas baixa, a 20 bytes do teto de 400 KiB. Ctrl/Cmd+K segue
   * para a paleta, e a barra digitada num campo segue para o campo.
   */
  useEffect(() => {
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
  }, [openIndex]);

  // Os paineis sao chunks proprios: quando a aba fica ociosa, todos descem
  // em segundo plano, e o primeiro clique num cartao nao espera a rede.
  useEffect(() => {
    const idle = window.requestIdleCallback?.bind(window);
    if (idle) {
      const handle = idle(() => preloadStorefrontPanels(), { timeout: 4000 });
      return () => window.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(() => preloadStorefrontPanels(), 1500);
    return () => window.clearTimeout(timer);
  }, []);

  // Uma troca de identidade (filial, sessao, permissoes) descarta a pergunta
  // pendente: o rascunho que ela protegia ja foi descartado pelo motor.
  useEffect(() => {
    setPending(null);
  }, [engine.saveIdentity]);

  const compositeDraft = Object.values(chromes).some((entry) => {
    const footer = entry?.ref.current.footer;
    return footer?.mode === "draft" && footer.dirty;
  });

  const openPanelDef = route.panel ? STOREFRONT_PANELS[route.panel] : null;
  const shell: ShellApi = useMemo(
    () => ({
      route,
      goArea,
      openPanel,
      closePanel,
      setTab,
      openIndex,
      closeIndex,
      mobile,
      previewScreen: openPanelDef ? openPanelDef.preview(route.tab) : "home",
      previewAnchor: openPanelDef ? openPanelDef.anchor(route.tab) : null,
      compositeDraft,
    }),
    [
      route,
      goArea,
      openPanel,
      closePanel,
      setTab,
      openIndex,
      closeIndex,
      mobile,
      openPanelDef,
      compositeDraft,
    ],
  );

  const previewSheet = previewOpen;
  return (
    <StorefrontShellContext.Provider value={shell}>
      <div
        ref={host}
        className="sfx-shell"
        data-area={route.area}
        data-panel-open={route.panel ? "true" : "false"}
        data-index-open={route.index ? "true" : "false"}
        data-mobile={mobile ? "true" : "false"}
        data-preview-open={previewSheet ? "true" : "false"}
      >
        {/* Celular: tres camadas (Inicio, area, painel em folha cheia), com o
            trilho trocado pelo Inicio do telefone (SPEC §2). */}
        {mobile ? (
          <StorefrontMobile
            settingsNav={settingsNav}
            onShowPreview={() => setPreviewOpen(true)}
          />
        ) : (
          <StorefrontNav settingsNav={settingsNav} />
        )}
        <StorefrontStage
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
          onShowPreview={() => setPreviewOpen(true)}
        />
        <aside
          className="sfx-preview"
          aria-label={t("storefrontV5.shell.preview.title")}
        >
          <div className="sfx-preview__head">
            <h2 className="sfx-preview__title">
              {t("storefrontV5.shell.preview.title")}
            </h2>
            {engine.previewDraft ? (
              <span className="sfx-pill sfx-pill--warn">
                {t("storefrontV5.shell.preview.draft")}
              </span>
            ) : null}
            <button
              type="button"
              className="sfx-btn sfx-btn--icon sfx-preview__close"
              aria-label={t("storefrontV5.shell.preview.close")}
              onClick={() => setPreviewOpen(false)}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="sfx-preview__body">
            {engine.transitionBlocked ? null : (
              <Suspense
                fallback={
                  <p className="sfx-preview__loading" role="status">
                    {t("storefrontV5.shell.preview.loading")}
                  </p>
                }
              >
                <StorefrontPreview />
              </Suspense>
            )}
          </div>
        </aside>
      </div>
    </StorefrontShellContext.Provider>
  );
}
