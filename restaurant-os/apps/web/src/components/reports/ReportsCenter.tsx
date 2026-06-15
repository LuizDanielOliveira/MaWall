import { useQuery } from "@tanstack/react-query";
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
import { useMemo, useState } from "react";
import { api, type ReportRange } from "../../lib/api";
import { PrintButton } from "../documents/PrintButton";

type Props = { token: string | null; canView: boolean; canExport: boolean };

type Tab =
  | "overview"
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
  const [tab, setTab] = useState<Tab>("overview");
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
          <h1>Relatórios</h1>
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
            value={range.from}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, from: e.target.value }));
            }}
          />
          <span>até</span>
          <input
            type="date"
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
          {new Date().toLocaleString("pt-BR")}
        </span>
      </div>

      <nav className="rep-tabs no-print">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={tab === t.id ? "is-active" : ""}
            onClick={() => setTab(t.id)}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>

      <div className="rep-body">
        {query.isLoading ? (
          <div className="cust-muted">Carregando relatório…</div>
        ) : query.isError ? (
          <div className="cust-form-error">Não foi possível carregar o relatório agora.</div>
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
      return <OverviewPanel d={data as ReportData["overview"]} />;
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

function OverviewPanel({ d }: { d: ReportData["overview"] }) {
  return (
    <>
      <MetricsGrid
        items={[
          { label: "Vendas líquidas", value: money(d.sales.netSalesCents), big: true },
          { label: "Ticket médio", value: money(d.sales.averageTicketCents) },
          { label: "Contas fechadas", value: String(d.sales.billsClosed) },
          { label: "Itens vendidos", value: String(d.sales.itemsSold) },
          { label: "Recebido", value: money(d.payments.totalCents) },
          {
            label: "CMV estimado",
            value: (
              <>
                {money(d.inventory.cmvCents)}{" "}
                <small className="rep-metric-sub">
                  {d.inventory.cmvPercent}%
                </small>
              </>
            ),
          },
          { label: "Margem bruta est.", value: money(d.inventory.marginCents) },
          { label: "Taxa de serviço", value: money(d.sales.serviceFeeCents) },
        ]}
      />
      <div className="rep-cols">
        <Section title="Recebimentos por método">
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
        <Section title="Operação">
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
  items: { label: string; value: React.ReactNode; big?: boolean }[];
}) {
  return (
    <div className="rep-metrics">
      {items.map((m) => (
        <div key={m.label} className={m.big ? "rep-metric is-big" : "rep-metric"}>
          <span>{m.label}</span>
          <strong>{m.value}</strong>
        </div>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rep-section">
      <h3>{title}</h3>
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

function fetchReport(token: string, tab: Tab, range: ReportRange): Promise<unknown> {
  switch (tab) {
    case "overview":
      return api.reportOverview(token, range);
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
  let columns: string[] = [];
  let rows: (string | number)[][] = [];
  const d = data as Record<string, unknown>;

  if (tab === "products") {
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

  const csv = [columns, ...rows]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";"))
    .join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `relatorio-${tab}.csv`;
  a.click();
  URL.revokeObjectURL(url);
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
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

function formatDate(value: string): string {
  return new Date(`${value}T00:00:00`).toLocaleDateString("pt-BR");
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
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
