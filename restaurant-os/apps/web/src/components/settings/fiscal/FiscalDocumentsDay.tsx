import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ExternalLink, FileText } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermissions } from "../../../auth/permissions";
import {
  cancelFiscalDocument,
  fiscalDocumentsCsv,
  fiscalDocumentsMonthCsv,
  fiscalDocumentsZip,
  listFiscalDocuments,
  reissueFiscalDocument,
  type FiscalDocumentView,
} from "../../../lib/fiscal-api";
import { formatCurrency, formatTime } from "../../../ui/formatters";
import { Button } from "../../../ui/components/Button";
import { fiscalErrorMessage } from "./fiscal-view";
import {
  fiscalReissueErrorFeedback,
  fiscalReissueFeedback,
  fiscalReviewCanRetry,
  fiscalReviewMessage,
  fiscalReviewRequired,
  type FiscalFeedback,
} from "./fiscal-document-feedback";
import { FiscalDocumentEmail } from "./FiscalDocumentEmail";

type Props = { token: string };

type Notice = FiscalFeedback | null;

const DAY_KEY = (day: string | null) => ["fiscal", "documents", day] as const;
const REASON_MIN = 15;
const REASON_MAX = 255;

/*
 * AS NOTAS DO DIA (passos F4 e F5): toda NFC-e da filial no dia escolhido,
 * no fuso da filial, com o link da nota (a pagina da Focus com o QR, para
 * mostrar ou mandar ao cliente), o CSV do contador, CANCELAR a autorizada
 * dentro dos 30 minutos e EMITIR DE NOVO a recusada.
 *
 * Cancelar pede o motivo no proprio lugar (15 a 255 letras, vai para a
 * SEFAZ) e confirma em dois toques: nada de janela por cima da lista.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
export function FiscalDocumentsDay({ token }: Props) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const baseId = useId();
  const queryClient = useQueryClient();
  const [day, setDay] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);

  const list = useQuery({
    queryKey: DAY_KEY(day),
    queryFn: ({ signal }) => listFiscalDocuments(token, day, signal),
    refetchInterval: (query) =>
      query.state.data?.documents.some(
        (document) =>
          document.status === "PENDING" || document.status === "PROCESSING",
      )
        ? 5_000
        : 30_000,
  });
  const shownDay = day ?? list.data?.day ?? "";
  const shownMonth = month ?? shownDay.slice(0, 7);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["fiscal"] });

  const cancel = useMutation({
    mutationFn: (document: FiscalDocumentView) =>
      cancelFiscalDocument(token, document.id, reason.trim()),
    onSuccess: () => {
      setCancelling(null);
      setReason("");
      setNotice({ tone: "ok", text: t("fiscal.documents.cancelled") });
      void refresh();
    },
    onError: (error) =>
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.documents.failed")),
      }),
  });

  const reissue = useMutation({
    mutationFn: (document: FiscalDocumentView) =>
      reissueFiscalDocument(token, document.billId),
    onMutate: () => {
      setNotice(null);
      if (reviewing) reviewTrigger.current?.focus();
      setReviewing(null);
    },
    onSuccess: (result) => {
      setNotice(fiscalReissueFeedback(result, t));
      void refresh();
    },
    onError: (error) => {
      setNotice(
        fiscalReissueErrorFeedback(error, t, t("fiscal.documents.failed")),
      );
      void refresh();
    },
  });

  const csv = useMutation({
    mutationFn: async () => {
      const content = await fiscalDocumentsCsv(shownDay);
      const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `notas-fiscais-${shownDay}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    },
    onError: (error) =>
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.documents.failed")),
      }),
  });

  const monthly = useMutation({
    mutationFn: async (format: "csv" | "zip") => {
      const selectedMonth = shownMonth;
      const blob =
        format === "zip"
          ? await fiscalDocumentsZip(selectedMonth)
          : new Blob([await fiscalDocumentsMonthCsv(selectedMonth)], {
              type: "text/csv;charset=utf-8",
            });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `notas-fiscais-${selectedMonth}.${format}`;
      anchor.click();
      URL.revokeObjectURL(url);
      return format;
    },
    onError: (error) =>
      setNotice({
        tone: "error",
        text: fiscalErrorMessage(error, t, t("fiscal.documents.failed")),
      }),
    onSuccess: () =>
      setNotice({ tone: "ok", text: t("fiscal.documents.exported") }),
  });

  const documents = list.data?.documents ?? [];
  const authorizedTotal = list.data?.totals.AUTHORIZED;
  const reasonOk =
    reason.trim().length >= REASON_MIN && reason.trim().length <= REASON_MAX;

  return (
    <section
      className="fsc-card fsc-documents"
      aria-labelledby={`${baseId}-title`}
    >
      <header className="fsc-section-head">
        <span className="fsc-section-icon" aria-hidden="true">
          <FileText size={18} />
        </span>
        <div>
          <h3 id={`${baseId}-title`}>{t("fiscal.documents.title")}</h3>
          <p>{t("fiscal.documents.intro")}</p>
        </div>
      </header>

      <div className="fsc-documents__bar">
        <div className="fsc-field">
          <label className="fsc-field__label" htmlFor={`${baseId}-day`}>
            {t("fiscal.documents.day")}
          </label>
          <input
            id={`${baseId}-day`}
            type="date"
            value={shownDay}
            onChange={(event) => setDay(event.target.value || null)}
          />
        </div>
        {authorizedTotal ? (
          <p className="fsc-muted">
            {t("fiscal.documents.totals", {
              count: authorizedTotal.count,
              total: formatCurrency(authorizedTotal.totalCents),
            })}
          </p>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          disabled={!shownDay || documents.length === 0}
          state={csv.isPending ? "loading" : "idle"}
          onClick={() => csv.mutate()}
        >
          <Download size={16} aria-hidden="true" />
          {t("fiscal.documents.csv")}
        </Button>
      </div>

      <fieldset className="fsc-documents__export">
        <legend>{t("fiscal.documents.monthlyTitle")}</legend>
        <p className="fsc-muted">{t("fiscal.documents.monthlyHint")}</p>
        <div className="fsc-documents__bar">
          <div className="fsc-field">
            <label className="fsc-field__label" htmlFor={`${baseId}-month`}>
              {t("fiscal.documents.month")}
            </label>
            <input
              id={`${baseId}-month`}
              type="month"
              value={shownMonth}
              disabled={monthly.isPending}
              onChange={(event) => setMonth(event.target.value)}
            />
          </div>
          {(["csv", "zip"] as const).map((format) => (
            <Button
              key={format}
              type="button"
              variant="secondary"
              disabled={
                !/^\d{4}-(0[1-9]|1[0-2])$/.test(shownMonth) || monthly.isPending
              }
              state={
                monthly.isPending && monthly.variables === format
                  ? "loading"
                  : "idle"
              }
              onClick={() => {
                setNotice(null);
                monthly.mutate(format);
              }}
            >
              <Download size={16} aria-hidden="true" />
              {t(`fiscal.documents.monthly${format === "zip" ? "Zip" : "Csv"}`)}
            </Button>
          ))}
        </div>
      </fieldset>

      {list.isError && !list.data ? (
        <p className="fsc-notice is-error" role="alert">
          {fiscalErrorMessage(list.error, t, t("fiscal.documents.loadFailed"))}
        </p>
      ) : !list.data ? (
        <p className="fsc-muted" aria-busy="true">
          {t("fiscal.documents.loading")}
        </p>
      ) : documents.length === 0 ? (
        <p className="fsc-muted">{t("fiscal.documents.empty")}</p>
      ) : (
        <div className="fsc-table-wrap">
          <table className="fsc-table fsc-documents__table">
            <thead>
              <tr>
                <th scope="col">{t("fiscal.documents.columns.time")}</th>
                <th scope="col">{t("fiscal.documents.columns.number")}</th>
                <th scope="col">{t("fiscal.documents.columns.total")}</th>
                <th scope="col">{t("fiscal.documents.columns.status")}</th>
                <th scope="col">{t("fiscal.documents.columns.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((document) => {
                const reviewRequired = fiscalReviewRequired(
                  document.statusCode,
                );
                const canRetryReview =
                  can("bill.payment.reverse") && fiscalReviewCanRetry(document);
                const reviewKey = `${document.id}:${document.statusCode}`;
                const reviewOpen = reviewing === reviewKey;
                const minutes = Math.ceil(document.cancelSecondsLeft / 60);
                const canCancel =
                  can("bill.payment.reverse") &&
                  document.status === "AUTHORIZED" &&
                  document.cancelSecondsLeft > 0;
                const open = cancelling === document.id;
                return (
                  <tr key={document.id} data-status={document.status}>
                    <td>
                      {formatTime(document.authorizedAt ?? document.createdAt)}
                    </td>
                    <td>
                      {document.number
                        ? `${document.series ?? 1}-${document.number}`
                        : "—"}
                    </td>
                    <td>{formatCurrency(document.totalCents)}</td>
                    <td>
                      <span
                        className={`fsc-chip is-${document.status.toLowerCase()}`}
                      >
                        {reviewRequired
                          ? t("fiscal.emission.reviewTitle")
                          : t(`fiscal.documents.status.${document.status}`)}
                      </span>
                      {reviewRequired || document.statusMessage ? (
                        <p className="fsc-muted">
                          {document.statusMessage ||
                            fiscalReviewMessage(document.statusCode, t)}
                        </p>
                      ) : null}
                      {reviewRequired ? (
                        <p className="fsc-muted">
                          {t("fiscal.emission.reviewHelp")}
                        </p>
                      ) : null}
                      {document.environment === "HOMOLOGACAO" ? (
                        <small className="fsc-muted">
                          {" "}
                          {t("fiscal.documents.environment.HOMOLOGACAO")}
                        </small>
                      ) : null}
                    </td>
                    <td className="fsc-documents__actions">
                      {document.danfeUrl ? (
                        <a
                          className="fsc-link"
                          href={document.danfeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink size={14} aria-hidden="true" />
                          {t("fiscal.documents.open")}
                        </a>
                      ) : null}
                      {canCancel && !open ? (
                        <button
                          type="button"
                          className="fsc-btn is-quiet"
                          onClick={() => {
                            setNotice(null);
                            setReason("");
                            setCancelling(document.id);
                          }}
                        >
                          {t("fiscal.documents.cancelLeft", { minutes })}
                        </button>
                      ) : null}
                      {document.status === "AUTHORIZED" && can("bill.view") ? (
                        <FiscalDocumentEmail
                          token={token}
                          documentId={document.id}
                        />
                      ) : null}
                      {document.status === "REJECTED" &&
                      !reviewRequired &&
                      can("bill.payment.reverse") ? (
                        <button
                          type="button"
                          className="fsc-btn is-quiet"
                          disabled={reissue.isPending}
                          onClick={() => reissue.mutate(document)}
                        >
                          {t("fiscal.documents.reissue")}
                        </button>
                      ) : null}
                      {canRetryReview ? (
                        <>
                          <button
                            type="button"
                            className="fsc-btn is-quiet"
                            disabled={reissue.isPending}
                            aria-expanded={reviewOpen}
                            aria-controls={`${baseId}-review-${document.id}`}
                            onClick={(event) => {
                              reviewTrigger.current = event.currentTarget;
                              setReviewing(reviewOpen ? null : reviewKey);
                            }}
                          >
                            {t("fiscal.emission.reviewRetry")}
                          </button>
                          {reviewOpen ? (
                            <div
                              id={`${baseId}-review-${document.id}`}
                              className="fsc-documents__cancel"
                              role="group"
                              aria-label={t("fiscal.emission.reviewRetry")}
                              aria-describedby={`${baseId}-review-hint-${document.id}`}
                            >
                              <p
                                id={`${baseId}-review-hint-${document.id}`}
                                className="fsc-muted"
                              >
                                {t("fiscal.emission.reviewRetryHint")}
                              </p>
                              <div className="fsc-documents__cancel-actions">
                                <Button
                                  type="button"
                                  variant="secondary"
                                  disabled={reissue.isPending}
                                  onClick={() => reissue.mutate(document)}
                                >
                                  {t("fiscal.emission.reviewRetryConfirm")}
                                </Button>
                                <button
                                  type="button"
                                  className="fsc-btn is-quiet"
                                  onClick={() => {
                                    setReviewing(null);
                                    reviewTrigger.current?.focus();
                                  }}
                                >
                                  {t("fiscal.emission.reviewRetryCancel")}
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </>
                      ) : null}
                      {open ? (
                        <div className="fsc-documents__cancel">
                          <label
                            className="fsc-field__label"
                            htmlFor={`${baseId}-reason-${document.id}`}
                          >
                            {t("fiscal.documents.cancelReason")}
                          </label>
                          <input
                            id={`${baseId}-reason-${document.id}`}
                            value={reason}
                            maxLength={REASON_MAX}
                            aria-describedby={`${baseId}-reason-hint`}
                            onChange={(event) => setReason(event.target.value)}
                          />
                          <small
                            id={`${baseId}-reason-hint`}
                            className="fsc-field__hint"
                          >
                            {t("fiscal.documents.cancelHint")}
                          </small>
                          <div className="fsc-documents__cancel-actions">
                            <Button
                              type="button"
                              variant="danger"
                              disabled={!reasonOk}
                              state={cancel.isPending ? "loading" : "idle"}
                              onClick={() => cancel.mutate(document)}
                            >
                              {t("fiscal.documents.cancelConfirm")}
                            </Button>
                            <button
                              type="button"
                              className="fsc-btn is-quiet"
                              onClick={() => setCancelling(null)}
                            >
                              {t("fiscal.documents.cancelBack")}
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {list.data.truncated ? (
            <p className="fsc-muted">
              {t("fiscal.documents.truncated", { count: documents.length })}
            </p>
          ) : null}
        </div>
      )}

      {notice ? (
        <p
          className={`fsc-notice is-${notice.tone}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      ) : null}
    </section>
  );
}
