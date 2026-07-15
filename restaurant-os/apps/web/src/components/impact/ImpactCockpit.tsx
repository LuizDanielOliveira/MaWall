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
import type { ImpactCockpit as ImpactCockpitData, ImpactMetric } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";

type Props = { data: ImpactCockpitData };

const qualityLabel = {
  EXCELLENT: "Excelente",
  GOOD: "Boa",
  LIMITED: "Limitada",
  INSUFFICIENT: "Insuficiente",
} as const;

const evidenceLabels: Record<string, string> = {
  dueDeadlines: "Prazos vencidos",
  breachedDeadlines: "Prazos violados",
  closedSessions: "Sessões encerradas",
  p50Minutes: "P50",
  p95Minutes: "P95",
  activeIngredients: "Ingredientes ativos",
  stockoutIngredients: "Em ruptura",
  sentOrders: "Pedidos enviados",
  cancelledOrders: "Cancelados",
  cancellationReasonCoverage: "Motivos preenchidos",
  closedRegisters: "Caixas fechados",
  reconciledRegisters: "Caixas conciliados",
  expectedCashCents: "Esperado",
  absoluteDivergenceCents: "Divergência absoluta",
  signedDivergenceCents: "Saldo da divergência",
  deliveredOrders: "Entregas concluídas",
  promisedOrders: "Com promessa",
  frozenPromiseCoverage: "Promessa congelada",
  p50DelayMinutes: "Atraso P50",
  p95DelayMinutes: "Atraso P95",
  eligibleExposures: "Elegíveis",
  exposedRecommendations: "Expostas",
  decidedRecommendations: "Com decisão",
  feedbackDecisions: "Feedbacks decididos",
  acceptedRecommendations: "Aceitas",
  grossEstimatedValueCents: "Valor bruto estimado",
  recordedAiCostCents: "Custo de IA registrado",
  estimatedNetValueCents: "Valor líquido estimado",
  observedOutcomes: "Desfechos observados",
  resolvedOutcomes: "Desfechos resolvidos",
  estimatedMinutesProtected: "Minutos estimados protegidos",
  averageTicketCents: "Ticket médio observado",
};

export function ImpactCockpit({ data }: Props) {
  return (
    <section className="impact" aria-labelledby="impact-title">
      <header className="impact-hero">
        <div>
          <span className="impact-kicker">
            <Sparkles size={14} aria-hidden="true" /> Cockpit de impacto
          </span>
          <h2 id="impact-title">O que mudou na operação</h2>
          <p>
            Oito indicadores comparados com os {data.baselineWindow.days} dias
            anteriores, respeitando <strong>{data.timezone}</strong>.
          </p>
        </div>
        <div className="impact-score" aria-label={`Qualidade média ${data.summary.averageQualityScore} de 100`}>
          <CircleGauge size={22} aria-hidden="true" />
          <strong>{data.summary.averageQualityScore}</strong>
          <span>qualidade média</span>
        </div>
      </header>

      <div className="impact-summary" aria-label="Resumo da comparação">
        <SummaryFact tone="good" value={data.summary.improved} label="melhoraram" />
        <SummaryFact tone="bad" value={data.summary.worsened} label="pioraram" />
        <SummaryFact tone="neutral" value={data.summary.stable} label="estáveis" />
        <SummaryFact tone="muted" value={data.summary.insufficient} label="sem amostra" />
      </div>

      <aside className="impact-honesty" aria-label="Limite de interpretação">
        <FlaskConical size={18} aria-hidden="true" />
        <div>
          <strong>Leitura honesta do impacto</strong>
          <p>{data.semantics.note}</p>
        </div>
      </aside>

      {data.dataCoverage.isCurrentPartial && (
        <aside className="impact-honesty is-partial" role="status" aria-label="Janela parcial comparável">
          <Clock3 size={18} aria-hidden="true" />
          <div>
            <strong>Período atual ainda em andamento</strong>
            <p>
              Para evitar viés, a baseline foi cortada no mesmo tempo decorrido:
              atual até {displayDataThrough(data.dataCoverage.currentEndExclusiveAt, data.timezone)} e
              baseline até {displayDataThrough(data.dataCoverage.baselineEndExclusiveAt, data.timezone)}.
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
        Janela atual: {displayDate(data.window.from)} a {displayDate(data.window.to)} ·
        baseline: {displayDate(data.baselineWindow.from)} a {displayDate(data.baselineWindow.to)} ·
        atualizado {new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(data.generatedAt))}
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
          title={metric.quality.issues.join(" ") || "Cobertura e amostra adequadas."}
        >
          {qualityLabel[metric.quality.grade]} · {metric.quality.score}
        </span>
      </header>

      <div className="impact-value-row">
        <strong className="impact-value">{formatMetric(metric.value, metric.unit)}</strong>
        {metric.comparison && (
          <span className={`impact-trend is-${direction?.toLowerCase()}`}>
            <DirectionIcon size={15} aria-hidden="true" />
            {directionLabel(metric.comparison.direction)}
          </span>
        )}
      </div>

      <p className="impact-definition">{metric.definition}</p>

      <div className="impact-baseline">
        <span>
          baseline
          <strong>{formatMetric(metric.baseline?.value ?? null, metric.unit)}</strong>
        </span>
        <span>
          cobertura
          <strong>{Math.round(metric.coverage * 100)}%</strong>
        </span>
        <span>
          amostra
          <strong>{metric.sampleSize}</strong>
        </span>
      </div>

      <details className="impact-drilldown">
        <summary>Ver cálculo e evidências</summary>
        <div className="impact-drilldown-body">
          <dl>
            <div>
              <dt>Fórmula</dt>
              <dd>{metric.formulaVersion}</dd>
            </div>
            <div>
              <dt>Atribuição</dt>
              <dd>{attributionLabel(metric.attributionMethod)}</dd>
            </div>
            <div>
              <dt>Numerador / denominador</dt>
              <dd>{metric.numerator ?? "—"} / {metric.denominator ?? "—"}</dd>
            </div>
          </dl>

          {Object.keys(metric.evidence).length > 0 && (
            <div className="impact-evidence" aria-label="Evidências do cálculo">
              {Object.entries(metric.evidence).map(([key, value]) => (
                <span key={key}>
                  {evidenceLabels[key] ?? readableKey(key)}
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
              <strong>Detalhamento</strong>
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

function formatMetric(value: number | null, unit: ImpactMetric["unit"]): string {
  if (value === null) return "Sem amostra";
  if (unit === "cents") return formatCurrency(value);
  if (unit === "percent") return `${formatNumber(value)}%`;
  if (unit === "minutes") return `${formatNumber(value)} min`;
  return `${formatNumber(value)} ingrediente${value === 1 ? "" : "s"}`;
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

function directionLabel(direction: NonNullable<ImpactMetric["comparison"]>["direction"]): string {
  return direction === "IMPROVED" ? "melhorou" : direction === "WORSENED" ? "piorou" : "estável";
}

function attributionLabel(value: string): string {
  const labels: Record<string, string> = {
    DIRECT_OPERATIONAL_OBSERVATION: "observação operacional direta",
    DIRECT_FINANCIAL_OBSERVATION: "observação financeira direta",
    POINT_IN_TIME_OBSERVATION: "fotografia do estado atual",
    EXPOSURE_FUNNEL: "funil de exposição",
    HUMAN_FEEDBACK_ONLY: "somente feedback humano",
    OBSERVATIONAL_HEURISTIC_NOT_CAUSAL: "estimativa observacional, não causal",
  };
  return labels[value] ?? readableKey(value);
}

function readableKey(value: string): string {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
