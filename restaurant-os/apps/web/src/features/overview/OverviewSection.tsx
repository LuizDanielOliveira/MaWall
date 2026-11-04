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
import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import { useBrandLens } from "../../lib/brand-lens";
import { useTranslation } from "react-i18next";
import { RollingNumber } from "../../ui/components/RollingNumber";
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
  worstOverviewState,
  type OverviewSourceState,
} from "../../lib/overview-source-state";
import {
  formatMoney,
  formatSignedMoney,
  tableStatusLabel,
} from "../../pages/operational-shared";

/**
 * A VISAO GERAL LE SEIS FONTES, E CADA NUMERO DIZ DE QUAL VEIO.
 *
 * Ate 03/09/2026 so os cinco cartoes de "Leitura essencial" tinham estado.
 * O heroi, o fluxo "de ponta a ponta", o painel "Agora" e a recomendacao da
 * Sinapse liam os mesmos dados sem estado nenhum: com o salao fora do ar a
 * pagina anunciava "Prepare a operacao antes de abrir o salao", mostrava 0
 * pessoas, 0 sessoes e uma recomendacao com "Confianca: Alta" tirada de um
 * conjunto vazio. Duas fontes reais (sessoes abertas e historico de caixa)
 * nem badge tinham.
 *
 * A regra agora: um numero so aparece quando a fonte dele esta `ready`; fora
 * disso a tela mostra o estado da fonte, em uma palavra, no lugar do numero.
 * E um botao cujo destino o perfil nao abre fica desabilitado e dito — a
 * navegacao recusava em silencio.
 */
const BrandDayStrip = lazy(() =>
  import("./BrandDayStrip").then((module) => ({
    default: module.BrandDayStrip,
  })),
);

export function OverviewSection({
  tables,
  operationalHealth,
  cashSummary,
  deliveryOverview,
  sourceStates,
  reachableSections,
  onRetry,
  onGoToFloor,
  onGoToKitchen,
  onGoToBilling,
  onGoToCash,
  onGoToDelivery,
  onGoToAlerts,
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
  /** Secoes que um botao de navegacao consegue abrir de fato. */
  reachableSections: ReadonlySet<string>;
  onRetry: () => Promise<void> | void;
  onGoToFloor: () => void;
  onGoToKitchen: () => void;
  onGoToBilling: () => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onGoToAlerts: () => void;
  onFocusTable: (tableId: string) => void;
}) {
  const { enabled: brandLensOn } = useBrandLens();
  const { t } = useTranslation();
  const floorKnown = sourceStates.floor === "ready";
  const cashKnown = sourceStates.cash === "ready";
  const deliveryKnown = sourceStates.delivery === "ready";

  const pulse = useMemo(() => salonPulse(tables), [tables]);
  // Sem salao confirmado nao ha alerta: `buildAlerts([])` ja devolvia vazio,
  // mas "vazio" e "sem leitura" sao coisas diferentes e a tela dizia a
  // primeira.
  const alerts = useMemo(
    () => (floorKnown ? buildAlerts(tables) : []),
    [floorKnown, tables],
  );

  const ranked = useMemo(() => {
    return tables
      .map((table) => {
        const meta = tableMeta(table);
        return { table, meta, risk: tableRisk(table, meta) };
      })
      .sort((a, b) => b.risk.score - a.risk.score);
  }, [tables]);

  const topRisk = floorKnown
    ? (ranked.find((row) => row.risk.level !== "calm") ?? null)
    : null;
  const topConsumption = floorKnown
    ? ([...ranked]
        .filter((row) => row.meta.billCents > 0)
        .sort((a, b) => b.meta.billCents - a.meta.billCents)[0] ?? null)
    : null;

  // Numeros do caixa so quando o caixa respondeu: com a consulta em erro o
  // cache antigo continuava alimentando o passo 04 do fluxo ao lado de um
  // cartao "Indisponivel" da mesma fonte.
  const grossCents = cashKnown
    ? (cashSummary?.totals.grossPaymentsCents ?? null)
    : null;
  const closedBills = cashKnown
    ? (cashSummary?.totals.closedBillsCount ?? null)
    : null;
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
  const deliveryLate = deliveryKnown ? (deliveryOverview?.intel.late.length ?? 0) : 0;
  const criticalAlerts = alerts.filter((alert) =>
    ["critical", "high"].includes(alert.severity),
  ).length;
  const urgentFronts = criticalAlerts + (deliveryLate > 0 ? 1 : 0);

  const canGo = useCallback(
    (section: string | null) => section === null || reachableSections.has(section),
    [reachableSections],
  );
  /*
   * REPETIR TEM RETORNO VISUAL. `onRetry` invalida 24 consultas e demorava o
   * que demorasse sem nenhum sinal; o operador tocava e a tela nao mudava.
   * Enquanto a promessa nao volta, todo botao de repetir fica ocupado.
   */
  const [retrying, setRetrying] = useState(false);
  const retry = useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  }, [onRetry, retrying]);

  const { decisions, total: decisionsTotal } = buildOverviewDecisions(t, {
    alerts,
    cashSummary,
    deliveryOverview,
    cashState: sourceStates.cash,
    deliveryLate,
    onFocusTable,
    onGoToCash,
    onGoToDelivery,
  });

  const stateTone: OverviewTone = !floorKnown
    ? "neutral"
    : urgentFronts > 0
      ? "critical"
      : decisions.length > 0
        ? "attention"
        : pulse.total === 0
          ? "neutral"
          : "positive";
  const stateLabel = floorKnown
    ? t(`overview.header.state.${stateTone}`)
    : t(`overview.header.noFloorState.${sourceStates.floor}`);
  const stateTitle = !floorKnown
    ? t(`overview.header.noFloorTitle.${sourceStates.floor}`)
    : stateTone === "critical"
      ? t("overview.header.title.critical", { count: urgentFronts })
      : t(`overview.header.title.${stateTone}`);

  // A mesma base do percentual: mesas ativas (ocupada, chamando, em pedido,
  // pagando). "total - livres" incluia sujas e bloqueadas, e a legenda dizia
  // "8 de 10 em uso" embaixo de "60%".
  const tablesInUse = pulse.occupied + pulse.service + pulse.payment;

  const facts: OverviewFact[] = [
    {
      id: "attention",
      label: t("overview.facts.decisionsNow"),
      value: String(decisionsTotal),
      detail:
        criticalAlerts > 0
          ? t("overview.facts.highPriority", { count: criticalAlerts })
          : decisionsTotal > 0
            ? t("overview.facts.queuePrioritized")
            : t("overview.facts.noPending"),
      source: t("overview.facts.decisionsSource"),
      timeframe: t("overview.common.now"),
      tone: criticalAlerts > 0 ? "critical" : decisionsTotal > 0 ? "attention" : "positive",
      icon: <AlertCircle size={18} />,
      status: worstOverviewState(sourceStates.floor, sourceStates.delivery),
      section: decisions[0]?.section ?? "floor",
      onClick: decisions[0]?.onAction ?? onGoToFloor,
    },
    {
      id: "occupancy",
      label: t("overview.facts.occupancy"),
      value: `${pulse.occupancyPct}%`,
      detail: t("overview.facts.occupancyDetail", {
        used: tablesInUse,
        total: pulse.total,
      }),
      source: t("overview.facts.occupancySource"),
      timeframe: t("overview.common.now"),
      tone: pulse.occupancyPct >= 85 ? "attention" : "neutral",
      icon: <Table2 size={18} />,
      status: sourceStates.floor,
      section: "floor",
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
      section: "kitchen",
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
      section: "cash",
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
      section: "delivery",
      onClick: onGoToDelivery,
    },
  ];

  const recommendation = buildOverviewRecommendation(t, {
    floorState: sourceStates.floor,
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
    onRetry: retry,
  });

  const operationalFlow: OverviewFlowStage[] = [
    {
      id: "arrival",
      step: "01",
      label: t("overview.flow.people"),
      value: String(pulse.guests),
      detail: t("overview.flow.peopleDetail"),
      tone: pulse.guests > 0 ? "positive" : "neutral",
      status: sourceStates.floor,
    },
    {
      id: "service",
      step: "02",
      label: t("overview.flow.service"),
      value: String(operationalHealth.openSessions),
      detail: t("overview.flow.serviceDetail"),
      tone: operationalHealth.tablesNeedingAction > 0 ? "attention" : "positive",
      status: worstOverviewState(sourceStates.sessions, sourceStates.floor),
    },
    {
      id: "production",
      step: "03",
      label: t("overview.flow.production"),
      value: String(operationalHealth.activeProduction),
      detail: t("overview.flow.productionDetail"),
      tone: operationalHealth.activeProduction > 0 ? "attention" : "neutral",
      status: sourceStates.production,
    },
    {
      id: "completion",
      step: "04",
      label: t("overview.flow.completion"),
      value: String(closedBills ?? 0),
      detail: t("overview.flow.completionDetail"),
      tone: closedBills && closedBills > 0 ? "positive" : "neutral",
      status: sourceStates.cash,
    },
  ];

  const primaryDecision = decisions[0] ?? null;
  const primarySection = primaryDecision?.section ?? "floor";

  return (
    <div
      className="ros-overview-root ros-cascade"
      aria-busy={Object.values(sourceStates).some((state) => state === "loading")}
    >
      {brandLensOn ? (
        <Suspense fallback={null}>
          <BrandDayStrip />
        </Suspense>
      ) : null}
      <section className={`ros-overview-opening is-${stateTone}`} aria-labelledby="ros-overview-title">
        <div className="ros-overview-opening-copy">
          <div className="ros-overview-opening-topline">
            <span className="ros-overview-eyebrow">{t("overview.header.eyebrow")}</span>
            <span className="ros-overview-state-label">
              {/* `key` no tom: o ponto renasce quando o estado muda e o pulso
                  unico da folha (overview-v2.css) toca de novo — sinal de
                  mudanca, nao movimento sem fim. */}
              <i key={stateTone} aria-hidden="true" />
              {stateLabel}
            </span>
          </div>
          <h2 id="ros-overview-title">{stateTitle}</h2>
          <p>{floorKnown ? summaryLines[0] : t("overview.errorBanner.body")}</p>
          <div className="ros-overview-opening-actions">
            <button
              type="button"
              className="ros-overview-button is-primary"
              onClick={primaryDecision?.onAction ?? onGoToFloor}
              {...navGuard(t, canGo(primarySection))}
            >
              {primaryDecision?.actionLabel ?? t("overview.header.openFloorMap")}
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ros-overview-button is-secondary"
              onClick={onGoToKitchen}
              {...navGuard(t, canGo("kitchen"))}
            >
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
            <strong>
              <RollingNumber value={floorKnown ? `${pulse.occupancyPct}%` : "—"} />
            </strong>
            <span>
              {floorKnown
                ? t("overview.header.occupancyNow")
                : t(`overview.state.${sourceStates.floor}`)}
            </span>
            <span
              className="ros-overview-progress"
              role="progressbar"
              aria-label={t("overview.header.occupancyAria")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={floorKnown ? pulse.occupancyPct : undefined}
              aria-valuetext={floorKnown ? undefined : t(`overview.state.${sourceStates.floor}`)}
            >
              <i style={{ width: `${floorKnown ? pulse.occupancyPct : 0}%` }} />
            </span>
          </div>
          <dl className="ros-overview-shift-signals">
            <div>
              <dt>{t("overview.header.people")}</dt>
              <StatValue t={t} state={sourceStates.floor} value={pulse.guests} />
            </div>
            <div>
              <dt>{t("overview.header.sessions")}</dt>
              <StatValue t={t} state={sourceStates.sessions} value={operationalHealth.openSessions} />
            </div>
            <div>
              <dt>{t("overview.header.delays")}</dt>
              <StatValue t={t} state={sourceStates.delivery} value={deliveryLate} />
            </div>
          </dl>
        </aside>
      </section>

      <ul className="ros-overview-source-strip" aria-label={t("overview.sources.stripAria")}>
        <OverviewSourceBadge label={t("overview.sources.floor")} state={sourceStates.floor} />
        <OverviewSourceBadge label={t("overview.sources.sessions")} state={sourceStates.sessions} />
        <OverviewSourceBadge label={t("overview.sources.production")} state={sourceStates.production} />
        <OverviewSourceBadge label={t("overview.sources.cash")} state={sourceStates.cash} />
        <OverviewSourceBadge label={t("overview.sources.cashHistory")} state={sourceStates.cashHistory} />
        <OverviewSourceBadge label={t("overview.sources.delivery")} state={sourceStates.delivery} />
      </ul>

      {sourceStates.floor === "error" && (
        <OverviewErrorBanner onRetry={retry} retrying={retrying} />
      )}

      {sourceStates.floor === "ready" && tables.length === 0 && (
        <section className="ros-overview-empty" aria-live="polite">
          <div>
            <span>{t("overview.empty.title")}</span>
            <strong>{t("overview.empty.body")}</strong>
          </div>
          <button
            type="button"
            className="ros-overview-button is-secondary"
            onClick={onGoToFloor}
            {...navGuard(t, canGo("floor"))}
          >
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
          {operationalFlow.map((stage) => {
            const known = stage.status === "ready";
            return (
              <li
                key={stage.id}
                className={known ? `is-${stage.tone}` : "is-neutral is-unknown"}
              >
                <span className="ros-overview-flow-index" aria-hidden="true">{stage.step}</span>
                <div>
                  <span>{stage.label}</span>
                  <strong>{known ? stage.value : "—"}</strong>
                  <small>{known ? stage.detail : t(`overview.state.${stage.status}`)}</small>
                </div>
              </li>
            );
          })}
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
            <OverviewFactCard
              key={fact.id}
              fact={fact}
              onRetry={retry}
              retrying={retrying}
              reachable={canGo(fact.section)}
            />
          ))}
        </div>
      </section>

      <div className="ros-overview-work-grid">
        <OverviewDecisionQueue
          decisions={decisions}
          total={decisionsTotal}
          canGo={canGo}
          onGoToAlerts={onGoToAlerts}
        />
        <OverviewRecommendationPanel
          recommendation={recommendation}
          canGo={canGo}
          retrying={retrying}
        />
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
            sourceStates={sourceStates}
            onGoToFloor={onGoToFloor}
            onRetry={retry}
            retrying={retrying}
            reachable={canGo("floor")}
          />
          <OverviewShiftPanel
            cashSummary={cashSummary}
            deliveryOverview={deliveryOverview}
            avgTicketCents={avgTicketCents}
            cashState={sourceStates.cash}
            deliveryState={sourceStates.delivery}
            canGo={canGo}
            onGoToBilling={onGoToBilling}
            onGoToCash={onGoToCash}
            onGoToDelivery={onGoToDelivery}
            onRetry={retry}
            retrying={retrying}
          />
          <OverviewTrendPanel
            topConsumption={topConsumption}
            lastCashDifferenceCents={operationalHealth.lastCashDifferenceCents}
            cashHistoryState={sourceStates.cashHistory}
            deliveryOverview={deliveryOverview}
            deliveryState={sourceStates.delivery}
            onRetry={retry}
            retrying={retrying}
          />
        </div>
      </section>
    </div>
  );
}

type OverviewSourceStates = {
  floor: OverviewSourceState;
  production: OverviewSourceState;
  cash: OverviewSourceState;
  cashHistory: OverviewSourceState;
  sessions: OverviewSourceState;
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
  /** Para onde o botao "Abrir" leva; decide se ele pode existir. */
  section: string;
  onClick: () => void;
};

type OverviewFlowStage = {
  id: string;
  step: string;
  label: string;
  value: string;
  detail: string;
  tone: OverviewTone;
  status: OverviewSourceState;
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
  section: string;
  onAction: () => void;
};

type OverviewRecommendationAction = {
  label: string;
  onClick: () => void;
  /** null = repetir a leitura, nao navegar. */
  section: string | null;
};

type OverviewRecommendation = {
  title: string;
  explanation: string;
  confidence: string;
  source: string;
  evidence: string[];
  tone: OverviewTone;
  action: OverviewRecommendationAction | null;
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

/** Um botao de navegacao para uma secao que o perfil nao abre: desabilitado e dito. */
function navGuard(t: TFunction, reachable: boolean) {
  return reachable
    ? {}
    : { disabled: true, title: t("overview.common.noAccess") };
}

function StatValue({
  t,
  state,
  value,
}: {
  t: TFunction;
  state: OverviewSourceState;
  value: number | string;
}) {
  /*
   * UM NO POR ESTADO, NUNCA O MESMO <dd> COM OUTRA CLASSE.
   *
   * Sem chave o React trocava so a classe e o texto do mesmo `<dd>`. Com
   * movimento reduzido o shell da `transition-duration: 0.01ms !important` a
   * todo `*` (com `transition-property` em `all`), entao a troca de
   * `.is-state` (0,78 rem) para o valor (1,3 rem) virava uma transicao de
   * `font-size`: o numero chegava pintado no tamanho do "atualizando" e
   * crescia no quadro seguinte. Os sinais do turno ganhavam 9 px, o bloco de
   * abertura (centralizado) descia 4,5 px e o portao media 0,0023 de CLS em
   * toda carga de /app/overview. Elemento novo nao tem estilo anterior: nao
   * ha transicao. A altura da linha fica reservada em overview-v2.css.
   *
   * SEM LEITURA, O LUGAR DO NUMERO NAO GANHA PALAVRAS. "sem leitura" escrito
   * onde se le um numero parecia valor; agora o olho ve um travessao apagado
   * no tamanho do numero, e o leitor de tela ouve o estado.
   */
  return state === "ready" ? (
    <dd key="value">{value}</dd>
  ) : (
    <dd key="state" className="is-state">
      <span aria-hidden="true">—</span>
      <span className="ros-sr-only">{t(`overview.state.${state}`)}</span>
    </dd>
  );
}

function overviewCashStateLabel(
  t: TFunction,
  state: OverviewSourceState,
  cashSummary: CashRegisterSummary | null,
) {
  if (state === "loading") return t("overview.cashState.loading");
  if (state === "error") return t("overview.cashState.error");
  if (state === "forbidden") return t("overview.sources.state.forbidden");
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
  deliveryLate,
  onFocusTable,
  onGoToCash,
  onGoToDelivery,
}: {
  alerts: FloorAlert[];
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  cashState: OverviewSourceState;
  deliveryLate: number;
  onFocusTable: (tableId: string) => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
}): { decisions: OverviewDecision[]; total: number } {
  const decisions: OverviewDecision[] = alerts.map((alert) => ({
    id: alert.id,
    title: alert.title,
    detail: alert.detail,
    impact: t(`overview.decisions.${overviewDecisionImpactKey[alert.kind]}`),
    source: t(`overview.decisions.${overviewDecisionSourceKey[alert.kind]}`),
    actionLabel: alert.action,
    severity: alert.severity,
    kind: alert.kind,
    // "Abrir conta — Mesa 7" abre a MESA: o alerta de pagamento levava ao
    // Caixa e perdia a mesa no caminho. So sem mesa e que o caixa e o destino.
    section: alert.tableId ? "floor" : alert.kind === "payment" ? "cash" : "floor",
    onAction: () => {
      if (alert.tableId) {
        onFocusTable(alert.tableId);
        return;
      }
      if (alert.kind === "payment") onGoToCash();
    },
  }));

  if (deliveryLate > 0 && deliveryOverview) {
    decisions.push({
      id: "delivery-late",
      title: t("overview.decisions.deliveryLateTitle", { count: deliveryLate }),
      detail: t("overview.decisions.deliveryLateDetail"),
      impact: t("overview.decisions.deliveryLateImpact"),
      source: t("overview.decisions.deliveryLateSource"),
      actionLabel: t("overview.decisions.reviewRoutes"),
      severity: "high",
      kind: "delivery",
      section: "delivery",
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
      section: "cash",
      onAction: onGoToCash,
    });
  }

  const sorted = decisions.sort(
    (a, b) =>
      overviewSeverityWeight(b.severity) - overviewSeverityWeight(a.severity),
  );
  // A dashboard e uma mesa de decisao, nao um segundo centro de alertas.
  // Mantemos somente as quatro frentes que cabem numa leitura de relance;
  // o total vai junto, e a central operacional continua sendo a fonte
  // completa — a tela agora aponta para ela quando sobra.
  return { decisions: sorted.slice(0, 4), total: sorted.length };
}

function overviewSeverityWeight(severity: FloorAlert["severity"]) {
  if (severity === "critical") return 4;
  if (severity === "high") return 3;
  if (severity === "warning") return 2;
  return 1;
}

function buildOverviewRecommendation(t: TFunction, {
  floorState,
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
  onRetry,
}: {
  floorState: OverviewSourceState;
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
  onRetry: () => void;
}): OverviewRecommendation {
  /*
   * SEM SALAO CONFIRMADO NAO HA RECOMENDACAO. Com a consulta em erro o
   * ramo final devolvia "Confianca: Alta · contagens diretas" e "N mesas
   * livres agora" sobre um conjunto vazio. A confianca de uma leitura que
   * nao aconteceu e nenhuma.
   */
  if (floorState !== "ready") {
    return {
      title: t("overview.recommendation.noBasisTitle"),
      explanation: t(`overview.recommendation.noBasis.${floorState}`),
      confidence: t("overview.recommendation.confidenceNone"),
      source: t("overview.recommendation.noBasisSource"),
      evidence: [],
      tone: "neutral",
      action:
        floorState === "error"
          ? { label: t("overview.common.retry"), onClick: onRetry, section: null }
          : null,
    };
  }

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
      tone:
        topRisk.risk.level === "critical" || topRisk.risk.level === "high"
          ? "critical"
          : "attention",
      action: {
        label: t("overview.recommendation.openTable"),
        onClick: () => onFocusTable(topRisk.table.id),
        section: "floor",
      },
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
      tone: "critical",
      action: {
        label: t("overview.recommendation.openDelivery"),
        onClick: onGoToDelivery,
        section: "delivery",
      },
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
      tone: "attention",
      action: {
        label: t("overview.recommendation.goToCash"),
        onClick: onGoToCash,
        section: "cash",
      },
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
      tone: pulse.barReady > 0 ? "attention" : "positive",
      action: {
        label: t("overview.recommendation.seeProduction"),
        onClick: onGoToKitchen,
        section: "kitchen",
      },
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
    tone: "positive",
    action: {
      label: t("overview.recommendation.openFloor"),
      onClick: onGoToFloor,
      section: "floor",
    },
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
  return (
    <li className={`ros-overview-source is-${state}`}>
      <i aria-hidden="true" />
      <span>{label}</span>
      <strong>{t(`overview.sources.state.${state}`)}</strong>
    </li>
  );
}

function RetryButton({
  className,
  onRetry,
  retrying,
}: {
  className?: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className={className}
      onClick={onRetry}
      disabled={retrying}
      aria-busy={retrying}
    >
      {retrying ? t("overview.common.retrying") : t("overview.common.retry")}
    </button>
  );
}

function OverviewErrorBanner({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section className="ros-overview-error" role="alert">
      <AlertCircle size={20} aria-hidden="true" />
      <div>
        <strong>{t("overview.errorBanner.title")}</strong>
        <span>{t("overview.errorBanner.body")}</span>
      </div>
      <RetryButton
        className="ros-overview-button is-secondary"
        onRetry={onRetry}
        retrying={retrying}
      />
    </section>
  );
}

function OverviewFactCard({
  fact,
  onRetry,
  retrying,
  reachable,
}: {
  fact: OverviewFact;
  onRetry: () => void;
  retrying: boolean;
  reachable: boolean;
}) {
  const { t } = useTranslation();
  const isLoading = fact.status === "loading";
  const isError = fact.status === "error";
  const isForbidden = fact.status === "forbidden";
  const isUnavailable = fact.status === "unavailable";
  const value = isLoading
    ? t("overview.facts.updating")
    : isError
      ? t("overview.facts.unavailable")
      : isForbidden
        ? t("overview.facts.forbidden")
        : isUnavailable
          ? t("overview.facts.restricted")
          : fact.value;
  const detail = isLoading
    ? t("overview.facts.loadingDetail")
    : isError
      ? t("overview.facts.errorDetail")
      : isForbidden
        ? t("overview.facts.forbiddenDetail")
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
      <strong className="ros-overview-fact-value">
        {/* Numero pronto rola digito a digito quando muda (Movimento Brasa);
            os textos de estado (atualizando, indisponivel) nao sao numeros. */}
        {isLoading || isError || isForbidden || isUnavailable ? (
          value
        ) : (
          <RollingNumber value={value} />
        )}
      </strong>
      <h3>{fact.label}</h3>
      <p>{detail}</p>
      <footer>
        <span>{isError ? t("overview.facts.errorSource") : fact.source}</span>
        {/* Sem botao de repetir num veredito de permissao (403): repetir nao
            devolve o acesso que falta. */}
        {isError ? (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            aria-busy={retrying}
            aria-label={`${t("overview.common.retry")} ${fact.label}`}
          >
            {retrying ? t("overview.common.retrying") : t("overview.common.retry")}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        ) : !isLoading && !isUnavailable && !isForbidden ? (
          <button
            type="button"
            onClick={fact.onClick}
            aria-label={`${t("overview.common.open")} ${fact.label}`}
            {...navGuard(t, reachable)}
          >
            {t("overview.common.open")}
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        ) : null}
      </footer>
    </article>
  );
}

function OverviewDecisionQueue({
  decisions,
  total,
  canGo,
  onGoToAlerts,
}: {
  decisions: OverviewDecision[];
  total: number;
  canGo: (section: string | null) => boolean;
  onGoToAlerts: () => void;
}) {
  const { t } = useTranslation();
  const remaining = total - decisions.length;
  return (
    <section className="ros-overview-decisions" aria-labelledby="ros-overview-decisions-title">
      <header className="ros-overview-card-head">
        <div>
          <span>{t("overview.decisions.kicker")}</span>
          <h2 id="ros-overview-decisions-title">{t("overview.decisions.title")}</h2>
        </div>
        {/* "4 de 6": o titulo do heroi conta todas as frentes, a fila mostra
            quatro; sem o total os dois numeros pareciam contradizer-se. */}
        <strong className="ros-overview-count">
          {decisions.length}
          {remaining > 0 && (
            <small>{t("overview.decisions.shownOf", { shown: decisions.length, total })}</small>
          )}
        </strong>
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
              <button
                type="button"
                onClick={decision.onAction}
                {...navGuard(t, canGo(decision.section))}
              >
                {decision.actionLabel}
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}

      {remaining > 0 && (
        <button
          type="button"
          className="ros-overview-inline-action ros-overview-decisions-more"
          onClick={onGoToAlerts}
          {...navGuard(t, canGo("alerts"))}
        >
          {t("overview.decisions.seeRemaining", { count: remaining })}
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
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
  canGo,
  retrying,
}: {
  recommendation: OverviewRecommendation;
  canGo: (section: string | null) => boolean;
  retrying: boolean;
}) {
  const { t } = useTranslation();
  const { action } = recommendation;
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
      {recommendation.evidence.length > 0 && (
        <details className="ros-overview-evidence">
          <summary>{t("overview.recommendation.evidenceToggle")}</summary>
          <ul>
            {recommendation.evidence.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </details>
      )}
      {action && (
        <button
          type="button"
          className="ros-overview-button is-primary"
          onClick={action.onClick}
          aria-busy={action.section === null ? retrying : undefined}
          {...(action.section === null
            ? { disabled: retrying }
            : navGuard(t, canGo(action.section)))}
        >
          {action.section === null && retrying
            ? t("overview.common.retrying")
            : action.label}
          <ArrowUpRight size={16} aria-hidden="true" />
        </button>
      )}
      <small>{t("overview.recommendation.humanNote")}</small>
    </aside>
  );
}

function OverviewNowPanel({
  pulse,
  operationalHealth,
  sourceStates,
  onGoToFloor,
  onRetry,
  retrying,
  reachable,
}: {
  pulse: ReturnType<typeof salonPulse>;
  operationalHealth: {
    activeProduction: number;
    tablesNeedingAction: number;
    openSessions: number;
  };
  sourceStates: OverviewSourceStates;
  onGoToFloor: () => void;
  onRetry: () => void;
  retrying: boolean;
  reachable: boolean;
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
      {sourceStates.floor === "ready" ? (
        <>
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
        </>
      ) : (
        <OverviewInlineState state={sourceStates.floor} onRetry={onRetry} retrying={retrying} />
      )}
      <dl className="ros-overview-horizon-stats">
        <div>
          <dt>{t("overview.now.people")}</dt>
          <StatValue t={t} state={sourceStates.floor} value={pulse.guests} />
        </div>
        <div>
          <dt>{t("overview.now.openSessions")}</dt>
          <StatValue t={t} state={sourceStates.sessions} value={operationalHealth.openSessions} />
        </div>
        <div>
          <dt>{t("overview.now.activeProduction")}</dt>
          <StatValue t={t} state={sourceStates.production} value={operationalHealth.activeProduction} />
        </div>
        <div>
          <dt>{t("overview.now.needAction")}</dt>
          <StatValue t={t} state={sourceStates.floor} value={operationalHealth.tablesNeedingAction} />
        </div>
      </dl>
      <button
        type="button"
        className="ros-overview-inline-action"
        onClick={onGoToFloor}
        {...navGuard(t, reachable)}
      >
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
  canGo,
  onGoToBilling,
  onGoToCash,
  onGoToDelivery,
  onRetry,
  retrying,
}: {
  cashSummary: CashRegisterSummary | null;
  deliveryOverview: DeliveryOverview | null;
  avgTicketCents: number | null;
  cashState: OverviewSourceState;
  deliveryState: OverviewSourceState;
  canGo: (section: string | null) => boolean;
  onGoToBilling: () => void;
  onGoToCash: () => void;
  onGoToDelivery: () => void;
  onRetry: () => void;
  retrying: boolean;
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
            <button
              type="button"
              onClick={onGoToCash}
              aria-label={`${t("overview.shiftPanel.open")} ${t("overview.shiftPanel.cash")}`}
              {...navGuard(t, canGo("cash"))}
            >
              {t("overview.shiftPanel.open")}
            </button>
          </div>
          {cashState !== "ready" ? (
            <OverviewInlineState state={cashState} onRetry={onRetry} retrying={retrying} />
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
              <button
                type="button"
                className="ros-overview-inline-action"
                onClick={onGoToBilling}
                {...navGuard(t, canGo("billing"))}
              >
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
            <button
              type="button"
              onClick={onGoToDelivery}
              aria-label={`${t("overview.shiftPanel.open")} ${t("overview.shiftPanel.delivery")}`}
              {...navGuard(t, canGo("delivery"))}
            >
              {t("overview.shiftPanel.open")}
            </button>
          </div>
          {deliveryState !== "ready" ? (
            <OverviewInlineState state={deliveryState} onRetry={onRetry} retrying={retrying} />
          ) : deliveryOverview ? (
            <>
              <strong className="ros-overview-shift-value">{t("overview.shiftPanel.inProgress", { count: deliveryActive })}</strong>
              {/* As quatro faixas que compoem "em curso": `assigned` entrava
                  na soma e nao aparecia em linha nenhuma. */}
              <dl className="ros-overview-mini-stats">
                <div><dt>{t("overview.shiftPanel.waiting")}</dt><dd>{deliveryOverview.stats.pending}</dd></div>
                <div><dt>{t("overview.shiftPanel.assigned")}</dt><dd>{deliveryOverview.stats.assigned}</dd></div>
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
  retrying,
}: {
  state: Exclude<OverviewSourceState, "ready">;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useTranslation();
  const message =
    state === "loading"
      ? t("overview.inlineState.loading")
      : state === "error"
        ? t("overview.inlineState.error")
        : state === "forbidden"
          ? t("overview.facts.forbiddenDetail")
          : t("overview.inlineState.unavailable");

  return (
    <div className={`ros-overview-inline-state is-${state}`} aria-live={state === "error" ? "assertive" : "polite"}>
      <span>{message}</span>
      {state === "error" && <RetryButton onRetry={onRetry} retrying={retrying} />}
    </div>
  );
}

function OverviewTrendPanel({
  topConsumption,
  lastCashDifferenceCents,
  cashHistoryState,
  deliveryOverview,
  deliveryState,
  onRetry,
  retrying,
}: {
  topConsumption: {
    table: RestaurantTable;
    meta: ReturnType<typeof tableMeta>;
    risk: ReturnType<typeof tableRisk>;
  } | null;
  lastCashDifferenceCents: number | null;
  cashHistoryState: OverviewSourceState;
  deliveryOverview: DeliveryOverview | null;
  deliveryState: OverviewSourceState;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useTranslation();
  const historyKnown = cashHistoryState === "ready";
  // Falta e vermelha, sobra e atencao, zero e positivo: +R$ 40 e -R$ 40 saiam
  // na mesma cor de texto.
  const differenceTone =
    lastCashDifferenceCents === null
      ? "is-unknown"
      : lastCashDifferenceCents < 0
        ? "is-critical"
        : lastCashDifferenceCents > 0
          ? "is-attention"
          : "is-positive";
  return (
    <article className="ros-overview-horizon is-trend">
      <header>
        <span>{t("overview.trend.kicker")}</span>
        <h3>{t("overview.trend.title")}</h3>
      </header>
      <div className="ros-overview-trend-primary">
        <span>{t("overview.trend.lastClose")}</span>
        {/* "Base em formacao" so quando o historico RESPONDEU e esta vazio.
            Erro e permissao negada caiam no mesmo null e liam igual. */}
        {historyKnown ? (
          <>
            <strong className={differenceTone}>
              {lastCashDifferenceCents === null
                ? t("overview.trend.baseForming")
                : formatSignedMoney(lastCashDifferenceCents)}
            </strong>
            <p>
              {lastCashDifferenceCents === null
                ? t("overview.trend.noComparableClose")
                : t("overview.trend.closeDifference")}
            </p>
          </>
        ) : (
          <>
            <strong className="is-unknown">{t(`overview.trend.history.${cashHistoryState}`)}</strong>
            {cashHistoryState === "error" && (
              <OverviewInlineState state="error" onRetry={onRetry} retrying={retrying} />
            )}
          </>
        )}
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
          {deliveryState === "ready" ? (
            <dd>{t("overview.trend.deliveriesDone", { count: deliveryOverview?.stats.deliveredToday ?? 0 })}</dd>
          ) : (
            <dd className="is-state">{t(`overview.state.${deliveryState}`)}</dd>
          )}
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
