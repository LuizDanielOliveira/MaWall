import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Bill,
  type TerminalChargeKind,
  type TerminalChargeView,
} from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import {
  operatorErrorMessage,
  serverErrorCode,
} from "../../lib/operator-error";
import {
  terminalManualApi,
  type ManualTerminalAvailability,
} from "../../lib/terminal-manual-api";
import {
  readTerminalCheckpoint,
  writeTerminalCheckpoint,
  terminalChargeBlocksPayment,
  terminalRecoveryKind,
  type TerminalManualCheckpoint,
  type TerminalManualAttempt,
} from "../../lib/terminal-manual-state";
import { stuckChargeHref } from "../../lib/stuck-charge-link";
import { formatCurrency } from "../../ui/formatters";
import "./terminal-manual-payment.css";

type Props = {
  token: string | null;
  scopeKey: string;
  billId: string;
  amountCents: number | null;
  billSplitId?: string;
  kind: TerminalChargeKind | null;
  canRegister: boolean;
  releaseEnabled: boolean;
  disabled: boolean;
  onBlockedChange: (blocked: boolean) => void;
  onVisibleChange?: (visible: boolean) => void;
  onBillChange: (bill: Bill) => void | Promise<void>;
};

/** The parent keys this boundary by session/bill. Unmounting never cancels money. */
export function TerminalManualPayment(props: Props) {
  const { t } = useTranslation();
  const {
    token,
    billId,
    canRegister,
    scopeKey,
    onBlockedChange,
    onVisibleChange,
  } = props;
  const storageKey = `restaurant-os:terminal-manual:v1:${scopeKey}:${billId}`;
  const [checkpoint, setCheckpoint] = useState(() =>
    readTerminalCheckpoint(storageKey),
  );
  const [charge, setCharge] = useState<TerminalChargeView | null>(null);
  const [availability, setAvailability] =
    useState<ManualTerminalAvailability | null>(null);
  const [terminalId, setTerminalId] = useState("");
  const [installments, setInstallments] = useState(1);
  const [loading, setLoading] = useState(canRegister && Boolean(token));
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(Boolean(checkpoint));
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availabilityError, setAvailabilityError] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancelVerdict, setCancelVerdict] = useState<string | null>(null);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const failures = useRef(0);
  const settledId = useRef<string | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const checkpointRef = useRef(checkpoint);
  const block =
    loading || busy || uncertain || terminalChargeBlocksPayment(charge);
  const offer = props.releaseEnabled && props.kind && !block;
  const visible = Boolean(
    token && canRegister && (offer || charge || checkpoint || error || loading),
  );

  useEffect(() => {
    onVisibleChange?.(visible);
  }, [onVisibleChange, visible]);

  useEffect(() => {
    onBlockedChange(canRegister && block);
  }, [block, canRegister, onBlockedChange]);

  function save(value: TerminalManualCheckpoint | null) {
    checkpointRef.current = value;
    writeTerminalCheckpoint(storageKey, value);
    if (alive.current) setCheckpoint(value);
  }

  async function accept(next: TerminalChargeView) {
    if (!alive.current) return;
    setCharge(next);
    setStale(next.connection === "stale");
    setError(null);
    setUncertain(false);
    if (checkpointRef.current)
      save({ ...checkpointRef.current, chargeId: next.chargeId });
    if (next.settled && settledId.current !== next.chargeId) {
      // Never subtract money optimistically. A failed bill reload keeps the hold.
      setUncertain(true);
      const bill = await api.bill(token as string, billId);
      if (!alive.current) return;
      await latest.current.onBillChange(bill);
      if (!alive.current) return;
      settledId.current = next.chargeId;
      setUncertain(false);
      save(null);
    } else if (!terminalChargeBlocksPayment(next)) save(null);
  }

  async function recover() {
    const result = await terminalManualApi.live(token as string, billId);
    if (!alive.current) return;
    if (result.truncated) throw new Error("Incomplete bill charge snapshot");
    const pending = result.charges.find((item) => item.billId === billId);
    if (pending) {
      await accept(pending);
    } else if (checkpointRef.current?.chargeId) {
      await accept(
        await terminalManualApi.read(
          token as string,
          checkpointRef.current.chargeId,
        ),
      );
    } else {
      // No matching row does not prove an uncertain POST did not arrive later.
      setUncertain(Boolean(checkpointRef.current));
    }
    failures.current = 0;
  }

  useEffect(() => {
    alive.current = true;
    if (!token || !canRegister) return;
    inFlight.current = true;
    void recover()
      .catch(() => {
        if (alive.current) {
          setError(t("terminalManual.recoveryFailed"));
          setUncertain(true);
        }
      })
      .finally(() => {
        inFlight.current = false;
        if (alive.current) setLoading(false);
      });
    return () => {
      alive.current = false;
    };
    // This component is keyed by authenticated scope and bill at its mount site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, billId, canRegister]);

  useEffect(() => {
    if (
      !token ||
      !canRegister ||
      !props.releaseEnabled ||
      !props.kind ||
      checkpoint
    )
      return;
    let current = true;
    setAvailabilityError(false);
    void terminalManualApi
      .available(token)
      .then((value) => {
        if (!current) return;
        setAvailability(value);
        setTerminalId((old) =>
          value.terminals.some(
            (item) => item.publicId === old && item.readiness === "READY",
          )
            ? old
            : (value.terminals.find(
                (item) => item.isDefault && item.readiness === "READY",
              )?.publicId ??
              (value.terminals.filter((item) => item.readiness === "READY")
                .length === 1
                ? value.terminals.find((item) => item.readiness === "READY")!
                    .publicId
                : "")),
        );
      })
      .catch(() => {
        if (current) setAvailabilityError(true);
      });
    return () => {
      current = false;
    };
  }, [token, canRegister, props.releaseEnabled, props.kind, checkpoint]);

  useEffect(() => {
    if (
      !token ||
      !canRegister ||
      !charge ||
      !terminalChargeBlocksPayment(charge)
    )
      return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (disposed) return;
      if (!inFlight.current && document.visibilityState !== "hidden") {
        inFlight.current = true;
        try {
          await accept(
            await api.payments.refreshTerminalCharge(token, charge.chargeId),
          );
          failures.current = 0;
        } catch {
          failures.current += 1;
          if (alive.current) setStale(true);
        } finally {
          inFlight.current = false;
        }
      }
      if (!disposed)
        timer = setTimeout(
          () => void poll(),
          Math.min(30_000, 3_000 * 2 ** Math.min(failures.current, 4)),
        );
    };
    timer = setTimeout(() => void poll(), 3_000);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
    // accept uses latest parent callbacks; phase transitions restart only this timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, canRegister, charge?.chargeId, charge?.phase, charge?.settled]);

  async function refresh() {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (charge)
        await accept(
          await api.payments.refreshTerminalCharge(token, charge.chargeId),
        );
      else await recover();
    } catch {
      if (alive.current) {
        setError(t("terminalManual.recoveryFailed"));
        setUncertain(true);
      }
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function send(retry = false) {
    const current = latest.current;
    if (
      !token ||
      !current.canRegister ||
      current.disabled ||
      inFlight.current ||
      loading ||
      (!retry &&
        (block || !current.releaseEnabled || !availability?.branchReleased))
    )
      return;
    const previous = checkpointRef.current;
    const selected = availability?.terminals.find(
      (item) => item.publicId === terminalId && item.readiness === "READY",
    );
    if (retry && (!previous || previous.chargeId)) return;
    if (
      !retry &&
      (!selected ||
        !current.kind ||
        !Number.isSafeInteger(current.amountCents) ||
        (current.amountCents ?? 0) <= 0)
    )
      return;
    const input: TerminalManualAttempt = retry
      ? previous!.input
      : {
          amountCents: current.amountCents as number,
          kind: current.kind!,
          installments: current.kind === "credit" ? installments : 1,
          billSplitId: current.billSplitId,
          terminalPublicId: terminalId,
          surface: "TABLE",
        };
    inFlight.current = true;
    setBusy(true);
    setUncertain(true);
    setError(null);
    setCancelVerdict(null);
    save({ input });
    try {
      await accept(
        await api.payments.createTerminalCharge(token, billId, input),
      );
    } catch (failure) {
      if (!alive.current) return;
      // Only a deterministic domain rejection ends the gesture. Timeout/5xx
      // may have committed; retain its exact payload and idempotency identity.
      const code = serverErrorCode(failure);
      const rejected =
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500 &&
        ![408, 425, 429].includes(failure.status) &&
        code !== "IDEMPOTENCY_IN_PROGRESS";
      if (rejected) {
        save(null);
        setUncertain(false);
      }
      setError(
        rejected
          ? operatorErrorMessage(failure, t, t("terminalManual.failed"))
          : t("terminalManual.unknown"),
      );
      try {
        await recover();
      } catch {
        setUncertain(true);
      }
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function cancel() {
    if (
      !token ||
      !canRegister ||
      props.disabled ||
      !charge ||
      charge.cancelHint !== "API" ||
      inFlight.current
    )
      return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.payments.cancelTerminalCharge(
        token,
        charge.chargeId,
      );
      if (!alive.current) return;
      setCancelVerdict(result.verdict);
      setCancelConfirm(false);
      await accept(result);
      if (result.verdict === "UNKNOWN") setUncertain(true);
    } catch {
      if (alive.current) {
        setError(t("terminalManual.unknownCancel"));
        setUncertain(true);
      }
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  if (!visible) return null;
  const recoveryKind = charge ? terminalRecoveryKind(charge) : null;
  const phase = charge?.phase ?? (charge?.settled ? "SETTLED" : "RESERVED");
  return (
    <section
      className="terminal-manual"
      aria-label={t("terminalManual.title")}
      aria-busy={busy || loading}
    >
      <strong>{t("terminalManual.title")}</strong>
      {loading && <p role="status">{t("terminalManual.loading")}</p>}
      {charge && (
        <>
          <p className="terminal-manual-amount">
            {formatCurrency(charge.amountCents)} ·{" "}
            {charge.device?.label ??
              charge.deviceLabel ??
              t("terminalManual.device")}
          </p>
          <p role="status">
            {t(`terminalManual.phase.${phase}`, {
              defaultValue: t("terminalManual.unknownState"),
            })}
          </p>
          <p>{t("terminalManual.keepOpenHint")}</p>
          {(stale || charge.connection === "stale") && (
            <p role="status">{t("terminalManual.stale")}</p>
          )}
          {recoveryKind && (
            <a href={stuckChargeHref(recoveryKind, charge.chargeId)}>
              {t("terminalManual.recovery")}
            </a>
          )}
          {charge.cancelHint === "ON_DEVICE" && (
            <p>{t("terminalManual.cancelOnDevice")}</p>
          )}
          {cancelVerdict && (
            <p role="status">
              {t(`terminalManual.cancelVerdict.${cancelVerdict}`)}
            </p>
          )}
          <div className="terminal-manual-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void refresh()}
            >
              {t("terminalManual.refresh")}
            </button>
            {charge.cancelHint === "API" &&
              terminalChargeBlocksPayment(charge) &&
              !cancelConfirm && (
                <button
                  type="button"
                  disabled={busy || props.disabled}
                  onClick={() => setCancelConfirm(true)}
                >
                  {t("terminalManual.cancel")}
                </button>
              )}
          </div>
          {cancelConfirm && (
            <div className="terminal-manual-confirm">
              <p>{t("terminalManual.cancelConfirm")}</p>
              <button
                type="button"
                disabled={busy || props.disabled}
                onClick={() => void cancel()}
              >
                {t("terminalManual.confirmCancel")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setCancelConfirm(false)}
              >
                {t("terminalManual.back")}
              </button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!charge && !loading && (error || checkpoint || uncertain) && (
        <div className="terminal-manual-actions">
          <button type="button" disabled={busy} onClick={() => void refresh()}>
            {t("terminalManual.refresh")}
          </button>
          {checkpoint && !checkpoint.chargeId && (
            <button
              type="button"
              disabled={busy || props.disabled}
              onClick={() => void send(true)}
            >
              {t("terminalManual.retrySame")}
            </button>
          )}
        </div>
      )}
      {offer && (
        <>
          {availabilityError && (
            <p role="alert">{t("terminalManual.availableFailed")}</p>
          )}
          {!availability && !availabilityError && (
            <p role="status">{t("terminalManual.loadingDevices")}</p>
          )}
          {availability && !availability.branchReleased && (
            <p>{t("terminalManual.notReleased")}</p>
          )}
          {availability?.branchReleased && (
            <>
              <label>
                {t("terminalManual.device")}
                <select
                  value={terminalId}
                  disabled={props.disabled || busy}
                  onChange={(event) => setTerminalId(event.target.value)}
                >
                  <option value="">{t("terminalManual.choose")}</option>
                  {availability.terminals.map((item) => (
                    <option
                      key={item.publicId}
                      value={item.publicId}
                      disabled={item.readiness !== "READY"}
                    >
                      {item.label}
                      {item.readiness === "READY"
                        ? ""
                        : ` · ${t(`terminalManual.readiness.${item.readiness}`)}`}
                    </option>
                  ))}
                </select>
              </label>
              {props.kind === "credit" && (
                <label>
                  {t("terminalManual.installments")}
                  <select
                    value={installments}
                    disabled={props.disabled || busy}
                    onChange={(event) =>
                      setInstallments(Number(event.target.value))
                    }
                  >
                    {Array.from({ length: 12 }, (_, index) => (
                      <option key={index + 1} value={index + 1}>
                        {t("terminalManual.installmentCount", {
                          count: index + 1,
                        })}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                disabled={
                  props.disabled || busy || !terminalId || !props.amountCents
                }
                onClick={() => void send()}
              >
                {t(`terminalManual.send.${props.kind}`, {
                  amount: formatCurrency(props.amountCents ?? 0),
                })}
              </button>
              <p>{t("terminalManual.sendHint")}</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
