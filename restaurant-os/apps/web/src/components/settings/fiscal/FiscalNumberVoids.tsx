import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  createFiscalNumberVoid,
  fiscalGestureKey,
  fiscalNumberVoidXml,
  listFiscalNumberVoids,
  reconcileFiscalNumberVoid,
  retryFiscalNumberVoid,
  type FiscalNumberVoidInput,
} from "../../../lib/fiscal-api";
import { Button } from "../../../ui/components/Button";
import {
  fiscalErrorMessage,
  gestureKeyFor,
  settleGesture,
  type FiscalGesture,
} from "./fiscal-view";

const QUERY_KEY = ["fiscal", "number-voids"] as const;

/** Operacao avancada: revisao da faixa e confirmacao expressa antes do envio. */
export function FiscalNumberVoids({
  token,
  canManage,
  initialSeries = 1,
}: {
  token: string;
  canManage: boolean;
  initialSeries?: number;
}) {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [series, setSeries] = useState(String(initialSeries));
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [reason, setReason] = useState("");
  const [review, setReview] = useState<FiscalNumberVoidInput | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryId, setRetryId] = useState<string | null>(null);
  const gesture = useRef<FiscalGesture | null>(null);
  const list = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) => listFiscalNumberVoids(token, signal),
    enabled: open,
  });
  const create = useMutation({
    mutationFn: (body: FiscalNumberVoidInput) =>
      createFiscalNumberVoid(
        token,
        body,
        gestureKeyFor(gesture, "number-void", body, fiscalGestureKey),
      ),
    onSuccess: (result) => {
      settleGesture(gesture, null);
      setReview(null);
      setNotice(t(`fiscal.voids.result.${result.status}`));
      void client.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => {
      settleGesture(gesture, error);
      setNotice(null);
    },
  });
  const reconcile = useMutation({
    mutationFn: (recordId: string) =>
      reconcileFiscalNumberVoid(token, recordId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const xml = useMutation({
    mutationFn: async (recordId: string) => {
      const blob = await fiscalNumberVoidXml(recordId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `inutilizacao-${recordId}.xml`;
      anchor.click();
      URL.revokeObjectURL(url);
    },
  });
  const retry = useMutation({
    mutationFn: (recordId: string) => retryFiscalNumberVoid(token, recordId),
    onSuccess: (result) => {
      setRetryId(null);
      setNotice(t(`fiscal.voids.result.${result.status}`));
      void client.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: () => setNotice(null),
  });
  const validInteger = (value: string, maximum: number) =>
    /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= maximum;
  const valid =
    validInteger(series, 999) &&
    validInteger(first, 999_999_999) &&
    validInteger(last, 999_999_999) &&
    Number(first) <= Number(last) &&
    reason.trim().length >= 15 &&
    reason.trim().length <= 255;
  function change(set: (value: string) => void, value: string) {
    set(value);
    setReview(null);
    setNotice(null);
    create.reset();
  }
  function reviewRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || !canManage || create.isPending) return;
    setReview({
      series: Number(series),
      firstNumber: Number(first),
      lastNumber: Number(last),
      reason: reason.trim(),
    });
  }
  const error = create.error ?? retry.error ?? reconcile.error ?? xml.error;
  return (
    <details
      className="fsc-card fsc-number-voids"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t("fiscal.voids.title")}</summary>
      {open ? (
        <>
          <p className="fsc-muted">{t("fiscal.voids.intro")}</p>
          {canManage ? (
            <form className="fsc-form" onSubmit={reviewRange}>
              <fieldset className="fsc-group" disabled={create.isPending}>
                <legend>{t("fiscal.voids.range")}</legend>
                <div className="fsc-grid">
                  {(
                    [
                      ["series", series, setSeries, 999],
                      ["first", first, setFirst, 999_999_999],
                      ["last", last, setLast, 999_999_999],
                    ] as const
                  ).map(([field, value, setter, max]) => (
                    <div className="fsc-field" key={field}>
                      <label
                        className="fsc-field__label"
                        htmlFor={`${id}-${field}`}
                      >
                        {t(`fiscal.voids.${field}`)}
                      </label>
                      <input
                        id={`${id}-${field}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={max}
                        step={1}
                        required
                        value={value}
                        onChange={(event) => change(setter, event.target.value)}
                      />
                    </div>
                  ))}
                  <div className="fsc-field is-wide">
                    <label
                      className="fsc-field__label"
                      htmlFor={`${id}-reason`}
                    >
                      {t("fiscal.voids.reason")}
                    </label>
                    <textarea
                      id={`${id}-reason`}
                      minLength={15}
                      maxLength={255}
                      required
                      value={reason}
                      aria-describedby={`${id}-hint`}
                      onChange={(event) =>
                        change(setReason, event.target.value)
                      }
                    />
                    <small id={`${id}-hint`} className="fsc-field__hint">
                      {t("fiscal.voids.hint")}
                    </small>
                  </div>
                </div>
              </fieldset>
              {!review ? (
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={!valid || create.isPending}
                >
                  {t("fiscal.voids.review")}
                </Button>
              ) : (
                <div
                  className="fsc-void-confirm"
                  role="group"
                  aria-labelledby={`${id}-confirm`}
                >
                  <strong id={`${id}-confirm`}>
                    {t("fiscal.voids.confirmRange", review)}
                  </strong>
                  <p>{t("fiscal.voids.irreversible")}</p>
                  <div className="fsc-documents__cancel-actions">
                    <Button
                      type="button"
                      variant="danger"
                      state={create.isPending ? "loading" : "idle"}
                      disabled={create.isPending}
                      onClick={() => create.mutate(review)}
                    >
                      {t("fiscal.voids.confirm")}
                    </Button>
                    <button
                      type="button"
                      className="fsc-btn is-quiet"
                      disabled={create.isPending}
                      onClick={() => setReview(null)}
                    >
                      {t("fiscal.voids.back")}
                    </button>
                  </div>
                </div>
              )}
            </form>
          ) : (
            <p className="fsc-muted">{t("fiscal.voids.readOnly")}</p>
          )}
          {notice ? (
            <p className="fsc-notice" role="status">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p className="fsc-notice is-error" role="alert">
              {fiscalErrorMessage(error, t, t("fiscal.voids.failed"))}
            </p>
          ) : null}
          {list.isError ? (
            <p className="fsc-notice is-error" role="alert">
              {fiscalErrorMessage(list.error, t, t("fiscal.voids.failed"))}
            </p>
          ) : null}
          {!list.data && !list.isError ? (
            <p aria-busy="true">{t("fiscal.voids.loading")}</p>
          ) : null}
          <button
            type="button"
            className="fsc-btn is-quiet"
            disabled={list.isFetching}
            onClick={() => void list.refetch()}
          >
            {t("fiscal.voids.refresh")}
          </button>
          {list.data?.items.length === 0 ? (
            <p className="fsc-muted">{t("fiscal.voids.empty")}</p>
          ) : null}
          <ul className="fsc-void-history">
            {list.data?.items.map((item) => (
              <li key={item.id}>
                <strong>{t("fiscal.voids.record", item)}</strong>
                <span className={`fsc-chip is-${item.status.toLowerCase()}`}>
                  {t(`fiscal.voids.status.${item.status}`)}
                </span>
                <small>
                  {t(`fiscal.state.environment.${item.environment}`)}
                </small>
                {item.statusMessage ? <p>{item.statusMessage}</p> : null}
                {item.protocol ? (
                  <p>
                    {t("fiscal.voids.protocol", { protocol: item.protocol })}
                  </p>
                ) : null}
                <div className="fsc-documents__cancel-actions">
                  {canManage && item.status !== "AUTHORIZED" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={reconcile.isPending}
                      onClick={() => reconcile.mutate(item.id)}
                    >
                      {t("fiscal.voids.reconcile")}
                    </Button>
                  ) : null}
                  {item.xmlStored ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={xml.isPending}
                      onClick={() => xml.mutate(item.id)}
                    >
                      {t("fiscal.voids.xml")}
                    </Button>
                  ) : null}
                  {canManage && item.status === "REJECTED" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={retry.isPending || reconcile.isPending}
                      onClick={() => {
                        retry.reset();
                        setRetryId(item.id);
                      }}
                    >
                      {t("fiscal.voids.retry")}
                    </Button>
                  ) : null}
                </div>
                {canManage &&
                item.status === "REJECTED" &&
                retryId === item.id ? (
                  <div
                    className="fsc-void-confirm"
                    role="group"
                    aria-label={t("fiscal.voids.retryTitle")}
                  >
                    <strong>{t("fiscal.voids.confirmRange", item)}</strong>
                    <p>{t("fiscal.voids.retryHint")}</p>
                    <p>{t("fiscal.voids.irreversible")}</p>
                    <div className="fsc-documents__cancel-actions">
                      <Button
                        type="button"
                        variant="danger"
                        disabled={retry.isPending}
                        state={retry.isPending ? "loading" : "idle"}
                        onClick={() => retry.mutate(item.id)}
                      >
                        {t("fiscal.voids.retryConfirm")}
                      </Button>
                      <button
                        type="button"
                        className="fsc-btn is-quiet"
                        disabled={retry.isPending}
                        onClick={() => setRetryId(null)}
                      >
                        {t("fiscal.voids.back")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {list.data?.truncated ? (
            <p className="fsc-muted">{t("fiscal.voids.truncated")}</p>
          ) : null}
        </>
      ) : null}
    </details>
  );
}
