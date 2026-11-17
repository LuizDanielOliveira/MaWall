import { useQuery, useQueryClient } from "@tanstack/react-query";
import "../../reports.css";
import "./reports-explorer.css";
import "../../customers.css";
// O painel de avaliacoes de canal e montado aqui (aba Canais) e traz consigo
// as classes .channel-review-*; sem a folha ele renderiza sem estilo nenhum.
import "../integrations/integrations.css";
import {
  formatCurrency,
  currentBranchDateKey,
  getActiveFormatting,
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
  MessageCircleQuestion,
  Package,
  Printer,
  Receipt,
  RefreshCcw,
  Sparkles,
  Sun,
  Table2,
  Users,
  Store,
  Utensils,
} from "lucide-react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ArrowRight,
  ArrowDownLeft,
  TrendingUp,
  Search,
  FileText,
  Info,
  Layers,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { ChannelReviewsPanel } from "../integrations/ChannelReviewsPanel";
import { GatewayPanel, GatewayStatementSection } from "./GatewayPanel";
import {
  api,
  type FullReport,
  type ReportRange,
  type RefundReport,
} from "../../lib/api";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import { dashboardReportPath, parseDashboardRoute } from "../../lib/dashboard-route";
import { csvRow } from "../../lib/impact-cockpit";
import { ImpactCockpit } from "../impact/ImpactCockpit";
import { usePermissions } from "../../auth/permissions";
import { ReportDataTable } from "./ReportDataTable";
import { flattenReportExport } from "./report-export";
import { compareReportValue, matchesReportSearch, previousReportPeriod, resolveReportPreset, updateReportRangeEndpoint, validateReportRange } from "./report-explorer-state";
import { PrintButton } from "../documents/PrintButton";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";

type Props = {
  token: string | null;
  canView: boolean;
  canExport: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
};

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

type Tab =
  | "day"
  | "ask"
  | "overview"
  | "full"
  | "impact"
  | "reconciliation"
  | "consistency"
  | "payments"
  | "gateway"
  | "channels"
  | "products"
  | "cash"
  | "tables"
  | "production"
  | "inventory"
  | "customers"
  | "reservations";

/** All report destinations retain their deep links and are grouped by subject. */
type TabDefinition = { id: Tab; labelKey: string; icon: React.ReactNode };

const primaryTabs: TabDefinition[] = [
  { id: "day", labelKey: "reports.tabs.day", icon: <Sun size={15} /> },
  { id: "ask", labelKey: "reports.tabs.ask", icon: <MessageCircleQuestion size={15} /> },
];

/** Os quinze relatorios por assunto — a ordem dentro do grupo e a de leitura. */
const detailGroups: { id: string; labelKey: string; tabs: Tab[] }[] = [
  {
    id: "money",
    labelKey: "reports.day.groups.money",
    tabs: ["overview", "reconciliation", "payments", "gateway", "cash", "full"],
  },
  {
    id: "operation",
    labelKey: "reports.day.groups.operation",
    tabs: ["production", "tables", "consistency", "impact"],
  },
  {
    id: "catalog",
    labelKey: "reports.day.groups.catalog",
    tabs: ["products", "inventory", "channels"],
  },
  {
    id: "people",
    labelKey: "reports.day.groups.people",
    tabs: ["customers", "reservations"],
  },
];

const detailTabs: { id: Tab; labelKey: string; icon: React.ReactNode }[] = [
  { id: "overview", labelKey: "reports.tabs.overview", icon: <BarChart3 size={15} /> },
  { id: "full", labelKey: "reports.tabs.full", icon: <Layers size={15} /> },
  { id: "impact", labelKey: "reports.tabs.impact", icon: <Sparkles size={15} /> },
  { id: "reconciliation", labelKey: "reports.tabs.reconciliation", icon: <ShieldCheck size={15} /> },
  { id: "consistency", labelKey: "reports.tabs.consistency", icon: <Activity size={15} /> },
  { id: "payments", labelKey: "reports.tabs.payments", icon: <CreditCard size={15} /> },
  // Extrato do gateway + dinheiro preso: a taxa retida, o liquido, a data do
  // repasse e as cobrancas que exigem um humano. Ao lado de Pagamentos porque
  // e a mesma pergunta em dois tempos — o que entrou, e o que ficou pelo
  // caminho.
  { id: "gateway", labelKey: "reports.tabs.gateway", icon: <Receipt size={15} /> },
  { id: "channels", labelKey: "reports.tabs.channels", icon: <Store size={15} /> },
  { id: "products", labelKey: "reports.tabs.products", icon: <Utensils size={15} /> },
  { id: "cash", labelKey: "reports.tabs.cash", icon: <Landmark size={15} /> },
  { id: "tables", labelKey: "reports.tabs.tables", icon: <Table2 size={15} /> },
  { id: "production", labelKey: "reports.tabs.production", icon: <ChefHat size={15} /> },
  { id: "inventory", labelKey: "reports.tabs.inventory", icon: <Package size={15} /> },
  { id: "customers", labelKey: "reports.tabs.customers", icon: <Users size={15} /> },
  { id: "reservations", labelKey: "reports.tabs.reservations", icon: <CalendarDays size={15} /> },
];

/** Todas as abas, na ordem em que a barra as apresenta. */
const tabs: TabDefinition[] = [...primaryTabs, ...detailTabs];

function tabDefinition(id: Tab): TabDefinition | undefined {
  return tabs.find((item) => item.id === id);
}

type Preset = "today" | "yesterday" | "7d" | "30d" | "month" | "lastMonth" | "custom";

/** Refresh open periods while live mode is enabled; older periods refresh on demand. */
const LIVE_REFRESH_MS = 45_000;
/** O relogio que faz "hoje" virar de dia sozinho, sem recarregar a pagina. */
const DAY_TICK_MS = 60_000;

export function ReportsCenter({ token, canView, canExport, onRemoteStateChange }: Props) {
  const { t: translate } = useTranslation();
  const { can } = usePermissions();
  const [tab, setTab] = useState<Tab>(initialTabFromLocation);
  const [preset, setPreset] = useState<Preset>(() => initialReportFilters().preset);
  const [custom, setCustom] = useState(() => initialReportFilters().range);
  const [live, setLive] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState(false);
  const [compare, setCompare] = useState(false);
  const [reportSearch, setReportSearch] = useState("");
  const [dayKey, setDayKey] = useState(() => localDate(new Date()));
  const printAttempt = useRef(0);
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  // So a TROCA de relatorio volta ao titulo dele. Na abertura a pagina ja esta
  // no topo, e rolar ate o explorador cruzava o limiar da barra do topo: a
  // tela abria com a barra condensada, sem a descricao (12/10/2026).
  const scrolledTab = useRef(tab);
  useEffect(() => {
    if (scrolledTab.current === tab) return;
    scrolledTab.current = tab;
    document.querySelector(".rep-explorer")?.scrollIntoView?.({ block: "start", behavior: "instant" });
  }, [tab]);
  useEffect(() => {
    const timer = window.setInterval(() => setDayKey(localDate(new Date())), DAY_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const range = resolveReportPreset(preset, custom);
  const validation = validateReportRange(range);
  const openPeriod = range.to >= dayKey;
  const autoRefresh = live && openPeriod;
  // So o que nasce do pedido responde por marca; conta, caixa e estoque sao da
  // operacao inteira, e a tela diz isso em vez de mostrar numero pela metade.
  const { activeBrand, activeBrandId } = useBrandLens();
  const reportBrandId =
    activeBrandId && (tab === "channels" || tab === "products")
      ? activeBrandId
      : null;
  const query = useQuery({
    queryKey: ["report", tab, range.from, range.to, ...(reportBrandId ? [reportBrandId] : [])],
    queryFn: () =>
      fetchReport(token as string, tab, {
        ...range,
        ...(reportBrandId ? { brandId: reportBrandId } : {}),
      }),
    enabled: Boolean(token && canView && validation.valid),
    refetchInterval: autoRefresh ? LIVE_REFRESH_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: autoRefresh,
  });
  const priorRange = validation.valid ? previousReportPeriod(range) : null;
  const comparison = useQuery({
    queryKey: ["report", "comparison", priorRange?.from, priorRange?.to],
    queryFn: () => api.reportOverview(token as string, priorRange as ReportRange),
    enabled: Boolean(token && canView && compare && priorRange && (tab === "day" || tab === "overview")),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const reportState = deriveRemoteDataState({ signals: [query], hasData: query.data !== undefined,
    isEmpty: query.isSuccess && query.data == null, online, unavailable: !canView, staleAfterMs: 5 * 60_000 });
  const reportAuthorityKnown = validation.valid && isRemoteAuthorityKnown(reportState);
  useEffect(() => { onRemoteStateChange?.(reportState, query.dataUpdatedAt); }, [onRemoteStateChange, query.dataUpdatedAt, reportState]);
  useEffect(() => {
    printAttempt.current += 1;
    const url = new URL(window.location.href);
    url.searchParams.set("from", range.from);
    url.searchParams.set("to", range.to);
    url.searchParams.set("preset", preset);
    window.history.replaceState(window.history.state, "", url);
  }, [range.from, range.to, preset, token]);
  useEffect(() => {
    const sync = () => { const filters = initialReportFilters(); setTab(initialTabFromLocation()); setPreset(filters.preset); setCustom(filters.range); printAttempt.current += 1; };
    window.addEventListener("popstate", sync);
    return () => { window.removeEventListener("popstate", sync); printAttempt.current += 1; };
  }, []);
  const reportHref = (id: Tab) => {
    const params = new URLSearchParams({ from: range.from, to: range.to, preset });
    return dashboardReportPath(id) + "?" + params.toString();
  };
  function selectTab(nextTab: Tab) {
    printAttempt.current += 1;
    window.history.pushState({}, "", reportHref(nextTab));
    setTab(nextTab);
    setPrintError(false);
  }
  function editDate(endpoint: "from" | "to", value: string) {
    setCustom(updateReportRangeEndpoint(range, endpoint, value));
    setPreset("custom");
  }
  async function printFullReport() {
    if (!reportAuthorityKnown || !can("document.print_report") || printing) return;
    setPrinting(true);
    setPrintError(false);
    selectTab("full");
    const attempt = ++printAttempt.current;
    const snapshot = { ...range };
    const cleanup = () => document.body.classList.remove("printing-report");
    try {
      await queryClient.fetchQuery({ queryKey: ["report", "full", snapshot.from, snapshot.to], queryFn: () => fetchReport(token as string, "full", snapshot) });
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      if (attempt !== printAttempt.current) return;
      document.body.classList.add("printing-report");
      window.addEventListener("afterprint", cleanup, { once: true });
      window.print();
    } catch { if (attempt === printAttempt.current) setPrintError(true); }
    finally { cleanup(); window.removeEventListener("afterprint", cleanup); setPrinting(false); }
  }
  const navigation = [{ id: "start", labelKey: "reports.explorer.start", tabs: ["day", "ask"] as Tab[] }, ...detailGroups];
  const active = tabDefinition(tab);
  if (!canView) return <div className="cc-empty-card"><Lock size={26} /><strong>{translate("common.accessRestricted")}</strong><span>{translate("reports.noPermission")}</span></div>;
  return (
    <div className="rep-page rep-explorer">
      <header className="rep-explorer-heading no-print">
        <div><span className="rep-eyebrow">{translate("reports.explorer.eyebrow")}</span><h2>{translate("reports.explorer.title")}</h2><p>{translate("reports.explorer.subtitle")}</p></div>
        <div className="rep-explorer-heading-actions">
          <LiveBadge enabled={autoRefresh} openPeriod={openPeriod} fetching={query.isFetching} updatedAt={query.dataUpdatedAt} onToggle={() => setLive((current) => !current)} />
          <details className="rep-export-menu"><summary><Download size={16} />{translate("reports.explorer.export")}<ChevronDown size={14} /></summary>
            <div className="rep-export-options">
              {canExport && <button type="button" disabled={!reportAuthorityKnown || !query.data} onClick={() => { if (reportAuthorityKnown) exportCsv(translate, tab, query.data, range, reportBrandId ? activeBrand?.name : undefined); }}><Download size={16} />{translate("reports.explorer.exportView")}</button>}
              {can("document.print_report") && <button type="button" disabled={printing || !reportAuthorityKnown} onClick={() => void printFullReport()}><Printer size={16} />{translate(printing ? "reports.printPreparing" : "reports.printFull")}</button>}
              <PrintButton load={(authToken) => api.documents.dailyReport(authToken, range)} reference={{ type: "report", id: "daily" }} permission="document.print_report" label={translate("reports.dailyReport")} icon={<FileText size={16} />} enabled={reportAuthorityKnown} />
              {!canExport && !can("document.print_report") && <p>{translate("reports.explorer.exportDenied")}</p>}
              <small>{translate("reports.explorer.exportScope")}</small>
            </div>
          </details>
        </div>
      </header>
      <section className="rep-period-bar no-print" aria-label={translate("reports.ask.period")}>
        <label className="rep-mobile-period">{translate("reports.ask.period")}<select value={preset} onChange={(event) => { if (event.target.value === "custom") setCustom(range); setPreset(event.target.value as Preset); }}>{([ ["today", "today"], ["yesterday", "yesterday"], ["7d", "last7"], ["30d", "last30"], ["month", "month"], ["lastMonth", "lastMonth"], ["custom", "custom"] ] as [Preset, string][]).map(([id, key]) => <option key={id} value={id}>{translate("reports.presets." + key)}</option>)}</select></label>
        <div className="rep-presets">{([ ["today", "today"], ["yesterday", "yesterday"], ["7d", "last7"], ["30d", "last30"], ["month", "month"], ["lastMonth", "lastMonth"] ] as [Preset, string][]).map(([id, key]) => <button key={id} type="button" aria-pressed={preset === id} className={preset === id ? "is-active" : ""} onClick={() => setPreset(id)}>{translate("reports.presets." + key)}</button>)}</div>
        <div className="rep-period-controls"><div className="rep-range">
          <label><span>{translate("reports.explorer.from")}</span><input type="date" aria-label={translate("reports.range.fromAria")} value={range.from} aria-invalid={!validation.valid} onChange={(event) => editDate("from", event.target.value)} /></label>
          <span aria-hidden="true">—</span>
          <label><span>{translate("reports.explorer.to")}</span><input type="date" aria-label={translate("reports.range.toAria")} value={range.to} aria-invalid={!validation.valid} onChange={(event) => editDate("to", event.target.value)} /></label>
        </div><button type="button" className="rep-refresh" aria-label={translate("nav.refresh")} disabled={!validation.valid || query.isFetching} onClick={() => { void query.refetch(); if (compare && priorRange) void comparison.refetch(); }}><RefreshCcw size={17} /></button></div>
        {!validation.valid && <p role="alert" className="rep-range-error">{translate("reports.explorer.rangeError." + validation.reason)}</p>}
      </section>
      {printError && <div className="rep-range-error no-print" role="alert">{translate("reports.explorer.printError")}</div>}
      <div className="rep-print-header print-only"><strong>{translate("reports.print.title")}</strong><span>{translate("reports.print.period", { from: formatDate(range.from), to: formatDate(range.to), issuedAt: fmtDateTime(new Date().toISOString()) })}</span></div>
      <div className="rep-workspace">
        <aside className="rep-navigator no-print">
          <label className="rep-mobile-navigator">{translate("reports.explorer.chooseReport")}<select value={tab} onChange={(event) => selectTab(event.target.value as Tab)}>{navigation.map((group) => <optgroup key={group.id} label={translate(group.labelKey)}>{group.tabs.map((id) => <option key={id} value={id}>{translate(tabDefinition(id)!.labelKey)}</option>)}</optgroup>)}</select></label>
          <div className="rep-desktop-navigator"><label className="rep-search"><Search size={15} /><input type="search" value={reportSearch} aria-label={translate("reports.explorer.searchReports")} placeholder={translate("reports.explorer.searchReports")} onChange={(event) => setReportSearch(event.target.value)} /></label>
            <nav aria-label={translate("reports.tabsAria")}>{navigation.map((group) => {
              const matches = group.tabs.filter((id) => matchesReportSearch([translate(tabDefinition(id)!.labelKey)], reportSearch));
              if (!matches.length) return null;
              return <section className="rep-nav-group" key={group.id}><h3>{translate(group.labelKey)}</h3>{matches.map((id) => { const definition = tabDefinition(id)!; return <a key={id} id={"report-tab-" + id} href={reportHref(id)} aria-current={tab === id ? "page" : undefined} className={tab === id ? "is-active" : ""} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); selectTab(id); }}>{definition.icon}<span>{translate(definition.labelKey)}</span>{tab === id && <ArrowRight size={13} />}</a>; })}</section>;
            })}{!tabs.some((item) => matchesReportSearch([translate(item.labelKey)], reportSearch)) && <p className="rep-nav-empty">{translate("reports.explorer.noMatches")}</p>}</nav>
          </div>
        </aside>
        <section className="rep-content" aria-labelledby="report-view-title">
          {activeBrand ? (
            <p className="rep-brand-scope">
              {reportBrandId
                ? translate("shell.brand.reportBrand", { name: activeBrand.name })
                : translate("shell.brand.reportWhole")}
            </p>
          ) : null}
          <header className="rep-view-heading no-print"><div><h2 id="report-view-title">{active && translate(active.labelKey)}</h2><p>{translate("reports.explorer.descriptions." + tab)}</p></div>
            {(tab === "day" || tab === "overview") && <label className="rep-compare-toggle"><input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} />{translate("reports.explorer.compare")}</label>}
          </header>
          {compare && priorRange && (tab === "day" || tab === "overview") && <section className="rep-comparison no-print" aria-label={translate("reports.explorer.compare")}>
            <span>{translate("reports.explorer.previousPeriod", { from: formatDate(priorRange.from), to: formatDate(priorRange.to) })}</span>
            {comparison.isError ? <button type="button" onClick={() => void comparison.refetch()}>{translate("reports.loadError")} · {translate("reports.retry")}</button> : comparison.isFetching ? <p role="status">{translate("reports.loading")}</p> : comparison.data && reportAuthorityKnown && <ComparisonMetrics current={query.data as ReportData["overview"]} previous={comparison.data} />}
          </section>}
          {validation.valid && <div id="report-panel" className="rep-body" aria-busy={query.isFetching}>
            <RemoteDataBoundary state={reportState} updatedAt={query.dataUpdatedAt} surface="reports" onRetry={() => query.refetch()} blockInteractionWhenStale empty={<Empty />}>
              <ReportContent key={tab + range.from + range.to} tab={tab} data={query.data} token={token} range={range} onOpenReport={selectTab} canExport={canExport && reportAuthorityKnown} />
            </RemoteDataBoundary>
          </div>}
        </section>
      </div>
    </div>
  );
}

function initialReportFilters(): { preset: Preset; range: { from: string; to: string } } {
  const params = new URLSearchParams(window.location.search);
  const range = { from: params.get("from") ?? localDate(new Date()), to: params.get("to") ?? localDate(new Date()) };
  const preset = params.get("preset");
  return { preset: (["today", "yesterday", "7d", "30d", "month", "lastMonth", "custom"] as string[]).includes(preset ?? "") ? preset as Preset : params.has("from") || params.has("to") ? "custom" : "today", range };
}

function ComparisonMetrics({ current, previous }: { current: ReportData["overview"]; previous: ReportData["overview"] }) {
  const { t } = useTranslation();
  const values = [
    ["sales", current.sales.netSalesCents, previous.sales.netSalesCents],
    ["receipts", current.payments.totalCents, previous.payments.totalCents],
    ["refunds", current.indicators?.reversedPaymentsCents, previous.indicators?.reversedPaymentsCents],
    ["bills", current.sales.billsClosed, previous.sales.billsClosed],
  ] as const;
  return <div>{values.map(([key, now, before]) => {
    const change = now != null && before != null ? compareReportValue(now, before) : null;
    return <article key={key}><span>{t("reports.explorer.comparison." + key)}</span><strong>{change ? (key === "bills" ? String(change.delta) : signedMoney(change.delta)) : "—"}</strong><small>{change?.percent == null ? t("reports.explorer.noBaseline") : t("reports.explorer.percentChange", { value: change.percent.toLocaleString(getActiveFormatting().locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}</small></article>;
  })}</div>;
}

/* -------------------------------------------------------- live indicator */

/**
 * "Atualizado ha 12 s" — e o botao para parar.
 *
 * Um relatorio que se atualiza sozinho sem dizer isso e pior que um estatico:
 * a pessoa anota um numero, o numero muda, e ela nao sabe se leu errado. E
 * quando alguem esta CONFERINDO uma linha com o caixa na mao, o numero nao pode
 * mudar embaixo do dedo — dai o botao de pausa, que congela a leitura sem
 * congelar a tela inteira.
 */
function LiveBadge({
  enabled,
  openPeriod,
  fetching,
  updatedAt,
  onToggle,
}: {
  enabled: boolean;
  openPeriod: boolean;
  fetching: boolean;
  updatedAt: number;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const [, forceTick] = useState(0);

  // Um tique por segundo so enquanto esta ao vivo: o rotulo "ha N s" precisa
  // envelhecer sozinho, e um periodo fechado nao tem idade para mostrar.
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => forceTick((n) => n + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  if (!openPeriod) {
    return (
      <span className="rep-live is-closed" title={t("reports.live.closedHint")}>
        {t("reports.live.closedPeriod")}
      </span>
    );
  }

  const seconds = updatedAt ? Math.max(0, Math.round((Date.now() - updatedAt) / 1000)) : null;

  return (
    <button
      type="button"
      className={enabled ? "rep-live is-on" : "rep-live is-off"}
      onClick={onToggle}
      aria-pressed={enabled}
      title={enabled ? t("reports.live.pauseHint") : t("reports.live.resumeHint")}
    >
      {enabled ? <Radio size={13} /> : <Play size={13} />}
      <span>
        {fetching
          ? t("reports.live.updating")
          : enabled
            ? seconds === null
              ? t("reports.live.on")
              : t("reports.live.updatedAgo", { seconds })
            : t("reports.live.paused")}
      </span>
      {enabled && <Pause size={11} className="rep-live-toggle" />}
    </button>
  );
}

/* ----------------------------------------------------------- content */

function ReportContent({
  tab,
  data,
  token,
  range,
  onOpenReport,
  canExport,
}: {
  tab: Tab;
  data: unknown;
  canExport: boolean;
  token: string | null;
  range: ReportRange;
  onOpenReport: (tab: Tab) => void;
}) {
  if (!data) return <Empty />;
  switch (tab) {
    case "day":
      return (
        <DayPanel
          d={data as ReportData["overview"]}
          onOpenReport={onOpenReport}
        />
      );
    case "ask":
      return (
        <AskPanel
          canExport={canExport}
          d={data as ReportData["overview"]}
          token={token}
          range={range}
          onOpenReport={onOpenReport}
        />
      );
    case "overview":
      return <OverviewPanelV2 d={data as ReportData["overview"]} />;
    case "full":
      return <FullReportPanel d={data as FullReport} />;
    case "impact":
      return <ImpactCockpit data={data as ReportData["impact"]} />;
    case "reconciliation":
      return <ReconciliationPanel d={data as ReportData["reconciliation"]} />;
    case "consistency":
      return <ConsistencyPanel d={data as ReportData["consistency"]} />;
    case "payments":
      return <PaymentsPanel d={data as ReportData["payments"]} />;
    case "gateway":
      /*
       * MESMO PAYLOAD DA ABA PAGAMENTOS, outra leitura. O extrato do gateway ja
       * vem dentro de `/reports/payments` (bloco `gateway`) — pedir uma rota
       * propria seria uma segunda consulta ao mesmo periodo. O dinheiro preso,
       * esse sim, vem de outra rota, e o painel a chama sozinho: ela ignora o
       * periodo de proposito.
       */
      return (
        <GatewayPanel d={data as ReportData["gateway"]} token={token} />
      );
    case "channels":
      // As AVALIACOES vivem aqui tambem, e nao so em Integracoes.
      //
      // O backend separou de proposito LEITURA (`report.view`) de RESPOSTA
      // (`report.view` + `settings.manage`) — mas a aba Integracoes inteira
      // exige `settings.manage` e faz early-return de "acesso restrito".
      // Resultado: para LER a nota da loja era preciso ganhar justamente o
      // poder de reconfigurar a integracao, que e o que a separacao existia
      // para nao conceder. Em Relatorios > Canais, o perfil de leitura ve a
      // lista (e o painel esconde sozinho o botao de responder).
      return (
        <>
          <ChannelsPanel d={data as ReportData["channels"]} />
          <ReviewsWholeNote />
          {token && <ChannelReviewsPanel token={token} />}
        </>
      );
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

/* ------------------------------------------------------ relatorio completo */

/**
 * O relatorio inteiro, na ordem em que uma pessoa le: primeiro o que esta
 * acontecendo agora, depois o dinheiro, depois o que foi vendido, depois a
 * operacao. Cada bloco reaproveita o painel da sua aba — a aba "Completo" e a
 * aba individual mostram o MESMO componente, entao nunca divergem.
 */
function FullReportPanel({ d }: { d: FullReport }) {
  const { t } = useTranslation();
  return (
    <div className="rep-full">
      <header className="rep-full-head">
        <div>
          <strong>{d.branch.name ?? t("reports.full.branchFallback")}</strong>
          <span>
            {t("reports.full.subtitle", {
              from: formatDate(d.period.from),
              to: formatDate(d.period.to),
              generatedAt: formatDateTime(d.generatedAt),
            })}
          </span>
        </div>
      </header>

      <Section
        title={t("reports.full.nowTitle")}
        description={t("reports.full.nowDesc")}
      >
        <MetricsGrid
          items={[
            {
              label: t("reports.full.now.openSessions"),
              value: String(d.now.openSessions),
            },
            {
              label: t("reports.full.now.openBills"),
              value: String(d.now.openBills),
            },
            {
              label: t("reports.full.now.production"),
              value: String(d.now.ticketsInProduction),
            },
            {
              label: t("reports.full.now.deliveries"),
              value: String(d.now.deliveriesInFlight),
            },
            {
              label: t("reports.full.now.cashRegister"),
              value: d.now.cashRegisterOpen
                ? t("reports.full.now.cashOpen")
                : t("reports.full.now.cashClosed"),
              tone: d.now.cashRegisterOpen ? "ok" : "attention",
            },
            {
              label: t("reports.full.now.unresolved"),
              value: `${d.now.unresolvedPaymentsCount} · ${money(d.now.unresolvedPaymentsCents)}`,
              tone: d.now.unresolvedPaymentsCount > 0 ? "danger" : "ok",
              hint: t("reports.full.now.unresolvedHint"),
            },
          ]}
        />
      </Section>

      <FullBlock title={t("reports.tabs.overview")}>
        <OverviewPanelV2 d={d.overview} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.reconciliation")}>
        <ReconciliationPanel d={d.reconciliation} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.payments")}>
        <PaymentsPanel d={d.payments} />
      </FullBlock>
      {/*
       * O EXTRATO DO GATEWAY ENTRA NO COMPLETO, e o dinheiro preso NAO. Este
       * bloco e o que se leva para o fechamento do mes: quanto o provedor
       * reteve e quando repassa, conferido contra o extrato dele. A lista de
       * cobrancas presas e uma fila de trabalho de agora e nao pertence a um
       * documento datado — imprimi-la seria imprimir uma tarefa.
       */}
      <FullBlock title={t("reports.gateway.title")}>
        <GatewayStatementSection gateway={d.payments.gateway} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.cash")}>
        <CashPanel d={d.cash} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.products")}>
        <ProductsPanel d={d.products} />
      </FullBlock>
      <FullBlock title={t("reports.full.categories")}>
        <ReportTable
          columns={[
            t("reports.columns.category"),
            t("reports.columns.qty"),
            t("reports.columns.revenue"),
            "%",
          ]}
          rows={d.categories.categories.map((c) => [
            c.category,
            String(c.quantitySold),
            money(c.revenueCents),
            `${c.percent}%`,
          ])}
          empty={t("reports.products.empty")}
        />
      </FullBlock>
      <FullBlock title={t("reports.tabs.tables")}>
        <TablesPanel d={d.tables} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.production")}>
        <ProductionPanel d={d.production} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.inventory")}>
        <InventoryPanel d={d.inventory} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.customers")}>
        <CustomersPanel d={d.customers} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.reservations")}>
        <ReservationsPanel d={d.reservations} />
      </FullBlock>
    </div>
  );
}

/** Um bloco do completo: titulo que sobrevive a impressao, sem quebrar no meio. */
function FullBlock({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rep-full-block">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

type ReportData = {
  overview: Awaited<ReturnType<typeof api.reportOverview>>;
  impact: Awaited<ReturnType<typeof api.impactCockpit>>;
  reconciliation: Awaited<ReturnType<typeof api.reportReconciliation>>;
  consistency: Awaited<ReturnType<typeof api.reportConsistency>>;
  payments: Awaited<ReturnType<typeof api.reportPayments>>;
  /** Mesma leitura de `payments`: o extrato do gateway vem dentro dela. */
  gateway: Awaited<ReturnType<typeof api.reportPayments>>;
  channels: Awaited<ReturnType<typeof api.reportChannels>>;
  products: Awaited<ReturnType<typeof api.reportProducts>>;
  cash: Awaited<ReturnType<typeof api.reportCash>>;
  tables: Awaited<ReturnType<typeof api.reportTables>>;
  production: Awaited<ReturnType<typeof api.reportProduction>>;
  inventory: Awaited<ReturnType<typeof api.reportInventory>>;
  customers: Awaited<ReturnType<typeof api.reportCustomers>>;
  reservations: Awaited<ReturnType<typeof api.reportReservations>>;
};

/** Summary of period receipts, confirmed refunds and actionable diagnostics. */
function DayPanel({ d, onOpenReport }: { d: ReportData["overview"]; onOpenReport: (tab: Tab) => void }) {
  const { t } = useTranslation();
  const indicators = d.indicators ?? fallbackOverviewIndicators(d);
  const diagnostics = d.diagnostics ?? fallbackOverviewDiagnostics(t, d, indicators);
  const refunds = d.indicators?.reversedPaymentsCents;
  const gross = refunds == null ? null : d.payments.totalCents + refunds;
  return <>
    <section className="rep-money-hero">
      <div className="rep-money-main"><span className="rep-eyebrow"><Landmark size={15} />{t("reports.explorer.netReceipts")}</span><strong>{money(d.payments.totalCents)}</strong><p>{t("reports.explorer.netDescription")}</p><button type="button" onClick={() => onOpenReport("payments")}>{t("reports.explorer.checkReceipts")}<ArrowRight size={17} /></button></div>
      <dl className="rep-money-equation"><div><dt><TrendingUp size={16} />{t("reports.explorer.grossReceipts")}</dt><dd>{gross == null ? "—" : money(gross)}</dd></div><div><dt><ArrowDownLeft size={16} />{t("reports.explorer.refunds")}</dt><dd className={refunds ? "rep-negative" : ""}>{refunds == null ? "—" : signedMoney(-refunds)}</dd></div><div><dt>{t("reports.explorer.netReceipts")}</dt><dd>{money(d.payments.totalCents)}</dd></div><small>{t("reports.explorer.refundDateNote")}</small></dl>
    </section>
    <div className="rep-snapshot">
      <article><span>{t("reports.explorer.salesClosed")}</span><strong>{money(d.sales.netSalesCents)}</strong><p>{t("reports.day.inBody", { count: d.sales.billsClosed, ticket: money(d.sales.averageTicketCents) })}</p></article>
      <article><span>{t("reports.explorer.averageTicket")}</span><strong>{money(d.sales.averageTicketCents)}</strong><p>{t("reports.explorer.ticketBasis")}</p></article>
      <article><span>{t("reports.explorer.estimatedMargin")}</span><strong>{d.inventory.cmvCents === 0 ? "—" : money(d.inventory.marginCents)}</strong><p>{d.inventory.cmvCents === 0 ? t("reports.explorer.noCost") : t("reports.explorer.marginBasis", { cost: money(d.inventory.cmvCents) })}</p></article>
    </div>
    <section className="rep-period-signals"><header><div><span className="rep-eyebrow">{t("reports.explorer.attention")}</span><h3>{diagnostics.title}</h3></div><span className={"rep-signal-count is-" + diagnostics.status.toLowerCase()}>{diagnostics.items.length}</span></header><p>{diagnostics.message}</p>
      {diagnostics.items.length > 0 && <div className="rep-attention-list">{diagnostics.items.map((item) => <article key={item.key} className={"rep-diagnostic is-" + item.severity.toLowerCase()}><div><span>{severityUiLabel(t, item.severity)}</span><strong>{item.title}</strong></div><p>{item.message}</p><small>{item.action}</small></article>)}</div>}
    </section>
    <div className="rep-quick-reports">{(["payments", "cash", "products", "reconciliation"] as Tab[]).map((id) => <button type="button" key={id} onClick={() => onOpenReport(id)}>{tabDefinition(id)?.icon}<span>{t(tabDefinition(id)!.labelKey)}</span><ArrowRight size={15} /></button>)}</div>
  </>;
}

/* ==========================================================================
   "PERGUNTAR" — o relatorio como resposta (08/09/2026).
   ==========================================================================
   A tela abre com uma pergunta em vez de um painel. Cada pergunta e uma
   consulta que a tela JA FAZIA, com outra roupa: um numero, uma frase e a
   fonte que provou. As respostas que interessam vao para uma pilha, e a pilha
   vira o documento — e a resposta literal ao pedido de "gerar relatorio sobre
   o que eu quiser".

   As perguntas que se respondem com a visao geral nao pedem nada ao servidor:
   o painel ja recebe `d`. As outras duas (produtos, canais) pedem a sua fonte
   SO quando escolhidas — nao ha consulta especulativa.
   ========================================================================== */
type AskId = "income" | "reconcile" | "best" | "margin" | "channel";

type AskAnswer = { id: AskId; value: string; detail: string; source: string };

const askQuestions: { id: AskId; labelKey: string; tab: Tab }[] = [
  { id: "income", labelKey: "reports.ask.q.income", tab: "overview" },
  { id: "reconcile", labelKey: "reports.ask.q.reconcile", tab: "reconciliation" },
  { id: "best", labelKey: "reports.ask.q.best", tab: "products" },
  { id: "margin", labelKey: "reports.ask.q.margin", tab: "inventory" },
  { id: "channel", labelKey: "reports.ask.q.channel", tab: "channels" },
];

function AskPanel({
  d,
  canExport,
  token,
  range,
  onOpenReport,
}: {
  d: ReportData["overview"];
  canExport: boolean;
  token: string | null;
  range: ReportRange;
  onOpenReport: (tab: Tab) => void;
}) {
  const { t } = useTranslation();
  const [asked, setAsked] = useState<AskId>("income");
  const [stack, setStack] = useState<AskAnswer[]>([]);

  const question = askQuestions.find((item) => item.id === asked);
  const needsProducts = asked === "best";
  const needsChannels = asked === "channel";

  const products = useQuery({
    queryKey: ["report", "ask-products", range.from, range.to],
    queryFn: () => api.reportProducts(token as string, range),
    enabled: Boolean(token) && needsProducts,
    staleTime: 60_000,
  });
  const channels = useQuery({
    queryKey: ["report", "ask-channels", range.from, range.to],
    queryFn: () => api.reportChannels(token as string, range),
    enabled: Boolean(token) && needsChannels,
    staleTime: 60_000,
  });

  const loading =
    (needsProducts && products.isLoading) ||
    (needsChannels && channels.isLoading);

  const answerError = (needsProducts && products.isError) || (needsChannels && channels.isError);
  const indicators = d.indicators ?? fallbackOverviewIndicators(d);
  const answer = buildAskAnswer(t, asked, {
    d,
    indicators,
    products: products.data ?? null,
    channels: channels.data ?? null,
  });

  const inStack = stack.some((item) => item.id === asked);

  return (
    <section className="rep-ask">
      <div className="rep-ask-head">
        <span className="rep-eyebrow">{t("reports.ask.eyebrow")}</span>
        <p>{t("reports.ask.lead")}</p>
      </div>

      <div
        className="rep-ask-chips"
        role="group"
        aria-label={t("reports.ask.questionsAria")}
      >
        {askQuestions.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={asked === item.id}
            className={asked === item.id ? "is-active" : ""}
            onClick={() => setAsked(item.id)}
          >
            {t(item.labelKey)}
          </button>
        ))}
      </div>

      <article className="rep-ask-answer" aria-live="polite" aria-busy={loading}>
        {answerError ? <div role="alert"><p>{t("reports.loadError")}</p><button type="button" onClick={() => void (needsProducts ? products.refetch() : channels.refetch())}>{t("reports.retry")}</button></div> : loading || !answer ? (
          <p className="rep-ask-loading">{t("reports.ask.loading")}</p>
        ) : (
          <>
            <strong>{answer.value}</strong>
            <p>{answer.detail}</p>
            <footer>
              <span>
                {t("reports.ask.source")}: <code>{answer.source}</code>
              </span>
              <span>
                {t("reports.ask.period")}:{" "}
                <code>
                  {range.from === range.to
                    ? range.from
                    : `${range.from} — ${range.to}`}
                </code>
              </span>
              {question && (
                <button type="button" onClick={() => onOpenReport(question.tab)}>
                  {t("reports.ask.openDetail")}
                </button>
              )}
            </footer>
          </>
        )}
      </article>

      <div className="rep-ask-stack">
        <span>
          {stack.length === 0
            ? t("reports.ask.stackEmpty")
            : t("reports.ask.stack", { count: stack.length })}
        </span>
        <div className="rep-ask-stack-actions">
          <button
            type="button"
            disabled={!answer || loading || answerError || inStack}
            onClick={() => answer && setStack((list) => [...list, answer])}
          >
            {inStack ? t("reports.ask.added") : t("reports.ask.add")}
          </button>
          <button
            type="button"
            disabled={stack.length === 0}
            onClick={() => setStack([])}
          >
            {t("reports.ask.clear")}
          </button>
          <button
            type="button"
            className="is-primary"
            disabled={!canExport || stack.length === 0}
            onClick={() => { if (canExport) downloadAskReport(t, stack, range); }}
          >
            {t("reports.ask.generate")}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * A resposta de cada pergunta. Uma funcao pura: recebe o que ja foi lido e
 * devolve numero, frase e fonte — nada aqui consulta nada.
 *
 * O caso "sem leitura" e uma RESPOSTA, nao um vazio: quando o CMV e zero
 * porque nao houve baixa de estoque, a margem de 100% nao e resultado, e a
 * frase diz isso em vez de imprimir o numero como se fosse conclusao.
 */
function buildAskAnswer(
  t: Translator,
  id: AskId,
  input: {
    d: ReportData["overview"];
    indicators: NonNullable<ReportData["overview"]["indicators"]>;
    products: ReportData["products"] | null;
    channels: ReportData["channels"] | null;
  },
): AskAnswer | null {
  const { d, indicators, products, channels } = input;
  if (id === "income") {
    return {
      id,
      value: money(d.sales.netSalesCents),
      detail: t("reports.ask.a.incomeDetail", {
        count: d.sales.billsClosed,
        ticket: money(d.sales.averageTicketCents),
        gross: money(d.sales.grossSalesCents),
        discount: money(d.sales.discountCents),
      }),
      source: t("reports.ask.a.incomeSource"),
    };
  }
  if (id === "reconcile") {
    const delta = indicators.receiptsVsClosedBillsDeltaCents;
    return {
      id,
      value: delta === 0 ? money(d.payments.totalCents) : signedMoney(delta),
      detail:
        delta === 0
          ? t("reports.ask.a.reconcileMatch", {
              received: money(d.payments.totalCents),
              net: money(d.sales.netSalesCents),
            })
          : t("reports.ask.a.reconcileDiff", {
              received: money(d.payments.totalCents),
              net: money(d.sales.netSalesCents),
              delta: signedMoney(delta),
            }),
      source: t("reports.ask.a.reconcileSource"),
    };
  }
  if (id === "margin") {
    const semCmv = d.inventory.cmvCents === 0;
    return {
      id,
      /*
       * "Sem leitura" e a RESPOSTA, nao um vazio. Repetir a pergunta no lugar
       * do numero (era o que estava aqui) deixava o titulo dizendo "Onde perdi
       * margem?" sobre a frase que explica por que nao da para saber.
       */
      value: semCmv
        ? t("reports.ask.a.noReading")
        : money(d.inventory.marginCents),
      detail: semCmv
        ? t("reports.ask.a.marginNoCmv", {
            cmv: money(d.inventory.cmvCents),
            percent: indicators.grossMarginPercent,
          })
        : t("reports.ask.a.marginDetail", {
            margin: money(d.inventory.marginCents),
            percent: indicators.grossMarginPercent,
            cmv: money(d.inventory.cmvCents),
            cmvPercent: d.inventory.cmvPercent,
            waste: money(d.inventory.wasteCostCents),
          }),
      source: t("reports.ask.a.marginSource"),
    };
  }
  if (id === "best") {
    if (!products) return null;
    const top = [...products.products].sort(
      (a, b) => b.quantitySold - a.quantitySold,
    )[0];
    return {
      id,
      value: top ? String(top.quantitySold) : String(d.sales.itemsSold),
      detail: top
        ? t("reports.ask.a.bestDetail", {
            name: top.name,
            qty: top.quantitySold,
            revenue: money(top.revenueCents),
          })
        : t("reports.ask.a.bestEmpty"),
      source: t("reports.ask.a.bestSource"),
    };
  }
  if (!channels) return null;
  const top = [...channels.channels].sort((a, b) => b.orders - a.orders)[0];
  return {
    id,
    value: top ? String(top.orders) : String(channels.totals.orders),
    detail: top
      ? t("reports.ask.a.channelDetail", {
          name: channelOriginLabel(t, top.origin),
          count: top.orders,
          revenue: money(top.revenueCents),
        })
      : t("reports.ask.a.channelEmpty"),
    source: t("reports.ask.a.channelSource"),
  };
}

/** A pilha vira um CSV com a pergunta, a resposta, a leitura e a fonte. */
function downloadAskReport(
  t: Translator,
  stack: AskAnswer[],
  range: ReportRange,
) {
  const columns = [
    t("reports.ask.csvQuestion"),
    t("reports.ask.csvAnswer"),
    t("reports.ask.csvDetail"),
    t("reports.ask.csvSource"),
  ];
  const rows = stack.map((item) => {
    const question = askQuestions.find((q) => q.id === item.id);
    return [
      question ? t(question.labelKey) : item.id,
      item.value,
      item.detail,
      item.source,
    ];
  });
  downloadCsv(`relatorio-${range.from}-${range.to}`, columns, rows);
}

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
              // Separado do Pix externo porque responde outra pergunta, e
              // presente porque `totalCents` ja o soma: sem esta barra o
              // grafico nao fecha com o proprio total.
              [t("reports.methods.pixOnline"), d.payments.pixOnlineCents],
              // Pelo mesmo motivo, e nao somado as duas barras de maquininha:
              // aquelas o dono confere no extrato da adquirente dele, esta no
              // extrato do PagSeguro.
              [t("reports.methods.cardOnline"), d.payments.cardOnlineCents],
              // DUAS barras, e pelo mesmo motivo estrutural das anteriores:
              // `totalCents` ja soma estes valores, entao sem elas a soma das
              // barras nao fecha com o total impresso ao lado — e nada avisa.
              //
              // Nao entram nas barras de maquininha acima: aquelas sao o
              // aparelho de OUTRA adquirente, digitado a mao, conferido no
              // extrato dela. Nao entram na de cartao online: aquela e o
              // cartao do link, que nunca encostou em aparelho nenhum. Aqui o
              // cartao encostou na maquininha da casa e quem mandou cobrar foi
              // o sistema — tres origens, tres conferencias.
              //
              // Duas entre si porque debito liquida em D+1 e credito em D+30
              // (ou por parcela). Uma barra unica somaria dinheiro que ja esta
              // na conta com dinheiro que o provedor ainda deve.
              [
                t("reports.methods.cardTerminalCredit"),
                d.payments.cardTerminalCreditCents,
              ],
              [
                t("reports.methods.cardTerminalDebit"),
                d.payments.cardTerminalDebitCents,
              ],
              [t("reports.methods.voucher"), d.payments.voucherCents],
              // AS DUAS ULTIMAS BARRAS existem para o grafico fechar com o
              // proprio total. `totalCents` soma tudo que nao e pendencia; sem
              // elas, um periodo com cortesia ou com pedido pre-pago de canal
              // mostrava barras que somavam menos que o numero ao lado, e nao
              // havia como o dono descobrir a diferenca.
              //
              // Nenhuma das duas e recebimento da casa: cortesia foi perdoada e
              // some da conferencia de caixa; pre-pago de canal esta com o
              // marketplace e vira repasse. Elas aparecem porque estao no total,
              // e nao porque haja dinheiro na gaveta.
              [t("reports.methods.courtesy"), d.payments.courtesyCents],
              [
                t("reports.methods.channelPrepaid"),
                d.payments.channelPrepaidCents,
              ],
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
              /*
               * QUANTO VOLTOU. So aparece quando o SERVIDOR informa: a
               * retaguarda local refaz todos os outros indicadores a partir do
               * payload e este NAO — somar `PaymentReversal` e leitura de
               * banco. Imprimir "R$ 0,00 devolvido" por nao saber afirmaria
               * que nada voltou, que e a mentira que esta linha existe para
               * impedir.
               */
              ...(indicators.reversedPaymentsCents === undefined
                ? []
                : [
                    [
                      t("reports.overview.reading.reversed"),
                      signedMoney(-indicators.reversedPaymentsCents),
                      t("reports.overview.reading.reversedWhy", {
                        count: indicators.reversedPaymentsCount ?? 0,
                      }),
                    ],
                  ]),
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
  const gross = d.grossCents ?? (d.reversedCents == null ? null : d.totalCents + d.reversedCents);
  const rec = d.reconciliation;
  return <>
    <MetricsGrid items={[
      { label: t("reports.explorer.grossReceipts"), value: gross == null ? "—" : money(gross) },
      { label: t("reports.explorer.refunds"), value: d.reversedCents == null ? "—" : money(d.reversedCents), tone: d.reversedCents > 0 ? "attention" : undefined, hint: t("reports.explorer.refundDateNote") },
      { label: t("reports.explorer.netReceipts"), value: money(d.totalCents), big: true },
    ]} />
    <Section title={t("reports.overview.sections.paymentsByMethod")} description={t("reports.explorer.methodNote")}>
      <ReportTable columns={[t("reports.columns.method"), t("reports.columns.payments"), t("reports.columns.gross"), t("reports.columns.reversed"), t("reports.columns.net")]}
        rows={d.methods.map((m) => [methodLabel(t, m.method), String(m.count), m.reversedCents == null ? "—" : money(m.amountCents + m.reversedCents), m.reversedCents == null ? "—" : signedMoney(-m.reversedCents), money(m.amountCents)])}
        sortKinds={["text", "number", "number", "number", "number"]}
        sortValues={d.methods.map((m) => [methodLabel(t, m.method), m.count, m.reversedCents == null ? null : m.amountCents + m.reversedCents, m.reversedCents == null ? null : -m.reversedCents, m.amountCents])}
        empty={t("reports.payments.empty")} />
    </Section>
    <RefundsPanel refunds={d.refunds} />
    {rec && <Section title={t("reports.explorer.destination")} description={t("reports.explorer.destinationNote")}><MetricsGrid items={[
      { label: t("reports.payments.inCash"), value: money(rec.inCashRegisterCents) },
      { label: t("reports.explorer.reviewedOutside"), value: money(rec.reviewedOutsideCents) },
      { label: t("reports.payments.inWallet"), value: money(rec.inWalletCents) },
      { label: t("reports.payments.pendingOutside"), value: money(rec.pendingOutsideCents), tone: rec.pendingOutsideCents > 0 ? "attention" : undefined },
    ]} /></Section>}
  </>;
}

function RefundsPanel({ refunds }: { refunds?: RefundReport }) {
  const { t } = useTranslation();
  return <Section title={t("reports.explorer.refundLedger")} description={t("reports.explorer.refundDateNote")}>
    {!refunds ? <p className="cust-muted">{t("reports.explorer.refundsUnavailable")}</p> : <>
      <div className="rep-refund-summary"><span>{t("reports.explorer.refundCount", { count: refunds.count })}</span><strong>{money(refunds.totalCents)}</strong><span>{t("reports.explorer.cashRefunds")}: {money(refunds.cashCents)}</span><span>{t("reports.explorer.otherRefunds")}: {money(refunds.electronicCents)}</span></div>
      <p className="rep-note">{t("reports.explorer.drawerNote")}</p>
      <ReportTable columns={[t("reports.explorer.refundedAt"), t("reports.columns.method"), t("reports.explorer.reference"), t("reports.explorer.reason"), t("reports.columns.value")]}
        rows={refunds.items.map((item) => [formatDateTime(item.createdAt), methodLabel(t, item.method), <span key={item.id} className="rep-reference" title={item.billId}>{item.billId.slice(0, 8).toUpperCase()}</span>, item.reason, signedMoney(-item.amountCents)])}
        sortKinds={["date", "text", "text", "text", "number"]}
        sortValues={refunds.items.map((item) => [item.createdAt, methodLabel(t, item.method), item.billId, item.reason, -item.amountCents])}
        empty={t("reports.explorer.noRefunds")} />
      {refunds.truncated && <p className="rep-note">{t("reports.explorer.refundLimit", { count: refunds.items.length })}</p>}
    </>}
  </Section>;
}

function channelOriginLabel(t: Translator, origin: string): string {
  if (origin === "IFOOD") return t("orders.origin.ifood");
  if (origin === "NINETYNINE_FOOD") return t("orders.origin.ninetyNineFood");
  if (origin === "PUBLIC_LINK") return t("orders.origin.publicLink");
  return t("orders.origin.internal");
}

function ChannelsPanel({ d }: { d: ReportData["channels"] }) {
  const mainStore = useBrandLens().brands.find(
    (brand) => brand.id === MAIN_STORE_ID,
  );
  const { t } = useTranslation();
  const originLabel = (origin: string) => channelOriginLabel(t, origin);
  // Nulo e "nunca chegou nesse marco", nao "zero segundos". Mostrar 0s aqui
  // faria um canal sem nenhuma entrega concluida parecer instantaneo.
  const duration = (seconds: number | null) =>
    seconds === null ? "—" : `${Math.round(seconds / 60)} min`;
  // Mesma regra para dinheiro: comissao nula e "nao informada", nunca R$ 0,00.
  // Imprimir zero aqui afirmaria "canal sem taxa" — exatamente a mentira sobre
  // margem que a comissao configuravel existe para evitar.
  const moneyOrDash = (cents: number | null) =>
    cents === null ? "—" : money(cents);
  // O financeiro vem ANINHADO em `finance` (null para origem sem vinculo de
  // canal, como pedido interno). Ler campo achatado aqui ja imprimiu R$ 0,00
  // em todas as colunas uma vez: undefined nao e null para o moneyOrDash e
  // passa por `?? 0` no formatador — por isso todas as leituras abaixo
  // normalizam para null explicitamente.
  // A coluna "Taxa iFood" SOMA comissao + taxa de pagamento online: e o que
  // sai do bolso do dono para o marketplace por vender pelo app. O breakdown
  // fica no title da celula — somar sem mostrar as partes esconderia qual das
  // duas taxas esta configurada errada. Ambas nulas = nao informada (traco);
  // uma parte nula nao vira zero: soma so o que foi informado e o title diz
  // qual parte falta.
  const channelFeeCents = (
    finance: ReportData["channels"]["channels"][number]["finance"],
  ) => {
    const commission = finance?.commissionCents ?? null;
    const paymentFee = finance?.paymentFeeCents ?? null;
    if (commission === null && paymentFee === null) return null;
    return (commission ?? 0) + (paymentFee ?? 0);
  };
  // O aviso e do iFood: e o unico canal com comissao configuravel hoje, e o
  // caminho da correcao ("configure na conexao") so existe la.
  const missingCommission = d.channels
    .filter((c) => c.origin === "IFOOD")
    .reduce((total, c) => total + (c.finance?.ordersWithoutCommission ?? 0), 0);
  // Pedido sem total informado fica FORA da soma do Bruto: sem este aviso a
  // soma parcial passaria por bruto do canal inteiro e as colunas parariam de
  // fechar entre si sem explicacao.
  const missingTotal = d.channels.reduce(
    (total, c) => total + (c.finance?.ordersWithoutTotal ?? 0),
    0,
  );
  // Estimativa deixa de ser estimativa quando a conciliacao com os eventos
  // financeiros REAIS do parceiro cobriu todos os pedidos do canal. Enquanto
  // qualquer canal tiver reconciledOrders < orders, a nota de estimativa
  // permanece — trocar a nota cedo demais afirmaria numero apurado onde ainda
  // ha palpite.
  const channelsWithFinance = d.channels.filter((c) => c.finance !== null);
  const fullyReconciled =
    channelsWithFinance.length > 0 &&
    channelsWithFinance.every(
      (c) => (c.finance?.reconciledOrders ?? 0) >= c.orders,
    );

  return (
    <>
      {d.byBrand?.length || (mainStore && d.withoutBrand?.orders) ? (
        <section className="rep-brand-sales" aria-label={t("reports.channels.byBrand")}>
          <h3>{t("reports.channels.byBrand")}</h3>
          <p>{t("reports.channels.salesNote")}</p>
          <ul>
            {d.withoutBrand?.orders ? (
              <li>
                <strong>
                  {mainStore?.name ?? t("reports.channels.noBrand")}
                  {mainStore ? <small> {t("shell.brand.mainIncludes")}</small> : null}
                </strong>
                <span>{t("reports.channels.brandOrders", { count: d.withoutBrand.orders })}</span>
                <b>{money(d.withoutBrand.totalCents)}</b>
              </li>
            ) : null}
            {(d.byBrand ?? []).map((brand) => (
              <li key={brand.brandId}>
                <strong>{brand.name}</strong>
                <span>{t("reports.channels.brandOrders", { count: brand.orders })}</span>
                <b>{money(brand.totalCents)}</b>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {missingCommission > 0 && (
        <div className="rep-channels-warning" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            <strong>
              {t("reports.channels.missingCommissionTitle", {
                count: missingCommission,
              })}
            </strong>
            {t("reports.channels.missingCommissionBody")}
          </span>
        </div>
      )}
      {missingTotal > 0 && (
        <div className="rep-channels-warning" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            <strong>
              {t("reports.channels.missingTotalTitle", {
                count: missingTotal,
              })}
            </strong>
            {t("reports.channels.missingTotalBody")}
          </span>
        </div>
      )}
      <ReportTable
        columns={[
          t("reports.columns.channel"),
          t("reports.columns.channelOrders"),
          t("reports.columns.revenue"),
          t("reports.columns.share"),
          t("reports.columns.channelAvgTicket"),
          t("reports.columns.margin"),
          t("reports.columns.channelGross"),
          t("reports.columns.channelCommission"),
          t("reports.columns.channelDeliveryFee"),
          t("reports.columns.channelNet"),
          t("reports.columns.cancelled"),
          t("reports.columns.acceptTime"),
          t("reports.columns.fulfillTime"),
          t("reports.columns.topProduct"),
        ]}
        rows={d.channels.map((c) => [
          // Chip no padrao ja aceito da marca (#ea1d2c): o pedido do
          // marketplace nao pode se confundir com a identidade da casa.
          c.origin === "IFOOD" ? (
            <i className="rep-origin-badge is-ifood">{originLabel(c.origin)}</i>
          ) : (
            originLabel(c.origin)
          ),
          String(c.orders),
          money(c.revenueCents),
          `${c.revenueSharePercent}%`,
          money(c.averageTicketCents),
          `${c.marginPercent}%`,
          moneyOrDash(c.finance?.grossCents ?? null),
          // Comissao + taxa de pagamento SOMADAS; o breakdown vive no title e
          // o badge diz quantos pedidos ja foram conciliados com o parceiro.
          <span
            className="rep-channel-fee"
            title={t("reports.channels.feeBreakdown", {
              commission: moneyOrDash(c.finance?.commissionCents ?? null),
              paymentFee: moneyOrDash(c.finance?.paymentFeeCents ?? null),
            })}
          >
            {moneyOrDash(channelFeeCents(c.finance))}
            {(c.finance?.reconciledOrders ?? 0) > 0 && (
              <em className="rep-reconciled-badge">
                {t("reports.channels.reconciledBadge", {
                  count: c.finance?.reconciledOrders ?? 0,
                })}
              </em>
            )}
          </span>,
          moneyOrDash(c.finance?.deliveryFeeCents ?? null),
          moneyOrDash(c.finance?.netCents ?? null),
          `${c.cancelledOrders} (${c.cancellationRate}%)`,
          duration(c.medianAcceptanceSeconds),
          duration(c.medianFulfillmentSeconds),
          c.topProducts[0]
            ? `${c.topProducts[0].name} (${c.topProducts[0].quantity})`
            : "—",
        ])}
        empty={t("reports.channels.empty")}
      />
      {/* A nota de estimativa fica junto dos numeros ENQUANTO houver pedido
          nao conciliado: a taxa e configurada na conexao e so vira valor
          apurado quando a conciliacao com os eventos financeiros do parceiro
          cobre o canal inteiro — ai a nota troca para dizer isso. */}
      {fullyReconciled ? (
        <p className="rep-channels-note">
          <Info size={14} aria-hidden="true" />
          {t("reports.channels.reconciledNote")}
        </p>
      ) : (
        <p className="rep-channels-note">
          <Info size={14} aria-hidden="true" />
          {t("reports.channels.estimateNote")}
        </p>
      )}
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
      sortKinds={["text", "text", "number", "number", "number", "number", "number"]}
      sortValues={d.products.map((p) => [p.name, p.category, p.quantitySold, p.revenueCents, p.costCents, p.marginCents, p.marginPercent])}
      empty={t("reports.products.empty")}
    />
  );
}

function CashPanel({ d }: { d: ReportData["cash"] }) {
  const { t } = useTranslation();
  return (
    <>
      <RefundsPanel refunds={d.refunds} />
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
          formatDateTime(r.openedAt),
          r.openedByUser ?? "—",
          r.closedByUser ?? "—",
          money(r.expectedCashCents),
          money(r.countedCashCents),
          money(r.differenceCents),
        ])}
        sortKinds={["date", "text", "text", "number", "number", "number"]}
        sortValues={d.registers.map((r) => [r.openedAt, r.openedByUser, r.closedByUser, r.expectedCashCents, r.countedCashCents, r.differenceCents])}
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
      sortKinds={["text", "number", "number", "number", "number"]}
      sortValues={d.tables.map((row) => [row.label, row.sessions, row.revenueCents, row.averageTicketCents, row.averageMinutes])}
      empty={t("reports.tables.empty")}
    />
  );
}

function ProductionPanel({ d }: { d: ReportData["production"] }) {
  const { t } = useTranslation();
  // Pronto pelo tempo (R4-3): o pronto confirmado na Tela de Tudo fica fora da
  // media de preparo (plano, "aparecem so na contagem"); o cartao fecha a conta.
  const early = d.readyHowCounts?.early ?? 0;
  const onTudo = (d.readyHowCounts?.timeConfirmed ?? 0) + early;
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.production.created"), value: String(d.summary.ticketsCreated) },
          { label: t("reports.production.delivered"), value: String(d.summary.ticketsDelivered) },
          {
            label: t("reports.production.avgPrep"),
            value: d.summary.avgPrepMinutes == null ? t("reports.production.noSample") : t("reports.minutes", { value: d.summary.avgPrepMinutes }),
            hint: t("reports.production.samples", { count: d.summary.prepSampleCount, excluded: d.summary.prepExcludedCount }),
          },
          ...(onTudo > 0
            ? [{ label: t("reports.production.onTudo"), value: String(onTudo), hint: early > 0 ? t("reports.production.onTudoHintEarly", { count: early }) : t("reports.production.onTudoHint") }]
            : []),
          {
            label: t("reports.production.avgToDeliver"),
            value: d.summary.avgToDeliverMinutes == null ? t("reports.production.noSample") : t("reports.minutes", { value: d.summary.avgToDeliverMinutes }),
            hint: t("reports.production.samples", { count: d.summary.toDeliverSampleCount, excluded: d.summary.toDeliverExcludedCount }),
          },
        ]}
      />
      <ReportTable
        columns={[
          t("reports.columns.station"),
          t("reports.columns.tickets"),
          t("reports.production.avgToDeliver"),
        ]}
        rows={d.stations.map((s) => [
          s.station,
          String(s.tickets),
          s.avgMinutes == null ? t("reports.production.noSample") : `${t("reports.minutes", { value: s.avgMinutes })} · ${t("reports.production.samples", { count: s.sampleCount, excluded: s.excludedCount })}`,
        ])}
        sortKinds={["text", "number", "number"]}
        sortValues={d.stations.map((s) => [s.station, s.tickets, s.avgMinutes])}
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
          sortKinds={["text", "number", "number"]}
          sortValues={d.consumption.map((c) => [c.name, c.quantity, c.costCents])}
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
      sortKinds={["text", "number", "number", "number", "date"]}
      sortValues={d.customers.map((c) => [c.name, c.visits, c.totalSpentCents, c.averageTicketCents, c.lastVisitAt])}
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

const ReportTable = ReportDataTable;

function Bars({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(([, v]) => Math.abs(v)));
  return (
    <div className="rep-bars">
      {rows.map(([label, value]) => (
        <div key={label} className={value < 0 ? "rep-bar-row is-negative" : "rep-bar-row"}>
          <span className="rep-bar-label">{label}</span>
          <span className="rep-bar-track">
            <i style={{ width: `${(Math.abs(value) / max) * 100}%` }} />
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

function fetchReport(
  token: string,
  tab: Tab,
  range: ReportRange & { brandId?: string },
): Promise<unknown> {
  switch (tab) {
    // "O dia" e "Perguntar" leem a MESMA visao geral que a aba "overview":
    // nenhuma consulta nova ao servidor para uma leitura nova na tela. As
    // perguntas que precisam de outra fonte (produtos, canais) chamam a delas
    // sob demanda, dentro do proprio painel.
    case "day":
    case "ask":
    case "overview":
      return api.reportOverview(token, range);
    case "full":
      return api.reportFull(token, range);
    case "impact":
      return api.impactCockpit(token, range);
    case "reconciliation":
      return api.reportReconciliation(token, range);
    case "consistency":
      return api.reportConsistency(token);
    case "payments":
    case "gateway":
      return api.reportPayments(token, range);
    case "channels":
      return api.reportChannels(token, range);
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

function exportCsv(t: Translator, tab: Tab, data: unknown, range: ReportRange, brandName?: string) {
  if (!data) return;
  const columns = [t("reports.csv.full.section"), t("reports.explorer.csvRecord"), t("reports.columns.metric"), t("reports.columns.value"), t("reports.columns.unit")];
  const payload = typeof data === "object" && !Array.isArray(data) ? data : { report: data };
  const rows = flattenReportExport({ ...payload, selectedPeriod: range, ...(brandName ? { selectedStore: brandName } : {}) }, { currency: getActiveFormatting().currency, unknown: t("reports.gateway.notInformed"), yes: t("reports.explorer.yes"), no: t("reports.explorer.no") });
  // O arquivo diz de qual loja e: dois CSVs do mesmo dia nao se confundem.
  const store = brandName ? `${brandName.normalize("NFD").replace(/[^\w]+/g, "-").toLowerCase()}-` : "";
  downloadCsv(`relatorio-${tab}-${store}${range.from}-${range.to}`, columns, rows);
}

/** As avaliacoes vem do iFood por filial: dentro de uma marca, avisa que e o conjunto. */
function ReviewsWholeNote() {
  const { t } = useTranslation();
  const { activeBrand } = useBrandLens();
  if (!activeBrand) return null;
  return <p className="rep-brand-note">{t("shell.brand.reviewsWhole")}</p>;
}

function downloadCsv(
  name: string,
  columns: string[],
  rows: (string | number)[][],
) {
  const csv = [columns, ...rows].map(csvRow).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function initialTabFromLocation(): Tab {
  const route = parseDashboardRoute(window.location.pathname);
  if (route?.section === "reports" && route.entity?.type === "report") {
    const candidate = route.entity.id;
    if (tabs.some((item) => item.id === candidate)) return candidate;
  }
  return "day";
}

function localDate(date: Date): string {
  return currentBranchDateKey(date);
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
  return fmtDate(value, "UTC");
}

function formatDateTime(value: string): string {
  return fmtDateTime(value);
}

const methodKey: Record<string, string> = {
  CASH: "reports.methods.cash",
  CREDIT_MACHINE: "reports.methods.credit",
  DEBIT_MACHINE: "reports.methods.debit",
  PIX_EXTERNAL: "reports.methods.pix",
  PIX_ONLINE: "reports.methods.pixOnline",
  CARD_ONLINE: "reports.methods.cardOnline",
  /*
   * AS TRES QUE FALTAVAM. O relatorio de pagamentos varre TODO o enum de
   * metodos do servidor, entao a primeira venda por maquininha do sistema ou
   * por pedido pre-pago de canal ja chegava a tabela — com a chave crua
   * ("CARD_TERMINAL_CREDIT") no lugar do nome, porque este mapa parou no enum
   * de antes. O grafico da visao geral ja tinha as barras; a tabela, nao.
   */
  CARD_TERMINAL_CREDIT: "reports.methods.cardTerminalCredit",
  CARD_TERMINAL_DEBIT: "reports.methods.cardTerminalDebit",
  CHANNEL_PREPAID: "reports.methods.channelPrepaid",
  VOUCHER: "reports.methods.voucher",
  COURTESY: "reports.methods.courtesy",
  PENDING: "reports.methods.pending",
};

function methodLabel(t: Translator, method: string): string {
  const key = methodKey[method];
  return key ? t(key) : method;
}
