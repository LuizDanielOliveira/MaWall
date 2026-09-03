import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  ChefHat,
  CircleDollarSign,
  Clock,
  Landmark,
  PackageCheck,
  ReceiptText,
  Sparkles,
  Table2,
  Truck,
  Users,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type {
  CashRegisterSummary,
  DeliveryOverview,
  PaymentMethod,
  RestaurantTable,
} from "../../lib/api";
import {
  buildAlerts,
  buildDaySummary,
  salonPulse,
  tableMeta,
  tableRisk,
  type FloorAlert,
} from "../../lib/floor-intel";
import {
  formatMoney,
  formatSignedMoney,
  tableStatusLabel,
} from "../../pages/operational-shared";

export function OverviewSection({
  tables,
  operationalHealth,
  cashSummary,
  deliveryOverview,
  sourceStates,
  onRetry,
  onGoToFloor,
  onGoToKitchen,
  onGoToBilling,
  onGoToCash,
  onGoToDelivery,
  onFocusTable,
}: {
  tables: RestaurantTable[];
  operationalHealth: {
    activeProduction: number;
    tablesNeedingAction: number;
    openSessions: number;
    menuItems: number;
    cashOpen: boolean;
    expectedCashCents: number | null;
    lastCashDifferenceCents: number | null;
  };
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  sourceStates: OverviewSourceStates;
  onRetry: () => void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  onGoToBilling: () => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onFocusTable: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  const pulse = useMemo(() => salonPulse(tables), [tables]);
  const alerts = useMemo(() => buildAlerts(tables), [tables]);

  const ranked = useMemo(() => {
    return tables
      .map((table) => {
        const meta = tableMeta(table);
        return { table, meta, risk: tableRisk(table, meta) };
      })
      .sort((a, b) => b.risk.score - a.risk.score);
  }, [tables]);

  const topRisk = ranked.find((row) => row.risk.level !== "calm") ?? null;
  const topConsumption = [...ranked]
    .filter((row) => row.meta.billCents > 0)
    .sort((a, b) => b.meta.billCents - a.meta.billCents)[0] ?? null;

  const grossCents = cashSummary?.totals.grossPaymentsCents ?? null;
  const closedBills = cashSummary?.totals.closedBillsCount ?? null;
  const avgTicketCents =
    grossCents !== null && closedBills && closedBills > 0
      ? Math.round(grossCents / closedBills)
      : null;

  const summaryLines = useMemo(
    () =>
      buildDaySummary({
        pulse,
        topRiskTable: topRisk
          ? {
              label:
                topRisk.table.name ??
                t("overview.common.tableFallback", { code: topRisk.table.code }),
              risk: topRisk.risk,
            }
          : null,
        topConsumptionTable: topConsumption
          ? {
              label:
                topConsumption.table.name ??
                t("overview.common.tableFallback", {
                  code: topConsumption.table.code,
                }),
              billCents: topConsumption.meta.billCents,
            }
          : null,
        grossCents,
        closedBills,
        avgTicketCents,
      }),
    [pulse, topRisk, topConsumption, grossCents, closedBills, avgTicketCents, t],
  );

  const deliveryActive =
    (deliveryOverview?.stats.pending ?? 0) +
    (deliveryOverview?.stats.assigned ?? 0) +
    (deliveryOverview?.stats.dispatched ?? 0);
  const deliveryLate = deliveryOverview?.intel.late.length ?? 0;
  const criticalAlerts = alerts.filter((alert) =>
    ["critical", "high"].includes(alert.severity),
  ).length;
  const urgentFronts = criticalAlerts + (deliveryLate > 0 ? 1 : 0);

  const decisions = buildOverviewDecisions(t, {
    alerts,
    cashSummary,
    deliveryOverview,
    cashState: sourceStates.cash,
    onFocusTable,
    onGoToCash,
    onGoToDelivery,
  });

  const stateTone: OverviewTone =
    urgentFronts > 0
      ? "critical"
      : decisions.length > 0
        ? "attention"
        : pulse.total === 0
          ? "neutral"
          : "positive";
  const stateLabel = t(`overview.header.state.${stateTone}`);
  const stateTitle =
    stateTone === "critical"
      ? t("overview.header.title.critical", { count: urgentFronts })
      : t(`overview.header.title.${stateTone}`);

  const facts: OverviewFact[] = [
    {
      id: "attention",
      label: t("overview.facts.decisionsNow"),
      value: String(decisions.length),
      detail:
        criticalAlerts > 0
          ? t("overview.facts.highPriority", { count: criticalAlerts })
          : decisions.length > 0
            ? t("overview.facts.queuePrioritized")
            : t("overview.facts.noPending"),
      source: t("overview.facts.decisionsSource"),
      timeframe: t("overview.common.now"),
      tone: criticalAlerts > 0 ? "critical" : decisions.length > 0 ? "attention" : "positive",
      icon: <AlertCircle size={18} />,
      status: mergeOverviewStates(sourceStates.floor, sourceStates.delivery),
      onClick: decisions[0]?.onAction ?? onGoToFloor,
    },
    {
      id: "occupancy",
      label: t("overview.facts.occupancy"),
      value: `${pulse.occupancyPct}%`,
      detail: t("overview.facts.occupancyDetail", {
        used: pulse.total - pulse.free,
        total: pulse.total,
      }),
      source: t("overview.facts.occupancySource"),
      timeframe: t("overview.common.now"),
      tone: pulse.occupancyPct >= 85 ? "attention" : "neutral",
      icon: <Table2 size={18} />,
      status: sourceStates.floor,
      onClick: onGoToFloor,
    },
    {
      id: "production",
      label: t("overview.facts.productionActive"),
      value: String(operationalHealth.activeProduction),
      detail:
        pulse.barReady > 0
          ? t("overview.facts.readyToDeliver", { count: pulse.barReady })
          : t("overview.facts.productionSynced"),
      source: t("overview.facts.productionSource"),
      timeframe: t("overview.common.now"),
      tone: pulse.barReady > 0 ? "attention" : "neutral",
      icon: <ChefHat size={18} />,
      status: sourceStates.production,
      onClick: onGoToKitchen,
    },
    {
      id: "revenue",
      label: t("overview.facts.revenue"),
      value: cashSummary
        ? formatMoney(cashSummary.totals.grossPaymentsCents)
        : t("overview.facts.cashClosed"),
      detail: cashSummary
        ? t("overview.facts.closedBills", {
            count: cashSummary.totals.closedBillsCount,
          })
        : t("overview.facts.openCashHint"),
      source: t("overview.facts.revenueSource"),
      timeframe: t("overview.common.shift"),
      tone: cashSummary ? "positive" : "attention",
      icon: <CircleDollarSign size={18} />,
      status: sourceStates.cash,
      onClick: onGoToCash,
    },
    {
      id: "delivery",
      label: t("overview.facts.deliveries"),
      value: String(deliveryActive),
      detail:
        deliveryLate > 0
          ? t("overview.facts.deliveriesLate", { count: deliveryLate })
          : t("overview.facts.deliveredToday", {
              count: deliveryOverview?.stats.deliveredToday ?? 0,
            }),
      source: t("overview.facts.deliverySource"),
      timeframe: t("overview.common.now"),
      tone: deliveryLate > 0 ? "critical" : "neutral",
      icon: <Truck size={18} />,
      status: sourceStates.delivery,
      onClick: onGoToDelivery,
    },
  ];

  const recommendation = buildOverviewRecommendation(t, {
    topRisk,
    deliveryLate,
    cashSummary,
    cashState: sourceStates.cash,
    pulse,
    summaryLines,
    onFocusTable,
    onGoToCash,
    onGoToDelivery,
    onGoToFloor,
    onGoToKitchen,
  });

  const operationalFlow = [
    {
      id: "arrival",
      step: "01",
      label: t("overview.flow.people"),
      value: String(pulse.guests),
      detail: t("overview.flow.peopleDetail"),
      tone: pulse.guests > 0 ? "positive" : "neutral",
    },
    {
      id: "service",
      step: "02",
      label: t("overview.flow.service"),
      value: String(operationalHealth.openSessions),
      detail: t("overview.flow.serviceDetail"),
      tone: operationalHealth.tablesNeedingAction > 0 ? "attention" : "positive",
    },
    {
      id: "production",
      step: "03",
      label: t("overview.flow.production"),
      value: String(operationalHealth.activeProduction),
      detail: t("overview.flow.productionDetail"),
      tone: operationalHealth.activeProduction > 0 ? "attention" : "neutral",
    },
    {
      id: "completion",
      step: "04",
      label: t("overview.flow.completion"),
      value: String(closedBills ?? 0),
      detail: t("overview.flow.completionDetail"),
      tone: closedBills && closedBills > 0 ? "positive" : "neutral",
    },
  ] as const;

  return (
    <div
      className="ros-overview-root"
      aria-busy={Object.values(sourceStates).some((state) => state === "loading")}
    >
      <section className={`ros-overview-opening is-${stateTone}`} aria-labelledby="ros-overview-title">
        <div className="ros-overview-opening-copy">
          <div className="ros-overview-opening-topline">
            <span className="ros-overview-eyebrow">{t("overview.header.eyebrow")}</span>
            <span className="ros-overview-state-label">
              <i aria-hidden="true" />
              {stateLabel}
            </span>
          </div>
          <h2 id="ros-overview-title">{stateTitle}</h2>
          <p>{summaryLines[0]}</p>
          <div className="ros-overview-opening-actions">
            <button type="button" className="ros-overview-button is-primary" onClick={decisions[0]?.onAction ?? onGoToFloor}>
              {decisions[0]?.actionLabel ?? t("overview.header.openFloorMap")}
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
            <button type="button" className="ros-overview-button is-secondary" onClick={onGoToKitchen}>
              {t("overview.header.seeProduction")}
            </button>
          </div>
        </div>

        <aside className="ros-overview-shift-state" aria-label={t("overview.header.shiftState")}>
          <div className="ros-overview-shift-state-head">
            <span>{t("overview.header.shiftState")}</span>
            <strong>{overviewCashStateLabel(t, sourceStates.cash, cashSummary)}</strong>
          </div>
          <div className="ros-overview-occupancy">
            <strong>{pulse.occupancyPct}%</strong>
            <span>{t("overview.header.occupancyNow")}</span>
            <span
              className="ros-overview-progress"
              role="progressbar"
              aria-label={t("overview.header.occupancyAria")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pulse.occupancyPct}
            >
              <i style={{ width: `${pulse.occupancyPct}%` }} />
            </span>
          </div>
          <dl className="ros-overview-shift-signals">
            <div><dt>{t("overview.header.people")}</dt><dd>{pulse.guests}</dd></div>
            <div><dt>{t("overview.header.sessions")}</dt><dd>{operationalHealth.openSessions}</dd></div>
            <div><dt>{t("overview.header.delays")}</dt><dd>{deliveryLate}</dd></div>
          </dl>
        </aside>
      </section>

      <ul className="ros-overview-source-strip" aria-label={t("overview.sources.stripAria")}>
        <OverviewSourceBadge label={t("overview.sources.floor")} state={sourceStates.floor} />
        <OverviewSourceBadge label={t("overview.sources.production")} state={sourceStates.production} />
        <OverviewSourceBadge label={t("overview.sources.cash")} state={sourceStates.cash} />
        <OverviewSourceBadge label={t("overview.sources.delivery")} state={sourceStates.delivery} />
      </ul>

      {sourceStates.floor === "error" && (
        <OverviewErrorBanner onRetry={onRetry} />
      )}

      {sourceStates.floor === "ready" && tables.length === 0 && (
        <section className="ros-overview-empty" aria-live="polite">
          <div>
            <span>{t("overview.empty.title")}</span>
            <strong>{t("overview.empty.body")}</strong>
          </div>
          <button type="button" className="ros-overview-button is-secondary" onClick={onGoToFloor}>
            {t("overview.empty.action")}
          </button>
        </section>
      )}

      <section className="ros-overview-flow" aria-labelledby="ros-overview-flow-title">
        <header>
          <div>
            <span>{t("overview.flow.kicker")}</span>
            <h2 id="ros-overview-flow-title">{t("overview.flow.title")}</h2>
          </div>
          <p>{t("overview.flow.subtitle")}</p>
        </header>
        <ol>
          {operationalFlow.map((stage) => (
            <li key={stage.id} className={`is-${stage.tone}`}>
              <span className="ros-overview-flow-index" aria-hidden="true">{stage.step}</span>
              <div>
                <span>{stage.label}</span>
                <strong>{stage.value}</strong>
                <small>{stage.detail}</small>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="ros-overview-section" aria-labelledby="ros-overview-facts-title">
        <header className="ros-overview-section-head">
          <div>
            <span>{t("overview.facts.kicker")}</span>
            <h2 id="ros-overview-facts-title">{t("overview.facts.title")}</h2>
          </div>
          <p>{t("overview.facts.subtitle")}</p>
        </header>
        <div className="ros-overview-facts-grid">
          {facts.map((fact) => (
            <OverviewFactCard key={fact.id} fact={fact} onRetry={onRetry} />
          ))}
        </div>
      </section>

      <div className="ros-overview-work-grid">
        <OverviewDecisionQueue decisions={decisions} />
        <OverviewRecommendationPanel recommendation={recommendation} />
      </div>

      <section className="ros-overview-section" aria-labelledby="ros-overview-horizons-title">
        <header className="ros-overview-section-head">
          <div>
            <span>{t("overview.horizons.kicker")}</span>
            <h2 id="ros-overview-horizons-title">{t("overview.horizons.title")}</h2>
          </div>
          <p>{t("overview.horizons.subtitle")}</p>
        </header>
        <div className="ros-overview-horizons">
          <OverviewNowPanel
            pulse={pulse}
            operationalHealth={operationalHealth}
            onGoToFloor={onGoToFloor}
          />
          <OverviewShiftPanel
            cashSummary={cashSummary}
            deliveryOverview={deliveryOverview}
            avgTicketCents={avgTicketCents}
            cashState={sourceStates.cash}
            deliveryState={sourceStates.delivery}
            onGoToBilling={onGoToBilling}
            onGoToCash={onGoToCash}
            onGoToDelivery={onGoToDelivery}
            onRetry={onRetry}
          />
          <OverviewTrendPanel
            topConsumption={topConsumption}
            lastCashDifferenceCents={operationalHealth.lastCashDifferenceCents}
            deliveryOverview={deliveryOverview}
          />
        </div>
      </section>
    </div>
  );
}

type OverviewSourceState = "loading" | "error" | "ready" | "unavailable";

type OverviewSourceStates = {
  floor: OverviewSourceState;
  production: OverviewSourceState;
  cash: OverviewSourceState;
  delivery: OverviewSourceState;
};

type OverviewTone = "critical" | "attention" | "positive" | "neutral";

type OverviewFact = {
  id: string;
  label: string;
  value: string;
  detail: string;
  source: string;
  timeframe: string;
  tone: OverviewTone;
  icon: ReactNode;
  status: OverviewSourceState;
  onClick: () => void;
};

type OverviewDecision = {
  id: string;
  title: string;
  detail: string;
  impact: string;
  source: string;
  actionLabel: string;
  severity: FloorAlert["severity"];
  kind: FloorAlert["kind"] | "cash" | "delivery";
  onAction: () => void;
};

type OverviewRecommendation = {
  title: string;
  explanation: string;
  confidence: string;
  source: string;
  evidence: string[];
  actionLabel: string;
  tone: OverviewTone;
  onAction: () => void;
};

const overviewDecisionSourceKey: Record<FloorAlert["kind"], string> = {
  service: "sourceService",
  payment: "sourcePayment",
  delay: "sourceDelay",
  ready: "sourceReady",
  dirty: "sourceDirty",
  bottleneck: "sourceBottleneck",
  integrity: "sourceIntegrity",
};

const overviewDecisionImpactKey: Record<FloorAlert["kind"], string> = {
  service: "impactService",
  payment: "impactPayment",
  delay: "impactDelay",
  ready: "impactReady",
  dirty: "impactDirty",
  bottleneck: "impactBottleneck",
  integrity: "impactIntegrity",
};

function mergeOverviewStates(
  ...states: OverviewSourceState[]
): OverviewSourceState {
  if (states.some((state) => state === "ready")) return "ready";
  if (states.some((state) => state === "loading")) return "loading";
  if (states.some((state) => state === "error")) return "error";
  if (states.every((state) => state === "unavailable")) return "unavailable";
  return "ready";
}

function overviewCashStateLabel(
  t: TFunction,
  state: OverviewSourceState,
  cashSummary: CashRegisterSummary | null,
) {
  if (state === "loading") return t("overview.cashState.loading");
  if (state === "error") return t("overview.cashState.error");
  if (state === "unavailable") return t("overview.cashState.unavailable");
  return cashSummary
    ? t("overview.cashState.open")
    : t("overview.cashState.closed");
}

function buildOverviewDecisions(t: TFunction, {
  alerts,
  cashSummary,
  deliveryOverview,
  cashState,
  onFocusTable,
  onGoToCash,
  onGoToDelivery,
}: {
  alerts: FloorAlert[];
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  cashState: OverviewSourceState;
  onFocusTable: (tableId: string) => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
}) {
  const decisions: OverviewDecision[] = alerts.map((alert) => ({
    id: alert.id,
    title: alert.title,
    detail: alert.detail,
    impact: t(`overview.decisions.${overviewDecisionImpactKey[alert.kind]}`),
    source: t(`overview.decisions.${overviewDecisionSourceKey[alert.kind]}`),
    actionLabel: alert.action,
    severity: alert.severity,
    kind: alert.kind,
    onAction: () => {
      if (alert.kind === "payment") {
        onGoToCash();
        return;
      }
      if (alert.tableId) onFocusTable(alert.tableId);
    },
  }));

  const late = deliveryOverview?.intel.late.length ?? 0;
  if (late > 0) {
    decisions.push({
      id: "delivery-late",
      title: t("overview.decisions.deliveryLateTitle", { count: late }),
      detail: t("overview.decisions.deliveryLateDetail"),
      impact: t("overview.decisions.deliveryLateImpact"),
      source: t("overview.decisions.deliveryLateSource"),
      actionLabel: t("overview.decisions.reviewRoutes"),
      severity: "high",
      kind: "delivery",
      onAction: onGoToDelivery,
    });
  }

  if (!cashSummary && cashState === "ready") {
    decisions.push({
      id: "cash-closed",
      title: t("overview.decisions.cashClosedTitle"),
      detail: t("overview.decisions.cashClosedDetail"),
      impact: t("overview.decisions.cashClosedImpact"),
      source: t("overview.decisions.cashClosedSource"),
      actionLabel: t("overview.decisions.openCash"),
      severity: "warning",
      kind: "cash",
      onAction: onGoToCash,
    });
  }

  return decisions
    .sort(
      (a, b) =>
        overviewSeverityWeight(b.severity) - overviewSeverityWeight(a.severity),
    )
    // A dashboard e uma mesa de decisao, nao um segundo centro de alertas.
    // Mantemos somente as quatro frentes que cabem numa leitura de relance;
    // a central operacional continua sendo a fonte completa.
    .slice(0, 4);
}

function overviewSeverityWeight(severity: FloorAlert["severity"]) {
  if (severity === "critical") return 4;
  if (severity === "high") return 3;
  if (severity === "warning") return 2;
  return 1;
}

function buildOverviewRecommendation(t: TFunction, {
  topRisk,
  deliveryLate,
  cashSummary,
  cashState,
  pulse,
  summaryLines,
  onFocusTable,
  onGoToCash,
  onGoToDelivery,
  onGoToFloor,
  onGoToKitchen,
}: {
  topRisk: {
    table: RestaurantTable;
    meta: ReturnType<typeof tableMeta>;
    risk: ReturnType<typeof tableRisk>;
  } | null;
  deliveryLate: number;
  cashSummary: CashRegisterSummary | null;
  cashState: OverviewSourceState;
  pulse: ReturnType<typeof salonPulse>;
  summaryLines: string[];
  onFocusTable: (tableId: string) => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
}): OverviewRecommendation {
  if (topRisk) {
    const tableLabel =
      topRisk.table.name ??
      t("overview.common.tableFallback", { code: topRisk.table.code });
    return {
      title: t("overview.recommendation.prioritizeTable", { table: tableLabel }),
      explanation:
        topRisk.risk.reasons[0] ?? t("overview.recommendation.combinedSignals"),
      confidence: `${Math.round(topRisk.risk.confidence * 100)}%`,
      source: t("overview.recommendation.auditableSource"),
      evidence: [
        ...topRisk.risk.reasons.slice(0, 2),
        t("overview.recommendation.currentStatus", {
          status: tableStatusLabel(t, topRisk.table.status),
        }),
        t("overview.recommendation.deterministicScore", {
          score: topRisk.risk.score,
        }),
      ],
      actionLabel: t("overview.recommendation.openTable"),
      tone:
        topRisk.risk.level === "critical" || topRisk.risk.level === "high"
          ? "critical"
          : "attention",
      onAction: () => onFocusTable(topRisk.table.id),
    };
  }

  if (deliveryLate > 0) {
    return {
      title: t("overview.recommendation.reorderRoutes"),
      explanation: t("overview.recommendation.lateConfirmed", {
        count: deliveryLate,
      }),
      confidence: t("overview.recommendation.confidenceConfirmed"),
      source: t("overview.recommendation.deliverySource"),
      evidence: [
        t("overview.recommendation.lateRoutes", { count: deliveryLate }),
        t("overview.recommendation.noTrafficGuess"),
      ],
      actionLabel: t("overview.recommendation.openDelivery"),
      tone: "critical",
      onAction: onGoToDelivery,
    };
  }

  if (!cashSummary && cashState === "ready") {
    return {
      title: t("overview.recommendation.openCashTitle"),
      explanation: t("overview.recommendation.cashSuspended"),
      confidence: t("overview.recommendation.confidenceDirect"),
      source: t("overview.recommendation.cashSource"),
      evidence: [
        t("overview.recommendation.noCashReturned"),
        t("overview.recommendation.noInferredRevenue"),
      ],
      actionLabel: t("overview.recommendation.goToCash"),
      tone: "attention",
      onAction: onGoToCash,
    };
  }

  if (pulse.barReady > 0 || pulse.kitchenLoad > 0) {
    return {
      title:
        pulse.barReady > 0
          ? t("overview.recommendation.deliverReadyTitle")
          : t("overview.recommendation.keepPaceTitle"),
      explanation:
        summaryLines[1] ??
        t("overview.recommendation.prepAndReady", {
          prep: t("overview.recommendation.inPrep", {
            count: pulse.kitchenLoad,
          }),
          ready: t("overview.recommendation.readyCount", {
            count: pulse.barReady,
          }),
        }),
      confidence: t("overview.recommendation.confidenceCounts"),
      source: t("overview.recommendation.activeTicketsSource"),
      evidence: [
        t("overview.recommendation.inPrepEvidence", {
          count: pulse.kitchenLoad,
        }),
        t("overview.recommendation.readyEvidence", { count: pulse.barReady }),
      ],
      actionLabel: t("overview.recommendation.seeProduction"),
      tone: pulse.barReady > 0 ? "attention" : "positive",
      onAction: onGoToKitchen,
    };
  }

  return {
    title: t("overview.recommendation.keepWatchTitle"),
    explanation:
      summaryLines[1] ?? t("overview.recommendation.noIntervention"),
    confidence: t("overview.recommendation.confidenceCounts"),
    source: t("overview.recommendation.countsSource"),
    evidence: [
      t("overview.recommendation.noActionableAlert"),
      t("overview.recommendation.freeTables", { count: pulse.free }),
    ],
    actionLabel: t("overview.recommendation.openFloor"),
    tone: "positive",
    onAction: onGoToFloor,
  };
}

function OverviewSourceBadge({
  label,
  state,
}: {
  label: string;
  state: OverviewSourceState;
}) {
  const { t } = useTranslation();
  const copy: Record<OverviewSourceState, string> = {
    loading: t("overview.sources.state.loading"),
    error: t("overview.sources.state.error"),
    ready: t("overview.sources.state.ready"),
    unavailable: t("overview.sources.state.unavailable"),
  };

  return (
    <li className={`ros-overview-source is-${state}`}>
      <i aria-hidden="true" />
      <span>{label}</span>
      <strong>{copy[state]}</strong>
    </li>
  );
}

function OverviewErrorBanner({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="ros-overview-error" role="alert">
      <AlertCircle size={20} aria-hidden="true" />
      <div>
        <strong>{t("overview.errorBanner.title")}</strong>
        <span>{t("overview.errorBanner.body")}</span>
      </div>
      <button type="button" className="ros-overview-button is-secondary" onClick={onRetry}>
        {t("overview.common.retry")}
      </button>
    </section>
  );
}

function OverviewFactCard({
  fact,
  onRetry,
}: {
  fact: OverviewFact;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const isLoading = fact.status === "loading";
  const isError = fact.status === "error";
  const isUnavailable = fact.status === "unavailable";
  const value = isLoading
    ? t("overview.facts.updating")
    : isError
      ? t("overview.facts.unavailable")
      : isUnavailable
        ? t("overview.facts.restricted")
        : fact.value;
  const detail = isLoading
    ? t("overview.facts.loadingDetail")
    : isError
      ? t("overview.facts.errorDetail")
      : isUnavailable
        ? t("overview.facts.restrictedDetail")
        : fact.detail;

  return (
    <article
      className={`ros-overview-fact is-${fact.tone} is-${fact.status}`}
      aria-busy={isLoading}
    >
      <header>
        <span className="ros-overview-fact-icon" aria-hidden="true">{fact.icon}</span>
        <span className="ros-overview-timeframe">{fact.timeframe}</span>
      </header>
      <strong className="ros-overview-fact-value">{value}</strong>
      <h3>{fact.label}</h3>
      <p>{detail}</p>
      <footer>
        <span>{isError ? t("overview.facts.errorSource") : fact.source}</span>
        {!isLoading && !isUnavailable && (
          <button
            type="button"
            onClick={isError ? onRetry : fact.onClick}
            aria-label={`${isError ? t("overview.common.retry") : t("overview.common.open")} ${fact.label}`}
          >
            {isError ? t("overview.common.retry") : t("overview.common.open")}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        )}
      </footer>
    </article>
  );
}

function OverviewDecisionQueue({ decisions }: { decisions: OverviewDecision[] }) {
  const { t } = useTranslation();
  return (
    <section className="ros-overview-decisions" aria-labelledby="ros-overview-decisions-title">
      <header className="ros-overview-card-head">
        <div>
          <span>{t("overview.decisions.kicker")}</span>
          <h2 id="ros-overview-decisions-title">{t("overview.decisions.title")}</h2>
        </div>
        <strong className="ros-overview-count">{decisions.length}</strong>
      </header>

      {decisions.length === 0 ? (
        <div className="ros-overview-calm" aria-live="polite">
          <PackageCheck size={22} aria-hidden="true" />
          <div>
            <strong>{t("overview.decisions.calmTitle")}</strong>
            <span>{t("overview.decisions.calmBody")}</span>
          </div>
        </div>
      ) : (
        <ol className="ros-overview-decision-list">
          {decisions.map((decision) => (
            <li key={decision.id} className={`is-${decision.severity}`}>
              <span className="ros-overview-decision-icon" aria-hidden="true">
                {overviewDecisionIcon(decision.kind)}
              </span>
              <div className="ros-overview-decision-copy">
                <div className="ros-overview-decision-title">
                  <span>{t(`overview.severity.${decision.severity}`)}</span>
                  <strong>{decision.title}</strong>
                </div>
                <p>{decision.detail}</p>
                <dl>
                  <div><dt>{t("overview.decisions.impact")}</dt><dd>{decision.impact}</dd></div>
                  <div><dt>{t("overview.decisions.origin")}</dt><dd>{decision.source}</dd></div>
                </dl>
              </div>
              <button type="button" onClick={decision.onAction}>
                {decision.actionLabel}
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function overviewDecisionIcon(kind: OverviewDecision["kind"]) {
  if (kind === "delivery") return <Truck size={17} />;
  if (kind === "cash") return <Landmark size={17} />;
  return alertIcon[kind];
}

function OverviewRecommendationPanel({
  recommendation,
}: {
  recommendation: OverviewRecommendation;
}) {
  const { t } = useTranslation();
  return (
    <aside className={`ros-overview-recommendation is-${recommendation.tone}`} aria-labelledby="ros-overview-ai-title">
      <header className="ros-overview-card-head">
        <div>
          <span>{t("overview.recommendation.kicker")}</span>
          <h2 id="ros-overview-ai-title">{t("overview.recommendation.title")}</h2>
        </div>
        <span className="ros-overview-ai-status">{t("overview.recommendation.aiBadge")}</span>
      </header>
      <div className="ros-overview-ai-copy">
        <strong>{recommendation.title}</strong>
        <p>{recommendation.explanation}</p>
      </div>
      <dl className="ros-overview-ai-meta">
        <div><dt>{t("overview.recommendation.confidence")}</dt><dd>{recommendation.confidence}</dd></div>
        <div><dt>{t("overview.recommendation.origin")}</dt><dd>{recommendation.source}</dd></div>
      </dl>
      <details className="ros-overview-evidence">
        <summary>{t("overview.recommendation.evidenceToggle")}</summary>
        <ul>
          {recommendation.evidence.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </details>
      <button type="button" className="ros-overview-button is-primary" onClick={recommendation.onAction}>
        {recommendation.actionLabel}
        <ArrowUpRight size={16} aria-hidden="true" />
      </button>
      <small>{t("overview.recommendation.humanNote")}</small>
    </aside>
  );
}

function OverviewNowPanel({
  pulse,
  operationalHealth,
  onGoToFloor,
}: {
  pulse: ReturnType<typeof salonPulse>;
  operationalHealth: {
    activeProduction: number;
    tablesNeedingAction: number;
    openSessions: number;
  };
  onGoToFloor: () => void;
}) {
  const { t } = useTranslation();
  const segments = [
    { key: "free", label: t("overview.now.free"), value: pulse.free },
    { key: "occupied", label: t("overview.now.occupied"), value: pulse.occupied },
    { key: "service", label: t("overview.now.calling"), value: pulse.service },
    { key: "payment", label: t("overview.now.payment"), value: pulse.payment },
    { key: "dirty", label: t("overview.now.dirty"), value: pulse.dirty },
    { key: "blocked", label: t("overview.now.blocked"), value: pulse.blocked },
  ].filter((segment) => segment.value > 0);

  return (
    <article className="ros-overview-horizon is-now">
      <header>
        <span>{t("overview.now.kicker")}</span>
        <h3>{t("overview.now.title")}</h3>
      </header>
      <div
        className="ros-overview-distribution"
        role="img"
        aria-label={t("overview.now.distributionAria", { pct: pulse.occupancyPct })}
      >
        {segments.length === 0 ? (
          <i className="is-empty" style={{ flexGrow: 1 }} />
        ) : (
          segments.map((segment) => (
            <i
              key={segment.key}
              className={`is-${segment.key}`}
              style={{ flexGrow: segment.value }}
              title={`${segment.label}: ${segment.value}`}
            />
          ))
        )}
      </div>
      <ul className="ros-overview-distribution-legend">
        {segments.map((segment) => (
          <li key={segment.key} className={`is-${segment.key}`}>
            <i aria-hidden="true" />
            <span>{segment.label}</span>
            <strong>{segment.value}</strong>
          </li>
        ))}
      </ul>
      <dl className="ros-overview-horizon-stats">
        <div><dt>{t("overview.now.people")}</dt><dd>{pulse.guests}</dd></div>
        <div><dt>{t("overview.now.openSessions")}</dt><dd>{operationalHealth.openSessions}</dd></div>
        <div><dt>{t("overview.now.activeProduction")}</dt><dd>{operationalHealth.activeProduction}</dd></div>
        <div><dt>{t("overview.now.needAction")}</dt><dd>{operationalHealth.tablesNeedingAction}</dd></div>
      </dl>
      <button type="button" className="ros-overview-inline-action" onClick={onGoToFloor}>
        {t("overview.now.openFloorMap")} <ArrowUpRight size={14} aria-hidden="true" />
      </button>
    </article>
  );
}

/**
 * TODA forma de pagamento que entra no faturamento, na ordem em que o dono
 * confere: o que esta no balcao, o que caiu na conta da filial, o que o
 * marketplace ja recebeu, e o que nao e dinheiro (voucher, cortesia).
 *
 * E o enum inteiro menos `PENDING` — e precisa ser, porque o total logo acima
 * (`totals.grossPaymentsCents`) e a soma de TODOS os metodos menos `PENDING`,
 * com estornos abatidos, e esta lista e a unica explicacao dele na tela. Ate
 * 03/09/2026 ela tinha 7 metodos fixos: credito e debito na maquininha do
 * sistema, o pre-pago do marketplace e a cortesia entravam no total e sumiam
 * da lista, e "Faturamento R$ X" nao fechava com o que estava embaixo.
 * `overview-payment-methods-contract.test.mjs` prende a lista ao enum.
 */
const OVERVIEW_PAYMENT_METHODS: ReadonlyArray<
  readonly [Exclude<PaymentMethod, "PENDING">, string]
> = [
  ["CASH", "overview.payments.cash"],
  ["CREDIT_MACHINE", "overview.payments.credit"],
  ["DEBIT_MACHINE", "overview.payments.debit"],
  ["CARD_TERMINAL_CREDIT", "overview.payments.terminalCredit"],
  ["CARD_TERMINAL_DEBIT", "overview.payments.terminalDebit"],
  ["PIX_EXTERNAL", "overview.payments.pix"],
  ["PIX_ONLINE", "overview.payments.pixOnline"],
  ["CARD_ONLINE", "overview.payments.cardOnline"],
  ["CHANNEL_PREPAID", "overview.payments.channelPrepaid"],
  ["VOUCHER", "overview.payments.voucher"],
  ["COURTESY", "overview.payments.courtesy"],
];

function OverviewShiftPanel({
  cashSummary,
  deliveryOverview,
  avgTicketCents,
  cashState,
  deliveryState,
  onGoToBilling,
  onGoToCash,
  onGoToDelivery,
  onRetry,
}: {
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  avgTicketCents: number | null;
  cashState: OverviewSourceState;
  deliveryState: OverviewSourceState;
  onGoToBilling: () => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const paymentRows = cashSummary
    ? OVERVIEW_PAYMENT_METHODS.map(([key, labelKey]) => ({
        label: t(labelKey),
        amount: cashSummary.payments[key]?.amountCents ?? 0,
        count: cashSummary.payments[key]?.count ?? 0,
      })).filter((row) => row.amount > 0 || row.count > 0)
    : [];

  const deliveryActive =
    (deliveryOverview?.stats.pending ?? 0) +
    (deliveryOverview?.stats.assigned ?? 0) +
    (deliveryOverview?.stats.dispatched ?? 0);

  return (
    <article className="ros-overview-horizon is-shift">
      <header>
        <span>{t("overview.shiftPanel.kicker")}</span>
        <h3>{t("overview.shiftPanel.title")}</h3>
      </header>
      <div className="ros-overview-shift-block">
        <section>
          <div className="ros-overview-subhead">
            <span>{t("overview.shiftPanel.cash")}</span>
            <button type="button" onClick={onGoToCash} aria-label={`${t("overview.shiftPanel.open")} ${t("overview.shiftPanel.cash")}`}>{t("overview.shiftPanel.open")}</button>
          </div>
          {cashState !== "ready" ? (
            <OverviewInlineState state={cashState} onRetry={onRetry} />
          ) : cashSummary ? (
            <>
              <strong className="ros-overview-shift-value">{formatMoney(cashSummary.totals.grossPaymentsCents)}</strong>
              <dl className="ros-overview-mini-stats">
                <div><dt>{t("overview.shiftPanel.bills")}</dt><dd>{cashSummary.totals.closedBillsCount}</dd></div>
                <div><dt>{t("overview.shiftPanel.avgTicket")}</dt><dd>{avgTicketCents ? formatMoney(avgTicketCents) : "—"}</dd></div>
                <div><dt>{t("overview.shiftPanel.expectedCash")}</dt><dd>{formatMoney(cashSummary.cash.expectedCashCents)}</dd></div>
              </dl>
              {paymentRows.length > 0 && (
                <ul className="ros-overview-payment-list">
                  {paymentRows.map((row) => (
                    <li key={row.label}>
                      <span>{row.label} · {row.count}</span>
                      <strong>{formatMoney(row.amount)}</strong>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="ros-overview-inline-action" onClick={onGoToBilling}>
                {t("overview.shiftPanel.seeBills")} <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            </>
          ) : (
            <div className="ros-overview-inline-empty">
              <strong>{t("overview.shiftPanel.cashClosedTitle")}</strong>
              <span>{t("overview.shiftPanel.cashClosedBody")}</span>
            </div>
          )}
        </section>

        <section>
          <div className="ros-overview-subhead">
            <span>{t("overview.shiftPanel.delivery")}</span>
            <button type="button" onClick={onGoToDelivery} aria-label={`${t("overview.shiftPanel.open")} ${t("overview.shiftPanel.delivery")}`}>{t("overview.shiftPanel.open")}</button>
          </div>
          {deliveryState !== "ready" ? (
            <OverviewInlineState state={deliveryState} onRetry={onRetry} />
          ) : deliveryOverview ? (
            <>
              <strong className="ros-overview-shift-value">{t("overview.shiftPanel.inProgress", { count: deliveryActive })}</strong>
              <dl className="ros-overview-mini-stats">
                <div><dt>{t("overview.shiftPanel.waiting")}</dt><dd>{deliveryOverview.stats.pending}</dd></div>
                <div><dt>{t("overview.shiftPanel.enRoute")}</dt><dd>{deliveryOverview.stats.dispatched}</dd></div>
                <div><dt>{t("overview.shiftPanel.completed")}</dt><dd>{deliveryOverview.stats.deliveredToday}</dd></div>
              </dl>
              <p className={deliveryOverview.intel.late.length > 0 ? "ros-overview-risk-note" : "ros-overview-ok-note"}>
                {deliveryOverview.intel.late.length > 0
                  ? t("overview.shiftPanel.lateRoutes", { count: deliveryOverview.intel.late.length })
                  : t("overview.shiftPanel.onTime")}
              </p>
            </>
          ) : (
            <div className="ros-overview-inline-empty">
              <strong>{t("overview.shiftPanel.noDeliveriesTitle")}</strong>
              <span>{t("overview.shiftPanel.noDeliveriesBody")}</span>
            </div>
          )}
        </section>
      </div>
    </article>
  );
}

function OverviewInlineState({
  state,
  onRetry,
}: {
  state: Exclude<OverviewSourceState, "ready">;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const message =
    state === "loading"
      ? t("overview.inlineState.loading")
      : state === "error"
        ? t("overview.inlineState.error")
        : t("overview.inlineState.unavailable");

  return (
    <div className={`ros-overview-inline-state is-${state}`} aria-live={state === "error" ? "assertive" : "polite"}>
      <span>{message}</span>
      {state === "error" && <button type="button" onClick={onRetry}>{t("overview.common.retry")}</button>}
    </div>
  );
}

function OverviewTrendPanel({
  topConsumption,
  lastCashDifferenceCents,
  deliveryOverview,
}: {
  topConsumption: {
    table: RestaurantTable;
    meta: ReturnType<typeof tableMeta>;
    risk: ReturnType<typeof tableRisk>;
  } | null;
  lastCashDifferenceCents: number | null;
  deliveryOverview: DeliveryOverview | null;
}) {
  const { t } = useTranslation();
  return (
    <article className="ros-overview-horizon is-trend">
      <header>
        <span>{t("overview.trend.kicker")}</span>
        <h3>{t("overview.trend.title")}</h3>
      </header>
      <div className="ros-overview-trend-primary">
        <span>{t("overview.trend.lastClose")}</span>
        <strong>
          {lastCashDifferenceCents === null
            ? t("overview.trend.baseForming")
            : formatSignedMoney(lastCashDifferenceCents)}
        </strong>
        <p>
          {lastCashDifferenceCents === null
            ? t("overview.trend.noComparableClose")
            : t("overview.trend.closeDifference")}
        </p>
      </div>
      <dl className="ros-overview-trend-context">
        <div>
          <dt>{t("overview.trend.currentReference")}</dt>
          <dd>
            {topConsumption
              ? `${topConsumption.table.name ?? t("overview.common.tableFallback", { code: topConsumption.table.code })} · ${formatMoney(topConsumption.meta.billCents)}`
              : t("overview.trend.noOpenConsumption")}
          </dd>
        </div>
        <div>
          <dt>{t("overview.trend.shiftVolume")}</dt>
          <dd>{t("overview.trend.deliveriesDone", { count: deliveryOverview?.stats.deliveredToday ?? 0 })}</dd>
        </div>
      </dl>
      <p className="ros-overview-honesty-note">
        {t("overview.trend.honestyNote")}
      </p>
    </article>
  );
}

const alertIcon: Record<FloorAlert["kind"], ReactNode> = {
  service: <Users size={16} />,
  payment: <ReceiptText size={16} />,
  delay: <Clock size={16} />,
  ready: <PackageCheck size={16} />,
  dirty: <Sparkles size={16} />,
  bottleneck: <Activity size={16} />,
  integrity: <AlertCircle size={16} />,
};
