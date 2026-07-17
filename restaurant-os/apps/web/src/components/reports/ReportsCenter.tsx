import { useQuery } from "@tanstack/react-query";
import "../../reports.css";
import "../../customers.css";
import {
  formatCurrency,
  formatDate as fmtDate,
  formatDateTime as fmtDateTime,
} from "../../ui/formatters";
import {
  BarChart3,
  CalendarDays,
  ChefHat,
  CreditCard,
  Download,
  Landmark,
  Lock,
  Package,
  Printer,
  RefreshCcw,
  Sparkles,
  Table2,
  Users,
  Utensils,
} from "lucide-react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FileText,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ImpactCockpit as ImpactCockpitData, type ReportRange } from "../../lib/api";
import { dashboardReportPath, parseDashboardRoute } from "../../lib/dashboard-route";
import { csvRow, impactMetricRows } from "../../lib/impact-cockpit";
import { ImpactCockpit } from "../impact/ImpactCockpit";
import { PrintButton } from "../documents/PrintButton";
import { Skeleton } from "../../ui/components";

type Props = { token: string | null; canView: boolean; canExport: boolean };

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

type Tab =
  | "overview"
  | "impact"
  | "reconciliation"
  | "consistency"
  | "payments"
  | "products"
  | "cash"
  | "tables"
  | "production"
  | "inventory"
  | "customers"
  | "reservations";

const tabs: { id: Tab; labelKey: string; icon: React.ReactNode }[] = [
  { id: "overview", labelKey: "reports.tabs.overview", icon: <BarChart3 size={15} /> },
  { id: "impact", labelKey: "reports.tabs.impact", icon: <Sparkles size={15} /> },
  { id: "reconciliation", labelKey: "reports.tabs.reconciliation", icon: <ShieldCheck size={15} /> },
  { id: "consistency", labelKey: "reports.tabs.consistency", icon: <Activity size={15} /> },
  { id: "payments", labelKey: "reports.tabs.payments", icon: <CreditCard size={15} /> },
  { id: "products", labelKey: "reports.tabs.products", icon: <Utensils size={15} /> },
  { id: "cash", labelKey: "reports.tabs.cash", icon: <Landmark size={15} /> },
  { id: "tables", labelKey: "reports.tabs.tables", icon: <Table2 size={15} /> },
  { id: "production", labelKey: "reports.tabs.production", icon: <ChefHat size={15} /> },
  { id: "inventory", labelKey: "reports.tabs.inventory", icon: <Package size={15} /> },
  { id: "customers", labelKey: "reports.tabs.customers", icon: <Users size={15} /> },
  { id: "reservations", labelKey: "reports.tabs.reservations", icon: <CalendarDays size={15} /> },
];

type Preset = "today" | "yesterday" | "7d" | "30d" | "month" | "lastMonth" | "custom";

export function ReportsCenter({ token, canView, canExport }: Props) {
  // Alias para nao colidir com a variavel `t` do map de abas abaixo.
  const { t: translate } = useTranslation();
  const [tab, setTab] = useState<Tab>(initialTabFromLocation);
  const [preset, setPreset] = useState<Preset>("today");
  const [custom, setCustom] = useState<ReportRange>(() => ({
    from: localDate(new Date()),
    to: localDate(new Date()),
  }));

  const range = useMemo(() => resolvePreset(preset, custom), [preset, custom]);

  const query = useQuery({
    queryKey: ["report", tab, range.from, range.to],
    queryFn: () => fetchReport(token as string, tab, range),
    enabled: Boolean(token && canView),
  });

  useEffect(() => {
    const syncTab = () => setTab(initialTabFromLocation());
    window.addEventListener("popstate", syncTab);
    return () => window.removeEventListener("popstate", syncTab);
  }, []);

  function selectTab(nextTab: Tab) {
    const nextPath = dashboardReportPath(nextTab);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    setTab(nextTab);
  }

  function moveTabFocus(event: React.KeyboardEvent<HTMLAnchorElement>, current: Tab) {
    const currentIndex = tabs.findIndex((item) => item.id === current);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    if (!next) return;
    selectTab(next.id);
    window.requestAnimationFrame(() => {
      document.getElementById(`report-tab-${next.id}`)?.focus();
    });
  }

  function printCurrentReport() {
    const cleanup = () => document.body.classList.remove("printing-report");
    window.addEventListener("afterprint", cleanup, { once: true });
    document.body.classList.add("printing-report");
    window.requestAnimationFrame(() => window.print());
  }

  if (!canView) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>{translate("common.accessRestricted")}</strong>
        <span>{translate("reports.noPermission")}</span>
      </div>
    );
  }

  return (
    <div className="rep-page">
      <header className="rep-head no-print">
        <div>
          <span className="cc-kicker">
            <BarChart3 size={13} />
            {translate("nav.group.management")}
          </span>
          <h2>{translate("nav.reports.label")}</h2>
        </div>
        <div className="rep-actions">
          <button className="cust-ghost" onClick={() => query.refetch()}>
            <RefreshCcw size={14} /> {translate("nav.refresh")}
          </button>
          {canExport && (
            <button
              className="cust-ghost"
              onClick={() => exportCsv(translate, tab, query.data)}
              disabled={!query.data}
            >
              <Download size={14} /> CSV
            </button>
          )}
          <button className="cust-ghost" onClick={printCurrentReport}>
            <Printer size={14} /> {translate("reports.printScreen")}
          </button>
          <PrintButton
            load={(token) => api.documents.dailyReport(token, range)}
            reference={{ type: 'report', id: 'daily' }}
            permission="document.print_report"
            label={translate("reports.dailyReport")}
            icon={<FileText size={14} />}
          />
        </div>
      </header>

      <div className="rep-toolbar no-print">
        <div className="rep-presets">
          {(
            [
              ["today", translate("reports.presets.today")],
              ["yesterday", translate("reports.presets.yesterday")],
              ["7d", translate("reports.presets.last7")],
              ["30d", translate("reports.presets.last30")],
              ["month", translate("reports.presets.month")],
              ["lastMonth", translate("reports.presets.lastMonth")],
            ] as [Preset, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={preset === id ? "is-active" : ""}
              onClick={() => setPreset(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="rep-range">
          <input
            type="date"
            aria-label={translate("reports.range.fromAria")}
            value={range.from}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, from: e.target.value }));
            }}
          />
          <span>{translate("reports.range.to")}</span>
          <input
            type="date"
            aria-label={translate("reports.range.toAria")}
            value={range.to}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, to: e.target.value }));
            }}
          />
        </div>
      </div>

      <div className="rep-print-header print-only">
        <strong>{translate("reports.print.title")}</strong>
        <span>
          {translate("reports.print.period", {
            from: formatDate(range.from),
            to: formatDate(range.to),
            issuedAt: fmtDateTime(new Date().toISOString()),
          })}
        </span>
      </div>

      <nav className="rep-tabs no-print" aria-label={translate("reports.tabsAria")} role="tablist">
        {tabs.map((t) => (
          <a
            key={t.id}
            id={`report-tab-${t.id}`}
            href={dashboardReportPath(t.id)}
            role="tab"
            aria-controls="report-panel"
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? "is-active" : ""}
            onClick={(event) => {
              event.preventDefault();
              selectTab(t.id);
            }}
            onKeyDown={(event) => moveTabFocus(event, t.id)}
          >
            {t.icon}
            {translate(t.labelKey)}
          </a>
        ))}
      </nav>

      <div
        id="report-panel"
        className="rep-body"
        role="tabpanel"
        aria-labelledby={`report-tab-${tab}`}
        aria-live="polite"
        aria-busy={query.isLoading}
      >
        {query.isLoading ? (
          <div role="status">
            <span className="ros-sr-only">{translate("reports.loading")}</span>
            <div aria-hidden="true" style={{ display: "grid", gap: 14 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 12,
                }}
              >
                {[0, 1, 2, 3].map((index) => (
                  <Skeleton key={index} height={84} radius={14} />
                ))}
              </div>
              <Skeleton height={240} radius={14} />
              <Skeleton height={140} radius={14} />
            </div>
          </div>
        ) : query.isError ? (
          <div className="cust-form-error" role="alert">
            {translate("reports.loadError")}
            <button className="cust-ghost" onClick={() => query.refetch()}>
              {translate("reports.retry")}
            </button>
          </div>
        ) : (
          <ReportContent tab={tab} data={query.data} />
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- content */

function ReportContent({ tab, data }: { tab: Tab; data: unknown }) {
  if (!data) return <Empty />;
  switch (tab) {
    case "overview":
      return <OverviewPanelV2 d={data as ReportData["overview"]} />;
    case "impact":
      return <ImpactCockpit data={data as ReportData["impact"]} />;
    case "reconciliation":
      return <ReconciliationPanel d={data as ReportData["reconciliation"]} />;
    case "consistency":
      return <ConsistencyPanel d={data as ReportData["consistency"]} />;
    case "payments":
      return <PaymentsPanel d={data as ReportData["payments"]} />;
    case "products":
      return <ProductsPanel d={data as ReportData["products"]} />;
    case "cash":
      return <CashPanel d={data as ReportData["cash"]} />;
    case "tables":
      return <TablesPanel d={data as ReportData["tables"]} />;
    case "production":
      return <ProductionPanel d={data as ReportData["production"]} />;
    case "inventory":
      return <InventoryPanel d={data as ReportData["inventory"]} />;
    case "customers":
      return <CustomersPanel d={data as ReportData["customers"]} />;
    case "reservations":
      return <ReservationsPanel d={data as ReportData["reservations"]} />;
    default:
      return <Empty />;
  }
}

type ReportData = {
  overview: Awaited<ReturnType<typeof api.reportOverview>>;
  impact: Awaited<ReturnType<typeof api.impactCockpit>>;
  reconciliation: Awaited<ReturnType<typeof api.reportReconciliation>>;
  consistency: Awaited<ReturnType<typeof api.reportConsistency>>;
  payments: Awaited<ReturnType<typeof api.reportPayments>>;
  products: Awaited<ReturnType<typeof api.reportProducts>>;
  cash: Awaited<ReturnType<typeof api.reportCash>>;
  tables: Awaited<ReturnType<typeof api.reportTables>>;
  production: Awaited<ReturnType<typeof api.reportProduction>>;
  inventory: Awaited<ReturnType<typeof api.reportInventory>>;
  customers: Awaited<ReturnType<typeof api.reportCustomers>>;
  reservations: Awaited<ReturnType<typeof api.reportReservations>>;
};

function OverviewPanelV2({ d }: { d: ReportData["overview"] }) {
  const { t } = useTranslation();
  const indicators = d.indicators ?? fallbackOverviewIndicators(d);
  const diagnostics =
    d.diagnostics ?? fallbackOverviewDiagnostics(t, d, indicators);
  const diagnosticClass =
    diagnostics.status === "CRITICAL"
      ? "is-critical"
      : diagnostics.status === "ATTENTION"
        ? "is-attention"
        : "is-ok";
  const paymentDelta = indicators.receiptsVsClosedBillsDeltaCents;

  return (
    <>
      <section className={`rep-executive ${diagnosticClass}`}>
        <div className="rep-executive-main">
          <span className="rep-eyebrow">{t("reports.overview.executiveSummary")}</span>
          <h2>{diagnostics.title}</h2>
          <p>{diagnostics.message}</p>
          <div className="rep-executive-facts">
            <span>
              <strong>{money(d.sales.netSalesCents)}</strong>
              {t("reports.overview.facts.netSales")}
            </span>
            <span>
              <strong>{money(d.payments.totalCents)}</strong>
              {t("reports.overview.facts.received")}
            </span>
            <span>
              <strong>{indicators.grossMarginPercent}%</strong>
              {t("reports.overview.facts.grossMargin")}
            </span>
          </div>
        </div>
        <div className="rep-diagnostic-list">
          {diagnostics.items.slice(0, 4).map((item) => (
            <article key={item.key} className={`rep-diagnostic is-${item.severity.toLowerCase()}`}>
              <div>
                <span>{severityUiLabel(t, item.severity)}</span>
                <strong>{item.title}</strong>
              </div>
              <p>{item.message}</p>
              <small>{item.action}</small>
            </article>
          ))}
        </div>
      </section>

      <MetricsGrid
        items={[
          {
            label: t("reports.overview.metrics.netSales"),
            value: money(d.sales.netSalesCents),
            big: true,
            hint: t("reports.overview.metrics.netSalesHint"),
            source: t("reports.overview.sources.bills"),
          },
          {
            label: t("reports.overview.metrics.avgTicket"),
            value: money(d.sales.averageTicketCents),
            hint: t("reports.overview.metrics.avgTicketHint"),
            source: t("reports.overview.sources.bills"),
          },
          {
            label: t("reports.overview.metrics.billsClosed"),
            value: String(d.sales.billsClosed),
            hint: t("reports.overview.metrics.billsClosedHint"),
            source: t("reports.overview.sources.closing"),
          },
          {
            label: t("reports.overview.metrics.itemsSold"),
            value: String(d.sales.itemsSold),
            hint: t("reports.overview.metrics.itemsSoldHint", {
              value: indicators.averageItemsPerBill,
            }),
            source: t("reports.overview.sources.orders"),
          },
          {
            label: t("reports.overview.metrics.received"),
            value: money(d.payments.totalCents),
            hint: t("reports.overview.metrics.receivedHint", {
              percent: indicators.paymentCoveragePercent,
            }),
            source: t("reports.overview.sources.payments"),
            tone: paymentDelta === 0 ? "ok" : "attention",
          },
          {
            label: t("reports.overview.metrics.cmv"),
            value: (
              <>
                {money(d.inventory.cmvCents)}{" "}
                <small className="rep-metric-sub">{d.inventory.cmvPercent}%</small>
              </>
            ),
            hint: t("reports.overview.metrics.cmvHint"),
            source: t("reports.overview.sources.inventory"),
            tone:
              d.inventory.cmvPercent >= 45
                ? "danger"
                : d.inventory.cmvPercent >= 35
                  ? "attention"
                  : "ok",
          },
          {
            label: t("reports.overview.metrics.grossMargin"),
            value: money(d.inventory.marginCents),
            hint: t("reports.overview.metrics.grossMarginHint", {
              percent: indicators.grossMarginPercent,
            }),
            source: t("reports.overview.sources.salesMinusCmv"),
          },
          {
            label: t("reports.overview.metrics.serviceFee"),
            value: money(d.sales.serviceFeeCents),
            hint: t("reports.overview.metrics.serviceFeeHint", {
              percent: indicators.serviceFeePercent,
            }),
            source: t("reports.overview.sources.bills"),
          },
        ]}
      />

      <div className="rep-cols">
        <Section
          title={t("reports.overview.sections.paymentsByMethod")}
          description={t("reports.overview.sections.paymentsByMethodDesc")}
        >
          <Bars
            rows={[
              [t("reports.methods.cash"), d.payments.cashCents],
              [t("reports.methods.credit"), d.payments.creditMachineCents],
              [t("reports.methods.debit"), d.payments.debitMachineCents],
              [t("reports.methods.pix"), d.payments.pixExternalCents],
              [t("reports.methods.voucher"), d.payments.voucherCents],
            ]}
          />
        </Section>
        <Section
          title={t("reports.overview.sections.operation")}
          description={t("reports.overview.sections.operationDesc")}
        >
          <KeyVals
            rows={[
              [t("reports.overview.keyvals.sessions"), String(d.operations.sessionsCount)],
              [t("reports.overview.keyvals.tablesServed"), String(d.operations.tablesServed)],
              [
                t("reports.overview.keyvals.avgTableTime"),
                t("reports.minutes", { value: d.operations.averageSessionMinutes }),
              ],
              [t("reports.overview.keyvals.ticketsDelivered"), String(d.operations.ticketsDelivered)],
              [t("reports.overview.keyvals.reservations"), String(d.operations.reservationsCount)],
              [t("reports.overview.keyvals.noShows"), String(d.operations.noShowCount)],
              [t("reports.overview.keyvals.losses"), money(d.inventory.wasteCostCents)],
              [t("reports.overview.keyvals.purchases"), money(d.inventory.purchasesCents)],
            ]}
          />
        </Section>
      </div>

      <div className="rep-cols">
        <Section
          title={t("reports.overview.sections.financialReading")}
          description={t("reports.overview.sections.financialReadingDesc")}
        >
          <ReportTable
            columns={[
              t("reports.columns.line"),
              t("reports.columns.value"),
              t("reports.columns.reason"),
            ]}
            rows={[
              [
                t("reports.overview.reading.grossSales"),
                money(d.sales.grossSalesCents),
                t("reports.overview.reading.grossSalesWhy"),
              ],
              [
                t("reports.overview.reading.serviceFee"),
                money(d.sales.serviceFeeCents),
                t("reports.overview.reading.serviceFeeWhy"),
              ],
              [
                t("reports.overview.reading.discounts"),
                money(d.sales.discountCents),
                t("reports.overview.reading.discountsWhy"),
              ],
              [
                t("reports.overview.reading.netSales"),
                money(d.sales.netSalesCents),
                t("reports.overview.reading.netSalesWhy"),
              ],
              [
                t("reports.overview.reading.received"),
                money(d.payments.totalCents),
                t("reports.overview.reading.receivedWhy"),
              ],
              [
                t("reports.overview.reading.difference"),
                signedMoney(paymentDelta),
                t("reports.overview.reading.differenceWhy"),
              ],
            ]}
            empty={t("reports.overview.reading.empty")}
          />
        </Section>
        <Section
          title={t("reports.overview.sections.whyTrust")}
          description={t("reports.overview.sections.whyTrustDesc")}
        >
          <div className="rep-source-grid">
            {[
              [
                t("reports.overview.trust.sales"),
                t("reports.overview.trust.salesSource"),
                t("reports.overview.trust.salesReason"),
              ],
              [
                t("reports.overview.trust.receipts"),
                t("reports.overview.trust.receiptsSource"),
                t("reports.overview.trust.receiptsReason"),
              ],
              [
                t("reports.overview.trust.cmv"),
                t("reports.overview.trust.cmvSource"),
                t("reports.overview.trust.cmvReason"),
              ],
              [
                t("reports.overview.trust.operation"),
                t("reports.overview.trust.operationSource"),
                t("reports.overview.trust.operationReason"),
              ],
            ].map(([label, source, reason]) => (
              <article key={label}>
                <span>{label}</span>
                <strong>{source}</strong>
                <p>{reason}</p>
              </article>
            ))}
          </div>
        </Section>
      </div>

      <Section
        title={t("reports.overview.sections.alertReasons")}
        description={t("reports.overview.sections.alertReasonsDesc")}
      >
        <div className="rep-reason-list">
          {diagnostics.items.map((item) => (
            <article key={item.key} className={`rep-reason is-${item.severity.toLowerCase()}`}>
              <header>
                <span>{severityUiLabel(t, item.severity)}</span>
                <strong>{item.title}</strong>
              </header>
              <p>{item.reason}</p>
              <small>{t("reports.overview.origin", { source: item.source })}</small>
            </article>
          ))}
        </div>
      </Section>
    </>
  );
}

const severityKey: Record<string, string> = {
  INFO: "reports.severity.info",
  LOW: "reports.severity.low",
  MEDIUM: "reports.severity.medium",
  HIGH: "reports.severity.high",
  CRITICAL: "reports.severity.critical",
};

function ConsistencyPanel({ d }: { d: ReportData["consistency"] }) {
  const { t } = useTranslation();
  const tone =
    d.status === "OK"
      ? "is-ok"
      : d.status === "CRITICAL"
        ? "is-crit"
        : "is-bad";
  const title =
    d.status === "OK"
      ? t("reports.consistency.okTitle")
      : d.status === "CRITICAL"
        ? t("reports.consistency.criticalTitle")
        : t("reports.consistency.attentionTitle");
  return (
    <>
      <div className={`rep-recon-banner ${tone}`}>
        {d.status === "OK" ? (
          <CheckCircle2 size={20} />
        ) : (
          <AlertTriangle size={20} />
        )}
        <div>
          <strong>{title}</strong>
          <span>
            {t("reports.consistency.summary", {
              ok: d.totals.ok,
              checks: d.totals.checks,
              issues: d.totals.issues,
            })}
          </span>
        </div>
      </div>

      <ul className="rep-recon-list">
        {d.checks.map((c) => (
          <li key={c.key} className={c.count > 0 ? "is-bad" : "is-ok"}>
            <span className="rep-recon-icon">
              {c.count > 0 ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
            </span>
            <div className="rep-recon-text">
              <strong>
                {c.label}
                <span className={`rep-sev rep-sev-${c.severity.toLowerCase()}`}>
                  {severityKey[c.severity] ? t(severityKey[c.severity]) : c.severity}
                </span>
              </strong>
              <span>{c.message}</span>
            </div>
            {c.count > 0 && <span className="rep-recon-badge">{c.count}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

function ReconciliationPanel({ d }: { d: ReportData["reconciliation"] }) {
  const { t } = useTranslation();
  const s = d.summary;
  return (
    <>
      <div
        className={
          d.allOk ? "rep-recon-banner is-ok" : "rep-recon-banner is-bad"
        }
      >
        {d.allOk ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
        <div>
          <strong>
            {d.allOk
              ? t("reports.reconciliation.okTitle")
              : t("reports.reconciliation.issuesTitle")}
          </strong>
          <span>
            {d.allOk
              ? t("reports.reconciliation.okMessage")
              : t("reports.reconciliation.issuesMessage")}
          </span>
        </div>
      </div>

      <ul className="rep-recon-list">
        {d.checks.map((c) => (
          <li key={c.key} className={c.ok ? "is-ok" : "is-bad"}>
            <span className="rep-recon-icon">
              {c.ok ? <CheckCircle2 size={17} /> : <XCircle size={17} />}
            </span>
            <div className="rep-recon-text">
              <strong>{c.label}</strong>
              {c.leftLabel && (
                <span>
                  {c.leftLabel}: {money(c.leftCents ?? 0)} · {c.rightLabel}:{" "}
                  {money(c.rightCents ?? 0)} · Δ {money(c.deltaCents ?? 0)}
                </span>
              )}
              {c.note && <span>{c.note}</span>}
            </div>
          </li>
        ))}
      </ul>

      <MetricsGrid
        items={[
          {
            label: t("reports.reconciliation.sales"),
            value: money(s.sales.totalCents),
          },
          { label: t("reports.reconciliation.received"), value: money(s.payments.totalCents) },
          { label: t("reports.reconciliation.inCash"), value: money(s.payments.inCashCents) },
          { label: t("reports.reconciliation.outCash"), value: money(s.payments.outCashCents) },
          { label: t("reports.reconciliation.cmv"), value: money(s.cost.cmvCents) },
          { label: t("reports.reconciliation.purchases"), value: money(s.cost.purchasesCents) },
        ]}
      />
    </>
  );
}

function PaymentsPanel({ d }: { d: ReportData["payments"] }) {
  const { t } = useTranslation();
  const rec = d.reconciliation;
  return (
    <>
      <MetricsGrid
        items={[{ label: t("reports.payments.total"), value: money(d.totalCents), big: true }]}
      />
      {rec && (
        <MetricsGrid
          items={[
            { label: t("reports.payments.received"), value: money(rec.receivedCents) },
            { label: t("reports.payments.inCash"), value: money(rec.inCashRegisterCents) },
            { label: t("reports.payments.outCash"), value: money(rec.outsideCashCents) },
            {
              label: t("reports.payments.pendingOutside"),
              value: money(rec.pendingOutsideCents),
            },
          ]}
        />
      )}
      <ReportTable
        columns={[
          t("reports.columns.method"),
          t("reports.columns.payments"),
          t("reports.columns.value"),
          "%",
        ]}
        rows={d.methods.map((m) => [
          methodLabel(t, m.method),
          String(m.count),
          money(m.amountCents),
          `${m.percent}%`,
        ])}
        empty={t("reports.payments.empty")}
      />
    </>
  );
}

function ProductsPanel({ d }: { d: ReportData["products"] }) {
  const { t } = useTranslation();
  return (
    <ReportTable
      columns={[
        t("reports.columns.product"),
        t("reports.columns.category"),
        t("reports.columns.qty"),
        t("reports.columns.revenue"),
        t("reports.columns.cost"),
        t("reports.columns.margin"),
        t("reports.columns.marginPercent"),
      ]}
      rows={d.products.map((p) => [
        p.name,
        p.category,
        String(p.quantitySold),
        money(p.revenueCents),
        money(p.costCents),
        money(p.marginCents),
        `${p.marginPercent}%`,
      ])}
      empty={t("reports.products.empty")}
    />
  );
}

function CashPanel({ d }: { d: ReportData["cash"] }) {
  const { t } = useTranslation();
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.cash.closedCount"), value: String(d.summary.closedCount) },
          { label: t("reports.cash.withdrawals"), value: money(d.summary.withdrawalsCents) },
          { label: t("reports.cash.positiveDiff"), value: money(d.summary.positiveDifferenceCents) },
          { label: t("reports.cash.negativeDiff"), value: money(d.summary.negativeDifferenceCents) },
        ]}
      />
      <ReportTable
        columns={[
          t("reports.columns.opening"),
          t("reports.columns.openedBy"),
          t("reports.columns.closedBy"),
          t("reports.columns.expected"),
          t("reports.columns.counted"),
          t("reports.columns.difference"),
        ]}
        rows={d.registers.map((r) => [
          r.closedAt ? formatDateTime(r.closedAt) : "—",
          r.openedByUser ?? "—",
          r.closedByUser ?? "—",
          money(r.expectedCashCents),
          money(r.countedCashCents),
          money(r.differenceCents),
        ])}
        empty={t("reports.cash.empty")}
      />
    </>
  );
}

function TablesPanel({ d }: { d: ReportData["tables"] }) {
  const { t } = useTranslation();
  return (
    <ReportTable
      columns={[
        t("reports.columns.table"),
        t("reports.columns.sessions"),
        t("reports.columns.totalSold"),
        t("reports.columns.avgTicket"),
        t("reports.columns.avgTime"),
      ]}
      rows={d.tables.map((row) => [
        row.label,
        String(row.sessions),
        money(row.revenueCents),
        money(row.averageTicketCents),
        t("reports.minutes", { value: row.averageMinutes }),
      ])}
      empty={t("reports.tables.empty")}
    />
  );
}

function ProductionPanel({ d }: { d: ReportData["production"] }) {
  const { t } = useTranslation();
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.production.created"), value: String(d.summary.ticketsCreated) },
          { label: t("reports.production.delivered"), value: String(d.summary.ticketsDelivered) },
          {
            label: t("reports.production.avgPrep"),
            value: t("reports.minutes", { value: d.summary.avgPrepMinutes }),
          },
          {
            label: t("reports.production.avgToDeliver"),
            value: t("reports.minutes", { value: d.summary.avgToDeliverMinutes }),
          },
        ]}
      />
      <ReportTable
        columns={[
          t("reports.columns.station"),
          t("reports.columns.tickets"),
          t("reports.columns.avgTime"),
        ]}
        rows={d.stations.map((s) => [
          s.station,
          String(s.tickets),
          t("reports.minutes", { value: s.avgMinutes }),
        ])}
        empty={t("reports.production.empty")}
      />
    </>
  );
}

function InventoryPanel({ d }: { d: ReportData["inventory"] }) {
  const { t } = useTranslation();
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.inventory.cmv"), value: money(d.cmvCents), big: true },
          { label: t("reports.inventory.losses"), value: money(d.wasteCostCents) },
          { label: t("reports.inventory.purchases"), value: money(d.purchasesCents) },
        ]}
      />
      <Section title={t("reports.inventory.consumptionSection")}>
        <ReportTable
          columns={[
            t("reports.columns.ingredient"),
            t("reports.columns.quantity"),
            t("reports.columns.cost"),
          ]}
          rows={d.consumption.map((c) => [c.name, `${c.quantity} ${c.unit}`, money(c.costCents)])}
          empty={t("reports.inventory.empty")}
        />
      </Section>
    </>
  );
}

function CustomersPanel({ d }: { d: ReportData["customers"] }) {
  const { t } = useTranslation();
  return (
    <ReportTable
      columns={[
        t("reports.columns.customer"),
        t("reports.columns.visits"),
        t("reports.columns.totalSpent"),
        t("reports.columns.avgTicket"),
        t("reports.columns.lastVisit"),
      ]}
      rows={d.customers.map((c) => [
        c.name,
        String(c.visits),
        money(c.totalSpentCents),
        money(c.averageTicketCents),
        c.lastVisitAt ? formatDate(c.lastVisitAt.slice(0, 10)) : "—",
      ])}
      empty={t("reports.customers.empty")}
    />
  );
}

function ReservationsPanel({ d }: { d: ReportData["reservations"] }) {
  const { t } = useTranslation();
  return (
    <MetricsGrid
      items={[
        { label: t("reports.reservations.total"), value: String(d.total), big: true },
        { label: t("reports.reservations.confirmed"), value: String(d.confirmed) },
        { label: t("reports.reservations.seated"), value: String(d.seated) },
        { label: t("reports.reservations.cancelled"), value: String(d.cancelled) },
        { label: t("reports.reservations.noShow"), value: String(d.noShow) },
        { label: t("reports.reservations.conversion"), value: `${d.conversionRate}%` },
        { label: t("reports.reservations.noShowRate"), value: `${d.noShowRate}%` },
      ]}
    />
  );
}

/* ----------------------------------------------------------- shared UI */

function MetricsGrid({
  items,
}: {
  items: {
    label: string;
    value: React.ReactNode;
    big?: boolean;
    hint?: string;
    source?: string;
    tone?: "ok" | "attention" | "danger";
  }[];
}) {
  return (
    <div className="rep-metrics">
      {items.map((m) => (
        <div
          key={m.label}
          className={[
            "rep-metric",
            m.big ? "is-big" : "",
            m.tone ? `is-${m.tone}` : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <div className="rep-metric-top">
            <span>{m.label}</span>
            {m.source && <em>{m.source}</em>}
          </div>
          <strong>{m.value}</strong>
          {m.hint && <small>{m.hint}</small>}
        </div>
      ))}
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rep-section">
      <header className="rep-section-head">
        <h3>{title}</h3>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  );
}

function ReportTable({
  columns,
  rows,
  empty,
}: {
  columns: string[];
  rows: string[][];
  empty: string;
}) {
  if (rows.length === 0) return <div className="cust-muted">{empty}</div>;
  return (
    <div className="rep-table-wrap">
      <table className="rep-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Bars({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(([, v]) => v));
  return (
    <div className="rep-bars">
      {rows.map(([label, value]) => (
        <div key={label} className="rep-bar-row">
          <span className="rep-bar-label">{label}</span>
          <span className="rep-bar-track">
            <i style={{ width: `${(value / max) * 100}%` }} />
          </span>
          <span className="rep-bar-value">{money(value)}</span>
        </div>
      ))}
    </div>
  );
}

function KeyVals({ rows }: { rows: [string, string][] }) {
  return (
    <div className="rep-kv">
      {rows.map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}

function Empty() {
  const { t } = useTranslation();
  return <div className="cust-muted">{t("reports.empty")}</div>;
}

/* ----------------------------------------------------------- helpers */

function fallbackOverviewIndicators(
  d: ReportData["overview"],
): NonNullable<ReportData["overview"]["indicators"]> {
  return {
    paymentCoveragePercent:
      d.sales.netSalesCents > 0
        ? Math.round((d.payments.totalCents / d.sales.netSalesCents) * 1000) / 10
        : 0,
    grossMarginPercent:
      d.sales.netSalesCents > 0
        ? Math.round((d.inventory.marginCents / d.sales.netSalesCents) * 1000) / 10
        : 0,
    serviceFeePercent:
      d.sales.grossSalesCents > 0
        ? Math.round((d.sales.serviceFeeCents / d.sales.grossSalesCents) * 1000) / 10
        : 0,
    averageItemsPerBill:
      d.sales.billsClosed > 0
        ? Math.round((d.sales.itemsSold / d.sales.billsClosed) * 10) / 10
        : 0,
    receiptsVsClosedBillsDeltaCents: d.payments.totalCents - d.sales.netSalesCents,
    noShowRate:
      d.operations.reservationsCount > 0
        ? Math.round((d.operations.noShowCount / d.operations.reservationsCount) * 1000) / 10
        : 0,
  };
}

function fallbackOverviewDiagnostics(
  t: Translator,
  d: ReportData["overview"],
  indicators: NonNullable<ReportData["overview"]["indicators"]>,
): NonNullable<ReportData["overview"]["diagnostics"]> {
  const hasPaymentDelta = indicators.receiptsVsClosedBillsDeltaCents !== 0;
  const hasCmvAttention = d.inventory.cmvPercent >= 35;
  const severity: "LOW" | "MEDIUM" | "HIGH" =
    Math.abs(indicators.receiptsVsClosedBillsDeltaCents) >= 5000 ||
    d.inventory.cmvPercent >= 45
      ? "HIGH"
      : hasPaymentDelta || hasCmvAttention || d.inventory.lowStockCount > 0
        ? "MEDIUM"
        : "LOW";

  return {
    status: severity === "HIGH" ? "CRITICAL" : severity === "MEDIUM" ? "ATTENTION" : "OK",
    title:
      severity === "HIGH"
        ? t("reports.overview.fallback.criticalTitle")
        : severity === "MEDIUM"
          ? t("reports.overview.fallback.reviewTitle")
          : t("reports.overview.fallback.healthyTitle"),
    message:
      severity === "LOW"
        ? t("reports.overview.fallback.okMessage")
        : t("reports.overview.fallback.localMessage"),
    items: [
      {
        key: "fallback_overview",
        severity,
        title: hasPaymentDelta
          ? t("reports.overview.fallback.paymentDeltaTitle")
          : hasCmvAttention
            ? t("reports.overview.fallback.cmvTitle")
            : t("reports.overview.fallback.genericTitle"),
        message: hasPaymentDelta
          ? t("reports.overview.fallback.paymentDeltaMessage", {
              delta: signedMoney(indicators.receiptsVsClosedBillsDeltaCents),
            })
          : t("reports.overview.fallback.marginMessage", {
              percent: indicators.grossMarginPercent,
            }),
        reason: t("reports.overview.fallback.reason"),
        action: t("reports.overview.fallback.action"),
        source: "ReportOverview",
      },
    ],
  };
}

function fetchReport(token: string, tab: Tab, range: ReportRange): Promise<unknown> {
  switch (tab) {
    case "overview":
      return api.reportOverview(token, range);
    case "impact":
      return api.impactCockpit(token, range);
    case "reconciliation":
      return api.reportReconciliation(token, range);
    case "consistency":
      return api.reportConsistency(token);
    case "payments":
      return api.reportPayments(token, range);
    case "products":
      return api.reportProducts(token, range);
    case "cash":
      return api.reportCash(token, range);
    case "tables":
      return api.reportTables(token, range);
    case "production":
      return api.reportProduction(token, range);
    case "inventory":
      return api.reportInventory(token, range);
    case "customers":
      return api.reportCustomers(token, range);
    case "reservations":
      return api.reportReservations(token, range);
    default:
      return Promise.resolve(null);
  }
}

function exportCsv(t: Translator, tab: Tab, data: unknown) {
  if (!data) return;
  let columns: string[];
  let rows: (string | number)[][];
  const d = data as Record<string, unknown>;

  if (tab === "impact") {
    columns = [
      t("reports.csv.impact.indicator"),
      t("reports.csv.impact.value"),
      t("reports.csv.impact.unit"),
      t("reports.csv.impact.baseline"),
      t("reports.csv.impact.direction"),
      t("reports.csv.impact.sample"),
      t("reports.csv.impact.coverage"),
      t("reports.csv.impact.quality"),
      t("reports.csv.impact.score"),
      t("reports.csv.impact.formula"),
      t("reports.csv.impact.attribution"),
    ];
    rows = impactMetricRows(data as ImpactCockpitData);
  } else if (tab === "products") {
    columns = [
      t("reports.columns.product"),
      t("reports.columns.category"),
      t("reports.columns.qty"),
      t("reports.columns.revenue"),
      t("reports.columns.cost"),
      t("reports.columns.margin"),
      t("reports.columns.marginPercent"),
    ];
    rows = (d.products as ReportData["products"]["products"]).map((p) => [
      p.name, p.category, p.quantitySold, p.revenueCents / 100, p.costCents / 100, p.marginCents / 100, p.marginPercent,
    ]);
  } else if (tab === "payments") {
    columns = [
      t("reports.columns.method"),
      t("reports.columns.payments"),
      t("reports.columns.value"),
      "%",
    ];
    rows = (d.methods as ReportData["payments"]["methods"]).map((m) => [
      methodLabel(t, m.method), m.count, m.amountCents / 100, m.percent,
    ]);
  } else if (tab === "cash") {
    columns = [
      t("reports.columns.closedAt"),
      t("reports.columns.openedBy"),
      t("reports.columns.closedBy"),
      t("reports.columns.expected"),
      t("reports.columns.counted"),
      t("reports.columns.difference"),
    ];
    rows = (d.registers as ReportData["cash"]["registers"]).map((r) => [
      r.closedAt ?? "", r.openedByUser ?? "", r.closedByUser ?? "", r.expectedCashCents / 100, r.countedCashCents / 100, r.differenceCents / 100,
    ]);
  } else if (tab === "tables") {
    columns = [
      t("reports.columns.table"),
      t("reports.columns.sessions"),
      t("reports.columns.total"),
      t("reports.columns.avgTicket"),
      t("reports.columns.avgTime"),
    ];
    rows = (d.tables as ReportData["tables"]["tables"]).map((row) => [
      row.label, row.sessions, row.revenueCents / 100, row.averageTicketCents / 100, row.averageMinutes,
    ]);
  } else if (tab === "inventory") {
    columns = [
      t("reports.columns.ingredient"),
      t("reports.columns.quantity"),
      t("reports.columns.unit"),
      t("reports.columns.cost"),
    ];
    rows = (d.consumption as ReportData["inventory"]["consumption"]).map((c) => [
      c.name, c.quantity, c.unit, c.costCents / 100,
    ]);
  } else if (tab === "customers") {
    columns = [
      t("reports.columns.customer"),
      t("reports.columns.visits"),
      t("reports.columns.totalSpent"),
      t("reports.columns.avgTicket"),
    ];
    rows = (d.customers as ReportData["customers"]["customers"]).map((c) => [
      c.name, c.visits, c.totalSpentCents / 100, c.averageTicketCents / 100,
    ]);
  } else {
    columns = [t("reports.columns.metric"), t("reports.columns.value")];
    rows = Object.entries(flatten(d)).map(([k, v]) => [k, v]);
  }

  const csv = [columns, ...rows].map(csvRow).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `relatorio-${tab}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function initialTabFromLocation(): Tab {
  const route = parseDashboardRoute(window.location.pathname);
  if (route?.section === "reports" && route.entity?.type === "report") {
    const candidate = route.entity.id;
    if (tabs.some((item) => item.id === candidate)) return candidate;
  }
  return "overview";
}

function flatten(obj: Record<string, unknown>, prefix = ""): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "period") continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(out, flatten(v as Record<string, unknown>, `${prefix}${k}.`));
    } else if (typeof v === "number" || typeof v === "string") {
      out[`${prefix}${k}`] = v;
    }
  }
  return out;
}

function resolvePreset(preset: Preset, custom: ReportRange): { from: string; to: string } {
  const now = new Date();
  const day = (d: Date) => localDate(d);
  switch (preset) {
    case "today":
      return { from: day(now), to: day(now) };
    case "yesterday": {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      return { from: day(y), to: day(y) };
    }
    case "7d": {
      const s = new Date(now);
      s.setDate(s.getDate() - 6);
      return { from: day(s), to: day(now) };
    }
    case "30d": {
      const s = new Date(now);
      s.setDate(s.getDate() - 29);
      return { from: day(s), to: day(now) };
    }
    case "month":
      return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) };
    case "lastMonth": {
      const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const e = new Date(now.getFullYear(), now.getMonth(), 0);
      return { from: day(s), to: day(e) };
    }
    default:
      return { from: custom.from ?? day(now), to: custom.to ?? day(now) };
  }
}

function localDate(date: Date): string {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function money(cents: number): string {
  return formatCurrency(cents);
}

function signedMoney(cents: number): string {
  if (cents === 0) return money(0);
  return `${cents > 0 ? "+" : "-"}${money(Math.abs(cents))}`;
}

function severityUiLabel(t: Translator, severity: "LOW" | "MEDIUM" | "HIGH"): string {
  return severity === "HIGH"
    ? t("reports.severityFem.high")
    : severity === "MEDIUM"
      ? t("reports.severityFem.medium")
      : t("reports.severityFem.low");
}

function formatDate(value: string): string {
  return fmtDate(`${value}T00:00:00`);
}

function formatDateTime(value: string): string {
  return fmtDateTime(value);
}

const methodKey: Record<string, string> = {
  CASH: "reports.methods.cash",
  CREDIT_MACHINE: "reports.methods.credit",
  DEBIT_MACHINE: "reports.methods.debit",
  PIX_EXTERNAL: "reports.methods.pix",
  VOUCHER: "reports.methods.voucher",
  COURTESY: "reports.methods.courtesy",
  PENDING: "reports.methods.pending",
};

function methodLabel(t: Translator, method: string): string {
  const key = methodKey[method];
  return key ? t(key) : method;
}
