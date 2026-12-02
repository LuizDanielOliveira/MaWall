import { DialogPresence } from "../ui/dialog-presence";
import { getDesktopBridge } from "../lib/desktop-bridge";
import type * as OverviewSectionModule from "../features/overview/OverviewSection";
import type * as SellCenterModule from "../components/sell/SellCenter";
import type * as FloorSectionModule from "../features/floor/FloorSection";
import type * as TablesSectionModule from "../features/operations/TablesSection";
import type * as KdsSectionModule from "../kds/KdsSection";
import type * as BillingCenterModule from "../components/billing/BillingCenter";
import type * as CashCenterModule from "../components/cash/CashCenter";
import type * as CustomersCenterModule from "../components/customers/CustomersCenter";
import type * as ReservationsCenterModule from "../components/reservations/ReservationsCenter";
import type * as SettingsCenterModule from "../components/settings/SettingsCenter";
import type * as ReportsCenterModule from "../components/reports/ReportsCenter";
import type * as IntegrationCenterModule from "../components/integrations/IntegrationCenter";
import type * as OnboardingChecklistModule from "../components/onboarding/OnboardingChecklist";
import type * as AlertsCenterModule from "../components/alerts/AlertsCenter";
import type * as InventoryCenterModule from "../components/inventory/InventoryCenter";
import type * as MenuCenterModule from "../components/menu/MenuCenter";
import type * as OrdersCenterModule from "../components/orders/OrdersCenter";
import type * as TudoSectionModule from "../features/tudo/TudoSection";
import type * as BrainCenterModule from "../components/brain/BrainCenter";
import type * as MarketingWorkspaceModule from "../features/marketing/MarketingWorkspace";
import type * as RoutesDeliveriesModule from "../components/delivery/RoutesDeliveries";
import type * as HelpCenterModule from "../components/help/HelpCenter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BrandLensProvider } from "../lib/BrandLensProvider";
import {
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type TransitionStartFunction,
} from "react";
import {
  settingsDraftScope,
  useSettingsDraftSession,
} from "../lib/settings-draft-session";
import { changedSettingKeys } from "../lib/settings-cross-rules";
import { retryableLazyComponent } from "../lib/retryable-lazy";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/use-auth";
import { authorizationFingerprint } from "../lib/authorization-session";
import { createChatDraftHandoff, type ChatDraftHandoff } from "../lib/chat-draft-handoff";
import {
  AppShell,
  type AppSection,
  type NavBadge,
} from "../components/layout/AppShell";
import type { LiveConnectionState } from "../components/layout/LiveShiftChip";
import { SectionSwap } from "../components/layout/SectionSwap";
import { SectionPortalBodyScope } from "../lib/section-portal-scope";
import { SectionResourceOwner } from "../lib/section-resource-scope";
import {
  EMPTY_KEPT_SECTIONS,
  hasOpenSectionLayer,
  renderedKeptSections,
  visitKeptSection,
  type KeptSections,
} from "../lib/section-keep-alive";
import { withLocalePart } from "../i18n";
import {
  api,
  type KitchenTicket,
  type OperationalAlertTarget,
  type RestaurantTable,
  type TableStatus,
} from "../lib/api";
import { useBranchSettingsContext } from "../app/use-branch-settings-context";
import { useRealtime, useRealtimeConnection } from "../realtime/use-realtime";
import { invalidateOperationalQuery } from "../realtime/operational-query-refresh";
import { invalidateDeliveryQueries } from "../realtime/delivery-query-invalidation";
import {
  dashboardIntegrationPath,
  dashboardSectionPath,
  dashboardSettingsPath,
  dashboardTablePath,
  parseDashboardRoute,
  reconcileDashboardTableSelection,
  resolveDashboardTableNavigationSelection,
  type IntegrationTab,
} from "../lib/dashboard-route";
import { ONBOARDING_RETURN_KEY, onboardingDestination, readOnboardingReturn, type OnboardingReturnContext } from "../components/onboarding/onboarding-navigation";
import { handoffDestinationValid, type HandoffDestination } from "../lib/shift-handoff";
import { stuckChargeHref } from "../lib/stuck-charge-link";
import { enabledHelpFlags } from "../components/help/help-feature";
import { useEffectiveFeatureFlags } from "../app/use-effective-feature-flags";
import {
  releaseCapabilityQueryPolicy,
  channelOrdersQueryPolicy,
} from "../lib/effective-feature-flags";
import {
  aggregateRemoteDataSources,
  deriveRemoteDataState,
  isRemoteForbiddenError,
  type RemoteDataSourceState,
  type RemoteDataState,
} from "../lib/remote-data-state";
import {
  overviewSourceState,
  toRemoteDataSource,
} from "../lib/overview-source-state";
import {
  authorizedDashboardSections,
  loadSectionModule,
  sectionAccessDecision,
  sectionAllowsAction,
  sectionAllowsQuery,
  sectionPermissionSnapshot,
  sectionsAllowQuery,
  type SectionAccessContext,
} from "../lib/section-access";
import { shouldWarmModules } from "../lib/should-warm-modules";
import { warmOnFirstGesture } from "../lib/first-gesture-warm";
import { DASHBOARD_NAVIGATION_EVENT } from "../lib/viewport-gate";
import { requestWorkspaceNavigation } from "../ui/workspace-navigation";
import { useWorkspaceHistoryTracking } from "../ui/use-workspace-navigation-guard";
import { SectionAccessDenied } from "../components/errors/SectionAccessDenied";
import { RemoteDataBoundary } from "../components/remote-data/RemoteDataBoundary";
import { getOperationalProfile } from "./operational-shared";
import { LoadingPanel } from "./LoadingPanel";
import "../features/overview/overview-v2.css";
import "../features/operations/operations-v2.css";

const OverviewSection = retryableLazyComponent(withLocalePart("overview", () =>
  loadSectionModule<typeof OverviewSectionModule>("overview").then(
    ({ OverviewSection }) => ({ default: OverviewSection }),
  ),
));
const SellCenter = retryableLazyComponent(() =>
  loadSectionModule<typeof SellCenterModule>("sell").then(({ SellCenter }) => ({
    default: SellCenter,
  })),
);
const FloorSection = retryableLazyComponent(() =>
  loadSectionModule<typeof FloorSectionModule>("floor").then(
    ({ FloorSection }) => ({ default: FloorSection }),
  ),
);
const TablesSection = retryableLazyComponent(() =>
  loadSectionModule<typeof TablesSectionModule>("tables").then(
    ({ TablesSection }) => ({ default: TablesSection }),
  ),
);

// KDS dual-mode — telas gêmeas: a mesma seção serve Cozinha e Bar.
const KitchenSection = retryableLazyComponent(withLocalePart("kds", () =>
  loadSectionModule<typeof KdsSectionModule>("kitchen").then((module) => ({
    default: module.KdsSection,
  })),
));
const BarSection = retryableLazyComponent(withLocalePart("kds", () =>
  loadSectionModule<typeof KdsSectionModule>("bar").then((module) => ({
    default: module.KdsSection,
  })),
));

const BillingCenter = retryableLazyComponent(withLocalePart("billing", () =>
  loadSectionModule<typeof BillingCenterModule>("billing").then(
    ({ BillingCenter }) => ({ default: BillingCenter }),
  ),
));
/*
 * O CAIXA CARREGA A PARTE `reports` PORQUE MONTA UM COMPONENTE DELA.
 *
 * `CashCenter` monta `StuckChargesSection` (components/reports/GatewayPanel)
 * desde 29/08/2026 — o dinheiro preso no gateway aparece para quem tem a
 * chave de receber, e nao so para quem tem a de ler relatorio. O componente
 * atravessou a fronteira lazy; o catalogo dele nao. Resultado medido no
 * navegador em 30/08/2026: com uma cobranca travada (ou com a leitura
 * falhando), a tela do caixa escrevia `reports.stuck.title`,
 * `reports.stuck.kind.SETTLE_BLOCKED` e mais nove CHAVES CRUAS na cara do
 * operador. Nada acusava: typecheck nao le chave de traducao, e o gate de
 * navegador so ve a secao quando ha dinheiro preso.
 *
 * O custo e o chunk do catalogo (pt-BR.reports, ~18 KB crus) na rota do
 * caixa, que tem 106 KiB de folga sob o teto de script por rota.
 */
const CashCenter = retryableLazyComponent(
  // `cash` e parte desde 03/09/2026: so esta rota le o namespace.
  withLocalePart(["reports", "cash"], () =>
    loadSectionModule<typeof CashCenterModule>("cash").then(
      ({ CashCenter }) => ({ default: CashCenter }),
    ),
  ),
);
const CustomersCenter = retryableLazyComponent(
  withLocalePart("customers", () =>
    loadSectionModule<typeof CustomersCenterModule>("customers").then(
      ({ CustomersCenter }) => ({
        default: CustomersCenter,
      }),
    ),
  ),
);
const ReservationsCenter = retryableLazyComponent(
  withLocalePart("reservations", () =>
    loadSectionModule<typeof ReservationsCenterModule>("reservations").then(
      ({ ReservationsCenter }) => ({
        default: ReservationsCenter,
      }),
    ),
  ),
);
const SettingsCenter = retryableLazyComponent(
  withLocalePart("settings", () =>
    loadSectionModule<typeof SettingsCenterModule>("settings").then(
      ({ SettingsCenter }) => ({ default: SettingsCenter }),
    ),
  ),
);
// Ver `withLocalePart`: a parte do catalogo viaja com o chunk da rota.
const ReportsCenter = retryableLazyComponent(
  // ChannelReviewsPanel also needs the integrations catalog on this route.
  // As duas partes precisam chegar antes do primeiro render desta rota.
  withLocalePart(["reports", "integrations"], () =>
    loadSectionModule<typeof ReportsCenterModule>("reports").then(
      ({ ReportsCenter }) => ({ default: ReportsCenter }),
    ),
  ),
);
const IntegrationCenter = retryableLazyComponent(
  withLocalePart("integrations", () =>
    loadSectionModule<typeof IntegrationCenterModule>("integrations").then(
      ({ IntegrationCenter }) => ({
        default: IntegrationCenter,
      }),
    ),
  ),
);
const OnboardingChecklist = retryableLazyComponent(
  withLocalePart("onboarding", () =>
    loadSectionModule<typeof OnboardingChecklistModule>("onboarding").then(
      ({ OnboardingChecklist }) => ({ default: OnboardingChecklist }),
    ),
  ),
);
const OnboardingReturn = retryableLazyComponent(withLocalePart("onboarding", () =>
  import("../components/onboarding/OnboardingReturn").then(({ OnboardingReturn }) => ({ default: OnboardingReturn })),
));
const AlertsCenter = retryableLazyComponent(withLocalePart("alerts", () =>
  loadSectionModule<typeof AlertsCenterModule>("alerts").then(
    ({ AlertsCenter }) => ({ default: AlertsCenter }),
  ),
));
const InventoryCenter = retryableLazyComponent(
  withLocalePart("inventory", () =>
    loadSectionModule<typeof InventoryCenterModule>("inventory").then(
      ({ InventoryCenter }) => ({ default: InventoryCenter }),
    ),
  ),
);
const MenuCenter = retryableLazyComponent(
  withLocalePart(["menu", "inventory"], () =>
    loadSectionModule<typeof MenuCenterModule>("menu").then(
      ({ MenuCenter }) => ({
        default: MenuCenter,
      }),
    ),
  ),
);
import { StorefrontAlert } from "../features/commerce/StorefrontAlert";
// O Cardapio novo: a porta e uma preferencia deste aparelho; a tela de antes
// segue sendo o padrao. A tela nova chega num pedaco proprio (cardapio-entry).
import { CardapioNovo } from "../features/cardapio/cardapio-entry";
import { CardapioDoor } from "../features/cardapio/CardapioDoor";
import { useCardapioExperience } from "../features/cardapio/use-cardapio-experience";

const OrdersCenter = retryableLazyComponent(() =>
  loadSectionModule<typeof OrdersCenterModule>("orders").then(
    ({ OrdersCenter }) => ({ default: OrdersCenter }),
  ),
);
// O texto da Tela de Tudo viaja DENTRO do chunk da secao (tudo-locale.ts),
// e nao como parte do catalogo: cada parte nova paga dois carregadores na
// entrada, que esta no teto de bytes.
// Exportacao padrao (molde da CentralPrintStation): sem o `.then` de
// adaptacao, um punhado de bytes a menos no painel que toda rota baixa.
const TudoSection = retryableLazyComponent(() =>
  loadSectionModule<typeof TudoSectionModule>("tudo"),
);
const CentralPrintStation = retryableLazyComponent(withLocalePart("centralPrint", () => import("../components/documents/CentralPrintStation")));
// O vigia da nota fiscal: imprime o DANFE da conta fechada neste aparelho
// quando a SEFAZ autoriza, mesmo depois de a tela da mesa fechar (F5).
const FiscalReceiptWatcher = retryableLazyComponent(() =>
  import("../components/settings/fiscal/fiscal-receipt-watch-entry").then(
    (module) => module.loadFiscalReceiptWatcher(),
  ),
);
const BrainCenter = retryableLazyComponent(
  withLocalePart("brain", () =>
    loadSectionModule<typeof BrainCenterModule>("ai").then(
      ({ BrainCenter }) => ({ default: BrainCenter }),
    ),
  ),
);
const MarketingWorkspace = retryableLazyComponent(
  withLocalePart("marketing", () =>
    loadSectionModule<typeof MarketingWorkspaceModule>("marketing").then(
      ({ MarketingWorkspace }) => ({ default: MarketingWorkspace }),
    ),
  ),
);
const RoutesDeliveries = retryableLazyComponent(
  // `delivery` e parte desde 27/09/2026, mas so os ramos que so esta rota le:
  // `address`, `location`, `new` e `status` ficam no nucleo (Configuracoes e
  // Pedidos montam componentes de `components/delivery/` que os leem).
  withLocalePart("delivery", () =>
    loadSectionModule<typeof RoutesDeliveriesModule>("delivery").then(
      ({ RoutesDeliveries }) => ({
        default: RoutesDeliveries,
      }),
    ),
  ),
);
/*
 * A OPERACAO DE MESA E AQUECIDA ANTES DO PRIMEIRO CLIQUE.
 *
 * O chunk pesa 61 KB de JS mais 52 KB de CSS. Sendo lazy e sem aquecimento,
 * QUEM SELECIONA A PRIMEIRA MESA DO TURNO paga a rede inteira antes de ver
 * qualquer coisa — e e exatamente esse clique que o dono descreveu como
 * "lento". A rota do salao em si nao e lenta: ela mede LCP de 400 ms.
 *
 * O aquecimento nao muda o que carrega, muda QUANDO. O gatilho fica no efeito
 * la embaixo, e o comentario dele explica por que nao pode ser na montagem
 * da secao.
 *
 * O TEXTO DO MODAL VEM JUNTO (09/10/2026): `tableOp` e `pad` sairam do nucleo
 * do catalogo para a parte `tableOperation`, que so este carregador busca — no
 * nucleo eles custavam ~3,1 KiB comprimidos a TODA rota do painel.
 * O aquecimento passa pelo mesmo carregador, entao aquece codigo e texto, e o
 * React so monta o modal quando os dois chegaram.
 */
const loadTableOperation = withLocalePart("tableOperation", () =>
  import("../components/table-action/TableOperationModal"),
);
const TableOperationModal = retryableLazyComponent(() =>
  loadTableOperation().then(({ TableOperationModal }) => ({
    default: TableOperationModal,
  })),
);
const HelpCenter = retryableLazyComponent(() =>
  loadSectionModule<typeof HelpCenterModule>("help").then(({ HelpCenter }) => ({
    default: HelpCenter,
  })),
);
const HelpDrawer = retryableLazyComponent(() =>
  import("../components/help/HelpDrawer").then(({ HelpDrawer }) => ({
    default: HelpDrawer,
  })),
);

const warmedSectionModules = new Set<AppSection>();

function warmSectionModule(
  section: AppSection,
  accessContext: SectionAccessContext,
) {
  if (
    !sectionAccessDecision(section, accessContext).allowed ||
    warmedSectionModules.has(section) ||
    !shouldWarmModules()
  ) {
    return;
  }

  warmedSectionModules.add(section);
  void loadSectionModule(section, accessContext).catch(() => {
    warmedSectionModules.delete(section);
  });
}

const EMPTY_PERMISSIONS: string[] = [];

// Last-event diagnostics belong to the shell. Stable children keep unrelated
// events from rendering the delivery screen.
function RealtimeAppShell(props: ComponentProps<typeof AppShell>) {
  const { lastEventAt } = useRealtime();
  return <AppShell {...props} realtimeLastEventAt={lastEventAt} />;
}

export function OperationalDashboard() {
  useWorkspaceHistoryTracking();
  const { t } = useTranslation();
  const { token, user, logout, sessionVersion, authorizationIdentity } = useAuth();
  const cardapioExperience = useCardapioExperience();
  // A troca de fuso, moeda ou idioma remonta a arvore regional. O rascunho
  // fica apenas em memoria, vinculado a conta/filial e epoca desta sessao.
  const draftScope = settingsDraftScope(user, sessionVersion);
  const [settingsEditSession, updateSettingsEditSession] = useSettingsDraftSession(draftScope);
  const hasSettingsDraft = Boolean(
    settingsEditSession &&
    changedSettingKeys(settingsEditSession.draft, settingsEditSession.baseline)
      .length > 0,
  );
  useEffect(() => {
    if (!hasSettingsDraft) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [hasSettingsDraft]);
  const queryClient = useQueryClient();
  const {
    connected,
    status: realtimeStatus,
    lastDisconnectReason,
    transport,
    reconnect,
  } = useRealtimeConnection();

  // Offline real do navegador — diferencia "sem rede" de "socket instável".
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const goOnline = () => setBrowserOnline(true);
    const goOffline = () => setBrowserOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  // Máquina de estados da navbar: connected/syncing/degraded/offline/error.
  const connection: LiveConnectionState = !browserOnline
    ? "offline"
    : realtimeStatus === "connected"
      ? "connected"
      : realtimeStatus === "connecting" || realtimeStatus === "idle"
        ? "syncing"
        : realtimeStatus === "error"
          ? "error"
          : "degraded";
  const permissions = user?.permissions ?? EMPTY_PERMISSIONS;
  const effectiveFlags = useEffectiveFeatureFlags();
  const helpEnabled = effectiveFlags.isEnabled("HELP_CENTER_ENABLED");
  const integrationHubV2Enabled = effectiveFlags.isEnabled(
    "INTEGRATION_HUB_V2_ENABLED",
  );
  const releaseCapabilities = effectiveFlags.releaseCapabilities;
  // UI-01: modulo desligado por parede de release = `unavailable`, "nao montar
  // consulta". O guard fail-closed do servidor responderia 404 e a tela
  // pintaria FALHA para uma decisao deliberada do perfil beta. Resposta sem
  // `releaseCapabilities` (API antiga) devolve "mount" e preserva o
  // comportamento atual: falha real continua visivel.
  const deliveryReleasePolicy = releaseCapabilityQueryPolicy(
    effectiveFlags,
    "DELIVERY_ENABLED",
  );
  const channelReleasePolicy = channelOrdersQueryPolicy(effectiveFlags);
  const sectionAccessContext = useMemo<SectionAccessContext>(
    () => ({
      permissions,
      featureFlags: effectiveFlags.flags,
      releaseCapabilities,
    }),
    [effectiveFlags.flags, permissions, releaseCapabilities],
  );
  const deliveryPermissions = useMemo(
    () => sectionPermissionSnapshot("delivery", sectionAccessContext),
    [sectionAccessContext],
  );
  const operationalProfile = useMemo(
    () =>
      getOperationalProfile(
        user?.roles ?? [],
        permissions,
        t,
        user?.operationalView,
      ),
    [permissions, user?.roles, t, user?.operationalView],
  );
  const initialRoute = useMemo(
    () => parseDashboardRoute(window.location.pathname),
    [],
  );

  // Uma unica decisao protege menu, deep link, prefetch, queries e componente.
  // O perfil apenas restringe o produto; nunca concede autoridade.
  const visibleSections = useMemo(() => {
    const candidates = helpEnabled
      ? ([...operationalProfile.sections, "help"] as AppSection[])
      : operationalProfile.sections;
    return authorizedDashboardSections(sectionAccessContext, [
      ...new Set(candidates),
    ]);
  }, [helpEnabled, operationalProfile.sections, sectionAccessContext]);

  const fallbackSection = visibleSections.includes(
    operationalProfile.defaultSection,
  )
    ? operationalProfile.defaultSection
    : (visibleSections[0] ?? null);
  const canUseHelp = visibleSections.includes("help");
  const initialRouteAllowed = Boolean(
    initialRoute && visibleSections.includes(initialRoute.section),
  );

  const [activeSection, setActiveSectionState] = useState<AppSection>(
    initialRoute ? initialRoute.section : (fallbackSection ?? "overview"),
  );
  /*
   * AS TELAS VISITADAS FICAM MONTADAS E OCULTAS (rodada 3, 04/10/2026): voltar
   * a Pedidos, Salao, Cozinha ou Entregas revela a tela que ja existe em vez
   * de remonta-la. Regra (quais, quantas, ordem) em lib/section-keep-alive.js;
   * o como (efeitos desmontados, foco, leitor de tela) em SectionSwap.tsx.
   *
   * O conjunto guardado e DESTA identidade: filial, sessao e autorizacao. Se
   * qualquer uma muda, as telas (inclusive a ativa) nascem na identidade nova.
   * Um estado local ou resposta pendente da anterior nao acompanha a troca.
   */
  const keepAliveIdentity = `${user?.tenantId ?? ""}:${user?.branchId ?? ""}:${sessionVersion}:${authorizationIdentity}`;
  // O vigia da nota so carrega depois do primeiro fechamento de conta neste
  // aparelho (ou com uma conta ainda esperando de antes de recarregar).
  const [fiscalWatch, setFiscalWatch] = useState(() => {
    try {
      return (localStorage.getItem("mawall.nfce.watchedBills") ?? "[]") !== "[]";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (fiscalWatch) return;
    const start = (event: Event) => {
      // A primeira conta entra na lista aqui: o vigia ainda nao ouvia.
      const billId = (event as CustomEvent<{ billId?: unknown }>).detail?.billId;
      if (typeof billId === "string") {
        try {
          localStorage.setItem(
            "mawall.nfce.watchedBills",
            JSON.stringify([{ billId, at: Date.now() }]),
          );
        } catch {
          /* sem storage, o quadro da conta ainda imprime */
        }
      }
      setFiscalWatch(true);
    };
    window.addEventListener("mawall:bill-closed", start);
    return () => window.removeEventListener("mawall:bill-closed", start);
  }, [fiscalWatch]);
  const [onboardingReturn, setOnboardingReturn] = useState<OnboardingReturnContext | null>(() => {
    try { return readOnboardingReturn(sessionStorage.getItem(ONBOARDING_RETURN_KEY), keepAliveIdentity); } catch { return null; }
  });
  useEffect(() => {
    try { setOnboardingReturn(readOnboardingReturn(sessionStorage.getItem(ONBOARDING_RETURN_KEY), keepAliveIdentity)); }
    catch { setOnboardingReturn(null); }
  }, [keepAliveIdentity]);
  const clearOnboardingReturn = useCallback(() => {
    setOnboardingReturn(null);
    try { sessionStorage.removeItem(ONBOARDING_RETURN_KEY); } catch { /* tab memory remains usable */ }
  }, []);
  const activeOnboardingReturn = onboardingReturn?.scope === keepAliveIdentity ? onboardingReturn : null;
  // Um token por visita: consultas de janelas relativas renovam ao voltar,
  // antes do render da tela, sem renovar a cada tick ou resposta do servidor.
  const activeSectionVisit = useMemo(
    () => ({ section: activeSection, scope: keepAliveIdentity }),
    [activeSection, keepAliveIdentity],
  );
  const [keptSections, setKeptSections] = useState<{
    identity: string;
    sections: KeptSections;
  }>(() => ({
    identity: keepAliveIdentity,
    sections: visitKeptSection(EMPTY_KEPT_SECTIONS, activeSection),
  }));
  const visitSection = useCallback(
    (from: AppSection, next: AppSection, leavingTableService: boolean) => {
      // A tela que sai NAO fica guardada quando:
      // - a operacao de mesa estava aberta (conta, pagamento): dinheiro nunca
      //   fica escondido, e a volta nasce limpa como sempre;
      // - ha um dialogo, gaveta ou quiosque aberto no `<body>`: o portal nao
      //   se esconde com a tela (lib/section-keep-alive.js). Lido AQUI, no
      //   gesto, e nao no atualizador: o atualizador roda no render.
      const dropLeaving =
        from !== next && (leavingTableService || hasOpenSectionLayer());
      setKeptSections((current) => {
        const sameIdentity = current.identity === keepAliveIdentity;
        const base = sameIdentity
          ? current.sections
          : visitKeptSection(EMPTY_KEPT_SECTIONS, from);
        const sections = visitKeptSection(base, next, {
          drop: dropLeaving ? [from] : [],
        });
        return sameIdentity && sections === current.sections
          ? current
          : { identity: keepAliveIdentity, sections };
      });
    },
    [keepAliveIdentity],
  );
  const [reportedRemoteState, setReportedRemoteState] = useState<{
    section: AppSection;
    state: RemoteDataState;
    updatedAt: number;
  } | null>(null);
  const [reportedRemoteSources, setReportedRemoteSources] = useState<{
    section: AppSection;
    sources: RemoteDataSourceState[];
  } | null>(null);
  const reportRemoteState = useCallback(
    (section: AppSection, state: RemoteDataState, updatedAt: number) => {
      setReportedRemoteState((current) =>
        current?.section === section &&
        current.state === state &&
        current.updatedAt === updatedAt
          ? current
          : { section, state, updatedAt },
      );
    },
    [],
  );
  const reportOrdersRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("orders", state, updatedAt),
    [reportRemoteState],
  );
  const reportDeliveryRemoteState = useCallback(
    (state: RemoteDataState | null, updatedAt: number) => {
      if (state) reportRemoteState("delivery", state, updatedAt);
      else
        setReportedRemoteState((current) =>
          current?.section === "delivery" ? null : current,
        );
    },
    [reportRemoteState],
  );
  const reportBillingRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("billing", state, updatedAt),
    [reportRemoteState],
  );
  const reportCashRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("cash", state, updatedAt),
    [reportRemoteState],
  );
  const reportAlertsRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("alerts", state, updatedAt),
    [reportRemoteState],
  );
  const reportSellRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("sell", state, updatedAt),
    [reportRemoteState],
  );
  const reportMenuRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("menu", state, updatedAt),
    [reportRemoteState],
  );
  const reportInventoryRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("inventory", state, updatedAt),
    [reportRemoteState],
  );
  const reportCustomersRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("customers", state, updatedAt),
    [reportRemoteState],
  );
  const reportMarketingRemoteState = useCallback(
    (state: RemoteDataState | null, updatedAt: number) => {
      if (state) reportRemoteState("marketing", state, updatedAt);
      else setReportedRemoteState((current) =>
        current?.section === "marketing" ? null : current,
      );
    },
    [reportRemoteState],
  );
  const reportReservationsRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("reservations", state, updatedAt),
    [reportRemoteState],
  );
  const reportReportsRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("reports", state, updatedAt),
    [reportRemoteState],
  );
  const reportOnboardingRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("onboarding", state, updatedAt),
    [reportRemoteState],
  );
  const reportSettingsRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("settings", state, updatedAt),
    [reportRemoteState],
  );
  // A Sinapse e o Turno: a idade da leitura que o Turno mostra.
  const reportAiRemoteState = useCallback(
    (state: RemoteDataState, updatedAt: number) =>
      reportRemoteState("ai", state, updatedAt),
    [reportRemoteState],
  );
  const reportFloorRemoteSources = useCallback(
    (sources: RemoteDataSourceState[]) => {
      setReportedRemoteSources({ section: "floor", sources });
    },
    [],
  );
  const [integrationRoute, setIntegrationRoute] = useState<{
    id: string;
    tab: IntegrationTab;
  } | null>(() =>
    initialRoute?.entity?.type === "integration"
      ? { id: initialRoute.entity.id, tab: initialRoute.entity.tab }
      : null,
  );
  const [selectedTableId, setSelectedTableId] = useState<string | null>(
    initialRouteAllowed && initialRoute?.entity?.type === "table"
      ? initialRoute.entity.id
      : null,
  );
  const [tableServiceOpen, setTableServiceOpen] = useState(
    initialRouteAllowed && initialRoute?.entity?.type === "table",
  );
  // Launcher global da Sinapse: um nonce que sinaliza "abra o chat" ao BrainCenter.
  const [sinapseChatNonce, setSinapseChatNonce] = useState(0);
  const sinapseDraft = useRef<ChatDraftHandoff | null>(null);
  const sinapseDraftScope = useRef("");
  sinapseDraftScope.current = user ? `${keepAliveIdentity}:${authorizationFingerprint(user)}` : "";
  // AI recommendation that triggered opening the modal (implicit feedback).
  const [tableServiceAiDecisionId, setTableServiceAiDecisionId] = useState<
    string | null
  >(null);
  const [focusedAlertId, setFocusedAlertId] = useState<string | null>(null);
  const [helpDrawerOpen, setHelpDrawerOpen] = useState(false);
  const [operationTarget, setOperationTarget] =
    useState<OperationalAlertTarget | null>(null);
  // O alvo da Central na Tela de Tudo vale por UMA visita: ela remonta a cada
  // volta (fora de KEEP_ALIVE_SECTIONS) e reabria a folha do pedido (R2-1).
  // So a troca de secao limpa: o alvo chega antes da navegacao (transicao).
  useEffect(() => {
    if (activeSection !== "tudo")
      setOperationTarget((target) => (target?.section === "tudo" ? null : target));
  }, [activeSection]);

  // Troca de seção como TRANSIÇÃO: o React mantém a tela atual visível
  // enquanto o chunk lazy da próxima carrega — sem flash branco do Suspense.
  //
  // O `useTransition` da troca mora na moldura (`SectionSwap`), nao aqui
  // (04/10/2026): o `isPending` virando `true` no clique re-renderizava este
  // painel inteiro, e com ele a tela que estava saindo, de forma sincrona —
  // 120-380 ms entre o toque no trilho e o primeiro quadro num Mac Intel
  // emulado. Antes da moldura montar, vale a transicao sem barra.
  const sectionSwapRef = useRef<TransitionStartFunction | null>(null);
  const startSectionTransition = useCallback(
    (update: () => void) => (sectionSwapRef.current ?? startTransition)(update),
    [],
  );

  const navigateDashboard = useCallback(
    (
      section: AppSection,
      options: {
        tableId?: string;
        focusTableId?: string;
        replace?: boolean;
        settingsPanel?: "users" | "financial";
        handoffTarget?: HandoffDestination;
        // A busca do endereco que a tela de destino le ao montar (o lugar do
        // Cardapio, `lib/cardapio-entradas.ts`). Com "?" na frente.
        search?: string;
      } = {},
    ) => {
      if (
        !visibleSections.includes(section) ||
        !sectionAccessDecision(section, sectionAccessContext).allowed
      ) {
        return;
      }
      const nextPath = section === "reports" && options.handoffTarget?.report === "gateway"
        ? stuckChargeHref(options.handoffTarget.attention ?? null, options.handoffTarget.entityId)
        : options.tableId
        ? dashboardTablePath(section, options.tableId)
        : section === "settings" && options.settingsPanel
          ? dashboardSettingsPath(options.settingsPanel)
        : dashboardSectionPath(section);
      const proceed = () => {
      if (window.location.pathname !== nextPath || (options.search && window.location.search !== options.search)) {
        const method = options.replace ? "replaceState" : "pushState";
        window.history[method]({ restaurantOsDashboard: true }, "", `${nextPath}${options.search ?? ""}`);
        // A trava de largura depende da secao (V3-UX10): abaixo de 768 px a
        // Central abre com zoom e Pedidos nao. O `pushState` nao avisa
        // ninguem; este evento faz o App reavaliar a trava.
        window.dispatchEvent(new Event(DASHBOARD_NAVIGATION_EVENT));
      }
      setIntegrationRoute(null);
      startSectionTransition(() => {
        // Clear inherited table state together with the section change. An
        // earlier update lets the previous section auto-select its first table.
        setSelectedTableId((current) =>
          resolveDashboardTableNavigationSelection({
            selectedTableId: current,
            currentSection: activeSection,
            nextSection: section,
            tableId: options.tableId ?? options.focusTableId,
          }),
        );
        setActiveSectionState(section);
        visitSection(
          activeSection,
          section,
          tableServiceOpen &&
            section !== activeSection &&
            (activeSection === "floor" || activeSection === "tables"),
        );
      });
      };
      if (section !== activeSection && visibleSections.includes(activeSection)) {
        requestWorkspaceNavigation(proceed);
      } else proceed();
    },
    [
      activeSection,
      tableServiceOpen,
      visitSection,
      sectionAccessContext,
      startSectionTransition,
      visibleSections,
    ],
  );

  useEffect(() => {
    if (
      effectiveFlags.status === "pending" ||
      effectiveFlags.status === "anonymous" ||
      integrationHubV2Enabled ||
      !integrationRoute
    ) {
      return;
    }
    setIntegrationRoute(null);
    const canonicalPath = dashboardSectionPath("integrations");
    if (window.location.pathname !== canonicalPath) {
      window.history.replaceState(
        { restaurantOsDashboard: true },
        "",
        canonicalPath,
      );
    }
  }, [effectiveFlags.status, integrationHubV2Enabled, integrationRoute]);

  useEffect(() => {
    if (!canUseHelp && helpDrawerOpen) setHelpDrawerOpen(false);
  }, [canUseHelp, helpDrawerOpen]);

  const setActiveSection = useCallback(
    (section: AppSection) => {
      setTableServiceOpen(false);
      setTableServiceAiDecisionId(null);
      navigateDashboard(section);
    },
    [navigateDashboard],
  );

  const handleSectionIntent = useCallback(
    (section: AppSection) => {
      warmSectionModule(section, sectionAccessContext);
    },
    [sectionAccessContext],
  );

  /*
   * COZINHA E PEDIDOS SAO AQUECIDOS NO PRIMEIRO GESTO, NAO NA OCIOSIDADE.
   *
   * Este aquecimento e o mesmo de sempre — os dois destinos mais frequentes do
   * turno chegam a rede antes do clique — e o que muda e o GATILHO. Ele era
   * `requestIdleCallback(..., { timeout: 1_800 })` com queda para
   * `setTimeout(900)`, e os dois caem DENTRO da janela em que o navegador ainda
   * esta contando o carregamento da rota que a pessoa de fato abriu.
   *
   * O CUSTO FOI MEDIDO, nao estimado (29/08/2026, dist de `main`): os chunks
   * exclusivos de `kitchen` + `orders` sao 34 arquivos, 59.945 bytes de corpo
   * comprimido mais 10.200 de cabecalho HTTP = 70.145 bytes cobrados de TODA
   * rota do painel. Em `/app/delivery` isso levava o script transferido a
   * 413.642 contra o teto de 409.600, e em `/app/integrations` a 420.271 — duas
   * telas reprovadas por codigo de duas telas que elas nao mostram.
   *
   * O QUE NAO MUDA: quem opera o painel gera `pointerdown` ou `input` em
   * segundos — antes, portanto, de qualquer troca de secao —, e o caminho por
   * hover/foco do proprio menu (`handleSectionIntent`) continua aquecendo a
   * secao apontada mesmo quando nenhum outro gesto aconteceu.
   *
   * A politica de gatilho (quais gestos, por que nao `keydown`, por que
   * captura) e compartilhada com o aquecimento pre-login de App.tsx e mora em
   * `lib/first-gesture-warm.js`, que e testado.
   */
  useEffect(() => {
    // Map gestures must not start kitchen/order downloads or evaluation.
    // Sidebar hover/focus already identifies the intended navigation.
    if (activeSection === "delivery") return;
    const candidates = (["kitchen", "orders"] as AppSection[]).filter(
      (section) =>
        visibleSections.includes(section) && section !== activeSection,
    );
    if (candidates.length === 0 || !shouldWarmModules()) return;

    return warmOnFirstGesture(window, () => {
      for (const section of candidates) {
        warmSectionModule(section, sectionAccessContext);
      }
    }, undefined, (event) => {
      // Tema nao e intencao de navegar: o preload especulativo das duas telas
      // custou 127 ms dentro do circulo. O proximo gesto operacional continua
      // armado; hover/foco explicitos do menu mantem o caminho existente.
      const target = event.target as Element | null;
      const root = document.documentElement;
      return !target?.closest?.(".ros-theme-toggle") &&
        !root.classList.contains("ros-theme-transition") &&
        !root.classList.contains("ros-theme-fading");
    });
  }, [activeSection, sectionAccessContext, visibleSections]);

  const overviewActive = activeSection === "overview";
  const productDataRequired =
    tableServiceOpen || ["overview", "floor", "tables"].includes(activeSection);
  const canQueryTables = sectionsAllowQuery(
    visibleSections,
    "tables",
    sectionAccessContext,
  );
  const canQueryProducts =
    visibleSections.includes(activeSection) &&
    sectionAllowsQuery(activeSection, "products", sectionAccessContext);
  const canQuerySessions =
    visibleSections.includes("overview") &&
    sectionAllowsQuery("overview", "sessions", sectionAccessContext);
  const canQueryKitchen = sectionsAllowQuery(
    visibleSections,
    "kitchen-tickets",
    sectionAccessContext,
  );
  const canQueryBar = sectionsAllowQuery(
    visibleSections,
    "bar-tickets",
    sectionAccessContext,
  );
  const canQueryOverviewCash =
    visibleSections.includes("overview") &&
    sectionAllowsQuery("overview", "cash-current", sectionAccessContext);
  const canQueryOverviewCashHistory =
    visibleSections.includes("overview") &&
    sectionAllowsQuery("overview", "cash-history", sectionAccessContext);
  // A permissao (delivery.view) e a capability sao paredes DIFERENTES: a
  // primeira e autoridade do usuario, a segunda e o kill switch do release.
  // Qualquer uma fechada segura a consulta na origem.
  const canQueryDelivery =
    deliveryReleasePolicy === "mount" &&
    sectionsAllowQuery(
      visibleSections,
      "delivery-overview",
      sectionAccessContext,
    );
  const canQueryAlerts = sectionsAllowQuery(
    visibleSections,
    "alerts",
    sectionAccessContext,
  );
  const canQueryReservationBadge =
    visibleSections.includes("reservations") &&
    sectionAllowsQuery("reservations", "reservations", sectionAccessContext);

  /*
   * O SLUG DA LOJA PUBLICA, so para montar o link de acompanhamento que o
   * operador manda ao cliente pelo WhatsApp.
   *
   * Mesma chave de cache do painel de Configuracoes (`storefront-config`):
   * quem ja abriu aquela tela nao paga uma segunda leitura, e quem nunca abriu
   * paga uma so. Falha aqui nao e erro de tela — o botao de avisar continua
   * funcionando, so que sem o link, exatamente como funcionava antes.
   */
  const storefrontSlugQuery = useQuery({
    queryKey: ["storefront-config"],
    queryFn: () => api.storefront.config(token as string),
    enabled: Boolean(token && visibleSections.includes("orders")),
    staleTime: 5 * 60_000,
  });

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token as string),
    // Mesas alimentam o badge operacional de cobrança em todas as rotas.
    // O fetch segue em background; apenas floor/tables aguardam seu loading.
    enabled: Boolean(token && canQueryTables),
    // Cadencia garantida < staleAfterMs (30s): o socket invalida em evento,
    // mas o polling W/2 fica de retaguarda para silencio de eventos. FIXO:
    // com socket caido, o ramo de 3s alimentava o ciclo banner+inert quase
    // continuo — 15s mantem a retaguarda sem martelar a tela.
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const productsQuery = useQuery({
    queryKey: ["products"],
    queryFn: () => api.products(token as string),
    enabled: Boolean(token && productDataRequired && canQueryProducts),
    staleTime: 1000 * 60 * 5,
  });

  const sessionsQuery = useQuery({
    queryKey: ["table-sessions", "open"],
    queryFn: () => api.openSessions(token as string),
    enabled: Boolean(token && overviewActive && canQuerySessions),
    // Sem socket, retaguarda de 15s: 3s alimentava o ciclo banner+inert.
    refetchInterval: connected ? false : 15_000,
  });

  const kitchenQuery = useQuery({
    queryKey: ["kitchen", "tickets"],
    queryFn: () => api.kitchenTickets(token as string),
    enabled: Boolean(token && canQueryKitchen),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const barQuery = useQuery({
    queryKey: ["bar", "tickets"],
    queryFn: () => api.barTickets(token as string),
    enabled: Boolean(token && canQueryBar),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const cashCurrentQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && overviewActive && canQueryOverviewCash),
    refetchInterval: connected ? false : 15_000,
  });

  const cashHistoryQuery = useQuery({
    queryKey: ["cash-registers", "dashboard"],
    queryFn: () =>
      api.cashRegisters(token as string, {
        status: "CLOSED",
        page: 1,
        limit: 1,
      }),
    enabled: Boolean(token && overviewActive && canQueryOverviewCashHistory),
    staleTime: 1000 * 60,
    refetchInterval: connected ? false : 15_000,
  });

  const deliveryQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: ({ signal }) => api.deliveryOverview(token as string, { signal }),
    enabled: Boolean(token && canQueryDelivery && overviewActive),
    // Disabled observers still watch shared cache entries. Outside the
    // overview, only the summary should notify this component.
    notifyOnChangeProps: overviewActive ? undefined : [],
    refetchInterval: connected ? 30_000 : 20_000,
  });

  // Badges only need counts. Deliveries load their map snapshot, while the
  // overview continues to load its complete data.
  const deliverySummaryQuery = useQuery({
    queryKey: ["delivery", "summary"],
    queryFn: ({ signal }) => api.deliverySummary(token as string, { signal }),
    enabled: Boolean(token && canQueryDelivery && !overviewActive),
    refetchInterval: connected ? 30_000 : 20_000,
  });

  // Badges da navegação: mesma fonte de dados do AlertsBell (cache partilhado).
  const alertSummaryQuery = useQuery({
    queryKey: ["operational-alerts-summary"],
    queryFn: () => api.alertSummary(token as string),
    enabled: Boolean(token && canQueryAlerts),
    refetchInterval: 30_000,
  });

  const reservationsBadgeQuery = useQuery({
    queryKey: ["floor-reservations"],
    queryFn: () => api.reservations(token as string, { status: "CONFIRMED" }),
    enabled: Boolean(token && canQueryReservationBadge),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (
      visibleSections.length > 0 &&
      !visibleSections.includes(activeSection) &&
      !parseDashboardRoute(window.location.pathname)
    ) {
      setTableServiceOpen(false);
      setTableServiceAiDecisionId(null);
      navigateDashboard(fallbackSection as AppSection, { replace: true });
    }
  }, [activeSection, fallbackSection, navigateDashboard, visibleSections]);

  useEffect(() => {
    // `/` remains a valid entry point, but receives a canonical URL after auth.
    const route = parseDashboardRoute(window.location.pathname);
    if (!route || route.section !== activeSection) {
      navigateDashboard(activeSection, { replace: true });
    }
  }, [activeSection, navigateDashboard]);

  useEffect(() => {
    const syncFromBrowserHistory = () => {
      const route = parseDashboardRoute(window.location.pathname);
      const routeAllowed = Boolean(
        route && visibleSections.includes(route.section),
      );
      const nextSection = route?.section ?? fallbackSection ?? activeSection;
      startSectionTransition(() => {
        if (routeAllowed) {
          setSelectedTableId((current) =>
            resolveDashboardTableNavigationSelection({
              selectedTableId: current,
              currentSection: activeSection,
              nextSection,
              tableId:
                route?.entity?.type === "table" ? route.entity.id : undefined,
              fromHistory: true,
            }),
          );
        }
        setActiveSectionState(nextSection);
        visitSection(
          activeSection,
          nextSection,
          tableServiceOpen &&
            nextSection !== activeSection &&
            (activeSection === "floor" || activeSection === "tables"),
        );
        setTableServiceAiDecisionId(null);
        setTableServiceOpen(routeAllowed && route?.entity?.type === "table");
        setIntegrationRoute(
          routeAllowed && route?.entity?.type === "integration"
            ? { id: route.entity.id, tab: route.entity.tab }
            : null,
        );
      });
    };

    window.addEventListener("popstate", syncFromBrowserHistory);
    return () => window.removeEventListener("popstate", syncFromBrowserHistory);
  }, [
    activeSection,
    fallbackSection,
    startSectionTransition,
    tableServiceOpen,
    visitSection,
    visibleSections,
  ]);

  const tables = useMemo(
    () => (canQueryTables ? (tablesQuery.data ?? []) : []),
    [canQueryTables, tablesQuery.data],
  );
  const products = canQueryProducts ? (productsQuery.data ?? []) : [];
  const sessions = canQuerySessions ? (sessionsQuery.data ?? []) : [];
  const kitchenTickets = useMemo(
    () => (canQueryKitchen ? (kitchenQuery.data ?? []) : []),
    [canQueryKitchen, kitchenQuery.data],
  );
  const barTickets = useMemo(
    () => (canQueryBar ? (barQuery.data ?? []) : []),
    [barQuery.data, canQueryBar],
  );
  const cashCurrent = canQueryOverviewCash ? cashCurrentQuery.data : undefined;
  const cashHistory = canQueryOverviewCashHistory
    ? cashHistoryQuery.data
    : undefined;
  const deliveryOverview = canQueryDelivery ? deliveryQuery.data : undefined;
  const deliveryBadgeStats = canQueryDelivery
    ? overviewActive
      ? deliveryOverview?.stats
      : deliverySummaryQuery.data?.stats
    : undefined;
  const deliveryLateCount = canQueryDelivery
    ? overviewActive
      ? (deliveryOverview?.intel?.late?.length ?? 0)
      : (deliverySummaryQuery.data?.lateCount ?? 0)
    : 0;
  const alertSummary = canQueryAlerts ? alertSummaryQuery.data : undefined;
  const reservationBadgeData = useMemo(
    () => (canQueryReservationBadge ? (reservationsBadgeQuery.data ?? []) : []),
    [canQueryReservationBadge, reservationsBadgeQuery.data],
  );
  const kitchenRemoteState = deriveRemoteDataState({
    signals: [kitchenQuery],
    hasData: canQueryKitchen && kitchenQuery.data !== undefined,
    isEmpty:
      canQueryKitchen &&
      kitchenQuery.data !== undefined &&
      kitchenTickets.length === 0,
    online: browserOnline,
    staleAfterMs: 30_000,
  });
  const barRemoteState = deriveRemoteDataState({
    signals: [barQuery],
    hasData: canQueryBar && barQuery.data !== undefined,
    isEmpty:
      canQueryBar && barQuery.data !== undefined && barTickets.length === 0,
    online: browserOnline,
    staleAfterMs: 30_000,
  });
  const tablesRemoteState = deriveRemoteDataState({
    signals: [tablesQuery],
    hasData: canQueryTables && tablesQuery.data !== undefined,
    isEmpty:
      canQueryTables && tablesQuery.data !== undefined && tables.length === 0,
    online: browserOnline,
    unavailable: !canQueryTables,
    staleAfterMs: 30_000,
  });
  const activeRemoteState =
    activeSection === "kitchen"
      ? { state: kitchenRemoteState, updatedAt: kitchenQuery.dataUpdatedAt }
      : activeSection === "bar"
        ? { state: barRemoteState, updatedAt: barQuery.dataUpdatedAt }
        : activeSection === "floor" || activeSection === "tables"
          ? { state: tablesRemoteState, updatedAt: tablesQuery.dataUpdatedAt }
          : reportedRemoteState?.section === activeSection
            ? reportedRemoteState
            : null;
  const activeRemoteSources: RemoteDataSourceState[] =
    activeSection === "floor"
      ? [
          { state: tablesRemoteState, updatedAt: tablesQuery.dataUpdatedAt },
          ...(reportedRemoteSources?.section === "floor"
            ? reportedRemoteSources.sources
            : []),
        ]
      : activeRemoteState
        ? [
            {
              state: activeRemoteState.state,
              updatedAt: activeRemoteState.updatedAt,
            },
          ]
        : [];

  useEffect(() => {
    const reconciliation = reconcileDashboardTableSelection({
      selectedTableId,
      availableTableIds: tables.map((table) => table.id),
      isQuerySuccess: tablesQuery.isSuccess,
      isQueryFetching: tablesQuery.isFetching,
      isQueryRefetchError: tablesQuery.isRefetchError,
      // The shared salon selection may be intentionally empty: opening the
      // first table here would reopen its inspector immediately after close.
      autoSelectFirstTable: activeSection !== "floor",
    });

    if (reconciliation.action === "preserve") return;

    setSelectedTableId(reconciliation.selectedTableId);
    if (tableServiceOpen) {
      setTableServiceOpen(false);
      navigateDashboard(activeSection, { replace: true });
    }
  }, [
    activeSection,
    navigateDashboard,
    selectedTableId,
    tableServiceOpen,
    tables,
    tablesQuery.isFetching,
    tablesQuery.isRefetchError,
    tablesQuery.isSuccess,
  ]);

  const selectedTable = useMemo(() => {
    return tables.find((table) => table.id === selectedTableId) ?? null;
  }, [tables, selectedTableId]);
  const tableServiceSection = activeSection === "tables" ? "tables" : "floor";
  const tableServiceAuthorized =
    visibleSections.includes(tableServiceSection) &&
    sectionAccessDecision(tableServiceSection, sectionAccessContext).allowed &&
    sectionAllowsQuery(tableServiceSection, "tables", sectionAccessContext);

  useEffect(() => {
    if (!tableServiceOpen || tableServiceAuthorized) return;
    setTableServiceOpen(false);
    setTableServiceAiDecisionId(null);
  }, [tableServiceAuthorized, tableServiceOpen]);

  /*
   * Aquece a operacao de mesa no PRIMEIRO GESTO sobre o salao, nao na
   * montagem da secao.
   *
   * A primeira versao disto aquecia assim que a secao aparecia, e o gate de
   * navegador reprovou na hora: as folhas de `/app/floor` saltaram de 116 KB
   * para 168 KB e estouraram o orcamento de 160 KB. Estava certo em reprovar.
   * Trocar "lento no clique" por "pesado na abertura do salao" nao e conserto,
   * e mudanca de lugar do problema — e a abertura do salao e o que o operador
   * ve primeiro, toda vez que troca de tela.
   *
   * Mover o mouse em direcao a uma mesa acontece centenas de milissegundos
   * antes do duplo-clique, e e sinal suficiente. O custo sai do caminho do
   * clique sem entrar no caminho do carregamento.
   *
   * Sem `keydown` na lista: a auditoria de foco do gate percorre a tela com
   * Tab ANTES de medir o desempenho, e isso reintroduziria exatamente o custo
   * que este desenho tira dali.
   *
   * So aquece quem ja tem autoridade sobre a superficie. Chamar de novo e
   * barato — o `import()` devolve a mesma promessa ja resolvida. O `.catch`
   * existe porque falha de rede aqui nao pode virar rejeicao nao tratada; quem
   * paga a falha e o `retryableLazyComponent` no clique, que sabe tentar de
   * novo.
   */
  useEffect(() => {
    if (!tableServiceAuthorized) return;
    if (activeSection !== "floor" && activeSection !== "tables") return;

    const gestos = ["pointermove", "pointerdown"] as const;
    function aquecer() {
      remover();
      void loadTableOperation().catch(() => undefined);
    }
    function remover() {
      for (const gesto of gestos) window.removeEventListener(gesto, aquecer);
    }
    for (const gesto of gestos) {
      window.addEventListener(gesto, aquecer, { passive: true, once: true });
    }
    return remover;
  }, [activeSection, tableServiceAuthorized]);

  const tableStats = useMemo(() => {
    return {
      total: tables.length,
      available: tables.filter((table) => table.status === "AVAILABLE").length,
      occupied: tables.filter((table) => table.status === "OCCUPIED").length,
      waitingService: tables.filter(
        (table) => table.status === "WAITING_SERVICE",
      ).length,
      progress: tables.filter((table) => table.status === "ORDER_IN_PROGRESS")
        .length,
      payment: tables.filter((table) => table.status === "WAITING_PAYMENT")
        .length,
      dirty: tables.filter((table) => table.status === "DIRTY").length,
      blocked: tables.filter((table) => table.status === "BLOCKED").length,
    };
  }, [tables]);

  const operationalHealth = useMemo(() => {
    const activeProduction = [...kitchenTickets, ...barTickets].filter(
      (ticket) => ["OPEN", "IN_PREPARATION", "READY"].includes(ticket.status),
    ).length;

    const tablesNeedingAction =
      tableStats.waitingService + tableStats.payment + tableStats.dirty;

    return {
      activeProduction,
      tablesNeedingAction,
      openSessions: sessions.length,
      menuItems: products.length,
      cashOpen: Boolean(cashCurrent),
      expectedCashCents: cashCurrent?.cash.expectedCashCents ?? null,
      lastCashDifferenceCents:
        cashHistory?.data[0]?.cash.differenceCents ?? null,
    };
  }, [
    barTickets,
    cashCurrent,
    cashHistory,
    kitchenTickets,
    products.length,
    sessions.length,
    tableStats,
  ]);

  // Badges reais da navegação — nunca renderizados com contagem 0.
  const { settings: branchSettings } = useBranchSettingsContext();
  const lateThresholdMinutes = branchSettings?.lateOrderThresholdMinutes ?? 10;

  const navBadges = useMemo<Partial<Record<AppSection, NavBadge>>>(() => {
    const badges: Partial<Record<AppSection, NavBadge>> = {};
    const now = Date.now();
    const lateMs = lateThresholdMinutes * 60_000;
    const activeOf = (tickets: KitchenTicket[]) =>
      tickets.filter((ticket) =>
        ["OPEN", "IN_PREPARATION", "READY"].includes(ticket.status),
      );
    const hasLate = (tickets: KitchenTicket[]) =>
      tickets.some(
        (ticket) =>
          ["OPEN", "IN_PREPARATION"].includes(ticket.status) &&
          now - new Date(ticket.createdAt).getTime() > lateMs,
      );

    const kitchenActive = activeOf(kitchenTickets);
    if (kitchenActive.length > 0) {
      badges.kitchen = {
        count: kitchenActive.length,
        tone: hasLate(kitchenTickets) ? "critical" : "normal",
      };
    }
    const barActive = activeOf(barTickets);
    if (barActive.length > 0) {
      badges.bar = {
        count: barActive.length,
        tone: hasLate(barTickets) ? "critical" : "normal",
      };
    }
    const alertsOpen = alertSummary?.totalOpen ?? 0;
    if (alertsOpen > 0) {
      badges.alerts = {
        count: alertsOpen,
        tone: (alertSummary?.totalCritical ?? 0) > 0 ? "critical" : "warning",
      };
    }
    const deliveriesMoving =
      (deliveryBadgeStats?.pending ?? 0) +
      (deliveryBadgeStats?.assigned ?? 0) +
      (deliveryBadgeStats?.dispatched ?? 0);
    if (deliveriesMoving > 0) {
      badges.delivery = {
        count: deliveriesMoving,
        tone: deliveryLateCount > 0 ? "critical" : "info",
      };
    }
    const soonReservations = reservationBadgeData.filter((reservation) => {
      const startsAt = new Date(reservation.startsAt).getTime();
      return startsAt >= now - 15 * 60_000 && startsAt <= now + 2 * 60 * 60_000;
    }).length;
    if (soonReservations > 0) {
      badges.reservations = { count: soonReservations, tone: "info" };
    }
    if (tableStats.payment > 0) {
      badges.billing = { count: tableStats.payment, tone: "warning" };
    }
    return badges;
  }, [
    alertSummary,
    barTickets,
    deliveryBadgeStats,
    deliveryLateCount,
    kitchenTickets,
    lateThresholdMinutes,
    reservationBadgeData,
    tableStats.payment,
  ]);

  /*
   * AS FONTES DA VISAO GERAL, CADA UMA COM O SEU ESTADO.
   *
   * Seis fontes, e nao quatro: sessoes abertas e historico de caixa
   * alimentavam numeros da tela sem nenhum estado — falha e permissao
   * negada viravam "0" e "Base em formacao". E um 403 chegado com a tela
   * aberta virava "a fonte nao respondeu" com um botao de repetir eterno:
   * `forbidden` e o quinto estado. O agregado abaixo e o que a barra
   * superior le como sinal "Dados" quando a Visao geral esta ativa — ate
   * 03/09/2026 ela era a unica secao honesta que nao reportava nada, e o
   * sinal ficava em "Nao observados" justamente na tela inicial.
   */
  const overviewSourceStates = {
    floor: overviewSourceState({
      allowed: sectionAllowsQuery("overview", "tables", sectionAccessContext),
      isLoading: tablesQuery.isLoading,
      isError: tablesQuery.isError,
      forbidden: isRemoteForbiddenError(tablesQuery.error),
    }),
    production: overviewSourceState({
      allowed:
        sectionAllowsQuery(
          "overview",
          "kitchen-tickets",
          sectionAccessContext,
        ) ||
        sectionAllowsQuery("overview", "bar-tickets", sectionAccessContext),
      isLoading: kitchenQuery.isLoading || barQuery.isLoading,
      isError: kitchenQuery.isError || barQuery.isError,
      forbidden:
        isRemoteForbiddenError(kitchenQuery.error) ||
        isRemoteForbiddenError(barQuery.error),
    }),
    cash: overviewSourceState({
      allowed: sectionAllowsQuery(
        "overview",
        "cash-current",
        sectionAccessContext,
      ),
      isLoading: cashCurrentQuery.isLoading,
      isError: cashCurrentQuery.isError,
      forbidden: isRemoteForbiddenError(cashCurrentQuery.error),
    }),
    cashHistory: overviewSourceState({
      allowed: sectionAllowsQuery(
        "overview",
        "cash-history",
        sectionAccessContext,
      ),
      isLoading: cashHistoryQuery.isLoading,
      isError: cashHistoryQuery.isError,
      forbidden: isRemoteForbiddenError(cashHistoryQuery.error),
    }),
    sessions: overviewSourceState({
      allowed: sectionAllowsQuery("overview", "sessions", sectionAccessContext),
      isLoading: sessionsQuery.isLoading,
      isError: sessionsQuery.isError,
      forbidden: isRemoteForbiddenError(sessionsQuery.error),
    }),
    delivery: overviewSourceState({
      // Capability off e um estado deliberado do release, nunca uma falha;
      // sem ela a consulta nem montou, entao isLoading/isError do observer
      // nao dizem nada aqui.
      allowed:
        deliveryReleasePolicy !== "unavailable" &&
        sectionAllowsQuery(
          "overview",
          "delivery-overview",
          sectionAccessContext,
        ),
      hold: deliveryReleasePolicy === "hold",
      isLoading: deliveryQuery.isLoading,
      isError: deliveryQuery.isError,
      forbidden: isRemoteForbiddenError(deliveryQuery.error),
    }),
  };
  const overviewRemote = aggregateRemoteDataSources([
    toRemoteDataSource(overviewSourceStates.floor, tablesQuery.dataUpdatedAt),
    toRemoteDataSource(
      overviewSourceStates.production,
      Math.min(kitchenQuery.dataUpdatedAt, barQuery.dataUpdatedAt),
    ),
    toRemoteDataSource(
      overviewSourceStates.cash,
      cashCurrentQuery.dataUpdatedAt,
    ),
    toRemoteDataSource(
      overviewSourceStates.cashHistory,
      cashHistoryQuery.dataUpdatedAt,
    ),
    toRemoteDataSource(
      overviewSourceStates.sessions,
      sessionsQuery.dataUpdatedAt,
    ),
    toRemoteDataSource(
      overviewSourceStates.delivery,
      deliveryQuery.dataUpdatedAt,
    ),
  ]);
  const overviewRemoteState = overviewRemote?.state ?? "unavailable";
  const overviewRemoteUpdatedAt = overviewRemote?.updatedAt ?? 0;
  useEffect(() => {
    if (activeSection !== "overview") return;
    reportRemoteState("overview", overviewRemoteState, overviewRemoteUpdatedAt);
  }, [
    activeSection,
    overviewRemoteState,
    overviewRemoteUpdatedAt,
    reportRemoteState,
  ]);

  // As secoes que um botao de navegacao da Visao geral consegue abrir de
  // fato. `navigateDashboard` recusa em silencio o que nao esta aqui — e um
  // botao que nao faz absolutamente nada e pior do que um desabilitado.
  const reachableSections = useMemo(() => {
    const reachable = new Set<string>();
    for (const section of visibleSections) {
      if (sectionAccessDecision(section, sectionAccessContext).allowed) {
        reachable.add(section);
      }
    }
    return reachable;
  }, [sectionAccessContext, visibleSections]);

  const refreshOperationalData = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({ queryKey: ["table-sessions"] }),
      queryClient.invalidateQueries({ queryKey: ["table-session-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["kitchen"] }),
      queryClient.invalidateQueries({ queryKey: ["bar"] }),
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["categories"] }),
      queryClient.invalidateQueries({ queryKey: ["kitchen-stations"] }),
      queryClient.invalidateQueries({ queryKey: ["ingredients"] }),
      queryClient.invalidateQueries({ queryKey: ["ingredient-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["stock-movements"] }),
      queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
      queryClient.invalidateQueries({ queryKey: ["purchase-orders"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-summary"] }),
      queryClient.invalidateQueries({ queryKey: ["delivery"] }),
      queryClient.invalidateQueries({ queryKey: ["shift-current"] }),
      queryClient.invalidateQueries({ queryKey: ["shifts"] }),
      queryClient.invalidateQueries({ queryKey: ["brain"] }),
      queryClient.invalidateQueries({ queryKey: ["assistant"] }),
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] }),
    ]);
  }, [queryClient]);

  // A production command changes the queue, orders and table service; ready
  // can also consume stock. Refresh those projections without reloading the
  // catalog, cash or AI histories.
  const refreshProductionData = useCallback(async () => {
    await Promise.all([
      ...[
        "kitchen",
        "bar",
        "orders",
        "bills",
        "bill",
        "tables",
        "table-sessions",
        "table-session-detail",
        "ingredients",
        "ingredient-detail",
        "stock-movements",
      ].map((key) =>
        invalidateOperationalQuery(queryClient, { queryKey: [key] }),
      ),
      invalidateDeliveryQueries(queryClient),
    ]);
  }, [queryClient]);

  async function changeTableStatus(
    table: RestaurantTable,
    status: TableStatus,
  ) {
    if (
      !token ||
      !sectionAllowsAction(
        activeSection === "tables" ? "tables" : "floor",
        "table-status-update",
        sectionAccessContext,
      )
    ) {
      return;
    }

    await api.updateTableStatus(
      token,
      table.id,
      status,
      `Alterado pelo dashboard web para ${status}`,
    );

    await refreshOperationalData();
  }

  const openTableService = useCallback(
    (tableId: string, ai?: { decisionId: string }) => {
      const destination = activeSection === "tables" ? "tables" : "floor";
      if (
        !visibleSections.includes(destination) ||
        !sectionAccessDecision(destination, sectionAccessContext).allowed
      ) {
        return;
      }
      // Na MESMA transicao da navegacao (04/10/2026): sincrono, o toque em
      // "Atender" renderizava o painel e a tela da mesa antes do proximo
      // quadro (100-160 ms no Mac Intel emulado, CPU 4x).
      startSectionTransition(() => {
        setSelectedTableId(tableId);
        setTableServiceAiDecisionId(ai?.decisionId ?? null);
        setTableServiceOpen(true);
      });
      navigateDashboard(destination, { tableId });
    },
    [
      activeSection,
      visibleSections,
      sectionAccessContext,
      navigateDashboard,
      startSectionTransition,
    ],
  );

  function focusTableInFloor(tableId: string) {
    setTableServiceOpen(false);
    setTableServiceAiDecisionId(null);
    navigateDashboard("floor", { focusTableId: tableId });
  }

  // Um predicado so: o clique cobra este, e a central de alertas usa o mesmo
  // para nao mostrar botao que nao leva a lugar nenhum.
  function canOpenOperationalTarget(target: OperationalAlertTarget) {
    return (
      visibleSections.includes(target.section) &&
      sectionAccessDecision(target.section, sectionAccessContext).allowed
    );
  }

  function openOperationalTarget(target: OperationalAlertTarget) {
    if (!canOpenOperationalTarget(target)) return;
    setOperationTarget(target);
    setFocusedAlertId(null);
    if (target.section === "floor" && target.entityId) {
      setSelectedTableId(target.entityId);
      setTableServiceOpen(true);
      navigateDashboard("floor", { tableId: target.entityId });
      return;
    }
    setActiveSection(target.section);
  }

  // O "Receber" do pedido de balcao e retirada abre a conta em Contas (#21).
  const openBill = (billId: string) => openOperationalTarget({ section: "billing", entity: "bill", entityId: billId, label: "" });

  function canOpenHandoffSource(target: HandoffDestination) {
    return handoffDestinationValid(target) && visibleSections.includes(target.section) &&
      sectionAccessDecision(target.section, sectionAccessContext).allowed &&
      (target.section !== "reports" || sectionAllowsQuery("reports", "reports", sectionAccessContext));
  }
  function openHandoffSource(target: HandoffDestination) {
    if (!canOpenHandoffSource(target)) return false;
    if (target.section === "reports") navigateDashboard("reports", { handoffTarget: target });
    else openOperationalTarget({ section: target.section, entity: target.section === "billing" ? "bill" : target.entity ?? null, entityId: target.entityId ?? null, label: "" });
    return true;
  }

  function renderActiveSection() {
    const access = sectionAccessDecision(activeSection, sectionAccessContext);
    if (!access.allowed || !visibleSections.includes(activeSection)) {
      return (
        <SectionAccessDenied
          section={activeSection}
          reason={access.allowed ? "profile" : access.reason}
        />
      );
    }

    if (
      sectionAllowsQuery(activeSection, "tables", sectionAccessContext) &&
      tablesQuery.isLoading &&
      (activeSection === "floor" || activeSection === "tables")
    ) {
      return <LoadingPanel label={t("overview.loading.operation")} />;
    }

    /*
     * A OPERACAO DE MESA E UMA TELA DA SECAO, NAO UMA CAMADA SOBRE ELA.
     *
     * Ate 17/08/2026 ela era um portal no `<body>` com backdrop e
     * `aria-modal`: abrir uma mesa apagava o rail, o estado da rede e os
     * avisos atras de um blur. A rota `/dashboard/{floor|tables}/table/:id` ja
     * era gerada, parseada e sobrevivia ao botao voltar — so nao tinha
     * conteudo proprio, servia apenas para decidir se o portal aparecia.
     *
     * Devolvendo-a daqui, a URL passa a valer o que promete: e a secao que
     * troca de tela, dentro do shell, com menu, rede e notificacoes visiveis.
     */
    if (tableServiceOpen && tableServiceAuthorized && selectedTable) {
      return (
        <SectionPortalBodyScope>
          <TableOperationModal
            token={token}
            table={selectedTable}
            products={products}
            permissions={sectionPermissionSnapshot(
              tableServiceSection,
              sectionAccessContext,
            )}
            aiDecisionId={tableServiceAiDecisionId}
            onClose={() => {
              setTableServiceOpen(false);
              setTableServiceAiDecisionId(null);
              navigateDashboard(activeSection, { replace: true });
            }}
            onRefresh={refreshOperationalData}
          />
        </SectionPortalBodyScope>
      );
    }

    switch (activeSection) {
      case "overview":
        return (
          <OverviewSection
            tables={tables}
            operationalHealth={operationalHealth}
            cashSummary={cashCurrent ?? null}
            deliveryOverview={deliveryOverview ?? null}
            sourceStates={overviewSourceStates}
            reachableSections={reachableSections}
            onRetry={() => refreshOperationalData()}
            onGoToFloor={() => setActiveSection("floor")}
            onGoToKitchen={() => setActiveSection("kitchen")}
            onGoToBilling={() => setActiveSection("billing")}
            onGoToCash={() => setActiveSection("cash")}
            onGoToDelivery={() => setActiveSection("delivery")}
            onGoToAlerts={() => setActiveSection("alerts")}
            onFocusTable={focusTableInFloor}
          />
        );

      case "floor":
        return (
          <RemoteDataBoundary
            state={tablesRemoteState}
            updatedAt={tablesQuery.dataUpdatedAt}
            surface="floor-tables"
            onRetry={() => tablesQuery.refetch()}
            blockInteractionWhenStale
          >
            <FloorSection
              tables={tables}
              selectedTableId={selectedTableId}
              token={token}
              canEditMap={
                tablesRemoteState === "ready" ||
                tablesRemoteState === "ready-empty"
                  ? sectionAllowsAction(
                      "floor",
                      "floor-map-edit",
                      sectionAccessContext,
                    )
                  : false
              }
              onSelectTable={setSelectedTableId}
              onOpenTable={openTableService}
              onChangeStatus={changeTableStatus}
              onRefresh={refreshOperationalData}
              onRemoteSourcesChange={reportFloorRemoteSources}
            />
          </RemoteDataBoundary>
        );

      case "tables":
        return (
          <RemoteDataBoundary
            state={tablesRemoteState}
            updatedAt={tablesQuery.dataUpdatedAt}
            surface="tables-directory"
            onRetry={() => tablesQuery.refetch()}
            blockInteractionWhenStale
          >
            <TablesSection
              tables={tables}
              permissions={sectionPermissionSnapshot(
                "tables",
                sectionAccessContext,
              )}
              selectedTableId={selectedTableId}
              onSelectTable={openTableService}
              onChangeStatus={changeTableStatus}
            />
          </RemoteDataBoundary>
        );

      case "kitchen":
        return (
          <KitchenSection
            kind="kitchen"
            token={token}
            tickets={kitchenTickets}
            dataUpdatedAt={kitchenQuery.dataUpdatedAt}
            remoteState={kitchenRemoteState}
            permissions={{
              canView: sectionAllowsQuery(
                "kitchen",
                "kitchen-tickets",
                sectionAccessContext,
              ),
              canStart: sectionAllowsAction(
                "kitchen",
                "kitchen-start",
                sectionAccessContext,
              ),
              canReady: sectionAllowsAction(
                "kitchen",
                "kitchen-ready",
                sectionAccessContext,
              ),
              canDeliver: sectionAllowsAction(
                "kitchen",
                "kitchen-ready",
                sectionAccessContext,
              ),
              canSignalReady: sectionAllowsAction(
                "kitchen",
                "kitchen-notify",
                sectionAccessContext,
              ),
            }}
            onRefresh={refreshProductionData}
            focusedTicketId={
              operationTarget?.section === "kitchen"
                ? operationTarget.entityId
                : null
            }
          />
        );

      case "bar":
        return (
          <BarSection
            kind="bar"
            token={token}
            tickets={barTickets}
            dataUpdatedAt={barQuery.dataUpdatedAt}
            remoteState={barRemoteState}
            permissions={{
              canView: sectionAllowsQuery(
                "bar",
                "bar-tickets",
                sectionAccessContext,
              ),
              canStart: sectionAllowsAction(
                "bar",
                "bar-start",
                sectionAccessContext,
              ),
              canReady: sectionAllowsAction(
                "bar",
                "bar-ready",
                sectionAccessContext,
              ),
              canDeliver: sectionAllowsAction(
                "bar",
                "bar-ready",
                sectionAccessContext,
              ),
              canSignalReady: sectionAllowsAction(
                "bar",
                "bar-notify",
                sectionAccessContext,
              ),
            }}
            onRefresh={refreshProductionData}
            focusedTicketId={
              operationTarget?.section === "bar"
                ? operationTarget.entityId
                : null
            }
          />
        );

      case "sell":
        return (
          <SellCenter
            token={token}
            onRemoteStateChange={reportSellRemoteState}
          />
        );
      case "orders":
        return (
          <>
            <OrdersCenter
              activationKey={activeSectionVisit}
              accessContext={sectionAccessContext}
              storefrontInbox={{
                canReview: sectionAllowsQuery(
                  "orders",
                  "storefront-inbox",
                  sectionAccessContext,
                ),
                /* O SLUG E O QUE FAZ O LINK EXISTIR. A API passou a devolver o
                 token de acompanhamento na fila, e o cartao ja monta a
                 mensagem de WhatsApp — mas a URL precisa do slug da loja para
                 nascer, e sem ele o botao "Avisar cliente" manda o texto SEM
                 link: o cliente recebe "seu pedido esta a caminho" e continua
                 sem onde acompanhar. */
                storeSlug: storefrontSlugQuery.data?.slug ?? null,
              }}
              token={token}
              tables={tables}
              canView={sectionAllowsQuery(
                "orders",
                "orders",
                sectionAccessContext,
              )}
              canCreate={sectionAllowsAction(
                "orders",
                "order-create",
                sectionAccessContext,
              )}
              canCancel={sectionAllowsAction(
                "orders",
                "order-cancel",
                sectionAccessContext,
              )}
              canEdit={sectionAllowsAction(
                "orders",
                "order-edit",
                sectionAccessContext,
              )}
              canReview={sectionAllowsAction(
                "orders",
                "order-send",
                sectionAccessContext,
              )}
              canSignalReady={sectionAllowsAction(
                "orders",
                "order-notify",
                sectionAccessContext,
              )}
              canConfirmDelivery={sectionAllowsAction(
                "orders",
                "channel-delivery-confirm",
                sectionAccessContext,
              )}
              canDispatch={sectionAllowsAction(
                "orders",
                "channel-dispatch",
                sectionAccessContext,
              )}
              realtimeActive={connected}
              onOpenTable={focusTableInFloor}
              onGoToKitchen={() => setActiveSection("kitchen")}
              onGoToBar={() => setActiveSection("bar")}
              onGoToBilling={() => setActiveSection("billing")}
              onGoToDelivery={
                visibleSections.includes("delivery")
                  ? () => setActiveSection("delivery")
                  : undefined
              }
              onOpenBill={openBill}
              onRefreshOperation={refreshOperationalData}
              onRemoteStateChange={reportOrdersRemoteState}
            />
          </>
        );

      case "tudo":
        // As permissoes da Tela de Tudo sao decididas DENTRO do pacote dela,
        // pelo mesmo manifesto (`section-access.js`): o objeto aqui custava
        // bytes no caminho comum de toda rota.
        return (
          <TudoSection
            focusOrderId={operationTarget?.section === "tudo" ? operationTarget.entityId : null}
            accessContext={sectionAccessContext}
            onOpenTable={focusTableInFloor}
            onGoTo={setActiveSection}
            onOpenBill={openBill}
            onRemoteStateChange={reportRemoteState}
          />
        );

      case "billing":
        return (
          <BillingCenter
            focusBillId={operationTarget?.section === "billing" ? operationTarget.entityId : null}
            token={token}
            tables={tables}
            permissions={sectionPermissionSnapshot(
              "billing",
              sectionAccessContext,
            )}
            realtimeActive={connected}
            onOpenTable={focusTableInFloor}
            onOpenCash={() => setActiveSection("cash")}
            onRefreshOperation={refreshOperationalData}
            onRemoteStateChange={reportBillingRemoteState}
          />
        );

      case "cash":
        return (
          <CashCenter
            token={token}
            canView={sectionAllowsQuery(
              "cash",
              "cash-current",
              sectionAccessContext,
            )}
            canManage={sectionAllowsAction(
              "cash",
              "cash-manage",
              sectionAccessContext,
            )}
            canWithdraw={sectionAllowsAction(
              "cash",
              "cash-withdraw",
              sectionAccessContext,
            )}
            canAdjust={sectionAllowsAction(
              "cash",
              "cash-adjust",
              sectionAccessContext,
            )}
            canViewShifts={sectionAllowsQuery(
              "cash",
              "shifts",
              sectionAccessContext,
            )}
            canManageShifts={sectionAllowsAction(
              "cash",
              "shift-manage",
              sectionAccessContext,
            )}
            realtimeActive={connected}
            focusedCashRegisterId={
              operationTarget?.section === "cash"
                ? operationTarget.entityId
                : null
            }
            onRemoteStateChange={reportCashRemoteState}
          />
        );

      case "menu": {
        const menuCenter = (
          <MenuCenter
            token={token}
            canView={sectionAllowsQuery(
              "menu",
              "products",
              sectionAccessContext,
            )}
            canManage={sectionAllowsAction(
              "menu",
              "product-manage",
              sectionAccessContext,
            )}
            canViewInventory={sectionAllowsQuery(
              "menu",
              "inventory",
              sectionAccessContext,
            )}
            canManageInventory={sectionAllowsAction(
              "menu",
              "inventory-manage",
              sectionAccessContext,
            )}
            canManageBrands={sectionAllowsAction(
              "menu",
              "brand-manage",
              sectionAccessContext,
            )}
            realtimeActive={connected}
            onRemoteStateChange={reportMenuRemoteState}
          />
        );
        // As mesmas props nas duas telas; a faixa so aparece sobre a de antes.
        if (cardapioExperience === "novo")
          return <CardapioNovo {...menuCenter.props} />;
        return (
          <>
            <CardapioDoor />
            {menuCenter}
          </>
        );
      }

      case "inventory":
        return (
          <InventoryCenter
            token={token}
            canView={sectionAllowsQuery(
              "inventory",
              "inventory",
              sectionAccessContext,
            )}
            canViewProducts={sectionAllowsQuery(
              "inventory",
              "products",
              sectionAccessContext,
            )}
            canManage={sectionAllowsAction(
              "inventory",
              "inventory-manage",
              sectionAccessContext,
            )}
            canManageSuppliers={sectionAllowsAction(
              "inventory",
              "supplier-manage",
              sectionAccessContext,
            )}
            realtimeActive={connected}
            focusedIngredientId={
              operationTarget?.section === "inventory"
                ? operationTarget.entityId
                : null
            }
            onRemoteStateChange={reportInventoryRemoteState}
          />
        );

      case "customers":
        return (
          <CustomersCenter
            token={token}
            canView={sectionAllowsQuery(
              "customers",
              "customers",
              sectionAccessContext,
            )}
            canManage={sectionAllowsAction(
              "customers",
              "customer-manage",
              sectionAccessContext,
            )}
            realtimeActive={connected}
            onRemoteStateChange={reportCustomersRemoteState}
          />
        );

      case "reservations":
        return (
          <ReservationsCenter
            token={token}
            canManageReservations={sectionAllowsAction(
              "reservations",
              "reservation-manage",
              sectionAccessContext,
            )}
            canManageWaitlist={sectionAllowsAction(
              "reservations",
              "waitlist-manage",
              sectionAccessContext,
            )}
            canViewTables={sectionAllowsQuery(
              "reservations",
              "tables",
              sectionAccessContext,
            )}
            realtimeActive={connected}
            focusedEntity={
              operationTarget?.section === "reservations"
                ? operationTarget
                : null
            }
            onRemoteStateChange={reportReservationsRemoteState}
          />
        );

      case "marketing":
        return token && user ? (
          <MarketingWorkspace
            key={keepAliveIdentity}
            token={token}
            branchId={user?.branchId ?? null}
            importIdentity={user}
            authorizationFingerprint={user ? authorizationFingerprint(user) : ""}
            canImport={sectionAllowsAction("marketing", "catalog-import", sectionAccessContext)}
            canViewResults={sectionAllowsQuery("marketing", "results", sectionAccessContext)}
            onRemoteStateChange={reportMarketingRemoteState}
            /* Os importados chegam desligados: o Cardapio abre em Produtos, fora do cardapio, novos primeiro.
               A busca e a de `buscaDoCardapio("importados")` (lib/cardapio-entradas.ts), escrita aqui para
               o painel nao levar mais um pedaco a toda rota (cardapio-entradas.test.mjs confere). */
            onReviewMenu={visibleSections.includes("menu") ? () => navigateDashboard("menu", { search: "?area=produtos&filtro=fora&ordem=novos" }) : undefined}
            onOpenSinapse={visibleSections.includes("ai") ? (prompt) => {
              sinapseDraft.current = createChatDraftHandoff(prompt, sinapseDraftScope.current, () => sinapseDraftScope.current);
              setActiveSection("ai");
              setSinapseChatNonce((nonce) => nonce + 1);
            } : undefined}
          />
        ) : null;

      case "ai":
        return (
          <BrainCenter
            draftHandoff={sinapseDraft.current}
            canOpenHandoffSource={canOpenHandoffSource}
            onOpenHandoffSource={openHandoffSource}
            token={token}
            realtimeActive={connected}
            onOpenMarketing={visibleSections.includes("marketing") ? () => setActiveSection("marketing") : undefined}
            canManageInitiative={sectionAllowsAction(
              "ai",
              "initiative-manage",
              sectionAccessContext,
            )}
            canManageAutopilot={sectionAllowsAction(
              "ai",
              "autopilot-manage",
              sectionAccessContext,
            )}
            canViewBranch={sectionAllowsQuery(
              "ai",
              "branch-current",
              sectionAccessContext,
            )}
            openChatSignal={sinapseChatNonce}
            onOpenTable={(tableId) => {
              setActiveSection("floor");
              openTableService(tableId);
            }}
            onOpenCash={() => setActiveSection("cash")}
            onRemoteStateChange={reportAiRemoteState}
          />
        );

      case "delivery":
        return (
          <RoutesDeliveries
            /* D04/P31 (27/09/2026): A DOCA E DA FILIAL. Trocar de filial na
               mesma sessao limpa o cache (`isolateSessionQueries`), mas a doca
               montada guardava o instantaneo anterior como placeholder e o
               estado local (recibos da sessao, selecao, inspetor) — a filial
               A aparecia na B ate o proximo poll. Sessao e autorizacao
               tambem delimitam os rascunhos: o token de cookie e constante.
               O pulso de refresh (authorizationRevision) nao remonta. */
            key={`${user?.tenantId ?? ""}:${user?.branchId ?? ""}:${sessionVersion}:${authorizationIdentity}`}
            token={token}
            realtimeActive={connected}
            permissions={deliveryPermissions}
            onRemoteStateChange={reportDeliveryRemoteState}
            // A ocorrencia que o alerta abriu (Entregas V3 4.8).
            focusedIncident={
              operationTarget?.section === "delivery" && operationTarget.entity !== "delivery"
                ? operationTarget.entityId
                : null
            }
            focusedDeliveryId={operationTarget?.section === "delivery" && operationTarget.entity === "delivery" ? operationTarget.entityId : null}
          />
        );

      case "alerts":
        return (
          <AlertsCenter
            token={token}
            canView={sectionAllowsQuery(
              "alerts",
              "alerts",
              sectionAccessContext,
            )}
            canManage={sectionAllowsAction(
              "alerts",
              "alert-manage",
              sectionAccessContext,
            )}
            canViewShift={sectionAllowsQuery(
              "alerts",
              "shift-current",
              sectionAccessContext,
            )}
            focusedAlertId={focusedAlertId}
            onNavigate={openOperationalTarget}
            canOpenTarget={canOpenOperationalTarget}
            onRemoteStateChange={reportAlertsRemoteState}
          />
        );

      case "reports":
        return (
          <ReportsCenter
            token={token}
            canView={sectionAllowsQuery(
              "reports",
              "reports",
              sectionAccessContext,
            )}
            canExport={sectionAllowsAction(
              "reports",
              "report-export",
              sectionAccessContext,
            )}
            onRemoteStateChange={reportReportsRemoteState}
          />
        );

      case "integrations":
        return (
          <IntegrationCenter
            token={token}
            canManageBrands={sectionAllowsAction(
              "menu",
              "brand-manage",
              sectionAccessContext,
            )}
            canConfigure={sectionAllowsAction(
              "integrations",
              "integration-configure",
              sectionAccessContext,
            )}
            canViewReadiness={sectionAllowsQuery(
              "integrations",
              "integration-readiness",
              sectionAccessContext,
            )}
            canManage={sectionAllowsAction(
              "integrations",
              "integration-manage",
              sectionAccessContext,
            )}
            canViewChannelOrders={
              releaseCapabilities?.IFOOD_ORDERS_ENABLED === true &&
              sectionAllowsQuery("orders", "orders", sectionAccessContext)
            }
            canPrepareOrders={sectionAllowsAction(
              "integrations",
              "integration-orders-prepare",
              sectionAccessContext,
            )}
            ordersPilot={releaseCapabilities?.IFOOD_ORDERS_ENABLED === true}
            ifoodManagementOnly={
              releaseCapabilities?.IFOOD_MANAGEMENT_ENABLED === true &&
              releaseCapabilities?.INTEGRATION_WRITES_ENABLED !== true
            }
            experience={integrationHubV2Enabled ? "hub-v2" : "legacy"}
            // Publicar cardapio exige autoridade de CARDAPIO, o mesmo par que
            // o servidor cobra no publish (menu.manage + product.view).
            // `settings.manage` sozinho nao publica.
            canPublishMenu={sectionAllowsAction(
              "integrations",
              "catalog-publish",
              sectionAccessContext,
            )}
            initialIntegrationPublicId={
              integrationHubV2Enabled ? (integrationRoute?.id ?? null) : null
            }
            initialIntegrationTab={
              integrationHubV2Enabled ? (integrationRoute?.tab ?? null) : null
            }
            onRouteChange={
              integrationHubV2Enabled
                ? (publicId, tab) => {
                    const nextPath = dashboardIntegrationPath(publicId, tab);
                    if (window.location.pathname !== nextPath) {
                      window.history.pushState(
                        { restaurantOsDashboard: true },
                        "",
                        nextPath,
                      );
                    }
                    setIntegrationRoute({ id: publicId, tab });
                  }
                : undefined
            }
          />
        );

      case "onboarding":
        return (
          <OnboardingChecklist
            token={token}
            scope={keepAliveIdentity}
            navigationBlocked={hasSettingsDraft}
            accessContext={sectionAccessContext}
            visibleSections={visibleSections}
            returnContext={activeOnboardingReturn}
            onReturnHandled={clearOnboardingReturn}
            onConfigure={(runId, stepKey) => {
              if (!browserOnline || hasSettingsDraft) return;
              const destination = onboardingDestination(stepKey, sectionAccessContext, visibleSections);
              if (!destination.target) return;
              const context = { scope: keepAliveIdentity, runId, stepKey, createdAt: Date.now() };
              setOnboardingReturn(context);
              try { sessionStorage.setItem(ONBOARDING_RETURN_KEY, JSON.stringify(context)); } catch { /* only this mounted session retains it */ }
              navigateDashboard(destination.target.section, { settingsPanel: destination.target.panel, search: destination.target.search });
            }}
            canManage={sectionAllowsAction(
              "onboarding",
              "onboarding-manage",
              sectionAccessContext,
            )}
            onRemoteStateChange={reportOnboardingRemoteState}
          />
        );

      case "settings":
        return (
          <SettingsCenter
            token={token}
            editSession={settingsEditSession}
            onEditSessionChange={updateSettingsEditSession}
            sessionScope={draftScope}
            canView={sectionAllowsQuery(
              "settings",
              "branch-settings",
              sectionAccessContext,
            )}
            canManage={sectionAllowsAction(
              "settings",
              "settings-manage",
              sectionAccessContext,
            )}
            canManageStorefront={sectionAllowsAction(
              "settings",
              "storefront-manage",
              sectionAccessContext,
            )}
            canViewUsers={sectionAllowsQuery(
              "settings",
              "users",
              sectionAccessContext,
            )}
            canManageUsers={sectionAllowsAction(
              "settings",
              "users-manage",
              sectionAccessContext,
            )}
            canViewRoles={sectionAllowsQuery(
              "settings",
              "roles",
              sectionAccessContext,
            )}
            canManageRoles={sectionAllowsAction(
              "settings",
              "roles-manage",
              sectionAccessContext,
            )}
            canViewDelivery={sectionAllowsQuery(
              "settings",
              "delivery-config",
              sectionAccessContext,
            )}
            canManageDelivery={sectionAllowsAction(
              "settings",
              "delivery-config-manage",
              sectionAccessContext,
            )}
            canViewAlerts={sectionAllowsQuery(
              "settings",
              "alert-delivery",
              sectionAccessContext,
            )}
            canManageTenant={sectionAllowsAction(
              "settings",
              "tenant-manage",
              sectionAccessContext,
            )}
            onRemoteStateChange={reportSettingsRemoteState}
          />
        );

      case "help":
        return (
          <HelpCenter
            permissions={sectionPermissionSnapshot(
              "help",
              sectionAccessContext,
            )}
          />
        );

      default:
        return null;
    }
  }

  const renderedSections = renderedKeptSections(
    keptSections.identity === keepAliveIdentity
      ? keptSections.sections
      : EMPTY_KEPT_SECTIONS,
    activeSection,
    (section) =>
      visibleSections.includes(section as AppSection) &&
      sectionAccessDecision(section as AppSection, sectionAccessContext)
        .allowed,
  );

  return (
    <BrandLensProvider
      token={token}
      tenantId={user?.tenantId ?? null}
      branchId={user?.branchId ?? null}
      userId={user?.id ?? null}
      canManage={sectionAllowsAction(
        "menu",
        "brand-manage",
        sectionAccessContext,
      )}
      canViewReports={sectionAllowsQuery(
        "reports",
        "reports",
        sectionAccessContext,
      )}
    >
      {/* Fora do AppShell de propósito: o aviso precisa alcançar QUALQUER
          seção, inclusive as que renderizam em tela cheia. */}
      {visibleSections.includes("orders") &&
      sectionAllowsQuery("orders", "storefront-inbox", sectionAccessContext) ? (
        <StorefrontAlert
          token={token}
          canReview={sectionAllowsQuery(
            "orders",
            "storefront-inbox",
            sectionAccessContext,
          )}
          // INTEGRATION_WRITES_ENABLED off = /channel-orders inteiro esta
          // atras do guard 404; sem a capability a campainha opera so com o
          // link publico e nem monta a consulta de canal.
          canAcceptChannel={
            channelReleasePolicy === "mount" &&
            sectionAllowsAction("orders", "order-send", sectionAccessContext)
          }
          onOpenInbox={() => setActiveSection("orders")}
        />
      ) : null}
      <RealtimeAppShell
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        onSectionIntent={handleSectionIntent}
        availableSections={visibleSections}
        profileLabel={operationalProfile.label}
        focused={operationalProfile.focused}
        userName={user?.name ?? t("overview.common.userFallback")}
        userEmail={user?.email ?? "admin@demo.com"}
        navBadges={navBadges}
        connection={connection}
        networkOnline={browserOnline}
        dataState={activeRemoteState?.state}
        dataUpdatedAt={activeRemoteState?.updatedAt ?? 0}
        dataSources={activeRemoteSources}
        realtimeTransport={transport}
        realtimeDisconnectReason={lastDisconnectReason}
        canViewShift={
          visibleSections.includes("cash") &&
          sectionAllowsQuery("cash", "shifts", sectionAccessContext)
        }
        canCloseShift={
          visibleSections.includes("cash") &&
          sectionAllowsAction("cash", "shift-manage", sectionAccessContext)
        }
        onRefresh={() => refreshOperationalData()}
        onReconnect={reconnect}
        onOpenTable={(tableId) => openTableService(tableId)}
        onLogout={logout}
        canViewAlerts={visibleSections.includes("alerts")}
        onOpenAlerts={
          visibleSections.includes("alerts")
            ? (alertId) => {
                setFocusedAlertId(alertId ?? null);
                setActiveSection("alerts");
              }
            : undefined
        }
        onAskSinapse={
          visibleSections.includes("ai")
            ? (openChat) => {
                setActiveSection("ai");
                // Sem `openChat`, o launcher trouxe um AVISO: a pessoa precisa
                // do painel (onde ele esta na fila), nao de um campo de texto.
                if (openChat) setSinapseChatNonce((n) => n + 1);
              }
            : undefined
        }
        helpEnabled={canUseHelp}
        helpOpen={helpDrawerOpen}
        onOpenHelp={canUseHelp ? () => setHelpDrawerOpen(true) : undefined}
      >
        {token && user?.branchId && fiscalWatch && (
          <Suspense fallback={null}>
            <FiscalReceiptWatcher key={keepAliveIdentity} token={token} />
          </Suspense>
        )}
        {token && user?.branchId && getDesktopBridge() && sectionAllowsQuery("orders", "production-print", sectionAccessContext) && (
          <Suspense fallback={null}>
            <CentralPrintStation
              key={keepAliveIdentity}
              token={token}
              scope={`${user.tenantId}:${user.branchId}`}
              canKitchen={sectionAllowsAction("orders", "print-kitchen", sectionAccessContext)}
              canBar={sectionAllowsAction("orders", "print-bar", sectionAccessContext)}
              canCashier={sectionAllowsAction("orders", "print-cashier", sectionAccessContext)}
              canReprint={sectionAllowsAction("orders", "print-repeat", sectionAccessContext)}
              showControls={false}
            />
          </Suspense>
        )}
        <SectionResourceOwner
          key={keepAliveIdentity}
          sections={renderedSections}
          activeSection={activeSection}
        >
          {activeOnboardingReturn && activeSection !== "onboarding" && <Suspense fallback={null}>
            <OnboardingReturn dirty={hasSettingsDraft}
              disabled={!browserOnline || !visibleSections.includes("onboarding") || !sectionAllowsAction("onboarding", "onboarding-manage", sectionAccessContext)}
              onDismiss={clearOnboardingReturn}
              onReturn={() => {
                if (!browserOnline || hasSettingsDraft || !readOnboardingReturn(JSON.stringify(activeOnboardingReturn), keepAliveIdentity)) return;
                navigateDashboard("onboarding");
              }}
            />
          </Suspense>}
          <Suspense
            fallback={<LoadingPanel label={t("overview.loading.area")} />}
          >
            {/* So a ativa renderiza: as guardadas ficam com o ultimo render
                delas (SectionSwap), e o `null` aqui e ignorado. */}
            <SectionSwap
              key={keepAliveIdentity}
              handleRef={sectionSwapRef}
              activeKey={activeSection}
              sections={renderedSections.map((section) => ({
                key: section,
                node: section === activeSection ? renderActiveSection() : null,
              }))}
            />
          </Suspense>
        </SectionResourceOwner>
      </RealtimeAppShell>

      <DialogPresence>{canUseHelp && helpDrawerOpen ? (
        <Suspense fallback={null}>
          <HelpDrawer
            open
            onClose={() => setHelpDrawerOpen(false)}
            pathname={window.location.pathname}
            pageId={`dashboard.${activeSection}`}
            surfaceId={
              activeSection === "integrations" && integrationRoute
                ? `dashboard.integrations.${integrationRoute.tab}`
                : activeSection === "reports" &&
                    parseDashboardRoute(window.location.pathname)?.entity
                      ?.type === "report"
                  ? `dashboard.reports.${parseDashboardRoute(window.location.pathname)?.entity?.id}`
                  : activeSection === "settings" &&
                      parseDashboardRoute(window.location.pathname)?.entity
                        ?.type === "settings"
                    ? "dashboard.settings.subscription"
                    : `dashboard.${activeSection}.main`
            }
            audience="authenticated"
            permissions={permissions}
            flags={enabledHelpFlags(helpEnabled)}
          />
        </Suspense>
      ) : null}</DialogPresence>
    </BrandLensProvider>
  );
}
