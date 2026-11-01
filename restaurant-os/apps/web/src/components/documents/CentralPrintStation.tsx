import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { useTranslation } from "react-i18next";
import {
  api,
  type ProductionPrintDispatch,
  type ProductionPrintDocument,
} from "../../lib/api";
import {
  getDesktopBridge,
  centralPrintingSupported,
} from "../../lib/desktop-bridge";
import {
  AUTO_PRINT_ENABLED_KEY,
  readPrintFeedDeviceId,
} from "../../lib/print-device-state.js";
import {
  centralPrintEnabled,
  CENTRAL_PRINT_CHANGE_EVENT,
} from "../../lib/central-print-preference";
import {
  runCentralPrintCycle,
  productionPrintKind,
  productionPrintTarget,
  productionPrintRole,
  submitProductionClaim,
} from "../../lib/central-print-cycle";
import "./central-print-station.css";

const CentralPrintReview = retryableLazyComponent(
  () => import("./CentralPrintReview"),
);
// Keep the automatic protocol in this chunk; the optional UI reuses it without
// pulling both chunks' code into a shared module on initial navigation.
const reviewProtocol = {
  productionPrintKind,
  productionPrintTarget,
  productionPrintRole,
  submitProductionClaim,
};

/** Outside route Activity: a configured central computer keeps printing while staff navigate. */
export default function CentralPrintStation({
  token,
  scope,
  canKitchen,
  canBar,
  canCashier,
  canReprint,
  showControls = true,
}: {
  token: string;
  scope: string;
  canKitchen: boolean;
  canBar: boolean;
  canCashier: boolean;
  canReprint: boolean;
  showControls?: boolean;
}) {
  const { t } = useTranslation();
  const bridge = getDesktopBridge();
  const supported = centralPrintingSupported(bridge);
  const [enabled, setEnabled] = useState(centralPrintEnabled);
  const [pending, setPending] = useState<ProductionPrintDispatch[]>([]);
  const [submittedHistory, setSubmittedHistory] = useState<
    ProductionPrintDispatch[]
  >([]);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [missingRoute, setMissingRoute] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const [busy, setBusy] = useState(false);
  const deviceId = useMemo(() => {
    try {
      return readPrintFeedDeviceId(window.localStorage);
    } catch {
      return readPrintFeedDeviceId(null);
    }
  }, []);
  const inFlight = useRef(false);
  const continuations = useRef(
    new Map<boolean, { cursor: string; snapshot: string }>(),
  );
  const activatedSince = useRef<string | null>(null);
  const current = useRef({
    enabled,
    canKitchen,
    canBar,
    canCashier,
    canReprint,
    alive: true,
  });
  current.current = {
    enabled,
    canKitchen,
    canBar,
    canCashier,
    canReprint,
    alive: current.current.alive,
  };

  useEffect(() => {
    const change = () => {
      setEnabled(centralPrintEnabled());
    };
    window.addEventListener("storage", change);
    window.addEventListener(CENTRAL_PRINT_CHANGE_EVENT, change);
    return () => {
      window.removeEventListener("storage", change);
      window.removeEventListener(CENTRAL_PRINT_CHANGE_EVENT, change);
    };
  }, []);

  useEffect(() => {
    current.current.alive = true;
    return () => {
      current.current.alive = false;
    };
  }, []);

  function client() {
    return {
      claim: (
        kind: ProductionPrintDocument,
        ticketId: string,
        printerName: string,
      ) =>
        api.documents.claimProductionPrint(token, kind, ticketId, {
          deviceId,
          printerName,
        }),
      result: (
        kind: ProductionPrintDocument,
        ticketId: string,
        claimToken: string,
        outcome: "SUBMITTED" | "FAILED" | "UNCERTAIN",
        failureCode?: string,
      ) =>
        api.documents.productionPrintResult(token, kind, ticketId, {
          deviceId,
          claimToken,
          outcome,
          failureCode,
        }),
    };
  }

  useEffect(() => {
    if (!bridge || !supported || (!canKitchen && !canBar && !canCashier))
      return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let lastHeartbeat = 0;
    const allowed = (role: "kitchen" | "bar" | "cashier") =>
      role === "cashier"
        ? current.current.canCashier
        : role === "bar"
          ? current.current.canBar
          : current.current.canKitchen;
    const isCurrent = () =>
      active && current.current.alive && current.current.enabled;
    const printApi = client();
    async function poll() {
      if (!active) return;
      if (inFlight.current) {
        timer = setTimeout(() => void poll(), 1_000);
        return;
      }
      inFlight.current = true;
      setBusy(true);
      try {
        if (enabled && !activatedSince.current) {
          const activation = await api.documents.activateProductionPrint(token);
          if (!active) return;
          if (!Number.isFinite(Date.parse(activation.watchingSince)))
            throw new Error("Invalid central activation boundary");
          activatedSince.current = activation.watchingSince;
        }
        const since = activatedSince.current
          ? Date.parse(activatedSince.current)
          : null;
        const unresolved = await api.documents.productionPrintDispatches(token);
        if (!active) return;
        setPending(unresolved.items);
        if (historyOpen) {
          const history = await api.documents.productionPrintDispatches(
            token,
            "SUBMITTED",
          );
          if (!active) return;
          setSubmittedHistory(history.items);
        }
        if (!enabled) {
          setFailed(false);
          return;
        }
        // Unlike the old browser preview, the fixed activation boundary survives a long outage.
        const blocked = new Set(
          unresolved.items
            .filter(
              (item) => item.deviceId === deviceId && item.state !== "FAILED",
            )
            .map((item) => item.printerName),
        );
        let routeMissing = false;
        for (const receipts of [false, true]) {
          if (receipts ? !canCashier : !canKitchen && !canBar) continue;
          const continuation = continuations.current.get(receipts);
          let cursor: string | undefined = continuation?.cursor;
          let snapshot: string | null = continuation?.snapshot ?? null;
          const seen = new Set<string>();
          for (let pageIndex = 0; pageIndex < 10 && isCurrent(); pageIndex++) {
            const query = {
              since: new Date(since!).toISOString(),
              limit: 100,
              cursor,
              scope: "central" as const,
            };
            const page = receipts
              ? await api.orderAutoPrintReceipts(token, query)
              : await api.orderAutoPrintCandidates(token, query);
            if (!isCurrent()) break;
            if (snapshot && snapshot !== page.asOf)
              throw new Error("Print snapshot changed");
            snapshot = page.asOf;
            const result = await runCentralPrintCycle({
              candidates: page.items,
              bridge: bridge!,
              api: printApi,
              canPrint: allowed,
              isCurrent,
              blockedPrinters: blocked,
              onDispatch: (dispatch) => {
                if (!active) return;
                if (
                  dispatch.state === "RESERVED" ||
                  dispatch.state === "UNCERTAIN" ||
                  dispatch.state === "FAILED"
                ) {
                  blocked.add(dispatch.printerName);
                  setPending((items) => [
                    dispatch,
                    ...items.filter((item) => item.id !== dispatch.id),
                  ]);
                }
              },
            });
            if (!active) return;
            setSubmitted((count) => count + result.submitted);
            routeMissing ||= result.missingRoute;
            const next = page.nextCursor ?? undefined;
            if (!next) {
              continuations.current.delete(receipts);
              break;
            }
            if (seen.has(next)) throw new Error("Print cursor repeated");
            seen.add(next);
            // Bounded work per cycle, but a blocked first page must not starve later tickets.
            continuations.current.set(receipts, {
              cursor: next,
              snapshot: page.asOf,
            });
            cursor = next;
          }
        }
        if (active) {
          setMissingRoute(routeMissing);
          setFailed(false);
        }
        if (isCurrent() && Date.now() - lastHeartbeat >= 30_000) {
          await api.printFeedHeartbeat(token, {
            deviceId,
            watchingSinceMs: since!,
          });
          lastHeartbeat = Date.now();
        }
      } catch {
        // Expired/invalid cursors can restart safely: durable claims prevent duplicate handoffs.
        continuations.current.clear();
        if (active) setFailed(true);
      } finally {
        inFlight.current = false;
        if (active) {
          setBusy(false);
          timer = setTimeout(() => void poll(), enabled ? 5_000 : 30_000);
        }
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // A session change remounts this component; capability changes stop pending submissions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token,
    scope,
    enabled,
    canKitchen,
    canBar,
    canCashier,
    deviceId,
    supported,
    historyOpen,
  ]);

  function toggle() {
    try {
      window.localStorage.setItem(AUTO_PRINT_ENABLED_KEY, enabled ? "0" : "1");
      window.dispatchEvent(new Event(CENTRAL_PRINT_CHANGE_EVENT));
    } catch {
      setActionFailed(true);
    }
  }

  function updateDispatch(result: ProductionPrintDispatch, printed: boolean) {
    if (!current.current.alive) return;
    if (result.state === "SUBMITTED" || result.state === "CONFIRMED") {
      setPending((items) => items.filter((entry) => entry.id !== result.id));
      setSubmittedHistory((items) =>
        result.state === "SUBMITTED"
          ? [result, ...items.filter((entry) => entry.id !== result.id)]
          : items.filter((entry) => entry.id !== result.id),
      );
      if (printed) setSubmitted((count) => count + 1);
    } else {
      setPending((items) => [
        result,
        ...items.filter((entry) => entry.id !== result.id),
      ]);
      setSubmittedHistory((items) =>
        items.filter((entry) => entry.id !== result.id),
      );
    }
  }

  function reviewItems(items: ProductionPrintDispatch[]) {
    if (!bridge) return null;
    return (
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <CentralPrintReview
          token={token}
          deviceId={deviceId}
          bridge={bridge}
          items={items}
          current={current}
          inFlight={inFlight}
          busy={busy}
          canReprint={canReprint}
          setBusy={setBusy}
          setActionFailed={setActionFailed}
          onDispatch={updateDispatch}
          printApi={client()}
          protocol={reviewProtocol}
        />
      </Suspense>
    );
  }

  // The global dashboard mount keeps the print feed alive between sections.
  // Its activation control lives in Pedidos > Ferramentas, so it does not need
  // a second status card on every screen — EXCEPT for pending reviews. An
  // uncertain dispatch blocks every automatic print to that printer until a
  // person checks it, and this mount was the only one: until 01/11/2026 the
  // "Conferir pendências" list rendered nowhere, so one uncertain comanda
  // (Caserita, #R-58D3B9) silently stopped the link's automatic printing.
  if (!showControls) {
    if (!bridge || !supported || pending.length === 0) return null;
    return (
      <section className="central-print" aria-label={t("centralPrint.title")}>
        {actionFailed && <p role="alert">{t("centralPrint.actionFailed")}</p>}
        <details onToggle={(event) => setPendingOpen(event.currentTarget.open)}>
          <summary role="alert">
            {t("centralPrint.review", { count: pending.length })}
          </summary>
          <p>{t("centralPrint.pendingHint")}</p>
          {pendingOpen && reviewItems(pending)}
        </details>
      </section>
    );
  }

  if (
    !bridge ||
    (!canKitchen && !canBar && !canCashier) ||
    (!enabled && pending.length === 0 && !failed)
  )
    return null;
  if (!supported)
    return (
      <section className="central-print" role="status">
        {t("centralPrint.updateRequired")}
      </section>
    );
  return (
    <section className="central-print" aria-label={t("centralPrint.title")}>
      <div className="central-print-status">
        <span role="status">
          {t(enabled ? "centralPrint.active" : "centralPrint.paused")}
        </span>
        <button type="button" onClick={toggle}>
          {t(enabled ? "centralPrint.pause" : "centralPrint.resume")}
        </button>
        <button
          type="button"
          onClick={() =>
            void bridge.printing
              .openSettings()
              .catch(() => setActionFailed(true))
          }
        >
          {t("centralPrint.devices")}
        </button>
      </div>
      {failed && <p role="alert">{t("centralPrint.failure")}</p>}
      {missingRoute && <p role="status">{t("centralPrint.missingRoute")}</p>}
      {actionFailed && <p role="alert">{t("centralPrint.actionFailed")}</p>}
      <details onToggle={(event) => setPendingOpen(event.currentTarget.open)}>
        <summary>{t("centralPrint.review", { count: pending.length })}</summary>
        <p>{t("centralPrint.hint")}</p>
        {submitted > 0 && (
          <p>{t("centralPrint.submitted", { count: submitted })}</p>
        )}
        {pending.length === 0 ? (
          <p>{t("centralPrint.empty")}</p>
        ) : (
          <>
            <p>{t("centralPrint.pendingHint")}</p>
            {pendingOpen && reviewItems(pending)}
          </>
        )}
      </details>
      <details onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
        <summary>{t("centralPrint.history")}</summary>
        <p>{t("centralPrint.hint")}</p>
        {submittedHistory.length === 0 ? (
          <p>{t("centralPrint.historyEmpty")}</p>
        ) : (
          historyOpen && reviewItems(submittedHistory)
        )}
      </details>
    </section>
  );
}
