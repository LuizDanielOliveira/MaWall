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
import { api, type ImpactCockpit as ImpactCockpitData, type ReportRange } from "../../lib/api";
import { dashboardReportPath, parseDashboardRoute } from "../../lib/dashboard-route";
import { csvRow, impactMetricRows } from "../../lib/impact-cockpit";
import { ImpactCockpit } from "../impact/ImpactCockpit";
import { PrintButton } from "../documents/PrintButton";

type Props = { token: string | null; canView: boolean; canExport: boolean };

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

const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "overview", label: "Visão geral", icon: <BarChart3 size={15} /> },
  { id: "impact", label: "Impacto", icon: <Sparkles size={15} /> },
  { id: "reconciliation", label: "Reconciliação", icon: <ShieldCheck size={15} /> },
  { id: "consistency", label: "Saúde do sistema", icon: <Activity size={15} /> },
  { id: "payments", label: "Pagamentos", icon: <CreditCard size={15} /> },
  { id: "products", label: "Produtos", icon: <Utensils size={15} /> },
  { id: "cash", label: "Caixa", icon: <Landmark size={15} /> },
  { id: "tables", label: "Mesas", icon: <Table2 size={15} /> },
  { id: "production", label: "Produção", icon: <ChefHat size={15} /> },
  { id: "inventory", label: "Estoque", icon: <Package size={15} /> },
  { id: "customers", label: "Clientes", icon: <Users size={15} /> },
  { id: "reservations", label: "Reservas", icon: <CalendarDays size={15} /> },
];

type Preset = "today" | "yesterday" | "7d" | "30d" | "month" | "lastMonth" | "custom";

export function ReportsCenter({ token, canView, canExport }: Props) {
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
        <strong>Acesso restrito</strong>
        <span>Você não tem permissão para ver os relatórios.</span>
      </div>
    );
  }

  return (
    <div className="rep-page">
      <header className="rep-head no-print">
        <div>
          <span className="cc-kicker">
            <BarChart3 size={13} />
            Gestão
          </span>
          <h2>Relatórios</h2>
        </div>
        <div className="rep-actions">
          <button className="cust-ghost" onClick={() => query.refetch()}>
            <RefreshCcw size={14} /> Atualizar
          </button>
          {canExport && (
            <button
              className="cust-ghost"
              onClick={() => exportCsv(tab, query.data)}
              disabled={!query.data}
            >
              <Download size={14} /> CSV
            </button>
          )}
          <button className="cust-ghost" onClick={printCurrentReport}>
            <Printer size={14} /> Imprimir tela
          </button>
          <PrintButton
            load={(token) => api.documents.dailyReport(token, range)}
            reference={{ type: 'report', id: 'daily' }}
            permission="document.print_report"
            label="Relatório diário"
            icon={<FileText size={14} />}
          />
        </div>
      </header>

      <div className="rep-toolbar no-print">
        <div className="rep-presets">
          {(
            [
              ["today", "Hoje"],
              ["yesterday", "Ontem"],
              ["7d", "7 dias"],
              ["30d", "30 dias"],
              ["month", "Este mês"],
              ["lastMonth", "Mês anterior"],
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
            aria-label="Data inicial do relatório"
            value={range.from}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, from: e.target.value }));
            }}
          />
          <span>até</span>
          <input
            type="date"
            aria-label="Data final do relatório"
            value={range.to}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, to: e.target.value }));
            }}
          />
        </div>
      </div>

      <div className="rep-print-header print-only">
        <strong>Restaurant OS — Relatório</strong>
        <span>
          Período: {formatDate(range.from)} a {formatDate(range.to)} · Emitido em{" "}
          {fmtDateTime(new Date().toISOString())}
        </span>
      </div>

      <nav className="rep-tabs no-print" aria-label="Tipos de relatório" role="tablist">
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
            {t.label}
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
          <div className="cust-muted" role="status">Carregando relatório…</div>
        ) : query.isError ? (
          <div className="cust-form-error" role="alert">
            Não foi possível carregar o relatório agora.
            <button className="cust-ghost" onClick={() => query.refetch()}>Tentar novamente</button>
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
  const indicators = d.indicators ?? fallbackOverviewIndicators(d);
  const diagnostics = d.diagnostics ?? fallbackOverviewDiagnostics(d, indicators);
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
          <span className="rep-eyebrow">Resumo executivo</span>
          <h2>{diagnostics.title}</h2>
          <p>{diagnostics.message}</p>
          <div className="rep-executive-facts">
            <span>
              <strong>{money(d.sales.netSalesCents)}</strong>
              vendas líquidas
            </span>
            <span>
              <strong>{money(d.payments.totalCents)}</strong>
              recebido
            </span>
            <span>
              <strong>{indicators.grossMarginPercent}%</strong>
              margem bruta estimada
            </span>
          </div>
        </div>
        <div className="rep-diagnostic-list">
          {diagnostics.items.slice(0, 4).map((item) => (
            <article key={item.key} className={`rep-diagnostic is-${item.severity.toLowerCase()}`}>
              <div>
                <span>{severityUiLabel(item.severity)}</span>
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
            label: "Vendas líquidas",
            value: money(d.sales.netSalesCents),
            big: true,
            hint: "Somente contas fechadas no período.",
            source: "Contas",
          },
          {
            label: "Ticket médio",
            value: money(d.sales.averageTicketCents),
            hint: "Vendas líquidas divididas por contas fechadas.",
            source: "Contas",
          },
          {
            label: "Contas fechadas",
            value: String(d.sales.billsClosed),
            hint: "Base financeira usada para venda e ticket.",
            source: "Fechamento",
          },
          {
            label: "Itens vendidos",
            value: String(d.sales.itemsSold),
            hint: `${indicators.averageItemsPerBill} item(ns) por conta em média.`,
            source: "Pedidos",
          },
          {
            label: "Recebido",
            value: money(d.payments.totalCents),
            hint: `${indicators.paymentCoveragePercent}% da venda líquida do período.`,
            source: "Pagamentos",
            tone: paymentDelta === 0 ? "ok" : "attention",
          },
          {
            label: "CMV estimado",
            value: (
              <>
                {money(d.inventory.cmvCents)}{" "}
                <small className="rep-metric-sub">{d.inventory.cmvPercent}%</small>
              </>
            ),
            hint: "Baixas de estoque geradas pelas vendas.",
            source: "Estoque",
            tone:
              d.inventory.cmvPercent >= 45
                ? "danger"
                : d.inventory.cmvPercent >= 35
                  ? "attention"
                  : "ok",
          },
          {
            label: "Margem bruta est.",
            value: money(d.inventory.marginCents),
            hint: `${indicators.grossMarginPercent}% depois do CMV estimado.`,
            source: "Venda - CMV",
          },
          {
            label: "Taxa de serviço",
            value: money(d.sales.serviceFeeCents),
            hint: `${indicators.serviceFeePercent}% sobre a venda bruta.`,
            source: "Contas",
          },
        ]}
      />

      <div className="rep-cols">
        <Section
          title="Recebimentos por método"
          description="Mostra como o dinheiro entrou no sistema no período selecionado."
        >
          <Bars
            rows={[
              ["Dinheiro", d.payments.cashCents],
              ["Crédito", d.payments.creditMachineCents],
              ["Débito", d.payments.debitMachineCents],
              ["Pix", d.payments.pixExternalCents],
              ["Voucher", d.payments.voucherCents],
            ]}
          />
        </Section>
        <Section
          title="Operação"
          description="Resume giro de mesa, produção entregue e pressão de reservas."
        >
          <KeyVals
            rows={[
              ["Sessões atendidas", String(d.operations.sessionsCount)],
              ["Mesas servidas", String(d.operations.tablesServed)],
              ["Tempo médio na mesa", `${d.operations.averageSessionMinutes} min`],
              ["Tickets entregues", String(d.operations.ticketsDelivered)],
              ["Reservas", String(d.operations.reservationsCount)],
              ["No-shows", String(d.operations.noShowCount)],
              ["Perdas (estoque)", money(d.inventory.wasteCostCents)],
              ["Compras", money(d.inventory.purchasesCents)],
            ]}
          />
        </Section>
      </div>

      <div className="rep-cols">
        <Section
          title="Leitura financeira"
          description="Quebra a venda até chegar no valor líquido usado no relatório."
        >
          <ReportTable
            columns={["Linha", "Valor", "Motivo"]}
            rows={[
              ["Venda bruta", money(d.sales.grossSalesCents), "Subtotal dos itens nas contas fechadas."],
              ["Taxa de serviço", money(d.sales.serviceFeeCents), "Valor cobrado sobre o consumo quando aplicado."],
              ["Descontos", money(d.sales.discountCents), "Reduções registradas antes do fechamento."],
              ["Venda líquida", money(d.sales.netSalesCents), "Total final das contas fechadas."],
              ["Recebido", money(d.payments.totalCents), "Pagamentos registrados no período."],
              ["Diferença", signedMoney(paymentDelta), "Recebido no período menos venda líquida fechada no período."],
            ]}
            empty="Sem leitura financeira para o período."
          />
        </Section>
        <Section
          title="Por que confiar"
          description="Mostra a origem operacional de cada grupo de dados."
        >
          <div className="rep-source-grid">
            {[
              ["Vendas", "Contas fechadas", "Evita somar mesas ainda abertas ou pedidos em rascunho."],
              ["Recebimentos", "Registros de pagamento", "Separa dinheiro, cartão, Pix, voucher e pendências."],
              ["CMV", "Baixas de estoque", "Usa consumo real por ficha técnica quando o pedido é entregue."],
              ["Operação", "Sessões e tickets", "Mede tempo de mesa e produção a partir de eventos reais."],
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
        title="Motivo dos alertas"
        description="Cada item abaixo foi calculado pela API a partir dos dados do período."
      >
        <div className="rep-reason-list">
          {diagnostics.items.map((item) => (
            <article key={item.key} className={`rep-reason is-${item.severity.toLowerCase()}`}>
              <header>
                <span>{severityUiLabel(item.severity)}</span>
                <strong>{item.title}</strong>
              </header>
              <p>{item.reason}</p>
              <small>Origem: {item.source}</small>
            </article>
          ))}
        </div>
      </Section>
    </>
  );
}

const severityLabel: Record<string, string> = {
  INFO: "Info",
  LOW: "Baixo",
  MEDIUM: "Atenção",
  HIGH: "Alto",
  CRITICAL: "Crítico",
};

function ConsistencyPanel({ d }: { d: ReportData["consistency"] }) {
  const tone =
    d.status === "OK"
      ? "is-ok"
      : d.status === "CRITICAL"
        ? "is-crit"
        : "is-bad";
  const title =
    d.status === "OK"
      ? "Sistema consistente"
      : d.status === "CRITICAL"
        ? "Inconsistências críticas"
        : "Pontos de atenção";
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
            {d.totals.ok}/{d.totals.checks} verificações OK ·{" "}
            {d.totals.issues} pendência(s)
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
                  {severityLabel[c.severity] ?? c.severity}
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
            {d.allOk ? "Tudo reconciliado" : "Divergências encontradas"}
          </strong>
          <span>
            {d.allOk
              ? "Os números batem entre contas, pagamentos e caixa."
              : "Revise os itens marcados abaixo antes de confiar nos relatórios."}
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
            label: "Vendas (contas fechadas)",
            value: money(s.sales.totalCents),
          },
          { label: "Recebido", value: money(s.payments.totalCents) },
          { label: "Conferido em caixa", value: money(s.payments.inCashCents) },
          { label: "Fora de caixa", value: money(s.payments.outCashCents) },
          { label: "CMV (consumo)", value: money(s.cost.cmvCents) },
          { label: "Compras", value: money(s.cost.purchasesCents) },
        ]}
      />
    </>
  );
}

function PaymentsPanel({ d }: { d: ReportData["payments"] }) {
  const rec = d.reconciliation;
  return (
    <>
      <MetricsGrid items={[{ label: "Total recebido", value: money(d.totalCents), big: true }]} />
      {rec && (
        <MetricsGrid
          items={[
            { label: "Recebido no sistema", value: money(rec.receivedCents) },
            { label: "Conferido em caixa", value: money(rec.inCashRegisterCents) },
            { label: "Fora de caixa", value: money(rec.outsideCashCents) },
            {
              label: "Fora · pendente de revisão",
              value: money(rec.pendingOutsideCents),
            },
          ]}
        />
      )}
      <ReportTable
        columns={["Método", "Pagamentos", "Valor", "%"]}
        rows={d.methods.map((m) => [
          methodLabel(m.method),
          String(m.count),
          money(m.amountCents),
          `${m.percent}%`,
        ])}
        empty="Nenhum pagamento registrado neste período."
      />
    </>
  );
}

function ProductsPanel({ d }: { d: ReportData["products"] }) {
  return (
    <ReportTable
      columns={["Produto", "Categoria", "Qtd", "Receita", "Custo", "Margem", "Margem %"]}
      rows={d.products.map((p) => [
        p.name,
        p.category,
        String(p.quantitySold),
        money(p.revenueCents),
        money(p.costCents),
        money(p.marginCents),
        `${p.marginPercent}%`,
      ])}
      empty="Nenhuma venda de produto neste período."
    />
  );
}

function CashPanel({ d }: { d: ReportData["cash"] }) {
  return (
    <>
      <MetricsGrid
        items={[
          { label: "Caixas fechados", value: String(d.summary.closedCount) },
          { label: "Sangrias", value: money(d.summary.withdrawalsCents) },
          { label: "Dif. positiva", value: money(d.summary.positiveDifferenceCents) },
          { label: "Dif. negativa", value: money(d.summary.negativeDifferenceCents) },
        ]}
      />
      <ReportTable
        columns={["Abertura", "Aberto por", "Fechado por", "Esperado", "Contado", "Diferença"]}
        rows={d.registers.map((r) => [
          r.closedAt ? formatDateTime(r.closedAt) : "—",
          r.openedByUser ?? "—",
          r.closedByUser ?? "—",
          money(r.expectedCashCents),
          money(r.countedCashCents),
          money(r.differenceCents),
        ])}
        empty="Nenhum caixa fechado neste período."
      />
    </>
  );
}

function TablesPanel({ d }: { d: ReportData["tables"] }) {
  return (
    <ReportTable
      columns={["Mesa", "Sessões", "Total vendido", "Ticket médio", "Tempo médio"]}
      rows={d.tables.map((t) => [
        t.label,
        String(t.sessions),
        money(t.revenueCents),
        money(t.averageTicketCents),
        `${t.averageMinutes} min`,
      ])}
      empty="Nenhuma sessão fechada neste período."
    />
  );
}

function ProductionPanel({ d }: { d: ReportData["production"] }) {
  return (
    <>
      <MetricsGrid
        items={[
          { label: "Tickets criados", value: String(d.summary.ticketsCreated) },
          { label: "Entregues", value: String(d.summary.ticketsDelivered) },
          { label: "Preparo médio", value: `${d.summary.avgPrepMinutes} min` },
          { label: "Até entrega", value: `${d.summary.avgToDeliverMinutes} min` },
        ]}
      />
      <ReportTable
        columns={["Estação", "Tickets", "Tempo médio"]}
        rows={d.stations.map((s) => [s.station, String(s.tickets), `${s.avgMinutes} min`])}
        empty="Nenhum ticket de produção neste período."
      />
    </>
  );
}

function InventoryPanel({ d }: { d: ReportData["inventory"] }) {
  return (
    <>
      <MetricsGrid
        items={[
          { label: "CMV (consumo)", value: money(d.cmvCents), big: true },
          { label: "Perdas", value: money(d.wasteCostCents) },
          { label: "Compras", value: money(d.purchasesCents) },
        ]}
      />
      <Section title="Consumo por ingrediente">
        <ReportTable
          columns={["Ingrediente", "Quantidade", "Custo"]}
          rows={d.consumption.map((c) => [c.name, `${c.quantity} ${c.unit}`, money(c.costCents)])}
          empty="Nenhum consumo registrado neste período."
        />
      </Section>
    </>
  );
}

function CustomersPanel({ d }: { d: ReportData["customers"] }) {
  return (
    <ReportTable
      columns={["Cliente", "Visitas", "Total gasto", "Ticket médio", "Última visita"]}
      rows={d.customers.map((c) => [
        c.name,
        String(c.visits),
        money(c.totalSpentCents),
        money(c.averageTicketCents),
        c.lastVisitAt ? formatDate(c.lastVisitAt.slice(0, 10)) : "—",
      ])}
      empty="Nenhum cliente atendido neste período."
    />
  );
}

function ReservationsPanel({ d }: { d: ReportData["reservations"] }) {
  return (
    <MetricsGrid
      items={[
        { label: "Reservas", value: String(d.total), big: true },
        { label: "Confirmadas", value: String(d.confirmed) },
        { label: "Sentadas", value: String(d.seated) },
        { label: "Canceladas", value: String(d.cancelled) },
        { label: "No-show", value: String(d.noShow) },
        { label: "Conversão", value: `${d.conversionRate}%` },
        { label: "Taxa no-show", value: `${d.noShowRate}%` },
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
  return <div className="cust-muted">Nenhum dado para o período selecionado.</div>;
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
        ? "Pontos críticos no período"
        : severity === "MEDIUM"
          ? "Período pede revisão"
          : "Período operacionalmente saudável",
    message:
      severity === "LOW"
        ? "Os indicadores principais não apontam divergência relevante."
        : "A leitura foi calculada localmente até a API nova estar disponível.",
    items: [
      {
        key: "fallback_overview",
        severity,
        title: hasPaymentDelta
          ? "Recebido e contas fechadas precisam ser conferidos"
          : hasCmvAttention
            ? "CMV merece acompanhamento"
            : "Leitura geral disponível",
        message: hasPaymentDelta
          ? `Diferença de ${signedMoney(indicators.receiptsVsClosedBillsDeltaCents)} entre recebido e vendas líquidas.`
          : `Margem estimada em ${indicators.grossMarginPercent}%.`,
        reason: "Fallback do frontend usando os totais reais já retornados pela API antiga.",
        action: "Atualize a API para receber o diagnóstico detalhado por origem.",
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

function exportCsv(tab: Tab, data: unknown) {
  if (!data) return;
  let columns: string[];
  let rows: (string | number)[][];
  const d = data as Record<string, unknown>;

  if (tab === "impact") {
    columns = ["Indicador", "Valor", "Unidade", "Baseline", "Direção", "Amostra", "Cobertura %", "Qualidade", "Score", "Fórmula", "Atribuição"];
    rows = impactMetricRows(data as ImpactCockpitData);
  } else if (tab === "products") {
    columns = ["Produto", "Categoria", "Qtd", "Receita", "Custo", "Margem", "Margem %"];
    rows = (d.products as ReportData["products"]["products"]).map((p) => [
      p.name, p.category, p.quantitySold, p.revenueCents / 100, p.costCents / 100, p.marginCents / 100, p.marginPercent,
    ]);
  } else if (tab === "payments") {
    columns = ["Método", "Pagamentos", "Valor", "%"];
    rows = (d.methods as ReportData["payments"]["methods"]).map((m) => [
      methodLabel(m.method), m.count, m.amountCents / 100, m.percent,
    ]);
  } else if (tab === "cash") {
    columns = ["Fechado em", "Aberto por", "Fechado por", "Esperado", "Contado", "Diferença"];
    rows = (d.registers as ReportData["cash"]["registers"]).map((r) => [
      r.closedAt ?? "", r.openedByUser ?? "", r.closedByUser ?? "", r.expectedCashCents / 100, r.countedCashCents / 100, r.differenceCents / 100,
    ]);
  } else if (tab === "tables") {
    columns = ["Mesa", "Sessões", "Total", "Ticket médio", "Tempo médio"];
    rows = (d.tables as ReportData["tables"]["tables"]).map((t) => [
      t.label, t.sessions, t.revenueCents / 100, t.averageTicketCents / 100, t.averageMinutes,
    ]);
  } else if (tab === "inventory") {
    columns = ["Ingrediente", "Quantidade", "Unidade", "Custo"];
    rows = (d.consumption as ReportData["inventory"]["consumption"]).map((c) => [
      c.name, c.quantity, c.unit, c.costCents / 100,
    ]);
  } else if (tab === "customers") {
    columns = ["Cliente", "Visitas", "Total gasto", "Ticket médio"];
    rows = (d.customers as ReportData["customers"]["customers"]).map((c) => [
      c.name, c.visits, c.totalSpentCents / 100, c.averageTicketCents / 100,
    ]);
  } else {
    columns = ["Métrica", "Valor"];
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

function severityUiLabel(severity: "LOW" | "MEDIUM" | "HIGH"): string {
  return severity === "HIGH" ? "Alta" : severity === "MEDIUM" ? "Média" : "Baixa";
}

function formatDate(value: string): string {
  return fmtDate(`${value}T00:00:00`);
}

function formatDateTime(value: string): string {
  return fmtDateTime(value);
}

function methodLabel(method: string): string {
  return (
    {
      CASH: "Dinheiro",
      CREDIT_MACHINE: "Crédito",
      DEBIT_MACHINE: "Débito",
      PIX_EXTERNAL: "Pix",
      VOUCHER: "Voucher",
      COURTESY: "Cortesia",
      PENDING: "Pendente",
    }[method] ?? method
  );
}
