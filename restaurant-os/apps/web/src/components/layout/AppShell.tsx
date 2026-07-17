import {
  BarChart3,
  Bike,
  BookOpenText,
  Brain as Bot,
  CalendarDays,
  ChefHat,
  ChevronRight as CaretRight,
  ClipboardList,
  CreditCard,
  Ellipsis as DotsThreeOutline,
  History as ClockClockwise,
  Landmark,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Map,
  Menu,
  Moon,
  PackageOpen,
  PanelLeft as SidebarSimple,
  PlugZap,
  RefreshCw,
  Search as MagnifyingGlass,
  Settings,
  ShieldCheck,
  Siren,
  Sparkles,
  Sun,
  Table2,
  Users,
  Wine,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertsBell } from "../alerts/AlertsBell";
import { useTheme } from "../../design-system/v2/theme";
import { Button, RealtimeStatus } from "../../ui/components";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/auth-context";
import { api } from "../../lib/api";
import { useIdleLogout } from "../../lib/use-idle-logout";
import { formatTime } from "../../ui/formatters";
import {
  dashboardSectionPath,
  type DashboardSection,
} from "../../lib/dashboard-route";
import "../../features/shell/operations-shell-v2.css";
import { RestaurantOsMark } from "../../design-system/v2/BrandMark";
import { acquireBodyScrollLock } from "../../ui/dialog-lifecycle";

export type AppSection = DashboardSection;

/**
 * O topbar e a unica fonte do titulo da rota. As telas internas podem ter
 * chamadas editoriais e titulos de secao, mas nao repetem o nome da pagina.
 */
type AppShellProps = {
  activeSection: AppSection;
  onSectionChange: (section: AppSection) => void;
  availableSections?: AppSection[];
  profileLabel?: string;
  focused?: boolean;
  userName?: string;
  userEmail?: string;
  realtimeActive?: boolean;
  realtimeConnecting?: boolean;
  realtimeTransport?: string | null;
  realtimeLastEventAt?: string | null;
  realtimeDisconnectReason?: string | null;
  onRefresh?: () => void;
  onLogout?: () => void;
  onOpenAlerts?: (alertId?: string) => void;
  /** Launcher global da Sinapse — presente em toda tela (o sangue do sistema). Rotulos via i18n. */
  onAskSinapse?: () => void;
  children: ReactNode;
};

type MobileMenuCloseFocus = "trigger" | "main";
type CommandPaletteCloseFocus = "opener" | "main";

// Rotulos e descricoes dos grupos vivem em shell.navGroups.* (i18n).
const NAV_GROUPS = [
  { id: "now" },
  { id: "service" },
  { id: "management" },
  { id: "system" },
] as const;

const COLLAPSED_RAIL_PRIORITY: AppSection[] = [
  "overview",
  "floor",
  "kitchen",
  "alerts",
  "delivery",
  "tables",
];

const MOBILE_MENU_FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

const COMMAND_PALETTE_FOCUSABLE_SELECTOR = [
  "input:not([disabled])",
  "a[href]",
  "button:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function mobileMenuFocusableElements(sidebar: HTMLElement) {
  return Array.from(
    sidebar.querySelectorAll<HTMLElement>(MOBILE_MENU_FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      element.getClientRects().length > 0 &&
      !element.closest('[inert], [aria-hidden="true"]'),
  );
}

function commandPaletteFocusableElements(dialog: HTMLElement) {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(COMMAND_PALETTE_FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      element.getClientRects().length > 0 &&
      !element.closest('[inert], [aria-hidden="true"]'),
  );
}

function commandResultLinks(container: HTMLElement | null) {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLAnchorElement>(".ros-command-results > a"),
  ).filter((element) => element.getClientRects().length > 0);
}

function activeCommandOpener(fallback: HTMLElement | null) {
  const activeElement = document.activeElement;
  return activeElement instanceof HTMLElement && activeElement !== document.body
    ? activeElement
    : fallback;
}

// Rotulos e descricoes das secoes vivem em nav.<id>.label / nav.<id>.desc (i18n).
const sections: Array<{
  id: AppSection;
  group: "now" | "service" | "management" | "system";
  icon: ReactNode;
}> = [
  { id: "overview", group: "now", icon: <LayoutDashboard size={18} /> },
  { id: "floor", group: "now", icon: <Map size={18} /> },
  { id: "tables", group: "service", icon: <Table2 size={18} /> },
  { id: "kitchen", group: "now", icon: <ChefHat size={18} /> },
  { id: "bar", group: "now", icon: <Wine size={18} /> },
  { id: "orders", group: "service", icon: <ClipboardList size={18} /> },
  { id: "billing", group: "service", icon: <CreditCard size={18} /> },
  { id: "cash", group: "management", icon: <Landmark size={18} /> },
  { id: "menu", group: "management", icon: <BookOpenText size={18} /> },
  { id: "inventory", group: "management", icon: <PackageOpen size={18} /> },
  { id: "customers", group: "service", icon: <Users size={18} /> },
  { id: "reservations", group: "service", icon: <CalendarDays size={18} /> },
  { id: "alerts", group: "now", icon: <Siren size={18} /> },
  { id: "reports", group: "management", icon: <BarChart3 size={18} /> },
  { id: "integrations", group: "system", icon: <PlugZap size={18} /> },
  { id: "onboarding", group: "system", icon: <ListChecks size={18} /> },
  { id: "delivery", group: "now", icon: <Bike size={18} /> },
  { id: "ai", group: "system", icon: <Bot size={18} /> },
  { id: "settings", group: "system", icon: <Settings size={18} /> },
];

export function AppShell({
  activeSection,
  onSectionChange,
  availableSections,
  profileLabel,
  focused = false,
  userName = "Administrador",
  userEmail = "admin@demo.com",
  realtimeActive = false,
  realtimeConnecting = false,
  realtimeTransport,
  realtimeLastEventAt,
  realtimeDisconnectReason,
  onRefresh,
  onLogout,
  onOpenAlerts,
  onAskSinapse,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isCompactNavigation, setIsCompactNavigation] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 980px)").matches
      : false,
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("ros-sidebar-collapsed") === "true";
  });
  const [navSearchOpen, setNavSearchOpen] = useState(false);
  const [navSearch, setNavSearch] = useState("");
  const [collapsedMoreOpen, setCollapsedMoreOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const commandDialogRef = useRef<HTMLElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);
  const commandTriggerRef = useRef<HTMLButtonElement | null>(null);
  const collapsedMoreButtonRef = useRef<HTMLButtonElement | null>(null);
  const collapsedMorePanelRef = useRef<HTMLElement | null>(null);
  const collapsedMoreCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasCollapsedMoreOpenRef = useRef(false);
  const restoreCollapsedMoreFocusRef = useRef(true);
  const commandOpenerRef = useRef<HTMLElement | null>(null);
  const focusAfterCommandCloseRef = useRef<CommandPaletteCloseFocus>("opener");
  const wasCommandOpenRef = useRef(false);
  const navSearchOpenRef = useRef(navSearchOpen);
  const mobileMenuOpenerRef = useRef<HTMLElement | null>(null);
  const focusAfterMobileCloseRef = useRef<MobileMenuCloseFocus>("trigger");
  const wasMobileOpenRef = useRef(false);
  const previousSectionRef = useRef(activeSection);
  const { user, token } = useAuth();
  const { t } = useTranslation();
  const { resolved: resolvedTheme, toggle: toggleTheme } = useTheme();
  useIdleLogout();
  const profileText = profileLabel ?? t("shell.profileFallback");
  navSearchOpenRef.current = navSearchOpen;
  const mobileMenuActive = isCompactNavigation && mobileOpen;
  const mobileBackgroundUnavailable = mobileMenuActive || navSearchOpen;
  const sidebarUnavailable =
    navSearchOpen || (isCompactNavigation && !mobileMenuActive);
  const collapsedDesktopNavigation = sidebarCollapsed && !isCompactNavigation;

  useEffect(() => {
    const compactNavigation = window.matchMedia("(max-width: 980px)");
    const synchronizeNavigationMode = (matches: boolean) => {
      setIsCompactNavigation(matches);
      if (!matches) {
        focusAfterMobileCloseRef.current = "main";
        setMobileOpen(false);
      }
    };
    const handleNavigationModeChange = (event: MediaQueryListEvent) => {
      synchronizeNavigationMode(event.matches);
    };

    synchronizeNavigationMode(compactNavigation.matches);
    compactNavigation.addEventListener("change", handleNavigationModeChange);
    return () => {
      compactNavigation.removeEventListener(
        "change",
        handleNavigationModeChange,
      );
    };
  }, []);

  // Fase 9 (Salto 3): a Sinapse te chamando — badge de nudge no launcher global.
  const initiativeQuery = useQuery({
    queryKey: ["brain", "initiative"],
    queryFn: () => api.brainInitiative(token as string),
    enabled: Boolean(token && onAskSinapse),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  const nudges = initiativeQuery.data?.nudges ?? [];
  const topNudge = nudges[0] ?? null;
  const visibleSections = useMemo(
    () =>
      availableSections
        ? sections.filter((section) => availableSections.includes(section.id))
        : sections,
    [availableSections],
  );

  const activeItem = useMemo(() => {
    return (
      visibleSections.find((section) => section.id === activeSection) ??
      visibleSections[0] ??
      sections[0]
    );
  }, [activeSection, visibleSections]);

  const collapsedRailSections = useMemo(() => {
    const preferredSections = COLLAPSED_RAIL_PRIORITY.map((sectionId) =>
      visibleSections.find((section) => section.id === sectionId),
    ).filter((section): section is (typeof sections)[number] =>
      Boolean(section),
    );
    const orderedSections = [activeItem, ...preferredSections];

    return orderedSections
      .filter(
        (section, index, collection) =>
          collection.findIndex((candidate) => candidate.id === section.id) ===
          index,
      )
      .slice(0, 5);
  }, [activeItem, visibleSections]);

  const groupedSections = useMemo(() => {
    return visibleSections.reduce<
      Record<(typeof sections)[number]["group"], typeof sections>
    >(
      (acc, section) => {
        acc[section.group].push(section);
        return acc;
      },
      {
        now: [],
        service: [],
        management: [],
        system: [],
      },
    );
  }, [visibleSections]);

  const commandResults = useMemo(() => {
    const normalizedSearch = navSearch.trim().toLocaleLowerCase("pt-BR");
    if (!normalizedSearch) return visibleSections.slice(0, 8);
    return visibleSections.filter((section) => {
      const label = String(t(`nav.${section.id}.label`));
      const description = String(t(`nav.${section.id}.desc`));
      return `${label} ${description}`
        .toLocaleLowerCase("pt-BR")
        .includes(normalizedSearch);
    });
  }, [navSearch, t, visibleSections]);

  useEffect(() => {
    const openCommand = (event: KeyboardEvent) => {
      const target = event.target;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (navSearchOpen) {
          commandInputRef.current?.focus({ preventScroll: true });
          return;
        }
        commandOpenerRef.current = activeCommandOpener(
          commandTriggerRef.current,
        );
        focusAfterCommandCloseRef.current = "opener";
        setNavSearchOpen(true);
        return;
      }

      if (!isTyping && event.key === "/") {
        event.preventDefault();
        commandOpenerRef.current = activeCommandOpener(
          commandTriggerRef.current,
        );
        focusAfterCommandCloseRef.current = "opener";
        setNavSearchOpen(true);
      }
    };

    window.addEventListener("keydown", openCommand);
    return () => window.removeEventListener("keydown", openCommand);
  }, [navSearchOpen]);

  useEffect(() => {
    if (!navSearchOpen) {
      if (!wasCommandOpenRef.current) return;
      wasCommandOpenRef.current = false;
      setNavSearch("");

      const requestedTarget =
        focusAfterCommandCloseRef.current === "main"
          ? mainRef.current
          : commandOpenerRef.current?.isConnected
            ? commandOpenerRef.current
            : commandTriggerRef.current;
      const restoreFrame = window.requestAnimationFrame(() => {
        requestedTarget?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(restoreFrame);
    }

    wasCommandOpenRef.current = true;
    const focusFrame = window.requestAnimationFrame(() => {
      commandInputRef.current?.focus({ preventScroll: true });
    });
    const handleDialogKeyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        focusAfterCommandCloseRef.current = "opener";
        setNavSearchOpen(false);
        return;
      }

      if (event.key !== "Tab" || !commandDialogRef.current) return;
      const focusable = commandPaletteFocusableElements(
        commandDialogRef.current,
      );
      if (focusable.length === 0) {
        event.preventDefault();
        commandDialogRef.current.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (
        event.shiftKey &&
        (active === first || !commandDialogRef.current.contains(active))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !commandDialogRef.current.contains(active))
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleDialogKeyboard);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleDialogKeyboard);
    };
  }, [navSearchOpen]);

  useEffect(() => {
    if (!navSearchOpen) return;
    return acquireBodyScrollLock();
  }, [navSearchOpen]);

  useEffect(() => {
    if (!collapsedMoreOpen) {
      if (!wasCollapsedMoreOpenRef.current) return;
      wasCollapsedMoreOpenRef.current = false;

      if (!restoreCollapsedMoreFocusRef.current) {
        restoreCollapsedMoreFocusRef.current = true;
        return;
      }

      const restoreFrame = window.requestAnimationFrame(() => {
        collapsedMoreButtonRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(restoreFrame);
    }

    wasCollapsedMoreOpenRef.current = true;
    const focusFrame = window.requestAnimationFrame(() => {
      collapsedMoreCloseButtonRef.current?.focus({ preventScroll: true });
    });

    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (collapsedMorePanelRef.current?.contains(target)) return;
      if (collapsedMoreButtonRef.current?.contains(target)) return;
      restoreCollapsedMoreFocusRef.current = true;
      setCollapsedMoreOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      restoreCollapsedMoreFocusRef.current = true;
      setCollapsedMoreOpen(false);
    };

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [collapsedMoreOpen]);

  useEffect(() => {
    if (collapsedDesktopNavigation && !navSearchOpen) return;
    restoreCollapsedMoreFocusRef.current = false;
    setCollapsedMoreOpen(false);
  }, [collapsedDesktopNavigation, navSearchOpen]);

  function toggleSidebar() {
    setSidebarCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem("ros-sidebar-collapsed", String(next));
      return next;
    });
  }

  useEffect(() => {
    document.title = `${t(`nav.${activeItem.id}.label`)} · Restaurant OS`;

    if (mobileMenuActive) return;
    if (previousSectionRef.current === activeSection) return;
    previousSectionRef.current = activeSection;
    const focusFrame = window.requestAnimationFrame(() => {
      mainRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(focusFrame);
  }, [activeItem.id, activeSection, mobileMenuActive, t]);

  useEffect(() => {
    if (!mobileMenuActive) {
      if (!wasMobileOpenRef.current) return;
      wasMobileOpenRef.current = false;

      const requestedTarget =
        focusAfterMobileCloseRef.current === "main"
          ? mainRef.current
          : mobileMenuOpenerRef.current?.isConnected
            ? mobileMenuOpenerRef.current
            : menuButtonRef.current;
      const restoreFrame = window.requestAnimationFrame(() => {
        requestedTarget?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(restoreFrame);
    }

    wasMobileOpenRef.current = true;
    const releaseBodyScrollLock = acquireBodyScrollLock();

    const focusFrame = window.requestAnimationFrame(() => {
      if (navSearchOpenRef.current) return;
      const sidebar = sidebarRef.current;
      if (!sidebar) return;
      const initialFocus =
        sidebar.querySelector<HTMLElement>(".sidebar-close") ??
        sidebar.querySelector<HTMLElement>(".app-nav-link.is-active") ??
        mobileMenuFocusableElements(sidebar)[0] ??
        sidebar;
      initialFocus.focus({ preventScroll: true });
    });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (navSearchOpenRef.current) return;
      if (event.key !== "Escape") return;
      event.preventDefault();
      focusAfterMobileCloseRef.current = "trigger";
      setMobileOpen(false);
    };
    const containFocus = (event: KeyboardEvent) => {
      if (navSearchOpenRef.current) return;
      if (event.key !== "Tab" || !sidebarRef.current) return;

      const focusable = mobileMenuFocusableElements(sidebarRef.current);
      if (focusable.length === 0) {
        event.preventDefault();
        sidebarRef.current.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (
        event.shiftKey &&
        (active === first || !sidebarRef.current.contains(active))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !sidebarRef.current.contains(active))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("keydown", containFocus);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("keydown", containFocus);
      releaseBodyScrollLock();
    };
  }, [mobileMenuActive]);

  function selectSection(section: AppSection) {
    restoreCollapsedMoreFocusRef.current = false;
    setCollapsedMoreOpen(false);
    onSectionChange(section);
    if (mobileMenuActive) {
      focusAfterMobileCloseRef.current = "main";
      setMobileOpen(false);
      return;
    }
    window.requestAnimationFrame(() => {
      mainRef.current?.focus({ preventScroll: true });
    });
  }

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

  function closeMobileMenu() {
    focusAfterMobileCloseRef.current = "trigger";
    setMobileOpen(false);
  }

  function openMobileMenu() {
    mobileMenuOpenerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : menuButtonRef.current;
    focusAfterMobileCloseRef.current = "trigger";
    setMobileOpen(true);
  }

  function openCommandPalette() {
    commandOpenerRef.current = activeCommandOpener(commandTriggerRef.current);
    focusAfterCommandCloseRef.current = "opener";
    setNavSearchOpen(true);
  }

  function closeCommandPalette(
    focusTarget: CommandPaletteCloseFocus = "opener",
  ) {
    focusAfterCommandCloseRef.current = focusTarget;
    setNavSearchOpen(false);
  }

  function handleCommandInputKeyDown(
    event: ReactKeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = commandResultLinks(commandDialogRef.current);
    if (links.length === 0) return;
    event.preventDefault();
    (event.key === "ArrowDown" ? links[0] : links[links.length - 1]).focus();
  }

  function handleCommandResultsKeyDown(
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const links = commandResultLinks(event.currentTarget);
    if (links.length === 0) return;

    const activeIndex = links.findIndex(
      (link) => link === document.activeElement,
    );
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? links.length - 1
          : event.key === "ArrowDown"
            ? (activeIndex + 1) % links.length
            : activeIndex <= 0
              ? links.length - 1
              : activeIndex - 1;

    event.preventDefault();
    links[nextIndex].focus();
  }

  const realtimeLabel = realtimeActive
    ? t("nav.realtimeActive")
    : realtimeConnecting
      ? t("nav.realtimeConnecting")
      : t("nav.realtimeOffline");
  const realtimeDetails = realtimeActive
    ? [
        realtimeTransport
          ? t("shell.realtime.transport", { transport: realtimeTransport })
          : null,
        realtimeLastEventAt
          ? t("shell.realtime.lastEvent", {
              time: formatTime(realtimeLastEventAt),
            })
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : realtimeDisconnectReason || realtimeLabel;

  return (
    <div
      className={`app-shell app-shell-refined ros-operations-shell${focused ? " is-role-focused" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
      data-ui-version="2"
      data-density="comfortable"
    >
      <a
        className="skip-link"
        href="#main-content"
        inert={mobileBackgroundUnavailable ? true : undefined}
        aria-hidden={mobileBackgroundUnavailable ? true : undefined}
      >
        {t("shell.skipToContent")}
      </a>

      <aside
        ref={sidebarRef}
        id="primary-navigation"
        className={
          mobileMenuActive
            ? "app-sidebar ros-sidebar is-open"
            : "app-sidebar ros-sidebar"
        }
        role={mobileMenuActive ? "dialog" : undefined}
        aria-modal={mobileMenuActive ? true : undefined}
        tabIndex={mobileMenuActive ? -1 : undefined}
        inert={sidebarUnavailable ? true : undefined}
        aria-label={t("shell.navAria")}
      >
        <div className="app-brand ros-brand">
          <div className="app-brand-mark ros-brand-mark" aria-hidden="true">
            <RestaurantOsMark width={25} height={25} />
          </div>

          <div className="app-brand-copy">
            <strong>Restaurant OS</strong>
            <span>{t("shell.brandTagline")}</span>
          </div>

          <button
            type="button"
            className="ros-sidebar-collapse"
            onClick={toggleSidebar}
            aria-label={
              sidebarCollapsed ? t("shell.expandNav") : t("shell.collapseNav")
            }
            title={
              sidebarCollapsed ? t("shell.expandNav") : t("shell.collapseNav")
            }
          >
            <SidebarSimple
              size={18}
              strokeWidth={sidebarCollapsed ? 2.6 : 2}
            />
          </button>

          <button
            type="button"
            className="sidebar-close"
            onClick={closeMobileMenu}
            aria-label={t("shell.closeMenu")}
          >
            <X size={18} />
          </button>
        </div>

        <button
          ref={commandTriggerRef}
          type="button"
          className="ros-command-trigger"
          onClick={openCommandPalette}
          title={sidebarCollapsed ? t("shell.search.trigger") : undefined}
          aria-label={t("shell.search.triggerAria")}
          aria-haspopup="dialog"
          aria-expanded={navSearchOpen}
          aria-controls="ros-command-palette"
        >
          <MagnifyingGlass size={18} />
          <span>{t("shell.search.trigger")}</span>
          <kbd>⌘ K</kbd>
        </button>

        <div
          className="ros-operation-context"
          aria-label={t("shell.contextAria")}
          title={
            sidebarCollapsed
              ? `${profileText} · ${t("shell.shiftInProgress")}`
              : undefined
          }
        >
          <span className="ros-live-dot" aria-hidden="true" />
          <div>
            <strong>{profileText}</strong>
            <small>{t("shell.shiftInProgress")}</small>
          </div>
          <ClockClockwise size={18} aria-hidden="true" />
        </div>

        <nav
          className="app-nav"
          aria-label={t("shell.navAria")}
          inert={collapsedDesktopNavigation ? true : undefined}
          aria-hidden={collapsedDesktopNavigation ? true : undefined}
        >
          {NAV_GROUPS.filter(
            (group) => groupedSections[group.id].length > 0,
          ).map((group) => (
            <div key={group.id} className="app-nav-group">
              <span className="app-nav-group-label">
                <b>{t(`shell.navGroups.${group.id}.label`)}</b>
                <small>{t(`shell.navGroups.${group.id}.desc`)}</small>
              </span>

              {groupedSections[group.id].map((section) => (
                <a
                  key={section.id}
                  href={dashboardSectionPath(section.id)}
                  className={`app-nav-link${section.id === activeSection ? " is-active" : ""}`}
                  onClick={(event) => selectSectionLink(event, section.id)}
                  aria-current={
                    section.id === activeSection ? "page" : undefined
                  }
                  title={
                    sidebarCollapsed
                      ? String(t(`nav.${section.id}.label`))
                      : undefined
                  }
                >
                  <span className="app-nav-icon">{section.icon}</span>

                  <span className="app-nav-copy">
                    <strong>{t(`nav.${section.id}.label`)}</strong>
                    <small>{t(`nav.${section.id}.desc`)}</small>
                  </span>

                  <CaretRight
                    className="ros-nav-caret"
                    size={14}
                    strokeWidth={2.6}
                    aria-hidden="true"
                  />
                </a>
              ))}
            </div>
          ))}
        </nav>

        {collapsedDesktopNavigation && (
          <nav className="ros-collapsed-nav" aria-label={t("shell.railAria")}>
            {collapsedRailSections.map((section, index) => (
              <a
                key={section.id}
                href={dashboardSectionPath(section.id)}
                className={`app-nav-link${section.id === activeSection ? " is-active" : ""}`}
                data-rail-slot={index}
                onClick={(event) => selectSectionLink(event, section.id)}
                aria-current={section.id === activeSection ? "page" : undefined}
                aria-label={String(t(`nav.${section.id}.label`))}
                title={String(t(`nav.${section.id}.label`))}
              >
                <span className="app-nav-icon">{section.icon}</span>
              </a>
            ))}

            <button
              ref={collapsedMoreButtonRef}
              type="button"
              className="app-nav-link ros-rail-more-trigger"
              data-sidebar-more="trigger"
              onClick={() => {
                restoreCollapsedMoreFocusRef.current = true;
                setCollapsedMoreOpen((current) => !current);
              }}
              aria-label={t("shell.morePanel.openAria")}
              aria-expanded={collapsedMoreOpen}
              aria-haspopup="dialog"
              aria-controls="ros-sidebar-more-panel"
              title={t("shell.morePanel.moreTitle")}
            >
              <span className="app-nav-icon">
                <DotsThreeOutline size={19} aria-hidden="true" />
              </span>
            </button>
          </nav>
        )}

        <div className="sidebar-footer">
          <div className="user-chip" title={`${userName} · ${userEmail}`}>
            <div className="user-avatar">
              {userName.slice(0, 1).toUpperCase()}
            </div>

            <div>
              <strong>{userName}</strong>
              <span>{userEmail}</span>
            </div>
          </div>

          {user?.isSuperAdmin && (
            <a
              className="sidebar-logout sidebar-platform"
              href="/platform"
              aria-label={String(t("nav.platform"))}
              title={sidebarCollapsed ? String(t("nav.platform")) : undefined}
            >
              <ShieldCheck size={16} />
              {t("nav.platform")}
            </a>
          )}

          {onLogout && (
            <button
              type="button"
              className="sidebar-logout"
              onClick={onLogout}
              aria-label={String(t("nav.logout"))}
              title={sidebarCollapsed ? String(t("nav.logout")) : undefined}
            >
              <LogOut size={16} />
              {t("nav.logout")}
            </button>
          )}
        </div>
      </aside>

      {collapsedDesktopNavigation && collapsedMoreOpen && !navSearchOpen && (
        <section
          ref={collapsedMorePanelRef}
          id="ros-sidebar-more-panel"
          className="ros-rail-more-panel"
          data-sidebar-more="panel"
          role="dialog"
          aria-modal="false"
          aria-labelledby="ros-sidebar-more-title"
        >
          <header>
            <div>
              <span>{t("shell.morePanel.kicker")}</span>
              <h2 id="ros-sidebar-more-title">{t("shell.morePanel.title")}</h2>
            </div>
            <button
              ref={collapsedMoreCloseButtonRef}
              type="button"
              onClick={() => {
                restoreCollapsedMoreFocusRef.current = true;
                setCollapsedMoreOpen(false);
              }}
              aria-label={t("shell.morePanel.closeAria")}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div className="ros-rail-more-groups">
            {NAV_GROUPS.filter(
              (group) => groupedSections[group.id].length > 0,
            ).map((group) => (
              <div key={group.id} className="ros-rail-more-group">
                <strong>{t(`shell.navGroups.${group.id}.label`)}</strong>
                {groupedSections[group.id].map((section) => (
                  <a
                    key={section.id}
                    href={dashboardSectionPath(section.id)}
                    className={
                      section.id === activeSection ? "is-active" : undefined
                    }
                    onClick={(event) => selectSectionLink(event, section.id)}
                    aria-current={
                      section.id === activeSection ? "page" : undefined
                    }
                  >
                    <span>{section.icon}</span>
                    <span>
                      <b>{t(`nav.${section.id}.label`)}</b>
                      <small>{t(`nav.${section.id}.desc`)}</small>
                    </span>
                    <CaretRight size={14} strokeWidth={2.6} aria-hidden="true" />
                  </a>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {navSearchOpen && (
        <div
          className="ros-command-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCommandPalette();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") closeCommandPalette();
          }}
        >
          <section
            ref={commandDialogRef}
            id="ros-command-palette"
            className="ros-command-palette"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ros-command-title"
            aria-describedby="ros-command-help"
            tabIndex={-1}
          >
            <div className="ros-command-heading">
              <div>
                <span>{t("shell.command.kicker")}</span>
                <h2 id="ros-command-title">{t("shell.command.title")}</h2>
              </div>
              <button
                type="button"
                onClick={() => closeCommandPalette()}
                aria-label={t("shell.command.closeAria")}
              >
                <X size={18} />
              </button>
            </div>

            <p id="ros-command-help" className="ros-sr-only">
              {t("shell.command.help")}
            </p>

            <label className="ros-command-input">
              <MagnifyingGlass size={20} aria-hidden="true" />
              <input
                ref={commandInputRef}
                value={navSearch}
                onChange={(event) => setNavSearch(event.target.value)}
                onKeyDown={handleCommandInputKeyDown}
                placeholder={t("shell.command.placeholder")}
                aria-label={t("shell.command.inputAria")}
                aria-controls="ros-command-results"
              />
              <kbd>ESC</kbd>
            </label>

            <span className="ros-sr-only" role="status" aria-live="polite">
              {t("shell.command.results", { count: commandResults.length })}
            </span>

            <div
              id="ros-command-results"
              className="ros-command-results"
              role="region"
              aria-label={t("shell.command.resultsAria")}
              onKeyDown={handleCommandResultsKeyDown}
            >
              {commandResults.length === 0 ? (
                <div className="ros-command-empty">
                  <strong>{t("shell.command.emptyTitle")}</strong>
                  <span>{t("shell.command.emptyHint")}</span>
                </div>
              ) : (
                commandResults.map((section, index) => (
                  <a
                    key={section.id}
                    href={dashboardSectionPath(section.id)}
                    onClick={(event) => {
                      selectSectionLink(event, section.id);
                      if (event.defaultPrevented) closeCommandPalette("main");
                    }}
                  >
                    <span className="ros-command-result-icon">
                      {section.icon}
                    </span>
                    <span>
                      <strong>{t(`nav.${section.id}.label`)}</strong>
                      <small>{t(`nav.${section.id}.desc`)}</small>
                    </span>
                    <kbd>{index + 1}</kbd>
                  </a>
                ))
              )}
            </div>

            <footer>
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> {t("shell.command.navigate")}
              </span>
              <span>
                <kbd>↵</kbd> {t("shell.command.open")}
              </span>
              <span>{t("shell.command.footer")}</span>
            </footer>
          </section>
        </div>
      )}

      {mobileMenuActive && (
        <button
          type="button"
          className="app-sidebar-backdrop"
          onClick={closeMobileMenu}
          aria-label={t("shell.closeMenu")}
          inert={navSearchOpen ? true : undefined}
          aria-hidden={navSearchOpen ? true : undefined}
          tabIndex={-1}
        />
      )}

      <main
        ref={mainRef}
        id="main-content"
        className="app-main"
        data-active-section={activeSection}
        tabIndex={-1}
        inert={mobileBackgroundUnavailable ? true : undefined}
        aria-hidden={mobileBackgroundUnavailable ? true : undefined}
        aria-label={`${t(`nav.${activeItem.id}.label`)} — ${t(`nav.${activeItem.id}.desc`)}`}
      >
        <header className="app-topbar">
          <div className="app-topbar-left">
            <button
              ref={menuButtonRef}
              type="button"
              className="mobile-menu-button"
              onClick={openMobileMenu}
              aria-label={t("shell.openMenu")}
              aria-expanded={mobileMenuActive}
              aria-controls="primary-navigation"
            >
              <Menu size={20} />
            </button>

            <div className="app-page-title">
              <span>{t(`nav.${activeItem.id}.desc`)}</span>
              <h1>{t(`nav.${activeItem.id}.label`)}</h1>
            </div>
          </div>

          <div className="app-topbar-actions">
            <div
              className="ros-topbar-context"
              aria-label={t("shell.shiftContextAria")}
            >
              <span className="ros-live-dot" aria-hidden="true" />
              <div>
                <strong>{t("shell.currentShift")}</strong>
                <small>
                  {new Intl.DateTimeFormat("pt-BR", {
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                  }).format(new Date())}
                </small>
              </div>
            </div>

            <AlertsBell
              onOpenCenter={(alertId) => {
                if (onOpenAlerts) onOpenAlerts(alertId);
                else selectSection("alerts");
              }}
            />

            <Button
              variant="secondary"
              size="sm"
              icon={
                resolvedTheme === "dark" ? (
                  <Sun size={16} />
                ) : (
                  <Moon size={16} />
                )
              }
              className="topbar-theme-toggle"
              aria-label={
                resolvedTheme === "dark"
                  ? "Mudar para tema claro"
                  : "Mudar para tema escuro"
              }
              title={
                resolvedTheme === "dark"
                  ? "Mudar para tema claro"
                  : "Mudar para tema escuro"
              }
              onClick={toggleTheme}
            />

            <RealtimeStatus
              state={
                realtimeActive
                  ? "connected"
                  : realtimeConnecting
                    ? "reconnecting"
                    : "disconnected"
              }
              label={realtimeLabel}
              title={realtimeDetails}
            />

            {onRefresh && (
              <Button
                variant="secondary"
                size="sm"
                icon={<RefreshCw size={16} />}
                className="topbar-refresh"
                aria-label={t("nav.refresh")}
                title={t("nav.refresh")}
                onClick={onRefresh}
              >
                <span className="topbar-action-label">{t("nav.refresh")}</span>
              </Button>
            )}
          </div>
        </header>

        <div className="app-content">{children}</div>
      </main>

      {onAskSinapse && activeSection !== "ai" && (
        <button
          type="button"
          className={`sinapse-fab${nudges.length > 0 ? " has-nudge" : ""}`}
          inert={mobileBackgroundUnavailable ? true : undefined}
          aria-hidden={mobileBackgroundUnavailable ? true : undefined}
          onClick={onAskSinapse}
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
          <Sparkles size={18} />
          <span>{topNudge ? topNudge.title : t("shell.sinapse.ask")}</span>
          {nudges.length > 0 && (
            <em className="sinapse-fab-badge">{nudges.length}</em>
          )}
        </button>
      )}

      {focused && visibleSections.length > 1 && (
        <nav
          className="role-mobile-dock"
          aria-label={t("shell.dockAria")}
          inert={mobileBackgroundUnavailable ? true : undefined}
          aria-hidden={mobileBackgroundUnavailable ? true : undefined}
        >
          {visibleSections.slice(0, 5).map((section) => (
            <a
              key={section.id}
              href={dashboardSectionPath(section.id)}
              className={section.id === activeSection ? "is-active" : ""}
              onClick={(event) => selectSectionLink(event, section.id)}
              aria-current={section.id === activeSection ? "page" : undefined}
            >
              {section.icon}
              <span>{t(`nav.${section.id}.label`)}</span>
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}
