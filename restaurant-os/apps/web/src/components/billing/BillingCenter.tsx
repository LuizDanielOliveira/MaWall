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
}: {
  token: string | null;
  tables: RestaurantTable[];
  permissions: string[];
  realtimeActive: boolean;
  onOpenTable: (tableId: string) => void;
  onRefreshOperation: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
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
    refetchInterval: realtimeActive ? false : 5_000,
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
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const detailQuery = useQuery({
    queryKey: ["bills", "detail", selectedBillId],
    queryFn: () => api.bill(token as string, selectedBillId as string),
    enabled: Boolean(token && canView && selectedBillId),
  });

  const currentCashQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && canViewCash),
    refetchInterval: realtimeActive ? false : 5_000,
  });

  const bills = listQuery.data?.data ?? [];
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 30));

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

      {canViewCash &&
        !currentCashQuery.isLoading &&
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

      <BillingToolbar
        filters={filters}
        tables={tables}
        refreshing={listQuery.isFetching}
        onChange={(next) => setFilters((current) => ({ ...current, ...next }))}
        onRefresh={() => void refresh()}
      />

      <BillingMetrics bills={metricsQuery.data?.data ?? []} />

      <div className="billing-workspace">
        <div className="billing-list-panel">
          <div className="billing-list-heading">
            <strong>{t("billing.center.billsCount", { count: total })}</strong>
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

        <BillDetailPanel
          bill={detailQuery.data ?? null}
          loading={detailQuery.isLoading}
          busyAction={busyAction}
          permissions={{
            canRequestPayment: permissions.includes("bill.request_payment"),
            canRegisterPayment: permissions.includes("bill.payment.register"),
            canSplit: permissions.includes("bill.payment.register"),
            canApplyDiscount: permissions.includes("bill.discount.apply"),
            canReversePayment: permissions.includes("bill.payment.reverse"),
            canCloseBill: permissions.includes("bill.close"),
            canCloseSession: permissions.includes("table.session.close"),
          }}
          allowCourtesy={flags.allowCourtesy}
          onCreateSplit={(input) =>
            runAction(
              "split-bill",
              () =>
                api.splitBill(token as string, selectedBillId as string, input),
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
              () => api.closeBill(token as string, selectedBillId as string),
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
      </div>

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
