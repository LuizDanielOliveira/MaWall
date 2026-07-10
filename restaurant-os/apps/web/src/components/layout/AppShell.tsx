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
  RefreshCw,
  Settings,
  Siren,
  Sparkles,
  Store,
  Bike,
  Table2,
  Users,
  Wine,
  X,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertsBell } from '../alerts/AlertsBell';
import { Button, RealtimeStatus } from '../../ui/components';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/auth-context';
import { api } from '../../lib/api';
import { useIdleLogout } from '../../lib/use-idle-logout';
import { formatTime } from '../../ui/formatters';

export type AppSection =
  | 'overview'
  | 'floor'
  | 'tables'
  | 'kitchen'
  | 'bar'
  | 'orders'
  | 'billing'
  | 'cash'
  | 'menu'
  | 'inventory'
  | 'customers'
  | 'reservations'
  | 'alerts'
  | 'reports'
  | 'delivery'
  | 'ai'
  | 'settings';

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

  function selectSection(section: AppSection) {
    onSectionChange(section);
    setMobileOpen(false);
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
      <aside className={mobileOpen ? 'app-sidebar is-open' : 'app-sidebar'}>
        <div className="app-brand">
          <div className="app-brand-mark">
            <Store size={21} />
          </div>

          <div className="app-brand-copy">
            <strong>Restaurant OS</strong>
            <span>{profileLabel}</span>
          </div>

          <button className="sidebar-close" onClick={() => setMobileOpen(false)} aria-label="Fechar menu">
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
                  <button
                    key={section.id}
                    className={section.id === activeSection ? 'is-active' : ''}
                    onClick={() => selectSection(section.id)}
                    aria-current={section.id === activeSection ? 'page' : undefined}
                  >
                    <span className="app-nav-icon">{section.icon}</span>

                    <span className="app-nav-copy">
                      <strong>{t(`nav.${section.id}.label`)}</strong>
                      <small>{t(`nav.${section.id}.desc`)}</small>
                    </span>
                  </button>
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
        <button className="app-sidebar-backdrop" onClick={() => setMobileOpen(false)} aria-label="Fechar menu" />
      )}

      <main className="app-main">
        <header className="app-topbar">
          <div className="app-topbar-left">
            <button className="mobile-menu-button" onClick={() => setMobileOpen(true)} aria-label="Abrir menu">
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
                onClick={onRefresh}
              >
                {t('nav.refresh')}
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
        <nav className="role-mobile-dock" aria-label="Atalhos do perfil">
          {visibleSections.slice(0, 5).map((section) => (
            <button
              key={section.id}
              type="button"
              className={section.id === activeSection ? 'is-active' : ''}
              onClick={() => selectSection(section.id)}
            >
              {section.icon}
              <span>{t(`nav.${section.id}.label`)}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
