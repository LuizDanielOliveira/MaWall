import { DialogPresence } from "../../../ui/dialog-presence";
import { Suspense, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Bike, Receipt, X } from "lucide-react";
import { RemoteDataBoundary } from "../../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../../remote-data/use-online-status";
import { deriveRemoteDataState } from "../../../lib/remote-data-state";
import { retryableLazyComponent } from "../../../lib/retryable-lazy";
import { useDialogLifecycle } from "../../../ui/dialog-lifecycle";
import {
  fetchRunHistory,
  type RunHistoryItem,
  type RunHistoryQuery,
} from "./run-receipt-api";
import { historyRowOf } from "./run-receipt-model";
import { RunHistoryRowBody } from "./RunHistoryRow";
import "./run-receipt.css";

/**
 * AS CORRIDAS NO CAIXA (Entregas V3 6.4) — o que antes so existia na Central
 * de Entregas passa a ter lugar na tela de quem acerta o dinheiro.
 *
 * - "O que precisa de voce" ganha as corridas RECOLHIDAS e nao acertadas
 *   (o entregador ja foi recebido; o dinheiro espera o caixa). Some quando
 *   nao ha nenhuma.
 * - O detalhe de cada caixa ganha "Recolhimentos neste caixa": as corridas
 *   cujo recibo lancou pagamento naquele caixa (`cashRegisterId`).
 *
 * As duas listas leem `GET /delivery/finance/runs` (`cash_register.view`) e
 * moram sob a chave `"cash-registers"`: o evento
 * `cash_register.delivery_run.updated` as refaz pelo roteador que ja existe,
 * sem um byte novo nele. O recibo abre numa gaveta com o MESMO
 * `RunReceiptView` da doca, pela rota do caixa (`source="finance"`).
 *
 * O CAIXA NAO ACERTA A CORRIDA daqui: o gesto e o "Acertar agora" da aba
 * Recolher, e quem tem as permissoes da Central ve o caminho ate la.
 */
const RunReceiptView = retryableLazyComponent(() =>
  import("./RunReceiptView").then((module) => ({
    default: module.RunReceiptView,
  })),
);

const PENDING_LIMIT = 20;
const REGISTER_LIMIT = 30;

function useFinanceRuns(
  token: string,
  queryKey: readonly unknown[],
  filters: RunHistoryQuery,
  realtimeActive: boolean,
) {
  const online = useOnlineStatus();
  // Retaguarda do tempo real (UI-01): a mesma cadencia W/2 dos paineis do
  // caixa. O evento da corrida refaz na hora pelo prefixo `cash-registers`.
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchRunHistory(token, "finance", filters, signal),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 15_000 : 10_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const state = deriveRemoteDataState({
    signals: [query],
    hasData: query.data !== undefined,
    isEmpty: query.data !== undefined && query.data.items.length === 0,
    online,
    staleAfterMs: 30_000,
  });
  return { query, state };
}

export function DeliveryRunsPendingPanel({
  token,
  realtimeActive,
  settleHref,
}: {
  token: string;
  realtimeActive: boolean;
  /** O caminho ate a aba Recolher, so para quem tem as permissoes da Central. */
  settleHref: string | null;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const [open, setOpen] = useState<RunHistoryItem | null>(null);
  const { query, state } = useFinanceRuns(
    token,
    ["cash-registers", "delivery-runs", "pending"],
    { state: "PENDING", limit: PENDING_LIMIT },
    realtimeActive,
  );
  // Painel acessorio: carregando, vazio, sem permissao ou modulo desligado,
  // ele nao ocupa espaco. Falha e dado velho aparecem, com Retry proprio.
  if (
    state === "initial-loading" ||
    state === "ready-empty" ||
    state === "forbidden" ||
    state === "unavailable"
  ) {
    return null;
  }
  const items = query.data?.items ?? [];
  return (
    <RemoteDataBoundary
      state={state}
      updatedAt={query.dataUpdatedAt}
      surface="cash-delivery-runs"
      onRetry={() => query.refetch()}
    >
      {items.length > 0 && (
        <section
          className="rr-cash-panel"
          data-variant="pending"
          aria-labelledby={headingId}
        >
          <header>
            <h3 id={headingId}>
              <Bike size={16} aria-hidden="true" />{" "}
              {t("runReceipt.cashPanel.title")}{" "}
              <b data-pending-count="">{query.data?.pendingCount ?? items.length}</b>
            </h3>
            <p>{t("runReceipt.cashPanel.desc")}</p>
          </header>
          <RunRows items={items} onOpen={setOpen} />
          {settleHref && (
            <a className="rr-cash-link" href={settleHref}>
              {t("runReceipt.cashPanel.settleLink")}
            </a>
          )}
        </section>
      )}
      <DialogPresence>{open && (
        <RunReceiptDrawer
          token={token}
          item={open}
          onClose={() => setOpen(null)}
        />
      )}</DialogPresence>
    </RemoteDataBoundary>
  );
}

export function CashRegisterRunsSection({
  token,
  cashRegisterId,
  realtimeActive,
}: {
  token: string;
  cashRegisterId: string;
  realtimeActive: boolean;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const [open, setOpen] = useState<RunHistoryItem | null>(null);
  const { query, state } = useFinanceRuns(
    token,
    ["cash-registers", "delivery-runs", "register", cashRegisterId],
    { state: "ALL", cashRegisterId, limit: REGISTER_LIMIT },
    realtimeActive,
  );
  if (
    state === "initial-loading" ||
    state === "forbidden" ||
    state === "unavailable"
  ) {
    return null;
  }
  const items = query.data?.items ?? [];
  return (
    <RemoteDataBoundary
      state={state === "ready-empty" ? "ready" : state}
      updatedAt={query.dataUpdatedAt}
      surface="cash-register-delivery-runs"
      onRetry={() => query.refetch()}
    >
      <section
        className="rr-cash-panel"
        data-variant="register"
        aria-labelledby={headingId}
        data-cash-register-id={cashRegisterId}
      >
        <header>
          <h4 id={headingId}>{t("runReceipt.cashPanel.registerTitle")}</h4>
        </header>
        {items.length === 0 ? (
          <p className="rr-status">{t("runReceipt.cashPanel.registerEmpty")}</p>
        ) : (
          <RunRows items={items} onOpen={setOpen} />
        )}
      </section>
      <DialogPresence>{open && (
        <RunReceiptDrawer
          token={token}
          item={open}
          onClose={() => setOpen(null)}
        />
      )}</DialogPresence>
    </RemoteDataBoundary>
  );
}

function RunRows({
  items,
  onOpen,
}: {
  items: RunHistoryItem[];
  onOpen: (item: RunHistoryItem) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="rr-list rr-cash-list">
      {items.map((item) => (
        <li key={item.runId} className="rr-cash-row" data-history-run={item.runId}>
          <div className="rr-line">
            <RunHistoryRowBody row={historyRowOf(item)} />
          </div>
          <button
            type="button"
            className="rr-btn"
            onClick={() => onOpen(item)}
          >
            <Receipt size={14} aria-hidden="true" />
            {t("runReceipt.cashPanel.view")}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A GAVETA DO RECIBO: dialogo modal a direita, com foco preso, Escape fecha e
 * o foco volta ao "Ver recibo" que a abriu (`useDialogLifecycle`, o mesmo dos
 * dialogos do caixa).
 */
function RunReceiptDrawer({
  token,
  item,
  onClose,
}: {
  token: string;
  item: RunHistoryItem;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement | null>(null);
  const titleId = useId();
  useDialogLifecycle(ref, onClose);
  return createPortal(
    <div
      className="rr-drawer-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className="rr-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header>
          <h2 id={titleId}>
            {t("runReceipt.title")} · {item.courier.name}
          </h2>
          <button
            type="button"
            className="rr-icon-btn"
            aria-label={t("runReceipt.cashPanel.close")}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="rr-drawer-body">
          <Suspense
            fallback={
              <p className="rr-status" role="status">
                {t("runReceipt.loading")}
              </p>
            }
          >
            <RunReceiptView token={token} source="finance" runId={item.runId} />
          </Suspense>
        </div>
      </section>
    </div>,
    document.body,
  );
}
