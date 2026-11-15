import {
  MAIN_STORE_ID,
  realBrandId,
  useBrandLens,
} from "../../lib/brand-lens";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CircleDot,
  ClipboardCopy,
  Clock,
  CloudCog,
  Database,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  Link2,
  Pause,
  PlugZap,
  Plus,
  RefreshCcw,
  RotateCw,
  ShieldCheck,
  Store,
  Unplug,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type CursorPage,
  type IntegrationConnection,
  type IfoodEndpointFamily,
  type IfoodMisuseViolation,
  type IfoodMisuseWarning,
  type IntegrationDataHealth,
  type IntegrationInboundReceipt,
  type IntegrationProvider,
  type IntegrationProviderCommand,
  type IntegrationReconciliationIssue,
  type IntegrationSyncRun,
  type MerchantInterruption,
  type MerchantProfile,
  type MerchantProfileAddress,
  type MerchantStatus,
  type MerchantStatusValidation,
  type MerchantUnavailable,
  type OpeningHoursDayOfWeek,
  type OpeningHoursShift,
  type Order,
  type OrdersSummary,
} from "../../lib/api";
import {
  buildChannelFeeConfigPatch,
  buildIntegrationConnectionPayload,
  commissionBpsToPercentText,
  IFOOD_FEE_PRESETS,
  integrationRequiresSealedSecret,
  isCommissionBpsValid,
  isIntegrationConfigReady,
  canRunIntegrationOperations,
  isIntegrationDataStale,
  parseCommissionPercent,
  type ChannelFeeConfigKey,
  type IfoodFeePresetId,
} from "../../lib/integration-ui";
import {
  countPublicationFailures,
  providerSupportsCatalogPublication,
} from "../../lib/catalog-publication-ui";
import {
  countImportedItems,
  providerSupportsCatalogImport,
} from "../../lib/catalog-import-ui";
import { config } from "../../lib/config";
import {
  formatCurrency as formatBranchCurrency,
  formatDateTime as formatBranchDateTime,
  formatNumber,
} from "../../ui/formatters";
import { CatalogImportPanel } from "./CatalogImportPanel";
import { CatalogCommandResolutionPanel } from "./CatalogCommandResolutionPanel";
import { CatalogPublicationPanel } from "./CatalogPublicationPanel";
import { ChannelPricePanel } from "./ChannelPricePanel";
import {
  canMapIssue,
  catalogIssueEvidence,
  catalogIssueSeverity,
  catalogIssueTitle,
  isCatalogIssue,
} from "../../lib/catalog-drift-ui";
import { ChannelFinancePanel } from "./ChannelFinancePanel";
import { ChannelReviewsPanel } from "./ChannelReviewsPanel";
import { ChannelWidgetSlot } from "./ChannelWidgetSlot";
import { IntegrationAuthorityPanel } from "./IntegrationAuthorityPanel";
import { IntegrationReadinessPanel } from "./IntegrationReadinessPanel";
import type { ReadinessAction } from "../../lib/integration-readiness";
import { WebhookDeliveryPortal } from "./WebhookDeliveryPortal";
import { IntegrationTabNav } from "./IntegrationTabNav";
import {
  IntegrationAreaHeading,
  IntegrationLegacyNav,
  IntegrationWorkspaceGuide,
} from "./IntegrationWorkspaceGuide";
import { CursorPager } from "./CursorPager";
import {
  advanceCursor,
  currentCursor,
  INITIAL_CURSOR_WINDOW,
  retreatCursor,
  type CursorWindow,
} from "./cursor-window";
import {
  coerceIntegrationTab,
  resolveIntegrationProviderManifest,
  type IntegrationTab,
} from "./integration-hub-manifest";
import { normalizeLegacyCursorPage } from "./legacy-cursor-page.js";
import "../commercial/commercial.css";
import "./integrations.css";
import "./ifood-onboarding.css";
import "./integration-workspace.css";

import type { IntegrationCenterProps as Props } from "./IntegrationCenter";
import { partnerTranslator } from "../../lib/channel-origin.js";
import { ninetyNineFoodApi } from "../../lib/ninetynine-food-api";
type ActivityView = "summary" | "receipts" | "commands" | "webhooks";
type WizardDraft = {
  provider: string;
  displayName: string;
  externalAccountRef: string;
  secret: string;
  sourceRef: string;
  clientId: string;
  documentIds: string;
  merchantId: string;
  /** Comissao do canal como digitada ("12,5"); "" = nao configurar agora. */
  commissionPercent: string;
};

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

const emptyDraft: WizardDraft = {
  provider: "",
  displayName: "",
  externalAccountRef: "",
  secret: "",
  sourceRef: "",
  clientId: "",
  documentIds: "",
  merchantId: "",
  commissionPercent: "",
};

const providerPresentationKeys: Record<
  string,
  {
    titleKey: string;
    badgeKey: string;
    descriptionKey: string;
    readinessKey: string;
    icon: typeof FlaskConical;
  }
> = {
  "fixture-br-pos": {
    titleKey: "integrations.center.providers.fixture.title",
    badgeKey: "integrations.center.providers.fixture.badge",
    descriptionKey: "integrations.center.providers.fixture.description",
    readinessKey: "integrations.center.providers.fixture.readiness",
    icon: FlaskConical,
  },
  "csv-br-pos": {
    titleKey: "integrations.center.providers.csv.title",
    badgeKey: "integrations.center.providers.csv.badge",
    descriptionKey: "integrations.center.providers.csv.description",
    readinessKey: "integrations.center.providers.csv.readiness",
    icon: FileSpreadsheet,
  },
  "nuvem-fiscal": {
    titleKey: "integrations.center.providers.nuvemFiscal.title",
    badgeKey: "integrations.center.providers.nuvemFiscal.badge",
    descriptionKey: "integrations.center.providers.nuvemFiscal.description",
    readinessKey: "integrations.center.providers.nuvemFiscal.readiness",
    icon: CloudCog,
  },
  ifood: {
    titleKey: "integrations.center.providers.ifood.title",
    badgeKey: "integrations.center.providers.ifood.badge",
    descriptionKey: "integrations.center.providers.ifood.description",
    readinessKey: "integrations.center.providers.ifood.readiness",
    icon: Store,
  },
  "ninetynine-food": {
    titleKey: "integrations.center.providers.ninetyNineFood.title",
    badgeKey: "integrations.center.providers.ninetyNineFood.badge",
    descriptionKey: "integrations.center.providers.ninetyNineFood.description",
    readinessKey: "integrations.center.providers.ninetyNineFood.readiness",
    icon: Store,
  },
};

export function IntegrationManagementCenter({
  token,
  canManage,
  canPublishMenu,
  experience = "legacy",
  initialIntegrationPublicId = null,
  initialIntegrationTab = null,
  onRouteChange,
  providerFilter,
  ifoodManagementOnly = false,
}: Props & { providerFilter?: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const lens = useBrandLens();
  const storeOf = (connection: { provider: string; brandId?: string | null }) =>
    (connection.provider === "ifood" ||
      connection.provider === "ninetynine-food") &&
    lens.brands.length > 0
      ? lens.brands.find(
          (brand) => brand.id === (connection.brandId ?? MAIN_STORE_ID),
        )?.name
      : undefined;
  const hubExperience = experience === "hub-v2";
  // Modo so-iFood: o iFood e a 99Food (que tem chave de producao propria);
  // nenhum outro provider. Um filtro escolhido no catalogo continua valendo.
  const providerVisible = (provider: string) =>
    (!providerFilter || provider === providerFilter) &&
    (!ifoodManagementOnly ||
      provider === "ifood" ||
      provider === "ninetynine-food");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialIntegrationPublicId,
  );
  const [activeTab, setActiveTab] = useState<IntegrationTab>(
    initialIntegrationTab ?? "overview",
  );
  const initialRouteRef = useRef({
    publicId: initialIntegrationPublicId,
    tab: initialIntegrationTab,
  });
  const [activityView, setActivityView] = useState<ActivityView>("summary");
  const [runsWindow, setRunsWindow] = useState<CursorWindow>(() => ({
    ...INITIAL_CURSOR_WINDOW,
  }));
  const [issuesWindow, setIssuesWindow] = useState<CursorWindow>(() => ({
    ...INITIAL_CURSOR_WINDOW,
  }));
  const [receiptsWindow, setReceiptsWindow] = useState<CursorWindow>(() => ({
    ...INITIAL_CURSOR_WINDOW,
  }));
  const [commandsWindow, setCommandsWindow] = useState<CursorWindow>(() => ({
    ...INITIAL_CURSOR_WINDOW,
  }));
  const [ordersWindow, setOrdersWindow] = useState<CursorWindow>(() => ({
    ...INITIAL_CURSOR_WINDOW,
  }));
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [draft, setDraft] = useState<WizardDraft>(emptyDraft);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replayDraft, setReplayDraft] = useState<{
    connectionId: string;
    reason: string;
  } | null>(null);

  const resetConnectionWindows = useCallback(() => {
    setActivityView("summary");
    setRunsWindow({ ...INITIAL_CURSOR_WINDOW });
    setIssuesWindow({ ...INITIAL_CURSOR_WINDOW });
    setReceiptsWindow({ ...INITIAL_CURSOR_WINDOW });
    setCommandsWindow({ ...INITIAL_CURSOR_WINDOW });
    setOrdersWindow({ ...INITIAL_CURSOR_WINDOW });
    setSelectedOrderId(null);
  }, []);

  const providers = useQuery({
    queryKey: ["integrations", "providers"],
    queryFn: () => api.integrationProviders(token as string),
    select: (rows) => rows.filter((row) => providerVisible(row.provider)),
    enabled: Boolean(token && canManage),
    staleTime: 5 * 60_000,
  });
  const connections = useQuery({
    queryKey: ["integrations", "connections"],
    queryFn: () => api.integrationConnections(token as string),
    select: (rows) =>
      rows.filter(
        (row) =>
          providerVisible(row.provider) &&
          // iFood e 99Food sao por loja (cada marca tem a sua); fiscal e os
          // demais servem a filial inteira.
          (!(row.provider === "ifood" || row.provider === "ninetynine-food") ||
            !lens.activeBrandId ||
            (row.brandId ?? MAIN_STORE_ID) === lens.activeBrandId),
      ),
    enabled: Boolean(token && canManage),
    staleTime: 30_000,
  });
  const health = useQuery({
    queryKey: ["integrations", "data-health"],
    queryFn: () => api.integrationDataHealth(token as string),
    enabled: Boolean(token && canManage && !ifoodManagementOnly),
    staleTime: 30_000,
  });
  // Sem conexao nesta marca, o servidor leria a de outra loja.
  const lensConnection = lens.activeBrandId
    ? connections.data?.find((item) => item.provider === "ifood")
    : undefined;
  const selected = useMemo(
    () =>
      connections.data?.find((item) => item.publicId === selectedId) ?? null,
    [connections.data, selectedId],
  );
  const selectedHealth =
    health.data?.find((item) => item.publicId === selectedId) ?? null;
  const selectedManifest = useMemo(
    () =>
      selected
        ? resolveIntegrationProviderManifest(
            selected.provider,
            providers.data ?? [],
            ifoodManagementOnly,
          )
        : null,
    [providers.data, selected, ifoodManagementOnly],
  );
  const runsCursor = currentCursor(runsWindow);
  const issuesCursor = currentCursor(issuesWindow);
  const receiptsCursor = currentCursor(receiptsWindow);
  const commandsCursor = currentCursor(commandsWindow);
  const ordersCursor = currentCursor(ordersWindow);
  const activityAvailable =
    selectedManifest?.capabilities.has("activity") ?? false;
  const ordersAvailable = selectedManifest?.capabilities.has("orders") ?? false;
  const activityViews: readonly ActivityView[] =
    selectedManifest?.source === "server"
      ? ["summary", "receipts", "commands", "webhooks"]
      : ["summary", "webhooks"];
  const replaceHubRoot = useCallback(() => {
    if (window.location.pathname !== "/app/integrations") {
      window.history.replaceState(
        { restaurantOsDashboard: true },
        "",
        "/app/integrations",
      );
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { restaurantOsDashboard: true },
        }),
      );
    }
  }, []);

  useEffect(() => {
    // So uma resposta autoritativa pode declarar que o publicId nao existe.
    // Pending/error preservam o deep link para nao transformar falha de rede
    // em navegacao destrutiva.
    if (!connections.isSuccess) return;
    if (!connections.data?.length) {
      resetConnectionWindows();
      setSelectedId(null);
      setActiveTab("overview");
      if (hubExperience && initialIntegrationPublicId) replaceHubRoot();
      return;
    }
    if (!hubExperience && !selectedId) {
      resetConnectionWindows();
      setSelectedId(connections.data[0]?.publicId ?? null);
      return;
    }
    if (
      selectedId &&
      !connections.data.some((item) => item.publicId === selectedId)
    ) {
      resetConnectionWindows();
      setSelectedId(null);
      setActiveTab("overview");
      if (hubExperience) replaceHubRoot();
    }
  }, [
    connections.data,
    connections.isSuccess,
    hubExperience,
    initialIntegrationPublicId,
    replaceHubRoot,
    resetConnectionWindows,
    selectedId,
  ]);

  useEffect(() => {
    if (!hubExperience) return;
    const previous = initialRouteRef.current;
    if (previous.publicId !== initialIntegrationPublicId) {
      resetConnectionWindows();
      setSelectedId(initialIntegrationPublicId);
    }
    if (previous.tab !== initialIntegrationTab && initialIntegrationTab) {
      setActiveTab(initialIntegrationTab);
    }
    initialRouteRef.current = {
      publicId: initialIntegrationPublicId,
      tab: initialIntegrationTab,
    };
  }, [
    initialIntegrationPublicId,
    initialIntegrationTab,
    hubExperience,
    resetConnectionWindows,
  ]);

  useEffect(() => {
    if (!hubExperience || !selected || !selectedManifest) return;
    const requested = initialIntegrationTab ?? activeTab;
    const nextTab = coerceIntegrationTab(requested, selectedManifest);
    if (activeTab !== nextTab) setActiveTab(nextTab);
    if (requested === nextTab) return;

    const canonicalPath = `/app/integrations/${encodeURIComponent(
      selected.publicId,
    )}/${nextTab}`;
    if (window.location.pathname !== canonicalPath) {
      window.history.replaceState(
        { restaurantOsDashboard: true },
        "",
        canonicalPath,
      );
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { restaurantOsDashboard: true },
        }),
      );
    }
  }, [
    activeTab,
    hubExperience,
    initialIntegrationTab,
    selected,
    selectedManifest,
  ]);

  const runs = useQuery({
    queryKey: [
      "integrations",
      selectedId,
      "runs",
      experience,
      runsCursor ?? "first",
    ],
    queryFn: async () =>
      hubExperience
        ? api.integrationRunsCursor(token as string, selectedId as string, {
            limit: 25,
            cursor: runsCursor ?? undefined,
          })
        : normalizeLegacyCursorPage(
            await api.integrationRuns(token as string, selectedId as string),
          ),
    enabled: Boolean(
      !ifoodManagementOnly &&
      token &&
      canManage &&
      selectedId &&
      (!hubExperience ||
        (activityAvailable &&
          activeTab === "activity" &&
          activityView === "summary")),
    ),
    staleTime: 15_000,
  });
  const issues = useQuery({
    queryKey: [
      "integrations",
      selectedId,
      "issues",
      experience,
      issuesCursor ?? "first",
    ],
    queryFn: async () =>
      hubExperience
        ? api.integrationReconciliationIssuesCursor(
            token as string,
            selectedId as string,
            { limit: 25, cursor: issuesCursor ?? undefined },
          )
        : normalizeLegacyCursorPage(
            await api.integrationReconciliationIssues(
              token as string,
              selectedId as string,
            ),
          ),
    enabled: Boolean(
      !ifoodManagementOnly &&
      token &&
      canManage &&
      selectedId &&
      (!hubExperience ||
        (activityAvailable &&
          activeTab === "activity" &&
          activityView === "summary")),
    ),
    staleTime: 15_000,
  });
  const receipts = useQuery({
    queryKey: [
      "integrations",
      selectedId,
      "receipts",
      receiptsCursor ?? "first",
    ],
    queryFn: () =>
      api.integrationReceiptsCursor(token as string, selectedId as string, {
        limit: 25,
        cursor: receiptsCursor ?? undefined,
      }),
    enabled: Boolean(
      token &&
      canManage &&
      selectedId &&
      hubExperience &&
      activityAvailable &&
      selectedManifest?.source === "server" &&
      activeTab === "activity" &&
      activityView === "receipts",
    ),
    staleTime: 15_000,
  });
  const commands = useQuery({
    queryKey: [
      "integrations",
      selectedId,
      "commands",
      commandsCursor ?? "first",
    ],
    queryFn: () =>
      api.integrationCommandsCursor(token as string, selectedId as string, {
        limit: 25,
        cursor: commandsCursor ?? undefined,
      }),
    enabled: Boolean(
      token &&
      canManage &&
      selectedId &&
      hubExperience &&
      activityAvailable &&
      selectedManifest?.source === "server" &&
      activeTab === "activity" &&
      activityView === "commands",
    ),
    staleTime: 15_000,
  });
  const integrationOrders = useQuery({
    queryKey: ["integrations", selectedId, "orders", ordersCursor ?? "first"],
    queryFn: () =>
      api.ordersCursor(token as string, {
        connectionPublicId: selectedId as string,
        limit: 25,
        sort: "recent",
        cursor: ordersCursor ?? undefined,
      }),
    enabled: Boolean(
      token &&
      canManage &&
      selectedId &&
      hubExperience &&
      ordersAvailable &&
      activeTab === "orders",
    ),
    staleTime: 15_000,
  });
  const integrationOrdersSummary = useQuery({
    queryKey: ["integrations", selectedId, "orders-summary"],
    queryFn: () =>
      api.ordersSummary(token as string, {
        connectionPublicId: selectedId as string,
      }),
    enabled: Boolean(
      token &&
      canManage &&
      selectedId &&
      hubExperience &&
      ordersAvailable &&
      activeTab === "orders",
    ),
    staleTime: 15_000,
  });
  const integrationOrderDetail = useQuery({
    queryKey: ["integrations", selectedId, "order-detail", selectedOrderId],
    queryFn: () => api.order(token as string, selectedOrderId as string),
    enabled: Boolean(
      token &&
      canManage &&
      selectedId &&
      hubExperience &&
      ordersAvailable &&
      activeTab === "orders" &&
      selectedOrderId,
    ),
    staleTime: 15_000,
  });

  // Aplicativo da 99Food guardado no servidor: a loja so conecta e autoriza.
  const ninetyNineFoodOnboarding = useQuery({
    queryKey: ["integrations", "ninetynine-food", "onboarding"],
    queryFn: () => ninetyNineFoodApi.onboarding(token as string),
    enabled: Boolean(token) && wizardOpen,
    staleTime: 60_000,
  });
  const ninetyNineFoodManaged =
    ninetyNineFoodOnboarding.data?.managedCredentialsAvailable === true;
  const create = useMutation({
    mutationFn: async () => {
      if (draft.provider === "ninetynine-food" && ninetyNineFoodManaged) {
        const brandId = realBrandId(lens.activeBrandId);
        const name = draft.displayName.trim() || "99Food";
        return ninetyNineFoodApi.createManagedConnection(token as string, {
          // Cada marca tem a sua loja na 99Food: o nome diz qual.
          displayName:
            brandId && lens.activeBrand && name === "99Food"
              ? `99Food · ${lens.activeBrand.name}`
              : name,
          brandId,
        });
      }
      try {
        const scopedSecret = integrationRequiresSealedSecret(draft.provider)
          ? await api.registerIntegrationSecret(
              token as string,
              draft.provider,
              draft.secret,
            )
          : null;
        return await api.createIntegrationConnection(token as string, {
          ...buildIntegrationConnectionPayload(
            draft,
            scopedSecret?.secretRef,
            // O catalogo dita o modo de cada adapter. Seguro aqui porque o
            // componente nao chega a renderizar o wizard antes de `providers`
            // resolver (ver os guards de isLoading/isError abaixo).
            providers.data ?? [],
          ),
          // Conexao criada dentro de uma marca e dela.
          brandId:
            draft.provider === "ifood" ? realBrandId(lens.activeBrandId) : null,
        });
      } finally {
        setDraft((current) => ({ ...current, secret: "" }));
      }
    },
    onSuccess: (created) => {
      setNotice(
        t("integrations.center.notices.created", {
          name: created.displayName,
        }),
      );
      setError(null);
      setWizardOpen(false);
      setWizardStep(1);
      setDraft(emptyDraft);
      resetConnectionWindows();
      setSelectedId(created.publicId);
      invalidate();
    },
    onError: (value: unknown) => {
      showError(value);
      // O `finally` acima apaga a credencial em texto puro, e isso e
      // deliberado. O que NAO pode e deixar o operador parado na revisao com um
      // rascunho que perdeu justamente o campo obrigatorio: cada nova tentativa
      // reenviaria credencial vazia, e o servidor responderia sempre a mesma
      // recusa generica — que foi exatamente o laco observado em campo.
      //
      // Voltar para a configuracao e o unico estado honesto: o que falta agora
      // e a credencial, e e la que ela se digita.
      if (integrationRequiresSealedSecret(draft.provider)) {
        setWizardStep(2);
      }
    },
  });
  const testConnection = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.testIntegrationConnection(token as string, connection.publicId),
    onSuccess: (result) => {
      setNotice(
        t("integrations.center.notices.testDone", { code: result.code }),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const sync = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.syncIntegrationConnection(
        token as string,
        connection.publicId,
        streamFor(connection.provider, providers.data),
      ),
    onSuccess: (run) => {
      setNotice(
        run.status === "PENDING"
          ? t("integrations.center.notices.syncQueued")
          : t("integrations.center.notices.syncResult", {
              status: run.status.toLowerCase(),
              persisted: run.persisted,
              discarded: run.discarded,
              deduplicated: run.deduplicated,
            }),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const reconcile = useMutation({
    mutationFn: (connection: IntegrationConnection) =>
      api.reconcileIntegrationConnection(token as string, connection.publicId),
    onSuccess: (result) => {
      const coverage = formatNumber(result.coverage * 100, {
        maximumFractionDigits: 1,
      });
      setNotice(
        result.gatePassed
          ? t("integrations.center.notices.reconcilePassed", {
              coverage,
              reconciled: result.reconciled,
              total: result.totalExternalIdentities,
            })
          : t("integrations.center.notices.reconcileBlocked", {
              coverage,
              missing: result.missing,
              drifted: result.drifted,
            }),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const replay = useMutation({
    mutationFn: ({
      connection,
      reason,
    }: {
      connection: IntegrationConnection;
      reason: string;
    }) =>
      api.replayIntegrationConnection(
        token as string,
        connection.publicId,
        streamFor(connection.provider, providers.data),
        reason,
      ),
    onSuccess: (run) => {
      setNotice(
        t("integrations.center.notices.replayQueued", {
          id: run.id.slice(0, 8),
          version: run.adapterVersion,
        }),
      );
      setReplayDraft(null);
      setError(null);
      invalidate();
    },
    onError: showError,
  });
  const updateStatus = useMutation({
    mutationFn: ({
      connection,
      status,
    }: {
      connection: IntegrationConnection;
      status: "DRAFT" | "PAUSED" | "DISCONNECTED";
    }) =>
      api.updateIntegrationConnection(token as string, connection.publicId, {
        status,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData<IntegrationConnection[]>(
        ["integrations", "connections"],
        (current) =>
          current?.map((connection) =>
            connection.publicId === updated.publicId
              ? { ...connection, ...updated }
              : connection,
          ),
      );
      setNotice(
        updated.status === "DISCONNECTED"
          ? t("integrations.center.notices.disconnected")
          : updated.status === "DRAFT"
            ? t("integrations.center.notices.resumePrepared")
            : t("integrations.center.notices.paused"),
      );
      setError(null);
      invalidate();
    },
    onError: showError,
  });

  function invalidate() {
    const exactKeys: Array<readonly unknown[]> = [
      ["integrations", "connections"],
      ["integrations", "data-health"],
      ["integrations", "readiness"],
    ];
    if (selectedId) {
      exactKeys.push(["integrations", selectedId, "orders-summary"]);
      exactKeys.push(["integrations", selectedId, "mapping-suggestions"]);
    }
    const pagedPrefixes: Array<readonly unknown[]> = selectedId
      ? [
          ["integrations", selectedId, "runs"],
          ["integrations", selectedId, "issues"],
          ["integrations", selectedId, "receipts"],
          ["integrations", selectedId, "commands"],
          ["integrations", selectedId, "orders"],
        ]
      : [];
    void Promise.all([
      ...exactKeys.map((queryKey) =>
        queryClient.invalidateQueries({
          queryKey,
          exact: true,
          refetchType: "active",
        }),
      ),
      ...pagedPrefixes.map((queryKey) =>
        queryClient.invalidateQueries({
          queryKey,
          exact: false,
          refetchType: "active",
        }),
      ),
    ]);
  }
  function showError(value: unknown) {
    setNotice(null);
    setError(
      operatorErrorMessage(
        value,
        t,
        t("integrations.center.errors.operationFailed"),
      ),
    );
  }
  function openWizard() {
    setDraft(emptyDraft);
    setWizardStep(1);
    setError(null);
    setWizardOpen(true);
  }

  function openConnection(publicId: string, requestedTab: IntegrationTab) {
    const connection = connections.data?.find(
      (item) => item.publicId === publicId,
    );
    if (!connection) return;
    const manifest = resolveIntegrationProviderManifest(
      connection.provider,
      providers.data ?? [],
      ifoodManagementOnly,
    );
    const nextTab = coerceIntegrationTab(requestedTab, manifest);
    if (publicId !== selectedId) resetConnectionWindows();
    setSelectedId(publicId);
    setActiveTab(nextTab);
    if (!hubExperience) return;
    if (onRouteChange) {
      onRouteChange(publicId, nextTab);
      return;
    }
    const nextPath = `/app/integrations/${encodeURIComponent(publicId)}/${nextTab}`;
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ restaurantOsDashboard: true }, "", nextPath);
    }
  }

  function openHub() {
    if (!hubExperience) return;
    resetConnectionWindows();
    setSelectedId(null);
    setActiveTab("overview");
    setReplayDraft(null);
    const nextPath = "/app/integrations";
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ restaurantOsDashboard: true }, "", nextPath);
      window.dispatchEvent(
        new PopStateEvent("popstate", {
          state: { restaurantOsDashboard: true },
        }),
      );
    }
  }

  if (!canManage) {
    return (
      <div className="commerce-state">
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("integrations.center.requiresPermission")}</span>
      </div>
    );
  }
  if (
    providers.isLoading ||
    connections.isLoading ||
    (!ifoodManagementOnly && health.isLoading)
  ) {
    return (
      <div className="commerce-state" role="status">
        {t("integrations.center.loading")}
      </div>
    );
  }
  if (
    providers.isError ||
    connections.isError ||
    (!ifoodManagementOnly && health.isError)
  ) {
    return (
      <div className="commerce-state is-error" role="alert">
        <AlertTriangle size={20} />
        <strong>{t("integrations.center.loadError")}</strong>
        <button className="cust-ghost" onClick={invalidate}>
          {t("integrations.center.retry")}
        </button>
      </div>
    );
  }

  const dataHealth = (health.data ?? []).filter(
    (row) =>
      !providerFilter ||
      connections.data?.some((item) => item.publicId === row.publicId),
  );
  const totalRecords = dataHealth.reduce(
    (total, item) => total + item.records,
    0,
  );
  const totalIssues = dataHealth.reduce(
    (total, item) => total + item.openIssues,
    0,
  );
  const healthy = dataHealth.filter(
    (item) =>
      item.status === "ACTIVE" &&
      item.openIssues === 0 &&
      item.reconciliation?.status === "PASSED",
  ).length;

  return (
    <section
      className={`integration-page integration-workspace${selected ? " has-selected-connection" : ""}`}
      aria-labelledby="integrations-title"
    >
      {selected ? (
        <h2 id="integrations-title" className="ros-sr-only">
          {t("integrations.center.title")}
        </h2>
      ) : (
        <div className="integration-workspace-heading">
          <span className="ifood-eyebrow">
            {t("integrations.center.workspace.eyebrow")}
          </span>
          <h2 id="integrations-title">{t("integrations.center.title")}</h2>
          <p>{t("integrations.center.workspace.subtitle")}</p>
        </div>
      )}

      {/* Evidence belongs to an application/module and is distinct from store
          authorization or runtime activation. Never assert that every provider
          lacks homologation or credentials from a static banner. */}
      {(!selected || !ifoodManagementOnly) && (
        <IntegrationScopeNote compact={Boolean(selected)} />
      )}

      {/* The read-only diagnosis remains useful when the write-gated connection
          list is unavailable. It never offers actions without a selected row. */}
      {/* A prontidao e do iFood: nao aparece na pagina da 99Food. */}
      {!selected &&
        providerFilter !== "ninetynine-food" &&
        (!lens.activeBrandId || lensConnection) && (
          <IntegrationReadinessPanel
            token={token as string}
            connectionPublicId={lensConnection?.publicId}
          />
        )}

      <div
        className="integration-head"
        role="group"
        aria-label={t("integrations.center.headActionsAria")}
      >
        {selected && hubExperience ? (
          <button
            type="button"
            className="integration-back-link"
            onClick={openHub}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            {t("integrations.center.hub.backToHub")}
          </button>
        ) : (
          <span className="cc-kicker">
            <PlugZap size={15} aria-hidden="true" />{" "}
            {t("integrations.center.workspace.connectionTools")}
          </span>
        )}
        <div className="integration-head-actions">
          <button
            className="cust-ghost"
            onClick={invalidate}
            disabled={connections.isFetching || health.isFetching}
          >
            <RefreshCcw size={14} /> {t("integrations.center.refresh")}
          </button>
          <button className="cust-primary" onClick={openWizard}>
            <Plus size={15} /> {t("integrations.center.newConnection")}
          </button>
        </div>
      </div>

      {(connections.isFetching || health.isFetching) && (
        <div className="commerce-stale" role="status">
          {t("integrations.center.backgroundRefresh")}
        </div>
      )}
      {notice && (
        <div className="commerce-notice" role="status">
          <Check size={15} /> {notice}
        </div>
      )}
      {error && (
        <div className="cust-form-error" role="alert">
          {error}
        </div>
      )}

      {!ifoodManagementOnly && (
        <section
          className="integration-kpis"
          aria-label={t("integrations.center.kpis.aria")}
        >
          <HealthFact
            icon={Link2}
            label={t("integrations.center.kpis.connections")}
            value={String(dataHealth.length)}
          />
          <HealthFact
            icon={Database}
            label={t("integrations.center.kpis.mirroredRecords")}
            value={formatNumber(totalRecords)}
          />
          <HealthFact
            icon={ShieldCheck}
            label={t("integrations.center.kpis.noPending")}
            value={`${healthy}/${dataHealth.length}`}
          />
          <HealthFact
            icon={AlertTriangle}
            label={t("integrations.center.kpis.openIssues")}
            value={String(totalIssues)}
            tone={totalIssues > 0 ? "warning" : "good"}
          />
        </section>
      )}

      {wizardOpen && (
        <ConnectionWizard
          providers={providers.data ?? []}
          step={wizardStep}
          draft={draft}
          pending={create.isPending}
          ninetyNineFoodManaged={ninetyNineFoodManaged}
          ninetyNineFoodStore={
            lens.brands.length === 0
              ? null
              : realBrandId(lens.activeBrandId) && lens.activeBrand
                ? lens.activeBrand.name
                : t("integrations.center.wizard.brandNone")
          }
          onDraft={setDraft}
          onStep={setWizardStep}
          onClose={() => {
            setDraft(emptyDraft);
            setWizardOpen(false);
          }}
          onCreate={() => create.mutate()}
        />
      )}

      {(connections.data?.length ?? 0) === 0 ? (
        <section className="integration-empty">
          <PlugZap size={32} aria-hidden="true" />
          <h2>{t("integrations.center.empty.title")}</h2>
          <p>
            {t(
              providerFilter === "ninetynine-food"
                ? "integrations.center.empty.ninetyNineFoodBody"
                : "integrations.center.empty.body",
            )}
          </p>
          <button className="cust-primary" onClick={openWizard}>
            <Plus size={15} />{" "}
            {t(
              providerFilter === "ninetynine-food"
                ? "integrations.center.empty.ninetyNineFoodCta"
                : "integrations.center.empty.cta",
            )}
          </button>
        </section>
      ) : (
        <div
          className={`integration-shell ${
            hubExperience
              ? selected
                ? "is-detail"
                : "is-hub"
              : "is-detail is-legacy"
          }`}
        >
          {(!hubExperience || !selected) &&
            (!selected || (connections.data?.length ?? 0) > 1) && (
              <nav
                className="integration-list"
                aria-label={t("integrations.center.connectionsNavAria")}
              >
                {connections.data?.map((connection) => {
                  const manifest = resolveIntegrationProviderManifest(
                    connection.provider,
                    providers.data ?? [],
                    ifoodManagementOnly,
                  );
                  return (
                    <button
                      key={connection.publicId}
                      className={
                        !hubExperience && selectedId === connection.publicId
                          ? "is-active"
                          : undefined
                      }
                      aria-current={
                        !hubExperience && selectedId === connection.publicId
                          ? "true"
                          : undefined
                      }
                      onClick={() =>
                        openConnection(connection.publicId, "overview")
                      }
                    >
                      <span
                        className={`integration-dot is-${connection.status.toLowerCase()}`}
                      />
                      <span>
                        <strong>{connection.displayName}</strong>
                        <small>
                          {[
                            manifest.displayName ??
                              providerTitle(t, connection.provider),
                            storeOf(connection),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                      <em>{connectionStatus(t, connection.status)}</em>
                      {hubExperience && (
                        <span className="integration-list-open">
                          {t("integrations.center.hub.openConnection")}
                          <ArrowRight size={14} aria-hidden="true" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            )}

          {selected && selectedManifest && (
            <section
              className="integration-detail"
              aria-labelledby="integration-detail-title"
            >
              <header>
                <div>
                  <span className="ifood-eyebrow">
                    {[
                      selectedManifest.displayName ??
                        providerTitle(t, selected.provider),
                      storeOf(selected),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <h2 id="integration-detail-title">{selected.displayName}</h2>
                </div>
                {(() => {
                  const stalled = Boolean(
                    selectedHealth &&
                    canRunIntegrationOperations(selected.status) &&
                    isIntegrationDataStale(selectedHealth.lastSuccessfulSyncAt),
                  );
                  return (
                    <div className="integration-status-stack">
                      <span
                        className={`integration-status is-${selected.status.toLowerCase()}${
                          stalled ? " is-stalled" : ""
                        }`}
                      >
                        {stalled
                          ? t("integrations.center.status.notReceiving", {
                              status: connectionStatus(t, selected.status),
                            })
                          : connectionStatus(t, selected.status)}
                      </span>
                    </div>
                  );
                })()}
              </header>

              {ifoodManagementOnly && <IntegrationScopeNote compact />}

              {(!hubExperience || activeTab === "overview") && (
                <IntegrationWorkspaceGuide
                  tabs={selectedManifest.tabs}
                  onSelect={
                    hubExperience
                      ? (tab) => openConnection(selected.publicId, tab)
                      : undefined
                  }
                  hrefFor={
                    hubExperience
                      ? (tab) =>
                          `/app/integrations/${encodeURIComponent(selected.publicId)}/${tab}`
                      : undefined
                  }
                />
              )}

              {!hubExperience && (
                <IntegrationLegacyNav tabs={selectedManifest.tabs} />
              )}

              {hubExperience && (
                <IntegrationTabNav
                  activeTab={activeTab}
                  tabs={selectedManifest.tabs}
                  hrefFor={(tab) =>
                    `/app/integrations/${encodeURIComponent(
                      selected.publicId,
                    )}/${tab}`
                  }
                  onSelect={(tab) => openConnection(selected.publicId, tab)}
                />
              )}

              {hubExperience && activeTab !== "overview" && (
                <IntegrationAreaHeading tab={activeTab} />
              )}

              {/* PRONTIDAO PRIMEIRO, AGORA LITERALMENTE PRIMEIRO.
                  Em 06/08 este painel subiu de setimo para depois dos botoes de
                  acao; continuava abaixo deles e do formulario de replay. Em
                  16/08, com a parede de release fora e a loja AINDA nao
                  homologada, ele passou a ser a primeira coisa util da conexao:
                  antes de oferecer "sincronizar" a tela diz o que falta para
                  sincronizar valer alguma coisa. Os botoes vem logo abaixo.

                  E leitura do TENANT (nao da conexao selecionada), entao nao
                  leva `key`: trocar de conexao nao invalida o checklist. */}
              {(!hubExperience ||
                activeTab === "overview" ||
                activeTab === "health") &&
                selected.provider === "ifood" &&
                selectedManifest.capabilities.has("health") && (
                  <IntegrationReadinessPanel
                    token={token as string}
                    connectionPublicId={selected.publicId}
                    busyAction={
                      sync.isPending
                        ? "sync"
                        : testConnection.isPending
                          ? "test"
                          : null
                    }
                    onAction={(action: ReadinessAction) => {
                      // O checklist propoe; quem decide se a operacao pode rodar
                      // continua sendo a mesma regra dos botoes de baixo. Sem
                      // isto, um atalho daqui furaria a trava de conexao
                      // pausada/desconectada.
                      if (!canRunIntegrationOperations(selected.status)) return;
                      if (action === "sync") sync.mutate(selected);
                      if (action === "test") testConnection.mutate(selected);
                    }}
                  />
                )}

              {!hubExperience && <IntegrationAreaHeading tab="settings" />}
              {(!hubExperience ||
                activeTab === "overview" ||
                activeTab === "settings") && (
                <div className="integration-actions">
                  {selected.status === "DRAFT" ? (
                    <>
                      <button
                        className="cust-primary"
                        onClick={() => testConnection.mutate(selected)}
                        disabled={testConnection.isPending}
                      >
                        <Gauge size={14} />{" "}
                        {testConnection.isPending
                          ? t("integrations.center.actions.testing")
                          : t("integrations.center.actions.testBeforeActivate")}
                      </button>
                      <div className="integration-operation-lock" role="status">
                        <AlertTriangle size={14} />
                        <span>
                          <strong>
                            {t(
                              "integrations.center.actions.validationRequired",
                            )}
                          </strong>
                          {t(
                            "integrations.center.actions.validationRequiredBody",
                          )}
                        </span>
                      </div>
                    </>
                  ) : canRunIntegrationOperations(selected.status) ? (
                    <>
                      <button
                        className="cust-ghost"
                        onClick={() => testConnection.mutate(selected)}
                        disabled={testConnection.isPending}
                      >
                        <Gauge size={14} />{" "}
                        {testConnection.isPending
                          ? t("integrations.center.actions.testing")
                          : t("integrations.center.actions.testConnection")}
                      </button>
                      <button
                        className="cust-primary"
                        onClick={() => sync.mutate(selected)}
                        disabled={sync.isPending || ifoodManagementOnly}
                      >
                        <RotateCw size={14} />{" "}
                        {sync.isPending
                          ? t("integrations.center.actions.syncing")
                          : t("integrations.center.actions.sync", {
                              stream: streamLabel(t, selected.provider),
                            })}
                      </button>
                      <button
                        className="cust-ghost"
                        onClick={() =>
                          setReplayDraft({
                            connectionId: selected.publicId,
                            reason: "",
                          })
                        }
                        disabled={replay.isPending || ifoodManagementOnly}
                      >
                        <RefreshCcw size={14} />{" "}
                        {t("integrations.center.actions.fullReplay")}
                      </button>
                    </>
                  ) : (
                    <div className="integration-operation-lock" role="status">
                      <AlertTriangle size={14} />
                      <span>
                        <strong>
                          {selected.status === "PAUSED"
                            ? t("integrations.center.actions.pausedLock")
                            : t("integrations.center.actions.disconnectedLock")}
                        </strong>
                        {t("integrations.center.actions.lockBody")}
                      </span>
                    </div>
                  )}
                  {selected.status === "PAUSED" && (
                    <button
                      className="cust-primary"
                      onClick={() =>
                        updateStatus.mutate({
                          connection: selected,
                          status: "DRAFT",
                        })
                      }
                      disabled={updateStatus.isPending}
                    >
                      <RotateCw size={14} />{" "}
                      {t("integrations.center.actions.prepareResume")}
                    </button>
                  )}
                  {/* BOTAO QUE NAO PODE FUNCIONAR NAO PODE PARECER FUNCIONAL.
                      Reconciliar compara o espelho local com o que o parceiro
                      respondeu. Numa conexao DRAFT/PAUSED/DISCONNECTED nao ha
                      leitura para comparar: o clique so podia produzir um
                      resultado vazio com cara de veredito. Ele passa a obedecer
                      a MESMA trava de testar/sincronizar/replay, que ja esta
                      explicada pelo aviso de bloqueio ao lado. */}
                  <button
                    className="cust-ghost"
                    onClick={() => reconcile.mutate(selected)}
                    disabled={
                      reconcile.isPending ||
                      ifoodManagementOnly ||
                      !canRunIntegrationOperations(selected.status)
                    }
                    title={
                      canRunIntegrationOperations(selected.status)
                        ? undefined
                        : t("integrations.center.actions.lockBody")
                    }
                  >
                    <ShieldCheck size={14} />{" "}
                    {t("integrations.center.actions.reconcile")}
                  </button>
                  {selected.status !== "PAUSED" &&
                    selected.status !== "DISCONNECTED" && (
                      <button
                        className="cust-ghost"
                        onClick={() =>
                          updateStatus.mutate({
                            connection: selected,
                            status: "PAUSED",
                          })
                        }
                        disabled={updateStatus.isPending}
                      >
                        <Pause size={14} />{" "}
                        {t("integrations.center.actions.pause")}
                      </button>
                    )}
                  {selected.status !== "DISCONNECTED" && (
                    <button
                      className="cust-danger"
                      onClick={() =>
                        window.confirm(
                          t("integrations.center.actions.disconnectConfirm"),
                        ) &&
                        updateStatus.mutate({
                          connection: selected,
                          status: "DISCONNECTED",
                        })
                      }
                      disabled={updateStatus.isPending}
                    >
                      <Unplug size={14} />{" "}
                      {t("integrations.center.actions.disconnect")}
                    </button>
                  )}
                </div>
              )}

              {replayDraft?.connectionId === selected.publicId && (
                <section
                  className="integration-replay-confirm"
                  aria-labelledby="integration-replay-title"
                >
                  <div>
                    <strong id="integration-replay-title">
                      {t("integrations.center.replay.title")}
                    </strong>
                    <p>{t("integrations.center.replay.body")}</p>
                  </div>
                  <label htmlFor="integration-replay-reason">
                    {t("integrations.center.auditReason")}
                  </label>
                  <textarea
                    id="integration-replay-reason"
                    value={replayDraft.reason}
                    minLength={12}
                    maxLength={500}
                    rows={3}
                    onChange={(event) =>
                      setReplayDraft({
                        connectionId: selected.publicId,
                        reason: event.target.value,
                      })
                    }
                  />
                  <div className="integration-replay-buttons">
                    <button
                      type="button"
                      className="cust-ghost"
                      onClick={() => setReplayDraft(null)}
                      disabled={replay.isPending}
                    >
                      {t("integrations.center.cancel")}
                    </button>
                    <button
                      type="button"
                      className="cust-danger"
                      onClick={() =>
                        replay.mutate({
                          connection: selected,
                          reason: replayDraft.reason,
                        })
                      }
                      disabled={
                        replay.isPending ||
                        replayDraft.reason.trim().length < 12
                      }
                    >
                      <RefreshCcw size={14} />
                      {replay.isPending
                        ? t("integrations.center.replay.preparing")
                        : t("integrations.center.replay.confirm")}
                    </button>
                  </div>
                </section>
              )}

              {/* "Quem manda em que": a matriz de autoridade DESTA conexao.
                  Vem primeiro porque e ela que decide se qualquer coisa
                  acontece — sem ela ligada, o pedido do canal e so espelho e
                  todo o resto do painel opera no vazio. NAO e exclusiva do
                  iFood: a matriz e consultada no caminho generico de pedidos
                  (linkChannelOrders), que serve qualquer provedor. `key` zera
                  o rascunho ao trocar de conexao, como nos outros paineis. */}
              {(!hubExperience || activeTab === "settings") && (
                <details className="integration-connection-details">
                  <summary>
                    {t("integrations.center.workspace.connectionDetails")}
                  </summary>
                  <dl>
                    <div>
                      <dt>{t("integrations.center.workspace.adapter")}</dt>
                      <dd>v{selected.adapterVersion}</dd>
                    </div>
                    <div>
                      <dt>{t("integrations.center.workspace.mirrorMode")}</dt>
                      <dd>
                        {selected.mode === "SHADOW_READ_ONLY"
                          ? t("integrations.center.detail.shadowReadOnly")
                          : t("integrations.center.detail.readOnly")}
                      </dd>
                    </div>
                  </dl>
                  <p>{t("integrations.center.workspace.modulePermissions")}</p>
                  <p>
                    {providerPresentationKeys[selected.provider]
                      ? t(
                          providerPresentationKeys[selected.provider]!
                            .readinessKey,
                        )
                      : t("integrations.center.detail.defaultReadiness")}
                  </p>
                </details>
              )}
              {(!hubExperience || activeTab === "settings") && (
                <IntegrationAuthorityPanel
                  key={`authority-${selected.publicId}`}
                  token={token as string}
                  connection={selected}
                  onNotice={(message) => {
                    setNotice(message);
                    setError(null);
                  }}
                  onError={showError}
                />
              )}

              {/* Taxas so fazem sentido onde ha marketplace cobrando: para o
                  iFood elas alimentam a estimativa financeira do relatorio de
                  canais. `key` zera o rascunho ao trocar de conexao — sem
                  isso o texto digitado numa loja vazaria para a outra. */}
              {(!hubExperience || activeTab === "settings") &&
                selectedManifest.capabilities.has("store") && (
                  <ChannelFeesPanel
                    key={selected.publicId}
                    token={token as string}
                    connection={selected}
                    onSaved={(message) => {
                      setNotice(message);
                      setError(null);
                      invalidate();
                    }}
                    onError={showError}
                  />
                )}

              {/* "Loja no iFood": estado, pausa e horarios DA LOJA no
                  parceiro — leitura ao vivo por conexao. `key` zera rascunho
                  de pausa/horarios ao trocar de conexao, pelo mesmo motivo do
                  painel de taxas. */}
              {!hubExperience && selectedManifest.capabilities.has("store") && (
                <IntegrationAreaHeading tab="store" />
              )}
              {(!hubExperience || activeTab === "store") &&
                selectedManifest.capabilities.has("store") && (
                  <ChannelMerchantPanel
                    key={`merchant-${selected.publicId}`}
                    token={token as string}
                    connection={selected}
                    onNotice={(message) => {
                      setNotice(message);
                      setError(null);
                    }}
                    onError={showError}
                  />
                )}

              {!hubExperience && !ifoodManagementOnly && (
                <IntegrationAreaHeading tab="health" />
              )}
              {!ifoodManagementOnly &&
                (!hubExperience ||
                  activeTab === "overview" ||
                  activeTab === "health") && (
                  <DataHealthCard
                    health={selectedHealth}
                    connection={selected}
                  />
                )}

              {/* Uso da API do iFood (politica de uso indevido do parceiro):
                  taxa de erro por endpoint, ACK, leituras por pedido e
                  cadencia do polling nas ultimas 24 h. So na aba Saude e so
                  para o iFood — e a unica integracao com politica medida.
                  `key` por conexao porque o retrato e DELA. */}
              {(!hubExperience || activeTab === "health") &&
                !ifoodManagementOnly &&
                selected.provider === "ifood" && (
                  <IfoodApiUsageCard
                    key={`misuse-${selected.publicId}`}
                    token={token as string}
                    connection={selected}
                  />
                )}

              {/* A URL que o lojista precisa CADASTRAR no Portal. Vem antes
                  do checklist porque e o item que o checklist manda fazer e
                  nao sabe informar: `webhook_public_url` fica UNKNOWN ate o
                  primeiro evento chegar, e sem esta caixa nenhuma tela do
                  sistema dizia QUAL e a URL — nem o host, nem o publicId da
                  conexao. O dono ia ao Portal sem ter o que colar. */}
              {(!hubExperience || activeTab === "settings") &&
                !ifoodManagementOnly &&
                selectedManifest.capabilities.has("store") && (
                  <ChannelWebhookUrlCard
                    provider={selected.provider}
                    publicId={selected.publicId}
                  />
                )}

              {/* Avaliacoes da loja no parceiro: ler e responder sem abrir o
                  app do iFood. Tambem e leitura do branch, nao da conexao. */}
              {!hubExperience &&
                selectedManifest.capabilities.has("reviews") && (
                  <IntegrationAreaHeading tab="reviews" />
                )}
              {(!hubExperience || activeTab === "reviews") &&
                selectedManifest.capabilities.has("reviews") && (
                  <ChannelReviewsPanel
                    token={token as string}
                    connectionPublicId={selected.publicId}
                  />
                )}

              {/* Financeiro do canal lido do parceiro (Financial v3): vendas,
                  eventos, liquidacoes, antecipacoes e conciliacao, por conexao.
                  Leitura; o unico POST (sob demanda) exige canManage. */}
              {!hubExperience &&
                selectedManifest.capabilities.has("finance") && (
                  <IntegrationAreaHeading tab="finance" />
                )}
              {(!hubExperience || activeTab === "finance") &&
                selectedManifest.capabilities.has("finance") && (
                  <ChannelFinancePanel
                    token={token as string}
                    connection={selected}
                    canManage={canManage}
                  />
                )}

              {/* Widget oficial (chat/notificacao/rastreio): so aparece
                  configurado no Portal do Desenvolvedor. `key` por conexao
                  porque a URL vive no config DELA. */}
              {(!hubExperience || activeTab === "settings") &&
                !ifoodManagementOnly &&
                selectedManifest.capabilities.has("store") && (
                  <ChannelWidgetSlot
                    key={`widget-${selected.publicId}`}
                    token={token as string}
                    connection={selected}
                  />
                )}

              {!hubExperience &&
                selectedManifest.capabilities.has("catalog") && (
                  <IntegrationAreaHeading tab="catalog" />
                )}
              {(!hubExperience || activeTab === "catalog") &&
                selected.provider === "ifood" && (
                  <CatalogCommandResolutionPanel
                    key={`catalog-resolution-${selected.publicId}`}
                    token={token as string}
                    publicId={selected.publicId}
                  />
                )}

              {/* Importar vem ANTES de publicar na ordem da tela porque e a
                  ordem real do trabalho: a loja que ja tinha cardapio no
                  parceiro precisa traze-lo para ca antes de ter o que publicar.
                  Quem ja tem cardapio aqui simplesmente ignora este painel — o
                  plano dele vem sem trabalho a fazer. */}
              {(!hubExperience || activeTab === "catalog") &&
                selectedManifest.capabilities.has("catalog") &&
                providerSupportsCatalogImport(selected.provider) && (
                  <CatalogImportPanel
                    token={token as string}
                    connection={selected}
                    canManageMenu={canPublishMenu}
                    onImported={(result) => {
                      setNotice(
                        t("integrations.center.import.notices.imported", {
                          count: countImportedItems(result.summary),
                          pending: result.claimPending,
                        }),
                      );
                      setError(null);
                      invalidate();
                    }}
                  />
                )}

              {/* Prepare o preco do canal antes de revisar a publicacao.
                  A decisao e local; as permissoes de envio continuam no painel
                  de publicacao e no servidor. */}
              {(!hubExperience || activeTab === "catalog") &&
                selectedManifest.capabilities.has("catalog") && (
                  <ChannelPricePanel
                    token={token as string}
                    connection={selected}
                    canManageMenu={canPublishMenu}
                  />
                )}

              {/* Publicar altera o cardapio no parceiro e exige sua propria
                  autorizacao e revisao. A largura inteira mantem visivel a
                  variacao de preco antes da confirmacao. */}
              {(!hubExperience || activeTab === "catalog") &&
                selectedManifest.capabilities.has("catalog") &&
                providerSupportsCatalogPublication(selected.provider) && (
                  <CatalogPublicationPanel
                    token={token as string}
                    connection={selected}
                    canPublishMenu={canPublishMenu}
                    onPublished={(result) => {
                      // Falhas contadas da LISTA, nao de um numero do payload: o
                      // aviso do topo nao pode discordar do relatorio item por
                      // item logo abaixo.
                      setNotice(
                        t("integrations.center.publication.notices.published", {
                          count: result.summary.published,
                          failed: countPublicationFailures(result.items),
                        }),
                      );
                      setError(null);
                      invalidate();
                    }}
                  />
                )}

              {hubExperience &&
                activeTab === "catalog" &&
                selectedManifest.capabilities.has("catalog") &&
                !providerSupportsCatalogPublication(selected.provider) && (
                  <div className="commerce-state" role="status">
                    <strong>
                      {t("integrations.center.catalogUnavailable.title")}
                    </strong>
                    <span>
                      {t("integrations.center.catalogUnavailable.body")}
                    </span>
                  </div>
                )}

              {hubExperience &&
                activeTab === "orders" &&
                selectedManifest.capabilities.has("orders") && (
                  <IntegrationOrdersPanel
                    page={integrationOrders.data}
                    summary={integrationOrdersSummary.data}
                    detail={integrationOrderDetail.data}
                    selectedOrderId={selectedOrderId}
                    loading={
                      integrationOrders.isLoading ||
                      integrationOrdersSummary.isLoading
                    }
                    error={
                      integrationOrders.isError ||
                      integrationOrdersSummary.isError
                    }
                    detailLoading={integrationOrderDetail.isLoading}
                    window={ordersWindow}
                    onSelect={setSelectedOrderId}
                    onRetry={() =>
                      void Promise.all([
                        integrationOrders.refetch(),
                        integrationOrdersSummary.refetch(),
                      ])
                    }
                    onPrevious={() => {
                      setSelectedOrderId(null);
                      setOrdersWindow((current) => retreatCursor(current));
                    }}
                    onNext={() => {
                      setSelectedOrderId(null);
                      setOrdersWindow((current) =>
                        advanceCursor(
                          current,
                          integrationOrders.data?.nextCursor ?? null,
                        ),
                      );
                    }}
                  />
                )}

              {!hubExperience && !ifoodManagementOnly && (
                <IntegrationAreaHeading tab="activity" />
              )}
              {!hubExperience && !ifoodManagementOnly && (
                <div className="integration-columns">
                  <SyncTimeline
                    loading={runs.isLoading}
                    error={runs.isError}
                    page={runs.data}
                    window={runsWindow}
                    paginated={false}
                    onRetry={() => runs.refetch()}
                    onPrevious={() => undefined}
                    onNext={() => undefined}
                  />
                  <IssueList
                    token={token as string}
                    publicId={selected.publicId}
                    loading={issues.isLoading}
                    error={issues.isError}
                    page={issues.data}
                    window={issuesWindow}
                    paginated={false}
                    onRetry={() => issues.refetch()}
                    onPrevious={() => undefined}
                    onNext={() => undefined}
                    onMapped={(coverage) => {
                      setNotice(
                        coverage === null
                          ? t(
                              "integrations.center.notices.mappingSavedWithoutReconciliation",
                            )
                          : t("integrations.center.notices.mappingSaved", {
                              coverage: Math.round(coverage * 100),
                            }),
                      );
                      setError(null);
                      invalidate();
                    }}
                  />
                </div>
              )}

              {hubExperience && activeTab === "activity" && (
                <>
                  <nav
                    className="integration-activity-nav"
                    aria-label={t("integrations.center.activity.navAria")}
                  >
                    {activityViews.map((view) => (
                      <button
                        key={view}
                        type="button"
                        data-activity-view={view}
                        className={activityView === view ? "is-active" : ""}
                        aria-current={
                          activityView === view ? "page" : undefined
                        }
                        onClick={() => setActivityView(view)}
                      >
                        {t(`integrations.center.activity.${view}`)}
                      </button>
                    ))}
                  </nav>

                  {activityView === "summary" && (
                    <div className="integration-columns">
                      <SyncTimeline
                        loading={runs.isLoading}
                        error={runs.isError}
                        page={runs.data}
                        window={runsWindow}
                        onRetry={() => runs.refetch()}
                        onPrevious={() =>
                          setRunsWindow((current) => retreatCursor(current))
                        }
                        onNext={() =>
                          setRunsWindow((current) =>
                            advanceCursor(
                              current,
                              runs.data?.nextCursor ?? null,
                            ),
                          )
                        }
                      />
                      <IssueList
                        token={token as string}
                        publicId={selected.publicId}
                        loading={issues.isLoading}
                        error={issues.isError}
                        page={issues.data}
                        window={issuesWindow}
                        onRetry={() => issues.refetch()}
                        onPrevious={() =>
                          setIssuesWindow((current) => retreatCursor(current))
                        }
                        onNext={() =>
                          setIssuesWindow((current) =>
                            advanceCursor(
                              current,
                              issues.data?.nextCursor ?? null,
                            ),
                          )
                        }
                        onMapped={(coverage) => {
                          setNotice(
                            coverage === null
                              ? t(
                                  "integrations.center.notices.mappingSavedWithoutReconciliation",
                                )
                              : t("integrations.center.notices.mappingSaved", {
                                  coverage: Math.round(coverage * 100),
                                }),
                          );
                          setError(null);
                          invalidate();
                        }}
                      />
                    </div>
                  )}
                  {activityView === "receipts" && (
                    <IntegrationJournalPanel
                      kind="receipts"
                      loading={receipts.isLoading}
                      error={receipts.isError}
                      page={receipts.data}
                      window={receiptsWindow}
                      onRetry={() => receipts.refetch()}
                      onPrevious={() =>
                        setReceiptsWindow((current) => retreatCursor(current))
                      }
                      onNext={() =>
                        setReceiptsWindow((current) =>
                          advanceCursor(
                            current,
                            receipts.data?.nextCursor ?? null,
                          ),
                        )
                      }
                    />
                  )}
                  {activityView === "commands" && (
                    <IntegrationJournalPanel
                      kind="commands"
                      loading={commands.isLoading}
                      error={commands.isError}
                      page={commands.data}
                      window={commandsWindow}
                      onRetry={() => commands.refetch()}
                      onPrevious={() =>
                        setCommandsWindow((current) => retreatCursor(current))
                      }
                      onNext={() =>
                        setCommandsWindow((current) =>
                          advanceCursor(
                            current,
                            commands.data?.nextCursor ?? null,
                          ),
                        )
                      }
                    />
                  )}
                  {activityView === "webhooks" && (
                    <WebhookDeliveryPortal
                      token={token as string}
                      experience="hub-v2"
                    />
                  )}
                </>
              )}
            </section>
          )}
        </div>
      )}
      {!ifoodManagementOnly &&
        !hubExperience &&
        (connections.data?.length ?? 0) > 0 && (
          <WebhookDeliveryPortal token={token as string} experience="legacy" />
        )}
    </section>
  );
}

function IntegrationScopeNote({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <section
      className={`integration-uncertified${compact ? " is-compact" : ""}`}
      role="note"
      aria-labelledby="integration-uncertified-title"
    >
      <AlertTriangle size={16} aria-hidden="true" />
      <div>
        <strong id="integration-uncertified-title">
          {t(
            compact
              ? "integrations.center.workspace.scopeShort"
              : "integrations.center.uncertified.title",
          )}
        </strong>
        {!compact && <p>{t("integrations.center.uncertified.decision")}</p>}
        <details className="integration-scope-details">
          <summary>{t("integrations.center.workspace.scopeDetails")}</summary>
          {compact && <p>{t("integrations.center.uncertified.decision")}</p>}
          <ul>
            <li>{t("integrations.center.uncertified.notHomologated")}</li>
            <li>{t("integrations.center.uncertified.noCredential")}</li>
            <li>{t("integrations.center.uncertified.cost")}</li>
          </ul>
          <code>{t("integrations.center.uncertified.docLink")}</code>
        </details>
      </div>
    </section>
  );
}

function ConnectionWizard({
  providers,
  step,
  draft,
  pending,
  editing = false,
  configurationOnly = false,
  storedSecret = false,
  ninetyNineFoodManaged = false,
  ninetyNineFoodStore = null,
  onDraft,
  onStep,
  onClose,
  onCreate,
}: {
  providers: IntegrationProvider[];
  step: number;
  draft: WizardDraft;
  pending: boolean;
  editing?: boolean;
  configurationOnly?: boolean;
  storedSecret?: boolean;
  /** A 99Food usa o aplicativo do MaWall: nada a preencher. */
  ninetyNineFoodManaged?: boolean;
  /** Com marcas: a loja (marca) que esta conexao vai servir. */
  ninetyNineFoodStore?: string | null;
  onDraft: (draft: WizardDraft) => void;
  onStep: (step: number) => void;
  onClose: () => void;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  const presentation = providerPresentationKeys[draft.provider];
  const stepLabel = t(
    configurationOnly
      ? "integrations.center.setup.step"
      : "integrations.center.wizard.step",
    { step: configurationOnly ? step - 1 : step },
  );
  const catalogued = providers.find(
    (entry) => entry.provider === draft.provider,
  );
  const ninetyNineManagedHere =
    ninetyNineFoodManaged && draft.provider === "ninetynine-food" && !editing;
  const configReady =
    ninetyNineManagedHere ||
    isIntegrationConfigReady(
      storedSecret && !draft.secret ? { ...draft, secret: "stored" } : draft,
    );
  const secretRequired = integrationRequiresSealedSecret(draft.provider);
  const ready = Boolean(draft.displayName.trim()) && configReady;
  const canContinue =
    step === 1 ? Boolean(draft.provider) : step === 2 ? ready : ready;
  // A etapa 3 tambem exige `ready`. Antes ela liberava sempre, entao voltar e
  // avancar de novo contornava a validacao da etapa 2 e o wizard enviava um
  // rascunho incompleto — a credencial vazia so aparecia como 400 do servidor.

  return (
    <section
      className="integration-wizard"
      aria-labelledby="integration-wizard-title"
    >
      <header>
        <div>
          <span>{stepLabel}</span>
          <h2 id="integration-wizard-title">
            {t(
              editing
                ? "integrations.center.setup.edit"
                : "integrations.center.wizard.title",
            )}
          </h2>
        </div>
        <button
          className="cust-ghost"
          onClick={onClose}
          disabled={pending}
          aria-label={t("integrations.center.wizard.closeAria")}
        >
          <X size={17} />
        </button>
      </header>
      <div className="wizard-progress" aria-label={stepLabel}>
        <span
          style={{
            width: `${configurationOnly ? (step - 1) * 50 : step * 33.333}%`,
          }}
        />
      </div>

      {step === 1 && (
        <div className="provider-grid">
          {providers.map((provider) => {
            const meta = providerPresentationKeys[provider.provider];
            const Icon = meta?.icon ?? PlugZap;
            return (
              <button
                key={provider.provider}
                className={
                  draft.provider === provider.provider ? "is-selected" : ""
                }
                onClick={() =>
                  onDraft({
                    ...draft,
                    provider: provider.provider,
                    displayName: meta ? t(meta.titleKey) : provider.provider,
                  })
                }
              >
                <Icon size={22} />
                <span>
                  <strong>{meta ? t(meta.titleKey) : provider.provider}</strong>
                  <em>{meta ? t(meta.badgeKey) : provider.mode}</em>
                </span>
                <p>
                  {meta
                    ? t(meta.descriptionKey)
                    : t("integrations.center.wizard.defaultDescription")}
                </p>
                <small>{meta ? t(meta.readinessKey) : null}</small>
              </button>
            );
          })}
          {providers.length === 0 && (
            <div className="commerce-empty">
              {t("integrations.center.wizard.noAdapters")}
            </div>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="wizard-fields">
          <div className="wizard-provider-note">
            <CircleDot size={16} />
            <span>
              <strong>
                {presentation ? t(presentation.titleKey) : draft.provider}
              </strong>
              {presentation ? t(presentation.readinessKey) : null}
            </span>
          </div>
          <label>
            {t("integrations.center.wizard.connectionName")}
            <input
              value={draft.displayName}
              maxLength={120}
              onChange={(event) =>
                onDraft({ ...draft, displayName: event.target.value })
              }
            />
          </label>
          {/* 99Food pelo app do MaWall: nada a digitar. */}
          {!ninetyNineManagedHere && (
            <label>
              {t("integrations.center.wizard.externalRef")}
              <input
                value={draft.externalAccountRef}
                onChange={(event) =>
                  onDraft({ ...draft, externalAccountRef: event.target.value })
                }
                placeholder={t(
                  "integrations.center.wizard.externalRefPlaceholder",
                )}
              />
            </label>
          )}
          {draft.provider === "csv-br-pos" && (
            <label>
              {t("integrations.center.wizard.sourceRefLabel")}
              <input
                value={draft.sourceRef}
                onChange={(event) =>
                  onDraft({ ...draft, sourceRef: event.target.value })
                }
                placeholder="storage://imports/catalogo.csv"
              />
              <small>{t("integrations.center.wizard.sourceRefHint")}</small>
            </label>
          )}
          {draft.provider === "ifood" && (
            <>
              <label>
                {t("integrations.center.wizard.ifoodMerchantId")}
                <input
                  value={draft.merchantId}
                  maxLength={191}
                  onChange={(event) =>
                    onDraft({ ...draft, merchantId: event.target.value })
                  }
                  placeholder="00000000-0000-0000-0000-000000000000"
                />
                <small>
                  {t("integrations.center.wizard.ifoodMerchantIdHint")}
                </small>
              </label>
              <label>
                {t("integrations.center.wizard.ifoodClientId")}
                <input
                  value={draft.clientId}
                  maxLength={191}
                  onChange={(event) =>
                    onDraft({ ...draft, clientId: event.target.value })
                  }
                />
              </label>
              <label>
                {t("integrations.center.wizard.ifoodSecret")}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={draft.secret}
                  maxLength={65_536}
                  onChange={(event) =>
                    onDraft({ ...draft, secret: event.target.value })
                  }
                />
                <small>
                  {t(
                    storedSecret
                      ? "integrations.center.setup.keepSecret"
                      : "integrations.center.wizard.secretHint",
                  )}
                </small>
              </label>
              <label>
                {t("integrations.center.wizard.ifoodCommission")}
                <input
                  inputMode="decimal"
                  value={draft.commissionPercent}
                  maxLength={6}
                  placeholder="12,5"
                  onChange={(event) =>
                    onDraft({ ...draft, commissionPercent: event.target.value })
                  }
                />
                {/* Invalida bloqueia o Continuar (isIntegrationConfigReady);
                    sem esta linha o operador so veria o botao morto, sem saber
                    qual campo o travou. */}
                {isCommissionBpsValid(
                  parseCommissionPercent(draft.commissionPercent),
                ) ? (
                  <small>
                    {t("integrations.center.wizard.ifoodCommissionHint")}
                  </small>
                ) : (
                  <small className="wizard-field-error" role="alert">
                    {t("integrations.center.wizard.ifoodCommissionInvalid")}
                  </small>
                )}
              </label>
            </>
          )}
          {ninetyNineManagedHere && (
            <p className="integration-merchant-nopause">
              {t("integrations.center.wizard.ninetyNineFood.managed")}
            </p>
          )}
          {ninetyNineManagedHere && ninetyNineFoodStore && (
            <p className="integration-merchant-nopause">
              {t("integrations.center.wizard.ninetyNineFood.store", {
                name: ninetyNineFoodStore,
              })}
            </p>
          )}
          {draft.provider === "ninetynine-food" && !ninetyNineManagedHere && (
            <>
              <label>
                {t("integrations.center.wizard.ninetyNineFood.appShopId")}
                <input
                  value={draft.merchantId}
                  maxLength={255}
                  onChange={(event) =>
                    onDraft({ ...draft, merchantId: event.target.value })
                  }
                />
                <small>
                  {t("integrations.center.wizard.ninetyNineFood.appShopIdHint")}
                </small>
              </label>
              <label>
                {t("integrations.center.wizard.ninetyNineFood.appId")}
                <input
                  inputMode="numeric"
                  value={draft.clientId}
                  maxLength={32}
                  onChange={(event) =>
                    onDraft({ ...draft, clientId: event.target.value })
                  }
                />
              </label>
              <label>
                {t("integrations.center.wizard.ninetyNineFood.appSecret")}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={draft.secret}
                  maxLength={65_536}
                  onChange={(event) =>
                    onDraft({ ...draft, secret: event.target.value })
                  }
                />
                <small>{t("integrations.center.wizard.secretHint")}</small>
              </label>
            </>
          )}
          {draft.provider === "nuvem-fiscal" && (
            <>
              <label>
                {t("integrations.center.wizard.sandboxSecret")}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={draft.secret}
                  maxLength={65_536}
                  onChange={(event) =>
                    onDraft({ ...draft, secret: event.target.value })
                  }
                />
                <small>{t("integrations.center.wizard.secretHint")}</small>
              </label>
              <label>
                {t("integrations.center.wizard.clientId")}
                <input
                  value={draft.clientId}
                  onChange={(event) =>
                    onDraft({ ...draft, clientId: event.target.value })
                  }
                />
              </label>
              <label>
                {t("integrations.center.wizard.documentIds")}
                <textarea
                  value={draft.documentIds}
                  onChange={(event) =>
                    onDraft({ ...draft, documentIds: event.target.value })
                  }
                  placeholder={t(
                    "integrations.center.wizard.documentIdsPlaceholder",
                  )}
                />
              </label>
            </>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="wizard-review">
          <ShieldCheck size={28} />
          <div>
            <strong>{draft.displayName}</strong>
            <p>{presentation ? t(presentation.descriptionKey) : null}</p>
          </div>
          <dl>
            <div>
              <dt>{t("integrations.center.wizard.review.provider")}</dt>
              <dd>{draft.provider}</dd>
            </div>
            {!configurationOnly && (
              <div>
                <dt>{t("integrations.center.wizard.review.mode")}</dt>
                {/*
                Vem do catalogo, nunca escrito fixo. Enquanto era
                `SHADOW_READ_ONLY` literal, a revisao afirmava um modo e o
                payload enviava outro — o iFood opera em READ_ONLY.
              */}
                <dd>{catalogued?.mode ?? "—"}</dd>
              </div>
            )}
            {!configurationOnly && (
              <div>
                <dt>{t("integrations.center.wizard.review.environment")}</dt>
                {/*
                Sem cair em "csv" por omissao: um provider fora da lista
                aparecia como ambiente csv, que nao quer dizer nada para quem
                esta conectando um marketplace.
              */}
                <dd>
                  {draft.provider === "nuvem-fiscal"
                    ? "sandbox"
                    : draft.provider === "fixture-br-pos"
                      ? "fixture"
                      : draft.provider === "csv-br-pos"
                        ? "csv"
                        : draft.provider === "ifood"
                          ? "merchant-api"
                          : "—"}
                </dd>
              </div>
            )}
            <div>
              <dt>{t("integrations.center.wizard.review.credential")}</dt>
              {/*
                Tres estados, nao dois. Antes, segredo vazio virava "nao
                requerida" — para um provider que EXIGE credencial isso e o
                inverso da verdade, e era o que deixava seguir ate o servidor
                recusar com 400.
              */}
              <dd>
                {storedSecret && !draft.secret
                  ? t("integrations.center.setup.credentialsSaved")
                  : draft.secret
                    ? t("integrations.center.wizard.review.sealed")
                    : secretRequired
                      ? t("integrations.center.wizard.review.missing")
                      : t("integrations.center.wizard.review.notRequired")}
              </dd>
            </div>
            {draft.provider === "ifood" && (
              <div>
                <dt>{t("integrations.center.wizard.ifoodMerchantId")}</dt>
                <dd>{draft.merchantId.trim() || "—"}</dd>
              </div>
            )}
            {draft.provider === "ifood" && (
              <div>
                <dt>{t("integrations.center.wizard.ifoodCommission")}</dt>
                {/* "nao configurada" em vez de "0%": ausencia e falta de
                    resposta, e o relatorio vai cobrar — a revisao nao pode
                    afirmar uma taxa que ninguem informou. */}
                <dd>
                  {draft.commissionPercent.trim()
                    ? `${draft.commissionPercent.trim()}%`
                    : t("integrations.center.wizard.review.commissionUnset")}
                </dd>
              </div>
            )}
          </dl>
          <aside>
            <AlertTriangle size={16} />{" "}
            {t("integrations.center.wizard.review.aside")}
          </aside>
        </div>
      )}

      <footer>
        {step > (editing || configurationOnly ? 2 : 1) && (
          <button
            className="cust-ghost"
            disabled={pending}
            onClick={() => onStep(step - 1)}
          >
            <ArrowLeft size={14} /> {t("integrations.center.wizard.back")}
          </button>
        )}
        <span />
        {step < 3 ? (
          <button
            className="cust-primary"
            onClick={() => onStep(step + 1)}
            disabled={!canContinue || pending}
          >
            {t("integrations.center.wizard.continue")} <ArrowRight size={14} />
          </button>
        ) : (
          <button
            className="cust-primary"
            onClick={onCreate}
            disabled={pending || !ready}
          >
            {pending
              ? t("integrations.center.wizard.creating")
              : t(
                  editing
                    ? "integrations.center.setup.save"
                    : "integrations.center.wizard.create",
                )}{" "}
            <Check size={14} />
          </button>
        )}
      </footer>
    </section>
  );
}

/**
 * Taxas do canal na conexao ja criada.
 *
 * O modulo Financial do iFood exige homologacao propria (404 no sandbox e o
 * documentado): enquanto a conciliacao nao roda, o que se configura aqui e uma
 * ESTIMATIVA — e a tela diz isso, porque apresentar estimativa como valor
 * apurado mentiria para o dono sobre a margem. Tres taxas, tres momentos:
 * comissao quando o restaurante entrega (`commissionBps`), comissao quando o
 * iFood entrega (`commissionBpsIfoodDelivery`) e taxa de pagamento online
 * (`paymentFeeBps`, so em pedido pago pelo app). Os presets vem dos planos
 * OFICIAIS publicados, mas todo campo e editavel: o valor real e o do
 * contrato no Portal do Parceiro. Congeladas por pedido na materializacao:
 * salvar aqui muda os PROXIMOS pedidos, nunca reescreve os passados.
 */
function ChannelFeesPanel({
  token,
  connection,
  onSaved,
  onError,
}: {
  token: string;
  connection: IntegrationConnection;
  onSaved: (message: string) => void;
  onError: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const configured = {
    commissionBps: connection.config?.commissionBps ?? null,
    commissionBpsIfoodDelivery:
      connection.config?.commissionBpsIfoodDelivery ?? null,
    paymentFeeBps: connection.config?.paymentFeeBps ?? null,
  };
  const [texts, setTexts] = useState<Record<ChannelFeeConfigKey, string>>(
    () => ({
      commissionBps: commissionBpsToPercentText(configured.commissionBps),
      commissionBpsIfoodDelivery: commissionBpsToPercentText(
        configured.commissionBpsIfoodDelivery,
      ),
      paymentFeeBps: commissionBpsToPercentText(configured.paymentFeeBps),
    }),
  );
  const [preset, setPreset] = useState<IfoodFeePresetId | "custom">("custom");

  const values = {
    commissionBps: parseCommissionPercent(texts.commissionBps),
    commissionBpsIfoodDelivery: parseCommissionPercent(
      texts.commissionBpsIfoodDelivery,
    ),
    paymentFeeBps: parseCommissionPercent(texts.paymentFeeBps),
  };
  // `null` = algum campo invalido; `{}` = nada mudou. Comparar em BPS, nao em
  // texto: "12,50" e "12,5" sao a mesma taxa e o botao nao deve oferecer um
  // salvamento que nao muda nada.
  const patch = buildChannelFeeConfigPatch(configured, values);
  const dirty = patch !== null && Object.keys(patch).length > 0;

  function applyPreset(next: IfoodFeePresetId | "custom") {
    setPreset(next);
    const found = IFOOD_FEE_PRESETS.find((entry) => entry.id === next);
    // "Personalizado" nao mexe nos campos: e o estado "o contrato manda".
    if (!found) return;
    setTexts({
      commissionBps: commissionBpsToPercentText(found.commissionBps),
      commissionBpsIfoodDelivery: commissionBpsToPercentText(
        found.commissionBpsIfoodDelivery,
      ),
      paymentFeeBps: commissionBpsToPercentText(found.paymentFeeBps),
    });
  }

  function editField(key: ChannelFeeConfigKey, value: string) {
    setTexts((current) => ({ ...current, [key]: value }));
    // Editar a mao deixa de ser o plano de tabela — o seletor precisa dizer
    // isso, senao a tela afirmaria "Plano Basico" com numeros de outro plano.
    setPreset("custom");
  }

  const save = useMutation({
    mutationFn: () =>
      api.updateIntegrationConnection(token, connection.publicId, {
        // So as chaves ALTERADAS: o PATCH do servidor MESCLA o config sobre o
        // existente (provado em integration-connections.service.spec.ts —
        // "mescla o patch sobre o config existente"), e reenviar
        // merchantId/clientId daqui arriscaria sobrescrever com dado velho
        // de cache.
        config: patch ?? {},
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData<IntegrationConnection[]>(
        ["integrations", "connections"],
        (current) =>
          current?.map((item) =>
            item.publicId === updated.publicId ? { ...item, ...updated } : item,
          ),
      );
      onSaved(t("integrations.center.commission.feesSaved"));
    },
    onError,
  });

  const fields: Array<{
    key: ChannelFeeConfigKey;
    labelKey: string;
    hintKey?: string;
    placeholder: string;
  }> = [
    {
      key: "commissionBps",
      labelKey: "integrations.center.commission.label",
      placeholder: "12",
    },
    {
      key: "commissionBpsIfoodDelivery",
      labelKey: "integrations.center.commission.ifoodDeliveryLabel",
      placeholder: "23",
    },
    {
      key: "paymentFeeBps",
      labelKey: "integrations.center.commission.paymentFeeLabel",
      hintKey: "integrations.center.commission.paymentFeeHint",
      placeholder: "3,2",
    },
  ];

  return (
    <section
      className="integration-subpanel integration-commission"
      aria-labelledby="integration-commission-title"
    >
      <header>
        <h3 id="integration-commission-title">
          {t("integrations.center.commission.title")}
        </h3>
      </header>
      <p>{t("integrations.center.commission.body")}</p>
      {/* Sem comissao o financeiro do pedido fica em aberto e o relatorio de
          canais avisa — dizer isso AQUI fecha o circuito de quem veio do aviso. */}
      {configured.commissionBps === null &&
        configured.commissionBpsIfoodDelivery === null && (
          <p className="integration-commission-unset" role="status">
            <AlertTriangle size={14} />
            {t("integrations.center.commission.unset")}
          </p>
        )}
      <label
        className="integration-fees-preset"
        htmlFor="integration-fees-preset"
      >
        {t("integrations.center.commission.presetLabel")}
        <select
          id="integration-fees-preset"
          value={preset}
          onChange={(event) =>
            applyPreset(event.target.value as IfoodFeePresetId | "custom")
          }
        >
          <option value="basic">
            {t("integrations.center.commission.presets.basic")}
          </option>
          <option value="delivery">
            {t("integrations.center.commission.presets.delivery")}
          </option>
          <option value="flex">
            {t("integrations.center.commission.presets.flex")}
          </option>
          <option value="custom">
            {t("integrations.center.commission.presets.custom")}
          </option>
        </select>
      </label>
      <div className="integration-fees-grid">
        {fields.map((field) => (
          <label
            key={field.key}
            className="integration-commission-row is-fee-field"
            htmlFor={`integration-fee-${field.key}`}
          >
            {t(field.labelKey)}
            <input
              id={`integration-fee-${field.key}`}
              inputMode="decimal"
              value={texts[field.key]}
              maxLength={6}
              placeholder={field.placeholder}
              onChange={(event) => editField(field.key, event.target.value)}
            />
            {field.hintKey && <small>{t(field.hintKey)}</small>}
          </label>
        ))}
      </div>
      {/* O valor que vale e o do CONTRATO: os presets sao os planos publicados,
          nao o que o parceiro negociou com esta loja. */}
      <p className="integration-fees-portal">
        {t("integrations.center.commission.portalWarning")}
      </p>
      <div className="integration-fees-actions">
        <button
          className="cust-primary"
          onClick={() => save.mutate()}
          disabled={!dirty || save.isPending}
        >
          {save.isPending
            ? t("integrations.center.commission.saving")
            : t("integrations.center.commission.saveFees")}
        </button>
      </div>
      {patch === null && (
        <small className="wizard-field-error" role="alert">
          {t("integrations.center.wizard.ifoodCommissionInvalid")}
        </small>
      )}
    </section>
  );
}

/** Semana na ordem que o iFood declara — e a ordem fixa do editor. */
const WEEK_DAYS: OpeningHoursDayOfWeek[] = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
];

/**
 * Validacoes conhecidas do status → chave de traducao em linguagem de dono.
 * Id desconhecido cai na mensagem do parceiro (ou no proprio id): payload do
 * iFood muda sem avisar e a tela nao pode quebrar por causa disso.
 */
const MERCHANT_VALIDATION_KEYS: Record<string, string> = {
  "is-connected": "isConnected",
  "opening-hours": "openingHours",
  "catalog-enabled": "catalogEnabled",
  "delivery-area": "deliveryArea",
  unavailabilities: "unavailabilities",
  "radius-restriction": "radiusRestriction",
  "payout-blocked": "payoutBlocked",
  "terms-service-violation": "termsServiceViolation",
};

/** Presets de pausa em minutos: 30min / 1h / 2h / 4h. */
const MERCHANT_PAUSE_PRESETS = [30, 60, 120, 240] as const;

/**
 * Tamanhos de pagina da lista de lojas (`GET /merchants?page=1&size=N`).
 *
 * O criterio do checklist Merchant do iFood e literal: `size=10` devolve no
 * MAXIMO 10 lojas. Sem um seletor, o parametro so existiria no servidor e
 * nao haveria como demonstra-lo — nem para o analista, nem para o dono que
 * quer conferir se a credencial enxerga mais lojas do que a vinculada. O 50
 * (ultimo da lista) e o padrao e mantem a leitura que a tela sempre fez; o
 * teto de verdade e do servidor, este numero e so o pedido.
 */
const MERCHANT_LIST_SIZES = [10, 25, 50] as const;

/**
 * Quanto esperar antes de reconciliar a lista de pausas com o parceiro.
 *
 * A lista do iFood e EVENTUALMENTE CONSISTENTE: a sonda mediu ~5-6s para a
 * pausa nova aparecer e ~5-15s para a removida sumir. Re-listar na hora para
 * "confirmar" mostra o CONTRARIO do que acabou de acontecer — o dono pausa a
 * loja, le "Nenhuma pausa ativa" no mesmo segundo, pausa de novo e leva um
 * 409. Por isso a escrita atualiza a lista LOCALMENTE e a releitura real vem
 * depois.
 */
const MERCHANT_RECONCILE_DELAY_MS = 12_000;

/** Relogio do painel: e ele que faz a pausa expirada sumir sem F5. */
const MERCHANT_CLOCK_TICK_MS = 30_000;

/** Pausa PROVADAMENTE encerrada — `end` legivel e no passado. */
function isPauseOver(pause: MerchantInterruption, now: number): boolean {
  if (!pause.end) return false;
  const end = Date.parse(pause.end);
  return Number.isFinite(end) && end <= now;
}

/**
 * Pausa valendo AGORA (`start <= agora < end`).
 *
 * "A loja esta pausada?" se responde DAQUI, nunca do status: com uma pausa
 * ativa criada por nos, o status do parceiro foi observado por 102s seguidos
 * como `state=OK / "Loja aberta"`.
 */
function isPauseActiveNow(pause: MerchantInterruption, now: number): boolean {
  if (isPauseOver(pause, now)) return false;
  if (!pause.start) return true;
  const start = Date.parse(pause.start);
  return !Number.isFinite(start) || start <= now;
}

/** Digital da semana: mesma regra do servidor (ordem nao conta). */
function weekFingerprint(shifts: readonly OpeningHoursShift[]): string {
  return [...shifts]
    .map((shift) => `${shift.dayOfWeek}|${shift.start}|${shift.duration}`)
    .sort()
    .join(";");
}

type WeekDraft = Record<
  OpeningHoursDayOfWeek,
  Array<{ start: string; duration: string }>
>;

function weekDraftFromShifts(shifts: OpeningHoursShift[]): WeekDraft {
  // Os 7 dias sempre presentes, mesmo vazios: dia AUSENTE no PUT fecha a loja
  // no iFood, entao o rascunho nunca pode nascer com dia faltando.
  const draft = {} as WeekDraft;
  for (const day of WEEK_DAYS) draft[day] = [];
  for (const shift of shifts) {
    if (!WEEK_DAYS.includes(shift.dayOfWeek)) continue;
    draft[shift.dayOfWeek].push({
      // O iFood fala "HH:MM:SS"; o input type=time fala "HH:MM".
      start: shift.start.slice(0, 5),
      duration: String(shift.duration),
    });
  }
  for (const day of WEEK_DAYS) {
    draft[day].sort((a, b) => a.start.localeCompare(b.start));
  }
  return draft;
}

/**
 * Monta o corpo do PUT com a SEMANA INTEIRA (os 7 dias, sempre) e valida
 * ANTES de enviar. O PUT do iFood substitui tudo: dia ausente = loja FECHADA
 * naquele dia, e turno sobreposto e recusado la. Mandar lixo fecharia a loja
 * de verdade — por isso turno invalido devolve o dia do problema em vez do
 * body.
 */
function buildWeekOpeningHours(
  draft: WeekDraft,
):
  | { ok: true; shifts: OpeningHoursShift[] }
  | { ok: false; day: OpeningHoursDayOfWeek; problem: "invalid" | "overlap" } {
  const shifts: OpeningHoursShift[] = [];
  for (const day of WEEK_DAYS) {
    const rows = draft[day]
      .map((row) => ({
        start: row.start,
        duration: Number.parseInt(row.duration, 10),
      }))
      .sort((a, b) => a.start.localeCompare(b.start));
    let previousEnd = -1;
    for (const row of rows) {
      const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(row.start);
      // Teto 1440 = 24h, o MESMO do DTO e do parceiro. Enquanto aqui era
      // 1439, uma loja 24h (turno de 1440 publicado no iFood) carregava o
      // editor com um valor que a propria tela recusava: nenhum PUT saia e o
      // dono ficava sem conseguir editar horario nenhum.
      if (
        !match ||
        !Number.isInteger(row.duration) ||
        row.duration < 1 ||
        row.duration > 1440
      ) {
        return { ok: false, day, problem: "invalid" };
      }
      const startMinutes = Number(match[1]) * 60 + Number(match[2]);
      if (startMinutes < previousEnd) {
        return { ok: false, day, problem: "overlap" };
      }
      previousEnd = startMinutes + row.duration;
      shifts.push({
        dayOfWeek: day,
        start: `${row.start}:00`,
        duration: row.duration,
      });
    }
  }
  return { ok: true, shifts };
}

/** `{unavailable, reason}` do backend → motivo; dado bom → null. */
function merchantUnavailableReason(data: unknown): string | null {
  if (!data || Array.isArray(data) || typeof data !== "object") return null;
  const candidate = data as Partial<MerchantUnavailable>;
  return candidate.unavailable === true ? (candidate.reason ?? "") : null;
}

function merchantStateTone(state: MerchantStatus["state"]): string {
  if (state === "OK") return "is-ok";
  if (state === "WARNING") return "is-warning";
  return "is-closed";
}

function merchantStateLabel(t: Translator, state: MerchantStatus["state"]) {
  const key = {
    OK: "ok",
    WARNING: "warning",
    CLOSED: "closed",
    ERROR: "error",
    UNAVAILABLE: "unavailable",
  }[state];
  return key ? t(`integrations.center.merchant.state.${key}`) : String(state);
}

/**
 * "A loja esta aceitando pedido AGORA?" — o `available` do status, por
 * operacao (criterio literal do checklist Merchant do iFood, 29/08/2026:
 * loja ABERTA = state OK/WARNING com available:true; FECHADA = state CLOSED
 * com available:false).
 *
 * TRES respostas, nunca duas: sim, nao e "o iFood nao informou". O parceiro
 * pode simplesmente omitir o campo, e transformar essa omissao em "nao aceita
 * pedidos" poria uma loja aberta como fechada na tela de quem opera.
 */
function merchantAvailableTone(available: boolean | null | undefined): string {
  if (available === true) return "is-ok";
  if (available === false) return "is-closed";
  return "is-unknown";
}

function merchantAvailableLabel(
  t: Translator,
  available: boolean | null | undefined,
) {
  if (available === true) {
    return t("integrations.center.merchant.available.yes");
  }
  if (available === false) {
    return t("integrations.center.merchant.available.no");
  }
  return t("integrations.center.merchant.available.unknown");
}

function merchantOperationLabel(t: Translator, operation: string) {
  const key = (
    {
      delivery: "delivery",
      takeout: "takeout",
      indoor: "indoor",
    } as Record<string, string | undefined>
  )[operation.toLowerCase()];
  return key ? t(`integrations.center.merchant.operation.${key}`) : operation;
}

function merchantValidationLabel(
  t: Translator,
  validation: MerchantStatusValidation,
) {
  const key = MERCHANT_VALIDATION_KEYS[validation.id];
  if (key) return t(`integrations.center.merchant.validation.${key}`);
  return validation.message?.trim() || validation.id;
}

/**
 * Endereco do cadastro em DUAS linhas, so com o que veio: "Rua X, 123 -
 * compl. — Bairro" e "Cidade/UF — CEP — Pais". Campo ausente some, nunca
 * vira virgula solta; tudo ausente devolve [] e a tela diz "nao informado".
 */
function formatMerchantAddress(
  address: MerchantProfileAddress | null,
): string[] {
  if (!address) return [];
  const streetLine = [
    [address.street, address.number].filter(Boolean).join(", "),
    address.complement,
  ]
    .filter(Boolean)
    .join(" - ");
  const firstLine = [streetLine, address.neighborhood]
    .filter(Boolean)
    .join(" — ");
  const cityLine = [
    [address.city, address.state].filter(Boolean).join("/"),
    address.postalCode,
    address.country,
  ]
    .filter(Boolean)
    .join(" — ");
  return [firstLine, cityLine].filter((line) => line.length > 0);
}

/**
 * Motivo da falha do cadastro em linguagem de dono quando o codigo e
 * conhecido; o codigo cru quando nao e — esconder o codigo tiraria do
 * suporte a unica pista do que o parceiro respondeu.
 */
function merchantProfileReasonLabel(t: Translator, reason: string): string {
  const key = (
    {
      IFOOD_MERCHANT_NOT_FOUND: "notFound",
      IFOOD_MERCHANT_FORBIDDEN: "forbidden",
      ADAPTER_UNSUPPORTED: "unsupported",
    } as Record<string, string | undefined>
  )[reason];
  return key ? t(`integrations.center.merchant.profile.reason.${key}`) : reason;
}

/**
 * "Loja no iFood": o painel que responde, sem abrir o Portal do Parceiro,
 * as tres perguntas de quem opera — a loja esta aberta? por que nao esta?
 * e como pauso/reabro/ajusto o horario AGORA?
 *
 * Status por operacao com validacoes em linguagem de dono; pausa em dois
 * cliques com motivo obrigatorio (o servidor monta start/end a partir da
 * duracao); editor de horarios que SEMPRE envia a semana inteira, porque o
 * PUT do iFood substitui tudo e um envio parcial fecharia a loja nos dias
 * omitidos. O aceite automatico vive aqui tambem, com o aviso honesto do
 * SLA: o iFood cancela com penalidade se ninguem confirmar em 8 minutos.
 */
export function ChannelMerchantPanel({
  token,
  connection,
  onNotice,
  onError,
}: {
  token: string;
  connection: IntegrationConnection;
  onNotice: (message: string) => void;
  onError: (value: unknown) => void;
}) {
  const { t: plainT } = useTranslation();
  // 99Food: os textos da loja saem com o nome dela; no iFood `t` e o proprio
  // `plainT`. A 99Food nao tem pausa com hora para acabar.
  const ninetyNineFood = connection.provider === "ninetynine-food";
  const t = partnerTranslator(
    plainT,
    ninetyNineFood ? "NINETYNINE_FOOD" : null,
  );
  const [customerRequests, setCustomerRequests] = useState({
    cancel: false,
    refund: false,
  });
  const saveCustomerRequests = useMutation({
    mutationFn: () =>
      ninetyNineFoodApi.setCustomerRequests(
        token,
        connection.publicId,
        customerRequests,
      ),
    onSuccess: () =>
      onNotice(t("integrations.center.merchant.customerRequests.saved")),
    onError,
  });
  const [menuTaskId, setMenuTaskId] = useState<string | null>(null);
  const authorizationLink = useMutation({
    mutationFn: () => ninetyNineFoodApi.authorizationUrl(token, connection.publicId),
    onError,
  });
  const menuPreview = useQuery({
    queryKey: ["integrations", connection.publicId, "99food-menu-preview"],
    queryFn: () => ninetyNineFoodApi.menuPreview(token, connection.publicId),
    enabled: ninetyNineFood,
    staleTime: 30_000,
  });
  const uploadMenu = useMutation({
    mutationFn: () => ninetyNineFoodApi.uploadMenu(token, connection.publicId),
    onSuccess: (result) => {
      onNotice(t("integrations.center.merchant.menuUpload.sent"));
      setMenuTaskId(result.taskId);
    },
    onError,
  });
  const menuTask = useQuery({
    queryKey: ["integrations", connection.publicId, "99food-menu-task", menuTaskId],
    queryFn: () =>
      ninetyNineFoodApi.menuTask(token, connection.publicId, menuTaskId as string),
    enabled: ninetyNineFood && menuTaskId !== null,
    // Ate a 99Food dizer publicado (1) ou recusado (2).
    refetchInterval: (query) =>
      query.state.data?.status === 1 || query.state.data?.status === 2
        ? false
        : 5_000,
  });
  const queryClient = useQueryClient();
  const [pauseDraft, setPauseDraft] = useState<{
    minutes: number;
    reason: string;
  } | null>(null);
  const [week, setWeek] = useState<WeekDraft | null>(null);
  const [weekTouched, setWeekTouched] = useState(false);
  const [hoursProblem, setHoursProblem] = useState<string | null>(null);
  /** A semana que ESTA tela leu do parceiro — token de versao do PUT. */
  const [weekBaseline, setWeekBaseline] = useState<OpeningHoursShift[] | null>(
    null,
  );
  /** Alguem mudou o horario no iFood por fora enquanto havia edicao aberta. */
  const [hoursStale, setHoursStale] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  /** Itens por pagina pedidos ao iFood na lista de lojas (criterio Merchant). */
  const [listSize, setListSize] = useState<number>(
    MERCHANT_LIST_SIZES[MERCHANT_LIST_SIZES.length - 1],
  );
  const [listPage, setListPage] = useState(1);
  const statusKey = ["integrations", connection.publicId, "merchant-status"];
  const interruptionsKey = [
    "integrations",
    connection.publicId,
    "merchant-interruptions",
  ];
  const hoursKey = [
    "integrations",
    connection.publicId,
    "merchant-opening-hours",
  ];
  // O tamanho de pagina entra na CHAVE: sem ele, trocar de 50 para 10
  // devolveria a resposta guardada e a tela afirmaria um teto que ninguem
  // aplicou — que e exatamente o que o criterio do iFood manda demonstrar.
  const profileKey = [
    "integrations",
    connection.publicId,
    "merchant-profile",
    String(listSize),
    String(listPage),
  ];
  /** Proxima leitura de status atravessa o cache do servidor (?refresh=1). */
  const forceStatusRef = useRef(false);
  /** Idem para o cadastro: o botao "Atualizar" ignora os 60s de cache. */
  const forceProfileRef = useRef(false);
  const reconcileTimer = useRef<number | null>(null);

  useEffect(() => {
    const timer = window.setInterval(
      () => setNow(Date.now()),
      MERCHANT_CLOCK_TICK_MS,
    );
    return () => window.clearInterval(timer);
  }, []);

  useEffect(
    () => () => {
      if (reconcileTimer.current !== null) {
        window.clearTimeout(reconcileTimer.current);
      }
    },
    [],
  );

  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => {
      const refresh = forceStatusRef.current;
      forceStatusRef.current = false;
      return api.fetchMerchantStatus(token, connection.publicId, { refresh });
    },
    // O backend guarda o status por 30s; o intervalo re-le sozinho porque a
    // pergunta que este bloco responde ("a loja esta aberta AGORA?") vence
    // rapido demais para depender de F5.
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const profile = useQuery({
    queryKey: profileKey,
    queryFn: () => {
      const refresh = forceProfileRef.current;
      forceProfileRef.current = false;
      return api.fetchMerchantProfile(token, connection.publicId, {
        refresh,
        size: listSize,
        page: listPage,
      });
    },
    // Cadastro muda por semanas: sem intervalo — quem quer ver a mudanca
    // feita no Portal do Parceiro clica em "Atualizar".
    staleTime: 60_000,
  });
  const interruptions = useQuery({
    queryKey: interruptionsKey,
    queryFn: () => api.listMerchantInterruptions(token, connection.publicId),
    staleTime: 15_000,
    // Sem intervalo, a lista congelava no primeiro refetch: quem pausa por
    // outro aparelho (ou o proprio iFood, por penalidade) nunca aparecia aqui.
    refetchInterval: 60_000,
  });
  const hours = useQuery({
    queryKey: hoursKey,
    queryFn: () => api.fetchMerchantOpeningHours(token, connection.publicId),
    staleTime: 60_000,
    // O focus refetch global so dispara quando a aba e REfocada: a aba
    // deixada focada desde de manha guardaria o horario das 10h para
    // sempre sem este intervalo — e salvar dali fecha os dias criados no
    // Portal do Parceiro depois.
    refetchInterval: 5 * 60_000,
  });

  /**
   * Semeia e RECONCILIA o rascunho com o que o parceiro tem agora.
   *
   * Semear uma unica vez era o caminho para fechar a loja: o PUT substitui a
   * semana inteira, entao gravar um rascunho velho apaga (= FECHA) o dia que
   * alguem criou no Portal do Parceiro no meio do caminho. Rascunho sem
   * edicao pendente e simplesmente re-semeado; com edicao pendente, o
   * trabalho do operador e preservado e o salvar TRAVA ate ele decidir.
   */
  useEffect(() => {
    const data = hours.data;
    if (!data || merchantUnavailableReason(data) !== null) return;
    const shifts = (data as { shifts?: OpeningHoursShift[] }).shifts ?? [];
    if (
      weekBaseline &&
      weekFingerprint(weekBaseline) === weekFingerprint(shifts)
    ) {
      return;
    }
    if (week === null || !weekTouched) {
      setWeek(weekDraftFromShifts(shifts));
      setWeekBaseline(shifts);
      setHoursStale(false);
      return;
    }
    setHoursStale(true);
  }, [hours.data, week, weekBaseline, weekTouched]);

  /** Descarta o rascunho e volta ao horario que esta no parceiro agora. */
  function reloadHoursFromPartner() {
    const data = hours.data;
    if (!data || merchantUnavailableReason(data) !== null) return;
    const shifts = (data as { shifts?: OpeningHoursShift[] }).shifts ?? [];
    setWeek(weekDraftFromShifts(shifts));
    setWeekBaseline(shifts);
    setWeekTouched(false);
    setHoursStale(false);
    setHoursProblem(null);
  }

  function retryStatus() {
    // Releitura FORCADA: o cache do servidor e por PROCESSO, e o negativo de
    // um blip de 2s respondia na hora sem nunca voltar ao parceiro.
    forceStatusRef.current = true;
    void status.refetch();
  }

  /** "Atualizar" do cadastro: atravessa os 60s de cache (?refresh=1). */
  function refreshProfile() {
    forceProfileRef.current = true;
    void profile.refetch();
  }

  /**
   * Releitura REAL do parceiro, depois do atraso da consistencia eventual.
   * Invalidar na hora mostra o contrario do que acabou de acontecer.
   */
  function scheduleMerchantReconcile() {
    if (reconcileTimer.current !== null) {
      window.clearTimeout(reconcileTimer.current);
    }
    reconcileTimer.current = window.setTimeout(() => {
      reconcileTimer.current = null;
      forceStatusRef.current = true;
      void queryClient.invalidateQueries({ queryKey: statusKey });
      void queryClient.invalidateQueries({ queryKey: interruptionsKey });
    }, MERCHANT_RECONCILE_DELAY_MS);
  }

  /** Escrita confirmada pelo parceiro -> lista local, sem re-listar agora. */
  function patchInterruptions(
    update: (current: MerchantInterruption[]) => MerchantInterruption[],
  ) {
    queryClient.setQueryData<MerchantInterruption[] | MerchantUnavailable>(
      interruptionsKey,
      (current) => (Array.isArray(current) ? update(current) : current),
    );
  }

  const createPause = useMutation({
    mutationFn: () => {
      if (!pauseDraft) throw new Error("PAUSE_DRAFT_MISSING");
      return api.createMerchantInterruption(token, connection.publicId, {
        description: pauseDraft.reason.trim(),
        minutes: pauseDraft.minutes,
      });
    },
    onSuccess: (created) => {
      const draft = pauseDraft;
      setPauseDraft(null);
      onNotice(t("integrations.center.merchant.pause.paused"));
      // O 201 do parceiro E a confirmacao: a pausa existe. A lista dele so
      // conta a mesma historia ~5-6s depois.
      if (created?.id && draft) {
        const startedAt = Date.now();
        patchInterruptions((current) =>
          current.some((pause) => pause.id === created.id)
            ? current
            : [
                ...current,
                {
                  id: created.id,
                  description: draft.reason.trim(),
                  start: new Date(startedAt).toISOString(),
                  // 99Food: a loja fica fechada ate reabrir, sem hora para acabar.
                  end: ninetyNineFood
                    ? null
                    : new Date(
                    startedAt + draft.minutes * 60_000,
                  ).toISOString(),
                },
              ],
        );
      }
      setNow(Date.now());
      scheduleMerchantReconcile();
    },
    onError: (value: unknown) => {
      // DOIS 409 DIFERENTES, e confundi-los mente para o operador.
      //
      // Ate 16/08/2026 qualquer 409 daqui virava "pausa sobreposta". Agora a
      // API tambem responde 409 quando NAO deu para confirmar a pausa
      // (timeout, ou 2xx sem id): dizer "ja existe uma pausa" nesse caso manda
      // o dono procurar uma pausa que talvez nem exista — e, pior, sugere que
      // nada foi criado, que e exatamente o que nao se sabe. O codigo do corpo
      // decide; sem codigo, cai no texto de sobreposicao de antes.
      if (value instanceof ApiError && value.status === 409) {
        const code =
          value.payload &&
          typeof value.payload === "object" &&
          "code" in value.payload
            ? String((value.payload as { code: unknown }).code)
            : null;
        onError(
          new ApiError(
            code === "CHANNEL_MERCHANT_PAUSE_UNCONFIRMED"
              ? t("integrations.center.merchant.pause.unconfirmed")
              : t("integrations.center.merchant.pause.overlap"),
            value.status,
            value.payload,
          ),
        );
        return;
      }
      onError(value);
    },
  });

  const reopen = useMutation({
    mutationFn: (interruptionId: string) =>
      api.deleteMerchantInterruption(
        token,
        connection.publicId,
        interruptionId,
      ),
    onSuccess: (result, interruptionId) => {
      // `removed:false` = o iFood respondeu 404: a pausa ja nao existia e
      // NINGUEM reabriu nada. Dizer "Loja reaberta" aqui e confirmar uma
      // acao que nao aconteceu.
      onNotice(
        t(
          result?.removed === false
            ? "integrations.center.merchant.pause.alreadyGone"
            : "integrations.center.merchant.pause.reopened",
        ),
      );
      patchInterruptions((current) =>
        current.filter((pause) => pause.id !== interruptionId),
      );
      setNow(Date.now());
      scheduleMerchantReconcile();
    },
    onError,
  });

  const saveHours = useMutation({
    mutationFn: (shifts: OpeningHoursShift[]) =>
      api.saveMerchantOpeningHours(token, connection.publicId, {
        shifts,
        // Sem o baseline o servidor nao tem como saber que esta tela editou
        // uma semana que ja nao existe mais no parceiro.
        ...(weekBaseline ? { baseline: weekBaseline } : {}),
      }),
    onSuccess: (_result, shifts) => {
      setWeekTouched(false);
      setHoursStale(false);
      // O que acabou de ser gravado passa a ser o baseline: sem isso a
      // releitura seguinte pareceria "mudou por fora" e travaria o salvar.
      setWeekBaseline(shifts);
      onNotice(t("integrations.center.merchant.hours.saved"));
      void queryClient.invalidateQueries({ queryKey: hoursKey });
      forceStatusRef.current = true;
      void queryClient.invalidateQueries({ queryKey: statusKey });
    },
    onError: (value: unknown) => {
      // 409 = alguem mudou o horario no meio (Portal do Parceiro, outra aba).
      if (value instanceof ApiError && value.status === 409) {
        setHoursStale(true);
        void queryClient.invalidateQueries({ queryKey: hoursKey });
        setHoursProblem(t("integrations.center.merchant.hours.staleError"));
        return;
      }
      onError(value);
    },
  });

  // PATCH mesclado: mandar SO a chave do aceite nao apaga merchantId nem as
  // taxas (mesma prova do painel de taxas).
  const autoAccept = connection.config?.autoAcceptOrders === true;
  const toggleAutoAccept = useMutation({
    mutationFn: (next: boolean) =>
      api.updateIntegrationConnection(token, connection.publicId, {
        config: { autoAcceptOrders: next },
      }),
    onSuccess: (updated, next) => {
      queryClient.setQueryData<IntegrationConnection[]>(
        ["integrations", "connections"],
        (current) =>
          current?.map((item) =>
            item.publicId === updated.publicId ? { ...item, ...updated } : item,
          ),
      );
      onNotice(
        next
          ? t("integrations.center.merchant.autoAccept.enabled")
          : t("integrations.center.merchant.autoAccept.disabled"),
      );
    },
    onError,
  });

  function editShift(
    day: OpeningHoursDayOfWeek,
    index: number,
    patch: Partial<{ start: string; duration: string }>,
  ) {
    setWeek((current) => {
      if (!current) return current;
      return {
        ...current,
        [day]: current[day].map((shift, position) =>
          position === index ? { ...shift, ...patch } : shift,
        ),
      };
    });
    setWeekTouched(true);
    setHoursProblem(null);
  }

  function submitHours() {
    if (!week) return;
    const built = buildWeekOpeningHours(week);
    if (!built.ok) {
      setHoursProblem(
        t(
          built.problem === "overlap"
            ? "integrations.center.merchant.hours.overlapError"
            : "integrations.center.merchant.hours.invalidError",
          {
            day: t(
              `integrations.center.merchant.days.${built.day.toLowerCase()}`,
            ),
          },
        ),
      );
      return;
    }
    setHoursProblem(null);
    saveHours.mutate(built.shifts);
  }

  const statusUnavailable = merchantUnavailableReason(status.data);
  const profileUnavailable = merchantUnavailableReason(profile.data);
  // Perfil LEGIVEL = a resposta nao degradou inteira. O detalhe pode estar
  // ausente (`merchant: null` com motivo) enquanto a lista respondeu — e essa
  // combinacao e a pista de merchantId errado, entao os dois sao mostrados.
  const profileData =
    profile.data && profileUnavailable === null
      ? (profile.data as MerchantProfile)
      : null;
  const merchantDetails = profileData?.merchant ?? null;
  const merchantAddressLines = formatMerchantAddress(
    merchantDetails?.address ?? null,
  );
  // A lista do parceiro NAO e "pausas ativas": pausa encerrada continua nela
  // por horas (medido ~1h45). Sem este filtro o painel anunciava loja pausada,
  // com botao "Reabrir agora", enquanto a loja vendia — e o clique caia num
  // 404 que o adapter trata como sucesso, entao a tela dizia "Loja reaberta"
  // e a linha ficava la para sempre.
  const interruptionList = (
    Array.isArray(interruptions.data) ? interruptions.data : []
  ).filter((pause) => !isPauseOver(pause, now));
  const activePause =
    interruptionList.find((pause) => isPauseActiveNow(pause, now)) ?? null;
  const interruptionsUnavailable = merchantUnavailableReason(
    interruptions.data,
  );
  const hoursUnavailable = merchantUnavailableReason(hours.data);
  // Fechamento por PENALIDADE vem do STATUS, por operacao — a lista de pausas
  // nunca traz `reopenable` (o adapter monta id/description/start/end). E so
  // vale em estado fechado: na loja aberta o parceiro manda `false` do mesmo
  // jeito, e tratar isso como penalidade inventaria um alarme inexistente.
  const partnerLocked =
    Array.isArray(status.data) &&
    status.data.some(
      (operation) =>
        operation.reopenable === false &&
        (operation.state === "CLOSED" || operation.state === "ERROR"),
    );

  return (
    <section
      className="integration-subpanel integration-merchant"
      aria-labelledby="integration-merchant-title"
    >
      <header>
        <div>
          <h3 id="integration-merchant-title">
            {t("integrations.center.merchant.title")}
          </h3>
          <span>{t("integrations.center.merchant.subtitle")}</span>
        </div>
        <span className="integration-merchant-brand">
          {t("integrations.center.merchant.brand")}
        </span>
      </header>

      {/* ---------------------------------------------------- cadastro */}
      {/* Checklist Merchant do iFood, item 1: GET /merchants (lista) e GET
          /merchants/{id} (detalhe) demonstrados pela UI. Shapes da doc
          publica, ainda NAO confirmados por sonda: so o que veio aparece. */}
      {/* 99Food: o cadastro e a lista de lojas sao do iFood. */}
      {!ninetyNineFood && (
      <div
        className="integration-merchant-profile"
        aria-label={t("integrations.center.merchant.profile.aria")}
      >
        <div className="integration-merchant-blockhead">
          <Store size={14} aria-hidden="true" />
          <strong>{t("integrations.center.merchant.profile.title")}</strong>
          <button
            type="button"
            className="cust-ghost"
            onClick={refreshProfile}
            disabled={profile.isFetching}
          >
            <RefreshCcw size={13} aria-hidden="true" />
            {profile.isFetching
              ? t("integrations.center.merchant.profile.refreshing")
              : t("integrations.center.merchant.profile.refresh")}
          </button>
        </div>

        {profile.isLoading ? (
          <p role="status">
            {t("integrations.center.merchant.profile.loading")}
          </p>
        ) : profile.isError || profileUnavailable !== null ? (
          <div className="integration-merchant-unavailable" role="alert">
            <AlertTriangle size={14} />
            <span>
              {t("integrations.center.merchant.profile.failed", {
                reason: profileUnavailable
                  ? merchantProfileReasonLabel(t, profileUnavailable)
                  : operatorErrorMessage(
                      profile.error,
                      t,
                      t("integrations.center.merchant.unavailable"),
                    ),
              })}
            </span>
            <button className="cust-ghost" onClick={refreshProfile}>
              {t("integrations.center.retry")}
            </button>
          </div>
        ) : profileData ? (
          <>
            {merchantDetails ? (
              <dl className="integration-merchant-profile-fields">
                <div>
                  <dt>{t("integrations.center.merchant.profile.name")}</dt>
                  <dd>
                    {merchantDetails.name ??
                      t("integrations.center.merchant.profile.notInformed")}
                  </dd>
                </div>
                <div>
                  <dt>
                    {t("integrations.center.merchant.profile.corporateName")}
                  </dt>
                  <dd>
                    {merchantDetails.corporateName ??
                      t("integrations.center.merchant.profile.notInformed")}
                  </dd>
                </div>
                <div>
                  <dt>
                    {t("integrations.center.merchant.profile.merchantId")}
                  </dt>
                  <dd>
                    <code>{merchantDetails.id}</code>
                  </dd>
                </div>
                {merchantDetails.description && (
                  <div>
                    <dt>
                      {t("integrations.center.merchant.profile.description")}
                    </dt>
                    <dd>{merchantDetails.description}</dd>
                  </div>
                )}
                {merchantDetails.averageTicketCents !== undefined && (
                  <div>
                    <dt>
                      {t("integrations.center.merchant.profile.averageTicket")}
                    </dt>
                    <dd>
                      {formatBranchCurrency(merchantDetails.averageTicketCents)}
                    </dd>
                  </div>
                )}
                {merchantDetails.exclusive !== undefined && (
                  <div>
                    <dt>
                      {t("integrations.center.merchant.profile.exclusive")}
                    </dt>
                    <dd>
                      {t(
                        `integrations.center.merchant.profile.${merchantDetails.exclusive ? "yes" : "no"}`,
                      )}
                    </dd>
                  </div>
                )}
                {merchantDetails.createdAt && (
                  <div>
                    <dt>
                      {t("integrations.center.merchant.profile.createdAt")}
                    </dt>
                    <dd>
                      <time dateTime={merchantDetails.createdAt}>
                        {formatDateTime(merchantDetails.createdAt)}
                      </time>
                    </dd>
                  </div>
                )}
                {(merchantDetails.type || merchantDetails.status) && (
                  <div>
                    <dt>{t("integrations.center.merchant.profile.kind")}</dt>
                    <dd>
                      {[merchantDetails.type, merchantDetails.status]
                        .filter(Boolean)
                        .join(" · ")}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>
                    {t("integrations.center.merchant.profile.operations")}
                  </dt>
                  <dd>
                    {merchantDetails.operations.length === 0 ? (
                      t("integrations.center.merchant.profile.operationsEmpty")
                    ) : (
                      <ul className="integration-merchant-profile-operations">
                        {merchantDetails.operations.map((operation) => (
                          <li
                            key={`${operation.name}:${operation.salesChannels.join(",")}`}
                          >
                            {/* Conhecida vira "Entrega"/"Retirada"/"Salao";
                                desconhecida sai CRUA — inventar rotulo
                                esconderia uma operacao nova do parceiro. */}
                            <span className="integration-merchant-chip is-ok">
                              {merchantOperationLabel(t, operation.name)}
                            </span>
                            {operation.salesChannelAvailability?.length ? (
                              <small>
                                {operation.salesChannelAvailability
                                  .map(
                                    (channel) =>
                                      `${channel.name}: ${t(`integrations.center.merchant.profile.${channel.enabled === true ? "enabled" : channel.enabled === false ? "disabled" : "notInformed"}`)}`,
                                  )
                                  .join(", ")}
                              </small>
                            ) : (
                              operation.salesChannels.length > 0 && (
                                <small>
                                  {operation.salesChannels.join(", ")}
                                </small>
                              )
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{t("integrations.center.merchant.profile.address")}</dt>
                  <dd>
                    {merchantAddressLines.length === 0
                      ? t("integrations.center.merchant.profile.addressEmpty")
                      : merchantAddressLines.map((line) => (
                          <span
                            key={line}
                            className="integration-merchant-profile-addressline"
                          >
                            {line}
                          </span>
                        ))}
                  </dd>
                </div>
                {merchantDetails.address?.latitude != null &&
                  merchantDetails.address.longitude != null && (
                    <div>
                      <dt>
                        {t("integrations.center.merchant.profile.coordinates")}
                      </dt>
                      <dd>
                        {merchantDetails.address.latitude},{" "}
                        {merchantDetails.address.longitude}
                      </dd>
                    </div>
                  )}
              </dl>
            ) : (
              // Detalhe falhou mas a lista abaixo respondeu: o 404 aqui e
              // merchantId errado na conexao, e a lista e a pista para acertar.
              <div className="integration-merchant-unavailable" role="alert">
                <AlertTriangle size={14} />
                <span>
                  {t("integrations.center.merchant.profile.failed", {
                    reason: merchantProfileReasonLabel(
                      t,
                      profileData.merchantReason ?? "PROVIDER_ERROR",
                    ),
                  })}
                </span>
              </div>
            )}

            <div className="integration-merchant-profile-listing">
              <strong>
                {t("integrations.center.merchant.profile.listed")}
              </strong>
              <small>
                {t("integrations.center.merchant.profile.listedHint", {
                  page: profileData.listedPage.page,
                  size: profileData.listedPage.size,
                  count: profileData.listedMerchants.length,
                })}
              </small>
              {/* Criterio do checklist Merchant (29/08/2026): `GET
                  /merchants?page=1&size=10` devolve no MAXIMO 10 lojas. O
                  numero escolhido aqui viaja como `?size=` e volta ecoado na
                  linha acima (`listedPage`), que e o que torna o criterio
                  demonstravel sem curl. O teto de verdade e do servidor. */}
              <div
                className="integration-merchant-pagesize"
                role="group"
                aria-label={t(
                  "integrations.center.merchant.profile.pageSizeLabel",
                )}
              >
                <span>
                  {t("integrations.center.merchant.profile.pageSizeLabel")}
                </span>
                {MERCHANT_LIST_SIZES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    className={listSize === size ? "is-active" : undefined}
                    aria-pressed={listSize === size}
                    disabled={profile.isFetching}
                    onClick={() => {
                      setListPage(1);
                      setListSize(size);
                    }}
                  >
                    {size}
                  </button>
                ))}
              </div>
              {profileData.listedMerchantsReason !== null ? (
                <p role="alert">
                  {t("integrations.center.merchant.profile.listedFailed", {
                    reason: merchantProfileReasonLabel(
                      t,
                      profileData.listedMerchantsReason,
                    ),
                  })}
                </p>
              ) : profileData.listedMerchants.length === 0 ? (
                <p>{t("integrations.center.merchant.profile.listedEmpty")}</p>
              ) : (
                <ul>
                  {profileData.listedMerchants.map((listing) => (
                    <li
                      key={listing.id}
                      className={
                        merchantDetails && listing.id === merchantDetails.id
                          ? "is-linked"
                          : undefined
                      }
                    >
                      <code>{listing.id}</code>
                      <span>
                        {listing.name ??
                          t("integrations.center.merchant.profile.notInformed")}
                      </span>
                      {listing.corporateName && (
                        <small>{listing.corporateName}</small>
                      )}
                      {merchantDetails && listing.id === merchantDetails.id && (
                        <em>
                          {t("integrations.center.merchant.profile.linked")}
                        </em>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <small className="integration-merchant-profile-fetchedat">
              {t("integrations.center.merchant.profile.fetchedAt", {
                time: formatDateTime(profileData.fetchedAt),
              })}
            </small>
          </>
        ) : null}
        <nav
          className="integration-merchant-pagesize"
          aria-label={t("integrations.center.merchant.profile.paginationLabel")}
        >
          <button
            type="button"
            disabled={profile.isFetching || listPage <= 1}
            onClick={() => setListPage((page) => Math.max(1, page - 1))}
          >
            {t("integrations.center.merchant.profile.previousPage")}
          </button>
          <span role="status" aria-live="polite">
            {t("integrations.center.merchant.profile.pageLabel", {
              page: listPage,
            })}
          </span>
          <button
            type="button"
            disabled={
              profile.isFetching ||
              profile.isError ||
              !profileData ||
              profileData.listedMerchantsReason !== null ||
              profileData.listedMerchants.length < listSize ||
              listPage >= Number.MAX_SAFE_INTEGER
            }
            onClick={() => setListPage((page) => page + 1)}
          >
            {t("integrations.center.merchant.profile.nextPage")}
          </button>
        </nav>
      </div>
      )}

      {/* ------------------------------------------------------ status */}
      <div
        className="integration-merchant-status"
        aria-label={t("integrations.center.merchant.statusAria")}
      >
        {/* O unico dos cinco blocos que nao tinha titulo VISIVEL: o
            `aria-label` respondia ao leitor de tela e nada respondia a quem
            olha. Na tela da homologacao esta lista aparecia solta debaixo do
            cadastro, sem dizer do que ela e o estado. Mesma chave do
            `aria-label` — nenhum texto novo entra por aqui. */}
        <div className="integration-merchant-blockhead">
          <CircleDot size={14} aria-hidden="true" />
          <strong>{t("integrations.center.merchant.statusAria")}</strong>
        </div>
        {status.isLoading ? (
          <p role="status">{t("integrations.center.merchant.loading")}</p>
        ) : status.isError || statusUnavailable !== null ? (
          <div className="integration-merchant-unavailable" role="alert">
            <AlertTriangle size={14} />
            <span>
              {statusUnavailable
                ? t("integrations.center.merchant.unavailableWithReason", {
                    reason: statusUnavailable,
                  })
                : t("integrations.center.merchant.unavailable")}
            </span>
            <button className="cust-ghost" onClick={retryStatus}>
              {t("integrations.center.retry")}
            </button>
          </div>
        ) : (status.data as MerchantStatus[]).length === 0 ? (
          <p>{t("integrations.center.merchant.statusEmpty")}</p>
        ) : (
          <ul className="integration-merchant-operations">
            {(status.data as MerchantStatus[]).map((operation) => (
              <li
                key={`${operation.operation}:${operation.salesChannel ?? ""}`}
              >
                <div className="integration-merchant-opline">
                  <strong>
                    {merchantOperationLabel(t, operation.operation)}
                  </strong>
                  {operation.salesChannel && (
                    <small>{operation.salesChannel}</small>
                  )}
                  <span
                    className={`integration-merchant-chip ${merchantStateTone(operation.state)}`}
                  >
                    {merchantStateLabel(t, operation.state)}
                  </span>
                </div>
                {/* Criterio do checklist Merchant (29/08/2026): o `available`
                    do GET /merchants/{id}/status e a unica resposta direta a
                    "da para pedir agora?", e o iFood a manda POR OPERACAO —
                    a loja pode aceitar entrega e ja ter fechado a retirada.
                    Linha propria, e nao mais um chip na fila, para o analista
                    ler a frase inteira sem decodificar cor. */}
                <p
                  className={`integration-merchant-availability ${merchantAvailableTone(operation.available)}`}
                >
                  {operation.available === true ? (
                    <Check size={12} aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={12} aria-hidden="true" />
                  )}
                  <span>{merchantAvailableLabel(t, operation.available)}</span>
                </p>
                {(operation.validations ?? []).length > 0 && (
                  <ul className="integration-merchant-validations">
                    {(operation.validations ?? []).map((validation) => (
                      <li
                        key={validation.id}
                        className={
                          validation.state === "OK" ? "is-ok" : "is-off"
                        }
                      >
                        {validation.state === "OK" ? (
                          <Check size={12} aria-hidden="true" />
                        ) : (
                          <AlertTriangle size={12} aria-hidden="true" />
                        )}
                        <span>{merchantValidationLabel(t, validation)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ----------------------- autorizacao da loja (99Food) */}
      {ninetyNineFood && (
        <div className="integration-merchant-pause">
          <div className="integration-merchant-blockhead">
            <strong>
              {t("integrations.center.merchant.storeAuthorization.title")}
            </strong>
          </div>
          <p className="integration-merchant-nopause">
            {t("integrations.center.merchant.storeAuthorization.hint")}
          </p>
          {/* O codigo desta loja no MaWall (AppShopID). Se a autorizacao pelo
              link nao ligar a loja, ele vincula pelo portal da 99Food. */}
          {connection.config?.merchantId && (
            <p className="integration-merchant-nopause">
              {t("integrations.center.merchant.storeAuthorization.appShopId", {
                id: connection.config.merchantId,
              })}
            </p>
          )}
          {authorizationLink.data?.url && (
            <p>
              <a
                href={authorizationLink.data.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("integrations.center.merchant.storeAuthorization.open")}
              </a>{" "}
              <button
                type="button"
                className="cust-ghost"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(authorizationLink.data?.url ?? "")
                    .then(() =>
                      onNotice(
                        t("integrations.center.merchant.storeAuthorization.copied"),
                      ),
                    );
                }}
              >
                {t("integrations.center.merchant.storeAuthorization.copy")}
              </button>
            </p>
          )}
          <div className="integration-merchant-pause-actions">
            <button
              type="button"
              className="cust-primary"
              onClick={() => authorizationLink.mutate()}
              disabled={authorizationLink.isPending}
            >
              {authorizationLink.isPending
                ? t("integrations.center.merchant.storeAuthorization.generating")
                : t("integrations.center.merchant.storeAuthorization.generate")}
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------ cardapio (99Food) */}
      {ninetyNineFood && (
        <div className="integration-merchant-pause">
          <div className="integration-merchant-blockhead">
            <strong>{t("integrations.center.merchant.menuUpload.title")}</strong>
          </div>
          <p className="integration-merchant-nopause">
            {t("integrations.center.merchant.menuUpload.hint")}
          </p>
          {menuPreview.data && (
            <>
              <p>
                {t("integrations.center.merchant.menuUpload.preview", {
                  items: menuPreview.data.items,
                  categories: menuPreview.data.categories,
                })}
              </p>
              {menuPreview.data.skipped.length > 0 && (
                <>
                  <p>
                    {t("integrations.center.merchant.menuUpload.skipped", {
                      count: menuPreview.data.skipped.length,
                    })}
                  </p>
                  <ul className="integration-merchant-validations">
                    {menuPreview.data.skipped.slice(0, 20).map((entry) => (
                      <li key={entry.productId} className="is-off">
                        <span>
                          {entry.name} — {entry.reason}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
          {menuTask.data && (
            <p role="status">
              {t(
                `integrations.center.merchant.menuUpload.status${menuTask.data.status ?? 0}`,
                { message: menuTask.data.message ?? "" },
              )}
            </p>
          )}
          <div className="integration-merchant-pause-actions">
            <button
              type="button"
              className="cust-primary"
              onClick={() => uploadMenu.mutate()}
              disabled={
                uploadMenu.isPending ||
                !menuPreview.data ||
                menuPreview.data.items === 0
              }
            >
              {uploadMenu.isPending
                ? t("integrations.center.merchant.menuUpload.sending")
                : t("integrations.center.merchant.menuUpload.send")}
            </button>
          </div>
        </div>
      )}

      {/* --------------------------- pedidos do cliente (99Food) */}
      {ninetyNineFood && (
        <div className="integration-merchant-pause">
          <div className="integration-merchant-blockhead">
            <strong>
              {t("integrations.center.merchant.customerRequests.title")}
            </strong>
          </div>
          <p className="integration-merchant-nopause">
            {t("integrations.center.merchant.customerRequests.hint")}
          </p>
          {(["cancel", "refund"] as const).map((kind) => (
            <label key={kind}>
              <input
                type="checkbox"
                checked={customerRequests[kind]}
                onChange={(event) =>
                  setCustomerRequests({
                    ...customerRequests,
                    [kind]: event.target.checked,
                  })
                }
              />{" "}
              {t(`integrations.center.merchant.customerRequests.${kind}`)}
            </label>
          ))}
          <div className="integration-merchant-pause-actions">
            <button
              type="button"
              className="cust-primary"
              onClick={() => saveCustomerRequests.mutate()}
              disabled={saveCustomerRequests.isPending}
            >
              {saveCustomerRequests.isPending
                ? t("integrations.center.merchant.customerRequests.saving")
                : t("integrations.center.merchant.customerRequests.save")}
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------- pausa */}
      <div className="integration-merchant-pause">
        <div className="integration-merchant-blockhead">
          <Pause size={14} aria-hidden="true" />
          <strong>{t("integrations.center.merchant.pause.title")}</strong>
          {!pauseDraft && (
            <button
              className="cust-ghost"
              onClick={() => setPauseDraft({ minutes: 60, reason: "" })}
            >
              {t("integrations.center.merchant.pause.cta")}
            </button>
          )}
        </div>

        {pauseDraft && (
          <div className="integration-merchant-pause-form">
            {ninetyNineFood ? (
              <p className="integration-merchant-nopause">
                {t("integrations.center.merchant.pause.untilReopened")}
              </p>
            ) : (
              <>
            <span>{t("integrations.center.merchant.pause.presetLabel")}</span>
            <div
              className="integration-merchant-presets"
              role="group"
              aria-label={t("integrations.center.merchant.pause.presetLabel")}
            >
              {MERCHANT_PAUSE_PRESETS.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  className={
                    pauseDraft.minutes === minutes ? "is-active" : undefined
                  }
                  aria-pressed={pauseDraft.minutes === minutes}
                  onClick={() => setPauseDraft({ ...pauseDraft, minutes })}
                >
                  {t(`integrations.center.merchant.pause.preset${minutes}`)}
                </button>
              ))}
            </div>
              </>
            )}
            <label htmlFor="integration-merchant-pause-reason">
              {t("integrations.center.merchant.pause.reasonLabel")}
              <input
                id="integration-merchant-pause-reason"
                value={pauseDraft.reason}
                maxLength={255}
                placeholder={t(
                  "integrations.center.merchant.pause.reasonPlaceholder",
                )}
                onChange={(event) =>
                  setPauseDraft({ ...pauseDraft, reason: event.target.value })
                }
              />
            </label>
            <div className="integration-merchant-pause-actions">
              <button
                type="button"
                className="cust-ghost"
                onClick={() => setPauseDraft(null)}
                disabled={createPause.isPending}
              >
                {t("integrations.center.cancel")}
              </button>
              {/* Motivo OBRIGATORIO (3..255): pausa sem motivo e
                  indistinguivel de erro quando alguem investigar por que a
                  loja fechou no meio do almoco. */}
              <button
                type="button"
                className="cust-danger"
                onClick={() => createPause.mutate()}
                disabled={
                  createPause.isPending || pauseDraft.reason.trim().length < 3
                }
              >
                {createPause.isPending
                  ? t("integrations.center.merchant.pause.pausing")
                  : t("integrations.center.merchant.pause.confirm")}
              </button>
            </div>
          </div>
        )}

        {/* "A loja esta pausada AGORA?" se responde da LISTA (start <= agora
            < end), nunca do status: com pausa ativa criada por nos, o status
            do parceiro ficou 102s seguidos dizendo "Loja aberta". */}
        {activePause && (
          <p className="integration-merchant-pausednow" role="status">
            <Pause size={13} aria-hidden="true" />
            {t("integrations.center.merchant.pause.activeNow", {
              end: formatDateTime(activePause.end),
            })}
          </p>
        )}
        {partnerLocked && (
          <p className="integration-merchant-penalty" role="alert">
            <AlertTriangle size={13} aria-hidden="true" />
            {t("integrations.center.merchant.pause.notReopenable")}
          </p>
        )}

        {/* A ORDEM importa: carregando e falha vem ANTES de "nenhuma pausa
            ativa", porque essa frase e uma AFIRMACAO — "a loja esta vendendo"
            — e nao o vazio da lista. Sem estes dois ramos, um 401 de token
            expirado, um 404 de conexao recriada ou um 5xx deixavam
            `interruptions.data` undefined, `interruptionList` caia para []
            e o painel garantia que nao havia pausa nenhuma para uma loja
            parada ha duas horas — sem a faixa "Loja pausada agora" e sem o
            botao "Reabrir agora". Os blocos vizinhos (status e horarios) ja
            tratavam isso; so este ficou sem. */}
        {interruptions.isLoading ? (
          <p className="integration-merchant-nopause" role="status">
            {t("integrations.center.merchant.loading")}
          </p>
        ) : interruptions.isError ? (
          <div className="integration-merchant-unavailable" role="alert">
            <AlertTriangle size={14} />
            <span>{t("integrations.center.merchant.pause.listFailed")}</span>
            <button
              className="cust-ghost"
              onClick={() => void interruptions.refetch()}
            >
              {t("integrations.center.retry")}
            </button>
          </div>
        ) : interruptionsUnavailable !== null ? (
          <p className="integration-merchant-nopause" role="status">
            {t("integrations.center.merchant.pause.listUnavailable")}
          </p>
        ) : interruptionList.length === 0 ? (
          <p className="integration-merchant-nopause">
            {t("integrations.center.merchant.pause.none")}
          </p>
        ) : (
          <ul className="integration-merchant-interruptions">
            {interruptionList.map((pause) => (
              <li key={pause.id}>
                <span>
                  <strong>
                    {pause.description ||
                      t("integrations.center.merchant.pause.noReason")}
                  </strong>
                  <small>
                    {t("integrations.center.merchant.pause.window", {
                      start: formatDateTime(pause.start),
                      end: formatDateTime(pause.end),
                    })}
                  </small>
                </span>
                {/* Fechada por penalidade: oferecer "Reabrir agora" seria um
                    clique que sempre falha, com erro generico. */}
                {pause.reopenable !== false && !partnerLocked && (
                  <button
                    className="cust-primary"
                    onClick={() => reopen.mutate(pause.id)}
                    disabled={reopen.isPending}
                  >
                    {reopen.isPending
                      ? t("integrations.center.merchant.pause.reopening")
                      : t("integrations.center.merchant.pause.reopen")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ----------------------------------------------------- horarios */}
      {/* 99Food: sem horario por esta API (fica no portal dela). */}
      {!ninetyNineFood && (
      <div className="integration-merchant-hours">
        <div className="integration-merchant-blockhead">
          <Clock size={14} aria-hidden="true" />
          <strong>{t("integrations.center.merchant.hours.title")}</strong>
        </div>
        <p className="integration-merchant-hours-warning" role="note">
          <AlertTriangle size={13} aria-hidden="true" />
          {t("integrations.center.merchant.hours.closedWarning")}
        </p>
        {hours.isLoading ? (
          <p role="status">{t("integrations.center.merchant.loading")}</p>
        ) : hours.isError || hoursUnavailable !== null ? (
          <div className="integration-merchant-unavailable" role="alert">
            <AlertTriangle size={14} />
            <span>
              {hoursUnavailable
                ? t("integrations.center.merchant.unavailableWithReason", {
                    reason: hoursUnavailable,
                  })
                : t("integrations.center.merchant.unavailable")}
            </span>
            <button className="cust-ghost" onClick={() => hours.refetch()}>
              {t("integrations.center.retry")}
            </button>
          </div>
        ) : week ? (
          <>
            {/* Horario trocado por fora com edicao aberta: gravar o rascunho
                velho FECHA o dia que o outro acabou de criar. */}
            {hoursStale && (
              <div className="integration-merchant-unavailable" role="alert">
                <AlertTriangle size={14} />
                <span>
                  {t("integrations.center.merchant.hours.staleWarning")}
                </span>
                <button className="cust-ghost" onClick={reloadHoursFromPartner}>
                  {t("integrations.center.merchant.hours.reload")}
                </button>
              </div>
            )}
            <ul className="integration-merchant-week">
              {WEEK_DAYS.map((day) => (
                <li key={day}>
                  <div className="integration-merchant-dayline">
                    <strong>
                      {t(
                        `integrations.center.merchant.days.${day.toLowerCase()}`,
                      )}
                    </strong>
                    {week[day].length === 0 && (
                      <em>
                        {t("integrations.center.merchant.hours.closedDay")}
                      </em>
                    )}
                    <button
                      type="button"
                      className="cust-ghost"
                      onClick={() => {
                        setWeek((current) =>
                          current
                            ? {
                                ...current,
                                [day]: [
                                  ...current[day],
                                  { start: "11:00", duration: "240" },
                                ],
                              }
                            : current,
                        );
                        setWeekTouched(true);
                        setHoursProblem(null);
                      }}
                    >
                      <Plus size={13} aria-hidden="true" />{" "}
                      {t("integrations.center.merchant.hours.addShift")}
                    </button>
                  </div>
                  {week[day].map((shift, index) => (
                    <div
                      className="integration-merchant-shift"
                      key={`${day}-${index}`}
                    >
                      <label>
                        {t("integrations.center.merchant.hours.start")}
                        <input
                          type="time"
                          value={shift.start}
                          onChange={(event) =>
                            editShift(day, index, {
                              start: event.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        {t("integrations.center.merchant.hours.duration")}
                        <input
                          inputMode="numeric"
                          value={shift.duration}
                          maxLength={4}
                          onChange={(event) =>
                            editShift(day, index, {
                              duration: event.target.value,
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        aria-label={t(
                          "integrations.center.merchant.hours.removeShift",
                        )}
                        onClick={() => {
                          setWeek((current) =>
                            current
                              ? {
                                  ...current,
                                  [day]: current[day].filter(
                                    (_, position) => position !== index,
                                  ),
                                }
                              : current,
                          );
                          setWeekTouched(true);
                          setHoursProblem(null);
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </li>
              ))}
            </ul>
            {hoursProblem && (
              <small className="wizard-field-error" role="alert">
                {hoursProblem}
              </small>
            )}
            <div className="integration-fees-actions">
              <button
                className="cust-primary"
                onClick={submitHours}
                disabled={saveHours.isPending || !weekTouched || hoursStale}
              >
                {saveHours.isPending
                  ? t("integrations.center.merchant.hours.saving")
                  : t("integrations.center.merchant.hours.save")}
              </button>
            </div>
          </>
        ) : null}
      </div>
      )}

      {/* ------------------------------------------------- aceite auto */}
      <div className="integration-merchant-autoaccept">
        <div className="integration-merchant-blockhead">
          <Zap size={14} aria-hidden="true" />
          <strong>{t("integrations.center.merchant.autoAccept.title")}</strong>
          <label className="integration-merchant-switch">
            <input
              type="checkbox"
              checked={autoAccept}
              disabled={toggleAutoAccept.isPending}
              onChange={(event) =>
                toggleAutoAccept.mutate(event.target.checked)
              }
            />
            <span>
              {autoAccept
                ? t("integrations.center.merchant.autoAccept.on")
                : t("integrations.center.merchant.autoAccept.off")}
            </span>
          </label>
        </div>
        {/* Aviso honesto do SLA: sem confirmacao em 8 minutos o iFood
            cancela sozinho COM penalidade. Recusa automatica nao existe —
            recusar e decisao humana. */}
        <p>{t("integrations.center.merchant.autoAccept.body")}</p>
      </div>
    </section>
  );
}

/**
 * "Uso da API do iFood": o que a politica de uso indevido do parceiro mede
 * nas ultimas 24 h, lido do gravador por conexao (mesclado entre processos).
 *
 * Tres estados honestos, nunca um retrato zerado fingindo saude:
 * `sampled: false` (nenhuma chamada na janela, ou o processo do polling ainda
 * nao espelhou), `mirror.error` (o espelho nao respondeu: o retrato e so
 * deste processo) e o retrato de verdade com as violacoes por tipo.
 */
/**
 * Ordem de LEITURA da tabela (a do backend e formato de fio e nao pode mudar):
 * `token` na frente porque sem ele nada mais acontece, e `opening-hours` junto
 * das outras de loja, ainda que sem limite na tabela do portal.
 */
const IFOOD_MISUSE_FAMILY_ORDER: IfoodEndpointFamily[] = [
  "token",
  "polling",
  "ack",
  "order-detail",
  "confirm",
  "startPreparation",
  "readyToPickup",
  "dispatch",
  "requestCancellation",
  "merchants",
  "merchant-status",
  "interruptions",
  "opening-hours",
  "catalog",
  "financial",
  "other",
];

function IfoodApiUsageCard({
  token,
  connection,
}: {
  token: string;
  connection: IntegrationConnection;
}) {
  const { t } = useTranslation();
  const usage = useQuery({
    queryKey: ["integration-ifood-misuse", connection.publicId],
    queryFn: () => api.fetchIfoodMisuse(token, connection.publicId),
    // A janela e de 24 h, mas a violacao nasce de um polling: reler a cada
    // minuto e o que faz o aviso aparecer antes do bloqueio do parceiro.
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const report = usage.data?.report ?? null;
  const familyName = (family: IfoodEndpointFamily) =>
    t(`integrations.center.misuse.families.names.${family}`);
  const seconds = (ms: number) =>
    t("integrations.center.misuse.stats.seconds", {
      value: formatNumber(ms / 1000, { maximumFractionDigits: 1 }),
    });
  const describe = (violation: IfoodMisuseViolation) => {
    switch (violation.type) {
      case "ERROR_RATE_ENDPOINT":
        return t("integrations.center.misuse.violations.ERROR_RATE_ENDPOINT", {
          rate: violation.ratePct,
          family: familyName(violation.family),
          threshold: violation.thresholdPct,
          errors: violation.errors,
          requests: violation.requests,
        });
      case "ACK_RATIO_LOW":
        return t("integrations.center.misuse.violations.ACK_RATIO_LOW", {
          ratio: violation.ratioPct,
          threshold: violation.thresholdPct,
          acknowledged: violation.acknowledged,
          received: violation.received,
        });
      case "ORDER_DETAIL_OVERREAD":
        return t(
          "integrations.center.misuse.violations.ORDER_DETAIL_OVERREAD",
          {
            orders: violation.orders,
            limit: violation.limit,
            max: violation.maxReads,
          },
        );
      case "POLLING_TOO_FAST":
        return t("integrations.center.misuse.violations.POLLING_TOO_FAST", {
          limit: Math.round(violation.limitMs / 1000),
          count: violation.fastIntervals,
          min: formatNumber(violation.minIntervalMs / 1000, {
            maximumFractionDigits: 1,
          }),
        });
      case "INACTIVITY":
        return t("integrations.center.misuse.violations.INACTIVITY", {
          days: Math.round(violation.limitMs / 86_400_000),
        });
      default:
        return t("integrations.center.misuse.violations.unknown");
    }
  };
  /**
   * A FAIXA DE AVISO, em texto proprio: quem le precisa saber que AINDA esta
   * dentro da politica — a mesma frase de violacao ensinaria a ignorar a lista.
   */
  const describeWarning = (warning: IfoodMisuseWarning) => {
    switch (warning.type) {
      case "ERROR_RATE_NEAR_LIMIT":
        return t("integrations.center.misuse.warnings.ERROR_RATE_NEAR_LIMIT", {
          rate: warning.ratePct,
          family: familyName(warning.family),
          warn: warning.warnThresholdPct,
          threshold: warning.thresholdPct,
          errors: warning.errors,
          requests: warning.requests,
        });
      case "ACK_RATIO_NEAR_LIMIT":
        return t("integrations.center.misuse.warnings.ACK_RATIO_NEAR_LIMIT", {
          ratio: warning.ratioPct,
          warn: warning.warnThresholdPct,
          threshold: warning.thresholdPct,
          acknowledged: warning.acknowledged,
          received: warning.received,
        });
      case "INACTIVITY_NEAR":
        return t("integrations.center.misuse.warnings.INACTIVITY_NEAR", {
          days: Math.round(warning.warnLimitMs / 86_400_000),
          limit: Math.round(warning.limitMs / 86_400_000),
        });
      case "POLLING_FAILURE_STREAK":
        return t("integrations.center.misuse.warnings.POLLING_FAILURE_STREAK", {
          count: warning.consecutiveFailures,
          limit: warning.limit,
        });
      case "TOKEN_REFRESH_FAILING":
        return t("integrations.center.misuse.warnings.TOKEN_REFRESH_FAILING", {
          count: warning.consecutiveFailures,
          requests: warning.requests,
        });
      default:
        return t("integrations.center.misuse.warnings.unknown");
    }
  };
  const application = usage.data?.application ?? null;
  const tone =
    (report && report.violations.length > 0) ||
    (application && application.report.violations.length > 0)
      ? "is-warning"
      : report?.sampled
        ? "is-good"
        : "is-stale";
  const mirrorLabel = report
    ? report.mirror.error
      ? t("integrations.center.misuse.mirrorError", {
          code: report.mirror.error,
        })
      : report.mirror.configured
        ? t("integrations.center.misuse.mirrorProcesses", {
            count: report.mirror.processes,
          })
        : t("integrations.center.misuse.mirrorUnconfigured")
    : null;
  const activeFamilies = report
    ? IFOOD_MISUSE_FAMILY_ORDER.filter(
        (family) =>
          report.families[family].requests > 0 ||
          report.families[family].thresholdPct !== null,
      )
    : [];

  return (
    <section className={`data-health-card ifood-usage-card ${tone}`}>
      <header>
        <Gauge size={18} />
        <strong>{t("integrations.center.misuse.title")}</strong>
        <span>{t("integrations.center.misuse.subtitle")}</span>
      </header>
      {usage.isLoading && <p>{t("integrations.center.misuse.loading")}</p>}
      {usage.isError && (
        <p>
          <AlertTriangle size={14} /> {t("integrations.center.misuse.error")}
        </p>
      )}
      {usage.data && !usage.data.supported && (
        <p>{t("integrations.center.misuse.unsupported")}</p>
      )}
      {report && !report.sampled && (
        <p>{t("integrations.center.misuse.noSample")}</p>
      )}
      {report && report.sampled && (
        <>
          <div>
            <span>
              <strong>{formatNumber(report.totals.requests)}</strong>{" "}
              {t("integrations.center.misuse.stats.requests")}
            </span>
            <span>
              <strong>
                {formatNumber(
                  report.totals.errors4xx + report.totals.errors5xx,
                )}
              </strong>{" "}
              {t("integrations.center.misuse.stats.errors")}
            </span>
            <span>
              <strong>
                {report.ack.ratioPct === null
                  ? t("integrations.center.misuse.stats.notMeasured")
                  : `${formatNumber(report.ack.ratioPct, { maximumFractionDigits: 1 })}%`}
              </strong>{" "}
              {t("integrations.center.misuse.stats.ackRatio")}
            </span>
            <span>
              <strong>
                {report.polling.minIntervalMs === null
                  ? t("integrations.center.misuse.stats.notMeasured")
                  : seconds(report.polling.minIntervalMs)}
              </strong>{" "}
              {t("integrations.center.misuse.stats.pollingMinInterval")}
            </span>
            <span>
              <strong>{formatNumber(report.orderDetail.reads)}</strong>{" "}
              {t("integrations.center.misuse.stats.orderReads")}
            </span>
            <span>
              <strong>{formatNumber(report.orderDetail.overReadOrders)}</strong>{" "}
              {t("integrations.center.misuse.stats.overRead", {
                limit: report.thresholds.orderDetailMaxReads,
              })}
            </span>
            <span>
              <strong>{formatNumber(report.ack.redeliveredEvents)}</strong>{" "}
              {t("integrations.center.misuse.stats.redelivered")}
            </span>
            <span>
              <strong>{formatNumber(report.totals.transportFailures)}</strong>{" "}
              {t("integrations.center.misuse.stats.transportFailures")}
            </span>
            {/* Os dois sinais que o modulo Shipping exige e que nao existiam:
                sequencia de falhas do polling e token que parou de renovar. */}
            <span>
              <strong>
                {formatNumber(report.polling.consecutiveFailures)}
              </strong>{" "}
              {t("integrations.center.misuse.stats.pollingStreak")}
            </span>
            <span>
              <strong>{formatNumber(report.token.failures)}</strong>{" "}
              {t("integrations.center.misuse.stats.tokenFailures")}
            </span>
          </div>
          <small className="ifood-usage-meta">
            {t("integrations.center.misuse.stats.ackDetail", {
              acknowledged: report.ack.eventsAcknowledged,
              received: report.ack.eventsReceived,
            })}
            {" · "}
            {t("integrations.center.misuse.stats.orderReadsDetail", {
              reads: report.orderDetail.reads,
              orders: report.orderDetail.orders,
              max: report.orderDetail.maxReadsPerOrder,
            })}
            {" · "}
            {formatNumber(report.polling.requests)}{" "}
            {t("integrations.center.misuse.stats.pollingRequests")}
            {mirrorLabel ? ` · ${mirrorLabel}` : ""}
            {" · "}
            {t("integrations.center.misuse.observedAt", {
              time: formatDateTime(new Date(report.observedAtMs).toISOString()),
            })}
          </small>

          <h4 className="ifood-usage-heading">
            {t("integrations.center.misuse.violations.heading")}
          </h4>
          {report.violations.length === 0 ? (
            <small className="ifood-usage-meta">
              {t("integrations.center.misuse.violations.none")}
            </small>
          ) : (
            <ul className="ifood-usage-violations">
              {report.violations.map((violation, index) => (
                <li key={`${violation.type}-${index}`}>
                  <AlertTriangle size={14} />
                  <span>{describe(violation)}</span>
                </li>
              ))}
            </ul>
          )}

          {/* A FAIXA DE AVISO. So aparece quando existe: um bloco vazio com
              "nenhum aviso" competiria com as violacoes pela atencao. */}
          {report.warnings.length > 0 && (
            <>
              <h4 className="ifood-usage-heading">
                {t("integrations.center.misuse.warnings.heading")}
              </h4>
              <ul className="ifood-usage-violations is-warning-band">
                {report.warnings.map((warning, index) => (
                  <li key={`${warning.type}-${index}`}>
                    <AlertTriangle size={14} />
                    <span>{describeWarning(warning)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* O TOTAL DO APLICATIVO. O iFood mede por Client ID e o bloqueio de
              nivel III derruba todas as lojas dele: sem este bloco a tela
              ficaria verde no dia em que a conta do parceiro estourasse. */}
          {application && (
            <>
              <h4 className="ifood-usage-heading">
                {t("integrations.center.misuse.application.heading")}
              </h4>
              <small className="ifood-usage-meta">
                {t("integrations.center.misuse.application.shared", {
                  count: application.connections,
                })}
                {" · "}
                {t("integrations.center.misuse.application.requests", {
                  requests: formatNumber(application.report.totals.requests),
                })}
                {" · "}
                {t("integrations.center.misuse.application.ref", {
                  ref: application.ref,
                })}
              </small>
              {application.report.violations.length === 0 ? (
                <small className="ifood-usage-meta">
                  {t("integrations.center.misuse.application.none")}
                </small>
              ) : (
                <ul className="ifood-usage-violations">
                  {application.report.violations.map((violation, index) => (
                    <li key={`app-${violation.type}-${index}`}>
                      <AlertTriangle size={14} />
                      <span>{describe(violation)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <small className="ifood-usage-meta">
                {t("integrations.center.misuse.application.note")}
              </small>
            </>
          )}

          <h4 className="ifood-usage-heading">
            {t("integrations.center.misuse.families.heading")}
          </h4>
          {activeFamilies.length === 0 ? (
            <small className="ifood-usage-meta">
              {t("integrations.center.misuse.families.empty")}
            </small>
          ) : (
            <div className="ifood-usage-table-wrap">
              <table className="ifood-usage-table">
                <thead>
                  <tr>
                    <th>{t("integrations.center.misuse.families.endpoint")}</th>
                    <th>{t("integrations.center.misuse.families.requests")}</th>
                    {/* 400 e 403 tem coluna propria: a politica NOMEIA as duas
                        como infracoes distintas, e "4xx" nao diz qual. */}
                    <th>
                      {t("integrations.center.misuse.families.status400")}
                    </th>
                    <th>
                      {t("integrations.center.misuse.families.status403")}
                    </th>
                    <th>
                      {t("integrations.center.misuse.families.errors4xx")}
                    </th>
                    <th>
                      {t("integrations.center.misuse.families.errors5xx")}
                    </th>
                    <th>{t("integrations.center.misuse.families.rate")}</th>
                    <th>
                      {t("integrations.center.misuse.families.threshold")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {activeFamilies.map((family) => {
                    const stats = report.families[family];
                    return (
                      <tr
                        key={family}
                        className={
                          stats.violated
                            ? "is-violated"
                            : stats.warned
                              ? "is-warned"
                              : undefined
                        }
                      >
                        <td>{familyName(family)}</td>
                        <td>{formatNumber(stats.requests)}</td>
                        <td>{formatNumber(stats.status400)}</td>
                        <td>{formatNumber(stats.status403)}</td>
                        <td>{formatNumber(stats.errors4xx)}</td>
                        <td>{formatNumber(stats.errors5xx)}</td>
                        <td>
                          {stats.errorRatePct === null
                            ? t("integrations.center.misuse.stats.notMeasured")
                            : `${formatNumber(stats.errorRatePct, { maximumFractionDigits: 2 })}%`}
                        </td>
                        <td>
                          {stats.thresholdPct === null
                            ? t(
                                "integrations.center.misuse.families.noThreshold",
                              )
                            : t("integrations.center.misuse.families.limits", {
                                warn: stats.warnThresholdPct ?? "—",
                                threshold: stats.thresholdPct,
                              })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {report.orderDetail.topOrders.length > 0 && (
            <small className="ifood-usage-meta">
              {t("integrations.center.misuse.topOrders")}:{" "}
              {report.orderDetail.topOrders
                .map(
                  (entry) =>
                    `${entry.orderId} (${t("integrations.center.misuse.topOrderReads", { count: entry.reads })})`,
                )
                .join(" · ")}
            </small>
          )}
          <small className="ifood-usage-meta">
            {t("integrations.center.misuse.thresholdsNote")}
          </small>
        </>
      )}
    </section>
  );
}

function DataHealthCard({
  health,
  connection,
}: {
  health: IntegrationDataHealth | null;
  connection: IntegrationConnection;
}) {
  const { t } = useTranslation();
  const stale = isIntegrationDataStale(
    health?.lastSuccessfulSyncAt ?? connection.lastSuccessfulSyncAt,
  );
  const reconciliationStatus =
    health?.reconciliation?.status ?? "NOT_EVALUATED";
  const reconciliationTone =
    reconciliationStatus === "PASSED"
      ? "is-good"
      : reconciliationStatus === "BLOCKED"
        ? "is-warning"
        : "is-stale";
  const reconciliationLabel = t(
    {
      PASSED: "integrations.center.health.reconciliationStatus.passed",
      BLOCKED: "integrations.center.health.reconciliationStatus.blocked",
      STALE: "integrations.center.health.reconciliationStatus.stale",
      NOT_EVALUATED:
        "integrations.center.health.reconciliationStatus.notEvaluated",
    }[reconciliationStatus],
  );
  return (
    <section className={`data-health-card ${reconciliationTone}`}>
      <header>
        <Gauge size={18} />
        <strong>{t("integrations.center.health.title")}</strong>
        <span>
          {health
            ? t("integrations.center.health.canonical")
            : t("integrations.center.health.noSample")}
        </span>
      </header>
      <div>
        <span>
          <strong>{health?.records ?? 0}</strong>{" "}
          {t("integrations.center.health.records")}
        </span>
        <span>
          <strong>{health?.openIssues ?? 0}</strong>{" "}
          {t("integrations.center.health.issues")}
        </span>
        <span>
          <strong>{health?.lastRun?.status ?? "—"}</strong>{" "}
          {t("integrations.center.health.lastSync")}
        </span>
        <span>
          <strong>
            {stale
              ? t("integrations.center.health.yes")
              : t("integrations.center.health.no")}
          </strong>{" "}
          {t("integrations.center.health.staleReading")}
        </span>
        <span>
          <strong>{reconciliationLabel}</strong>{" "}
          {t("integrations.center.health.reconciliation")}
        </span>
      </div>
      {health?.reconciliation &&
        health.reconciliation.status !== "NOT_EVALUATED" && (
          <p>
            {t("integrations.center.health.overallCoverage", {
              coverage: Math.round(health.reconciliation.coverage * 100),
            })}
            {health.reconciliation.fiscalSampleSufficient
              ? t("integrations.center.health.fiscalCoverage", {
                  coverage: Math.round(
                    health.reconciliation.fiscalCoverage * 100,
                  ),
                })
              : t("integrations.center.health.noFiscalSample")}
            {health.reconciliation.baselineComplete
              ? t("integrations.center.health.baselineComplete")
              : t("integrations.center.health.baselineIncomplete")}
          </p>
        )}
      {connection.lastErrorCode && (
        <p>
          <AlertTriangle size={14} /> {connection.lastErrorCode}
        </p>
      )}
      {!health?.lastSuccessfulSyncAt && (
        <p>{t("integrations.center.health.noSuccessfulSync")}</p>
      )}
    </section>
  );
}

function IntegrationOrdersPanel({
  page,
  summary,
  detail,
  selectedOrderId,
  loading,
  error,
  detailLoading,
  window,
  onSelect,
  onRetry,
  onPrevious,
  onNext,
}: {
  page: CursorPage<Order> | undefined;
  summary: OrdersSummary | undefined;
  detail: Order | undefined;
  selectedOrderId: string | null;
  loading: boolean;
  error: boolean;
  detailLoading: boolean;
  window: CursorWindow;
  onSelect: (orderId: string) => void;
  onRetry: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const orders = page?.items ?? [];
  const active = [
    "DRAFT",
    "SENT",
    "IN_PREPARATION",
    "PARTIALLY_READY",
    "READY",
  ].reduce(
    (total, status) =>
      total + (summary?.byStatus[status as Order["status"]] ?? 0),
    0,
  );

  return (
    <section
      className="integration-orders-panel"
      aria-labelledby="integration-orders-title"
    >
      <header>
        <div>
          <strong id="integration-orders-title">
            {t("integrations.center.orders.title")}
          </strong>
          <span>{t("integrations.center.orders.subtitle")}</span>
        </div>
      </header>
      <dl className="integration-orders-summary">
        <div>
          <dt>{t("integrations.center.orders.total")}</dt>
          <dd>{summary?.total ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("integrations.center.orders.active")}</dt>
          <dd>{summary ? active : "—"}</dd>
        </div>
        <div>
          <dt>{t("integrations.center.orders.awaiting")}</dt>
          <dd>{summary?.awaitingChannel ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("integrations.center.orders.late")}</dt>
          <dd>{summary?.lateCount ?? "—"}</dd>
        </div>
      </dl>
      {loading ? (
        <p role="status">{t("integrations.center.orders.loading")}</p>
      ) : error ? (
        <button type="button" className="cust-ghost" onClick={onRetry}>
          {t("integrations.center.orders.reload")}
        </button>
      ) : orders.length === 0 ? (
        <p>{t("integrations.center.orders.empty")}</p>
      ) : (
        <div className="integration-orders-workspace">
          <ol className="integration-order-list">
            {orders.map((order) => (
              <li key={order.id}>
                <button
                  type="button"
                  aria-current={
                    selectedOrderId === order.id ? "true" : undefined
                  }
                  onClick={() => onSelect(order.id)}
                >
                  <span>
                    <strong>{order.code ?? order.id.slice(0, 8)}</strong>
                    <small>
                      {order.customerName ??
                        t("integrations.center.orders.customerUnknown")}
                    </small>
                  </span>
                  <span>
                    <em>{order.status}</em>
                    <small>{formatDateTime(order.createdAt)}</small>
                  </span>
                  <strong>{formatCents(order.totalCents)}</strong>
                </button>
              </li>
            ))}
          </ol>
          {selectedOrderId && (
            <aside className="integration-order-detail" aria-live="polite">
              {detailLoading || !detail ? (
                <p role="status">
                  {t("integrations.center.orders.detailLoading")}
                </p>
              ) : (
                <>
                  <span>{detail.origin ?? "INTERNAL"}</span>
                  <h3>{detail.code ?? detail.id.slice(0, 8)}</h3>
                  <dl>
                    <div>
                      <dt>{t("integrations.center.orders.status")}</dt>
                      <dd>{detail.status}</dd>
                    </div>
                    <div>
                      <dt>{t("integrations.center.orders.total")}</dt>
                      <dd>{formatCents(detail.totalCents)}</dd>
                    </div>
                    <div>
                      <dt>{t("integrations.center.orders.items")}</dt>
                      <dd>{detail.items?.length ?? 0}</dd>
                    </div>
                  </dl>
                </>
              )}
            </aside>
          )}
        </div>
      )}
      <CursorPager
        hasPrevious={window.index > 0}
        hasMore={page?.hasMore ?? false}
        loading={loading}
        asOf={page?.asOf ?? summary?.asOf ?? null}
        onPrevious={onPrevious}
        onNext={onNext}
      />
    </section>
  );
}

type JournalPanelCommon = {
  loading: boolean;
  error: boolean;
  window: CursorWindow;
  onRetry: () => unknown;
  onPrevious: () => void;
  onNext: () => void;
};

type IntegrationJournalPanelProps = JournalPanelCommon &
  (
    | {
        kind: "receipts";
        page: CursorPage<IntegrationInboundReceipt> | undefined;
      }
    | {
        kind: "commands";
        page: CursorPage<IntegrationProviderCommand> | undefined;
      }
  );

function IntegrationJournalPanel(props: IntegrationJournalPanelProps) {
  const { t } = useTranslation();
  const rows =
    props.kind === "receipts"
      ? (props.page?.items ?? []).map((item) => ({
          id: item.id,
          title: item.providerEventId,
          status: item.status,
          at: item.receivedAt,
          meta: `${item.source} · ${item.attempts}`,
        }))
      : (props.page?.items ?? []).map((item) => ({
          id: item.id,
          title: item.type,
          status: item.status,
          at: item.createdAt,
          meta: `${item.externalId ?? item.merchantRef ?? item.id.slice(0, 8)} · ${item.attempts}/${item.maxAttempts}`,
        }));

  return (
    <section className="integration-subpanel integration-journal-panel">
      <header>
        <Database size={16} />
        <div>
          <strong>
            {t(`integrations.center.activity.${props.kind}Title`)}
          </strong>
          <span>{t("integrations.center.activity.filteredJournal")}</span>
        </div>
      </header>
      {props.loading ? (
        <p role="status">{t("integrations.center.activity.loading")}</p>
      ) : props.error ? (
        <button type="button" className="cust-ghost" onClick={props.onRetry}>
          {t("integrations.center.activity.reload")}
        </button>
      ) : rows.length === 0 ? (
        <p>{t("integrations.center.activity.empty")}</p>
      ) : (
        <ol className="integration-journal-list">
          {rows.map((row) => (
            <li key={row.id}>
              <span
                className={`integration-dot is-${row.status.toLowerCase()}`}
              />
              <span>
                <strong>{row.title}</strong>
                <small>{row.meta}</small>
              </span>
              <em>{row.status}</em>
              <time dateTime={row.at}>{formatDateTime(row.at)}</time>
            </li>
          ))}
        </ol>
      )}
      <CursorPager
        hasPrevious={props.window.index > 0}
        hasMore={props.page?.hasMore ?? false}
        loading={props.loading}
        asOf={props.page?.asOf ?? null}
        onPrevious={props.onPrevious}
        onNext={props.onNext}
      />
    </section>
  );
}

function SyncTimeline({
  loading,
  error,
  page,
  window,
  paginated = true,
  onRetry,
  onPrevious,
  onNext,
}: {
  loading: boolean;
  error: boolean;
  page: CursorPage<IntegrationSyncRun> | undefined;
  window: CursorWindow;
  paginated?: boolean;
  onRetry: () => unknown;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const runs = page?.items ?? [];
  return (
    <section className="integration-subpanel">
      <header>
        <RotateCw size={16} />
        <div>
          <strong>{t("integrations.center.timeline.title")}</strong>
          <span>{t("integrations.center.timeline.subtitle")}</span>
        </div>
      </header>
      {loading ? (
        <p role="status">{t("integrations.center.timeline.loading")}</p>
      ) : error ? (
        <button className="cust-ghost" onClick={onRetry}>
          {t("integrations.center.timeline.reload")}
        </button>
      ) : runs.length === 0 ? (
        <p>{t("integrations.center.timeline.empty")}</p>
      ) : (
        <ol className="sync-timeline">
          {runs.map((run) => (
            <li key={run.id} className={`is-${run.status.toLowerCase()}`}>
              <span />
              <div>
                <strong>{run.stream}</strong>
                <small>{formatDateTime(run.startedAt ?? run.createdAt)}</small>
              </div>
              <em>{run.status}</em>
              <p>
                {t("integrations.center.timeline.counters", {
                  persisted: run.persisted,
                  discarded: run.discarded,
                  deduplicated: run.deduplicated,
                  tombstoned: run.tombstoned,
                  rejected: run.rejected,
                })}
              </p>
              {run.errorCode && <code>{run.errorCode}</code>}
            </li>
          ))}
        </ol>
      )}
      {paginated && (
        <CursorPager
          hasPrevious={window.index > 0}
          hasMore={page?.hasMore ?? false}
          loading={loading}
          asOf={page?.asOf ?? null}
          onPrevious={onPrevious}
          onNext={onNext}
        />
      )}
    </section>
  );
}

/** Pendencia gravada por `integrations/channel-item-station.ts` no servidor. */
function isStationIssue(issue: IntegrationReconciliationIssue) {
  return (
    issue.issueType === "CHANNEL_ORDER_STATION_DIVERTED" ||
    issue.issueType === "CHANNEL_ORDER_WITHOUT_STATION"
  );
}

/**
 * A frase que diz O QUE divergiu, com os dois lados.
 *
 * Componente proprio e nao um `switch` embutido na lista porque cada tipo tem
 * uma comparacao diferente, e a formatacao de dinheiro pertence ao React
 * (regionalizacao ativa) enquanto a decisao de QUAL par comparar pertence ao
 * modulo puro `catalog-drift-ui`.
 *
 * Devolve `null` quando a pendencia nao e de catalogo ou nao tem os dois lados:
 * meia evidencia ("agora custa R$ 30") nao diz se subiu ou desceu.
 */
function CatalogIssueEvidenceLine({
  issue,
}: {
  issue: IntegrationReconciliationIssue;
}) {
  const { t } = useTranslation();
  const evidence = catalogIssueEvidence(issue);
  if (!evidence) return null;

  if (evidence.kind === "PRICE") {
    return (
      <>
        <small className="issue-evidence">
          {t("integrations.center.issues.catalog.priceEvidence", {
            expected: formatBranchCurrency(evidence.expectedCents),
            actual: formatBranchCurrency(evidence.actualCents),
          })}
        </small>
        {/* A ORIGEM muda o LUGAR do conserto. Se o esperado e o preco do salao,
            ninguem decidiu preco para este canal: corrigir no parceiro
            publicaria o preco do salao com a comissao dentro. */}
        {evidence.fromHousePrice && (
          <small className="issue-warn">
            {t("integrations.center.issues.catalog.priceFromHouse")}
          </small>
        )}
      </>
    );
  }

  if (evidence.kind === "NAME") {
    return (
      <small className="issue-evidence">
        {t("integrations.center.issues.catalog.nameEvidence", {
          expected: evidence.expectedName,
          actual: evidence.actualName,
        })}
      </small>
    );
  }

  if (evidence.kind === "AVAILABILITY") {
    return (
      <small
        className={
          evidence.partnerSellingWhatHouseCannot
            ? "issue-warn"
            : "issue-evidence"
        }
      >
        {t(
          evidence.partnerSellingWhatHouseCannot
            ? "integrations.center.issues.catalog.availabilityPartnerSells"
            : "integrations.center.issues.catalog.availabilityPartnerPaused",
        )}
      </small>
    );
  }

  return (
    <small className="issue-evidence">
      {t("integrations.center.issues.catalog.partnerOnlyEvidence", {
        price:
          evidence.partnerPriceCents === null
            ? t("integrations.center.issues.noExternalId")
            : formatBranchCurrency(evidence.partnerPriceCents),
      })}
    </small>
  );
}

function IssueList({
  token,
  publicId,
  loading,
  error,
  page,
  window,
  paginated = true,
  onRetry,
  onPrevious,
  onNext,
  onMapped,
}: {
  token: string;
  publicId: string;
  loading: boolean;
  error: boolean;
  page: CursorPage<IntegrationReconciliationIssue> | undefined;
  window: CursorWindow;
  paginated?: boolean;
  onRetry: () => unknown;
  onPrevious: () => void;
  onNext: () => void;
  /** `null`: vinculo salvo sem avaliacao completa (adapter sem baseline). */
  onMapped: (coverage: number | null) => void;
}) {
  const { t } = useTranslation();
  const issues = page?.items ?? [];
  const [mapping, setMapping] = useState<{
    issueId: string;
    entityType: string;
    externalId: string;
    search: string;
    targetId: string;
    confirm: string;
    reason: string;
  } | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState("");
  const [bulkReason, setBulkReason] = useState("");
  const suggestions = useQuery({
    queryKey: ["integrations", publicId, "mapping-suggestions"],
    queryFn: () => api.integrationMappingSuggestions(token, publicId),
    enabled: issues.some(
      (issue) => issue.status === "OPEN" || issue.status === "ACKNOWLEDGED",
    ),
    staleTime: 15_000,
  });
  const targets = useQuery({
    queryKey: [
      "integrations",
      publicId,
      "mapping-targets",
      mapping?.entityType,
      mapping?.search,
    ],
    queryFn: () =>
      api.integrationMappingTargets(
        token,
        mapping?.entityType ?? "",
        mapping?.search ?? "",
      ),
    enabled: Boolean(mapping?.entityType),
    staleTime: 15_000,
  });
  const mapIssue = useMutation({
    mutationFn: () => {
      if (!mapping) throw new Error("Mapeamento ausente");
      return api.mapIntegrationIssue(token, publicId, mapping.issueId, {
        localEntityId: mapping.targetId,
        confirm: mapping.confirm,
        reason: mapping.reason,
      });
    },
    onSuccess: ({ assessment }) => {
      setMapping(null);
      onMapped(assessment?.coverage ?? null);
    },
  });
  const applySuggestions = useMutation({
    mutationFn: () =>
      api.applyIntegrationMappingSuggestions(token, publicId, {
        suggestionIds: (suggestions.data ?? []).map(({ id }) => id),
        confirm: bulkConfirm,
        reason: bulkReason,
      }),
    onSuccess: ({ assessment }) => {
      setBulkConfirm("");
      setBulkReason("");
      onMapped(assessment.coverage);
    },
  });
  const open = issues.filter(
    (issue) => issue.status === "OPEN" || issue.status === "ACKNOWLEDGED",
  );
  return (
    // `id` e a ancora do botao "ir para o painel" do checklist de prontidao
    // (item `products_unmapped`). Renomear aqui quebra aquele atalho.
    <section className="integration-subpanel" id="integration-issues">
      <header>
        <ShieldCheck size={16} />
        <div>
          <strong>{t("integrations.center.issues.title")}</strong>
          <span>{t("integrations.center.issues.subtitle")}</span>
        </div>
      </header>
      {(suggestions.data?.length ?? 0) > 0 && (
        <div className="integration-suggestion-batch">
          <div>
            <strong>
              {t("integrations.center.issues.exactMatches", {
                count: suggestions.data?.length ?? 0,
              })}
            </strong>
            <span>{t("integrations.center.issues.batchHint")}</span>
          </div>
          <ul>
            {(suggestions.data ?? []).slice(0, 5).map((suggestion) => (
              <li key={suggestion.id}>
                {suggestion.externalId} → {suggestion.label}
              </li>
            ))}
          </ul>
          <label>
            {t("integrations.center.issues.confirmPublicId")}
            <input
              value={bulkConfirm}
              onChange={(event) => setBulkConfirm(event.target.value)}
              placeholder={publicId}
            />
          </label>
          <label>
            {t("integrations.center.auditReason")}
            <textarea
              value={bulkReason}
              onChange={(event) => setBulkReason(event.target.value)}
              rows={2}
            />
          </label>
          {applySuggestions.isError && (
            <p role="alert">{t("integrations.center.issues.batchError")}</p>
          )}
          <button
            className="cust-primary"
            onClick={() => applySuggestions.mutate()}
            disabled={
              applySuggestions.isPending ||
              bulkConfirm !== publicId ||
              bulkReason.trim().length < 12
            }
          >
            {applySuggestions.isPending
              ? t("integrations.center.issues.applying")
              : t("integrations.center.issues.applyMatches", {
                  count: suggestions.data?.length ?? 0,
                })}
          </button>
        </div>
      )}
      {loading ? (
        <p role="status">{t("integrations.center.issues.loading")}</p>
      ) : error ? (
        <button className="cust-ghost" onClick={onRetry}>
          {t("integrations.center.issues.reload")}
        </button>
      ) : open.length === 0 ? (
        <div className="integration-all-clear">
          <ShieldCheck size={21} />
          <span>
            <strong>{t("integrations.center.issues.allClearTitle")}</strong>
            {t("integrations.center.issues.allClearBody")}
          </span>
        </div>
      ) : (
        <ul className="issue-list">
          {open.map((issue) => (
            <li key={issue.id}>
              <AlertTriangle size={15} />
              <span>
                {/* O NOME primeiro quando existe. O codigo do parceiro
                    ("3397") nao diz nada a quem precisa escolher o produto
                    local; sem o nome a pendencia e visivel mas inacionavel.

                    `catalogIssueTitle` estende essa mesma regra aos quatro
                    tipos da conferencia de cardapio, que gravam o nome do
                    produto DAQUI em `localProductName` — antes dele estas
                    linhas apareciam com "CATALOG_PRICE_DRIFT" no lugar do
                    titulo. O fallback final ficou sendo o tipo cru so quando
                    NAO ha nem nome nem codigo externo, que e o unico caso em
                    que a constante ainda diz mais que uma linha vazia. */}
                <strong>
                  {catalogIssueTitle(issue) ??
                    (isStationIssue(issue)
                      ? t(
                          `integrations.center.issues.station.title.${issue.issueType}`,
                        )
                      : issue.issueType)}
                </strong>
                {issue.entityType ??
                  t("integrations.center.issues.entityFallback")}{" "}
                ·{" "}
                {issue.externalId ??
                  t("integrations.center.issues.noExternalId")}
                {/* A pendencia de cardapio diz O QUE divergiu, com os dois
                    lados. Sem isto o operador ve "Xis Salada · CRITICAL" e nao
                    sabe se o problema e preco, nome ou disponibilidade. */}
                {isCatalogIssue(issue.issueType) && (
                  <small className="issue-kind">
                    {t(
                      `integrations.center.issues.catalog.type.${issue.issueType}`,
                    )}
                  </small>
                )}
                {/* O pedido do canal nunca e recusado. Quando a comanda nao saiu
                    onde o cadastro dizia, o dono le aqui qual produto e para onde
                    ele foi: em geral, o item segue a venda no parceiro. */}
                {isStationIssue(issue) && (
                  <small className="issue-kind">
                    {t(
                      `integrations.center.issues.station.detail.${issue.issueType}`,
                      {
                        products: (issue.actual?.items ?? [])
                          .slice(0, 3)
                          .map((item) => item.productName)
                          .join(", "),
                        to: issue.actual?.items?.[0]?.toStationName ?? "",
                      },
                    )}
                  </small>
                )}
                <CatalogIssueEvidenceLine issue={issue} />
                {/* A evidencia de MARKETPLACE (quantidade + pedido) so faz
                    sentido para o produtor de pedido. Uma pendencia de catalogo
                    tambem tem `productName`, e sem esta guarda ela ganharia um
                    "1 un. no pedido —" que nunca existiu. */}
                {issue.expected?.productName &&
                  !isCatalogIssue(issue.issueType) && (
                    <small>
                      {t("integrations.center.issues.productEvidence", {
                        quantity: issue.actual?.quantity ?? 1,
                        order:
                          issue.actual?.externalOrderId?.slice(0, 8) ??
                          t("integrations.center.issues.noExternalId"),
                      })}
                    </small>
                  )}
                {issue.expected?.mappableByReference === false && (
                  <small className="issue-warn">
                    {t("integrations.center.issues.noReferenceWarning")}
                  </small>
                )}
                <small>
                  {t("integrations.center.issues.seenAt", {
                    date: formatDateTime(issue.lastSeenAt),
                  })}
                </small>
              </span>
              {/* `CRITICAL` cru era a palavra que aparecia aqui. A severidade
                  vem do SERVIDOR e nao do tipo: disponibilidade e critica ou
                  aviso conforme o SENTIDO da divergencia, e achatar isso faria
                  "esqueci de despausar la" gritar como "o parceiro esta
                  vendendo o que nao sai da cozinha". */}
              <em
                className={
                  catalogIssueSeverity(issue) === "CRITICAL"
                    ? "is-critical"
                    : "is-warning"
                }
              >
                {t(
                  `integrations.center.issues.severity.${catalogIssueSeverity(issue)}`,
                )}
              </em>
              {/* `canMapIssue` e a lista que o SERVIDOR aceita, e nao a
                  condicao literal de dois tipos que estava aqui: o servidor
                  passou a aceitar `CATALOG_PARTNER_ONLY_ITEM` na mesma rota
                  (mesma pergunta, mesma acao), e sem esta troca a unica
                  pendencia acionavel do produtor novo nascia sem botao. */}
              {canMapIssue(issue) && (
                <button
                  className="cust-ghost"
                  onClick={() =>
                    setMapping({
                      issueId: issue.id,
                      entityType: issue.entityType as string,
                      externalId: issue.externalId as string,
                      // Ja abre buscando pelo nome que veio do parceiro: na
                      // maioria dos casos o produto local se chama quase
                      // igual, e o operador so confirma em vez de adivinhar
                      // o que digitar.
                      search: issue.expected?.productName ?? "",
                      targetId: "",
                      confirm: "",
                      reason: "",
                    })
                  }
                >
                  {t("integrations.center.issues.map")}
                </button>
              )}
              {mapping?.issueId === issue.id && (
                <div className="integration-mapping-form">
                  <label>
                    {t("integrations.center.issues.searchTarget")}
                    <input
                      value={mapping.search}
                      onChange={(event) =>
                        setMapping({ ...mapping, search: event.target.value })
                      }
                      placeholder={t(
                        "integrations.center.issues.searchPlaceholder",
                      )}
                    />
                  </label>
                  <label>
                    {t("integrations.center.issues.localTarget")}
                    <select
                      value={mapping.targetId}
                      onChange={(event) =>
                        setMapping({ ...mapping, targetId: event.target.value })
                      }
                      disabled={targets.isLoading}
                    >
                      <option value="">
                        {targets.isLoading
                          ? t("integrations.center.issues.loadingOption")
                          : t("integrations.center.issues.selectTarget")}
                      </option>
                      {(targets.data ?? []).map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.label} — {target.description}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t("integrations.center.issues.confirmExternalId")}
                    <input
                      value={mapping.confirm}
                      onChange={(event) =>
                        setMapping({ ...mapping, confirm: event.target.value })
                      }
                      placeholder={mapping.externalId}
                    />
                  </label>
                  <label>
                    {t("integrations.center.auditReason")}
                    <textarea
                      value={mapping.reason}
                      onChange={(event) =>
                        setMapping({ ...mapping, reason: event.target.value })
                      }
                      rows={3}
                    />
                  </label>
                  {targets.isError && (
                    <p role="alert">
                      {t("integrations.center.issues.targetsError")}
                    </p>
                  )}
                  {mapIssue.isError && (
                    <p role="alert">
                      {operatorErrorMessage(
                        mapIssue.error,
                        t,
                        t("integrations.center.issues.mapError"),
                      )}
                    </p>
                  )}
                  <div>
                    <button
                      className="cust-ghost"
                      onClick={() => setMapping(null)}
                    >
                      {t("integrations.center.cancel")}
                    </button>
                    <button
                      className="cust-primary"
                      onClick={() => mapIssue.mutate()}
                      disabled={
                        mapIssue.isPending ||
                        !mapping.targetId ||
                        mapping.confirm !== mapping.externalId ||
                        mapping.reason.trim().length < 12
                      }
                    >
                      {mapIssue.isPending
                        ? t("integrations.center.issues.mappingProgress")
                        : t("integrations.center.issues.confirmMapping")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {paginated && (
        <CursorPager
          hasPrevious={window.index > 0}
          hasMore={page?.hasMore ?? false}
          loading={loading}
          asOf={page?.asOf ?? null}
          onPrevious={onPrevious}
          onNext={onNext}
        />
      )}
    </section>
  );
}

function HealthFact({
  icon: Icon,
  label,
  value,
  tone = "neutral",
}: {
  icon: typeof Link2;
  label: string;
  value: string;
  tone?: "neutral" | "warning" | "good";
}) {
  return (
    <article className={`health-fact is-${tone}`}>
      <Icon size={17} />
      <span>
        {label}
        <strong>{value}</strong>
      </span>
    </article>
  );
}

/**
 * Escolhe o stream que o botao de sincronizar dispara.
 *
 * O baseline vem primeiro quando existe, porque e ele que reconcilia por
 * instantaneo. Mas nem todo provider TEM baseline: um que entrega fila de
 * eventos (o iFood) declara `baselineStreams` vazio de proposito, e cair num
 * palpite fixo como `"products"` fazia o servidor recusar com
 * "Stream products nao suportado por ifood".
 *
 * O catalogo ja publica `streams`; usar a primeira entrada dele mantem a
 * escolha honesta para qualquer adapter, inclusive os que ainda nao existem.
 */
function streamFor(
  provider: string,
  providers: IntegrationProvider[] | undefined,
) {
  const catalogued = providers?.find(
    (candidate) => candidate.provider === provider,
  );
  return (
    catalogued?.baselineStreams[0] ??
    catalogued?.streams[0] ??
    (provider === "nuvem-fiscal" ? "fiscal-documents" : "products")
  );
}

function streamLabel(t: Translator, provider: string) {
  return provider === "nuvem-fiscal"
    ? t("integrations.center.streams.fiscalDocuments")
    : t("integrations.center.streams.products");
}

function providerTitle(t: Translator, provider: string) {
  const meta = providerPresentationKeys[provider];
  return meta ? t(meta.titleKey) : provider;
}

function connectionStatus(
  t: Translator,
  status: IntegrationConnection["status"],
) {
  return t(
    (
      {
        DRAFT: "integrations.center.status.draft",
        ACTIVE: "integrations.center.status.active",
        DEGRADED: "integrations.center.status.degraded",
        PAUSED: "integrations.center.status.paused",
        DISCONNECTED: "integrations.center.status.disconnected",
      } as const
    )[status],
  );
}

function formatCents(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return "—";
  return formatBranchCurrency(value);
}

/**
 * Data legivel — ou "—".
 *
 * `Intl.DateTimeFormat.format` LANCA `RangeError: Invalid time value` em data
 * invalida, e o valor vem do parceiro: o iFood omite `end` em algumas pausas.
 * Sem esta guarda, uma unica pausa sem data derrubava o painel "Loja no
 * iFood" (e a aba de Integracoes junto) durante o render — justo a tela do
 * botao de pausar/reabrir a loja.
 */
function formatDateTime(value: string | null | undefined) {
  return formatBranchDateTime(value);
}
import "../../customers.css";

/**
 * A URL de webhook DESTA conexao, pronta para colar no Portal.
 *
 * Existe porque a frente do webhook tinha backend, rota publica, HMAC, teste e
 * item de checklist — e nenhum elo de tela. O caminho e
 * `<host da API>/webhooks/providers/ifood/<publicId>`, e nem o host nem o
 * `publicId` apareciam em lugar nenhum do app: o item de prontidao mandava
 * cadastrar a URL no Portal, admitia nao saber se ela foi cadastrada, e nunca
 * dizia qual era. Sem ler o codigo-fonte, a frente 11 nao podia ser ativada.
 *
 * A URL NAO e segredo (a autenticidade vem do HMAC do corpo com o
 * clientSecret, que continua fora daqui) — por isso pode ser exibida e
 * copiada.
 */
function ChannelWebhookUrlCard({
  provider,
  publicId,
}: {
  provider: string;
  publicId: string;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const url = `${config.apiUrl}/webhooks/providers/${encodeURIComponent(provider)}/${encodeURIComponent(publicId)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Clipboard bloqueado (http, permissao negada): a URL segue visivel e
      // selecionavel na tela — o dado nunca depende do botao.
      setCopied(false);
    }
  }

  return (
    <section
      className="integration-subpanel integration-webhook-url"
      aria-labelledby="integration-webhook-url-title"
    >
      <header>
        <Link2 size={16} aria-hidden="true" />
        <div>
          <strong id="integration-webhook-url-title">
            {t("integrations.center.webhookUrl.title")}
          </strong>
          <span>{t("integrations.center.webhookUrl.subtitle")}</span>
        </div>
      </header>
      <p className="integration-webhook-url-value">
        <code>{url}</code>
        <button
          type="button"
          className="cust-ghost"
          onClick={() => void copy()}
        >
          <ClipboardCopy size={14} aria-hidden="true" />{" "}
          {copied
            ? t("integrations.center.webhookUrl.copied")
            : t("integrations.center.webhookUrl.copy")}
        </button>
      </p>
      <p className="integration-webhook-url-hint">
        {t("integrations.center.webhookUrl.hint")}
      </p>
    </section>
  );
}
