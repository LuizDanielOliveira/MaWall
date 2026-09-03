import { useQuery, useQueryClient } from "@tanstack/react-query";
import "../../features/commerce/commerce-v2.css";
import { Landmark, ShieldAlert } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PaymentMethod, RestaurantTable } from "../../lib/api";
import { api, type BillsQuery } from "../../lib/api";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import { BillDetailPanel } from "./BillDetailPanel";
import { BillingMetrics } from "./BillingMetrics";
import { BillingToolbar } from "./BillingToolbar";
import { BillsList } from "./BillsList";
import type { BillingFilters } from "./billing.types";
import { getBillErrorMessage, getBillingPeriodRange } from "./billing.utils";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  aggregateRemoteDataSources,
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";

const initialFilters: BillingFilters = {
  status: "ALL",
  tableId: "ALL",
  period: "today",
  search: "",
  sort: "recent",
};

export function BillingCenter({
  token,
  tables,
  permissions,
  realtimeActive,
  onOpenTable,
  onRefreshOperation,
  onRemoteStateChange,
}: {
  token: string | null;
  tables: RestaurantTable[];
  permissions: string[];
  realtimeActive: boolean;
  onOpenTable: (tableId: string) => void;
  onRefreshOperation: () => Promise<void>;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const flags = useOperationalFlags(token);
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const deferredSearch = useDeferredValue(filters.search.trim());
  const periodRange = useMemo(
    () => getBillingPeriodRange(filters.period),
    [filters.period],
  );
  const canView = permissions.includes("bill.view");
  const canViewCash = permissions.includes("cash_register.view");
  const billingPermissions = {
    canRequestPayment: permissions.includes("bill.request_payment"),
    canRegisterPayment: permissions.includes("bill.payment.register"),
    canSplit: permissions.includes("bill.payment.register"),
    canApplyDiscount: permissions.includes("bill.discount.apply"),
    canApplyCourtesy: permissions.includes("bill.courtesy.apply"),
    canReversePayment: permissions.includes("bill.payment.reverse"),
    canCloseBill: permissions.includes("bill.close"),
    canCloseSession: permissions.includes("table.session.close"),
  };

  const listQueryParams = useMemo<BillsQuery>(
    () => ({
      ...periodRange,
      status: filters.status === "ALL" ? undefined : filters.status,
      tableId: filters.tableId === "ALL" ? undefined : filters.tableId,
      search: deferredSearch || undefined,
      sort: filters.sort,
      page,
      limit: 30,
    }),
    [deferredSearch, filters, page, periodRange],
  );

  const listQuery = useQuery({
    queryKey: ["bills", "center", listQueryParams],
    queryFn: () => api.bills(token as string, listQueryParams),
    enabled: Boolean(token && canView),
    // Cadencia garantida < staleAfterMs (60s): retaguarda W/2 mesmo com
    // realtime — silencio de eventos nao pode congelar a tela em stale.
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const metricsQuery = useQuery({
    queryKey: ["bills", "metrics", periodRange],
    queryFn: () =>
      api.bills(token as string, {
        ...periodRange,
        page: 1,
        limit: 200,
        sort: "recent",
      }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  // Saldo devido, inteiro e sem janela: "Em aberto" nao e recorte de periodo.
  // Fica fora de `billingSignals` de proposito — se esta leitura falhar, a
  // tela continua conhecida e o cartao diz que o saldo nao veio.
  const outstandingQuery = useQuery({
    queryKey: ["bills", "outstanding"],
    queryFn: () => api.billsOutstanding(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const detailQuery = useQuery({
    queryKey: ["bills", "detail", selectedBillId],
    queryFn: () => api.bill(token as string, selectedBillId as string),
    enabled: Boolean(token && canView && selectedBillId),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const currentCashQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && canViewCash),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const bills = listQuery.data?.data ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 30));
  /**
   * A Conta e feita de bills. `currentCashQuery` e o endpoint AUXILIAR do
   * caixa, usado apenas para avisar que a gaveta esta fechada — mas ele estava
   * dentro do mesmo boundary, entao um 500 em /cash-registers/current
   * derrubava a superficie inteira: sem lista, sem metricas, sem detalhe, sem
   * registrar pagamento. Agora a Conta deriva de listQuery+metricsQuery e o
   * caixa vira fonte propria, com estado e Retry proprios no lugar do aviso.
   */
  const billingSignals = [listQuery, metricsQuery];
  const billingHasData =
    listQuery.data !== undefined && metricsQuery.data !== undefined;
  const billingState = deriveRemoteDataState({
    signals: billingSignals,
    hasData: billingHasData,
    isEmpty: billingHasData && total === 0,
    online,
    staleAfterMs: 60_000,
  });
  const cashNoticeState = deriveRemoteDataState({
    signals: [currentCashQuery],
    hasData: currentCashQuery.dataUpdatedAt > 0,
    isEmpty: false,
    online,
    staleAfterMs: 60_000,
  });
  const detailState = selectedBillId
    ? deriveRemoteDataState({
        signals: [detailQuery],
        hasData: detailQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 60_000,
      })
    : "ready-empty";
  const billingAuthorityKnown =
    isRemoteAuthorityKnown(billingState) &&
    (!selectedBillId || isRemoteAuthorityKnown(detailState));
  const billingUpdatedAt = oldestRemoteUpdate(billingSignals);

  // O sinal "Dados" do AppShell continua falando pela tela INTEIRA: separar os
  // boundaries nao pode fazer a lista saudavel esconder o caixa quebrado.
  const shellState = aggregateRemoteDataSources([
    { state: billingState, updatedAt: billingUpdatedAt },
    {
      state: cashNoticeState,
      updatedAt: currentCashQuery.dataUpdatedAt,
      enabled: canViewCash,
    },
  ]) ?? { state: billingState, updatedAt: billingUpdatedAt };
  const shellRemoteState = shellState.state;
  const shellUpdatedAt = shellState.updatedAt;

  useEffect(() => {
    onRemoteStateChange?.(shellRemoteState, shellUpdatedAt);
  }, [shellRemoteState, shellUpdatedAt, onRemoteStateChange]);

  useEffect(() => {
    if (!selectedBillId && !detailClosed && bills[0]) {
      setSelectedBillId(bills[0].id);
      return;
    }

    if (
      selectedBillId &&
      bills.length > 0 &&
      !bills.some((bill) => bill.id === selectedBillId)
    ) {
      setSelectedBillId(bills[0].id);
    }
  }, [bills, detailClosed, selectedBillId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setPage(1);
    setDetailClosed(false);
  }, [
    filters.status,
    filters.tableId,
    filters.period,
    filters.sort,
    deferredSearch,
  ]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
      onRefreshOperation(),
    ]);
  }

  async function runAction(
    action: string,
    operation: () => Promise<unknown>,
    successMessage: string,
  ) {
    if (!billingAuthorityKnown) {
      setMessage(
        t("remoteData.authorityRequired", {
          defaultValue:
            "Atualize os dados antes de executar um comando financeiro.",
        }),
      );
      return false;
    }
    setBusyAction(action);
    setMessage(null);

    try {
      await operation();
      await refresh();
      setMessage(successMessage);
      return true;
    } catch (error) {
      setMessage(getBillErrorMessage(t, error));
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  if (!canView) {
    return (
      <section className="commerce-v2 commerce-v2--billing billing-access-state">
        <strong>{t("billing.center.restricted")}</strong>
        <span>{t("billing.center.restrictedBody")}</span>
      </section>
    );
  }

  return (
    <section className="commerce-v2 commerce-v2--billing billing-center">
      <header className="billing-center-header">
        <div>
          <span>{t("billing.center.kicker")}</span>
          <h2>{t("billing.center.title")}</h2>
        </div>
        <span
          className={realtimeActive ? "billing-live is-active" : "billing-live"}
        >
          <i />
          {realtimeActive
            ? t("billing.center.liveOn")
            : t("billing.center.liveOff")}
        </span>
      </header>

      <RemoteDataBoundary
        state={billingState}
        updatedAt={billingUpdatedAt}
        surface="billing"
        onRetry={() =>
          Promise.all([
            listQuery.refetch(),
            metricsQuery.refetch(),
            outstandingQuery.refetch(),
          ])
        }
      >
        {/* Aviso do caixa: fonte propria. Enquanto nunca respondeu nao afirma
          nada (o painel principal ja mostra o carregamento da tela); quando
          falha, diz que falhou e oferece Retry em vez de sumir em silencio. */}
        {canViewCash && cashNoticeState !== "initial-loading" && (
          <RemoteDataBoundary
            state={cashNoticeState}
            updatedAt={currentCashQuery.dataUpdatedAt}
            surface="billing-cash-notice"
            onRetry={() => currentCashQuery.refetch()}
          >
            {currentCashQuery.dataUpdatedAt > 0 &&
              currentCashQuery.data === null && (
                <div className="billing-cash-warning">
                  <span>
                    <ShieldAlert size={17} />
                  </span>
                  <div>
                    <strong>{t("billing.center.cashClosedTitle")}</strong>
                    <small>{t("billing.center.cashClosedBody")}</small>
                  </div>
                  <Landmark size={18} />
                </div>
              )}
          </RemoteDataBoundary>
        )}

        <BillingToolbar
          filters={filters}
          tables={tables}
          refreshing={listQuery.isFetching}
          onChange={(next) =>
            setFilters((current) => ({ ...current, ...next }))
          }
          onRefresh={() => void refresh()}
        />

        <BillingMetrics
          bills={metricsQuery.data?.data ?? []}
          outstanding={outstandingQuery.data ?? null}
        />

        <div className="billing-workspace">
          <div className="billing-list-panel">
            <div className="billing-list-heading">
              <strong>
                {t("billing.center.billsCount", { count: total })}
              </strong>
              <span>
                {t("billing.center.pageOf", { page, total: totalPages })}
              </span>
            </div>

            <BillsList
              bills={bills}
              selectedBillId={selectedBillId}
              now={now}
              loading={listQuery.isLoading}
              onSelect={(billId) => {
                setSelectedBillId(billId);
                setDetailClosed(false);
              }}
            />

            {totalPages > 1 && (
              <div className="billing-pagination">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((current) => current - 1)}
                >
                  {t("billing.center.previous")}
                </button>
                <button
                  disabled={page >= totalPages}
                  onClick={() => setPage((current) => current + 1)}
                >
                  {t("billing.center.next")}
                </button>
              </div>
            )}
          </div>

          <RemoteDataBoundary
            state={detailState}
            updatedAt={detailQuery.dataUpdatedAt}
            surface="billing-detail"
            onRetry={selectedBillId ? () => detailQuery.refetch() : undefined}
          >
            <BillDetailPanel
              bill={detailQuery.data ?? null}
              loading={detailQuery.isLoading}
              busyAction={busyAction}
              permissions={{
                canRequestPayment:
                  billingAuthorityKnown && billingPermissions.canRequestPayment,
                canRegisterPayment:
                  billingAuthorityKnown &&
                  billingPermissions.canRegisterPayment,
                canSplit: billingAuthorityKnown && billingPermissions.canSplit,
                canApplyDiscount:
                  billingAuthorityKnown && billingPermissions.canApplyDiscount,
                canReversePayment:
                  billingAuthorityKnown && billingPermissions.canReversePayment,
                canCloseBill:
                  billingAuthorityKnown && billingPermissions.canCloseBill,
                canCloseSession:
                  billingAuthorityKnown && billingPermissions.canCloseSession,
              }}
              allowCourtesy={
                flags.allowCourtesy && billingPermissions.canApplyCourtesy
              }
              onCreateSplit={(input) =>
                runAction(
                  "split-bill",
                  () =>
                    api.splitBill(
                      token as string,
                      selectedBillId as string,
                      input,
                    ),
                  t("billing.center.splitSuccess"),
                )
              }
              onApplyDiscount={(input) =>
                runAction(
                  "apply-discount",
                  () =>
                    api.applyBillDiscount(
                      token as string,
                      selectedBillId as string,
                      input,
                    ),
                  t("billing.center.discountSuccess"),
                )
              }
              onReversePayment={(paymentId, input) =>
                runAction(
                  "reverse-payment",
                  () =>
                    api.reverseBillPayment(
                      token as string,
                      selectedBillId as string,
                      paymentId,
                      input,
                    ),
                  t("billing.center.reversalSuccess"),
                )
              }
              onRequestPayment={() =>
                runAction(
                  "request-payment",
                  () =>
                    api.requestBill(token as string, selectedBillId as string, {
                      note: t("billing.center.requestNote"),
                    }),
                  t("billing.center.requestSuccess"),
                )
              }
              onRegisterPayment={async (payment: {
                method: PaymentMethod;
                amountCents: number;
                note?: string;
                billSplitId?: string;
              }) => {
                let paymentIdempotencyKey: string | null = null;
                const confirmed = await runAction(
                  "register-payment",
                  async () => {
                    const registration = await api.registerBillPayment(
                      token as string,
                      selectedBillId as string,
                      payment,
                    );
                    paymentIdempotencyKey = registration.idempotencyKey;
                    return registration.bill;
                  },
                  t("billing.center.paymentSuccess"),
                );
                if (confirmed && paymentIdempotencyKey) {
                  await api.confirmBillPaymentIntent(
                    selectedBillId as string,
                    payment,
                    paymentIdempotencyKey,
                  );
                }
                return confirmed;
              }}
              onCloseBill={() =>
                runAction(
                  "close-bill",
                  () =>
                    api.closeBill(token as string, selectedBillId as string),
                  detailQuery.data?.tableSessionId
                    ? t("billing.center.closeBillSuccessSession")
                    : t("billing.center.closeBillSuccessSale"),
                )
              }
              onCloseSession={() =>
                runAction(
                  "close-session",
                  () =>
                    api.closeTableSession(
                      token as string,
                      detailQuery.data?.tableSessionId as string,
                      { note: t("billing.center.sessionCloseNote") },
                    ),
                  t("billing.center.closeSessionSuccess"),
                )
              }
              onOpenTable={onOpenTable}
              onClose={() => {
                setSelectedBillId(null);
                setDetailClosed(true);
              }}
            />
          </RemoteDataBoundary>
        </div>
      </RemoteDataBoundary>

      {message && (
        <div className="billing-message" role="status">
          {message}
          <button
            title={t("billing.center.closeMessage")}
            onClick={() => setMessage(null)}
          >
            ×
          </button>
        </div>
      )}
    </section>
  );
}
