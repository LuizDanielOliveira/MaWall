import {
  BarChart3,
  BookOpenText,
  Bot,
  CalendarDays,
  ChefHat,
  ClipboardList,
  CreditCard,
  Landmark,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
  Map,
  Menu,
  PackageOpen,
  PlugZap,
  RefreshCw,
  Settings,
  ListChecks,
  Siren,
  Sparkles,
  Store,
  Bike,
  Table2,
  Users,
  Wine,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertsBell } from '../alerts/AlertsBell';
import { Button, RealtimeStatus } from '../../ui/components';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/auth-context';
import { api } from '../../lib/api';
import { useIdleLogout } from '../../lib/use-idle-logout';
import { formatTime } from '../../ui/formatters';
import {
  dashboardSectionPath,
  type DashboardSection,
} from '../../lib/dashboard-route';

export type AppSection = DashboardSection;

/**
 * Seções que NÃO renderizam um cabeçalho próprio (kicker + título) — só nelas o
 * topbar exibe o título. As demais telas já têm seu próprio header, então o
 * topbar não repete (evita título duplicado).
 */
const SECTIONS_WITH_TOPBAR_TITLE = new Set<AppSection>([
  'overview',
  'floor',
  'tables',
]);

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
  /** Launcher global da Sinapse — presente em toda tela (o sangue do sistema). */
  onAskSinapse?: () => void;
  children: ReactNode;
};

type MobileMenuCloseFocus = 'trigger' | 'main';

const MOBILE_MENU_FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function mobileMenuFocusableElements(sidebar: HTMLElement) {
  return Array.from(
    sidebar.querySelectorAll<HTMLElement>(MOBILE_MENU_FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      element.getClientRects().length > 0 &&
      !element.closest('[inert], [aria-hidden="true"]'),
  );
}

const sections: Array<{
  id: AppSection;
  label: string;
  description: string;
  group: 'operation' | 'management' | 'system';
  icon: ReactNode;
}> = [
  {
    id: 'overview',
    label: 'Visão geral',
    description: 'Resumo da operação',
    group: 'operation',
    icon: <LayoutDashboard size={18} />,
  },
  {
    id: 'floor',
    label: 'Mapa do salão',
    description: 'Mesas em tempo real',
    group: 'operation',
    icon: <Map size={18} />,
  },
  {
    id: 'tables',
    label: 'Mesas',
    description: 'Atendimentos e sessões',
    group: 'operation',
    icon: <Table2 size={18} />,
  },
  {
    id: 'kitchen',
    label: 'Cozinha',
    description: 'Fila de preparo',
    group: 'operation',
    icon: <ChefHat size={18} />,
  },
  {
    id: 'bar',
    label: 'Bar',
    description: 'Fila do bar',
    group: 'operation',
    icon: <Wine size={18} />,
  },
  {
    id: 'orders',
    label: 'Pedidos',
    description: 'Pedidos da filial',
    group: 'management',
    icon: <ClipboardList size={18} />,
  },
  {
    id: 'billing',
    label: 'Conta',
    description: 'Fechamento externo',
    group: 'management',
    icon: <CreditCard size={18} />,
  },
  {
    id: 'cash',
    label: 'Caixa',
    description: 'Turnos e conferência',
    group: 'management',
    icon: <Landmark size={18} />,
  },
  {
    id: 'menu',
    label: 'Cardápio',
    description: 'Produtos e disponibilidade',
    group: 'management',
    icon: <BookOpenText size={18} />,
  },
  {
    id: 'inventory',
    label: 'Estoque',
    description: 'Insumos, compras e custos',
    group: 'management',
    icon: <PackageOpen size={18} />,
  },
  {
    id: 'customers',
    label: 'Clientes',
    description: 'Histórico e preferências',
    group: 'management',
    icon: <Users size={18} />,
  },
  {
    id: 'reservations',
    label: 'Reservas',
    description: 'Agenda e espera',
    group: 'management',
    icon: <CalendarDays size={18} />,
  },
  {
    id: 'alerts',
    label: 'Central operacional',
    description: 'Alertas e prioridades',
    group: 'management',
    icon: <Siren size={18} />,
  },
  {
    id: 'reports',
    label: 'Relatórios',
    description: 'Vendas, caixa e desempenho',
    group: 'management',
    icon: <BarChart3 size={18} />,
  },
  {
    id: 'integrations',
    label: 'Integrações',
    description: 'PDV, fiscal e qualidade de dados',
    group: 'system',
    icon: <PlugZap size={18} />,
  },
  {
    id: 'onboarding',
    label: 'Implantação',
    description: 'Checklist de entrada em operação',
    group: 'system',
    icon: <ListChecks size={18} />,
  },
  {
    id: 'delivery',
    label: 'Rotas & Entregas',
    description: 'Mapa vivo + rota da IA',
    group: 'operation',
    icon: <Bike size={18} />,
  },
  {
    id: 'ai',
    label: 'IA operacional',
    description: 'Insights e sugestões',
    group: 'system',
    icon: <Bot size={18} />,
  },
  {
    id: 'settings',
    label: 'Configurações',
    description: 'Filial e sistema',
    group: 'system',
    icon: <Settings size={18} />,
  },
];

export function AppShell({
  activeSection,
  onSectionChange,
  availableSections,
  profileLabel = 'Operação',
  focused = false,
  userName = 'Administrador',
  userEmail = 'admin@demo.com',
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
  const sidebarRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const mobileMenuOpenerRef = useRef<HTMLElement | null>(null);
  const focusAfterMobileCloseRef = useRef<MobileMenuCloseFocus>('trigger');
  const wasMobileOpenRef = useRef(false);
  const previousSectionRef = useRef(activeSection);
  const { user, token } = useAuth();
  const { t } = useTranslation();
  useIdleLogout();

  // Fase 9 (Salto 3): a Sinapse te chamando — badge de nudge no launcher global.
  const initiativeQuery = useQuery({
    queryKey: ['brain', 'initiative'],
    queryFn: () => api.brainInitiative(token as string),
    enabled: Boolean(token && onAskSinapse),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  const nudges = initiativeQuery.data?.nudges ?? [];
  const topNudge = nudges[0] ?? null;
  const visibleSections = useMemo(
    () => (availableSections ? sections.filter((section) => availableSections.includes(section.id)) : sections),
    [availableSections],
  );

  const activeItem = useMemo(() => {
    return visibleSections.find((section) => section.id === activeSection) ?? visibleSections[0] ?? sections[0];
  }, [activeSection, visibleSections]);

  const groupedSections = useMemo(() => {
    return visibleSections.reduce<Record<(typeof sections)[number]['group'], typeof sections>>(
      (acc, section) => {
        acc[section.group].push(section);
        return acc;
      },
      {
        operation: [],
        management: [],
        system: [],
      },
    );
  }, [visibleSections]);

  useEffect(() => {
    document.title = `${t(`nav.${activeItem.id}.label`)} · Restaurant OS`;

    if (mobileOpen) return;
    if (previousSectionRef.current === activeSection) return;
    previousSectionRef.current = activeSection;
    const focusFrame = window.requestAnimationFrame(() => {
      mainRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(focusFrame);
  }, [activeItem.id, activeSection, mobileOpen, t]);

  useEffect(() => {
    if (!mobileOpen) {
      if (!wasMobileOpenRef.current) return;
      wasMobileOpenRef.current = false;

      const requestedTarget =
        focusAfterMobileCloseRef.current === 'main'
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

    const focusFrame = window.requestAnimationFrame(() => {
      const sidebar = sidebarRef.current;
      if (!sidebar) return;
      const initialFocus =
        sidebar.querySelector<HTMLElement>('.sidebar-close') ??
        sidebar.querySelector<HTMLElement>('.app-nav-link.is-active') ??
        mobileMenuFocusableElements(sidebar)[0] ??
        sidebar;
      initialFocus.focus({ preventScroll: true });
    });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      focusAfterMobileCloseRef.current = 'trigger';
      setMobileOpen(false);
    };
    const containFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !sidebarRef.current) return;

      const focusable = mobileMenuFocusableElements(sidebarRef.current);
      if (focusable.length === 0) {
        event.preventDefault();
        sidebarRef.current.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !sidebarRef.current.contains(active))) {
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
    document.addEventListener('keydown', closeOnEscape);
    document.addEventListener('keydown', containFocus);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', closeOnEscape);
      document.removeEventListener('keydown', containFocus);
    };
  }, [mobileOpen]);

  function selectSection(section: AppSection) {
    onSectionChange(section);
    if (mobileOpen) {
      focusAfterMobileCloseRef.current = 'main';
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
    focusAfterMobileCloseRef.current = 'trigger';
    setMobileOpen(false);
  }

  function openMobileMenu() {
    mobileMenuOpenerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : menuButtonRef.current;
    focusAfterMobileCloseRef.current = 'trigger';
    setMobileOpen(true);
  }

  const realtimeLabel = realtimeActive
    ? t('nav.realtimeActive')
    : realtimeConnecting
      ? t('nav.realtimeConnecting')
      : t('nav.realtimeOffline');
  const realtimeDetails = realtimeActive
    ? [
        realtimeTransport ? `Transporte: ${realtimeTransport}` : null,
        realtimeLastEventAt
          ? `Último evento: ${formatTime(realtimeLastEventAt)}`
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : realtimeDisconnectReason || realtimeLabel;

  return (
    <div className={focused ? 'app-shell app-shell-refined is-role-focused' : 'app-shell app-shell-refined'}>
      <a
        className="skip-link"
        href="#main-content"
        inert={mobileOpen ? true : undefined}
        aria-hidden={mobileOpen ? true : undefined}
      >
        Pular para o conteúdo principal
      </a>

      <aside
        ref={sidebarRef}
        id="primary-navigation"
        className={mobileOpen ? 'app-sidebar is-open' : 'app-sidebar'}
        role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen ? true : undefined}
        tabIndex={mobileOpen ? -1 : undefined}
        aria-label="Navegação principal"
      >
        <div className="app-brand">
          <div className="app-brand-mark">
            <Store size={21} />
          </div>

          <div className="app-brand-copy">
            <strong>Restaurant OS</strong>
            <span>{profileLabel}</span>
          </div>

          <button className="sidebar-close" onClick={closeMobileMenu} aria-label="Fechar menu">
            <X size={18} />
          </button>
        </div>

        <nav className="app-nav" aria-label="Navegação principal">
          {(Object.keys(groupedSections) as Array<keyof typeof groupedSections>)
            .filter((group) => groupedSections[group].length > 0)
            .map((group) => (
              <div key={group} className="app-nav-group">
                <span className="app-nav-group-label">{t(`nav.group.${group}`)}</span>

                {groupedSections[group].map((section) => (
                  <a
                    key={section.id}
                    href={dashboardSectionPath(section.id)}
                    className={`app-nav-link${section.id === activeSection ? ' is-active' : ''}`}
                    onClick={(event) => selectSectionLink(event, section.id)}
                    aria-current={section.id === activeSection ? 'page' : undefined}
                  >
                    <span className="app-nav-icon">{section.icon}</span>

                    <span className="app-nav-copy">
                      <strong>{t(`nav.${section.id}.label`)}</strong>
                      <small>{t(`nav.${section.id}.desc`)}</small>
                    </span>
                  </a>
                ))}
              </div>
            ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-chip">
            <div className="user-avatar">{userName.slice(0, 1).toUpperCase()}</div>

            <div>
              <strong>{userName}</strong>
              <span>{userEmail}</span>
            </div>
          </div>

          {user?.isSuperAdmin && (
            <a className="sidebar-logout sidebar-platform" href="/platform">
              <ShieldCheck size={16} />
              {t('nav.platform')}
            </a>
          )}

          {onLogout && (
            <button className="sidebar-logout" onClick={onLogout}>
              <LogOut size={16} />
              {t('nav.logout')}
            </button>
          )}
        </div>
      </aside>

      {mobileOpen && (
        <button
          type="button"
          className="app-sidebar-backdrop"
          onClick={closeMobileMenu}
          aria-label="Fechar menu"
          tabIndex={-1}
        />
      )}

      <main
        ref={mainRef}
        id="main-content"
        className="app-main"
        tabIndex={-1}
        inert={mobileOpen ? true : undefined}
        aria-hidden={mobileOpen ? true : undefined}
        aria-label={`${t(`nav.${activeItem.id}.label`)} — ${t(`nav.${activeItem.id}.desc`)}`}
      >
        <header className="app-topbar">
          <div className="app-topbar-left">
            <button
              ref={menuButtonRef}
              className="mobile-menu-button"
              onClick={openMobileMenu}
              aria-label="Abrir menu"
              aria-expanded={mobileOpen}
              aria-controls="primary-navigation"
            >
              <Menu size={20} />
            </button>

            {SECTIONS_WITH_TOPBAR_TITLE.has(activeSection) && (
              <div className="app-page-title">
                <span>{t(`nav.${activeItem.id}.desc`)}</span>
                <h1>{t(`nav.${activeItem.id}.label`)}</h1>
              </div>
            )}
          </div>

          <div className="app-topbar-actions">
            <AlertsBell
              onOpenCenter={(alertId) => {
                if (onOpenAlerts) onOpenAlerts(alertId);
                else selectSection('alerts');
              }}
            />

            <RealtimeStatus
              state={
                realtimeActive
                  ? 'connected'
                  : realtimeConnecting
                    ? 'reconnecting'
                    : 'disconnected'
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
                aria-label={t('nav.refresh')}
                title={t('nav.refresh')}
                onClick={onRefresh}
              >
                <span className="topbar-action-label">{t('nav.refresh')}</span>
              </Button>
            )}
          </div>
        </header>

        <div className="app-content">{children}</div>
      </main>

      {onAskSinapse && activeSection !== 'ai' && (
        <button
          type="button"
          className={`sinapse-fab${nudges.length > 0 ? ' has-nudge' : ''}`}
          inert={mobileOpen ? true : undefined}
          aria-hidden={mobileOpen ? true : undefined}
          onClick={onAskSinapse}
          title={
            topNudge
              ? `A Sinapse te chama: ${topNudge.title} — ${topNudge.message}`
              : 'Pergunte à Sinapse — a inteligência do sistema'
          }
          aria-label={
            topNudge
              ? `Sinapse tem ${nudges.length} aviso(s): ${topNudge.title}`
              : 'Pergunte à Sinapse'
          }
        >
          <Sparkles size={18} />
          <span>{topNudge ? topNudge.title : 'Pergunte à Sinapse'}</span>
          {nudges.length > 0 && <em className="sinapse-fab-badge">{nudges.length}</em>}
        </button>
      )}

      {focused && visibleSections.length > 1 && (
        <nav
          className="role-mobile-dock"
          aria-label="Atalhos do perfil"
          inert={mobileOpen ? true : undefined}
          aria-hidden={mobileOpen ? true : undefined}
        >
          {visibleSections.slice(0, 5).map((section) => (
            <a
              key={section.id}
              href={dashboardSectionPath(section.id)}
              className={section.id === activeSection ? 'is-active' : ''}
              onClick={(event) => selectSectionLink(event, section.id)}
              aria-current={section.id === activeSection ? 'page' : undefined}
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
