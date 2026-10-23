import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  Download,
  FileSpreadsheet,
  Landmark,
  ReceiptText,
  RefreshCw,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePermissions } from "../../auth/permissions";
import { useTranslation } from "react-i18next";
import {
  api,
  type ChannelFinanceOnDemandRequestRow,
  type ChannelFinanceReconciliationSummary,
  type ChannelFinanceResult,
  type ChannelFinanceSaleRow,
  type ChannelFinanceSettlementSplit,
  type ChannelFinanceUnavailable,
  type IntegrationConnection,
} from "../../lib/api";
import {
  FINANCE_EVENTS_MAX_DAYS,
  FINANCE_SALES_MAX_DAYS,
  FINANCE_SETTLEMENTS_MAX_DAYS,
  type FinanceRange as Range,
  clampRange,
  daysBetween,
  financeEventDate,
  hasPendingOnDemand,
  isFinanceUnavailable as isUnavailable,
  onDemandPollInterval,
} from "../../lib/channel-finance-ui";
import {
  addCalendarDays,
  currentBranchDateKey,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatPercent,
  formatTime,
} from "../../ui/formatters";

/**
 * Financeiro do canal lido do PARCEIRO (Financial v3), por conexao.
 *
 * E a tela que a homologacao do modulo Financial do iFood avalia: vendas com
 * comissao, taxas e saldo por pedido (ao lado da NOSSA estimativa e da
 * diferenca), eventos financeiros com a data esperada de repasse, liquidacoes
 * e antecipacoes, conciliacao mensal (CSV do parceiro) e sob demanda,
 * exportacao CSV e o instante em que cada bloco foi lido.
 *
 * Regras que a tela nao negocia:
 * - o parceiro limita vendas a 8 dias e eventos a 33 por consulta: o periodo
 *   e recortado ANTES de pedir e a tela diz o recorte, em vez de mostrar o
 *   400 cru;
 * - credencial sem o modulo degrada com motivo legivel (no sandbox, o header
 *   de homologacao), nunca com tela em branco;
 * - dinheiro do parceiro chega com sinal (debito negativo) e e mostrado assim.
 */

function signed(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  return formatCurrency(cents);
}

function currentCompetence(): string {
  return currentBranchDateKey().slice(0, 7);
}

export function ChannelFinancePanel({
  token,
  connection,
  canManage,
}: {
  token: string;
  connection: IntegrationConnection;
  /** `settings.manage`: pedir conciliacao sob demanda consome cota do parceiro. */
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const { canAll } = usePermissions();
  const canExport = canAll(["report.view", "report.export"]);
  // A pending download must not outlive the displayed permission/session.
  // The endpoint independently reloads and enforces the authoritative user.
  const exportAuthority = useRef({
    canExport,
    token,
    connectionId: connection.publicId,
  });
  useLayoutEffect(() => {
    exportAuthority.current = {
      canExport,
      token,
      connectionId: connection.publicId,
    };
    return () => {
      exportAuthority.current = {
        canExport: false,
        token,
        connectionId: connection.publicId,
      };
    };
  }, [canExport, token, connection.publicId]);
  const queryClient = useQueryClient();
  const today = currentBranchDateKey();
  const [range, setRange] = useState<Range>({
    beginDate: addCalendarDays(today, -6),
    endDate: today,
  });
  const [competence, setCompetence] = useState(currentCompetence);
  const [onDemandId, setOnDemandId] = useState<string | null>(null);
  // Tentativas de polling seguidas com pedido ainda sem arquivo: decide o
  // intervalo (30 s dobrando ate 5 min). Zera quando nada esta pendente.
  const [pollAttempt, setPollAttempt] = useState(0);

  const rangeValid =
    /^\d{4}-\d{2}-\d{2}$/.test(range.beginDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(range.endDate) &&
    daysBetween(range) >= 1;
  const salesRange = useMemo(
    () => clampRange(range, FINANCE_SALES_MAX_DAYS),
    [range],
  );
  const eventsRange = useMemo(
    () => clampRange(range, FINANCE_EVENTS_MAX_DAYS),
    [range],
  );
  const settlementsRange = useMemo(
    () => ({
      beginDate: addCalendarDays(
        range.endDate,
        -(FINANCE_SETTLEMENTS_MAX_DAYS - 1),
      ),
      endDate: range.endDate,
    }),
    [range.endDate],
  );

  // Fora da raiz ["integrations"] de proposito: o pai invalida aquela raiz a
  // cada acao (testar, sincronizar, pausar) e refazer cinco leituras do
  // Financial por causa de um clique em outro botao gastaria cota a toa.
  const sales = useQuery({
    queryKey: [
      "channel-finance",
      connection.publicId,
      "sales",
      salesRange.range,
    ],
    queryFn: () =>
      api.channelFinanceSales(token, connection.publicId, salesRange.range),
    enabled: rangeValid,
    staleTime: 60_000,
    retry: false,
  });
  const events = useQuery({
    queryKey: [
      "channel-finance",
      connection.publicId,
      "events",
      eventsRange.range,
    ],
    queryFn: () =>
      api.channelFinanceEvents(token, connection.publicId, eventsRange.range),
    enabled: rangeValid,
    staleTime: 60_000,
    retry: false,
  });
  const settlements = useQuery({
    queryKey: [
      "channel-finance",
      connection.publicId,
      "settlements",
      settlementsRange,
    ],
    queryFn: () =>
      api.channelFinanceSettlements(
        token,
        connection.publicId,
        settlementsRange,
      ),
    enabled: rangeValid,
    staleTime: 60_000,
    retry: false,
  });
  const anticipations = useQuery({
    queryKey: [
      "channel-finance",
      connection.publicId,
      "anticipations",
      settlementsRange,
    ],
    queryFn: () =>
      api.channelFinanceAnticipations(
        token,
        connection.publicId,
        settlementsRange,
      ),
    enabled: rangeValid,
    staleTime: 60_000,
    retry: false,
  });
  const reconciliation = useQuery({
    queryKey: [
      "channel-finance",
      connection.publicId,
      "reconciliation",
      competence,
      canExport,
    ],
    queryFn: () =>
      api.channelFinanceReconciliation(token, connection.publicId, competence),
    enabled: /^\d{4}-(0[1-9]|1[0-2])$/.test(competence),
    staleTime: 60_000,
    retry: false,
  });
  const onDemand = useQuery({
    queryKey: [
      "channel-finance",
      connection.publicId,
      "on-demand",
      onDemandId,
      canExport,
    ],
    queryFn: () =>
      api.channelFinanceOnDemandStatus(
        token,
        connection.publicId,
        onDemandId as string,
      ),
    enabled: onDemandId !== null,
    staleTime: 10_000,
    retry: false,
  });
  // Lista PERSISTIDA dos pedidos sob demanda. Enquanto houver pedido sem
  // arquivo, a propria leitura sonda o status no parceiro (o backend grava o
  // resultado na linha) e rele a lista; o intervalo cresce com backoff.
  const onDemandListKey = [
    "channel-finance",
    connection.publicId,
    "on-demand-list",
    canExport,
  ];
  const onDemandList = useQuery({
    queryKey: onDemandListKey,
    queryFn: async () => {
      const list = await api.channelFinanceOnDemandList(
        token,
        connection.publicId,
      );
      const pending = list.items
        .filter((item) => hasPendingOnDemand([item]))
        .slice(0, 5);
      if (pending.length === 0) return list;
      await Promise.all(
        pending.map((item) =>
          api
            .channelFinanceOnDemandStatus(
              token,
              connection.publicId,
              item.requestId,
            )
            .catch(() => null),
        ),
      );
      return api.channelFinanceOnDemandList(token, connection.publicId);
    },
    refetchInterval: (query) =>
      hasPendingOnDemand(query.state.data?.items)
        ? onDemandPollInterval(pollAttempt)
        : false,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: false,
  });
  const onDemandPending = hasPendingOnDemand(onDemandList.data?.items);
  useEffect(() => {
    // Cada leitura com pendencia sobe um degrau do backoff; sem pendencia,
    // volta ao inicio para o proximo pedido comecar em 30 s.
    if (!onDemandList.dataUpdatedAt) return;
    setPollAttempt((current) => (onDemandPending ? current + 1 : 0));
  }, [onDemandList.dataUpdatedAt, onDemandPending]);
  const requestOnDemand = useMutation({
    mutationFn: () =>
      api.channelFinanceRequestOnDemand(
        token,
        connection.publicId,
        eventsRange.range,
      ),
    onSuccess: (result) => {
      if (!isUnavailable(result)) setOnDemandId(result.requestId);
      setPollAttempt(0);
      void queryClient.invalidateQueries({ queryKey: onDemandListKey });
    },
  });
  const exportCsv = useMutation({
    mutationFn: async () => {
      const authority = exportAuthority.current;
      if (!authority.canExport) return;
      const csv = await api.channelFinanceSalesCsv(
        token,
        connection.publicId,
        salesRange.range,
      );
      if (exportAuthority.current !== authority) return;
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `ifood-vendas-${salesRange.range.beginDate}-${salesRange.range.endDate}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    },
  });

  function refreshAll() {
    void Promise.all([
      api.channelFinanceSales(token, connection.publicId, {
        ...salesRange.range,
        refresh: true,
      }),
      api.channelFinanceEvents(token, connection.publicId, {
        ...eventsRange.range,
        refresh: true,
      }),
    ]).finally(() => {
      void sales.refetch();
      void events.refetch();
      void settlements.refetch();
      void anticipations.refetch();
    });
  }

  const salesReport =
    sales.data && !isUnavailable(sales.data) ? sales.data : null;
  const eventsReport =
    events.data && !isUnavailable(events.data) ? events.data : null;

  return (
    <section
      className="integration-subpanel channel-finance"
      aria-labelledby="channel-finance-title"
    >
      <header>
        <Banknote size={16} />
        <div>
          <strong id="channel-finance-title">
            {t("integrations.center.finance.title")}
          </strong>
          <span>{t("integrations.center.finance.subtitle")}</span>
        </div>
        <button
          className="cust-ghost"
          type="button"
          onClick={refreshAll}
          disabled={!rangeValid || sales.isFetching}
        >
          <RefreshCw size={13} /> {t("integrations.center.finance.refresh")}
        </button>
      </header>

      <div className="channel-finance__range">
        <label>
          <span>{t("integrations.center.finance.range.begin")}</span>
          <input
            type="date"
            value={range.beginDate}
            max={range.endDate}
            onChange={(event) =>
              setRange((current) => ({
                ...current,
                beginDate: event.target.value,
              }))
            }
          />
        </label>
        <label>
          <span>{t("integrations.center.finance.range.end")}</span>
          <input
            type="date"
            value={range.endDate}
            min={range.beginDate}
            max={today}
            onChange={(event) =>
              setRange((current) => ({
                ...current,
                endDate: event.target.value,
              }))
            }
          />
        </label>
        <div className="channel-finance__quick">
          <button
            type="button"
            className="cust-ghost"
            onClick={() => setRange({ beginDate: today, endDate: today })}
          >
            {t("integrations.center.finance.range.today")}
          </button>
          <button
            type="button"
            className="cust-ghost"
            onClick={() =>
              setRange({
                beginDate: addCalendarDays(today, -6),
                endDate: today,
              })
            }
          >
            {t("integrations.center.finance.range.last7")}
          </button>
          <button
            type="button"
            className="cust-ghost"
            onClick={() =>
              setRange({
                beginDate: addCalendarDays(today, -29),
                endDate: today,
              })
            }
          >
            {t("integrations.center.finance.range.last30")}
          </button>
        </div>
        <p className="channel-finance__limits">
          {t("integrations.center.finance.range.limits", {
            sales: FINANCE_SALES_MAX_DAYS,
            events: FINANCE_EVENTS_MAX_DAYS,
          })}
        </p>
      </div>

      {/* ── Vendas ─────────────────────────────────────────────────────── */}
      <FinanceBlock
        icon={<ReceiptText size={14} />}
        title={t("integrations.center.finance.sales.title")}
        fetchedAt={salesReport?.fetchedAt ?? null}
        notice={
          salesRange.clamped
            ? t("integrations.center.finance.sales.clamped", {
                begin: formatDate(salesRange.range.beginDate),
                end: formatDate(salesRange.range.endDate),
                days: FINANCE_SALES_MAX_DAYS,
              })
            : null
        }
        actions={
          canExport && salesReport && salesReport.rows.length > 0 ? (
            <button
              type="button"
              className="cust-ghost"
              onClick={() => {
                if (exportAuthority.current.canExport) exportCsv.mutate();
              }}
              disabled={exportCsv.isPending}
            >
              <Download size={13} />{" "}
              {t("integrations.center.finance.sales.exportCsv")}
            </button>
          ) : null
        }
      >
        {exportCsv.isError && (
          <p role="alert" className="channel-finance__alert">
            {operatorErrorMessage(
              exportCsv.error,
              t,
              t("reports.explorer.exportDenied"),
            )}
          </p>
        )}
        <QueryState
          query={sales}
          t={t}
          render={(report) => (
            <>
              <div className="channel-finance__summary">
                <span>
                  <strong>{report.summary.count}</strong>
                  {t("integrations.center.finance.sales.summary.count")}
                </span>
                <span>
                  <strong>{signed(report.summary.grossBagCents)}</strong>
                  {t("integrations.center.finance.sales.summary.gross")}
                </span>
                <span>
                  <strong>{signed(report.summary.commissionCents)}</strong>
                  {t("integrations.center.finance.sales.summary.commission")}
                </span>
                <span>
                  <strong>{signed(report.summary.paymentFeeCents)}</strong>
                  {t("integrations.center.finance.sales.summary.paymentFee")}
                </span>
                <span>
                  <strong>{signed(report.summary.serviceFeeCents)}</strong>
                  {t("integrations.center.finance.sales.summary.serviceFee")}
                </span>
                <span>
                  <strong>{signed(report.summary.subsidyCents)}</strong>
                  {t("integrations.center.finance.sales.summary.subsidy")}
                </span>
                <span className="is-total">
                  <strong>{signed(report.summary.balanceCents)}</strong>
                  {t("integrations.center.finance.sales.summary.balance")}
                </span>
              </div>
              {report.pages.truncated && (
                <p role="status" className="channel-finance__warn">
                  {t("integrations.center.finance.sales.truncated", {
                    read: report.pages.read,
                  })}
                </p>
              )}
              {report.rows.length === 0 ? (
                <p>{t("integrations.center.finance.sales.empty")}</p>
              ) : (
                <div className="catalog-publication__tableWrap">
                  <table className="catalog-publication__table channel-finance__table">
                    <thead>
                      <tr>
                        <th>
                          {t("integrations.center.finance.sales.columns.order")}
                        </th>
                        <th>
                          {t(
                            "integrations.center.finance.sales.columns.createdAt",
                          )}
                        </th>
                        <th>
                          {t(
                            "integrations.center.finance.sales.columns.status",
                          )}
                        </th>
                        <th>
                          {t("integrations.center.finance.sales.columns.gross")}
                        </th>
                        <th>
                          {t(
                            "integrations.center.finance.sales.columns.commission",
                          )}
                        </th>
                        <th>
                          {t(
                            "integrations.center.finance.sales.columns.paymentFee",
                          )}
                        </th>
                        <th>
                          {t(
                            "integrations.center.finance.sales.columns.balance",
                          )}
                        </th>
                        <th>
                          {t("integrations.center.finance.sales.columns.ours")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((row) => (
                        <SaleRow key={row.sale.id} row={row} t={t} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {report.summary.unmatched > 0 && (
                <p className="channel-finance__muted">
                  {t("integrations.center.finance.sales.unmatched", {
                    count: report.summary.unmatched,
                  })}
                </p>
              )}
            </>
          )}
        />
      </FinanceBlock>

      {/* ── Eventos financeiros ────────────────────────────────────────── */}
      <FinanceBlock
        icon={<Landmark size={14} />}
        title={t("integrations.center.finance.events.title")}
        fetchedAt={eventsReport?.fetchedAt ?? null}
        notice={
          eventsRange.clamped
            ? t("integrations.center.finance.events.clamped", {
                begin: formatDate(eventsRange.range.beginDate),
                end: formatDate(eventsRange.range.endDate),
                days: FINANCE_EVENTS_MAX_DAYS,
              })
            : null
        }
      >
        <QueryState
          query={events}
          t={t}
          render={(report) => (
            <>
              <div className="channel-finance__summary">
                <span>
                  <strong>{report.summary.count}</strong>
                  {t("integrations.center.finance.events.summary.count")}
                </span>
                <span className="is-total">
                  <strong>{signed(report.summary.transferImpactCents)}</strong>
                  {t(
                    "integrations.center.finance.events.summary.transferImpact",
                  )}
                </span>
                <span>
                  <strong>
                    {report.summary.expectedSettlementDates.length === 0
                      ? "—"
                      : report.summary.expectedSettlementDates
                          .slice(0, 3)
                          .map((date) => formatDate(date))
                          .join(", ")}
                  </strong>
                  {t(
                    "integrations.center.finance.events.summary.expectedDates",
                  )}
                </span>
              </div>
              {report.pages.truncated && (
                <p role="status" className="channel-finance__warn">
                  {t("integrations.center.finance.events.truncated")}
                </p>
              )}
              {report.summary.byName.length > 0 && (
                <ul className="channel-finance__byName">
                  {report.summary.byName.map((entry) => (
                    <li key={entry.name}>
                      <span>{entry.name}</span>
                      <em>{entry.count}x</em>
                      <strong>{signed(entry.valueCents)}</strong>
                      {!entry.transferImpact && (
                        <small>
                          {t("integrations.center.finance.events.noImpact")}
                        </small>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {report.events.length === 0 ? (
                <p>{t("integrations.center.finance.events.empty")}</p>
              ) : (
                <details className="channel-finance__details">
                  <summary>
                    {t("integrations.center.finance.events.showAll", {
                      count: report.events.length,
                    })}
                  </summary>
                  <div className="catalog-publication__tableWrap">
                    <table className="catalog-publication__table channel-finance__table">
                      <thead>
                        <tr>
                          <th>
                            {t(
                              "integrations.center.finance.events.columns.date",
                            )}
                          </th>
                          <th>
                            {t(
                              "integrations.center.finance.events.columns.name",
                            )}
                          </th>
                          <th>
                            {t(
                              "integrations.center.finance.events.columns.reference",
                            )}
                          </th>
                          <th>
                            {t(
                              "integrations.center.finance.events.columns.amount",
                            )}
                          </th>
                          <th>
                            {t(
                              "integrations.center.finance.events.columns.expectedDate",
                            )}
                          </th>
                          <th>
                            {t(
                              "integrations.center.finance.events.columns.liability",
                            )}
                          </th>
                          <th>
                            {t(
                              "integrations.center.finance.events.columns.impact",
                            )}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.events.map((event, index) => (
                          <tr
                            key={`${event.reference.id ?? "x"}:${event.name ?? "x"}:${index}`}
                          >
                            {/* Data do EVENTO (reference.date no evento de pedido,
                                competencia/periodo no lancamento avulso): sem ela o
                                operador nao sabia a que dia o lancamento pertencia. */}
                            <td>
                              {(() => {
                                const date = financeEventDate(event);
                                return date ? formatDate(date) : "—";
                              })()}
                            </td>
                            <td>
                              <strong>{event.name ?? "—"}</strong>
                              <small>
                                {event.description ?? ""}
                                {/* O gatilho SEMPRE, separado da descricao: e ele que
                                    diz se foi pedido concluido, ocorrencia avulsa ou
                                    cobranca de logistica. */}
                                {event.trigger ? ` · ${event.trigger}` : ""}
                              </small>
                            </td>
                            <td>
                              {event.reference.id
                                ? `${event.reference.type ?? ""} ${event.reference.id.slice(0, 8)}`
                                : "—"}
                            </td>
                            <td className="is-money">
                              {event.amount.value === null
                                ? "—"
                                : signed(
                                    Math.round(
                                      Number(event.amount.value) * 100,
                                    ),
                                  )}
                            </td>
                            <td>
                              {event.settlement.expectedDate
                                ? formatDate(event.settlement.expectedDate)
                                : "—"}
                            </td>
                            <td>{event.payment.liability ?? "—"}</td>
                            <td>
                              {event.hasTransferImpact === null
                                ? "—"
                                : event.hasTransferImpact
                                  ? t(
                                      "integrations.center.finance.events.impactYes",
                                    )
                                  : t(
                                      "integrations.center.finance.events.impactNo",
                                    )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </>
          )}
        />
      </FinanceBlock>

      {/* ── Liquidacoes e antecipacoes ─────────────────────────────────── */}
      <div className="channel-finance__pair">
        <FinanceBlock
          icon={<Landmark size={14} />}
          title={t("integrations.center.finance.settlements.title")}
          fetchedAt={
            settlements.data && !isUnavailable(settlements.data)
              ? settlements.data.fetchedAt
              : null
          }
          notice={t("integrations.center.finance.settlements.window", {
            begin: formatDate(settlementsRange.beginDate),
            end: formatDate(settlementsRange.endDate),
          })}
        >
          {/* Regra de repasse do parceiro, fixa: o operador perguntava "quando
              cai?" e a tela so mostrava datas soltas. */}
          <p className="channel-finance__muted channel-finance__schedule">
            {t("integrations.center.finance.settlements.schedule")}
          </p>
          <QueryState
            query={settlements}
            t={t}
            render={(report) => (
              <SettlementTable
                items={report.settlements}
                balanceCents={report.balanceCents}
                emptyKey="integrations.center.finance.settlements.empty"
                split={report.split}
                t={t}
              />
            )}
          />
        </FinanceBlock>
        <FinanceBlock
          icon={<Landmark size={14} />}
          title={t("integrations.center.finance.anticipations.title")}
          fetchedAt={
            anticipations.data && !isUnavailable(anticipations.data)
              ? anticipations.data.fetchedAt
              : null
          }
          notice={t("integrations.center.finance.anticipations.hint")}
        >
          <QueryState
            query={anticipations}
            t={t}
            render={(report) => (
              <SettlementTable
                items={report.settlements}
                balanceCents={report.balanceCents}
                emptyKey="integrations.center.finance.anticipations.empty"
                showAnticipation
                split={report.split}
                t={t}
              />
            )}
          />
        </FinanceBlock>
      </div>

      {/* ── Conciliacao ────────────────────────────────────────────────── */}
      <FinanceBlock
        icon={<FileSpreadsheet size={14} />}
        title={t("integrations.center.finance.reconciliation.title")}
        fetchedAt={
          reconciliation.data && !isUnavailable(reconciliation.data)
            ? reconciliation.data.fetchedAt
            : null
        }
        actions={
          <label className="channel-finance__month">
            <span>
              {t("integrations.center.finance.reconciliation.competence")}
            </span>
            <input
              type="month"
              value={competence}
              max={currentCompetence()}
              onChange={(event) => setCompetence(event.target.value)}
            />
          </label>
        }
      >
        <QueryState
          query={reconciliation}
          t={t}
          render={(report) => (
            <>
              <p className="channel-finance__muted">
                {report.file.createdAt
                  ? t(
                      "integrations.center.finance.reconciliation.generatedAt",
                      {
                        at: formatDateTime(report.file.createdAt),
                      },
                    )
                  : t(
                      "integrations.center.finance.reconciliation.generated",
                    )}{" "}
                {canExport && report.file.downloadPath && (
                  <a
                    href={report.file.downloadPath}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("integrations.center.finance.reconciliation.download")}
                  </a>
                )}
              </p>
              <ReconciliationSummaryView
                summary={report.summary}
                reason={report.summaryReason}
                t={t}
              />
            </>
          )}
        />

        <div className="channel-finance__onDemand">
          <strong>{t("integrations.center.finance.onDemand.title")}</strong>
          <p className="channel-finance__muted">
            {t("integrations.center.finance.onDemand.body", {
              begin: formatDate(eventsRange.range.beginDate),
              end: formatDate(eventsRange.range.endDate),
            })}
          </p>
          <div className="catalog-publication__actions">
            <button
              type="button"
              className="cust-primary"
              disabled={!canManage || !rangeValid || requestOnDemand.isPending}
              onClick={() => requestOnDemand.mutate()}
            >
              {t("integrations.center.finance.onDemand.request")}
            </button>
            {onDemandId && (
              <button
                type="button"
                className="cust-ghost"
                onClick={() => onDemand.refetch()}
                disabled={onDemand.isFetching}
              >
                <RefreshCw size={13} />{" "}
                {t("integrations.center.finance.onDemand.check")}
              </button>
            )}
          </div>
          {!canManage && (
            <p className="channel-finance__muted">
              {t("integrations.center.finance.onDemand.noPermission")}
            </p>
          )}
          {requestOnDemand.isError && (
            <p role="alert">
              {operatorErrorMessage(
                requestOnDemand.error,
                t,
                t("integrations.center.finance.unavailable.generic"),
              )}
            </p>
          )}
          {requestOnDemand.data && isUnavailable(requestOnDemand.data) && (
            <p role="alert">{unavailableLabel(t, requestOnDemand.data)}</p>
          )}
          <OnDemandRequestList
            canExport={canExport}
            items={onDemandList.data?.items ?? []}
            loading={onDemandList.isPending}
            pending={onDemandPending}
            pollSeconds={Math.round(onDemandPollInterval(pollAttempt) / 1000)}
            selectedId={onDemandId}
            onSelect={setOnDemandId}
            t={t}
          />
          {onDemandId && (
            <QueryState
              query={onDemand}
              t={t}
              render={(status) => (
                <div className="channel-finance__onDemandStatus">
                  <p>
                    {t("integrations.center.finance.onDemand.status", {
                      id: status.requestId.slice(0, 8),
                      status: status.status ?? "—",
                      competence: status.competence ?? "—",
                    })}
                    {canExport && status.downloadPath && (
                      <>
                        {" "}
                        <a
                          href={status.downloadPath}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t(
                            "integrations.center.finance.reconciliation.download",
                          )}
                        </a>
                      </>
                    )}
                  </p>
                  {status.downloadAvailable || status.downloadPath ? (
                    <ReconciliationSummaryView
                      summary={status.summary}
                      reason={status.summaryReason}
                      t={t}
                    />
                  ) : (
                    <p className="channel-finance__muted">
                      {t("integrations.center.finance.onDemand.pending")}
                    </p>
                  )}
                </div>
              )}
            />
          )}
        </div>
      </FinanceBlock>
    </section>
  );
}

type Translator = (key: string, options?: Record<string, unknown>) => string;

/**
 * Pedidos sob demanda PERSISTIDOS: sobrevivem ao F5 e a aba fechada. Cada
 * linha sem arquivo e sondada pelo polling com backoff; quando o arquivo
 * chega, o link aparece aqui sem clique.
 */
function OnDemandRequestList({
  canExport,
  items,
  loading,
  pending,
  pollSeconds,
  selectedId,
  onSelect,
  t,
}: {
  canExport: boolean;
  items: ChannelFinanceOnDemandRequestRow[];
  loading: boolean;
  pending: boolean;
  pollSeconds: number;
  selectedId: string | null;
  onSelect: (requestId: string) => void;
  t: Translator;
}) {
  return (
    <div className="channel-finance__onDemandList">
      <strong>{t("integrations.center.finance.onDemand.listTitle")}</strong>
      {loading ? (
        <p role="status" className="channel-finance__muted">
          {t("integrations.center.finance.loading")}
        </p>
      ) : items.length === 0 ? (
        <p className="channel-finance__muted">
          {t("integrations.center.finance.onDemand.listEmpty")}
        </p>
      ) : (
        <>
          {pending && (
            <p role="status" className="channel-finance__muted">
              {t("integrations.center.finance.onDemand.polling", {
                seconds: pollSeconds,
              })}
            </p>
          )}
          <ul className="channel-finance__byName">
            {items.map((item) => (
              <li
                key={item.id}
                className={
                  item.requestId === selectedId ? "is-active" : undefined
                }
              >
                <span>
                  {t("integrations.center.finance.onDemand.rowPeriod", {
                    begin: formatDate(item.beginDate),
                    end: formatDate(item.endDate),
                  })}
                  <small>
                    {t("integrations.center.finance.onDemand.rowRequestedAt", {
                      at: formatDateTime(item.createdAt),
                    })}
                  </small>
                </span>
                <em>{item.status ?? "—"}</em>
                {item.downloadAvailable || item.downloadPath ? (
                  <>
                    {canExport && item.downloadPath && (
                      <a
                        href={item.downloadPath}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t(
                          "integrations.center.finance.reconciliation.download",
                        )}
                      </a>
                    )}
                    <button
                      type="button"
                      className="cust-ghost"
                      onClick={() => onSelect(item.requestId)}
                    >
                      {t("integrations.center.finance.onDemand.view")}
                    </button>
                  </>
                ) : (
                  <small>
                    {t("integrations.center.finance.onDemand.rowPending")}
                  </small>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function unavailableLabel(t: Translator, value: ChannelFinanceUnavailable) {
  const known: Record<string, string> = {
    FINANCIAL_UNAVAILABLE:
      "integrations.center.finance.unavailable.financialUnavailable",
    ADAPTER_UNSUPPORTED:
      "integrations.center.finance.unavailable.adapterUnsupported",
    IFOOD_RECONCILIATION_FILE_NOT_FOUND:
      "integrations.center.finance.unavailable.fileNotFound",
  };
  const key = known[value.reason];
  if (key) return t(key);
  return t("integrations.center.finance.unavailable.other", {
    reason: value.reason,
    detail: value.detail ?? "",
  });
}

function FinanceBlock({
  icon,
  title,
  fetchedAt,
  notice,
  actions,
  children,
}: {
  icon: ReactNode;
  title: string;
  fetchedAt: string | null;
  notice?: string | null;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="channel-finance__block">
      <header>
        {icon}
        <strong>{title}</strong>
        {/* Indicador de atualizacao: a homologacao cobra que o operador saiba
            de QUANDO e o numero que esta olhando. */}
        <span className="channel-finance__readAt">
          {fetchedAt
            ? t("integrations.center.finance.readAt", {
                time: formatTime(fetchedAt),
              })
            : t("integrations.center.finance.notRead")}
        </span>
        {actions}
      </header>
      {notice && <p className="channel-finance__muted">{notice}</p>}
      {children}
    </div>
  );
}

function QueryState<T>({
  query,
  t,
  render,
}: {
  query: {
    data: ChannelFinanceResult<T> | undefined;
    isPending: boolean;
    isError: boolean;
    error: unknown;
  };
  t: Translator;
  render: (data: T) => ReactNode;
}) {
  if (query.isPending) {
    return <p role="status">{t("integrations.center.finance.loading")}</p>;
  }
  if (query.isError) {
    return (
      <p role="alert">
        {operatorErrorMessage(
          query.error,
          t,
          t("integrations.center.finance.unavailable.generic"),
        )}
      </p>
    );
  }
  if (query.data === undefined) return null;
  if (isUnavailable(query.data)) {
    return (
      <p role="status" className="channel-finance__unavailable">
        {unavailableLabel(t, query.data)}
      </p>
    );
  }
  return <>{render(query.data)}</>;
}

function SaleRow({ row, t }: { row: ChannelFinanceSaleRow; t: Translator }) {
  const divergence = row.local?.commissionDivergenceCents ?? null;
  return (
    <tr
      className={row.sale.currentStatus === "CANCELLED" ? "is-cancelled" : ""}
    >
      <td>
        <strong>#{row.sale.shortId ?? row.sale.id.slice(0, 8)}</strong>
        <small>
          {row.local?.orderCode
            ? t("integrations.center.finance.sales.ourOrder", {
                code: row.local.orderCode,
              })
            : t("integrations.center.finance.sales.notOurs")}
        </small>
      </td>
      <td>{row.sale.createdAt ? formatDateTime(row.sale.createdAt) : "—"}</td>
      <td>
        {row.sale.currentStatus ?? "—"}
        <small>{row.sale.delivery.logisticProvider ?? ""}</small>
      </td>
      <td className="is-money">{signed(row.sale.gross.bagCents)}</td>
      <td className="is-money">{signed(row.partner.commissionCents)}</td>
      <td className="is-money">{signed(row.partner.paymentFeeCents)}</td>
      <td className="is-money">
        <strong>{signed(row.partner.balanceCents)}</strong>
      </td>
      <td className="is-money">
        {row.local ? (
          <>
            {signed(
              row.local.commissionCents === null
                ? null
                : -row.local.commissionCents,
            )}
            <small
              className={
                divergence === 0
                  ? "channel-finance__match"
                  : divergence === null
                    ? ""
                    : "channel-finance__diverge"
              }
            >
              {divergence === null
                ? t("integrations.center.finance.sales.noEstimate")
                : divergence === 0
                  ? t("integrations.center.finance.sales.matches")
                  : t("integrations.center.finance.sales.diverges", {
                      value: signed(divergence),
                    })}
            </small>
          </>
        ) : (
          "—"
        )}
      </td>
    </tr>
  );
}

/**
 * REPASSE NORMAL x REPASSE ANTECIPADO, somados a parte (03/09/2026).
 *
 * O parceiro entrega os dois no MESMO envelope; ate aqui a tela mostrava uma
 * lista unica e o dono nao sabia quanto do dinheiro dele foi antecipado nem
 * quanto isso lhe custou. O resumo so aparece quando ha antecipacao no
 * periodo — num periodo sem nenhuma ele repetiria o saldo com outro nome.
 *
 * Quando os TRES numeros de uma antecipacao nao fecham (`original - taxa !=
 * antecipado`) o aviso e VERMELHO e diz para conferir antes de conciliar: ou
 * o parceiro publicou numero errado, ou nos lemos campo errado, e nos dois
 * casos e o dinheiro do dono.
 */
function SettlementSplitSummary({
  split,
  t,
}: {
  split?: ChannelFinanceSettlementSplit;
  t: Translator;
}) {
  if (!split || split.anticipated.count === 0) return null;
  const unreadable = split.regular.unreadable + split.anticipated.unreadable;
  return (
    <div className="channel-finance__split">
      <p className="channel-finance__muted">
        {t("integrations.center.finance.anticipations.split.anticipated", {
          count: split.anticipated.count,
          value: signed(split.anticipated.amountCents),
          original: signed(split.anticipated.originalAmountCents),
          fee: signed(split.anticipated.feeCents),
        })}
      </p>
      {split.regular.count > 0 && (
        <p className="channel-finance__muted">
          {t("integrations.center.finance.anticipations.split.regular", {
            count: split.regular.count,
            value: signed(split.regular.amountCents),
          })}
        </p>
      )}
      {unreadable > 0 && (
        <p className="channel-finance__muted">
          {t("integrations.center.finance.anticipations.split.unreadable", {
            count: unreadable,
          })}
        </p>
      )}
      {split.mismatches.length > 0 && (
        <p className="channel-finance__alert" role="status">
          {t("integrations.center.finance.anticipations.split.mismatch", {
            count: split.mismatches.length,
          })}
        </p>
      )}
    </div>
  );
}

/*
 * A TAXA DA ANTECIPACAO PRECISA APARECER (03/09/2026).
 *
 * A mesma tabela serve repasses e antecipacoes, mas so a antecipacao tem
 * valor original, taxa e data original — e era justamente o que a loja pagou
 * para receber antes que nunca chegava a tela. As tres colunas extras entram
 * so quando `showAnticipation`; na tabela de repasses seriam tres tracos por
 * linha, porque a liquidacao comum nao traz nenhum dos tres.
 */
function SettlementTable({
  items,
  balanceCents,
  emptyKey,
  showAnticipation = false,
  split,
  t,
}: {
  items: Array<{
    id: string | null;
    type: string | null;
    status: string | null;
    amountCents: number | null;
    paymentDate: string | null;
    account: { bank: string | null; suffix: string | null } | null;
    originalAmountCents?: number | null;
    feeCents?: number | null;
    feePercentage?: number | null;
    originalPaymentDate?: string | null;
  }>;
  balanceCents: number | null;
  emptyKey: string;
  showAnticipation?: boolean;
  split?: ChannelFinanceSettlementSplit;
  t: Translator;
}) {
  return (
    <>
      <p className="channel-finance__muted">
        {t("integrations.center.finance.settlements.balance", {
          value: signed(balanceCents),
        })}
      </p>
      <SettlementSplitSummary split={split} t={t} />
      {items.length === 0 ? (
        <p>{t(emptyKey)}</p>
      ) : (
        <div className="catalog-publication__tableWrap">
          <table className="catalog-publication__table channel-finance__table">
            <thead>
              <tr>
                <th>
                  {t("integrations.center.finance.settlements.columns.date")}
                </th>
                <th>
                  {t("integrations.center.finance.settlements.columns.type")}
                </th>
                <th>
                  {t("integrations.center.finance.settlements.columns.status")}
                </th>
                <th>
                  {t("integrations.center.finance.settlements.columns.amount")}
                </th>
                {showAnticipation && (
                  <>
                    <th>
                      {t(
                        "integrations.center.finance.anticipations.columns.original",
                      )}
                    </th>
                    <th>
                      {t(
                        "integrations.center.finance.anticipations.columns.fee",
                      )}
                    </th>
                    <th>
                      {t(
                        "integrations.center.finance.anticipations.columns.originalDate",
                      )}
                    </th>
                  </>
                )}
                <th>
                  {t("integrations.center.finance.settlements.columns.account")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr key={item.id ?? `${index}`}>
                  <td>
                    {item.paymentDate ? formatDate(item.paymentDate) : "—"}
                  </td>
                  <td>{item.type ?? "—"}</td>
                  <td>{item.status ?? "—"}</td>
                  <td className="is-money">{signed(item.amountCents)}</td>
                  {showAnticipation && (
                    <>
                      <td className="is-money">
                        {signed(item.originalAmountCents ?? null)}
                      </td>
                      {/* Valor E percentual juntos ("R$ 115,93 (1,49%)"): diz
                          quanto a antecipacao custou e a que taxa. Campo que o
                          parceiro nao mandou fica "—", nunca R$ 0,00. */}
                      <td className="is-money">
                        {signed(item.feeCents ?? null)}
                        {/* DUAS casas: meio ponto de taxa e dinheiro, e o
                            parceiro publica 1.49 — arredondar para 1,5%
                            mudaria o numero que o dono confere. */}
                        {typeof item.feePercentage === "number"
                          ? ` (${formatPercent(item.feePercentage, 2)})`
                          : ""}
                      </td>
                      <td>
                        {item.originalPaymentDate
                          ? formatDate(item.originalPaymentDate)
                          : "—"}
                      </td>
                    </>
                  )}
                  <td>
                    {item.account
                      ? `${item.account.bank ?? "—"} ····${item.account.suffix ?? ""}`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const RECONCILIATION_SAMPLE_COLUMNS = [
  "competencia",
  "fato_gerador",
  "tipo_lancamento",
  "descricao_lancamento",
  "valor",
  "pedido_associado_ifood_curto",
  "data_repasse_esperada",
  "impacto_no_repasse",
];

function ReconciliationSummaryView({
  summary,
  reason,
  t,
}: {
  summary: ChannelFinanceReconciliationSummary | null;
  reason: string | null;
  t: Translator;
}) {
  if (!summary) {
    return (
      <p role="status" className="channel-finance__unavailable">
        {t("integrations.center.finance.reconciliation.noSummary", {
          reason: reason ?? "—",
        })}
      </p>
    );
  }
  const columns = RECONCILIATION_SAMPLE_COLUMNS.filter((column) =>
    summary.columns.includes(column),
  );
  return (
    <>
      <div className="channel-finance__summary">
        <span>
          <strong>{summary.rows}</strong>
          {t("integrations.center.finance.reconciliation.summary.rows")}
        </span>
        <span>
          <strong>{summary.orders}</strong>
          {t("integrations.center.finance.reconciliation.summary.orders")}
        </span>
        <span>
          <strong>{summary.transferImpactRows}</strong>
          {t("integrations.center.finance.reconciliation.summary.impactRows")}
        </span>
        <span className="is-total">
          <strong>{signed(summary.transferImpactCents)}</strong>
          {t("integrations.center.finance.reconciliation.summary.impactTotal")}
        </span>
      </div>
      {summary.byType.length > 0 && (
        <ul className="channel-finance__byName">
          {summary.byType.map((entry) => (
            <li key={entry.type}>
              <span>{entry.type}</span>
              <em>{entry.count}x</em>
              <strong>{signed(entry.valueCents)}</strong>
            </li>
          ))}
        </ul>
      )}
      {summary.sample.length > 0 && columns.length > 0 && (
        <details className="channel-finance__details">
          <summary>
            {t("integrations.center.finance.reconciliation.showSample", {
              count: summary.sample.length,
            })}
          </summary>
          <div className="catalog-publication__tableWrap">
            <table className="catalog-publication__table channel-finance__table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summary.sample.map((row, index) => (
                  <tr key={index}>
                    {columns.map((column) => (
                      <td key={column}>{row[column] || "—"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}
