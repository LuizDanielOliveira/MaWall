import { DialogPresence } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  Keyboard,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import {
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertsBell } from "../alerts/AlertsBell";
import {
  resolveTheme,
  setThemePreferenceAnimated,
  type ThemePreference,
} from "../../design-system/v2/theme";
import { ThemeControlsScope } from "./ThemeControlsScope";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import { api } from "../../lib/api";
import { useIdleLogout } from "../../lib/use-idle-logout";
import {
  dashboardSectionPath,
  type DashboardSection,
} from "../../lib/dashboard-route";
import "../../features/shell/operations-shell-v2.css";
import "../../features/shell/shell-motion.css";
import { PAGE_ICON_REPLAY_EVENT } from "../../features/shell/page-icon-replay-event";
import { useSurfacePresence } from "../../ui/use-surface-presence";
import { RestaurantOsMark } from "../../design-system/v2/BrandMark";
import { acquireBodyScrollLock } from "../../ui/dialog-lifecycle";
import { trapTabKey } from "../../lib/focus-trap";
import {
  menuPanelShellBlocked,
  useMenuPanelShellBlocked,
} from "../../lib/menu-panel-shell-lock";
import { LiveShiftChip, type LiveConnectionState } from "./LiveShiftChip";
import { useBrandLens } from "../../lib/brand-lens";
import { HelpButton } from "../help/HelpButton";
import { ShellSignalStrip } from "./ShellSignalStrip";
import { ShellMotionIcon } from "./ShellMotionIcon";
import { SinapseNavIcon } from "../brain/SinapseNavIcon";
import {
  aggregateRemoteDataSources,
  type RemoteDataSourceState,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import { retryableLazyComponent } from "../../lib/retryable-lazy";

const loadCommandPalette = () =>
  import("./CommandPalette").then(({ CommandPalette }) => ({
    default: CommandPalette,
  }));
const warmCommandPalette = () => {
  void loadCommandPalette().catch(() => undefined);
};
const CommandPalette = retryableLazyComponent(loadCommandPalette);

// O seletor de marcas: quem nao tem marca nao baixa nada disto.
const BrandShellPiece = retryableLazyComponent(() =>
  import("./BrandSwitcher"),
);

/**
 * "Meus dados" — LGPD art. 18 para quem TRABALHA aqui.
 *
 * Carregado sob demanda porque este menu vive no chunk que toda rota do painel
 * baixa: sem a fronteira lazy, cada boot de cada operador pagaria por uma tela
 * que a maioria abre uma vez na vida. Os textos dela moram no NUCLEO do
 * catalogo, e nao numa parte — o menu da conta nao e uma secao, entao nao ha
 * `withLocalePart` que garanta a parte junto e a tela imprimiria chave crua.
 */
const MyPersonalDataModal = retryableLazyComponent(
  () => import("../privacy/MyPersonalDataModal"),
);

/*
 * O BOTAO FLUTUANTE "PERGUNTE A SINAPSE" ESTA DESLIGADO (decisao do dono,
 * 03/10/2026: "desativar o pergunte a Sinapse — ele vai ficar em outro lugar
 * futuramente").
 *
 * Desligado, e nao apagado: o botao, o contador de avisos e o caminho que ele
 * abre (`onAskSinapse`, que leva ao painel ou a conversa) continuam aqui, para
 * a casa nova reaproveitar. Enquanto a constante for `false`, nada flutua no
 * canto de nenhuma tela e a consulta de avisos (`brainInitiative`, a cada
 * minuto) nao roda — ela so existia para o contador do botao. A Sinapse
 * continua inteira na secao dela no trilho.
 *
 * Ligar de novo NAO e so trocar para `true`: as telas pararam de guardar o
 * canto de baixo para o circulo (paginador da previa da Loja publica, rodapes
 * da aba, Entregas e cozinha) e a cessao `sinapse-launcher-yield` saiu. O
 * lugar novo precisa do proprio desenho.
 */
const SINAPSE_FLOATING_LAUNCHER = false;

export type AppSection = DashboardSection;

export type NavBadgeTone = "critical" | "warning" | "normal" | "info";
export type NavBadge = { count: number; tone: NavBadgeTone };

/**
 * Navegação em três níveis:
 *   1. rail recolhido (80px) — operação diária, sempre visível no desktop;
 *   2. sidebar contextual — overlay temporário, nunca empurra o conteúdo;
 *   3. Central de módulos — todas as áreas, com recentes e fixados.
 * O topbar é a única fonte do título da rota.
 */
type AppShellProps = {
  activeSection: AppSection;
  onSectionChange: (section: AppSection) => void;
  onSectionIntent?: (section: AppSection) => void;
  availableSections?: AppSection[];
  profileLabel?: string;
  focused?: boolean;
  userName?: string;
  userEmail?: string;
  /** Badges operacionais reais por seção — nunca renderizados com count 0. */
  navBadges?: Partial<Record<AppSection, NavBadge>>;
  connection?: LiveConnectionState;
  networkOnline?: boolean;
  dataState?: RemoteDataState;
  dataUpdatedAt?: number;
  dataSources?: RemoteDataSourceState[];
  realtimeLastEventAt?: string | null;
  realtimeTransport?: string | null;
  realtimeDisconnectReason?: string | null;
  canViewShift?: boolean;
  canCloseShift?: boolean;
  onRefresh?: () => Promise<void> | void;
  onReconnect?: () => void;
  onLogout?: () => void;
  onOpenAlerts?: (alertId?: string) => void;
  canViewAlerts?: boolean;
  /**
   * Caminho "pergunte a Sinapse" de qualquer tela. Hoje nenhum botao o usa: o
   * flutuante esta desligado (`SINAPSE_FLOATING_LAUNCHER`). Rotulos via i18n.
   */
  /** `openChat` = abrir a conversa; falso leva ao painel, onde o aviso mora. */
  onAskSinapse?: (openChat: boolean) => void;
  helpEnabled?: boolean;
  helpOpen?: boolean;
  onOpenHelp?: () => void;
  onOpenTable?: (tableId: string) => void;
  children: ReactNode;
};

// Rotulos e descricoes dos grupos vivem em shell.navGroups.* (i18n):
// now=Agora, service=Atender, management=Gerir, system=Evoluir.
const NAV_GROUPS = [
  { id: "now" },
  { id: "service" },
  { id: "management" },
  { id: "system" },
] as const;

const MAX_PINS = 6;
const MAX_RECENTS = 4;

// Grupo AGORA do rail — o centro operacional do dia a dia. A Tela de Tudo
// vem primeiro: e a tela principal do sistema (dono, 17/11/2026).
const RAIL_NOW_ORDER: AppSection[] = [
  "tudo",
  "overview",
  "floor",
  "kitchen",
  "bar",
  "alerts",
  "delivery",
];

const MOBILE_BAR_ORDER: AppSection[] = [
  "overview",
  "floor",
  "orders",
  "kitchen",
];

// Rotulos e descricoes das secoes vivem em nav.<id>.label / nav.<id>.desc (i18n).
const sections: Array<{
  id: AppSection;
  group: "now" | "service" | "management" | "system";
  icon: ReactNode;
}> = [
  { id: "tudo", group: "now", icon: <ShellMotionIcon name="tudo" /> },
  { id: "overview", group: "now", icon: <ShellMotionIcon name="overview" /> },
  { id: "floor", group: "now", icon: <ShellMotionIcon name="floor" /> },
  { id: "kitchen", group: "now", icon: <ShellMotionIcon name="kitchen" /> },
  { id: "bar", group: "now", icon: <ShellMotionIcon name="bar" /> },
  { id: "alerts", group: "now", icon: <ShellMotionIcon name="alerts" /> },
  { id: "delivery", group: "now", icon: <ShellMotionIcon name="delivery" /> },
  { id: "tables", group: "service", icon: <ShellMotionIcon name="tables" /> },
  // Venda rapida encabeca o grupo de atendimento: na visao de rua ela e a
  // tela inicial, e na visao completa ela so aparece para quem cria pedido.
  { id: "sell", group: "service", icon: <ShellMotionIcon name="sell" /> },
  { id: "orders", group: "service", icon: <ShellMotionIcon name="orders" /> },
  { id: "billing", group: "service", icon: <ShellMotionIcon name="billing" /> },
  {
    id: "customers",
    group: "service",
    icon: <ShellMotionIcon name="customers" />,
  },
  {
    id: "reservations",
    group: "service",
    icon: <ShellMotionIcon name="reservations" />,
  },
  { id: "cash", group: "management", icon: <ShellMotionIcon name="cash" /> },
  { id: "menu", group: "management", icon: <ShellMotionIcon name="menu" /> },
  { id: "marketing", group: "management", icon: <ShellMotionIcon name="marketing" /> },
  {
    id: "inventory",
    group: "management",
    icon: <ShellMotionIcon name="inventory" />,
  },
  {
    id: "reports",
    group: "management",
    icon: <ShellMotionIcon name="reports" />,
  },
  {
    id: "integrations",
    group: "system",
    icon: <ShellMotionIcon name="integrations" />,
  },
  {
    id: "onboarding",
    group: "system",
    icon: <ShellMotionIcon name="onboarding" />,
  },
  // A Sinapse e a personagem (operations-shell-v2.css), nao um icone de linha.
  {
    id: "ai",
    group: "system",
    icon: <SinapseNavIcon />,
  },
  {
    id: "settings",
    group: "system",
    icon: <ShellMotionIcon name="settings" />,
  },
  { id: "help", group: "system", icon: <ShellMotionIcon name="help" /> },
];

function sectionOf(id: AppSection) {
  return sections.find((section) => section.id === id) ?? null;
}

/**
 * Sol ↔ lua num único SVG com morph real: o núcleo cresce e um disco de
 * máscara entra para esculpir o crescente, enquanto os raios giram e somem.
 * Nada de troca seca de ícone — a mudança de tema começa no próprio botão.
 */
function ThemeGlyph({ mode }: { mode: "light" | "dark" }) {
  return (
    <svg
      className={`ros-theme-glyph${mode === "dark" ? " is-dark" : ""}`}
      viewBox="0 0 24 24"
      width="19"
      height="19"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <mask id="ros-theme-moon-mask">
        <rect x="-4" y="-4" width="32" height="32" fill="white" stroke="none" />
        <circle
          className="ros-theme-mask-dot"
          cx="26"
          cy="2"
          r="7"
          fill="black"
          stroke="none"
        />
      </mask>
      <circle
        className="ros-theme-core"
        cx="12"
        cy="12"
        r="5"
        fill="currentColor"
        stroke="none"
        mask="url(#ros-theme-moon-mask)"
      />
      <g className="ros-theme-rays">
        <line x1="12" y1="2.2" x2="12" y2="4.4" />
        <line x1="12" y1="19.6" x2="12" y2="21.8" />
        <line x1="2.2" y1="12" x2="4.4" y2="12" />
        <line x1="19.6" y1="12" x2="21.8" y2="12" />
        <line x1="5.1" y1="5.1" x2="6.6" y2="6.6" />
        <line x1="17.4" y1="17.4" x2="18.9" y2="18.9" />
        <line x1="5.1" y1="18.9" x2="6.6" y2="17.4" />
        <line x1="17.4" y1="6.6" x2="18.9" y2="5.1" />
      </g>
    </svg>
  );
}

function readStoredSections(key: string): AppSection[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is AppSection =>
      sections.some((section) => section.id === id),
    );
  } catch {
    return [];
  }
}

function storeSections(key: string, value: AppSection[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage cheio/indisponível: preferência vira apenas de sessão.
  }
}

function restoreFocusAfterOverlayClose(target: HTMLElement | null) {
  window.requestAnimationFrame(() => {
    if (target?.isConnected) target.focus({ preventScroll: true });
  });
}

export function AppShell({
  activeSection,
  onSectionChange,
  onSectionIntent,
  availableSections,
  profileLabel,
  focused = false,
  userName = "Administrador",
  userEmail = "admin@demo.com",
  navBadges,
  connection = "syncing",
  networkOnline = connection !== "offline",
  dataState,
  dataUpdatedAt = 0,
  dataSources,
  realtimeLastEventAt,
  realtimeTransport,
  realtimeDisconnectReason,
  canViewShift = false,
  canCloseShift = false,
  onRefresh,
  onReconnect,
  onLogout,
  onOpenAlerts,
  canViewAlerts = false,
  onAskSinapse,
  helpEnabled = false,
  helpOpen = false,
  onOpenHelp,
  onOpenTable,
  children,
}: AppShellProps) {
  const { user, token, stopSupportSession } = useAuth();
  const { t } = useTranslation();
  useIdleLogout();
  const brandLens = useBrandLens();

  const storageScope = user?.id ?? "anon";
  const pinsKey = `ros-nav-pins:${storageScope}`;
  const recentsKey = `ros-nav-recents:${storageScope}`;

  const [railTipsDismissed, setRailTipsDismissed] = useState(false);
  useEffect(() => {
    const dismissRailTips = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRailTipsDismissed(true);
    };
    document.addEventListener("keydown", dismissRailTips);
    return () => document.removeEventListener("keydown", dismissRailTips);
  }, []);

  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [modulesOpen, setModulesOpen] = useState(false);
  // A central escondida no toque, enquanto a tela escolhida chega (ver
  // `selectSection`).
  const [modulesLeaving, setModulesLeaving] = useState(false);
  const focusMainAfterModulesRef = useRef(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteLoadState, setPaletteLoadState] = useState<
    "idle" | "loading" | "error"
  >("idle");
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [personalDataOpen, setPersonalDataOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const flyoutPresence = useSurfacePresence(flyoutOpen);
  const modulesPresence = useSurfacePresence(modulesOpen);
  const userMenuPresence = useSurfacePresence(userMenuOpen);
  const themeMenuPresence = useSurfacePresence(themeMenuOpen);
  const [supportStopPending, setSupportStopPending] = useState(false);
  const [supportStopError, setSupportStopError] = useState<string | null>(null);
  const [modulesSearch, setModulesSearch] = useState("");
  const [condensed, setCondensed] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 760px)").matches
      : false,
  );

  const [pins, setPins] = useState<AppSection[]>(() => {
    if (typeof window === "undefined") return [];
    return readStoredSections(pinsKey).slice(0, MAX_PINS);
  });
  const [recents, setRecents] = useState<AppSection[]>(() => {
    if (typeof window === "undefined") return [];
    return readStoredSections(recentsKey).slice(0, MAX_RECENTS);
  });

  const mainRef = useRef<HTMLElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const menuPanelBlocked = useMenuPanelShellBlocked(shellRef);
  const flyoutRef = useRef<HTMLElement | null>(null);
  const flyoutOpenerRef = useRef<HTMLButtonElement | null>(null);
  const modulesRef = useRef<HTMLElement | null>(null);
  const modulesOpenerRef = useRef<HTMLElement | null>(null);
  const modulesCloseRef = useRef<HTMLButtonElement | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const userButtonRef = useRef<HTMLButtonElement | null>(null);
  const themeButtonRef = useRef<HTMLButtonElement | null>(null);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const themeHoldTimerRef = useRef<number | null>(null);
  const themeHoldFiredRef = useRef(false);
  const previousSectionRef = useRef(activeSection);
  const sectionIntentTimerRef = useRef<number | null>(null);
  const paletteLoadRequestRef = useRef(0);
  const paletteOpenerRef = useRef<HTMLElement | null>(null);
  const paletteBufferRef = useRef<HTMLInputElement | null>(null);
  const paletteBufferComposingRef = useRef(false);
  const paletteReadyRequestRef = useRef<number | null>(null);
  const suppressPaletteFocusRestoreRef = useRef(false);
  const pendingPaletteQueryRef = useRef("");

  const profileText = profileLabel ?? t("shell.profileFallback");
  const aggregatedData = useMemo(
    () =>
      aggregateRemoteDataSources(
        dataSources ??
          (dataState ? [{ state: dataState, updatedAt: dataUpdatedAt }] : []),
      ),
    [dataSources, dataState, dataUpdatedAt],
  );

  const cancelPendingPaletteLoad = useCallback((restoreFocus = false) => {
    paletteLoadRequestRef.current += 1;
    paletteReadyRequestRef.current = null;
    paletteBufferComposingRef.current = false;
    pendingPaletteQueryRef.current = "";
    setPaletteLoadState("idle");
    if (restoreFocus) {
      restoreFocusAfterOverlayClose(paletteOpenerRef.current);
    }
  }, []);

  useLayoutEffect(() => {
    // Revoke the loading buffer's capture listeners before they can consume
    // keystrokes meant for a newly opened editor. Do not move its focus back.
    if (menuPanelBlocked && !paletteOpen && paletteLoadState !== "idle") {
      cancelPendingPaletteLoad();
    }
  }, [
    menuPanelBlocked,
    paletteOpen,
    paletteLoadState,
    cancelPendingPaletteLoad,
  ]);

  const commitPaletteOpen = useCallback((request: number) => {
    if (paletteLoadRequestRef.current !== request) return;
    if (menuPanelShellBlocked(shellRef.current)) {
      setPaletteLoadState("idle");
      return;
    }
    pendingPaletteQueryRef.current =
      paletteBufferRef.current?.value ?? pendingPaletteQueryRef.current;
    paletteReadyRequestRef.current = null;
    paletteBufferComposingRef.current = false;
    setPaletteLoadState("idle");
    setPaletteOpen(true);
  }, []);

  const openPalette = useCallback(() => {
    if (menuPanelShellBlocked(shellRef.current)) return;
    if (paletteOpen || paletteLoadState === "loading") return;
    const activeElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (!activeElement?.closest(".ros-command-palette-notice")) {
      let persistentOpener = activeElement;
      if (flyoutRef.current?.contains(activeElement)) {
        persistentOpener = flyoutOpenerRef.current;
      } else if (modulesRef.current?.contains(activeElement)) {
        persistentOpener = modulesOpenerRef.current;
      } else if (userMenuRef.current?.contains(activeElement)) {
        persistentOpener = userButtonRef.current;
      } else if (themeMenuRef.current?.contains(activeElement)) {
        persistentOpener = themeButtonRef.current;
      }
      paletteOpenerRef.current =
        persistentOpener === document.body ? null : persistentOpener;
    }
    if (paletteLoadState !== "error") pendingPaletteQueryRef.current = "";
    paletteReadyRequestRef.current = null;
    paletteBufferComposingRef.current = false;
    suppressPaletteFocusRestoreRef.current = false;
    const request = paletteLoadRequestRef.current + 1;
    paletteLoadRequestRef.current = request;
    setModulesOpen(false);
    setFlyoutOpen(false);
    setUserMenuOpen(false);
    setThemeMenuOpen(false);
    setPaletteLoadState("loading");
    void loadCommandPalette().then(
      () => {
        if (paletteLoadRequestRef.current !== request) return;
        if (paletteBufferComposingRef.current) {
          paletteReadyRequestRef.current = request;
          return;
        }
        commitPaletteOpen(request);
      },
      () => {
        if (paletteLoadRequestRef.current !== request) return;
        setPaletteLoadState("error");
        setPaletteOpen(false);
        restoreFocusAfterOverlayClose(paletteOpenerRef.current);
      },
    );
  }, [commitPaletteOpen, paletteLoadState, paletteOpen]);

  const closePalette = useCallback(() => {
    const opener = paletteOpenerRef.current;
    setPaletteOpen(false);
    setPaletteLoadState("idle");
    paletteReadyRequestRef.current = null;
    paletteBufferComposingRef.current = false;
    pendingPaletteQueryRef.current = "";
    window.requestAnimationFrame(() => {
      const shouldRestore = !suppressPaletteFocusRestoreRef.current;
      suppressPaletteFocusRestoreRef.current = false;
      if (shouldRestore && opener?.isConnected) {
        opener.focus({ preventScroll: true });
      }
    });
  }, []);

  const closeFlyout = useCallback(() => {
    const opener = flyoutOpenerRef.current;
    setFlyoutOpen(false);
    restoreFocusAfterOverlayClose(opener);
  }, []);

  /*
   * ABRIR "TODOS OS MODULOS" E UMA TRANSICAO (04/10/2026). Abrir torna o
   * fundo `inert` (trilho e tela inteira), e o Chromium recalcula o estilo de
   * toda essa arvore: no Mac Intel emulado (CPU 4x, Retina) o toque esperava
   * 150-340 ms parado ate o proximo quadro. Agora o toque pinta (a brasa do
   * botao) e a central chega na transicao seguinte, com o mesmo foco, o mesmo
   * `inert` e o mesmo `aria-modal`. FECHAR continua sincrono de proposito: o
   * foco volta ao botao no quadro seguinte, e um botao ainda `inert` nao
   * recebe foco.
   */
  const openModules = useCallback(() => {
    startTransition(() => setModulesOpen(true));
  }, []);

  const closeModules = useCallback(() => {
    const opener = modulesOpenerRef.current;
    setModulesOpen(false);
    restoreFocusAfterOverlayClose(opener);
  }, []);

  const handleStopSupportSession = useCallback(async () => {
    setSupportStopPending(true);
    setSupportStopError(null);
    try {
      await stopSupportSession();
    } catch (error) {
      setSupportStopError(
        operatorErrorMessage(error, t, t("supportSession.stopError")),
      );
    } finally {
      setSupportStopPending(false);
    }
  }, [stopSupportSession, t]);

  // ----- Dados derivados ----------------------------------------------------

  const visibleSections = useMemo(
    () =>
      availableSections
        ? sections.filter((section) => availableSections.includes(section.id))
        : sections,
    [availableSections],
  );
  const visibleIds = useMemo(
    () => new Set(visibleSections.map((section) => section.id)),
    [visibleSections],
  );
  const ordersIntentEligible =
    visibleIds.has("orders") && activeSection !== "orders";
  const tablesIntentEligible =
    visibleIds.has("tables") && activeSection !== "tables";

  const activeItem = useMemo(() => {
    return (
      visibleSections.find((section) => section.id === activeSection) ??
      visibleSections[0] ??
      sections[0]
    );
  }, [activeSection, visibleSections]);

  // Fixados: preferência do usuário ∩ permissões; default por perfil focado.
  const effectivePins = useMemo(() => {
    const stored = pins.filter((id) => visibleIds.has(id));
    if (stored.length > 0) return stored.slice(0, MAX_PINS);
    if (focused) {
      return visibleSections.slice(0, MAX_PINS).map((section) => section.id);
    }
    return [];
  }, [pins, visibleIds, focused, visibleSections]);

  // Rail: fixados no topo + grupo AGORA (sem duplicar fixados) + ativo sempre.
  const railPinned = useMemo(
    () =>
      effectivePins
        .map((id) => sectionOf(id))
        .filter((section): section is (typeof sections)[number] =>
          Boolean(section),
        ),
    [effectivePins],
  );
  const railNow = useMemo(() => {
    const pinned = new Set(effectivePins);
    return RAIL_NOW_ORDER.filter((id) => visibleIds.has(id) && !pinned.has(id))
      .map((id) => sectionOf(id))
      .filter((section): section is (typeof sections)[number] =>
        Boolean(section),
      );
  }, [effectivePins, visibleIds]);
  const railHasActive = useMemo(
    () =>
      railPinned.some((section) => section.id === activeSection) ||
      railNow.some((section) => section.id === activeSection),
    [railPinned, railNow, activeSection],
  );

  const groupedSections = useMemo(() => {
    return visibleSections.reduce<
      Record<(typeof sections)[number]["group"], typeof sections>
    >(
      (acc, section) => {
        acc[section.group].push(section);
        return acc;
      },
      { now: [], service: [], management: [], system: [] },
    );
  }, [visibleSections]);

  const recentSections = useMemo(
    () =>
      recents
        .filter((id) => visibleIds.has(id) && id !== activeSection)
        .slice(0, MAX_RECENTS)
        .map((id) => sectionOf(id))
        .filter((section): section is (typeof sections)[number] =>
          Boolean(section),
        ),
    [recents, visibleIds, activeSection],
  );

  const modulesFilter = modulesSearch.trim().toLocaleLowerCase();
  const matchesModulesFilter = useCallback(
    (id: AppSection) => {
      if (!modulesFilter) return true;
      const label = String(t(`nav.${id}.label`));
      const desc = String(t(`nav.${id}.desc`));
      return `${label} ${desc}`.toLocaleLowerCase().includes(modulesFilter);
    },
    [modulesFilter, t],
  );

  const paletteSections = useMemo(
    () =>
      visibleSections.map((section) => ({
        id: section.id,
        label: String(t(`nav.${section.id}.label`)),
        desc: String(t(`nav.${section.id}.desc`)),
      })),
    [visibleSections, t],
  );

  const mobileBarSections = useMemo(() => {
    const preferred = MOBILE_BAR_ORDER.filter((id) => visibleIds.has(id));
    const fill = visibleSections
      .map((section) => section.id)
      .filter((id) => !preferred.includes(id));
    return [...preferred, ...fill]
      .slice(0, 4)
      .map((id) => sectionOf(id))
      .filter((section): section is (typeof sections)[number] =>
        Boolean(section),
      );
  }, [visibleIds, visibleSections]);

  // Sinapse: badge de nudge no launcher flutuante. Com ele desligado, a
  // consulta nao roda — ninguem leria o contador.
  const initiativeQuery = useQuery({
    queryKey: ["brain", "initiative"],
    queryFn: () => api.brainInitiative(token as string),
    enabled: Boolean(SINAPSE_FLOATING_LAUNCHER && token && onAskSinapse),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  /*
   * O CONTADOR TEM DE BATER COM A TELA.
   *
   * O launcher contava TODOS os nudges, inclusive os `INFO`; o Comando do
   * turno mostra so os que pedem atencao (`severity !== "INFO"`). O resultado
   * era um "3" vermelho no canto e uma fila de decisoes vazia do outro lado do
   * clique — o jeito mais rapido de ensinar alguem a ignorar o botao.
   */
  const nudges = (initiativeQuery.data?.nudges ?? []).filter(
    (nudge) => nudge.severity !== "INFO",
  );
  const topNudge = nudges[0] ?? null;

  // ----- Efeitos ------------------------------------------------------------

  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 760px)");
    const sync = (matches: boolean) => setIsMobile(matches);
    const onChange = (event: MediaQueryListEvent) => sync(event.matches);
    sync(mobile.matches);
    mobile.addEventListener("change", onChange);
    return () => mobile.removeEventListener("change", onChange);
  }, []);

  // Título do documento + foco no conteúdo ao trocar de seção + recentes.
  useEffect(() => {
    document.title = `${t(`nav.${activeItem.id}.label`)} · Restaurant OS`;
    if (previousSectionRef.current === activeSection) return;
    previousSectionRef.current = activeSection;
    setRecents((current) => {
      const next = [
        activeSection,
        ...current.filter((id) => id !== activeSection),
      ].slice(0, MAX_RECENTS);
      storeSections(recentsKey, next);
      return next;
    });
    const focusFrame = window.requestAnimationFrame(() => {
      mainRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(focusFrame);
  }, [activeItem.id, activeSection, recentsKey, t]);

  // A placa do titulo toca o gesto do icone uma vez por montagem
  // (shell-icon-motion.css). Uma tela pede de novo pelo evento de
  // `features/shell/page-icon-replay.ts` (o Cardapio, quando a pagina do
  // produto vira): a chave nova remonta so a placa, nunca o titulo.
  const [pageIconPlay, setPageIconPlay] = useState(0);
  useEffect(() => {
    const replay = () => setPageIconPlay((count) => count + 1);
    window.addEventListener(PAGE_ICON_REPLAY_EVENT, replay);
    return () => window.removeEventListener(PAGE_ICON_REPLAY_EVENT, replay);
  }, []);

  // Atalho global da busca (Ctrl/Cmd+K e "/").
  useEffect(() => {
    const openCommand = (event: KeyboardEvent) => {
      // O salão possui um localizador espacial próprio para estes atalhos.
      // Ceder o comando aqui evita duas caixas de diálogo concorrentes e
      // mantém a busca contextual (mesa, cliente, garçom, comanda e estado).
      if (activeSection === "floor") return;

      const target = event.target;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);

      // The editor owns its focus trap; the shell palette uses a separate
      // lifecycle. Keep the draft in place instead of stacking competing traps.
      if (
        menuPanelBlocked &&
        (((event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "k") ||
          (!isTyping && event.key === "/"))
      ) {
        event.preventDefault();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        // Fecha as superficies de menor z para a busca nunca abrir por baixo.
        setModulesOpen(false);
        setFlyoutOpen(false);
        setUserMenuOpen(false);
        setThemeMenuOpen(false);
        openPalette();
        return;
      }
      if (!isTyping && event.key === "/") {
        /*
         * ROTAS & ENTREGAS FICA COM A BARRA, e so com ela.
         *
         * Aquela tela tem busca propria na doca de vidro, e a tecla desenhada
         * ao lado do campo promete isso ao operador. Ate aqui os DOIS
         * ouvintes disparavam no mesmo evento: este e o de
         * `RoutesDeliveries`, ambos em `window`, ambos em bolha, ambos apenas
         * com `preventDefault()` — que impede o NAVEGADOR de agir, e nao o
         * outro ouvinte de rodar. Resultado (foto do dono, 18/09/2026): a
         * paleta abria por cima do mapa e, por baixo dela, a busca da doca
         * recebia o foco E a propria barra como texto — a fila inteira
         * sumia atras de um filtro que ninguem quis digitar.
         *
         * A cessao e a mesma do Salao, logo acima, com uma diferenca
         * deliberada: la ela vale para os dois atalhos, aqui so para a barra.
         * O Ctrl/Cmd+K continua abrindo a paleta em toda tela, esta inclusive
         * — quem perde o atalho e a barra, que passou a ter dono local.
         */
        if (activeSection === "delivery") return;
        /*
         * O CARDAPIO NOVO TAMBEM FICA COM A BARRA (29/11/2026), mas so quando a
         * casa dele esta montada (`data-cardapio-barra`): a tela de antes nao
         * tem busca na barra e continua abrindo a paleta. O ouvinte da casa
         * (`CardapioCasa.tsx`) foca a busca do destino, ou abre "Buscar no
         * cardapio", no quadro seguinte (requestAnimationFrame, cancelado ao
         * desmontar), FORA deste evento, como Rotas & Entregas. As duas
         * metades estao presas em `cardapio-casa-rota.test.mjs`.
         */
        if (activeSection === "menu" && document.querySelector("[data-cardapio-barra]")) return;
        event.preventDefault();
        setModulesOpen(false);
        setFlyoutOpen(false);
        openPalette();
      }
    };
    window.addEventListener("keydown", openCommand);
    return () => window.removeEventListener("keydown", openCommand);
  }, [activeSection, openPalette, menuPanelBlocked]);

  useLayoutEffect(() => {
    if (paletteLoadState !== "loading") return;
    paletteBufferRef.current?.focus({ preventScroll: true });
  }, [paletteLoadState]);

  // A paleta carrega sob demanda sem bloquear o shell. Se o usuário escolher
  // outra ação antes do chunk chegar, a intenção mais recente deve vencer.
  useLayoutEffect(() => {
    if (paletteOpen || paletteLoadState === "idle") return;
    const onKey = (event: KeyboardEvent) => {
      if (paletteLoadState === "error") {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        cancelPendingPaletteLoad(true);
        return;
      }
      if (event.target === paletteBufferRef.current) {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancelPendingPaletteLoad(true);
        } else if (event.key === "Tab") {
          cancelPendingPaletteLoad();
        }
        return;
      }
      const target = event.target;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      const reopensPalette =
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") ||
        (!isTyping && event.key === "/");
      if (
        reopensPalette ||
        ["Alt", "Control", "Meta", "Shift"].includes(event.key)
      ) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelPendingPaletteLoad(true);
        return;
      }
      if (
        event.key.length === 1 &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        pendingPaletteQueryRef.current += event.key;
        if (paletteBufferRef.current) {
          paletteBufferRef.current.value = pendingPaletteQueryRef.current;
          paletteBufferRef.current.focus({ preventScroll: true });
        }
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        event.stopPropagation();
        pendingPaletteQueryRef.current = pendingPaletteQueryRef.current.slice(
          0,
          -1,
        );
        if (paletteBufferRef.current) {
          paletteBufferRef.current.value = pendingPaletteQueryRef.current;
          paletteBufferRef.current.focus({ preventScroll: true });
        }
        return;
      }
      if (
        ["ArrowDown", "ArrowUp", "End", "Enter", "Home"].includes(event.key)
      ) {
        event.preventDefault();
        event.stopPropagation();
        paletteBufferRef.current?.focus({ preventScroll: true });
        return;
      }
      cancelPendingPaletteLoad();
    };
    const onPaste = (event: ClipboardEvent) => {
      if (
        paletteLoadState !== "loading" ||
        event.target === paletteBufferRef.current
      ) {
        return;
      }
      const text = event.clipboardData?.getData("text");
      if (!text) return;
      event.preventDefault();
      event.stopPropagation();
      pendingPaletteQueryRef.current += text;
      if (paletteBufferRef.current) {
        paletteBufferRef.current.value = pendingPaletteQueryRef.current;
        paletteBufferRef.current.focus({ preventScroll: true });
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (
        paletteLoadState === "loading" &&
        event.target !== paletteBufferRef.current
      ) {
        cancelPendingPaletteLoad();
      }
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("paste", onPaste, true);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [cancelPendingPaletteLoad, paletteLoadState, paletteOpen]);

  // Sidebar contextual: overlay temporário — Esc, clique fora, foco contido.
  useEffect(() => {
    if (!flyoutOpen) return;
    const release = acquireBodyScrollLock();
    const focusFrame = window.requestAnimationFrame(() => {
      flyoutRef.current
        ?.querySelector<HTMLElement>(".ros-flyout-close")
        ?.focus({ preventScroll: true });
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeFlyout();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", onKey);
      release();
    };
  }, [closeFlyout, flyoutOpen]);

  // A central fechou porque um modulo foi escolhido: o `inert` acabou de sair
  // neste commit, e o foco vai ao conteudo antes da pintura.
  useLayoutEffect(() => {
    if (modulesOpen || !focusMainAfterModulesRef.current) return;
    focusMainAfterModulesRef.current = false;
    mainRef.current?.focus({ preventScroll: true });
  }, [modulesOpen]);

  // Abrir a central e uma intencao limitada aos dois destinos operacionais.
  // O callback existente revalida acesso/conexao e so importa codigo; nenhum
  // destino e montado aqui. Adiar para uma tarefa depois do RAF tira esse
  // trabalho do handler, sem presumir que o navegador ja apresentou um frame.
  // O layout cleanup revoga trabalho ainda agendado no commit de fechar,
  // selecionar, trocar permissao/callback ou desmontar a central.
  useLayoutEffect(() => {
    if (
      !modulesOpen ||
      modulesLeaving ||
      !onSectionIntent ||
      (!ordersIntentEligible && !tablesIntentEligible)
    ) {
      return;
    }
    let cancelled = false;
    let timer: number | null = null;
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) return;
      timer = window.setTimeout(() => {
        if (cancelled || document.visibilityState !== "visible") return;
        if (ordersIntentEligible) onSectionIntent("orders");
        if (
          !cancelled &&
          document.visibilityState === "visible" &&
          tablesIntentEligible
        ) {
          onSectionIntent("tables");
        }
      }, 0);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [
    modulesOpen,
    modulesLeaving,
    onSectionIntent,
    ordersIntentEligible,
    tablesIntentEligible,
  ]);

  // Central de módulos: dialog modal com busca própria.
  // A limpeza de layout libera body/overlay antes do foco de selecao acima.
  // Assim o foco le a geometria final, sem esperar a limpeza passiva da trava.
  useLayoutEffect(() => {
    if (!modulesOpen) {
      setModulesSearch("");
      return;
    }
    const release = acquireBodyScrollLock();
    const focusFrame = window.requestAnimationFrame(() => {
      modulesCloseRef.current?.focus({ preventScroll: true });
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModules();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", onKey);
      release();
    };
  }, [closeModules, modulesOpen]);

  // Menus leves (usuário / tema): Esc e clique fora.
  useEffect(() => {
    if (!userMenuOpen && !themeMenuOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (userMenuOpen) {
        if (
          !userMenuRef.current?.contains(target) &&
          !userButtonRef.current?.contains(target)
        ) {
          setUserMenuOpen(false);
        }
      }
      if (themeMenuOpen) {
        if (
          !themeMenuRef.current?.contains(target) &&
          !themeButtonRef.current?.contains(target)
        ) {
          setThemeMenuOpen(false);
        }
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (userMenuOpen) {
        setUserMenuOpen(false);
        userButtonRef.current?.focus({ preventScroll: true });
      }
      if (themeMenuOpen) {
        setThemeMenuOpen(false);
        themeButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    // Move o foco para dentro do popover ao abrir (essencial quando o user menu
    // e aberto pelo flyout, cujo botao some da arvore).
    const focusFrame = window.requestAnimationFrame(() => {
      const container = userMenuOpen
        ? userMenuRef.current
        : themeMenuOpen
          ? themeMenuRef.current
          : null;
      container
        ?.querySelector<HTMLElement>(
          'button, a[href], [tabindex]:not([tabindex="-1"])',
        )
        ?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [userMenuOpen, themeMenuOpen]);

  // Topbar condensa ao rolar (76 → 64px), sem esconder controles. O scroll
  // pode viver na janela ou no main, conforme a seção — escuta os dois.
  //
  // A BANDA MORTA NAO E REFINAMENTO, E O CONSERTO DE UMA OSCILACAO INFINITA.
  //
  // Condensar muda `min-height` de 78 para 64 com o topbar EM FLUXO, entao
  // `document.scrollHeight` encolhe 14px junto. Numa tela cujo scroll total
  // caiba na janela (24, 38] — e a de rotas e entregas tinha exatamente 32px —
  // acontecia isto, medido: scrollY 32 → condensa → o documento encolhe →
  // o navegador clampa scrollY para 18 → 18 ≤ 24 → descondensa → o documento
  // cresce → a ancoragem de scroll do Chrome devolve 32 → condensa de novo.
  // 32 → 18 → 32 → 18, para sempre. E esse o tremor que aparecia ao encostar
  // no fim do scroll.
  //
  // Com 16px de banda (desce em 24, sobe em 8), o clamp de 14px nao alcanca
  // mais o limiar de volta e a realimentacao fica impossivel por aritmetica,
  // nao por sorte de timing.
  useEffect(() => {
    const main = mainRef.current;
    const onScroll = () => {
      const top = Math.max(window.scrollY, main?.scrollTop ?? 0);
      setCondensed((estavaCondensado) =>
        estavaCondensado ? top > 8 : top > 24,
      );
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    main?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      main?.removeEventListener("scroll", onScroll);
    };
  }, []);

  useEffect(
    () => () => {
      if (themeHoldTimerRef.current) {
        window.clearTimeout(themeHoldTimerRef.current);
      }
      if (sectionIntentTimerRef.current !== null) {
        window.clearTimeout(sectionIntentTimerRef.current);
      }
      paletteLoadRequestRef.current += 1;
    },
    [],
  );

  // ----- Ações --------------------------------------------------------------

  const selectSection = useCallback(
    (section: AppSection) => {
      cancelPendingPaletteLoad();
      if (modulesOpen) {
        /*
         * ESCOLHER UM MODULO NA CENTRAL (rodada 3, 04/10/2026). Fechar a
         * central tira o `inert` do trilho e da tela inteira, e o Chromium
         * recalcula o estilo de toda essa arvore: feito no toque, o clique em
         * Pedidos ou Mesas esperava 120-144 ms ate o proximo quadro no Mac
         * Intel emulado (CPU 4x). Agora o toque so ESCONDE a central (um no,
         * `data-leaving`), e o fechamento de verdade — `inert` fora, foco no
         * conteudo — vem na mesma transicao que traz a tela escolhida, que o
         * navegador pinta depois do toque. A tela de baixo continua `inert`
         * ate la (ninguem toca nela no meio da troca, como no veu da
         * moldura). O foco vai para o conteudo quando o `inert` sai
         * (`focusMainAfterModulesRef`): um no `inert` nao recebe foco, e era
         * por isso que o fechar pelo X/Esc ficou sincrono — o foco DELE volta
         * ao botao que abriu. Este caminho manda o foco ao conteudo, como
         * sempre mandou.
         */
        setFlyoutOpen(false);
        setModulesLeaving(true);
        setUserMenuOpen(false);
        focusMainAfterModulesRef.current = true;
        startTransition(() => {
          setModulesOpen(false);
          setModulesLeaving(false);
        });
        onSectionChange(section);
        return;
      }
      setFlyoutOpen(false);
      setModulesOpen(false);
      setUserMenuOpen(false);
      onSectionChange(section);
      window.requestAnimationFrame(() => {
        mainRef.current?.focus({ preventScroll: true });
      });
    },
    [cancelPendingPaletteLoad, modulesOpen, onSectionChange],
  );

  function selectSectionLink(
    event: ReactMouseEvent<HTMLAnchorElement>,
    section: AppSection,
  ) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    selectSection(section);
  }

  function signalSectionIntent(section: AppSection) {
    if (sectionIntentTimerRef.current !== null) {
      window.clearTimeout(sectionIntentTimerRef.current);
      sectionIntentTimerRef.current = null;
    }
    onSectionIntent?.(section);
  }

  function scheduleSectionIntent(section: AppSection) {
    if (sectionIntentTimerRef.current !== null) {
      window.clearTimeout(sectionIntentTimerRef.current);
    }
    sectionIntentTimerRef.current = window.setTimeout(() => {
      sectionIntentTimerRef.current = null;
      onSectionIntent?.(section);
    }, 140);
  }

  function cancelSectionIntent() {
    if (sectionIntentTimerRef.current === null) return;
    window.clearTimeout(sectionIntentTimerRef.current);
    sectionIntentTimerRef.current = null;
  }

  function togglePin(section: AppSection) {
    setPins(() => {
      const current = effectivePins;
      const next = current.includes(section)
        ? current.filter((id) => id !== section)
        : [...current, section].slice(0, MAX_PINS);
      storeSections(pinsKey, next);
      return next;
    });
  }

  function applyTheme(
    preference: ThemePreference,
    origin?: { x: number; y: number },
  ) {
    cancelPendingPaletteLoad();
    setThemePreferenceAnimated(preference, origin);
    setThemeMenuOpen(false);
  }

  function themeOriginOf(element: HTMLElement | null) {
    if (!element) return undefined;
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function handleThemeClick() {
    if (themeHoldFiredRef.current) {
      themeHoldFiredRef.current = false;
      return;
    }
    applyTheme(
      resolveTheme() === "dark" ? "light" : "dark",
      themeOriginOf(themeButtonRef.current),
    );
  }

  function handleThemePointerDown() {
    themeHoldFiredRef.current = false;
    if (themeHoldTimerRef.current) {
      window.clearTimeout(themeHoldTimerRef.current);
    }
    themeHoldTimerRef.current = window.setTimeout(() => {
      themeHoldFiredRef.current = true;
      cancelPendingPaletteLoad();
      setThemeMenuOpen(true);
    }, 550);
  }

  function handleThemePointerUp() {
    if (themeHoldTimerRef.current) {
      window.clearTimeout(themeHoldTimerRef.current);
      themeHoldTimerRef.current = null;
    }
  }

  const badgeOf = useCallback(
    (id: AppSection): NavBadge | null => {
      const badge = navBadges?.[id];
      if (!badge || badge.count <= 0) return null;
      return badge;
    },
    [navBadges],
  );

  // ----- Blocos de render ---------------------------------------------------

  // announce=true adiciona texto para leitores de tela onde o link/card NAO
  // dobra a contagem no aria-label (flyout, cards da central, barra mobile).
  function renderBadge(id: AppSection, compact = false, announce = false) {
    const badge = badgeOf(id);
    if (!badge) return null;
    return (
      <>
        <em
          className={`ros-nav-badge tone-${badge.tone}${compact ? " is-compact" : ""}`}
          aria-hidden="true"
        >
          {badge.count > 9 ? "9+" : badge.count}
        </em>
        {announce && (
          <span className="ros-sr-only">
            {t("shell.rail.tipCount", {
              count: badge.count,
              defaultValue: "{{count}} em aberto",
            })}
          </span>
        )}
      </>
    );
  }

  function railLink(section: (typeof sections)[number], slot: string) {
    const isActive = section.id === activeSection;
    const badge = badgeOf(section.id);
    const label = String(t(`nav.${section.id}.label`));
    const desc = String(t(`nav.${section.id}.desc`));
    const ariaLabel = badge
      ? `${label} — ${desc} (${badge.count > 9 ? "9+" : badge.count})`
      : `${label} — ${desc}`;
    return (
      <a
        key={section.id}
        href={dashboardSectionPath(section.id)}
        className={`ros-rail-link${isActive ? " is-active" : ""}`}
        data-rail-slot={slot}
        onClick={(event) => selectSectionLink(event, section.id)}
        onFocus={() => signalSectionIntent(section.id)}
        onPointerDown={() => signalSectionIntent(section.id)}
        onPointerEnter={() => scheduleSectionIntent(section.id)}
        onPointerLeave={cancelSectionIntent}
        aria-current={isActive ? "page" : undefined}
        aria-label={ariaLabel}
      >
        <span className="ros-rail-icon">{section.icon}</span>
        {renderBadge(section.id, true)}
        <span className="ros-rail-tip" role="presentation">
          <b>{label}</b>
          <small>{desc}</small>
          {badge && (
            <small className={`tip-badge tone-${badge.tone}`}>
              {t("shell.rail.tipCount", {
                count: badge.count,
                defaultValue: "{{count}} em aberto",
              })}
            </small>
          )}
        </span>
      </a>
    );
  }

  function moduleCard(section: (typeof sections)[number]) {
    const isActive = section.id === activeSection;
    const pinned = effectivePins.includes(section.id);
    return (
      <div key={section.id} className="ros-module-card">
        <a
          href={dashboardSectionPath(section.id)}
          className={isActive ? "ros-module-main is-active" : "ros-module-main"}
          onClick={(event) => selectSectionLink(event, section.id)}
          onFocus={() => signalSectionIntent(section.id)}
          onPointerDown={() => signalSectionIntent(section.id)}
          onPointerEnter={() => scheduleSectionIntent(section.id)}
          onPointerLeave={cancelSectionIntent}
          aria-current={isActive ? "page" : undefined}
        >
          <span className="ros-module-icon">{section.icon}</span>
          <span className="ros-module-copy">
            <strong>
              {t(`nav.${section.id}.label`)}
              {renderBadge(section.id, false, true)}
            </strong>
            <small>{t(`nav.${section.id}.desc`)}</small>
          </span>
        </a>
        <button
          type="button"
          className={pinned ? "ros-module-pin is-pinned" : "ros-module-pin"}
          onClick={() => togglePin(section.id)}
          disabled={!pinned && effectivePins.length >= MAX_PINS}
          aria-pressed={pinned}
          aria-label={
            pinned
              ? t("shell.modules.unpin", {
                  name: t(`nav.${section.id}.label`),
                  defaultValue: "Desafixar {{name}} do rail",
                })
              : t("shell.modules.pin", {
                  name: t(`nav.${section.id}.label`),
                  defaultValue: "Fixar {{name}} no rail",
                })
          }
          title={
            !pinned && effectivePins.length >= MAX_PINS
              ? t("shell.modules.pinLimit", {
                  defaultValue: "Limite de {{max}} fixados",
                  max: MAX_PINS,
                })
              : undefined
          }
        >
          <ShellMotionIcon name={pinned ? "pin-off" : "pin"} size={14} />
        </button>
      </div>
    );
  }

  // Toda superficie sobreposta (flyout/central/busca) e modal: o fundo sai da
  // ordem de tab E da arvore de acessibilidade, coerente com o Tab-trap.
  const effectiveHelpOpen = helpEnabled && helpOpen;
  const backgroundBlocked =
    paletteOpen || modulesOpen || flyoutOpen || effectiveHelpOpen;
  const shellBlocked = backgroundBlocked || menuPanelBlocked;

  const railMark = (
    <a
      className="ros-rail-brand"
      href={dashboardSectionPath(activeItem.id)}
      aria-label="Restaurant OS"
      onClick={(event) => selectSectionLink(event, activeItem.id)}
    >
      <RestaurantOsMark width={24} height={24} />
    </a>
  );
  return (
    <div
      ref={shellRef}
      className={`app-shell app-shell-refined ros-operations-shell ros-nav-v3${focused ? " is-role-focused" : ""}${user?.supportSession ? " has-support-session" : ""}`}
      data-ui-version="2"
      data-density="comfortable"
    >
      {user?.supportSession ? (
        <section
          className="ros-support-session-banner"
          inert={shellBlocked ? true : undefined}
          role="status"
          aria-label={t("supportSession.bannerLabel")}
        >
          <ShieldCheck size={20} aria-hidden="true" />
          <div className="ros-support-session-copy">
            <strong>{t("supportSession.readOnlyTitle")}</strong>
            <span>
              {t("supportSession.subject", {
                name: user.supportSession.subjectName,
                email: user.supportSession.subjectEmail,
                ticket: user.supportSession.ticketId,
              })}
            </span>
            {supportStopError ? (
              <small role="alert">{supportStopError}</small>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => void handleStopSupportSession()}
            disabled={supportStopPending}
          >
            {supportStopPending
              ? t("supportSession.stopping")
              : t("supportSession.stop")}
          </button>
        </section>
      ) : null}
      <a
        className="skip-link"
        href="#main-content"
        inert={shellBlocked ? true : undefined}
        aria-hidden={shellBlocked ? true : undefined}
      >
        {t("shell.skipToContent")}
      </a>

      {/* ===== Nível 1: RAIL ===== */}
      {!isMobile && (
        <aside
          className="ros-rail"
          data-tips-dismissed={railTipsDismissed ? "true" : undefined}
          onFocusCapture={() => setRailTipsDismissed(false)}
          onPointerOver={(event) => {
            const selector = ".ros-rail-link, .ros-rail-btn";
            const target = (event.target as Element).closest(selector);
            const previous =
              event.relatedTarget instanceof Element
                ? event.relatedTarget.closest(selector)
                : null;
            // Moving within a tooltip or across its bridge keeps Escape dismissal.
            if (target && target !== previous) setRailTipsDismissed(false);
          }}
          aria-label={t("shell.navAria")}
          inert={shellBlocked ? true : undefined}
        >
          <div className="ros-rail-top">
            {brandLens.enabled ? (
              <Suspense fallback={railMark}>
                <BrandShellPiece />
              </Suspense>
            ) : (
              railMark
            )}

            <button
              ref={flyoutOpenerRef}
              type="button"
              className="ros-rail-btn ros-rail-expand"
              data-nav-flyout="trigger"
              onClick={() => {
                cancelPendingPaletteLoad();
                setFlyoutOpen(true);
              }}
              aria-label={t("shell.expandNav")}
              aria-haspopup="dialog"
              aria-expanded={flyoutOpen}
            >
              <ShellMotionIcon name="panel" size={17} />
              <span className="ros-rail-tip" role="presentation">
                <b>{t("shell.expandNav")}</b>
              </span>
            </button>

            <span className="ros-rail-divider" aria-hidden="true" />

            <button
              type="button"
              className="ros-rail-btn"
              data-command-palette="trigger"
              onClick={openPalette}
              onFocus={warmCommandPalette}
              onPointerEnter={warmCommandPalette}
              aria-label={t("shell.search.triggerAria")}
              aria-haspopup="dialog"
              aria-expanded={paletteOpen}
            >
              <ShellMotionIcon name="search" size={17} />
              <span className="ros-rail-tip" role="presentation">
                <b>{t("shell.search.trigger")}</b>
                <small>Ctrl K</small>
              </span>
            </button>

            {railPinned.length > 0 && (
              <nav
                className="ros-rail-pins"
                aria-label={t("shell.rail.pinsAria", "Módulos fixados")}
              >
                {railPinned.map((section) => railLink(section, "pin"))}
              </nav>
            )}
          </div>

          <nav className="ros-rail-center" aria-label={t("shell.railAria")}>
            {railNow.map((section) => railLink(section, "now"))}
            {!railHasActive && railLink(activeItem, "active")}

            <button
              type="button"
              className="ros-rail-btn ros-rail-modules"
              data-modules="trigger"
              onClick={(event) => {
                cancelPendingPaletteLoad();
                modulesOpenerRef.current = event.currentTarget;
                openModules();
              }}
              aria-label={t("shell.modules.open", "Todos os módulos")}
              aria-haspopup="dialog"
              aria-expanded={modulesOpen}
              aria-controls="ros-modules-center"
            >
              <ShellMotionIcon name="modules" size={17} />
              <span className="ros-rail-tip" role="presentation">
                <b>{t("shell.modules.open", "Todos os módulos")}</b>
              </span>
            </button>
          </nav>

          <div className="ros-rail-foot">
            <button
              ref={userButtonRef}
              type="button"
              className="ros-rail-avatar"
              onClick={() => {
                cancelPendingPaletteLoad();
                setUserMenuOpen((current) => !current);
              }}
              aria-label={t("shell.user.menuAria", {
                name: userName,
                defaultValue: "Menu da conta — {{name}}",
              })}
              aria-haspopup="dialog"
              aria-expanded={userMenuOpen}
            >
              {userName.slice(0, 1).toUpperCase()}
            </button>
          </div>
        </aside>
      )}

      {/* ===== Nível 2: SIDEBAR CONTEXTUAL (overlay, nunca empurra) ===== */}
      {flyoutPresence.present && !isMobile && (
        <>
          <button
            type="button"
            className="ros-flyout-backdrop"
            {...flyoutPresence.props}
            aria-label={t("shell.closeMenu")}
            tabIndex={-1}
            onClick={closeFlyout}
          />
          <aside
            ref={flyoutRef}
            className="ros-flyout"
            {...flyoutPresence.props}
            role="dialog"
            aria-modal="true"
            aria-label={t("shell.navAria")}
            onKeyDown={trapTabKey}
          >
            <header className="ros-flyout-head">
              <span className="ros-flyout-brand">
                <RestaurantOsMark width={22} height={22} />
                <strong>Restaurant OS</strong>
              </span>
              <button
                type="button"
                className="ros-flyout-close"
                onClick={closeFlyout}
                aria-label={t("shell.closeMenu")}
              >
                <ShellMotionIcon name="close" size={16} />
              </button>
            </header>

            <button
              type="button"
              className="ros-flyout-search"
              onClick={() => {
                setFlyoutOpen(false);
                openPalette();
              }}
              onFocus={warmCommandPalette}
              onPointerEnter={warmCommandPalette}
            >
              <ShellMotionIcon name="search" size={15} />
              <span>{t("shell.search.trigger")}</span>
              <kbd>Ctrl K</kbd>
            </button>

            <nav className="ros-flyout-nav" aria-label={t("shell.navAria")}>
              {NAV_GROUPS.filter(
                (group) => groupedSections[group.id].length > 0,
              ).map((group) => (
                <div key={group.id} className="ros-flyout-group">
                  <span className="ros-flyout-group-label">
                    {t(`shell.navGroups.${group.id}.label`)}
                  </span>
                  {groupedSections[group.id].map((section) => {
                    const isActive = section.id === activeSection;
                    return (
                      <a
                        key={section.id}
                        href={dashboardSectionPath(section.id)}
                        className={`ros-flyout-link${isActive ? " is-active" : ""}`}
                        onClick={(event) =>
                          selectSectionLink(event, section.id)
                        }
                        onFocus={() => signalSectionIntent(section.id)}
                        onPointerDown={() => signalSectionIntent(section.id)}
                        onPointerEnter={() => scheduleSectionIntent(section.id)}
                        onPointerLeave={cancelSectionIntent}
                        aria-current={isActive ? "page" : undefined}
                      >
                        <span className="ros-flyout-icon">{section.icon}</span>
                        <span className="ros-flyout-copy">
                          <strong>{t(`nav.${section.id}.label`)}</strong>
                          {isActive && (
                            <small>{t(`nav.${section.id}.desc`)}</small>
                          )}
                        </span>
                        {renderBadge(section.id, false, true)}
                      </a>
                    );
                  })}
                </div>
              ))}
            </nav>

            <footer className="ros-flyout-foot">
              <button
                type="button"
                className="ros-flyout-user"
                onClick={() => {
                  cancelPendingPaletteLoad();
                  setFlyoutOpen(false);
                  setUserMenuOpen(true);
                }}
              >
                <span className="ros-rail-avatar is-static" aria-hidden="true">
                  {userName.slice(0, 1).toUpperCase()}
                </span>
                <span>
                  <strong>{userName}</strong>
                  <small>{profileText}</small>
                </span>
              </button>
            </footer>
          </aside>
        </>
      )}

      {/* ===== Nível 3: CENTRAL DE MÓDULOS ===== */}
      {modulesPresence.present && (
        <div
          className="ros-modules-backdrop"
          {...modulesPresence.props}
          data-leaving={modulesLeaving ? "true" : undefined}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModules();
          }}
        >
          <section
            ref={modulesRef}
            id="ros-modules-center"
            className={isMobile ? "ros-modules is-sheet" : "ros-modules"}
            data-modules="panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ros-modules-title"
            onKeyDown={trapTabKey}
          >
            <header className="ros-modules-head">
              <h2 id="ros-modules-title">
                {t("shell.modules.title", "Central de módulos")}
              </h2>
              <label className="ros-modules-search">
                <ShellMotionIcon name="search" size={15} />
                <input
                  value={modulesSearch}
                  onChange={(event) => setModulesSearch(event.target.value)}
                  placeholder={t(
                    "shell.modules.searchPlaceholder",
                    "Filtrar módulos…",
                  )}
                  aria-label={t(
                    "shell.modules.searchAria",
                    "Filtrar módulos da central",
                  )}
                />
              </label>
              <button
                ref={modulesCloseRef}
                type="button"
                className="ros-modules-close"
                onClick={closeModules}
                aria-label={t("shell.modules.closeAria", "Fechar central")}
              >
                <ShellMotionIcon name="close" size={17} />
              </button>
            </header>

            <div className="ros-modules-body">
              {!modulesFilter && recentSections.length > 0 && (
                <div className="ros-modules-strip">
                  <span className="ros-modules-kicker">
                    {t("shell.modules.recents", "Recentes")}
                  </span>
                  <div className="ros-modules-strip-row">
                    {recentSections.map((section) => (
                      <a
                        key={section.id}
                        href={dashboardSectionPath(section.id)}
                        className="ros-modules-chip"
                        onClick={(event) =>
                          selectSectionLink(event, section.id)
                        }
                        onFocus={() => signalSectionIntent(section.id)}
                        onPointerDown={() => signalSectionIntent(section.id)}
                        onPointerEnter={() => scheduleSectionIntent(section.id)}
                        onPointerLeave={cancelSectionIntent}
                      >
                        {section.icon}
                        <span>{t(`nav.${section.id}.label`)}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {!modulesFilter && railPinned.length > 0 && (
                <div className="ros-modules-strip">
                  <span className="ros-modules-kicker">
                    {t("shell.modules.pinned", "Fixados")}
                  </span>
                  <div className="ros-modules-strip-row">
                    {railPinned.map((section) => (
                      <a
                        key={section.id}
                        href={dashboardSectionPath(section.id)}
                        className="ros-modules-chip is-pinned"
                        onClick={(event) =>
                          selectSectionLink(event, section.id)
                        }
                        onFocus={() => signalSectionIntent(section.id)}
                        onPointerDown={() => signalSectionIntent(section.id)}
                        onPointerEnter={() => scheduleSectionIntent(section.id)}
                        onPointerLeave={cancelSectionIntent}
                      >
                        {section.icon}
                        <span>{t(`nav.${section.id}.label`)}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              <div className="ros-modules-groups">
                {NAV_GROUPS.map((group) => {
                  const groupSections = groupedSections[group.id].filter(
                    (section) => matchesModulesFilter(section.id),
                  );
                  if (groupSections.length === 0) return null;
                  return (
                    <div key={group.id} className="ros-modules-group">
                      <span className="ros-modules-kicker">
                        {t(`shell.navGroups.${group.id}.label`)}
                      </span>
                      {groupSections.map((section) => moduleCard(section))}
                    </div>
                  );
                })}
              </div>

              {/* Mobile não tem rail/avatar: a conta vive no rodapé da central. */}
              {isMobile && (
                <div className="ros-modules-account">
                  <span
                    className="ros-rail-avatar is-static"
                    aria-hidden="true"
                  >
                    {userName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="ros-modules-account-id">
                    <strong>{userName}</strong>
                    <small>{profileText}</small>
                  </span>
                  {onLogout && (
                    <button
                      type="button"
                      className="ros-modules-logout"
                      onClick={onLogout}
                    >
                      <LogOut size={14} />
                      {t("nav.logout")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ===== Menu do usuário (popover com foco gerenciado, Esc/clique-fora) ===== */}
      {userMenuPresence.present && (
        <div
          ref={userMenuRef}
          className="ros-usermenu"
          {...userMenuPresence.props}
          role="dialog"
          aria-label={t("shell.user.menuTitle", "Conta")}
          onKeyDown={trapTabKey}
        >
          <div className="ros-usermenu-id">
            <strong>{userName}</strong>
            <small>{userEmail}</small>
            <small className="ros-usermenu-profile">{profileText}</small>
          </div>

          {visibleIds.has("settings") && (
            <button type="button" onClick={() => selectSection("settings")}>
              <ShellMotionIcon name="settings" size={15} />
              {t("shell.user.preferences", "Preferências")}
            </button>
          )}

          {/*
            SEM GUARDA DE PERMISSAO, e a ausencia e a decisao. A rota do
            servidor exige `system.access`, o piso que todo cargo tem: esconder
            o botao atras de qualquer outra permissao condicionaria um direito
            do titular a um privilegio, que e exatamente o que o servidor
            recusou fazer.
          */}
          <button
            type="button"
            onClick={() => {
              setUserMenuOpen(false);
              setPersonalDataOpen(true);
            }}
          >
            <ShieldCheck size={15} />
            {t("shell.user.personalData")}
          </button>

          <ThemeControlsScope>
            {({ preference: themePreference }) => (
              <div
                className="ros-usermenu-theme"
                role="group"
                aria-label={t("shell.user.theme", "Tema")}
              >
                <span>{t("shell.user.theme", "Tema")}</span>
                <div className="ros-usermenu-theme-row">
                  <button
                    type="button"
                    aria-pressed={themePreference === "light"}
                    className={themePreference === "light" ? "is-active" : ""}
                    onClick={() =>
                      applyTheme("light", themeOriginOf(userButtonRef.current))
                    }
                  >
                    <Sun size={14} />
                    {t("shell.user.themeLight", "Claro")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={themePreference === "dark"}
                    className={themePreference === "dark" ? "is-active" : ""}
                    onClick={() =>
                      applyTheme("dark", themeOriginOf(userButtonRef.current))
                    }
                  >
                    <Moon size={14} />
                    {t("shell.user.themeDark", "Escuro")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={themePreference === "system"}
                    className={themePreference === "system" ? "is-active" : ""}
                    onClick={() =>
                      applyTheme("system", themeOriginOf(userButtonRef.current))
                    }
                  >
                    <Monitor size={14} />
                    {t("shell.user.themeSystem", "Sistema")}
                  </button>
                </div>
              </div>
            )}
          </ThemeControlsScope>

          <div className="ros-usermenu-hints">
            <Keyboard size={14} aria-hidden="true" />
            <span>
              {t("shell.user.shortcuts", "Busca")} <kbd>Ctrl K</kbd>
            </span>
          </div>

          {canCloseShift && visibleIds.has("cash") && (
            <button type="button" onClick={() => selectSection("cash")}>
              <ShellMotionIcon name="cash" size={15} />
              {t("shell.user.closeShift", "Encerrar turno")}
            </button>
          )}

          {user?.isSuperAdmin && (
            <a href="/platform">
              <ShieldCheck size={15} />
              {t("nav.platform")}
            </a>
          )}

          {onLogout && (
            <button
              type="button"
              className="ros-usermenu-logout"
              onClick={onLogout}
            >
              <LogOut size={15} />
              {t("nav.logout")}
            </button>
          )}
        </div>
      )}

      {paletteLoadState !== "idle" && !paletteOpen && (
        <div
          className={`ros-command-palette-notice is-${paletteLoadState}`}
          role={paletteLoadState === "error" ? "alert" : "status"}
          aria-live={paletteLoadState === "error" ? "assertive" : "polite"}
        >
          {paletteLoadState === "loading" ? (
            <>
              <ShellMotionIcon name="search" size={17} />
              <span>
                {t("shell.search.loading", {
                  defaultValue: "Abrindo busca global…",
                })}
              </span>
              <input
                ref={paletteBufferRef}
                className="ros-command-palette-buffer"
                type="search"
                defaultValue={pendingPaletteQueryRef.current}
                onInput={(event) => {
                  pendingPaletteQueryRef.current = event.currentTarget.value;
                }}
                onCompositionStart={() => {
                  paletteBufferComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  paletteBufferComposingRef.current = false;
                  const readyRequest = paletteReadyRequestRef.current;
                  if (readyRequest === null) return;
                  window.requestAnimationFrame(() => {
                    commitPaletteOpen(readyRequest);
                  });
                }}
                aria-label={t("shell.search.inputAria", {
                  defaultValue: "Digite para buscar enquanto a busca abre",
                })}
                placeholder={t("shell.search.inputPlaceholder", {
                  defaultValue: "Buscar…",
                })}
                autoComplete="off"
                spellCheck={false}
              />
            </>
          ) : (
            <>
              <ShellMotionIcon name="alerts" size={17} />
              <span>
                {t("shell.search.loadError", {
                  defaultValue: "Não foi possível carregar a busca.",
                })}
              </span>
              <button type="button" onClick={openPalette}>
                {t("common.retry", { defaultValue: "Tentar novamente" })}
              </button>
            </>
          )}
        </div>
      )}

      {/* ===== Busca global (command palette real) ===== */}
      <DialogPresence>
        {paletteOpen && (
          <Suspense
            fallback={
              <div
                className="ros-command-palette-loading"
                role="status"
                aria-live="polite"
              >
                <div>
                  <ShellMotionIcon name="search" />
                  <span>
                    {t("shell.search.loading", {
                      defaultValue: "Abrindo busca global…",
                    })}
                  </span>
                </div>
              </div>
            }
          >
            <CommandPalette
              token={token}
              open
              initialTerm={pendingPaletteQueryRef.current}
              onClose={closePalette}
              sections={paletteSections}
              onNavigate={(sectionId) => {
                suppressPaletteFocusRestoreRef.current = true;
                selectSection(sectionId as AppSection);
              }}
              onOpenTable={(tableId) => {
                suppressPaletteFocusRestoreRef.current = true;
                if (onOpenTable) onOpenTable(tableId);
                else selectSection("floor");
              }}
              permissions={user?.permissions ?? []}
            />
          </Suspense>
        )}
      </DialogPresence>

      {/* ===== Meus dados (LGPD art. 18 — o titular sobre si mesmo) ===== */}
      <DialogPresence>
        {personalDataOpen && token && (
          <Suspense
            fallback={
              <div
                className="ros-command-palette-loading"
                role="status"
                aria-live="polite"
              >
                <div>
                  <ShieldCheck size={18} aria-hidden="true" />
                  <span>{t("shell.user.personalDataLoading")}</span>
                </div>
              </div>
            }
          >
            <MyPersonalDataModal
              token={token}
              onClose={() => setPersonalDataOpen(false)}
            />
          </Suspense>
        )}
      </DialogPresence>

      {/* ===== Conteúdo + topbar ===== */}
      <main
        ref={mainRef}
        id="main-content"
        className="app-main"
        data-active-section={activeSection}
        tabIndex={-1}
        inert={backgroundBlocked ? true : undefined}
        aria-hidden={backgroundBlocked ? true : undefined}
        aria-label={`${t(`nav.${activeItem.id}.label`)} — ${t(`nav.${activeItem.id}.desc`)}`}
      >
        <header
          className="app-topbar"
          inert={shellBlocked ? true : undefined}
          data-condensed={condensed ? "true" : undefined}
        >
          {/* A chave remonta o bloco a cada tela: o icone estala e o titulo
              sobe uma vez (operations-shell-v2.css), sem laco nenhum. */}
          <div className="app-topbar-left" key={activeItem.id}>
            {activeItem.id !== "ai" && (
              <span className="app-page-icon" aria-hidden="true" key={pageIconPlay}>
                {activeItem.icon}
              </span>
            )}
            <div className="app-page-title">
              <span>{t(`nav.${activeItem.id}.desc`)}</span>
              <h1>{t(`nav.${activeItem.id}.label`)}</h1>
            </div>
          </div>

          <div className="app-topbar-actions">
            {brandLens.enabled ? (
              <Suspense fallback={<span aria-hidden="true" />}>
                <BrandShellPiece section={activeItem.id} />
              </Suspense>
            ) : null}
            <ShellSignalStrip
              networkOnline={networkOnline}
              eventState={connection}
              dataState={aggregatedData?.state}
              dataUpdatedAt={aggregatedData?.updatedAt ?? 0}
            />
            <LiveShiftChip
              token={token}
              canViewShift={canViewShift}
              canCloseShift={canCloseShift}
              connection={connection}
              lastEventAt={realtimeLastEventAt ?? null}
              transport={realtimeTransport ?? null}
              disconnectReason={realtimeDisconnectReason ?? null}
              onSyncNow={() => onRefresh?.()}
              onReconnect={() => onReconnect?.()}
              onViewActivity={() => {
                if (onOpenAlerts) onOpenAlerts();
                else selectSection("alerts");
              }}
              onGoToCash={() => selectSection("cash")}
            />

            {/* Os dois selos de estado ficam juntos; depois os botoes redondos. */}
            {helpEnabled && onOpenHelp ? (
              <HelpButton compact onClick={onOpenHelp} />
            ) : null}

            {canViewAlerts && (
              <AlertsBell
                onOpenCenter={(alertId) => {
                  if (onOpenAlerts) {
                    cancelPendingPaletteLoad();
                    onOpenAlerts(alertId);
                  } else {
                    selectSection("alerts");
                  }
                }}
              />
            )}

            <ThemeControlsScope>
              {({ resolved: resolvedTheme, preference: themePreference }) => (
                <div className="ros-theme-anchor">
                  <button
                    ref={themeButtonRef}
                    type="button"
                    className="ros-theme-toggle"
                    onClick={handleThemeClick}
                    onPointerDown={handleThemePointerDown}
                    onPointerUp={handleThemePointerUp}
                    onPointerLeave={handleThemePointerUp}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      themeHoldFiredRef.current = true;
                      cancelPendingPaletteLoad();
                      setThemeMenuOpen(true);
                    }}
                    onKeyDown={(event) => {
                      // Caminho de teclado descobrivel para o menu (o hold e so ponteiro).
                      if (
                        event.key === "ArrowDown" ||
                        event.key === "ArrowUp"
                      ) {
                        event.preventDefault();
                        themeHoldFiredRef.current = true;
                        cancelPendingPaletteLoad();
                        setThemeMenuOpen(true);
                      }
                    }}
                    aria-label={
                      resolvedTheme === "dark"
                        ? t("shell.theme.toLight", "Mudar para tema claro")
                        : t("shell.theme.toDark", "Mudar para tema escuro")
                    }
                    title={
                      resolvedTheme === "dark"
                        ? t("shell.theme.toLight", "Mudar para tema claro")
                        : t("shell.theme.toDark", "Mudar para tema escuro")
                    }
                    aria-haspopup="dialog"
                    aria-expanded={themeMenuOpen}
                  >
                    <ThemeGlyph mode={resolvedTheme} />
                  </button>

                  {themeMenuPresence.present && (
                    <div
                      ref={themeMenuRef}
                      className="ros-theme-menu"
                      {...themeMenuPresence.props}
                      role="dialog"
                      aria-label={t("shell.user.theme", "Tema")}
                      onKeyDown={trapTabKey}
                    >
                      {(
                        [
                          ["light", t("shell.user.themeLight", "Claro"), Sun],
                          ["dark", t("shell.user.themeDark", "Escuro"), Moon],
                          [
                            "system",
                            t("shell.user.themeSystem", "Sistema"),
                            Monitor,
                          ],
                        ] as const
                      ).map(([value, label, Icon]) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={themePreference === value}
                          className={
                            themePreference === value ? "is-active" : ""
                          }
                          onClick={() =>
                            applyTheme(
                              value,
                              themeOriginOf(themeButtonRef.current),
                            )
                          }
                        >
                          <Icon size={14} />
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </ThemeControlsScope>
          </div>
        </header>

        <div className="app-content">{children}</div>
      </main>

      {/* ===== Sinapse (launcher flutuante, desligado: ver a constante) ===== */}
      {SINAPSE_FLOATING_LAUNCHER && onAskSinapse && activeSection !== "ai" && (
        <button
          type="button"
          className={`sinapse-fab${nudges.length > 0 ? " has-nudge" : ""}`}
          inert={shellBlocked ? true : undefined}
          aria-hidden={shellBlocked ? true : undefined}
          /*
           * O BOTAO LEVA AO LUGAR QUE ELE NOMEIA.
           *
           * Quando ha um aviso, o rotulo do botao E o titulo do aviso — e ate
           * hoje clicar nele abria uma CONVERSA VAZIA, nao o aviso. A pessoa
           * lia "Risco de ruptura de estoque", clicava, e caia num campo de
           * texto piscando. Agora o aviso leva ao Comando do turno, onde ele
           * esta na fila de decisoes; a conversa so abre quando o botao esta
           * no estado neutro, que e quando ele de fato convida a perguntar.
           */
          onClick={() => {
            cancelPendingPaletteLoad();
            onAskSinapse(!topNudge);
          }}
          title={
            topNudge
              ? t("shell.sinapse.nudgeTitle", {
                  title: topNudge.title,
                  message: topNudge.message,
                })
              : t("shell.sinapse.askFull")
          }
          aria-label={
            topNudge
              ? t("shell.sinapse.nudgeAria", {
                  count: nudges.length,
                  title: topNudge.title,
                })
              : t("shell.sinapse.ask")
          }
        >
          <i className="ros-sinapse-mark" aria-hidden="true" />
          <span>{topNudge ? topNudge.title : t("shell.sinapse.ask")}</span>
          {nudges.length > 0 && (
            <em className="sinapse-fab-badge">{nudges.length}</em>
          )}
        </button>
      )}

      {/* ===== Mobile: barra inferior (5 itens, "Mais" abre a central) ===== */}
      {isMobile && (
        <nav
          className="ros-bottom-bar"
          aria-label={t("shell.dockAria")}
          inert={shellBlocked ? true : undefined}
          aria-hidden={shellBlocked ? true : undefined}
        >
          {mobileBarSections.map((section) => (
            <a
              key={section.id}
              href={dashboardSectionPath(section.id)}
              className={section.id === activeSection ? "is-active" : ""}
              onClick={(event) => selectSectionLink(event, section.id)}
              onFocus={() => signalSectionIntent(section.id)}
              onPointerDown={() => signalSectionIntent(section.id)}
              onPointerEnter={() => scheduleSectionIntent(section.id)}
              onPointerLeave={cancelSectionIntent}
              aria-current={section.id === activeSection ? "page" : undefined}
            >
              <span className="ros-bottom-icon">
                {section.icon}
                {renderBadge(section.id, true, true)}
              </span>
              <span>{t(`nav.${section.id}.label`)}</span>
            </a>
          ))}
          <button
            type="button"
            className={modulesOpen ? "is-active" : ""}
            data-modules="trigger"
            onClick={(event) => {
              cancelPendingPaletteLoad();
              modulesOpenerRef.current = event.currentTarget;
              openModules();
            }}
            aria-haspopup="dialog"
            aria-expanded={modulesOpen}
            aria-controls="ros-modules-center"
          >
            <span className="ros-bottom-icon">
              <ShellMotionIcon name="modules" />
            </span>
            <span>{t("shell.modules.more", "Mais")}</span>
          </button>
        </nav>
      )}
    </div>
  );
}
