import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BadgeInfo,
  CheckCircle2,
  CircleGauge,
  Clock3,
  FlaskConical,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ImpactCockpit as ImpactCockpitData, ImpactMetric } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

type Props = { data: ImpactCockpitData };

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

const qualityLabelKeys = {
  EXCELLENT: "impact.quality.excellent",
  GOOD: "impact.quality.good",
  LIMITED: "impact.quality.limited",
  INSUFFICIENT: "impact.quality.insufficient",
} as const;

const evidenceLabelKeys: Record<string, string> = {
  dueDeadlines: "impact.evidence.dueDeadlines",
  breachedDeadlines: "impact.evidence.breachedDeadlines",
  closedSessions: "impact.evidence.closedSessions",
  p50Minutes: "impact.evidence.p50Minutes",
  p95Minutes: "impact.evidence.p95Minutes",
  activeIngredients: "impact.evidence.activeIngredients",
  stockoutIngredients: "impact.evidence.stockoutIngredients",
  sentOrders: "impact.evidence.sentOrders",
  cancelledOrders: "impact.evidence.cancelledOrders",
  cancellationReasonCoverage: "impact.evidence.cancellationReasonCoverage",
  closedRegisters: "impact.evidence.closedRegisters",
  reconciledRegisters: "impact.evidence.reconciledRegisters",
  expectedCashCents: "impact.evidence.expectedCashCents",
  absoluteDivergenceCents: "impact.evidence.absoluteDivergenceCents",
  signedDivergenceCents: "impact.evidence.signedDivergenceCents",
  deliveredOrders: "impact.evidence.deliveredOrders",
  promisedOrders: "impact.evidence.promisedOrders",
  frozenPromiseCoverage: "impact.evidence.frozenPromiseCoverage",
  p50DelayMinutes: "impact.evidence.p50DelayMinutes",
  p95DelayMinutes: "impact.evidence.p95DelayMinutes",
  eligibleExposures: "impact.evidence.eligibleExposures",
  exposedRecommendations: "impact.evidence.exposedRecommendations",
  decidedRecommendations: "impact.evidence.decidedRecommendations",
  feedbackDecisions: "impact.evidence.feedbackDecisions",
  acceptedRecommendations: "impact.evidence.acceptedRecommendations",
  grossEstimatedValueCents: "impact.evidence.grossEstimatedValueCents",
  recordedAiCostCents: "impact.evidence.recordedAiCostCents",
  estimatedNetValueCents: "impact.evidence.estimatedNetValueCents",
  observedOutcomes: "impact.evidence.observedOutcomes",
  resolvedOutcomes: "impact.evidence.resolvedOutcomes",
  estimatedMinutesProtected: "impact.evidence.estimatedMinutesProtected",
  averageTicketCents: "impact.evidence.averageTicketCents",
};

export function ImpactCockpit({ data }: Props) {
  const { t } = useTranslation();
  return (
    <section className="impact" aria-labelledby="impact-title">
      <header className="impact-hero">
        <div>
          <span className="impact-kicker">
            <Sparkles size={14} aria-hidden="true" /> {t("impact.kicker")}
          </span>
          <h2 id="impact-title">{t("impact.title")}</h2>
          <p>
            {t("impact.introPrefix", { days: data.baselineWindow.days })}{" "}
            <strong>{data.timezone}</strong>.
          </p>
        </div>
        <div
          className="impact-score"
          aria-label={t("impact.qualityScoreAria", {
            score: data.summary.averageQualityScore,
          })}
        >
          <CircleGauge size={22} aria-hidden="true" />
          <strong>{data.summary.averageQualityScore}</strong>
          <span>{t("impact.qualityAverage")}</span>
        </div>
      </header>

      <div className="impact-summary" aria-label={t("impact.summaryAria")}>
        <SummaryFact tone="good" value={data.summary.improved} label={t("impact.summary.improved")} />
        <SummaryFact tone="bad" value={data.summary.worsened} label={t("impact.summary.worsened")} />
        <SummaryFact tone="neutral" value={data.summary.stable} label={t("impact.summary.stable")} />
        <SummaryFact tone="muted" value={data.summary.insufficient} label={t("impact.summary.noSample")} />
      </div>

      <aside className="impact-honesty" aria-label={t("impact.honestyAria")}>
        <FlaskConical size={18} aria-hidden="true" />
        <div>
          <strong>{t("impact.honestyTitle")}</strong>
          <p>{data.semantics.note}</p>
        </div>
      </aside>

      {data.dataCoverage.isCurrentPartial && (
        <aside className="impact-honesty is-partial" role="status" aria-label={t("impact.partialAria")}>
          <Clock3 size={18} aria-hidden="true" />
          <div>
            <strong>{t("impact.partialTitle")}</strong>
            <p>
              {t("impact.partialBody", {
                current: displayDataThrough(data.dataCoverage.currentEndExclusiveAt, data.timezone),
                baseline: displayDataThrough(data.dataCoverage.baselineEndExclusiveAt, data.timezone),
              })}
            </p>
          </div>
        </aside>
      )}

      <div className="impact-grid">
        {data.metrics.map((metric) => (
          <MetricCard key={metric.key} metric={metric} />
        ))}
      </div>

      <footer className="impact-footer">
        <ShieldCheck size={15} aria-hidden="true" />
        {t("impact.footer", {
          from: displayDate(data.window.from),
          to: displayDate(data.window.to),
          baselineFrom: displayDate(data.baselineWindow.from),
          baselineTo: displayDate(data.baselineWindow.to),
          updated: new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(data.generatedAt)),
        })}
      </footer>
    </section>
  );
}

function displayDataThrough(value: string, timezone: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(value));
}

function MetricCard({ metric }: { metric: ImpactMetric }) {
  const { t } = useTranslation();
  const direction = metric.comparison?.direction;
  const DirectionIcon =
    direction === "IMPROVED"
      ? ArrowUpRight
      : direction === "WORSENED"
        ? ArrowDownRight
        : ArrowRight;
  const qualityTone = metric.quality.grade.toLowerCase();

  return (
    <article className={`impact-card is-${direction?.toLowerCase() ?? "unknown"}`}>
      <header>
        <span className="impact-card-label">{metric.label}</span>
        <span
          className={`impact-quality is-${qualityTone}`}
          title={metric.quality.issues.join(" ") || t("impact.qualityOk")}
        >
          {t(qualityLabelKeys[metric.quality.grade])} · {metric.quality.score}
        </span>
      </header>

      <div className="impact-value-row">
        <strong className="impact-value">{formatMetric(t, metric.value, metric.unit)}</strong>
        {metric.comparison && (
          <span className={`impact-trend is-${direction?.toLowerCase()}`}>
            <DirectionIcon size={15} aria-hidden="true" />
            {directionLabel(t, metric.comparison.direction)}
          </span>
        )}
      </div>

      <p className="impact-definition">{metric.definition}</p>

      <div className="impact-baseline">
        <span>
          {t("impact.card.baseline")}
          <strong>{formatMetric(t, metric.baseline?.value ?? null, metric.unit)}</strong>
        </span>
        <span>
          {t("impact.card.coverage")}
          <strong>{Math.round(metric.coverage * 100)}%</strong>
        </span>
        <span>
          {t("impact.card.sample")}
          <strong>{metric.sampleSize}</strong>
        </span>
      </div>

      <details className="impact-drilldown">
        <summary>{t("impact.card.drilldown")}</summary>
        <div className="impact-drilldown-body">
          <dl>
            <div>
              <dt>{t("impact.card.formula")}</dt>
              <dd>{metric.formulaVersion}</dd>
            </div>
            <div>
              <dt>{t("impact.card.attribution")}</dt>
              <dd>{attributionLabel(t, metric.attributionMethod)}</dd>
            </div>
            <div>
              <dt>{t("impact.card.numeratorDenominator")}</dt>
              <dd>{metric.numerator ?? "—"} / {metric.denominator ?? "—"}</dd>
            </div>
          </dl>

          {Object.keys(metric.evidence).length > 0 && (
            <div className="impact-evidence" aria-label={t("impact.card.evidenceAria")}>
              {Object.entries(metric.evidence).map(([key, value]) => (
                <span key={key}>
                  {evidenceLabelKeys[key] ? t(evidenceLabelKeys[key]!) : readableKey(key)}
                  <strong>{formatEvidence(key, value)}</strong>
                </span>
              ))}
            </div>
          )}

          {metric.quality.issues.length > 0 && (
            <ul className="impact-issues">
              {metric.quality.issues.map((issue) => (
                <li key={issue}>
                  <TriangleAlert size={14} aria-hidden="true" /> {issue}
                </li>
              ))}
            </ul>
          )}

          {metric.breakdown.length > 0 && (
            <div className="impact-breakdown">
              <strong>{t("impact.card.breakdown")}</strong>
              <ul>
                {metric.breakdown.map((row) => (
                  <li key={row.key}>
                    <span>{row.label}</span>
                    <strong>{row.value}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </article>
  );
}

function SummaryFact({
  value,
  label,
  tone,
}: {
  value: number;
  label: string;
  tone: "good" | "bad" | "neutral" | "muted";
}) {
  return (
    <span className={`is-${tone}`}>
      {tone === "good" ? <CheckCircle2 size={15} aria-hidden="true" /> : <BadgeInfo size={15} aria-hidden="true" />}
      <strong>{value}</strong> {label}
    </span>
  );
}

function formatMetric(t: Translator, value: number | null, unit: ImpactMetric["unit"]): string {
  if (value === null) return t("impact.units.noSample");
  if (unit === "cents") return formatCurrency(value);
  if (unit === "percent") return `${formatNumber(value)}%`;
  if (unit === "minutes") return `${formatNumber(value)} min`;
  return t("impact.units.ingredients", {
    count: value,
    value: formatNumber(value),
  });
}

function formatEvidence(key: string, value: number | string | null): string {
  if (value === null) return "—";
  if (typeof value === "string") return value;
  if (key.endsWith("Cents")) return formatCurrency(value);
  if (key.toLowerCase().includes("coverage")) return `${Math.round(value * 100)}%`;
  if (key.toLowerCase().includes("minutes")) return `${formatNumber(value)} min`;
  return formatNumber(value);
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value);
}

function displayDate(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function directionLabel(t: Translator, direction: NonNullable<ImpactMetric["comparison"]>["direction"]): string {
  return direction === "IMPROVED"
    ? t("impact.direction.improved")
    : direction === "WORSENED"
      ? t("impact.direction.worsened")
      : t("impact.direction.stable");
}

function attributionLabel(t: Translator, value: string): string {
  const keys: Record<string, string> = {
    DIRECT_OPERATIONAL_OBSERVATION: "impact.attribution.directOperational",
    DIRECT_FINANCIAL_OBSERVATION: "impact.attribution.directFinancial",
    POINT_IN_TIME_OBSERVATION: "impact.attribution.pointInTime",
    EXPOSURE_FUNNEL: "impact.attribution.exposureFunnel",
    HUMAN_FEEDBACK_ONLY: "impact.attribution.humanFeedbackOnly",
    OBSERVATIONAL_HEURISTIC_NOT_CAUSAL: "impact.attribution.observationalHeuristic",
  };
  const key = keys[value];
  return key ? t(key) : readableKey(value);
}

function readableKey(value: string): string {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
